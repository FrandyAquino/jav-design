import type { Exclusive } from "./docLocks.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import { foldText } from "../../core/model/text.ts";
import { oneLine } from "../../core/model/text.ts";
import { signatureOf } from "../../core/agents/signature.ts";
import { LibraryError, libraryUnits, LINK_PREFIX, MAX_UNITS_LISTED, MAX_USE_UNITS } from "../../core/library/shared.ts";
import {
  libraryStatus,
  planPublish,
  planRelink,
  planUnlink,
  planUpdate,
  planUse,
  validateSynced,
  type LibrarySource,
  type LinkStatus,
  type SyncPlan,
} from "../../core/library/sync.ts";
import type { VariableConflict } from "../../core/library/variableMerge.ts";
import { clip } from "../../core/operations/batchReport.ts";
import { CLIPBOARD_MARK, type Bounds, type ClipboardPayload } from "../../core/operations/edit.ts";
import { clipboardExtras, planPaste } from "../../core/operations/pastePlan.ts";
import { locate, walk } from "../../core/model/tree.ts";
import { assertWebFrameOrigin, editorOriginOf } from "./editorOrigin.ts";
import type { JavDocument, JavNode, LibraryLink, VariableConflictMode } from "../../core/model/types.ts";
import type { DocStore } from "../storage/documents.ts";
import { MAX_LIBRARY_FILE_BYTES, type LibraryEntry, type LibraryIndex } from "../storage/libraries.ts";
import { shortName, type Guards } from "./guards.ts";

/**
 * RPC de librerías compartidas (spec 032 · D5, D7, D11; Seguridad S1–S10). Módulo propio con dependencias
 * explícitas, compuesto por `createRpc` como `createStyleRpc`.
 *
 * - `listLibraries` es de lectura (también Crítico y plan): nombres, ids y recuentos; nada de nodos, variables
 *   ni fuentes.
 * - `library` (publicar, dejar de compartir, usar, actualizar, reconectar, quitar): `refuseReadOnly` en la
 *   primera línea, `assertGroupDoc`, con zona rechazo (`LIBRARY_ZONE_MESSAGE`). El origen se lee **fuera** de la
 *   cola del consumidor (solo por `LibraryIndex`: archivo regular, ≤ tope, nunca una ruta del cliente) y el
 *   plan se hace **dentro** de `exclusive(consumidor)` releyendo el consumidor; un `store.commit` firmado.
 * - `copyNodes` construye un portapapeles con `clipboardExtras` sobre el origen y entra por `deps.batch`
 *   (zona, «variables solo nuevas», solo lectura, firma y documento del grupo los aplica el `batch`).
 */

type Params = Record<string, unknown>;

export interface LibraryRpcDeps {
  registrySource?: (source: LibrarySource) => Promise<string | undefined>;
  updateRegistry?: (params: Params, docId: string, guard: () => void) => Promise<LibraryActionResult | undefined>;
  store: DocStore;
  index: LibraryIndex;
  docId: (p: Params) => string;
  exclusive: Exclusive;
  batch: (p: Params) => Promise<unknown>;
  guards: Guards;
  /** main.ts: `crypto.randomBytes`; pruebas: `Math.random`. */
  randomId: (alphabet: string, length: number) => string;
}

/** Rechazo de `library` a un agente con zona (D11, S10): la página oculta y las variables son de todos. */
export const LIBRARY_ZONE_MESSAGE = (agent: string): string =>
  `Mientras trabaja en paralelo, ${clip(shortName(agent)) || "el agente"} no puede usar ni cambiar librerías: sus componentes y variables los comparten los demás agentes.`;

/** S8: rechazo con `noRemote` (agente en sandbox sin `JAV_ALLOW_REMOTE`). */
export const LIBRARY_REMOTE_MESSAGE = "La librería trae imágenes o valores remotos y este agente no puede añadir URLs remotas";

/** Error de `library {action:"use"}` con `askConflicts`: hay variables que chocan y nadie eligió qué hacer (D9). */
export class LibraryConflictError extends Error {
  constructor(message: string, readonly conflicts: VariableConflict[]) {
    super(message);
  }
}

