/**
 * Lector hostil del snapshot (spec 066 · C1, F1-T2). Recibe el `result` de `DOMSnapshot.captureSnapshot` ya pasado
 * por `JSON.parse` (`unknown`: la página y el motor son hostiles) y devuelve una `SnapshotView` que el árbol, el
 * estilo y el worker pueden indexar sin volver a comprobar nada.
 *
 * Reglas (mismas que `parseWebTree`):
 * - Solo se leen propiedades propias y conocidas (`Object.hasOwn`, nunca `__proto__`/`constructor`/`prototype`);
 *   los atributos van a objetos sin prototipo y una clave reservada se descarta.
 * - Topes (`tooBig`) **antes** de reservar memoria proporcional a la entrada: número de cadenas y documentos, y
 *   longitudes de las columnas de nodos, layouts y tramos sumando todos los documentos.
 * - Forma inesperada (`contract`): falta un campo que Chrome siempre manda, una columna no es arreglo, longitudes
 *   distintas entre columnas, un índice estructural (padre, cadena, nodo del layout, layout del tramo) fuera de
 *   rango, `parentIndex` hacia delante o en ciclo, un número no finito o un tramo fuera de su texto. Es lo que
 *   pasaría si el protocolo cambiara: se usa la reserva v1 (D5).
 * - Daño local (`stats.dropped`): un dato raro de un nodo inexistente, un valor fuera de catálogo, un atributo con
 *   nombre reservado o vacío, un marco que apunta hacia atrás. Se descarta y se sigue.
 * - Coordenadas finitas: se acotan a `±maxCoord` (anchos y altos a `[0, maxCoord]`), como hace el árbol.
 *
 * Una sola pasada lineal por columna, sin recursión ni cierres por elemento; columnas en `Int32Array`/`Uint8Array`
 * y las cadenas se comparten con `strings` (no se copian). Los mensajes de error son texto fijo: nunca llevan
 * datos de la página.
 */
import { RESERVED_KEYS } from "../../model/safe.ts";
import {
  isDeviceScale,
  type ReadSnapshot,
  SNAPSHOT_LIMITS,
  SNAPSHOT_SHADOW_TYPES,
  SNAPSHOT_STYLES,
  SNAPSHOT_RECORDED_STYLE_COUNT,
  type SnapshotAttrs,
  type SnapshotDocument,
  SnapshotError,
  type SnapshotLayout,
  type SnapshotLimits,
  type SnapshotNodes,
  type SnapshotRect,
  type SnapshotShadowType,
  type SnapshotTextBoxes,
  type SnapshotView,
} from "./snapshotTypes.ts";

type Rec = Record<string, unknown>;

/** Estado de una lectura: cadenas ya validadas, topes y contador de descartes. */
interface Ctx {
  readonly strings: readonly string[];
  readonly limits: SnapshotLimits;
  /**
   * Escala de dispositivo de la geometría (`deviceScale`): `layout.bounds`, `textBoxes.bounds`, `scrollOffset*` y
   * `content*` se dividen por ella **antes** de acotar a `±maxCoord`, para que una coordenada CSS válida que llega en
   * píxeles físicos no se recorte. `1` = ya en px CSS.
   */
  readonly scale: number;
  dropped: number;
}

const INT32_MAX = 2_147_483_647;
/** `nodeType` del DOM (1–12). */
const MAX_NODE_TYPE = 12;
const PSEUDO_TYPE_RE = /^[a-z-]+$/;
const SHADOW_TYPES: readonly string[] = SNAPSHOT_SHADOW_TYPES;

/** Fila de estilos de un layout sin estilo propio (el del documento): todo `""`, compartida. */
const EMPTY_STYLE_ROW: readonly string[] = Object.freeze(SNAPSHOT_STYLES.map(() => ""));
/** Atributos de un nodo sin atributos: un único objeto vacío sin prototipo, congelado y compartido. */
const EMPTY_ATTRS: SnapshotAttrs = Object.freeze(Object.create(null) as Record<string, string>);

