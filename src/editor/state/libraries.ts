import { libraryPageOf, linkOf, type LibraryUnit } from "../../core/library/shared.ts";
import type { LinkState, LinkStatus } from "../../core/library/sync.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument, LibraryLink, VariableConflictMode } from "../../core/model/types.ts";
import { LibraryRequestError, libraryAction, listLibraries, onLibraryChanged, openDocument, showError, undo } from "../services/net.ts";
import { askPasteConflict, type ConflictItem } from "./pasteConflicts.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/**
 * Spec 032 · D7, D12: estado de «Librerías compartidas» en el editor. Store externo (`useSyncExternalStore`, sin
 * tocar store.ts): última respuesta de `library:list`, carga y error, acción en curso por librería y unidades de
 * las librerías desplegadas. Escucha `library:changed` (solo de librerías que este documento vincula, antirrebote
 * de 300 ms) y vuelve a pedir el estado al cambiar de documento o de vínculos. El consumidor nunca se escribe solo.
 */

// ── Contrato con el servidor (espejo de T4 · `library:list` / `library:action`) ─────────────────────

/** Una librería de la carpeta (espejo de `LibraryEntry` del servidor). */
export interface LibraryEntry { id: string; docId: string; name: string; units: number; updatedAt: string; duplicate: boolean }
/** Unidades de la librería pedida con `library` (≤ 200; `total` las cuenta todas). */
export interface LibraryUnitsReply { library: string; items: LibraryUnit[]; total: number }
export interface LibrariesReply {
  /** Este documento, si está publicado. */
  self: { id: string; name: string; units: number } | null;
  /** Documentos publicados de la carpeta (también este y las copias con el mismo id). */
  available: LibraryEntry[];
  /** Vínculos de este documento con su estado (D7). */
  links: LinkStatus[];
  units?: LibraryUnitsReply;
}
export type LibraryActionKind = "publish" | "unpublish" | "use" | "update" | "reconnect" | "remove";
export interface LibraryActionInput {
  action: LibraryActionKind;
  /** `use`: documento de la librería; demás acciones sobre un vínculo: su id (`lib-…`). */
  library?: string;
  components?: string[];
  /** `reconnect`: documento elegido. */
  to?: string;
  variables?: VariableConflictMode;
}
export interface LibraryDone {
  summary: string;
  added: { original: string; id: string; name: string }[];
  updated: string[];
  kept: string[];
  warnings: string[];
  /** Solo nombres o completos, según el servidor. */
  conflicts: ConflictItem[];
}

// ── Textos que también usan los avisos (el modelo de la sección los reexporta) ──────────────────────

/** Nombres de origen o de unidad en mensajes: una línea, sin «», recortados con «…» (S3: son datos). */
export function clipLabel(raw: string, max = 60): string {
  const clean = String(raw).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").replace(/[«»]/g, "'").trim();
  if (!clean) return "sin nombre";
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}
/** «1 componente» / «12 componentes». */
export const componentsText = (n: number): string => `${n} ${n === 1 ? "componente" : "componentes"}`;
/** ««Kit Marca» actualizada · 1 componente». */
export const updatedToast = (library: string, n: number): string => `«${clipLabel(library)}» actualizada · ${componentsText(n)}`;
/** «Usando «Botón» de «Kit Marca»». */
export const usingToast = (unit: string, library: string): string => `Usando «${clipLabel(unit)}» de «${clipLabel(library)}»`;

// ── Estado ────────────────────────────────────────────────────────────────────────────────────────────

export interface UnitsState { phase: "loading" | "ready" | "error"; items: LibraryUnit[]; total: number; error: string | null }

export interface SharedLibrariesState {
  /** Documento al que pertenece `reply`. */
  docId: string;
  /** `loading` solo en la primera petición de un documento; después se refresca sin esqueletos. */
  phase: "idle" | "loading" | "ready" | "error";
  reply: LibrariesReply | null;
  error: string | null;
  /** Acción en curso por librería (`SELF_KEY` para publicar/dejar de compartir): una a la vez por librería. */
  busy: Record<string, LibraryActionKind>;
  /** Unidades por documento de librería desplegado. */
  units: Record<string, UnitsState>;
}

export const SELF_KEY = "@self";
export const REFRESH_DEBOUNCE_MS = 300;
/** Cuánto se espera a que la copia recién traída llegue al documento antes de insertar. */
const COPY_WAIT_MS = 5000;

const INITIAL: SharedLibrariesState = { docId: "", phase: "idle", reply: null, error: null, busy: {}, units: {} };
let state: SharedLibrariesState = INITIAL;
const listeners = new Set<() => void>();

