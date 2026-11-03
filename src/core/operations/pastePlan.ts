import { detachOps, pasteOps, type ClipboardPayload } from "./edit.ts";
import type { Op } from "./ops.ts";
import { clipName, libraryPageOf, linkOf, referencedVariables } from "../library/shared.ts";
import { mergeVariables, renameVariableRefs, type VariableConflict } from "../library/variableMerge.ts";
import { cloneDocumentData } from "../model/clone.ts";
import { setOfVariant } from "../model/componentVariants.ts";
import { parseVariable, reservedSegment, ThemeAxisSchema, VARIABLE_NAME } from "../model/schema.ts";
import type { ThemeAxisInput } from "../model/themes.ts";
import { locate, walk } from "../model/tree.ts";
import type { JavDocument, JavNode, ThemeAxis, Variable, VariableConflictMode } from "../model/types.ts";

/**
 * Spec 032 · D10: pegar entre documentos. `clipboardExtras` añade al portapapeles lo que el destino puede no
 * tener (variables, ejes, componentes, origen de librería); `planPaste` decide el lote. El portapapeles es dato
 * hostil: aquí se acota y se descarta lo que no tiene forma, y el servidor vuelve a validar el lote entero.
 */

export const MAX_PASTE_VARIABLES = 500;
export const MAX_PASTE_COMPONENT_NODES = 2000;
/** Desvinculaciones como mucho por pegado (una instancia dentro del contenido de un slot cuenta aparte). */
const MAX_DETACH = 500;
/** Profundidad máxima de un árbol del portapapeles. */
const MAX_DEPTH = 64;

export interface ClipboardSource { docId: string; name: string; libraryId?: string }
export interface PastePlan {
  ops: Op[];
  variables?: Record<string, Variable>;
  themes?: Record<string, ThemeAxisInput>;
  conflicts: VariableConflict[];
  warnings: string[];
  detached: number;
  remapped: number;
}

const INVALID = "el portapapeles no es válido";
const NODE_ID = /^[\w-]+$/;

