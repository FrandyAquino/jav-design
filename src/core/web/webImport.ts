/**
 * Árbol de una página web → nodos `.jav` (spec 025 · D3, D10). Puro: lo usa el servidor (`importWeb`).
 *
 * El resultado es **un** frame raíz para **un** `insert` (un lote, un ⌘Z) que pasa por `applyOps` como
 * cualquier otro; aun así la conversión no confía en sí misma (S9): colores hex comprobados con
 * `isSafeColor`, imágenes solo `attachment:<id>` o `data:` raster (nunca `http(s)` ni `data:image/svg+xml`),
 * SVG solo por `svgToNode` (vectores, sin HTML), ningún `href` y ningún nombre de capa sacado de la página:
 * los nombres salen del catálogo por etiqueta. Los avisos son un catálogo cerrado con cifras.
 *
 * Escalado (spec 066 · D7, F3-T5): aquí **no** se aplana (lo hace el decodificador v2, un solo sitio). `webImportOp`
 * con `componentize` agrupa las repeticiones (`componentizeImport`) y avisa; con `lane` (solo el carril de
 * importación del servidor, F3-T6) la conversión admite hasta `MAX_WEB_CREATED_LANE` nodos. Sin esas opciones, el
 * resultado es el de siempre.
 */
import { oneLine } from "../model/text.ts";
import { isSafeColor, isSafeFont } from "../model/safe.ts";
import type { NodeInput } from "../model/schema.ts";
import type { ReceiptIssue } from "../model/importReceipt.ts";
import { STATIC_SEMANTICS, type Paint, type ImageCrop, type Shadow, type StaticSemantic, type Stroke, type StrokeSide } from "../model/types.ts";
import { isValidCrop } from "../model/crop.ts";
import { compactFill, MAX_BLUR } from "../model/paints.ts";
import { apply, composeTransform, invert, nodeMatrix } from "../model/transform.ts";
import { MAX_COORD } from "../model/vector.ts";
import { MAX_CREATED_IMPORT_LANE, MAX_CREATED_PER_BATCH } from "../operations/limits.ts";
import type { Op } from "../operations/ops.ts";
import { svgToNode } from "../operations/svgImport.ts";
import { googleFont } from "../render/googleFonts.ts";
import { compactPadding, inferWebLayout, type WebLayout } from "./webLayout.ts";
import { componentizeImport } from "./webComponentize.ts";
import { WEB_LIMITS, WEB_LIMITS_LANE, WebTreeError, type WebBox, type WebFont, type WebNode, type WebRun, type WebStyle, type WebTree, type WebVisualIssue } from "./webTree.ts";

/** `src` = `"attachment:<id>"` (lo que guarda el servidor) o `data:image/{png,jpeg,gif,webp};base64,…`. */
export type WebImageRef = { src: string; width: number; height: number } | { svg: string };
export interface WebImportOptions {
  /** Conserva la caja elegida como frame editable en una importación web. */
  useElementAsFrame?: boolean;
  /** Solo para «Capturar web» con dueño de editor. Importar por URL conserva el contrato que omite alt. */
  preserveImageAlt?: boolean;
  name: string; // lo pone el servidor (D10), no la página
  x?: number;
  y?: number;
  images: ReadonlyMap<number, WebImageRef>; // índice de tree.images → adjunto o SVG; ausente = no se pudo
  /**
   * `true`: la raíz del árbol es el elemento de un selector (frame del tamaño del elemento en su (0, 0)).
   * Ausente: se deduce (`html`/`body` = página entera).
   */
  element?: boolean;
  /** Peticiones bloqueadas (las cuenta el servidor): entra como un aviso más del catálogo. */
  blocked?: number;
  /**
   * Familias propias de la página que entran al documento (`doc.fonts`), en minúsculas → nombre exacto. Solo las
   * pone el servidor cuando importa la persona desde el editor; sin ellas, lo que no es de Google pasa a Inter.
   */
  fonts?: ReadonlyMap<string, string>;
  /**
   * Carril de importación (spec 066 · D7, F3-T6): hasta `MAX_WEB_CREATED_LANE` nodos creados y el aviso `nodes` con el
   * tope del carril. Solo lo pone el servidor junto con `BATCH_LANE`; sin él, `MAX_WEB_CREATED`.
   */
  lane?: boolean;
}
/** Opciones de escalado de `webImportOp` (F3-T5). Sin ellas, el resultado de siempre. */
export interface WebImportScaleOptions {
  /** Agrupar repeticiones en componentes (`componentizeImport`). Por defecto `false` aquí: lo decide quien llama. */
  componentize?: boolean;
  /** Ids que ya existen en el documento de destino (los `web-c{n}` nuevos no chocan con ellos). */
  taken?: ReadonlySet<string>;
}
export interface WebImportResult {
  node: NodeInput; // frame raíz, sin ids
  warnings: string[]; // catálogo fijo de D10, máx. 8, sin texto de la página
  /** Familias de `options.fonts` que usa algún texto (nombre exacto): solo esas se suben al documento. */
  fonts: string[];
  stats: { nodes: number; texts: number; images: number; svgs: number; placeholders: number; skipped: number };
  /** U10: las mismas aproximaciones que `warnings`, como código y cifra (sin truncar ni texto). */
  issues: { code: ReceiptIssue; count: number }[];
}

/** U10: marcadores de imagen o SVG ausentes creados por la conversión (identidad de objeto, nunca por nombre). */
const MISSING_PLACEHOLDERS = new WeakSet<object>();

/** Marcadores de recurso ausente que siguen en el árbol final, en orden de documento. */
export function missingPlaceholders(root: NodeInput): NodeInput[] {
  const out: NodeInput[] = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (MISSING_PLACEHOLDERS.has(node)) out.push(node);
    if (node.children) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return out;
}

/** Nodos que puede crear una importación (el lote admite `MAX_CREATED_PER_BATCH`; margen de 100). */
export const MAX_WEB_CREATED = MAX_CREATED_PER_BATCH - 100;
/** Lo mismo en el carril de importación (`MAX_CREATED_IMPORT_LANE`, con el mismo margen). */
export const MAX_WEB_CREATED_LANE = MAX_CREATED_IMPORT_LANE - 100;
/**
 * Niveles de anidamiento del resultado. El `batch` resuelve `attachment:` recorriendo como mucho 64 niveles
 * de objeto (`RESOLVE_MAX_DEPTH`): un nodo de nivel L está a 2 + 2L y su relleno de imagen a 4 + 2L. Con 24 hay
 * margen; más hondo, los frames con pintura se quedan sin hijos y los hijos suben a su lado.
 */
export const MAX_WEB_OUTPUT_DEPTH = 24;
export const MAX_WEB_WARNINGS = 8;
const MAX_LAYOUT_RETRIES = 64;
const GRAY = "#e5e7eb";
const PLACEHOLDER_STROKE = "#9ca3af";
const PLACEHOLDER_TEXT = "#9ca3af";
/**
 * Casilla y opción (v2), como las pinta Chrome en claro: del tamaño medido (13 px de serie; fuera de 8–64 px,
 * 16), borde gris sin marcar y, marcadas, el `accent-color` de la página o el azul de serie.
 */
const CONTROL_SIZE = 16;
const CONTROL_MIN = 8;
const CONTROL_MAX = 64;
const CONTROL_FILL = "#ffffff";
const CONTROL_STROKE = "#767676";
const CONTROL_ACCENT = "#0075ff";
/** Diámetro del punto de una opción marcada respecto a su tamaño (medido en Chrome 158: 11 px de 18). */
const CONTROL_DOT_RATIO = 0.6;
/** Flecha del `<select>` (v2): icono `chevron-down` de Lucide, del tamaño relativo a la letra que dibuja Chrome. */
const SELECT_ARROW_EM = 1.2;
const SELECT_ARROW_MIN = 10;
const SELECT_ARROW_MAX = 40;
/** Sangría extra del texto de un `<select>` nativo (Chrome la añade dentro del padding). */
const SELECT_TEXT_INDENT = 4;
const NAME_MAX = 120;