function set(patch: Partial<SharedLibrariesState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export const subscribeSharedLibraries = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getSharedLibraries = (): SharedLibrariesState => state;

// ── Dependencias (inyectables en pruebas) ─────────────────────────────────────────────────────────────

interface Deps {
  list: (library?: string) => Promise<LibrariesReply>;
  action: (input: LibraryActionInput) => Promise<LibraryDone>;
  onChanged: (cb: (id: string) => void) => () => void;
  ask: typeof askPasteConflict;
  open: (docId: string) => void;
  undo: () => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (t: unknown) => void;
}
const DEFAULT_DEPS: Deps = {
  list: listLibraries,
  action: libraryAction,
  onChanged: onLibraryChanged,
  ask: askPasteConflict,
  open: openDocument,
  undo,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};
let deps: Deps = DEFAULT_DEPS;

/** Solo pruebas: sustituye dependencias y vacía el estado. */
export function setLibrariesDepsForTests(partial: Partial<Deps>): void {
  stopWatch?.();
  stopWatch = null;
  watchers = 0;
  deps = { ...DEFAULT_DEPS, ...partial };
  if (timer !== null) DEFAULT_DEPS.clearTimer(timer);
  timer = null;
  seq = 0;
  state = INITIAL;
}

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

// ── Refresco ──────────────────────────────────────────────────────────────────────────────────────────

let seq = 0;
let timer: unknown = null;

/** Pide el estado de las librerías para el documento abierto. Respuestas de otro documento o viejas se ignoran. */
export async function refreshLibraries(): Promise<void> {
  const { docId, connected } = useEditor.getState();
  if (!docId) return;
  if (state.docId !== docId) set({ ...INITIAL, docId });
  if (!connected) return;
  const mine = ++seq;
  if (!state.reply) set({ phase: "loading", error: null });
  try {
    const reply = await deps.list();
    if (mine !== seq || useEditor.getState().docId !== docId) return;
    set({ phase: "ready", reply, error: null });
  } catch (err) {
    if (mine !== seq || useEditor.getState().docId !== docId) return;
    // Con una respuesta anterior se conserva (y se ve); sin ella, el estado de error con «Reintentar».
    set(state.reply ? { phase: "ready" } : { phase: "error", error: errorText(err, "No se pudo leer la carpeta de documentos.") });
  }
}

/** Refresco con antirrebote de 300 ms (varios avisos seguidos → una petición). */
export function scheduleRefresh(): void {
  if (timer !== null) deps.clearTimer(timer);
  timer = deps.setTimer(() => {
    timer = null;
    void refreshLibraries();
  }, REFRESH_DEBOUNCE_MS);
}

/** `library:changed { id }`: solo cuenta si este documento vincula esa librería (D7). */
export function handleLibraryChanged(id: string): void {
  const doc = useEditor.getState().doc;
  if (doc && linkOf(doc, id)) scheduleRefresh();
}

/** Lo que obliga a pedir otra vez el estado: documento, conexión, publicación y vínculos. */
export function watchKey(docId: string, connected: boolean, doc: JavDocument | null): string {
  const links = (doc?.libraries ?? []).map((l) => `${l.id}:${l.docId}:${l.syncedAt}`).join(",");
  return `${docId}|${connected ? 1 : 0}|${doc?.library?.id ?? ""}|${links}`;
}

let stopWatch: (() => void) | null = null;
/** Montajes vivos que usan la vigilancia (recuento: la última limpieza la detiene). */
let watchers = 0;

/**
 * Empieza a vigilar mientras alguien la use: cada llamada suma un montaje y devuelve su limpieza (idempotente);
 * la última limpieza la detiene. Cambiar de documento pide el estado al momento; lo demás (vínculos, conexión,
 * publicar) con antirrebote.
 */
export function startLibrariesWatch(): () => void {
  watchers++;
  if (!stopWatch) beginWatch();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    watchers = Math.max(0, watchers - 1);
    if (watchers === 0) stopWatch?.();
  };
}

/** Solo pruebas: ¿hay vigilancia activa? */
export const librariesWatchActive = (): boolean => stopWatch !== null;

function beginWatch() {
  const off = deps.onChanged(handleLibraryChanged);
  let last = (() => {
    const s = useEditor.getState();
    return { docId: s.docId, key: watchKey(s.docId, s.connected, s.doc) };
  })();
  const unsub = useEditor.subscribe((s) => {
    const key = watchKey(s.docId, s.connected, s.doc);
    if (key === last.key) return;
    const switched = s.docId !== last.docId;
    last = { docId: s.docId, key };
    if (switched) void refreshLibraries();
    else scheduleRefresh();
  });
  void refreshLibraries();
  stopWatch = () => {
    off();
    unsub();
    stopWatch = null;
  };
}

