/**
 * Tipos del mensaje de Figma ya decodificado y lectores defensivos (spec 026 · D4, D5, T4).
 *
 * Contrato para el resto de `core/figma`:
 * - `kiwi.ts` (T2) devuelve un `KiwiValue` genérico (objetos con `Object.create(null)`, `byte[]` como
 *   `Uint8Array`, enums como el **nombre** del valor o su número si el esquema no lo conoce).
 * - `toFigMessage(value)` (aquí) lo convierte en `FigMessage`: lee **por nombre** (nunca por id de campo) y
 *   solo propiedades propias, así que un objeto con prototipo o con `__proto__` como clave no cambia nada.
 *   Cualquier campo puede faltar o venir con otro tipo: lo que no encaja se queda en `undefined`. Un
 *   `NodeChange` sin `guid` válido o sin `type` se descarta y cuenta en `FigMessage.unreadable`.
 * - La conversión (T3, `figConvert.ts`) solo trabaja sobre `FigMessage`/`FigNode`: no depende de Kiwi.
 *   Pinturas, bordes y efectos se quedan como `KiwiValue` crudo (`fillPaints`, `strokePaints`, `effects`)
 *   porque los lee `figPaints.ts` con sus propios lectores; el resto viene ya tipado.
 * - `raw` guarda el `NodeChange` original (sin prototipo) para campos que aún no tienen nombre aquí. Si T2 o
 *   T3 necesitan uno de forma estable, se añade a `FigNodeProps` (cambio aditivo) en vez de leer `raw`.
 * - Los avisos de toda la conversión se acumulan en `Warnings` (copy exacto de la spec, más abajo).
 *
 * Nombres de campo «(a verificar)» contra un `.fig` real: ver la tabla «Hechos» de la spec.
 */

// ---------------------------------------------------------------------------
// Valores de Kiwi

export type KiwiValue = null | boolean | number | string | Uint8Array | KiwiValue[] | { [key: string]: KiwiValue };
export type KiwiRecord = { [key: string]: KiwiValue };

/** Topes de lectura de `toFigMessage` (los de trabajo real están en Kiwi y en `FIG_CONVERT_LIMITS`). */
export const FIG_READ_LIMITS = {
  /** Por encima no se lee ninguno: T3 falla con «tiene más de 200 000 capas» mirando `nodeChangeCount`. */
  maxNodeChanges: 200_000,
  /** Nombres de capa crudos (T3 los deja en una línea ≤ 60). */
  maxName: 1000,
  /** `textData.characters` crudo (figText lo recorta a 100 000 con aviso). */
  maxCharacters: 1_048_576,
  /** Pinturas, efectos, geometrías, overrides, paradas… por lista. */
  maxList: 1000,
  /** `characterStyleIDs` (uno por carácter). */
  maxStyleIds: 1_048_576,
  /** Anidamiento de `symbolOverrides` / `derivedSymbolData` dentro de otros (como `expandInstance`). */
  maxOverrideDepth: 8,
} as const;

// ---------------------------------------------------------------------------
// Lectores defensivos (exportados: los usan figPaints, figText, figGeometry y la conversión)

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Objeto de Kiwi (no lista ni bytes). Cualquier otra cosa → `undefined`. */
export function obj(v: unknown): KiwiRecord | undefined {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Uint8Array) ? (v as KiwiRecord) : undefined;
}

/** Propiedad propia `k` de `v` (nunca del prototipo). */
export function field(v: unknown, k: string): KiwiValue | undefined {
  const o = obj(v);
  return o && hasOwn(o, k) ? o[k] : undefined;
}

/** Número finito (NaN, ±∞ y no números → `undefined`). */
export function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Texto recortado a `max` unidades UTF-16 (sin dejar medio par sustituto al final). */
export function str(v: unknown, max = 1000): string | undefined {
  if (typeof v !== "string") return undefined;
  if (v.length <= max) return v;
  let out = v.slice(0, max);
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return out;
}