function contract(message: string): never {
  throw new SnapshotError("contract", message);
}
function tooBig(message: string): never {
  throw new SnapshotError("tooBig", message);
}

/** Objeto plano (no arreglo) o `null`. */
function rec(v: unknown): Rec | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null;
}
/** Propiedad propia y no reservada. */
function own(o: Rec, key: string): unknown {
  return RESERVED_KEYS.has(key) || !Object.hasOwn(o, key) ? undefined : o[key];
}
function needRec(o: Rec, key: string, what: string): Rec {
  return rec(own(o, key)) ?? contract(`snapshot: falta ${what}`);
}
function needArr(o: Rec, key: string, what: string): unknown[] {
  const v = own(o, key);
  return Array.isArray(v) ? v : contract(`snapshot: ${what} no es una lista`);
}
/** Columna opcional: `null` si no vino; si vino, tiene que ser lista. */
function optArr(o: Rec, key: string, what: string): unknown[] | null {
  const v = own(o, key);
  if (v === undefined) return null;
  return Array.isArray(v) ? v : contract(`snapshot: ${what} no es una lista`);
}
function isInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}
/** Entero en `[lo, hi]` o `contract`. */
function intIn(v: unknown, lo: number, hi: number, what: string): number {
  return isInt(v) && v >= lo && v <= hi ? v : contract(`snapshot: ${what} fuera de rango`);
}
/** Índice de `strings` (`-1` → `""`) o `contract`. */
function strAt(ctx: Ctx, v: unknown, what: string): string {
  if (v === -1) return "";
  return ctx.strings[intIn(v, 0, ctx.strings.length - 1, what)]!;
}
/** Número finito (`contract` si no) acotado a `[lo, hi]`. */
function clampNum(v: unknown, lo: number, hi: number, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) contract(`snapshot: ${what} no es un número finito`);
  return v < lo ? lo : v > hi ? hi : v;
}
function sameLength(col: readonly unknown[], n: number, what: string): void {
  if (col.length !== n) contract(`snapshot: ${what} con longitud distinta`);
}

/** Número finito dividido por `k` (escala de dispositivo) y después acotado. */
function scaledNum(v: unknown, k: number, lo: number, hi: number, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) contract(`snapshot: ${what} no es un número finito`);
  return clampNum(k === 1 ? v : v / k, lo, hi, what);
}
/** `[x, y, w, h]` finito, en px CSS (÷ `k`) y acotado. */
function rectOf(v: unknown, max: number, what: string, k = 1): SnapshotRect {
  if (!Array.isArray(v) || v.length !== 4) contract(`snapshot: ${what} no es un rectángulo`);
  return {
    x: scaledNum(v[0], k, -max, max, what),
    y: scaledNum(v[1], k, -max, max, what),
    w: scaledNum(v[2], k, 0, max, what),
    h: scaledNum(v[3], k, 0, max, what),
  };
}
/** Columna de rectángulos de `includeDOMRects`: `null` si no vino; `[]` por layout → `null`. */
function optRects(o: Rec, key: string, n: number, max: number, what: string): (SnapshotRect | null)[] | null {
  const col = optArr(o, key, what);
  if (!col) return null;
  sameLength(col, n, what);
  const out = new Array<SnapshotRect | null>(n);
  for (let i = 0; i < n; i++) {
    const r = col[i];
    out[i] = Array.isArray(r) && r.length === 0 ? null : rectOf(r, max, what);
  }
  return out;
}

// ─── Datos raros ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Pares dispersos `{ index[], value[] }`. La forma (listas, enteros, misma longitud) es contrato; un índice que no
 * cae en `[0, count)`, repetido o un valor rechazado por `accept` se descarta. `-1` en el valor = sin cadena.
 */
