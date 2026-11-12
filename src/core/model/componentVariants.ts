import { locate } from "./tree.ts";
import type { JavDocument, JavNode, VariantSetAxis, VariantSetDef } from "./types.ts";

/**
 * Conjuntos de variantes de componentes (spec 031 · D1, D3, D5, D6). Un conjunto es un frame normal (no
 * `reusable`) con `variantSet`; sus variantes son sus hijos directos que son componentes con `variant`.
 * Puro: no importa `schema.ts` (que importa de aquí sus topes) ni `slots.ts` (que importa el render).
 */

export const MAX_VARIANT_AXES = 4;
export const MAX_AXIS_VALUES = 16;
export const MAX_SET_VARIANTS = 64;
export const VARIANT_NAME_MAX = 40;

export interface ComponentVariantInfo {
  id: string;
  name: string;
  values: Record<string, string>;
}

export interface VariantSetInfo {
  id: string;
  name: string;
  page: string | null;
  def: VariantSetDef;
  variants: ComponentVariantInfo[];
}

/**
 * Nombre para mensajes: una línea, sin «» (van alrededor) y recortado a 60; sin nombre, su id. Mismo recorte
 * que `slotLabel` (slots.ts); no se importa para no crear el ciclo schema → slots → render → schema.
 */
export function labelOf(node: Pick<JavNode, "id" | "name">): string {
  const raw = typeof node.name === "string" ? node.name : "";
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .replace(/[«»]/g, "'")
    .trim()
    .slice(0, 60)
    .trim();
  return clean || node.id;
}

/** Registro propio (sin heredados) o null. */
export function ownRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Ejes con forma usable (el esquema ya los valida; esto protege de documentos sin reparar). */
export function axesOf(node: JavNode): VariantSetAxis[] {
  const axes = ownRecord(node.variantSet)?.axes;
  if (!Array.isArray(axes)) return [];
  return axes.filter(
    (a): a is VariantSetAxis =>
      !!a && typeof a === "object" && typeof a.id === "string" && Array.isArray(a.values) && a.values.every((v: unknown) => typeof v === "string"),
  );
}

/** ¿Es un frame marcado como conjunto? (no comprueba que sea válido). */
export function isVariantSet(node: JavNode | null | undefined): boolean {
  return !!node && node.type === "frame" && !node.reusable && !!ownRecord(node.variantSet);
}

/** Conjunto (frame padre con variantSet) de la variante `compId`, o null. */
export function setOfVariant(doc: JavDocument, compId: string): JavNode | null {
  const found = locate(doc, compId);
  if (!found || !found.node.reusable) return null;
  return isVariantSet(found.parent) ? found.parent : null;
}

/** Valores de una variante para los ejes del conjunto, o null si le falta alguno o alguno no es del eje. */
function variantValues(node: JavNode, axes: readonly VariantSetAxis[]): Record<string, string> | null {
  const raw = ownRecord(node.variant);
  if (!raw) return null;
  const values: Record<string, string> = {};
  for (const axis of axes) {
    const v = Object.hasOwn(raw, axis.id) ? raw[axis.id] : undefined;
    if (typeof v !== "string" || !axis.values.includes(v)) return null;
    values[axis.id] = v;
  }
  return values;
}

const comboKey = (axes: readonly VariantSetAxis[], values: Readonly<Record<string, string>>) =>
  JSON.stringify(axes.map((a) => values[a.id]));

function infoFor(set: JavNode, page: string | null): VariantSetInfo {
  const axes = axesOf(set);
  const def: VariantSetDef = { axes: axes.map((a) => ({ id: a.id, name: typeof a.name === "string" ? a.name : a.id, values: [...a.values] })), ...(set.variantSet?.states ? { states: set.variantSet.states } : {}) };
  const variants: ComponentVariantInfo[] = [];
  const seen = new Set<string>();
  for (const child of set.children ?? []) {
    if (!child.reusable) continue;
    const values = variantValues(child, axes);
    if (!values) continue;
    // Una combinación repetida (documento manipulado) se queda con la primera en orden de capas.
    const key = comboKey(axes, values);
    if (seen.has(key)) continue;
    seen.add(key);
    variants.push({ id: child.id, name: labelOf(child), values });
  }
  return { id: set.id, name: labelOf(set), page, def, variants };
}

/** Conjunto y variantes válidas en orden de capas (la primera es la predeterminada); null si `setId` no es un conjunto. */
export function variantSetInfo(doc: JavDocument, setId: string): VariantSetInfo | null {
  const found = locate(doc, setId);
  if (!found || !isVariantSet(found.node)) return null;
  return infoFor(found.node, found.page.id);
}

/** Todos los conjuntos del documento, en orden de páginas y capas. */
export function variantSets(doc: JavDocument): VariantSetInfo[] {
  const out: VariantSetInfo[] = [];
  for (const page of doc.pages) {
    const stack: JavNode[] = [...page.children].reverse();
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (isVariantSet(n)) out.push(infoFor(n, page.id));
      if (n.children) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
    }
  }
  return out;
}

