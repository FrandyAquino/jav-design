import { isVariantSet, labelOf, ownRecord, setOfVariant } from "./componentVariants.ts";
import { components, locate, walk } from "./tree.ts";
import type { ComponentPropDef, JavDocument, JavNode, JavPage, PropBinding, PropValue } from "./types.ts";

/**
 * Propiedades de componente (spec 031 · D2, D3): definiciones (`componentProps`) en un componente suelto o
 * en un conjunto de variantes, vínculos (`bind`) en las capas de dentro y valores (`propValues`) en las
 * instancias. Puro: no importa `schema.ts` (que importa de aquí sus topes).
 */

export const MAX_COMPONENT_PROPS = 24;
export const MAX_SWAP_PREFERRED = 8;
export const MAX_PROP_TEXT = 2000;
export const PROP_ID = /^[a-z][A-Za-z0-9]{0,31}$/;

/**
 * Ids que no pueden ser prop: son el nombre de la prop React tal cual (destructurado en la firma), así que
 * fuera las palabras reservadas de JS/TS, las props especiales de React y las claves del prototipo.
 */
export const RESERVED_PROP_IDS: ReadonlySet<string> = new Set([
  "abstract", "any", "arguments", "as", "async", "await", "boolean", "break", "case", "catch", "class", "const",
  "constructor", "continue", "debugger", "declare", "default", "delete", "do", "else", "enum", "eval", "export",
  "extends", "false", "finally", "for", "from", "function", "get", "if", "implements", "import", "in",
  "infer", "instanceof", "interface", "is", "keyof", "let", "module", "namespace", "never", "new", "null",
  "number", "object", "of", "package", "private", "protected", "public", "readonly", "require", "return",
  "satisfies", "set", "static", "string", "super", "switch", "symbol", "this", "throw", "true", "try", "type",
  "typeof", "undefined", "unique", "unknown", "var", "void", "while", "with", "yield",
  "children", "className", "key", "ref", "__proto__", "prototype",
]);

const BIND_FIELDS = ["visible", "text", "ref"] as const satisfies readonly (keyof PropBinding)[];
const EXPECTED: Record<(typeof BIND_FIELDS)[number], ComponentPropDef["type"]> = { visible: "boolean", text: "text", ref: "swap" };
const TYPE_LABEL: Record<ComponentPropDef["type"], string> = { boolean: "booleana", text: "de texto", swap: "de intercambio" };
/** Lo propio que admite una instancia intercambiable (D3): posición, tamaño y visibilidad; nada que pinte. */
export const SWAPPABLE_OWN: ReadonlySet<string> = new Set([
  "id", "type", "ref", "bind", "name", "x", "y", "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight",
  "absolute", "constraintX", "constraintY", "visible", "locked", "export",
]);

/** Id libre a partir de un nombre («Mostrar icono» → "mostrarIcono"; sin tildes; "prop" si queda vacío; sufijo 2, 3… si choca). */
export function propIdFrom(name: string, taken: ReadonlySet<string>): string {
  // Un id empieza por letra: las cifras y separadores del principio se descartan antes de pasar a camelCase.
  const words = String(name)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/^[^A-Za-z]+/, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const base =
    words
      .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
      .join("")
      .slice(0, 32) || "prop";
  if (!RESERVED_PROP_IDS.has(base) && !taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const id = base.slice(0, 32 - suffix.length) + suffix;
    if (!RESERVED_PROP_IDS.has(id) && !taken.has(id)) return id;
  }
}

/** Dueño de las propiedades de `compId`: el conjunto si es variante; si no, el propio componente. null si no es componente. */
export function propOwnerOf(doc: JavDocument, compId: string): JavNode | null {
  const comp = locate(doc, compId)?.node;
  if (!comp || !comp.reusable) return null;
  return setOfVariant(doc, compId) ?? comp;
}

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

/** Componente (ancestro reusable estricto más cercano) de la capa al final de `path`; null si antes hay una instancia. */
function bindingComponent(path: readonly JavNode[]): JavNode | null {
  for (let i = path.length - 2; i >= 0; i--) {
    // El contenido de slots de una instancia anidada lo pinta esa instancia: sus vínculos no se aplicarían.
    if (path[i].type === "instance") return null;
    if (path[i].reusable) return path[i];
  }
  return null;
}

/** Dueño de las propiedades que puede vincular la capa `id` (ancestro reusable estricto → su conjunto si es variante). */
export function bindingOwnerOf(doc: JavDocument, id: string): JavNode | null {
  const path = pathTo(doc, id);
  if (!path) return null;
  const comp = bindingComponent(path);
  if (!comp) return null;
  const i = path.indexOf(comp);
  const parent = i > 0 ? path[i - 1] : null;
  return isVariantSet(parent) ? parent : comp;
}

