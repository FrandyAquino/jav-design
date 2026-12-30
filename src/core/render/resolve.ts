import { withRemappedRuns } from "../model/textRuns.ts";
import type { RenderResources } from "./resources.ts";
import { responsiveProps } from "../model/responsiveProps.ts";
import type { ResponsiveProfile } from "../model/responsiveProps.ts";
import { isSafeColor } from "../model/safe.ts";
import { aliasTarget, MAX_ALIAS_DEPTH } from "../model/themes.ts";
import type { JavDocument, JavNode, NodeProps, ThemeModes, Variable, VariableValue } from "../model/types.ts";
import { slotContent } from "../model/slots.ts";
import { bindProps } from "./bindings.ts";
import { locate, walk } from "../model/tree.ts";
import { layerPath } from "../model/componentVariants.ts";

/** Color que delata una variable inexistente en el canvas. */
export const MISSING_COLOR = "#ff2fd6";

export interface ResolvedVariable {
  /** Valor literal final; ausente si hay `problem`. */
  value?: VariableValue;
  /** Variables recorridas desde `name` (incluida); con `missing` o `type`, la última es la que falla. */
  chain: string[];
  problem?: "missing" | "type" | "cycle" | "depth";
}

/** Valor de una variable en los modos activos: el de su modo si lo tiene; si no (o sin modos), `value`. */
function valueIn(v: Variable, modes: ThemeModes | undefined): VariableValue {
  if (modes && v.axis !== undefined && v.values && Object.hasOwn(modes, v.axis)) {
    const mode = modes[v.axis];
    if (Object.hasOwn(v.values, mode)) return v.values[mode];
  }
  return v.value;
}

/**
 * Sigue la cadena de alias de `name` con los mismos modos activos en cada paso. Sin `modes` se usan los
 * predeterminados (el primer modo de cada eje, que es `value`). Profundidad máxima MAX_ALIAS_DEPTH.
 */
export function resolveVariable(doc: RenderResources, name: string, modes?: ThemeModes): ResolvedVariable {
  const chain: string[] = [];
  let type: Variable["type"] | undefined;
  let current = name;
  for (let hops = 0; ; hops++) {
    if (chain.includes(current)) return { chain, problem: "cycle" };
    const v = Object.hasOwn(doc.variables, current) ? doc.variables[current] : undefined;
    if (!v) return { chain: [...chain, current], problem: "missing" };
    if (type !== undefined && v.type !== type) return { chain: [...chain, current], problem: "type" };
    type = v.type;
    chain.push(current);
    const raw = valueIn(v, modes);
    const target = aliasTarget(raw);
    if (target === null) return { value: raw, chain };
    if (hops >= MAX_ALIAS_DEPTH) return { chain, problem: "depth" };
    current = target;
  }
}

/** Resuelve `$nombre` (con alias y modos); cualquier otro valor se devuelve tal cual. */
export function resolveValue(doc: RenderResources, value: unknown, modes?: ThemeModes): unknown {
  if (typeof value !== "string" || !value.startsWith("$")) return value;
  const resolved = resolveVariable(doc, value.slice(1), modes);
  return resolved.problem ? undefined : resolved.value;
}

export function resolveColor(doc: RenderResources, value: string | undefined, modes?: ThemeModes): string | undefined {
  if (value === undefined) return undefined;
  const v = resolveValue(doc, value, modes);
  // Un color que no pasa la validación (documento manipulado) se muestra como "falta", nunca se inserta.
  return typeof v === "string" && isSafeColor(v) && !v.startsWith("$") ? v : MISSING_COLOR;
}

export function resolveNumber(doc: RenderResources, value: unknown, fallback = 0, modes?: ThemeModes): number {
  const v = resolveValue(doc, value, modes);
  if (typeof v === "number") return v;
  const n = typeof v === "string" ? Number.parseFloat(v) : Number.NaN;
  return Number.isFinite(n) ? n : fallback;
}

