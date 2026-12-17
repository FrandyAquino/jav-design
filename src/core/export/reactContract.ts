import { slotsOf } from "../model/slots.ts";
import { walk } from "../model/tree.ts";
import type { JavDocument, JavNode, NodeProps } from "../model/types.ts";
import { INSTANCE_PROPS } from "../render/resolve.ts";
import { propCallable, unionSlots, type PropModel } from "./reactProps.ts";
import { slotPropNames } from "./reactSlots.ts";

export const pascal = (name: string) => {
  const p = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");
  return /^[A-Za-z]/.test(p) ? p : `Jav${p || "Design"}`;
};

const camel = (id: string) => {
  const p = pascal(id);
  return p[0].toLowerCase() + p.slice(1);
};

/** Tanto el adaptador de React como la inspección local deben enviar exactamente los mismos nombres. */
export function reactBindings(doc: JavDocument, comp: JavNode, model?: PropModel) {
  const taken = new Set(["className", ...(model?.axes ?? []).map(a => a.id), ...(model?.props ?? []).map(p => p.id)]);
  const union = model?.setId ? unionSlots(doc, model.comps) : null;
  const slots = union ? union.reps : slotsOf(doc, comp.id);
  if (slots.length) taken.add("children");
  // Los ids de los textos difieren entre variantes. Fuera de un conjunto, solo se exponen los no vinculados.
  const textProps = new Map<string, string>();
  if (!model?.setId) walk(comp.children ?? [], n => {
    if (n.type === "instance") return false;
    if (n.type !== "text" || model?.boundText.has(n.id)) return;
    const short = camel(n.id.split(/[-_]/).pop() ?? n.id);
    let prop = taken.has(short) ? camel(n.id) : short;
    for (let i = 2; taken.has(prop); i++) prop = `${camel(n.id)}${i}`;
    taken.add(prop);
    textProps.set(n.id, prop);
  });
  const names = slotPropNames(slots, taken, camel);
  const slotProps = union ? new Map([...union.repOf].map(([id, rep]) => [id, names.get(rep)!])) : names;
  return { textProps, slotProps, slots };
}

// La llamada coloca y dimensiona la raíz. Los demás cambios visuales requieren expandir la instancia.
const PLACED_BY_INSTANCE: ReadonlySet<keyof NodeProps> = new Set([
  "name", "x", "y", "width", "height", "locked", "absolute", "constraintX", "constraintY", "minWidth", "maxWidth", "minHeight", "maxHeight",
]);
const INSTANCE_ROOT_PROPS = INSTANCE_PROPS.filter(key => !PLACED_BY_INSTANCE.has(key));

export function reactCallable(inst: JavNode, spec: { model?: PropModel; textProps: ReadonlyMap<string, string> }): boolean {
  if (INSTANCE_ROOT_PROPS.some(k => inst[k] !== undefined)) return false;
  if (spec.model) return propCallable(inst, spec.model, spec.textProps);
  return Object.entries(inst.overrides ?? {}).every(
    ([key, patch]) => spec.textProps.has(key) && Object.keys(patch).every(k => k === "text"),
  );
}