function defsOfOwner(owner: JavNode | null): ComponentPropDef[] {
  const list = owner?.componentProps;
  if (!Array.isArray(list)) return [];
  return list.filter((d): d is ComponentPropDef => !!d && typeof d === "object" && typeof d.id === "string" && (d.type === "boolean" || d.type === "text" || d.type === "swap"));
}

/** Definiciones que aplican a `compId` (las del conjunto para una variante). [] si no hay. */
export function propDefsOf(doc: JavDocument, compId: string): ComponentPropDef[] {
  return defsOfOwner(propOwnerOf(doc, compId));
}

const isComponentId = (doc: JavDocument, id: unknown): id is string => typeof id === "string" && !!locate(doc, id)?.node.reusable;

/** ¿`value` vale para una propiedad de ese tipo? (intercambio: id de un componente que existe). */
function valueFits(doc: JavDocument, def: ComponentPropDef, value: unknown): value is PropValue {
  if (def.type === "boolean") return typeof value === "boolean";
  if (def.type === "text") return typeof value === "string" && value.length <= MAX_PROP_TEXT;
  return isComponentId(doc, value);
}

/** Valor efectivo por propiedad para una instancia (`propValues` válidos ⊕ `default`). */
export function effectivePropValues(doc: JavDocument, inst: JavNode): Map<string, PropValue> {
  const out = new Map<string, PropValue>();
  if (inst.type !== "instance" || typeof inst.ref !== "string") return out;
  const values = ownRecord(inst.propValues);
  for (const def of propDefsOf(doc, inst.ref)) {
    const own = values && Object.hasOwn(values, def.id) ? values[def.id] : undefined;
    out.set(def.id, own !== undefined && valueFits(doc, def, own) ? own : def.default);
  }
  return out;
}

/** Recorre las capas que puede vincular el componente `comp`: sin entrar en componentes anidados ni en instancias. */
function eachBindable(comp: JavNode, fn: (n: JavNode) => void) {
  const stack: JavNode[] = [...(comp.children ?? [])].reverse();
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.reusable) continue;
    fn(n);
    if (n.type === "instance" || !n.children) continue;
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
  }
}

/** Componentes de un dueño: las variantes de un conjunto o el propio componente. */
function ownerComponents(owner: JavNode): JavNode[] {
  if (isVariantSet(owner)) return (owner.children ?? []).filter((c) => c.reusable);
  return owner.reusable ? [owner] : [];
}

const bindOf = (n: JavNode) => ownRecord(n.bind);

/** Capas vinculadas a `propId` dentro del dueño (en todas las variantes si es un conjunto). */
export function boundLayers(doc: JavDocument, ownerId: string, propId: string): JavNode[] {
  const owner = locate(doc, ownerId)?.node;
  if (!owner) return [];
  const out: JavNode[] = [];
  for (const comp of ownerComponents(owner)) {
    eachBindable(comp, (n) => {
      const bind = bindOf(n);
      if (bind && BIND_FIELDS.some((f) => Object.hasOwn(bind, f) && bind[f] === propId)) out.push(n);
    });
  }
  return out;
}

/** Componentes que pinta `comp` dentro: `ref` de sus instancias, valores de intercambio y `default` de sus propiedades. */
function containedComponents(doc: JavDocument, comp: JavNode): string[] {
  const out: string[] = [];
  const stack: JavNode[] = [...(comp.children ?? [])];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.type === "instance") {
      if (typeof n.ref === "string") out.push(n.ref);
      const values = ownRecord(n.propValues);
      if (values) for (const k of Object.keys(values)) if (typeof values[k] === "string") out.push(values[k] as string);
    }
    if (n.children) stack.push(...n.children);
  }
  for (const def of propDefsOf(doc, comp.id)) if (def.type === "swap" && typeof def.default === "string") out.push(def.default);
  return out;
}

