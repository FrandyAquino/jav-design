import { isSafeText, RESERVED_KEYS } from "../model/safe.ts";
import { foldText } from "../model/text.ts";
import { z } from "zod";
import { isVariantSet, labelOf, ownRecord } from "../model/componentVariants.ts";
import { locate, walk } from "../model/tree.ts";
import type { DocumentFont, JavDocument, JavNode, JavPage, LibraryLink, Variable } from "../model/types.ts";
import type { OpEntry } from "../operations/batchReport.ts";

/**
 * Librerías compartidas (spec 032 · D1–D4): unidades publicables, cierre de dependencias, prefijo de ids,
 * hash de contenido, bloqueo de las copias en `applyOps` y reparación de los campos nuevos. Puro.
 *
 * No importa `schema.ts`: `schema.ts` importa de aquí sus regex, topes y esquemas (y llama a
 * `repairLibraries`), así que importar en sentido contrario crearía un ciclo evaluado en la carga.
 */

export const LIBRARY_ID: RegExp = /^lib-[a-z0-9]{10}$/;
export const LINK_PREFIX: RegExp = /^l[a-z0-9]{4}_$/;
export const MAX_LINKS = 10;
export const MAX_USE_UNITS = 20;
/** Solo metadatos. Permite ver las 398 unidades de Arc también al publicar una copia. */
export const MAX_UNITS_LISTED = 400;
export const MAX_SYNC_NODES = 5000;
export const MAX_SYNC_IMAGE_CHARS = 16_000_000;
export const MAX_SYNC_VARIABLES = 500;
/** Tope de un id copiado (prefijo incluido). */
export const MAX_COPIED_ID = 128;
/** Tope de `owned` y de las claves de `renamed` de un vínculo. */
export const MAX_LINK_VARIABLES = 500;

/** Error con texto para la persona o el agente (español, sin rutas). */
export class LibraryError extends Error {}

export interface LibraryUnit { id: string; name: string; kind: "component" | "set"; page: string; nodes: number; variants?: number }
export interface UnitClosure { roots: JavNode[]; ids: Set<string>; variables: string[]; axes: string[]; fonts: string[]; nodes: number; imageChars: number }

/**
 * D3: campos que llevan ids de nodo y que `prefixIds` reescribe. `bind` (ids de propiedad) y `variant`
 * (ids de eje) no son ids de nodo y no cambian. `slot.suggested` y `ref` dentro de un override también
 * apuntan a componentes, así que se reescriben con los demás.
 */
export const ID_FIELDS: readonly string[] = [
  "id",
  "ref",
  "prototype[].targetId (solo destinos internos)",
  "overrides (claves, cada segmento a/b)",
  "overrides.*.ref",
  "slotOf",
  "slot.suggested",
  "componentProps[].default (intercambio)",
  "componentProps[].preferred (intercambio)",
  "propValues (valores de intercambio)",
];

// ── Esquemas (los usa schema.ts; aquí para que repairLibraries no dependa de schema.ts) ────────────────

const notReserved = (s: string) => !s.split(/[/.]/).some((part) => RESERVED_KEYS.has(part));
/** Igual que `VARIABLE_NAME` de schema.ts. */
const VAR_NAME = /^[\w.-]+$/;
/** Igual que `ID_RE` de `server/storage/documents.ts` (S1: el `docId` de un vínculo nunca es una ruta). */
const DOC_ID = /^[a-z0-9][a-z0-9-]*$/;
const NODE_ID = /^[\w-]+$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const ONE_LINE = /^[^\p{Cc}\u2028\u2029]+$/u;

const noReserved = <T extends z.ZodType>(schema: T) =>
  z
    .custom<unknown>((v) => !v || typeof v !== "object" || !Object.keys(v).some((k) => RESERVED_KEYS.has(k)), {
      error: "clave reservada (__proto__, constructor, prototype)",
    })
    .pipe(schema);

const libraryIdSchema = z.string({ error: "id de librería inválido" }).regex(LIBRARY_ID, "id de librería inválido (lib- y 10 minúsculas o números)");
const libraryName = z
  .string({ error: "nombre de librería inválido" })
  .refine((s) => s.trim().length > 0 && s.length <= 120 && ONE_LINE.test(s) && isSafeText(s), "nombre de librería inválido (una línea de 1 a 120 caracteres, sin { } < > ` \\ ;)");
