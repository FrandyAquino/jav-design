import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveNode, enterInstance, patchesFor } from "../../../src/core/figma/figComponents.ts";
import { figToDocument, figToPasteNode } from "../../../src/core/figma/figConvert.ts";
import { EMPTY_INSTANCE_FILL } from "../../../src/core/figma/figPaints.ts";
import { toFigMessage, toFigNode, type FigNode, type KiwiValue } from "../../../src/core/figma/figTypes.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";
import { parseNodeInput, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

type K = { [key: string]: KiwiValue };
const g = (localID: number) => ({ sessionID: 1, localID });
const T = (x = 0, y = 0): K => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const BLUE = { type: "SOLID", color: { r: 0, g: 0, b: 1, a: 1 } };
const RED = { type: "SOLID", color: { r: 1, g: 0, b: 0, a: 1 } };
const path = (...ids: number[]): K => ({ guids: ids.map(g) });

function n(id: number, type: string, parent: number, position: string, extra: K = {}): K {
  return { guid: g(id), type, parentIndex: { guid: g(parent), position }, size: { x: 100, y: 40 }, transform: T(), ...extra };
}

/** Página 1 (pública) y 2 (interna). Instancias antes que sus componentes: se resuelven en la fase 2. */
const COMPONENTS: K[] = [
  n(10, "SYMBOL", 1, "z1", { name: "Botón", fillPaints: [RED] }),
  n(11, "TEXT", 10, "b", { name: "Etiqueta", textData: { characters: "Aceptar" }, fontName: { family: "Inter", style: "Regular" }, fontSize: 14, fillPaints: [RED], transform: T(10, 10), size: { x: 80, y: 20 } }),
  n(12, "RECTANGLE", 10, "a", { name: "Fondo", fillPaints: [RED] }),
  n(20, "SYMBOL", 1, "z2", { name: "Tarjeta", size: { x: 200, y: 100 } }),
  n(21, "INSTANCE", 20, "a", { name: "Botón interno", symbolData: { symbolID: g(10) }, transform: T(10, 10) }),
  n(40, "SYMBOL", 2, "a", { name: "Interno", size: { x: 50, y: 50 } }),
  n(41, "ELLIPSE", 40, "a", { size: { x: 50, y: 50 } }),
];

function convert(instances: K[]) {
  const msg = toFigMessage({
    nodeChanges: [
      { guid: g(0), type: "DOCUMENT" },
      { guid: g(1), type: "CANVAS", name: "Componentes", parentIndex: { guid: g(0), position: "a" } },
      { guid: g(2), type: "CANVAS", name: "Interna", internalOnly: true, parentIndex: { guid: g(0), position: "b" } },
      ...COMPONENTS,
      ...instances,
    ],
  });
  const res = figToDocument(msg, { name: "C", now: "2026-11-01T00:00:00.000Z", images: { get: () => null } });
  const json = JSON.stringify(res.doc);
  validateDocument(JSON.parse(json));
  assert.deepEqual(repairDocument(JSON.parse(json)), []);
  return res;
}
const byName = (doc: JavDocument, name: string): JavNode => {
  const hit = doc.pages[0]!.children.find((c) => c.name === name);
  assert.ok(hit, `falta ${name}`);
  return hit;
};
const findText = (root: JavNode): JavNode | undefined => {
  if (root.type === "text") return root;
  for (const c of root.children ?? []) {
    const t = findText(c);
    if (t) return t;
  }
  return undefined;
};

test("componentes: SYMBOL → frame reusable en su página; el de la página interna no se importa", () => {
  const { doc } = convert([]);
  const boton = byName(doc, "Botón");
  assert.deepEqual({ type: boton.type, reusable: boton.reusable }, { type: "frame", reusable: true });
  assert.equal(doc.pages.length, 1);
  // Dentro de Tarjeta, la instancia del Botón (mismo tamaño, sin overrides) es real.
  const inner = byName(doc, "Tarjeta").children![0]!;
  assert.deepEqual({ type: inner.type, ref: inner.ref }, { type: "instance", ref: boton.id });
});

test("instancia fiel con overrides de texto y relleno (y anidados a/b)", () => {
  const res = convert([
    n(30, "INSTANCE", 1, "a", {
      name: "Enviar", symbolData: { symbolID: g(10), symbolOverrides: [
        { guidPath: path(11), textData: { characters: "Enviar" } },
        { guidPath: path(12), fillPaints: [BLUE] },
        { guidPath: path(11), fillPaints: [BLUE], visible: true },
      ] },
    }),
    n(31, "INSTANCE", 1, "b", { name: "Tarjeta A", size: { x: 200, y: 100 }, symbolData: { symbolID: g(20), symbolOverrides: [{ guidPath: path(21, 11), textData: { characters: "Anidado" } }] } }),
  ]);
  const { doc } = res;
  const boton = byName(doc, "Botón"), tarjeta = byName(doc, "Tarjeta");
  const label = boton.children!.find((c) => c.name === "Etiqueta")!, bg = boton.children!.find((c) => c.name === "Fondo")!;
  const inner = tarjeta.children![0]!;

  const i1 = byName(doc, "Enviar");
  assert.equal(i1.type, "instance");
  assert.equal(i1.ref, boton.id);
  assert.deepEqual(i1.overrides, { [label.id]: { text: "Enviar", color: "#0000ff", visible: true }, [bg.id]: { fill: "#0000ff" } });
  const expanded = expandInstance(doc, i1)!;
  assert.equal(findText(expanded)!.text, "Enviar");

  const i2 = byName(doc, "Tarjeta A");
  assert.deepEqual({ type: i2.type, ref: i2.ref }, { type: "instance", ref: tarjeta.id });
  assert.deepEqual(i2.overrides, { [`${inner.id}/${label.id}`]: { text: "Anidado" } });
  assert.equal(findText(expandInstance(doc, i2)!)!.text, "Anidado");
  assert.ok(!res.warnings.some((w) => w.includes("separ")));
});

test("instancia redimensionada → separada con symbolOverrides y después derivedSymbolData", () => {
  const res = convert([
    n(32, "INSTANCE", 1, "c", {
      name: "Grande", size: { x: 150, y: 40 }, transform: T(500, 0),
      symbolData: { symbolID: g(10), symbolOverrides: [{ guidPath: path(11), textData: { characters: "Grande" } }] },
      derivedSymbolData: [{ guidPath: path(11), size: { x: 130, y: 20 }, transform: T(10, 10) }, { guidPath: path(12), size: { x: 150, y: 40 } }],
    }),
  ]);
  const boton = byName(res.doc, "Botón");
  const f = byName(res.doc, "Grande");
  assert.deepEqual({ type: f.type, w: f.width, h: f.height, x: f.x, ref: f.ref, fill: f.fill }, { type: "frame", w: 150, h: 40, x: 500, ref: undefined, fill: "#ff0000" });
  const label = findText(f)!;
  assert.equal(label.text, "Grande");
  assert.equal(label.width, 130);
  assert.equal(f.children!.find((c) => c.type === "rect")!.width, 150);
  // Ids nuevos: nada del contenido separado repite ids del componente.
  const compIds = new Set(boton.children!.map((c) => c.id));
  for (const c of f.children!) assert.ok(!compIds.has(c.id));
  assert.ok(res.warnings.includes("1 instancia se separó de su componente (tamaño, intercambios u overrides que Jav no admite)"));
});

test("intercambio, override no admitido y pinturas propias distintas → separadas", () => {
  const res = convert([
    n(33, "INSTANCE", 1, "d", { name: "Cambiada", symbolData: { symbolID: g(10) }, overriddenSymbolID: g(20), size: { x: 200, y: 100 } }),
    n(36, "INSTANCE", 1, "e", { name: "Fuente", symbolData: { symbolID: g(10), symbolOverrides: [{ guidPath: path(11), fontSize: 30 }] } }),
    n(37, "INSTANCE", 1, "f", { name: "Pintada", fillPaints: [BLUE], symbolData: { symbolID: g(10) } }),
    n(38, "INSTANCE", 1, "g", { name: "Swap dentro", symbolData: { symbolID: g(20), symbolOverrides: [{ guidPath: path(21), overriddenSymbolID: g(40) }] }, size: { x: 200, y: 100 } }),
  ]);
  const swapped = byName(res.doc, "Cambiada");
  assert.equal(swapped.type, "frame");
  // El contenido es el de Tarjeta (el intercambio), con su Botón interno también separado.
  assert.equal(swapped.children![0]!.name, "Botón interno");
  assert.equal(swapped.children![0]!.type, "frame");
  assert.equal(findText(swapped.children![0]!)!.text, "Aceptar");
  assert.equal(byName(res.doc, "Fuente").type, "frame");
  const pintada = byName(res.doc, "Pintada");
  assert.deepEqual({ type: pintada.type, fill: pintada.fill }, { type: "frame", fill: "#0000ff" });
  const swapInside = byName(res.doc, "Swap dentro");
  assert.equal(swapInside.children![0]!.children![0]!.type, "ellipse");
  assert.ok(res.warnings.includes("4 instancias se separaron de su componente (tamaño, intercambios u overrides que Jav no admite)"));
});

test("componente que falta → frame vacío gris; solo en la página interna → separada con su contenido", () => {
  const res = convert([
    n(34, "INSTANCE", 1, "h", { name: "Perdida", symbolData: { symbolID: g(999) }, size: { x: 30, y: 30 } }),
    n(35, "INSTANCE", 1, "i", { name: "De la interna", symbolData: { symbolID: g(40) }, size: { x: 50, y: 50 } }),
  ]);
  const lost = byName(res.doc, "Perdida");
  assert.deepEqual({ type: lost.type, fill: lost.fill, w: lost.width, children: lost.children }, { type: "frame", fill: EMPTY_INSTANCE_FILL, w: 30, children: undefined });
  const internal = byName(res.doc, "De la interna");
  assert.equal(internal.type, "frame");
  assert.equal(internal.children![0]!.type, "ellipse");
  assert.ok(res.warnings.includes("1 instancia de un componente que no está en el archivo se dejó vacía"));
});

test("profundidad de instancias: un ciclo de componentes no se recorre sin fin", () => {
  const res = convert([
    n(50, "SYMBOL", 1, "y1", { name: "A", size: { x: 10, y: 10 } }),
    n(51, "INSTANCE", 50, "a", { symbolData: { symbolID: g(52) }, size: { x: 99, y: 10 } }),
    n(52, "SYMBOL", 1, "y2", { name: "B", size: { x: 10, y: 10 } }),
    n(53, "INSTANCE", 52, "a", { symbolData: { symbolID: g(50) }, size: { x: 99, y: 10 } }),
  ]);
  assert.ok(byName(res.doc, "A"));
  assert.ok(res.warnings.some((w) => w.includes("se dej")));
});

test("al pegar, todas las instancias se separan (también las fieles)", () => {
  const msg = toFigMessage({
    nodeChanges: [
      { guid: g(0), type: "DOCUMENT" },
      { guid: g(1), type: "CANVAS", name: "P", parentIndex: { guid: g(0), position: "a" } },
      { guid: g(2), type: "CANVAS", name: "I", internalOnly: true, parentIndex: { guid: g(0), position: "b" } },
      ...COMPONENTS.map((c) => (c.guid as { localID: number }).localID === 10 || (c.guid as { localID: number }).localID === 20 ? { ...c, parentIndex: { guid: g(2), position: "q" } } : c),
      n(30, "INSTANCE", 1, "a", { name: "Copia", symbolData: { symbolID: g(10), symbolOverrides: [{ guidPath: path(11), textData: { characters: "Pegado" } }] } }),
    ],
  });
  const { node, warnings } = figToPasteNode(msg, { x: 0, y: 0 });
  parseNodeInput(node);
  assert.deepEqual({ type: node.type, ref: node.ref, name: node.name }, { type: "frame", ref: undefined, name: "Copia" });
  assert.equal(findText(node as JavNode)!.text, "Pegado");
  assert.ok(!warnings.some((w) => w.includes("separ")));
});

test("ámbito: los overrides de fuera ganan a los de dentro; symbolOverrides antes que derivedSymbolData", () => {
  const node = (k: K) => toFigNode(k) as FigNode;
  const outer = node(n(1, "INSTANCE", 0, "a", {
    symbolData: { symbolOverrides: [{ guidPath: path(5, 6), name: "fuera" }] },
    derivedSymbolData: [{ guidPath: path(5, 6), size: { x: 1, y: 2 } }],
  }));
  const s1 = enterInstance(null, outer, outer);
  const nested = node(n(5, "INSTANCE", 0, "a", { symbolData: { symbolOverrides: [{ guidPath: path(6), name: "dentro", opacity: 0.5 }] } }));
  const s2 = enterInstance(s1, nested, effectiveNode(nested, s1));
  const target = node(n(6, "TEXT", 0, "a", { name: "original" }));
  assert.equal(patchesFor(s2, target).length, 3);
  const eff = effectiveNode(target, s2);
  assert.deepEqual({ name: eff.name, opacity: eff.opacity, size: eff.size }, { name: "fuera", opacity: 0.5, size: { x: 1, y: 2 } });
});
