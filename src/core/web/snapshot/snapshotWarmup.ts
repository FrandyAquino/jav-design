/**
 * Calentamiento del decodificador v2 (spec 066 · F1-T10, rendimiento). Puro: sin Node ni DOM.
 *
 * Cada captura usa un hilo nuevo (el montón de un hilo que vio una página hostil no se reutiliza, D4), así que
 * `readSnapshot`, `composeTree` y `finishDecode` corrían siempre en frío: medido en `tabla@2000` (20 000 elementos,
 * 10,6 MB), la primera decodificación de un hilo tarda ≈ 2–3× lo que tarda la misma decodificación ya optimizada
 * por V8. El hilo se arranca en el paso `launch` y espera ≈ 1 s (carga y asentado de la página) sin hacer nada:
 * en ese hueco decodifica una vez este snapshot **sintético y nuestro** (nunca datos de una página), y la captura
 * real encuentra el código ya compilado.
 *
 * El snapshot sintético tiene la forma cruda de CDP con `SNAPSHOT_CAPTURE_PARAMS` (estilos por layout, rectángulos,
 * orden de pintura, cajas de texto) y recorre los caminos calientes: filas flex con texto, bordes, un recorte con
 * scroll, un posicionado y un campo. Lo que salga se descarta; un fallo aquí no es un error (solo no calienta).
 */
import { finishDecode, planDecode } from "./snapshotDecode.ts";
import { readSnapshot } from "./snapshotRead.ts";
import { SNAPSHOT_STYLES, type SnapshotStyle } from "./snapshotTypes.ts";

/** Filas del snapshot sintético: ≈ 6 elementos y 3 textos por fila (≈ 2 400 elementos, < 1 MB de JSON). */
export const WARMUP_ROWS = 400;

type Rect = [number, number, number, number];

const BASE: Partial<Record<SnapshotStyle, string>> = {
  display: "block",
  visibility: "visible",
  opacity: "1",
  position: "static",
  "z-index": "auto",
  "overflow-x": "visible",
  "overflow-y": "visible",
  transform: "none",
  "transform-origin": "0px 0px",
  "background-color": "rgba(0, 0, 0, 0)",
  "background-image": "none",
  "background-size": "auto",
  "border-top-width": "0px",
  "border-right-width": "0px",
  "border-bottom-width": "0px",
  "border-left-width": "0px",
  "border-top-style": "none",
  "border-right-style": "none",
  "border-bottom-style": "none",
  "border-left-style": "none",
  "border-top-color": "rgb(0, 0, 0)",
  "border-right-color": "rgb(0, 0, 0)",
  "border-bottom-color": "rgb(0, 0, 0)",
  "border-left-color": "rgb(0, 0, 0)",
  "border-top-left-radius": "0px",
  "border-top-right-radius": "0px",
  "border-bottom-right-radius": "0px",
  "border-bottom-left-radius": "0px",
  "box-shadow": "none",
  filter: "none",
  "backdrop-filter": "none",
  color: "rgb(28, 35, 48)",
  "font-family": "Inter, sans-serif",
  "font-size": "13px",
  "font-weight": "400",
  "font-style": "normal",
  "line-height": "18.2px",
  "letter-spacing": "normal",
  "text-align": "start",
  "text-transform": "none",
  "text-decoration-line": "none",
  "white-space": "normal",
  "flex-direction": "row",
  "flex-wrap": "nowrap",
  "align-items": "normal",
  "justify-content": "normal",
  "row-gap": "normal",
  "column-gap": "normal",
  "padding-top": "0px",
  "padding-right": "0px",
  "padding-bottom": "0px",
  "padding-left": "0px",
  "object-fit": "fill",
  "content-visibility": "visible",
  "-webkit-text-security": "none",
};

interface Spec {
  tag: string;
  b?: Rect;
  text?: string;
  style?: Partial<Record<SnapshotStyle, string>>;
  attrs?: Record<string, string>;
  kids?: Spec[];
}