const isoDate = (what: string) => z.string({ error: `${what} inválida` }).max(40, `${what} inválida`).regex(ISO, `${what} inválida (fecha ISO)`);
const nodeIdSchema = (what: string) =>
  z
    .string({ error: `${what} inválido` })
    .max(MAX_COPIED_ID, `${what} demasiado largo (máximo ${MAX_COPIED_ID})`)
    .regex(NODE_ID, `${what} inválido`)
    .refine(notReserved, `${what} reservado`);
const variableName = z
  .string({ error: "nombre de variable inválido" })
  .regex(VAR_NAME, "nombre de variable inválido")
  .refine(notReserved, "nombre de variable reservado");

export const LibraryInfoSchema = z
  .object({ id: libraryIdSchema, name: libraryName, publishedAt: isoDate("publishedAt: fecha") })
  .strict();

export const LibraryLinkSchema = z
  .object({
    id: libraryIdSchema,
    docId: z.string({ error: "docId inválido" }).max(MAX_COPIED_ID, "docId demasiado largo").regex(DOC_ID, "docId inválido (minúsculas, números y guiones)").refine(notReserved, "docId reservado"),
    name: libraryName,
    prefix: z.string({ error: "prefijo inválido" }).regex(LINK_PREFIX, "prefijo inválido (l, 4 minúsculas o números y _)"),
    page: nodeIdSchema("id de página"),
    variables: z.enum(["keep", "replace", "rename"], { error: "variables: usa keep, replace o rename" }),
    owned: z.array(variableName).max(MAX_LINK_VARIABLES, `máximo ${MAX_LINK_VARIABLES} variables`).optional(),
    renamed: noReserved(
      z
        .record(z.string(), variableName)
        .refine((r) => Object.keys(r).length <= MAX_LINK_VARIABLES, `máximo ${MAX_LINK_VARIABLES} variables renombradas`)
        .refine((r) => Object.keys(r).every((k) => VAR_NAME.test(k) && notReserved(k)), "nombre de variable inválido en renamed"),
    ).optional(),
    registryBase: z.string().regex(/^[0-9a-f]{64}$/, "registryBase: huella SHA-256 inválida").optional(),
    syncedAt: isoDate("syncedAt: fecha"),
  })
  .strict();

export const LibrariesSchema = z
  .array(LibraryLinkSchema)
  .max(MAX_LINKS, `máximo ${MAX_LINKS} librerías por documento`)
  .superRefine((links, ctx) => {
    for (const key of ["id", "prefix", "page"] as const) {
      const seen = new Set<string>();
      links.forEach((link, i) => {
        if (seen.has(link[key])) ctx.addIssue({ code: "custom", path: [i, key], message: `"${link[key]}" está repetido` });
        seen.add(link[key]);
      });
    }
  });

export const PageLibrarySchema = libraryIdSchema;

export const LibraryRefSchema = z
  .object({
    lib: libraryIdSchema,
    id: nodeIdSchema("libraryRef.id"),
    hash: z.string({ error: "libraryRef.hash inválido" }).regex(/^[0-9a-f]{16}$/, "libraryRef.hash inválido (16 hex)"),
  })
  .strict();

export function isLibraryPage(page: JavPage | undefined): boolean {
  return !!page && typeof page.library === "string";
}

export function libraryPages(doc: JavDocument): JavPage[] {
  return doc.pages.filter(isLibraryPage);
}

/** Página de librería que contiene `nodeId`, o null. */
export function libraryPageOf(doc: JavDocument, nodeId: string): JavPage | null {
  if (!doc.pages.some(isLibraryPage)) return null;
  const page = locate(doc, nodeId)?.page;
  return page && isLibraryPage(page) ? page : null;
}

export function linkOf(doc: JavDocument, libraryId: string): LibraryLink | null {
  if (!Array.isArray(doc.libraries)) return null;
  return doc.libraries.find((l) => l.id === libraryId) ?? null;
}

interface UnitEntry { node: JavNode; page: JavPage; kind: "component" | "set"; order: number; listed: boolean }
interface UnitIndex {
  units: Map<string, UnitEntry>;
  /** Id de componente → raíz de la unidad que lo contiene (la más externa). */
  owner: Map<string, string>;
}

