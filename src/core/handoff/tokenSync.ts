import { parseVariable, reservedSegment, ThemeAxisSchema, VARIABLE_NAME, variableThemeProblem } from "../model/schema.ts";
import { applyVariablesPatch, type ThemeAxisInput } from "../model/themes.ts";
import { BRAND_GUIDE_PREFIX } from '../library/brandStyle.ts';
import type { JavDocument, ThemeAxis, Variable } from "../model/types.ts";
import { parseTokenJson, writeTokenJson } from "./tokenJson.ts";
import { parseTokenCss, writeTokenCss } from "./tokenCss.ts";

export type TokenFormat = "css" | "style-dictionary" | "w3c";
export const TOKEN_TEXT_LIMIT = 1024 * 1024;
export const TOKEN_COUNT_LIMIT = 4096;
export interface TokenBundle { variables: Record<string, Variable>; themes: ThemeAxis[]; warnings: string[] }
export interface TokenPatch { variables: Record<string, Variable>; themes: Record<string, ThemeAxisInput> }
export interface TokenPlan { patch: TokenPatch; added: string[]; changed: string[]; unchanged: string[]; changedThemes: string[]; warnings: string[]; expected: string }
export type TokenSource = Pick<JavDocument, "variables" | "themes">;

export function validTokenName(name: string): void {
  if (!VARIABLE_NAME.test(name) || reservedSegment(name)) throw new Error(`Nombre de token inválido: ${name}`);
  if (name.startsWith(BRAND_GUIDE_PREFIX)) throw new Error('El espacio reservado de la guía de marca no se puede modificar mediante tokens.');
}

/** Claves ordenadas: cambios de orden de JSON no invalidan una revisión de valores. */
export function tokenStableJson(value: unknown): string {
  const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object"
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v;
  return JSON.stringify(sorted(value));
}

/** Comparación exacta, sin colisiones de hash; solo contiene variables y ejes. */
export function tokenSourceFingerprint(source: TokenSource): string {
  return tokenStableJson({ variables: source.variables, themes: source.themes ?? [] });
}

function checkBundle(raw: TokenBundle): TokenBundle {
  if (Object.keys(raw.variables).length > TOKEN_COUNT_LIMIT) throw new Error(`Máximo ${TOKEN_COUNT_LIMIT} tokens`);
  if (raw.themes.length > 4) throw new Error("Máximo 4 ejes de tokens");
  const themes = raw.themes.map(a => ThemeAxisSchema.parse(a));
  if (new Set(themes.map(a => a.id)).size !== themes.length) throw new Error("Eje de tokens repetido");
  const variables = Object.fromEntries(Object.entries(raw.variables).map(([name, variable]) => {
    validTokenName(name);
    return [name, parseVariable(variable, name)];
  }));
  const depths = new Map<string, number>();
  const visit = (key: string, seen: Set<string>): number => {
      if (seen.has(key)) throw new Error(`Alias circular en $${key}`);
      if (seen.size >= 9) throw new Error("Cadena de alias demasiado larga");
      const cached = depths.get(key);
      if (cached !== undefined) return cached;
      const v = variables[key];
      if (!v) return 0; // Un token parcial puede referir al documento de destino; el preview lo valida.
      let depth = 0;
      for (const value of new Set([v.value, ...Object.values(v.values ?? {})])) {
        if (typeof value === "string" && value.startsWith("$")) {
          const target = value.slice(1);
          if (target.startsWith(BRAND_GUIDE_PREFIX)) throw new Error('Los tokens no pueden referir al espacio reservado de la guía de marca.');
          if (variables[target] && variables[target].type !== v.type) throw new Error(`$${key}: alias de tipo incompatible`);
          depth = Math.max(depth, 1 + visit(target, new Set([...seen, key])));
        }
      }
      if (depth > 8) throw new Error("Cadena de alias demasiado larga");
      depths.set(key, depth);
      return depth;
    };
  for (const [name, variable] of Object.entries(variables)) {
    const problem = variableThemeProblem(themes, name, variable);
    if (problem) throw new Error(problem);
    visit(name, new Set());
  }
  return { variables, themes, warnings: raw.warnings };
}

export function parseTokens(text: string, format: TokenFormat): TokenBundle {
  if (text.length > TOKEN_TEXT_LIMIT || new TextEncoder().encode(text).byteLength > TOKEN_TEXT_LIMIT) throw new Error("El archivo supera el límite de 1 MiB");
  return checkBundle(format === "css" ? parseTokenCss(text) : parseTokenJson(text, format));
}

export function exportTokens(source: TokenSource, format: TokenFormat): string {
  const variables = Object.fromEntries(Object.entries(source.variables).filter(([name])=>!name.startsWith(BRAND_GUIDE_PREFIX)));
  const bundle = checkBundle({ variables, themes: source.themes ?? [], warnings: [] });
  const text = format === "css" ? writeTokenCss(bundle) : writeTokenJson(bundle, format);
  if (new TextEncoder().encode(text).byteLength > TOKEN_TEXT_LIMIT) throw new Error("La salida supera el límite de 1 MiB");
  return text;
}

/** Importación aditiva: solo reemplaza nombres presentes en el archivo, nunca borra los ausentes. */
export function planTokenImport(doc: JavDocument, bundle: TokenBundle): TokenPlan {
  const checked = checkBundle(bundle);
  const themes = Object.fromEntries(checked.themes.map(({ id, ...axis }) => [id, axis]));
  const patch = { variables: checked.variables, themes };
  const result = applyVariablesPatch(doc, patch);
  if (result.warnings.length) throw new Error(result.warnings.join(". "));
  const added: string[] = [], changed: string[] = [], unchanged: string[] = [];
  for (const [name, value] of Object.entries(checked.variables)) {
    if (!Object.hasOwn(doc.variables, name)) added.push(name);
    else if (tokenStableJson(doc.variables[name]) === tokenStableJson(value)) unchanged.push(name);
    else changed.push(name);
  }
  const changedThemes = checked.themes.filter(a => tokenStableJson(a) !== tokenStableJson(doc.themes?.find(x => x.id === a.id))).map(a => a.id);
  return { patch, added, changed, unchanged, changedThemes, warnings: checked.warnings, expected: tokenSourceFingerprint(doc) };
}
