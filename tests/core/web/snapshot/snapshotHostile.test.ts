import assert from "node:assert/strict";
import { test } from "node:test";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import {
  SNAPSHOT_LIMITS,
  SNAPSHOT_STYLES,
  SnapshotError,
  type SnapshotErrorCode,
  type SnapshotLimits,
} from "../../../../src/core/web/snapshot/snapshotTypes.ts";

// Dato hostil del snapshot (spec 066 · C1, fila F1-T2). El snapshot sale de una página que no controlamos: cada
// caso es una forma que la página o un cambio del protocolo podrían producir. `contract` y `tooBig` llevan a la
// reserva v1; un daño local se descarta y cuenta en `stats.dropped`.

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Raw = { documents: Record<string, Json>[]; strings: string[] };

/**
 * Snapshot mínimo válido: documento → html → body → div(class, id) → "Hola", con un layout por nodo salvo el
 * doctype, un tramo de texto y datos raros. Cadenas: ver `STRINGS`.
 */
const STRINGS = ["#document", "HTML", "BODY", "DIV", "class", "caja", "#text", "Hola", "block", "open", "before", "id", "x", "https://a.test/"];
function base(): Raw {
  const s = (v: string) => STRINGS.indexOf(v);
  const row = SNAPSHOT_STYLES.map(() => s("block"));
  return {
    strings: [...STRINGS],
    documents: [
      {
        documentURL: s("https://a.test/"),
        title: -1,
        baseURL: s("https://a.test/"),
        contentLanguage: -1,
        encodingName: -1,
        publicId: -1,
        systemId: -1,
        frameId: -1,
        scrollOffsetX: 0,
        scrollOffsetY: 10,
        contentWidth: 800,
        contentHeight: 600,
        nodes: {
          parentIndex: [-1, 0, 1, 2, 3],
          nodeType: [9, 1, 1, 1, 3],
          nodeName: [s("#document"), s("HTML"), s("BODY"), s("DIV"), s("#text")],
          nodeValue: [-1, -1, -1, -1, s("Hola")],
          backendNodeId: [1, 2, 3, 4, 5],
          attributes: [[], [], [], [s("class"), s("caja"), s("id"), s("x")], []],
          shadowRootType: { index: [], value: [] },
          textValue: { index: [], value: [] },
          inputValue: { index: [3], value: [s("Hola")] },
          inputChecked: { index: [3] },
          optionSelected: { index: [] },
          contentDocumentIndex: { index: [], value: [] },
          pseudoType: { index: [], value: [] },
          pseudoIdentifier: { index: [], value: [] },
          isClickable: { index: [3] },
          currentSourceURL: { index: [], value: [] },
          originURL: { index: [], value: [] },
        },
        layout: {
          nodeIndex: [0, 1, 2, 3, 4],
          styles: [[], row, row, row, row],
          bounds: [[0, 0, 800, 600], [0, 0, 800, 600], [0, 0, 800, 600], [10, 10, 100, 20], [10, 10, 30, 20]],
          text: [-1, -1, -1, -1, s("Hola")],
          stackingContexts: { index: [0] },
          paintOrders: [0, 1, 1, 1, 1],
          offsetRects: [[], [], [], [10, 10, 100, 20], []],
          scrollRects: [[], [], [], [0, 0, 100, 20], []],
          clientRects: [[], [], [], [0, 0, 100, 20], []],
        },
        textBoxes: { layoutIndex: [4], bounds: [[10, 10, 30, 20]], start: [0], length: [4] },
      },
    ],
  };
}

function doc(raw: Raw): Record<string, Json> {
  return raw.documents[0]!;
}
function part(raw: Raw, key: "nodes" | "layout" | "textBoxes"): Record<string, Json> {
  return doc(raw)[key] as Record<string, Json>;
}
function expectCode(raw: unknown, code: SnapshotErrorCode, limits?: SnapshotLimits): void {
  assert.throws(
    () => readSnapshot(raw, limits),
    (e: unknown) => e instanceof SnapshotError && e.code === code,
    `se esperaba ${code}`,
  );
}