function countNodes(node: JavNode): number {
  let n = 0;
  walk([node], () => {
    n++;
  });
  return n;
}

/**
 * Unidades de todas las páginas: en las normales, las publicables; en las de librería, sus raíces copiadas
 * (D8: viajan como parte del cierre, no se listan). Una unidad no se recorre por dentro buscando otras.
 */
function unitIndex(doc: JavDocument): UnitIndex {
  const units = new Map<string, UnitEntry>();
  const owner = new Map<string, string>();
  let order = 0;
  for (const page of doc.pages) {
    if (!page || !Array.isArray(page.children)) continue;
    const listed = !isLibraryPage(page);
    walk(page.children, (n) => {
      const set = isVariantSet(n);
      if (!set && !n.reusable) return;
      if (units.has(n.id)) return false;
      units.set(n.id, { node: n, page, kind: set ? "set" : "component", order: order++, listed });
      walk([n], (inner) => {
        if (inner.reusable && !owner.has(inner.id)) owner.set(inner.id, n.id);
      });
      return false;
    });
  }
  return { units, owner };
}

function toUnit(id: string, e: UnitEntry): LibraryUnit {
  const unit: LibraryUnit = { id, name: labelOf(e.node), kind: e.kind, page: e.page.id, nodes: countNodes(e.node) };
  if (e.kind === "set") unit.variants = (e.node.children ?? []).filter((c) => c.reusable).length;
  return unit;
}

/** D1: unidades publicables (componentes sueltos y conjuntos fuera de páginas de librería), en orden. */
export function libraryUnits(doc: JavDocument): LibraryUnit[] {
  const out: LibraryUnit[] = [];
  for (const [id, e] of unitIndex(doc).units) if (e.listed) out.push(toUnit(id, e));
  return out;
}


/** Unidad por id o por nombre (sin distinguir mayúsculas ni tildes); null si no hay o es ambiguo. */
export function findUnit(doc: JavDocument, idOrName: string): LibraryUnit | null {
  if (typeof idOrName !== "string") return null;
  const units = libraryUnits(doc);
  const byId = units.find((u) => u.id === idOrName);
  if (byId) return byId;
  const wanted = foldText(idOrName);
  if (!wanted) return null;
  const hits = units.filter((u) => foldText(u.name) === wanted);
  return hits.length === 1 ? hits[0] : null;
}

/** Cadena entre «» para mensajes: una línea, sin «», ≤ 60. */
export function clipName(raw: string): string {
  const clean = String(raw)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .replace(/[«»]/g, "'")
    .trim()
    .slice(0, 60)
    .trim();
  return clean || "sin nombre";
}

/** Cada cadena dentro de las props de `node` (sin entrar en `children`). */
function eachString(value: unknown, fn: (s: string) => void, depth = 0): void {
  if (typeof value === "string") fn(value);
  else if (Array.isArray(value)) for (const v of value) eachString(v, fn, depth + 1);
  else if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      if (depth === 0 && key === "children") continue;
      eachString((value as Record<string, unknown>)[key], fn, depth + 1);
    }
  }
}

const VAR_REF = /^\$([\w.-]+)$/;

/** `$nombre` usados en `nodes` más alias en cadena dentro de `variables`. */
export function referencedVariables(nodes: readonly JavNode[], variables: Record<string, Variable>): string[] {
  const found = new Set<string>();
  const queue: string[] = [];
  const add = (s: string) => {
    const m = VAR_REF.exec(s);
    if (!m || found.has(m[1]) || !Object.hasOwn(variables, m[1])) return;
    found.add(m[1]);
    queue.push(m[1]);
  };
  walk([...nodes], (n) => eachString(n, add));
  while (queue.length > 0) {
    const v = variables[queue.pop()!];
    if (!v || typeof v !== "object") continue;
    if (typeof v.value === "string") add(v.value);
    const values = ownRecord(v.values);
    if (values) for (const key of Object.keys(values)) if (typeof values[key] === "string") add(values[key] as string);
  }
  return [...found].sort();
}

