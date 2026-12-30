import { normalizeInteractiveStates } from "../model/interactiveStates.ts";
import { remapMotion } from "../model/motion.ts";
import { remapPrototype } from "../model/prototype.ts";
import { remapRequirements } from "../model/devRequirements.ts";
import { remapReceipt } from "../model/importReceipt.ts";
import { cloneDocumentData } from "../model/clone.ts";
import {
  MAX_AXIS_VALUES,
  MAX_SET_VARIANTS,
  MAX_VARIANT_AXES,
  VARIANT_NAME_MAX,
  axesOf,
  isVariantSet,
  labelOf,
  matchLayer,
  ownRecord,
  setOfVariant,
  variantSetInfo,
  type VariantSetInfo,
} from "../model/componentVariants.ts";
import { MAX_COMPONENT_PROPS, MAX_SWAP_PREFERRED, SWAPPABLE_OWN, bindingOwnerOf, propIdFrom, swapCandidates } from "../model/componentProps.ts";
import { newId } from "../model/id.ts";
import { isFreeChild } from "../model/layout.ts";
import { collectIds, locate, walk, type Located } from "../model/tree.ts";
import type { ComponentPropDef, ComponentPropType, JavDocument, JavNode, PropBinding, PropValue, VariantSetAxis } from "../model/types.ts";
import { MAX_OPS_PER_BATCH } from "./limits.ts";
import type { Op } from "./ops.ts";

/**
 * Lotes del editor para conjuntos de variantes y propiedades de componente (spec 031 · D12.2–4, D13, D15).
 * Puro: cada función devuelve el lote (y qué seleccionar después) o el motivo con el copy de «Experiencia».
 * La validación final es la de siempre (`applyOps` → `checkVariantSets` / `checkComponentProps`); aquí solo se
 * evita proponer lo que esas reglas rechazarían y se calcula lo que la persona no debería escribir a mano.
 */

export type EditPlan = { ops: Op[]; select?: string } | { problem: string };

// Motivos (copy exacto de la spec, «Experiencia»).
export const NOT_IN_SET_PROBLEM = "Elige componentes que no estén ya en un conjunto";
export const SAME_PARENT_PROBLEM = "Elige componentes del mismo contenedor";
export const ONE_AXIS_PROBLEM = "Un conjunto necesita al menos una propiedad de variante";
export const NO_OTHER_COMPONENTS = "No hay otros componentes en el documento";
export const SWAP_OWN_CHANGES = "Quita sus cambios propios para hacerla intercambiable";
export const MAX_PROPS_PROBLEM = `Máximo ${MAX_COMPONENT_PROPS} propiedades`;
export const MAX_PREFERRED_PROBLEM = `Máximo ${MAX_SWAP_PREFERRED} preferidos`;
export const MAX_VARIANTS_PROBLEM = `Máximo ${MAX_SET_VARIANTS} variantes`;
export const EMPTY_SET_NOTE = "El conjunto no tiene variantes";
// Motivos que la spec no fija (topes del esquema y casos que el editor no ofrece): mismo tono.
export const MAX_AXES_PROBLEM = `Máximo ${MAX_VARIANT_AXES} propiedades de variante`;
export const MAX_VALUES_PROBLEM = `Máximo ${MAX_AXIS_VALUES} valores por propiedad de variante`;
export const LAST_VALUE_PROBLEM = "Una propiedad de variante necesita al menos un valor";
export const PICK_COMPONENTS_PROBLEM = "Elige al menos dos componentes";
export const INSIDE_COMPONENT_PROBLEM = "Un conjunto de variantes va fuera de los componentes";

/** «Ya existe «sm · hover»». */
export const comboExists = (combo: string) => `Ya existe «${combo}»`;
/** «Quitarla dejaría variantes repetidas: «A» y «B»». */
export const repeatedProblem = (a: string, b: string) => `Quitarla dejaría variantes repetidas: «${a}» y «${b}»`;
/** «3 variantes usan «lg»; cámbialas antes» (en singular con una). */
export const valueInUse = (n: number, value: string) =>
  n === 1 ? `1 variante usa «${value}»; cámbiala antes` : `${n} variantes usan «${value}»; cámbialas antes`;

// Valores nuevos por defecto (spec 031 · «Experiencia»).
export const NEW_AXIS_NAME = "Propiedad";
export const NEW_AXIS_VALUE = "Predeterminado";
export const COMBINE_AXIS = { id: "variante", name: "Variante" } as const;
export const NEW_PROP_NAME: Record<ComponentPropType, string> = { boolean: "Visible", text: "Texto", swap: "Componente" };
const NEW_VALUE_NAME = "Valor";
/**
 * Frame del conjunto (D13): una fila, hueco y margen de 24, mide lo que su contenido y sin relleno. Sin `wrap`
 * (desvío de D13, que decía `wrap: true`): un frame `hug` que se ajusta no tiene ancho del que partir y el
 * canvas apilaba una variante por fila, invadiendo los frames de debajo.
 */
const SET_FRAME = { type: "frame", layout: "horizontal", gap: 24, padding: 24, width: "hug", height: "hug" } as const;

const BIND_EXPECTED: Record<keyof PropBinding, ComponentPropType> = { visible: "boolean", text: "text", ref: "swap" };
const TYPE_LABEL: Record<ComponentPropType, string> = { boolean: "booleana", text: "de texto", swap: "de intercambio" };

const problem = (text: string): EditPlan => ({ problem: text });
const NOTHING: EditPlan = { ops: [] };