export const INSTANCE_PROPS: (keyof NodeProps)[] = [
  "prototype", "motion",
  "name", "x", "y", "width", "height", "visible", "locked", "opacity", "fill", "stroke", "radius",
  "shadow", "clip", "overflow", "layout", "gap", "padding", "align", "justify", "wrap", "theme", "blendMode", "blur", "backdropBlur",
  "rotation", "flipX", "flipY",
  "absolute", "constraintX", "constraintY", "minWidth", "maxWidth", "minHeight", "maxHeight",
  // U12: semántica explícita de la raíz de la instancia (quitarla con null vuelve a la del componente).
  "semantic", "alt",
];

/** Aspecto que una instancia puede cambiar en su propia raíz: lo que quita «Restablecer cambios» además de sus overrides. */
export const INSTANCE_LOOK = ["opacity", "fill", "stroke", "radius", "shadow", "blendMode", "blur", "backdropBlur", "clip", "overflow", "layout", "gap", "padding", "align", "justify", "wrap"] as const satisfies readonly (keyof NodeProps)[];

/** ¿La instancia cambia algo de su componente, sin contar su sitio y su tamaño? */
export function instanceChanged(node: JavNode): boolean {
  const has = (v: unknown) => !!v && typeof v === "object" && Object.keys(v).length > 0;
  return has(node.overrides) || has(node.propValues) || INSTANCE_LOOK.some((key) => node[key] !== undefined);
}

/** Props de la raíz del componente que describen su sitio en *su* padre: la instancia no las hereda. */
const NOT_INHERITED: (keyof NodeProps)[] = ["absolute", "constraintX", "constraintY"];

/** Instancias anidadas como mucho dentro de una expansión. */
export const MAX_INSTANCE_DEPTH = 8;
/**
 * Nodos clonados como mucho por expansión raíz (incluidas todas sus anidadas). Un componente con varias
 * instancias de otro que a su vez tiene varias crece de forma exponencial con la profundidad: sin tope, una
 * sola instancia de un documento hostil congela el hilo principal.
 */
export const MAX_EXPANDED_NODES = 20_000;

interface ExpandBudget {
  /** Nodos que aún se pueden clonar. */
  left: number;
  /** Componentes que se están expandiendo (los de fuera): uno que se repite es un ciclo. */
  chain: Set<string>;
  options?: ExpansionOptions;
}

/** Proyección efímera opcional; render y exportación habituales conservan su comportamiento. */
export interface ExpansionOptions {
  profile?: ResponsiveProfile;
  prepare?: (instance: JavNode, path: string) => JavNode;
  expanded?: (instance: JavNode, root: JavNode, path: string) => void;
  /**
   * Búsqueda del componente por id, equivalente a `locate` (primera aparición en orden de documento). El editor la
   * da con el índice de su snapshot inmutable: `locate` recorre el documento por instancia (F3). Sin ella, `locate`.
   */
  component?: (id: string) => JavNode | undefined;
}

/**
 * Hueco inerte para una anidada que no se expande (ciclo, profundidad o presupuesto): un `frame` sin `ref`
 * ni hijos, para que ningún render la vuelva a expandir por su cuenta.
 */
function inertInstance(n: JavNode): JavNode {
  const { ref: _ref, overrides: _overrides, children: _children, ...rest } = n;
  return { ...rest, type: "frame" };
}

/** Sitio, tamaño y giro con los que se ve una capa: una instancia toma de su componente lo que no tiene propio. */
export function placedGeometry(doc: JavDocument, node: JavNode, component: (id: string) => JavNode | undefined = (id) => locate(doc, id)?.node): Pick<JavNode, "x" | "y" | "width" | "height" | "rotation"> {
  if (node.type !== "instance" || !node.ref) return node;
  const whole = node.x !== undefined && node.y !== undefined && node.width !== undefined && node.height !== undefined;
  const { x, y, width, height, rotation } = (whole ? null : expandInstance(doc, node, 0, { component })) ?? node;
  return { x, y, width, height, rotation: rotation ?? component(node.ref)?.rotation };
}