function closureOf(doc: JavDocument, unitIds: readonly string[], enforce: boolean, idx: UnitIndex = unitIndex(doc), fromCatalog?: (root: JavNode) => boolean): UnitClosure {
  const queue: string[] = [];
  const seen = new Set<string>();
  const enqueue = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    queue.push(id);
  };
  for (const id of unitIds) {
    if (typeof id !== "string" || !idx.units.has(id)) throw new LibraryError(`«${clipName(String(id))}» no es un componente ni un conjunto de variantes de esta librería`);
    enqueue(id);
  }
  const dep = (value: unknown) => {
    if (typeof value !== "string") return;
    const root = idx.owner.get(value);
    if (root) enqueue(root);
  };
  const ids = new Set<string>();
  const families = new Set<string>();
  const nodeAxes = new Set<string>();
  let nodes = 0;
  let externalNodes = 0;
  let imageChars = 0;
  const visitProps = (props: Record<string, unknown>) => {
    if (typeof props.fontFamily === "string") families.add(props.fontFamily);
    const theme = ownRecord(props.theme);
    if (theme) for (const axis of Object.keys(theme)) nodeAxes.add(axis);
  };
  while (queue.length > 0) {
    const root = idx.units.get(queue.shift()!)!.node;
    // El índice visita cada unidad una sola vez. Las integradas están acotadas por el catálogo.
    const builtIn = fromCatalog?.(root);
    walk([root], (n) => {
      nodes++;
      if (enforce && !builtIn && ++externalNodes > MAX_SYNC_NODES) throw new LibraryError(`Demasiadas capas para copiar: máximo ${MAX_SYNC_NODES} por acción`);
      ids.add(n.id);
      eachString(n, (s) => {
        if (s.length > 5 && s.slice(0, 5).toLowerCase() === "data:") imageChars += s.length;
      });
      visitProps(n as unknown as Record<string, unknown>);
      dep(n.ref);
      const overrides = ownRecord(n.overrides);
      if (overrides) {
        for (const key of Object.keys(overrides)) {
          const patch = ownRecord(overrides[key]);
          if (!patch) continue;
          dep(patch.ref);
          visitProps(patch);
        }
      }
      if (Array.isArray(n.componentProps)) {
        for (const def of n.componentProps) {
          if (!def || def.type !== "swap") continue;
          dep(def.default);
          if (Array.isArray(def.preferred)) def.preferred.forEach(dep);
        }
      }
      const values = ownRecord(n.propValues);
      if (values) for (const key of Object.keys(values)) dep(values[key]);
      const suggested = ownRecord(n.slot)?.suggested;
      if (Array.isArray(suggested)) suggested.forEach(dep);
    });
    if (enforce && imageChars > MAX_SYNC_IMAGE_CHARS) throw new LibraryError("Demasiadas imágenes para copiar: máximo 16 M caracteres de imágenes por acción");
  }
  const roots = [...seen].map((id) => idx.units.get(id)!).sort((a, b) => a.order - b.order).map((e) => e.node);
  const vars = doc.variables && typeof doc.variables === "object" ? doc.variables : {};
  const variables = referencedVariables(roots, vars);
  if (enforce && variables.length > MAX_SYNC_VARIABLES) throw new LibraryError(`Demasiadas variables para copiar: ${variables.length} (máximo ${MAX_SYNC_VARIABLES} por acción)`);
  const axisIds = new Set(nodeAxes);
  for (const name of variables) {
    const v = vars[name];
    if (typeof v.axis === "string") axisIds.add(v.axis);
    eachString(v, (s) => families.add(s));
  }
  const axes = (Array.isArray(doc.themes) ? doc.themes : []).map((a) => a.id).filter((id) => axisIds.has(id));
  const fonts: string[] = [];
  const docFonts = ownRecord(doc.fonts);
  if (docFonts) {
    for (const id of Object.keys(docFonts)) {
      const family = ownRecord(docFonts[id])?.family;
      if (typeof family === "string" && families.has(family)) fonts.push(id);
    }
  }
  return { roots, ids, variables, axes, fonts, nodes, imageChars };
}

/** D3: cierre de las unidades; lanza LibraryError al pasar un tope. */
export function unitClosure(doc: JavDocument, unitIds: readonly string[], fromCatalog?: (root: JavNode) => boolean): UnitClosure {
  return closureOf(doc, unitIds, true, undefined, fromCatalog);
}