// ── Avisos (D10) ─────────────────────────────────────────────────────────────────────────────

const fmt = (n: number) => n.toLocaleString("es-ES").replace(/ /g, " ");
/** Miles con punto fino como en la copy («16 000»): espacio, no punto, para que no parezca un decimal. */
const thousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** Catálogo cerrado de avisos: solo cifras, nunca texto de la página. */
export const WEB_WARNINGS = {
  partialSvgs: (n: number) => n === 1 ? "1 SVG perdió efectos o referencias al convertirse en vectores." : `${thousands(n)} SVG perdieron efectos o referencias al convertirse en vectores.`,
  height: (px: number) => `La página medía ${thousands(px)} px de alto; se importaron los primeros ${thousands(WEB_LIMITS.maxPageHeight)}.`,
  /** `max`: el tope que cortó (`WEB_LIMITS.maxNodes`, o el del carril). */
  nodes: (n: number, max: number = WEB_LIMITS.maxNodes) =>
    n === 1
      ? `Se importó 1 capa; el resto de la página no entró (máx. ${thousands(max)}).`
      : `Se importaron ${thousands(n)} capas; el resto de la página no entró (máx. ${thousands(max)}).`,
  images: (n: number) =>
    n === 1
      ? "1 imagen no se pudo cargar o no es compatible: queda como un rectángulo gris."
      : `${thousands(n)} imágenes no se pudieron cargar o no son compatibles: quedan como rectángulos grises.`,
  fonts: (n: number) =>
    n === 1 ? "1 familia de fuente no está en Google Fonts: se usó Inter." : `${thousands(n)} familias de fuente no están en Google Fonts: se usó Inter.`,
  unavailableFonts: (n: number, usedInter: boolean) => {
    const unavailable = n === 1 ? "1 familia de fuente declarada no está disponible en Jav." : `${thousands(n)} familias de fuente declaradas no están disponibles en Jav.`;
    return usedInter ? `${unavailable} Se usó Inter donde faltó una familia compatible.` : unavailable;
  },
  visual: (details: string) => `Fidelidad parcial en ${details}. Consulta las capas marcadas.`,
  layout: (details: string) => `Comportamiento al redimensionar limitado en ${details}.`,
  gradients: (n: number) => (n === 1 ? "1 degradado se importó como color sólido." : `${thousands(n)} degradados se importaron como color sólido.`),
  placeholders: (n: number) =>
    n === 1 ? "1 iframe, vídeo o lienzo queda como rectángulo." : `${thousands(n)} iframes, vídeos o lienzos quedan como rectángulos.`,
  mixed: (n: number) =>
    n === 1
      ? "1 texto con estilos mezclados se importó con un solo estilo."
      : `${thousands(n)} textos con estilos mezclados se importaron con un solo estilo.`,
  transformed: (n: number) =>
    n === 1
      ? "1 elemento transformado se importó sin la transformación."
      : `${thousands(n)} elementos transformados se importaron sin la transformación.`,
  pseudo: (n: number) => (n === 1 ? "Se ignoró 1 pseudo-elemento (::before, ::after)." : `Se ignoraron ${thousands(n)} pseudo-elementos (::before, ::after).`),
  blocked: (n: number) =>
    n === 1
      ? "Se bloqueó 1 petición de la página (otros orígenes, conexiones o direcciones no permitidas)."
      : `Se bloquearon ${thousands(n)} peticiones de la página (otros orígenes, conexiones o direcciones no permitidas).`,
  /** D7 (F3-T5): repeticiones agrupadas (componentes + instancias). */
  components: (k: number) => (k === 1 ? "1 repetición se agrupó como componente." : `${thousands(k)} repeticiones se agruparon como componentes.`),
  /** D7 (F3-T5): la captura no cabía en la página fijada. `host` lo pone el servidor (de la URL), nunca la página. */
  page: (host: string) => `La captura no cabía en esta página: se creó «${capturePageName(host)}».`,
} as const;

const HOST_MAX = 80;
/** Nombre de la página nueva del carril (F3-T6 la crea con este nombre): «Captura · {host}», una línea y acotado. */
export const capturePageName = (host: string): string => `Captura · ${oneLine(typeof host === "string" ? host : "", HOST_MAX) || "web"}`;

// ── Nombres de capa (D3): solo del catálogo, nunca de la página ──────────────────────────────

const TAG_NAMES: Readonly<Record<string, string>> = Object.assign(Object.create(null) as Record<string, string>, {
  header: "Cabecera",
  nav: "Navegación",
  main: "Principal",
  footer: "Pie",
  section: "Sección",
  article: "Artículo",
  aside: "Lateral",
  form: "Formulario",
  button: "Botón",
  a: "Enlace",
  ul: "Lista",
  ol: "Lista",
  li: "Elemento de lista",
  h1: "Título",
  h2: "Título",
  h3: "Título",
  h4: "Título",
  h5: "Título",
  h6: "Título",
  img: "Imagen",
  picture: "Imagen",
  input: "Campo",
  textarea: "Campo",
  select: "Campo",
  before: "Antes",
  after: "Después",
  marker: "Marcador",
});
export const webLayerName = (tag: string): string | undefined => (Object.hasOwn(TAG_NAMES, tag) ? TAG_NAMES[tag] : undefined);

const VISUAL_NAMES: Record<WebVisualIssue | "transform" | "flex" | "runs", string> = {
  background: "Fondo aproximado", border: "Borde aproximado", radius: "Radio aproximado", filter: "Filtro parcial", filtered: "Filtro no disponible", backdrop: "Desenfoque contextual",
  mask: "Máscara no disponible", clip: "Recorte aproximado", blend: "Fusión aproximada", grid: "Rejilla fija",
  image: "Imagen parcial", pseudo: "Contenido generado parcial", svg: "SVG parcial",
  transform: "Transformación aproximada", flex: "Flex con medidas fijas", runs: "Texto por líneas",
};
const LAYOUT_ISSUES = new Set<keyof typeof VISUAL_NAMES>(["flex", "grid", "runs"]);
const SEMANTICS: ReadonlySet<string> = new Set(STATIC_SEMANTICS);

const PLACEHOLDER_NAMES = { iframe: "Iframe", video: "Vídeo", canvas: "Lienzo", embed: "Contenido incrustado", object: "Contenido incrustado" } as const;

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const inCoord = (v: number) => Number.isFinite(v) && Math.abs(v) <= MAX_COORD;
/** Margen de ancho para textos de una línea centrados o a la derecha (no pueden ir con hug sin mover su ancla). */
const SINGLE_LINE_SLACK = 0.15;

/** ¿El texto ocupaba una sola línea en la web? Sin «\n» y caja ≤ 1,5 líneas (normal = fontSize × 1,4). */
function singleLine(text: string, boxH: number, font: WebFont): boolean {
  if (text.includes("\n")) return false;
  const line = font.lineHeight !== null && font.lineHeight > 0 ? font.lineHeight : font.size * 1.4;
  return line > 0 && boxH <= line * 1.5;
}
const safeHex = (c: string | undefined) => (c && isSafeColor(c) && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/.test(c) ? c : undefined);

const ATTACHMENT_SRC = /^attachment:[a-f0-9]{32}$/;
const RASTER_DATA = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
/** Única fuente de imagen admitida (S9): adjunto validado por el servidor o `data:` raster. */
export const isWebImageSrc = (src: unknown): src is string =>
  typeof src === "string" && (ATTACHMENT_SRC.test(src) || (src.length <= 4_500_000 && RASTER_DATA.test(src)));

/** Familias genéricas o del sistema: no cuentan como «no está en Google Fonts». */
const GENERIC_FAMILIES = new Set([
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace",
  "ui-rounded", "-apple-system", "blinkmacsystemfont", "emoji", "math", "fangsong", "inherit", "initial",
  "apple color emoji", "segoe ui emoji", "segoe ui symbol", "noto color emoji",
]);

/**
 * Primera familia del catálogo de Google (nombre canónico) o de las propias de la página que entran al documento;
 * `null` si ninguna. `unknown` = primera no genérica sin match; `own` = la elegida es propia.
 */
