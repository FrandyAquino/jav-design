import { setOfVariant, variantSetInfo, type ComponentVariantInfo } from './componentVariants.ts';
import type { InteractiveState, InteractiveStates, JavDocument, JavNode, VariantSetAxis } from './types.ts';
import { walk } from './tree.ts';

export const INTERACTIVE_STATES: readonly InteractiveState[] = ['pressed', 'hover', 'focus'];
export type Interaction = Partial<Record<InteractiveState, boolean>>;

/** Al copiar un conjunto configurado, sus variantes deben seguir siendo componentes utilizables. */
export function interactiveComponentIds(nodes: readonly JavNode[]): Set<string> {
  const ids = new Set<string>();
  walk([...nodes], n => {
    if (n.variantSet?.states) for (const child of n.children ?? []) if (child.reusable) ids.add(child.id);
  });
  return ids;
}

/** Solo combinación exacta: una interacción nunca cambia un eje ajeno al mapping. */
export function interactiveVariant(doc: JavDocument, ref: string, active: Interaction): ComponentVariantInfo | null {
  const set = setOfVariant(doc, ref), info = set && variantSetInfo(doc, set.id);
  const base = info?.variants.find(v => v.id === ref);
  if (!info || !base) return null;
  for (const state of INTERACTIVE_STATES) {
    const mapping = info.def.states?.[state];
    if (!active[state] || !mapping || !Object.keys(mapping).length) continue;
    if (!Object.entries(mapping).every(([id,value])=>info.def.axes.some(a=>a.id===id && a.values.includes(value)))) continue;
    const wanted = { ...base.values, ...mapping };
    const exact = info.variants.find(v=>info.def.axes.every(a=>v.values[a.id]===wanted[a.id]));
    if (exact) return exact;
  }
  return base;
}

/** Editar ejes invalida mappings completos para no cambiar silenciosamente su significado. */
export function normalizeInteractiveStates(states: InteractiveStates | undefined, axes: readonly VariantSetAxis[]): InteractiveStates | undefined {
  if (!states) return undefined;
  const out: InteractiveStates = {};
  for (const state of INTERACTIVE_STATES) {
    const mapping = states[state];
    if (mapping && typeof mapping === 'object' && !Array.isArray(mapping) && Object.keys(mapping).length && Object.entries(mapping).every(([id,value])=>axes.some(a=>a && a.id===id && Array.isArray(a.values) && a.values.includes(value)))) out[state] = { ...mapping };
  }
  return Object.keys(out).length ? out : undefined;
}