function rareStrings(
  ctx: Ctx,
  o: Rec,
  key: string,
  count: number,
  accept: (s: string) => boolean,
): Map<number, string> {
  const out = new Map<number, string>();
  const r = own(o, key);
  if (r === undefined) return out;
  const data = rec(r) ?? contract(`snapshot: dato raro ${key} con forma inesperada`);
  const index = needArr(data, "index", `índices de ${key}`);
  const value = needArr(data, "value", `valores de ${key}`);
  sameLength(value, index.length, `valores de ${key}`);
  for (let k = 0; k < index.length; k++) {
    const i = index[k];
    if (!isInt(i)) contract(`snapshot: índice de ${key} no entero`);
    const s = value[k] === -1 ? null : strAt(ctx, value[k], `cadena de ${key}`);
    if (s === null || i < 0 || i >= count || out.has(i) || !accept(s)) {
      ctx.dropped++;
      continue;
    }
    out.set(i, s);
  }
  return out;
}

function rareBooleans(ctx: Ctx, o: Rec, key: string, count: number): Set<number> {
  const out = new Set<number>();
  const r = own(o, key);
  if (r === undefined) return out;
  const data = rec(r) ?? contract(`snapshot: dato raro ${key} con forma inesperada`);
  const index = needArr(data, "index", `índices de ${key}`);
  for (let k = 0; k < index.length; k++) {
    const i = index[k];
    if (!isInt(i)) contract(`snapshot: índice de ${key} no entero`);
    if (i < 0 || i >= count || out.has(i)) ctx.dropped++;
    else out.add(i);
  }
  return out;
}

/**
 * Marco → documento. Solo hacia **delante** (un documento posterior al actual) y cada documento como mucho una
 * vez: así los marcos forman un árbol y quien los recorra no puede entrar en un ciclo ni multiplicar el trabajo.
 */
function contentDocuments(ctx: Ctx, o: Rec, count: number, docIndex: number, claimed: Uint8Array): Map<number, number> {
  const out = new Map<number, number>();
  const r = own(o, "contentDocumentIndex");
  if (r === undefined) return out;
  const data = rec(r) ?? contract("snapshot: dato raro contentDocumentIndex con forma inesperada");
  const index = needArr(data, "index", "índices de contentDocumentIndex");
  const value = needArr(data, "value", "valores de contentDocumentIndex");
  sameLength(value, index.length, "valores de contentDocumentIndex");
  for (let k = 0; k < index.length; k++) {
    const i = index[k], d = value[k];
    if (!isInt(i) || !isInt(d)) contract("snapshot: contentDocumentIndex no entero");
    if (i < 0 || i >= count || out.has(i) || d <= docIndex || d >= claimed.length || claimed[d]) {
      ctx.dropped++;
      continue;
    }
    claimed[d] = 1;
    out.set(i, d);
  }
  return out;
}

// ─── Columnas ─────────────────────────────────────────────────────────────────────────────────────────────────

