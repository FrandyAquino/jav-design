import { isSafeColor } from "../../../core/model/safe.ts";
import { aliasProblem, aliasTarget, MAX_MODES, themeId, type ThemeAxisInput, type VariablesPatch } from "../../../core/model/themes.ts";
import type { JavDocument, ThemeAxis, Variable, VariableValue } from "../../../core/model/types.ts";
import { resolveVariable } from "../../../core/render/resolve.ts";

type VarType = Variable["type"];

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FORBIDDEN_TEXT = /[{}<>`\;]/;
const NUMBER = /^-?(\d+\.?\d*|\.\d+)$/;

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;

export const TYPE_WORD: Record<VarType, string> = { color: "un color", number: "un número", string: "un texto" };

/** Copy de «error de formato» por tipo (celdas y formulario de nueva variable). */
export const FORMAT_ERROR: Record<VarType, string> = {
  color: "Color en formato #RRGGBB o $variable",
  number: "Escribe un número o $variable",
  string: "Sin { } < > ` \\ ;",
};

export type ParsedCell = { value: VariableValue } | { error: string };

/**
 * Valida el texto de una celda según el tipo de la variable. No mira el documento: la existencia, el tipo
 * y los ciclos de un alias los comprueba `cellEdit` (con `aliasProblem`).
 */
export function parseCellInput(type: VarType, raw: string): ParsedCell {
  const text = raw.trim();
  if (text.startsWith("$")) {
    const target = aliasTarget(text);
    return target === null ? { error: FORMAT_ERROR[type] } : { value: text };
  }
  if (type === "color") {
    const hex = HEX.exec(text);
    if (hex) return { value: `#${hex[1].toUpperCase()}` };
    // Otros colores válidos del documento (rgba(…), nombres) se respetan tal cual.
    return isSafeColor(text) ? { value: text } : { error: FORMAT_ERROR.color };
  }
  if (type === "number") {
    // Coma decimal aceptada: la tabla muestra los números en español («-0,8»).
    const n = text.replace(/\s*px$/i, "").replace(",", ".");
    return NUMBER.test(n) && Number.isFinite(Number(n)) ? { value: Number(n) } : { error: FORMAT_ERROR.number };
  }
  return FORBIDDEN_TEXT.test(raw) ? { error: FORMAT_ERROR.string } : { value: raw };
}

export interface CellState {
  kind: "own" | "inherited" | "alias" | "broken";
  /** Texto a mostrar: el literal, o el alias tal cual (`$blue.600`). */
  display: string;
  /** Valor literal final tras seguir alias; `undefined` si el alias está roto. */
  resolved: VariableValue | undefined;
  /** Texto del tooltip; `undefined` si no hace falta. */
  tip: string | undefined;
  /** Destino del alias (sin `$`) en `alias` y `broken`. */
  target?: string;
  /** Valor tal cual está guardado (propio o heredado). */
  raw: VariableValue;
}

function axisOf(doc: JavDocument, v: Variable): ThemeAxis | undefined {
  return v.axis === undefined ? undefined : doc.themes?.find((a) => a.id === v.axis);
}

/** Valor guardado de la variable en un modo (`null` o modo desconocido = el único valor / `value`). */
function storedIn(v: Variable, axis: ThemeAxis | undefined, modeId: string | null): { raw: VariableValue; inheritedFrom?: string } {
  if (modeId === null || !axis) return { raw: v.value };
  const index = axis.modes.findIndex((m) => m.id === modeId);
  if (index <= 0) return { raw: v.value };
  const values = v.values;
  if (values && Object.hasOwn(values, modeId)) return { raw: values[modeId] };
  return { raw: v.value, inheritedFrom: axis.modes[0].name };
}

/** Estado de la celda de la variable `name` en el modo `modeId` (`null` = «Sin tema»). */
export function cellState(doc: JavDocument, name: string, modeId: string | null): CellState {
  const v = own(doc.variables, name);
  if (!v) return { kind: "broken", display: `$${name}`, resolved: undefined, tip: `Alias roto: $${name} no existe`, target: name, raw: "" };
  const axis = axisOf(doc, v);
  const { raw, inheritedFrom } = storedIn(v, axis, modeId);
  const modes = axis && modeId !== null ? { [axis.id]: modeId } : undefined;
  const resolved = resolveVariable(doc, name, modes);
  const target = aliasTarget(raw);

  if (target !== null) {
    if (resolved.problem) {
      return { kind: "broken", display: String(raw), resolved: undefined, tip: brokenTip(doc, v.type, target, resolved), target, raw };
    }
    const shown = String(resolved.value);
    return { kind: "alias", display: String(raw), resolved: resolved.value, tip: `Alias de $${target} · ${shown}`, target, raw };
  }
  if (inheritedFrom !== undefined) {
    return { kind: "inherited", display: String(raw), resolved: resolved.value, tip: `Hereda de «${inheritedFrom}»`, raw };
  }
  return { kind: "own", display: String(raw), resolved: resolved.value, tip: undefined, raw };
}