/**
 * FNV-1a de 64 bits (16 hex) sobre las unidades de código UTF-16 (para ASCII coincide con el estándar por
 * bytes). Aritmética en cuatro limbs de 16 bits: sin BigInt ni `crypto`, lineal en la longitud.
 */
export function contentHash(text: string): string {
  let h0 = 0x2325;
  let h1 = 0x8422;
  let h2 = 0x9ce4;
  let h3 = 0xcbf2;
  for (let i = 0; i < text.length; i++) {
    h0 ^= text.charCodeAt(i);
    // h * 0x100000001b3 = h * 0x1b3 + (h << 40)
    let t0 = h0 * 0x1b3;
    let t1 = h1 * 0x1b3;
    let t2 = h2 * 0x1b3 + (h0 << 8);
    let t3 = h3 * 0x1b3 + (h1 << 8);
    t1 += t0 >>> 16;
    h0 = t0 & 0xffff;
    t2 += t1 >>> 16;
    h1 = t1 & 0xffff;
    t3 += t2 >>> 16;
    h2 = t2 & 0xffff;
    h3 = t3 & 0xffff;
    t0 = t1 = t2 = t3 = 0;
  }
  const hex = (n: number) => n.toString(16).padStart(4, "0");
  return hex(h3) + hex(h2) + hex(h1) + hex(h0);
}

/**
 * Hash de una unidad: su nodo, las variables, los ejes de tema (definición completa) y las fuentes del cierre
 * (metadatos + tamaño y hash de `data`, no el base64 entero). Cambiar cualquiera de ellos en el origen la marca
 * como desactualizada.
 */
export function unitHash(doc: JavDocument, unitId: string): string {
  return unitHasher(doc)(unitId);
}

/**
 * `unitHash` para muchas unidades del mismo documento: el índice de unidades y el hash de cada fuente se
 * calculan una vez. Solo para un documento que no cambia mientras se usa la función devuelta.
 */
export function unitHasher(doc: JavDocument): (unitId: string) => string {
  const idx = unitIndex(doc);
  const fontParts = new Map<string, string>();
  const fontPart = (id: string): string => {
    let part = fontParts.get(id);
    if (part === undefined) {
      const font = ownRecord(doc.fonts)?.[id] as DocumentFont | undefined;
      const { data, ...meta } = font ?? ({} as Partial<DocumentFont>);
      const text = typeof data === "string" ? data : "";
      part = JSON.stringify(["font", id, meta, text.length, contentHash(text)]);
      fontParts.set(id, part);
    }
    return part;
  };
  return (unitId) => {
    const closure = closureOf(doc, [unitId], false, idx);
    const node = closure.roots.find((r) => r.id === unitId)!;
    const parts = [JSON.stringify(node)];
    for (const name of closure.variables) parts.push(JSON.stringify([name, doc.variables[name]]));
    const themes = Array.isArray(doc.themes) ? doc.themes : [];
    for (const axis of closure.axes) parts.push(JSON.stringify(["axis", themes.find((a) => a.id === axis)]));
    for (const id of closure.fonts) parts.push(fontPart(id));
    return contentHash(parts.join("\n"));
  };
}

