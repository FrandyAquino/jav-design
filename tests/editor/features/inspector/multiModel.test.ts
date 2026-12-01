import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import {
  MIXED,
  multiSections,
  multiState,
  sharedNumber,
  sharedRadius,
  sharedValue,
  typeSummary,
  updateManyOps,
} from "../../../../src/editor/features/inspector/multiModel.ts";
import { sizePatches } from "../../../../src/editor/state/constraintActions.ts";

function docOf(children: JavNode[]): JavDocument {
  return { version: 2, pages: [{ id: "p1", name: "Página 1", children }] } as unknown as JavDocument;
}
const n = (props: Partial<JavNode>): JavNode => ({ id: "n", type: "rect", ...props }) as JavNode;

test("sharedValue: igual, distinto → Mixto, ausente = valor por defecto", () => {
  assert.equal(sharedValue([n({ fill: "#fff" }), n({ fill: "#fff" })], "fill"), "#fff");
  assert.equal(sharedValue([n({ fill: "#fff" }), n({ fill: "#000" })], "fill"), MIXED);
  assert.equal(sharedValue([n({ fill: "$a" }), n({ fill: "$a" })], "fill"), "$a");
  assert.equal(sharedValue([n({ opacity: 1 }), n({})], "opacity"), 1);
  assert.equal(sharedValue([n({ blendMode: "normal" }), n({})], "blendMode"), "normal");
  assert.equal(sharedValue([n({ fontSize: 16 }), n({})], "fontSize"), 16);
  assert.equal(sharedValue([n({ fontWeight: 400 }), n({ fontWeight: 700 })], "fontWeight"), MIXED);
  assert.equal(sharedValue([n({ textAlign: "left" }), n({})], "textAlign"), "left");
  assert.equal(sharedValue([n({ rotation: 0 }), n({})], "rotation"), 0);
  // Sin valor por defecto: ausente en todas = ausente; ausente frente a un valor = Mixto.
  assert.equal(sharedValue([n({}), n({})], "fill"), undefined);
  assert.equal(sharedValue([n({}), n({ fill: "#fff" })], "fill"), MIXED);
  // Listas (capas de relleno) se comparan enteras.
  const layers = [{ type: "solid", color: "#fff" }] as unknown as string;
  assert.deepEqual(sharedValue([n({ fill: layers }), n({ fill: layers })], "fill"), layers);
  assert.equal(sharedValue([], "fill"), MIXED);
});

test("sharedNumber y sharedRadius", () => {
  assert.equal(sharedNumber([120, 120.2]), 120);
  assert.equal(sharedNumber([120, 80]), MIXED);
  assert.equal(sharedRadius([n({ radius: 12 }), n({ radius: 12 })]), 12);
  assert.equal(sharedRadius([n({ radius: [12, 12, 12, 12] }), n({ radius: 12 })]), 12);
  assert.equal(sharedRadius([n({ radius: [12, 0, 12, 0] }), n({ radius: [12, 0, 12, 0] })]), MIXED);
  assert.equal(sharedRadius([n({ radius: 8 }), n({ radius: 4 })]), MIXED);
  assert.equal(sharedRadius([n({}), n({ radius: 0 })]), 0);
});

test("typeSummary: orden de aparición y plurales", () => {
  assert.equal(typeSummary(["rect", "text", "rect"]), "2 rectángulos · 1 texto");
  assert.equal(typeSummary(["frame", "frame", "frame", "frame", "frame"]), "5 frames");
  assert.equal(typeSummary(["image", "image", "ellipse", "icon", "icon", "instance", "instance", "group", "group"]), "2 imágenes · 1 elipse · 2 iconos · 2 instancias · 2 grupos");
  assert.equal(typeSummary(["text", "text"]), "2 textos");
  // Vectores (spec 020): en español, nunca «1 star · 1 polygon».
  assert.equal(typeSummary(["star", "polygon", "path"]), "1 estrella · 1 polígono · 1 trazado");
  assert.equal(typeSummary(["star", "star", "polygon", "polygon", "path", "path"]), "2 estrellas · 2 polígonos · 2 trazados");
});

test("multiSections: X/Y solo si todas libres, Relleno sin texto/icono, Texto solo textos, Radio solo tipos con radio", () => {
  assert.deepEqual(multiSections(["rect", "frame"], [true, true]), { position: true, radius: true, fill: true, text: false });
  assert.equal(multiSections(["rect", "frame"], [true, false]).position, false);
  assert.deepEqual(multiSections(["text", "text"], [true, true]), { position: true, radius: false, fill: false, text: true });
  assert.equal(multiSections(["rect", "text"], [true, true]).fill, false);
  assert.equal(multiSections(["rect", "text"], [true, true]).text, false);
  assert.equal(multiSections(["rect", "icon"], [true, true]).fill, false);
  assert.equal(multiSections(["rect", "ellipse"], [true, true]).radius, false);
  assert.equal(multiSections(["image", "instance"], [true, true]).radius, true);
  assert.equal(multiSections(["rect", "group"], [true, true]).fill, false);
});

test("multiState: tipos del modelo (instancia, no el frame que expande), libres y resumen", () => {
  const doc = docOf([
    { id: "card", type: "frame", reusable: true, children: [{ id: "t", type: "text", text: "Hola" }] },
    { id: "row", type: "frame", layout: "horizontal", children: [{ id: "in-flow", type: "rect" }] },
    { id: "inst", type: "instance", ref: "card" },
    { id: "r", type: "rect" },
  ] as unknown as JavNode[]);
  const s = multiState(doc, ["inst", "r", "gone"]);
  assert.deepEqual(s.ids, ["inst", "r"]);
  assert.equal(s.summary, "1 instancia · 1 rectángulo");
  assert.equal(s.sections.position, true);
  assert.equal(s.sections.radius, true);
  assert.equal(multiState(doc, ["r", "in-flow"]).sections.position, false);
});