/** Nombre de capa o componente para un mensaje: una línea, ≤ 60 caracteres (`clipName`). */
const shown = (value: unknown, fallback: string) => clipName(typeof value === "string" && value.trim() ? value : fallback);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** JSON con las claves de cada objeto ordenadas: misma firma para el mismo contenido en cualquier orden. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value)) {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Ids de componente a los que apunta un nodo: `ref`, valores de intercambio y `default`/`preferred` de sus propiedades. */
function pointedIds(n: JavNode): string[] {
  const out: string[] = [];
  if (n.type === "instance" && typeof n.ref === "string") out.push(n.ref);
  if (isRecord(n.propValues)) for (const v of Object.values(n.propValues)) if (typeof v === "string") out.push(v);
  if (Array.isArray(n.componentProps)) {
    for (const p of n.componentProps) {
      if (p?.type !== "swap") continue;
      if (typeof p.default === "string") out.push(p.default);
      if (Array.isArray(p.preferred)) for (const id of p.preferred) if (typeof id === "string") out.push(id);
    }
  }
  return out;
}

/** Ejes que usan los `theme` de unos nodos (también en sus overrides). */
function themeAxesOf(nodes: readonly JavNode[], into: Set<string>) {
  walk([...nodes], (n) => {
    if (isRecord(n.theme)) for (const k of Object.keys(n.theme)) into.add(k);
    if (isRecord(n.overrides)) {
      for (const patch of Object.values(n.overrides)) if (isRecord(patch) && isRecord(patch.theme)) for (const k of Object.keys(patch.theme)) into.add(k);
    }
  });
}

/** Campos opcionales nuevos del portapapeles para `nodes` copiados de `doc` (vacío si no hay nada que añadir). */
export function clipboardExtras(
  doc: JavDocument,
  docId: string,
  nodes: readonly JavNode[],
): Partial<Pick<ClipboardPayload, "source" | "variables" | "themes" | "components" | "libraryRefs">> {
  if (nodes.length === 0) return {};
  const copied = new Set<string>();
  walk([...nodes], (n) => {
    copied.add(n.id);
  });

  // Componentes que usan las instancias copiadas y no están en lo copiado (una variante trae su conjunto).
  const components: JavNode[] = [];
  const included = new Set<string>();
  const used = new Set<string>();
  let count = 0;
  const queue: JavNode[] = [...nodes];
  const scan = (root: JavNode) => {
    walk([root], (n) => {
      for (const id of pointedIds(n)) {
        if (used.has(id)) continue;
        const comp = locate(doc, id)?.node;
        if (!comp?.reusable) continue;
        used.add(id);
        if (copied.has(id)) continue;
        const unit = setOfVariant(doc, id) ?? comp;
        if (included.has(unit.id) || copied.has(unit.id)) continue;
        included.add(unit.id);
        walk([unit], () => {
          count++;
        });
        components.push(unit);
        queue.push(unit);
      }
    });
  };
  for (let i = 0; i < queue.length && count <= MAX_PASTE_COMPONENT_NODES; i++) scan(queue[i]);
  const keepComponents = components.length > 0 && count <= MAX_PASTE_COMPONENT_NODES;
  const carried = keepComponents ? components : [];

  const out: Partial<Pick<ClipboardPayload, "source" | "variables" | "themes" | "components" | "libraryRefs">> = {
    source: { docId, name: doc.name, ...(doc.library ? { libraryId: doc.library.id } : {}) },
  };

  const names = referencedVariables([...nodes, ...carried], doc.variables).slice(0, MAX_PASTE_VARIABLES);
  const variables: Record<string, Variable> = {};
  const axes = new Set<string>();
  for (const name of names) {
    if (!Object.hasOwn(doc.variables, name)) continue;
    variables[name] = cloneDocumentData(doc.variables[name]);
    const axis = doc.variables[name].axis;
    if (axis !== undefined) axes.add(axis);
  }
  if (Object.keys(variables).length) out.variables = variables;
  themeAxesOf([...nodes, ...carried], axes);
  const themes = (doc.themes ?? []).filter((a) => axes.has(a.id)).map((a) => cloneDocumentData(a));
  if (themes.length) out.themes = themes;
  if (keepComponents) out.components = carried.map((c) => cloneDocumentData(c));

  // Componente → copia de librería: si es copia de una librería que usa este documento, o si este documento es librería.
  const libraryRefs: Record<string, { lib: string; id: string }> = {};
  for (const id of used) {
    const page = libraryPageOf(doc, id);
    if (page?.library) {
      const link = linkOf(doc, page.library);
      if (link && id.startsWith(link.prefix)) libraryRefs[id] = { lib: page.library, id: id.slice(link.prefix.length) };
    } else if (doc.library) {
      libraryRefs[id] = { lib: doc.library.id, id };
    }
  }
  if (Object.keys(libraryRefs).length) out.libraryRefs = libraryRefs;
  return out;
}

/** Copia propia de nodos con forma mínima (id, tipo, hijos), acotada en número y profundidad; lanza con texto. */
function sanitizeNodes(raw: unknown, max: number, tooMany: string): JavNode[] {
  if (!Array.isArray(raw)) throw new Error(INVALID);
  let count = 0;
  const visit = (v: unknown, depth: number): JavNode => {
    if (depth > MAX_DEPTH || !isRecord(v)) throw new Error(INVALID);
    if (++count > max) throw new Error(tooMany);
    const { children, ...rest } = v;
    if (typeof rest.id !== "string" || !NODE_ID.test(rest.id) || reservedSegment(rest.id) || typeof rest.type !== "string") throw new Error(INVALID);
    const node = cloneDocumentData(rest) as unknown as JavNode;
    if (children !== undefined) {
      if (!Array.isArray(children)) throw new Error(INVALID);
      node.children = children.map((c) => visit(c, depth + 1));
    }
    return node;
  };
  return raw.map((n) => visit(n, 0));
}

function sanitizeVariables(raw: unknown, warnings: string[]): Record<string, Variable> {
  if (raw === undefined) return {};
  if (!isRecord(raw)) throw new Error(INVALID);
  const keys = Object.keys(raw);
  if (keys.length > MAX_PASTE_VARIABLES) throw new Error(`el portapapeles trae demasiadas variables (máximo ${MAX_PASTE_VARIABLES})`);
  const out: Record<string, Variable> = {};
  let bad = 0;
  for (const name of keys) {
    if (!VARIABLE_NAME.test(name) || reservedSegment(name)) {
      bad++;
      continue;
    }
    try {
      out[name] = parseVariable(raw[name], name);
    } catch {
      bad++;
    }
  }
  if (bad) warnings.push(`${bad === 1 ? "1 variable copiada no es válida" : `${bad} variables copiadas no son válidas`}: se ignora${bad === 1 ? "" : "n"}`);
  return out;
}

function sanitizeThemes(raw: unknown): ThemeAxis[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(INVALID);
  const out: ThemeAxis[] = [];
  for (const axis of raw.slice(0, 16)) {
    const parsed = ThemeAxisSchema.safeParse(axis);
    if (parsed.success && !out.some((a) => a.id === parsed.data.id)) out.push(parsed.data);
  }
  return out;
}

/**
 * Plan de pegar `payload` en `doc` (`docId`). Mismo documento o sin `source`: exactamente `pasteOps`. Entre
 * documentos: variables por `mergeVariables` sin vínculo, instancias conservadas, remapeadas a copias de
 * librería o desvinculadas con los `components` del portapapeles, y `theme` que no caben quitados con aviso.
 */
export function planPaste(doc: JavDocument, docId: string, payload: ClipboardPayload, parentId: string | null, offset: number, mode: VariableConflictMode): PastePlan {
  const source = payload.source;
  if (!isRecord(source) || typeof source.docId !== "string" || source.docId === docId) {
    return { ops: pasteOps(doc, payload, parentId, offset), conflicts: [], warnings: [], detached: 0, remapped: 0 };
  }
  const warnings: string[] = [];
  const nodes = sanitizeNodes(payload.nodes, Number.POSITIVE_INFINITY, INVALID);
  const components = payload.components === undefined ? [] : sanitizeNodes(payload.components, MAX_PASTE_COMPONENT_NODES, `el portapapeles trae demasiados componentes (máximo ${MAX_PASTE_COMPONENT_NODES} capas)`);
  const variables = sanitizeVariables(payload.variables, warnings);
  const themes = sanitizeThemes(payload.themes);
  const libraryRefs = isRecord(payload.libraryRefs) ? payload.libraryRefs : {};

  // 1 · Variables y ejes.
  const merge = mergeVariables(doc, { variables, themes }, Object.keys(variables), mode);
  warnings.push(...merge.warnings);

  // 2 · Instancias cuyo componente no está en el destino.
  const scratch: JavDocument = {
    format: "jav",
    version: 2,
    name: "portapapeles",
    variables,
    themes,
    pages: [{ id: "clip-components", name: "Componentes", children: components }, { id: "clip-paste", name: "Pegar", children: [] }],
    meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
  };
  const inScratch = (id: string) => scratch.pages[0].children.length > 0 && !!locate(scratch, id)?.node.reusable;
  let detached = 0;
  let remapped = 0;
  const copyOf = (lr: unknown): string | null => {
    if (!isRecord(lr) || typeof lr.lib !== "string" || typeof lr.id !== "string") return null;
    const link = linkOf(doc, lr.lib);
    if (!link) return null;
    const id = link.prefix + lr.id;
    return locate(doc, id)?.node.reusable && libraryPageOf(doc, id)?.library === lr.lib ? id : null;
  };
  // Un `ref` que existe aquí solo es el mismo componente si lo copiado no trae otro distinto con ese id
  // (portapapeles antiguo sin `components`: se conserva).
  const sameHere = new Map<string, boolean>();
  const isHere = (ref: string): boolean => {
    const mine = locate(doc, ref)?.node;
    if (!mine?.reusable) return false;
    if (!inScratch(ref)) return true;
    let same = sameHere.get(ref);
    if (same === undefined) {
      same = canonicalJson(mine) === canonicalJson(locate(scratch, ref)!.node);
      sameHere.set(ref, same);
    }
    return same;
  };
  const resolveList = (list: JavNode[]) => {
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.type === "instance" && typeof n.ref === "string" && !isHere(n.ref)) {
        const ref = n.ref;
        const local = Object.hasOwn(libraryRefs, ref) ? copyOf(libraryRefs[ref]) : null;
        if (local) {
          n.ref = local;
          remapped++;
        } else if (inScratch(ref)) {
          if (++detached > MAX_DETACH) throw new Error(INVALID);
          scratch.pages[1].children = [n];
          const op = detachOps(scratch, n.id)[0];
          scratch.pages[1].children = [];
          if (op?.op !== "replace" || !isRecord(op.node)) throw new Error(INVALID);
          const copy = { ...(op.node as Record<string, unknown>), id: n.id } as unknown as JavNode;
          list[i] = copy;
          resolveList(copy.children ?? []);
          continue;
        } else {
          throw new Error(`«${shown(n.name, n.id)}» usa el componente «${shown(undefined, ref)}», que no está en este documento ni en lo copiado`);
        }
      }
      if (n.children) resolveList(n.children);
    }
  };
  resolveList(nodes);
  if (detached) {
    warnings.push(detached === 1 ? "1 instancia se desvinculó: su componente no está en este documento" : `${detached} instancias se desvincularon: su componente no está en este documento`);
  }

  // 3 · Variables renombradas y ejes que no caben.
  const working = renameVariableRefs(nodes, merge.renamed);
  const axes = new Map((doc.themes ?? []).map((a) => [a.id, a.modes.map((m) => m.id)]));
  for (const [id, input] of Object.entries(merge.themes)) axes.set(id, input.modes.map((m) => m.id));
  const axisName = (id: string) => themes.find((a) => a.id === id)?.name ?? id;
  const pruneTheme = (target: { theme?: Record<string, string> }, label: string) => {
    if (!isRecord(target.theme)) return;
    for (const [axis, value] of Object.entries(target.theme)) {
      if (axes.get(axis)?.includes(value)) continue;
      delete target.theme[axis];
      warnings.push(`«${label}»: el eje «${shown(axisName(axis), axis)}» no cabe en este documento; se usa su modo predeterminado`);
    }
    if (Object.keys(target.theme).length === 0) delete target.theme;
  };
  walk(working, (n) => {
    const label = shown(n.name, typeof n.id === "string" ? n.id : "capa");
    delete n.libraryRef;
    pruneTheme(n, label);
    if (isRecord(n.overrides)) for (const patch of Object.values(n.overrides)) if (isRecord(patch)) pruneTheme(patch, label);
  });

  const ops = pasteOps(doc, { ...payload, nodes: working, bounds: isRecord(payload.bounds) ? payload.bounds : {} }, parentId, offset);
  return {
    ops,
    ...(Object.keys(merge.variables).length ? { variables: merge.variables } : {}),
    ...(Object.keys(merge.themes).length ? { themes: merge.themes } : {}),
    conflicts: merge.conflicts,
    warnings,
    detached,
    remapped,
  };
}