/** Un lote cabe en `MAX_OPS_PER_BATCH`: si no, el motivo (todo o nada, como cualquier lote). */
function plan(ops: Op[], select?: string): EditPlan {
  if (ops.length > MAX_OPS_PER_BATCH) return problem(`Son demasiados cambios para un solo paso (${ops.length}; máximo ${MAX_OPS_PER_BATCH})`);
  return select ? { ops, select } : { ops };
}

const update = (id: string, props: Record<string, unknown>): Op => ({ op: "update", id, props });
function withAxes(set: JavNode, axes: VariantSetAxis[]) {
  const states = normalizeInteractiveStates(set.variantSet?.states, axes);
  return { axes, ...(states ? { states } : {}) };
}

/** Nombre de una línea y como mucho `max` caracteres; "" si no queda nada. */
function cleanName(raw: string, max = VARIANT_NAME_MAX): string {
  return String(raw)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** `base`, o `base 2`, `base 3`… que no esté en `taken` (recortando la base para no pasar de 40). */
function uniqueName(base: string, taken: ReadonlySet<string>, from = 2): string {
  if (!taken.has(base)) return base;
  for (let n = from; ; n++) {
    const suffix = ` ${n}`;
    const name = `${base.slice(0, VARIANT_NAME_MAX - suffix.length).trim()}${suffix}`;
    if (!taken.has(name)) return name;
  }
}

/** Combinación legible en el orden de los ejes: «sm · hover». */
export function comboLabel(axes: readonly VariantSetAxis[], values: Readonly<Record<string, string>>): string {
  return axes.map((a) => (Object.hasOwn(values, a.id) ? values[a.id] : "")).join(" · ");
}

const comboKey = (axes: readonly VariantSetAxis[], values: Readonly<Record<string, string>>) =>
  JSON.stringify(axes.map((a) => (Object.hasOwn(values, a.id) ? values[a.id] : null)));

/** Nodos desde la raíz de su página hasta `id` (incluido), o null. */
function pathTo(doc: JavDocument, id: string): JavNode[] | null {
  const stack: JavNode[] = [];
  const visit = (nodes: JavNode[]): boolean => {
    for (const n of nodes) {
      stack.push(n);
      if (n.id === id || (n.children && visit(n.children))) return true;
      stack.pop();
    }
    return false;
  };
  for (const page of doc.pages) if (visit(page.children)) return stack;
  return null;
}

/** ¿Hay un componente o una instancia por encima de `id`? (un conjunto va fuera de los componentes). */
function insideComponent(doc: JavDocument, id: string): boolean {
  const path = pathTo(doc, id);
  return !!path && path.slice(0, -1).some((n) => n.reusable || n.type === "instance");
}

/** Componente suelto: `reusable` y no variante de un conjunto. */
export function isStandaloneComponent(doc: JavDocument, node: JavNode | null | undefined): boolean {
  return !!node && node.reusable === true && !setOfVariant(doc, node.id);
}

function defsOf(owner: JavNode): ComponentPropDef[] {
  return Array.isArray(owner.componentProps) ? owner.componentProps.filter((d) => !!d && typeof d === "object" && typeof d.id === "string") : [];
}

/** Ids ocupados en un dueño: ejes (si es conjunto) y propiedades. */
function takenIds(owner: JavNode): Set<string> {
  return new Set([...axesOf(owner).map((a) => a.id), ...defsOf(owner).map((d) => d.id)]);
}

/** Dueño de propiedades a partir de un componente, una variante o un conjunto. */
function ownerFrom(doc: JavDocument, id: string): JavNode | null {
  const node = locate(doc, id)?.node;
  if (!node) return null;
  if (isVariantSet(node)) return node;
  if (!node.reusable) return null;
  return setOfVariant(doc, id) ?? node;
}

/** Componentes de un dueño: las variantes de un conjunto o el propio componente. */
function ownerComponents(owner: JavNode): JavNode[] {
  if (isVariantSet(owner)) return (owner.children ?? []).filter((c) => c.reusable);
  return owner.reusable ? [owner] : [];
}

/** Copia profunda con ids nuevos en todo el subárbol (para poder seleccionarla tras el lote). */
function cloneFresh(node: JavNode, taken: Set<string>): JavNode {
  const copy = cloneDocumentData(node);
  const ids = new Map<string, string>();
  const renew = (n: JavNode) => {
    const old = n.id;
    n.id = newId(taken);
    ids.set(old, n.id);
    for (const c of n.children ?? []) renew(c);
  };
  renew(copy);
  remapPrototype([copy], ids);
  remapMotion([copy], ids);
  // U11: los requisitos siguen a sus capas copiadas (sin huérfanos falsos).
  walk([copy], (n) => { if (n.devRequirements) n.devRequirements = remapRequirements(n.devRequirements, ids); });
  // U10: el recibo de importación señala los marcadores de la copia, no los del original.
  walk([copy], (n) => { if (n.importReceipt) n.importReceipt = remapReceipt(n.importReceipt, ids); });
  return copy;
}

/** Destino de un `insert` en el sitio de `found`: su padre, o la raíz de su página. */
const containerOf = (found: Located) => (found.parent ? { parent: found.parent.id } : { parent: null, page: found.page.id });

/** Props del frame conjunto en el sitio de `first`: posición propia si allí se coloca con x/y. */
function setFrameAt(found: Located, id: string, name: string, axes: VariantSetAxis[], props: ComponentPropDef[]): Record<string, unknown> {
  const node: Record<string, unknown> = { id, name, ...SET_FRAME, variantSet: { axes } };
  if (props.length) node.componentProps = props;
  if (isFreeChild(found.node, found.parent)) {
    if (found.node.x !== undefined) node.x = found.node.x;
    if (found.node.y !== undefined) node.y = found.node.y;
    if (found.node.absolute) node.absolute = true;
  }
  return node;
}

/** Al entrar en el conjunto (auto layout): sin x/y ni `absolute`; sus propiedades pasan al conjunto. */
function intoSetProps(node: JavNode, variant: Record<string, string>): Record<string, unknown> {
  const props: Record<string, unknown> = { variant };
  if (node.x !== undefined) props.x = null;
  if (node.y !== undefined) props.y = null;
  if (node.absolute !== undefined) props.absolute = null;
  if (node.componentProps !== undefined) props.componentProps = null;
  return props;
}

/** Propiedades de varios componentes juntas (la primera con cada id gana). */
function mergedProps(nodes: readonly JavNode[]): ComponentPropDef[] {
  const out: ComponentPropDef[] = [];
  for (const n of nodes) for (const d of defsOf(n)) if (!out.some((o) => o.id === d.id)) out.push(cloneDocumentData(d));
  return out.slice(0, MAX_COMPONENT_PROPS);
}

/** Por qué no se pueden combinar `ids` como variantes, o null. */
export function combineProblem(doc: JavDocument, ids: readonly string[]): string | null {
  const unique = [...new Set(ids)];
  if (unique.length < 2) return PICK_COMPONENTS_PROBLEM;
  const located = unique.map((id) => locate(doc, id));
  if (located.some((l) => !l || !l.node.reusable)) return PICK_COMPONENTS_PROBLEM;
  if (located.some((l) => setOfVariant(doc, l!.node.id))) return NOT_IN_SET_PROBLEM;
  const parents = new Set(located.map((l) => l!.parent?.id ?? `page:${l!.page.id}`));
  if (parents.size > 1) return SAME_PARENT_PROBLEM;
  if (insideComponent(doc, unique[0])) return INSIDE_COMPONENT_PROBLEM;
  if (unique.length > MAX_SET_VARIANTS) return MAX_VARIANTS_PROBLEM;
  if (unique.length > MAX_AXIS_VALUES) return MAX_VALUES_PROBLEM;
  return null;
}

/**
 * «Combinar como variantes» (D13): un frame conjunto en el sitio del primero (en orden de capas), con los
 * componentes dentro en ese orden y el eje «Variante» con sus nombres (repetidos → «Nombre 2»). Selecciona el conjunto.
 */
export function combineAsVariantsOps(doc: JavDocument, ids: string[]): EditPlan {
  const blocked = combineProblem(doc, ids);
  if (blocked) return problem(blocked);
  const located = [...new Set(ids)].map((id) => locate(doc, id)!).sort((a, b) => a.index - b.index);
  const first = located[0];
  const names = new Set<string>();
  const values = located.map((l) => {
    const name = uniqueName(cleanName(labelOf(l.node)) || l.node.id, names);
    names.add(name);
    return name;
  });
  const axisId = propIdFrom(COMBINE_AXIS.name, new Set(mergedProps(located.map((l) => l.node)).map((d) => d.id)));
  const axis: VariantSetAxis = { id: axisId, name: COMBINE_AXIS.name, values };
  const setId = newId(collectIds(doc));
  const setName = cleanName(labelOf(first.node), 200) || "Variantes";
  const ops: Op[] = [
    { op: "insert", ...containerOf(first), index: first.index, node: setFrameAt(first, setId, setName, [axis], mergedProps(located.map((l) => l.node))) },
  ];
  for (const l of located) ops.push({ op: "move", id: l.node.id, parent: setId });
  located.forEach((l, i) => ops.push(update(l.node.id, intoSetProps(l.node, { [axisId]: values[i] }))));
  return plan(ops, setId);
}

/** Variante de la que parte «Añadir variante» en un conjunto: la última válida en orden de capas. */
function sourceOf(info: VariantSetInfo, compId: string | null) {
  return info.variants.find((v) => v.id === compId) ?? info.variants[info.variants.length - 1] ?? null;
}

/**
 * Combinación de la variante nueva (spec · «Experiencia»): el primer valor libre del último eje partiendo de
 * `from`; si no queda, «Variante N» nuevo en el primer eje. `added` = valor añadido al primer eje, si hace falta.
 */
export function nextCombination(info: VariantSetInfo, from: Readonly<Record<string, string>>): { values: Record<string, string>; added: string | null } | { problem: string } {
  const axes = info.def.axes;
  const used = new Set(info.variants.map((v) => comboKey(axes, v.values)));
  const last = axes[axes.length - 1];
  if (!last) return { problem: ONE_AXIS_PROBLEM };
  for (const value of last.values) {
    const values = { ...from, [last.id]: value };
    if (!used.has(comboKey(axes, values))) return { values, added: null };
  }
  const firstAxis = axes[0];
  if (firstAxis.values.length >= MAX_AXIS_VALUES) return { problem: MAX_VALUES_PROBLEM };
  const added = uniqueName(`Variante ${info.variants.length + 1}`, new Set(firstAxis.values), info.variants.length + 2);
  return { values: { ...from, [firstAxis.id]: added }, added };
}

/** Por qué «Añadir variante» no aplica a `id` (componente suelto, variante o conjunto), o null. */
export function addVariantProblem(doc: JavDocument, id: string): string | null {
  const plan = addVariantOps(doc, id);
  return "problem" in plan ? plan.problem : null;
}

/**
 * «Añadir variante» (D12.2, D13). Sobre un componente suelto crea el conjunto alrededor (eje «Propiedad» con
 * «Predeterminado») y una segunda variante; sobre una variante o un conjunto, duplica la variante (la última
 * en un conjunto) con la siguiente combinación libre. Selecciona la variante nueva.
 */
export function addVariantOps(doc: JavDocument, compOrSetId: string): EditPlan {
  const found = locate(doc, compOrSetId);
  if (!found) return problem(`nodo "${compOrSetId}" no existe`);
  const node = found.node;
  const taken = collectIds(doc);

  if (isStandaloneComponent(doc, node)) {
    if (insideComponent(doc, node.id)) return problem(INSIDE_COMPONENT_PROBLEM);
    const props = defsOf(node);
    const axisId = propIdFrom(NEW_AXIS_NAME, new Set(props.map((d) => d.id)));
    const second = uniqueName("Variante 2", new Set([NEW_AXIS_VALUE]));
    const axis: VariantSetAxis = { id: axisId, name: NEW_AXIS_NAME, values: [NEW_AXIS_VALUE, second] };
    const setId = newId(taken);
    const copy = cloneFresh(node, taken);
    const copyName = uniqueName(`${cleanName(labelOf(node), 200)} 2`, new Set());
    Object.assign(copy, intoSetCopy(copy, { [axisId]: second }, copyName));
    const ops: Op[] = [
      { op: "insert", ...containerOf(found), index: found.index, node: setFrameAt(found, setId, cleanName(labelOf(node), 200) || node.id, [axis], props) },
      { op: "move", id: node.id, parent: setId },
      update(node.id, intoSetProps(node, { [axisId]: NEW_AXIS_VALUE })),
      { op: "insert", parent: setId, node: copy },
    ];
    return plan(ops, copy.id);
  }

  const set = isVariantSet(node) ? node : node.reusable ? setOfVariant(doc, node.id) : null;
  if (!set) return problem("Elige un componente o un conjunto de variantes");
  const info = variantSetInfo(doc, set.id);
  if (!info) return problem("Elige un componente o un conjunto de variantes");
  const comps = (set.children ?? []).filter((c) => c.reusable);
  if (comps.length >= MAX_SET_VARIANTS) return problem(MAX_VARIANTS_PROBLEM);
  const source = sourceOf(info, node === set ? null : node.id);
  if (!source) return problem(EMPTY_SET_NOTE);
  const next = nextCombination(info, source.values);
  if ("problem" in next) return problem(next.problem);
  const sourceNode = (set.children ?? []).find((c) => c.id === source.id)!;
  const siblingNames = new Set((set.children ?? []).map((c) => (typeof c.name === "string" ? c.name : "")));
  const copy = cloneFresh(sourceNode, taken);
  const name = uniqueName(cleanName(labelOf(sourceNode), 200) || sourceNode.id, siblingNames);
  Object.assign(copy, intoSetCopy(copy, next.values, name));
  const ops: Op[] = [];
  if (next.added !== null) {
    const axes = info.def.axes.map((a, i) => (i === 0 ? { ...a, values: [...a.values, next.added!] } : a));
    ops.push(update(set.id, { variantSet: withAxes(set, axes) }));
  }
  const index = (set.children ?? []).indexOf(sourceNode) + 1;
  ops.push({ op: "insert", parent: set.id, index, node: copy });
  return plan(ops, copy.id);
}

/** La copia de una variante: componente, con su combinación y nombre, sin posición propia ni propiedades. */
function intoSetCopy(copy: JavNode, variant: Record<string, string>, name: string): Partial<JavNode> {
  delete copy.x;
  delete copy.y;
  delete copy.absolute;
  delete copy.componentProps;
  return { reusable: true, variant, name };
}

/** El conjunto `setId` con sus ejes, o el motivo. */
function setWithAxes(doc: JavDocument, setId: string): { set: JavNode; info: VariantSetInfo; axes: VariantSetAxis[] } | { problem: string } {
  const set = locate(doc, setId)?.node;
  const info = set ? variantSetInfo(doc, setId) : null;
  if (!set || !info) return { problem: `"${setId}" no es un conjunto de variantes` };
  return { set, info, axes: info.def.axes.map((a) => ({ ...a, values: [...a.values] })) };
}

/** Variantes (componentes hijos del conjunto) con su registro `variant` propio. */
function variantNodes(set: JavNode): JavNode[] {
  return (set.children ?? []).filter((c) => c.reusable);
}

const variantRecord = (n: JavNode): Record<string, string> => {
  const raw = ownRecord(n.variant);
  const out: Record<string, string> = {};
  if (raw) for (const k of Object.keys(raw)) if (typeof raw[k] === "string") out[k] = raw[k] as string;
  return out;
};

/** «Añadir propiedad de variante»: eje «Propiedad» con «Predeterminado» en todas las variantes. */
export function addAxisOps(doc: JavDocument, setId: string): EditPlan {
  const found = setWithAxes(doc, setId);
  if ("problem" in found) return problem(found.problem);
  const { set, axes } = found;
  if (axes.length >= MAX_VARIANT_AXES) return problem(MAX_AXES_PROBLEM);
  const id = propIdFrom(NEW_AXIS_NAME, takenIds(set));
  const name = uniqueName(NEW_AXIS_NAME, new Set(axes.map((a) => a.name)));
  const ops: Op[] = [update(set.id, { variantSet: withAxes(set, [...axes, { id, name, values: [NEW_AXIS_VALUE] }]) })];
  for (const v of variantNodes(set)) ops.push(update(v.id, { variant: { ...variantRecord(v), [id]: NEW_AXIS_VALUE } }));
  return plan(ops);
}

/** Renombrar un eje: solo su `name` (el id es el de la prop React y no cambia). Vacío o igual: nada. */
export function renameAxisOps(doc: JavDocument, setId: string, axisId: string, name: string): EditPlan {
  const found = setWithAxes(doc, setId);
  if ("problem" in found) return problem(found.problem);
  const axis = found.axes.find((a) => a.id === axisId);
  if (!axis) return problem(`"${axisId}" no es una propiedad de variante`);
  const clean = cleanName(name);
  if (!clean || clean === axis.name) return NOTHING;
  return plan([update(setId, { variantSet: withAxes(found.set, found.axes.map((a) => (a.id === axisId ? { ...a, name: clean } : a))) })]);
}

/** Por qué no se puede quitar el eje `axisId`, o null. */
export function removeAxisProblem(info: VariantSetInfo, axisId: string): string | null {
  const axes = info.def.axes;
  if (axes.length <= 1) return ONE_AXIS_PROBLEM;
  const rest = axes.filter((a) => a.id !== axisId);
  const seen = new Map<string, string>();
  for (const v of info.variants) {
    const key = comboKey(rest, v.values);
    const other = seen.get(key);
    if (other !== undefined) return repeatedProblem(other, v.name);
    seen.set(key, v.name);
  }
  return null;
}

/** Quitar un eje: del conjunto y de cada variante (bloqueado con el último o si dejaría combinaciones repetidas). */
export function removeAxisOps(doc: JavDocument, setId: string, axisId: string): EditPlan {
  const found = setWithAxes(doc, setId);
  if ("problem" in found) return problem(found.problem);
  if (!found.axes.some((a) => a.id === axisId)) return problem(`"${axisId}" no es una propiedad de variante`);
  const blocked = removeAxisProblem(found.info, axisId);
  if (blocked) return problem(blocked);
  const ops: Op[] = [update(setId, { variantSet: withAxes(found.set, found.axes.filter((a) => a.id !== axisId)) })];
  for (const v of variantNodes(found.set)) {
    const record = variantRecord(v);
    if (!Object.hasOwn(record, axisId)) continue;
    delete record[axisId];
    ops.push(update(v.id, { variant: record }));
  }
  return plan(ops);
}

/** «Añadir valor»: «Valor N» libre al final del eje (ninguna variante lo usa todavía). */
export function addValueOps(doc: JavDocument, setId: string, axisId: string): EditPlan {
  const found = setWithAxes(doc, setId);
  if ("problem" in found) return problem(found.problem);
  const axis = found.axes.find((a) => a.id === axisId);
  if (!axis) return problem(`"${axisId}" no es una propiedad de variante`);
  if (axis.values.length >= MAX_AXIS_VALUES) return problem(MAX_VALUES_PROBLEM);
  const value = uniqueName(`${NEW_VALUE_NAME} ${axis.values.length + 1}`, new Set(axis.values), axis.values.length + 2);
  return plan([update(setId, { variantSet: withAxes(found.set, found.axes.map((a) => (a.id === axisId ? { ...a, values: [...a.values, value] } : a))) })]);
}

/** Renombrar un valor: en el eje y en todas las variantes que lo usan, en el mismo lote. Vacío o igual: nada. */
export function renameValueOps(doc: JavDocument, setId: string, axisId: string, from: string, to: string): EditPlan {
  const found = setWithAxes(doc, setId);
  if ("problem" in found) return problem(found.problem);
  const axis = found.axes.find((a) => a.id === axisId);
  if (!axis || !axis.values.includes(from)) return problem(`"${from}" no es un valor de "${axisId}"`);
  const clean = cleanName(to);
  if (!clean || clean === from) return NOTHING;
  if (axis.values.includes(clean)) return problem(comboExists(clean));
  const states = found.set.variantSet?.states;
  const renamed = states ? Object.fromEntries(Object.entries(states).map(([state, mapping]) => [state, Object.fromEntries(Object.entries(mapping).map(([id, value]) => [id, id === axisId && value === from ? clean : value]))])) : undefined;
  const ops: Op[] = [update(setId, { variantSet: { ...found.set.variantSet, axes: found.axes.map((a) => (a.id === axisId ? { ...a, values: a.values.map((v) => (v === from ? clean : v)) } : a)), ...(renamed ? { states: renamed } : {}) } })];
  for (const v of variantNodes(found.set)) {
    const record = variantRecord(v);
    if (record[axisId] === from) ops.push(update(v.id, { variant: { ...record, [axisId]: clean } }));
  }
  return plan(ops);
}

/** Por qué no se puede quitar `value` del eje, o null. */
export function removeValueProblem(info: VariantSetInfo, axisId: string, value: string): string | null {
  const axis = info.def.axes.find((a) => a.id === axisId);
  if (!axis) return null;
  const users = info.variants.filter((v) => v.values[axisId] === value).length;
  if (users > 0) return valueInUse(users, value);
  if (axis.values.length <= 1) return LAST_VALUE_PROBLEM;
  return null;
}

/** Quitar un valor del eje (bloqueado si alguna variante lo usa o si es el último). */
export function removeValueOps(doc: JavDocument, setId: string, axisId: string, value: string): EditPlan {
  const found = setWithAxes(doc, setId);
  if ("problem" in found) return problem(found.problem);
  const axis = found.axes.find((a) => a.id === axisId);
  if (!axis || !axis.values.includes(value)) return problem(`"${value}" no es un valor de "${axisId}"`);
  // Cuenta también las variantes con combinación inválida que lo usan: quitarlo las dejaría fuera del eje.
  const users = variantNodes(found.set).filter((v) => variantRecord(v)[axisId] === value).length;
  if (users > 0) return problem(valueInUse(users, value));
  if (axis.values.length <= 1) return problem(LAST_VALUE_PROBLEM);
  return plan([update(setId, { variantSet: withAxes(found.set, found.axes.map((a) => (a.id === axisId ? { ...a, values: a.values.filter((v) => v !== value) } : a))) })]);
}

/** Por qué la variante `compId` no puede tener `values` (otra ya tiene esa combinación), o null. */
export function variantValuesProblem(info: VariantSetInfo, compId: string, values: Readonly<Record<string, string>>): string | null {
  const axes = info.def.axes;
  const key = comboKey(axes, values);
  const other = info.variants.find((v) => v.id !== compId && comboKey(axes, v.values) === key);
  return other ? comboExists(comboLabel(axes, values)) : null;
}

/** «Propiedad de variante»: cambia valores de una variante (los que no se dan se conservan). */
export function setVariantValuesOps(doc: JavDocument, compId: string, values: Record<string, string>): EditPlan {
  const set = setOfVariant(doc, compId);
  const comp = locate(doc, compId)?.node;
  const info = set ? variantSetInfo(doc, set.id) : null;
  if (!set || !comp || !info) return problem(`«${comp ? labelOf(comp) : compId}» no es una variante`);
  const axes = info.def.axes;
  const current = variantRecord(comp);
  const next: Record<string, string> = {};
  for (const a of axes) {
    const wanted = Object.hasOwn(values, a.id) ? values[a.id] : current[a.id];
    if (typeof wanted !== "string" || !a.values.includes(wanted)) return problem(`«${wanted ?? ""}» no es un valor de «${a.name}»`);
    next[a.id] = wanted;
  }
  if (axes.every((a) => current[a.id] === next[a.id]) && Object.keys(current).length === axes.length) return NOTHING;
  const blocked = variantValuesProblem(info, compId, next);
  if (blocked) return problem(blocked);
  return plan([update(compId, { variant: next })]);
}

/** Por qué no se puede añadir una propiedad de `type` a `owner`, o null. */
function addPropProblem(doc: JavDocument, owner: JavNode, type: ComponentPropType): string | null {
  if (defsOf(owner).length >= MAX_COMPONENT_PROPS) return MAX_PROPS_PROBLEM;
  if (type === "swap" && firstSwapCandidate(doc, owner.id) === null) return NO_OTHER_COMPONENTS;
  return null;
}

/** El primer componente que un intercambio de `ownerId` puede pintar (sin el propio ni ciclos), o null. */
function firstSwapCandidate(doc: JavDocument, ownerId: string): string | null {
  const { preferred, others } = swapCandidates(doc, ownerId, "");
  return (preferred[0] ?? others[0])?.id ?? null;
}

/** Motivo de cada tipo en el menú «Añadir propiedad» del dueño (`id`: componente suelto, variante o conjunto). */
export function addPropBlockers(doc: JavDocument, id: string): Record<ComponentPropType, string | null> {
  const owner = ownerFrom(doc, id);
  if (!owner) return { boolean: MAX_PROPS_PROBLEM, text: MAX_PROPS_PROBLEM, swap: MAX_PROPS_PROBLEM };
  return { boolean: addPropProblem(doc, owner, "boolean"), text: addPropProblem(doc, owner, "text"), swap: addPropProblem(doc, owner, "swap") };
}

/** Definición nueva con nombre libre entre las del dueño e id camelCase sin chocar con ejes ni propiedades. */
function newDef(owner: JavNode, type: ComponentPropType, name: string, value: PropValue): ComponentPropDef {
  const clean = cleanName(name) || NEW_PROP_NAME[type];
  const unique = uniqueName(clean, new Set(defsOf(owner).map((d) => d.name)));
  const id = propIdFrom(unique, takenIds(owner));
  if (type === "boolean") return { id, name: unique, type, default: value === true };
  return { id, name: unique, type, default: String(value) };
}

/** «Añadir propiedad» (menú de «Propiedades»): «Visible» (true), «Texto» o «Componente» (el primer candidato). */
export function addPropOps(doc: JavDocument, ownerId: string, type: ComponentPropType): EditPlan {
  const owner = ownerFrom(doc, ownerId);
  if (!owner) return problem(`«${ownerId}» no es un componente ni un conjunto de variantes`);
  const blocked = addPropProblem(doc, owner, type);
  if (blocked) return problem(blocked);
  const value: PropValue = type === "boolean" ? true : type === "text" ? NEW_PROP_NAME.text : firstSwapCandidate(doc, owner.id)!;
  const def = newDef(owner, type, NEW_PROP_NAME[type], value);
  return plan([update(owner.id, { componentProps: [...defsOf(owner), def] })]);
}

/** Capa que se puede vincular: dentro de un componente (no su raíz ni un componente anidado), fuera de instancias. */
function bindableLayer(doc: JavDocument, layerId: string): { layer: JavNode; owner: JavNode; comp: JavNode } | null {
  if (layerId.includes("/")) return null;
  const path = pathTo(doc, layerId);
  if (!path) return null;
  const layer = path[path.length - 1];
  if (layer.reusable) return null;
  const owner = bindingOwnerOf(doc, layerId);
  if (!owner) return null;
  let comp: JavNode | null = null;
  for (let i = path.length - 2; i >= 0 && !comp; i--) if (path[i].reusable) comp = path[i];
  return comp ? { layer, owner, comp } : null;
}

/** ¿La instancia tiene cambios propios que no admite una intercambiable? (D3) */
export function hasOwnChanges(node: JavNode): boolean {
  return Object.keys(node).some((k) => !SWAPPABLE_OWN.has(k) && (k !== "children" || (node.children?.length ?? 0) > 0));
}

/** Por qué la capa no admite vincular `field`, o null. */
export function bindFieldProblem(layer: JavNode, field: keyof PropBinding): string | null {
  if (field === "text" && layer.type !== "text") return `bind.text: solo un texto puede vincular su contenido (tipo "${layer.type}")`;
  if (field === "ref") {
    if (layer.type !== "instance") return `bind.ref: solo una instancia puede ser intercambiable (tipo "${layer.type}")`;
    if (hasOwnChanges(layer)) return SWAP_OWN_CHANGES;
  }
  return null;
}

/** Valor actual de la capa para `field` (default al crear una propiedad desde ella). */
function layerValue(layer: JavNode, field: keyof PropBinding): PropValue {
  if (field === "visible") return layer.visible !== false;
  if (field === "text") return typeof layer.text === "string" ? layer.text : "";
  return typeof layer.ref === "string" ? layer.ref : "";
}

/** Cambio que deja la capa pintando `value` en `field` (D7: el principal se pinta con el valor de la capa). */
function valuePatch(field: keyof PropBinding, value: PropValue): Record<string, unknown> {
  if (field === "visible") return { visible: value === false ? false : null };
  if (field === "text") return { text: String(value) };
  return { ref: String(value) };
}

/**
 * Capas a vincular: la elegida y, en un conjunto, la del mismo camino (y tipo) en las demás variantes. Las que
 * no admiten el campo (una anidada con cambios propios) se quedan fuera: la regla del lote las rechazaría.
 */
function layersToBind(doc: JavDocument, layerId: string, field: keyof PropBinding): { layer: JavNode; owner: JavNode; layers: JavNode[] } | { problem: string } {
  const found = bindableLayer(doc, layerId);
  if (!found) return { problem: "Solo las capas de dentro de un componente se vinculan" };
  const blocked = bindFieldProblem(found.layer, field);
  if (blocked) return { problem: blocked };
  const layers = [found.layer];
  if (isVariantSet(found.owner)) {
    for (const other of ownerComponents(found.owner)) {
      if (other === found.comp) continue;
      const match = matchLayer(found.comp, layerId, other);
      const node = match ? locate(doc, match)?.node : null;
      if (node && !bindFieldProblem(node, field)) layers.push(node);
    }
  }
  return { layer: found.layer, owner: found.owner, layers };
}

const bindRecord = (n: JavNode): PropBinding => {
  const raw = ownRecord(n.bind);
  const out: PropBinding = {};
  if (raw) for (const f of ["visible", "text", "ref"] as const) if (typeof raw[f] === "string") out[f] = raw[f] as string;
  return out;
};

/** `bind` con `field` → `propId` (o sin él); null si queda vacío. */
function withBind(n: JavNode, field: keyof PropBinding, propId: string | null): PropBinding | null {
  const next = bindRecord(n);
  if (propId === null) delete next[field];
  else next[field] = propId;
  return Object.keys(next).length ? next : null;
}

/**
 * «Nueva propiedad…» / «Crear propiedad de …» (D12.4, D13): propiedad con nombre = el de la capa y default =
 * su valor, vinculada a la capa y a sus equivalentes en las demás variantes (que pasan a pintar ese valor).
 */
export function createPropFromLayerOps(doc: JavDocument, layerId: string, field: keyof PropBinding): EditPlan {
  const found = layersToBind(doc, layerId, field);
  if ("problem" in found) return problem(found.problem);
  const { layer, owner, layers } = found;
  if (defsOf(owner).length >= MAX_COMPONENT_PROPS) return problem(MAX_PROPS_PROBLEM);
  const type = BIND_EXPECTED[field];
  const value = layerValue(layer, field);
  const def = newDef(owner, type, labelOf(layer), value);
  const ops: Op[] = [update(owner.id, { componentProps: [...defsOf(owner), def] })];
  for (const n of layers) {
    const props: Record<string, unknown> = { bind: withBind(n, field, def.id) };
    if (n !== layer) Object.assign(props, valuePatch(field, value));
    ops.push(update(n.id, props));
  }
  return plan(ops);
}

/**
 * «Editar propiedad»: nombre, default (y las capas vinculadas pasan a pintarlo, D7) o preferidos (máx. 8).
 * Sin cambios reales: nada.
 */
export function editPropOps(
  doc: JavDocument,
  ownerId: string,
  propId: string,
  patch: { name?: string; default?: PropValue; preferred?: string[] },
): EditPlan {
  const owner = ownerFrom(doc, ownerId);
  if (!owner) return problem(`«${ownerId}» no es un componente ni un conjunto de variantes`);
  const defs = defsOf(owner);
  const def = defs.find((d) => d.id === propId);
  if (!def) return problem(`"${propId}" no es una propiedad de «${labelOf(owner)}»`);
  const next = cloneDocumentData(def) as ComponentPropDef;
  const ops: Op[] = [];
  if (patch.name !== undefined) {
    const clean = cleanName(patch.name);
    // Libre entre las demás (como `newDef`): dos con el mismo nombre harían ambiguo `setInstance` por nombre.
    if (clean) next.name = uniqueName(clean, new Set(defs.filter((d) => d.id !== propId).map((d) => d.name)));
  }
  if (patch.preferred !== undefined) {
    if (next.type !== "swap") return problem(`"${propId}" no es una propiedad de intercambio`);
    const list = [...new Set(patch.preferred)];
    if (list.length > MAX_SWAP_PREFERRED) return problem(MAX_PREFERRED_PROBLEM);
    if (list.length) next.preferred = list;
    else delete next.preferred;
  }
  if (patch.default !== undefined) {
    const value = patch.default;
    if (next.type === "boolean") {
      if (typeof value !== "boolean") return problem(`"${propId}" espera true o false`);
      next.default = value;
    } else {
      if (typeof value !== "string") return problem(`"${propId}" espera un texto`);
      next.default = value;
    }
    if (value !== def.default) {
      const field = (Object.keys(BIND_EXPECTED) as (keyof PropBinding)[]).find((f) => BIND_EXPECTED[f] === def.type)!;
      for (const comp of ownerComponents(owner)) {
        walk(comp.children ?? [], (n) => {
          if (bindRecord(n)[field] === propId) ops.push(update(n.id, valuePatch(field, value)));
        });
      }
    }
  }
  if (JSON.stringify(next) === JSON.stringify(def)) return NOTHING;
  ops.unshift(update(owner.id, { componentProps: defs.map((d) => (d.id === propId ? next : d)) }));
  return plan(ops);
}

/** «Quitar propiedad»: la definición, sus vínculos (en todas las variantes) y los valores de sus instancias. */
export function removePropOps(doc: JavDocument, ownerId: string, propId: string): EditPlan {
  const owner = ownerFrom(doc, ownerId);
  if (!owner) return problem(`«${ownerId}» no es un componente ni un conjunto de variantes`);
  const defs = defsOf(owner);
  if (!defs.some((d) => d.id === propId)) return problem(`"${propId}" no es una propiedad de «${labelOf(owner)}»`);
  const rest = defs.filter((d) => d.id !== propId);
  const ops: Op[] = [update(owner.id, { componentProps: rest.length ? rest : null })];
  const comps = new Set(ownerComponents(owner).map((c) => c.id));
  for (const comp of ownerComponents(owner)) {
    walk(comp.children ?? [], (n) => {
      const bind = bindRecord(n);
      const fields = (Object.keys(bind) as (keyof PropBinding)[]).filter((f) => bind[f] === propId);
      if (!fields.length) return;
      for (const f of fields) delete bind[f];
      ops.push(update(n.id, { bind: Object.keys(bind).length ? bind : null }));
    });
  }
  for (const page of doc.pages) {
    walk(page.children, (n) => {
      if (n.type !== "instance" || typeof n.ref !== "string" || !comps.has(n.ref)) return;
      const values = ownRecord(n.propValues);
      if (!values || !Object.hasOwn(values, propId)) return;
      const left: Record<string, unknown> = {};
      for (const k of Object.keys(values)) if (k !== propId) left[k] = values[k];
      ops.push(update(n.id, { propValues: Object.keys(left).length ? left : null }));
    });
  }
  return plan(ops);
}

/**
 * «Vincular propiedad» (D12.4): `field` de la capa → `propId` (o «Ninguna» con null), también en las capas
 * equivalentes de las demás variantes. Al vincular, las capas pasan a pintar el default (D7: principal = default).
 */
export function bindOps(doc: JavDocument, layerId: string, field: keyof PropBinding, propId: string | null): EditPlan {
  if (propId === null) {
    const found = bindableLayer(doc, layerId);
    if (!found) return problem("Solo las capas de dentro de un componente se vinculan");
    const layers = [found.layer];
    if (isVariantSet(found.owner)) {
      for (const other of ownerComponents(found.owner)) {
        if (other === found.comp) continue;
        const match = matchLayer(found.comp, layerId, other);
        const node = match ? locate(doc, match)?.node : null;
        if (node) layers.push(node);
      }
    }
    const current = bindRecord(found.layer)[field];
    const ops: Op[] = [];
    for (const n of layers) {
      // En las demás variantes solo se suelta el mismo vínculo, no otro que la persona puso aparte.
      if (n === found.layer ? current === undefined : bindRecord(n)[field] !== current) continue;
      ops.push(update(n.id, { bind: withBind(n, field, null) }));
    }
    return plan(ops);
  }
  const found = layersToBind(doc, layerId, field);
  if ("problem" in found) return problem(found.problem);
  const def = defsOf(found.owner).find((d) => d.id === propId);
  if (!def) return problem(`"${propId}" no es una propiedad de «${labelOf(found.owner)}»`);
  if (def.type !== BIND_EXPECTED[field]) return problem(`"${propId}" es una propiedad ${TYPE_LABEL[def.type]}; usa una ${TYPE_LABEL[BIND_EXPECTED[field]]}`);
  const ops: Op[] = [];
  for (const n of found.layers) {
    const already = bindRecord(n)[field] === propId;
    const value = layerValue(n, field);
    const props: Record<string, unknown> = already ? {} : { bind: withBind(n, field, propId) };
    if (value !== def.default) Object.assign(props, valuePatch(field, def.default));
    if (Object.keys(props).length) ops.push(update(n.id, props));
  }
  return plan(ops);
}