function readNodes(ctx: Ctx, raw: Rec, docIndex: number, claimed: Uint8Array): SnapshotNodes {
  const parentCol = needArr(raw, "parentIndex", "nodes.parentIndex");
  const count = parentCol.length;
  if (count === 0) contract("snapshot: documento sin nodos");
  const typeCol = needArr(raw, "nodeType", "nodes.nodeType");
  const nameCol = needArr(raw, "nodeName", "nodes.nodeName");
  const valueCol = needArr(raw, "nodeValue", "nodes.nodeValue");
  const backendCol = needArr(raw, "backendNodeId", "nodes.backendNodeId");
  const attrCol = needArr(raw, "attributes", "nodes.attributes");
  sameLength(typeCol, count, "nodes.nodeType");
  sameLength(nameCol, count, "nodes.nodeName");
  sameLength(valueCol, count, "nodes.nodeValue");
  sameLength(backendCol, count, "nodes.backendNodeId");
  sameLength(attrCol, count, "nodes.attributes");

  const parent = new Int32Array(count);
  const type = new Uint8Array(count);
  const backendId = new Int32Array(count);
  const name = new Array<string>(count);
  const value = new Array<string>(count);
  const attrs = new Array<SnapshotAttrs>(count);
  const maxPairs = ctx.limits.maxAttributes;

  for (let i = 0; i < count; i++) {
    // Orden previo: la raíz (y solo ella) sin padre; el resto, un padre ya visto. Esto excluye ciclos y saltos.
    const p = parentCol[i];
    if (i === 0) {
      if (p !== -1) contract("snapshot: la raíz tiene padre");
      parent[0] = -1;
    } else parent[i] = intIn(p, 0, i - 1, "nodes.parentIndex");
    type[i] = intIn(typeCol[i], 1, MAX_NODE_TYPE, "nodes.nodeType");
    backendId[i] = intIn(backendCol[i], 1, INT32_MAX, "nodes.backendNodeId");
    name[i] = strAt(ctx, nameCol[i], "nodes.nodeName");
    value[i] = strAt(ctx, valueCol[i], "nodes.nodeValue");

    const pairs = attrCol[i];
    if (!Array.isArray(pairs) || pairs.length % 2 !== 0) contract("snapshot: nodes.attributes con forma inesperada");
    if (pairs.length === 0) {
      attrs[i] = EMPTY_ATTRS;
      continue;
    }
    const a = Object.create(null) as Record<string, string>;
    const n = Math.min(pairs.length / 2, maxPairs);
    // Los pares que pasan del tope no se leen: cuentan como descartados.
    ctx.dropped += pairs.length / 2 - n;
    for (let k = 0; k < n; k++) {
      const key = strAt(ctx, pairs[2 * k], "nombre de atributo");
      const val = strAt(ctx, pairs[2 * k + 1], "valor de atributo");
      if (key === "" || RESERVED_KEYS.has(key) || Object.hasOwn(a, key)) {
        ctx.dropped++;
        continue;
      }
      a[key] = val;
    }
    attrs[i] = a;
  }

  const maxPseudo = ctx.limits.maxPseudoChars;
  const pseudoOk = (s: string) => s.length <= maxPseudo && PSEUDO_TYPE_RE.test(s);
  const pseudoIdOk = (s: string) => s.length > 0 && s.length <= maxPseudo;
  const any = () => true;
  return {
    count,
    parent,
    type,
    name,
    value,
    backendId,
    attrs,
    shadowRootType: rareStrings(ctx, raw, "shadowRootType", count, (s) => SHADOW_TYPES.includes(s)) as Map<
      number,
      SnapshotShadowType
    >,
    textValue: rareStrings(ctx, raw, "textValue", count, any),
    inputValue: rareStrings(ctx, raw, "inputValue", count, any),
    inputChecked: rareBooleans(ctx, raw, "inputChecked", count),
    optionSelected: rareBooleans(ctx, raw, "optionSelected", count),
    contentDocument: contentDocuments(ctx, raw, count, docIndex, claimed),
    pseudoType: rareStrings(ctx, raw, "pseudoType", count, pseudoOk),
    pseudoIdentifier: rareStrings(ctx, raw, "pseudoIdentifier", count, pseudoIdOk),
    clickable: rareBooleans(ctx, raw, "isClickable", count),
    currentSourceURL: rareStrings(ctx, raw, "currentSourceURL", count, any),
    originURL: rareStrings(ctx, raw, "originURL", count, any),
  };
}

