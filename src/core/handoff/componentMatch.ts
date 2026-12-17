import { pascal, reactBindings, reactCallable } from "../export/reactContract.ts";
import { propModel } from "../export/reactProps.ts";
import { codeConnectProblem, type CodeConnectDef } from "../model/codeConnect.ts";
import { labelOf } from "../model/componentVariants.ts";
import { responsiveRoot } from "../model/responsive.ts";
import { walk } from "../model/tree.ts";
import type { ComponentPropDef, JavDocument, JavNode } from "../model/types.ts";

export interface Candidate {
  id: string;
  name: string;
  props: { id: string; type: ComponentPropDef["type"] }[];
  axes: { id: string; values: string[] }[];
  slots: { name: string; prop: string }[];
  codeConnect?: CodeConnectDef | null;
  sources?: string[];
  instances?: string[];
  reasons?: string[];
  expanded?: string[];
}

export const MAX_DESIGN_COMPONENTS = 256;

/** Recorre referencias una vez, sin materializar instancias ni exponer textos o valores de sus propiedades. */
export function designComponents(doc: JavDocument, root: JavNode): Candidate[] {
  const byId = new Map<string, JavNode>();
  for (const page of doc.pages) walk(page.children, n => { byId.set(n.id, n); });
  const responsive = !!responsiveRoot(doc, root.id);
  const describe = (comp: JavNode) => {
    const model = propModel(doc, comp.id) ?? undefined;
    const owner = model?.owner ?? comp;
    const { slots, slotProps, textProps } = reactBindings(doc, comp, model);
    const reasons: string[] = [];
    if (responsive) reasons.push("El perfil responsive exige conservar el diseño expandido.");
    if ((model?.comps ?? [comp]).some(c => Object.keys(c.theme ?? {}).length)) reasons.push("El componente tiene un tema propio.");
    const props: Candidate["props"] = (model?.props ?? []).map(({ id, type }) => ({ id, type }));
    for (const id of textProps.values()) props.push({ id, type: "text" });
    const candidate = {
      id: owner.id, name: labelOf(owner), props, reasons, codeConnect: owner.codeConnect ?? null,
      axes: (model?.axes ?? []).map(({ id, values }) => ({ id, values: [...values] })),
      slots: slots.map(s => ({ name: s.name, prop: slotProps.get(s.id)! })),
      instances: [] as string[], sources: [] as string[], expanded: [] as string[],
    };
    return { candidate, textProps, model };
  };
  const contracts = new Map<string, ReturnType<typeof describe>>();
  const results: ReturnType<typeof describe>["candidate"][] = [];
  const seen = new Set<string>();
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    if (node.children) for (let i = node.children.length - 1; i >= 0; i--) pending.push(node.children[i]);
    const inst = node.type === "instance" ? node : undefined;
    const comp = inst ? byId.get(inst.ref ?? "") : node;
    if (!comp?.reusable) continue;
    let contract = contracts.get(comp.id);
    if (!contract) {
      if (results.length >= MAX_DESIGN_COMPONENTS) {
        for (const result of results) result.reasons.push("La selección supera el límite de componentes. Elige un frame más pequeño.");
        break;
      }
      contract = describe(comp);
      results.push(contract.candidate);
      for (const member of contract.model?.comps ?? [comp]) contracts.set(member.id, contract);
    }
    const { candidate } = contract;
    if (!candidate.sources.includes(comp.id)) {
      candidate.sources.push(comp.id);
      if (inst) for (const child of comp.children ?? []) pending.push(child);
    }
    if (inst) {
      candidate.instances.push(inst.id);
      if (!reactCallable(inst, contract)) candidate.expanded.push(inst.id);
    }
    for (const prop of contract.model?.props ?? []) {
      if (prop.type !== "swap") continue;
      for (const id of [prop.default, inst?.propValues?.[prop.id]]) {
        const target = typeof id === "string" ? byId.get(id) : undefined;
        if (target?.reusable && !seen.has(target.id)) pending.push(target);
      }
    }
  }
  for (const c of results) {
    if (c.expanded.length && c.expanded.length === c.instances.length) c.reasons.push("Los overrides o temas impiden reutilizar las instancias.");
  }
  return results;
}

type PropKind = ComponentPropDef["type"] | "slot";

export interface ProjectProp {
  name: string;
  required: boolean;
  accepts: PropKind[];
  literals?: string[];
}

export interface ProjectExport {
  /** El mismo símbolo puede estar publicado por varios módulos. */
  identity: string;
  module: string;
  export: string;
  name: string;
  explicitOnly?: boolean;
  props?: ProjectProp[];
}

