import type { ThemeAxis, Variable, VariableValue } from "../model/types.ts";
import { parseSvgColor } from '../operations/svgStyle.ts';
import type { TokenBundle } from "./tokenSync.ts";

interface CssMeta { themes: ThemeAxis[]; tokens: Record<string, { name: string; type: Variable["type"]; description?: string; axis?: string; hasValues?: boolean }> }
const MARK = "jav-tokens-v1:";
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const CSS_NAME = /^[\w-]+$/;
const NUMBER = /^[+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?$/i;
const PIXELS = /^[+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?px$/i;

function stripComments(text: string): string {
  let out = "", quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") { quote = c; out += c; }
    else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new Error("Comentario CSS sin cerrar");
      out += " "; i = end + 1;
    } else out += c;
  }
  if (quote) throw new Error("Texto CSS sin cerrar");
  return out;
}

function quotedText(raw: string): string | null {
  if (!/^(?:"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*')$/.test(raw)) return null;
  return raw.slice(1, -1).replace(/\\([\da-f]{1,6})(?:\r\n|[ \n\r\t\f])?|\\([^\r\n\f])/gi, (_, hex: string | undefined, char: string | undefined) => {
    if (char !== undefined) return char;
    const code = parseInt(hex!, 16);
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw new Error("Escape CSS inválido");
    return String.fromCodePoint(code);
  });
}

function metadata(text: string): CssMeta | null {
  const hit = /\/\*\s*jav-tokens-v1:([^*]+)\*\//.exec(text);
  if (!hit) return null;
  const raw: unknown = JSON.parse(decodeURIComponent(hit[1].trim()));
  if (!object(raw) || !Array.isArray(raw.themes) || !object(raw.tokens)) throw new Error("Metadatos CSS inválidos");
  for (const [key, value] of Object.entries(raw.tokens)) {
    if (!CSS_NAME.test(key) || !object(value) || typeof value.name !== "string" || !["color", "number", "string"].includes(String(value.type))) throw new Error("Metadatos de token CSS inválidos");
  }
  return raw as unknown as CssMeta;
}

const colorLiteral = (s: string) => /^(?:#|(?:rgba?|hsla?|oklch|oklab|hwb|lab|lch|color|color-mix|(?:repeating-)?(?:linear|radial|conic)-gradient)\()/i.test(s) || s.toLowerCase()==='currentcolor' || (/^[a-z]+$/i.test(s) && parseSvgColor(s)!==null);

function cssValue(raw: string, type: Variable["type"], names: Map<string, string>): VariableValue {
  const alias = /^var\(\s*--([\w-]+)\s*\)$/.exec(raw);
  if (alias) return `$${names.get(alias[1]) ?? alias[1]}`;
  const quoted = type === "string" ? quotedText(raw) : null;
  if (quoted !== null) return quoted;
  if (/\b(?:url|expression|env|attr)\s*\(|[{}<>`\\]|!important/i.test(raw)) throw new Error("Valor CSS no representable");
  if (type === "number") {
    if (!NUMBER.test(raw) && !PIXELS.test(raw)) throw new Error(`Número CSS no representable: ${raw}`);
    return Number(raw.replace(/px$/i, ""));
  }
  if (/["']/.test(raw) || /var\(/i.test(raw)) throw new Error(`Valor CSS no representable: ${raw}`);
  return raw;
}

/** Cada delimitador se consume una vez; no se busca una llave por backtracking desde cada carácter. */
function* cssBlocks(text: string): Generator<{selector:string;body:string}> {
  let cursor=0;
  while(cursor<text.length) {
    const open=text.indexOf('{',cursor);
    if(open<0) {
      const tail=text.slice(cursor).trim();
      if(tail && !/^(?:@(import|charset)\b[^;{}]*;\s*)+$/.test(tail)) throw new Error('CSS anidado o incompleto no representable');
      return;
    }
    const close=text.indexOf('}',open+1),nested=text.indexOf('{',open+1);
    const selector=text.slice(cursor,open);
    if(close<0 || (nested>=0&&nested<close) || selector.includes('}')) throw new Error('CSS anidado o incompleto no representable');
    yield {selector:selector.trim().split(';').at(-1)!.trim(),body:text.slice(open+1,close)};
    cursor=close+1;
  }
}

export function parseTokenCss(text: string): TokenBundle {
  const meta = metadata(text);
  const clean = stripComments(text);
  const roots = new Map<string, string>();
  const modes: { axis: string; mode: string; values: Map<string, string> }[] = [];
  const themes = meta?.themes ?? [];
  const known = new Set<string>();
  for (const {selector,body} of cssBlocks(clean)) {
    const declarations=body.split(';');
    if (!declarations.some(declaration=>declaration.trim().startsWith('--'))) continue;
    let values: Map<string, string>;
    if (selector === ":root" || selector === "@theme" || selector === "@theme inline") values = roots;
    else {
      let axis: string, mode: string;
      const own = /^\[data-jav-([\w-]+)="([\w-]+)"\]$/.exec(selector);
      if (own && meta) { axis = own[1]; mode = own[2]; }
      else if (selector === ".dark" && !meta) {
        axis = "appearance"; mode = "dark";
        if (!themes.length) themes.push({ id: axis, name: "Apariencia", modes: [{ id: "light", name: "Claro" }, { id: mode, name: "Oscuro" }] });
      } else throw new Error(`Selector CSS de tokens no representable: ${selector}`);
      if (!themes.some(a => a.id === axis && a.modes.some(m => m.id === mode))) throw new Error("Modo CSS desconocido");
      const entry = modes.find(m => m.axis === axis && m.mode === mode);
      values = entry?.values ?? new Map();
      if (!entry) modes.push({ axis, mode, values });
    }
    for (const declaration of declarations) {
      const part = declaration.trim();
      if (!part) continue;
      const property = /^--([\w-]+)\s*:\s*([\s\S]+)$/.exec(part);
      if (!property) {
        if (part.startsWith("--")) throw new Error("Declaración CSS de token inválida");
        continue;
      }
      const key = `${selector}\0${property[1]}`;
      if (known.has(key) || values.has(property[1])) throw new Error(`Token CSS repetido: ${property[1]}`);
      known.add(key);
      values.set(property[1], property[2].trim());
    }
  }
  if (!roots.size && !meta) throw new Error("No hay variables en :root o @theme");
  const names = new Map([...roots.keys()].map(css => [css, meta?.tokens[css]?.name ?? css]));
  const inferred = new Map<string, Variable["type"]>();
  function typeOf(css: string, seen = new Set<string>()): Variable["type"] {
    const saved = meta?.tokens[css]?.type ?? inferred.get(css);
    if (saved) return saved;
    if (seen.has(css)) throw new Error("Alias CSS circular");
    if (seen.size >= 9) throw new Error('Cadena de alias demasiado larga');
    const raw = roots.get(css);
    if (raw === undefined) throw new Error(`Alias CSS sin tipo conocido: ${css}`);
    if (/^[+-]?(?:\d*\.)?\d+(?:[a-z]+|%)$/i.test(raw) && !PIXELS.test(raw)) throw new Error(`Unidad CSS no representable en --${css}: ${raw}. Convierte a píxeles o usa un token de texto entre comillas.`);
    const ref = /^var\(\s*--([\w-]+)\s*\)$/.exec(raw);
    const type = ref ? typeOf(ref[1], new Set([...seen, css])) : NUMBER.test(raw) || PIXELS.test(raw) ? "number" : colorLiteral(raw) ? "color" : "string";
    inferred.set(css, type);
    return type;
  }
  const variables: Record<string, Variable> = Object.create(null);
  for (const [css, raw] of roots) {
    const info = meta?.tokens[css];
    const name = names.get(css)!;
    if (Object.hasOwn(variables, name)) throw new Error(`Token CSS repetido: ${name}`);
    const type = typeOf(css);
    const themed = modes.filter(m => m.values.has(css));
    const axis = info?.axis ?? themed[0]?.axis;
    if (themed.some(m => m.axis !== axis)) throw new Error(`$${name}: varios ejes no representables`);
    const values = Object.fromEntries(themed.map(m => [m.mode, cssValue(m.values.get(css)!, type, names)]));
    variables[name] = { type, value: cssValue(raw, type, names),
      ...(info?.description !== undefined ? { description: info.description } : {}),
      ...(axis !== undefined ? { axis } : {}),
      ...(Object.keys(values).length || info?.hasValues ? { values } : {}),
    };
  }
  for (const mode of modes) for (const css of mode.values.keys()) if (!roots.has(css)) throw new Error(`Falta el valor base de --${css}`);
  const pixels = [...roots.values(), ...modes.flatMap(m => [...m.values.values()])].some(v => PIXELS.test(v));
  return { variables, themes, warnings: [
    ...(pixels ? ["Los valores px se importan como números de Jav; al exportar números se emiten sin unidad."] : []),
    ...(/@import\b/i.test(clean) ? ["Los @import no se cargan; solo se importan los tokens presentes en este archivo."] : []),
  ] };
}

export function writeTokenCss(bundle: TokenBundle): string {
  const meta: CssMeta = { themes: bundle.themes, tokens: {} };
  const names = new Map<string, string>();
  for (const [name, variable] of Object.entries(bundle.variables)) {
    const base = name.replace(/\./g, "-");
    let css = base, n = 2;
    while (Object.hasOwn(meta.tokens, css)) css = `${base}-${n++}`;
    names.set(name, css);
    meta.tokens[css] = { name, type: variable.type,
      ...(variable.description !== undefined ? { description: variable.description } : {}),
      ...(variable.axis !== undefined ? { axis: variable.axis } : {}),
      ...(variable.values !== undefined ? { hasValues: true } : {}),
    };
  }
  const value = (v: VariableValue, type: Variable["type"]): string => {
    if (typeof v === "string" && v.startsWith("$")) return `var(--${names.get(v.slice(1)) ?? v.slice(1).replace(/\./g, "-")})`;
    if (type === "string") {
      const escaped = String(v).replace(/["\\]/g, "\\$&").replace(/[\u0000-\u001f\u007f]/g, c => `\\${c.codePointAt(0)!.toString(16)} `);
      return `"${escaped}"`;
    }
    return String(v);
  };
  const lines = [`/* ${MARK}${encodeURIComponent(JSON.stringify(meta)).replace(/\*/g, "%2A")} */`, ":root {"];
  for (const [name, variable] of Object.entries(bundle.variables)) lines.push(`  --${names.get(name)}: ${value(variable.value, variable.type)};`);
  lines.push("}");
  for (const axis of bundle.themes) for (const mode of axis.modes.slice(1)) {
    const vars = Object.entries(bundle.variables).filter(([, v]) => v.axis === axis.id && v.values && Object.hasOwn(v.values, mode.id));
    if (!vars.length) continue;
    lines.push(`\n[data-jav-${axis.id}="${mode.id}"] {`);
    for (const [name, variable] of vars) lines.push(`  --${names.get(name)}: ${value(variable.values![mode.id], variable.type)};`);
    lines.push("}");
  }
  return lines.join("\n") + "\n";
}
