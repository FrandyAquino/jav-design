import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { finishDecode, planDecode, PRE_DEPTH_FACTOR, PRE_NODES_FACTOR } from "../../../../src/core/web/snapshot/snapshotDecode.ts";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import { SNAPSHOT_STYLES, SnapshotError, type SnapshotStyle } from "../../../../src/core/web/snapshot/snapshotTypes.ts";
import { simplifyWebTree } from "../../../../src/core/web/webSimplify.ts";
import { parseWebTree, WEB_LIMITS, WEB_LIMITS_LANE, webTreeCutByNodes, type WebNode, type WebTree } from "../../../../src/core/web/webTree.ts";

// Spec 066 · D7, F3-T5: el aplanado se aplica en un solo sitio, el decodificador v2 (`finishDecode`), antes de los
// cortes por profundidad y por nodos; y el decodificador acepta los topes del carril.

const DIR = join(import.meta.dirname, "../../../fixtures/web-capture/snapshots");
const FIXTURES = ["dialogo", "estado-vivo", "estado-vivo.origen", "formulario", "fuente-propia", "grid", "popover", "pseudo", "shadow", "tabla", "transform"];

interface Recorded {
  snapshot: unknown;
  meta: { viewport: { w: number; h: number } };
}
const recorded = (name: string): Recorded => JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8")) as Recorded;

function* walk(n: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [n];
  while (stack.length > 0) {
    const x = stack.pop() as WebNode;
    yield x;
    if (x.k === "box") for (let i = x.children.length - 1; i >= 0; i--) stack.push(x.children[i]!);
  }
}
const count = (n: WebNode) => [...walk(n)].length;
function depthOf(n: WebNode): number {
  let max = 0;
  const stack: [WebNode, number][] = [[n, 1]];
  while (stack.length > 0) {
    const [x, d] = stack.pop()!;
    max = Math.max(max, d);
    if (x.k === "box") for (const k of x.children) stack.push([k, d + 1]);
  }
  return max;
}

// ─── Snapshot sintético (la misma forma que snapshotDecode.test.ts) ───────────────────────────────────────────

