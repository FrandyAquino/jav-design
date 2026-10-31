/**
 * `jav_screenshot` con `expand: true` (spec 017 · D10). En el clon de la captura, cada frame con scroll del nodo
 * pasa a `overflow: visible` en sus ejes y crece hasta su contenido; sus ancestros dentro del nodo capturado
 * pasan de tamaño fijo o `flex: 1 1 0` a `auto` con `min-*` = tamaño medido, para que el navegador recoloque
 * lo demás. `expandPatches` es pura (qué elementos y qué estilos); `expandClone` la aplica a un clon montado.
 */
import type { ScrollAxis } from "../../core/model/overflow.ts";

/** Tope de px de canvas por eje: lo que pase se corta (y se avisa) para no agotar memoria en `toPng`. */
export const EXPAND_CAP = 20_000;

/** Medidas de un elemento del clon (frame con scroll o ancestro suyo dentro del nodo capturado). */
export interface ExpandNode {
  /** Índice del padre en la misma lista; `null` = raíz de la captura. */
  parent: number | null;
  /** Eje de scroll propio (`data-jav-scroll`), o `null` si no hace scroll. */
  scroll: ScrollAxis | null;
  /** `position: absolute` (hijo de frame libre o absoluto en auto layout): no empuja a su padre. */
  absolute: boolean;
  /** Dirección del flex del padre, o `null` si el padre no es flex. */
  parentFlex: "row" | "column" | null;
  /** Posición de la caja (borde) dentro de la caja del padre, px de canvas. */
  x: number;
  y: number;
  width: number;
  height: number;
  scrollWidth: number;
  scrollHeight: number;
}

type PatchKey = "width" | "height" | "minWidth" | "minHeight" | "maxWidth" | "maxHeight" | "flexBasis" | "flexShrink" | "overflowX" | "overflowY";
export type ExpandPatch = Partial<Record<PatchKey, string>>;

export interface ExpandPlan {
  /** Un patch por nodo de la entrada (mismo índice); `null` si no cambia. */
  patches: (ExpandPatch | null)[];
  /** Algún suelo pasaba de `cap` y se recortó. */
  capped: boolean;
}

const hasX = (a: ScrollAxis | null) => a === "x" || a === "both";
const hasY = (a: ScrollAxis | null) => a === "y" || a === "both";
const px = (n: number) => `${Math.round(n)}px`;

/**
 * Patches para desplegar los scrolls de `nodes`. Por eje, un elemento cambia si es un scroll de ese eje o
 * contiene uno. Su suelo (`min-*`) es lo mayor de: su tamaño medido, su `scroll*` (si hace scroll en el eje)
 * y el extremo de sus hijos absolutos ya desplegados (que no empujan solos). Los hijos en flujo los coloca el
 * navegador con `auto`. Se calcula de abajo arriba; cada suelo se recorta a `cap`.
 */
export function expandPatches(nodes: readonly ExpandNode[], cap = EXPAND_CAP): ExpandPlan {
  const n = nodes.length;
  const ax = new Array<boolean>(n).fill(false);
  const ay = new Array<boolean>(n).fill(false);
  const depth = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let p = nodes[i].parent; p !== null && d <= n; p = nodes[p].parent) d++;
    depth[i] = d;
    const sx = hasX(nodes[i].scroll);
    const sy = hasY(nodes[i].scroll);
    if (!sx && !sy) continue;
    // El eje sube por toda la cadena hasta la raíz (con guarda frente a ciclos).
    for (let p: number | null = i, k = 0; p !== null && k <= n; p = nodes[p].parent, k++) {
      if (sx) ax[p] = true;
      if (sy) ay[p] = true;
    }
  }

  const fx = nodes.map((m) => m.width);
  const fy = nodes.map((m) => m.height);
  let capped = false;
  const order = [...nodes.keys()].sort((a, b) => depth[b] - depth[a]);
  for (const i of order) {
    const m = nodes[i];
    if (ax[i] && hasX(m.scroll)) fx[i] = Math.max(fx[i], m.scrollWidth);
    if (ay[i] && hasY(m.scroll)) fy[i] = Math.max(fy[i], m.scrollHeight);
    if (fx[i] > cap) (fx[i] = cap), (capped = true);
    if (fy[i] > cap) (fy[i] = cap), (capped = true);
    const p = m.parent;
    if (p === null || !m.absolute) continue;
    // Ya está terminado (más profundo): su extremo es el suelo mínimo del padre.
    if (ax[i] && ax[p]) fx[p] = Math.max(fx[p], m.x + fx[i]);
    if (ay[i] && ay[p]) fy[p] = Math.max(fy[p], m.y + fy[i]);
  }

  const patches = nodes.map((m, i): ExpandPatch | null => {
    if (!ax[i] && !ay[i]) return null;
    const out: ExpandPatch = {};
    const root = m.parent === null;
    if (ax[i]) Object.assign(out, { width: root ? "max-content" : "auto", minWidth: px(fx[i]), maxWidth: "none" });
    if (ay[i]) Object.assign(out, { height: "auto", minHeight: px(fy[i]), maxHeight: "none" });
    // `fill` en el eje principal del padre (`flex: 1 1 0`): base de contenido, sin encoger.
    if ((ax[i] && m.parentFlex === "row") || (ay[i] && m.parentFlex === "column")) Object.assign(out, { flexBasis: "auto", flexShrink: "0" });
    if (m.scroll) {
      // Un eje que no se despliega (ni por él ni por un scroll de dentro) sigue recortando: `clip` (no `hidden`)
      // para que el `visible` del otro no pase a `auto`.
      out.overflowX = ax[i] ? "visible" : "clip";
      out.overflowY = ay[i] ? "visible" : "clip";
    }
    return out;
  });
  return { patches, capped };
}