test("el snapshot base es válido", () => {
  const view = readSnapshot(base());
  const d = view.documents[0]!;
  assert.equal(d.nodes.count, 5);
  assert.equal(d.nodes.attrs[3]!.class, "caja");
  assert.equal(d.nodes.inputValue.get(3), "Hola");
  assert.ok(d.nodes.inputChecked.has(3));
  assert.equal(d.textBoxes.byLayout.get(4)?.[0], 0);
  assert.deepEqual(d.scroll, { x: 0, y: 10 });
  assert.equal(view.stats.dropped, 0);
});

// ─── Forma ────────────────────────────────────────────────────────────────────────────────────────────────────

test("entradas que no son un snapshot → contract", () => {
  for (const raw of [null, undefined, 1, "x", [], { documents: [] , strings: [] }, { strings: [] }, { documents: [] }]) {
    expectCode(raw, "contract");
  }
});

test("columnas que no son arreglos → contract", () => {
  const cases: [("nodes" | "layout" | "textBoxes"), string, Json][] = [
    ["nodes", "parentIndex", { 0: -1 }],
    ["nodes", "nodeType", "9,1,1,1,3"],
    ["nodes", "attributes", null],
    ["layout", "nodeIndex", 5],
    ["layout", "styles", {}],
    ["layout", "bounds", "0"],
    ["layout", "paintOrders", { length: 5 }],
    ["layout", "offsetRects", true],
    ["textBoxes", "start", { 0: 0 }],
  ];
  for (const [p, key, value] of cases) {
    const raw = base();
    part(raw, p)[key] = value;
    expectCode(raw, "contract");
  }
  const strings = base() as unknown as Record<string, Json>;
  strings.strings = { 0: "a" };
  expectCode(strings, "contract");
  const rareShape = base();
  part(rareShape, "nodes").inputValue = [3, 7];
  expectCode(rareShape, "contract");
  const rareCols = base();
  part(rareCols, "nodes").isClickable = { index: "3" };
  expectCode(rareCols, "contract");
});

test("filas internas con forma inesperada → contract", () => {
  const attrOdd = base();
  (part(attrOdd, "nodes").attributes as Json[][])[3] = [4, 5, 11];
  expectCode(attrOdd, "contract");
  const attrNotList = base();
  (part(attrNotList, "nodes").attributes as Json[])[3] = { class: "caja" };
  expectCode(attrNotList, "contract");
  const rect = base();
  (part(rect, "layout").bounds as Json[])[3] = [10, 10, 100];
  expectCode(rect, "contract");
  const styleRow = base();
  (part(styleRow, "layout").styles as Json[][])[3] = [8, 8, 8];
  expectCode(styleRow, "contract");
});

test("documento sin layout, sin nodos o sin tramos → contract", () => {
  for (const key of ["layout", "nodes", "textBoxes"]) {
    const raw = base();
    delete doc(raw)[key];
    expectCode(raw, "contract");
  }
  const noStacking = base();
  delete part(noStacking, "layout").stackingContexts;
  expectCode(noStacking, "contract");
  const empty = base();
  const n = part(empty, "nodes");
  for (const k of ["parentIndex", "nodeType", "nodeName", "nodeValue", "backendNodeId", "attributes"]) n[k] = [];
  const l = part(empty, "layout");
  for (const k of ["nodeIndex", "styles", "bounds", "text", "paintOrders", "offsetRects", "scrollRects", "clientRects"]) l[k] = [];
  part(empty, "textBoxes").layoutIndex = [];
  for (const k of ["bounds", "start", "length"]) part(empty, "textBoxes")[k] = [];
  expectCode(empty, "contract");
});

test("columnas de distinta longitud → contract", () => {
  const cases: [("nodes" | "layout" | "textBoxes"), string][] = [
    ["nodes", "nodeType"],
    ["nodes", "nodeName"],
    ["nodes", "backendNodeId"],
    ["nodes", "attributes"],
    ["layout", "styles"],
    ["layout", "bounds"],
    ["layout", "text"],
    ["layout", "paintOrders"],
    ["layout", "clientRects"],
    ["textBoxes", "bounds"],
    ["textBoxes", "length"],
  ];
  for (const [p, key] of cases) {
    const raw = base();
    (part(raw, p)[key] as Json[]).pop();
    expectCode(raw, "contract");
  }
  const rare = base();
  part(rare, "nodes").inputValue = { index: [3, 2], value: [7] };
  expectCode(rare, "contract");
});

// ─── Índices ──────────────────────────────────────────────────────────────────────────────────────────────────

