import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { finishDecode, planDecode } from "../../../../src/core/web/snapshot/snapshotDecode.ts";
import { SNAPSHOT_STYLES, type SnapshotStyle } from "../../../../src/core/web/snapshot/snapshotTypes.ts";
import { parseWebTree, WEB_LIMITS, type WebNode, type WebTree } from "../../../../src/core/web/webTree.ts";

// Recorte de región del extractor v2 (spec 066 · F2-T4): «Lo visible» en vivo. Snapshots sintéticos en forma cruda de CDP.

type R = [number, number, number, number];
interface S {
  tag: string;
  text?: string;
  b?: R;
  style?: Partial<Record<SnapshotStyle, string>>;
  id?: number;
  kids?: S[];
}
const DEFAULTS: Partial<Record<SnapshotStyle, string>> = {
  display: "block",
  visibility: "visible",
  opacity: "1",
  position: "static",
  "z-index": "auto",
  "overflow-x": "visible",
  "overflow-y": "visible",
  transform: "none",
  "background-color": "rgba(0, 0, 0, 0)",
  "background-image": "none",
  color: "rgb(0, 0, 0)",
  "font-family": "Inter",
  "font-size": "16px",
  "font-weight": "400",
  "white-space": "normal",
  "-webkit-text-security": "none",
};

/** Snapshot crudo: documento → html → body (página `w × h`) → `body`, con el scroll de la página. */
function raw(body: S[], page: { w: number; h: number }, scroll = { x: 0, y: 0 }): unknown {
  const strings: string[] = [];
  const at = new Map<string, number>();
  const s = (v: string) => {
    let i = at.get(v);
    if (i === undefined) {
      i = strings.length;
      strings.push(v);
      at.set(v, i);
    }
    return i;
  };
  const nodes = { parentIndex: [] as number[], nodeType: [] as number[], nodeName: [] as number[], nodeValue: [] as number[], backendNodeId: [] as number[], attributes: [] as number[][] };
  const layout = { nodeIndex: [] as number[], styles: [] as number[][], bounds: [] as R[], text: [] as number[], stackingContexts: { index: [] as number[] } };
  const textBoxes = { layoutIndex: [] as number[], bounds: [] as R[], start: [] as number[], length: [] as number[] };
  const styleRow = (st: S["style"]) => SNAPSHOT_STYLES.map((p) => s(st?.[p] ?? DEFAULTS[p] ?? ""));
  const empty = s("");
  const add = (n: S, parent: number): void => {
    const i = nodes.parentIndex.length;
    const isText = n.tag === "#text";
    nodes.parentIndex.push(parent);
    nodes.nodeType.push(isText ? 3 : n.tag === "#document" ? 9 : 1);
    nodes.nodeName.push(s(isText || n.tag === "#document" ? n.tag : n.tag.toUpperCase()));
    nodes.nodeValue.push(isText ? s(n.text ?? "") : empty);
    nodes.backendNodeId.push(n.id ?? i + 1);
    nodes.attributes.push([]);
    if (n.b) {
      const l = layout.nodeIndex.length;
      layout.nodeIndex.push(i);
      layout.styles.push(isText ? [] : styleRow(n.style));
      layout.bounds.push(n.b);
      layout.text.push(isText ? s(n.text ?? "") : empty);
      if (isText) {
        textBoxes.layoutIndex.push(l);
        textBoxes.bounds.push(n.b);
        textBoxes.start.push(0);
        textBoxes.length.push((n.text ?? "").length);
      }
    }
    for (const k of n.kids ?? []) add(k, i);
  };
  add({ tag: "#document", kids: [{ tag: "html", b: [0, 0, page.w, page.h], kids: [{ tag: "body", b: [0, 0, page.w, page.h], kids: body }] }] }, -1);
  return {
    documents: [{ documentURL: s("http://127.0.0.1/x"), title: empty, baseURL: empty, contentLanguage: empty, encodingName: empty, publicId: empty, systemId: empty, frameId: empty, nodes, layout, textBoxes, contentWidth: page.w, contentHeight: page.h, scrollOffsetX: scroll.x, scrollOffsetY: scroll.y }],
    strings,
  };
}
const T = (text: string, b: R): S => ({ tag: "#text", text, b });
const bg = (c: string): S["style"] => ({ "background-color": c });