function brokenTip(doc: JavDocument, type: VarType, target: string, resolved: ReturnType<typeof resolveVariable>): string {
  const last = resolved.chain[resolved.chain.length - 1] ?? target;
  switch (resolved.problem) {
    case "missing":
      return `Alias roto: $${last} no existe`;
    case "type": {
      const dest = own(doc.variables, last);
      return `Alias roto: $${last} es ${dest ? TYPE_WORD[dest.type] : "de otro tipo"}, no ${TYPE_WORD[type]}`;
    }
    case "cycle":
      return `Alias roto: ciclo ${[...resolved.chain, resolved.chain[0]].map((n) => `$${n}`).join(" → ")}`;
    default:
      return "Alias roto: demasiados niveles de alias";
  }
}

export interface AliasSuggestion {
  name: string;
  type: VarType;
  /** Valor literal en los modos predeterminados (o los indicados); `undefined` si está roto. */
  resolved: VariableValue | undefined;
}

export const MAX_SUGGESTIONS = 8;

/**
 * Variables que `name` puede usar como alias: mismo tipo, sin la propia ni las que crearían un ciclo,
 * filtradas por `query` (con o sin `$`). Máx. 8; primero las que empiezan por la consulta.
 */
export function aliasSuggestions(doc: JavDocument, name: string, type: VarType, query: string): AliasSuggestion[] {
  const q = query.trim().replace(/^\$/, "").toLowerCase();
  const hits: AliasSuggestion[] = [];
  for (const [other, v] of Object.entries(doc.variables)) {
    if (other === name || v.type !== type) continue;
    if (q && !other.toLowerCase().includes(q)) continue;
    if (aliasProblem(doc.variables, name, type, other) !== null) continue;
    hits.push({ name: other, type: v.type, resolved: resolveVariable(doc, other).value });
  }
  const rank = (n: string) => (q && n.toLowerCase().startsWith(q) ? 0 : 1);
  hits.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  return hits.slice(0, MAX_SUGGESTIONS);
}

export type CellEdit = { patch: VariablesPatch } | { error: string } | { unchanged: true };

/**
 * Qué enviar al guardar una celda. `modeId` es el modo de la celda (`null` = «Sin tema»); `raw` el texto
 * escrito. Vacío en un modo que no es el primero = volver a heredar. Valida alias con `aliasProblem`.
 */
export function cellEdit(doc: JavDocument, name: string, modeId: string | null, raw: string): CellEdit {
  const v = own(doc.variables, name);
  if (!v) return { error: `$${name} no existe` };
  const axis = axisOf(doc, v);
  const isFirst = modeId === null || !axis || axis.modes[0]?.id === modeId || !axis.modes.some((m) => m.id === modeId);
  const next: Variable = { ...v };

  if (raw.trim() === "") {
    if (isFirst) return { error: "El modo predeterminado necesita un valor" };
    return dropMode(name, v, modeId!);
  }
  const parsed = parseCellInput(v.type, raw);
  if ("error" in parsed) return parsed;
  const target = aliasTarget(parsed.value);
  if (target !== null) {
    const problem = aliasProblem(doc.variables, name, v.type, target);
    if (problem) return { error: problem };
  }
  if (isFirst) {
    if (parsed.value === v.value) return { unchanged: true };
    next.value = parsed.value;
  } else {
    const values = { ...(v.values ?? {}) };
    if (Object.hasOwn(values, modeId!) && values[modeId!] === parsed.value) return { unchanged: true };
    values[modeId!] = parsed.value;
    next.values = values;
  }
  return { patch: { variables: { [name]: next } } };
}

function dropMode(name: string, v: Variable, modeId: string): CellEdit {
  if (!v.values || !Object.hasOwn(v.values, modeId)) return { unchanged: true };
  const next: Variable = { ...v };
  const values = { ...v.values };
  delete values[modeId];
  if (Object.keys(values).length) next.values = values;
  else delete next.values;
  return { patch: { variables: { [name]: next } } };
}

const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();
const axisInput = (axis: ThemeAxis, modes = axis.modes): ThemeAxisInput => ({ name: axis.name, modes: modes.map((m) => ({ ...m })) });

/** Nombre libre entre `taken` con la forma `${base} N` (N desde `start`). */
function freeName(base: string, start: number, taken: string[]): string {
  const used = new Set(taken.map(nameKey));
  for (let n = start; ; n++) if (!used.has(nameKey(`${base} ${n}`))) return `${base} ${n}`;
}