test("parentIndex hacia delante, en ciclo, a sí mismo o raíz con padre → contract", () => {
  for (const parents of [
    [-1, 0, 3, 2, 3], // hacia delante (2 → 3)
    [-1, 2, 1, 2, 3], // ciclo 1 ↔ 2
    [-1, 0, 2, 2, 3], // a sí mismo
    [0, 0, 1, 2, 3], // raíz con padre
    [-1, 0, 1, -1, 3], // segunda raíz
    [-1, 0, 1, 2, 1.5], // no entero
    [-1, 0, 1, 2, "3"],
  ]) {
    const raw = base();
    part(raw, "nodes").parentIndex = parents;
    expectCode(raw, "contract");
  }
});

test("índices de cadenas negativos o fuera de rango → contract", () => {
  const len = STRINGS.length;
  const cases: [("nodes" | "layout"), string, number, Json][] = [
    ["nodes", "nodeName", 2, -2],
    ["nodes", "nodeName", 2, len],
    ["nodes", "nodeValue", 4, 1e9],
    ["layout", "text", 4, -5],
    ["layout", "text", 4, len + 1],
  ];
  for (const [p, key, i, v] of cases) {
    const raw = base();
    (part(raw, p)[key] as Json[])[i] = v;
    expectCode(raw, "contract");
  }
  const attr = base();
  (part(attr, "nodes").attributes as Json[][])[3] = [len, 5];
  expectCode(attr, "contract");
  const style = base();
  ((part(style, "layout").styles as Json[][])[3] as Json[])[0] = -7;
  expectCode(style, "contract");
  const url = base();
  doc(url).documentURL = len;
  expectCode(url, "contract");
  const rareValue = base();
  part(rareValue, "nodes").inputValue = { index: [3], value: [len] };
  expectCode(rareValue, "contract");
});

test("índices de nodo y de layout fuera de rango → contract", () => {
  for (const v of [-1, 5, 99]) {
    const raw = base();
    (part(raw, "layout").nodeIndex as Json[])[3] = v;
    expectCode(raw, "contract");
  }
  for (const v of [-1, 5]) {
    const raw = base();
    part(raw, "textBoxes").layoutIndex = [v];
    expectCode(raw, "contract");
  }
  for (const [col, v] of [["nodeType", 0], ["nodeType", 300], ["backendNodeId", 0], ["backendNodeId", -4], ["backendNodeId", 2 ** 40]] as const) {
    const raw = base();
    (part(raw, "nodes")[col] as Json[])[2] = v;
    expectCode(raw, "contract");
  }
});

test("datos raros con nodo negativo, fuera de rango o repetido se descartan", () => {
  const raw = base();
  const n = part(raw, "nodes");
  n.inputValue = { index: [-1, 3, 3, 5, 99], value: [7, 7, 5, 7, 7] };
  n.inputChecked = { index: [-3, 3, 5, 3] };
  part(raw, "layout").stackingContexts = { index: [0, 5, -1] };
  const view = readSnapshot(raw);
  const d = view.documents[0]!;
  assert.deepEqual([...d.nodes.inputValue], [[3, "Hola"]], "el primero gana");
  assert.deepEqual([...d.nodes.inputChecked], [3]);
  assert.deepEqual([...d.layout.stackingContexts], [0]);
  assert.equal(view.stats.dropped, 4 + 3 + 2);
});

test("datos raros fuera de catálogo se descartan", () => {
  const raw = base();
  const s = (v: string) => raw.strings.indexOf(v);
  raw.strings.push("escalofrío", "x".repeat(SNAPSHOT_LIMITS.maxPseudoChars + 1), "BEFORE");
  const bad = raw.strings.length - 3;
  const n = part(raw, "nodes");
  n.shadowRootType = { index: [1, 2], value: [s("open"), bad] };
  n.pseudoType = { index: [1, 2, 3], value: [s("before"), bad + 1, bad + 2] };
  n.pseudoIdentifier = { index: [1], value: [bad + 1] };
  const view = readSnapshot(raw);
  const d = view.documents[0]!;
  assert.deepEqual([...d.nodes.shadowRootType], [[1, "open"]]);
  assert.deepEqual([...d.nodes.pseudoType], [[1, "before"]]);
  assert.equal(d.nodes.pseudoIdentifier.size, 0);
  assert.equal(view.stats.dropped, 1 + 2 + 1);
});

