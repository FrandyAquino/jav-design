import { cloneDocumentData } from "./clone.ts";
import {
  JavValidationError,
  parseVariable,
  reservedKeyMessage,
  reservedSegment,
  THEME_ID_MESSAGE,
  ThemeAxisInputSchema,
  VARIABLE_NAME,
  variableThemeProblem,
} from "./schema.ts";
import { isSafeThemeId } from "./safe.ts";
import { walk } from "./tree.ts";
import type { JavDocument, JavNode, ThemeAxis, ThemeMode, Variable, VariableValue } from "./types.ts";

export const MAX_AXES = 4;
export const MAX_MODES = 8;
export const MAX_ALIAS_DEPTH = 8;

export interface ThemeAxisInput {
  name: string;
  modes: ThemeMode[];
}

/** Parche de variables y temas: `null` borra la variable o el eje. La lista de modos de un eje es completa y ordenada. */
export interface VariablesPatch {
  variables?: Record<string, Variable | null>;
  themes?: Record<string, ThemeAxisInput | null>;
}

export interface VariablesPatchResult {
  doc: JavDocument;
  warnings: string[];
  summary: string;
  /** Nodos cuyo `theme` (o el de sus overrides) se limpió por borrar ejes o modos. */
  changedNodes: string[];
}

const ALIAS = /^\$[\w.-]+$/;

/** `"$a.b"` → `"a.b"`; cualquier otra cosa → `null`. */
export function aliasTarget(value: unknown): string | null {
  return typeof value === "string" && ALIAS.test(value) ? value.slice(1) : null;
}

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;

/** Todos los valores de una variable (el del primer modo y los de los demás). */
function allValues(v: Variable): VariableValue[] {
  return [v.value, ...Object.values(v.values ?? {})];
}

/** Destinos de alias de una variable en cualquier modo, sin repetir. */
function aliasEdges(v: Variable): string[] {
  const out: string[] = [];
  for (const value of allValues(v)) {
    const target = aliasTarget(value);
    if (target !== null && !out.includes(target)) out.push(target);
  }
  return out;
}

/**
 * Camino de alias de `from` a `to` (ambos incluidos) por cualquier modo, o `null`. BFS con visitados:
 * O(V+E) sobre las variables del documento.
 */
function aliasPath(variables: Record<string, Variable>, from: string, to: string): string[] | null {
  const prev = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const name = queue.shift()!;
    if (name === to) {
      const path: string[] = [];
      for (let at: string | null = name; at !== null; at = prev.get(at) ?? null) path.unshift(at);
      return path;
    }
    const v = own(variables, name);
    if (!v) continue;
    for (const next of aliasEdges(v)) {
      if (!prev.has(next)) {
        prev.set(next, name);
        queue.push(next);
      }
    }
  }
  return null;
}

const TYPE_WORD: Record<Variable["type"], string> = { color: "un color", number: "un número", string: "un texto" };

/**
 * Por qué `name` (de tipo `type`) no puede ser alias de `target`, con el texto del panel de Variables;
 * `null` si puede.
 */
export function aliasProblem(variables: Record<string, Variable>, name: string, type: Variable["type"], target: string): string | null {
  if (target === name) return "Una variable no puede ser alias de sí misma";
  const v = own(variables, target);
  if (!v) return `$${target} no existe`;
  if (v.type !== type) return `$${target} es ${TYPE_WORD[v.type]}, no ${TYPE_WORD[type]}`;
  const back = aliasPath(variables, target, name);
  if (back) return `Crearía un ciclo: ${[name, ...back].map((n) => `$${n}`).join(" → ")}`;
  if (tooDeep({ ...variables, [name]: { type, value: `$${target}` } }).has(name)) return `Cadena de alias demasiado larga (máximo ${MAX_ALIAS_DEPTH} saltos)`;
  return null;
}

/**
 * Saltos de alias de la cadena más larga que sale de cada variable, por cualquier modo. Las que superan
 * MAX_ALIAS_DEPTH no se resuelven (`resolveVariable` da "depth"): hay que rechazarlas al escribir.
 */
function tooDeep(variables: Record<string, Variable>): Set<string> {
  const depth = new Map<string, number>();
  const visit = (name: string, stack: Set<string>): number => {
    const known = depth.get(name);
    if (known !== undefined) return known;
    const v = own(variables, name);
    // Un ciclo o un destino que falta ya los informan las otras comprobaciones.
    if (!v || stack.has(name)) return 0;
    stack.add(name);
    let max = 0;
    for (const target of aliasEdges(v)) max = Math.max(max, 1 + visit(target, stack));
    stack.delete(name);
    depth.set(name, max);
    return max;
  };
  const out = new Set<string>();
  for (const name of Object.keys(variables)) if (visit(name, new Set()) > MAX_ALIAS_DEPTH) out.add(name);
  return out;
}