export function bool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

/** Lista recortada a `max` elementos; no lista → `undefined`. */
export function arr(v: unknown, max: number = FIG_READ_LIMITS.maxList): KiwiValue[] | undefined {
  return Array.isArray(v) ? (v.length > max ? v.slice(0, max) : v) : undefined;
}

/** Bytes (`Uint8Array`) o `undefined`. */
export function bytes(v: unknown): Uint8Array | undefined {
  return v instanceof Uint8Array ? v : undefined;
}

/** Hash de imagen de Figma (20 bytes de SHA-1, en `Uint8Array` o lista de números) → 40 hex en minúscula. */
export function hashHex(v: unknown): string | null {
  const list = v instanceof Uint8Array ? Array.from(v) : Array.isArray(v) ? v : null;
  if (!list || list.length !== 20) return null;
  let out = "";
  for (const b of list) {
    if (typeof b !== "number" || !Number.isInteger(b) || b < 0 || b > 255) return null;
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tipos del mensaje

export interface FigGuid {
  sessionID: number;
  localID: number;
}
export interface FigVector {
  x: number;
  y: number;
}
/** Matriz 2×3 de Figma: `x' = m00·x + m01·y + m02`, `y' = m10·x + m11·y + m12`. */
export interface FigMatrix {
  m00: number;
  m01: number;
  m02: number;
  m10: number;
  m11: number;
  m12: number;
}
/** Color 0–1 tal cual viene (sin acotar: lo acota `figColor`). */
export interface FigColor {
  r: number;
  g: number;
  b: number;
  a: number;
}
/** `lineHeight` / `letterSpacing`: `units` = `RAW` | `PIXELS` | `PERCENT` (u otro nombre que no se entiende). */
export interface FigNumber {
  value: number;
  units?: string;
}
/** Una geometría calculada: `commandsBlob` es un **índice** en `FigMessage.blobs`. */
export interface FigGeometry {
  windingRule?: string;
  commandsBlob: number;
}
export interface FigFontName {
  family?: string;
  style?: string;
  postscript?: string;
}
export interface FigArcData {
  startingAngle?: number;
  endingAngle?: number;
  innerRadius?: number;
}
/** Estilo de un tramo de texto (`textData.styleOverrideTable[]`): solo las props que cambia, más su id. */
export interface FigTextStyle extends FigNodeProps {
  styleID: number;
}
export interface FigTextData {
  characters: string;
  /** Un id por carácter (0 = estilo del nodo). Puede ser más corta que el texto (el resto, 0). */
  characterStyleIDs?: number[];
  styleOverrideTable?: FigTextStyle[];
}
export interface FigSymbolData {
  symbolID?: FigGuid;
  symbolOverrides?: FigOverride[];
}

/**
 * Propiedades que pueden venir en un nodo, en un override (`symbolOverrides`, `derivedSymbolData`) o en un
 * estilo de texto. Todas opcionales: ausente = valor por defecto de Figma (lo decide quien lee).
 */
export interface FigNodeProps {
  type?: string;
  name?: string;
  visible?: boolean;
  locked?: boolean;
  opacity?: number;
  blendMode?: string;
  size?: FigVector;
  transform?: FigMatrix;
  /** Crudo: lo lee `figFills`. Lista de abajo arriba (como en Figma). */
  fillPaints?: KiwiValue[];
  /** Crudo: lo lee `figStrokes`. */
  strokePaints?: KiwiValue[];
  /** Crudo: lo lee `figEffects`. */
  effects?: KiwiValue[];
  strokeWeight?: number;
  strokeAlign?: string;
  strokeCap?: string;
  strokeJoin?: string;
  dashPattern?: number[];
  borderStrokeWeightsIndependent?: boolean;
  borderTopWeight?: number;
  borderRightWeight?: number;
  borderBottomWeight?: number;
  borderLeftWeight?: number;
  cornerRadius?: number;
  rectangleCornerRadiiIndependent?: boolean;
  rectangleTopLeftCornerRadius?: number;
  rectangleTopRightCornerRadius?: number;
  rectangleBottomRightCornerRadius?: number;
  rectangleBottomLeftCornerRadius?: number;
  frameMaskDisabled?: boolean;
  mask?: boolean;
  maskType?: string;
  stackMode?: string;
  stackSpacing?: number;
  stackPadding?: number;
  stackHorizontalPadding?: number;
  stackVerticalPadding?: number;
  stackPaddingRight?: number;
  stackPaddingBottom?: number;
  stackPrimaryAlignItems?: string;
  stackCounterAlignItems?: string;
  stackPrimarySizing?: string;
  stackCounterSizing?: string;
  stackWrap?: string;
  stackCounterSpacing?: number;
  stackChildPrimaryGrow?: number;
  stackChildAlignSelf?: string;
  stackPositioning?: string;
  horizontalConstraint?: string;
  verticalConstraint?: string;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  fillGeometry?: FigGeometry[];
  strokeGeometry?: FigGeometry[];
  vectorData?: { vectorNetworkBlob?: number; normalizedSize?: FigVector };
  textData?: FigTextData;
  fontName?: FigFontName;
  fontSize?: number;
  lineHeight?: FigNumber;
  letterSpacing?: FigNumber;
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  textAutoResize?: string;
  textCase?: string;
  textDecoration?: string;
  maxLines?: number;
  count?: number;
  starInnerScale?: number;
  arcData?: FigArcData;
  symbolData?: FigSymbolData;
  derivedSymbolData?: FigOverride[];
  overriddenSymbolID?: FigGuid;
  internalOnly?: boolean;
  backgroundColor?: FigColor;
  /** El objeto original, sin prototipo. Solo para campos que todavía no están arriba. */
  raw: KiwiRecord;
}

/** Un `NodeChange` válido del mensaje. */
export interface FigNode extends FigNodeProps {
  guid: FigGuid;
  /** `"${sessionID}:${localID}"`: clave de nodo para mapas y orden a igualdad de `position`. */
  key: string;
  type: string;
  /** `REMOVED` = borrado (T3 lo descarta). */
  phase?: string;
  parentIndex?: { guid: FigGuid; position: string };
}

/** Override de una instancia: a qué descendiente (`guidPath`, del de fuera al de dentro) y qué cambia. */
export interface FigOverride extends FigNodeProps {
  guidPath: FigGuid[];
}

export interface FigMessage {
  nodeChanges: FigNode[];
  /** `Message.blobs[i].bytes`; un blob ilegible queda como `Uint8Array` vacío para no mover los índices. */
  blobs: Uint8Array[];
  /** Longitud real de `Message.nodeChanges` (aunque no se haya leído ninguno por pasar del tope). */
  nodeChangeCount: number;
  /** `NodeChange` descartados por ilegibles (sin guid o sin type). Aviso «N capas ilegibles se omitieron». */
  unreadable: number;
}

// ---------------------------------------------------------------------------
// Lectores de estructuras

export const figKey = (g: FigGuid) => `${g.sessionID}:${g.localID}`;

export function readGuid(v: unknown): FigGuid | undefined {
  const sessionID = num(field(v, "sessionID")), localID = num(field(v, "localID"));
  return sessionID !== undefined && localID !== undefined ? { sessionID, localID } : undefined;
}

export function readVector(v: unknown): FigVector | undefined {
  const x = num(field(v, "x")), y = num(field(v, "y"));
  return x !== undefined && y !== undefined ? { x, y } : undefined;
}

/** Matriz completa o `undefined` (un campo que falte invalida la matriz entera: no se adivina). */
export function readMatrix(v: unknown): FigMatrix | undefined {
  const keys = ["m00", "m01", "m02", "m10", "m11", "m12"] as const;
  const out: Partial<FigMatrix> = {};
  for (const k of keys) {
    const n = num(field(v, k));
    if (n === undefined) return undefined;
    out[k] = n;
  }
  return out as FigMatrix;
}

/** Color con `r`, `g`, `b` finitos; `a` ausente = 1. */
export function readColor(v: unknown): FigColor | undefined {
  const r = num(field(v, "r")), g = num(field(v, "g")), b = num(field(v, "b"));
  if (r === undefined || g === undefined || b === undefined) return undefined;
  return { r, g, b, a: num(field(v, "a")) ?? 1 };
}

function readFigNumber(v: unknown): FigNumber | undefined {
  const value = num(field(v, "value"));
  if (value === undefined) return undefined;
  const units = str(field(v, "units"), 32);
  return units === undefined ? { value } : { value, units };
}

function readGeometry(v: unknown): FigGeometry[] | undefined {
  const list = arr(v);
  if (!list) return undefined;
  const out: FigGeometry[] = [];
  for (const g of list) {
    const blob = num(field(g, "commandsBlob"));
    if (blob === undefined || !Number.isInteger(blob) || blob < 0) continue;
    const windingRule = str(field(g, "windingRule"), 32);
    out.push(windingRule === undefined ? { commandsBlob: blob } : { windingRule, commandsBlob: blob });
  }
  return out;
}

function readNumbers(v: unknown, max: number): number[] | undefined {
  const list = arr(v, max);
  if (!list) return undefined;
  const out: number[] = [];
  for (const x of list) {
    const n = num(x);
    if (n !== undefined) out.push(n);
  }
  return out;
}

function readGuidPath(v: unknown): FigGuid[] | undefined {
  const list = arr(field(v, "guids"));
  if (!list) return undefined;
  const out: FigGuid[] = [];
  for (const g of list) {
    const guid = readGuid(g);
    if (!guid) return undefined;
    out.push(guid);
  }
  return out;
}

function readOverrides(v: unknown, depth: number): FigOverride[] | undefined {
  const list = arr(v);
  if (!list || depth > FIG_READ_LIMITS.maxOverrideDepth) return undefined;
  const out: FigOverride[] = [];
  for (const item of list) {
    const guidPath = readGuidPath(field(item, "guidPath"));
    const o = obj(item);
    if (!guidPath || !o) continue;
    out.push({ ...readProps(o, depth + 1), guidPath });
  }
  return out;
}

function readTextData(v: unknown, depth: number): FigTextData | undefined {
  const characters = str(field(v, "characters"), FIG_READ_LIMITS.maxCharacters);
  if (characters === undefined) return undefined;
  const out: FigTextData = { characters };
  const ids = readNumbers(field(v, "characterStyleIDs"), FIG_READ_LIMITS.maxStyleIds);
  if (ids) out.characterStyleIDs = ids;
  const table = arr(field(v, "styleOverrideTable"));
  if (table) {
    const styles: FigTextStyle[] = [];
    for (const item of table) {
      const o = obj(item), styleID = num(field(item, "styleID"));
      if (o && styleID !== undefined) styles.push({ ...readProps(o, depth + 1), styleID });
    }
    out.styleOverrideTable = styles;
  }
  return out;
}

/** Copia sin prototipo (la de Kiwi ya lo es; esto cubre a quien pase objetos normales en pruebas o en T3). */
function nullProto(o: KiwiRecord): KiwiRecord {
  if (Object.getPrototypeOf(o) === null) return o;
  const out = Object.create(null) as KiwiRecord;
  for (const k of Object.keys(o)) out[k] = o[k]!;
  return out;
}

const NUM_FIELDS = [
  "opacity", "strokeWeight", "borderTopWeight", "borderRightWeight", "borderBottomWeight", "borderLeftWeight",
  "cornerRadius", "rectangleTopLeftCornerRadius", "rectangleTopRightCornerRadius", "rectangleBottomRightCornerRadius",
  "rectangleBottomLeftCornerRadius", "stackSpacing", "stackPadding", "stackHorizontalPadding", "stackVerticalPadding",
  "stackPaddingRight", "stackPaddingBottom", "stackCounterSpacing", "stackChildPrimaryGrow", "minWidth", "maxWidth",
  "minHeight", "maxHeight", "fontSize", "maxLines", "count", "starInnerScale",
] as const satisfies readonly (keyof FigNodeProps)[];

const STR_FIELDS = [
  "type", "blendMode", "strokeAlign", "strokeCap", "strokeJoin", "maskType", "stackMode", "stackPrimaryAlignItems",
  "stackCounterAlignItems", "stackPrimarySizing", "stackCounterSizing", "stackWrap", "stackChildAlignSelf",
  "stackPositioning", "horizontalConstraint", "verticalConstraint", "textAlignHorizontal", "textAlignVertical",
  "textAutoResize", "textCase", "textDecoration",
] as const satisfies readonly (keyof FigNodeProps)[];

const BOOL_FIELDS = [
  "visible", "locked", "borderStrokeWeightsIndependent", "rectangleCornerRadiiIndependent", "frameMaskDisabled",
  "mask", "internalOnly",
] as const satisfies readonly (keyof FigNodeProps)[];

function readProps(o: KiwiRecord, depth: number): FigNodeProps {
  const out: FigNodeProps = { raw: nullProto(o) };
  const w = out as unknown as Record<string, unknown>;
  for (const k of NUM_FIELDS) {
    const v = num(field(o, k));
    if (v !== undefined) w[k] = v;
  }
  for (const k of STR_FIELDS) {
    const v = str(field(o, k), 64);
    if (v !== undefined) w[k] = v;
  }
  for (const k of BOOL_FIELDS) {
    const v = bool(field(o, k));
    if (v !== undefined) w[k] = v;
  }
  const name = str(field(o, "name"), FIG_READ_LIMITS.maxName);
  if (name !== undefined) out.name = name;
  const size = readVector(field(o, "size"));
  if (size) out.size = size;
  const transform = readMatrix(field(o, "transform"));
  if (transform) out.transform = transform;
  for (const k of ["fillPaints", "strokePaints", "effects"] as const) {
    const list = arr(field(o, k));
    if (list) out[k] = list;
  }
  const dash = readNumbers(field(o, "dashPattern"), 64);
  if (dash) out.dashPattern = dash;
  const fillGeometry = readGeometry(field(o, "fillGeometry"));
  if (fillGeometry) out.fillGeometry = fillGeometry;
  const strokeGeometry = readGeometry(field(o, "strokeGeometry"));
  if (strokeGeometry) out.strokeGeometry = strokeGeometry;
  const vd = obj(field(o, "vectorData"));
  if (vd) {
    const blob = num(field(vd, "vectorNetworkBlob")), normalizedSize = readVector(field(vd, "normalizedSize"));
    out.vectorData = {};
    if (blob !== undefined) out.vectorData.vectorNetworkBlob = blob;
    if (normalizedSize) out.vectorData.normalizedSize = normalizedSize;
  }
  const textData = readTextData(field(o, "textData"), depth);
  if (textData) out.textData = textData;
  const fn = obj(field(o, "fontName"));
  if (fn) {
    out.fontName = {};
    const family = str(field(fn, "family"), 200), style = str(field(fn, "style"), 200), postscript = str(field(fn, "postscript"), 200);
    if (family !== undefined) out.fontName.family = family;
    if (style !== undefined) out.fontName.style = style;
    if (postscript !== undefined) out.fontName.postscript = postscript;
  }
  const lineHeight = readFigNumber(field(o, "lineHeight"));
  if (lineHeight) out.lineHeight = lineHeight;
  const letterSpacing = readFigNumber(field(o, "letterSpacing"));
  if (letterSpacing) out.letterSpacing = letterSpacing;
  const arc = obj(field(o, "arcData"));
  if (arc) {
    out.arcData = {};
    for (const k of ["startingAngle", "endingAngle", "innerRadius"] as const) {
      const v = num(field(arc, k));
      if (v !== undefined) out.arcData[k] = v;
    }
  }
  const sd = obj(field(o, "symbolData"));
  if (sd) {
    out.symbolData = {};
    const symbolID = readGuid(field(sd, "symbolID"));
    if (symbolID) out.symbolData.symbolID = symbolID;
    const overrides = readOverrides(field(sd, "symbolOverrides"), depth);
    if (overrides) out.symbolData.symbolOverrides = overrides;
  }
  const derived = readOverrides(field(o, "derivedSymbolData"), depth);
  if (derived) out.derivedSymbolData = derived;
  const swapped = readGuid(field(o, "overriddenSymbolID"));
  if (swapped) out.overriddenSymbolID = swapped;
  const bg = readColor(field(o, "backgroundColor"));
  if (bg) out.backgroundColor = bg;
  return out;
}

/** Un `NodeChange` → `FigNode`, o `null` si no tiene `guid` o `type` (capa ilegible). */
export function toFigNode(v: unknown): FigNode | null {
  const o = obj(v);
  const guid = readGuid(field(v, "guid"));
  const type = str(field(v, "type"), 64);
  if (!o || !guid || !type) return null;
  const node: FigNode = { ...readProps(o, 0), guid, key: figKey(guid), type };
  const phase = str(field(o, "phase"), 32);
  if (phase !== undefined) node.phase = phase;
  const pi = obj(field(o, "parentIndex"));
  const parentGuid = readGuid(field(pi, "guid"));
  if (parentGuid) node.parentIndex = { guid: parentGuid, position: str(field(pi, "position"), 1000) ?? "" };
  return node;
}

/** `KiwiValue` de la raíz `Message` → `FigMessage`. Nunca lanza. */
export function toFigMessage(value: KiwiValue, opts: { maxNodeChanges?: number } = {}): FigMessage {
  const max = opts.maxNodeChanges ?? FIG_READ_LIMITS.maxNodeChanges;
  const raw = field(value, "nodeChanges");
  const list = Array.isArray(raw) ? raw : [];
  const out: FigMessage = { nodeChanges: [], blobs: [], nodeChangeCount: list.length, unreadable: 0 };
  if (list.length <= max) {
    for (const item of list) {
      const node = toFigNode(item);
      if (node) out.nodeChanges.push(node);
      else out.unreadable++;
    }
  }
  const blobs = field(value, "blobs");
  if (Array.isArray(blobs)) for (const b of blobs) out.blobs.push(bytes(field(b, "bytes")) ?? new Uint8Array(0));
  return out;
}

// ---------------------------------------------------------------------------
// Avisos

export type WarningKey =
  | "multiStyleText" | "fontSubstituted" | "imageMissing" | "imageBudget" | "instanceDetached" | "instanceEmpty"
  | "booleanFlattened" | "diamond" | "unsupportedPaint" | "unsupportedType" | "lumaMask" | "maskFailed"
  | "gridLayout" | "pagesCapped" | "nodesCapped" | "tooDeep" | "pathTooComplex" | "blend" | "strokeSides"
  | "justified" | "unreadable" | "orphans" | "transform" | "fillsCapped" | "textTrimmed" | "pasteImages"
  // Añadidos en T4 (casos de D8a/D9a que la lista de la spec no nombraba):
  | "paintSimplified" | "strokeImage" | "tile" | "wrapGap";

export const MAX_WARNINGS = 20;

/** Número con espacio de miles a partir de 5 cifras («20 000», «1500»), como el copy de la spec. */
export function formatCount(n: number): string {
  const s = String(Math.round(n));
  return s.length < 5 ? s : s.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** «A», «A y B», «A, B y C»; más de `max` → «A, B, C, D, E y N más». */
function joinNames(names: readonly string[], max = 5): string {
  if (names.length > max) return `${names.slice(0, max).join(", ")} y ${formatCount(names.length - max)} más`;
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

type Copy = (n: string, one: boolean, details: readonly string[]) => string;

/** Copy exacto de cada aviso (spec 026 · «Copy exacto» y D5–D10). `n` ya formateado. */
const COPY: Record<WarningKey, Copy> = {
  multiStyleText: (n, one) =>
    one ? "1 texto con varios estilos: se usó el del primer carácter" : `${n} textos con varios estilos: se usó el del primer carácter`,
  fontSubstituted: (_n, _one, d) =>
    d.length === 1 ? `Fuente sustituida por Inter: ${d[0]}` : `Fuentes sustituidas por Inter: ${joinNames(d)}`,
  imageMissing: (n, one) =>
    one ? "1 imagen no estaba en el archivo: se puso un marcador gris" : `${n} imágenes no estaban en el archivo: se pusieron marcadores grises`,
  imageBudget: (n, one) =>
    one
      ? "1 imagen no cabía en el documento (máx. 3 MB cada una y 16 MB en total): se puso un marcador gris"
      : `${n} imágenes no cabían en el documento (máx. 3 MB cada una y 16 MB en total): se pusieron marcadores grises`,
  instanceDetached: (n, one) =>
    one
      ? "1 instancia se separó de su componente (tamaño, intercambios u overrides que Jav no admite)"
      : `${n} instancias se separaron de su componente (tamaño, intercambios u overrides que Jav no admite)`,
  instanceEmpty: (n, one) =>
    one
      ? "1 instancia de un componente que no está en el archivo se dejó vacía"
      : `${n} instancias de componentes que no están en el archivo se dejaron vacías`,
  booleanFlattened: (n, one) =>
    one ? "1 operación booleana se aplanó a trazado" : `${n} operaciones booleanas se aplanaron a trazados`,
  diamond: (n, one) =>
    one ? "1 degradado de diamante se convirtió en radial" : `${n} degradados de diamante se convirtieron en radiales`,
  unsupportedPaint: (n, one) =>
    one
      ? "1 pintura o efecto no admitido se omitió (vídeo, emoji, ruido o textura)"
      : `${n} pinturas o efectos no admitidos se omitieron (vídeo, emoji, ruido o textura)`,
  unsupportedType: (n, one, d) => {
    const types = d.slice(0, 4).join(", ") + (d.length > 4 ? "…" : "");
    const list = d.length === 0 ? "" : ` (${d.length === 1 ? "tipo" : "tipos"}: ${types})`;
    return one ? `1 capa de un tipo no admitido se omitió${list}` : `${n} capas de un tipo no admitido se omitieron${list}`;
  },
  lumaMask: (n, one) =>
    one ? "1 máscara de luminancia se aplicó como máscara alfa" : `${n} máscaras de luminancia se aplicaron como máscaras alfa`,
  maskFailed: (n, one) => (one ? "1 máscara no se pudo aplicar" : `${n} máscaras no se pudieron aplicar`),
  gridLayout: (n, one) =>
    one ? "1 layout en cuadrícula se importó como posiciones fijas" : `${n} layouts en cuadrícula se importaron como posiciones fijas`,
  pagesCapped: (_n, _one, d) => `Se importaron las 50 primeras páginas de ${d[d.length - 1] ?? "más de 50"}`,
  nodesCapped: (n, one) => (one ? "Se omitió 1 capa por pasar de 20 000" : `Se omitieron ${n} capas por pasar de 20 000`),
  tooDeep: (n, one) =>
    one ? "1 capa demasiado anidada se omitió (más de 64 niveles)" : `${n} capas demasiado anidadas se omitieron (más de 64 niveles)`,
  pathTooComplex: (n, one) => (one ? "1 trazado demasiado complejo se omitió" : `${n} trazados demasiado complejos se omitieron`),
  blend: (n, one) =>
    one ? "1 modo de fusión no admitido se cambió a Normal" : `${n} modos de fusión no admitidos se cambiaron a Normal`,
  strokeSides: (n, one) =>
    one ? "1 borde con grosor distinto por lado: se usó el mayor" : `${n} bordes con grosor distinto por lado: se usó el mayor`,
  justified: (n, one) =>
    one ? "1 texto justificado se alineó a la izquierda" : `${n} textos justificados se alinearon a la izquierda`,
  unreadable: (n, one) => (one ? "1 capa ilegible se omitió" : `${n} capas ilegibles se omitieron`),
  orphans: (n, one) => (one ? "1 capa sin padre se omitió" : `${n} capas sin padre se omitieron`),
  transform: (n, one) =>
    one ? "1 capa con una transformación no admitida se enderezó" : `${n} capas con transformaciones no admitidas se enderezaron`,
  fillsCapped: (n, one) =>
    one
      ? "1 capa tenía más pinturas de las admitidas (8 rellenos, 4 de imagen, 4 bordes y 8 sombras): se omitieron las de más abajo"
      : `${n} capas tenían más pinturas de las admitidas (8 rellenos, 4 de imagen, 4 bordes y 8 sombras): se omitieron las de más abajo`,
  textTrimmed: (n, one) =>
    one ? "1 texto de más de 100 000 caracteres se recortó" : `${n} textos de más de 100 000 caracteres se recortaron`,
  pasteImages: (n, one) =>
    `Las imágenes no vienen en el portapapeles de Figma: ${one ? "se puso 1 marcador gris" : `se pusieron ${n} marcadores grises`}. Para traerlas, importa el archivo .fig.`,
  paintSimplified: (n, one) =>
    one
      ? "1 borde o texto con degradado se simplificó a un color sólido"
      : `${n} bordes o textos con degradado se simplificaron a un color sólido`,
  strokeImage: (n, one) => (one ? "1 borde de imagen se omitió" : `${n} bordes de imagen se omitieron`),
  tile: (n, one) =>
    one ? "1 imagen en mosaico se importó como Rellenar" : `${n} imágenes en mosaico se importaron como Rellenar`,
  wrapGap: (n, one) =>
    one
      ? "1 auto layout con separación distinta entre filas: se usó la de los elementos"
      : `${n} auto layouts con separación distinta entre filas: se usó la de los elementos`,
};

const MAX_DETAILS = 64;

/**
 * Avisos agrupados: cada clave sale **una vez** con su cuenta, en el orden en que apareció por primera vez.
 * `detail` es un dato (familia, tipo de capa, total de páginas) y se guarda en una línea, sin repetir.
 */
export class Warnings {
  private readonly items = new Map<WarningKey, { count: number; details: string[] }>();

  add(key: WarningKey, detail?: string, count = 1): void {
    if (!(count > 0)) return;
    let item = this.items.get(key);
    if (!item) this.items.set(key, (item = { count: 0, details: [] }));
    item.count += count;
    if (detail !== undefined) {
      const d = detail.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/[«»]/g, "'").replace(/\s+/g, " ").trim().slice(0, 60);
      if (d && !item.details.includes(d) && item.details.length < MAX_DETAILS) item.details.push(d);
    }
  }

  /** Función para `PaintContext.warn` y compañía. */
  readonly warn = (key: WarningKey, detail?: string): void => this.add(key, detail);

  count(key: WarningKey): number {
    return this.items.get(key)?.count ?? 0;
  }

  has(key: WarningKey): boolean {
    return this.items.has(key);
  }

  /** Avisos distintos (para «· N avisos»). */
  get size(): number {
    return this.items.size;
  }

  /** Frases listas para el `tip`, como mucho `max` (las primeras en aparecer). */
  list(max = MAX_WARNINGS): string[] {
    const out: string[] = [];
    for (const [key, { count, details }] of this.items) {
      if (out.length >= max) break;
      out.push(COPY[key](formatCount(count), count === 1, details));
    }
    return out;
  }
}