test("marcos: solo hacia delante y cada documento una vez (sin ciclos ni multiplicación)", () => {
  const raw = base();
  const second = JSON.parse(JSON.stringify(doc(raw))) as Record<string, Json>;
  const third = JSON.parse(JSON.stringify(doc(raw))) as Record<string, Json>;
  raw.documents.push(second, third);
  part(raw, "nodes").contentDocumentIndex = { index: [3, 2, 1], value: [1, 1, 0] };
  (second.nodes as Record<string, Json>).contentDocumentIndex = { index: [3, 2], value: [0, 2] };
  const view = readSnapshot(raw);
  assert.deepEqual([...view.documents[0]!.nodes.contentDocument], [[3, 1]]);
  assert.deepEqual([...view.documents[1]!.nodes.contentDocument], [[2, 2]]);
  assert.equal(view.stats.dropped, 3);
});

// ─── Claves reservadas ────────────────────────────────────────────────────────────────────────────────────────

test("__proto__ en strings: como valor es dato; como nombre de atributo se descarta", () => {
  const raw = base();
  raw.strings.push("__proto__", "constructor", "prototype", "polucion");
  const [proto, ctor, prot, val] = [raw.strings.length - 4, raw.strings.length - 3, raw.strings.length - 2, raw.strings.length - 1];
  const n = part(raw, "nodes");
  (n.attributes as Json[][])[3] = [proto, val, ctor, val, prot, val, 4, proto, 4, val, 6, ctor];
  n.nodeValue = [-1, -1, -1, -1, proto];
  const view = readSnapshot(raw);
  const a = view.documents[0]!.nodes.attrs[3]!;
  assert.equal(Object.getPrototypeOf(a), null);
  assert.deepEqual(Object.keys(a).sort(), ["#text", "class"]);
  assert.equal(a.class, "__proto__", "el primer class gana; el valor reservado es solo dato");
  assert.equal(Object.hasOwn(a, "__proto__"), false);
  assert.equal(view.documents[0]!.nodes.value[4], "__proto__");
  assert.equal(view.stats.dropped, 3 + 1, "tres nombres reservados y un class repetido");
  assert.equal(({} as Record<string, unknown>).polucion, undefined, "Object.prototype intacto");
});

test("__proto__ como clave del JSON no se lee ni contamina", () => {
  const text = JSON.stringify(base())
    .replace('"documents":', '"__proto__":{"polucion":1},"documents":')
    .replace('"nodes":{', '"nodes":{"__proto__":{"parentIndex":[0]},"constructor":{"x":1},');
  const raw = JSON.parse(text) as unknown;
  const view = readSnapshot(raw);
  assert.equal(view.documents[0]!.nodes.parent[0], -1);
  assert.equal(({} as Record<string, unknown>).polucion, undefined);

  // Con las columnas solo detrás de `__proto__`, no existen: contract.
  const hiddenRaw = base();
  const nodesJson = JSON.stringify(part(hiddenRaw, "nodes"));
  doc(hiddenRaw).nodes = "MARCA";
  const hidden = JSON.parse(JSON.stringify(hiddenRaw).replace('"MARCA"', `{"__proto__":${nodesJson}}`)) as unknown;
  expectCode(hidden, "contract");
  // Campos heredados del prototipo no cuentan como propios.
  const inherited = base();
  const layout = Object.create(part(inherited, "layout")) as Record<string, Json>;
  doc(inherited).layout = layout;
  expectCode(inherited, "contract");
});

// ─── Números ──────────────────────────────────────────────────────────────────────────────────────────────────

test("NaN, Infinity y no números en bounds → contract", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "10", null]) {
    for (const p of ["layout", "textBoxes"] as const) {
      const raw = base();
      const bounds = part(raw, p).bounds as unknown[][];
      bounds[0]![1] = bad;
      expectCode(raw, "contract");
    }
  }
  const rect = base();
  (part(rect, "layout").clientRects as unknown[][])[3]![0] = Number.NaN;
  expectCode(rect, "contract");
  const scroll = base();
  (doc(scroll) as Record<string, unknown>).scrollOffsetY = Number.NaN;
  expectCode(scroll, "contract");
});