/** Unidades de una librería (`library` = su documento). */
export async function loadUnits(library: string): Promise<void> {
  const current = state.units[library];
  if (current?.phase === "loading") return;
  set({ units: { ...state.units, [library]: { phase: "loading", items: current?.items ?? [], total: current?.total ?? 0, error: null } } });
  // Si cambia el documento mientras tanto, la respuesta (vínculos y unidades) es del anterior: se descarta.
  const docId = state.docId;
  const stale = () => state.docId !== docId || useEditor.getState().docId !== docId;
  try {
    const reply = await deps.list(library);
    if (stale()) return;
    const units = reply.units;
    set({ units: { ...state.units, [library]: { phase: "ready", items: units?.items ?? [], total: units?.total ?? 0, error: null } }, reply });
  } catch (err) {
    if (stale()) return;
    set({ units: { ...state.units, [library]: { phase: "error", items: [], total: 0, error: errorText(err, "No se pudo leer la librería.") } } });
  }
}

// ── Acciones (un lote cada una en el servidor) ────────────────────────────────────────────────────────

/** Ejecuta una acción con la librería `key` ocupada; null si ya había una en curso. Lanza el error del servidor. */
export async function runLibraryAction(key: string, input: LibraryActionInput): Promise<LibraryDone | null> {
  if (state.busy[key]) return null;
  set({ busy: { ...state.busy, [key]: input.action } });
  try {
    return await deps.action(input);
  } finally {
    const { [key]: _, ...busy } = state.busy;
    set({ busy });
    scheduleRefresh();
  }
}

async function guarded(key: string, input: LibraryActionInput): Promise<LibraryDone | null> {
  try {
    return await runLibraryAction(key, input);
  } catch (err) {
    showError(errorText(err, "El servidor rechazó la acción."));
    return null;
  }
}

function warn(done: LibraryDone) {
  if (done.warnings.length) {
    pushToast({ message: done.warnings[0]!, hint: done.warnings.length > 1 ? `y ${done.warnings.length - 1} avisos más` : undefined, tone: "info", actions: [], duration: 8000, group: "library-warnings" });
  }
}

export const publishLibrary = async (): Promise<boolean> => !!(await guarded(SELF_KEY, { action: "publish" }));
export const unpublishLibrary = async (): Promise<boolean> => !!(await guarded(SELF_KEY, { action: "unpublish" }));

/** «Actualizar»: un lote; toast ««X» actualizada · N componentes» con «Deshacer». */
export async function updateLibrary(id: string, name: string): Promise<void> {
  const done = await guarded(id, { action: "update", library: id });
  if (!done) return;
  pushToast({
    message: updatedToast(name, Math.max(done.updated.length, 0)),
    tone: "info",
    duration: 6000,
    group: "library-update",
    actions: [{ label: "Deshacer", keyshortcuts: "Meta+Z", run: () => deps.undo() }],
  });
  warn(done);
}

export async function reconnectLibrary(id: string, to: string): Promise<void> {
  const done = await guarded(id, { action: "reconnect", library: id, to });
  if (done) warn(done);
}

export async function removeLibrary(id: string): Promise<void> {
  const done = await guarded(id, { action: "remove", library: id });
  if (done) warn(done);
}

/** Espera (≤ 5 s) a que el documento abierto cumpla `pick`. */
function waitForDoc<T>(pick: (doc: JavDocument) => T | null, ms = COPY_WAIT_MS): Promise<T | null> {
  const now = useEditor.getState().doc;
  const hit = now ? pick(now) : null;
  if (hit !== null) return Promise.resolve(hit);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: T | null) => {
      if (done) return;
      done = true;
      unsub();
      deps.clearTimer(t);
      resolve(v);
    };
    const unsub = useEditor.subscribe((s) => {
      const v = s.doc ? pick(s.doc) : null;
      if (v !== null) finish(v);
    });
    const t = deps.setTimer(() => finish(null), ms);
  });
}

export interface UseUnitInput {
  /** Id de la librería (`lib-…`) y documento donde está. */
  libraryId: string;
  docId: string;
  libraryName: string;
  unit: Pick<LibraryUnit, "id" | "name">;
}