/** D5: variante con todos los `wanted` que más conserva de `current` (por prioridad de eje); null si ninguna. */
export function pickVariant(
  info: VariantSetInfo,
  current: Readonly<Record<string, string>>,
  wanted: Readonly<Record<string, string>>,
): ComponentVariantInfo | null {
  const wantedEntries = Object.keys(wanted).map((k) => [k, wanted[k]] as const);
  let best: ComponentVariantInfo | null = null;
  let bestScore: boolean[] = [];
  for (const v of info.variants) {
    if (!wantedEntries.every(([k, val]) => Object.hasOwn(v.values, k) && v.values[k] === val)) continue;
    const score = info.def.axes.map((a) => Object.hasOwn(current, a.id) && current[a.id] === v.values[a.id]);
    // Lexicográfico: el primer eje pesa más; con empate gana la anterior en orden de capas.
    let better = best === null;
    for (let i = 0; !better && i < score.length; i++) {
      if (score[i] !== bestScore[i]) {
        if (score[i]) better = true;
        break;
      }
    }
    if (better) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}

/** Valores de un eje que tiene al menos una variante. */
export function usedValues(info: VariantSetInfo, axisId: string): Set<string> {
  const out = new Set<string>();
  for (const v of info.variants) if (Object.hasOwn(v.values, axisId)) out.add(v.values[axisId]);
  return out;
}

// «/» y «#» separan segmentos y ordinales: dentro de un nombre se escapan para que el camino no sea ambiguo.
const segmentName = (n: JavNode) =>
  (typeof n.name === "string" && n.name !== "" ? n.name : n.type).replace(/%/g, "%25").replace(/\//g, "%2F").replace(/#/g, "%23");

/** Nodos desde un hijo de `root` hasta `id` (incluido), o null si no es descendiente estricto. */
function chainTo(root: JavNode, id: string): JavNode[] | null {
  const chain: JavNode[] = [];
  const visit = (nodes: readonly JavNode[]): boolean => {
    for (const n of nodes) {
      chain.push(n);
      if (n.id === id || (n.children && visit(n.children))) return true;
      chain.pop();
    }
    return false;
  };
  return visit(root.children ?? []) ? chain : null;
}

/** Segmentos `nombre#k` de una cadena de nodos bajo `root`. */
function segmentsOf(root: JavNode, chain: readonly JavNode[]): string[] {
  const out: string[] = [];
  let siblings = root.children ?? [];
  for (const node of chain) {
    const name = segmentName(node);
    let k = 0;
    for (const s of siblings) {
      if (s === node) break;
      if (segmentName(s) === name) k++;
    }
    out.push(`${name}#${k}`);
    siblings = node.children ?? [];
  }
  return out;
}

/** D6: camino de nombres de `nodeId` dentro de `comp` ("Contenido#0/Etiqueta#0"), o null si no es descendiente. */
export function layerPath(comp: JavNode, nodeId: string): string | null {
  const chain = chainTo(comp, nodeId);
  return chain ? segmentsOf(comp, chain).join("/") : null;
}

/** D6: id de la capa con el mismo camino y tipo en `to`, o null. */
export function matchLayer(from: JavNode, nodeId: string, to: JavNode): string | null {
  const chain = chainTo(from, nodeId);
  if (!chain) return null;
  const segments = segmentsOf(from, chain);
  let current: JavNode = to;
  for (const segment of segments) {
    const hash = segment.lastIndexOf("#");
    const name = segment.slice(0, hash);
    let k = Number(segment.slice(hash + 1));
    let next: JavNode | null = null;
    for (const c of current.children ?? []) {
      if (segmentName(c) !== name) continue;
      if (k === 0) {
        next = c;
        break;
      }
      k--;
    }
    if (!next) return null;
    current = next;
  }
  return current.type === chain[chain.length - 1].type ? current.id : null;
}

type CheckResult = { errors: { opIndex: number; message: string }[]; warnings: string[] };

/** D3 (conjuntos y variantes) para lo tocado; quita `variant` fuera de sitio (tocado) con aviso. */
export function checkVariantSets(doc: JavDocument, touched: ReadonlyMap<string, number>): CheckResult {
  const errors: { opIndex: number; message: string }[] = [];
  const warnings: string[] = [];
  const stack: JavNode[] = [];

  const checkSet = (set: JavNode, setAt: number | undefined) => {
    // Lo tocado del conjunto: él mismo o cualquiera de sus hijos directos (borrar uno marca al conjunto).
    let anyAt = setAt;
    for (const c of set.children ?? []) {
      const ci = touched.get(c.id);
      if (ci !== undefined && (anyAt === undefined || ci > anyAt)) anyAt = ci;
    }
    if (anyAt === undefined) return;
    const setName = labelOf(set);
    const axes = axesOf(set);
    const axisIds = new Set(axes.map((a) => a.id));
    const comps = (set.children ?? []).filter((c) => c.reusable);
    if (comps.length > MAX_SET_VARIANTS) {
      errors.push({ opIndex: anyAt, message: `el conjunto «${setName}» tiene ${comps.length} variantes; máximo ${MAX_SET_VARIANTS}` });
    }
    if (setAt !== undefined && comps.length === 0) warnings.push(`el conjunto «${setName}» no tiene variantes`);
    const info = infoFor(set, null);
    for (const [state, mapping] of Object.entries(info.def.states ?? {})) {
      if (info.variants.some((base) => !info.variants.some((v) => axes.every((a) => v.values[a.id] === (mapping[a.id] ?? base.values[a.id]))))) {
        warnings.push(`«${setName}»: estado ${state} incompleto; faltan combinaciones, se conserva la base o el siguiente estado disponible`);
      }
    }
    // Todas las combinaciones válidas: una tocada repetida choca con cualquier otra, antes o después.
    const byKey = new Map<string, JavNode[]>();
    for (const c of comps) {
      const values = variantValues(c, axes);
      if (!values) continue;
      const key = comboKey(axes, values);
      const list = byKey.get(key);
      if (list) list.push(c);
      else byKey.set(key, [c]);
    }
    for (const c of set.children ?? []) {
      const childAt = touched.get(c.id);
      if (!c.reusable) {
        if (setAt !== undefined || childAt !== undefined) {
          warnings.push(`«${labelOf(c)}» está en el conjunto «${setName}» pero no es un componente: no es una variante`);
        }
        continue;
      }
      const at = childAt === undefined ? setAt : setAt === undefined ? childAt : Math.max(childAt, setAt);
      if (at === undefined) continue;
      const vName = labelOf(c);
      const raw = ownRecord(c.variant) ?? {};
      const extra = Object.keys(raw).find((k) => !axisIds.has(k));
      if (extra !== undefined) {
        errors.push({ opIndex: at, message: `«${vName}»: "${extra}" no es una propiedad de variante de «${setName}» (ejes: ${axes.map((a) => a.id).join(", ")})` });
        continue;
      }
      let bad = false;
      for (const axis of axes) {
        const v = Object.hasOwn(raw, axis.id) ? raw[axis.id] : undefined;
        if (typeof v !== "string") {
          errors.push({
            opIndex: at,
            message: `«${vName}» no tiene valor para "${axis.id}" en el conjunto «${setName}»; añade "variant": {"${axis.id}": "${axis.values[0] ?? ""}"}`,
          });
          bad = true;
          break;
        }
        if (!axis.values.includes(v)) {
          errors.push({ opIndex: at, message: `«${vName}»: "${v}" no es un valor de "${axis.id}" (valores: ${axis.values.join(", ")})` });
          bad = true;
          break;
        }
      }
      if (bad) continue;
      const values = variantValues(c, axes)!;
      const other = byKey.get(comboKey(axes, values))?.find((o) => o !== c);
      if (other) {
        const combo = axes.map((a) => `${a.id}=${values[a.id]}`).join(", ");
        errors.push({ opIndex: at, message: `«${vName}» y «${labelOf(other)}» tienen la misma combinación (${combo}); cada variante necesita una distinta` });
      }
    }
  };

  const visit = (nodes: JavNode[]) => {
    for (const n of nodes) {
      const parent = stack.length ? stack[stack.length - 1] : null;
      const opIndex = touched.get(n.id);
      if (n.variantSet !== undefined) {
        if (opIndex !== undefined) {
          if (n.type !== "frame" || n.reusable) {
            errors.push({ opIndex, message: `variantSet: solo un frame que no es componente puede ser un conjunto de variantes (tipo "${n.type}")` });
          } else {
            const host = [...stack].reverse().find((a) => a.reusable || a.type === "instance");
            if (host) {
              const comp = host.reusable ? host : host.ref ? (locate(doc, host.ref)?.node ?? host) : host;
              errors.push({
                opIndex,
                message: `variantSet: «${labelOf(n)}» está dentro del componente «${labelOf(comp)}»; un conjunto de variantes va fuera de los componentes`,
              });
            }
          }
        }
        if (isVariantSet(n)) checkSet(n, opIndex);
      }
      if (n.variant !== undefined && opIndex !== undefined && !(n.reusable && isVariantSet(parent))) {
        warnings.push(`variant ignorado en «${labelOf(n)}»: no es un componente dentro de un conjunto de variantes`);
        delete n.variant;
      }
      if (n.children) {
        stack.push(n);
        visit(n.children);
        stack.pop();
      }
    }
  };
  for (const page of doc.pages) visit(page.children);
  errors.sort((a, b) => a.opIndex - b.opIndex);
  return { errors, warnings };
}