function pickFamily(families: string[], own?: ReadonlyMap<string, string>): { family: string | null; unknown: string | null; own: boolean } {
  let unknown: string | null = null;
  for (const raw of families) {
    const key = raw.trim().toLowerCase();
    if (GENERIC_FAMILIES.has(key)) continue;
    const match = googleFont(key);
    // Inter del editor ya tiene el eje continuo. Una cara capturada sin rango solo sustituiría uno de sus pesos.
    if (key === "inter" && match) return { family: match.family, unknown, own: false };
    const mine = own?.get(key);
    if (mine && isSafeFont(mine)) return { family: mine, unknown, own: true };
    if (match && isSafeFont(match.family)) return { family: match.family, unknown, own: false };
    unknown ??= key;
  }
  return { family: null, unknown, own: false };
}

/**
 * Marco girado (solo v2): giro absoluto del frame que contiene a los hijos, su centro en la página y la mitad
 * de su caja sin girar. Los hijos se colocan en su sistema local (spec 013: la rotación va desde el centro).
 */
interface Turn {
  rot: number;
  flipX?: true;
  cx: number;
  cy: number;
  hw: number;
  hh: number;
}
interface Origin {
  x: number;
  y: number;
  turn?: Turn;
}
/** Caja relativa al padre y, si la hay, rotación de Jav relativa al marco que la contiene. */
interface Placed {
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  flipX?: true;
}

/** Centro de `box` en el sistema local de `origin` (sin girar, con (0, 0) en su esquina). */
function localCenter(box: WebBox, origin: Origin): { x: number; y: number } {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const t = origin.turn;
  if (!t) return { x: cx - origin.x, y: cy - origin.y };
  const d = apply(invert(nodeMatrix({ rotation: t.rot, flipX: t.flipX })), { x: cx - t.cx, y: cy - t.cy });
  return { x: d.x + t.hw, y: d.y + t.hh };
}

/** Origen para los hijos de un frame: plano si el frame no gira respecto a la página (v1 siempre). */
function originOf(n: WebNode): Origin {
  const b = n.box;
  if (n.rot === undefined && !n.flipX) return { x: b.x, y: b.y };
  return { x: b.x, y: b.y, turn: { rot: n.rot ?? 0, flipX: n.flipX, cx: b.x + b.w / 2, cy: b.y + b.h / 2, hw: b.w / 2, hh: b.h / 2 } };
}

/** Rotación de Jav en `p` (si la hay). */
function turnNode(node: NodeInput, p: Placed): NodeInput {
  if (p.rot !== undefined) node.rotation = p.rot;
  if (p.flipX) node.flipX = true;
  return node;
}

class Converter {
  nodes = 1; // el frame raíz
  texts = 0;
  images = 0;
  svgs = 0;
  placeholders = 0;
  skipped = 0;
  missingImages = 0;
  gradients = 0;
  mixed = 0;
  transformed = 0;
  visualIssues = new Map<keyof typeof VISUAL_NAMES, number>();
  layoutIssues = new Map<keyof typeof VISUAL_NAMES, number>();
  /** Familias sin match (en minúsculas): solo se cuentan, nunca salen. */
  unknownFonts = new Set<string>();
  usedInter = false;
  ownFonts = new Set<string>();
  full = false;

  constructor(
    private tree: WebTree,
    private refs: ReadonlyMap<number, WebImageRef>,
    private maxY: number,
    private own?: ReadonlyMap<string, string>,
    private maxCreated: number = MAX_WEB_CREATED,
    private preserveImageAlt = false,
  ) {}

  /** ¿Caben `n` nodos más? Si no, se corta aquí (orden de documento) y no se crea nada a medias. */
  private take(n: number): boolean {
    if (this.full || this.nodes + n > this.maxCreated) {
      this.full = true;
      return false;
    }
    this.nodes += n;
    return true;
  }

  /**
   * Caja relativa al padre; `null` si no es representable o queda entera bajo el corte de alto. `rot` (v2) es
   * el giro absoluto del nodo: sale como rotación relativa al marco del padre.
   */
  private place(box: WebBox, origin: Origin, rot?: number, flipX?: true): Placed | null {
    if (rot === undefined && !flipX && origin.turn === undefined) {
      const x = box.x - origin.x, y = box.y - origin.y;
      if (!inCoord(x) || !inCoord(y) || !inCoord(box.w) || !inCoord(box.h) || box.y >= this.maxY) return null;
      return { x: r2(x), y: r2(y), w: r2(Math.max(0, box.w)), h: r2(Math.max(0, Math.min(box.h, this.maxY - box.y))) };
    }
    // Girado (v2): se coloca por el centro; la caja no se recorta por el alto (deformaría el giro).
    const c = localCenter(box, origin);
    const x = c.x - box.w / 2, y = c.y - box.h / 2;
    if (!inCoord(x) || !inCoord(y) || !inCoord(box.w) || !inCoord(box.h) || box.y >= this.maxY) return null;
    const placed: Placed = { x: r2(x), y: r2(y), w: r2(Math.max(0, box.w)), h: r2(Math.max(0, box.h)) };
    const parent = origin.turn;
    const local = composeTransform({ rotation: (parent?.rot ?? 0) * (parent?.flipX ? 1 : -1), flipX: parent?.flipX }, { rotation: rot, flipX });
    if (local.rotation !== undefined) placed.rot = local.rotation;
    if (local.flipX) placed.flipX = true;
    return placed;
  }

  children(list: WebNode[], origin: Origin, depth: number): NodeInput[] {
    const out: NodeInput[] = [];
    for (const child of list) {
      if (this.full) {
        this.skipped++;
        continue;
      }
      out.push(...this.node(child, origin, depth));
    }
    return out;
  }

  /** `item`: hijo de un auto layout (un nodo por hijo: las cajas sin pintura no se aplanan). */
  node(n: WebNode, origin: Origin, depth: number, item = false): NodeInput[] {
    if (this.tree.v === 2 && "style" in n && n.style.opacity === 0) return this.skip();
    switch (n.k) {
      case "box":
        return this.box(n, origin, depth, item);
      case "text":
        return n.runs ? this.runs(n, n.runs, origin) : this.text(n, origin, item);
      case "image":
        return this.image(n, origin);
      case "svg":
        return this.inlineSvg(n.box, this.tree.svgs[n.svg] ?? "", origin, n.rot, n.flipX, n.partialSvg);
      case "placeholder":
        return this.placeholder(n, origin);
      case "field":
        return this.field(n, origin);
    }
  }

  private skip(): NodeInput[] {
    this.skipped++;
    return [];
  }

  /** Pintura de una caja (fondo, imagen de fondo, borde, radio, sombras, opacidad, recorte, desenfoques). */
  private semantic(tag: string): StaticSemantic | undefined {
    return this.tree.v === 2 && SEMANTICS.has(tag) ? tag as StaticSemantic : undefined;
  }

  private visualLabel(base: string | undefined, issues: readonly (keyof typeof VISUAL_NAMES)[]): string | undefined {
    const unique = [...new Set(issues)];
    for (const issue of unique) {
      const counts = LAYOUT_ISSUES.has(issue) ? this.layoutIssues : this.visualIssues;
      counts.set(issue, (counts.get(issue) ?? 0) + 1);
    }
    return unique.length ? [base, ...unique.map((issue) => VISUAL_NAMES[issue])].filter(Boolean).join(" · ").slice(0, NAME_MAX) : base;
  }

