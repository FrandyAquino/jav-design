import assert from "node:assert/strict";
import { test } from "node:test";
import { FigImportError } from "../../../src/core/figma/figArchive.ts";
import {
  FIG_CONVERT_LIMITS, MASK_GROUP_NAME, PASTE_GROUP_NAME, figImageUses, figToDocument, figToPasteNode,
} from "../../../src/core/figma/figConvert.ts";
import { buildFigTree, compareCodeUnits } from "../../../src/core/figma/figTree.ts";
import { toFigMessage, type FigMessage, type KiwiValue } from "../../../src/core/figma/figTypes.ts";
import { parseNodeInput, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

// --- Mensajes literales (sin Kiwi) ------------------------------------------------------------------

type K = { [key: string]: KiwiValue };
const g = (localID: number, sessionID = 1) => ({ sessionID, localID });
const T = (x = 0, y = 0): K => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const RED = { r: 1, g: 0, b: 0, a: 1 };
const solid = (c: K = RED): K => ({ type: "SOLID", color: c });
const NOW = "2026-11-01T00:00:00.000Z";
const HASH = new Uint8Array(20).fill(0xab);
const HASH_HEX = "ab".repeat(20);
const SRC = "data:image/png;base64,iVBORw0KGgo=";

let nextId = 100;
/** Nodo hijo de `parent` en `position`. */
function n(type: string, parent: number, position: string, extra: K = {}, id = nextId++): K {
  return { guid: g(id), type, parentIndex: { guid: g(parent), position }, size: { x: 100, y: 50 }, transform: T(), ...extra };
}
/** Documento con una página (CANVAS 1) y los nodos dados. */
function message(nodes: K[], opts: { blobs?: Uint8Array[]; pages?: K[] } = {}): FigMessage {
  const base: K[] = [{ guid: g(0), type: "DOCUMENT" }, ...(opts.pages ?? [{ guid: g(1), type: "CANVAS", name: "Página", parentIndex: { guid: g(0), position: "a" } }])];
  return toFigMessage({ nodeChanges: [...base, ...nodes], blobs: (opts.blobs ?? []).map((bytes) => ({ bytes })) });
}
function convert(nodes: K[], opts: { blobs?: Uint8Array[]; pages?: K[]; images?: Record<string, string> } = {}) {
  const images = opts.images ?? {};
  const res = figToDocument(message(nodes, opts), {
    name: "Prueba", now: NOW,
    images: { get: (h) => (images[h] ? { src: images[h]!, width: 10, height: 10 } : null) },
  });
  assertValid(res.doc);
  return res;
}
/** Pasa `validateDocument` y `repairDocument` no descarta nada. */
function assertValid(doc: JavDocument) {
  const json = JSON.stringify(doc);
  validateDocument(JSON.parse(json));
  assert.deepEqual(repairDocument(JSON.parse(json)), []);
  // Ids únicos en todo el documento (también páginas).
  const ids = new Set<string>();
  const visit = (node: JavNode) => {
    assert.ok(!ids.has(node.id), `id repetido ${node.id}`);
    ids.add(node.id);
    node.children?.forEach(visit);
  };
  for (const p of doc.pages) {
    assert.ok(!ids.has(p.id));
    ids.add(p.id);
    p.children.forEach(visit);
  }
}
const roots = (res: { doc: JavDocument }, page = 0) => res.doc.pages[page]!.children;

/** `commandsBlob`: orden de 1 byte + float32 LE. */
function blob(...cmds: number[][]): Uint8Array {
  const parts: number[] = [];
  const buf = new DataView(new ArrayBuffer(4));
  for (const [op, ...xs] of cmds) {
    parts.push(op!);
    for (const x of xs) {
      buf.setFloat32(0, x, true);
      parts.push(buf.getUint8(0), buf.getUint8(1), buf.getUint8(2), buf.getUint8(3));
    }
  }
  return new Uint8Array(parts);
}
const SQUARE = blob([1, 0, 0], [2, 10, 0], [2, 10, 10], [2, 0, 10], [0]);
const TRI = blob([1, 0, 0], [2, 10, 0], [2, 5, 8], [0]);

// --- Árbol ------------------------------------------------------------------------------------------

test("orden por position en unidades de código (no ASCII incluidos) y, a igualdad, por clave", () => {
  assert.ok(compareCodeUnits("~", "é") < 0);
  assert.ok(compareCodeUnits("é", "\u{1F600}") < 0);
  assert.ok(compareCodeUnits("B", "a") < 0); // no localeCompare
  const tree = buildFigTree(message([
    n("RECTANGLE", 1, "é", { name: "e" }, 10),
    n("RECTANGLE", 1, "~", { name: "tilde" }, 11),
    n("RECTANGLE", 1, "a", { name: "a2" }, 13),
    n("RECTANGLE", 1, "a", { name: "a1" }, 12),
    n("RECTANGLE", 1, "B", { name: "B" }, 14),
  ]));
  assert.deepEqual(tree.children.get("1:1")!.map((x) => x.name), ["B", "a1", "a2", "tilde", "e"]);
});

test("REMOVED, huérfanos y ciclos se descartan con aviso", () => {
  const res = convert([
    n("RECTANGLE", 1, "a", { name: "vivo" }, 20),
    n("RECTANGLE", 1, "b", { name: "borrado", phase: "REMOVED" }, 21),
    n("RECTANGLE", 999, "a", { name: "huérfano" }, 22),
    n("FRAME", 24, "a", {}, 23),
    n("FRAME", 23, "a", {}, 24),
  ]);
  assert.deepEqual(roots(res).map((x) => x.name), ["vivo"]);
  assert.ok(res.warnings.includes("3 capas sin padre se omitieron"));
});

test("páginas: internas fuera, nombres válidos y únicos, fondo opaco, tope de 50", () => {
  const pages: K[] = [
    { guid: g(1), type: "CANVAS", name: "Portada", parentIndex: { guid: g(0), position: "a" }, backgroundColor: { r: 1, g: 1, b: 1, a: 1 } },
    { guid: g(2), type: "CANVAS", name: "portada", parentIndex: { guid: g(0), position: "b" } },
    { guid: g(3), type: "CANVAS", name: "@<x>{y}", parentIndex: { guid: g(0), position: "c" }, backgroundColor: { r: 0, g: 0, b: 0, a: 0.5 } },
    { guid: g(4), type: "CANVAS", name: "Interna", internalOnly: true, parentIndex: { guid: g(0), position: "d" } },
    { guid: g(5), type: "CANVAS", name: "   ", parentIndex: { guid: g(0), position: "e" } },
  ];
  const res = convert([n("RECTANGLE", 1, "a"), n("RECTANGLE", 4, "a")], { pages });
  assert.deepEqual(res.doc.pages.map((p) => p.name), ["Portada", "portada 2", "x y", "Página 4"]);
  assert.equal(res.doc.pages[0]!.background, "#ffffff");
  assert.equal(res.doc.pages[2]!.background, undefined);
  assert.equal(res.stats.pages, 4);

  const many: K[] = Array.from({ length: 52 }, (_, i) => ({ guid: g(1000 + i), type: "CANVAS", name: `P${i}`, parentIndex: { guid: g(0), position: String.fromCharCode(33 + i) } }));
  const capped = convert([n("RECTANGLE", 1000, "a")], { pages: many });
  assert.equal(capped.doc.pages.length, 50);
  assert.ok(capped.warnings.includes("Se importaron las 50 primeras páginas de 52"));
});

test("errores: más de 200 000 capas, sin páginas o sin contenido", () => {
  const big: FigMessage = { ...message([]), nodeChangeCount: FIG_CONVERT_LIMITS.maxNodeChanges + 1 };
  assert.throws(() => figToDocument(big, { name: "x", now: NOW, images: { get: () => null } }), (e) => e instanceof FigImportError && e.message === "tiene más de 200 000 capas");
  const noPages = toFigMessage({ nodeChanges: [{ guid: g(0), type: "DOCUMENT" }] });
  assert.throws(() => figToDocument(noPages, { name: "x", now: NOW, images: { get: () => null } }), /no tiene páginas que importar/);
  assert.throws(() => figToDocument(message([]), { name: "x", now: NOW, images: { get: () => null } }), /no tiene páginas que importar/);
});

// --- Tipos de nodo (D6) ------------------------------------------------------------------------------

test("FRAME, SECTION y COMPONENT_SET: clip, radios, pinturas y nombres en una línea", () => {
  const res = convert([
    n("FRAME", 1, "a", { name: "Tarjeta\n<script>", fillPaints: [solid()], cornerRadius: 8 }),
    n("FRAME", 1, "b", { frameMaskDisabled: true, rectangleCornerRadiiIndependent: true, rectangleTopLeftCornerRadius: 4 }),
    n("SECTION", 1, "c", { fillPaints: [solid()] }),
    n("COMPONENT_SET", 1, "d"),
    n("SLICE", 1, "e"),
  ]);
  const [a, b, c, d] = roots(res);
  assert.equal(roots(res).length, 4);
  assert.deepEqual({ type: a!.type, name: a!.name, clip: a!.clip, radius: a!.radius, fill: a!.fill, width: a!.width }, { type: "frame", name: "Tarjeta <script>", clip: true, radius: 8, fill: "#ff0000", width: 100 });
  assert.equal(b!.clip, undefined);
  assert.deepEqual(b!.radius, [4, 0, 0, 0]);
  assert.equal(c!.clip, undefined);
  assert.equal(c!.fill, "#ff0000");
  assert.equal(d!.clip, true);
});

test("GROUP: solo claves de grupo; vacío se descarta", () => {
  const res = convert([
    n("GROUP", 1, "a", { opacity: 0.5, fillPaints: [solid()], blendMode: "MULTIPLY" }, 30),
    n("RECTANGLE", 30, "a", { transform: T(10, 10) }),
    n("GROUP", 1, "b", {}, 31),
  ]);
  assert.equal(roots(res).length, 1);
  const grp = roots(res)[0]!;
  assert.equal(grp.type, "group");
  assert.equal(grp.opacity, 0.5);
  assert.equal(grp.blendMode, "multiply");
  assert.equal(grp.fill, undefined);
  assert.equal(grp.width, undefined);
});

test("RECTANGLE: rect normal, image con un solo relleno de imagen, rect con imagen + borde", () => {
  const img = { type: "IMAGE", image: { hash: HASH }, imageScaleMode: "FIT" };
  const res = convert([
    n("RECTANGLE", 1, "a", { fillPaints: [solid()] }),
    n("RECTANGLE", 1, "b", { fillPaints: [img], cornerRadius: 6 }),
    n("RECTANGLE", 1, "c", { fillPaints: [img], strokePaints: [solid()], strokeWeight: 2 }),
  ], { images: { [HASH_HEX]: SRC } });
  const [a, b, c] = roots(res);
  assert.equal(a!.type, "rect");
  assert.deepEqual({ type: b!.type, src: b!.src, fit: b!.fit, radius: b!.radius }, { type: "image", src: SRC, fit: "contain", radius: 6 });
  assert.equal(c!.type, "rect");
  assert.ok(Array.isArray(c!.fill));
  assert.equal(res.stats.images, 2);
});

test("ELLIPSE (completa y en arco), LINE, STAR y REGULAR_POLYGON", () => {
  const res = convert([
    n("ELLIPSE", 1, "a", { fillPaints: [solid()] }),
    n("ELLIPSE", 1, "b", { arcData: { startingAngle: 0, endingAngle: Math.PI, innerRadius: 0 }, fillGeometry: [{ windingRule: "NONZERO", commandsBlob: 0 }] }),
    n("LINE", 1, "c", { size: { x: 80, y: 0 }, strokePaints: [solid()], strokeWeight: 2, strokeCap: "ROUND", transform: T(10, 20) }),
    n("STAR", 1, "d", { count: 7, starInnerScale: 0.5, cornerRadius: 2 }),
    n("REGULAR_POLYGON", 1, "e", { count: 99 }),
  ], { blobs: [TRI] });
  const [a, b, c, d, e] = roots(res);
  assert.equal(a!.type, "ellipse");
  assert.equal(b!.type, "path");
  assert.deepEqual({ type: c!.type, w: c!.width, h: c!.height, x: c!.x, y: c!.y, cap: c!.strokeCap, vb: c!.viewBox }, { type: "path", w: 80, h: 1, x: 10, y: 19.5, cap: "round", vb: [0, 0, 80, 1] });
  assert.deepEqual(c!.paths, [{ points: [{ x: 0, y: 0.5 }, { x: 80, y: 0.5 }] }]);
  assert.deepEqual({ type: d!.type, pc: d!.pointCount, ir: d!.innerRadius, r: d!.radius }, { type: "star", pc: 7, ir: 0.5, r: 2 });
  assert.deepEqual({ type: e!.type, pc: e!.pointCount }, { type: "polygon", pc: 60 });
});

test("VECTOR: fillGeometry, strokeGeometry relleno con el borde, varias reglas → grupo, sin geometría → aviso", () => {
  const res = convert([
    n("VECTOR", 1, "a", { fillGeometry: [{ windingRule: "ODD", commandsBlob: 0 }], fillPaints: [solid()], transform: T(5, 5) }),
    n("VECTOR", 1, "b", { strokeGeometry: [{ windingRule: "NONZERO", commandsBlob: 1 }], strokePaints: [solid({ r: 0, g: 0, b: 1, a: 1 })] }),
    n("VECTOR", 1, "c", { fillGeometry: [{ windingRule: "ODD", commandsBlob: 0 }, { windingRule: "NONZERO", commandsBlob: 1 }] }),
    n("VECTOR", 1, "d", { fillPaints: [solid()] }),
    // Sin relleno ni borde visibles Figma no guarda geometría: es invisible y se omite sin aviso.
    n("VECTOR", 1, "f", { fillPaints: [{ ...solid(), visible: false }] }),
    n("BOOLEAN_OPERATION", 1, "e", { fillGeometry: [{ commandsBlob: 0 }] }, 40),
    n("RECTANGLE", 40, "a"),
  ], { blobs: [SQUARE, TRI] });
  const [a, b, c, e] = roots(res);
  assert.equal(roots(res).length, 4);
  assert.deepEqual({ type: a!.type, rule: a!.fillRule, x: a!.x, y: a!.y, w: a!.width, vb: a!.viewBox, fill: a!.fill }, { type: "path", rule: "evenodd", x: 5, y: 5, w: 10, vb: [0, 0, 10, 10], fill: "#ff0000" });
  assert.equal(b!.fill, "#0000ff");
  assert.equal(b!.stroke, undefined);
  assert.equal(c!.type, "group");
  assert.equal(c!.children!.length, 2);
  assert.equal(e!.type, "path");
  assert.equal(e!.children, undefined);
  assert.ok(res.warnings.includes("1 operación booleana se aplanó a trazado"));
  assert.ok(res.warnings.includes("1 capa ilegible se omitió"));
});

test("VECTOR con escala en la matriz: se hornea en la geometría", () => {
  const res = convert([n("VECTOR", 1, "a", { fillGeometry: [{ commandsBlob: 0 }], transform: { m00: 2, m01: 0, m02: 1, m10: 0, m11: 3, m12: 2 } })], { blobs: [SQUARE] });
  const p = roots(res)[0]!;
  assert.deepEqual({ x: p.x, y: p.y, w: p.width, h: p.height, rot: p.rotation }, { x: 1, y: 2, w: 20, h: 30, rot: undefined });
  assert.ok(!res.warnings.some((w) => w.includes("enderezaron") || w.includes("enderezó")));
});

test("TEXT: props de figText, posición y efectos sin relleno", () => {
  const res = convert([
    n("TEXT", 1, "a", {
      textData: { characters: "Hola" }, fontName: { family: "Inter", style: "Bold" }, fontSize: 16, fillPaints: [solid()],
      textAutoResize: "WIDTH_AND_HEIGHT", transform: T(3, 4),
    }),
  ]);
  const t = roots(res)[0]!;
  assert.deepEqual({ type: t.type, text: t.text, w: t.width, x: t.x, color: t.color, weight: t.fontWeight, fill: t.fill }, { type: "text", text: "Hola", w: "hug", x: 3, color: "#ff0000", weight: 700, fill: undefined });
});

test("tipos no admitidos: aviso con los tipos; SLICE en silencio", () => {
  const res = convert([n("RECTANGLE", 1, "a"), n("STICKY", 1, "b"), n("CONNECTOR", 1, "c"), n("SLICE", 1, "d")]);
  assert.equal(roots(res).length, 1);
  assert.ok(res.warnings.includes("2 capas de un tipo no admitido se omitieron (tipos: STICKY, CONNECTOR)"));
});

test("transformación con sesgo en un rect: se endereza con aviso y conserva el centro", () => {
  const res = convert([n("RECTANGLE", 1, "a", { size: { x: 10, y: 10 }, transform: { m00: 1, m01: 1, m02: 0, m10: 0, m11: 1, m12: 0 } })]);
  const r = roots(res)[0]!;
  assert.deepEqual({ x: r.x, y: r.y, rot: r.rotation }, { x: 5, y: 0, rot: undefined });
  assert.ok(res.warnings.includes("1 capa con una transformación no admitida se enderezó"));
});

// --- Máscaras --------------------------------------------------------------------------------------

test("máscara primer hijo de un grupo: se marca tal cual", () => {
  const res = convert([
    n("GROUP", 1, "a", {}, 50),
    n("ELLIPSE", 50, "a", { mask: true }),
    n("RECTANGLE", 50, "b", { fillPaints: [solid()] }),
  ]);
  const grp = roots(res)[0]!;
  assert.equal(grp.type, "group");
  assert.deepEqual(grp.children!.map((c) => [c.type, c.mask]), [["ellipse", true], ["rect", undefined]]);
});

test("máscara en medio de un frame: máscara y hermanos de encima en «Grupo de máscara»", () => {
  const res = convert([
    n("FRAME", 1, "a", { stackMode: "HORIZONTAL" }, 51),
    n("RECTANGLE", 51, "a", { name: "abajo" }),
    n("ELLIPSE", 51, "b", { mask: true, maskType: "LUMINANCE", transform: T(20, 0) }),
    n("RECTANGLE", 51, "c", { name: "encima", transform: T(30, 5) }),
  ]);
  const kids = roots(res)[0]!.children!;
  assert.deepEqual(kids.map((k) => k.name ?? k.type), ["abajo", MASK_GROUP_NAME]);
  const wrap = kids[1]!;
  assert.deepEqual({ x: wrap.x, y: wrap.y, abs: wrap.absolute }, { x: 20, y: 0, abs: true });
  assert.deepEqual(wrap.children!.map((c) => [c.type, c.mask, c.x, c.y]), [["ellipse", true, 0, 0], ["rect", undefined, 10, 5]]);
  assert.ok(res.warnings.includes("1 máscara de luminancia se aplicó como máscara alfa"));
});

test("máscara de un tipo no admitido: su fillGeometry como path; sin geometría, oculta y aviso", () => {
  const res = convert([
    n("GROUP", 1, "a", {}, 52),
    n("FRAME", 52, "a", { mask: true, fillGeometry: [{ commandsBlob: 0 }] }),
    n("RECTANGLE", 52, "b"),
    n("GROUP", 1, "b", {}, 53),
    n("TEXT", 53, "a", { mask: true, textData: { characters: "x" } }),
    n("RECTANGLE", 53, "b"),
  ], { blobs: [SQUARE] });
  const [a, b] = roots(res);
  assert.deepEqual(a!.children!.map((c) => [c.type, c.mask]), [["path", true], ["rect", undefined]]);
  assert.equal(b!.children![0]!.visible, false);
  assert.equal(b!.children![0]!.mask, undefined);
  assert.ok(res.warnings.includes("1 máscara no se pudo aplicar"));
});

// --- Auto layout (D8b) ------------------------------------------------------------------------------

test("auto layout: modo, gap, padding, alineaciones, hug, wrap y sus hijos", () => {
  const res = convert([
    n("FRAME", 1, "a", {
      stackMode: "HORIZONTAL", stackSpacing: 8, stackHorizontalPadding: 16, stackVerticalPadding: 4,
      stackPrimaryAlignItems: "SPACE_BETWEEN", stackCounterAlignItems: "CENTER", stackPrimarySizing: "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE",
      stackWrap: "WRAP", stackCounterSpacing: 12,
    }, 60),
    n("RECTANGLE", 60, "a", { stackChildPrimaryGrow: 1, stackChildAlignSelf: "STRETCH" }),
    n("RECTANGLE", 60, "b", { stackPositioning: "ABSOLUTE", transform: T(5, 6) }),
    n("STAR", 60, "c", { stackChildPrimaryGrow: 1 }),
    n("FRAME", 1, "b", { stackMode: "VERTICAL", stackPadding: 10, stackPaddingBottom: 2, stackPrimaryAlignItems: "SPACE_EVENLY", stackCounterAlignItems: "BASELINE", stackCounterSizing: "RESIZE_TO_FIT" }),
    n("FRAME", 1, "c", { stackMode: "GRID" }),
  ]);
  const [h, v, grid] = roots(res);
  assert.deepEqual(
    { layout: h!.layout, gap: h!.gap, padding: h!.padding, justify: h!.justify, align: h!.align, width: h!.width, height: h!.height, wrap: h!.wrap },
    { layout: "horizontal", gap: 8, padding: [4, 16], justify: "between", align: "center", width: "hug", height: 50, wrap: true },
  );
  const [grow, abs, star] = h!.children!;
  // Crecer dentro de un padre hug en ese eje: tamaño fijo de Figma (fill colapsaría a 0); estirar en un eje fijo: fill.
  assert.deepEqual({ w: grow!.width, h: grow!.height }, { w: 100, h: "fill" });
  assert.deepEqual({ abs: abs!.absolute, x: abs!.x }, { abs: true, x: 5 });
  assert.equal(star!.width, 100); // los vectores necesitan números
  assert.deepEqual({ layout: v!.layout, padding: v!.padding, justify: v!.justify, align: v!.align, width: v!.width }, { layout: "vertical", padding: [10, 10, 2, 10], justify: "around", align: "baseline", width: "hug" });
  assert.equal(grid!.layout, undefined);
  assert.ok(res.warnings.includes("1 layout en cuadrícula se importó como posiciones fijas"));
  assert.ok(res.warnings.includes("1 auto layout con separación distinta entre filas: se usó la de los elementos"));
});

test("auto layout: fill dentro de un padre hug en ese eje pasa a tamaño fijo; en un eje fijo sigue fill", () => {
  const res = convert([
    // Vertical: hug en el principal (alto) y en el secundario (ancho).
    n("FRAME", 1, "a", { stackMode: "VERTICAL", stackPrimarySizing: "RESIZE_TO_FIT", stackCounterSizing: "RESIZE_TO_FIT", size: { x: 300, y: 200 } }, 70),
    n("FRAME", 70, "a", { stackChildPrimaryGrow: 1, stackChildAlignSelf: "STRETCH", size: { x: 300, y: 120 } }),
    n("TEXT", 70, "b", { stackChildAlignSelf: "STRETCH", size: { x: 300, y: 20 }, textData: { characters: "Hola" } }),
    n("RECTANGLE", 70, "c", { stackPositioning: "ABSOLUTE", size: { x: 40, y: 40 }, transform: T(280, 190) }),
    // Horizontal fijo en los dos ejes: fill se conserva.
    n("FRAME", 1, "b", { stackMode: "HORIZONTAL", size: { x: 400, y: 60 } }, 71),
    n("RECTANGLE", 71, "a", { stackChildPrimaryGrow: 1, stackChildAlignSelf: "STRETCH", size: { x: 80, y: 60 } }),
  ]);
  const [col, row] = roots(res);
  assert.deepEqual({ w: col!.width, h: col!.height }, { w: "hug", h: "hug" });
  const [grow, text, abs] = col!.children!;
  assert.deepEqual({ w: grow!.width, h: grow!.height }, { w: 300, h: 120 });
  assert.equal(text!.width, 300);
  // El hijo absoluto no cuenta para el hug ni recibe fill: conserva su caja.
  assert.deepEqual({ abs: abs!.absolute, w: abs!.width, h: abs!.height, x: abs!.x }, { abs: true, w: 40, h: 40, x: 280 });
  const [fill] = row!.children!;
  assert.deepEqual({ w: fill!.width, h: fill!.height }, { w: "fill", h: "fill" });
});

// --- Imágenes (D9b) ----------------------------------------------------------------------------------

test("figImageUses cuenta usos por hash, también en overrides", () => {
  const img = { type: "IMAGE", image: { hash: HASH } };
  const uses = figImageUses(message([
    n("RECTANGLE", 1, "a", { fillPaints: [img, img] }),
    n("INSTANCE", 1, "b", { symbolData: { symbolOverrides: [{ guidPath: { guids: [g(1)] }, fillPaints: [img] }] } }),
    n("RECTANGLE", 1, "c", { fillPaints: [img], phase: "REMOVED" }),
  ]));
  assert.deepEqual([...uses], [[HASH_HEX, 3]]);
});

test("presupuesto de imágenes por uso: lo que no cabe es marcador con aviso", () => {
  // 4 000 022 caracteres por uso: caben 3 en 16 M; el cuarto no.
  const big = "data:image/png;base64," + "A".repeat(4_000_000);
  const img = { type: "IMAGE", image: { hash: HASH } };
  const res = convert(["a", "b", "c", "d"].map((pos) => n("RECTANGLE", 1, pos, { fillPaints: [img] })), { images: { [HASH_HEX]: big } });
  assert.deepEqual(roots(res).map((r) => r.type), ["image", "image", "image", "rect"]);
  assert.equal(roots(res)[3]!.fill, "#D9D9D9");
  assert.equal(res.stats.placeholders, 1);
  assert.ok(res.warnings[0]!.startsWith("1 imagen no cabía en el documento"));
});

// --- Topes -----------------------------------------------------------------------------------------

test("tope de 20 000 nodos al abrir: lo que pasa se omite con aviso", () => {
  const nodes = Array.from({ length: FIG_CONVERT_LIMITS.maxNodes + 3 }, (_, i) => n("RECTANGLE", 1, `a${String(i).padStart(6, "0")}`));
  const res = convert(nodes);
  assert.equal(roots(res).length, FIG_CONVERT_LIMITS.maxNodes);
  assert.equal(res.stats.nodes, FIG_CONVERT_LIMITS.maxNodes);
  assert.ok(res.warnings.includes("Se omitieron 3 capas por pasar de 20 000"));
});

test("profundidad 64: lo más hondo se omite con aviso", () => {
  const nodes: K[] = [];
  let parent = 1;
  for (let d = 1; d <= 66; d++) {
    nodes.push(n("FRAME", parent, "a", {}, 5000 + d));
    parent = 5000 + d;
  }
  const res = convert(nodes);
  let depth = 0;
  for (let cur: JavNode | undefined = roots(res)[0]; cur; cur = cur.children?.[0]) depth++;
  assert.equal(depth, 64);
  assert.ok(res.warnings.includes("2 capas demasiado anidadas se omitieron (más de 64 niveles)"));
});

// --- Pegar -------------------------------------------------------------------------------------------

test("pegar: una raíz, en (x, y), sin ids y válida para insert", () => {
  const msg = message([n("RECTANGLE", 1, "a", { transform: T(300, 400), fillPaints: [solid()] })]);
  const { node, nodes, warnings } = figToPasteNode(msg, { x: 10, y: 20 });
  assert.deepEqual({ type: node.type, x: node.x, y: node.y, id: (node as { id?: string }).id }, { type: "rect", x: 10, y: 20, id: undefined });
  assert.equal(nodes, 1);
  assert.deepEqual(warnings, []);
  parseNodeInput(node);
});

test("pegar: varias raíces en «Pegado de Figma», imágenes como marcadores e instancias separadas", () => {
  const img = { type: "IMAGE", image: { hash: HASH } };
  const msg = message([
    n("SYMBOL", 2, "a", { name: "Botón", size: { x: 40, y: 20 } }, 70),
    n("TEXT", 70, "a", { textData: { characters: "OK" } }, 71),
    n("RECTANGLE", 1, "a", { transform: T(100, 100), fillPaints: [img] }),
    n("INSTANCE", 1, "b", { transform: T(150, 120), size: { x: 40, y: 20 }, symbolData: { symbolID: g(70) } }),
  ], {
    pages: [
      { guid: g(1), type: "CANVAS", name: "P", parentIndex: { guid: g(0), position: "a" } },
      { guid: g(2), type: "CANVAS", name: "Interna", internalOnly: true, parentIndex: { guid: g(0), position: "b" } },
    ],
  });
  const res = figToPasteNode(msg, { x: 0, y: 0 });
  parseNodeInput(res.node);
  assert.equal(res.node.type, "group");
  assert.equal(res.node.name, PASTE_GROUP_NAME);
  assert.deepEqual({ x: res.node.x, y: res.node.y }, { x: 0, y: 0 });
  const [rect, inst] = res.node.children!;
  assert.equal(rect!.fill, "#D9D9D9");
  assert.deepEqual({ type: inst!.type, reusable: inst!.reusable, x: inst!.x, y: inst!.y }, { type: "frame", reusable: undefined, x: 50, y: 20 });
  assert.equal(inst!.children![0]!.text, "OK");
  assert.equal(res.nodes, 4);
  assert.ok(res.warnings.includes("Las imágenes no vienen en el portapapeles de Figma: se puso 1 marcador gris. Para traerlas, importa el archivo .fig."));
});

test("pegar: 2000 nodos pasan, 2001 fallan; sin capas, error", () => {
  const make = (k: number) => message(Array.from({ length: k }, (_, i) => n("RECTANGLE", 1, `a${String(i).padStart(5, "0")}`)));
  // 1999 raíces + el grupo = 2000.
  assert.equal(figToPasteNode(make(1999), { x: 0, y: 0 }).nodes, 2000);
  assert.throws(() => figToPasteNode(make(2000), { x: 0, y: 0 }), (e) => e instanceof FigImportError && e.message === "tiene más de 2000 capas; copia menos a la vez o importa el archivo .fig");
  assert.throws(() => figToPasteNode(make(2001), { x: 0, y: 0 }), /más de 2000 capas/);
  assert.throws(() => figToPasteNode(message([]), { x: 0, y: 0 }), /no hay capas que pegar/);
  assert.throws(() => figToPasteNode(message([n("SLICE", 1, "a")]), { x: 0, y: 0 }), /no hay capas que pegar/);
});

// --- Documento completo -----------------------------------------------------------------------------

test("documento variado: pasa validateDocument sin repairDocument y meta/nombre correctos", () => {
  const res = convert([
    n("FRAME", 1, "a", { name: "Pantalla", fillPaints: [solid()], stackMode: "VERTICAL", stackSpacing: 4, effects: [{ type: "DROP_SHADOW", radius: 4, color: RED, offset: { x: 0, y: 2 }, visible: true }] }, 80),
    n("TEXT", 80, "a", { textData: { characters: "Título" }, fontName: { family: "Comic Sans MS", style: "Italic" }, fontSize: 20 }),
    n("GROUP", 80, "b", {}, 81),
    n("ELLIPSE", 81, "a", { mask: true }),
    n("VECTOR", 81, "b", { fillGeometry: [{ commandsBlob: 0 }], strokePaints: [solid()], strokeCap: "ROUND", transform: { m00: 0, m01: -1, m02: 10, m10: 1, m11: 0, m12: 0 } }),
    n("LINE", 80, "c", { strokePaints: [solid()] }),
    n("STAR", 1, "b", { visible: false, locked: true, opacity: 0.4, horizontalConstraint: "MAX", verticalConstraint: "STRETCH" }),
  ], { blobs: [SQUARE] });
  assert.equal(res.doc.name, "Prueba");
  assert.deepEqual(res.doc.meta, { createdWith: "Jav Design", createdAt: NOW, updatedAt: NOW });
  const star = roots(res)[1]!;
  assert.deepEqual({ v: star.visible, l: star.locked, o: star.opacity, cx: star.constraintX, cy: star.constraintY }, { v: false, l: true, o: 0.4, cx: "right", cy: "stretch" });
  assert.ok(res.warnings.some((w) => w.startsWith("Fuente sustituida por Inter")));
});
