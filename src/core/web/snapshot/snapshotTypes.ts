/**
 * Contrato del extractor v2 (spec 066 · D2–D4, F1-T1). Puro: sin Node, sin DOM.
 *
 * Tres piezas, en este orden de confianza:
 *
 * 1. `Raw*`: la forma **columnar cruda** de la respuesta de `DOMSnapshot.captureSnapshot` tal como la documenta
 *    `DOMSnapshot.pdl`. Solo describe lo que Chrome dice enviar; es **dato hostil** y nadie la indexa sin pasar
 *    antes por `readSnapshot` (F1-T2, que recibe `unknown`). Los índices de cadenas apuntan a `strings`
 *    (`-1` = ninguna); los datos «raros» van en pares `{ index[], value[] }` dispersos.
 * 2. `SnapshotView`: la vista **ya validada** que produce `readSnapshot` y consumen el árbol (F1-T3), el estilo y
 *    texto (F1-T4) y el orquestador del worker (F1-T7/F1-T8). Cadenas ya resueltas, objetos sin prototipo, claves
 *    reservadas fuera, números finitos y acotados, índices en rango y `parent[i] < i`. Quien la consume puede
 *    indexar sin volver a comprobar rangos; las cadenas siguen siendo **datos de la página** (nunca instrucciones,
 *    nunca a consola ni a respuestas).
 * 3. `SNAPSHOT_STYLES` / `SNAPSHOT_CAPTURE_PARAMS` / `SNAPSHOT_LIMITS`: la petición fija y los topes (C1, C4).
 *
 * Estable: las grabaciones originales corresponden al prefijo de 57 columnas. Las propiedades nuevas se
 * añaden al final, y el lector reconoce exclusivamente ese prefijo histórico y el contrato actual.
 */
import { WEB_LIMITS, WEB_LIMITS_LANE, WEB_MAX_COORD } from "../webTree.ts";

// ─── Petición ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Propiedades computadas que se piden, **todas longhands** (D2). Nunca `--custom` ni shorthands: una propiedad
 * desconocida para el motor hace fallar **toda** la llamada (`captureSnapshot` responde con error). Una variable
 * CSS, si alguna vez hace falta, se lee desde el ayudante. ≤ 78 entradas; la prueba la compara con una lista
 * blanca de longhands y el grabador comprueba que Chrome la acepta entera.
 */
export const SNAPSHOT_STYLES = [
  // Caja y visibilidad
  "display",
  "visibility",
  "opacity",
  "position",
  "z-index",
  "overflow-x",
  "overflow-y",
  "transform",
  "transform-origin",
  // Fondo
  "background-color",
  "background-image",
  "background-size",
  // Bordes (por lado)
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-style",
  "border-right-style",
  "border-bottom-style",
  "border-left-style",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  // Efectos
  "box-shadow",
  "filter",
  "backdrop-filter",
  // Texto
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-transform",
  "text-decoration-line",
  "white-space",
  // Flex (para `inferWebLayout`)
  "flex-direction",
  "flex-wrap",
  "align-items",
  "justify-content",
  "row-gap",
  "column-gap",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  // Varios
  "object-fit",
  "content-visibility",
  "-webkit-text-security",
  // Campos nativos: color de la casilla/opción marcada y si la página quitó la apariencia del agente de usuario
  // (sin ella no hay flecha en un `<select>` ni casilla nativa).
  "accent-color",
  "appearance",
  // Fidelidad visual. Mantener las columnas históricas arriba en su orden.
  "object-position",
  "background-position-x",
  "background-position-y",
  "background-repeat",
  "background-origin",
  "background-clip",
  "clip-path",
  "mask-image",
  "mix-blend-mode",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "content",
  "direction",
  "box-sizing",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "clip",
  "float",
] as const;

export const SNAPSHOT_RECORDED_STYLE_COUNT = 57;

export type SnapshotStyle = (typeof SNAPSHOT_STYLES)[number];

