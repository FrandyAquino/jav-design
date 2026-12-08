import assert from "node:assert/strict";
import { test } from "node:test";
import { finishDecode, planDecode } from "../../../../src/core/web/snapshot/snapshotDecode.ts";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import { isDeviceScale, SNAPSHOT_LIMITS, SNAPSHOT_STYLES, SnapshotError, type SnapshotStyle } from "../../../../src/core/web/snapshot/snapshotTypes.ts";
import { parseWebTree, type WebNode, type WebTree } from "../../../../src/core/web/webTree.ts";

// Escala de dispositivo (pantalla Retina, `--force-device-scale-factor`, zoom de página): `layout.bounds`,
// `textBoxes.bounds`, scroll y contenido llegan × escala; estilos y `offsetRects`, en px CSS. La escala la mide quien
// llama (`Page.getLayoutMetrics`) y la pasa como `deviceScale`; nunca se deduce del snapshot.

type R = [number, number, number, number];
interface S {
  tag: string;
  text?: string;
  b?: R;
  style?: Partial<Record<SnapshotStyle, string>>;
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

interface RawOpts {
  vp: { w: number; h: number };
  page: { w: number; h: number };
  scrollY?: number;
  /** Escala de la geometría cruda (como la daría Chrome con esa escala de dispositivo). */
  k?: number;
}

/** Snapshot crudo con el nodo documento del tamaño del viewport; geometría de layout/tramos/scroll/contenido × `k`. */
function raw(body: S[], o: RawOpts): unknown {
  const k = o.k ?? 1;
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
  const m = (b: R): R => [b[0] * k, b[1] * k, b[2] * k, b[3] * k];
  const nodes = { parentIndex: [] as number[], nodeType: [] as number[], nodeName: [] as number[], nodeValue: [] as number[], backendNodeId: [] as number[], attributes: [] as number[][] };
  const layout = { nodeIndex: [] as number[], styles: [] as number[][], bounds: [] as R[], text: [] as number[], stackingContexts: { index: [] as number[] }, offsetRects: [] as number[][] };
  const textBoxes = { layoutIndex: [] as number[], bounds: [] as R[], start: [] as number[], length: [] as number[] };
  const empty = s("");
  const add = (n: S, parent: number): void => {
    const i = nodes.parentIndex.length;
    const isText = n.tag === "#text";
    const isDoc = n.tag === "#document";
    nodes.parentIndex.push(parent);
    nodes.nodeType.push(isText ? 3 : isDoc ? 9 : 1);
    nodes.nodeName.push(s(isText || isDoc ? n.tag : n.tag.toUpperCase()));
    nodes.nodeValue.push(isText ? s(n.text ?? "") : empty);
    nodes.backendNodeId.push(i + 1);
    nodes.attributes.push([]);
    if (n.b) {
      const l = layout.nodeIndex.length;
      layout.nodeIndex.push(i);
      layout.styles.push(isText || isDoc ? [] : SNAPSHOT_STYLES.map((p) => s(n.style?.[p] ?? DEFAULTS[p] ?? "")));
      layout.bounds.push(m(n.b));
      // `offsetRects` siempre en px CSS, como los da Chrome con cualquier escala.
      layout.offsetRects.push(isText || isDoc ? [] : [...n.b]);
      layout.text.push(isText ? s(n.text ?? "") : empty);
      if (isText) {
        textBoxes.layoutIndex.push(l);
        textBoxes.bounds.push(m(n.b));
        textBoxes.start.push(0);
        textBoxes.length.push((n.text ?? "").length);
      }
    }
    for (const c of n.kids ?? []) add(c, i);
  };
  const { vp, page } = o;
  add({ tag: "#document", b: [0, 0, vp.w, vp.h], kids: [{ tag: "html", b: [0, 0, page.w, page.h], kids: [{ tag: "body", b: [0, 0, page.w, page.h], kids: body }] }] }, -1);
  return {
    documents: [
      {
        documentURL: s("http://127.0.0.1/x"),
        title: empty,
        baseURL: empty,
        contentLanguage: empty,
        encodingName: empty,
        publicId: empty,
        systemId: empty,
        frameId: empty,
        nodes,
        layout,
        textBoxes,
        contentWidth: page.w * k,
        contentHeight: page.h * k,
        scrollOffsetX: 0,
        scrollOffsetY: (o.scrollY ?? 0) * k,
      },
    ],
    strings,
  };
}

const T = (text: string, b: R): S => ({ tag: "#text", text, b });
const decode = (snap: unknown, opts: Parameters<typeof planDecode>[1]): string => finishDecode(planDecode(snap, opts), null);
function* walk(n: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [n];
  while (stack.length > 0) {
    const x = stack.pop() as WebNode;
    yield x;
    if (x.k === "box") for (let i = x.children.length - 1; i >= 0; i--) stack.push(x.children[i]!);
  }
}
const textBox = (t: WebTree, text: string) => {
  const box = [...walk(t.root)].find((n) => n.k === "text" && n.text === text)?.box;
  return box ? { ...box } : undefined;
};

const VP = { w: 958, h: 751 };
const PAGE = { w: 958, h: 1600 };
function dashboard(): S[] {
  return [
    { tag: "header", b: [0, 0, 958, 60], style: { "background-color": "rgb(250, 250, 250)" }, kids: [T("UnaTask", [74, 20, 60, 20]), T("Buscar", [830, 20, 50, 20])] },
    { tag: "div", b: [50, 400, 430, 170], style: { "background-color": "rgb(255, 255, 255)" }, kids: [T("Cursos activos", [80, 420, 120, 20])] },
    { tag: "div", b: [494, 400, 430, 170], style: { "background-color": "rgb(255, 255, 255)" }, kids: [T("Pendientes", [524, 420, 90, 20])] },
  ];
}

test("lector: con deviceScale divide bounds, tramos, scroll y contenido; offsetRects y estilos quedan en px CSS", () => {
  const v = readSnapshot(raw(dashboard(), { vp: VP, page: PAGE, scrollY: 300, k: 2 }), SNAPSHOT_LIMITS, 2);
  const d = v.documents[0]!;
  assert.deepEqual(d.scroll, { x: 0, y: 300 });
  assert.deepEqual(d.content, { w: 958, h: 1600 });
  assert.deepEqual({ ...d.layout.bounds[0]! }, { x: 0, y: 0, w: 958, h: 751 }, "nodo documento = viewport en px CSS");
  const pend = d.layout.text.indexOf("Pendientes");
  assert.deepEqual({ ...d.layout.bounds[pend]! }, { x: 524, y: 420, w: 90, h: 20 });
  assert.deepEqual({ ...d.textBoxes.bounds[d.textBoxes.byLayout.get(pend)![0]!]! }, { x: 524, y: 420, w: 90, h: 20 });
  const card = d.layout.bounds.findIndex((b) => b.x === 494 && b.y === 400);
  assert.ok(card >= 0, "la tarjeta derecha conserva su posición CSS");
  assert.deepEqual({ ...d.layout.offsetRects![card]! }, { x: 494, y: 400, w: 430, h: 170 }, "offsetRects no se escala");
});

test("lector: escala fuera de rango o no finita → contract; isDeviceScale acota", () => {
  for (const k of [0, -2, Number.NaN, Number.POSITIVE_INFINITY, 100]) {
    assert.equal(isDeviceScale(k), false);
    assert.throws(() => readSnapshot(raw(dashboard(), { vp: VP, page: PAGE }), SNAPSHOT_LIMITS, k), (e: unknown) => e instanceof SnapshotError && e.code === "contract");
  }
  assert.ok(isDeviceScale(1) && isDeviceScale(2) && isDeviceScale(1.1) && isDeviceScale(0.55));
});

test("decodificar: a ×2 y ×1,5 con su deviceScale sale lo mismo que en px CSS (página entera y «Lo visible» con scroll)", () => {
  for (const k of [2, 1.5]) {
    const full = { viewport: VP };
    assert.equal(decode(raw(dashboard(), { vp: VP, page: PAGE, k }), { ...full, deviceScale: k }), decode(raw(dashboard(), { vp: VP, page: PAGE }), full), `×${k} página entera`);
    const visible = { viewport: VP, crop: { x: 0, y: 300, w: VP.w, h: VP.h } };
    const a = decode(raw(dashboard(), { vp: VP, page: PAGE, scrollY: 300, k }), { ...visible, deviceScale: k });
    assert.equal(a, decode(raw(dashboard(), { vp: VP, page: PAGE, scrollY: 300 }), visible), `×${k} lo visible`);
    assert.deepEqual({ w: parseWebTree(a).page.w, h: parseWebTree(a).page.h }, { w: 958, h: 751 });
  }
});

test("decodificar: sin deviceScale nada se deduce (móvil sin meta viewport: documento 980 px en un viewport de 390)", () => {
  // Regresión del bloqueo de la revisión: la heurística por el nodo documento encogía una página móvil a 0,4×.
  const mobile = [{ tag: "div", b: [0, 100, 100, 40] as R, style: { "background-color": "rgb(200, 0, 0)" }, kids: [T("Cien", [0, 100, 100, 40])] }];
  const tree = parseWebTree(decode(raw(mobile, { vp: { w: 980, h: 2121 }, page: { w: 980, h: 2121 } }), { viewport: { w: 390, h: 844 } }));
  assert.deepEqual(textBox(tree, "Cien"), { x: 0, y: 100, w: 100, h: 40 });
});

test("decodificar: scroll profundo a ×2 no se recorta antes de dividir (60 000 px CSS → 120 000 físicos)", () => {
  const body = [{ tag: "div", b: [0, 60_070, 300, 50] as R, style: { "background-color": "rgb(0, 0, 200)" }, kids: [T("Hondo", [10, 60_080, 80, 20])] }];
  const page = { w: 958, h: 70_000 };
  const tree = parseWebTree(decode(raw(body, { vp: VP, page, scrollY: 60_000, k: 2 }), { viewport: VP, crop: { x: 0, y: 60_000, w: VP.w, h: VP.h }, deviceScale: 2 }));
  assert.deepEqual(textBox(tree, "Hondo"), { x: 10, y: 80, w: 80, h: 20 });
});

test("«Lo visible» con pellizco: un fijo se coloca respecto al viewport de layout y, fuera de la vista, no entra", () => {
  // Pellizco 2×: el visual empieza en (101, 121) y mide 400×300; el de layout, en (0, 0) con scroll 0.
  const body: S[] = [
    { tag: "nav", b: [10, 10, 100, 40], style: { position: "fixed", "background-color": "rgb(10, 10, 10)" }, kids: [T("Fijo", [12, 12, 30, 16])] },
    { tag: "div", b: [150, 200, 200, 50], style: { "background-color": "rgb(0, 200, 0)" }, kids: [T("Dentro", [160, 210, 60, 16])] },
  ];
  const crop = { x: 101, y: 121, w: 400, h: 300 };
  const pinched = parseWebTree(decode(raw(body, { vp: { w: 800, h: 600 }, page: { w: 800, h: 2000 } }), { viewport: { w: 400, h: 300 }, crop: { ...crop, layoutX: 0, layoutY: 0 } }));
  assert.equal(textBox(pinched, "Fijo"), undefined, "el fijo queda arriba a la izquierda, fuera del viewport visual");
  assert.deepEqual(textBox(pinched, "Dentro"), { x: 59, y: 89, w: 60, h: 16 });
  // Un fijo que sí cae en la vista se desplaza `layout − recorte`.
  const inView: S[] = [{ tag: "nav", b: [150, 150, 100, 40], style: { position: "fixed", "background-color": "rgb(10, 10, 10)" }, kids: [T("Fijo", [152, 152, 30, 16])] }];
  const moved = parseWebTree(decode(raw(inView, { vp: { w: 800, h: 600 }, page: { w: 800, h: 2000 } }), { viewport: { w: 400, h: 300 }, crop: { ...crop, layoutX: 0, layoutY: 0 } }));
  assert.deepEqual(textBox(moved, "Fijo"), { x: 51, y: 31, w: 30, h: 16 });
});
