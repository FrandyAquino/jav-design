/**
 * Vistas `detail: "concise"` de `jav_get_nodes` y `jav_get_state`: lo justo para explorar un documento sin gastar
 * contexto. Lista blanca de campos (nada pesado: trazados, tablas, gráficos, motion, prototipos, código, notas dev)
 * y topes de `CONCISE_LIMITS`; para editar un nodo, el agente lo pide con `detail: "full"`.
 */
import { CONCISE_LIMITS } from "../../core/agents/toolLimits.ts";
import { paintsOf } from "../../core/model/paints.ts";
import type { Fill, JavNode } from "../../core/model/types.ts";
import type { TokensSummary } from "./agentSummaries.ts";

export type Detail = "concise" | "full";

/** Cualquier valor que no sea exactamente "concise" es la vista completa de siempre (compatibilidad). */
export const detailOf = (value: unknown): Detail => (value === "concise" ? "concise" : "full");

/** Una línea, sin controles, con «…» si pasa de `max` caracteres (code points, no UTF-16). */
export function shortText(value: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const flat = value.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max).join("").trimEnd()}…` : flat;
}

/** Relleno en una cadena: el color (o `$token`) de la capa de arriba, «gradient»/«image», y cuántas más hay. */
export function fillSummary(fill: Fill | undefined): string | undefined {
  const paints = paintsOf(fill);
  const top = paints[0];
  if (!top) return undefined;
  const head = top.type === "solid" && typeof top.color === "string" ? shortText(top.color, CONCISE_LIMITS.colorChars) : top.type;
  return paints.length > 1 ? `${head} +${paints.length - 1}` : head;
}

export interface ConciseNode {
  id: string;
  type: string;
  name?: string;
  x?: number;
  y?: number;
  width?: unknown;
  height?: unknown;
  layout?: string;
  gap?: unknown;
  absolute?: true;
  visible?: false;
  ref?: string;
  reusable?: true;
  text?: string;
  /** U9 · número de tramos con formato del texto (los tramos completos, con `detail` completo). */
  textRuns?: number;
  icon?: string;
  fill?: string;
  color?: string;
  children?: ConciseNode[];
  childCount?: number;
}

/** Presupuesto compartido por toda la respuesta: al agotarse, los hijos restantes quedan como `childCount`. */
export interface ConciseBudget { left: number; truncated: boolean }
export const conciseBudget = (): ConciseBudget => ({ left: CONCISE_LIMITS.maxNodes, truncated: false });

const sizeValue = (v: unknown) => (typeof v === "number" || typeof v === "string" ? (typeof v === "string" ? shortText(v, CONCISE_LIMITS.colorChars) : v) : undefined);

export function conciseNode(node: JavNode, depth: number, budget: ConciseBudget): ConciseNode {
  budget.left--;
  const out: ConciseNode = { id: node.id, type: node.type };
  if (typeof node.name === "string") out.name = shortText(node.name, CONCISE_LIMITS.nameChars);
  if (typeof node.x === "number") out.x = node.x;
  if (typeof node.y === "number") out.y = node.y;
  const w = sizeValue(node.width);
  const h = sizeValue(node.height);
  if (w !== undefined) out.width = w;
  if (h !== undefined) out.height = h;
  if (typeof node.layout === "string" && node.layout !== "none") {
    out.layout = node.layout;
    const gap = sizeValue(node.gap);
    if (gap !== undefined) out.gap = gap;
  }
  if (node.absolute === true) out.absolute = true;
  if (node.visible === false) out.visible = false;
  if (typeof node.ref === "string") out.ref = node.ref;
  if (node.reusable === true) out.reusable = true;
  if (typeof node.text === "string") out.text = shortText(node.text, CONCISE_LIMITS.textChars);
  if (Array.isArray(node.textRuns) && node.textRuns.length) out.textRuns = node.textRuns.length;
  if (typeof node.icon === "string") out.icon = shortText(node.icon, CONCISE_LIMITS.nameChars);
  const fill = fillSummary(node.fill as Fill | undefined);
  if (fill !== undefined) out.fill = fill;
  if (typeof node.color === "string") out.color = shortText(node.color, CONCISE_LIMITS.colorChars);
  const kids = node.children;
  if (kids?.length) {
    if (depth <= 0 || budget.left <= 0) {
      out.childCount = kids.length;
      if (depth > 0) budget.truncated = true;
    } else {
      const shown: ConciseNode[] = [];
      for (const child of kids) {
        if (budget.left <= 0) { budget.truncated = true; break; }
        shown.push(conciseNode(child, depth - 1, budget));
      }
      out.children = shown;
      if (shown.length < kids.length) out.childCount = kids.length;
    }
  }
  return out;
}

/** Tokens solo por nombre, agrupados por prefijo; mismos topes que el resumen completo. */
export const conciseTokens = (summary: TokensSummary) => ({
  total: summary.total,
  shown: summary.shown,
  truncated: summary.truncated,
  names: Object.fromEntries(Object.entries(summary.groups).map(([prefix, list]) => [prefix, list.map((t) => t.name)])),
  ...(summary.prefixesOmitted ? { prefixesOmitted: summary.prefixesOmitted } : {}),
  systems: summary.systems,
});