/** Posición de cada propiedad en `SnapshotLayout.styles[i]` (mismo orden que la petición). */
export const SNAPSHOT_STYLE_INDEX: Readonly<Record<SnapshotStyle, number>> = Object.freeze(
  Object.fromEntries(SNAPSHOT_STYLES.map((p, i) => [p, i])) as Record<SnapshotStyle, number>,
);

/**
 * Parámetros exactos de `DOMSnapshot.captureSnapshot` (D2.2). F1-T6 los envía tal cual y el grabador graba con
 * ellos: los snapshots grabados tienen la misma forma que los de producción. Sin `includeBlendedBackgroundColors`
 * ni `includeTextColorOpacities` (la spec no los usa en la fase 1 y engordan cada layout); sus columnas quedan
 * descritas como opcionales en `RawLayoutTreeSnapshot`.
 */
export const SNAPSHOT_CAPTURE_PARAMS = Object.freeze({
  computedStyles: SNAPSHOT_STYLES as readonly string[],
  includeDOMRects: true,
  includePaintOrder: true,
} as const);

// ─── Forma cruda (CDP, hostil) ────────────────────────────────────────────────────────────────────────────────

/** Índice en `RawCaptureSnapshot.strings`; `-1` = sin cadena. */
export type RawStringIndex = number;
/** `[x, y, width, height]` en px CSS de documento (con el scroll ya incluido: no hay que compensarlo). */
export type RawRectangle = number[];

/** Datos dispersos: el nodo `index[k]` tiene la cadena `value[k]`. */
export interface RawRareStringData {
  index: number[];
  value: RawStringIndex[];
}
/** Datos dispersos booleanos: los nodos/layouts de `index` tienen el valor `true`. */
export interface RawRareBooleanData {
  index: number[];
}
export interface RawRareIntegerData {
  index: number[];
  value: number[];
}

/** Árbol DOM aplanado en orden previo (columnas de la misma longitud). Todas opcionales en el protocolo. */
export interface RawNodeTreeSnapshot {
  parentIndex?: number[];
  nodeType?: number[];
  shadowRootType?: RawRareStringData;
  nodeName?: RawStringIndex[];
  nodeValue?: RawStringIndex[];
  backendNodeId?: number[];
  /** Por nodo, pares planos `[nombre, valor, nombre, valor, …]` de índices de cadenas. */
  attributes?: RawStringIndex[][];
  textValue?: RawRareStringData;
  inputValue?: RawRareStringData;
  inputChecked?: RawRareBooleanData;
  optionSelected?: RawRareBooleanData;
  /** Nodo `<iframe>`/`<frame>` → índice en `documents`. */
  contentDocumentIndex?: RawRareIntegerData;
  pseudoType?: RawRareStringData;
  pseudoIdentifier?: RawRareStringData;
  isClickable?: RawRareBooleanData;
  currentSourceURL?: RawRareStringData;
  originURL?: RawRareStringData;
}

/** Objetos de layout (uno por caja; puede haber más de uno por nodo). Columnas de la misma longitud. */
export interface RawLayoutTreeSnapshot {
  nodeIndex: number[];
  /** Por layout, índices de cadenas en el orden de `SNAPSHOT_STYLES`; `[]` en layouts sin estilo propio (el del documento). */
  styles: RawStringIndex[][];
  bounds: RawRectangle[];
  /** Texto del layout (nodos de texto y pseudo-elementos con `content`). */
  text: RawStringIndex[];
  stackingContexts: RawRareBooleanData;
  /** Con `includePaintOrder`: orden de pintura grueso (por capa de pintura). */
  paintOrders?: number[];
  /** Con `includeDOMRects`: por layout, `[]` o un rectángulo. */
  offsetRects?: RawRectangle[];
  scrollRects?: RawRectangle[];
  clientRects?: RawRectangle[];
  /** Solo con `includeBlendedBackgroundColors` (no se pide en la fase 1). */
  blendedBackgroundColors?: RawStringIndex[];
  /** Solo con `includeTextColorOpacities` (no se pide en la fase 1). */
  textColorOpacities?: number[];
}