  private paint(style: WebStyle, w: number, h: number, node: NodeInput): { bgSvg: string | null } {
    let bgSvg: string | null = null;
    let color = safeHex(style.bg);
    if (style.gradientStops && style.gradientStops.length > 0) {
      this.gradients++;
      color ??= safeHex(style.gradientStops[0]);
    }
    const layers: Paint[] = [];
    const addImage = (image: number, fit: "cover" | "contain" | "stretch", position?: [number, number]) => {
      const ref = this.refs.get(image);
      if (ref && "svg" in ref && bgSvg === null) bgSvg = ref.svg;
      else if (ref && "src" in ref && isWebImageSrc(ref.src)) layers.push({ type: "image", src: ref.src, fit, ...(position ? { position } : {}) });
      else this.missingImages++;
    };
    if (style.bgImage !== undefined) addImage(style.bgImage, style.bgFit ?? "cover");
    for (const paint of style.backgrounds ?? []) {
      if (paint.type === "image") addImage(paint.image, paint.fit, paint.position);
      else {
        layers.push(paint);
        if (paint.type === "solid") this.gradients++;
      }
    }
    if (color) layers.push({ type: "solid", color });
    const fill = compactFill(layers);
    if (fill) node.fill = fill as NodeInput["fill"];

    const stroke = strokeOf(style, this.tree.v === 2);
    if (stroke) node.stroke = stroke as Stroke;
    if (style.radius) {
      const max = this.tree.v === 2 ? Math.min(w, h) : Math.min(w, h) / 2;
      const rad = style.radius.map((v) => r2(clamp(v, 0, Math.max(0, max)))) as [number, number, number, number];
      if (rad.some((v) => v > 0)) node.radius = rad.every((v) => v === rad[0]) ? rad[0] : rad;
    }
    if (style.shadows && style.shadows.length > 0) {
      const list: Shadow[] = [];
      for (const s of style.shadows.slice(0, WEB_LIMITS.maxShadows)) {
        const c = safeHex(s.color);
        if (!c) continue;
        const sh: Shadow = { x: r2(clamp(s.x, -10_000, 10_000)), y: r2(clamp(s.y, -10_000, 10_000)), blur: r2(clamp(s.blur, 0, 10_000)), color: c };
        if (s.spread !== 0) sh.spread = r2(clamp(s.spread, -10_000, 10_000));
        if (s.inset) sh.inset = true;
        list.push(sh);
      }
      if (list.length === 1) node.shadow = list[0];
      else if (list.length > 1) node.shadow = list as unknown as Shadow;
    }
    if (style.opacity !== undefined && style.opacity < 1) node.opacity = r3(clamp(style.opacity, 0, 1));
    if (style.clipsContent) node.clip = true;
    if (style.insetClip) node.insetClip = style.insetClip;
    if (style.blur) node.blur = r2(clamp(style.blur, 0, MAX_BLUR));
    if (style.blendMode) node.blendMode = style.blendMode;
    if (style.backdropBlur) node.backdropBlur = r2(clamp(style.backdropBlur, 0, MAX_BLUR));
    if (style.transformed) this.transformed++;
    return { bgSvg };
  }

  /**
   * Intentos de auto layout deshechos. Cada uno vuelve a convertir su subárbol: con un tope, unos flex anidados
   * que fallan todos (página hostil) cuestan como mucho `MAX_LAYOUT_RETRIES` conversiones más, no 2^profundidad.
   */
  private retries = 0;

  /** Contadores de la conversión, para deshacer un intento de auto layout que no sale. */
  private snapshot() {
    const { nodes, texts, images, svgs, placeholders, skipped, missingImages, gradients, mixed, transformed, full, usedInter } = this;
    return { nodes, texts, images, svgs, placeholders, skipped, missingImages, gradients, mixed, transformed, full, usedInter, visualIssues: new Map(this.visualIssues), layoutIssues: new Map(this.layoutIssues), unknownFonts: new Set(this.unknownFonts), ownFonts: new Set(this.ownFonts) };
  }

  private restore(s: ReturnType<Converter["snapshot"]>) {
    Object.assign(this, s);
  }

  private box(n: Extract<WebNode, { k: "box" }>, origin: Origin, depth: number, item = false, free = false): NodeInput[] {
    const p = this.place(n.box, origin, n.rot, n.flipX);
    if (!p) return this.skip();
    const saved = this.snapshot();
    const s = n.style;
    const painted =
      s.bg !== undefined || s.bgImage !== undefined || !!s.backgrounds?.length || !!s.issues?.length || !!s.blendMode || (s.gradientStops?.length ?? 0) > 0 || strokeOf(s) !== null ||
      (s.shadows?.length ?? 0) > 0 || s.clipsContent === true || !!s.insetClip ||
      (this.tree.v === 1 && (s.radius?.some((v) => v > 0) ?? false)) ||
      (s.opacity !== undefined && s.opacity < 1) || !!s.blur || !!s.backdropBlur;
    const flow = n.children.filter((c) => !c.abs);
    const inside = originOf(n);
    const layout =
      !free && this.retries < MAX_LAYOUT_RETRIES && n.flex && depth < MAX_WEB_OUTPUT_DEPTH && flow.length > 0 && p.h >= n.box.h - 0.01
        ? inside.turn
          ? inferWebLayout({ x: 0, y: 0, w: n.box.w, h: n.box.h }, n.flex, flow.map((c) => localBox(c.box, inside)), flow.map((c) => c.flowSize === "fill"))
          : inferWebLayout(n.box, n.flex, flow.map((c) => c.box), flow.map((c) => c.flowSize === "fill"))
        : null;
    const semantic = this.semantic(n.tag);
    const transformed = s.transformed === true;
    const fixedFlex = this.tree.v === 2 && n.flex && flow.length > 0 &&
      (!layout || flow.some((c, i) => c.flowSize !== undefined && !layout.fillMain?.[i]));
    if (!painted && !layout && !item && !semantic && !n.sizeLimits && !(this.tree.v === 2 && transformed)) {
      // Sin pintura propia: se aplana (sus hijos suben al padre con coordenadas recalculadas).
      if (s.transformed) this.transformed++;
      if (fixedFlex) this.visualLabel(undefined, ["flex"]);
      return this.children(n.children, origin, depth);
    }
    if (p.w <= 0 && p.h <= 0 && n.children.length === 0) return this.skip();
    if (!this.take(1)) return this.skip();
    const frame: NodeInput = turnNode({ type: "frame", x: p.x, y: p.y, width: p.w, height: p.h, ...n.sizeLimits }, p);
    const issues: (keyof typeof VISUAL_NAMES)[] = [...s.issues ?? []];
    if (this.tree.v === 2 && transformed) issues.push("transform");
    if (fixedFlex) issues.push("flex");
    if (issues.includes("mask") || issues.includes("filtered") || issues.includes("svg") || issues.includes("pseudo")) {
      this.placeholders++;
      const name = this.visualLabel(webLayerName(n.tag), issues);
      return [{ ...frame, name, fill: GRAY, stroke: { color: PLACEHOLDER_STROKE, width: 1, align: "inside", style: "dashed" } }];
    }
    const missingBefore = this.missingImages;
    const { bgSvg } = this.paint(s, p.w, p.h, frame);
    if (this.tree.v === 2 && this.missingImages > missingBefore) issues.push("image");
    if ((issues.includes("image") || issues.includes("background")) && frame.fill === undefined && bgSvg === null) frame.fill = GRAY;
    if (bgSvg !== null && (s.backgrounds?.length ?? 0) > 1) issues.push("background");
    const name = this.visualLabel(webLayerName(n.tag), issues);
    if (name) frame.name = name;
    if (semantic) frame.semantic = semantic;
    const inner: NodeInput[] = [];
    if (bgSvg !== null) inner.push(...this.svgNode({ x: 0, y: 0, w: p.w, h: p.h }, bgSvg));
    if (depth >= MAX_WEB_OUTPUT_DEPTH) {
      if (s.insetClip && n.children.length) {
        // Sacarlos del recorte mostraría contenido que la página pudo ocultar.
        frame.name = this.visualLabel(name, ["clip"]);
        this.skipped += n.children.length;
        if (inner.length > 0) frame.children = inner;
        return [frame];
      }
      // Demasiado hondo: el frame conserva su pintura y sus hijos van a su lado (encima, como en la página).
      if (inner.length > 0) frame.children = inner;
      return [frame, ...this.children(n.children, origin, depth)];
    }
    if (layout) {
      const kids = this.layoutChildren(n.children, inside, depth + 1, layout);
      if (!kids) {
        // Algún hijo no da exactamente un nodo: se deshace el intento y el frame sale libre, como sin flex.
        this.restore(saved);
        this.retries++;
        return this.box(n, origin, depth, item, true);
      }
      frame.layout = layout.layout;
      if (layout.gap > 0) frame.gap = layout.gap;
      const padding = compactPadding(layout.padding);
      if (padding !== undefined) frame.padding = padding;
      if (layout.align !== "start") frame.align = layout.align;
      if (layout.justify !== "start") frame.justify = layout.justify;
      if (layout.wrap) frame.wrap = true;
      for (const child of inner) child.absolute = true;
      if (inner.length || kids.length) frame.children = [...inner, ...kids];
      return [frame];
    }
    inner.push(...this.children(n.children, inside, depth + 1));
    if (inner.length > 0) frame.children = inner;
    return [frame];
  }