/** Snapshot crudo sintético de `rows` filas (forma de `DOMSnapshot.captureSnapshot`). Determinista. */
export function warmupSnapshot(rows: number = WARMUP_ROWS): unknown {
  const strings: string[] = [];
  const index = new Map<string, number>();
  const s = (v: string): number => {
    let i = index.get(v);
    if (i === undefined) {
      i = strings.length;
      strings.push(v);
      index.set(v, i);
    }
    return i;
  };
  const empty = s("");
  const nodes = {
    parentIndex: [] as number[],
    nodeType: [] as number[],
    nodeName: [] as number[],
    nodeValue: [] as number[],
    backendNodeId: [] as number[],
    attributes: [] as number[][],
    inputValue: { index: [] as number[], value: [] as number[] },
  };
  const layout = {
    nodeIndex: [] as number[],
    styles: [] as number[][],
    bounds: [] as Rect[],
    text: [] as number[],
    stackingContexts: { index: [] as number[] },
    paintOrders: [] as number[],
    offsetRects: [] as Rect[],
    scrollRects: [] as Rect[],
    clientRects: [] as Rect[],
  };
  const textBoxes = { layoutIndex: [] as number[], bounds: [] as Rect[], start: [] as number[], length: [] as number[] };
  const styleRow = (st: Spec["style"]) => SNAPSHOT_STYLES.map((p) => s(st?.[p] ?? BASE[p] ?? ""));

  const add = (n: Spec, parent: number): void => {
    const i = nodes.parentIndex.length;
    const isText = n.tag === "#text";
    const isDoc = n.tag === "#document";
    nodes.parentIndex.push(parent);
    nodes.nodeType.push(isText ? 3 : isDoc ? 9 : 1);
    nodes.nodeName.push(s(isText || isDoc ? n.tag : n.tag.toUpperCase()));
    nodes.nodeValue.push(isText ? s(n.text ?? "") : empty);
    nodes.backendNodeId.push(i + 1);
    nodes.attributes.push(Object.entries(n.attrs ?? {}).flatMap(([k, v]) => [s(k), s(v)]));
    if (n.tag === "input") { nodes.inputValue.index.push(i); nodes.inputValue.value.push(s(n.attrs?.value ?? "")); }
    if (n.b) {
      const l = layout.nodeIndex.length;
      layout.nodeIndex.push(i);
      layout.styles.push(isText ? [] : styleRow(n.style));
      layout.bounds.push(n.b);
      layout.text.push(isText ? s(n.text ?? "") : empty);
      layout.paintOrders.push(l);
      layout.offsetRects.push(isText ? [0, 0, 0, 0] : [n.b[0], n.b[1], n.b[2], n.b[3]]);
      layout.scrollRects.push(isText ? [0, 0, 0, 0] : [0, 0, n.b[2], n.b[3]]);
      layout.clientRects.push(isText ? [0, 0, 0, 0] : [0, 0, n.b[2], n.b[3]]);
      if (n.style?.position && n.style.position !== "static") layout.stackingContexts.index.push(l);
      if (isText) {
        textBoxes.layoutIndex.push(l);
        textBoxes.bounds.push(n.b);
        textBoxes.start.push(0);
        textBoxes.length.push((n.text ?? "").length);
      }
    }
    for (const k of n.kids ?? []) add(k, i);
  };

  const W = 1280;
  const ROW = 36;
  const list: Spec[] = [];
  for (let r = 0; r < rows; r++) {
    const y = 80 + r * ROW;
    list.push({
      tag: "div",
      b: [24, y, W - 48, ROW],
      style: {
        display: "flex",
        "align-items": "center",
        "column-gap": "12px",
        "padding-left": "12px",
        "border-bottom-width": "1px",
        "border-bottom-style": "solid",
        "border-bottom-color": "rgb(227, 230, 235)",
        "background-color": r % 2 ? "rgb(250, 251, 252)" : "rgb(255, 255, 255)",
      },
      kids: [
        { tag: "span", b: [36, y + 9, 160, 18], kids: [{ tag: "#text", text: `Fila ${r}`, b: [36, y + 9, 60, 18] }] },
        {
          tag: "span",
          b: [208, y + 8, 90, 20],
          style: { "border-top-left-radius": "10px", "border-top-right-radius": "10px", "border-bottom-right-radius": "10px", "border-bottom-left-radius": "10px", "background-color": "rgb(232, 240, 253)", color: "rgb(47, 111, 222)", "font-weight": "600" },
          kids: [{ tag: "#text", text: "Activa", b: [216, y + 9, 40, 18] }],
        },
        { tag: "span", b: [310, y + 9, 200, 18], style: { "text-align": "right", "white-space": "nowrap" }, kids: [{ tag: "#text", text: `${(r * 37) % 1000},00 €`, b: [440, y + 9, 70, 18] }] },
        { tag: "input", b: [530, y + 6, 160, 24], attrs: { type: "text", value: `v${r}` }, style: { "border-top-width": "1px", "border-top-style": "solid", "padding-left": "6px" } },
      ],
    });
  }
  const height = 80 + rows * ROW + 40;
  const body: Spec[] = [
    { tag: "header", b: [0, 0, W, 64], style: { position: "sticky", "z-index": "2", "box-shadow": "rgba(0, 0, 0, 0.1) 0px 1px 3px 0px", display: "flex", "justify-content": "space-between" }, kids: [{ tag: "#text", text: "Calentamiento", b: [24, 20, 120, 24] }] },
    { tag: "main", b: [0, 64, W, height - 64], style: { "overflow-y": "auto", "overflow-x": "hidden" }, kids: list },
  ];
  add({ tag: "#document", kids: [{ tag: "html", b: [0, 0, W, height], kids: [{ tag: "body", b: [0, 0, W, height], kids: body }] }] }, -1);
  return {
    documents: [
      {
        documentURL: s("http://127.0.0.1/calentamiento"),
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
        contentWidth: W,
        contentHeight: height,
      },
    ],
    strings,
  };
}

/**
 * Decodifica una vez el snapshot sintético (lector, árbol y conversión) para que V8 compile los caminos calientes
 * antes de la captura real. Devuelve los ms que tardó, o `null` si algo falló (no se propaga: solo no calienta).
 */
export function warmDecoder(rows: number = WARMUP_ROWS): number | null {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  try {
    const raw = JSON.parse(JSON.stringify(warmupSnapshot(rows))) as unknown;
    const planned = planDecode(readSnapshot(raw), { viewport: { w: 1280, h: 800 }, maxPageHeight: 16_000 });
    finishDecode(planned, null);
  } catch {
    return null;
  }
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  return Math.round((t1 - t0) * 10) / 10;
}