test("1e308 y medidas negativas se acotan a WEB_MAX_COORD", () => {
  const raw = base();
  (part(raw, "layout").bounds as Json[])[3] = [1e308, -1e308, 1e308, -50];
  (part(raw, "textBoxes").bounds as Json[])[0] = [-1e308, 1e308, -1, 1e308];
  doc(raw).contentHeight = 1e308;
  const d = readSnapshot(raw).documents[0]!;
  const max = SNAPSHOT_LIMITS.maxCoord;
  assert.deepEqual(d.layout.bounds[3], { x: max, y: -max, w: max, h: 0 });
  assert.deepEqual(d.textBoxes.bounds[0], { x: -max, y: max, w: 0, h: max });
  assert.equal(d.content.h, max);
});

test("paintOrders no enteros o negativos → contract", () => {
  for (const v of [-1, 0.5, 1e308, "1"]) {
    const raw = base();
    (part(raw, "layout").paintOrders as Json[])[2] = v;
    expectCode(raw, "contract");
  }
});

// ─── Texto ────────────────────────────────────────────────────────────────────────────────────────────────────

test("textBoxes fuera del texto de su layout → contract", () => {
  for (const [start, length, layoutIndex] of [
    [0, 5, 4], // pasa del final de «Hola»
    [4, 1, 4],
    [5, 0, 4], // empieza después del final
    [-1, 2, 4],
    [0, -1, 4],
    [0, 1, 3], // layout sin texto
    [0.5, 1, 4],
  ]) {
    const raw = base();
    Object.assign(part(raw, "textBoxes"), { layoutIndex: [layoutIndex], start: [start], length: [length] });
    expectCode(raw, "contract");
  }
  const edge = base();
  Object.assign(part(edge, "textBoxes"), { start: [4], length: [0] });
  assert.equal(readSnapshot(edge).documents[0]!.textBoxes.start[0], 4, "un tramo vacío al final es válido");
});

// ─── Topes ────────────────────────────────────────────────────────────────────────────────────────────────────

test("2 M + 1 cadenas → tooBig antes de mirarlas", () => {
  const raw = base() as unknown as { documents: Json[]; strings: unknown[] };
  // Ninguna es cadena: si el lector las recorriera antes del tope, saldría `contract`.
  raw.strings = new Array(SNAPSHOT_LIMITS.maxStrings + 1).fill(0);
  expectCode(raw, "tooBig");
});

test("cadena de más de 1 M caracteres → tooBig; algo que no es cadena → contract", () => {
  const long = base();
  long.strings.push("a".repeat(SNAPSHOT_LIMITS.maxStringChars + 1));
  expectCode(long, "tooBig");
  const exact = base();
  exact.strings.push("a".repeat(SNAPSHOT_LIMITS.maxStringChars));
  readSnapshot(exact);
  const notString = base() as unknown as { strings: unknown[] };
  notString.strings.push({ toString: "x" });
  expectCode(notString, "contract");
});

test("topes de documentos, nodos, layouts y tramos → tooBig antes de leer columnas", () => {
  const small = (patch: Partial<SnapshotLimits>): SnapshotLimits => ({ ...SNAPSHOT_LIMITS, ...patch });
  expectCode(base(), "tooBig", small({ maxNodes: 4 }));
  expectCode(base(), "tooBig", small({ maxLayouts: 4 }));
  expectCode(base(), "tooBig", small({ maxTextBoxes: 0 }));
  expectCode(base(), "tooBig", small({ maxStrings: STRINGS.length - 1 }));
  expectCode(base(), "tooBig", small({ maxStringChars: 3 }));
  const many = base();
  for (let i = 0; i < SNAPSHOT_LIMITS.maxDocuments; i++) many.documents.push(doc(base()));
  expectCode(many, "tooBig");
  // El tope de nodos suma todos los documentos aunque una columna posterior sea basura.
  const sum = base();
  sum.documents.push(doc(base()));
  part(sum, "nodes").nodeType = "basura";
  expectCode(sum, "tooBig", small({ maxNodes: 9 }));
});

test("atributos por encima del tope se truncan y cuentan como descartados", () => {
  const raw = base();
  const pairs: number[] = [];
  for (let i = 0; i < 5; i++) {
    raw.strings.push(`data-a${i}`);
    pairs.push(raw.strings.length - 1, 5);
  }
  (part(raw, "nodes").attributes as Json[])[3] = pairs;
  const view = readSnapshot(raw, { ...SNAPSHOT_LIMITS, maxAttributes: 3 });
  assert.deepEqual(Object.keys(view.documents[0]!.nodes.attrs[3]!), ["data-a0", "data-a1", "data-a2"]);
  assert.equal(view.stats.dropped, 2);
});

