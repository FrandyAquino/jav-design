import { codeConnectOf, type CodeConnectDef } from "../model/codeConnect.ts";
import { locate, walk } from "../model/tree.ts";
import { slotsOf } from "../model/slots.ts";
import type { JavDocument } from "../model/types.ts";
import { propParams, type PropModel } from "./reactProps.ts";

export interface ConnectedSpec {
  id: string;
  fn: string;
  textProps: Map<string, string>;
  slotProps: Map<string, string>;
  model?: PropModel;
  swapAliases?: Map<string, string>;
  swapFns?: Map<string, string>;
}

/** Adaptador tipado: conserva el API generado por Jav y solo remapea datos declarativos al repo. */
export function connectedSource(doc: JavDocument, spec: ConnectedSpec, imported: string, defaults: string[]): { source: string; problem?: string } {
  const connection = codeConnectOf(doc, spec.id);
  if (!connection) return { source: "", problem: "conexión inválida" };
  const comp = spec.model?.comps[0] ?? locate(doc, spec.id)!.node;
  const texts = new Map<string, string>();
  walk(comp.children ?? [], node => { if (node.type === "text") texts.set(node.id, node.text ?? ""); });
  const auto = [...spec.textProps].map(([id, prop]) => ({ prop, value: JSON.stringify(texts.get(id) ?? "") }));
  const modelParams = spec.model ? propParams(spec.model, spec.swapAliases ?? new Map(), spec.swapFns ?? new Map()) : { sig: [], types: [] };
  const slots = [...new Set(spec.slotProps.values())];
  const sig = [...auto.map(p => `${p.prop} = ${p.value}`), ...modelParams.sig, ...slots, `className = ${JSON.stringify(defaults.join(" "))}`];
  const types = [...auto.map(p => `${p.prop}?: string`), ...modelParams.types, ...slots.map(p => `${p}?: ReactNode`), "className?: string"];
  const attrs = new Map<string, string>();
  const put = (target: string, value: string) => {
    if (attrs.has(target) || target === "className") return false;
    attrs.set(target, value);
    return true;
  };
  const usedProps = new Set<string>();
  const values = [
    ...auto.map(p => ({ prop: p.prop, value: p.prop })),
    ...(spec.model?.axes ?? []).map(a => ({ prop: a.id, value: a.id })),
    ...(spec.model?.props ?? []).flatMap(p => {
      const value = p.type === "swap" ? spec.swapAliases?.get(p.id) : p.id;
      return value ? [{ prop: p.id, value }] : [];
    }),
  ];
  for (const { prop, value } of values) {
    usedProps.add(prop);
    const target = Object.hasOwn(connection.props ?? {}, prop) ? connection.props![prop] : prop;
    if (!put(target, value)) return { source: "", problem: "propiedades de destino repetidas" };
  }
  if (Object.keys(connection.props ?? {}).some(p => !usedProps.has(p))) return { source: "", problem: "mapeo de una propiedad o eje que ya no existe" };
  const usedSlots = new Set<string>();
  const slotNames = new Map((spec.model?.comps ?? [comp]).flatMap(c => slotsOf(doc, c.id)).map(slot => [slot.id, slot.name]));
  for (const prop of slots) {
    const entries = [...spec.slotProps].filter(([, p]) => p === prop);
    const names = entries.map(([id]) => slotNames.get(id) ?? id);
    const mapped = new Set(names.flatMap(name => {
      usedSlots.add(name);
      return Object.hasOwn(connection.slots ?? {}, name) ? [connection.slots![name]] : [];
    }));
    if (mapped.size > 1) return { source: "", problem: "el mismo slot de variantes tiene destinos diferentes" };
    if (!put([...mapped][0] ?? prop, prop)) return { source: "", problem: "el slot y otra propiedad comparten destino" };
  }
  if (Object.keys(connection.slots ?? {}).some(s => !usedSlots.has(s))) return { source: "", problem: "mapeo de un slot que ya no existe" };
  const passed = [...attrs].map(([target, value]) => `${target}={${value}}`);
  return { source: `export function ${spec.fn}({ ${sig.join(", ")} }: { ${types.join("; ")} }) {\n  return <${imported} ${passed.join(" ")} className={className} />;\n}` };
}

export function connectedImport(connection: CodeConnectDef, alias: string): string {
  return connection.export === "default"
    ? `import ${alias} from ${JSON.stringify(connection.module)};\n`
    : `import { ${connection.export} as ${alias} } from ${JSON.stringify(connection.module)};\n`;
}