type R = [number, number, number, number];
interface S {
  tag: string;
  text?: string;
  b?: R;
  style?: Partial<Record<SnapshotStyle, string>>;
  src?: string;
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

function raw(body: S[], page: { w: number; h: number } = { w: 1000, h: 800 }): unknown {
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
  const nodes = { parentIndex: [] as number[], nodeType: [] as number[], nodeName: [] as number[], nodeValue: [] as number[], backendNodeId: [] as number[], attributes: [] as number[][], currentSourceURL: { index: [] as number[], value: [] as number[] } };
  const layout = { nodeIndex: [] as number[], styles: [] as number[][], bounds: [] as R[], text: [] as number[], stackingContexts: { index: [] as number[] } };
  const textBoxes = { layoutIndex: [] as number[], bounds: [] as R[], start: [] as number[], length: [] as number[] };
  const styleRow = (st: S["style"]) => SNAPSHOT_STYLES.map((p) => s(st?.[p] ?? DEFAULTS[p] ?? ""));
  const empty = s("");
  // Iterativo: las pruebas de profundidad pasan de 100 niveles.
  const stack: [S, number][] = [[{ tag: "#document", kids: [{ tag: "html", b: [0, 0, page.w, page.h], kids: [{ tag: "body", b: [0, 0, page.w, page.h], kids: body }] }] }, -1]];
  while (stack.length > 0) {
    const [n, parent] = stack.pop()!;
    const i = nodes.parentIndex.length;
    const isText = n.tag === "#text";
    nodes.parentIndex.push(parent);
    nodes.nodeType.push(isText ? 3 : n.tag === "#document" ? 9 : 1);
    nodes.nodeName.push(s(isText || n.tag === "#document" ? n.tag : n.tag.toUpperCase()));
    nodes.nodeValue.push(isText ? s(n.text ?? "") : empty);
    nodes.backendNodeId.push(i + 1);
    nodes.attributes.push([]);
    if (n.src) {
      nodes.currentSourceURL.index.push(i);
      nodes.currentSourceURL.value.push(s(n.src));
    }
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
    const kids = n.kids ?? [];
    for (let k = kids.length - 1; k >= 0; k--) stack.push([kids[k]!, i]);
  }
  return { documents: [{ documentURL: s("http://127.0.0.1/x"), title: empty, baseURL: empty, contentLanguage: empty, encodingName: empty, publicId: empty, systemId: empty, frameId: empty, nodes, layout, textBoxes, contentWidth: page.w, contentHeight: page.h }], strings };
}
const T = (text: string, b: R): S => ({ tag: "#text", text, b });
const VP = { viewport: { w: 1000, h: 800 } };
const decode = (snap: unknown, opts: Partial<Parameters<typeof planDecode>[1]> = {}): WebTree => parseWebTree(finishDecode(planDecode(snap, { ...VP, ...opts }), null), opts.limits ? { limits: opts.limits } : {});

/** `levels` `div` sin efecto envolviendo una tarjeta con fondo y texto. */
function wrapped(levels: number, card: S): S {
  let n = card;
  for (let i = 0; i < levels; i++) n = { tag: "div", b: card.b, kids: [n] };
  return n;
}
const cardAt = (y: number, label: string, extra: Partial<S> = {}): S => ({ tag: "div", b: [0, y, 400, 20], style: { "background-color": "rgb(240, 240, 240)" }, kids: [T(label, [4, y + 2, 60, 16])], ...extra });

// ─── Snapshots grabados: mismo resultado que hoy salvo el aplanado esperado ──────────────────────────────────

/**
 * Caso a caso (documentado, spec F3-T5): con los topes de siempre y sin cortes, `simplify` (por defecto) da
 * exactamente `simplifyWebTree` del árbol sin aplanar. Envoltorios quitados por fixture (Chrome 158, sin ayudante):
 * `dialogo`, `estado-vivo`, `estado-vivo.origen` y `tabla` 1 cada uno (el `div` contenedor sin estilo), `shadow` 3
 * (envoltorios de los anfitriones de sombra), los demás 0. Hojas, cajas pintadas, contadores, imágenes y SVG iguales.
 */
const EXPECTED_FLATTENED: Record<string, number> = { dialogo: 1, "estado-vivo": 1, "estado-vivo.origen": 1, shadow: 3, tabla: 1 };

test("snapshots grabados: simplify por defecto = simplifyWebTree(simplify: false), con el aplanado documentado", () => {
  for (const name of FIXTURES) {
    const r = recorded(name);
    const opts = { viewport: r.meta.viewport, maxPageHeight: WEB_LIMITS.maxPageHeight };
    const off = parseWebTree(finishDecode(planDecode(r.snapshot, { ...opts, simplify: false }), null));
    const on = parseWebTree(finishDecode(planDecode(r.snapshot, opts), null));
    const expected = simplifyWebTree(off);
    assert.equal(expected.flattened, EXPECTED_FLATTENED[name] ?? 0, `${name}: envoltorios`);
    assert.equal(JSON.stringify(on.root), JSON.stringify(expected.tree.root), `${name}: árbol`);
    assert.deepEqual({ ...on.counts }, { ...off.counts }, `${name}: contadores`);
    assert.deepEqual(on.images, off.images, `${name}: imágenes`);
    assert.deepEqual(on.svgs, off.svgs, `${name}: SVG`);
    assert.equal(on.counts.invalid, 0, name);
    assert.equal(count(on.root), count(off.root) - expected.flattened, name);
  }
});

test("una vista ya leída y el snapshot crudo dan lo mismo con aplanado", () => {
  const r = recorded("tabla");
  const a = finishDecode(planDecode(r.snapshot, { viewport: r.meta.viewport }), null);
  const b = finishDecode(planDecode(readSnapshot(r.snapshot), { viewport: r.meta.viewport }), null);
  assert.equal(a, b);
});

// ─── Antes del corte por profundidad ─────────────────────────────────────────────────────────────────────────

test("profundidad: 70 envoltorios sin efecto ya no cortan la tarjeta; sin simplify, quedaba bajo el corte (empty)", () => {
  const snap = raw([wrapped(70, cardAt(10, "Hondo"))]);
  // Sin aplanar, la tarjeta queda bajo el corte y no queda nada que importar (lo de hoy).
  assert.throws(() => decode(snap, { simplify: false }), (e: unknown) => e instanceof SnapshotError && e.code === "empty");
  const on = decode(snap);
  assert.equal(on.counts.cut.depth, false);
  const text = [...walk(on.root)].find((n) => n.k === "text");
  assert.ok(text && text.k === "text" && text.text === "Hondo");
  assert.ok(depthOf(on.root) <= WEB_LIMITS.maxDepth);
});

test("profundidad: lo que sigue hondo tras aplanar se corta igual en maxDepth (tarjetas con pintura anidadas)", () => {
  // 60 tarjetas con fondo anidadas: no se aplanan, el corte sigue en maxDepth del árbol de salida.
  let n: S = cardAt(10, "Fondo");
  for (let i = 0; i < 60; i++) n = { tag: "div", b: [0, 0, 400, 400], style: { "background-color": "rgb(250, 250, 250)" }, kids: [n] };
  const on = decode(raw([n]));
  assert.equal(on.counts.cut.depth, true);
  assert.ok(depthOf(on.root) <= WEB_LIMITS.maxDepth);
  assert.equal(on.counts.invalid, 0);
  // Más hondo que el recorrido previo (× PRE_DEPTH_FACTOR): composeTree corta ahí, como hoy en maxDepth.
  const abyss = raw([wrapped(WEB_LIMITS.maxDepth * PRE_DEPTH_FACTOR + 20, cardAt(10, "Abismo"))]);
  assert.throws(() => decode(abyss), (e: unknown) => e instanceof SnapshotError && e.code === "empty");
  // Con algo visible arriba, el resto sale y el corte se declara.
  const deep = decode(raw([cardAt(500, "Arriba"), wrapped(WEB_LIMITS.maxDepth * PRE_DEPTH_FACTOR + 20, cardAt(10, "Abismo"))]));
  assert.equal(deep.counts.cut.depth, true);
  assert.ok([...walk(deep.root)].some((n) => n.k === "text" && n.text === "Arriba"));
});

// ─── Antes del corte por nodos ───────────────────────────────────────────────────────────────────────────────

test("nodos: 600 filas con 2 envoltorios cada una caben al aplanar (1201 nodos); sin simplify se cortan en 1500", () => {
  const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => wrapped(2, cardAt((i * 22) % 15_000, `Fila ${i}`)));
  const snap = raw(rowsOf(600), { w: 1000, h: 15_000 });
  const off = decode(snap, { simplify: false });
  assert.equal(off.counts.cut.nodes, true);
  const on = decode(snap);
  assert.equal(on.counts.cut.nodes, false);
  assert.equal(count(on.root), 1 + 600 * 2);
  assert.equal(webTreeCutByNodes(on), false);
});