  /**
   * Hijos de un auto layout: cada hijo en flujo da exactamente un nodo (sin x/y; lo coloca el layout) y los de
   * fuera del flujo van `absolute`. `null` si alguno no da uno solo (cortado, sin caja, sin sitio).
   */
  private layoutChildren(list: WebNode[], origin: Origin, depth: number, layout: WebLayout): NodeInput[] | null {
    const nodes: NodeInput[] = [];
    let flowIndex = 0;
    for (const child of list) {
      if (this.full) return null;
      const out = this.node(child, origin, depth, !child.abs);
      if (child.abs) out.forEach((o) => (o.absolute = true));
      else if (out.length !== 1) return null;
      else {
        const node = out[0]!;
        delete node.x;
        delete node.y;
        if (layout.fillMain?.[flowIndex++]) node[layout.layout === "horizontal" ? "width" : "height"] = "fill";
      }
      nodes.push(...out);
    }
    return nodes;
  }

  private textProps(font: WebFont, node: NodeInput) {
    const size = r2(clamp(font.size, 1, 1000));
    node.fontSize = size;
    node.fontWeight = this.tree.v === 2 ? clamp(font.weight, 1, 1000) : clamp(Math.round(font.weight / 100) * 100, 100, 900);
    if (font.italic) node.fontStyle = "italic";
    node.color = safeHex(font.color) ?? "#000000";
    if (font.lineHeight !== null && font.lineHeight > 0) node.lineHeight = r3(clamp(font.lineHeight / size, 0.1, 10));
    if (font.letterSpacing !== 0) node.letterSpacing = r2(clamp(font.letterSpacing, -100, 100));
    if (font.align === "center" || font.align === "right") node.textAlign = font.align;
    if (font.transform !== "none") node.textTransform = font.transform;
    if (font.decoration !== "none") node.textDecoration = font.decoration;
    const { family, unknown, own } = pickFamily(font.families, this.own);
    node.fontFamily = family ?? "Inter";
    if (unknown && (!family || this.tree.v === 2)) {
      this.unknownFonts.add(unknown);
      if (!family) this.usedInter = true;
    }
    if (family && own) this.ownFonts.add(family);
  }

  private text(n: Extract<WebNode, { k: "text" }>, origin: Origin, item = false): NodeInput[] {
    const p = this.place(n.box, origin, n.rot, n.flipX);
    if (!p || n.text.trim().length === 0) return this.skip();
    if (!this.take(1)) return this.skip();
    // El Chrome importador mide con la fuente de la página (o una de reserva) y Jav pinta con la elegida
    // (Google o Inter), que puede ser más ancha: un ancho fijo al medido parte textos de una línea.
    const node: NodeInput = turnNode({ type: "text", text: n.text, x: p.x, y: p.y, width: Math.min(MAX_COORD, Math.ceil(p.w) + 1), height: "hug" }, p);
    if (singleLine(n.text, n.box.h, n.font)) {
      // En un auto layout el ancla la pone el layout: hug sin margen.
      if (item) node.width = "hug";
      else if (n.font.align === "center" || n.font.align === "right") {
        // Con hug no se sabe el ancho final: margen del 15 % y x desplazada para que el centro / borde derecho no se mueva.
        const w = Math.min(MAX_COORD, Math.ceil(p.w * (1 + SINGLE_LINE_SLACK)) + 1);
        const extra = w - p.w;
        node.width = w;
        node.x = r2(p.x - (n.font.align === "center" ? extra / 2 : extra));
      } else {
        node.width = "hug"; // sin salto de línea (white-space: pre)
      }
    }
    this.textProps(n.font, node);
    const semantic = this.semantic(n.tag);
    if (semantic) node.semantic = semantic;
    if (n.tag === "before" || n.tag === "after" || n.tag === "marker") node.name = webLayerName(n.tag);
    if (n.mixed) this.mixed++;
    this.texts++;
    return [node];
  }

  /**
   * Texto con estilos mezclados: un frame sin pintura del tamaño del bloque con una fila por línea (auto layout
   * horizontal alineado por la línea base) y un texto por tramo. La fila hace que los tramos se sigan aunque Jav
   * pinte con otra fuente que la que midió el navegador; el espacio entre tramos va al final del texto (hug = `pre`).
   */
  private runs(n: Extract<WebNode, { k: "text" }>, runs: WebRun[], origin: Origin): NodeInput[] {
    const p = this.place(n.box, origin, n.rot, n.flipX);
    if (!p) return this.skip();
    const list = runs.filter((r) => r.text.trim().length > 0 && this.place(r.box, n.box) !== null);
    if (list.length === 0) return this.skip();
    // Líneas: un tramo va en la última línea si su centro cae dentro de ella (orden de documento = orden de lectura).
    const lines: WebRun[][] = [];
    for (const r of list) {
      const line = lines[lines.length - 1];
      const mid = r.box.y + r.box.h / 2;
      const top = line ? Math.min(...line.map((x) => x.box.y)) : 0, bottom = line ? Math.max(...line.map((x) => x.box.y + x.box.h)) : 0;
      if (line && mid >= top && mid <= bottom) line.push(r);
      else lines.push([r]);
    }
    if (!this.take(1 + lines.length + list.length)) return this.skip();
    const children = lines.map((line): NodeInput => {
      let lineH = 0;
      const kids = line.map((r, i): NodeInput => {
        const next = line[i + 1];
        // Hueco medido entre tramos ≥ 0,15 em: había un espacio.
        const spaced = !!next && next.box.x - (r.box.x + r.box.w) >= r.font.size * 0.15;
        const node: NodeInput = { type: "text", text: r.text.trim() + (spaced ? " " : ""), width: "hug", height: "hug" };
        this.textProps(r.font, node);
        delete node.textAlign;
        const size = typeof node.fontSize === "number" ? node.fontSize : 16;
        lineH = Math.max(lineH, (typeof node.lineHeight === "number" ? node.lineHeight : 1.4) * size);
        return node;
      });
      const left = Math.min(...line.map((r) => r.box.x));
      const mid = (Math.min(...line.map((r) => r.box.y)) + Math.max(...line.map((r) => r.box.y + r.box.h))) / 2;
      return {
        type: "frame", name: "Línea", x: r2(left - n.box.x), y: r2(mid - lineH / 2 - n.box.y),
        width: "hug", height: "hug", layout: "horizontal", align: "baseline", children: kids,
      };
    });
    this.texts += list.length;
    const name = this.visualLabel(webLayerName(n.tag) ?? "Texto", ["runs"]);
    const semantic = this.semantic(n.tag);
    return [turnNode({ type: "frame", name, ...(semantic ? { semantic } : {}), x: p.x, y: p.y, width: p.w, height: p.h, children }, p)];
  }

  private gray(p: Placed, name: string): NodeInput {
    return turnNode({ type: "rect", name, x: p.x, y: p.y, width: p.w, height: p.h, fill: GRAY }, p);
  }