export interface ComponentMatch {
  id: string;
  status: "explicit" | "compatible" | "suggestion" | "ambiguous" | "incompatible" | "missing";
  mapping?: CodeConnectDef;
  reasons: string[];
  alternatives: { module: string; export: string; reasons: string[] }[];
}

function assess(design: Candidate, item: ProjectExport) {
  const reasons: string[] = [];
  const declared = design.codeConnect;
  const mapping = declared ?? { module: item.module, export: item.export };
  const props = new Map(item.props?.map(prop => [prop.name, prop]));
  const used = new Set<string>();
  const inferred: Record<string, string> = {};
  const take = (target: string, kind: PropKind, values?: string[]) => {
    const prop = props.get(target);
    if (used.has(target)) reasons.push(`Se repite el destino ${target}.`);
    if (!prop) reasons.push(`Falta la prop ${target}.`);
    else if (!prop.accepts.includes(kind) && !values?.every(v => prop.literals?.includes(v))) {
      reasons.push(`Tipo incompatible para ${target}.`);
    }
    used.add(target);
  };
  const mapped = (id: string) => Object.hasOwn(declared?.props ?? {}, id) ? declared!.props![id] : id;
  take("className", "text");
  for (const { id, type } of design.props) take(mapped(id), type);
  for (const { id, values } of design.axes) {
    let target = mapped(id);
    if (!declared && !props.has(id)) {
      // Un eje renombrado solo se deduce por un conjunto exacto e inequívoco de literales.
      const possible = item.props?.filter(p => !used.has(p.name) && p.literals?.length === values.length && values.every(v => p.literals!.includes(v)));
      if (possible?.length === 1) target = inferred[id] = possible[0].name;
    }
    take(target, "text", values);
  }
  for (const { name, prop } of design.slots) take(Object.hasOwn(declared?.slots ?? {}, name) ? declared!.slots![name] : prop, "slot");
  for (const key of Object.keys(declared?.props ?? {})) {
    if (![...design.props, ...design.axes].some(p => p.id === key)) reasons.push(`La prop o el eje ${key} ya no existe.`);
  }
  for (const key of Object.keys(declared?.slots ?? {})) {
    if (!design.slots.some(s => s.name === key)) reasons.push(`El slot ${key} ya no existe.`);
  }
  for (const prop of props.values()) {
    if (prop.required && !used.has(prop.name)) reasons.push(`Falta la prop obligatoria ${prop.name}.`);
  }
  const result = Object.keys(inferred).length ? { ...mapping, props: inferred } : mapping;
  const problem = codeConnectProblem(result);
  if (problem) reasons.push(problem);
  return { mapping: result, reasons: reasons.slice(0, 12) };
}

/** La propuesta vive solo en el informe de esta exportación. Nunca cambia el vínculo del documento. */
export function matchComponent(design: Candidate, items: readonly ProjectExport[]): ComponentMatch {
  const { id, codeConnect: explicit } = design;
  const alternatives: ComponentMatch["alternatives"] = [];
  if (design.reasons?.length) return { id, status: "incompatible", reasons: design.reasons, alternatives };
  const name = pascal(design.name).toLowerCase();
  const choices = new Map<string, CodeConnectDef>();
  let suggestion = false;
  for (const item of items) {
    if (explicit ? item.module !== explicit.module || item.export !== explicit.export : item.explicitOnly || item.name.toLowerCase() !== name) continue;
    if (!item.props || (!explicit && !design.props.length && !design.axes.length && !design.slots.length)) {
      suggestion = true;
      alternatives.push({ module: item.module, export: item.export, reasons: ["Solo se pudo cotejar el nombre."] });
      continue;
    }
    const { mapping, reasons } = assess(design, item);
    if (!reasons.length && !choices.has(item.identity)) choices.set(item.identity, mapping);
    alternatives.push({ module: item.module, export: item.export, reasons });
  }
  const base = { id, alternatives: alternatives.slice(0, 16) };
  if (choices.size > 1) return { ...base, status: "ambiguous", reasons: ["Hay varios componentes compatibles."] };
  if (choices.size === 1) {
    return { ...base, status: explicit ? "explicit" : "compatible", mapping: [...choices.values()][0], reasons: [] };
  }
  if (suggestion) return { ...base, status: "suggestion", reasons: ["Sin tipos suficientes para verificar la compatibilidad."] };
  if (alternatives.length) return { ...base, status: "incompatible", reasons: alternatives[0].reasons };
  return { ...base, status: "missing", reasons: ["No se encontró el export en el proyecto."] };
}