/** Copia profunda con `prefix` en todos los ID_FIELDS cuyo id está en `ids`. */
export function prefixIds(node: JavNode, prefix: string, ids: ReadonlySet<string>): JavNode {
  const map = (id: unknown): unknown => {
    if (typeof id !== "string" || !ids.has(id)) return id;
    const next = prefix + id;
    if (next.length > MAX_COPIED_ID) throw new LibraryError(`el id "${clipName(id)}" es demasiado largo para copiarlo (máximo ${MAX_COPIED_ID} caracteres con el prefijo)`);
    return next;
  };
  const visit = (raw: JavNode): JavNode => {
    const n = structuredCloneProps(raw);
    n.id = map(n.id) as string;
    if (n.motion) n.motion = { ...n.motion, tracks: n.motion.tracks.filter(t => ids.has(t.nodeId)).map(t => ({ ...t, nodeId: map(t.nodeId) as string })) };
    if (n.prototype) {
      n.prototype = n.prototype.flatMap((l) => l.action === "back" ? [l] : ids.has(l.targetId!) ? [{ ...l, targetId: map(l.targetId) as string }] : []);
      if (!n.prototype.length) delete n.prototype;
    }
    if (n.ref !== undefined) n.ref = map(n.ref) as string;
    if (n.slotOf !== undefined) n.slotOf = map(n.slotOf) as string;
    const overrides = ownRecord(n.overrides);
    if (overrides) {
      const next: Record<string, Record<string, unknown>> = {};
      for (const key of Object.keys(overrides)) {
        const patch = ownRecord(overrides[key]);
        const newKey = key
          .split("/")
          .map((seg) => map(seg) as string)
          .join("/");
        if (patch && patch.ref !== undefined) patch.ref = map(patch.ref);
        next[newKey] = (patch ?? overrides[key]) as Record<string, unknown>;
      }
      n.overrides = next as JavNode["overrides"];
    }
    const slot = ownRecord(n.slot);
    if (slot && Array.isArray(slot.suggested)) slot.suggested = slot.suggested.map(map);
    if (Array.isArray(n.componentProps)) {
      for (const def of n.componentProps) {
        if (!def || def.type !== "swap") continue;
        def.default = map(def.default) as string;
        if (Array.isArray(def.preferred)) def.preferred = def.preferred.map(map) as string[];
      }
    }
    const values = ownRecord(n.propValues);
    if (values) for (const key of Object.keys(values)) values[key] = map(values[key]) as string;
    if (Array.isArray(raw.children)) n.children = raw.children.map(visit);
    return n;
  };
  return visit(node);
}

/** Copia profunda de un nodo sin sus hijos (los copia `visit`). */
function structuredCloneProps(node: JavNode): JavNode {
  const { children: _children, ...rest } = node;
  return JSON.parse(JSON.stringify(rest)) as JavNode;
}

// ── Bloqueo de copias (D4) ──────────────────────────────────────────────────────────────────────────

const PAGE_OPS: ReadonlySet<OpEntry["op"]> = new Set(["renamePage", "updatePage", "movePage", "duplicatePage", "deletePage"]);

function libraryNameOf(doc: JavDocument, page: JavPage): string {
  const link = typeof page.library === "string" ? linkOf(doc, page.library) : null;
  return clipName(link?.name ?? page.name ?? String(page.library));
}

/** Nodo → página de librería (solo se recorren las páginas de librería). */
function lockedNodes(doc: JavDocument): Map<string, { node: JavNode; page: JavPage }> {
  const out = new Map<string, { node: JavNode; page: JavPage }>();
  for (const page of doc.pages) {
    if (!isLibraryPage(page) || !Array.isArray(page.children)) continue;
    walk(page.children, (node) => {
      out.set(node.id, { node, page });
    });
  }
  return out;
}

/** D4: primer problema del lote con páginas de librería, o null. */
export function libraryLockProblem(
  before: JavDocument,
  after: JavDocument,
  touched: ReadonlyMap<string, number>,
  entries: readonly OpEntry[],
): { opIndex: number; message: string } | null {
  const beforeHas = before.pages.some(isLibraryPage);
  const afterHas = after.pages.some(isLibraryPage);
  if (!beforeHas && !afterHas) return null;
  const found: { best: { opIndex: number; message: string } | null } = { best: null };
  const consider = (opIndex: number, message: string) => {
    if (!found.best || opIndex < found.best.opIndex) found.best = { opIndex, message };
  };
  const beforePages = new Map(before.pages.map((p) => [p.id, p]));
  const afterPages = new Map(after.pages.map((p) => [p.id, p]));
  for (const entry of entries) {
    const pageId = entry.page?.id;
    if (!pageId) continue;
    const was = beforePages.get(pageId);
    const now = afterPages.get(pageId);
    if (PAGE_OPS.has(entry.op) && isLibraryPage(was)) {
      consider(entry.index, `la página «${clipName(was!.name)}» guarda la librería «${libraryNameOf(before, was!)}»: no se puede cambiar a mano`);
    } else if ((entry.op === "addPage" || entry.op === "updatePage" || entry.op === "duplicatePage") && isLibraryPage(now) && !isLibraryPage(was)) {
      consider(entry.index, `la página «${clipName(now!.name)}» guarda la librería «${libraryNameOf(after, now!)}»: no se puede cambiar a mano`);
    }
    if (entry.op === "duplicatePage" && entry.copy) {
      const copy = afterPages.get(entry.copy.id);
      if (isLibraryPage(copy) && !isLibraryPage(beforePages.get(entry.copy.id))) {
        consider(entry.index, `la página «${clipName(copy!.name)}» guarda la librería «${libraryNameOf(after, copy!)}»: no se puede cambiar a mano`);
      }
    }
  }
  if (touched.size > 0) {
    const was = beforeHas ? lockedNodes(before) : null;
    const now = afterHas ? lockedNodes(after) : null;
    for (const [id, opIndex] of touched) {
      if (found.best && opIndex >= found.best.opIndex) continue;
      const hit = now?.get(id) ?? was?.get(id);
      if (!hit) continue;
      const doc = now?.has(id) ? after : before;
      consider(opIndex, `«${labelOf(hit.node)}» es de la librería «${libraryNameOf(doc, hit.page)}»: edítalo en su documento de origen`);
    }
  }
  return found.best;
}