export const LIBRARY_ACTIONS = ["publish", "unpublish", "use", "update", "reconnect", "remove"] as const;
export type LibraryAction = (typeof LIBRARY_ACTIONS)[number];
const MODES: readonly VariableConflictMode[] = ["keep", "replace", "rename"];
const MAX_COPY_IDS = 20;
const MAX_PARAM = 200;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export interface LibraryUnitView { id: string; name: string; kind: "component" | "set"; variants?: number }
export interface LibraryListResult {
  /** Este documento publicado como librería (o null). */
  self: { id: string; name: string; units: number } | null;
  /** Otras librerías de la carpeta (sin él mismo). */
  available: LibraryEntry[];
  /** Vínculos de este documento con su estado (D7). */
  links: LinkStatus[];
  /** Con `library`: sus unidades (hasta MAX_UNITS_LISTED) y el total. */
  units?: LibraryUnitView[];
  unitsTotal?: number;
}
export interface LibraryActionResult {
  ok: true;
  action: LibraryAction;
  summary: string;
  added: { original: string; id: string; name: string }[];
  updated: string[];
  kept: string[];
  removed: string[];
  warnings: string[];
  /** Solo nombres (`$x`): para repetir con `variables` = `replace`/`rename`. */
  conflicts: string[];
  library?: { id: string; name: string };
  unchanged?: true;
}

/** Nombres de origen son datos: una línea, ≤ 60, entre «» en mensajes (S3, S11). */
const label = (s: string) => oneLine(String(s), 60) || "sin nombre";

function textParam(v: unknown, name: string, required: boolean): string | undefined {
  if (v === undefined || v === null || v === "") {
    if (required) throw new LibraryError(`falta el parámetro "${name}"`);
    return undefined;
  }
  if (typeof v !== "string") throw new LibraryError(`"${name}" debe ser texto`);
  if (v.length > MAX_PARAM) throw new LibraryError(`"${name}" admite como mucho ${MAX_PARAM} caracteres`);
  return v;
}

function modeParam(v: unknown): VariableConflictMode | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !MODES.includes(v as VariableConflictMode)) throw new LibraryError('"variables" debe ser "keep", "replace" o "rename"');
  return v as VariableConflictMode;
}

function actionParam(v: unknown): LibraryAction {
  if (typeof v !== "string" || !(LIBRARY_ACTIONS as readonly string[]).includes(v)) {
    throw new LibraryError(`"action" debe ser ${LIBRARY_ACTIONS.join(", ")}`);
  }
  return v as LibraryAction;
}