function readLayout(ctx: Ctx, raw: Rec, nodeCount: number): SnapshotLayout {
  const nodeCol = needArr(raw, "nodeIndex", "layout.nodeIndex");
  const count = nodeCol.length;
  const styleCol = needArr(raw, "styles", "layout.styles");
  const boundsCol = needArr(raw, "bounds", "layout.bounds");
  const textCol = needArr(raw, "text", "layout.text");
  sameLength(styleCol, count, "layout.styles");
  sameLength(boundsCol, count, "layout.bounds");
  sameLength(textCol, count, "layout.text");
  if (rec(own(raw, "stackingContexts")) === null) contract("snapshot: falta layout.stackingContexts");
  const max = ctx.limits.maxCoord;
  const width = SNAPSHOT_STYLES.length;

  const node = new Int32Array(count);
  const firstOfNode = new Int32Array(nodeCount).fill(-1);
  const styles = new Array<readonly string[]>(count);
  const bounds = new Array<SnapshotRect>(count);
  const text = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    const n = intIn(nodeCol[i], 0, nodeCount - 1, "layout.nodeIndex");
    node[i] = n;
    if (firstOfNode[n] === -1) firstOfNode[n] = i;

    const row = styleCol[i];
    if (!Array.isArray(row)) contract("snapshot: layout.styles con forma inesperada");
    if (row.length === 0) styles[i] = EMPTY_STYLE_ROW;
    else {
      if (row.length !== width && row.length !== SNAPSHOT_RECORDED_STYLE_COUNT) contract("snapshot: layout.styles con un número de propiedades inesperado");
      const s = new Array<string>(width);
      for (let k = 0; k < width; k++) s[k] = k < row.length ? strAt(ctx, row[k], "layout.styles") : "";
      styles[i] = s;
    }
    bounds[i] = rectOf(boundsCol[i], max, "layout.bounds", ctx.scale);
    text[i] = strAt(ctx, textCol[i], "layout.text");
  }

  let paintOrder: Int32Array | null = null;
  const paintCol = optArr(raw, "paintOrders", "layout.paintOrders");
  if (paintCol) {
    sameLength(paintCol, count, "layout.paintOrders");
    paintOrder = new Int32Array(count);
    for (let i = 0; i < count; i++) paintOrder[i] = intIn(paintCol[i], 0, INT32_MAX, "layout.paintOrders");
  }

  return {
    count,
    node,
    firstOfNode,
    styles,
    bounds,
    text,
    stackingContexts: rareBooleans(ctx, raw, "stackingContexts", count),
    paintOrder,
    offsetRects: optRects(raw, "offsetRects", count, max, "layout.offsetRects"),
    scrollRects: optRects(raw, "scrollRects", count, max, "layout.scrollRects"),
    clientRects: optRects(raw, "clientRects", count, max, "layout.clientRects"),
  };
}

function readTextBoxes(ctx: Ctx, raw: Rec, layoutText: readonly string[]): SnapshotTextBoxes {
  const layoutCol = needArr(raw, "layoutIndex", "textBoxes.layoutIndex");
  const count = layoutCol.length;
  const boundsCol = needArr(raw, "bounds", "textBoxes.bounds");
  const startCol = needArr(raw, "start", "textBoxes.start");
  const lengthCol = needArr(raw, "length", "textBoxes.length");
  sameLength(boundsCol, count, "textBoxes.bounds");
  sameLength(startCol, count, "textBoxes.start");
  sameLength(lengthCol, count, "textBoxes.length");
  const max = ctx.limits.maxCoord;

  const layout = new Int32Array(count);
  const bounds = new Array<SnapshotRect>(count);
  const start = new Int32Array(count);
  const length = new Int32Array(count);
  const byLayout = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const l = intIn(layoutCol[i], 0, layoutText.length - 1, "textBoxes.layoutIndex");
    const size = layoutText[l]!.length;
    const s = intIn(startCol[i], 0, size, "textBoxes.start");
    const n = intIn(lengthCol[i], 0, size - s, "textBoxes.length");
    layout[i] = l;
    start[i] = s;
    length[i] = n;
    bounds[i] = rectOf(boundsCol[i], max, "textBoxes.bounds", ctx.scale);
    const list = byLayout.get(l);
    if (list) list.push(i);
    else byLayout.set(l, [i]);
  }
  return { count, layout, bounds, start, length, byLayout };
}

/** Escalar opcional del documento: `0` si no vino; si vino, finito, en px CSS (÷ `k`) y acotado. */
function optNum(o: Rec, key: string, lo: number, hi: number, k: number): number {
  const v = own(o, key);
  return v === undefined ? 0 : scaledNum(v, k, lo, hi, key);
}