  private image(n: Extract<WebNode, { k: "image" }>, origin: Origin): NodeInput[] {
    const p = this.place(n.box, origin, n.rot, n.flipX);
    if (!p || p.w <= 0 || p.h <= 0) return this.skip();
    const ref = n.image >= 0 ? this.refs.get(n.image) : undefined;
    const alt = this.preserveImageAlt ? n.alt : undefined;
    if (ref && "svg" in ref) {
      const result = this.svgNode(p, ref.svg);
      if (result[0]) {
        if (alt !== undefined) result[0].alt = alt;
        if (n.style.insetClip) result[0].insetClip = n.style.insetClip;
        result[0].name = this.visualLabel(result[0].name, n.style.issues ?? []);
      }
      return result;
    }
    if (!this.take(1)) return this.skip();
    if (!ref || !isWebImageSrc(ref.src)) {
      this.missingImages++;
      const placeholder = this.gray(p, "Imagen no disponible");
      MISSING_PLACEHOLDERS.add(placeholder);
      if (alt !== undefined) placeholder.alt = alt;
      if (this.tree.v === 2) {
        this.paint({ radius: n.style.radius, insetClip: n.style.insetClip }, p.w, p.h, placeholder);
        placeholder.stroke = { color: PLACEHOLDER_STROKE, width: 1, align: "inside", style: "dashed" };
      } else this.paint(n.style, p.w, p.h, placeholder);
      return [placeholder];
    }
    const node: NodeInput = turnNode({ type: "image", name: this.visualLabel(webLayerName(n.tag) ?? "Imagen", n.style.issues ?? []), src: ref.src, fit: n.fit, x: p.x, y: p.y, width: p.w, height: p.h, ...n.sizeLimits }, p);
    if (alt !== undefined) node.alt = alt;
    if (n.position && (n.position[0] !== 0.5 || n.position[1] !== 0.5)) {
      const crop = n.fit === "cover" ? coverCrop(ref.width, ref.height, p.w, p.h, n.position) : undefined;
      if (crop) node.crop = crop;
      else node.imagePosition = n.position;
    }
    this.paint(n.style, p.w, p.h, node);
    this.images++;
    return [node];
  }

  private inlineSvg(box: WebBox, text: string, origin: Origin, rot?: number, flipX?: true, partial?: true): NodeInput[] {
    const p = this.place(box, origin, rot, flipX);
    if (!p || p.w <= 0 || p.h <= 0) return this.skip();
    return this.svgNode(p, text, partial);
  }

  /** SVG → frame de vectores escalado a su caja (`svgToNode`); si no se puede, rectángulo gris (aviso). */
  private svgNode(p: Placed, text: string, partial = false): NodeInput[] {
    if (this.full) return this.skip();
    let converted: NodeInput | null = null;
    if (text.length > 0 && text.length <= WEB_LIMITS.maxSvgChars) {
      try {
        const result = svgToNode(text, { name: "SVG", x: 0, y: 0 });
        converted = result.node;
        partial ||= this.tree.v === 2 && result.lostColor;
      } catch {
        converted = null;
      }
    }
    const kids = converted ? sanitizeSvg(converted.children ?? []) : [];
    if (!converted || kids.length === 0) {
      if (!this.take(1)) return this.skip();
      this.missingImages++;
      const placeholder = this.gray(p, this.tree.v === 2 ? "SVG no disponible" : "Imagen no disponible");
      MISSING_PLACEHOLDERS.add(placeholder);
      return [placeholder];
    }
    const count = countNodes(kids) + 1;
    if (!this.take(count)) return this.skip();
    const w0 = typeof converted.width === "number" ? converted.width : p.w;
    const h0 = typeof converted.height === "number" ? converted.height : p.h;
    // Escala uniforme centrada (lo que hace el navegador con preserveAspectRatio por defecto).
    const s = w0 > 0 && h0 > 0 ? Math.min(p.w / w0, p.h / h0) : 1;
    const dx = (p.w - w0 * s) / 2, dy = (p.h - h0 * s) / 2;
    const scaled = Math.abs(s - 1) < 1e-3 && Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 ? kids : kids.map((k) => scaleNode(k, s, dx, dy));
    const frame: NodeInput = turnNode({ type: "frame", name: "SVG", x: p.x, y: p.y, width: p.w, height: p.h, clip: true }, p);
    if (partial) frame.name = this.visualLabel(frame.name, ["svg"]);
    if (converted.opacity !== undefined) frame.opacity = converted.opacity;
    if (scaled.length > 0) frame.children = scaled;
    this.svgs++;
    return [frame];
  }

  private placeholder(n: Extract<WebNode, { k: "placeholder" }>, origin: Origin): NodeInput[] {
    const p = this.place(n.box, origin, n.rot, n.flipX);
    if (!p || p.w <= 0 || p.h <= 0) return this.skip();
    if (!this.take(1)) return this.skip();
    this.placeholders++;
    const node: NodeInput = turnNode({
        type: "rect",
        name: this.tree.v === 2 ? `${PLACEHOLDER_NAMES[n.tag]} no disponible` : PLACEHOLDER_NAMES[n.tag],
        x: p.x,
        y: p.y,
        width: p.w,
        height: p.h,
        fill: GRAY,
        stroke: { color: PLACEHOLDER_STROKE, width: 1, align: "inside", style: "dashed" },
      }, p);
    return [node];
  }

  private field(n: Extract<WebNode, { k: "field" }>, origin: Origin): NodeInput[] {
    const p = this.place(n.box, origin, n.rot, n.flipX);
    if (!p || p.w <= 0 || p.h <= 0) return this.skip();
    if (n.control) return this.control(n, p);
    const text = n.text.trim().length > 0 ? n.text : "";
    const arrow = n.arrow === true && n.tag === "select";
    // Campo + su texto (+ la flecha), o nada: no se queda a medias.
    if (!this.take(1 + (text ? 1 : 0) + (arrow ? 1 : 0))) return this.skip();
    // Un `<textarea>` con su padding medido (v2) escribe desde arriba, como el navegador; lo demás, centrado.
    const top = n.tag === "textarea" && n.pad !== undefined;
    const frame: NodeInput = turnNode({
      type: "frame",
      name: this.visualLabel(webLayerName(n.tag) ?? "Campo", n.style.issues ?? []),
      x: p.x,
      y: p.y,
      width: p.w,
      height: p.h,
      clip: true,
      layout: top ? "vertical" : "horizontal",
      align: top ? "start" : "center",
      padding: n.pad ? fieldPadding(n.pad, p.w, p.h, arrow ? SELECT_TEXT_INDENT : 0) : [0, 8],
    }, p);
    // Botón de solo texto: su `text-align` (los del navegador centran; una fila de menú alinea a la izquierda).
    if (n.tag === "button") frame.justify = n.font.align === "left" ? "start" : n.font.align === "right" ? "end" : "center";
    const { bgSvg } = this.paint(n.style, p.w, p.h, frame);
    const kids: NodeInput[] = bgSvg === null ? [] : this.svgNode({ x: 0, y: 0, w: p.w, h: p.h }, bgSvg);
    kids.forEach((child) => child.absolute = true);
    if (text) {
      const label: NodeInput = { type: "text", text, width: n.tag === "button" ? "hug" : "fill", height: "hug" };
      this.textProps(n.font, label);
      if (n.placeholder) label.color = PLACEHOLDER_TEXT;
      kids.push(label);
      this.texts++;
    }
    if (arrow) kids.push(selectArrow(n.font, p.w, p.h));
    if (kids.length > 0) frame.children = kids;
    return [frame];
  }