function componentsParam(v: unknown): string[] {
  if (!Array.isArray(v) || v.length === 0) throw new LibraryError('falta "components": los componentes que quieres usar (id o nombre)');
  if (v.length > MAX_USE_UNITS) throw new LibraryError(`como mucho ${MAX_USE_UNITS} componentes por vez`);
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string" || !item || item.length > MAX_PARAM) throw new LibraryError('"components" debe ser una lista de ids o nombres');
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

function idsParam(v: unknown): string[] {
  if (!Array.isArray(v) || v.length === 0) throw new LibraryError('falta "ids": las capas que quieres copiar');
  if (v.length > MAX_COPY_IDS) throw new LibraryError(`como mucho ${MAX_COPY_IDS} capas por vez`);
  const out: string[] = [];
  for (const item of v) {
    if (!isNodeIdParam(item)) throw new LibraryError('"ids" debe ser una lista de ids de capa');
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

/**
 * S1: una librería de la carpeta por id de librería, `docId` o nombre (sin mayúsculas ni tildes, único). Solo
 * contra el listado del índice: nunca se construye una ruta desde el parámetro.
 */
function pickEntry(entries: LibraryEntry[], query: string): LibraryEntry {
  const exactDoc = entries.find((e) => e.docId === query);
  if (exactDoc) return exactDoc;
  const byId = entries.filter((e) => e.id === query);
  const byName = byId.length ? byId : entries.filter((e) => foldText(e.name) === foldText(query));
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new LibraryError(`Hay ${byName.length} documentos con la librería «${label(query)}»: indica cuál por su documento (${byName.map((e) => e.docId).join(", ")})`);
  }
  throw new LibraryError(`No hay ninguna librería «${label(query)}» en la carpeta; usa jav_list_libraries`);
}

/** Vínculo de este documento por id de librería, nombre o documento. */
export function findLibraryLink(doc: JavDocument, query: string): LibraryLink | undefined {
  const links = doc.libraries ?? [];
  const hit = links.find((l) => l.id === query) ?? links.find((l) => l.docId === query);
  if (hit) return hit;
  const byName = links.filter((l) => foldText(l.name) === foldText(query));
  return byName.length === 1 ? byName[0] : undefined;
}
function pickLink(doc: JavDocument, query: string): LibraryLink {
  const hit = findLibraryLink(doc, query);
  if (hit) return hit;
  throw new LibraryError(`Este documento no usa ninguna librería «${label(query)}»; usa jav_list_libraries`);
}

/** Valores remotos (`src`/`value` con `//`), como `findRemoteUrl` de exports.ts, pero todos. */
function remoteValues(value: unknown, out: Set<string>, key = ""): Set<string> {
  if (typeof value === "string") {
    if ((key === "src" || key === "value") && /^\s*(?:[a-z][\w+.-]*:)?\/\//i.test(value)) out.add(value);
  } else if (Array.isArray(value)) {
    for (const v of value) remoteValues(v, out, key);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) remoteValues(v, out, k);
  }
  return out;
}

/** S8: ¿el plan añade un valor remoto que el consumidor no tenía? */
export function addsRemote(before: JavDocument, after: JavDocument): boolean {
  const known = remoteValues({ pages: before.pages, variables: before.variables }, new Set());
  const next = remoteValues({ pages: after.pages, variables: after.variables }, new Set());
  for (const v of next) if (!known.has(v)) return true;
  return false;
}

function usedIds(doc: JavDocument): Set<string> {
  const ids = new Set<string>();
  for (const page of doc.pages) {
    ids.add(page.id);
    walk(page.children, (n) => { ids.add(n.id); });
  }
  return ids;
}

export function createLibraryRpc(deps: LibraryRpcDeps) {
  const { store, index, docId, exclusive, batch, guards, randomId } = deps;
  const { refuseReadOnly, assertGroupDoc, zoneFor: zoneOf } = guards;

  /** S6: prefijo que ningún id del consumidor usa (se reutiliza el del vínculo si ya existe). */
  const freshPrefix = (doc: JavDocument, ids: Set<string>): string => {
    for (let i = 0; i < 64; i++) {
      const prefix = `l${randomId(ALPHABET, 4)}_`;
      if (!LINK_PREFIX.test(prefix) || (doc.libraries ?? []).some((l) => l.prefix === prefix)) continue;
      let clash = false;
      for (const id of ids) if (id.startsWith(prefix)) { clash = true; break; }
      if (!clash) return prefix;
    }
    throw new LibraryError("No se pudo elegir un prefijo libre para la librería; vuelve a intentarlo");
  };

  /** Id de la página oculta: no puede chocar con un id copiado (esos llevan «_» en la posición 5). */
  const freshPageId = (ids: Set<string>): string => {
    for (let i = 0; i < 64; i++) {
      const id = `lp-${randomId(ALPHABET, 10)}`;
      if (!ids.has(id)) return id;
    }
    throw new LibraryError("No se pudo elegir un id libre para la página de la librería");
  };

  const freshLibraryId = (entries: LibraryEntry[]): string => {
    for (let i = 0; i < 64; i++) {
      const id = `lib-${randomId(ALPHABET, 10)}`;
      if (!entries.some((e) => e.id === id)) return id;
    }
    throw new LibraryError("No se pudo elegir un id libre para la librería");
  };

  /** Origen de una librería listada (S2: regular, ≤ tope). */
  const sourceOf = async (entry: LibraryEntry): Promise<LibrarySource> => {
    const source = await index.source(entry);
    if (!source) throw new LibraryError(`No se puede leer «${label(entry.name)}»: su archivo no es un documento normal de la carpeta o pasa de 50 MB`);
    return source;
  };

  /** Origen de un vínculo por `LibraryIndex.find` (D7): nunca elige entre dos candidatos (S5). */
  const sourceOfLink = async (link: LibraryLink): Promise<LibrarySource> => {
    const found = await index.find(link);
    if (found.kind === "one") return found.source;
    const name = label(link.name);
    if (found.kind === "many") throw new LibraryError(`Hay varios documentos con la librería «${name}»: elige cuál con "reconnect" y "to"`);
    if (found.kind === "unpublished") throw new LibraryError(`«${name}» dejó de compartirse: reconéctala con otra librería o quítala`);
    throw new LibraryError(`No se encuentra «${name}»: reconéctala con "reconnect" y "to", o quítala`);
  };

  const statusOf = async (doc: JavDocument, link: LibraryLink, entries?: LibraryEntry[]): Promise<LinkStatus> => {
    const found = await index.find(link, entries).catch(() => ({ kind: "none" as const }));
    return libraryStatus(doc, link.id, found);
  };

  const result = (action: LibraryAction, plan: Pick<SyncPlan, "summary" | "added" | "updated" | "kept" | "removed" | "warnings" | "conflicts">): LibraryActionResult => ({
    ok: true,
    action,
    summary: plan.summary,
    added: plan.added,
    updated: plan.updated,
    kept: plan.kept,
    removed: plan.removed,
    warnings: plan.warnings,
    conflicts: plan.conflicts.map((c) => c.name),
  });

  const commitPlan = async (id: string, before: JavDocument, plan: SyncPlan, agent: string, noRemote: boolean, p: Params) => {
    validateSynced(plan.doc);
    // C12: sincronizar una librería no trae ni cambia direcciones de frames web salvo desde el editor.
    assertWebFrameOrigin(p, before, plan.doc);
    if (noRemote && addsRemote(before, plan.doc)) throw new LibraryError(LIBRARY_REMOTE_MESSAGE);
    await store.commit(id, plan.doc, { agent, summary: plan.summary, nodeIds: plan.changed });
  };

  return {
    async listLibraries(p: Params): Promise<LibraryListResult> {
      const id = docId(p);
      const query = textParam(p.library, "library", false);
      const doc = await store.get(id);
      const entries = await index.list();
      const self = doc.library ? { id: doc.library.id, name: doc.library.name, units: libraryUnits(doc).length } : null;
      const links: LinkStatus[] = [];
      for (const link of doc.libraries ?? []) links.push(await statusOf(doc, link, entries));
      const out: LibraryListResult = { self, available: entries.filter((e) => e.docId !== id), links };
      if (query !== undefined) {
        const entry = pickEntry(entries, query);
        const source = await sourceOf(entry);
        const units = libraryUnits(source.doc);
        out.units = units.slice(0, MAX_UNITS_LISTED).map((u) => ({ id: u.id, name: u.name, kind: u.kind, ...(u.variants !== undefined ? { variants: u.variants } : {}) }));
        out.unitsTotal = units.length;
      }
      return out;
    },

    async library(p: Params): Promise<LibraryActionResult> {
      refuseReadOnly(p);
      const action = actionParam(p.action);
      const id = docId(p);
      const agent = signatureOf(p);
      await assertGroupDoc(agent, id);
      if (zoneOf(agent, id)) throw new Error(LIBRARY_ZONE_MESSAGE(agent));
      if (action === 'update' && deps.updateRegistry) {
        const handled = await deps.updateRegistry(p, id, () => {
          refuseReadOnly(p);
          if (zoneOf(agent, id) || guards.groupDocFor(agent)) throw new Error(LIBRARY_ZONE_MESSAGE(agent));
        });
        if (handled) return handled;
      }
      const noRemote = p.noRemote === true;
      const now = new Date().toISOString();

      if (action === "publish" || action === "unpublish") {
        const entries = action === "publish" ? await index.list() : [];
        return exclusive(id, async () => {
          if (zoneOf(agent, id)) throw new Error(LIBRARY_ZONE_MESSAGE(agent));
          const doc = await store.get(id);
          if (action === "unpublish") {
            if (!doc.library) throw new LibraryError("Este documento no está publicado como librería");
            const summary = "Dejar de compartir la librería";
            await store.commit(id, planPublish(doc, null), { agent, summary, nodeIds: [] });
            return { ok: true, action, summary, added: [], updated: [], kept: [], removed: [], warnings: [], conflicts: [] };
          }
          const units = libraryUnits(doc).length;
          const shared = doc.library && entries.some((e) => e.id === doc.library!.id && e.docId !== id);
          if (doc.library && !shared) {
            return { ok: true, action, summary: "Ya es una librería", added: [], updated: [], kept: [], removed: [], warnings: [], conflicts: [], library: { id: doc.library.id, name: doc.library.name }, unchanged: true };
          }
          // S5: id nuevo siempre que otro archivo de la carpeta ya lleve el actual (copia del .jav).
          const info = { id: freshLibraryId(entries), name: oneLine(doc.name, 120) || "Librería", publishedAt: now };
          const summary = "Publicar como librería";
          await store.commit(id, planPublish(doc, info), { agent, summary, nodeIds: [] });
          const warnings = units ? [] : ["Este documento aún no tiene componentes que publicar"];
          return { ok: true, action, summary, added: [], updated: [], kept: [], removed: [], warnings, conflicts: [], library: { id: info.id, name: info.name } };
        });
      }

      if (action === "use") {
        const query = textParam(p.library, "library", true)!;
        const units = componentsParam(p.components);
        const mode = modeParam(p.variables);
        const entries = await index.list();
        const entry = pickEntry(entries, query);
        if (entry.docId === id) throw new LibraryError("Un documento no puede usar su propia librería");
        // Fuera de la cola del consumidor: leer otro documento no bloquea sus lotes.
        const source = await sourceOf(entry);
        if (deps.updateRegistry) {
          const handled = await deps.updateRegistry({ ...p, library: entry.id, components: units, variables: mode }, id, () => {
            refuseReadOnly(p);
            if (zoneOf(agent, id) || guards.groupDocFor(agent)) throw new Error(LIBRARY_ZONE_MESSAGE(agent));
          });
          if (handled) return handled;
        }
        source.registryBase = await deps.registrySource?.(source);
        return exclusive(id, async () => {
          if (zoneOf(agent, id)) throw new Error(LIBRARY_ZONE_MESSAGE(agent));
          const consumer = await store.get(id);
          if (consumer.library?.id === entry.id) throw new LibraryError("Un documento no puede usar su propia librería");
          const ids = usedIds(consumer);
          const plan = planUse(consumer, source, units, { prefix: freshPrefix(consumer, ids), pageId: freshPageId(ids), ...(mode ? { mode } : {}), now });
          const nextLink = plan.doc.libraries?.find(l => l.id === entry.id);
          if (nextLink && source.registryBase) nextLink.registryBase = source.registryBase;
          const linked = (consumer.libraries ?? []).some((l) => l.id === entry.id);
          if (p.askConflicts === true && mode === undefined && !linked && plan.conflicts.length) {
            const n = plan.conflicts.length;
            throw new LibraryConflictError(`${n === 1 ? "1 variable" : `${n} variables`} de «${label(entry.name)}» ya ${n === 1 ? "existe" : "existen"} en este documento con otro valor`, plan.conflicts);
          }
          await commitPlan(id, consumer, plan, agent, noRemote, p);
          return result(action, plan);
        });
      }

      if (action === "remove") {
        const query = textParam(p.library, "library", true)!;
        return exclusive(id, async () => {
          if (zoneOf(agent, id)) throw new Error(LIBRARY_ZONE_MESSAGE(agent));
          const consumer = await store.get(id);
          const link = pickLink(consumer, query);
          const plan = planUnlink(consumer, link.id);
          await commitPlan(id, consumer, plan, agent, false, p);
          return result(action, plan);
        });
      }

      // update / reconnect: se resuelve el vínculo y su origen fuera de la cola; dentro se relee el consumidor.
      const query = textParam(p.library, "library", true)!;
      const first = pickLink(await store.get(id), query);
      let source: LibrarySource;
      if (action === "reconnect") {
        const to = textParam(p.to, "to", true)!;
        const entry = pickEntry(await index.list(), to);
        if (entry.docId === id) throw new LibraryError("Un documento no puede usar su propia librería");
        source = await sourceOf(entry);
      } else {
        source = await sourceOfLink(first);
      }
      source.registryBase = await deps.registrySource?.(source);
      return exclusive(id, async () => {
        if (zoneOf(agent, id)) throw new Error(LIBRARY_ZONE_MESSAGE(agent));
        const consumer = await store.get(id);
        const link = (consumer.libraries ?? []).find((l) => l.id === first.id);
        if (!link) throw new LibraryError(`Este documento ya no usa «${label(first.name)}»`);
        if (consumer.library && source.doc.library?.id === consumer.library.id) throw new LibraryError("Un documento no puede usar su propia librería");
        const plan = action === "reconnect" ? planRelink(consumer, link.id, source, { now }) : planUpdate(consumer, source, link.id, { now });
        const nextLink = plan.doc.libraries?.find(l => l.id === source.doc.library?.id);
        if (nextLink) { if (source.registryBase) nextLink.registryBase = source.registryBase; else delete nextLink.registryBase; }
        await commitPlan(id, consumer, plan, agent, noRemote, p);
        return result(action, plan);
      });
    },

    async copyNodes(p: Params): Promise<unknown> {
      refuseReadOnly(p);
      const id = docId(p);
      const agent = signatureOf(p);
      const from = textParam(p.from, "from", true)!;
      const ids = idsParam(p.ids);
      const mode = modeParam(p.variables) ?? "keep";
      const parent = p.parent === undefined || p.parent === null || p.parent === "" ? null : p.parent;
      if (parent !== null && !isNodeIdParam(parent)) throw new LibraryError('"parent" no es un id de capa válido');
      await assertGroupDoc(agent, id);
      // S1: el origen por id o nombre del listado de la carpeta, nunca como ruta.
      const docs = await store.list();
      const byName = docs.filter((d) => foldText(d.name) === foldText(from));
      const info = docs.find((d) => d.id === from) ?? (byName.length === 1 ? byName[0] : null);
      if (!info) throw new LibraryError(byName.length > 1 ? `Hay ${byName.length} documentos llamados «${label(from)}»: usa su id` : `No hay ningún documento «${label(from)}» en la carpeta; usa jav_list_documents`);
      // S2: solo un archivo regular ≤ tope (lstat antes de leer, sin seguir enlaces).
      const source = info.id === id ? await store.get(id) : await store.readRegular(info.id, MAX_LIBRARY_FILE_BYTES);
      if (!source) throw new LibraryError(`No se puede leer «${label(info.name)}»: su archivo no es un documento normal de la carpeta o pasa de 50 MB`);
      const nodes: JavNode[] = [];
      const bounds: Record<string, Bounds> = {};
      for (const nodeId of ids) {
        const node = locate(source, nodeId)?.node;
        if (!node) throw new LibraryError(`la capa "${nodeId}" no existe en «${label(source.name)}»`);
        nodes.push(node);
        bounds[node.id] = { x: node.x ?? 0, y: node.y ?? 0, w: typeof node.width === "number" ? node.width : 0, h: typeof node.height === "number" ? node.height : 0 };
      }
      const payload: ClipboardPayload = { kind: CLIPBOARD_MARK, nodes, bounds, ...clipboardExtras(source, info.id, nodes) };
      // Fuera de `exclusive`: `batch` toma la cola y revalida todo (zod, refs, zona, variables solo nuevas).
      const target = await store.get(id);
      const plan = planPaste(target, id, payload, parent, info.id === id ? 24 : 0, mode);
      if (p.noRemote === true) {
        const known = remoteValues({ pages: target.pages, variables: target.variables }, new Set());
        for (const v of remoteValues({ ops: plan.ops, variables: plan.variables ?? {} }, new Set())) {
          if (!known.has(v)) throw new LibraryError(LIBRARY_REMOTE_MESSAGE);
        }
      }
      const res = (await batch({
        ops: plan.ops,
        ...(plan.variables && Object.keys(plan.variables).length ? { variables: plan.variables } : {}),
        ...(plan.themes && Object.keys(plan.themes).length ? { themes: plan.themes } : {}),
        docId: id,
        agent,
        ...editorOriginOf(p),
        ...(typeof p.page === "string" && p.page ? { page: p.page } : {}),
        intent: `Copiar de «${label(source.name)}»`,
      })) as { summary?: string; created?: unknown; warnings?: string[] };
      return {
        ok: true,
        summary: res.summary,
        created: res.created,
        conflicts: plan.conflicts.map((c) => c.name),
        detached: plan.detached,
        remapped: plan.remapped,
        warnings: [...plan.warnings, ...(res.warnings ?? [])],
      };
    },
  };
}
