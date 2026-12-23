import { fitVariable, mergeKitThemes } from "./kitThemes.ts";
import { reservedSegment, VARIABLE_NAME } from "../model/schema.ts";
import type { ThemeAxisInput } from "../model/themes.ts";
import type { JavDocument, LibraryLink, ThemeAxis, Variable, VariableConflictMode, VariableValue } from "../model/types.ts";

/**
 * Spec 032 · D9: variables, ejes y temas que viajan de un documento a otro (usar una librería, actualizarla,
 * pegar entre documentos). Puro: devuelve un parche para `applyVariablesPatch`, nunca toca `target`.
 */

export interface VariableConflict { name: string; here: Variable; copied: Variable; renameTo: string }
export interface VariableMerge {
  /** Parche para applyVariablesPatch (sin null). */
  variables: Record<string, Variable>;
  themes: Record<string, ThemeAxisInput>;
  conflicts: VariableConflict[];
  /** nombre en el origen → nombre en el destino (solo los renombrados en esta pasada o en `link.renamed`). */
  renamed: Map<string, string>;
  /** Con vínculo: nuevo `owned`. */
  owned: string[];
  droppedAxes: string[];
  warnings: string[];
}

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;

/** Valores por modo en orden de clave, para comparar sin depender del orden de inserción. */
function sortedValues(values: Record<string, VariableValue> | undefined): [string, VariableValue][] {
  return Object.entries(values ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Misma variable: tipo, valor, eje y valores por modo (la descripción no cuenta). */
export function sameVariable(a: Variable, b: Variable): boolean {
  if (a.type !== b.type || a.value !== b.value || (a.axis ?? null) !== (b.axis ?? null)) return false;
  const va = sortedValues(a.values);
  const vb = sortedValues(b.values);
  return va.length === vb.length && va.every(([k, v], i) => vb[i][0] === k && vb[i][1] === v);
}

/** Copia de `value` con cada cadena exacta "$viejo" → "$nuevo" (las claves de objeto no cambian). */
export function renameVariableRefs<T>(value: T, map: ReadonlyMap<string, string>): T {
  if (map.size === 0) return value;
  const visit = (v: unknown): unknown => {
    if (typeof v === "string") {
      if (!v.startsWith("$")) return v;
      const to = map.get(v.slice(1));
      return to === undefined ? v : `$${to}`;
    }
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(visit);
    // fromEntries define propiedades propias (también una clave literal __proto__).
    return Object.fromEntries(Object.entries(v).map(([k, child]) => [k, visit(child)]));
  };
  return visit(value) as T;
}

const validName = (name: string) => VARIABLE_NAME.test(name) && !reservedSegment(name);

/** Primer `<nombre>-N` (N ≥ 2) que no usa nadie y es un nombre válido. */
function freeName(name: string, taken: (candidate: string) => boolean): string {
  for (let n = 2; ; n++) {
    const candidate = `${name}-${n}`;
    if (validName(candidate) && !taken(candidate)) return candidate;
  }
}

/**
 * Decide, por cada variable de `names` (D9): nueva → se añade; igual → nada, salvo un alias cuyo destino se
 * renombra, que se copia con otro nombre; poseída por el vínculo → se actualiza; distinta → conflicto resuelto
 * con `mode`. Los ejes de `source.themes` se encajan con `mergeKitThemes`; los que no caben salen en
 * `droppedAxes`. Los alias de lo copiado siguen a los renombres.
 */
export function mergeVariables(
  target: JavDocument,
  source: { variables: Record<string, Variable>; themes: ThemeAxis[] },
  names: readonly string[],
  mode: VariableConflictMode,
  link?: Pick<LibraryLink, "owned" | "renamed">,
): VariableMerge {
  const sourceThemes = Array.isArray(source.themes) ? source.themes : [];
  const { themes, axes, warnings } = mergeKitThemes(target.themes ?? [], sourceThemes);
  const droppedAxes = sourceThemes.filter((a) => !axes.has(a.id)).map((a) => a.id);

  const variables: Record<string, Variable> = {};
  const conflicts: VariableConflict[] = [];
  const renamed = new Map<string, string>();
  const owned = new Set<string>(link ? (link.owned ?? []).filter((n) => typeof n === "string") : []);
  const priorRenamed = link?.renamed ?? {};
  for (const [from, to] of Object.entries(priorRenamed)) {
    if (typeof to === "string" && validName(from) && validName(to)) renamed.set(from, to);
  }
  const chosen = new Set<string>();
  // Las nuevas del origen conservan su nombre: se reservan antes para que ningún renombre las pise.
  const incoming = new Set<string>();
  for (const name of names) {
    if (typeof name === "string" && validName(name) && own(source.variables, name) && !own(target.variables, name)) incoming.add(name);
  }
  const taken = (candidate: string) =>
    Object.hasOwn(target.variables, candidate) || Object.hasOwn(variables, candidate) || chosen.has(candidate) || incoming.has(candidate);

  // Iguales a las de aquí: al final se comprueba si algún renombre les cambia el destino.
  const same = new Map<string, Variable>();
  /** Renombradas en otra pasada del vínculo y sin cambios: nombre en el destino → valor del origen. */
  const settled = new Map<string, Variable>();
  const seen = new Set<string>();
  for (const name of names) {
    if (typeof name !== "string" || seen.has(name) || !validName(name)) continue;
    seen.add(name);
    const raw = own(source.variables, name);
    if (!raw) continue;
    const copied = fitVariable(raw, sourceThemes, axes);

    // Renombrada en una pasada anterior de este vínculo: es suya y se actualiza con ese nombre.
    const before = renamed.get(name);
    if (before !== undefined && link) {
      const here = own(target.variables, before);
      if (!here || !sameVariable(here, copied)) variables[before] = copied;
      else settled.set(before, copied);
      chosen.add(before);
      owned.add(before);
      continue;
    }

    const here = own(target.variables, name);
    if (!here) {
      // Ya ocupado en esta pasada (p. ej. por un renombre de `link.renamed`): la nueva toma otro nombre libre.
      const at = Object.hasOwn(variables, name) || chosen.has(name) ? freeName(name, taken) : name;
      variables[at] = copied;
      chosen.add(at);
      if (at !== name) renamed.set(name, at);
      if (link) owned.add(at);
      continue;
    }
    if (sameVariable(here, copied)) {
      same.set(name, copied);
      continue;
    }
    if (link && owned.has(name)) {
      variables[name] = copied;
      continue;
    }
    const renameTo = freeName(name, taken);
    conflicts.push({ name, here: structuredClone(here), copied, renameTo });
    if (mode === "replace") {
      variables[name] = copied;
      if (link) owned.add(name);
    } else if (mode === "rename") {
      variables[renameTo] = copied;
      chosen.add(renameTo);
      renamed.set(name, renameTo);
      if (link) owned.add(renameTo);
    }
  }

  // Un alias escrito igual deja de ser el mismo si su destino se renombró: se copia también, y con él los que
  // apuntan a él. Cada copia puede arrastrar a otra, así que se repite hasta que ninguna cambie.
  for (let grew = renamed.size > 0; grew; ) {
    grew = false;
    for (const [name, copied] of same) {
      if (sameVariable(copied, renameVariableRefs(copied, renamed))) continue;
      same.delete(name);
      if (link && owned.has(name)) {
        variables[name] = copied;
        continue;
      }
      const at = freeName(name, taken);
      variables[at] = copied;
      chosen.add(at);
      renamed.set(name, at);
      if (link) owned.add(at);
      grew = true;
    }
  }
  for (const [at, copied] of settled) {
    if (!sameVariable(copied, renameVariableRefs(copied, renamed))) variables[at] = copied;
  }

  // Los alias de lo copiado apuntan a los nombres de este documento.
  if (renamed.size) {
    for (const key of Object.keys(variables)) variables[key] = renameVariableRefs(variables[key], renamed);
  }
  return { variables, themes, conflicts, renamed, owned: link ? [...owned] : [], droppedAxes, warnings };
}