/**
 * «Insertar» (Experiencia 2): lote «Usar…» y, cuando la copia está en el documento, `insert(nodo)` (la sección
 * inserta la instancia en el centro de la vista). Con variables que chocan y sin política guardada, el servidor
 * rechaza con `conflicts`: se pregunta con el diálogo de pegar y se repite con la elección. Cancelar no hace nada.
 */
export async function insertFromLibrary(input: UseUnitInput, insert: (copyId: string) => void): Promise<void> {
  const base: LibraryActionInput = { action: "use", library: input.docId, components: [input.unit.id] };
  let done: LibraryDone | null;
  try {
    done = await runLibraryAction(input.libraryId, base);
  } catch (err) {
    if (!(err instanceof LibraryRequestError) || !err.conflicts.length) {
      showError(errorText(err, "El servidor rechazó la acción."));
      return;
    }
    // Con solo nombres, «Aquí» sale del documento abierto.
    const vars = useEditor.getState().doc?.variables ?? {};
    const conflicts = err.conflicts.map((c) => (c.here || !Object.hasOwn(vars, c.name) ? c : { ...c, here: vars[c.name] }));
    const mode = await deps.ask({ source: input.libraryName, conflicts });
    if (!mode) return;
    done = await guarded(input.libraryId, { ...base, variables: mode });
  }
  if (!done) return;
  pushToast({ message: usingToast(input.unit.name, input.libraryName), tone: "info", duration: 4000, group: "library-use", actions: [] });
  warn(done);
  const added = done.added.find((a) => a.original === input.unit.id)?.id;
  const copy = await waitForDoc((doc) => {
    if (added && locate(doc, added)) return added;
    return copyIdOf(doc, input.libraryId, input.unit.id);
  });
  if (copy) insert(copy);
}

/** Id de la copia local de una unidad (raíz de la página del vínculo con ese `libraryRef.id`). */
export function copyIdOf(doc: JavDocument, libraryId: string, unitId: string): string | null {
  const link = linkOf(doc, libraryId);
  const page = link ? doc.pages.find((p) => p.id === link.page && p.library === libraryId) : undefined;
  if (!link || !page) return null;
  const root = page.children.find((n) => n.libraryRef?.lib === libraryId && n.libraryRef.id === unitId) ?? page.children.find((n) => n.id === `${link.prefix}${unitId}`);
  return root?.id ?? null;
}

// ── Menú contextual (D12) ─────────────────────────────────────────────────────────────────────────────

/** Vínculo del que viene el componente principal de la instancia `nodeId`, o null. */
export function libraryOfNode(doc: JavDocument, nodeId: string): LibraryLink | null {
  const node = locate(doc, nodeId)?.node;
  if (node?.type !== "instance" || !node.ref) return null;
  const page = libraryPageOf(doc, node.ref);
  return page?.library ? linkOf(doc, page.library) : null;
}

/** Estado conocido de un vínculo (null si aún no hay respuesta). */
export function knownLinkState(libraryId: string): LinkStatus | null {
  return state.reply?.links.find((l) => l.id === libraryId) ?? null;
}

/** Estados en los que se puede abrir el origen. */
export const OPENABLE: readonly LinkState[] = ["ok", "outdated", "moved"];

/** «Abrir librería de origen»: pide el estado fresco y abre su documento si se encuentra. */
export async function openLibrarySource(nodeId: string): Promise<void> {
  const doc = useEditor.getState().doc;
  const link = doc ? libraryOfNode(doc, nodeId) : null;
  if (!link) return;
  let status: LinkStatus | null = knownLinkState(link.id);
  try {
    const reply = await deps.list();
    if (useEditor.getState().docId === state.docId) set({ reply, phase: "ready" });
    status = reply.links.find((l) => l.id === link.id) ?? status;
  } catch (err) {
    // Sin respuesta: se usa lo último conocido; sin estado verificado no se abre `link.docId` a ciegas.
    if (!status) {
      showError(errorText(err, "No se pudo comprobar la librería de origen."));
      return;
    }
  }
  if (status && !OPENABLE.includes(status.state)) {
    showError(status.state === "missing" ? `No se encuentra «${clipLabel(link.name)}»` : status.state === "unpublished" ? `«${clipLabel(link.name)}» dejó de compartirse` : status.state === "ambiguous" ? "Hay 2 documentos con esta librería: elige cuál" : "Faltan sus componentes");
    return;
  }
  deps.open(status?.docId || link.docId);
}

export function openLibrarySourceOfSelection(): void {
  const sel = useEditor.getState().selection;
  if (sel.length === 1) void openLibrarySource(sel[0]!);
}