/** Líneas de texto ya medidas por el motor (tramo = un fragmento de línea con un estilo). Dominio inestable. */
export interface RawTextBoxSnapshot {
  layoutIndex: number[];
  bounds: RawRectangle[];
  /** Desplazamiento y longitud en UTF-16 dentro de `layout.text[layoutIndex]`. */
  start: number[];
  length: number[];
}

export interface RawDocumentSnapshot {
  documentURL: RawStringIndex;
  title: RawStringIndex;
  baseURL: RawStringIndex;
  contentLanguage: RawStringIndex;
  encodingName: RawStringIndex;
  publicId: RawStringIndex;
  systemId: RawStringIndex;
  frameId: RawStringIndex;
  nodes: RawNodeTreeSnapshot;
  layout: RawLayoutTreeSnapshot;
  textBoxes: RawTextBoxSnapshot;
  scrollOffsetX?: number;
  scrollOffsetY?: number;
  contentWidth?: number;
  contentHeight?: number;
}

/** `result` de `DOMSnapshot.captureSnapshot` (lo que `readSnapshot` recibe ya pasado por `JSON.parse`). */
export interface RawCaptureSnapshot {
  documents: RawDocumentSnapshot[];
  strings: string[];
}

// ─── Vista validada ───────────────────────────────────────────────────────────────────────────────────────────

/** `nodeType` del DOM que aparecen en el snapshot. */
export const SNAPSHOT_NODE_TYPE = Object.freeze({
  element: 1,
  text: 3,
  cdata: 4,
  comment: 8,
  document: 9,
  documentType: 10,
  fragment: 11,
} as const);

export const SNAPSHOT_SHADOW_TYPES = ["open", "closed", "user-agent"] as const;
export type SnapshotShadowType = (typeof SNAPSHOT_SHADOW_TYPES)[number];

/**
 * Pseudo-elementos que se convierten en nodos (D3: `tag` `"before"`/`"after"`/`"marker"`). El resto de valores de
 * `pseudoType` (catálogo abierto del protocolo, p. ej. `backdrop`, `first-letter`, `scrollbar`) llega a la vista
 * como cadena validada y el árbol los ignora (cuentan en `counts.pseudo`).
 */
export const SNAPSHOT_KEPT_PSEUDO = ["before", "after", "marker"] as const;
export type SnapshotKeptPseudo = (typeof SNAPSHOT_KEPT_PSEUDO)[number];

/** Caja en px CSS de documento, finita y acotada a `±maxCoord` (mismos nombres que `WebBox`). */
export interface SnapshotRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Atributos de un elemento: objeto **sin prototipo** (`Object.create(null)`), nombres en minúsculas como los da
 * Chrome, sin claves reservadas (`__proto__`, `constructor`, `prototype`); con un nombre repetido gana el primero.
 * Se lee con `attrs.class`, nunca con `in` sobre otro objeto.
 */
export type SnapshotAttrs = Readonly<Record<string, string>>;