// ── Reparación (D2) ─────────────────────────────────────────────────────────────────────────────────

/** D2: lo llama repairDocument tras repairComponentModel. Tolera datos crudos (sin validar). */
export function repairLibraries(doc: JavDocument, dropped: string[]): void {
  if (Object.hasOwn(doc, "library") && !LibraryInfoSchema.safeParse(doc.library).success) {
    delete doc.library;
    dropped.push("library");
  }
  if (Object.hasOwn(doc, "libraries")) {
    const raw: unknown = doc.libraries;
    if (!Array.isArray(raw)) {
      delete doc.libraries;
      dropped.push("libraries");
    } else {
      const kept: LibraryLink[] = [];
      const seen = { id: new Set<string>(), prefix: new Set<string>(), page: new Set<string>() };
      for (const item of raw) {
        const parsed = LibraryLinkSchema.safeParse(item);
        const link = parsed.success ? (parsed.data as LibraryLink) : null;
        const repeated = link && (seen.id.has(link.id) || seen.prefix.has(link.prefix) || seen.page.has(link.page));
        if (!link || repeated || kept.length >= MAX_LINKS) {
          const id = ownRecord(item)?.id;
          dropped.push(`librería ${typeof id === "string" ? clipName(id) : "inválida"}`);
          continue;
        }
        seen.id.add(link.id);
        seen.prefix.add(link.prefix);
        seen.page.add(link.page);
        kept.push(link);
      }
      if (kept.length !== raw.length) {
        if (kept.length === 0) delete doc.libraries;
        else doc.libraries = kept;
      }
    }
  }
  const pages: unknown[] = Array.isArray(doc.pages) ? doc.pages : [];
  for (const rawPage of pages) {
    const page = ownRecord(rawPage) as JavPage | null;
    if (!page) continue;
    if (Object.hasOwn(page, "library") && !PageLibrarySchema.safeParse(page.library).success) {
      delete page.library;
      dropped.push(`página ${String(page.id)}.library`);
    }
    if (!Array.isArray(page.children)) continue;
    const libPage = typeof page.library === "string";
    const stack: { node: unknown; root: boolean }[] = page.children.map((node) => ({ node, root: true }));
    while (stack.length > 0) {
      const { node: rawNode, root } = stack.pop()!;
      const node = ownRecord(rawNode) as JavNode | null;
      if (!node) continue;
      if (Object.hasOwn(node, "libraryRef") && !(libPage && root && LibraryRefSchema.safeParse(node.libraryRef).success)) {
        delete node.libraryRef;
        dropped.push(`${String(node.id)}.libraryRef`);
      }
      const overrides = ownRecord(node.overrides);
      if (overrides) {
        for (const key of Object.keys(overrides)) {
          const patch = ownRecord(overrides[key]);
          if (!patch || !Object.hasOwn(patch, "libraryRef")) continue;
          delete patch.libraryRef;
          dropped.push(`${String(node.id)}/${key}.libraryRef`);
          if (Object.keys(patch).length === 0) delete overrides[key];
        }
        if (Object.keys(overrides).length === 0) delete node.overrides;
      }
      if (Array.isArray(node.children)) for (const child of node.children) stack.push({ node: child, root: false });
    }
  }
}
