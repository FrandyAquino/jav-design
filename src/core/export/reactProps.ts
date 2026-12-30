// Variantes y propiedades en la exportación React (spec 031 · D9). Un conjunto de variantes es una sola función con
// props tipadas (ejes como unión de literales, `componentProps`, slots y `className`); un componente suelto con
// `componentProps` gana esas props en su firma. Aquí vive la parte pura (qué props hay, sus tipos, alias, ramas y
// atributos de la llamada); `exportReact.ts` solo engancha el pintado de capas.
import { locate } from "../model/tree.ts";
import { ownRecord, setOfVariant, variantSetInfo, type ComponentVariantInfo } from "../model/componentVariants.ts";
import { propDefsOf, propOwnerOf, PROP_ID, RESERVED_PROP_IDS, MAX_PROP_TEXT, swapCycle } from "../model/componentProps.ts";
import { slotsOf, type SlotInfo } from "../model/slots.ts";
import type { ComponentPropDef, JavDocument, JavNode, VariantSetAxis } from "../model/types.ts";

/**
 * Id que puede ir tal cual al código como nombre de prop: el patrón de T1 y fuera de las palabras reservadas. El
 * documento ya lo valida; se vuelve a mirar aquí porque es un identificador que acaba en el código generado.
 */
export const safePropId = (id: unknown): id is string => typeof id === "string" && PROP_ID.test(id) && !RESERVED_PROP_IDS.has(id);

/** Identificador JS para un alias local (`IconSwap`). */
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Capa vinculada: a qué propiedad y en qué componente (variante) está. */
export interface BoundLayer {
  prop: string;
  comp: string;
}

/** Lo que el exportador necesita de las variantes y propiedades de un componente (o de su conjunto). */
export interface PropModel {
  /** Nodo dueño: el conjunto (si `setId`) o el propio componente. */
  owner: JavNode;
  /** Id del conjunto si el componente es una variante válida de uno con ejes exportables. */
  setId?: string;
  axes: VariantSetAxis[];
  /** Variantes en orden de capas; la primera es la predeterminada. Vacío fuera de un conjunto. */
  variants: ComponentVariantInfo[];
  /** Componentes que escribe la función: las variantes o el propio componente. */
  comps: JavNode[];
  /** Propiedades exportables (ids seguros, sin repetir ni chocar con un eje). */
  props: ComponentPropDef[];
  boundText: Map<string, BoundLayer>;
  boundVisible: Map<string, BoundLayer>;
  boundSwap: Map<string, BoundLayer>;
}

/** Ejes con ids exportables y sin repetir; null si alguno no lo es (el conjunto no sale como función). */
function exportableAxes(axes: readonly VariantSetAxis[]): VariantSetAxis[] | null {
  const seen = new Set<string>();
  for (const a of axes) {
    if (!safePropId(a.id) || seen.has(a.id) || a.values.length === 0) return null;
    seen.add(a.id);
  }
  return axes.length ? [...axes] : null;
}

/** Recorre las capas vinculables de `comp` (sin entrar en componentes ni en instancias anidadas), como T1. */
function eachLayer(comp: JavNode, fn: (n: JavNode) => void) {
  const stack: JavNode[] = [...(comp.children ?? [])].reverse();
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.reusable) continue;
    fn(n);
    if (n.type === "instance" || !n.children) continue;
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
  }
}

/**
 * Modelo de `compId`, o null si no tiene variantes ni propiedades (sale exactamente como antes de la spec 031).
 * Una variante de un conjunto con ejes o variantes inutilizables (documento manipulado) también da null.
 */
export function propModel(doc: JavDocument, compId: string): PropModel | null {
  const comp = locate(doc, compId)?.node;
  if (!comp?.reusable) return null;
  const set = setOfVariant(doc, compId);
  const info = set ? variantSetInfo(doc, set.id) : null;
  const axes = info ? exportableAxes(info.def.axes) : null;
  const inSet = !!(info && axes && info.variants.some((v) => v.id === compId));
  const owner = inSet ? set! : comp;
  // Una variante fuera del conjunto exportable no hereda sus propiedades: se escribe sola, sin ellas.
  const defs = inSet || propOwnerOf(doc, compId) === comp ? propDefsOf(doc, compId) : [];
  const taken = new Set<string>(inSet ? axes!.map((a) => a.id) : []);
  const props: ComponentPropDef[] = [];
  for (const d of defs) {
    if (!safePropId(d.id) || taken.has(d.id) || !validDefault(doc, d)) continue;
    taken.add(d.id);
    props.push(d);
  }
  if (!inSet && props.length === 0) return null;
  const comps = inSet ? info!.variants.map((v) => locate(doc, v.id)!.node) : [comp];
  const byId = new Map(props.map((p) => [p.id, p]));
  const boundText = new Map<string, BoundLayer>();
  const boundVisible = new Map<string, BoundLayer>();
  const boundSwap = new Map<string, BoundLayer>();
  for (const c of comps) {
    eachLayer(c, (n) => {
      const bind = ownRecord(n.bind);
      if (!bind) return;
      const of = (field: "text" | "visible" | "ref", type: ComponentPropDef["type"]) => {
        const id = Object.hasOwn(bind, field) ? bind[field] : undefined;
        return typeof id === "string" && byId.get(id)?.type === type ? id : null;
      };
      const text = n.type === "text" ? of("text", "text") : null;
      const visible = of("visible", "boolean");
      const swap = n.type === "instance" ? of("ref", "swap") : null;
      if (text) boundText.set(n.id, { prop: text, comp: c.id });
      if (visible) boundVisible.set(n.id, { prop: visible, comp: c.id });
      if (swap) boundSwap.set(n.id, { prop: swap, comp: c.id });
    });
  }
  const model: PropModel = { owner, axes: inSet ? axes! : [], variants: inSet ? info!.variants : [], comps, props, boundText, boundVisible, boundSwap };
  if (inSet) model.setId = set!.id;
  return model;
}

