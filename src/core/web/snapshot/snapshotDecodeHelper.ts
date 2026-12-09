/**
 * Respuesta del ayudante del mundo aislado → datos que usa el decodificador v2 (spec 066 · D2.3, C1, C4; F1-T8).
 * Puro: sin Node ni DOM.
 *
 * La respuesta (`server/web/snapshotHelper.ts · SnapshotHelperOutput`, `{ v: 1, svg, top, topKnown, backdrop, faces, missing, select }`)
 * es **dato hostil**: la produce código que corre en una página que no controlamos (el mundo aislado protege las
 * funciones, no los datos). Reglas:
 *
 * - Nada se copia tal cual: se reconstruye con claves propias (`Object.hasOwn`, sin `__proto__`/`constructor`/
 *   `prototype`) y solo lo que se conoce.
 * - Cada SVG y cada fondo va por su `backendNodeId` y **solo** si ese id está en el plan (los ids ajenos se
 *   ignoran; con un id repetido gana el primero). Nunca se empareja por orden.
 * - SVG: XML que empieza por `<svg` y ≤ `WEB_LIMITS.maxSvgChars`, reescrito con la lista blanca (`cleanWebSvg`: el
 *   trabajo pesado queda en el worker y `parseWebTree` solo lo comprueba en el hilo principal); tamaño finito en (0, `WEB_MAX_COORD`] o se ignora
 *   el tamaño (la caja la da el snapshot).
 * - `top`: elementos que el ayudante vio en la capa superior (`:modal`/`:popover-open`). Con `topKnown: true` (el
 *   servidor la enumeró con `findTopLayer` y les puso el `backendNodeId` con `DOM.describeNode`) es la capa superior
 *   entera hasta `maxTopLayerTargets` y el decodificador recompone el árbol con ella si no coincide con la heurística
 *   del plan (`snapshotTree · ComposeOptions.topLayer`); sin `topKnown` solo cuentan los ids del plan.
 * - `select`: etiqueta de cada desplegable del plan (`plan.select`), por su `backendNodeId`: `{ id, text, secret }`.
 *   Solo un `secret: false` literal con `text` cadena deja ver el texto (recortado a `maxText`); cualquier otra forma
 *   cuenta como protegida y el texto solo dice si había algo (C2). Un select del plan sin entrada válida no está en el
 *   mapa y el decodificador lo enmascara.
 * - `::backdrop`: solo de un id de `top` (sin `topKnown`, de uno del plan); color CSS ≤ 64 caracteres que pasa `cssColorToHex` y es visible (alfa > 0).
 * - `@font-face`: `{ css, base }` de cadenas, con los mismos topes que 025 (`FONT_CAPTURE_LIMITS` del servidor:
 *   200 reglas y 1 M de caracteres, repetidos aquí porque `core` no importa `server`). El servidor los vuelve a
 *   filtrar en `resolveFonts`.
 * - Una respuesta que no es JSON, no es un objeto, no tiene `v: 1` o pasa de `SNAPSHOT_LIMITS.maxHelperChars` cuenta
 *   como **sin ayudante** (`null`): el árbol sale igual, sin SVG serializados, sin fondos y sin fuentes.
 */
import { RESERVED_KEYS } from "../../model/safe.ts";
import { cleanWebSvg, isCleanWebSvg } from "../webSvg.ts";
import { cssColorToHex, WEB_LIMITS, WEB_MAX_COORD, WEB_SECRET_MASK } from "../webTree.ts";
import type { WebSelectLabel } from "./snapshotText.ts";
import { SNAPSHOT_LIMITS, type SnapshotHelperPlan } from "./snapshotTypes.ts";

/** Topes de `@font-face` de 025 (`server/web/fonts.ts · FONT_CAPTURE_LIMITS.maxPageRules`/`maxPageRuleChars`). */
export const HELPER_FACE_LIMITS = Object.freeze({ maxRules: 200, maxChars: 1_000_000, maxBaseChars: 2048 });
/** Entradas que se miran como mucho en cada lista del ayudante (acota el trabajo con una respuesta hostil). */
const MAX_ENTRIES = 1000;
const MAX_COLOR_CHARS = 64;
const SVG_START = /^\s*<svg[\s>]/i;

export interface HelperSvg {
  readonly xml: string;
  readonly partial?: true;
  readonly origin?: { readonly x: number; readonly y: number };
  /** Tamaño CSS sin transformar que midió el ayudante; `null` si no vino o no es válido. */
  readonly size: { readonly w: number; readonly h: number } | null;
}

/** Ayudante ya validado. */
export interface HelperData {
  /** `backendNodeId` → SVG (solo ids del plan). */
  readonly svg: ReadonlyMap<number, HelperSvg>;
  /** `backendNodeId` → color de `::backdrop` en hex visible (solo ids del plan). */
  readonly backdrop: ReadonlyMap<number, string>;
  /** Elementos que el ayudante vio en la capa superior (sin `topKnown`, solo ids del plan; ≤ `maxTopLayerTargets`). */
  readonly top: ReadonlySet<number>;
  /** `top` es la capa superior enumerada (no solo la respuesta al plan): manda sobre la heurística del árbol. */
  readonly topKnown: boolean;
  readonly faces: readonly { readonly css: string; readonly base: string }[];
  /** `backendNodeId` → etiqueta del desplegable (solo ids de `plan.select`; C2). */
  readonly select: ReadonlyMap<number, WebSelectLabel>;
}