/**
 * Expande una instancia en un árbol concreto. Los ids internos quedan como
 * `instancia/idOriginal`, que es la forma de apuntar a un override. Acotada en profundidad
 * (`MAX_INSTANCE_DEPTH`), en nodos (`MAX_EXPANDED_NODES` por llamada raíz) y contra ciclos de `ref`
 * (el modelo ya los rechaza; esto es defensa en profundidad).
 */
export function expandInstance(doc: JavDocument, inst: JavNode, depth = 0, options?: ExpansionOptions): JavNode | null {
  return expand(doc, inst, depth, { left: MAX_EXPANDED_NODES, chain: new Set(), options }, inst.id);
}

function expand(doc: JavDocument, original: JavNode, depth: number, budget: ExpandBudget, path: string): JavNode | null {
  const inst = budget.options?.prepare?.(original, path) ?? original;
  if (depth > MAX_INSTANCE_DEPTH || !inst.ref) return null;
  const comp = budget.options?.component ? budget.options.component(inst.ref) : locate(doc, inst.ref)?.node;
  if (!comp || !comp.reusable) return null;
  if (budget.chain.has(comp.id) || budget.left <= 0) return null;

  const prefix = inst.id;
  // Spec 031 · D8: ¿alguna capa vinculada? Se mira al clonar (sin caché: applyOps muta el documento en sitio).
  let bound = false;
  const cloneTree = (node: JavNode): JavNode => {
    budget.left--;
    if (node.bind !== undefined) bound = true;
    const copy: JavNode = { ...(budget.options?.profile && node.type!=="instance" ? responsiveProps(node,budget.options.profile) : node), id: `${prefix}/${node.id}` };
    if (budget.options?.profile && node.type!=="instance") delete copy.breakpoints;
    delete copy.prototype;
    delete copy.motion;
    if (node.children) {
      // Sin presupuesto, el resto del subárbol no se clona (queda vacío).
      const kids: JavNode[] = [];
      for (const c of node.children) {
        if (budget.left <= 0) break;
        kids.push(cloneTree(c));
      }
      copy.children = kids;
    }
    return copy;
  };
  const root = cloneTree(comp);
  root.id = inst.id;
  delete root.reusable;
  for (const key of NOT_INHERITED) delete root[key];
  for (const key of INSTANCE_PROPS) {
    if (inst[key] !== undefined) (root as unknown as Record<string, unknown>)[key] = inst[key];
  }
  if (budget.options?.profile) Object.assign(root, {...(budget.options.profile!=="desktop"?inst.breakpoints?.tablet:{}),...(budget.options.profile==="mobile"?inst.breakpoints?.mobile:{})});
  // El tema de la instancia se combina por eje con el del componente: los ejes que no fija se conservan.
  if (inst.theme && comp.theme) root.theme = { ...comp.theme, ...inst.theme };

  // Las instancias anidadas se expanden ya, para que los overrides alcancen cualquier nivel.
  if (bound) bindProps(doc, inst, comp, root);
  budget.chain.add(comp.id);
  const expandNested = (nodes: JavNode[] | undefined) => {
    if (!nodes) return;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === "instance") {
        const blocked = depth + 1 > MAX_INSTANCE_DEPTH || budget.left <= 0 || (n.ref !== undefined && budget.chain.has(n.ref));
        // El camino solo lo leen `prepare`/`expanded`: sin ellos no se calcula.
        const nestedPath = budget.options?.prepare || budget.options?.expanded ? `${path}/${layerPath(root, n.id) ?? n.id}` : n.id;
        const expanded = blocked ? null : expand(doc, { ...n }, depth + 1, budget, nestedPath);
        if (expanded) nodes[i] = expanded;
        else if (blocked) nodes[i] = inertInstance(n);
      } else {
        expandNested(n.children);
      }
    }
  };
  expandNested(root.children);
  budget.chain.delete(comp.id);

  for (const [key, patch] of Object.entries(inst.overrides ?? {})) {
    const targetId = `${prefix}/${key}`;
    walk([root], (n) => {
      if (n.id !== targetId) return;
      const applied = budget.options?.profile ? responsiveProps(patch,budget.options.profile) : patch;
      // U9: un override de solo texto conserva las marcas del componente con el mismo remapeo que una edición.
      Object.assign(n, n.type === "text" ? withRemappedRuns(n, applied) : applied);
      if (!n.textRuns?.length) delete n.textRuns;
    });
  }
  placeSlotContent(doc, inst, root);
  budget.options?.expanded?.(original, root, path);
  return root;
}