/** El `default` tiene el tipo de su propiedad (un intercambio, además, a un componente sin ciclo). */
function validDefault(doc: JavDocument, def: ComponentPropDef): boolean {
  if (def.type === "boolean") return typeof def.default === "boolean";
  if (def.type === "text") return typeof def.default === "string" && def.default.length <= MAX_PROP_TEXT;
  return isComponent(doc, def.default);
}

const isComponent = (doc: JavDocument, id: unknown): id is string => typeof id === "string" && !!locate(doc, id)?.node.reusable;

/** Componente por defecto de un intercambio, si se puede exportar (existe y no crea un ciclo con el dueño). */
export function swapDefault(doc: JavDocument, ownerId: string, def: ComponentPropDef, cycle = (owner: string, target: string) => swapCycle(doc, owner, target)): string | null {
  if (def.type !== "swap" || !isComponent(doc, def.default)) return null;
  return cycle(ownerId, def.default) ? null : def.default;
}

/**
 * Alias local del componente de un intercambio dentro de la función: `pascal(id) + "Swap"` y, si choca con una
 * función exportada o con otro alias (`taken`), `…Swap2`, `…Swap3`. Lo añade a `taken`.
 */
export function swapAlias(pascalId: string, taken: Set<string>): string {
  const base = IDENTIFIER.test(`${pascalId}Swap`) ? `${pascalId}Swap` : "ComponentSwap";
  let alias = base;
  for (let i = 2; taken.has(alias); i++) alias = `${base}${i}`;
  taken.add(alias);
  return alias;
}

/**
 * Slots de las funciones con variantes: unión por nombre de los de todas las variantes (los ids difieren). Devuelve
 * un representante por nombre (para `slotPropNames`) y, por cada slot real, el representante que le toca.
 */
export function unionSlots(doc: JavDocument, comps: readonly JavNode[]): { reps: SlotInfo[]; repOf: Map<string, string> } {
  const reps: SlotInfo[] = [];
  const byKey = new Map<string, SlotInfo>();
  const repOf = new Map<string, string>();
  for (const comp of comps) {
    const used = new Map<string, number>();
    for (const slot of slotsOf(doc, comp.id)) {
      const name = slot.name || slot.id;
      // Dos slots con el mismo nombre en una variante son dos props distintas (el segundo, «Nombre#2»).
      const n = (used.get(name) ?? 0) + 1;
      used.set(name, n);
      const key = n === 1 ? name : `${name}#${n}`;
      let rep = byKey.get(key);
      if (!rep) {
        rep = slot;
        byKey.set(key, rep);
        reps.push(rep);
      }
      repOf.set(slot.id, rep.id);
    }
  }
  return { reps, repOf };
}

export function propType(def: ComponentPropDef): string {
  if (def.type === "boolean") return "boolean";
  if (def.type === "text") return "string";
  return "ComponentType<{ className?: string }>";
}

/** Unión de literales de un eje (`"sm" | "md"`): los valores son datos, siempre con `JSON.stringify`. */
export const axisType = (axis: VariantSetAxis) => axis.values.map((v) => JSON.stringify(v)).join(" | ");

/**
 * Parámetros de la firma: `{ sig, types }` en orden (ejes, propiedades). `fnOf` da la función del componente por
 * defecto de un intercambio (o null: sin valor por defecto exportable, la prop no sale). `aliases`: prop → alias.
 */
export function propParams(
  model: PropModel,
  aliases: ReadonlyMap<string, string>,
  swapFns: ReadonlyMap<string, string>,
): { sig: string[]; types: string[] } {
  const sig: string[] = [];
  const types: string[] = [];
  const first = model.variants[0];
  for (const axis of model.axes) {
    sig.push(`${axis.id} = ${JSON.stringify(first.values[axis.id])}`);
    types.push(`${axis.id}?: ${axisType(axis)}`);
  }
  for (const def of model.props) {
    if (def.type === "swap") {
      const alias = aliases.get(def.id);
      const fn = swapFns.get(def.id);
      if (!alias || !fn) continue;
      sig.push(`${def.id}: ${alias} = ${fn}`);
    } else {
      sig.push(`${def.id} = ${def.type === "boolean" ? String(def.default) : JSON.stringify(def.default)}`);
    }
    types.push(`${def.id}?: ${propType(def)}`);
  }
  return { sig, types };
}