/** Px de contenido con scroll que no salen sin desplegar (el mayor de sus ejes). */
export function hiddenScrollPx(axis: ScrollAxis, m: { clientWidth: number; clientHeight: number; scrollWidth: number; scrollHeight: number }): number {
  const x = hasX(axis) ? m.scrollWidth - m.clientWidth : 0;
  const y = hasY(axis) ? m.scrollHeight - m.clientHeight : 0;
  return Math.max(0, Math.round(Math.max(x, y)));
}

// ── DOM ─────────────────────────────────────────────────────────────────────

const SCROLL_SEL = "[data-jav-scroll]";
const AXES: ReadonlySet<string> = new Set(["x", "y", "both"]);
/** Ids de nodo o de hijo de instancia (los mismos caracteres que valida el esquema). */
const SAFE_ID = /^[\w/-]{1,200}$/;

const axisOf = (el: Element): ScrollAxis | null => {
  const a = el.getAttribute("data-jav-scroll");
  return a && AXES.has(a) ? (a as ScrollAxis) : null;
};

const shown = (el: HTMLElement) => el.getClientRects().length > 0 && el.offsetWidth > 0 && el.offsetHeight > 0;

/** Frames con scroll visibles dentro de `root` (incluido él) que esconden contenido: id y px ocultos. */
export function hiddenScrolls(root: HTMLElement): { id: string; px: number }[] {
  const els = [root, ...root.querySelectorAll<HTMLElement>(SCROLL_SEL)].filter((el) => el.matches(SCROLL_SEL) && shown(el));
  const out: { id: string; px: number }[] = [];
  const seen = new Set<string>();
  for (const el of els) {
    const axis = axisOf(el);
    const id = el.getAttribute("data-jav-id") ?? "";
    if (!axis || !SAFE_ID.test(id) || seen.has(id)) continue;
    const hidden = hiddenScrollPx(axis, el);
    if (hidden < 1) continue;
    seen.add(id);
    out.push({ id, px: hidden });
  }
  return out;
}

/** Caja de `el` dentro de la de `parent` (px sin transformar si son contenedor y contenido directos). */
function offsetIn(el: HTMLElement, parent: HTMLElement) {
  if (el.offsetParent === parent) return { x: el.offsetLeft + parent.clientLeft, y: el.offsetTop + parent.clientTop };
  const a = el.getBoundingClientRect();
  const b = parent.getBoundingClientRect();
  return { x: a.left - b.left, y: a.top - b.top };
}

/**
 * Despliega los scrolls de un clon ya montado (`root` = raíz de la captura) y devuelve si algún suelo se
 * recortó. Pone también el scroll al inicio: el clon no lo hereda, pero así no depende de ello.
 */
export function expandClone(root: HTMLElement): { capped: boolean; changed: boolean } {
  const scrollers = [root, ...root.querySelectorAll<HTMLElement>(SCROLL_SEL)].filter((el) => el.matches(SCROLL_SEL) && shown(el));
  if (!scrollers.length) return { capped: false, changed: false };
  const els: HTMLElement[] = [];
  const index = new Map<HTMLElement, number>();
  for (const s of scrollers) {
    for (let el: HTMLElement | null = s; el && !index.has(el); el = el === root ? null : el.parentElement) {
      index.set(el, els.length);
      els.push(el);
    }
  }
  const nodes: ExpandNode[] = els.map((el) => {
    const parent = el === root ? null : el.parentElement;
    const cs = getComputedStyle(el);
    const ps = parent ? getComputedStyle(parent) : null;
    const flex = ps && (ps.display === "flex" || ps.display === "inline-flex") ? (ps.flexDirection.startsWith("column") ? "column" : "row") : null;
    const at = parent ? offsetIn(el, parent) : { x: 0, y: 0 };
    return {
      parent: parent ? (index.get(parent) ?? null) : null,
      scroll: axisOf(el),
      absolute: cs.position === "absolute" || cs.position === "fixed",
      parentFlex: flex,
      ...at,
      width: el.offsetWidth,
      height: el.offsetHeight,
      scrollWidth: el.scrollWidth,
      scrollHeight: el.scrollHeight,
    };
  });
  const plan = expandPatches(nodes);
  plan.patches.forEach((p, i) => {
    if (!p) return;
    els[i].scrollTop = 0;
    els[i].scrollLeft = 0;
    Object.assign(els[i].style, p);
  });
  return { capped: plan.capped, changed: true };
}