/** Capas que dejarían de verse bien si `component` ya no fuera un componente: sus instancias y quien lo tiene elegido (o por defecto) en una propiedad de intercambio. */
export function componentUses(doc: JavDocument, component: string): number {
  let uses = 0;
  const swapsOf = new Map<string, Set<string>>();
  const swaps = (ref: string, id: string) => {
    let ids = swapsOf.get(ref);
    if (!ids) swapsOf.set(ref, (ids = new Set(propDefsOf(doc, ref).filter((d) => d.type === "swap").map((d) => d.id))));
    return ids.has(id);
  };
  for (const page of doc.pages) walk(page.children, (n) => {
    if (n.type === "instance" && n.ref === component) uses++;
    else if (n.type === "instance" && n.ref && Object.entries(ownRecord(n.propValues) ?? {}).some(([id, v]) => v === component && swaps(n.ref!, id))) uses++;
    else if (Array.isArray(n.componentProps) && defsOfOwner(n).some((d) => d.type === "swap" && d.default === component)) uses++;
  });
  return uses;
}

/** D3: ¿intercambiar a `compId` en propiedades de `ownerId` crearía un ciclo? */
export function swapCycle(doc: JavDocument, ownerId: string, compId: string): boolean {
  return createSwapCycleCheck(doc)(ownerId, compId);
}

