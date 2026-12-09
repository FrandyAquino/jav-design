/**
 * Árbol compuesto del extractor v2 (spec 066 · D2, D3; F1-T3). Puro: sin Node ni DOM.
 *
 * `composeTree(view, opts)` recorre el documento principal de un `SnapshotView` ya validado (`readSnapshot`) y
 * devuelve el árbol que verá la persona, con la misma selección de nodos que el extractor v1
 * (`server/web/extract.ts`) y más fidelidad. Lo que hace y por qué:
 *
 * - **Árbol compuesto (flat tree)**. Chrome 158 ya manda el snapshot en orden compuesto: no emite la raíz
 *   `#document-fragment`, marca cada nodo de un árbol de sombra con `shadowRootType` y pone el contenido
 *   asignado debajo de su `<slot>`. También se acepta la forma «documentada» (fragmento hijo del anfitrión y
 *   contenido ligero sin asignar): entonces los hijos del anfitrión son los del fragmento y el contenido ligero
 *   se asigna a los slots por nombre (`slot` ↔ `name`; sin `slot`, al slot por defecto; slot sin asignación →
 *   su contenido de reserva). Las raíces `user-agent` (internos de `<input>`, `<video>`…) no son contenido: en
 *   la forma plana sus elementos son transparentes (pasan a sus hijos ligeros, p. ej. `<details>`) y sus textos
 *   se descartan; un fragmento `user-agent` se ignora y el anfitrión muestra su contenido ligero.
 * - **Visibilidad**. Sin layout = no se pinta (`display: none`, dentro de algo oculto, `content-visibility`) o
 *   `display: contents` (incluidos los `<slot>`): en ambos casos el elemento es transparente y se baja a sus
 *   hijos (los de un `display: none` tampoco tienen layout, así que no sale nada). `opacity: 0` descarta el
 *   subárbol; `visibility: hidden|collapse` deja el nodo como `hidden` (sin pintura) solo si tiene hijos
 *   visibles; un 0 × 0 sin hijos se descarta. `SKIP` de v1 (`script`, `style`, `template`…) nunca entra.
 * - **Hojas** como en v1: `img` → `image`, `svg` → `svg` (objetivo del ayudante, ≤ `maxSvgTargets`), campos
 *   (`input`, `textarea`, `select`, `button`) → `field` y `iframe`/`video`/`canvas`/`embed`/`object` →
 *   `placeholder`. No se desciende en ellas: su contenido lo resuelven estilo/texto (F1-T4) y el ayudante.
 * - **Pseudo-elementos** `::marker`, `::before`, `::after` como nodos `pseudo` en su sitio (marcador, antes,
 *   hijos, después; el snapshot los pone todos delante). El resto de pseudos cuenta en `counts.pseudo`.
 * - **Capa superior** (≤ `maxTopLayerTargets`, decidida ANTES de recorrer). Con `opts.topLayer` (los `backendNodeId`
 *   que el ayudante enumeró con `:modal`/`:popover-open`, hojas incluidas) es esa lista; sin ella, o para un elemento
 *   dentro de una sombra cerrada (que el ayudante no ve), la heurística: `<dialog open>` o `[popover]` con
 *   `position: fixed` (lo que da la hoja del agente de usuario a un modal o popover abierto). Un elemento de la capa
 *   superior no hereda nada de sus ancestros DOM (ni recorte, ni giro, ni opacidad): se compone desde el marco de la
 *   raíz y sube al final de ella con `abs`. Si un ancestro se poda (fuera de un recorte, `opacity: 0`, corte por alto),
 *   el recorrido sigue por debajo solo hacia los elementos de la capa superior (`holdsTop`, marcado en un pase previo).
 *   Los SVG dentro de candidatos (`<dialog open>`, `[popover]`, cualquier `position`) van a los objetivos aunque este
 *   árbol los pode, por si el ayudante confirma el candidato y se recompone (`maybeTop`).
 * - **Portales**. Los `position: fixed` que dependen del viewport (sin ancestro con `transform`/`filter`, que los
 *   ataría a él) también suben al final de la raíz con `abs`: primero los fijos, después la capa superior, cada grupo
 *   por `paintOrder`. Las cajas de un fijo pasan a coordenadas «como con scroll 0» (se resta `doc.scroll`): el
 *   resultado no depende del scroll de la página. Las de un `absolute` de la capa superior se quedan en coordenadas de
 *   documento (se coloca contra el bloque contenedor inicial), igual que las cajas en flujo.
 * - **`::backdrop`** no sale en el snapshot. Cada elemento de la capa superior lleva justo delante un nodo
 *   `kind: "backdrop"` (hueco):
 *   caja del viewport en (0, 0), `node` = el del diálogo y sin estilo. El decodificador lo rellena con el color que
 *   el ayudante devuelve para ese `backendNodeId`, o lo quita si el color es transparente o no llegó.
 * - **Orden de pintura** (D2: `paintOrders` es por capa). Dentro de cada padre se conserva el orden del DOM y
 *   solo se mueven los hermanos posicionados: la clave de un hijo es el mayor `paintOrder` de los elementos
 *   posicionados de su subárbol (así un menú `absolute` dentro de un envoltorio `relative` pasa por encima del
 *   campo que viene después), `-1` si es un posicionado con `z-index` negativo y `0` si es flujo puro. En un
 *   flex, los hijos relativos también tienen clave. Si el orden pintado no reproduce el flujo, la conversión
 *   conserva las cajas medidas en un frame libre.
 * - **Recorte**. `overflow-x/y` ≠ `visible` (salvo `html`/`body`, que lo pasan al viewport) da `clip`. Las cajas
 *   de los hijos ya vienen desplazadas por el scroll interno; los descendientes que quedan enteros fuera de la
 *   caja de relleno (`clientRects`) acumulada se descartan y cuentan en `counts.invalid`. Un elemento fuera que no
 *   recorta no se lleva a sus descendientes: si la unión de cajas de su subárbol (o un `fixed`/elemento de la capa superior dentro)
 *   puede verse, él se descarta y sus descendientes suben a su padre con `abs` (fuera de su flujo) y se comprueban
 *   uno a uno contra el recorte heredado. Si ese intermedio tiene efectos de grupo que Jav representa (`opacity` < 1,
 *   `filter` con `blur`), no se descarta del todo: queda como envoltorio `group` (su caja real, sin pintura propia,
 *   con esos efectos; también si está oculto, porque un hijo `visibility: visible` los hereda) y los descendientes
 *   rescatados van dentro, con `abs`; sin rescatados, el envoltorio desaparece. Las uniones se calculan solo para esos
 *   subárboles y una vez por nodo.
 * - **Topes**. `maxVisited` elementos con layout (los transparentes no cuentan), `maxDepth` niveles y corte por
 *   alto (`maxPageHeight`). Al llegar a un tope se dejan de abrir nodos, pero los ya abiertos se cierran bien.
 * - **Geometría** con `snapshotGeometry`: `rot` absoluto y caja sin girar, o `transformed`.
 * - **Región** (`crop`, spec 066 · F2-T4, captura en vivo de «Lo visible»). Un rectángulo en coordenadas de documento:
 *   la raíz pasa a tener su tamaño y las cajas en flujo salen relativas a su esquina (`dx`/`dy` = −esquina), así que el
 *   scroll previo de la página no cambia el resultado. Los fijos de viewport (y la capa superior) se colocan respecto
 *   al recorte como si fuera el viewport (sus cajas ya van «como con scroll 0»). Todos los sistemas de coordenadas
 *   ven la región como `{0, 0, w, h}`: es el recorte inicial de todos los contextos, también el de los fijos. Un
 *   subárbol entero fuera de ella se descarta **sin contar** en `maxVisited` ni en `invalid` (una página desplazada
 *   con miles de elementos por encima no agota el tope) y el corte por alto se mide desde su borde superior.
 *
 * Recorrido con pila explícita (una página profunda no desborda nada) y lineal en nodos + layouts.
 */