test("los mensajes de error nunca llevan texto de la página", () => {
  const raw = base();
  const canary = "CANARIO-066-lector";
  raw.strings.push(canary);
  (part(raw, "nodes").nodeName as Json[])[2] = raw.strings.length + 5;
  (part(raw, "textBoxes").start as Json[])[0] = canary.length;
  try {
    readSnapshot(raw);
    assert.fail("debía fallar");
  } catch (e) {
    assert.ok(e instanceof SnapshotError);
    assert.ok(!e.message.includes(canary));
  }
});

// ─── Tiempo orientativo ───────────────────────────────────────────────────────────────────────────────────────

test("tiempo orientativo con ~50 000 elementos (sin umbral)", () => {
  const ELEMENTS = 50_000;
  const strings = ["#document", "DIV", "#text", "class", "fila", "texto de prueba", "block", "16px"];
  const row = SNAPSHOT_STYLES.map((_, k) => (k % 2 === 0 ? 6 : 7));
  const parentIndex = [-1], nodeType = [9], nodeName = [0], nodeValue = [-1], backendNodeId = [1];
  const attributes: number[][] = [[]];
  const nodeIndex = [0], styles: number[][] = [[]], bounds: number[][] = [[0, 0, 1440, 900]], text = [-1], paintOrders = [0];
  const rects: number[][] = [[]];
  const tbLayout: number[] = [], tbBounds: number[][] = [], tbStart: number[] = [], tbLength: number[] = [];
  for (let e = 0; e < ELEMENTS; e++) {
    // Un div (hijo del anterior cada 50, para profundidad acotada) y su texto.
    const div = parentIndex.length;
    parentIndex.push(e % 50 === 0 ? 0 : div - 2);
    nodeType.push(1);
    nodeName.push(1);
    nodeValue.push(-1);
    backendNodeId.push(div + 1);
    attributes.push([3, 4]);
    nodeIndex.push(div);
    styles.push(row);
    bounds.push([0, e * 20, 1440, 20]);
    text.push(-1);
    paintOrders.push(1);
    rects.push([0, 0, 1440, 20]);
    const t = parentIndex.length;
    parentIndex.push(div);
    nodeType.push(3);
    nodeName.push(2);
    nodeValue.push(5);
    backendNodeId.push(t + 1);
    attributes.push([]);
    tbLayout.push(nodeIndex.length);
    nodeIndex.push(t);
    styles.push([]);
    bounds.push([0, e * 20, 120, 20]);
    text.push(5);
    paintOrders.push(1);
    rects.push([]);
    tbBounds.push([0, e * 20, 120, 20]);
    tbStart.push(0);
    tbLength.push(strings[5]!.length);
  }
  const raw = {
    strings,
    documents: [
      {
        documentURL: -1, title: -1, baseURL: -1, contentLanguage: -1, encodingName: -1, publicId: -1, systemId: -1, frameId: -1,
        nodes: { parentIndex, nodeType, nodeName, nodeValue, backendNodeId, attributes, isClickable: { index: [1, 3, 5] } },
        layout: { nodeIndex, styles, bounds, text, stackingContexts: { index: [0] }, paintOrders, offsetRects: rects, clientRects: rects },
        textBoxes: { layoutIndex: tbLayout, bounds: tbBounds, start: tbStart, length: tbLength },
      },
    ],
  };
  // Como en el worker: entra por `JSON.parse`, que no se cuenta.
  const parsed = JSON.parse(JSON.stringify(raw)) as unknown;
  readSnapshot(parsed); // calentamiento
  const t0 = performance.now();
  const view = readSnapshot(parsed);
  const ms = performance.now() - t0;
  assert.equal(view.stats.nodes, ELEMENTS * 2 + 1);
  assert.equal(view.documents[0]!.textBoxes.count, ELEMENTS);
  console.log(`readSnapshot: ${ELEMENTS} elementos (${view.stats.nodes} nodos, ${view.stats.layouts} layouts) en ${ms.toFixed(1)} ms`);
});