type Rec = Record<string, unknown>;

function rec(v: unknown): Rec | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null;
}
function own(o: Rec, key: string): unknown {
  return RESERVED_KEYS.has(key) || !Object.hasOwn(o, key) ? undefined : o[key];
}
const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 0x7fffffff;
const sizeOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= WEB_MAX_COORD ? v : null);
const list = (o: Rec, key: string): unknown[] => {
  const v = own(o, key);
  return Array.isArray(v) ? v.slice(0, MAX_ENTRIES) : [];
};

/**
 * Valida la respuesta del ayudante contra el plan. `null` (o cualquier respuesta inservible) → `null`: sin ayudante.
 * Nunca lanza.
 */
export function readHelper(json: string | null, plan: SnapshotHelperPlan): HelperData | null {
  if (typeof json !== "string" || json.length === 0 || json.length > SNAPSHOT_LIMITS.maxHelperChars) return null;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const top = rec(data);
  if (!top || own(top, "v") !== 1) return null;

  const svgIds = new Set(plan.svg);
  const svg = new Map<number, HelperSvg>();
  for (const item of list(top, "svg")) {
    const o = rec(item);
    const id = o ? own(o, "id") : undefined;
    if (!o || !isId(id) || !svgIds.has(id) || svg.has(id)) continue;
    const raw = own(o, "xml");
    if (typeof raw !== "string" || raw.length > WEB_LIMITS.maxSvgChars || !SVG_START.test(raw)) continue;
    // Lista blanca aquí, en el worker (spec 066 · #5): el hilo principal solo comprueba la forma ya limpia en lineal.
    // La copia del ayudante ya sale limpia (`cleanSvgCopy`): se comprueba igual que allí y solo se reescribe si no.
    const xml = isCleanWebSvg(raw) ? raw : cleanWebSvg(raw);
    if (!xml || xml.length > WEB_LIMITS.maxSvgChars) continue;
    const w = sizeOf(own(o, "w")), h = sizeOf(own(o, "h"));
    const x = own(o, "x"), y = own(o, "y");
    const validCoord = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= WEB_MAX_COORD;
    const origin = validCoord(x) && validCoord(y) ? { x, y } : undefined;
    svg.set(id, { xml, ...(own(o, "partial") === true ? { partial: true } : {}), ...(origin ? { origin } : {}), size: w !== null && h !== null ? { w, h } : null });
  }

  const topKnown = own(top, "topKnown") === true;
  const topIds = new Set(plan.topLayer);
  const inTop = new Set<number>();
  for (const id of list(top, "top")) {
    if (inTop.size >= SNAPSHOT_LIMITS.maxTopLayerTargets) break;
    if (isId(id) && (topKnown || topIds.has(id))) inTop.add(id);
  }
  const backdrop = new Map<number, string>();
  for (const item of list(top, "backdrop")) {
    const o = rec(item);
    const id = o ? own(o, "id") : undefined;
    if (!o || !isId(id) || !(topKnown ? inTop.has(id) : topIds.has(id)) || backdrop.has(id)) continue;
    const color = own(o, "color");
    if (typeof color !== "string" || color.length > MAX_COLOR_CHARS) continue;
    const hex = cssColorToHex(color);
    if (hex && !(hex.length === 9 && hex.endsWith("00"))) backdrop.set(id, hex);
  }

  const faces: { css: string; base: string }[] = [];
  let chars = 0;
  for (const item of list(top, "faces")) {
    if (faces.length >= HELPER_FACE_LIMITS.maxRules) break;
    const o = rec(item);
    const css = o ? own(o, "css") : undefined;
    const base = o ? own(o, "base") : undefined;
    if (typeof css !== "string" || typeof base !== "string" || css.length === 0 || base.length > HELPER_FACE_LIMITS.maxBaseChars) continue;
    if (chars + css.length > HELPER_FACE_LIMITS.maxChars) continue;
    chars += css.length;
    faces.push({ css, base });
  }
  const selectIds = new Set(plan.select ?? []);
  const select = new Map<number, WebSelectLabel>();
  for (const item of list(top, "select")) {
    const o = rec(item);
    const id = o ? own(o, "id") : undefined;
    if (!o || !isId(id) || !selectIds.has(id) || select.has(id)) continue;
    const text = own(o, "text");
    if (typeof text !== "string") continue;
    if (own(o, "secret") === false) select.set(id, { text: text.slice(0, WEB_LIMITS.maxText), secret: false });
    else select.set(id, { text: /\S/u.test(text) ? WEB_SECRET_MASK : "", secret: true });
  }
  return { svg, backdrop, top: inTop, topKnown, faces, select };
}