import { WEB_LIMITS, type WebBox, type WebStyle } from "../webTree.ts";
import { projectPage, type PageProjection } from "./pageProjection.ts";
import { elementGeometry, type GeometryFrame, ROOT_FRAME } from "./snapshotGeometry.ts";
import { createWebImageList, webClipsOverflow, webConcealment, webFilterEffect, webInsetClip, webStyleOf } from "./snapshotStyle.ts";
import {
  SNAPSHOT_KEPT_PSEUDO,
  SNAPSHOT_LIMITS,
  SNAPSHOT_NODE_TYPE,
  type SnapshotDocument,
  SnapshotError,
  type SnapshotHelperPlan,
  type SnapshotRect,
  type SnapshotView,
  snapshotStyle,
} from "./snapshotTypes.ts";

// ─── API ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type ComposedKind = "element" | "text" | "pseudo" | "backdrop";
/** Hojas en las que no se desciende (mismas familias que v1). */
export type ComposedLeaf = "image" | "svg" | "field" | "placeholder";

export interface ComposedNode {
  readonly kind: ComposedKind;
  /** Índice en `doc.nodes`. En `backdrop`, el de su elemento de la capa superior. */
  readonly node: number;
  /**
   * Primer layout del nodo (los siguientes: `tree.nextLayout`). `-1` = caja sintética sin estilo propio (raíz sin
   * layout, envoltorio de un selector con varios nodos, `backdrop`).
   */
  readonly layout: number;
  /** `[a-z0-9-]` ≤ 16 (si no, `"div"`); pseudo: `before`/`after`/`marker`; texto: `#text`; `backdrop`. */
  readonly tag: string;
  /** px de página (fijos y capa superior: como con scroll 0). Con `rot`, caja SIN girar centrada. */
  box: WebBox;
  /** Giro absoluto en grados, (−180, 180], |rot| ≥ 0,01. */
  rot?: number;
  flipX?: true;
  /** Escala, sesgo, 3D o giro no reconstruible: `box` es el AABB (aviso de siempre). */
  transformed?: true;
  /** Fuera del flujo del padre: absoluto/fijo hijo de un flex, o subido a la raíz (capa superior, portal). */
  abs?: true;
  /** `overflow` ≠ `visible`: recorta a sus hijos (que ya vienen en sus coordenadas). */
  clips?: true;
  expanded?: true;
  /** Región opaca: su contenido puede quedar oculto por una máscara del origen. */
  concealed?: "mask" | "filtered";
  privacyEmpty?: true;
  insetClip?: WebStyle["insetClip"];
  clipLoss?: true;
  filterLoss?: true;
  /** Límite del contexto de pintura de Chromium. */
  stacking?: true;
  /** `visibility: hidden|collapse`: no pinta, pero tiene hijos visibles. */
  hidden?: true;
  /**
   * Intermedio fuera del recorte que solo conserva sus efectos de grupo (`opacity`, `blur`) para los descendientes
   * rescatados: sin pintura propia ni auto layout, hijos con `abs`.
   */
  group?: true;
  leaf?: ComposedLeaf;
  /** `fixed`: portal de viewport subido a la raíz; `top`: capa superior (y su `backdrop`). */
  layer?: "fixed" | "top";
  /**
   * Desplazamiento aplicado a las cajas de este nodo (−scroll de la página en fijos y capa superior; −esquina de la
   * región en el resto si hay `crop`).
   * Quien lea `textBoxes` de este nodo tiene que sumarlo también.
   */
  dx?: number;
  dy?: number;
  /** `paintOrder` del layout (0 si no vino). */
  readonly paint: number;
  /** Clave con la que se ordenó entre sus hermanos (ver cabecera). */
  paintKey: number;
  children: ComposedNode[];
}

export interface ComposeOptions {
  /** Viewport de la captura (px CSS): ancho de la página y caja de los `backdrop`. */
  readonly viewport: { readonly w: number; readonly h: number };
  /** `backendNodeId` del elemento del selector (D4 `selectorBackendId`); sin él, la página entera desde `body`. */
  readonly selectorBackendId?: number;
  readonly maxPageHeight?: number;
  readonly maxVisited?: number;
  readonly maxDepth?: number;
  readonly maxSvgTargets?: number;
  readonly maxTopLayerTargets?: number;
  /**
   * `backendNodeId` de la capa superior real (`:modal`/`:popover-open`, del ayudante). Sin ella se usa la heurística de
   * `position: fixed`; con ella también, pero solo dentro de sombras cerradas (ver cabecera).
   */
  readonly topLayer?: ReadonlySet<number>;
  /** Región en coordenadas de documento (px CSS, `w`/`h` > 0). Ver «Región» en la cabecera. */
  readonly crop?: ComposeCrop;
  readonly pageProjection?: PageProjection;
}

/** Recorte de una captura en vivo (F2-T4): px CSS de documento. */
export interface ComposeCrop {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /**
   * Origen del viewport de layout en px CSS de documento (`cssLayoutViewport.pageX/pageY`). Con zoom de pellizco el
   * recorte (viewport visual) no empieza donde el de layout y los fijos, que se colocan respecto a este, se desplazan
   * `layout − recorte`. Sin él, se supone que coinciden.
   */
  readonly layoutX?: number;
  readonly layoutY?: number;
}

export interface ComposeCounts {
  /** Elementos con layout recorridos (contra `maxVisited`). */
  visited: number;
  /** Nodos del árbol compuesto (incluidos texto, pseudo y backdrop). */
  nodes: number;
  /** Descendientes descartados por quedar enteros fuera de un contenedor que recorta. */
  invalid: number;
  /** Pseudo-elementos con layout ignorados (todo lo que no es `marker`/`before`/`after`). */
  pseudo: number;
  /** Nodos con `transformed`. */
  transformed: number;
  cut: { nodes: boolean; depth: boolean; height: boolean };
}

export interface ComposedTree {
  /** Documento principal (`view.documents[0]`): de él salen estilos, textos y `textBoxes`. */
  readonly doc: SnapshotDocument;
  /**
   * Raíz: sin selector, la caja de la página (`body`, con `box` = página como v1); con selector, su elemento (o un
   * envoltorio sintético si da varios nodos). `null` = nada visible (el decodificador decide `empty`).
   */
  readonly root: ComposedNode | null;
  /** `missing`: el `backendNodeId` del selector no está en el snapshot (`root` es `null`). */
  readonly selector: "none" | "ok" | "missing";
  /** `w`: viewport; `measuredH`: alto del contenido; `h`: el mismo cortado a `maxPageHeight`. */
  readonly page: { readonly w: number; readonly h: number; readonly measuredH: number };
  /**
   * Objetivos del ayudante (D4 `plan`): SVG visibles y la capa superior con la que se compuso (`top`), por
   * `backendNodeId`. Si el ayudante enumera otra, el decodificador recompone.
   */
  readonly targets: SnapshotHelperPlan;
  /** Capa superior con la que se compuso este árbol (`backendNodeId`, orden de documento, ≤ `maxTopLayerTargets`). */
  readonly top: readonly number[];
  /**
   * Hay candidatos a capa superior (`<dialog open>`, `[popover]` con layout) que esta composición no subió: el ayudante
   * puede confirmar alguno (un modal `absolute`) y recomponer. Con `root: null`, `planDecode` no declara `empty` aún.
   */
  readonly maybeTop: boolean;
  readonly counts: ComposeCounts;
  /** Siguiente layout del mismo nodo (`-1` = último): `for (let l = layout; l !== -1; l = nextLayout[l])`. */
  readonly nextLayout: Int32Array;
}

// ─── Clasificación (mismas listas que v1) ────────────────────────────────────────────────────────────────────