/** «Añadir claro y oscuro»: eje «Modo» (Claro, Oscuro) y todos los colores sin eje pasan a él, sin `values`. */
export function addLightDarkPatch(doc: JavDocument): VariablesPatch {
  const axes = doc.themes ?? [];
  const id = themeId("Modo", axes.map((a) => a.id));
  const name = axes.some((a) => nameKey(a.name) === "modo") ? freeName("Modo", 2, axes.map((a) => a.name)) : "Modo";
  const variables: Record<string, Variable> = {};
  for (const [key, v] of Object.entries(doc.variables)) {
    if (v.type === "color" && v.axis === undefined) variables[key] = { ...v, axis: id };
  }
  return {
    themes: { [id]: { name, modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] } },
    ...(Object.keys(variables).length ? { variables } : {}),
  };
}

/** «Añadir eje»: «Eje N» con «Modo 1» y «Modo 2». Devuelve también el id para abrir su diálogo de renombrar. */
export function newAxisPatch(doc: JavDocument): { patch: VariablesPatch; axisId: string } {
  const axes = doc.themes ?? [];
  const name = freeName("Eje", axes.length + 1, axes.map((a) => a.name));
  const axisId = themeId(name, axes.map((a) => a.id));
  return { axisId, patch: { themes: { [axisId]: { name, modes: [{ id: "modo-1", name: "Modo 1" }, { id: "modo-2", name: "Modo 2" }] } } } };
}

export const renameAxisPatch = (axis: ThemeAxis, name: string): VariablesPatch => ({ themes: { [axis.id]: { ...axisInput(axis), name: name.trim() } } });

export const renameModePatch = (axis: ThemeAxis, modeId: string, name: string): VariablesPatch => ({
  themes: { [axis.id]: axisInput(axis, axis.modes.map((m) => (m.id === modeId ? { ...m, name: name.trim() } : m))) },
});

/** «Añadir modo»: «Modo N» al final. `null` si ya hay 8. */
export function addModePatch(axis: ThemeAxis): { patch: VariablesPatch; modeId: string } | null {
  if (axis.modes.length >= MAX_MODES) return null;
  const name = freeName("Modo", axis.modes.length + 1, axis.modes.map((m) => m.name));
  const modeId = themeId(name, axis.modes.map((m) => m.id));
  return { modeId, patch: { themes: { [axis.id]: axisInput(axis, [...axis.modes, { id: modeId, name }]) } } };
}

/** «Usar como predeterminado»: el modo pasa al primer puesto (el núcleo reordena los valores). */
export function makeDefaultModePatch(axis: ThemeAxis, modeId: string): VariablesPatch {
  const mode = axis.modes.find((m) => m.id === modeId);
  if (!mode) return {};
  return { themes: { [axis.id]: axisInput(axis, [mode, ...axis.modes.filter((m) => m.id !== modeId)]) } };
}

/** «Borrar modo». `null` si es el único. */
export function deleteModePatch(axis: ThemeAxis, modeId: string): VariablesPatch | null {
  if (axis.modes.length <= 1) return null;
  return { themes: { [axis.id]: axisInput(axis, axis.modes.filter((m) => m.id !== modeId)) } };
}

export const deleteAxisPatch = (axis: ThemeAxis): VariablesPatch => ({ themes: { [axis.id]: null } });

/** «Cambiar tema de $x»: conserva `value` y descarta `values`. `axisId` `null` = «Sin tema». */
export function changeAxisPatch(doc: JavDocument, name: string, axisId: string | null): VariablesPatch | null {
  const v = own(doc.variables, name);
  if (!v || (v.axis ?? null) === axisId) return null;
  const next: Variable = { ...v };
  delete next.values;
  if (axisId === null) delete next.axis;
  else next.axis = axisId;
  return { variables: { [name]: next } };
}

export type NameCheck = { name: string } | { error: string };

/**
 * Valida el nombre de un eje o modo. `others` son los nombres de los demás (sin el que se renombra).
 * El id no cambia al renombrar, así que solo cuenta el nombre.
 */
export function checkThemeName(kind: "axis" | "mode", raw: string, others: string[]): NameCheck {
  const name = raw.trim().normalize("NFC");
  if (!name) return { error: "El nombre no puede estar vacío" };
  if (name.length > 32) return { error: "Máximo 32 caracteres" };
  if (/[<>{}`\\\u0000-\u001f\u007f\u2028\u2029]/.test(name)) return { error: "Sin < > { } ` \\" };
  if (others.some((o) => nameKey(o) === nameKey(name))) {
    return { error: kind === "axis" ? `Ya existe un eje «${name}»` : `Ya existe un modo «${name}» en este eje` };
  }
  return { name };
}
