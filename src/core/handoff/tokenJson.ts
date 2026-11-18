import type { ThemeAxis, Variable, VariableValue } from "../model/types.ts";
import { ownRecord as record } from "../model/componentVariants.ts";
import { RESERVED_KEYS } from "../model/safe.ts";
import { BRAND_GUIDE_PREFIX } from '../library/brandStyle.ts';
import { readDtcgColor, writeDtcgColor } from "./tokenColor.ts";
import type { TokenBundle, TokenFormat } from "./tokenSync.ts";

const EXT = "org.jav-design";
const extension = (v: Record<string, unknown>) => record(record(v.$extensions)?.[EXT]) ?? {};
const alias = (v: unknown): string | null => typeof v === "string" && /^\{[\w.-]+\}$/.test(v) ? `$${v.slice(1, -1)}` : null;

export function parseTokenJson(text: string, format: Exclude<TokenFormat, "css">): TokenBundle {
  const root = record(JSON.parse(text));
  if (!root) throw new Error("Tokens: se esperaba un objeto JSON");
  const variables: Record<string, Variable> = Object.create(null);
  const restoredNames = new Map<string,string>();
  const rootExt = extension(root);
  const themes = (rootExt.themes ?? []) as ThemeAxis[];
  if (!Array.isArray(themes)) throw new Error("Tokens: ejes inválidos");
  const dtcg = format === "w3c";
  let visited = 0;
  const visit = (object: Record<string, unknown>, path: string[], inheritedType?: unknown): void => {
    if (++visited > 16384 || path.length > 32) throw new Error("Tokens: árbol demasiado grande o profundo");
    const ownType = object[dtcg ? "$type" : "type"];
    if (typeof ownType === "string" && !["color", "number", "string"].includes(ownType)) throw new Error(`Tipo de token no representable: ${ownType}`);
    const type = typeof ownType === "string" ? ownType : inheritedType;
    const key = dtcg ? "$value" : "value";
    if (Object.hasOwn(object, key) && (dtcg || !record(object[key]))) {
      if (!path.length || !["color", "number", "string"].includes(String(type))) throw new Error(`Tipo de token no representable: ${String(type)}`);
      const pathName = path.join('.');
      if (pathName.startsWith(BRAND_GUIDE_PREFIX)) throw new Error('El espacio reservado de la guía de marca no se puede modificar mediante tokens.');
      if (pathName.split('.').some(part=>RESERVED_KEYS.has(part))) throw new Error(`Nombre de token inválido: ${pathName}`);
      const ext = extension(object);
      if (ext.originalName !== undefined && typeof ext.originalName !== 'string') throw new Error('Nombre original de token inválido');
      const name = typeof ext.originalName === 'string' ? ext.originalName : pathName;
      if (Object.hasOwn(variables, name)) throw new Error(`Token repetido: ${name}`);
      const metadata = new Set(['type','value','description','attributes','comment','deprecated']);
      if (Object.entries(object).some(([field,child])=>!field.startsWith('$') && (dtcg || (!metadata.has(field) && record(child))))) throw new Error(`El token ${pathName} también contiene hijos de un grupo`);
      restoredNames.set(pathName,name);
      const raw = object[key];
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
  // El valor estándar referencia rutas del archivo; los modos de la extensión ya usan nombres Jav.
  for (const variable of Object.values(variables)) if (typeof variable.value === 'string' && variable.value.startsWith('$')) {
    const target = variable.value.slice(1);
    variable.value = `$${restoredNames.get(target) ?? target}`;
  }
  return { variables, themes, warnings: [] };
}

export function writeTokenJson(bundle: TokenBundle, format: Exclude<TokenFormat, "css">): string {
  const dtcg = format === "w3c";
  const output: Record<string, unknown> = { $extensions: { [EXT]: { themes: bundle.themes } } };
  const entries = Object.entries(bundle.variables).sort(([a],[b])=>a<b?-1:a>b?1:0);
  const occupied = new Set<string>(), groups = new Set<string>();
  for (const [name] of entries) {
    occupied.add(name);
    for (let dot=name.indexOf('.');dot>=0;dot=name.indexOf('.',dot+1)) {
      const parent=name.slice(0,dot);occupied.add(parent);groups.add(parent);
    }
  }
  const paths = new Map<string,string>();
  for (const [name] of entries) {
    let path=name;
    if (groups.has(name)) {
      const base=`${name}.jav-value`;path=base;
      for(let suffix=2;occupied.has(path);suffix++)path=`${base}-${suffix}`;
      occupied.add(path);
    }
    paths.set(name,path);
  }
  for (const [name, variable] of entries) {
    let value: unknown = variable.value;
    const ext: Record<string, unknown> = {};
    const path=paths.get(name)!;
    // Un token no puede ser también un grupo. La hoja nueva conserva identidad explícita y aliases estándar.
    if(path!==name)ext.originalName=name;
    if (typeof value === "string" && value.startsWith("$")) value = `{${paths.get(value.slice(1)) ?? value.slice(1)}}`;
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
    const parts = path.split(".");
    for (const part of parts.slice(0, -1)) {
      const child = record(group[part]);
      const valueKey = dtcg ? "$value" : "value";
      const leaf = child && Object.hasOwn(child, valueKey) && (dtcg || !record(child[valueKey]));
      if (group[part] !== undefined && (!child || leaf)) throw new Error(`El token ${name} colisiona con un grupo`);
      group[part] ??= {};
      group = group[part] as Record<string, unknown>;
    }
    const last = parts.at(-1)!;
    if (group[last] !== undefined) throw new Error(`El token ${name} colisiona con un grupo`);
    group[last] = token;
  }
  return JSON.stringify(output, null, 2) + "\n";
}
