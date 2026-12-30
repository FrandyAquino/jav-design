import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavNode } from "../../../src/core/model/types.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { BATCH_LIMIT_MESSAGE, eyedropperBlocker, eyedropperOps, eyedropperPatch, sameScope } from "../../../src/editor/lib/eyedropperModel.ts";

const node = (extra: Record<string, unknown>) => ({ id: "n", type: "rect", ...extra }) as unknown as JavNode;

test("texto e icono reciben el color; el resto el relleno", () => {
  assert.deepEqual(eyedropperPatch(node({ type: "text" }), "#112233"), { color: "#112233" });
  assert.deepEqual(eyedropperPatch(node({ type: "icon" }), "#112233"), { color: "#112233" });
  assert.deepEqual(eyedropperPatch(node({}), "#112233"), { fill: "#112233" });
});

test("sustituye la capa de arriba conservando opacidad y fusión, y deja las demás", () => {
  const patch = eyedropperPatch(node({ fill: [{ type: "solid", color: "#000", opacity: 0.5, blendMode: "multiply" }, "#fff"] }), "#abcdef");
  assert.deepEqual(patch, { fill: [{ type: "solid", color: "#abcdef", opacity: 0.5, blendMode: "multiply" }, "#fff"] });
  const gradient = eyedropperPatch(node({ fill: { type: "linear", stops: ["#000", "#fff"] } }), "#abcdef");
  assert.deepEqual(gradient, { fill: "#abcdef" });
});

test("la primera capa visible es la que cambia, sin ocultar las demás", () => {
  const patch = eyedropperPatch(node({ fill: [{ type: "solid", color: "#111", visible: false }, { type: "solid", color: "#222" }] }), "#abcdef");
  assert.deepEqual(patch, { fill: [{ type: "solid", color: "#111", visible: false }, "#abcdef"] });
});

test("una línea (trazado sin relleno) pinta su borde; grupos, imágenes e instancias no tienen dónde", () => {
  const line = eyedropperPatch(node({ type: "path", stroke: { color: "#000", width: 2 } }), "#abcdef");
  assert.deepEqual(line, { stroke: { color: "#abcdef", width: 2 } });
  for (const type of ["group", "image", "instance", "table"] as const) assert.equal(eyedropperPatch(node({ type }), "#abcdef"), null, type);
});

test("sameScope: documento, página y selección exacta (con el mismo orden)", () => {
  const a = { docId: "d", pageId: "p", selection: ["x", "y"] };
  assert.equal(sameScope(a, { ...a, selection: ["x", "y"] }), true);
  for (const other of [{ docId: "e" }, { pageId: "q" }, { selection: ["x"] }, { selection: ["y", "x"] }, { selection: ["x", "y", "z"] }]) {
    assert.equal(sameScope(a, { ...a, ...other }), false, JSON.stringify(other));
  }
});

test("más capas que el tope no caben en un lote: se avisa antes de abrir el selector", () => {
  assert.equal(eyedropperBlocker(Array.from({ length: 1000 }, (_, i) => `n${i}`)), null);
  assert.equal(eyedropperBlocker(Array.from({ length: 1001 }, (_, i) => `n${i}`)), BATCH_LIMIT_MESSAGE);
  assert.match(BATCH_LIMIT_MESSAGE, /1000 capas/);
});

test("eyedropperOps parte del borde ACTUAL: un cambio concurrente no se pisa con el array viejo", () => {
  const line = (stroke: unknown) => {
    const doc = blankDocument("Línea");
    doc.pages[0]!.children.push({ id: "ln", type: "path", x: 0, y: 0, width: 10, height: 10, stroke } as unknown as JavNode);
    return doc;
  };
  const before = line([{ color: "#000000", width: 2 }]);
  const now = line([{ color: "#000000", width: 2 }, { color: "#ff0000", width: 4 }]);
  const stale = eyedropperOps(before, ["ln"], "#abcdef");
  const fresh = eyedropperOps(now, ["ln"], "#abcdef");
  assert.deepEqual((stale[0] as { props: { stroke: unknown } }).props.stroke, { color: "#abcdef", width: 2 });
  assert.deepEqual((fresh[0] as { props: { stroke: unknown[] } }).props.stroke, [{ color: "#abcdef", width: 2 }, { color: "#ff0000", width: 4 }]);
});

test("sameScope: cambiar el perfil responsive también invalida el gesto", () => {
  const a = { docId: "d", pageId: "p", selection: ["x"], responsive: { rootId: "r", profile: "mobile" as const } };
  assert.equal(sameScope(a, { ...a, responsive: { rootId: "r", profile: "mobile" } }), true);
  assert.equal(sameScope(a, { ...a, responsive: { rootId: "r", profile: "tablet" } }), false);
  assert.equal(sameScope(a, { ...a, responsive: null }), false);
  assert.equal(sameScope({ ...a, responsive: undefined }, { ...a, responsive: null }), true, "sin vista previa = ausente");
});
