import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import { webFontOf } from "../../../../src/core/web/snapshot/snapshotStyle.ts";
import {
  domChildrenOf,
  isSecretField,
  isTextExcluded,
  selectNeedsHelper,
  layoutsOfNode,
  textBlockOf,
  textLeavesOf,
  webFieldOf,
} from "../../../../src/core/web/snapshot/snapshotText.ts";
import { SNAPSHOT_NODE_TYPE, SNAPSHOT_STYLES, type SnapshotDocument, type SnapshotStyle } from "../../../../src/core/web/snapshot/snapshotTypes.ts";
import { WEB_SECRET_MASK } from "../../../../src/core/web/webTree.ts";

// Tramos de texto, campos vivos y contraseñas (spec 066 · F1-T4, C2). Vistas sintéticas con la forma cruda de CDP
// leídas con `readSnapshot` y snapshots reales grabados con Chrome.

type Rect = [number, number, number, number];
interface Box {
  start: number;
  length: number;
  bounds: Rect;
}
interface L {
  bounds: Rect;
  text?: string;
  style?: Partial<Record<SnapshotStyle, string>> | null;
  boxes?: Box[];
}
interface N {
  parent: number;
  name: string;
  type?: number;
  value?: string;
  attrs?: Record<string, string>;
  layouts?: L[];
  inputValue?: string;
  textValue?: string;
  checked?: boolean;
  selected?: boolean;
  shadow?: "open" | "closed" | "user-agent";
  pseudo?: string;
}

const BASE_STYLE: Partial<Record<SnapshotStyle, string>> = {
  display: "inline",
  opacity: "1",
  color: "rgb(28, 35, 48)",
  "font-family": "Inter, sans-serif",
  "font-size": "16px",
  "font-weight": "400",
  "font-style": "normal",
  "line-height": "18px",
  "letter-spacing": "normal",
  "text-align": "start",
  "white-space": "normal",
  "-webkit-text-security": "none",
};

/** Snapshot crudo (nodo 0 = documento) → vista validada por `readSnapshot`. */
function view(nodes: N[]): SnapshotDocument {
  const strings: string[] = [];
  const s = (v: string) => {
    const at = strings.indexOf(v);
    if (at >= 0) return at;
    strings.push(v);
    return strings.length - 1;
  };
  const all: N[] = [{ parent: -1, name: "#document", type: 9 }, ...nodes];
  const layout = { nodeIndex: [] as number[], styles: [] as number[][], bounds: [] as Rect[], text: [] as number[] };
  const tb = { layoutIndex: [] as number[], bounds: [] as Rect[], start: [] as number[], length: [] as number[] };
  const rs = () => ({ index: [] as number[], value: [] as number[] });
  const rb = () => ({ index: [] as number[] });
  const rare = { shadowRootType: rs(), textValue: rs(), inputValue: rs(), pseudoType: rs(), inputChecked: rb(), optionSelected: rb() };
  all.forEach((n, i) => {
    if (n.shadow) { rare.shadowRootType.index.push(i); rare.shadowRootType.value.push(s(n.shadow)); }
    if (n.pseudo) { rare.pseudoType.index.push(i); rare.pseudoType.value.push(s(n.pseudo)); }
    if (n.inputValue !== undefined) { rare.inputValue.index.push(i); rare.inputValue.value.push(s(n.inputValue)); }
    if (n.textValue !== undefined) { rare.textValue.index.push(i); rare.textValue.value.push(s(n.textValue)); }
    if (n.checked) rare.inputChecked.index.push(i);
    if (n.selected) rare.optionSelected.index.push(i);
    for (const l of n.layouts ?? []) {
      const at = layout.nodeIndex.length;
      layout.nodeIndex.push(i);
      const st = l.style === null ? null : { ...BASE_STYLE, ...l.style };
      layout.styles.push(st ? SNAPSHOT_STYLES.map((p) => s(st[p] ?? "")) : []);
      layout.bounds.push(l.bounds);
      layout.text.push(l.text ? s(l.text) : -1);
      for (const b of l.boxes ?? []) {
        tb.layoutIndex.push(at);
        tb.bounds.push(b.bounds);
        tb.start.push(b.start);
        tb.length.push(b.length);
      }
    }
  });
  const raw = {
    documents: [
      {
        documentURL: s("https://a.test/"), title: -1, baseURL: -1, contentLanguage: -1, encodingName: -1, publicId: -1, systemId: -1, frameId: -1,
        nodes: {
          parentIndex: all.map((n) => n.parent),
          nodeType: all.map((n) => n.type ?? 1),
          nodeName: all.map((n) => s(n.name)),
          nodeValue: all.map((n) => (n.value !== undefined ? s(n.value) : -1)),
          backendNodeId: all.map((_, i) => i + 1),
          attributes: all.map((n) => Object.entries(n.attrs ?? {}).flatMap(([k, v]) => [s(k), s(v)])),
          ...rare,
          contentDocumentIndex: rs(), pseudoIdentifier: rs(), isClickable: rb(), currentSourceURL: rs(), originURL: rs(),
        },
        layout: { ...layout, stackingContexts: { index: [] }, paintOrders: layout.nodeIndex.map(() => 0) },
        textBoxes: tb,
      },
    ],
    strings,
  };
  return readSnapshot(raw).documents[0]!;
}