function decode(snap: unknown, opts: Parameters<typeof planDecode>[1]): { json: string; tree: WebTree } {
  const json = finishDecode(planDecode(snap, opts), null);
  return { json, tree: parseWebTree(json) };
}

function* walk(n: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [n];
  while (stack.length > 0) {
    const x = stack.pop() as WebNode;
    yield x;
    if (x.k === "box") for (let i = x.children.length - 1; i >= 0; i--) stack.push(x.children[i]!);
  }
}
const texts = (t: WebTree) => [...walk(t.root)].flatMap((n) => (n.k === "text" ? [n.text] : []));
const boxOf = (t: WebTree, text: string) => [...walk(t.root)].find((n) => n.k === "text" && n.text === text)?.box;

// Página de 4000 px: arriba (fuera), dentro, a caballo del borde inferior y abajo (fuera); un fijo de viewport.
const CLIP = { x: 0, y: 900, w: 1000, h: 800 };
function page(scrollY: number): unknown {
  return raw(
    [
      { tag: "header", b: [0, scrollY, 1000, 50], style: { position: "fixed", "background-color": "rgb(10, 10, 10)" }, kids: [T("Cabecera", [10, scrollY + 10, 80, 16])] },
      { tag: "section", b: [0, 0, 1000, 100], style: bg("rgb(200, 0, 0)"), kids: [T("Arriba", [0, 0, 60, 16])] },
      { tag: "section", b: [0, 1000, 1000, 100], style: bg("rgb(0, 200, 0)"), kids: [T("Dentro", [0, 1000, 60, 16])] },
      { tag: "section", b: [0, 1600, 1000, 200], style: bg("rgb(0, 0, 200)"), kids: [T("Caballo", [0, 1620, 60, 16])] },
      { tag: "section", b: [0, 3000, 1000, 100], style: bg("rgb(9, 9, 9)"), kids: [T("Abajo", [0, 3000, 60, 16])] },
    ],
    { w: 1000, h: 4000 },
    { x: 0, y: scrollY },
  );
}

test("clip: raíz del tamaño del recorte que recorta; dentro, fuera y a caballo; posiciones relativas al recorte", () => {
  const { tree } = decode(page(900), { viewport: { w: 1000, h: 800 }, crop: CLIP });
  assert.deepEqual({ ...tree.root.box }, { x: 0, y: 0, w: 1000, h: 800 });
  assert.equal(tree.root.k, "box");
  assert.equal((tree.root as Extract<WebNode, { k: "box" }>).style.clipsContent, true, "lo que corta, recortado por la raíz");
  assert.deepEqual({ w: tree.page.w, h: tree.page.h }, { w: 1000, h: 800 });
  const t = texts(tree);
  assert.ok(t.includes("Dentro") && t.includes("Caballo") && t.includes("Cabecera"));
  assert.ok(!t.includes("Arriba") && !t.includes("Abajo"));
  assert.equal(boxOf(tree, "Dentro")?.y, 100);
  assert.equal(boxOf(tree, "Caballo")?.y, 720, "a caballo: dentro de la raíz, que lo recorta");
  assert.equal(boxOf(tree, "Cabecera")?.y, 10, "el fijo se coloca respecto al recorte, como el viewport");
  assert.equal(tree.counts.invalid, 0, "lo que queda fuera del recorte no cuenta como descartado");
  assert.equal(tree.counts.cut.height, false);
});

test("clip: con y sin scroll previo → el mismo JSON", () => {
  const a = decode(page(900), { viewport: { w: 1000, h: 800 }, crop: CLIP });
  const b = decode(page(0), { viewport: { w: 1000, h: 800 }, crop: CLIP });
  assert.equal(a.json, b.json);
});