  /**
   * Casilla u opción (v2), centrada en la caja medida y de su tamaño. Sin marcar: fondo blanco y borde gris.
   * Casilla marcada: rellena del acento con el icono `check` de Lucide en blanco. Opción marcada: borde del acento
   * y un punto del acento. Sin texto: el valor de un `input` así no se ve.
   */
  private control(n: Extract<WebNode, { k: "field" }>, p: Placed): NodeInput[] {
    if (!this.take(n.checked ? 2 : 1)) return this.skip();
    const radio = n.control === "radio";
    const accent = safeHex(n.accent) ?? CONTROL_ACCENT;
    const measured = Math.min(p.w, p.h);
    const size = measured >= CONTROL_MIN && measured <= CONTROL_MAX ? r2(measured) : CONTROL_SIZE;
    const frame: NodeInput = turnNode({
      type: "frame",
      name: radio ? "Opción" : "Casilla",
      x: r2(p.x + (p.w - size) / 2),
      y: r2(p.y + (p.h - size) / 2),
      width: size,
      height: size,
      radius: radio ? r2(size / 2) : r2(Math.max(2, size / 8)),
      fill: CONTROL_FILL,
      stroke: { color: CONTROL_STROKE, width: 1, align: "inside" },
    }, p);
    if (n.style.opacity !== undefined && n.style.opacity < 1) frame.opacity = r3(clamp(n.style.opacity, 0, 1));
    if (n.checked) {
      if (radio) {
        const dot = r2(size * CONTROL_DOT_RATIO);
        const inset = r2((size - dot) / 2);
        frame.stroke = { color: accent, width: r2(Math.max(1, size / 13)), align: "inside" };
        frame.children = [{ type: "ellipse", name: "Marca", x: inset, y: inset, width: dot, height: dot, fill: accent }];
      } else {
        frame.fill = accent;
        delete frame.stroke;
        const inset = r2(size / 8);
        frame.children = [{ type: "icon", name: "Marca", icon: "check", x: inset, y: inset, width: r2(size - 2 * inset), height: r2(size - 2 * inset), color: CONTROL_FILL }];
      }
    }
    return [frame];
  }
}

/**
 * Padding de un campo v2 a partir de su padding + borde medidos (t, r, b, l), más `indent` a la izquierda. Cada
 * eje se reparte en proporción si no cabe en la caja (nunca padding mayor que el campo).
 */
function fieldPadding(pad: readonly [number, number, number, number], w: number, h: number, indent: number): [number, number, number, number] {
  const [t, r, b, l0] = pad;
  const l = l0 + indent;
  const fit = (a: number, c: number, side: number) => (a + c > side && a + c > 0 ? Math.max(0, side) / (a + c) : 1);
  const fx = fit(l, r, w), fy = fit(t, b, h);
  // Hacia abajo: redondear no puede volver a pasarse de la caja.
  const down = (v: number) => Math.floor(v * 100) / 100;
  return [down(t * fy), down(r * fx), down(b * fy), down(l * fx)];
}

/**
 * Flecha de un `<select>` nativo: icono `chevron-down` (Lucide, vector de Jav: nada de imágenes) del color del
 * texto, fuera del auto layout y centrado donde la dibuja Chrome, cerca del borde derecho.
 */
function selectArrow(font: WebFont, w: number, h: number): NodeInput {
  const size = r2(clamp(font.size * SELECT_ARROW_EM, SELECT_ARROW_MIN, SELECT_ARROW_MAX));
  // Chrome: centro de la flecha a ~0,42 de su tamaño del borde derecho y 1 px por encima del centro (medido).
  // El trazo de `chevron-down` ocupa la mitad central del icono: el centro se acota para que se vea entero.
  const cx = clamp(w - size * 0.42, size / 4, Math.max(size / 4, w - size / 4)), cy = h / 2 - size / 18;
  return {
    type: "icon",
    name: "Flecha",
    icon: "chevron-down",
    absolute: true,
    x: r2(cx - size / 2),
    y: r2(cy - size / 2),
    width: size,
    height: size,
    color: safeHex(font.color) ?? CONTROL_STROKE,
  };
}

/** Caja sin girar de un hijo en el sistema local de un marco girado (para inferir el auto layout). */
function localBox(box: WebBox, origin: Origin): WebBox {
  const c = localCenter(box, origin);
  return { x: c.x - box.w / 2, y: c.y - box.h / 2, w: box.w, h: box.h };
}

function coverCrop(imageW: number, imageH: number, w: number, h: number, position: [number, number]): ImageCrop | undefined {
  if (![imageW, imageH, w, h].every((v) => Number.isFinite(v) && v > 0)) return undefined;
  const scale = Math.max(w / imageW, h / imageH);
  const visibleW = Math.min(1, w / (imageW * scale)), visibleH = Math.min(1, h / (imageH * scale));
  const crop = { x: (1 - visibleW) * position[0], y: (1 - visibleH) * position[1], w: visibleW, h: visibleH };
  return isValidCrop(crop) ? crop : undefined;
}

/** Borde de una caja: uniforme → un `stroke`; por lados → uno por (color, ancho) con `sides`. */
function strokeOf(style: WebStyle, boxEdge = false): Stroke | Stroke[] | null {
  const b = style.border;
  if (!b) return null;
  const SIDES: StrokeSide[] = ["top", "right", "bottom", "left"];
  const sides = SIDES.map((side, i) => ({ side, w: r2(clamp(b.w[i]!, 0, 1000)), c: safeHex(b.c[i]), style: b.styles?.[i] ?? b.style }))
    .filter((s) => s.w > 0 && s.c && !(s.c.length === 9 && s.c.endsWith("00")));
  if (sides.length === 0) return null;
  if (sides.length === 4 && sides.every((s) => s.w === sides[0]!.w && s.c === sides[0]!.c && s.style === sides[0]!.style)) {
    const stroke: Stroke = { color: sides[0]!.c!, width: sides[0]!.w, align: "inside", ...(boxEdge ? { boxEdge: true } : {}) };
    if (sides[0]!.style !== "solid") stroke.style = sides[0]!.style;
    return stroke;
  }
  const groups = new Map<string, Stroke>();
  for (const s of sides) {
    const key = `${s.c}|${s.w}|${s.style}`;
    const g = groups.get(key);
    if (g) g.sides!.push(s.side);
    else groups.set(key, { color: s.c!, width: s.w, sides: [s.side], align: "inside", ...(boxEdge ? { boxEdge: true, ...(s.style === "solid" ? {} : { style: s.style }) } : {}) });
  }
  const list = [...groups.values()];
  return list.length === 1 ? list[0]! : list;
}

function countNodes(list: NodeInput[]): number {
  let n = 0;
  const stack = [...list];
  while (stack.length > 0) {
    const node = stack.pop()!;
    n++;
    if (node.children) stack.push(...node.children);
  }
  return n;
}

/**
 * Lo que sale de `svgToNode` pasa otra vez por aquí (S9): sin nombres (vienen de `id`/`<title>` del SVG,
 * que es contenido de la página), sin `href` y sin imágenes que no sean raster `data:`.
 */
function sanitizeSvg(list: NodeInput[]): NodeInput[] {
  const out: NodeInput[] = [];
  for (const node of list) {
    if (node.type === "image" && !(typeof node.src === "string" && RASTER_DATA.test(node.src))) continue;
    const { name: _name, href: _href, ...rest } = node;
    const clean: NodeInput = rest;
    if (node.children) clean.children = sanitizeSvg(node.children);
    out.push(clean);
  }
  return out;
}

const scaleNum = (v: unknown, s: number) => (typeof v === "number" ? r2(v * s) : v);

/** Escala la geometría de un nodo de `svgToNode` (y sus hijos) y lo desplaza `dx, dy`. */
function scaleNode(node: NodeInput, s: number, dx: number, dy: number): NodeInput {
  const out: NodeInput = { ...node };
  if (typeof node.x === "number") out.x = r2(node.x * s + dx);
  else if (dx !== 0 && node.type !== "group") out.x = r2(dx);
  if (typeof node.y === "number") out.y = r2(node.y * s + dy);
  else if (dy !== 0 && node.type !== "group") out.y = r2(dy);
  if (typeof node.width === "number") out.width = r2(Math.max(0, node.width * s));
  if (typeof node.height === "number") out.height = r2(Math.max(0, node.height * s));
  if (node.radius !== undefined) out.radius = (Array.isArray(node.radius) ? node.radius.map((v) => scaleNum(v, s)) : scaleNum(node.radius, s)) as NodeInput["radius"];
  const strokes = node.stroke as Stroke | Stroke[] | undefined;
  if (strokes) {
    const fix = (st: Stroke): Stroke => ({ ...st, width: scaleNum(st.width, s) as Stroke["width"] });
    out.stroke = (Array.isArray(strokes) ? strokes.map(fix) : fix(strokes)) as Stroke;
  }
  if (node.children) {
    // Un grupo no tiene caja propia: sus hijos van en las coordenadas del padre (mismo desplazamiento).
    const [cdx, cdy] = node.type === "group" ? [dx, dy] : [0, 0];
    out.children = node.children.map((c) => scaleNode(c, s, cdx, cdy));
  }
  return out;
}