test("multiState conserva internos, overrides, orden y cambios de snapshot", () => {
  const doc = applyOps(blankDocument("Selección mixta"), [
    { op: "insert", node: { id: "component", type: "frame", reusable: true, children: [{ id: "label", type: "text", text: "Original" }] } },
    { op: "insert", node: { id: "inst", type: "instance", ref: "component", overrides: { label: { text: "Propio" } } } },
    { op: "insert", node: { id: "rect", type: "rect" } },
  ]).doc;
  const ids = ["inst", "gone", "inst/label", "rect", "inst/label"];
  const state = multiState(doc, ids);
  assert.deepEqual(state.ids, ["inst", "inst/label", "rect", "inst/label"]);
  assert.equal(state.summary, "1 instancia · 2 textos · 1 rectángulo");
  assert.equal(state.nodes[1]!.text, "Propio");
  assert.equal(state.sections.position, false);
  const next = applyOps(doc, [{ op: "update", id: "inst/label", props: { text: "Nuevo" } }, { op: "delete", id: "rect" }]).doc;
  assert.deepEqual(multiState(next, ids).ids, ["inst", "inst/label", "inst/label"]);
  assert.equal(multiState(next, ids).nodes[1]!.text, "Nuevo");
  assert.equal(multiState(doc, ids).nodes[1]!.text, "Propio", "el snapshot anterior no se contamina");
});

test("updateManyOps: un update por id con las mismas props, también internos de instancia; vacío → sin ops", () => {
  assert.deepEqual(updateManyOps(["a", "b/c"], { fill: "#fff" }), [
    { op: "update", id: "a", props: { fill: "#fff" } },
    { op: "update", id: "b/c", props: { fill: "#fff" } },
  ]);
  assert.deepEqual(updateManyOps(["a", "b"], {}), []);
  assert.deepEqual(updateManyOps(["a"], { fill: null }), [{ op: "update", id: "a", props: { fill: null } }]);
});

// ── Grupos (spec 016 · D7, T11) ───────────────────────────────────────

const groupDoc = () =>
  docOf([
    {
      id: "g",
      type: "group",
      x: 10,
      y: 20,
      children: [
        { id: "a", type: "rect", x: 0, y: 0, width: 100, height: 50 },
        { id: "t", type: "text", text: "Hola", x: 100, y: 60 },
      ],
    },
    { id: "r", type: "rect", x: 0, y: 0, width: 40, height: 40 },
    { id: "f", type: "frame", width: 200, height: 100, children: [{ id: "fc", type: "rect", x: 10, y: 10, width: 20, height: 20 }] },
  ] as unknown as JavNode[]);

test("multiState con grupos: sin Relleno ni Radio; X/Y si todas libres (también hijos de grupo)", () => {
  const doc = groupDoc();
  const s = multiState(doc, ["g", "r"]);
  assert.equal(s.summary, "1 grupo · 1 rectángulo");
  assert.deepEqual(s.sections, { position: true, radius: false, fill: false, text: false });
  // Los hijos de un grupo son libres: X/Y relativos al grupo.
  assert.equal(multiState(doc, ["a", "t"]).sections.position, true);
  assert.equal(multiSections(["group", "group"], [true, true]).fill, false);
  assert.equal(typeSummary(["group", "group", "frame"]), "2 grupos · 1 frame");
});

test("sizePatches de un grupo: escala a los hijos y nunca escribe width/height en el grupo", () => {
  const doc = groupDoc();
  const sizes: Record<string, { w: number; h: number }> = { a: { w: 100, h: 50 }, t: { w: 100, h: 20 } };
  const patches = sizePatches(doc, "g", "width", 400, { w: 200, h: 80 }, (id) => sizes[id] ?? null);
  assert.equal(patches.g, undefined);
  assert.deepEqual(patches.a, { width: 200 });
  // Texto hug: solo se recoloca.
  assert.equal(patches.t?.x, 200);
  assert.equal(patches.t?.width, undefined);
  // Alto: solo el eje y.
  const tall = sizePatches(doc, "g", "height", 160, { w: 200, h: 80 }, (id) => sizes[id] ?? null);
  assert.equal(tall.g, undefined);
  assert.deepEqual(tall.a, { height: 100 });
  assert.equal(tall.t?.y, 120);
  // Sin caja medida no se escala; un valor < 1 se recorta a 1 (×1/200).
  assert.deepEqual(sizePatches(doc, "g", "width", 400, null, () => null), {});
  assert.equal(sizePatches(doc, "g", "width", 0, { w: 200, h: 80 }, (id) => sizes[id] ?? null).t?.x, 0.5);
});

test("sizePatches fuera de grupos: el número en el nodo y, en un frame con hijos libres, sus restricciones", () => {
  const doc = groupDoc();
  assert.deepEqual(sizePatches(doc, "r", "width", 80, { w: 40, h: 40 }, () => null), { r: { width: 80 } });
  const frame = sizePatches(doc, "f", "width", 400, { w: 200, h: 100 }, () => null);
  assert.deepEqual(frame.f, { width: 400 });
  // `fc` es left/top por defecto: no se mueve ni cambia de tamaño.
  assert.equal(frame.fc, undefined);
});