/** Nodos de un documento (orden previo; índice = posición en las columnas crudas). */
export interface SnapshotNodes {
  readonly count: number;
  /** Padre de cada nodo; `-1` solo en la raíz. Garantía del lector: `parent[i] < i` (sin ciclos ni saltos). */
  readonly parent: Int32Array;
  readonly type: Uint8Array;
  /** `nodeName` tal cual (`"DIV"`, `"#text"`, `"::before"`…); `""` si faltaba. */
  readonly name: readonly string[];
  /** `nodeValue` (texto de los nodos de texto); `""` si faltaba. */
  readonly value: readonly string[];
  /** `backendNodeId` (> 0); objetivo del ayudante por `DOM.resolveNode`. */
  readonly backendId: Int32Array;
  readonly attrs: readonly SnapshotAttrs[];
  /** Raíz de sombra (`#document-fragment`) → tipo. */
  readonly shadowRootType: ReadonlyMap<number, SnapshotShadowType>;
  /** `<textarea>`: valor vivo. */
  readonly textValue: ReadonlyMap<number, string>;
  /** `<input>`: valor vivo (también de contraseñas: quien lo lea aplica C2). */
  readonly inputValue: ReadonlyMap<number, string>;
  readonly inputChecked: ReadonlySet<number>;
  readonly optionSelected: ReadonlySet<number>;
  /** Nodo marco → índice en `SnapshotView.documents`. */
  readonly contentDocument: ReadonlyMap<number, number>;
  /** Pseudo-elemento → tipo (`[a-z-]`, ≤ `maxPseudoChars`). */
  readonly pseudoType: ReadonlyMap<number, string>;
  readonly pseudoIdentifier: ReadonlyMap<number, string>;
  readonly clickable: ReadonlySet<number>;
  /** `<img>`/`<video>`/`<picture>`: URL elegida por el motor (dato, no se pide). */
  readonly currentSourceURL: ReadonlyMap<number, string>;
  readonly originURL: ReadonlyMap<number, string>;
}

/** Objetos de layout de un documento. */
export interface SnapshotLayout {
  readonly count: number;
  /** Layout → nodo (en rango de `nodes`). */
  readonly node: Int32Array;
  /** Nodo → primer layout (`-1` = sin layout: no se pinta). Longitud `nodes.count`. */
  readonly firstOfNode: Int32Array;
  /**
   * Por layout, `SNAPSHOT_STYLES.length` cadenas en el orden de la petición (`""` si faltaba; una fila cruda `[]`
   * se normaliza a todo `""`; cualquier otra longitud es `contract`). Léelas con
   * `snapshotStyle(layout, i, "color")`. Las de layouts de texto suelen venir vacías: heredan las de su padre.
   */
  readonly styles: readonly (readonly string[])[];
  readonly bounds: readonly SnapshotRect[];
  /** Texto del layout (`""` si ninguno). */
  readonly text: readonly string[];
  /** Layouts que crean contexto de apilamiento. */
  readonly stackingContexts: ReadonlySet<number>;
  /** Orden de pintura; `null` si no vino (sin `includePaintOrder` o columna ausente). */
  readonly paintOrder: Int32Array | null;
  /** `null` si no vino la columna; por layout, `null` si el motor mandó `[]`. */
  readonly offsetRects: readonly (SnapshotRect | null)[] | null;
  readonly scrollRects: readonly (SnapshotRect | null)[] | null;
  readonly clientRects: readonly (SnapshotRect | null)[] | null;
}

/** Tramos de texto medidos. `start`/`length` caen dentro de `layout.text[layout[i]]` (garantía del lector). */
export interface SnapshotTextBoxes {
  readonly count: number;
  readonly layout: Int32Array;
  readonly bounds: readonly SnapshotRect[];
  readonly start: Int32Array;
  readonly length: Int32Array;
  /** Layout → índices de sus tramos, en el orden del snapshot (orden de línea). */
  readonly byLayout: ReadonlyMap<number, readonly number[]>;
}

export interface SnapshotDocument {
  /** URL del documento (dato de la página; nunca a consola ni respuestas). */
  readonly url: string;
  readonly baseUrl: string;
  readonly frameId: string;
  /** Scroll de página al capturar (`0` si faltaba). Las cajas ya están en coordenadas de documento. */
  readonly scroll: { readonly x: number; readonly y: number };
  /** Tamaño del contenido (`0` si faltaba). */
  readonly content: { readonly w: number; readonly h: number };
  readonly nodes: SnapshotNodes;
  readonly layout: SnapshotLayout;
  readonly textBoxes: SnapshotTextBoxes;
}