/** Problema de alias de una variable ya escrita en `variables`, con el texto para agentes (`$x: …`). */
function aliasError(variables: Record<string, Variable>, name: string, v: Variable): string | null {
  for (const target of aliasEdges(v)) {
    if (target === name) return `$${name}: una variable no puede ser alias de sí misma`;
    const dest = own(variables, target);
    if (!dest) return `$${name}: el alias $${target} no existe`;
    if (dest.type !== v.type) return `$${name}: $${target} es de tipo ${dest.type}, no ${v.type}`;
    const back = aliasPath(variables, target, name);
    if (back) return `$${name}: alias circular: ${[name, ...back].map((n) => `$${n}`).join(" → ")}`;
  }
  return null;
}

/** Alias que no llegan a una variable del mismo tipo: `"a→b"` → motivo, para avisar de los que se rompen. */
function brokenAliases(variables: Record<string, Variable>): Map<string, "missing" | "type"> {
  const out = new Map<string, "missing" | "type">();
  for (const [name, v] of Object.entries(variables)) {
    for (const target of aliasEdges(v)) {
      const dest = own(variables, target);
      if (!dest) out.set(`${name}\u0000${target}`, "missing");
      else if (dest.type !== v.type) out.set(`${name}\u0000${target}`, "type");
    }
  }
  return out;
}

const DARK = new Set(["dark", "oscuro", "noche", "night"]);
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/** Modo oscuro por id o nombre (`dark`, `oscuro`, `noche`, `night`). */
export function isDarkMode(mode: ThemeMode): boolean {
  return DARK.has(fold(mode.id)) || DARK.has(fold(mode.name));
}

/**
 * Id de eje o modo a partir de su nombre: minúsculas sin acentos, espacios → `-`, prefijo `m-` si
 * empieza por número y sufijo `-2`, `-3`… si ya está tomado (o es reservado).
 */
