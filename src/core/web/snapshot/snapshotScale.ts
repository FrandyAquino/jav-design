// Escala de dispositivo del snapshot (captura en el escritorio). En Electron, `DOMSnapshot.captureSnapshot` devuelve
// `layout.bounds`, `textBoxes.bounds`, `scrollOffset*` y `content*` en píxeles físicos (×`devicePixelRatio`, 2 en
// una pantalla Retina), mientras que `offsetRects`/`clientRects`/`scrollRects`, los estilos calculados y todo lo que
// mide el ayudante van en px CSS. Chrome (importar web, captura en vivo) los da en px CSS. Sin normalizar, la captura
// sale con las cajas al doble y recortada a la mitad.
//
// La escala se mide en el propio snapshot: la caja del nodo documento es el viewport y se compara con el viewport en
// px CSS que conoce quien llama. Solo se aplica si ancho y alto coinciden en una escala > 1; si no, se deja tal cual.
import { SNAPSHOT_NODE_TYPE, type SnapshotDocument, type SnapshotRect, type SnapshotView } from "./snapshotTypes.ts";

/** Por debajo no hay escala que corregir (redondeos, barras de scroll). */
const MIN_SCALE = 1.2;
const MAX_SCALE = 8;
/** Diferencia relativa admitida entre la escala por ancho y por alto. */
const TOLERANCE = 0.03;

/**
 * Escala de dispositivo del documento principal respecto a `viewport` (px CSS), o `1` si no la hay o no cuadra.
 * Pura: solo lee la caja del nodo documento.
 */
export function snapshotDeviceScale(view: SnapshotView, viewport: { readonly w: number; readonly h: number }): number {
  const doc = view.documents[0];
  if (!doc || !(viewport.w > 0) || !(viewport.h > 0)) return 1;
  let index = -1;
  for (let i = 0; i < doc.nodes.count; i++) {
    if (doc.nodes.type[i] === SNAPSHOT_NODE_TYPE.document) {
      index = i;
      break;
    }
  }
  const l = index >= 0 ? doc.layout.firstOfNode[index] : -1;
  if (l < 0) return 1;
  const box = doc.layout.bounds[l];
  const sw = box.w / viewport.w;
  const sh = box.h / viewport.h;
  if (!(sw >= MIN_SCALE && sw <= MAX_SCALE) || Math.abs(sw - sh) > sw * TOLERANCE) return 1;
  return Math.round(sw * 100) / 100;
}

const scaleRect = (r: SnapshotRect, k: number): SnapshotRect => ({ x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k });

function scaleDocument(doc: SnapshotDocument, k: number): SnapshotDocument {
  return {
    ...doc,
    scroll: { x: doc.scroll.x / k, y: doc.scroll.y / k },
    content: { w: doc.content.w / k, h: doc.content.h / k },
    layout: { ...doc.layout, bounds: doc.layout.bounds.map((r) => scaleRect(r, k)) },
    textBoxes: { ...doc.textBoxes, bounds: doc.textBoxes.bounds.map((r) => scaleRect(r, k)) },
  };
}

/** El snapshot con la geometría en px CSS (todos los documentos, también los marcos). Escala 1 = el mismo objeto. */
export function normalizeDeviceScale(view: SnapshotView, viewport: { readonly w: number; readonly h: number }): SnapshotView {
  const k = snapshotDeviceScale(view, viewport);
  if (k === 1) return view;
  return { ...view, documents: view.documents.map((d) => scaleDocument(d, k)) };
}