test("nodos: una página que no cabe ni aplanada se corta en maxNodes, en preorden, y el corte se detecta", () => {
  const rows = Array.from({ length: 1200 }, (_, i) => cardAt((i * 12) % 15_000, `Fila ${i}`));
  const on = decode(raw(rows, { w: 1000, h: 15_000 }));
  assert.equal(on.counts.cut.nodes, true);
  assert.ok(count(on.root) <= WEB_LIMITS.maxNodes);
  assert.ok(count(on.root) >= WEB_LIMITS.maxNodes - 1, "el corte llena el tope");
  assert.equal(on.counts.invalid, 0);
  assert.equal(webTreeCutByNodes(on), true);
  // Preorden: lo que queda son las primeras filas, completas (tarjeta + su texto).
  const kids = on.root.k === "box" ? on.root.children : [];
  kids.forEach((k, i) => {
    assert.ok(k.k === "box" && k.children.length <= 1);
    const t = k.k === "box" ? k.children[0] : undefined;
    if (t) assert.ok(t.k === "text" && t.text === `Fila ${i}`);
  });
  assert.ok(PRE_NODES_FACTOR >= 1);
});

test("corte tras aplanar: imágenes y SVG se compactan a lo que sigue en el árbol (índices válidos)", () => {
  // 900 tarjetas con una imagen distinta cada una: el corte deja ~750 y solo `maxImages` URL en uso.
  const rows: S[] = Array.from({ length: 900 }, (_, i) => ({
    tag: "div",
    b: [0, (i * 16) % 15_000, 400, 16],
    style: { "background-color": "rgb(240, 240, 240)" },
    kids: [{ tag: "img", b: [0, (i * 16) % 15_000, 16, 16], src: `http://127.0.0.1/i${i}.png` }],
  }));
  const on = decode(raw(rows, { w: 1000, h: 15_000 }));
  assert.equal(on.counts.cut.nodes, true);
  const used = new Set<number>();
  for (const n of walk(on.root)) if (n.k === "image" && n.image >= 0) used.add(n.image);
  assert.ok(used.size > 0);
  assert.ok([...used].every((i) => i < on.images.length), "índices dentro de la lista");
  assert.equal(on.images.length, used.size, "sin URL huérfanas");
  assert.deepEqual([...used].sort((a, b) => a - b), [...used].map((_, i) => i));
  assert.equal(on.images[0], "http://127.0.0.1/i0.png");
});