/** Resultado de `readSnapshot`: el documento principal es `documents[0]` (los demás, marcos). */
export interface SnapshotView {
  readonly documents: readonly SnapshotDocument[];
  /** Totales para informes y topes (nunca contenido). */
  readonly stats: SnapshotStats;
}

export interface SnapshotStats {
  readonly strings: number;
  readonly nodes: number;
  readonly layouts: number;
  readonly textBoxes: number;
  /** Elementos descartados por el lector por forma inválida local (atributo reservado, rara fuera de rango…). */
  readonly dropped: number;
}

/**
 * Códigos de error del extractor v2, compartidos con el protocolo del worker (D4 `{ type: "error", code }`):
 * `contract` (forma inesperada: falta un campo, índice fuera de rango, `parentIndex` hacia delante, columnas de
 * distinta longitud), `tooBig` (se pasa de `SNAPSHOT_LIMITS`), `empty` (nada que importar) e `invalid` (el árbol
 * resultante no pasa su propia validación). Todos llevan a la reserva v1 (D5).
 */
export type SnapshotErrorCode = "contract" | "tooBig" | "empty" | "invalid";

/** Único error que lanzan `readSnapshot` y el decodificador. `message` es texto fijo, nunca de la página. */
export class SnapshotError extends Error {
  readonly code: SnapshotErrorCode;
  constructor(code: SnapshotErrorCode, message: string) {
    super(message);
    this.name = "SnapshotError";
    this.code = code;
  }
}

/**
 * Firma del lector hostil (F1-T2, `snapshotRead.ts`). Lanza solo `SnapshotError` (`contract` o `tooBig`).
 * `deviceScale` (por defecto 1): píxeles físicos por px CSS de la geometría del snapshot (ver `isDeviceScale`).
 */
export type ReadSnapshot = (raw: unknown, limits?: SnapshotLimits, deviceScale?: number) => SnapshotView;

/**
 * Rango de `deviceScale`. Con escala de dispositivo real (pantalla Retina, `--force-device-scale-factor`, zoom de
 * página), `DOMSnapshot.captureSnapshot` da `layout.bounds`, `textBoxes.bounds`, `scrollOffset*` y `content*` en
 * píxeles físicos; estilos, `offsetRects`/`clientRects` y el ayudante siguen en px CSS. La emulación
 * (`Emulation.setDeviceMetricsOverride`) no la cambia. No se deduce del snapshot: la mide quien llama con
 * `Page.getLayoutMetrics` (`layoutViewport` ÷ `cssLayoutViewport`, que no cambia con el zoom de pellizco).
 */
export const DEVICE_SCALE_RANGE = Object.freeze({ min: 0.1, max: 16 } as const);

/** ¿Escala de dispositivo válida (finita y en `DEVICE_SCALE_RANGE`)? */
export function isDeviceScale(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= DEVICE_SCALE_RANGE.min && v <= DEVICE_SCALE_RANGE.max;
}

// ─── Topes ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Topes del extractor v2 (C1, C4). El lector los aplica **antes** de reservar memoria proporcional a la entrada.
 * Las cifras de tamaño salen de la investigación § 3.3 (~400 B por elemento).
 */