test("sin clip: nada cambia (página entera, sin recorte en la raíz)", () => {
  const { tree } = decode(page(0), { viewport: { w: 1000, h: 800 } });
  assert.deepEqual({ ...tree.root.box }, { x: 0, y: 0, w: 1000, h: 4000 });
  assert.equal((tree.root as Extract<WebNode, { k: "box" }>).style.clipsContent, undefined);
  assert.deepEqual(texts(tree).sort(), ["Abajo", "Arriba", "Caballo", "Cabecera", "Dentro"]);
});

test("clip en una página desplazada 20 000 px con 8000 elementos por encima: árbol del recorte completo", () => {
  const above: S[] = [];
  for (let k = 0; k < 8000; k++) above.push({ tag: "div", b: [0, k * 2, 1000, 2], style: bg("rgb(1, 1, 1)") });
  const inside: S[] = [];
  for (let k = 0; k < 40; k++) inside.push({ tag: "div", b: [0, 20_000 + k * 20, 1000, 20], style: bg("rgb(2, 2, 2)"), kids: [T(`Fila ${k}`, [0, 20_000 + k * 20, 60, 16])] });
  const snap = raw([...above, ...inside], { w: 1000, h: 21_000 }, { x: 0, y: 20_000 });
  const clip = { x: 0, y: 20_000, w: 1000, h: 800 };
  assert.ok(above.length > WEB_LIMITS.maxVisited, "más que el tope de elementos recorridos");
  assert.ok(clip.y > WEB_LIMITS.maxPageHeight, "por debajo del corte por alto de la página entera");
  const { tree } = decode(snap, { viewport: { w: 1000, h: 800 }, crop: clip });
  const t = texts(tree);
  assert.equal(t.length, 40);
  for (let k = 0; k < 40; k++) assert.ok(t.includes(`Fila ${k}`), `Fila ${k}`);
  assert.equal(boxOf(tree, "Fila 0")?.y, 0);
  assert.equal(boxOf(tree, "Fila 39")?.y, 780);
  assert.equal(tree.counts.cut.nodes, false, "no agota maxVisited");
  assert.equal(tree.counts.cut.height, false, "el corte por alto se mide desde clip.y");
  assert.equal(tree.counts.invalid, 0);
});

test("clip: el corte por alto se mide desde clip.y", () => {
  const rows: S[] = [];
  for (let k = 0; k < 4; k++) rows.push({ tag: "div", b: [0, 30_000 + k * 6000, 1000, 100], style: bg("rgb(3, 3, 3)"), kids: [T(`Bloque ${k}`, [0, 30_000 + k * 6000, 60, 16])] });
  const snap = raw(rows, { w: 1000, h: 60_000 });
  const { tree } = decode(snap, { viewport: { w: 1000, h: 800 }, crop: { x: 0, y: 30_000, w: 1000, h: 20_000 } });
  // 0, 6000 y 12 000 desde clip.y caben en 16 000; 18 000 no.
  assert.deepEqual(texts(tree).sort(), ["Bloque 0", "Bloque 1", "Bloque 2"]);
  assert.equal(tree.counts.cut.height, true);
  assert.equal(tree.page.h, WEB_LIMITS.maxPageHeight);
});

test("clip: los snapshots grabados de la fase 1 siguen decodificando dentro de su viewport", () => {
  const dir = join(import.meta.dirname, "../../../fixtures/web-capture/snapshots");
  for (const name of ["tabla", "estado-vivo", "dialogo"]) {
    const r = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8")) as { snapshot: unknown; meta: { viewport: { w: number; h: number } } };
    const vp = r.meta.viewport;
    const { tree } = decode(r.snapshot, { viewport: vp, crop: { x: 0, y: 0, w: vp.w, h: vp.h } });
    assert.deepEqual({ ...tree.root.box }, { x: 0, y: 0, w: vp.w, h: vp.h }, name);
    for (const n of walk(tree.root)) {
      if (n === tree.root || ("abs" in n && n.abs)) continue;
      // Ningún nodo en flujo queda entero fuera del recorte.
      assert.ok(!(n.box.y >= vp.h || n.box.y + n.box.h <= 0), `${name}: ${n.k} fuera del recorte`);
    }
  }
});