/** Condición de la rama de una variante: `size === "sm" && state === "normal"`. */
export function variantCondition(axes: readonly VariantSetAxis[], values: Readonly<Record<string, string>>): string {
  return axes.map((a) => `${a.id} === ${JSON.stringify(values[a.id])}`).join(" && ");
}

/**
 * Atributos de la llamada (D9): ejes cuyo valor difiere de la predeterminada, cada `propValues` explícito y válido
 * y el override de un texto vinculado como su prop (gana a `propValues`, D7). `attr` escribe un texto (`jsxAttr`);
 * `fnOf` da la función de un componente (intercambio) o null. Las props de intercambio sin función no salen.
 */
export function propAttrs(
  doc: JavDocument,
  inst: JavNode,
  model: PropModel,
  swapReady: ReadonlySet<string>,
  attr: (name: string, value: string) => string,
  fnOf: (compId: string) => string | null,
  cycle = (owner: string, target: string) => swapCycle(doc, owner, target),
): string[] {
  const out: string[] = [];
  if (model.setId) {
    const mine = model.variants.find((v) => v.id === inst.ref);
    const first = model.variants[0];
    if (mine && first) for (const axis of model.axes) if (mine.values[axis.id] !== first.values[axis.id]) out.push(attr(axis.id, mine.values[axis.id]));
  }
  const values = ownRecord(inst.propValues);
  const overridden = new Map<string, string>();
  for (const [key, patch] of Object.entries(inst.overrides ?? {})) {
    const bound = model.boundText.get(key);
    const text = (patch as { text?: unknown }).text;
    if (bound && bound.comp === inst.ref && typeof text === "string") overridden.set(bound.prop, text);
  }
  for (const def of model.props) {
    const own: unknown = values && Object.hasOwn(values, def.id) ? values[def.id] : undefined;
    if (def.type === "text") {
      const text = overridden.get(def.id) ?? (typeof own === "string" && own.length <= MAX_PROP_TEXT ? own : undefined);
      if (text !== undefined) out.push(attr(def.id, text));
    } else if (def.type === "boolean") {
      if (typeof own === "boolean") out.push(`${def.id}={${own}}`);
    } else if (swapReady.has(def.id) && isComponent(doc, own) && !cycle(model.owner.id, own)) {
      const fn = fnOf(own);
      if (fn) out.push(`${def.id}={${fn}}`);
    }
  }
  return out;
}

/**
 * ¿La instancia sale como llamada? (además de las reglas de siempre, que comprueba quien llama): en un conjunto, su
 * `ref` es una variante exportada; los overrides solo tocan `text` de textos automáticos (`auto`) o vinculados a
 * una prop de texto de esa misma variante.
 */
export function propCallable(inst: JavNode, model: PropModel, auto: ReadonlyMap<string, string>): boolean {
  if (model.setId && !model.variants.some((v) => v.id === inst.ref)) return false;
  return Object.entries(inst.overrides ?? {}).every(([key, patch]) => {
    const bound = model.boundText.get(key);
    const ok = auto.has(key) || (bound !== undefined && bound.comp === inst.ref);
    return ok && Object.keys(patch).every((k) => k === "text");
  });
}

/** `import type { … } from "react"` con solo lo que se use (vacío si nada); el mismo texto de siempre sin intercambios. */
export function reactTypeImport(node: boolean, component: boolean): string {
  const names = [...(component ? ["ComponentType"] : []), ...(node ? ["ReactNode"] : [])];
  return names.length ? `import type { ${names.join(", ")} } from "react";\n` : "";
}

/** Metadatos de accesibilidad que una llamada `<Alias className />` de intercambio no puede llevar. */
export const swapMetadata = (node: JavNode): boolean =>
  node.semantic !== undefined || node.alt !== undefined || node.href !== undefined ||
  Object.values(node.overrides ?? {}).some((p) => p.semantic !== undefined || p.alt !== undefined || p.href !== undefined);

/**
 * U12 · Intercambios que la función del componente no puede respetar: la capa vinculada está dentro de un enlace
 * (efectivo, también la raíz) o fija metadatos propios (`swapMetadata`). La función los escribe fijos y sus
 * instancias se expanden en línea con el valor elegido.
 */
export function unsafeSwaps(model: PropModel, linked: (node: JavNode) => boolean): Set<string> {
  const out = new Set<string>();
  let left = 20_000;
  const visit = (node: JavNode, inLink: boolean) => {
    if (--left < 0) return;
    if (model.boundSwap.has(node.id) && (inLink || swapMetadata(node))) out.add(model.boundSwap.get(node.id)!.prop);
    if (node.type === "instance") return;
    const below = inLink || linked(node);
    for (const c of node.children ?? []) visit(c, below);
  };
  for (const comp of model.comps) visit(comp, false);
  // Presupuesto agotado: conservador, ninguna instancia de este componente se llama.
  if (left < 0) for (const p of model.props) if (p.type === "swap") out.add(p.id);
  return out;
}