export function themeId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let base = fold(name)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) base = "modo";
  if (!/^[a-z]/.test(base)) base = `m-${base}`;
  base = base.slice(0, 32).replace(/-+$/, "");
  if (isSafeThemeId(base) && !used.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const id = `${base.slice(0, 32 - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (isSafeThemeId(id) && !used.has(id)) return id;
  }
}

const modeNames = (axis: ThemeAxis) => axis.modes.map((m) => m.name).join(", ");
const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

/**
 * Cambia los modos de un eje en las variables que lo usan: si cambia el primero, el valor del nuevo
 * primero pasa a `value` y el antiguo `value` a `values[antiguoPrimero]` (si sigue existiendo); los
 * modos que desaparecen salen de `values`.
 */
function remapAxisValues(variables: Record<string, Variable>, before: ThemeAxis, after: ThemeAxis) {
  const oldFirst = before.modes[0].id;
  const newFirst = after.modes[0].id;
  const kept = new Set(after.modes.map((m) => m.id));
  for (const v of Object.values(variables)) {
    if (v.axis !== before.id) continue;
    const values: Record<string, VariableValue> = { ...(v.values ?? {}) };
    if (newFirst !== oldFirst) {
      const old = v.value;
      if (Object.hasOwn(values, newFirst)) v.value = values[newFirst];
      delete values[newFirst];
      if (kept.has(oldFirst)) values[oldFirst] = old;
    }
    for (const key of Object.keys(values)) if (!kept.has(key)) delete values[key];
    if (Object.keys(values).length) v.values = values;
    else delete v.values;
  }
}

/**
 * Aplica un parche de variables y temas sobre una copia del documento. Valida el estado final de lo
 * tocado (ejes, `values`, alias sin ciclos y del mismo tipo), limpia el `theme` de los nodos que
 * apuntaban a ejes o modos borrados y avisa de los alias que quedan rotos. Lanza JavValidationError.
 */
export function applyVariablesPatch(source: JavDocument, patch: VariablesPatch): VariablesPatchResult {
  const doc = cloneDocumentData(source);
  doc.variables ??= {};
  const summary: string[] = [];
  const warnings: string[] = [];
  const touched = new Set<string>();
  const brokenBefore = brokenAliases(doc.variables);
  const deepBefore = tooDeep(doc.variables);

  // 1 · Ejes.
  if (patch.themes !== undefined) {
    if (!patch.themes || typeof patch.themes !== "object" || Array.isArray(patch.themes)) {
      throw new JavValidationError("themes debe ser un objeto { idEje: { name, modes } | null }");
    }
    let axes = [...(doc.themes ?? [])];
    const changed: string[] = [];
    for (const id of Object.keys(patch.themes)) {
      if (reservedSegment(id)) throw new JavValidationError(`themes: ${reservedKeyMessage(id)}`);
      if (!isSafeThemeId(id)) throw new JavValidationError(`themes.${id}: id de eje inválido: ${THEME_ID_MESSAGE}`);
      const raw = patch.themes[id];
      const before = axes.find((a) => a.id === id);
      if (raw === null) {
        if (!before) continue;
        axes = axes.filter((a) => a.id !== id);
        for (const v of Object.values(doc.variables)) {
          if (v.axis === id) {
            delete v.axis;
            delete v.values;
          }
        }
        summary.push(`Borrado el eje ${before.name}`);
        continue;
      }
      const parsed = ThemeAxisInputSchema.safeParse(raw);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new JavValidationError(`themes.${id}${issue?.path.length ? "." + issue.path.join(".") : ""}: ${issue?.message ?? "eje inválido"}`);
      }
      const axis: ThemeAxis = { id, name: parsed.data.name, modes: parsed.data.modes };
      if (before) {
        remapAxisValues(doc.variables, before, axis);
        axes = axes.map((a) => (a.id === id ? axis : a));
      } else {
        axes.push(axis);
      }
      changed.push(id);
    }
    if (axes.length > MAX_AXES) throw new JavValidationError(`themes: máximo ${MAX_AXES} ejes`);
    const names = new Map<string, string>();
    for (const a of axes) {
      const other = names.get(nameKey(a.name));
      if (other !== undefined) throw new JavValidationError(`themes.${a.id}.name: ya existe un eje «${a.name}» (${other})`);
      names.set(nameKey(a.name), a.id);
    }
    for (const id of changed) {
      const a = axes.find((x) => x.id === id)!;
      summary.push(`Temas: ${a.name} (${modeNames(a)})`);
    }
    if (axes.length) doc.themes = axes;
    else delete doc.themes;
  }

  // 2 · Variables.
  if (patch.variables !== undefined) {
    if (!patch.variables || typeof patch.variables !== "object" || Array.isArray(patch.variables)) {
      throw new JavValidationError("variables debe ser un objeto { nombre: variable | null }");
    }
    for (const name of Object.keys(patch.variables)) {
      if (reservedSegment(name)) throw new JavValidationError(reservedKeyMessage(name));
      if (!VARIABLE_NAME.test(name)) throw new JavValidationError(`nombre de variable inválido: "${name}"`);
      const raw = patch.variables[name];
      if (raw === null) delete doc.variables[name];
      else doc.variables[name] = parseVariable(raw, name);
      touched.add(name);
    }
    if (touched.size) summary.unshift(`Variables: ${[...touched].join(", ")}`);
  }

  // 3 · Estado final de lo tocado: eje, `values` y alias.
  for (const name of touched) {
    const v = own(doc.variables, name);
    if (!v) continue;
    const problem = variableThemeProblem(doc.themes, name, v) ?? aliasError(doc.variables, name, v);
    if (problem) throw new JavValidationError(problem);
  }
  // Una cadena que el parche alarga más allá del límite (también desde variables no tocadas que apuntan aquí).
  if (touched.size) {
    for (const name of tooDeep(doc.variables)) {
      if (!deepBefore.has(name)) throw new JavValidationError(`$${name}: cadena de alias demasiado larga (máximo ${MAX_ALIAS_DEPTH} saltos)`);
    }
  }

  // 4 · `theme` de nodos y overrides que apuntan a ejes o modos que ya no existen.
  const changedNodes: string[] = [];
  const valid = (axis: string, mode: string) => !!doc.themes?.some((a) => a.id === axis && a.modes.some((m) => m.id === mode));
  const prune = (target: { theme?: Record<string, string> }): boolean => {
    if (!target.theme) return false;
    let dirty = false;
    for (const key of Object.keys(target.theme)) {
      if (!valid(key, target.theme[key])) {
        delete target.theme[key];
        dirty = true;
      }
    }
    if (dirty && Object.keys(target.theme).length === 0) delete target.theme;
    return dirty;
  };
  for (const page of doc.pages) {
    walk(page.children, (n: JavNode) => {
      let dirty = prune(n);
      if (n.overrides) {
        for (const [key, sub] of Object.entries(n.overrides)) {
          if (!prune(sub)) continue;
          dirty = true;
          if (Object.keys(sub).length === 0) delete n.overrides[key];
        }
        if (Object.keys(n.overrides).length === 0) delete n.overrides;
      }
      if (dirty) changedNodes.push(n.id);
    });
  }

  // 5 · Alias que se rompen con este parche.
  for (const [key, kind] of brokenAliases(doc.variables)) {
    if (brokenBefore.has(key)) continue;
    const [name, target] = key.split("\u0000");
    const type = own(doc.variables, name)!.type;
    warnings.push(kind === "missing" ? `$${name} apunta a $${target}, que ya no existe` : `$${name} apunta a $${target}, que ya no es de tipo ${type}`);
  }

  doc.meta.updatedAt = new Date().toISOString();
  return { doc, warnings, summary: summary.join(" · ") || "Variables", changedNodes };
}
