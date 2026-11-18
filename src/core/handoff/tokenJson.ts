import type { ThemeAxis, Variable, VariableValue } from "../model/types.ts";
import { ownRecord as record } from "../model/componentVariants.ts";
import { RESERVED_KEYS } from "../model/safe.ts";
import { readDtcgColor, writeDtcgColor } from "./tokenColor.ts";
import type { TokenBundle, TokenFormat } from "./tokenSync.ts";

const EXT = "org.jav-design";
const extension = (v: Record<string, unknown>) => record(record(v.$extensions)?.[EXT]) ?? {};
const alias = (v: unknown): string | null => typeof v === "string" && /^\{[\w.-]+\}$/.test(v) ? `$${v.slice(1, -1)}` : null;

export function parseTokenJson(text: string, format: Exclude<TokenFormat, "css">): TokenBundle {
  const root = record(JSON.parse(text));
  if (!root) throw new Error("Tokens: se esperaba un objeto JSON");
  const variables: Record<string, Variable> = Object.create(null);
  const rootExt = extension(root);
  const themes = (rootExt.themes ?? []) as ThemeAxis[];
  if (!Array.isArray(themes)) throw new Error("Tokens: ejes inválidos");
  const dtcg = format === "w3c";
  let visited = 0;
  const visit = (object: Record<string, unknown>, path: string[], inheritedType?: unknown): void => {
    if (++visited > 16384 || path.length > 32) throw new Error("Tokens: árbol demasiado grande o profundo");
    const ownType = object[dtcg ? "$type" : "type"];
    const type = typeof ownType === "string" ? ownType : inheritedType;
    const key = dtcg ? "$value" : "value";
    if (Object.hasOwn(object, key) && (dtcg || type !== undefined || !record(object[key]))) {
      if (!path.length || !["color", "number", "string"].includes(String(type))) throw new Error(`Tipo de token no representable: ${String(type)}`);
      const name = path.join(".");
      if (Object.hasOwn(variables, name)) throw new Error(`Token repetido: ${name}`);
      const raw = object[key];
      const ext = extension(object);
      let value: VariableValue;
      const ref = alias(raw);
      if (ref) value = ref;
      else if (dtcg && type === "color") {
        value = readDtcgColor(raw);
        if (typeof ext.cssValue === "string" && JSON.stringify(writeDtcgColor(ext.cssValue)) === JSON.stringify(raw)) value = ext.cssValue;
      } else if (typeof raw === "string" || typeof raw === "number") value = raw;
      else throw new Error(`Valor no representable en ${name}`);
      const description = object[dtcg ? "$description" : "description"];
      variables[name] = { type: type as Variable["type"], value,
        ...(description !== undefined ? { description: description as string } : {}),
        ...(ext.axis !== undefined ? { axis: ext.axis as string } : {}),
        ...(ext.values !== undefined ? { values: ext.values as Record<string, VariableValue> } : {}),
      };
      return;
    }
    for (const [name, child] of Object.entries(object)) {
      if (name.startsWith("$") || (!dtcg && ["type", "description"].includes(name) && typeof child === "string")) continue;
      if (RESERVED_KEYS.has(name)) throw new Error(`Nombre de token inválido: ${name}`);
      const group = record(child);
      if (!group) throw new Error(`Grupo de tokens inválido: ${[...path, name].join(".")}`);
      visit(group, [...path, name], type);
    }
  };
  visit(root, []);
  return { variables, themes, warnings: [] };
}

export function writeTokenJson(bundle: TokenBundle, format: Exclude<TokenFormat, "css">): string {
  const dtcg = format === "w3c";
  const output: Record<string, unknown> = { $extensions: { [EXT]: { themes: bundle.themes } } };
  for (const [name, variable] of Object.entries(bundle.variables)) {
    let value: unknown = variable.value;
    const ext: Record<string, unknown> = {};
    if (typeof value === "string" && value.startsWith("$")) value = `{${value.slice(1)}}`;
    else if (dtcg && variable.type === "color") { ext.cssValue = value; value = writeDtcgColor(String(value)); }
    if (variable.axis !== undefined) ext.axis = variable.axis;
    if (variable.values !== undefined) ext.values = variable.values;
    const token = {
      [dtcg ? "$type" : "type"]: variable.type,
      [dtcg ? "$value" : "value"]: value,
      ...(variable.description !== undefined ? { [dtcg ? "$description" : "description"]: variable.description } : {}),
      ...(Object.keys(ext).length ? { $extensions: { [EXT]: ext } } : {}),
    };
    let group = output;
    const parts = name.split(".");
    for (const part of parts.slice(0, -1)) {
      if (group[part] !== undefined && (!record(group[part]) || Object.hasOwn(group[part] as object, dtcg ? "$value" : "value"))) throw new Error(`El token ${name} colisiona con un grupo`);
      group[part] ??= {};
      group = group[part] as Record<string, unknown>;
    }
    const last = parts.at(-1)!;
    if (group[last] !== undefined) throw new Error(`El token ${name} colisiona con un grupo`);
    group[last] = token;
  }
  return JSON.stringify(output, null, 2) + "\n";
}
