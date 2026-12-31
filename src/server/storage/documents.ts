import { UNREADABLE_REASONS, type UnreadableCause } from "../../core/model/damagedProject.ts";
import { DOCUMENT_FILE_ID_RE, isDocumentId } from "../../core/model/documentName.ts";
import type { DocumentSaveStatus } from "../../core/editorProtocol.ts";
import { SYSTEM_SIGNATURE } from "../../core/agents/signature.ts";
import { readCapped } from "./regularFile.ts";
import { homeFacts, homeMetadata, type HomeFacts } from "./homeMetadata.ts";
import { MAX_HOME_PROJECTS, type HomeTargets } from "./homeSearch.ts";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { lstat, mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { slugify } from "../../core/model/id.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { VERSION_SNAPSHOT_MAX_BYTES, VERSION_SNAPSHOT_TOO_LARGE, type VersionSnapshot } from "../../core/model/versionCompare.ts";
import { copyName, documentNameProblem } from "../../core/model/documentName.ts";
import { nextPageName, pageById } from "../../core/model/pages.ts";
import { collectIds } from "../../core/model/tree.ts";
import { stripWebFrames } from "../../core/model/webFrame.ts";
import { jsonDepthExceeds, MAX_IMPORT_JSON_DEPTH } from "../../core/model/docImport.ts";
import { repairDocument, validateDocument } from "../../core/model/schema.ts";
import { applyVariablesPatch, type ThemeAxisInput } from "../../core/model/themes.ts";
import { KITS, kitById, kitDocument } from "../../core/library/kits.ts";
import { LibraryError } from "../../core/library/shared.ts";
import { blankDocument, starterDocument } from "../../core/library/starter.ts";
import type { JavDocument, Variable } from "../../core/model/types.ts";
import {
  DEFAULT_VERSION_LIMITS,
  HISTORY_MAX_BYTES,
  HISTORY_STEP_LIMIT,
  HistoryError,
  MAX_HISTORY_WARNINGS,
  VERSION_ERRORS,
  autoVersionName,
  planVersionAdd,
  versionNameProblem,
  type HistoryView,
  type HistoryWarningKind,
  type VersionInfo,
  type VersionLimits,
} from "../../core/model/history.ts";
import { HistoryFiles, publishNewDocument, sha256, statSig, type FileIdentity, type Observed, type SnapshotSource } from "./historyFiles.ts";
import { COMPILE_FROM_CHARS, ensureCompiledNodeSchema } from "./compiledSchemas.ts";
import { docText, DocumentSerializer, type DocumentSerializerOptions } from "./docSerializer.ts";
import type { HistoryEntryRecord, HistoryIndex, VersionRecord, WarningRecord } from "./historyIndex.ts";

/** Revisa un paso de deshacer/rehacer (`current` → `target`) antes de aplicarlo; lanza para rechazarlo. */
export type HistoryAccept = (current: JavDocument, target: JavDocument) => void;

export interface Activity {
  id: number;
  at: string;
  agent: string;
  summary: string;
  nodeIds: string[];
  docId: string;
  pageId?: string;
}

export interface CommitInfo {
  agent: string;
  summary: string;
  nodeIds: string[];
  pageId?: string;
  /** Pasos seguidos de un mismo gesto de la persona: comparten un Deshacer. */
  gesture?: string;
}

/**
 * Evento `"committed"` (spec 022 · D7): cada cambio del documento con quién lo firmó y el antes/después.
 * Se emite en `commit`, `commitIf` y en deshacer/rehacer (`travel`), después de `"change"`. `prev`/`next`
 * son las instantáneas inmutables del historial: quien escucha no debe mutarlas.
 */
export interface CommittedEvent {
  docId: string;
  prev: JavDocument;
  next: JavDocument;
  /** Firma del cambio (`Nova · Diseñador`, `Tú`…). */
  agent: string;
  summary: string;
  /** `commit` (incluye `commitIf` y `setVariables`) o un viaje por el historial. */
  via: "commit" | "undo" | "redo";
}

export const COMMITTED_EVENT = "committed";

export interface DocInfo {
  id: string;
  name: string;
  updatedAt: string;
  /** Spec 032 · solo si el documento está publicado como librería (ya validado por el esquema). */
  library?: { id: string; name: string };
}

/** Spec 032 · `fileInfo`: lo que dice `lstat` del archivo (sin seguir enlaces). */
export interface DocFileInfo {
  /** Archivo regular de verdad: un enlace simbólico, una carpeta o un FIFO dan `false`. */
  regular: boolean;
  size: number;
}

const libraryInfoOf = (doc: JavDocument): Pick<DocInfo, "library"> =>
  doc.library ? { library: { id: doc.library.id, name: doc.library.name } } : {};

const HISTORY_LIMIT = HISTORY_STEP_LIMIT;
const READ_CACHE_LIMIT = 8;
/** Spec 032 · S2: `list()` no lee un `.jav` mayor que esto (mismo tope que `MAX_LIBRARY_FILE_BYTES`). */
export const MAX_DOCUMENT_FILE_BYTES = 50 * 1024 * 1024;
/** Mismo alfabeto que los ids de nodo (las páginas comparten espacio de ids con ellos). */
const PAGE_ID_RE = /^[\w-]{1,128}$/;
/** Entradas de página activa que se recuerdan en `.jav-state.json`. */
const MAX_STATE_PAGES = 200;

interface SavedState {
  active: string | null;
  pages: Map<string, string>;
}

/** Opciones de composición (solo `main.ts` y pruebas); por defecto, el comportamiento de siempre. */
export interface DocStoreOptions {
  /**
   * Carpeta que contiene `.jav-history/` (por defecto, la de documentos). La sesión del IDE la saca de su carpeta
   * temporal a una privada y duradera por documento del usuario, así versiones y deshacer sobreviven al cerrar.
   */
  historyParent?: string;
  /**
   * El `.jav` de la carpeta es una copia que el host escribe en cada arranque y su contenido manda (sesión IDE):
   * abrir nunca lo sustituye por `head`. Un índice pendiente con el archivo = `prevHead` es un cambio externo (no un
   * corte) y un archivo dañado no se abre (no se recupera en silencio la última versión buena).
   */
  hostCopy?: boolean;
  /** Traza de guardados (diagnóstico de la sesión IDE): huellas cortas y tamaños de pila, nunca contenido ni rutas. */
  trace?: (line: string) => void;
  /** Fase 5 · cuándo se serializa en un hilo aparte (pruebas: `{ workerFrom: 0 }` siempre, `Infinity` nunca). */
  serializer?: DocumentSerializerOptions;
}

/**
 * Sprint 7 · un paso de deshacer/rehacer. En memoria lleva el documento (instantánea inmutable, con estructura
 * compartida); tras un reinicio solo la huella de su instantánea en disco, y el documento se carga al necesitarlo
 * (precarga asíncrona del próximo paso; lectura síncrona si aún no llegó, para que deshacer siga siendo síncrono).
 * `summary`/`agent`/`at` son los del commit que salió de este estado.
 */
interface HistoryEntry {
  doc?: JavDocument;
  hash?: string;
  bytes?: number;
  agent: string;
  summary: string;
  at: string;
  loading?: Promise<void>;
  /** No cupo en el tope de bytes: solo vive en esta sesión. */
  memoryOnly?: boolean;
}

/** Lo que hay en disco del historial de un documento (lo último escrito o leído). */
interface PersistedHistory {
  /** Huella del texto que hay ahora en `<id>.jav` (`null` si no se sabe). */
  head: HistoryIndex["head"] | null;
  versions: VersionRecord[];
  warnings: WarningRecord[];
  /** Instantáneas presentes: huella → bytes comprimidos. */
  snaps: Map<string, number>;
  /** Huella y firma (`lstat`) de lo que hay en `<id>.jav` según lo último que leímos o escribimos. */
  file: FileIdentity | null;
}

/** Historial ya preparado (instantáneas + índice) a falta de publicar el `.jav` y cerrar la transacción. */
interface PreparedHistory {
  p: PersistedHistory;
  index: HistoryIndex;
  snaps: Map<string, number>;
  /** Identidad del `.jav` que se espera sustituir (`null`: documento nuevo o archivo desconocido). */
  expected: FileIdentity | null;
  /** El `.jav` tiene que cambiar (si no, el índice ya se escribió cerrado). */
  publishing: boolean;
}

interface HistoryDraft {
  versions: VersionRecord[];
  warnings: WarningRecord[];
}

/** Cambio de versiones/avisos que se aplica en la misma escritura que el estado actual (`head` = su instantánea). */
type HistoryMutation = (draft: HistoryDraft, head: { hash: string; bytes: number }) => void;

export { docText };
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const randomId = (prefix: string) => prefix + [...randomBytes(12)].map((b) => ALPHABET[b % 36]).join("");
const EXTERNAL_VERSION_NAME = "Cambio externo sin guardar en Jav";
const EXTERNAL_SUMMARY = "Cambio externo al archivo";

export class DocumentManagementConflict extends Error {
  constructor(readonly kind: "changed" | "pending") {
    super(kind);
  }
}

interface TrashDocumentFile {
  expectedName: string;
  move: (id: string, signature: string) => Promise<void>;
}

export interface HomeSystemCreation {
  id: string;
  libraryId: string;
  signature: string;
  hash: string;
  revision: string;
}

/** Causa de un proyecto ilegible (#24): catálogo cerrado, sin rutas ni contenido del archivo. */
const UNREADABLE = Symbol("unreadable");
function unreadableCauseOf(error: unknown): UnreadableCause {
  const cause = error instanceof Error ? (error as Error & { [UNREADABLE]?: unknown })[UNREADABLE] : undefined;
  return cause === "json" || cause === "schema" ? cause : "read";
}

export class DocStore extends EventEmitter {
  private docs = new Map<string, JavDocument>();
  private loading = new Map<string, Promise<JavDocument>>();
  private metadata = new Map<string, { signature: string; info: DocInfo; links: string[]; home: HomeFacts; search?: HomeTargets }>();
  private liveHomeFacts = new WeakMap<JavDocument, ReturnType<typeof homeMetadata>>();
  private readingMetadata = new Map<string, Promise<JavDocument | null>>();
  private allocatedIds = new Set<string>();
  /** Bloquea vínculos nuevos mientras se deshace la importación y descarta planes tardíos tras borrarla. */
  private undoneLibraries = new Set<string>();
  private undoStack = new Map<string, HistoryEntry[]>();
  /** Gesto de la persona que aún puede sumar lotes a su paso de Deshacer, y el documento que dejó. */
  private readonly openGesture = new Map<string, { gesture: string; agent: string; head: JavDocument }>();
  private redoStack = new Map<string, HistoryEntry[]>();
  /** Sprint 7 · archivos del historial (`.jav-history/`). */
  private history: HistoryFiles;
  private persisted = new Map<string, PersistedHistory>();
  /** Documentos nuevos (crear, importar, duplicar): su primera escritura empieza un historial vacío. */
  private freshHistory = new Set<string>();
  /** Huella de la instantánea en disco de un documento ya visto (evita volver a serializarlo). */
  private knownHash = new WeakMap<JavDocument, string>();
  /** Contador por documento que sube con cada cambio del estado actual: marca de `headRevision`. */
  private revisions = new Map<string, number>();
  private readonly epoch = randomBytes(4).toString("hex");
  /** Topes del historial y de las versiones (configurables en pruebas). */
  historyMaxBytes = HISTORY_MAX_BYTES;
  versionLimits: VersionLimits = { ...DEFAULT_VERSION_LIMITS };
  private saveTimers = new Map<string, { idle: NodeJS.Timeout; deadline: NodeJS.Timeout }>();
  private writes = new Map<string, Promise<void>>();
  private dirty = new Set<string>();
  private failedSaves = new Set<string>();
  private activitySeq = 0;
  /** Página activa por documento (docId → pageId). El orden es de uso: la última tocada va al final. */
  private pages = new Map<string, string>();
  private stateWrite: Promise<void> = Promise.resolve();
  /**
   * Documentos que se están borrando: `get`, deshacer y guardar los rechazan para que nada los vuelva a cargar
   * ni a escribir (un reloj de guardado pendiente no lo resucita).
   */
  private removing = new Set<string>();
  /** Borrados en curso: `flush` espera a que cada uno decida antes de guardar (si falla, lo pendiente se guarda). */
  private removals = new Map<string, Promise<void>>();
  /**
   * Generación por id: sube al borrar con éxito. Una lectura (`readRegular`, `list`) que empezó antes y termina
   * después lo nota y no devuelve ni vuelve a guardar en caché el documento borrado (`removing` se limpia tras `unlink`).
   */
  private generations = new Map<string, number>();
  /** Tope de `list()` antes de leer un archivo (configurable en pruebas). */
  maxFileBytes = MAX_DOCUMENT_FILE_BYTES;
  active = "";
  selection: string[] = [];
  /** Último activo que no se pudo abrir y se sustituyó por otro proyecto sano (issue #24); se avisa al editor. */
  unavailable: { id: string; message: string; cause: UnreadableCause } | null = null;
  /** Proyecto dañado que se abrió con la última versión buena del historial en esta sesión (aviso para el editor). */
  recovered: { id: string; name: string } | null = null;
  activity: Activity[] = [];

  private readonly hostCopy: boolean;
  private readonly trace: ((line: string) => void) | null;
  /** Fase 5 · serializa los guardados (en un hilo aparte a partir de cierto tamaño). */
  private readonly serializer: DocumentSerializer;
  /** Bytes del último `.jav` serializado por documento: decide si compensa el hilo. */
  private savedBytes = new Map<string, number>();

  constructor(
    public dir: string,
    options: DocStoreOptions = {},
  ) {
    super();
    this.history = new HistoryFiles(options.historyParent ?? dir, () => this.maxFileBytes);
    this.hostCopy = options.hostCopy === true;
    this.trace = options.trace ?? null;
    this.serializer = new DocumentSerializer(options.serializer);
  }

  async init() {
    await mkdir(this.dir, { recursive: true });
    let ids = await this.fileIds();
    // Historial de documentos que ya no existen (un borrado cortado): fuera, para que un id reutilizado no lo herede.
    await this.history.sweep(new Set(ids)).catch((err) => console.error("[jav] no se pudo limpiar el historial:", err));
    if (ids.length === 0) {
      this.freshHistory.add("jav-starter");
      await this.write("jav-starter", starterDocument());
      ids = ["jav-starter"];
    }
    const saved = await this.readState();
    this.pages = saved.pages;
    this.active = saved.active && ids.includes(saved.active) ? saved.active : ids.includes("jav-starter") ? "jav-starter" : ids[0];
    // Cargado para que `activePage()` responda ya; abrir no reescribe el archivo (un v1 sigue siendo v1 en disco).
    await this.get(this.active).catch(() => {});
  }

  /**
   * El documento activo y la página activa de cada documento se guardan aparte para que un reinicio
   * del servidor no vuelva a los de por defecto.
   */
  private get stateFile() {
    return join(this.dir, ".jav-state.json");
  }

  private async readState(): Promise<SavedState> {
    const pages = new Map<string, string>();
    try {
      const raw = JSON.parse(await readFile(this.stateFile, "utf8")) as { active?: unknown; pages?: unknown };
      const active = typeof raw.active === "string" && DOCUMENT_FILE_ID_RE.test(raw.active) ? raw.active : null;
      if (raw.pages && typeof raw.pages === "object" && !Array.isArray(raw.pages)) {
        for (const [docId, pageId] of Object.entries(raw.pages as Record<string, unknown>)) {
          if (DOCUMENT_FILE_ID_RE.test(docId) && typeof pageId === "string" && PAGE_ID_RE.test(pageId)) pages.set(docId, pageId);
        }
        while (pages.size > MAX_STATE_PAGES) pages.delete(pages.keys().next().value!);
      }
      return { active, pages };
    } catch {
      return { active: null, pages };
    }
  }

  private saveState() {
    const body = JSON.stringify({ active: this.active, pages: Object.fromEntries(this.pages) }) + "\n";
    this.stateWrite = this.stateWrite.then(() => writeFile(this.stateFile, body)).catch(() => {});
  }

  /** Página activa del documento: la guardada si existe en él; si no, la primera. "" si el documento no está cargado y no hay nada guardado. */
  activePage(docId = this.active, preferred?: string): string {
    const saved = this.pages.get(docId);
    const doc = this.docs.get(docId);
    if (!doc) return saved ?? "";
    if (preferred && pageById(doc, preferred)) return preferred;
    if (saved && pageById(doc, saved)) return saved;
    return doc.pages[0]?.id ?? "";
  }

  /** Cambia la página activa de un documento. Lanza si la página no existe. Emite `"page"` (docId, pageId). */
  async setActivePage(docId: string, pageId: string) {
    const doc = await this.get(docId);
    const page = typeof pageId === "string" && PAGE_ID_RE.test(pageId) ? pageById(doc, pageId) : undefined;
    if (!page) throw new Error(`página "${String(pageId)}" no existe; usa el id o el nombre que da jav_get_state`);
    this.rememberPage(docId, page.id);
    this.emit("page", docId, page.id);
  }

  private rememberPage(docId: string, pageId: string) {
    this.pages.delete(docId);
    this.pages.set(docId, pageId);
    while (this.pages.size > MAX_STATE_PAGES) this.pages.delete(this.pages.keys().next().value!);
    this.saveState();
  }

  private async fileIds(): Promise<string[]> {
    const files = await readdir(this.dir);
    return files.filter((f) => f.endsWith(".jav")).map((f) => f.slice(0, -4)).sort();
  }

  private path(id: string) {
    if (!DOCUMENT_FILE_ID_RE.test(id)) throw new Error(`id de documento inválido: "${id}"`);
    return join(this.dir, `${id}.jav`);
  }

  // Solo el listado visual del editor proporciona pistas. Una apertura, librería o RPC valida su propio origen.
  async list(editorHint?: (id: string, signature: string) => DocInfo | undefined): Promise<DocInfo[]> {
    const out: DocInfo[] = [];
    const ids = await this.fileIds();
    const present = new Set(ids);
    for (const id of this.metadata.keys()) if (!present.has(id)) this.metadata.delete(id);
    for (const id of ids) {
      const cached = this.docs.get(id);
      if (cached) {
        out.push({ id, name: cached.name, updatedAt: cached.meta?.updatedAt ?? "", ...libraryInfoOf(cached) });
        continue;
      }
      try {
        // Sin seguir enlaces y con tope antes de leer: un enlace o un archivo enorme no se lista.
        const info = await lstat(this.path(id));
        if (!info.isFile() || info.size > this.maxFileBytes) {
          this.metadata.delete(id);
          continue;
        }
        const signature = statSig(info);
        const known = this.metadata.get(id);
        if (known?.signature === signature) {
          if (out.length >= MAX_HOME_PROJECTS) delete known.search;
          out.push(copyInfo(known.info));
          continue;
        }
        const hint = editorHint?.(id, signature);
        if (hint) { out.push(hint); continue; }
        // Validate external files as before, but do not retain their nodes/images just to list them.
        const generation = this.generationOf(id);
        const doc = await this.metadataDocument(id, signature, false);
        if (!doc) throw new Error("Proyecto ilegible.");
        if (this.isStale(id, generation)) continue;
        const entry: DocInfo = { id, name: doc.name, updatedAt: doc.meta?.updatedAt ?? "", ...libraryInfoOf(doc) };
        const metadata = out.length < MAX_HOME_PROJECTS ? this.projectMetadata(doc) : { facts: homeFacts(doc), search: undefined };
        this.metadata.set(id, { signature, info: entry, links: doc.libraries?.map(link => link.id) ?? [], home: metadata.facts, search: metadata.search });
        out.push(copyInfo(entry));
      } catch {
        this.metadata.delete(id);
        // Invalid/deleted documents are omitted, as in the original listing, salvo que el historial tenga la última
        // versión buena (al abrirlo se recupera, con aviso).
        const recoverable = await this.recoverableInfo(id).catch(() => null);
        if (recoverable && !this.removing.has(id)) out.push(recoverable);
      }
    }
    return out;
  }

  /** Reutiliza solo la misma versión. Una edición pendiente nunca se indexa como si ya estuviese en disco. */
  cachedHomeFacts(id: string, signature: string): { facts: HomeFacts; search?: HomeTargets; pending: boolean; name?: string } | undefined {
    const loaded = this.docs.get(id);
    const pending = this.dirty.has(id) || this.writes.has(id);
    if (loaded && (pending || this.persisted.get(id)?.file?.sig === signature)) {
      return { ...this.projectMetadata(loaded), pending, name: loaded.library ? undefined : loaded.name };
    }
    const entry = this.metadata.get(id);
    if (entry?.signature === signature) return { facts: entry.home, search: entry.search, pending: false, name: entry.info.library ? undefined : entry.info.name };
  }

  private projectMetadata(doc: JavDocument) {
    let data = this.liveHomeFacts.get(doc);
    if (!data) { data = homeMetadata(doc); this.liveHomeFacts.set(doc, data); }
    return data;
  }

  /** Para completar el índice en segundo plano, sin activar, reparar en disco ni recuperar historial. */
  async readHomeFacts(id: string, signature: string) {
    const doc = await this.metadataDocument(id, signature, true);
    return doc && { ...this.projectMetadata(doc), name: !doc.library && !documentNameProblem(doc.name) ? doc.name : undefined };
  }

  /**
   * Spec 032 · S2: `lstat` del archivo del documento, sin seguir enlaces simbólicos. `null` si no existe.
   * El id pasa por `DOCUMENT_FILE_ID_RE` (`path`) antes de construir la ruta: un id con `../` o `/` lanza.
   */
  async fileInfo(id: string): Promise<DocFileInfo | null> {
    const file = this.path(id);
    try {
      const info = await lstat(file);
      return { regular: info.isFile(), size: info.size };
    } catch {
      return null;
    }
  }

  /**
   * ¿Consta que el archivo ya no está? `fileInfo` responde `null` ante cualquier fallo de lectura; aquí solo vale
   * «no existe», para que un permiso o un disco que falla no pase por borrado. El documento activo o con cambios por
   * guardar tampoco cuenta: su próximo guardado vuelve a escribir el archivo.
   */
  async isGone(id: string): Promise<boolean> {
    const file = this.path(id);
    const alive = () => id === this.active || this.dirty.has(id) || this.writes.has(id) || this.removing.has(id);
    if (alive()) return false;
    try {
      await lstat(file);
      return false;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ENOENT" && !alive();
    }
  }

  /**
   * Spec 032 · S2: documento para leerlo como librería u origen de una copia. Solo si su archivo es regular
   * (`lstat`) y pesa ≤ `maxBytes` **antes** de leerlo; si no, `null`. El que ya está en memoria se devuelve tal
   * cual (es la versión buena, con cambios sin guardar). Si no, se abre con `O_NOFOLLOW` (un enlace colado
   * entre el `lstat` y la lectura falla) y se vuelve a comprobar el tamaño con `fstat`; no se queda en la
   * caché salvo con `retain` (listar muchas librerías no echa a los documentos abiertos).
   */
  async readRegular(id: string, maxBytes: number, retain = false): Promise<JavDocument | null> {
    const generation = this.generationOf(id);
    const info = await this.fileInfo(id);
    if (!info?.regular || info.size > maxBytes) return null;
    if (this.docs.has(id) || this.loading.has(id)) return this.get(id);
    const raw = await this.readRegularText(id, maxBytes);
    // Borrado (o borrándose) mientras se leía: ni se devuelve ni se retiene (no lo resucita una mutación posterior).
    if (raw === null || this.isStale(id, generation)) return null;
    // Otro `get` pudo cargarlo mientras tanto: manda el de memoria. Retener = abrirlo de verdad con su historial
    // (nunca un documento en memoria sin sus pasos guardados); la lectura de arriba no cuenta como carga, así que un
    // borrado no la espera.
    if (this.docs.has(id) || retain) {
      const doc = await this.get(id).catch(() => null);
      return doc && !this.isStale(id, generation) ? doc : null;
    }
    return this.parseDocument(id, raw);
  }

  /** Lectura local con la validación y reparación del listado, sin abrir ni guardar el origen. */
  async readHomeSystemSource(id: string): Promise<JavDocument | null> {
    const generation = this.generationOf(id);
    const signature = await this.fileSig(id);
    if (!signature || this.isStale(id, generation)) return null;
    const current = this.docs.get(id);
    if (current && (this.dirty.has(id) || this.writes.has(id) || this.persisted.get(id)?.file?.sig === signature)) return current;
    const raw = await this.readRegularText(id, this.maxFileBytes);
    if (raw === null || signature !== await this.fileSig(id) || this.isStale(id, generation)) return null;
    const loaded = this.docs.get(id);
    if (loaded && (this.dirty.has(id) || this.writes.has(id))) return loaded;
    if (jsonDepthExceeds(raw, MAX_IMPORT_JSON_DEPTH)) throw new LibraryError("El documento está anidado demasiado hondo.");
    try { return this.parseDocument(id, raw, true); }
    catch { throw new LibraryError("No se pudo validar el proyecto de origen."); }
  }

  private generationOf(id: string): number {
    return this.generations.get(id) ?? 0;
  }

  /** ¿Se está borrando `id`, o se borró desde que se leyó `generation`? */
  private isStale(id: string, generation: number): boolean {
    return this.removing.has(id) || this.generationOf(id) !== generation;
  }

  async get(id = this.active): Promise<JavDocument> {
    if (this.removing.has(id)) throw new Error(`el documento "${id}" se está borrando`);
    const cached = this.docs.get(id);
    if (cached) {
      this.docs.delete(id);
      this.docs.set(id, cached);
      return cached;
    }
    const pending = this.loading.get(id);
    if (pending) return pending;
    const generation = this.generationOf(id);
    const load = this.loadDocument(id).then(({ doc, dirty }) => {
      if (this.isStale(id, generation)) throw new Error(`el documento "${id}" se está borrando`);
      this.docs.set(id, doc);
      this.bumpRevision(id);
      this.trace?.(`[jav] abrir ${id} ${this.headRevision(id)} deshacer ${this.undoStack.get(id)?.length ?? 0} rehacer ${this.redoStack.get(id)?.length ?? 0}${dirty ? " (por guardar)" : ""}`);
      if (dirty) this.scheduleSave(id);
      this.prefetch(id);
      this.evictReadCache();
      return doc;
    });
    this.loading.set(id, load);
    try { return await load; }
    finally { if (this.loading.get(id) === load) this.loading.delete(id); }
  }

  /** Only clean, read-only documents are evictable. Undo/redo and pending saves stay intact. */
  private evictReadCache() {
    const evictable = [...this.docs.keys()].filter((id) => id !== this.active && !this.dirty.has(id) && !this.writes.has(id) &&
      !this.undoStack.get(id)?.length && !this.redoStack.get(id)?.length);
    while (evictable.length > READ_CACHE_LIMIT) this.docs.delete(evictable.shift()!);
  }

  /** Lee el mismo descriptor que se valida, con tope incluso si el archivo crece durante la lectura. */
  private async readRegularText(id: string, maxBytes: number): Promise<string | null> {
    try {
      const info = await this.fileInfo(id);
      if (!info?.regular || info.size > maxBytes) return null;
      return (await readCapped(this.path(id), maxBytes))?.toString("utf8") ?? null;
    } catch {
      return null;
    }
  }

  private metadataDocument(id: string, signature: string, quiet: boolean) {
    const key = id + ":" + signature;
    const pending = this.readingMetadata.get(key);
    if (pending) return pending;
    const read = (async () => {
      const raw = await this.readRegularText(id, this.maxFileBytes);
      if (raw === null) throw new Error("Proyecto no disponible.");
      if (statSig(await lstat(this.path(id))) !== signature) throw new Error("El proyecto cambió durante la lectura.");
      try { return this.parseDocument(id, raw, quiet); }
      catch { return null; }
    })().finally(() => this.readingMetadata.delete(key));
    this.readingMetadata.set(key, read);
    return read;
  }

  /** JSON → documento validado (reparando valores inválidos, con aviso en la actividad). Lanza si no se puede abrir. */
  private parseDocument(id: string, raw: string, quiet = false): JavDocument {
    let doc: JavDocument;
    let cause: UnreadableCause = "schema";
    try {
      // Un .jav puede venir de fuera (descargado, compartido): pasa por las mismas reglas que las ops.
      // Si trae valores inválidos se descartan esos valores (con aviso) en vez de impedir abrirlo.
      let parsed: JavDocument;
      try { parsed = JSON.parse(raw) as JavDocument; }
      catch (err) { cause = "json"; throw err; }
      if (raw.length >= COMPILE_FROM_CHARS) ensureCompiledNodeSchema();
      let dropped: string[] = [];
      try {
        doc = validateDocument(parsed, `${id}.jav`);
      } catch {
        dropped = repairDocument(parsed);
        doc = validateDocument(parsed, `${id}.jav`);
      }
      if (dropped.length && !quiet) {
        this.log({
          agent: SYSTEM_SIGNATURE,
          summary: `Se descartaron ${dropped.length} valores no válidos al abrir: ${dropped.slice(0, 5).join(", ")}${dropped.length > 5 ? "…" : ""}`,
          nodeIds: [],
          docId: id,
        });
      }
    } catch (err) {
      // #24: el mensaje del analizador puede citar el archivo; solo sale la causa del catálogo y, para JSON, la posición.
      // `cause` cambia dentro del try; TypeScript no sigue esa asignación hasta aquí.
      const reason = cause as UnreadableCause;
      const position = reason === "json" && err instanceof Error ? /\bposition (\d+)/.exec(err.message)?.[1] : undefined;
      throw Object.assign(new Error(`No se puede abrir el proyecto «${id}»: ${UNREADABLE_REASONS[reason]}${position ? ` (posición ${position})` : ""}.`), { [UNREADABLE]: reason });
    }
    doc.variables ??= {};
    // Tamaño aproximado del primer guardado (decide si compensa serializar en el hilo aparte).
    if (!this.savedBytes.has(id)) this.savedBytes.set(id, raw.length);
    return doc;
  }

  /**
   * Importa un .jav de fuera (doble clic, Archivo › Abrir): lo valida (reparando valores inválidos)
   * y lo guarda como documento nuevo, sin pisar ninguno existente. Devuelve el id.
   */
  async importDocument(raw: string, fallbackName: string, options: { dropWeb?: boolean } = {}): Promise<{ id: string; dropped: string[] }> {
    if (raw.length > MAX_DOCUMENT_FILE_BYTES) throw new Error(`el archivo es demasiado grande (máx. ${MAX_DOCUMENT_FILE_BYTES / (1024 * 1024)} MB)`);
    let parsed: JavDocument;
    try {
      parsed = JSON.parse(raw) as JavDocument;
    } catch {
      throw new Error("el archivo no es un documento Jav (JSON inválido)");
    }
    let dropped: string[] = [];
    try {
      validateDocument(parsed, fallbackName);
    } catch {
      dropped = repairDocument(parsed);
      validateDocument(parsed, fallbackName);
    }
    // C12: fuera del editor, un `.jav` no trae direcciones de frames web (las pone solo la persona).
    if (options.dropWeb) dropped.push(...stripWebFrames(parsed));
    const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim().slice(0, 120) : fallbackName;
    parsed.name = name;
    // Spec 032 · S5: un .jav importado nunca entra como librería (su id podría suplantar a otra de la carpeta).
    // Se publica a mano después, con un id nuevo del servidor.
    delete parsed.library;
    // validateDocument no exige `meta`: un .jav escrito a mano sin él rompería `list()` (lee `meta.updatedAt`).
    const now = new Date().toISOString();
    const meta: Partial<JavDocument["meta"]> = parsed.meta && typeof parsed.meta === "object" ? parsed.meta : {};
    parsed.meta = {
      createdWith: "Jav Design",
      createdAt: typeof meta.createdAt === "string" ? meta.createdAt : now,
      updatedAt: typeof meta.updatedAt === "string" ? meta.updatedAt : now,
    };
    return { id: await this.addNew(name, parsed), dropped };
  }

  /** Id libre a partir del nombre: ni en disco, ni en memoria, ni reservado (ni borrado en esta sesión). Lo reserva. */
  private async allocateId(name: string, withoutHistory = false): Promise<string> {
    const existing = new Set(await this.fileIds());
    const base = slugify(name);
    for (let n = 1; ; n++) {
      const id = n === 1 ? base : `${base}-${n}`;
      if (existing.has(id) || (withoutHistory && await this.history.exists(id))) continue;
      if (this.docs.has(id) || this.allocatedIds.has(id)) continue;
      this.allocatedIds.add(id);
      return id;
    }
  }

  /**
   * Documento nuevo con un id libre para `name`, sin historial anterior. El id se reserva antes de escribir (dos
   * altas a la vez no eligen el mismo); si la escritura falla, la reserva se deshace entera.
   */
  private async addNew(name: string, doc: JavDocument): Promise<string> {
    const id = await this.allocateId(name);
    try {
      this.assertNewLibraryLinks(doc);
      this.freshHistory.add(id);
      this.docs.set(id, doc);
      await this.write(id, doc);
    } catch (err) {
      this.docs.delete(id);
      this.allocatedIds.delete(id);
      this.freshHistory.delete(id);
      throw err;
    }
    return id;
  }

  /**
   * Renombra un documento: un commit (un paso de deshacer, firmado por `agent`) que solo cambia `name` y
   * `meta.updatedAt`. El id (nombre del archivo) y las referencias no cambian. El mismo nombre no hace nada.
   */
  async rename(id: string, rawName: string, agent: string, expectedName?: string): Promise<{ id: string; name: string; changed: boolean }> {
    this.path(id);
    const problem = documentNameProblem(rawName);
    if (problem) throw new Error(problem);
    const name = rawName.trim();
    // `commitIf`: comprobar y sustituir en el mismo tick (un deshacer intercalado no se pierde).
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.get(id);
      if (expectedName !== undefined) {
        const signature = await this.fileSig(id);
        if (this.docs.get(id) !== current) continue;
        if (current.name !== expectedName || !signature || this.persisted.get(id)?.file?.sig !== signature) {
          throw new DocumentManagementConflict("changed");
        }
      }
      if (current.name === name) return { id, name, changed: false };
      const next: JavDocument = { ...current, name, meta: { ...current.meta, updatedAt: new Date().toISOString() } };
      if (await this.commitIf(id, current, next, { agent, summary: `Renombrar documento a «${name}»`, nodeIds: [] })) {
        this.emit("documents");
        return { id, name, changed: true };
      }
    }
    throw new Error("el documento cambió mientras se renombraba; vuelve a intentarlo");
  }

  /**
   * Duplica un documento como uno nuevo e independiente: copia profunda de la versión en memoria (con cambios sin
   * guardar), «Nombre (copia)», fechas nuevas y sin historial. Fuentes, imágenes `attachment:` y vínculos a
   * librerías se conservan (son datos o referencias compartibles); `library` no (spec 032 · S5: la copia no
   * puede suplantar a la librería publicada; se publica a mano con un id nuevo). No escribe en el origen.
   */
  async duplicate(sourceId: string): Promise<{ id: string; name: string }> {
    this.path(sourceId);
    const source = await this.get(sourceId);
    const copy = cloneDocumentData(source);
    copy.name = copyName(source.name);
    delete copy.library;
    const now = new Date().toISOString();
    copy.meta = { ...copy.meta, createdAt: now, updatedAt: now };
    if (Buffer.byteLength(docText(copy)) > this.maxFileBytes) {
      throw new Error("el documento es demasiado grande para duplicarlo");
    }
    const id = await this.addNew(copy.name, copy);
    this.emit("documents");
    return { id, name: copy.name };
  }

  /**
   * Borra el archivo de un documento que no es el activo (quien llama activa otro antes). Solo un archivo regular
   * (`lstat`, sin seguir enlaces) dentro de la carpeta. Espera a cargas y escrituras en curso, cancela el guardado
   * pendiente y limpia cachés, historial y página activa. El id queda reservado en esta sesión: nada nuevo lo
   * reutiliza (puntos de control o clientes que lleguen tarde no acaban en otro documento). No toca adjuntos.
   */
  async remove(id: string, beforeUnlink?: () => void): Promise<void> {
    return this.removeDocument(id, beforeUnlink);
  }

  /** Rechaza cambios pendientes antes de cambiar el documento activo; se vuelve a comprobar al mover el archivo. */
  async assertTrashReady(id: string, expectedName: string): Promise<void> {
    this.assertTrashState(id, expectedName, await this.fileSig(id));
  }

  async trash(id: string, trash: TrashDocumentFile, beforeMove?: () => void): Promise<void> {
    return this.removeDocument(id, beforeMove, trash);
  }

  private assertTrashState(id: string, expectedName: string, signature: string | null): void {
    if (this.dirty.has(id)) throw new DocumentManagementConflict("pending");
    if (!signature || this.persisted.get(id)?.file?.sig !== signature || this.docs.get(id)?.name !== expectedName) {
      throw new DocumentManagementConflict("changed");
    }
  }

  private async removeDocument(id: string, beforeRemoval?: (signature: string) => void, trash?: TrashDocumentFile): Promise<void> {
    const file = this.path(id);
    if (id === this.active) throw new Error("no se puede borrar el documento activo; abre otro antes");
    if (this.removing.has(id)) throw new Error(`el documento "${id}" ya se está borrando`);
    // Reservado antes de la primera espera: dos borrados a la vez no pasan los dos, y `write` ya no acepta guardados
    // nuevos de este id (un flush de cierre en mitad del borrado no lo vuelve a escribir tras `unlink`).
    this.removing.add(id);
    this.cancelSave(id);
    const removal = this.removeFile(id, file, beforeRemoval, trash);
    this.removals.set(id, removal);
    try {
      await removal;
    } finally {
      if (this.removals.get(id) === removal) this.removals.delete(id);
    }
  }

  private async removeFile(id: string, file: string, beforeRemoval?: (signature: string) => void, trash?: TrashDocumentFile): Promise<void> {
    try {
      const info = await this.fileInfo(id);
      if (!info?.regular) throw new Error(`el documento "${id}" no existe`);
      await this.loading.get(id)?.catch(() => {});
      while (this.writes.has(id)) await this.writes.get(id)!.catch(() => {});
      // Otra vez justo antes: un enlace colado entre medias no se sigue (unlink quitaría el enlace, no el destino).
      const again = await lstat(file).catch(() => null);
      if (!again?.isFile()) throw new Error(`el documento "${id}" no existe`);
      if (id === this.active) throw new Error("no se puede borrar el documento activo; abre otro antes");
      if (trash) {
        const signature = statSig(again);
        this.assertTrashState(id, trash.expectedName, signature);
        beforeRemoval?.(signature);
        await trash.move(id, `${again.dev}:${signature}`);
      } else {
        beforeRemoval?.(statSig(again));
        await unlink(file);
      }
      // Solo tras la confirmación. Un archivo restaurado con el mismo id no debe heredar versiones ajenas.
      await this.history.removeAll(id).catch((err) => console.error(`[jav] no se pudo borrar el historial de ${id}:`, err));
    } catch (err) {
      this.removing.delete(id);
      // Sin borrar: lo que quedó sin guardar vuelve a su reloj.
      if (this.dirty.has(id) && this.docs.has(id)) this.scheduleSave(id);
      throw err;
    }
    const last = this.docs.get(id);
    this.docs.delete(id);
    this.loading.delete(id);
    this.metadata.delete(id);
    this.undoStack.delete(id);
    this.openGesture.delete(id);
    this.redoStack.delete(id);
    this.persisted.delete(id);
    this.freshHistory.delete(id);
    this.revisions.delete(id);
    this.dirty.delete(id);
    this.failedSaves.delete(id);
    this.allocatedIds.add(id);
    this.generations.set(id, this.generationOf(id) + 1);
    if (this.pages.delete(id)) this.saveState();
    this.removing.delete(id);
    // Con la última versión en memoria (si estaba cargado): quien escucha sabe, p. ej., si era una librería.
    this.emit("removed", id, last);
    this.emit("documents");
  }

  /** template: "blank", "starter" (Jav) o el id de un kit ("shadcn"…). */
  async create(name: string, template = "blank"): Promise<string> {
    if (template === "blank") return this.addNew(name, blankDocument(name));
    if (template !== "starter" && !kitById(template)) {
      throw new Error(`plantilla desconocida "${template}"; usa blank, starter o ${Object.keys(KITS).join(", ")}`);
    }
    const doc = template === "starter" ? starterDocument(name) : kitDocument(template, name);
    const taken = collectIds(doc);
    let number = 2;
    while (taken.has(`page-${number}`)) number++;
    const pageId = `page-${number}`;
    doc.pages.push({ id: pageId, name: nextPageName(doc), children: [] });

    const id = await this.addNew(name, doc);
    // La primera activación debe conocer la página de trabajo, una vez publicado el archivo.
    this.rememberPage(id, pageId);
    await this.stateWrite;
    return id;
  }

  /** Origen generado por el servidor: valida sin reparación y conserva su identidad de librería. */
  async createPublishedLibrary(doc: JavDocument): Promise<string> {
    const copy = cloneDocumentData(doc);
    validateDocument(copy, copy.name);
    if (!copy.library) throw new Error("El kit debe estar publicado como librería.");
    return this.addNew(copy.name, copy);
  }

  /** Publica el documento ya planificado en una única alta, sin selección ni activación. */
  async createHomeSystemDocument(doc: JavDocument, guard: () => void): Promise<{ id: string; receipt?: HomeSystemCreation }> {
    validateDocument(doc);
    const text = docText(doc);
    const bytes = Buffer.byteLength(text);
    if (bytes > this.maxFileBytes) throw new LibraryError("El sistema es demasiado grande para guardarlo.");
    const hash = sha256(text);
    const id = await this.allocateId(doc.name, true);
    const write = publishNewDocument(this.path(id), text, () => {
      guard();
      this.assertNewLibraryLinks(doc);
    }).then(sig => {
      if (!this.docs.has(id)) {
        this.docs.set(id, doc);
        this.knownHash.set(doc, hash);
        this.persisted.set(id, {
          head: { hash, bytes, name: doc.name, updatedAt: doc.meta.updatedAt },
          versions: [], warnings: [], snaps: new Map(), file: { hash, sig },
        });
      }
      return sig;
    });
    const pending = write.then(() => undefined, () => undefined);
    this.writes.set(id, pending);
    let signature: string;
    try {
      signature = await write;
    } catch (error) {
      this.allocatedIds.delete(id);
      throw error;
    } finally {
      if (this.writes.get(id) === pending) this.writes.delete(id);
      this.evictReadCache();
    }
    const receipt = doc.library && {
      id, libraryId: doc.library.id, signature, hash, revision: `${this.epoch}-0`,
    };
    this.emit("documents");
    return { id, receipt };
  }

  /** Solo la identidad y revisión recién creadas. Un vínculo pendiente o confirmado impide retirarla. */
  async undoHomeSystemCreation(receipt: HomeSystemCreation, guard: () => void): Promise<void> {
    const { id, libraryId, revision, signature, hash } = receipt;
    if (this.undoneLibraries.has(libraryId)) throw new LibraryError("La importación ya no se puede deshacer.");
    this.undoneLibraries.add(libraryId);
    const used = (doc: JavDocument) => doc.library?.id === libraryId ||
      (Array.isArray(doc.libraries) && doc.libraries.some(link => link?.id === libraryId));
    const checkMemory = () => {
      if (this.active === id) throw new LibraryError("Cierra el sistema antes de deshacer la importación.");
      if (this.headRevision(id) !== revision || this.dirty.has(id)) throw new LibraryError("El sistema se editó después de importarlo.");
      for (const [other, doc] of this.docs) {
        if (other !== id && used(doc)) throw new LibraryError("Hay un proyecto que usa este sistema.");
      }
      guard();
    };
    try {
      checkMemory();
      for (const other of await this.fileIds()) {
        if (other === id || !DOCUMENT_FILE_ID_RE.test(other)) continue;
        guard();
        // Solo la metadata de una lectura local validada con la misma firma puede descartar un vínculo.
        const known = this.metadata.get(other);
        if (known && known.signature === await this.fileSig(other)) {
          if (known.info.library?.id === libraryId || known.links.includes(libraryId)) throw new LibraryError("Hay un proyecto que usa este sistema.");
          continue;
        }
        const raw = await this.readRegularText(other, this.maxFileBytes);
        if (raw === null) {
          const file = await this.fileInfo(other);
          if (file?.regular && file.size <= this.maxFileBytes) {
            throw new LibraryError("No se pudo comprobar si todos los proyectos usan este sistema.");
          }
          continue;
        }
        if (!raw.includes(libraryId) && !raw.includes("\\u")) continue;
        let doc: JavDocument;
        try { doc = JSON.parse(raw); } catch { continue; }
        if (doc && used(doc)) throw new LibraryError("Hay un proyecto que usa este sistema.");
      }
      const ownFile = await this.readRegularText(id, this.maxFileBytes);
      if (ownFile === null || sha256(ownFile) !== hash) throw new LibraryError("El archivo del sistema cambió después de importarlo.");
      checkMemory();
      await this.removeDocument(id, current => {
        checkMemory();
        if (current !== signature) throw new LibraryError("El archivo del sistema cambió después de importarlo.");
      });
    } catch (error) {
      this.undoneLibraries.delete(libraryId);
      throw error;
    }
  }

  private assertNewLibraryLinks(doc: JavDocument, previous?: JavDocument) {
    for (const link of doc.libraries ?? []) {
      if (this.undoneLibraries.has(link.id) && !previous?.libraries?.some(old => old.id === link.id && old.docId === link.docId)) {
        throw new LibraryError("La importación de este sistema se deshizo o se está deshaciendo. Vuelve a consultar la biblioteca.");
      }
    }
  }

  /**
   * El activo no se puede abrir ni recuperar: en un espacio normal se activa el primer proyecto sano sin tocar el
   * dañado. Una sesión IDE (`hostCopy`) está ligada a su archivo y nunca abre otro contenido en su lugar.
   */
  async replaceUnreadableActive(id: string, error: unknown): Promise<void> {
    if (this.hostCopy || this.active !== id) throw error;
    for (const candidate of await this.fileIds()) {
      if (candidate === id || this.removing.has(candidate)) continue;
      try { await this.get(candidate); } catch { continue; }
      if (this.active !== id) return;
      // #24: el texto del error puede llevar fragmentos del archivo; al editor solo va una causa del catálogo.
      const cause = unreadableCauseOf(error);
      const reason = UNREADABLE_REASONS[cause];
      this.unavailable = { id, cause, message: `No se pudo abrir el proyecto «${id}» (${reason}); se abrió otro proyecto y el archivo quedó sin cambios.` };
      await this.activate(candidate);
      return;
    }
    throw error;
  }

  async activate(id: string) {
    await this.get(id);
    if (this.unavailable?.id === id) this.unavailable = null;
    if (this.removing.has(id)) throw new Error(`el documento "${id}" se está borrando`);
    this.active = id;
    this.evictReadCache();
    this.selection = [];
    this.emit("active", id);
    this.saveState();
  }

  async commit(id: string, next: JavDocument, info: CommitInfo) {
    const prev = await this.get(id);
    this.apply(id, prev, next, info);
  }

  /**
   * Commit condicional: solo si el documento sigue siendo `expected` (misma instancia) en el momento de
   * aplicar. La comprobación y el commit van en el mismo tick síncrono, así que ningún otro commit puede
   * colarse entre medias. Devuelve false sin tocar nada si cambió; quien llama recalcula con el actual.
   */
  async commitIf(id: string, expected: JavDocument, next: JavDocument, info: CommitInfo, signal?: AbortSignal, assertCurrent?: () => void, verifySource?: () => Promise<void>): Promise<boolean> {
    await this.get(id);
    if (verifySource) {
      signal?.throwIfAborted();
      await verifySource();
    }
    signal?.throwIfAborted();
    const current = this.docs.get(id);
    if (!current || current !== expected) return false;
    assertCurrent?.();
    this.apply(id, current, next, info);
    return true;
  }

  /** Validated no-op: publish an acknowledgement without persistence or an undo step.
   * Editors clear optimistic patches on document publication, not on ops:result.
   * Keep the same synchronous identity check as commitIf after any async guards.
   */
  async acknowledgeIf(id: string, expected: JavDocument): Promise<boolean> {
    await this.get(id);
    const current = this.docs.get(id);
    if (!current || current !== expected) return false;
    this.emit("change", id, current);
    return true;
  }

  /** Síncrono a propósito: `commitIf` depende de que nada se intercale entre leer y sustituir. */
  private apply(id: string, prev: JavDocument, next: JavDocument, info: CommitInfo) {
    if (this.removing.has(id)) throw new Error(`el documento "${id}" se está borrando`);
    this.assertNewLibraryLinks(next, prev);
    const undo = this.undoStack.get(id) ?? [];
    // El paso ya abierto por este gesto guarda el documento de antes de empezarlo: no se añade otro. Solo si nada ha
    // pasado desde su último lote: ni otro cambio ni un viaje por el historial.
    const open = this.openGesture.get(id);
    const continues = undo.length > 0 && info.gesture !== undefined && open?.gesture === info.gesture && open.agent === info.agent && open.head === prev;
    if (info.gesture === undefined) this.openGesture.delete(id);
    else this.openGesture.set(id, { gesture: info.gesture, agent: info.agent, head: next });
    if (!continues) undo.push({ doc: prev, hash: this.knownHash.get(prev), agent: info.agent, summary: info.summary, at: new Date().toISOString() });
    if (undo.length > HISTORY_LIMIT) undo.shift();
    this.undoStack.set(id, undo);
    this.redoStack.set(id, []);
    this.replace(id, next);
    this.log({ ...info, docId: id });
    this.emitCommitted({ docId: id, prev, next, agent: info.agent, summary: info.summary, via: "commit" });
  }

  /** Un oyente que lanza no debe romper el commit (ya aplicado) ni a los demás oyentes. */
  private emitCommitted(event: CommittedEvent) {
    for (const listener of this.rawListeners(COMMITTED_EVENT)) {
      try {
        (listener as (e: CommittedEvent) => void)(event);
      } catch (err) {
        console.error("[jav] error en un oyente de committed:", err);
      }
    }
  }

  /** `accept` (opcional) revisa el paso antes de consumirlo: si lanza, el paso vuelve a su pila y nada cambia. */
  undo(id: string, agent: string, accept?: HistoryAccept): boolean {
    return this.travel(id, this.undoStack, this.redoStack, agent, "Deshacer", accept);
  }

  redo(id: string, agent: string, accept?: HistoryAccept): boolean {
    return this.travel(id, this.redoStack, this.undoStack, agent, "Rehacer", accept);
  }

  /**
   * Síncrono (como siempre): el paso de destino ya está en memoria o precargado; si no, se lee del disco en el acto.
   * Un paso guardado que no se puede leer se salta con aviso (`step-lost`).
   */
  private travel(
    id: string,
    from: Map<string, HistoryEntry[]>,
    to: Map<string, HistoryEntry[]>,
    agent: string,
    label: string,
    accept?: HistoryAccept,
  ): boolean {
    if (this.removing.has(id)) return false;
    const stack = from.get(id);
    const current = this.docs.get(id);
    if (!current) return false;
    let lost = false;
    while (stack?.length) {
      const entry = stack.pop()!;
      const target = this.entryDoc(id, entry);
      if (!target) {
        lost = true;
        continue;
      }
      try { this.assertNewLibraryLinks(target, current); }
      catch {
        stack.push(entry);
        return false;
      }
      try { accept?.(current, target); }
      catch (err) {
        stack.push(entry);
        throw err;
      }
      if (lost) this.addWarning(id, "step-lost");
      this.openGesture.delete(id);
      const other = to.get(id) ?? [];
      other.push({ doc: current, hash: this.knownHash.get(current), agent: entry.agent, summary: entry.summary, at: entry.at });
      to.set(id, other);
      this.replace(id, target);
      this.trace?.(`[jav] ${label.toLowerCase()} ${id} ${this.headRevision(id)} deshacer ${this.undoStack.get(id)?.length ?? 0} rehacer ${this.redoStack.get(id)?.length ?? 0}`);
      this.log({ agent, summary: label, nodeIds: [], docId: id });
      this.emitCommitted({ docId: id, prev: current, next: target, agent, summary: label, via: label === "Deshacer" ? "undo" : "redo" });
      this.prefetch(id);
      return true;
    }
    if (lost) {
      this.addWarning(id, "step-lost");
      this.scheduleSave(id);
    }
    return false;
  }

  /**
   * Parche de variables (y de ejes de tema, opcional) en un solo commit: alias, ciclos, ejes y limpieza del
   * `theme` de nodos los resuelve `applyVariablesPatch` (lanza JavValidationError sin tocar nada).
   */
  async setVariables(
    id: string,
    patch: Record<string, Variable | null>,
    agent: string,
    themes?: Record<string, ThemeAxisInput | null>,
  ): Promise<{ warnings: string[] }> {
    const result = applyVariablesPatch(await this.get(id), { variables: patch, ...(themes !== undefined ? { themes } : {}) });
    await this.commit(id, result.doc, { agent, summary: result.summary, nodeIds: result.changedNodes });
    return { warnings: result.warnings };
  }

  /**
   * Sustituye el documento (commit/undo/redo). Si la página activa desaparece (deshacer un addPage,
   * borrarla), activa la vecina: la siguiente que siga existiendo o, si no hay, la anterior.
   * El mapa se actualiza antes de `"change"` para que quien lo escuche lea ya la página buena;
   * `"page"` se emite después.
   */
  private replace(id: string, doc: JavDocument) {
    const prev = this.docs.get(id);
    const prevPage = prev ? this.activePage(id) : "";
    this.docs.set(id, doc);
    this.bumpRevision(id);
    let moved: string | null = null;
    if (prev && prevPage && !pageById(doc, prevPage)) {
      moved = neighborPage(prev, doc, prevPage);
      if (moved) this.rememberPage(id, moved);
    }
    this.scheduleSave(id);
    this.emit("change", id, doc);
    if (moved) this.emit("page", id, moved);
  }

  private log(entry: Omit<Activity, "id" | "at">) {
    const full: Activity = { ...entry, id: ++this.activitySeq, at: new Date().toISOString() };
    this.activity.push(full);
    if (this.activity.length > 60) this.activity.shift();
    this.emit("activity", full);
  }

  saveStatus(id: string): DocumentSaveStatus {
    return this.failedSaves.has(id) ? "failed" : this.dirty.has(id) ? "pending" : "saved";
  }

  retrySave(id: string) {
    if (this.removing.has(id) || !this.failedSaves.has(id)) return;
    this.failedSaves.delete(id);
    this.scheduleSave(id);
    this.emit("saveStatus", id);
  }

  private cancelSave(id: string) {
    const timers = this.saveTimers.get(id);
    if (!timers) return;
    clearTimeout(timers.idle);
    clearTimeout(timers.deadline);
    this.saveTimers.delete(id);
  }

  private scheduleSave(id: string) {
    // Una edición posterior conserva el aviso de fallo hasta que se escriba o la persona reintente.
    this.dirty.add(id);
    if (this.removing.has(id)) return;
    // Las ediciones continuas aplazan solo el reloj de pausa, nunca el límite de la tanda.
    const timers = this.saveTimers.get(id);
    const save = () => {
      this.cancelSave(id);
      const doc = this.docs.get(id);
      if (doc) this.write(id, doc).catch((err) => console.error(`[jav] no se pudo guardar ${id}:`, err));
    };
    clearTimeout(timers?.idle);
    this.saveTimers.set(id, {
      idle: setTimeout(save, 250),
      deadline: timers?.deadline ?? setTimeout(save, 2000),
    });
  }

  /**
   * Guarda el documento y su historial, en serie por documento (también los guardados de cierre y las acciones de
   * versiones). Orden (lo que hace consistente un corte en cualquier punto): instantáneas que falten → índice
   * (`head` = huella del texto que se va a escribir, `prevHead` = la que hay) → archivo del documento. Si el
   * historial no se puede escribir, el documento se guarda igual (los datos primero) y al abrirlo se verá como un
   * cambio externo (con aviso). Con `mutate` (versiones), un fallo del historial sí rechaza y no escribe nada más.
   */
  private write(id: string, doc: JavDocument, mutate?: HistoryMutation): Promise<void> {
    // Un id que se está borrando no admite guardados nuevos: los ya encolados se drenan antes de `unlink`.
    if (this.removing.has(id)) return Promise.reject(new Error(`el documento "${id}" se está borrando`));
    let writingRevision: string | undefined;
    const write = (this.writes.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
      if (this.removing.has(id)) throw new Error(`el documento "${id}" se está borrando`);
      // Lo más reciente (síncrono: estado actual y pilas son coherentes entre sí en este instante).
      const head = this.docs.get(id) ?? doc;
      const revision = this.headRevision(id);
      writingRevision = revision;
      const undo = [...(this.undoStack.get(id) ?? [])];
      const redo = [...(this.redoStack.get(id) ?? [])];
      // Fase 5: texto, huella e instantánea compacta fuera del hilo del servidor en documentos grandes.
      const { bytes: text, hash, snapshot } = await this.serializer.serialize(head, this.savedBytes.get(id));
      this.savedBytes.set(id, text.byteLength);
      this.knownHash.set(head, hash);
      this.trace?.(`[jav] guardar ${id} ${revision} ${hash.slice(0, 8)} deshacer ${undo.length} rehacer ${redo.length}`);
      let tx: PreparedHistory | null = null;
      try {
        tx = await this.persistHistory(id, head, snapshot, hash, undo, redo, mutate);
      } catch (err) {
        if (mutate) {
          // La versión no se preparó y ni siquiera intentamos publicar el documento.
          // Devolverle el autoguardado que versionWrite suspendió.
          if (this.dirty.has(id) && !this.removing.has(id)) this.scheduleSave(id);
          throw err;
        }
        console.error(`[jav] no se pudo guardar el historial de ${id}:`, err);
      }
      await this.publishDoc(id, text, hash, tx);
      this.metadata.delete(id);
      // Deshacer puede volver a la misma instancia mientras se escribe, pero con otras pilas/cursor.
      const same = this.docs.get(id) === head && this.headRevision(id) === revision;
      if (same && this.dirty.delete(id)) {
        this.failedSaves.delete(id);
        this.emit("saveStatus", id);
      }
      this.trace?.(`[jav] guardado ${id} ${revision} ${tx ? (tx.index.pending ? "pendiente" : "cerrado") : "sin historial"}${same ? "" : ` (ya hay ${this.headRevision(id)})`}`);
    });
    // El error de una revisión anterior no debe ocultar el guardado que ya está en cola.
    void write.catch(() => {
      if (this.dirty.has(id) && writingRevision === this.headRevision(id) && this.writes.get(id) === write) {
        this.failedSaves.add(id);
        this.emit("saveStatus", id);
      }
    });
    this.writes.set(id, write);
    void write.finally(() => {
      if (this.writes.get(id) === write) this.writes.delete(id);
      this.evictReadCache();
    }).catch(() => {});
    return write;
  }

  /**
   * Publica `<id>.jav` (fase 2 de la transacción) y cierra el índice. La identidad del archivo que se va a sustituir
   * se comprueba **después** de preparar instantáneas e índice (`HistoryFiles.publish`), no solo al empezar:
   * - Cambio externo que llegó mientras se preparaba: se conserva como versión automática (con aviso) y se reintenta
   *   una vez; si vuelve a cambiar, no se sobrescribe (el archivo externo se queda y el guardado falla con error).
   * - Cambio que cae en el hueco final sobre el mismo inodo: el inodo apartado se conserva como versión.
   * - Sin historial (`tx` nulo) no se puede conservar nada: ante cualquier cambio externo, no se sobrescribe.
   */
  private async publishDoc(id: string, text: Uint8Array, hash: string, tx: PreparedHistory | null): Promise<void> {
    const p = this.persisted.get(id);
    let expected: FileIdentity | null;
    if (tx) {
      if (!tx.publishing) return;
      expected = tx.expected;
    } else {
      const external = p ? await this.externalChange(id, p) : null;
      if (external?.valid) throw new Error(`"${id}.jav" cambió fuera de Jav y el historial no se pudo guardar; no se sobrescribe`);
      expected = external ? { hash: external.hash, sig: external.sig } : p?.file ?? null;
      if (expected?.hash === hash) return;
    }
    for (let attempt = 0; ; attempt++) {
      const out = await this.history.publish(id, this.path(id), text, expected, this.maxFileBytes);
      if (out.kind === "published") {
        if (p) p.file = out.sig ? { hash, sig: out.sig } : null;
        let keptDisplaced = !out.displaced;
        if (out.displaced) keptDisplaced = await this.keepDisplaced(id, tx, out.displaced);
        const closed = tx ? await this.closeTransaction(id, tx) : true;
        if (out.displaced && keptDisplaced && closed) await this.history.dropHold(out.displaced.hold);
        return;
      }
      const current = out.current;
      if (!tx || attempt > 0 || !current.raw || !current.hash || !current.sig) {
        if (tx) this.emit("history", id);
        throw new Error(`"${id}.jav" cambió fuera de Jav mientras se guardaba; no se sobrescribe`);
      }
      await this.preserveExternal(id, tx, current.raw.toString("utf8"), current.hash);
      expected = { hash: current.hash, sig: current.sig };
      tx.index = { ...tx.index, ...(current.hash !== hash ? { prevHead: current.hash, pending: true as const } : {}), versions: tx.p.versions, warnings: tx.p.warnings };
      await this.history.writeIndex(id, tx.index);
      tx.p.file = expected;
      this.emit("history", id);
      if (current.hash === hash) {
        await this.closeTransaction(id, tx);
        return;
      }
    }
  }

  /**
   * Conserva un `.jav` ajeno antes de que deje de estar en disco: válido → instantánea + versión automática + aviso
   * `external` (si no cabe en el tope de versiones, copia en `damaged/`); dañado → copia en `damaged/`. Actualiza el
   * borrador en memoria (`p.versions`/`p.warnings`); el índice lo escribe quien llama.
   */
  private async preserveExternal(id: string, tx: PreparedHistory, raw: string, hash: string): Promise<void> {
    let valid = true;
    try {
      this.parseDocument(id, raw, true);
    } catch {
      valid = false;
    }
    if (!valid) {
      await this.history.keepDamaged(id, raw);
      return;
    }
    const draft: HistoryDraft = { versions: [...tx.p.versions], warnings: [...tx.p.warnings] };
    await this.keepExternalVersion(id, draft, raw, hash, tx.snaps, true);
    tx.p.versions = draft.versions;
    tx.p.warnings = draft.warnings;
  }

  /**
   * Cambio externo válido: versión automática con su instantánea (si no cabe en el tope de versiones, copia en
   * `damaged/`) y aviso `external`. Actualiza `draft`. `reuseKept`: si ya hay una versión con ese contenido, no se
   * repite. Solo al publicar (`preserveExternal`, sin más cambios de versiones en esa escritura); al guardar no, porque
   * la versión nueva queda la más reciente y un respaldo de la misma escritura (`mutate`) expulsa antes las antiguas.
   */
  private async keepExternalVersion(id: string, draft: HistoryDraft, text: string, hash: string, snaps: Map<string, number>, reuseKept: boolean): Promise<void> {
    if (!reuseKept || !draft.versions.some((v) => v.hash === hash)) {
      const bytes = await this.history.putSnapshot(id, hash, { raw: text }, snaps);
      const plan = planVersionAdd(draft.versions, { kind: "auto", bytes }, this.versionLimits);
      if (plan.ok) {
        draft.versions = draft.versions.filter((v) => !plan.evict.includes(v.id));
        draft.versions.push({ id: randomId("v-"), name: EXTERNAL_VERSION_NAME, kind: "auto", createdAt: new Date().toISOString(), agent: SYSTEM_SIGNATURE, hash, bytes });
      } else {
        await this.history.keepDamaged(id, text);
      }
    }
    pushWarning(draft.warnings, "external");
  }

  /** Inodo desplazado en el hueco final: se conserva. `false` si no se pudo (la copia `.hold` se queda en disco). */
  private async keepDisplaced(id: string, tx: PreparedHistory | null, displaced: Observed): Promise<boolean> {
    try {
      if (!displaced.raw || !displaced.hash) return false;
      if (tx) await this.preserveExternal(id, tx, displaced.raw.toString("utf8"), displaced.hash);
      else await this.history.keepDamaged(id, displaced.raw);
      return true;
    } catch (err) {
      console.error(`[jav] no se pudo conservar un cambio externo de ${id}; queda apartado en el historial:`, err);
      return false;
    }
  }

  /**
   * Fase final: índice sin `pending` ni `prevHead` (con las versiones que se hayan añadido al publicar). Desde aquí,
   * un archivo igual al anterior es un cambio externo, no un corte. Si falla, el `.jav` ya está bien escrito y el
   * índice sigue pendiente (se cierra en el siguiente guardado).
   */
  private async closeTransaction(id: string, tx: PreparedHistory): Promise<boolean> {
    const { pending: _pending, prevHead: _prevHead, ...rest } = tx.index;
    const closed: HistoryIndex = { ...rest, versions: tx.p.versions, warnings: tx.p.warnings };
    try {
      await this.history.writeIndex(id, closed);
      tx.index = closed;
      this.emit("history", id);
      return true;
    } catch (err) {
      console.error(`[jav] no se pudo cerrar el historial de ${id}:`, err);
      return false;
    }
  }

  /** Firma barata del archivo (`lstat`): si no cambia, el contenido tampoco (no hace falta leerlo). */
  private async fileSig(id: string): Promise<string | null> {
    const info = await lstat(this.path(id)).catch(() => null);
    return info?.isFile() ? statSig(info) : null;
  }

  private async persistHistory(
    id: string,
    head: JavDocument,
    headSnapshot: Uint8Array | null,
    hash: string,
    undo: HistoryEntry[],
    redo: HistoryEntry[],
    mutate?: HistoryMutation,
  ): Promise<PreparedHistory> {
    const fresh = this.freshHistory.has(id);
    if (fresh) await this.history.removeAll(id);
    let p = this.persisted.get(id);
    if (fresh || !p) {
      const read = fresh ? { kind: "none" as const } : await this.history.readIndex(id);
      p = { head: read.kind === "ok" ? read.index.head : null, versions: read.kind === "ok" ? read.index.versions : [], warnings: read.kind === "ok" ? read.index.warnings : [], snaps: new Map(), file: null };
      this.persisted.set(id, p);
    }
    await this.history.ensure(id);
    if (!p.snaps.size) p.snaps = await this.history.snapshots(id);
    const snaps = p.snaps;

    // Cambio externo desde lo último que escribimos o leímos: se conserva como versión automática antes de pisarlo
    // (dañado: una copia en `damaged/`). Es lo que se espera encontrar al publicar; se vuelve a comprobar entonces.
    const external = await this.externalChange(id, p);
    const draft: HistoryDraft = { versions: [...p.versions], warnings: [...p.warnings] };
    if (external?.valid) {
      await this.keepExternalVersion(id, draft, external.text, external.hash, snaps, false);
    } else if (external) {
      await this.history.keepDamaged(id, external.text);
    }
    const expected: FileIdentity | null = external ? { hash: external.hash, sig: external.sig } : p.file;
    const publishing = expected?.hash !== hash;

    const headBytes = await this.history.putSnapshot(id, hash, headSnapshot ? { gz: headSnapshot } : { doc: head }, snaps);
    const kept = await this.persistSteps(id, undo, redo, snaps);
    mutate?.(draft, { hash, bytes: headBytes });

    // Fase 1: índice pendiente con lo que hay ahora en el archivo (tras conservar un cambio externo, ese cambio).
    // Si el archivo ya es `head`, no hay nada que publicar y el índice se escribe cerrado.
    const prevHead = expected?.hash;
    const index: HistoryIndex = {
      format: "jav-history",
      version: 1,
      docId: id,
      head: { hash, bytes: headBytes, name: head.name.slice(0, 200), updatedAt: (head.meta?.updatedAt ?? "").slice(0, 40) },
      ...(publishing ? { pending: true as const, ...(prevHead ? { prevHead } : {}) } : {}),
      undo: kept.undo,
      redo: kept.redo,
      versions: draft.versions,
      warnings: draft.warnings,
    };
    await this.history.writeIndex(id, index);
    this.freshHistory.delete(id);
    p.versions = draft.versions;
    p.warnings = draft.warnings;
    p.head = index.head;
    // Instantáneas que ya nadie usa (ni el índice escrito ni lo que hay ahora en memoria).
    const used = new Set<string>([hash, ...index.undo.map((e) => e.hash), ...index.redo.map((e) => e.hash), ...index.versions.map((v) => v.hash)]);
    for (const e of [...(this.undoStack.get(id) ?? []), ...(this.redoStack.get(id) ?? [])]) if (e.hash && !e.memoryOnly) used.add(e.hash);
    const live = this.docs.get(id);
    const liveHash = live && this.knownHash.get(live);
    if (liveHash) used.add(liveHash);
    for (const old of [...snaps.keys()]) {
      if (used.has(old)) continue;
      snaps.delete(old);
      await this.history.removeSnapshot(id, old);
    }
    this.emit("history", id);
    return { p, index, snaps, expected, publishing };
  }

  /**
   * Instantáneas de los pasos, de los más cercanos al estado actual a los más lejanos (alternando deshacer y
   * rehacer), hasta el tope de bytes. Un paso que ya no cabe y los que quedan más lejos en su pila pasan a ser
   * solo de memoria: siguen deshaciéndose en esta sesión, pero no sobreviven a un reinicio (y no se vuelven a
   * serializar en cada guardado).
   */
  private async persistSteps(id: string, undo: HistoryEntry[], redo: HistoryEntry[], snaps: Map<string, number>) {
    const counted = new Map<string, number>();
    let total = 0;
    const out = { undo: [] as HistoryEntryRecord[], redo: [] as HistoryEntryRecord[] };
    const open = { undo: true, redo: true };
    /** Pasos que solo existían en disco y ya no caben: no pueden quedarse en memoria sin su instantánea. */
    const dropped = new Set<HistoryEntry>();
    const demote = (side: "undo" | "redo", entry: HistoryEntry) => {
      open[side] = false;
      entry.memoryOnly = true;
      if (entry.doc) entry.hash = undefined;
      else dropped.add(entry);
    };
    for (let i = 0; i < Math.max(undo.length, redo.length); i++) {
      for (const side of ["undo", "redo"] as const) {
        const stack = side === "undo" ? undo : redo;
        const entry = stack[stack.length - 1 - i];
        if (!entry) continue;
        if (!open[side] || entry.memoryOnly) {
          demote(side, entry);
          continue;
        }
        let entryHash = entry.hash && snaps.has(entry.hash) ? entry.hash : undefined;
        let source: SnapshotSource | undefined;
        if (!entryHash) {
          const known = entry.doc && this.knownHash.get(entry.doc);
          if (known && snaps.has(known)) entryHash = known;
          else if (entry.doc) {
            const out = await this.serializer.serialize(entry.doc, this.savedBytes.get(id));
            source = out.snapshot ? { gz: out.snapshot } : { doc: entry.doc };
            entryHash = out.hash;
          }
        }
        if (!entryHash) {
          // Solo huella y su instantánea ya no está: paso perdido.
          demote(side, entry);
          continue;
        }
        // Comprimir es lo que da el tamaño real; si no cabe, su instantánea se recoge al final (nadie la usa).
        const bytes = source !== undefined ? await this.history.putSnapshot(id, entryHash, source, snaps) : snaps.get(entryHash)!;
        const size = counted.has(entryHash) ? 0 : bytes;
        if (total + size > this.historyMaxBytes) {
          demote(side, entry);
          continue;
        }
        if (!counted.has(entryHash)) {
          counted.set(entryHash, bytes);
          total += bytes;
        }
        entry.hash = entryHash;
        entry.bytes = bytes;
        if (entry.doc) this.knownHash.set(entry.doc, entryHash);
        out[side].unshift({ hash: entryHash, bytes, agent: entry.agent.slice(0, 200), summary: entry.summary.slice(0, 500), at: entry.at.slice(0, 40) });
      }
    }
    if (dropped.size) {
      for (const map of [this.undoStack, this.redoStack]) {
        const stack = map.get(id);
        if (stack) map.set(id, stack.filter((e) => !dropped.has(e)));
      }
    }
    return out;
  }

  /**
   * Texto, huella y firma del archivo si cambió fuera de Jav desde lo último que leímos o escribimos (`valid`: es un
   * documento que se puede abrir); si no, `null`. Sin referencia (documento nuevo) no hay nada que comparar.
   */
  private async externalChange(id: string, p: PersistedHistory): Promise<{ text: string; hash: string; sig: string; valid: boolean } | null> {
    if (!p.file) return null;
    const sig = await this.fileSig(id);
    if (sig === null || sig === p.file.sig) return null;
    const raw = await this.readRegularText(id, this.maxFileBytes);
    if (raw === null) return null;
    const hash = sha256(raw);
    if (hash === p.file.hash) {
      p.file = { hash, sig };
      return null;
    }
    let valid = true;
    try {
      this.parseDocument(id, raw, true);
    } catch {
      // Dañado: no es una edición que conservar como versión; se aparta una copia y se sustituye.
      valid = false;
    }
    return { text: raw, hash, sig, valid };
  }

  /** Documento y revisión del mismo instante, incluso frente a commits que no toman el candado del RPC. */
  async getVersioned(id: string): Promise<{ doc: JavDocument; revision: string }> {
    await this.get(id);
    const doc = this.docs.get(id);
    if (!doc || this.removing.has(id)) throw new Error("el documento ya no está disponible");
    return { doc, revision: this.headRevision(id) };
  }

  /**
   * Abre un documento con su historial. Casos (índice = `.jav-history/<id>/index.json`):
   * - Sin índice: el archivo tal cual, sin pasos (lanza si está dañado, como siempre).
   * - Índice dañado: se aparta, aviso `history-reset`, y se sigue como sin índice.
   * - Archivo = `head`: pasos y cursor de rehacer como se dejaron.
   * - Índice pendiente y archivo = `prevHead`: el proceso cayó entre el índice y el documento; manda `head`.
   *   Con el índice cerrado (o de formato anterior), ese archivo es un cambio externo (restaurado desde fuera).
   * - Copias `.hold` que dejó una publicación cortada: si traen un estado desconocido, se conservan como versión.
   * - Archivo distinto y válido: cambio externo. Se conserva, deshacer vuelve a `head` y se avisa.
   * - Archivo dañado: se aparta una copia y se abre `head` (la última versión buena), con aviso `recovered`.
   */
  private async loadDocument(id: string): Promise<{ doc: JavDocument; dirty: boolean }> {
    const sig = await this.fileSig(id);
    const raw = await this.readRegularText(id, this.maxFileBytes);
    if (raw === null) throw new Error(`el documento "${id}" no existe o no es un archivo regular de tamaño permitido; usa jav_list_documents`);
    let read = await this.history.readIndex(id).catch(() => ({ kind: "corrupt" as const }));
    const warnings: HistoryWarningKind[] = [];
    if (read.kind === "corrupt") {
      await this.history.setAside(id).catch((err) => console.error(`[jav] no se pudo apartar el historial de ${id}:`, err));
      warnings.push("history-reset");
      read = { kind: "none" };
    }
    const fileHash = sha256(raw);
    const file = sig ? { hash: fileHash, sig } : null;
    const fromIndex = (e: HistoryEntryRecord): HistoryEntry => ({ hash: e.hash, bytes: e.bytes, agent: e.agent, summary: e.summary, at: e.at });
    if (read.kind === "none") {
      const doc = this.parseDocument(id, raw);
      const p: PersistedHistory = { head: { hash: fileHash, bytes: Buffer.byteLength(raw), name: doc.name, updatedAt: doc.meta?.updatedAt ?? "" }, versions: [], warnings: [], snaps: new Map(), file };
      for (const w of warnings) pushWarning(p.warnings, w);
      this.persisted.set(id, p);
      this.undoStack.set(id, []);
      this.redoStack.set(id, []);
      // Con aviso, el índice nuevo se escribe ya (el aviso sobrevive a otro reinicio).
      return { doc, dirty: warnings.length > 0 };
    }
    const index = read.index;
    await this.history.cleanTemps(id).catch(() => {});
    const p: PersistedHistory = { head: index.head, versions: index.versions, warnings: [...index.warnings], snaps: new Map(), file };
    let undo = index.undo.map(fromIndex);
    let redo = index.redo.map(fromIndex);
    let doc: JavDocument;
    let dirty = false;
    const fromHead = async (): Promise<JavDocument | null> => {
      try {
        const doc = this.parseDocument(id, await this.history.readSnapshot(id, index.head.hash), true);
        this.knownHash.set(doc, index.head.hash);
        return doc;
      } catch {
        return null;
      }
    };
    // Solo una transacción pendiente (fase 1 escrita, fase 2 sin cerrar) explica un archivo igual a `prevHead`.
    // Con copia del host, el archivo es lo que tiene el usuario: nunca se interpreta como corte.
    const interrupted = !this.hostCopy && fileHash !== index.head.hash && index.pending === true && index.prevHead === fileHash ? await fromHead() : null;
    if (fileHash === index.head.hash) {
      doc = this.parseDocument(id, raw);
    } else if (interrupted) {
      doc = interrupted;
      dirty = true;
    } else {
      let parsed: JavDocument | null = null;
      try {
        parsed = this.parseDocument(id, raw);
      } catch (err) {
        // Copia del host dañada: falla como sin historial; el IDE no debe abrir otro contenido como si fuera el suyo.
        if (this.hostCopy) throw err;
        parsed = null;
      }
      if (parsed && this.hostCopy && sha256(docText(parsed)) === index.head.hash) {
        // Copia del host con otros bytes (formato, finales de línea) pero el mismo documento: no es un cambio.
        doc = parsed;
      } else if (parsed) {
        doc = parsed;
        undo = [...undo, { hash: index.head.hash, bytes: index.head.bytes, agent: SYSTEM_SIGNATURE, summary: EXTERNAL_SUMMARY, at: new Date().toISOString() }].slice(-HISTORY_LIMIT);
        redo = [];
        pushWarning(p.warnings, "external");
        p.head = { hash: fileHash, bytes: Buffer.byteLength(raw), name: doc.name, updatedAt: doc.meta?.updatedAt ?? "" };
        dirty = true;
      } else {
        const good = await fromHead();
        if (!good) throw new Error(`"${id}.jav" no se puede abrir y el historial no tiene una versión buena`);
        await this.history.keepDamaged(id, raw);
        doc = good;
        pushWarning(p.warnings, "recovered");
        this.recovered = { id, name: good.name };
        this.log({ agent: SYSTEM_SIGNATURE, summary: `«${good.name}» estaba dañado; se abrió la última versión buena del historial`, nodeIds: [], docId: id });
        // El archivo dañado (ya apartado) se reescribe con la versión buena.
        dirty = true;
      }
    }
    for (const w of warnings) pushWarning(p.warnings, w);
    if (warnings.length) dirty = true;
    this.persisted.set(id, p);
    this.undoStack.set(id, undo);
    this.redoStack.set(id, redo);
    if (await this.adoptHolds(id, index, p, fileHash)) dirty = true;
    return { doc, dirty };
  }

  /**
   * Copias `.hold` de una publicación cortada: lo conocido (archivo, `head`, `prevHead`, versiones) se borra; un
   * estado válido desconocido (un cambio externo desplazado) pasa a versión automática con aviso, y el índice se
   * reescribe antes de borrar la copia. Un fallo deja la copia en disco (se reintenta al volver a abrir).
   */
  private async adoptHolds(id: string, index: HistoryIndex, p: PersistedHistory, fileHash: string): Promise<boolean> {
    const holds = await this.history.holds(id).catch(() => [] as string[]);
    if (!holds.length) return false;
    let changed = false;
    try {
      p.snaps = await this.history.snapshots(id);
      const tx: PreparedHistory = { p, index, snaps: p.snaps, expected: p.file, publishing: false };
      const done: string[] = [];
      for (const hold of holds) {
        const seen = await this.history.readHold(hold, this.maxFileBytes);
        if (!seen.raw || !seen.hash) continue;
        const known = seen.hash === fileHash || seen.hash === index.head.hash || seen.hash === index.prevHead || p.versions.some((v) => v.hash === seen.hash);
        if (!known) {
          await this.preserveExternal(id, tx, seen.raw.toString("utf8"), seen.hash);
          changed = true;
        }
        done.push(hold);
      }
      if (changed) await this.history.writeIndex(id, { ...index, versions: p.versions, warnings: p.warnings });
      for (const hold of done) await this.history.dropHold(hold);
    } catch (err) {
      console.error(`[jav] no se pudieron revisar las copias apartadas de ${id}:`, err);
    }
    return changed;
  }

  /** Spec: un documento cuyo archivo está dañado pero tiene historial con una versión buena se sigue listando. */
  private async recoverableInfo(id: string): Promise<DocInfo | null> {
    const info = await this.fileInfo(id);
    if (!info?.regular || info.size > this.maxFileBytes) return null;
    const read = await this.history.readIndex(id);
    if (read.kind !== "ok") return null;
    return { id, name: read.index.head.name || id, updatedAt: read.index.head.updatedAt };
  }

  /** Documento de un paso: en memoria, o leído (síncrono) de su instantánea. `null` si no se puede. */
  private entryDoc(id: string, entry: HistoryEntry): JavDocument | null {
    if (entry.doc) return entry.doc;
    if (!entry.hash) return null;
    try {
      const doc = this.parseDocument(id, this.history.readSnapshotSync(id, entry.hash), true);
      entry.doc = doc;
      this.knownHash.set(doc, entry.hash);
      return doc;
    } catch {
      return null;
    }
  }

  /** Precarga (asíncrona) el próximo paso de deshacer y de rehacer, para que deshacer no lea del disco en el acto. */
  private prefetch(id: string) {
    for (const stack of [this.undoStack.get(id), this.redoStack.get(id)]) {
      const entry = stack?.[stack.length - 1];
      if (!entry || entry.doc || !entry.hash || entry.loading) continue;
      const hash = entry.hash;
      entry.loading = this.history.readSnapshot(id, hash).then(
        (text) => {
          if (entry.doc || entry.hash !== hash) return;
          const doc = this.parseDocument(id, text, true);
          entry.doc = doc;
          this.knownHash.set(doc, hash);
        },
      ).catch(() => {}).finally(() => { entry.loading = undefined; });
    }
  }

  private addWarning(id: string, kind: HistoryWarningKind) {
    const p = this.persisted.get(id);
    if (!p) return;
    pushWarning(p.warnings, kind);
    this.emit("history", id);
  }

  private bumpRevision(id: string) {
    this.revisions.set(id, (this.revisions.get(id) ?? 0) + 1);
  }

  /**
   * Marca opaca del estado actual del documento (cambia con cada commit, deshacer, rehacer o recarga, y entre
   * procesos). Restaurar la exige igual: una edición intermedia hace que la petición se rechace por antigua.
   */
  headRevision(id: string): string {
    return `${this.epoch}-${this.revisions.get(id) ?? 0}`;
  }

  /** Lista de pasos, versiones y avisos para el editor (sin contenido de documentos). */
  async historyView(id: string): Promise<HistoryView> {
    await this.get(id);
    const p = this.persisted.get(id);
    const step = (e: HistoryEntry) => ({ summary: e.summary, agent: e.agent, at: e.at });
    return {
      docId: id,
      revision: this.headRevision(id),
      undo: [...(this.undoStack.get(id) ?? [])].reverse().map(step),
      redo: [...(this.redoStack.get(id) ?? [])].reverse().map(step),
      versions: (p?.versions ?? []).map(versionInfo).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)),
      warnings: (p?.warnings ?? []).map((w) => ({ ...w })),
      limits: { steps: HISTORY_LIMIT, manual: this.versionLimits.manual, auto: this.versionLimits.auto, versionBytes: this.versionLimits.bytes },
    };
  }

  /** Lectura privada para comparar: nunca restaura ni añade versiones o pasos de deshacer. */
  async versionSnapshot(id: string, versionId?: string): Promise<VersionSnapshot> {
    if (versionId === undefined) {
      const { doc, revision } = await this.getVersioned(id);
      if (Buffer.byteLength(JSON.stringify(doc)) > VERSION_SNAPSHOT_MAX_BYTES) throw new HistoryError(VERSION_SNAPSHOT_TOO_LARGE);
      return { doc: cloneDocumentData(doc), revision, name: "Documento actual" };
    }
    await this.get(id);
    const record = this.persisted.get(id)?.versions.find(v => v.id === versionId);
    if (!record) throw new HistoryError(VERSION_ERRORS.missing);
    try {
      const text = await this.history.readSnapshot(id, record.hash, VERSION_SNAPSHOT_MAX_BYTES);
      const doc = this.parseDocument(id, text, true);
      return { doc, revision: record.hash, name: record.name };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE") throw new HistoryError(VERSION_SNAPSHOT_TOO_LARGE);
      throw new HistoryError(VERSION_ERRORS.unreadable);
    }
  }

  /** Ejecuta una acción de versiones en la cola de escrituras del documento (con el estado actual como `head`). */
  private async versionWrite(id: string, mutate: HistoryMutation): Promise<void> {
    const doc = await this.get(id);
    this.cancelSave(id);
    await this.write(id, doc, mutate);
  }

  /** Guarda el estado actual como versión con nombre (manual). Nunca desaloja otra: al tope, error. */
  async createVersion(id: string, rawName: string, agent: string): Promise<VersionInfo> {
    const problem = versionNameProblem(rawName);
    if (problem) throw new HistoryError(problem);
    const name = rawName.trim();
    let created: VersionRecord | null = null;
    await this.versionWrite(id, (draft, head) => {
      const plan = planVersionAdd(draft.versions, { kind: "manual", bytes: head.bytes }, this.versionLimits);
      if (!plan.ok) throw new HistoryError(plan.error);
      created = { id: randomId("v-"), name, kind: "manual", createdAt: new Date().toISOString(), agent: agent.slice(0, 200), hash: head.hash, bytes: head.bytes };
      draft.versions.push(created);
    });
    return versionInfo(created!);
  }

  async renameVersion(id: string, versionId: string, rawName: string): Promise<VersionInfo> {
    const problem = versionNameProblem(rawName);
    if (problem) throw new HistoryError(problem);
    const name = rawName.trim();
    let renamed: VersionRecord | null = null;
    await this.versionWrite(id, (draft) => {
      const i = draft.versions.findIndex((v) => v.id === versionId);
      if (i < 0) throw new HistoryError(VERSION_ERRORS.missing);
      renamed = { ...draft.versions[i]!, name };
      draft.versions[i] = renamed;
    });
    return versionInfo(renamed!);
  }

  async deleteVersion(id: string, versionId: string): Promise<void> {
    await this.versionWrite(id, (draft) => {
      const before = draft.versions.length;
      draft.versions = draft.versions.filter((v) => v.id !== versionId);
      if (draft.versions.length === before) throw new HistoryError(VERSION_ERRORS.missing);
    });
  }

  /** Quita un aviso de recuperación (la persona lo leyó). */
  async dismissWarning(id: string, warningId: string): Promise<void> {
    await this.versionWrite(id, (draft) => {
      draft.warnings = draft.warnings.filter((w) => w.id !== warningId);
    });
  }

  /**
   * Restaura una versión entera como **un** commit deshacible. Quien llama debe tener el candado del documento.
   * 1. `expectedRevision` debe ser la actual (si no, `stale`: hubo ediciones desde que la persona lo vio).
   * 2. Lee y valida la versión antes de tocar nada.
   * 3. Guarda **en disco** el estado actual como versión automática («Antes de restaurar…»); si falla, no restaura.
   *    La versión que se restaura no se desaloja para hacer sitio.
   * 4. Vuelve a comprobar la revisión y aplica en el mismo tick (como `commitIf`).
   */
  async restoreVersion(id: string, versionId: string, expectedRevision: string, agent: string): Promise<{ revision: string; backup: VersionInfo }> {
    await this.get(id);
    if (this.headRevision(id) !== expectedRevision) throw new HistoryError(VERSION_ERRORS.stale);
    const record = this.persisted.get(id)?.versions.find((v) => v.id === versionId);
    if (!record) throw new HistoryError(VERSION_ERRORS.missing);
    let restored: JavDocument;
    try {
      restored = this.parseDocument(id, await this.history.readSnapshot(id, record.hash), true);
    } catch {
      throw new HistoryError(VERSION_ERRORS.unreadable);
    }
    this.knownHash.set(restored, record.hash);
    const current = this.docs.get(id);
    let backup: VersionRecord | null = null;
    try {
      await this.versionWrite(id, (draft, head) => {
        const plan = planVersionAdd(draft.versions, { kind: "auto", bytes: head.bytes }, this.versionLimits, versionId);
        if (!plan.ok) throw new HistoryError(VERSION_ERRORS.backupFailed);
        draft.versions = draft.versions.filter((v) => !plan.evict.includes(v.id));
        backup = { id: randomId("v-"), name: autoVersionName(record.name), kind: "auto", createdAt: new Date().toISOString(), agent: SYSTEM_SIGNATURE, hash: head.hash, bytes: head.bytes };
        draft.versions.push(backup);
      });
    } catch (err) {
      if (err instanceof HistoryError && err.message !== VERSION_ERRORS.backupFailed) throw err;
      if (!(err instanceof HistoryError)) console.error(`[jav] copia previa a restaurar en ${id}:`, err);
      throw new HistoryError(VERSION_ERRORS.backupFailed);
    }
    const now = this.docs.get(id);
    if (!now || now !== current || this.headRevision(id) !== expectedRevision) throw new HistoryError(VERSION_ERRORS.stale);
    this.apply(id, now, restored, { agent, summary: `Restaurar versión «${record.name}»`, nodeIds: [] });
    return { revision: this.headRevision(id), backup: versionInfo(backup!) };
  }

  /** El editor sigue abierto durante la comprobación de salida. Recoger también una edición
   * que llegó al escribir, sin esperar indefinidamente si un agente continúa editando. */
  async flushForQuit(): Promise<"busy" | "saved"> {
    await this.flush();
    if (this.dirty.size || this.writes.size) await this.flush();
    return this.dirty.size || this.writes.size ? "busy" : "saved";
  }

  async flush() {
    const failures = new Map<string, Error>();
    const observe = async (id: string, writing: Promise<void>) => {
      try {
        await writing;
      } catch (cause) {
        failures.set(id, new Error(`${id}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause }));
      }
    };
    const waitForWrites = () => Promise.all(Array.from(this.writes, ([id, writing]) => observe(id, writing)));
    // Cada id tiene como máximo un guardado pendiente además de la escritura ya en curso.
    // Un reloj nuevo se ocupa de las ediciones que lleguen después de esta llamada.
    const pending = [...this.dirty];
    const scheduled = new Set([...this.saveTimers.keys(), ...this.removing]);
    for (const id of this.saveTimers.keys()) this.cancelSave(id);
    this.trace?.(`[jav] flush: pendientes [${[...this.dirty].join(", ")}], en curso [${[...this.writes.keys()].join(", ")}]`);
    // Un borrado fallido rearma el reloj; uno confirmado retira el id de dirty.
    await Promise.all([waitForWrites(), Promise.allSettled(this.removals.values())]);
    const drain = async (id: string) => {
      const removal = this.removals.get(id);
      if (removal) await removal.catch(() => {});
      // Otro flush pudo tomar esta revisión mientras esperábamos los borrados.
      const current = this.writes.get(id);
      if (current) await observe(id, current);
      // Solo un guardado todavía pendiente (otra edición o la preparación fallida
      // de una versión) justifica escribir después de un rechazo.
      if (failures.has(id) && !this.saveTimers.has(id) && (current || !scheduled.has(id))) return;
      const doc = this.docs.get(id);
      if (doc && this.dirty.has(id) && !this.removing.has(id)) {
        this.cancelSave(id);
        await observe(id, this.write(id, doc));
      }
    };
    // Cada archivo tiene su propia cola. Solapar de dos en dos limita la memoria de las
    // instantáneas y evita sumar toda la latencia de sincronización de documentos independientes.
    for (let i = 0; i < pending.length; i += 2) {
      await Promise.all(pending.slice(i, i + 2).map(drain));
    }
    await waitForWrites();
    await this.stateWrite;
    if (failures.size) {
      const errors = [...failures.values()];
      throw new AggregateError(errors, errors.map(e => e.message).join("; "));
    }
  }
}

const versionInfo = (v: VersionRecord): VersionInfo => ({ id: v.id, name: v.name, kind: v.kind, createdAt: v.createdAt, agent: v.agent, bytes: v.bytes });

/** Añade un aviso (el más reciente al final) con tope: los más antiguos salen primero. */
function pushWarning(list: WarningRecord[], kind: HistoryWarningKind) {
  list.push({ id: randomId("w-"), kind, at: new Date().toISOString() });
  while (list.length > MAX_HISTORY_WARNINGS) list.shift();
}

const copyInfo = (info: DocInfo): DocInfo => (info.library ? { ...info, library: { ...info.library } } : { ...info });

/** Vecina de `pageId` (que existía en `before`) en `after`: la siguiente que sobreviva, luego la anterior, luego la primera. */
function neighborPage(before: JavDocument, after: JavDocument, pageId: string): string | null {
  const alive = new Set(after.pages.map((p) => p.id));
  const i = before.pages.findIndex((p) => p.id === pageId);
  if (i >= 0) {
    for (let j = i + 1; j < before.pages.length; j++) if (alive.has(before.pages[j].id)) return before.pages[j].id;
    for (let j = i - 1; j >= 0; j--) if (alive.has(before.pages[j].id)) return before.pages[j].id;
  }
  return after.pages[0]?.id ?? null;
}

/** El id si es un id de documento y su archivo es regular y de tamaño permitido; si no, `null` (nunca dice por qué). */
export async function regularDocumentId(store: Pick<DocStore, "fileInfo">, raw: unknown): Promise<string | null> {
  if (!isDocumentId(raw)) return null;
  const info = await store.fileInfo(raw).catch(() => null);
  return info?.regular ? raw : null;
}