// ─── Topes del carril ────────────────────────────────────────────────────────────────────────────────────────

test("carril: WEB_LIMITS_LANE solo cuando se pide; 3000 tarjetas entran enteras (6001 nodos)", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => cardAt((i * 5) % 15_000, `F${i}`));
  const snap = raw(rows, { w: 1000, h: 15_000 });
  const normal = decode(snap);
  assert.equal(normal.counts.cut.nodes, true);
  assert.ok(count(normal.root) <= WEB_LIMITS.maxNodes);
  const lane = decode(snap, { limits: WEB_LIMITS_LANE });
  assert.equal(lane.counts.cut.nodes, false);
  assert.equal(count(lane.root), 1 + 3000 * 2);
  assert.equal(webTreeCutByNodes(lane), false);
  // Una copia del objeto no activa el carril.
  const forged = decode(snap, { limits: { ...WEB_LIMITS_LANE } as typeof WEB_LIMITS_LANE });
  assert.ok(count(forged.root) <= WEB_LIMITS.maxNodes);
});

test("carril: más de 10 000 nodos se corta en el tope del carril y se detecta", () => {
  const rows = Array.from({ length: 6000 }, (_, i) => cardAt((i * 2) % 15_000, `F${i}`));
  const lane = decode(raw(rows, { w: 1000, h: 15_000 }), { limits: WEB_LIMITS_LANE });
  assert.equal(lane.counts.cut.nodes, true);
  assert.ok(count(lane.root) <= WEB_LIMITS_LANE.maxNodes && count(lane.root) >= WEB_LIMITS_LANE.maxNodes - 1);
  assert.equal(webTreeCutByNodes(lane), true);
});

test("sin corte tras aplanar: también se compactan imágenes huérfanas (caja de alto 0 con fondo descartada)", () => {
  const rows: S[] = [
    // Caja de alto 0 con imagen de fondo y un hijo vacío sin pintura: el decodificador registra la URL al leer su
    // estilo, descarta el hijo y luego la caja (sin tamaño ni hijos).
    { tag: "div", b: [0, 0, 400, 0], style: { "background-image": 'url("http://127.0.0.1/huerfana.png")' }, kids: [{ tag: "div", b: [0, 0, 10, 10] }] },
    { tag: "img", b: [0, 10, 16, 16], src: "http://127.0.0.1/usada.png" },
    cardAt(40, "Hola"),
  ];
  const off = decode(raw(rows), { simplify: false });
  assert.ok(off.images.includes("http://127.0.0.1/huerfana.png"), "precondición: sin aplanar, la URL huérfana sigue en la lista");
  const on = decode(raw(rows));
  assert.equal(on.counts.cut.nodes, false);
  assert.equal(on.counts.cut.depth, false);
  const used = [...walk(on.root)].flatMap((n) => (n.k === "image" ? [n.image] : []));
  assert.deepEqual(on.images, ["http://127.0.0.1/usada.png"], "sin URL huérfanas");
  assert.deepEqual(used, [0]);
});