const SKIP = new Set(["script", "style", "template", "noscript", "head", "meta", "link", "title", "base"]);
const PLACEHOLDER = new Set(["iframe", "frame", "video", "canvas", "embed", "object"]);
const FIELD = new Set(["input", "textarea", "select", "button"]);
const KEPT_PSEUDO: ReadonlySet<string> = new Set(SNAPSHOT_KEPT_PSEUDO);
/** Orden de los pseudo respecto a los hijos: marcador, antes, (hijos = 2), después. */
const PSEUDO_SLOT: Readonly<Record<string, number>> = { marker: 0, before: 1, after: 3 };

const TAG_RE = /^[a-z0-9-]{1,16}$/;
/** Hueco horizontal entre hijos de un `<button>` a partir del cual son piezas separadas, no una etiqueta. */
const BUTTON_SPLIT_GAP = 24;
/** `filter` con desenfoque: el único efecto de `filter` que Jav representa (`WebStyle.blur`). */
const BLUR_RE = /\bblur\(/;
const NON_SPACE = /\S/;

function leafOf(tag: string): ComposedLeaf | null {
  if (tag === "img") return "image";
  if (tag === "svg") return "svg";
  if (FIELD.has(tag)) return "field";
  if (PLACEHOLDER.has(tag)) return "placeholder";
  return null;
}

// ─── Utilidades de rectángulos ───────────────────────────────────────────────────────────────────────────────

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface InsetClip {
  box: Rect;
  radii: NonNullable<WebStyle["insetClip"]>;
  parent?: InsetClip;
  owner?: ComposedNode;
}

/** La elipse de cada esquina define una región convexa. Basta comprobar las esquinas de la caja candidata. */
function insideInset(r: Rect, clip: InsetClip, mode: "contains" | "intersects" = "contains"): boolean {
  const { box, radii: [tl, tr, br, bl] } = clip;
  if (mode === "intersects") {
    r = intersect(box, r);
    if (r.w <= 0 || r.h <= 0) return false;
  }
  const x = r.x - box.x, y = r.y - box.y;
  const right = box.w - x - r.w, bottom = box.h - y - r.h;
  if (Math.min(x, y, right, bottom) < 0) return false;
  const scale = Math.min(1, box.w / (tl + tr), box.w / (br + bl), box.h / (tl + bl), box.h / (tr + br));
  const corner = (a: number, b: number, rad: number) => {
    const radius = rad * scale;
    if (!radius) return true;
    // Para exigir contención probamos el punto más lejano al centro del arco; para solape, el más cercano.
    const dx = mode === "intersects" ? a + r.w : a;
    const dy = mode === "intersects" ? b + r.h : b;
    const distance = Math.hypot(Math.max(0, radius - dx), Math.max(0, radius - dy));
    return mode === "intersects" ? distance < radius : distance <= radius;
  };
  return corner(x, y, tl) && corner(right, y, tr) && corner(right, bottom, br) && corner(x, bottom, bl);
}

function visibleInInset(r: Rect, ctx: Ctx, kind: "box" | "leaf" | "text" | "image"): boolean {
  for (let clip = ctx.inset; clip; clip = clip.parent) {
    if (kind === "box" && clip.owner || insideInset(r, clip, kind === "image" && clip.owner ? "intersects" : "contains")) continue;
    if (kind === "text" && clip.owner) {
      // Chromium mide la caja de línea, que puede tocar las esquinas aunque haya tinta visible. Conservamos
      // solo líneas dentro de la caja de borde que cruzan de extremo a extremo una franja visible; Jav aplica el recorte.
      if (insideInset(r, { ...clip, radii: [0, 0, 0, 0] }) && insideInset({ ...r, y: r.y + r.h / 2, h: 0 }, clip)) continue;
    }
    if (clip.owner) clip.owner.clipLoss = true;
    return false;
  }
  return true;
}

const outside = (r: Rect, clip: Rect): boolean => r.x + r.w <= clip.x || r.x >= clip.x + clip.w || r.y + r.h <= clip.y || r.y >= clip.y + clip.h;

function intersect(a: Rect | null, b: Rect): Rect {
  if (!a) return b;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}

const r2 = (n: number): number => Math.round(n * 100) / 100 || 0;

// ─── Recorrido ───────────────────────────────────────────────────────────────────────────────────────────────

/** Contexto heredado por los hijos de un elemento. */
interface Ctx {
  readonly out: ComposedNode[];
  readonly depth: number;
  readonly dx: number;
  readonly dy: number;
  readonly bound: Rect | null;
  readonly inset?: InsetClip;
  readonly geo: GeometryFrame;
  readonly flexParent: boolean;
  /** Dentro de un subárbol ya subido a la raíz: un `fixed` anidado no vuelve a subir. */
  readonly inHoist: boolean;
  /** Algún ancestro con `transform`/`filter`: un `fixed` debajo es relativo a él, no al viewport. */
  readonly fixedCB: boolean;
  /** Los nodos que caen en `out` vienen de un intermedio descartado: fuera del flujo de ese padre (`abs`). */
  readonly lifted: boolean;
  /** Debajo de un ancestro podado: solo se buscan elementos de la capa superior (`holdsTop`); el resto no sale. */
  readonly onlyTop: boolean;
}

type Item =
  | { readonly exit: false; readonly i: number; readonly ctx: Ctx }
  | {
      readonly exit: true;
      readonly node: ComposedNode;
      /** Contexto del padre: dónde se coloca al cerrarse. */
      readonly ctx: Ctx;
      /** Aporte propio a la clave de pintura (`-Infinity` si no está posicionado). */
      readonly own: number;
      readonly flex?: boolean;
      readonly hoist: boolean;
      readonly top: boolean;
      readonly backdrop: ComposedNode | null;
      readonly projectedClip?: Rect;
    };

interface HoistGroup {
  readonly top: boolean;
  readonly paint: number;
  readonly nodes: ComposedNode[];
}

/**
 * Construye el árbol compuesto del documento principal. Sin raíz, o con un `body` en blanco, da `root: null`; solo
 * lanza `SnapshotError` `contract` si la vista no trae documento principal (`readSnapshot` nunca la da así). Coste
 * lineal en nodos + layouts del documento.
 */
export function composeTree(view: SnapshotView, opts: ComposeOptions): ComposedTree {
  const maxPageHeight = opts.maxPageHeight ?? WEB_LIMITS.maxPageHeight;
  const maxVisited = opts.maxVisited ?? SNAPSHOT_LIMITS.maxVisited;
  const maxDepth = opts.maxDepth ?? WEB_LIMITS.maxDepth;
  const maxSvg = opts.maxSvgTargets ?? SNAPSHOT_LIMITS.maxSvgTargets;
  const maxTop = opts.maxTopLayerTargets ?? SNAPSHOT_LIMITS.maxTopLayerTargets;
  const counts: ComposeCounts = { visited: 0, nodes: 0, invalid: 0, pseudo: 0, transformed: 0, cut: { nodes: false, depth: false, height: false } };
  const svgTargets: number[] = [];
  const topTargets: number[] = [];

  // `readSnapshot` ya exige el documento principal; una vista hecha a mano sin él no cumple el contrato.
  const doc = view.documents[0];
  if (!doc) throw new SnapshotError("contract", "componer: el snapshot no tiene documento principal");
  const mainDoc: SnapshotDocument = doc;
  const { nodes, layout } = doc;
  const n = nodes.count;

  // Hijos en orden (el snapshot es orden previo: parent[i] < i) y cadena de layouts por nodo. O(n + layouts).
  const firstChild = new Int32Array(n).fill(-1);
  const nextSibling = new Int32Array(n).fill(-1);
  const lastChild = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const p = nodes.parent[i];
    if (p < 0) continue;
    if (firstChild[p] === -1) firstChild[p] = i;
    else nextSibling[lastChild[p]] = i;
    lastChild[p] = i;
  }
  const nextLayout = new Int32Array(layout.count).fill(-1);
  const lastLayout = new Int32Array(n).fill(-1);
  for (let l = 0; l < layout.count; l++) {
    const nd = layout.node[l];
    if (lastLayout[nd] !== -1) nextLayout[lastLayout[nd]] = l;
    lastLayout[nd] = l;
  }

  const lower = (i: number): string => nodes.name[i].toLowerCase();
  const isFragment = (i: number): boolean => nodes.type[i] === SNAPSHOT_NODE_TYPE.fragment;
  // Un `<button>` se compone como contenedor (no como hoja de una etiqueta centrada) cuando dentro lleva un icono
  // (`svg`/`img`) o una caja pintada (pista de un interruptor, chip) hasta 6 niveles —los botones envuelven el icono en
  // varios spans— o hijos separados (> 24 px: etiqueta a la izquierda y recuento a la derecha). Texto con tramos juntos
  // y sin pintura (`Elige ▾`) sigue siendo campo de una etiqueta. v1 aplica la misma regla (`extract.ts · richButton`).
  const painted = (l: number): boolean => {
    const bg = style(l, "background-color");
    return (bg !== "" && bg !== "transparent" && !/^rgba\([^)]*,\s*0\)$/.test(bg)) || (style(l, "background-image") || "none") !== "none";
  };
  const richButton = (i: number, depth: number): boolean => {
    let prevRight = Number.NaN;
    for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
      if (nodes.type[c] !== SNAPSHOT_NODE_TYPE.element) continue;
      const kid = lower(c);
      if (kid === "svg" || kid === "img") return true;
      const l = layout.firstOfNode[c];
      if (l >= 0) {
        if (painted(l)) return true;
        const b = layout.bounds[l];
        if (b.w > 0 && b.x - prevRight > BUTTON_SPLIT_GAP) return true;
        if (b.w > 0) prevRight = b.x + b.w;
      }
      if (depth < 6 && richButton(c, depth + 1)) return true;
    }
    return false;
  };
  const leafAt = (tag: string, i: number): ComposedLeaf | null => (tag === "button" && richButton(i, 1) ? null : leafOf(tag));
  const style = (l: number, p: Parameters<typeof snapshotStyle>[2]): string => snapshotStyle(layout, l, p);

  /** ¿Algún layout del nodo tiene texto visible? (pseudo con `content`, nodos de texto). */
  function hasText(i: number): boolean {
    for (let l = layout.firstOfNode[i]; l !== -1; l = nextLayout[l]) if (NON_SPACE.test(layout.text[l])) return true;
    return false;
  }

  // Asignación de slots (solo en la forma con fragmento): slot → nodos ligeros asignados.
  const assigned = new Map<number, number[]>();

  function assignSlots(fragment: number, light: readonly number[]): void {
    const byName = new Map<string, number>();
    const stack: number[] = [];
    for (let c = lastChild[fragment]; c !== -1; c = prevOf(c)) stack.push(c);
    while (stack.length > 0) {
      const i = stack.pop() as number;
      // Un fragmento anidado es otro árbol de sombra: sus slots son suyos.
      if (isFragment(i)) continue;
      if (nodes.type[i] === SNAPSHOT_NODE_TYPE.element && lower(i) === "slot") {
        const name = nodes.attrs[i].name ?? "";
        if (!byName.has(name)) byName.set(name, i);
      }
      const kids: number[] = [];
      for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) kids.push(c);
      for (let k = kids.length - 1; k >= 0; k--) stack.push(kids[k]);
    }
    for (const c of light) {
      const t = nodes.type[c];
      if (t !== SNAPSHOT_NODE_TYPE.element && t !== SNAPSHOT_NODE_TYPE.text) continue;
      const key = t === SNAPSHOT_NODE_TYPE.element ? (nodes.attrs[c].slot ?? "") : "";
      const slot = byName.get(key);
      if (slot === undefined) continue; // Sin slot que lo reciba: no se pinta.
      const list = assigned.get(slot);
      if (list) list.push(c);
      else assigned.set(slot, [c]);
    }
  }

  // Hermano anterior bajo demanda (solo lo usa `assignSlots`, sobre fragmentos): se calcula una vez.
  let prevSibling: Int32Array | null = null;
  function prevOf(i: number): number {
    if (!prevSibling) {
      prevSibling = new Int32Array(n).fill(-1);
      for (let k = 0; k < n; k++) if (nextSibling[k] !== -1) prevSibling[nextSibling[k]] = k;
    }
    return prevSibling[i];
  }

  /** Hijos compuestos de un elemento, con los pseudo en su sitio. */
  function childrenOf(i: number): number[] {
    const light: number[] = [];
    const pseudo: number[] = [];
    let fragment = -1;
    for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
      if (isFragment(c)) {
        // Un fragmento `user-agent` se ignora: el anfitrión muestra su contenido ligero (`light`).
        if (fragment === -1 && nodes.shadowRootType.get(c) !== "user-agent") fragment = c;
        continue;
      }
      if (nodes.pseudoType.has(c)) pseudo.push(c);
      else light.push(c);
    }
    let main: number[];
    const slotted = assigned.get(i);
    if (slotted) main = slotted;
    else if (fragment !== -1) {
      assignSlots(fragment, light);
      main = [];
      for (let c = firstChild[fragment]; c !== -1; c = nextSibling[c]) main.push(c);
    } else main = light;
    if (pseudo.length === 0) return main;
    const rank = (p: number): number => PSEUDO_SLOT[nodes.pseudoType.get(p) ?? ""] ?? 3;
    const before: number[] = [];
    const after: number[] = [];
    for (const p of pseudo) (rank(p) < 2 ? before : after).push(p);
    before.sort((a, b) => rank(a) - rank(b));
    return before.concat(main, after);
  }

  // Raíz.
  let rootIndex = -1;
  let selector: ComposedTree["selector"] = "none";
  if (opts.selectorBackendId !== undefined) {
    for (let i = 0; i < n; i++) if (nodes.backendId[i] === opts.selectorBackendId && nodes.type[i] === SNAPSHOT_NODE_TYPE.element) {
      rootIndex = i;
      break;
    }
    selector = rootIndex === -1 ? "missing" : "ok";
  }
  let htmlIndex = -1;
  let bodyIndex = -1;
  for (let i = 0; i < n && (htmlIndex === -1 || bodyIndex === -1); i++) {
    if (nodes.type[i] !== SNAPSHOT_NODE_TYPE.element) continue;
    const nm = lower(i);
    if (nm === "html" && htmlIndex === -1) htmlIndex = i;
    else if (nm === "body" && bodyIndex === -1 && htmlIndex !== -1 && nodes.parent[i] === htmlIndex) bodyIndex = i;
  }
  if (opts.selectorBackendId === undefined) rootIndex = bodyIndex !== -1 ? bodyIndex : htmlIndex;

  // Solo la geometría SVG elegida es hoja por sí sola. Un <a> HTML o un hijo de foreignObject sigue siendo HTML.
  let svgFragment = false;
  if (opts.selectorBackendId !== undefined && rootIndex >= 0 && /^(g|a|use|image|path|rect|circle|ellipse|line|polyline|polygon)$/.test(lower(rootIndex))) {
    for (let i = nodes.parent[rootIndex]; i >= 0; i = nodes.parent[i]) {
      if (lower(i) === "foreignobject") break;
      if (lower(i) === "svg") { svgFragment = true; break; }
    }
  }

  // Región: en todos los marcos de coordenadas (flujo relativo a su esquina, fijos relativos al viewport) es
  // `{0, 0, w, h}`. Sin región, nada cambia (`cx`/`cy` = 0, sin recorte inicial).
  const projection = opts.pageProjection ? projectPage(doc, opts.pageProjection) : null;
  if (projection && !projection.found) throw new SnapshotError("contract", "la geometría de página cambió antes del snapshot");
  const crop = opts.crop;
  const clip = crop && crop.w > 0 && crop.h > 0 ? crop : null;
  const cx = clip ? clip.x : 0;
  const cy = clip ? clip.y : 0;
  // Fijos de viewport en el recorte: respecto al viewport de layout, desplazado del visual con zoom de pellizco.
  const lx = clip && clip.layoutX !== undefined ? clip.layoutX - cx : 0;
  const ly = clip && clip.layoutY !== undefined ? clip.layoutY - cy : 0;
  const region: Rect | null = clip ? { x: 0, y: 0, w: clip.w, h: clip.h } : null;

  const heightOf = (i: number): number => (i >= 0 && layout.firstOfNode[i] >= 0 ? layout.bounds[layout.firstOfNode[i]].h : 0);
  const measuredH = clip ? Math.round(clip.h) : Math.round(projection?.extent ?? Math.max(doc.content.h, heightOf(htmlIndex), heightOf(bodyIndex)));
  const pageW = clip ? clip.w : opts.viewport.w > 0 ? opts.viewport.w : doc.content.w;
  const page = { w: r2(pageW), h: r2(Math.min(measuredH, maxPageHeight)), measuredH };
  const captureHeight = projection ? page.h : maxPageHeight;
  if (measuredH > maxPageHeight) counts.cut.height = true;

  // Capa superior, decidida antes de recorrer (ver cabecera): `isTopNode[i]` y sus ancestros en `holdsTop`. O(n) + tope
  // × profundidad.
  const isTopNode = new Uint8Array(n);
  const holdsTop = new Uint8Array(n);
  /** ¿Dentro de una sombra cerrada? (El ayudante no la ve: ahí manda la heurística.) */
  const inClosedShadow = (i: number): boolean => {
    for (let j = i; j >= 0; j = nodes.parent[j]) {
      const t = nodes.shadowRootType.get(j);
      if (t !== undefined) return t === "closed";
    }
    return false;
  };
  /** Candidatos a capa superior (cualquier `position`): sus SVG van al plan aunque esta composición los pode. */
  const candidates: number[] = [];
  for (let i = 0; i < n; i++) {
    if (nodes.type[i] !== SNAPSHOT_NODE_TYPE.element || nodes.pseudoType.has(i) || layout.firstOfNode[i] < 0) continue;
    const a = nodes.attrs[i];
    const candidate = (a.open !== undefined && lower(i) === "dialog") || a.popover !== undefined;
    if (candidate && candidates.length < maxTop) candidates.push(i);
    if (topTargets.length >= maxTop) continue;
    const heuristic = candidate && style(layout.firstOfNode[i], "position") === "fixed";
    const top = opts.topLayer ? opts.topLayer.has(nodes.backendId[i]) || (heuristic && inClosedShadow(i)) : heuristic;
    if (!top) continue;
    isTopNode[i] = 1;
    topTargets.push(nodes.backendId[i]);
    for (let j = nodes.parent[i]; j >= 0 && !holdsTop[j]; j = nodes.parent[j]) holdsTop[j] = 1;
  }

  const finish = (root: ComposedNode | null): ComposedTree => {
    addCandidateSvgs();
    const maybeTop = candidates.some((i) => !isTopNode[i]);
    return { doc, root, selector, page, targets: { svg: svgTargets, topLayer: topTargets }, top: topTargets, maybeTop, counts, nextLayout };
  };

  /**
   * SVG dentro de candidatos a capa superior, aunque esta composición los pode (ancestro con `opacity: 0`, fuera de un
   * recorte o del corte por alto): si el ayudante confirma el candidato y se recompone, el icono ya viene serializado.
   * Después de los del árbol y con el mismo tope. Lineal: los tramos anidados se saltan.
   */
  function addCandidateSvgs(): void {
    if (candidates.length === 0 || svgTargets.length >= maxSvg) return;
    const seen = new Set(svgTargets);
    let end = -1;
    for (const c of candidates) {
      if (c < end) continue;
      end = subtreeEnd(c);
      for (let k = c + 1; k < end && svgTargets.length < maxSvg; k++) {
        if (nodes.type[k] !== SNAPSHOT_NODE_TYPE.element || nodes.pseudoType.has(k) || lower(k) !== "svg") continue;
        const l = layout.firstOfNode[k];
        const id = nodes.backendId[k];
        if (l < 0 || layout.bounds[l].w <= 0 || layout.bounds[l].h <= 0 || seen.has(id)) continue;
        seen.add(id);
        svgTargets.push(id);
      }
    }
  }
  if (rootIndex === -1) return finish(null);

  const sx = doc.scroll.x;
  const sy = doc.scroll.y;
  const paintOf = (l: number): number => (layout.paintOrder && l >= 0 ? layout.paintOrder[l] : 0);
  const rootList: ComposedNode[] = [];
  const hoisted: HoistGroup[] = [];
  const stack: Item[] = [];
  let stopped = false;
  let omittedHidden = false;

  const isUntransformedBox = (l: number) => {
    const transform = style(l, "transform");
    const display = style(l, "display");
    const b = layout.bounds[l]!;
    const offset = layout.offsetRects?.[l];
    return (!transform || transform === "none") && display !== "inline" && b.w > 0 && b.h > 0 &&
      (!offset || Math.abs(offset.w - b.w) <= 1 && Math.abs(offset.h - b.h) <= 1);
  };
  const isTiny = (b: Rect) => b.w <= 1 && b.h <= 1;

  // La selección que ya no incluye el recorte solo es editable si su caja está entera dentro de él.
  let inheritedMask: ComposedNode["concealed"];
  let inheritedHidden = false;
  let inheritedFilter = false;
  let inset: InsetClip | undefined;
  const rootLayout = layout.firstOfNode[rootIndex]!;
  if (!isTopNode[rootIndex]) {
    for (let i = nodes.parent[rootIndex]; i >= 0; i = nodes.parent[i]) {
      const l = layout.firstOfNode[i]!;
      if (l < 0 || style(l, "display") === "contents") continue;
      const box = layout.bounds[l]!;
      const radii = opts.selectorBackendId !== undefined && isUntransformedBox(l) ? webInsetClip(doc, l) : undefined;
      const concealment = webConcealment(doc, l, radii);
      if (parseFloat(style(l, "opacity")) === 0 || concealment === "hidden" || isTiny(box) && (concealment === "mask" || webClipsOverflow(doc, l))) {
        inheritedHidden = true;
        break;
      }
      inheritedMask ??= concealment;
      if (radii) {
        const clip = { box, radii, parent: inset };
        if (rootLayout < 0 || !insideInset(layout.bounds[rootLayout]!, clip)) inheritedMask ??= "mask";
        inset = { ...clip, box: { ...box, x: box.x - cx, y: box.y - cy } };
      }
      const filter = style(l, "filter");
      if (webFilterEffect(filter) === "filter" || BLUR_RE.test(filter)) inheritedFilter = true;
      if (isTopNode[i]) break;
    }
  }

  const base: Ctx = { out: rootList, depth: 0, dx: cx ? -cx : 0, dy: cy ? -cy : 0, bound: region, inset, geo: ROOT_FRAME, flexParent: false, inHoist: false, fixedCB: false, lifted: false, onlyTop: false };
  stack.push({ exit: false, i: rootIndex, ctx: base });

  // Unión de cajas del subárbol del DOM de un nodo y si dentro hay algo que escapa a los recortes de sus ancestros
  // (`fixed` o elemento de la capa superior). Solo se calcula para el subárbol de un elemento fuera de un recorte
  // que no recorta (en orden previo es un tramo contiguo `[i, fin)`), y una sola vez por nodo: lineal en total. En la
  // forma plana de Chrome el contenido asignado ya cuelga de su `<slot>`.
  let ext: Float64Array | null = null;
  let escapes: Uint8Array | null = null;
  let done: Uint8Array | null = null;
  function subtreeEnd(i: number): number {
    for (let j = i; j >= 0; j = nodes.parent[j]) if (nextSibling[j] !== -1) return nextSibling[j];
    return n;
  }
  function subtreeVisible(i: number, dx: number, dy: number, clip: Rect): boolean {
    if (!ext || !escapes || !done) {
      ext = new Float64Array(n * 4);
      escapes = new Uint8Array(n);
      done = new Uint8Array(n);
    }
    const e = ext, esc = escapes;
    if (!done[i]) {
      const end = subtreeEnd(i);
      for (let k = end - 1; k >= i; k--) {
        const o = k * 4;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const first = layout.firstOfNode[k];
        for (let l = first; l !== -1; l = nextLayout[l]) {
          const b = layout.bounds[l];
          if (b.w <= 0 && b.h <= 0) continue;
          if (b.x < x0) x0 = b.x;
          if (b.y < y0) y0 = b.y;
          if (b.x + b.w > x1) x1 = b.x + b.w;
          if (b.y + b.h > y1) y1 = b.y + b.h;
        }
        let out = 0;
        if (isTopNode[k] || (first >= 0 && nodes.type[k] === SNAPSHOT_NODE_TYPE.element && style(first, "position") === "fixed")) out = 1;
        // Los hijos (índices mayores) ya se plegaron sobre `k`: se unen a lo propio.
        if (done[k] === 2) {
          if (e[o] < x0) x0 = e[o];
          if (e[o + 1] < y0) y0 = e[o + 1];
          if (e[o + 2] > x1) x1 = e[o + 2];
          if (e[o + 3] > y1) y1 = e[o + 3];
          out |= esc[k];
        }
        e[o] = x0;
        e[o + 1] = y0;
        e[o + 2] = x1;
        e[o + 3] = y1;
        esc[k] = out;
        done[k] = 1;
        const p = nodes.parent[k];
        if (k > i && p >= i) {
          // Plegado en el padre (marcado 2 = «tiene aportes de hijos pendientes de unir a lo propio»).
          const q = p * 4;
          if (done[p] !== 2) {
            e[q] = x0;
            e[q + 1] = y0;
            e[q + 2] = x1;
            e[q + 3] = y1;
            esc[p] = out;
            done[p] = 2;
          } else {
            if (x0 < e[q]) e[q] = x0;
            if (y0 < e[q + 1]) e[q + 1] = y0;
            if (x1 > e[q + 2]) e[q + 2] = x1;
            if (y1 > e[q + 3]) e[q + 3] = y1;
            esc[p] |= out;
          }
        }
      }
    }
    if (esc[i]) return true;
    const o = i * 4;
    if (!(e[o + 2] > e[o]) && !(e[o + 3] > e[o + 1])) return false;
    return !outside({ x: e[o] + dx, y: e[o + 1] + dy, w: e[o + 2] - e[o], h: e[o + 3] - e[o + 1] }, clip);
  }

  function pushChildren(i: number, ctx: Ctx): void {
    const kids = childrenOf(i);
    for (let k = kids.length - 1; k >= 0; k--) stack.push({ exit: false, i: kids[k], ctx });
  }

  function emit(node: ComposedNode, out: ComposedNode[]): void {
    counts.nodes++;
    if (node.transformed) counts.transformed++;
    out.push(node);
  }

  function enterText(i: number, ctx: Ctx): void {
    if (ctx.onlyTop) return;
    const first = layout.firstOfNode[i];
    if (first < 0 || nodes.shadowRootType.get(i) === "user-agent") return;
    if (!hasText(i)) return;
    const vis = style(first, "visibility");
    if (vis === "hidden" || vis === "collapse") return;
    // Unión de sus layouts (un `::first-letter` parte el texto en varios).
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let l = first; l !== -1; l = nextLayout[l]) {
      const b = layout.bounds[l];
      if (b.w <= 0 && b.h <= 0) continue;
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w);
      y1 = Math.max(y1, b.y + b.h);
    }
    if (!Number.isFinite(x0) || x1 - x0 <= 0 || y1 - y0 <= 0) return;
    const r: Rect = { x: x0 + ctx.dx, y: y0 + ctx.dy, w: x1 - x0, h: y1 - y0 };
    if (!visibleInInset(r, ctx, "text")) return;
    // Fuera de la región: no es un descarte por recorte de la página, no cuenta.
    if (region && outside(r, region)) return;
    if (ctx.bound && outside(r, ctx.bound)) {
      counts.invalid++;
      return;
    }
    if (r.y >= captureHeight) {
      if (r.y >= maxPageHeight) counts.cut.height = true;
      return;
    }
    const g = elementGeometry(r, "", null, ctx.geo);
    const node: ComposedNode = { kind: "text", node: i, layout: first, tag: "#text", box: g.box, paint: paintOf(first), paintKey: 0, children: [] };
    if (g.rot) node.rot = g.rot;
    if (g.flipX) node.flipX = true;
    if (g.transformed) node.transformed = true;
    if (ctx.dx || ctx.dy) {
      node.dx = ctx.dx;
      node.dy = ctx.dy;
    }
    if (ctx.lifted) node.abs = true;
    emit(node, ctx.out);
  }

  function enterElement(i: number, ctx: Ctx): void {
    const pseudo = nodes.pseudoType.get(i);
    const first = layout.firstOfNode[i];
    if (ctx.onlyTop && !isTopNode[i]) {
      // Bajo un ancestro podado: solo el camino hacia la capa superior, sin contar ni pintar nada.
      if (holdsTop[i]) pushChildren(i, ctx);
      return;
    }
    if (pseudo !== undefined && !KEPT_PSEUDO.has(pseudo)) {
      if (first >= 0) counts.pseudo++;
      return;
    }
    const name = pseudo ?? lower(i);
    if (pseudo === undefined && SKIP.has(name)) return;
    // Elementos internos del agente de usuario (forma plana) y sin layout: transparentes.
    if (pseudo === undefined && (first < 0 || nodes.shadowRootType.get(i) === "user-agent")) {
      pushChildren(i, ctx);
      return;
    }
    if (first < 0) return;
    const display = style(first, "display");
    if (display === "none") return;
    if (display === "contents") {
      pushChildren(i, ctx);
      return;
    }
    const isTop = isTopNode[i] === 1;
    const position = style(first, "position");
    const isRoot = i === rootIndex;
    const viewportFixed = isTop || (position === "fixed" && !ctx.fixedCB && !ctx.inHoist && !ctx.inset);
    const hoist = !isRoot && (isTop || (viewportFixed && !ctx.inHoist));
    // Un fijo de viewport (también la raíz del selector) se coloca como con scroll 0; un `absolute` de la capa superior,
    // en coordenadas de documento (bloque contenedor inicial, relativas a la región si la hay). Ninguno hereda recorte
    // ni giro de sus ancestros DOM; la región sí los recorta.
    const shift = position === "fixed" || !isTop;
    const fdx = shift ? lx - sx : cx ? -cx : 0;
    const fdy = shift ? ly - sy : cy ? -cy : 0;
    const displacement = projection?.offset(i);
    const from: Ctx = viewportFixed
      ? { out: ctx.out, depth: hoist ? 1 : ctx.depth, dx: fdx, dy: fdy, bound: region, geo: ROOT_FRAME, flexParent: false, inHoist: true, fixedCB: false, lifted: false, onlyTop: false }
      : displacement && (displacement.dx || displacement.dy)
        ? { ...ctx, dx: ctx.dx + displacement.dx, dy: ctx.dy + displacement.dy }
        : ctx;
    const b = layout.bounds[first];
    const growth = projection?.grow(i) ?? 0;
    const r: Rect = { x: b.x + from.dx, y: b.y + from.dy, w: b.w, h: b.h + growth };
    const leaf = isRoot && svgFragment ? "svg" : pseudo === undefined ? leafAt(name, i) : null;
    const canKeepInset = !growth && projection?.ownerIndex !== i && (!isRoot || opts.selectorBackendId !== undefined) &&
      from.geo.rigid && !from.geo.rot && !from.geo.flipX &&
      isUntransformedBox(first) && (leaf === null || leaf === "image") && !svgFragment;
    const localInset = canKeepInset ? webInsetClip(doc, first) : undefined;
    const ownConcealment = webConcealment(doc, first, localInset);
    // Subárbol entero fuera de la región: se descarta antes de contar (ni `maxVisited` ni `invalid`).
    if (region && outside(r, region) && (pseudo !== undefined || leaf || localInset || webClipsOverflow(doc, first) || !subtreeVisible(i, from.dx, from.dy, region))) {
      if (holdsTop[i]) pushChildren(i, { ...ctx, onlyTop: true });
      return;
    }
    if (counts.visited >= maxVisited) {
      counts.cut.nodes = true;
      stopped = true;
      return;
    }
    counts.visited++;
    const opacity = parseFloat(style(first, "opacity"));
    // Oculto a la vista (`sr-only`: caja ≤ 1×1 px que recorta): su texto solo existe para lectores de pantalla y, sin
    // el recorte de 1 px, aparecería encima de su campo. Se poda igual que con opacidad 0.
    const tinyMask = pseudo === undefined && isTiny(r) && ownConcealment === "mask";
    if (opacity === 0 || ownConcealment === "hidden" || isRoot && inheritedHidden || tinyMask ||
        pseudo === undefined && isTiny(r) && webClipsOverflow(doc, first)) {
      omittedHidden ||= ownConcealment === "hidden" || tinyMask;
      // La capa superior no hereda la opacidad: se sigue buscando por debajo.
      if (holdsTop[i]) pushChildren(i, { ...ctx, onlyTop: true });
      return;
    }
    const insetKind = leaf === "image" ? "image" : leaf !== null || pseudo !== undefined ? "leaf" : "box";
    if (!(isRoot && inheritedMask) && !visibleInInset(r, from, insetKind)) return;

    const depth = from.depth + 1;
    if (depth > maxDepth) {
      counts.cut.depth = true;
      return;
    }

    // Fuera del recorte heredado: se descarta; sus descendientes solo si él recorta o nada de ellos puede verse.
    let drop = false;
    if (from.bound && outside(r, from.bound)) {
      counts.invalid++;
      if (pseudo !== undefined || leaf || localInset || webClipsOverflow(doc, first) || !subtreeVisible(i, from.dx, from.dy, from.bound)) {
        // Su recorte no alcanza a la capa superior que lleve dentro.
        if (holdsTop[i]) pushChildren(i, { ...ctx, onlyTop: true });
        return;
      }
      drop = true;
    }
    if (r.y >= captureHeight) {
      if (r.y >= maxPageHeight) counts.cut.height = true;
      // El corte por alto tampoco alcanza a la capa superior que lleve dentro (se coloca desde el marco de la raíz).
      if (holdsTop[i]) pushChildren(i, { ...ctx, onlyTop: true });
      return;
    }
    const offset = layout.offsetRects?.[first] ?? null;
    const transform = style(first, "transform");
    const g = elementGeometry(r, isRoot && svgFragment ? "none" : transform, offset ? { w: offset.w, h: offset.h + growth } : null, from.geo);
    const vis = style(first, "visibility");
    const hidden = vis === "hidden" || vis === "collapse";
    const tag = pseudo ?? (TAG_RE.test(name) ? name : "div");
    const paint = paintOf(first);
    const node: ComposedNode = { kind: pseudo === undefined ? "element" : "pseudo", node: i, layout: first, tag, box: g.box, paint, paintKey: 0, children: [] };
    if (g.rot) node.rot = g.rot;
    if (g.flipX) node.flipX = true;
    if (g.transformed) node.transformed = true;
    if (hidden) node.hidden = true;
    if (isRoot && inheritedFilter) node.filterLoss = true;
    if (localInset) node.insetClip = localInset;
    if (hoist || ctx.lifted || (ctx.flexParent && (position === "absolute" || position === "fixed"))) node.abs = true;
    if (from.dx || from.dy) {
      node.dx = from.dx;
      node.dy = from.dy;
    }
    if (viewportFixed && (hoist || isRoot)) node.layer = isTop ? "top" : "fixed";

    const positioned = position !== "" && position !== "static";
    const z = parseInt(style(first, "z-index"), 10);
    const stacking = layout.stackingContexts.has(first);
    const own = positioned || stacking ? (z < 0 ? -1 : paint) : -Infinity;
    if (stacking) node.stacking = true;
    const concealed = (isRoot ? inheritedMask : undefined) ?? ownConcealment;
    if (concealed) {
      if (!hidden && r.w > 0 && r.h > 0) {
        node.concealed = concealed;
        node.paintKey = own === -Infinity ? 0 : own;
        place(node, ctx, hoist, isTop, null);
      }
      return;
    }

    // Hojas: como v1, solo si se ven y tienen tamaño (un `<button popover>` abierto también va a la capa superior).
    if (leaf) {
      if (hidden || r.w <= 0 || r.h <= 0) return;
      node.leaf = leaf;
      if (leaf === "svg" && svgTargets.length < maxSvg) svgTargets.push(nodes.backendId[i]);
      node.paintKey = own === -Infinity ? 0 : own;
      place(node, ctx, hoist, isTop, isTop ? backdropOf(i, paint) : null);
      return;
    }

    const filter = style(first, "filter");
    const backdropFilter = style(first, "backdrop-filter");
    const makesFixedCB = (transform !== "" && transform !== "none") || (filter !== "" && filter !== "none") || (backdropFilter !== "" && backdropFilter !== "none");
    const isOwner = projection?.ownerIndex === i;
    if (growth || isOwner) node.expanded = true;
    const flex = !node.expanded && (display === "flex" || display === "inline-flex");
    if (drop) {
      const lifted: Ctx = { out: ctx.out, depth, dx: from.dx, dy: from.dy, bound: from.bound, inset: from.inset, geo: g.frame, flexParent: ctx.flexParent, inHoist: from.inHoist, fixedCB: from.fixedCB || makesFixedCB, lifted: true, onlyTop: false };
      if (opacity < 1 || BLUR_RE.test(filter) || webFilterEffect(filter) === "filter") {
        // Efectos de grupo: queda como envoltorio sin pintura con los rescatados dentro (si no, saldrían opacos). También
        // si él está oculto: un hijo `visibility: visible` hereda igual su opacidad; sin rescatados, el cierre lo quita.
        node.group = true;
        node.abs = true;
        stack.push({ exit: true, node, ctx, own, hoist: false, top: false, backdrop: null });
        pushChildren(i, { ...lifted, out: node.children, flexParent: false });
        return;
      }
      // Intermedio descartado que no recorta: sus hijos van a su padre, fuera del flujo, con el recorte heredado.
      pushChildren(i, lifted);
      return;
    }

    const backdrop = isTop ? backdropOf(i, paint) : null;

    let bound = from.bound;
    let projectedClip: Rect | undefined;
    // Si body posee el scroll, su overflow no se propagó al viewport. Conserva el recorte horizontal.
    if (isOwner || webClipsOverflow(doc, first)) {
      node.clips = true;
      const cr = layout.clientRects?.[first] ?? null;
      // La caja de relleno solo es fiable sin giro (`clientRects` es local); con giro, el AABB (conservador).
      const edge = cr && !g.rot && !g.flipX ? { x: r.x + cr.x, y: r.y + cr.y, w: cr.w, h: cr.h + growth } : r;
      bound = intersect(bound, edge);
      // La carcasa cambia de altura, pero sus bordes todavía recortan pintura que cruza el área ampliada.
      if (growth && !isOwner) projectedClip = edge;
    }
    const inset = localInset ? { box: r, radii: localInset, parent: from.inset, owner: node } : from.inset;
    const childCtx: Ctx = { out: node.children, depth, dx: from.dx, dy: from.dy + (projection?.childShift(i) ?? 0), bound, inset, geo: g.frame, flexParent: flex, inHoist: from.inHoist, fixedCB: from.fixedCB || makesFixedCB, lifted: false, onlyTop: false };
    stack.push({ exit: true, node, ctx, own, flex, hoist, top: isTop, backdrop, projectedClip });
    pushChildren(i, childCtx);
  }

  function backdropOf(i: number, paint: number): ComposedNode {
    const vw = clip ? clip.w : opts.viewport.w;
    const vh = clip ? clip.h : opts.viewport.h;
    return { kind: "backdrop", node: i, layout: -1, tag: "backdrop", box: { x: 0, y: 0, w: r2(vw), h: r2(vh) }, abs: true, layer: "top", paint, paintKey: paint, children: [] };
  }

  function place(node: ComposedNode, ctx: Ctx, hoist: boolean, top: boolean, backdrop: ComposedNode | null): void {
    if (hoist) {
      const group: ComposedNode[] = [];
      if (backdrop) emit(backdrop, group);
      emit(node, group);
      hoisted.push({ top, paint: node.paint, nodes: group });
    } else {
      if (backdrop) emit(backdrop, ctx.out);
      emit(node, ctx.out);
    }
  }

  function exitElement(item: Extract<Item, { exit: true }>): void {
    const { node } = item;
    const kids = node.children;
    if (kids.length === 0) {
      if (node.hidden || node.group) return;
      if (node.kind === "pseudo") {
        if (!((node.box.w > 0 && node.box.h > 0) || hasText(node.node))) return;
      } else if (node.box.w <= 0 || node.box.h <= 0) return;
    }
    // Clave de pintura: el mayor `paintOrder` posicionado del subárbol.
    let max = item.own;
    let reorder = false;
    for (const k of kids) {
      if (k.paintKey !== 0) reorder = true;
      if (k.paintKey > max) max = k.paintKey;
    }
    if (reorder) {
      const flowOrder = item.flex ? new Map(kids.map((child, index) => [child, index])) : null;
      kids.sort((a, b) => a.paintKey - b.paintKey);
      if (flowOrder) {
        // Entre dos capas absolutas, el flujo puede conservar su orden editable si su pintura no se cruza.
        for (let start = 0; start < kids.length;) {
          if (kids[start].abs) { start++; continue; }
          let end = start + 1;
          while (end < kids.length && !kids[end].abs) end++;
          const run = kids.slice(start, end);
          if (run.some((child, i) => i > 0 && flowOrder.get(child)! < flowOrder.get(run[i - 1])!)) {
            run.sort((a, b) => flowOrder.get(a)! - flowOrder.get(b)!);
            let right = -Infinity, bottom = -Infinity, row = true, column = true;
            for (const child of run) {
              let left = child.box.x, top = child.box.y, maxX = left + child.box.w, maxY = top + child.box.h;
              // Un menú puede pintar fuera del borde de su padre y encima del siguiente hermano.
              const pending = [child];
              while (pending.length) {
                const n = pending.pop()!;
                left = Math.min(left, n.box.x); top = Math.min(top, n.box.y);
                maxX = Math.max(maxX, n.box.x + n.box.w); maxY = Math.max(maxY, n.box.y + n.box.h);
                if (!n.clips) for (const kid of n.children) pending.push(kid);
              }
              row &&= left >= right; column &&= top >= bottom;
              right = Math.max(right, maxX); bottom = Math.max(bottom, maxY);
              if (!row && !column) break;
            }
            if (row || column) run.forEach((child, i) => { kids[start + i] = child; });
          }
          start = end;
        }
      }
    }
    node.paintKey = item.own === -1 ? -1 : node.stacking ? node.paint : max === -Infinity || max < 0 ? 0 : max;
    if (item.projectedClip && kids.length) {
      const clipFrame = synthetic(node.node, "div", kids);
      clipFrame.box = item.projectedClip;
      clipFrame.clips = true;
      node.children = [clipFrame];
    }
    place(node, item.ctx, item.hoist, item.top, item.backdrop);
  }

  while (stack.length > 0) {
    const item = stack.pop() as Item;
    if (item.exit) {
      exitElement(item);
      continue;
    }
    if (stopped) continue;
    const t = nodes.type[item.i];
    if (t === SNAPSHOT_NODE_TYPE.text) enterText(item.i, item.ctx);
    else if (t === SNAPSHOT_NODE_TYPE.element) enterElement(item.i, item.ctx);
  }

  // Raíz y subidos al final: primero los fijos, luego la capa superior, cada grupo por orden de pintura.
  const tail: ComposedNode[] = [];
  const groups = hoisted.slice().sort((a, b) => (a.top === b.top ? a.paint - b.paint : a.top ? 1 : -1));
  for (const g of groups) tail.push(...g.nodes);

  let root: ComposedNode | null;
  if (opts.selectorBackendId === undefined) {
    const single = rootList.length === 1 && rootList[0].kind === "element" && !rootList[0].leaf ? rootList[0] : null;
    root = single ?? (rootList.length + tail.length > 0 ? synthetic(rootIndex, "body", rootList) : null);
    if (root) root.box = { x: 0, y: 0, w: page.w, h: page.h };
    // Un `body` en blanco (sin hijos, sin subidos y sin estilo propio) no importa nada: `empty` ya en el plan, con la
    // misma regla que `Decoder.run` aplica a la raíz (caja sin hijos y con estilo vacío).
    if (root && root.children.length === 0 && tail.length === 0 && blankRoot(root)) root = null;
  } else if (clip) {
    // Selector con región: la raíz es la región (sintética), con lo que el selector deja dentro.
    root = rootList.length + tail.length > 0 ? synthetic(rootIndex, "div", rootList) : null;
    if (root) root.box = { x: 0, y: 0, w: page.w, h: page.h };
  } else if (rootList.length === 1 && rootList[0].kind === "element") {
    root = rootList[0];
  } else if (rootList.length + tail.length > 0) {
    root = synthetic(rootIndex, "div", rootList);
    root.box = unionBox(rootList.length > 0 ? rootList : tail, rootLayout >= 0 ? layout.bounds[rootLayout] : null);
  } else root = null;
  // Un resultado vacío normal activa el extractor de reserva en Importar web. Su política de recorte puede
  // diferir: una captura vaciada por estas guardas devuelve un árbol inerte y la conversión rechaza el vacío.
  if (!root && (omittedHidden || inheritedHidden)) {
    root = synthetic(rootIndex, opts.selectorBackendId === undefined ? "body" : "div", []);
    root.privacyEmpty = true;
    root.box = rootLayout >= 0 ? layout.bounds[rootLayout]! : { x: 0, y: 0, w: page.w, h: page.h };
  }
  if (root && projection && projection.ownerIndex < 0 && page.h + 1 < doc.content.h) root.clips = true;
  if (root && tail.length > 0) root.children.push(...tail);
  return finish(root);

  function blankRoot(r: ComposedNode): boolean {
    if (r.concealed) return false;
    if (r.hidden || r.layout < 0) return true;
    // Con lista de imágenes: un fondo `url()` también es estilo propio (sin ella, `webStyleOf` lo ignora).
    return Object.keys(webStyleOf(mainDoc, r.layout, { box: r.box, images: createWebImageList(1) }).style).length === 0;
  }

  function synthetic(i: number, tag: string, children: ComposedNode[]): ComposedNode {
    counts.nodes++;
    return { kind: "element", node: i, layout: -1, tag, box: { x: 0, y: 0, w: 0, h: 0 }, paint: 0, paintKey: 0, children };
  }
}

function unionBox(list: readonly ComposedNode[], own: SnapshotRect | null): WebBox {
  if (own && own.w > 0 && own.h > 0) return { x: r2(own.x), y: r2(own.y), w: r2(own.w), h: r2(own.h) };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of list) {
    x0 = Math.min(x0, k.box.x);
    y0 = Math.min(y0, k.box.y);
    x1 = Math.max(x1, k.box.x + k.box.w);
    y1 = Math.max(y1, k.box.y + k.box.h);
  }
  return Number.isFinite(x0) ? { x: r2(x0), y: r2(y0), w: r2(x1 - x0), h: r2(y1 - y0) } : { x: 0, y: 0, w: 0, h: 0 };
}