/** Nodo de texto con un layout y sus tramos. */
function text(parent: number, value: string, boxes: Box[], style: Partial<Record<SnapshotStyle, string>> = {}): N {
  const all = boxes.map((b) => b.bounds);
  const l = Math.min(...all.map((b) => b[0])), t = Math.min(...all.map((b) => b[1]));
  const r = Math.max(...all.map((b) => b[0] + b[2])), b = Math.max(...all.map((q) => q[1] + q[3]));
  return { parent, name: "#text", type: 3, value, layouts: [{ bounds: [l, t, r - l, b - t], text: value, style, boxes }] };
}
const el = (parent: number, name: string, style: Partial<Record<SnapshotStyle, string>> = {}, extra: Partial<N> = {}): N => ({
  parent,
  name,
  layouts: [{ bounds: [0, 0, 180, 70], style: { display: "block", ...style } }],
  ...extra,
});

const DIR = join(import.meta.dirname, "../../../fixtures/web-capture/snapshots");
function recordedRaw(name: string): { documents: unknown[]; strings: string[] } {
  return (JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8")) as { snapshot: { documents: unknown[]; strings: string[] } }).snapshot;
}
const recorded = (name: string) => readSnapshot(recordedRaw(name)).documents[0]!;
function nodeWhere(doc: SnapshotDocument, pred: (i: number) => boolean): number {
  for (let i = 0; i < doc.nodes.count; i++) if (pred(i)) return i;
  throw new Error("nodo no encontrado");
}
const byId = (doc: SnapshotDocument, id: string) => nodeWhere(doc, (i) => doc.nodes.attrs[i]!.id === id);

/** Toda la salida de texto y campos de un documento, en JSON (para buscar canarios). */
function everything(doc: SnapshotDocument): string {
  const out: unknown[] = [];
  for (let i = 0; i < doc.nodes.count; i++) {
    out.push(webFieldOf(doc, i));
    if (doc.nodes.type[i] === SNAPSHOT_NODE_TYPE.element) out.push(textBlockOf(doc, textLeavesOf(doc, i)));
    // También con todas las hojas posibles, aunque el árbol nunca las pasaría: lo excluido no sale.
    out.push(textBlockOf(doc, [i]));
  }
  return JSON.stringify(out);
}

// ─── Tramos ───────────────────────────────────────────────────────────────────────────────────────────────────

/** `<p>Confirmó la <b>visita técnica</b> para el martes por la tarde</p>` a 180 px (investigación § 3.2). */
function researchParagraph(): SnapshotDocument {
  return view([
    el(0, "P"), // 1
    text(1, "Confirmó la ", [{ start: 0, length: 12, bounds: [0, 16, 88, 18] }]), // 2
    el(1, "B", { "font-weight": "700", display: "inline" }), // 3
    text(3, "visita técnica", [
      { start: 0, length: 6, bounds: [88, 16, 42, 18] },
      { start: 7, length: 7, bounds: [0, 34, 57, 18] },
    ], { "font-weight": "700" }), // 4
    text(1, " para el martes por la tarde", [
      { start: 0, length: 15, bounds: [57, 34, 108, 18] },
      { start: 16, length: 12, bounds: [0, 52, 83, 18] },
    ]), // 5
  ]);
}

test("párrafo mixto de la investigación: un tramo por línea y estilo, 400/700", () => {
  const doc = researchParagraph();
  const block = textBlockOf(doc, textLeavesOf(doc, 1), { font: webFontOf(doc, doc.layout.firstOfNode[1]!) })!;
  assert.ok(block);
  assert.equal(block.text, "Confirmó la visita técnica para el martes por la tarde");
  assert.equal(block.mixed, false);
  assert.deepEqual(block.box, { x: 0, y: 16, w: 165, h: 54 });
  const runs = block.runs!;
  assert.deepEqual(runs.map((r) => [r.text, r.font.weight, r.box.y]), [
    ["Confirmó la", 400, 16],
    ["visita", 700, 16],
    ["técnica", 700, 34],
    ["para el martes", 400, 34],
    ["por la tarde", 400, 52],
  ]);
  // Los espacios de los bordes se quitan del texto y de la caja: el hueco (0,25 em) queda medido.
  assert.deepEqual(runs[0]!.box, { x: 0, y: 16, w: 84, h: 18 });
  assert.deepEqual(runs[3]!.box, { x: 61, y: 34, w: 104, h: 18 });
  assert.ok(runs[1]!.box.x - (runs[0]!.box.x + runs[0]!.box.w) >= 16 * 0.15, "webImport verá un espacio");
  assert.ok(runs[2]!.box.x + runs[2]!.box.w <= runs[3]!.box.x - 16 * 0.15);
});

test("un solo estilo: bloque sin tramos, con la fuente de los fragmentos", () => {
  const doc = view([
    el(0, "P", { "font-weight": "400" }),
    el(1, "SPAN", { "font-weight": "700", display: "inline" }),
    text(2, "Todo en negrita y largo", [
      { start: 0, length: 15, bounds: [0, 0, 100, 18] },
      { start: 16, length: 7, bounds: [0, 18, 60, 18] },
    ], { "font-weight": "700" }),
  ]);
  const block = textBlockOf(doc, textLeavesOf(doc, 1), { font: webFontOf(doc, doc.layout.firstOfNode[1]!) })!;
  assert.equal(block.text, "Todo en negrita y largo");
  assert.equal(block.runs, undefined);
  assert.equal(block.mixed, false);
  assert.equal(block.font.weight, 700, "la fuente real del texto, no la del párrafo");
});

test("agrupa fragmentos seguidos del mismo layout y línea, y los del mismo estilo pegados", () => {
  const doc = view([
    el(0, "P"),
    // Un layout partido en dos fragmentos en la misma línea (bidi): un solo tramo.
    text(1, "uno dos", [
      { start: 0, length: 3, bounds: [0, 0, 30, 18] },
      { start: 4, length: 3, bounds: [34, 0, 30, 18] },
    ]),
    // Mismo estilo, otro nodo, pegado: se une; luego otro color.
    text(1, "tres", [{ start: 0, length: 4, bounds: [64, 0, 30, 18] }]),
    el(1, "I", { color: "rgb(255, 0, 0)", display: "inline" }),
    text(4, "rojo", [{ start: 0, length: 4, bounds: [98, 0, 30, 18] }], { color: "rgb(255, 0, 0)" }),
  ]);
  const block = textBlockOf(doc, textLeavesOf(doc, 1))!;
  assert.deepEqual(block.runs!.map((r) => [r.text, r.font.color]), [
    ["uno dostres", "#1c2330"],
    ["rojo", "#ff0000"],
  ]);
  assert.deepEqual(block.runs![0]!.box, { x: 0, y: 0, w: 94, h: 18 });
});

test("más tramos que maxRuns: un solo estilo y mixed", () => {
  const nodes: N[] = [el(0, "P", { "font-weight": "400" })];
  for (let i = 0; i < 6; i++) {
    nodes.push(el(1, "SPAN", { "font-weight": i % 2 ? "700" : "400", display: "inline" }));
    nodes.push(text(nodes.length, `p${i} `, [{ start: 0, length: 3, bounds: [i * 30, 0, 30, 18] }], { "font-weight": i % 2 ? "700" : "400" }));
  }
  const doc = view(nodes);
  const font = webFontOf(doc, doc.layout.firstOfNode[1]!);
  const block = textBlockOf(doc, textLeavesOf(doc, 1), { font, maxRuns: 4 })!;
  assert.equal(block.mixed, true);
  assert.equal(block.runs, undefined);
  assert.equal(block.font, font);
  assert.equal(block.text, "p0 p1 p2 p3 p4 p5");
  assert.equal(textBlockOf(doc, textLeavesOf(doc, 1), { font })!.runs!.length, 6);
});

test("<br> y white-space: pre-wrap conservan los saltos; normal los colapsa", () => {
  const doc = view([
    el(0, "DIV"), // 1
    el(1, "B", { "font-weight": "700", display: "inline" }), // 2
    text(2, "Atajo", [{ start: 0, length: 5, bounds: [0, 0, 36, 17] }], { "font-weight": "700" }), // 3
    { parent: 1, name: "BR", layouts: [{ bounds: [36, 0, 0, 17], text: "\n", boxes: [{ start: 0, length: 1, bounds: [36, 0, 0, 17] }] }] }, // 4
    text(1, "\n  Pulsa   G\n", [{ start: 3, length: 9, bounds: [0, 20, 60, 17] }]), // 5
    el(0, "PRE", { "white-space": "pre-wrap" }), // 6
    text(6, "a  b\nc", [
      { start: 0, length: 4, bounds: [0, 100, 40, 17] },
      { start: 5, length: 1, bounds: [0, 117, 10, 17] },
    ], { "white-space": "pre-wrap" }), // 7
  ]);
  const block = textBlockOf(doc, textLeavesOf(doc, 1))!;
  assert.equal(block.text, "Atajo\nPulsa G");
  assert.deepEqual(block.runs!.map((r) => r.text), ["Atajo", "Pulsa G"]);
  assert.equal(textBlockOf(doc, textLeavesOf(doc, 6))!.text, "a  b\nc");
});

test("pseudo-elementos: ::marker y ::before antes del contenido, ::after al final, con hueco como espacio", () => {
  const doc = view([
    el(0, "LI"), // 1
    { parent: 1, name: "::after", pseudo: "after", layouts: [{ bounds: [130, 0, 20, 18], style: { color: "rgb(47, 111, 222)" } }, { bounds: [130, 0, 20, 18], text: "!", style: { color: "rgb(47, 111, 222)" }, boxes: [{ start: 0, length: 1, bounds: [130, 0, 20, 18] }] }] }, // 2
    { parent: 1, name: "::before", pseudo: "before", layouts: [{ bounds: [0, 0, 16, 20], style: { "font-size": "16px", color: "rgb(224, 161, 0)" } }, { bounds: [0, 0, 16, 20], text: "★", style: { color: "rgb(224, 161, 0)" }, boxes: [{ start: 0, length: 1, bounds: [0, 0, 16, 20] }] }] }, // 3
    { parent: 1, name: "::marker", pseudo: "marker", layouts: [{ bounds: [-20, 0, 14, 18] }, { bounds: [-20, 0, 14, 18], text: "▸ ", boxes: [{ start: 0, length: 2, bounds: [-20, 0, 14, 18] }] }] }, // 4
    { parent: 1, name: "::first-letter", pseudo: "first-letter", layouts: [{ bounds: [0, 0, 1, 1], text: "Z", boxes: [{ start: 0, length: 1, bounds: [0, 0, 1, 1] }] }] }, // 5
    text(1, "Llamada", [{ start: 0, length: 7, bounds: [22, 0, 100, 18] }]), // 6
  ]);
  const leaves = textLeavesOf(doc, 1);
  assert.deepEqual(leaves, [4, 3, 6, 2]);
  const block = textBlockOf(doc, leaves)!;
  assert.equal(block.text, "▸ ★ Llamada !");
  assert.deepEqual(block.runs!.map((r) => [r.text, r.font.color]), [
    ["▸", "#1c2330"],
    ["★", "#e0a100"],
    ["Llamada", "#1c2330"],
    ["!", "#2f6fde"],
  ]);
  // Un ::before solo, como nodo propio (tag "before"), trae «★».
  assert.equal(textBlockOf(doc, [3])!.text, "★");
  assert.equal(textBlockOf(doc, [3])!.font.color, "#e0a100");
  assert.equal(layoutsOfNode(doc, 3).length, 2);
});

test("texto con -webkit-text-security → máscara fija WEB_SECRET_MASK: ni el contenido ni la longitud salen", () => {
  const secret = (value: string) => {
    const doc = view([el(0, "DIV", { "-webkit-text-security": "disc" }), text(1, value, [{ start: 0, length: value.length, bounds: [0, 0, 120, 18] }], { "-webkit-text-security": "disc" })]);
    return textBlockOf(doc, textLeavesOf(doc, 1))!;
  };
  const block = secret("CANARIO-066 oculto");
  assert.equal(block.text, WEB_SECRET_MASK);
  assert.doesNotMatch(JSON.stringify(block), /CANARIO|oculto/);
  // Regresión: antes era un «•» por carácter (y los espacios), así que la salida revelaba la longitud.
  assert.equal(secret("1").text, WEB_SECRET_MASK);
  assert.equal(secret("CANARIO-066-UNA-CLAVE-MUCHO-MAS-LARGA con espacios").text, WEB_SECRET_MASK);
});

test("sin fragmentos visibles no hay bloque; índices fuera de rango se ignoran", () => {
  const doc = view([el(0, "P"), text(1, "   ", [{ start: 0, length: 3, bounds: [0, 0, 10, 18] }]), { parent: 1, name: "#text", type: 3, value: "sin layout" }]);
  assert.equal(textBlockOf(doc, textLeavesOf(doc, 1)), null);
  assert.equal(textBlockOf(doc, [-1, 999]), null);
  assert.deepEqual(textLeavesOf(doc, 999), []);
});

// ─── Campos vivos y contraseñas (C2) ──────────────────────────────────────────────────────────────────────────

/** Formulario sintético con un árbol de sombra `user-agent` que expone el valor como `nodeValue` (como Chrome). */
function form(): SnapshotDocument {
  return view([
    el(0, "FORM"), // 1
    el(1, "INPUT", {}, { attrs: { type: "text", value: "inicial", placeholder: "Nombre" }, inputValue: "Juan Pérez" }), // 2
    el(1, "INPUT", {}, { attrs: { type: "PassWord", placeholder: "Clave" }, inputValue: "CANARIO-066-CLAVE" }), // 3
    { parent: 3, name: "#document-fragment", type: 11, shadow: "user-agent" }, // 4
    el(4, "DIV"), // 5
    text(5, "CANARIO-066-CLAVE", [{ start: 0, length: 17, bounds: [0, 0, 100, 18] }]), // 6
    el(1, "INPUT", { "-webkit-text-security": "disc" }, { attrs: { type: "text", class: "pin" }, inputValue: "CANARIO-066-PIN" }), // 7
    { parent: 7, name: "#document-fragment", type: 11, shadow: "user-agent" }, // 8
    el(8, "DIV", { "-webkit-text-security": "disc" }), // 9
    text(9, "CANARIO-066-PIN", [{ start: 0, length: 15, bounds: [0, 0, 100, 18] }], { "-webkit-text-security": "none" }), // 10
    el(1, "INPUT", {}, { attrs: { type: "password", placeholder: "Repite la clave" } }), // 11
    el(1, "TEXTAREA", { "-webkit-text-security": "square" }, { textValue: "CANARIO-066-NOTA" }), // 12
    el(1, "INPUT", {}, { attrs: { type: "checkbox" }, inputValue: "on", checked: true }), // 13
    el(1, "INPUT", {}, { attrs: { type: "radio" }, inputValue: "b" }), // 14
    el(1, "SELECT"), // 15
    { parent: 15, name: "OPTGROUP" }, // 16
    { parent: 16, name: "OPTION" }, // 17
    { parent: 17, name: "#text", type: 3, value: "Nuevo" }, // 18
    { parent: 16, name: "OPTION", selected: true }, // 19
    { parent: 19, name: "#text", type: 3, value: "  Propuesta\n " }, // 20
    el(1, "INPUT", {}, { attrs: { type: "text", value: "del atributo", placeholder: "Correo" } }), // 21
    el(1, "INPUT", {}, { attrs: { type: "hidden" }, inputValue: "token" }), // 22
    el(1, "INPUT", {}, { attrs: { type: "submit" } }), // 23
    el(1, "TEXTAREA", {}, { textValue: "línea 1\r\nlínea 2", attrs: { placeholder: "Notas" } }), // 24
    { parent: 24, name: "#text", type: 3, value: "valor inicial" }, // 25
    el(1, "BUTTON"), // 26
    text(26, "Guardar", [{ start: 0, length: 7, bounds: [0, 0, 60, 18] }]), // 27
    el(1, "SELECT"), // 28
    { parent: 28, name: "OPTION" }, // 29
    { parent: 29, name: "#text", type: 3, value: "Primera" }, // 30
  ]);
}

test("campos vivos: lo escrito (no el atributo), casillas, opción elegida, textarea, botones", () => {
  const doc = form();
  assert.deepEqual(webFieldOf(doc, 2), { tag: "input", text: "Juan Pérez", placeholder: false });
  assert.deepEqual(webFieldOf(doc, 21), { tag: "input", text: "Correo", placeholder: true }, "sin valor vivo: placeholder, nunca el atributo value");
  assert.deepEqual(webFieldOf(doc, 13), { tag: "input", text: "", placeholder: false, control: "checkbox", checked: true });
  assert.deepEqual(webFieldOf(doc, 14), { tag: "input", text: "", placeholder: false, control: "radio", checked: false });
  // Desplegables: el texto sale de la etiqueta que el ayudante leyó de ese select (saneada aquí también).
  assert.equal(selectNeedsHelper(doc, 15), true);
  assert.equal(selectNeedsHelper(doc, 28), true);
  assert.deepEqual(webFieldOf(doc, 15, { selectLabel: { text: "  Propuesta\n ", secret: false } }), { tag: "select", text: "Propuesta", placeholder: false });
  assert.deepEqual(webFieldOf(doc, 28, { selectLabel: { text: "Primera", secret: false } }), { tag: "select", text: "Primera", placeholder: false });
  assert.deepEqual(webFieldOf(doc, 24), { tag: "textarea", text: "línea 1\nlínea 2", placeholder: false });
  assert.deepEqual(webFieldOf(doc, 23), { tag: "input", text: "Enviar", placeholder: false });
  assert.deepEqual(webFieldOf(doc, 26), { tag: "button", text: "Guardar", placeholder: false });
  assert.equal(webFieldOf(doc, 22), null, "input hidden no se ve");
  assert.equal(webFieldOf(doc, 1), null);
  assert.equal(webFieldOf(doc, 999), null);
});

test("C2: contraseñas y -webkit-text-security → «••••••••» o placeholder, secret, sin el valor en ninguna salida", () => {
  const doc = form();
  assert.equal(isSecretField(doc, 3), true, "type=password (sin importar mayúsculas)");
  assert.equal(isSecretField(doc, 7), true, "-webkit-text-security: disc");
  assert.equal(isSecretField(doc, 12), true, "textarea con text-security");
  assert.equal(isSecretField(doc, 2), false);
  assert.deepEqual(webFieldOf(doc, 3), { tag: "input", text: WEB_SECRET_MASK, placeholder: false, secret: true });
  assert.deepEqual(webFieldOf(doc, 7), { tag: "input", text: WEB_SECRET_MASK, placeholder: false, secret: true });
  assert.deepEqual(webFieldOf(doc, 11), { tag: "input", text: "Repite la clave", placeholder: true, secret: true });
  assert.deepEqual(webFieldOf(doc, 12), { tag: "textarea", text: WEB_SECRET_MASK, placeholder: false, secret: true });
  // El árbol `user-agent` (donde Chrome deja el nodeValue) y los hijos de los campos quedan excluidos.
  for (const i of [4, 5, 6, 8, 9, 10, 25, 17, 18]) assert.equal(isTextExcluded(doc, i), true, `nodo ${i}`);
  assert.equal(isTextExcluded(doc, 27), false, "el contenido de un <button> sí es texto");
  assert.deepEqual(textLeavesOf(doc, 1), [27]);
  assert.equal(textBlockOf(doc, [6, 10]), null);
  const all = everything(doc);
  assert.doesNotMatch(all, /CANARIO-066/);
  assert.doesNotMatch(all, /valor inicial|del atributo|token/);
});

test("C2: el enmascarado es por tipo y estilo, no por contenido", () => {
  // Un valor con aspecto de máscara en un campo normal sale tal cual; un secreto con texto «normal», enmascarado.
  const doc = view([
    el(0, "INPUT", {}, { attrs: { type: "text" }, inputValue: "••••••••" }),
    el(0, "INPUT", {}, { attrs: { type: "password" }, inputValue: "hola" }),
  ]);
  assert.equal(webFieldOf(doc, 1)!.secret, undefined);
  assert.deepEqual(webFieldOf(doc, 2), { tag: "input", text: WEB_SECRET_MASK, placeholder: false, secret: true });
});

test("C2: un <select> con -webkit-text-security → máscara fija y secret; la opción elegida no sale", () => {
  const doc = view([
    el(0, "SELECT", { "-webkit-text-security": "disc" }), // 1
    { parent: 1, name: "OPTION", selected: true }, // 2
    { parent: 2, name: "#text", type: 3, value: "CANARIO-066-OPCION" }, // 3
    el(0, "SELECT", { "-webkit-text-security": "circle" }), // 4
    { parent: 4, name: "OPTION" }, // 5
    { parent: 5, name: "#text", type: 3, value: "   " }, // 6
    el(0, "SELECT"), // 7
    { parent: 7, name: "OPTION" }, // 8
    { parent: 8, name: "#text", type: 3, value: "Pública" }, // 9
  ]);
  assert.deepEqual(webFieldOf(doc, 1), { tag: "select", text: WEB_SECRET_MASK, placeholder: false, secret: true });
  assert.deepEqual(webFieldOf(doc, 4), { tag: "select", text: "", placeholder: false, secret: true }, "sin texto visible, nada");
  assert.equal(selectNeedsHelper(doc, 1), false, "protegido por su layout: no hace falta el ayudante");
  assert.deepEqual(webFieldOf(doc, 7, { selectLabel: { text: "Pública", secret: false } }), { tag: "select", text: "Pública", placeholder: false });
  assert.doesNotMatch(everything(doc), /CANARIO-066/);
});

test("C2: opción elegida protegida por su estilo o su <optgroup> (lista con layout) → máscara, aunque el select no lo esté", () => {
  const sec = { "-webkit-text-security": "disc" };
  const opt = (parent: number, style: Partial<Record<SnapshotStyle, string>> = {}): N => ({
    parent, name: "OPTION", selected: true, layouts: [{ bounds: [0, 0, 100, 18], style: { display: "block", ...style } }],
  });
  const doc = view([
    el(0, "SELECT", {}, { attrs: { size: "3" } }), // 1: opción con estilo propio
    opt(1, sec), // 2
    { parent: 2, name: "#text", type: 3, value: "CANARIO-066-PROPIA" }, // 3
    el(0, "SELECT", {}, { attrs: { multiple: "" } }), // 4: optgroup protegido
    el(4, "OPTGROUP", sec), // 5
    opt(5), // 6: su layout dice none (estilo base del fixture), pero el optgroup lo protege
    { parent: 6, name: "#text", type: 3, value: "CANARIO-066-GRUPO" }, // 7
    el(0, "SELECT", {}, { attrs: { size: "3" } }), // 8: lista normal: su opción dice none → se ve aunque el ayudante dude
    opt(8), // 9
    { parent: 9, name: "#text", type: 3, value: "Lista publica" }, // 10
  ]);
  const masked = { tag: "select", text: WEB_SECRET_MASK, placeholder: false, secret: true };
  // Con layout decide el snapshot (selección, estilo y texto de la misma lectura): una etiqueta del ayudante no cuenta.
  for (const opts of [{}, { selectLabel: { text: "otra", secret: false } }, { selectLabel: { text: "otra", secret: true } }]) {
    assert.deepEqual(webFieldOf(doc, 1, opts), masked, "estilo propio de la opción");
    assert.deepEqual(webFieldOf(doc, 4, opts), masked, "heredado del optgroup");
    assert.deepEqual(webFieldOf(doc, 8, opts), { tag: "select", text: "Lista publica", placeholder: false });
  }
  for (const i of [1, 4, 8]) assert.equal(selectNeedsHelper(doc, i), false);
  assert.doesNotMatch(everything(doc), /CANARIO-066/);
});

test("C2: desplegable (opciones sin layout) → manda la etiqueta del ayudante para ESE select; sin ella, máscara", () => {
  const doc = view([
    el(0, "SELECT"), // 1
    { parent: 1, name: "OPTION", selected: true }, // 2
    { parent: 2, name: "#text", type: 3, value: "CANARIO-066-DESPLEGABLE" }, // 3
    el(0, "DIV"), // 4
    { parent: 4, name: "#document-fragment", type: 11, shadow: "closed" }, // 5
    el(5, "SELECT"), // 6
    { parent: 6, name: "OPTION", selected: true }, // 7
    { parent: 7, name: "#text", type: 3, value: "CANARIO-066-CERRADA" }, // 8
  ]);
  const masked = { tag: "select", text: WEB_SECRET_MASK, placeholder: false, secret: true };
  assert.deepEqual(webFieldOf(doc, 1), masked, "sin la etiqueta del ayudante: máscara");
  assert.deepEqual(webFieldOf(doc, 1, { selectLabel: { text: "x", secret: true } }), masked);
  assert.deepEqual(webFieldOf(doc, 1, { selectLabel: { text: "", secret: true } }), { tag: "select", text: "", placeholder: false, secret: true });
  // El texto es el del ayudante (leído junto con el estilo), nunca el del snapshot: la selección pudo cambiar.
  assert.equal(webFieldOf(doc, 1, { selectLabel: { text: "Leída por el ayudante", secret: false } })?.text, "Leída por el ayudante");
  // En una sombra cerrada el ayudante también llega (por `backendNodeId`): sin etiqueta, máscara; con ella, su texto.
  assert.equal(selectNeedsHelper(doc, 6), true);
  assert.deepEqual(webFieldOf(doc, 6), masked);
  assert.equal(webFieldOf(doc, 6, { selectLabel: { text: "Cerrada pública", secret: false } })?.text, "Cerrada pública");
});

test("C2: una opción en un <optgroup> anidado (solo por script) no es la elegida: ni se pinta ni la ve el ayudante", () => {
  const doc = view([
    el(0, "SELECT"), // 1
    { parent: 1, name: "OPTION" }, // 2: la que muestra Chrome (select.options[0])
    { parent: 2, name: "#text", type: 3, value: "plain" }, // 3
    el(1, "OPTGROUP", { "-webkit-text-security": "disc" }), // 4
    el(4, "OPTGROUP"), // 5: anidado, fuera de select.options
    { parent: 5, name: "OPTION", selected: true }, // 6
    { parent: 6, name: "#text", type: 3, value: "CANARIO-066-ANIDADA" }, // 7
  ]);
  // Sin etiqueta, máscara; con la del ayudante (que lee `select.options`, sin el anidado), la suya.
  for (const opts of [{}, { selectLabel: { text: "plain", secret: false } }]) {
    const field = webFieldOf(doc, 1, opts)!;
    assert.doesNotMatch(field.text, /CANARIO-066/);
  }
  assert.equal(webFieldOf(doc, 1, { selectLabel: { text: "plain", secret: false } })!.text, "plain");
});

test("desplegable dentro de un web component: CDP marca sus nodos con shadowRootType y aun así la opción cuenta", () => {
  const doc = view([
    el(0, "DIV"), // 1: anfitrión
    { parent: 1, name: "#document-fragment", type: 11, shadow: "open" }, // 2
    { ...el(2, "SELECT"), shadow: "open" }, // 3
    { parent: 3, name: "OPTION", selected: true, shadow: "open" }, // 4
    { parent: 4, name: "#text", type: 3, value: "Dentro", shadow: "open" }, // 5
  ]);
  assert.equal(selectNeedsHelper(doc, 3), true, "la etiqueta la lee el ayudante");
  assert.deepEqual(webFieldOf(doc, 3, { selectLabel: { text: "Dentro", secret: false } }), { tag: "select", text: "Dentro", placeholder: false });
  assert.deepEqual(webFieldOf(doc, 3), { tag: "select", text: WEB_SECRET_MASK, placeholder: false, secret: true }, "sin el dato: máscara");
});

// ─── Snapshots reales ─────────────────────────────────────────────────────────────────────────────────────────

test("formulario real: texto escrito, «••••••••», casilla y radio marcados, select con la opción elegida", () => {
  const doc = recorded("formulario");
  assert.equal(webFieldOf(doc, byId(doc, "nombre"))!.text, "Juan Pérez");
  assert.equal(webFieldOf(doc, byId(doc, "correo"))!.text, "juan.perez@ferreterianorte.test");
  assert.equal(selectNeedsHelper(doc, byId(doc, "etapa")), true, "desplegable real: sus opciones no tienen layout");
  assert.deepEqual(webFieldOf(doc, byId(doc, "etapa"), { selectLabel: { text: "Propuesta", secret: false } }), { tag: "select", text: "Propuesta", placeholder: false });
  assert.equal(webFieldOf(doc, byId(doc, "notas"))!.text, "Conocido en la feria de Valencia. Interesado en 40 licencias.");
  assert.deepEqual(webFieldOf(doc, byId(doc, "boletin")), { tag: "input", text: "", placeholder: false, control: "checkbox", checked: true });
  assert.equal(webFieldOf(doc, byId(doc, "llamadas"))!.checked, false);
  assert.equal(webFieldOf(doc, byId(doc, "canal-telefono"))!.checked, true);
  assert.deepEqual(webFieldOf(doc, byId(doc, "clave")), { tag: "input", text: WEB_SECRET_MASK, placeholder: false, secret: true });
  assert.deepEqual(webFieldOf(doc, byId(doc, "pin")), { tag: "input", text: WEB_SECRET_MASK, placeholder: false, secret: true }, "PIN por -webkit-text-security");
  const primary = nodeWhere(doc, (i) => doc.nodes.attrs[i]!.class === "btn primario");
  assert.equal(webFieldOf(doc, primary)!.text, "Guardar contacto");
  // El marcador de la grabación (los secretos ya sustituidos al grabar) tampoco sale nunca.
  assert.doesNotMatch(everything(doc), /RETIRADO/);
});

test("formulario real con los canarios de Chrome restaurados: ni la clave ni el PIN salen", () => {
  // Chrome entrega las contraseñas en claro: se devuelve el canario a su sitio en la respuesta cruda.
  const raw = recordedRaw("formulario");
  raw.strings = raw.strings.map((s) => (s === "RETIRADO#########" ? "CANARIO-066-CLAVE" : s === "RETIRADO#######" ? "CANARIO-066-PIN" : s));
  assert.ok(raw.strings.includes("CANARIO-066-CLAVE") && raw.strings.includes("CANARIO-066-PIN"));
  const doc = readSnapshot(raw).documents[0]!;
  const all = everything(doc);
  assert.doesNotMatch(all, /CANARIO-066-(CLAVE|PIN)/);
  assert.match(all, /••••••••/);
});

test("pseudo real: «★» del ::before y marcadores de lista", () => {
  const doc = recorded("pseudo");
  const h1 = nodeWhere(doc, (i) => doc.nodes.name[i] === "H1");
  const title = textBlockOf(doc, textLeavesOf(doc, h1), { font: webFontOf(doc, doc.layout.firstOfNode[h1]!) })!;
  assert.equal(title.text, "★ Lucía Fernández");
  assert.deepEqual(title.runs!.map((r) => [r.text, r.font.color, r.font.size]), [
    ["★", "#e0a100", 16],
    ["Lucía Fernández", "#1c2330", 22],
  ]);
  const before = nodeWhere(doc, (i) => doc.nodes.parent[i] === h1 && doc.nodes.pseudoType.get(i) === "before");
  assert.equal(textBlockOf(doc, [before])!.text, "★");
  const ul = nodeWhere(doc, (i) => doc.nodes.attrs[i]!.class === "tareas");
  const li = domChildrenOf(doc, ul).find((i) => doc.nodes.name[i] === "LI")!;
  const item = textBlockOf(doc, textLeavesOf(doc, li))!;
  assert.equal(item.text, "▸ Enviar propuesta revisada");
  const vip = nodeWhere(doc, (i) => doc.nodes.attrs[i]!.class === "favorito nivel");
  assert.equal(textBlockOf(doc, textLeavesOf(doc, vip))!.text, "★ Ferretería Norte · VIP");
});

test("estado-vivo real: «Atajo» en negrita, salto de <br> y el resto por líneas", () => {
  const doc = recorded("estado-vivo");
  const block = textBlockOf(doc, textLeavesOf(doc, byId(doc, "ayuda")))!;
  assert.equal(block.text, "Atajo\nPulsa G para registrar otra llamada sin salir de la ficha.");
  assert.deepEqual(block.runs!.map((r) => [r.text, r.font.weight]), [
    ["Atajo", 700],
    ["Pulsa G para registrar otra llamada", 400],
    ["sin salir de la ficha.", 400],
  ]);
});

test("ninguna grabación real lanza ni saca texto de un subárbol excluido", () => {
  for (const name of ["dialogo", "estado-vivo", "formulario", "grid", "popover", "pseudo", "shadow", "tabla", "transform", "fuente-propia"]) {
    const doc = recorded(name);
    for (let i = 0; i < doc.nodes.count; i++) {
      if (doc.nodes.type[i] !== SNAPSHOT_NODE_TYPE.element) continue;
      for (const leaf of textLeavesOf(doc, i)) assert.equal(isTextExcluded(doc, leaf), false);
      webFieldOf(doc, i);
    }
  }
});