/**
 * Spec 030 · D4: el contenido de la instancia pasa a ser los hijos de su frame slot clonado (`inst/slot`), con
 * las mismas referencias del documento (nunca se mutan) y al final, para que ni las anidadas ni los overrides
 * lo toquen. Los huérfanos no se colocan.
 */
function placeSlotContent(doc: JavDocument, inst: JavNode, root: JavNode) {
  if (!inst.children || inst.children.length === 0) return;
  const { bySlot } = slotContent(doc, inst);
  if (bySlot.size === 0) return;
  const hosts = new Map<string, JavNode[]>();
  for (const [slot, content] of bySlot) hosts.set(`${inst.id}/${slot}`, content);
  walk(root.children ?? [], (n) => {
    const content = hosts.get(n.id);
    if (content) {
      n.children = [...content];
      return false;
    }
    if (n.type === "instance") return false;
  });
}

/** Busca un nodo, incluidos los internos de instancias (`instancia/hijo`). */
export function findResolved(doc: JavDocument, id: string): JavNode | null {
  const direct = locate(doc, id)?.node;
  if (direct) return direct.type === "instance" ? (expandInstance(doc, direct) ?? direct) : direct;
  const [instId] = id.split("/");
  const inst = locate(doc, instId)?.node;
  if (!inst || inst.type !== "instance") return null;
  const expanded = expandInstance(doc, inst);
  if (!expanded) return null;
  let hit: JavNode | null = null;
  walk([expanded], (n) => {
    if (n.id === id) hit = n;
  });
  return hit;
}

/** Marca efímera de las instancias anidadas de un componente: si sobrevive a la expansión, esa anidada no se expandió. */
const PENDING = Symbol("jav.pendingNested");

/**
 * U12 · Expansión con garantía de completitud. Usa el mismo resolvedor (props de conjunto, intercambios elegidos,
 * overrides, variante) y devuelve `null` si cualquier anidada quedó sin expandir —profundidad, ciclo, componente
 * ausente— o si el presupuesto de nodos pudo recortar el árbol. Los topes globales no cambian.
 */
export function expandInstanceComplete(doc: JavDocument, inst: JavNode, find?: (id: string) => JavNode | undefined): JavNode | null {
  const lookup = find ?? ((id: string) => locate(doc, id)?.node);
  const marked = new Map<string, { node: JavNode; size: number }>();
  let used = 0;
  const mark = (node: JavNode, nested: boolean): { node: JavNode; size: number } => {
    let size = 1;
    const copy: JavNode = { ...node };
    if (nested && node.type === "instance") (copy as unknown as Record<symbol, boolean>)[PENDING] = true;
    if (node.children) copy.children = node.children.map((c) => { const m = mark(c, true); size += m.size; return m.node; });
    return { node: copy, size };
  };
  const component = (id: string) => {
    const comp = lookup(id);
    if (!comp) return undefined;
    let m = marked.get(id);
    if (!m) marked.set(id, (m = mark(comp, false)));
    used += m.size;
    return m.node;
  };
  const root = expandInstance(doc, inst, 0, { component });
  if (!root || used >= MAX_EXPANDED_NODES) return null;
  let pending = false;
  walk([root], (n) => {
    if ((n as unknown as Record<symbol, boolean>)[PENDING] || n.type === "instance") pending = true;
    return pending ? false : undefined;
  });
  return pending ? null : root;
}