/** Índice limitado a una exportación/snapshot; nunca reutilizar después de editar el documento. */
export function createSwapCycleCheck(doc: JavDocument): (ownerId: string, compId: string) => boolean {
  let comps: Map<string, JavNode> | undefined;
  const edges = new Map<string, string[]>();
  const results = new Map<string, Map<string, boolean>>();
  const cacheEdges = (comp: JavNode) => {
    const refs = containedComponents(doc, comp);
    edges.set(comp.id, refs);
    return refs;
  };
  const check = (ownerId: string, compId: string): boolean => {
    if (compId === ownerId) return true;
    const owner = locate(doc, ownerId)?.node;
    const targets = new Set<string>([ownerId]);
    if (owner) for (const c of ownerComponents(owner)) targets.add(c.id);
    if (targets.has(compId)) return true;
    comps ??= new Map(components(doc).map((c) => [c.id, c]));
    const seen = new Set<string>([compId]);
    const queue = [compId];
    while (queue.length > 0) {
      const id = queue.pop()!;
      const comp = comps.get(id);
      if (!comp) continue;
      for (const next of edges.get(id) ?? cacheEdges(comp)) {
        if (targets.has(next)) return true;
        if (seen.has(next) || !comps.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return false;
  };
  return (ownerId, compId) => {
    let byTarget = results.get(ownerId);
    if (!byTarget) results.set(ownerId, byTarget = new Map());
    if (!byTarget.has(compId)) byTarget.set(compId, check(ownerId, compId));
    return byTarget.get(compId)!;
  };
}

/** Componentes que un intercambio de `ownerId` puede ofrecer: { preferred, others } sin el dueño ni ciclos. */
export function swapCandidates(doc: JavDocument, ownerId: string, propId: string): { preferred: JavNode[]; others: JavNode[] } {
  const owner = locate(doc, ownerId)?.node;
  const def = defsOfOwner(owner ?? null).find((d) => d.id === propId);
  const valid = new Map<string, JavNode>();
  // La consulta no muta el documento: todos sus candidatos pueden compartir el mismo grafo de ciclos.
  // El índice muere al volver; applyOps puede modificar ese mismo objeto antes de la siguiente consulta.
  const cycle = createSwapCycleCheck(doc);
  for (const c of components(doc)) {
    if (!valid.has(c.id) && !cycle(ownerId, c.id)) valid.set(c.id, c);
  }
  const preferred: JavNode[] = [];
  if (def?.type === "swap" && Array.isArray(def.preferred)) {
    for (const id of def.preferred) {
      const c = valid.get(id);
      if (c && !preferred.includes(c)) preferred.push(c);
    }
  }
  const others = [...valid.values()].filter((c) => !preferred.includes(c));
  return { preferred, others };
}

const idList = (ids: readonly string[]) => (ids.length ? ids.join(", ") : "ninguna");
const nodeName = (doc: JavDocument, id: string) => {
  const n = locate(doc, id)?.node;
  return n ? labelOf(n) : id;
};

type CheckResult = { errors: { opIndex: number; message: string }[]; warnings: string[] };

/** D3 (propiedades, vínculos, valores) para lo tocado; quita claves fuera de sitio (tocadas) con aviso. */
export function checkComponentProps(doc: JavDocument, touched: ReadonlyMap<string, number>): CheckResult {
  const errors: { opIndex: number; message: string }[] = [];
  const warnings: string[] = [];
  const error = (opIndex: number, message: string) => errors.push({ opIndex, message });
  const stack: JavNode[] = [];
  // Dueños tocados: sus capas vinculadas a una propiedad que ya no existe avisan (o fallan si tienen otro tipo).
  const touchedOwners: { owner: JavNode; at: number }[] = [];

  const checkDefs = (owner: JavNode, at: number, axisIds: ReadonlySet<string>) => {
    const seen = new Set<string>();
    for (const def of defsOfOwner(owner)) {
      if (seen.has(def.id) || axisIds.has(def.id)) {
        error(at, `componentProps: "${def.id}" está repetido o es un eje del conjunto`);
        return;
      }
      seen.add(def.id);
      if (def.type !== "swap") continue;
      const refs = [def.default, ...(Array.isArray(def.preferred) ? def.preferred : [])];
      for (const ref of refs) {
        if (!isComponentId(doc, ref)) {
          error(at, `componentProps "${def.id}": "${ref}" no es un componente (reusable: true)`);
          return;
        }
        if (swapCycle(doc, owner.id, ref)) {
          error(at, `componentProps "${def.id}": «${nodeName(doc, ref)}» contiene a «${labelOf(owner)}»; intercambiarlo crearía un ciclo`);
          return;
        }
      }
    }
  };

  const checkBind = (n: JavNode, opIndex: number | undefined, path: readonly JavNode[]) => {
    const bind = bindOf(n);
    if (!bind) return;
    const comp = n.reusable ? null : bindingComponent(path);
    if (!comp) {
      if (opIndex !== undefined) {
        warnings.push(`bind ignorado en «${labelOf(n)}»: solo las capas de dentro de un componente se vinculan`);
        delete n.bind;
      }
      return;
    }
    if (opIndex === undefined) return;
    const i = path.indexOf(comp);
    const owner = isVariantSet(path[i - 1]) ? path[i - 1] : comp;
    const defs = defsOfOwner(owner);
    for (const field of BIND_FIELDS) {
      if (!Object.hasOwn(bind, field)) continue;
      const id = bind[field];
      if (typeof id !== "string") continue;
      if (field === "text" && n.type !== "text") return void error(opIndex, `bind.text: solo un texto puede vincular su contenido (tipo "${n.type}")`);
      if (field === "ref" && n.type !== "instance") return void error(opIndex, `bind.ref: solo una instancia puede ser intercambiable (tipo "${n.type}")`);
      const def = defs.find((d) => d.id === id);
      if (!def) {
        return void error(opIndex, `bind.${field}: «${labelOf(n)}» apunta a "${id}", que no es una propiedad de «${labelOf(owner)}» (propiedades: ${idList(defs.map((d) => d.id))})`);
      }
      if (def.type !== EXPECTED[field]) {
        return void error(opIndex, `bind.${field}: "${id}" es una propiedad ${TYPE_LABEL[def.type]}; usa una ${TYPE_LABEL[EXPECTED[field]]}`);
      }
      if (field === "ref") {
        const own = Object.keys(n).filter((k) => !SWAPPABLE_OWN.has(k) && (k !== "children" || (n.children?.length ?? 0) > 0));
        if (own.length) return void error(opIndex, `«${labelOf(n)}» es intercambiable ("${id}"): solo admite posición y tamaño propios; quita ${own.join(", ")}`);
      }
    }
  };

  const checkValues = (n: JavNode, opIndex: number) => {
    const values = ownRecord(n.propValues);
    if (!values || typeof n.ref !== "string") return;
    const owner = propOwnerOf(doc, n.ref);
    const defs = defsOfOwner(owner);
    const compName = owner ? labelOf(owner) : n.ref;
    for (const key of Object.keys(values)) {
      const def = defs.find((d) => d.id === key);
      if (!def) return void error(opIndex, `propValues: "${key}" no es una propiedad de «${compName}» (propiedades: ${idList(defs.map((d) => d.id))})`);
      const value = values[key];
      if (!valueFits(doc, def, value)) {
        const expected = def.type === "boolean" ? "true o false" : def.type === "text" ? "un texto" : "el id de un componente";
        return void error(opIndex, `propValues.${key}: «${compName}» espera ${expected}`);
      }
      if (def.type === "swap" && owner && swapCycle(doc, owner.id, value as string)) {
        return void error(opIndex, `propValues.${key}: «${nodeName(doc, value as string)}» contiene a «${compName}»; crearía un ciclo`);
      }
    }
  };

  const visit = (nodes: JavNode[]) => {
    for (const n of nodes) {
      const parent = stack.length ? stack[stack.length - 1] : null;
      const opIndex = touched.get(n.id);
      stack.push(n);
      if (n.componentProps !== undefined) {
        const isSet = isVariantSet(n);
        if (n.reusable && isVariantSet(parent)) {
          if (opIndex !== undefined) error(opIndex, `componentProps: «${labelOf(n)}» es una variante; las propiedades van en el conjunto «${labelOf(parent!)}»`);
        } else if (!n.reusable && !isSet) {
          if (opIndex !== undefined) {
            warnings.push(`componentProps ignorado en «${labelOf(n)}»: solo un componente o un conjunto de variantes tiene propiedades`);
            delete n.componentProps;
          }
        } else if (opIndex !== undefined) {
          const axisIds = new Set<string>(isSet ? (n.variantSet?.axes ?? []).map((a) => a.id) : []);
          checkDefs(n, opIndex, axisIds);
        }
      }
      if (opIndex !== undefined && (n.reusable ? !isVariantSet(parent) : isVariantSet(n))) touchedOwners.push({ owner: n, at: opIndex });
      if (n.bind !== undefined) checkBind(n, opIndex, stack);
      if (n.propValues !== undefined && opIndex !== undefined) {
        if (n.type !== "instance") {
          warnings.push(`propValues ignorado en «${labelOf(n)}»: solo las instancias tienen valores de propiedades`);
          delete n.propValues;
        } else {
          checkValues(n, opIndex);
        }
      }
      if (n.children) visit(n.children);
      stack.pop();
    }
  };
  for (const page of doc.pages) visit(page.children);

  for (const { owner, at } of touchedOwners) {
    const defs = new Map(defsOfOwner(owner).map((d) => [d.id, d]));
    const missing = new Map<string, number>();
    for (const comp of ownerComponents(owner)) {
      eachBindable(comp, (n) => {
        if (touched.has(n.id)) return;
        const bind = bindOf(n);
        if (!bind) return;
        for (const field of BIND_FIELDS) {
          const id = Object.hasOwn(bind, field) ? bind[field] : undefined;
          if (typeof id !== "string") continue;
          const def = defs.get(id);
          if (!def) missing.set(id, (missing.get(id) ?? 0) + 1);
          else if (def.type !== EXPECTED[field]) error(at, `bind.${field}: "${id}" es una propiedad ${TYPE_LABEL[def.type]}; usa una ${TYPE_LABEL[EXPECTED[field]]}`);
        }
      });
    }
    for (const [id, n] of missing) {
      warnings.push(
        n === 1
          ? `1 capa de «${labelOf(owner)}» sigue vinculada a "${id}", que ya no existe: se ignora el vínculo`
          : `${n} capas de «${labelOf(owner)}» siguen vinculadas a "${id}", que ya no existe: se ignora el vínculo`,
      );
    }
  }

  errors.sort((a, b) => a.opIndex - b.opIndex);
  return { errors, warnings };
}

const MODEL_KEYS = ["variantSet", "variant", "componentProps", "bind", "propValues"] as const;

/**
 * D2: lo llama repairDocument tras repairSlots. Quita las cinco claves de los overrides y las que están en un
 * tipo de nodo imposible. Lo estructural (vínculos rotos, combinaciones repetidas) se conserva: se ignora al pintar.
 */
export function repairComponentModel(pages: JavPage[], dropped: string[]): void {
  const stack: unknown[] = [];
  for (const page of pages) if (page && Array.isArray(page.children)) stack.push(...page.children);
  while (stack.length > 0) {
    const raw = stack.pop();
    if (!raw || typeof raw !== "object") continue;
    const node = raw as JavNode;
    const drop = (key: (typeof MODEL_KEYS)[number]) => {
      delete node[key];
      dropped.push(`${node.id}.${key}`);
    };
    if (node.variantSet !== undefined && node.type !== "frame") drop("variantSet");
    const frameLike = node.reusable === true || node.type === "frame";
    if (node.variant !== undefined && !frameLike) drop("variant");
    if (node.componentProps !== undefined && !frameLike) drop("componentProps");
    if (node.propValues !== undefined && node.type !== "instance") drop("propValues");
    const overrides = ownRecord(node.overrides);
    if (overrides) {
      for (const child of Object.keys(overrides)) {
        const patch = ownRecord(overrides[child]);
        if (!patch) continue;
        let touchedPatch = false;
        for (const key of MODEL_KEYS) {
          if (Object.hasOwn(patch, key)) {
            delete patch[key];
            dropped.push(`${node.id}/${child}.${key}`);
            touchedPatch = true;
          }
        }
        if (touchedPatch && Object.keys(patch).length === 0) delete overrides[child];
      }
      if (Object.keys(overrides).length === 0) delete node.overrides;
    }
    if (Array.isArray(node.children)) stack.push(...node.children);
  }
}
