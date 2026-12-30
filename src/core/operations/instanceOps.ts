import { foldText } from "../model/text.ts";
import { labelOf, layerPath, matchLayer, ownRecord, pickVariant, setOfVariant, variantSetInfo, type VariantSetInfo } from "../model/componentVariants.ts";
import { bindingOwnerOf, propDefsOf, propOwnerOf } from "../model/componentProps.ts";
import { reservedKeyMessage, reservedSegment } from "../model/schema.ts";
import { locate, walk } from "../model/tree.ts";
import { expandInstance } from "../render/resolve.ts";
import type { ComponentPropDef, JavDocument, JavNode, PropValue } from "../model/types.ts";
import type { Op } from "./ops.ts";

/**
 * Spec 031 · D4, D6, D7, D14: configurar una instancia (variante y propiedades). Puro: `applySetInstance` muta
 * solo el documento que recibe (el clon del lote de `applyOps`); lo demás no muta nada. El editor usa
 * `boundEditOps` para que editar un campo vinculado escriba la propiedad y no un override.
 */

type SetInstanceArgs = { variant?: Record<string, string>; props?: Record<string, PropValue | null> };

/** Para comparar nombres de ejes y propiedades: sin tildes ni mayúsculas. */

const listAnd = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}` : (items[0] ?? ""));

function plainRecord(value: unknown, what: string): Record<string, unknown> {
  const rec = ownRecord(value);
  if (!rec || (Object.getPrototypeOf(rec) !== Object.prototype && Object.getPrototypeOf(rec) !== null)) {
    throw new Error(`setInstance: "${what}" debe ser un objeto`);
  }
  for (const key of Object.keys(rec)) if (reservedSegment(key) !== undefined) throw new Error(reservedKeyMessage(key));
  return rec;
}

/** D4: clave de `variant` (id o nombre del eje, sin tildes ni mayúsculas) → id del eje; sin equivalente, tal cual. */
function axisIdOf(info: VariantSetInfo, key: string): string {
  const axes = info.def.axes;
  if (axes.some((a) => a.id === key)) return key;
  const k = foldText(key);
  return axes.find((a) => foldText(a.id) === k || foldText(a.name) === k)?.id ?? key;
}

/** D4: clave de `props` → id de la propiedad; sin equivalente, tal cual (lo rechaza `checkComponentProps`). */
function propIdOf(defs: readonly ComponentPropDef[], key: string): string {
  if (defs.some((d) => d.id === key)) return key;
  const k = foldText(key);
  return defs.find((d) => foldText(d.id) === k || foldText(d.name) === k)?.id ?? key;
}

const combo = (info: VariantSetInfo, values: Readonly<Record<string, string>>) =>
  info.def.axes.map((a) => `${a.id}=${values[a.id] ?? "?"}`).join(", ");

/** Aplica `setInstance` sobre `doc` (ya clonado por applyOps); avisos en `warnings`. Lanza Error con el texto de D4. */
export function applySetInstance(doc: JavDocument, inst: JavNode, op: SetInstanceArgs, warnings: string[]): { keys: string[] } {
  if (inst.type !== "instance") throw new Error(`setInstance: «${labelOf(inst)}» no es una instancia`);
  if (op.variant === undefined && op.props === undefined) throw new Error('setInstance necesita "variant" o "props"');
  const keys: string[] = [];

  if (op.variant !== undefined) {
    const raw = plainRecord(op.variant, "variant");
    const ref = typeof inst.ref === "string" ? inst.ref : "";
    const comp = ref ? locate(doc, ref)?.node : undefined;
    const set = ref ? setOfVariant(doc, ref) : null;
    const info = set ? variantSetInfo(doc, set.id) : null;
    if (!comp || !info) throw new Error(`setInstance: «${comp ? labelOf(comp) : ref || labelOf(inst)}» no tiene variantes`);
    const wanted: Record<string, string> = {};
    for (const key of Object.keys(raw)) {
      const value = raw[key];
      if (typeof value !== "string") throw new Error(`setInstance: variant.${key} debe ser un texto (un valor del eje)`);
      const axisId = axisIdOf(info, key);
      const axis = info.def.axes.find((a) => a.id === axisId);
      const exact = axis?.values.includes(value) ? value : axis?.values.find((v) => v.toLowerCase() === value.toLowerCase());
      wanted[axisId] = exact ?? value;
    }
    const current = info.variants.find((v) => v.id === comp.id)?.values ?? {};
    const picked = pickVariant(info, current, wanted);
    if (!picked) {
      const asked = listAnd(Object.keys(wanted).map((k) => `${k}=${wanted[k]}`));
      const shown = info.variants.slice(0, 8).map((v) => combo(info, v.values));
      const more = info.variants.length > 8 ? "; …" : "";
      throw new Error(`setInstance: ninguna variante de «${info.name}» tiene ${asked} (variantes: ${shown.join("; ") || "ninguna"}${more})`);
    }
    if (picked.id !== comp.id) {
      const to = locate(doc, picked.id)!.node;
      switchVariant(doc, inst, comp, to, warnings);
    }
    for (const k of Object.keys(wanted)) keys.push(`${k}=${picked.values[k] ?? wanted[k]}`);
  }

  if (op.props !== undefined) {
    const raw = plainRecord(op.props, "props");
    const ref = typeof inst.ref === "string" ? inst.ref : "";
    const defs = ref ? propDefsOf(doc, ref) : [];
    const comp = ref ? locate(doc, ref)?.node : undefined;
    const values: Record<string, PropValue> = { ...(ownRecord(inst.propValues) as Record<string, PropValue> | null) };
    for (const key of Object.keys(raw)) {
      const value = raw[key];
      if (value !== null && typeof value !== "boolean" && typeof value !== "string") {
        throw new Error(`setInstance: props.${key} debe ser true/false, un texto, el id de un componente o null`);
      }
      const id = propIdOf(defs, key);
      if (reservedSegment(id) !== undefined) throw new Error(reservedKeyMessage(id));
      if (value === null) delete values[id];
      else values[id] = value;
      keys.push(id);
      // D7: un override de un campo vinculado escondería el valor; se quita.
      const def = defs.find((d) => d.id === id);
      if (comp && def && def.type !== "swap") clearHidingOverrides(inst, comp, id, def.type === "text" ? "text" : "visible");
    }
    if (Object.keys(values).length > 0) inst.propValues = values;
    else delete inst.propValues;
  }
  return { keys };
}

/** Quita `overrides[capa][campo]` de las capas de `comp` (primer nivel) con `bind[campo] === propId`. */
function clearHidingOverrides(inst: JavNode, comp: JavNode, propId: string, field: "text" | "visible") {
  const overrides = ownRecord(inst.overrides);
  if (!overrides) return;
  const stack: JavNode[] = [...(comp.children ?? [])];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.reusable) continue;
    const bind = ownRecord(n.bind);
    if (bind && Object.hasOwn(bind, field) && bind[field] === propId && Object.hasOwn(overrides, n.id)) {
      const patch = ownRecord(overrides[n.id]);
      if (patch && Object.hasOwn(patch, field)) {
        delete patch[field];
        // U9: los tramos del override se miden sobre su `text`; sin él ya no valen (la prop manda, con la regla de remapeo).
        if (field === "text") delete patch.textRuns;
        if (Object.keys(patch).length === 0) delete overrides[n.id];
      }
    }
    if (n.type !== "instance" && n.children) stack.push(...n.children);
  }
  if (Object.keys(overrides).length === 0) delete inst.overrides;
}

/** Cambia `inst` de la variante `from` a `to`: `ref`, overrides y `slotOf` traducidos (D6). */
function switchVariant(doc: JavDocument, inst: JavNode, from: JavNode, to: JavNode, warnings: string[]) {
  const t = translateInstance(inst, from, to);
  inst.ref = to.id;
  if (t.overrides && Object.keys(t.overrides).length > 0) inst.overrides = t.overrides;
  else delete inst.overrides;
  for (const c of inst.children ?? []) {
    if (!t.slotOf.has(c.id)) continue;
    const next = t.slotOf.get(c.id) ?? orphanSlot(doc, c.slotOf, to);
    // Sin equivalente se conserva el que tenía: queda huérfano y vuelve a su sitio con una variante que lo tenga.
    if (next !== undefined) c.slotOf = next;
  }
  if (t.dropped.length > 0) {
    const n = t.dropped.length;
    warnings.push(
      n === 1
        ? `«${labelOf(inst)}»: 1 cambio no tiene capa equivalente en «${labelOf(to)}» y se quitó`
        : `«${labelOf(inst)}»: ${n} cambios no tienen capa equivalente en «${labelOf(to)}» y se quitaron`,
    );
  }
  const unreachable = unreachableNested(doc, inst);
  if (unreachable > 0) {
    // Se conservan (⌘Z o volver a una variante que los alcance los recupera); solo se avisa de que no se pintan.
    warnings.push(
      unreachable === 1
        ? `«${labelOf(inst)}»: 1 cambio de una instancia anidada no alcanza ninguna capa en «${labelOf(to)}» y no se aplica`
        : `«${labelOf(inst)}»: ${unreachable} cambios de instancias anidadas no alcanzan ninguna capa en «${labelOf(to)}» y no se aplican`,
    );
  }
}

/** Claves `anidada/hijo` de `inst` que, ya con la variante nueva, no llegan a ninguna capa expandida (D6). */
function unreachableNested(doc: JavDocument, inst: JavNode): number {
  const keys = Object.keys(ownRecord(inst.overrides) ?? {}).filter((key) => key.includes("/"));
  if (keys.length === 0) return 0;
  const expanded = expandInstance(doc, { ...inst, overrides: undefined });
  if (!expanded) return 0;
  const ids = new Set<string>();
  walk([expanded], (n) => { ids.add(n.id); });
  return keys.filter((key) => !ids.has(`${inst.id}/${key}`)).length;
}

/**
 * Contenido huérfano de una variante anterior (su `slotOf` no está en la actual): se busca el componente que
 * tiene ese slot y se traduce desde él, para que vuelva a su sitio en cualquier variante con el mismo camino.
 */
function orphanSlot(doc: JavDocument, slotOf: string | undefined, to: JavNode): string | undefined {
  if (typeof slotOf !== "string") return undefined;
  const owner = bindingOwnerOf(doc, slotOf);
  if (!owner) return undefined;
  const comps = owner.reusable ? [owner] : (owner.children ?? []).filter((c) => c.reusable);
  for (const comp of comps) {
    if (layerPath(comp, slotOf) === null) continue;
    const id = matchLayer(comp, slotOf, to);
    if (id !== null && locate(doc, id)?.node.slot !== undefined) return id;
  }
  return undefined;
}

/** D6: overrides y `slotOf` de `inst` traducidos de `from` a `to` (no muta); `dropped` = claves sin equivalente. */
export function translateInstance(
  inst: JavNode,
  from: JavNode,
  to: JavNode,
): { overrides: JavNode["overrides"]; slotOf: Map<string, string | undefined>; dropped: string[] } {
  const dropped: string[] = [];
  let overrides: JavNode["overrides"];
  const source = ownRecord(inst.overrides);
  if (source) {
    const out: NonNullable<JavNode["overrides"]> = {};
    for (const key of Object.keys(source)) {
      const slash = key.indexOf("/");
      const head = slash >= 0 ? key.slice(0, slash) : key;
      const rest = slash >= 0 ? key.slice(slash) : "";
      const mapped = matchLayer(from, head, to);
      if (mapped === null) {
        dropped.push(key);
        continue;
      }
      // Copia propia del parche: el resultado no comparte objetos con `inst`.
      Object.defineProperty(out, mapped + rest, { value: { ...(source[key] as object) }, enumerable: true, writable: true, configurable: true });
    }
    overrides = Object.keys(out).length > 0 ? out : undefined;
  }
  const slotOf = new Map<string, string | undefined>();
  for (const c of inst.children ?? []) {
    if (typeof c.slotOf !== "string") continue;
    const mapped = matchLayer(from, c.slotOf, to);
    slotOf.set(c.id, mapped !== null && isSlotIn(to, mapped) ? mapped : undefined);
  }
  return { overrides, slotOf, dropped };
}

function isSlotIn(root: JavNode, id: string): boolean {
  const stack: JavNode[] = [...(root.children ?? [])];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.id === id) return n.slot !== undefined;
    if (n.children) stack.push(...n.children);
  }
  return false;
}

const BOUND_FIELDS = { text: "text", visible: "boolean" } as const;

/** D14: ops para editar un campo vinculado de `inst/hijo`, o null si `props` no toca nada vinculado. */
export function boundEditOps(doc: JavDocument, id: string, props: Record<string, unknown>): Op[] | null {
  const parts = id.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [instId, childId] = parts;
  const inst = locate(doc, instId)?.node;
  if (!inst || inst.type !== "instance" || typeof inst.ref !== "string") return null;
  const owner = propOwnerOf(doc, inst.ref);
  const child = locate(doc, childId)?.node;
  if (!owner || !child || bindingOwnerOf(doc, childId) !== owner) return null;
  // La capa tiene que ser del componente de esta instancia (no de otra variante del conjunto).
  const comp = locate(doc, inst.ref)!.node;
  if (layerPath(comp, childId) === null) return null;
  const bind = ownRecord(child.bind);
  if (!bind) return null;
  const defs = propDefsOf(doc, inst.ref);
  const values: Record<string, PropValue | null> = {};
  const rest: Record<string, unknown> = {};
  for (const key of Object.keys(props)) {
    const value = props[key];
    const field = key === "text" || key === "visible" ? key : null;
    const propId = field && Object.hasOwn(bind, field) ? bind[field] : undefined;
    const def = typeof propId === "string" ? defs.find((d) => d.id === propId) : undefined;
    const fits = value === null || (field === "text" ? typeof value === "string" : typeof value === "boolean");
    if (field && def && def.type === BOUND_FIELDS[field] && (field !== "text" || child.type === "text") && fits) {
      values[def.id] = value as PropValue | null;
    } else {
      rest[key] = value;
    }
  }
  if (Object.keys(values).length === 0) return null;
  const ops: Op[] = [{ op: "setInstance", id: instId, props: values }];
  if (Object.keys(rest).length > 0) ops.push({ op: "update", id, props: rest });
  return ops;
}