export const SNAPSHOT_LIMITS = {
  /** Bytes de la respuesta cruda de `captureSnapshot` (tope por sesión CDP de v2, D6). */
  maxBytes: 32 * 1024 * 1024,
  /** Elementos que cuenta el sondeo (D2.1); por encima no se pide el snapshot (`tooManyElements`). */
  maxElements: 50_000,
  /** Entradas de `strings` (C1). */
  maxStrings: 2_000_000,
  /** Caracteres UTF-16 por cadena (C1: ≤ 1 MB). */
  maxStringChars: 1_000_000,
  /** Documentos (principal + marcos). En headless los marcos ya están bloqueados (placeholder de 025). */
  maxDocuments: 16,
  /** Nodos y layouts sumando todos los documentos (holgado sobre 50 000 elementos más sus textos). */
  maxNodes: 250_000,
  maxLayouts: 250_000,
  maxTextBoxes: 250_000,
  /** Atributos por elemento (pares nombre/valor). */
  maxAttributes: 256,
  /** Caracteres de `pseudoType`/`pseudoIdentifier`. */
  maxPseudoChars: 32,
  /** Cota de coordenadas y medidas (la misma que el árbol). */
  maxCoord: WEB_MAX_COORD,
  /** Elementos del árbol **compuesto** que se recorren (D3: los mismos que v1). */
  maxVisited: WEB_LIMITS.maxVisited,
  /** Objetivos del ayudante (D4 `plan`). */
  maxSvgTargets: WEB_LIMITS.maxSvgs,
  maxTopLayerTargets: 8,
  /** Desplegables cuya etiqueta lee el ayudante por identidad (C2); los que no caben salen enmascarados. */
  maxSelectTargets: 64,
  /** Respuesta del ayudante y salida del worker (caracteres de JSON). */
  maxHelperChars: 4_000_000,
  maxTreeChars: WEB_LIMITS.maxJsonChars,
  /** Worker (D4): reloj por captura y `resourceLimits`. */
  workerMs: 5000,
  workerMaxOldGenerationMb: 512,
  workerMaxYoungGenerationMb: 64,
  workerStackMb: 4,
} as const;

export type SnapshotLimits = { -readonly [K in keyof typeof SNAPSHOT_LIMITS]: number };

/**
 * Topes del carril de importación (spec 066 · D7, F3-T6): los de `WEB_LIMITS_LANE` para los elementos del árbol
 * compuesto que se recorren y para la salida del worker (16 MiB). Solo cuando el llamador pide el carril (`lane`);
 * sin él, `SNAPSHOT_LIMITS` (C4: salida de 4 MB). El resto de topes (snapshot, ayudante, worker) no cambia.
 */
export const SNAPSHOT_LIMITS_LANE = {
  maxVisited: WEB_LIMITS_LANE.maxVisited,
  maxTreeChars: WEB_LIMITS_LANE.maxJsonChars,
} as const;

/** Caracteres máximos del árbol que sale del worker: 16 MiB solo con el carril (`lane === true`), si no 4 MB. */
export const snapshotTreeChars = (lane: boolean | undefined): number =>
  lane === true ? SNAPSHOT_LIMITS_LANE.maxTreeChars : SNAPSHOT_LIMITS.maxTreeChars;

// ─── Ayudante ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Objetivos que el decodificador pide al ayudante (D4 `plan`): `backendNodeId` de SVG en línea (≤ `maxSvgTargets`)
 * y de la capa superior según la heurística del plan (`<dialog>`/popover con `position: fixed`; ≤
 * `maxTopLayerTargets`). Estos últimos solo se usan si el ayudante no pudo enumerar la capa superior real
 * (`server/web/snapshot.ts · runSnapshotHelper`).
 */
export interface SnapshotHelperPlan {
  readonly svg: readonly number[];
  readonly topLayer: readonly number[];
  /**
   * `<select>` sin layout en su opción elegida (desplegable): el snapshot no dice si esa opción pinta con
   * `-webkit-text-security`, así que el ayudante lee por identidad selección, estilo efectivo y texto en la misma llamada
   * y devuelve la etiqueta ya saneada (C2). ≤ `maxSelectTargets`; uno que no esté aquí sale enmascarado.
   */
  readonly select?: readonly number[];
}

// ─── Lectura ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Valor computado de `prop` en el layout `i` (`""` si el motor no lo mandó). */
export function snapshotStyle(layout: SnapshotLayout, i: number, prop: SnapshotStyle): string {
  return layout.styles[i]?.[SNAPSHOT_STYLE_INDEX[prop]] ?? "";
}