function readDocument(ctx: Ctx, raw: Rec, docIndex: number, claimed: Uint8Array): SnapshotDocument {
  const nodes = readNodes(ctx, needRec(raw, "nodes", "nodes"), docIndex, claimed);
  const layout = readLayout(ctx, needRec(raw, "layout", "layout"), nodes.count);
  const textBoxes = readTextBoxes(ctx, needRec(raw, "textBoxes", "textBoxes"), layout.text);
  const max = ctx.limits.maxCoord;
  return {
    url: strAt(ctx, own(raw, "documentURL"), "documentURL"),
    baseUrl: strAt(ctx, own(raw, "baseURL"), "baseURL"),
    frameId: strAt(ctx, own(raw, "frameId"), "frameId"),
    scroll: { x: optNum(raw, "scrollOffsetX", -max, max, ctx.scale), y: optNum(raw, "scrollOffsetY", -max, max, ctx.scale) },
    content: { w: optNum(raw, "contentWidth", 0, max, ctx.scale), h: optNum(raw, "contentHeight", 0, max, ctx.scale) },
    nodes,
    layout,
    textBoxes,
  };
}

// ─── Entrada ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Longitud de una columna para los topes, sin leer su contenido (`contract` si no es lista). */
function columnLength(doc: Rec, part: string, column: string): number {
  return needArr(needRec(doc, part, part), column, `${part}.${column}`).length;
}

export const readSnapshot: ReadSnapshot = (raw: unknown, limits: SnapshotLimits = SNAPSHOT_LIMITS, deviceScale = 1): SnapshotView => {
  if (!isDeviceScale(deviceScale)) contract("snapshot: escala de dispositivo fuera de rango");
  const top = rec(raw) ?? contract("snapshot: la respuesta no es un objeto");
  const docs = needArr(top, "documents", "documents");
  const stringCol = needArr(top, "strings", "strings");

  // Topes antes de reservar nada proporcional a la entrada.
  if (stringCol.length > limits.maxStrings) tooBig("snapshot: demasiadas cadenas");
  if (docs.length > limits.maxDocuments) tooBig("snapshot: demasiados documentos");
  if (docs.length === 0) contract("snapshot: sin documento principal");
  const parts = new Array<Rec>(docs.length);
  let nodes = 0, layouts = 0, boxes = 0;
  for (let d = 0; d < docs.length; d++) {
    const doc = rec(docs[d]) ?? contract("snapshot: documento con forma inesperada");
    parts[d] = doc;
    nodes += columnLength(doc, "nodes", "parentIndex");
    layouts += columnLength(doc, "layout", "nodeIndex");
    boxes += columnLength(doc, "textBoxes", "layoutIndex");
  }
  if (nodes > limits.maxNodes) tooBig("snapshot: demasiados nodos");
  if (layouts > limits.maxLayouts) tooBig("snapshot: demasiados layouts");
  if (boxes > limits.maxTextBoxes) tooBig("snapshot: demasiados tramos de texto");

  const maxChars = limits.maxStringChars;
  for (let i = 0; i < stringCol.length; i++) {
    const s = stringCol[i];
    if (typeof s !== "string") contract("snapshot: strings contiene algo que no es una cadena");
    if (s.length > maxChars) tooBig("snapshot: cadena demasiado larga");
  }

  // Ya comprobado que todas son cadenas: se comparten sin copiar.
  const ctx: Ctx = { strings: stringCol as string[], limits, scale: deviceScale, dropped: 0 };
  const claimed = new Uint8Array(docs.length);
  const documents = new Array<SnapshotDocument>(docs.length);
  for (let d = 0; d < docs.length; d++) documents[d] = readDocument(ctx, parts[d]!, d, claimed);

  return {
    documents,
    stats: { strings: stringCol.length, nodes, layouts, textBoxes: boxes, dropped: ctx.dropped },
  };
};
