import assert from "node:assert/strict";
import { test } from "node:test";
import { finishDecode, planDecode } from "../../../../src/core/web/snapshot/snapshotDecode.ts";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import { normalizeDeviceScale, snapshotDeviceScale } from "../../../../src/core/web/snapshot/snapshotScale.ts";
import { SNAPSHOT_STYLES, type SnapshotStyle } from "../../../../src/core/web/snapshot/snapshotTypes.ts";

// Escritorio (Electron, pantalla Retina): `layout.bounds`, `textBoxes.bounds`, scroll y contenido llegan ×dpr; los
// estilos y `offsetRects`, en px CSS. El decodificador tiene que dar lo mismo que con un snapshot en px CSS.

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

/** Snapshot crudo con el nodo documento del tamaño del viewport; geometría de `layout`/`textBoxes` × `k`. */
function raw(body: S[], vp: { w: number; h: number }, page: { w: number; h: number }, scrollY: number, k: number): unknown {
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
  const layout = { nodeIndex: [] as number[], styles: [] as number[][], bounds: [] as R[], text: [] as number[], stackingContexts: { index: [] as number[] } };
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
  add({ tag: "#document", b: [0, 0, vp.w, vp.h], kids: [{ tag: "html", b: [0, 0, page.w, page.h], kids: [{ tag: "body", b: [0, 0, page.w, page.h], kids: body }] }] }, -1);
  return {
    documents: [{ documentURL: s("http://127.0.0.1/x"), title: empty, baseURL: empty, contentLanguage: empty, encodingName: empty, publicId: empty, systemId: empty, frameId: empty, nodes, layout, textBoxes, contentWidth: page.w * k, contentHeight: page.h * k, scrollOffsetX: 0, scrollOffsetY: scrollY * k }],
    strings,
  };
}

const T = (text: string, b: R): S => ({ tag: "#text", text, b });
const VP = { w: 958, h: 751 };
const PAGE = { w: 958, h: 1600 };
function body(): S[] {
  return [
    { tag: "header", b: [0, 0, 958, 60], style: { "background-color": "rgb(250, 250, 250)" }, kids: [T("UnaTask", [74, 20, 60, 20]), T("Buscar", [830, 20, 50, 20])] },
    { tag: "div", b: [50, 400, 430, 170], style: { "background-color": "rgb(255, 255, 255)" }, kids: [T("Cursos activos", [80, 420, 120, 20])] },
    { tag: "div", b: [494, 400, 430, 170], style: { "background-color": "rgb(255, 255, 255)" }, kids: [T("Pendientes", [524, 420, 90, 20])] },
  ];
}

test("escala: detecta ×2 con el nodo documento y no toca un snapshot en px CSS", () => {
  assert.equal(snapshotDeviceScale(readSnapshot(raw(body(), VP, PAGE, 0, 2)), VP), 2);
  assert.equal(snapshotDeviceScale(readSnapshot(raw(body(), VP, PAGE, 0, 1)), VP), 1);
  const css = readSnapshot(raw(body(), VP, PAGE, 0, 1));
  assert.equal(normalizeDeviceScale(css, VP), css, "escala 1: el mismo objeto");
  // Ancho y alto que no cuadran (no es una escala de dispositivo) → sin cambios.
  assert.equal(snapshotDeviceScale(readSnapshot(raw(body(), { w: 958, h: 751 }, PAGE, 0, 1)), { w: 479, h: 751 }), 1);
});

test("escala: página entera y «Lo visible» con scroll dan lo mismo a ×2 que en px CSS", () => {
  const run = (k: number, opts: Parameters<typeof planDecode>[1], scrollY: number) => finishDecode(planDecode(raw(body(), VP, PAGE, scrollY, k), opts), null);
  const full = { viewport: VP };
  assert.equal(run(2, full, 0), run(1, full, 0));
  const visible = { viewport: VP, crop: { x: 0, y: 300, w: VP.w, h: VP.h } };
  const a = run(2, visible, 300);
  assert.equal(a, run(1, visible, 300));
  const tree = JSON.parse(a) as { page: { w: number; h: number } };
  assert.deepEqual({ w: tree.page.w, h: tree.page.h }, { w: 958, h: 751 });
});

test("escala: ×1,5 (pantalla no Retina con zoom del sistema) también se normaliza", () => {
  const run = (k: number) => finishDecode(planDecode(raw(body(), VP, PAGE, 0, k), { viewport: VP }), null);
  assert.equal(run(1.5), run(1));
});