const PAGE_TAGS = new Set(["html", "body"]);

/** Convierte el árbol validado (`parseWebTree`) en el frame raíz de la importación. */
export function webTreeToNode(tree: WebTree, options: WebImportOptions): WebImportResult {
  const root = tree.root;
  if (tree.v === 2 && root.k === "box" && root.children.length === 0 && Object.keys(root.style).length === 0) {
    throw new WebTreeError("empty", "la página no tiene nada que importar");
  }
  const element = options.element ?? !("tag" in root && PAGE_TAGS.has(root.tag));
  const finite = (v: number | undefined) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, -MAX_COORD, MAX_COORD) : 0);
  const pageH = Math.min(tree.page.h, WEB_LIMITS.maxPageHeight);
  // Página entera: el lienzo es el viewport × alto del documento en coordenadas de página. Elemento: su caja en (0, 0).
  const origin = element ? { x: root.box.x, y: root.box.y } : { x: 0, y: 0 };
  const width = element ? root.box.w : tree.viewport.w;
  const height = element ? Math.min(root.box.h, WEB_LIMITS.maxPageHeight) : pageH;
  const lane = options.lane === true;
  const conv = new Converter(tree, options.images, origin.y + height, options.fonts, lane ? MAX_WEB_CREATED_LANE : MAX_WEB_CREATED, options.preserveImageAlt);

  const useElementAsFrame = element && options.useElementAsFrame === true;
  const keepRootBox = useElementAsFrame && root.k === "box";
  // La caja elegida consume el nodo raíz ya reservado; no se crea una segunda envoltura.
  if (keepRootBox) conv.nodes = 0;
  let children: NodeInput[];
  const bg = safeHex(tree.page.bg) ?? "#ffffff";
  if (root.k === "box" && !element) {
    // El fondo del body/html suele ser el de la página: no se repite en otro frame encima.
    const style = safeHex(root.style.bg) === bg ? { ...root.style, bg: undefined } : root.style;
    children = conv.node({ ...root, style }, origin, 1);
  } else {
    children = conv.node(root, origin, 1, keepRootBox);
  }
  if (children.length === 0) throw new WebTreeError("empty", "la página no tiene nada que importar");

  const name = oneLine(typeof options.name === "string" ? options.name : "", NAME_MAX) || "Web";
  // El frame editable es la propia caja seleccionada. Una envoltura extra dejaría su pintura al ancho anterior al redimensionar.
  const frame = keepRootBox ? children[0] : { children, ...(useElementAsFrame ? {} : { fill: bg, clip: true }) };
  const node: NodeInput = {
    ...frame,
    type: "frame",
    name,
    x: Math.round(finite(options.x)),
    y: Math.round(finite(options.y)),
    width: r2(clamp(width, 1, MAX_COORD)),
    height: r2(clamp(height, 1, MAX_COORD)),
  };

  const cutNodes = tree.counts.cut.nodes || conv.full;
  const warnings: string[] = [];
  if (tree.counts.cut.height && tree.page.measuredH > WEB_LIMITS.maxPageHeight) warnings.push(WEB_WARNINGS.height(tree.page.measuredH));
  if (cutNodes) warnings.push(WEB_WARNINGS.nodes(conv.nodes, lane ? WEB_LIMITS_LANE.maxNodes : WEB_LIMITS.maxNodes));
  if (tree.counts.partialSvgs) warnings.push(WEB_WARNINGS.partialSvgs(tree.counts.partialSvgs));
  if (conv.visualIssues.size > 0) warnings.push(WEB_WARNINGS.visual([...conv.visualIssues].map(([kind, count]) => `${VISUAL_NAMES[kind].toLowerCase()} (${thousands(count)})`).join(", ")));
  if (conv.layoutIssues.size > 0) warnings.push(WEB_WARNINGS.layout([...conv.layoutIssues].map(([kind, count]) => `${VISUAL_NAMES[kind].toLowerCase()} (${thousands(count)})`).join(", ")));
  if (conv.missingImages > 0) warnings.push(WEB_WARNINGS.images(conv.missingImages));
  if (conv.unknownFonts.size > 0) warnings.push(tree.v === 2 ? WEB_WARNINGS.unavailableFonts(conv.unknownFonts.size, conv.usedInter) : WEB_WARNINGS.fonts(conv.unknownFonts.size));
  if (conv.gradients > 0) warnings.push(WEB_WARNINGS.gradients(conv.gradients));
  if (conv.placeholders > 0) warnings.push(WEB_WARNINGS.placeholders(conv.placeholders));
  if (conv.mixed > 0) warnings.push(WEB_WARNINGS.mixed(conv.mixed));
  if (conv.transformed > 0) warnings.push(WEB_WARNINGS.transformed(conv.transformed));
  if (tree.counts.pseudo > 0) warnings.push(WEB_WARNINGS.pseudo(tree.counts.pseudo));
  const blocked = Number.isInteger(options.blocked) && options.blocked! > 0 ? options.blocked! : 0;
  if (blocked > 0) warnings.push(WEB_WARNINGS.blocked(blocked));

  const sum = (m: Map<unknown, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  const issues: { code: ReceiptIssue; count: number }[] = (
    [
      ["height", tree.counts.cut.height && tree.page.measuredH > WEB_LIMITS.maxPageHeight ? Math.round(tree.page.measuredH) : 0],
      ["nodes", cutNodes ? conv.nodes : 0],
      ["partialSvgs", tree.counts.partialSvgs],
      ["visual", sum(conv.visualIssues)],
      ["layout", sum(conv.layoutIssues)],
      ["images", conv.missingImages],
      ["fonts", conv.unknownFonts.size],
      ["gradients", conv.gradients],
      ["placeholders", conv.placeholders],
      ["mixed", conv.mixed],
      ["transformed", conv.transformed],
      ["pseudo", tree.counts.pseudo],
      ["blocked", blocked],
    ] as [ReceiptIssue, number][]
  ).flatMap(([code, count]) => (Number.isInteger(count) && count > 0 ? [{ code, count }] : []));

  return {
    node,
    issues,
    warnings: warnings.slice(0, MAX_WEB_WARNINGS),
    fonts: [...conv.ownFonts],
    stats: {
      nodes: conv.nodes,
      texts: conv.texts,
      images: conv.images,
      svgs: conv.svgs,
      placeholders: conv.placeholders,
      skipped: conv.skipped,
    },
  };
}

/**
 * Op `insert` del frame importado (un lote, un ⌘Z) en `parent` (o la raíz de la página con `null`), alias `web`.
 * Con `scale.componentize`, las repeticiones pasan a componente + instancias y se avisa (`components`); `stats` sigue
 * contando la conversión (antes de agrupar). Sin `scale`, lo de siempre y `components` a cero.
 */
export function webImportOp(
  tree: WebTree,
  options: WebImportOptions,
  parent: string | null,
  scale: WebImportScaleOptions = {},
): { op: Op; warnings: string[]; fonts: string[]; stats: WebImportResult["stats"]; issues: WebImportResult["issues"]; components: { components: number; instances: number } } {
  const converted = webTreeToNode(tree, options);
  let { node, warnings } = converted;
  const components = { components: 0, instances: 0 };
  if (scale.componentize === true) {
    const c = componentizeImport(node, scale.taken ? { taken: scale.taken } : {});
    if (c.components > 0) {
      node = c.root;
      components.components = c.components;
      components.instances = c.instances;
      // Dentro del máximo: si ya estaba lleno, este aviso sustituye al último (es el que explica el resultado).
      const notice = WEB_WARNINGS.components(c.components + c.instances);
      warnings = warnings.length < MAX_WEB_WARNINGS ? [...warnings, notice] : [...warnings.slice(0, MAX_WEB_WARNINGS - 1), notice];
    }
  }
  return { op: { op: "insert", parent, node, as: "web" }, warnings, fonts: converted.fonts, stats: converted.stats, issues: converted.issues, components };
}
