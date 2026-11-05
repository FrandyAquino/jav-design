import { EventEmitter } from "node:events";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { slugify } from "../../core/model/id.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { copyName, documentNameProblem } from "../../core/model/documentName.ts";
import { pageById } from "../../core/model/pages.ts";
import { repairDocument, validateDocument } from "../../core/model/schema.ts";
import { applyVariablesPatch, type ThemeAxisInput } from "../../core/model/themes.ts";
import { KITS, kitById, kitDocument } from "../../core/library/kits.ts";
import { blankDocument, starterDocument } from "../../core/library/starter.ts";
import type { JavDocument, Variable } from "../../core/model/types.ts";

export interface Activity {
  id: number;
  at: string;
  agent: string;
  summary: string;
  nodeIds: string[];
  docId: string;
  /** Página donde ocurrió el cambio (si se conoce). */
  pageId?: string;
}

export interface CommitInfo {
  agent: string;
  summary: string;
  nodeIds: string[];
  pageId?: string;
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

/** `library` de un documento ya validado, solo con lo que lista `DocInfo`. */
const libraryInfoOf = (doc: JavDocument): Pick<DocInfo, "library"> =>
  doc.library ? { library: { id: doc.library.id, name: doc.library.name } } : {};

const HISTORY_LIMIT = 100;
const READ_CACHE_LIMIT = 8;
/** Spec 032 · S2: `list()` no lee un `.jav` mayor que esto (mismo tope que `MAX_LIBRARY_FILE_BYTES`). */
export const MAX_DOCUMENT_FILE_BYTES = 50 * 1024 * 1024;
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
/** Mismo alfabeto que los ids de nodo (las páginas comparten espacio de ids con ellos). */
const PAGE_ID_RE = /^[\w-]{1,128}$/;
/** Entradas de página activa que se recuerdan en `.jav-state.json`. */
const MAX_STATE_PAGES = 200;

interface SavedState {
  active: string | null;
  pages: Map<string, string>;
}

export class DocStore extends EventEmitter {
  private docs = new Map<string, JavDocument>();
  private loading = new Map<string, Promise<JavDocument>>();
  private metadata = new Map<string, { signature: string; info: DocInfo }>();
  private allocatedIds = new Set<string>();
  private undoStack = new Map<string, JavDocument[]>();
  private redoStack = new Map<string, JavDocument[]>();
  private saveTimers = new Map<string, NodeJS.Timeout>();
  private writes = new Map<string, Promise<void>>();
  private dirty = new Set<string>();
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
  activity: Activity[] = [];

  constructor(public dir: string) {
    super();
  }

  async init() {
    await mkdir(this.dir, { recursive: true });
    let ids = await this.fileIds();
    if (ids.length === 0) {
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
      const active = typeof raw.active === "string" && ID_RE.test(raw.active) ? raw.active : null;
      if (raw.pages && typeof raw.pages === "object" && !Array.isArray(raw.pages)) {
        for (const [docId, pageId] of Object.entries(raw.pages as Record<string, unknown>)) {
          if (ID_RE.test(docId) && typeof pageId === "string" && PAGE_ID_RE.test(pageId)) pages.set(docId, pageId);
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
  activePage(docId = this.active): string {
    const saved = this.pages.get(docId);
    const doc = this.docs.get(docId);
    if (!doc) return saved ?? "";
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
    if (!ID_RE.test(id)) throw new Error(`id de documento inválido: "${id}"`);
    return join(this.dir, `${id}.jav`);
  }

  async list(): Promise<DocInfo[]> {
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
        const signature = `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
        const known = this.metadata.get(id);
        if (known?.signature === signature) { out.push(copyInfo(known.info)); continue; }
        // Validate external files as before, but do not retain their nodes/images just to list them.
        const generation = this.generationOf(id);
        const doc = await this.readDocument(id);
        if (this.isStale(id, generation)) continue;
        const entry: DocInfo = { id, name: doc.name, updatedAt: doc.meta?.updatedAt ?? "", ...libraryInfoOf(doc) };
        this.metadata.set(id, { signature, info: entry });
        out.push(copyInfo(entry));
      } catch {
        this.metadata.delete(id);
        // Invalid/deleted documents are omitted, as in the original listing.
      }
    }
    return out;
  }

  /**
   * Spec 032 · S2: `lstat` del archivo del documento, sin seguir enlaces simbólicos. `null` si no existe.
   * El id pasa por `ID_RE` (`path`) antes de construir la ruta: un id con `../` o `/` lanza.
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
    // Otro `get` pudo cargarlo mientras tanto: manda el de memoria.
    if (this.docs.has(id)) return this.get(id);
    const doc = this.parseDocument(id, raw);
    if (retain) {
      this.docs.set(id, doc);
      this.evictReadCache();
    }
    return doc;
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
    const load = this.readDocument(id).then((doc) => {
      this.docs.set(id, doc);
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
      const handle = await open(this.path(id), fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > maxBytes) return null;
        const chunks: Buffer[] = [];
        let total = 0;
        while (true) {
          const buffer = Buffer.alloc(Math.min(64 * 1024, maxBytes - total + 1));
          const { bytesRead } = await handle.read(buffer);
          if (!bytesRead) break;
          total += bytesRead;
          if (total > maxBytes) return null;
          chunks.push(buffer.subarray(0, bytesRead));
        }
        return Buffer.concat(chunks, total).toString("utf8");
      } finally {
        await handle.close();
      }
    } catch {
      return null;
    }
  }

  private async readDocument(id: string): Promise<JavDocument> {
    const raw = await this.readRegularText(id, this.maxFileBytes);
    if (raw === null) throw new Error(`el documento "${id}" no existe o no es un archivo regular de tamaño permitido; usa jav_list_documents`);
    return this.parseDocument(id, raw);
  }

  /** JSON → documento validado (reparando valores inválidos, con aviso en la actividad). Lanza si no se puede abrir. */
  private parseDocument(id: string, raw: string): JavDocument {
    let doc: JavDocument;
    try {
      // Un .jav puede venir de fuera (descargado, compartido): pasa por las mismas reglas que las ops.
      // Si trae valores inválidos se descartan esos valores (con aviso) en vez de impedir abrirlo.
      const parsed = JSON.parse(raw) as JavDocument;
      let dropped: string[] = [];
      try {
        doc = validateDocument(parsed, `${id}.jav`);
      } catch {
        dropped = repairDocument(parsed);
        doc = validateDocument(parsed, `${id}.jav`);
      }
      if (dropped.length) {
        this.log({
          agent: "Jav Design",
          summary: `Se descartaron ${dropped.length} valores no válidos al abrir: ${dropped.slice(0, 5).join(", ")}${dropped.length > 5 ? "…" : ""}`,
          nodeIds: [],
          docId: id,
        });
      }
    } catch (err) {
      throw new Error(`"${id}.jav" no se puede abrir: ${err instanceof Error ? err.message : String(err)}`);
    }
    doc.variables ??= {};
    return doc;
  }

  /**
   * Importa un .jav de fuera (doble clic, Archivo › Abrir): lo valida (reparando valores inválidos)
   * y lo guarda como documento nuevo, sin pisar ninguno existente. Devuelve el id.
   */
  async importDocument(raw: string, fallbackName: string): Promise<{ id: string; dropped: string[] }> {
    if (raw.length > 50 * 1024 * 1024) throw new Error("el archivo es demasiado grande (máx. 50 MB)");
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
    const existing = new Set(await this.fileIds());
    const base = slugify(name) || "documento";
    let id = base;
    for (let n = 2; existing.has(id) || this.docs.has(id) || this.allocatedIds.has(id); n++) id = `${base}-${n}`;
    // Se reserva el id antes de escribir: dos importaciones a la vez no pueden elegir el mismo.
    this.allocatedIds.add(id);
    this.docs.set(id, parsed);
    try {
      await this.write(id, parsed);
    } catch (err) {
      this.docs.delete(id);
      this.allocatedIds.delete(id);
      throw err;
    }
    return { id, dropped };
  }

  /** Id libre a partir del nombre: ni en disco, ni en memoria, ni reservado (ni borrado en esta sesión). Lo reserva. */
  private async allocateId(name: string): Promise<string> {
    const existing = new Set(await this.fileIds());
    const base = slugify(name) || "documento";
    let id = base;
    for (let n = 2; existing.has(id) || this.docs.has(id) || this.allocatedIds.has(id); n++) id = `${base}-${n}`;
    this.allocatedIds.add(id);
    return id;
  }

  /**
   * Renombra un documento: un commit (un paso de deshacer, firmado por `agent`) que solo cambia `name` y
   * `meta.updatedAt`. El id (nombre del archivo) y las referencias no cambian. El mismo nombre no hace nada.
   */
  async rename(id: string, rawName: string, agent: string): Promise<{ id: string; name: string; changed: boolean }> {
    this.path(id);
    const problem = documentNameProblem(rawName);
    if (problem) throw new Error(problem);
    const name = rawName.trim();
    // `commitIf`: comprobar y sustituir en el mismo tick (un deshacer intercalado no se pierde).
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.get(id);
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
    if (Buffer.byteLength(JSON.stringify(copy, null, 2)) + 1 > this.maxFileBytes) {
      throw new Error("el documento es demasiado grande para duplicarlo");
    }
    const id = await this.allocateId(copy.name);
    this.docs.set(id, copy);
    try {
      await this.write(id, copy);
    } catch (err) {
      this.docs.delete(id);
      this.allocatedIds.delete(id);
      throw err;
    }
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
    const file = this.path(id);
    if (id === this.active) throw new Error("no se puede borrar el documento activo; abre otro antes");
    if (this.removing.has(id)) throw new Error(`el documento "${id}" ya se está borrando`);
    // Reservado antes de la primera espera: dos borrados a la vez no pasan los dos, y `write` ya no acepta guardados
    // nuevos de este id (un flush de cierre en mitad del borrado no lo vuelve a escribir tras `unlink`).
    this.removing.add(id);
    clearTimeout(this.saveTimers.get(id));
    this.saveTimers.delete(id);
    const removal = this.removeFile(id, file, beforeUnlink);
    this.removals.set(id, removal);
    try {
      await removal;
    } finally {
      if (this.removals.get(id) === removal) this.removals.delete(id);
    }
  }

  private async removeFile(id: string, file: string, beforeUnlink?: () => void): Promise<void> {
    try {
      const info = await this.fileInfo(id);
      if (!info?.regular) throw new Error(`el documento "${id}" no existe`);
      await this.loading.get(id)?.catch(() => {});
      while (this.writes.has(id)) await this.writes.get(id)!.catch(() => {});
      // Otra vez justo antes: un enlace colado entre medias no se sigue (unlink quitaría el enlace, no el destino).
      const again = await lstat(file).catch(() => null);
      if (!again?.isFile()) throw new Error(`el documento "${id}" no existe`);
      if (id === this.active) throw new Error("no se puede borrar el documento activo; abre otro antes");
      beforeUnlink?.();
      await unlink(file);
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
    this.redoStack.delete(id);
    this.dirty.delete(id);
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
    if (template !== "blank" && template !== "starter" && !kitById(template)) {
      throw new Error(`plantilla desconocida "${template}"; usa blank, starter o ${Object.keys(KITS).join(", ")}`);
    }
    const existing = new Set(await this.fileIds());
    const base = slugify(name);
    let id = base;
    for (let n = 2; existing.has(id) || this.docs.has(id) || this.allocatedIds.has(id); n++) id = `${base}-${n}`;
    const doc = template === "blank" ? blankDocument(name) : template === "starter" ? starterDocument(name) : kitDocument(template, name);
    this.allocatedIds.add(id);
    this.docs.set(id, doc);
    try { await this.write(id, doc); }
    catch (err) { this.docs.delete(id); this.allocatedIds.delete(id); throw err; }
    return id;
  }

  async activate(id: string) {
    await this.get(id);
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
  async commitIf(id: string, expected: JavDocument, next: JavDocument, info: CommitInfo): Promise<boolean> {
    await this.get(id);
    const current = this.docs.get(id);
    if (!current || current !== expected) return false;
    this.apply(id, current, next, info);
    return true;
  }

  /** Síncrono a propósito: `commitIf` depende de que nada se intercale entre leer y sustituir. */
  private apply(id: string, prev: JavDocument, next: JavDocument, info: CommitInfo) {
    const undo = this.undoStack.get(id) ?? [];
    undo.push(prev);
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

  undo(id: string, agent: string): boolean {
    return this.travel(id, this.undoStack, this.redoStack, agent, "Deshacer");
  }

  redo(id: string, agent: string): boolean {
    return this.travel(id, this.redoStack, this.undoStack, agent, "Rehacer");
  }

  private travel(
    id: string,
    from: Map<string, JavDocument[]>,
    to: Map<string, JavDocument[]>,
    agent: string,
    label: string,
  ): boolean {
    if (this.removing.has(id)) return false;
    const stack = from.get(id);
    const current = this.docs.get(id);
    if (!stack?.length || !current) return false;
    const target = stack.pop()!;
    const other = to.get(id) ?? [];
    other.push(current);
    to.set(id, other);
    this.replace(id, target);
    this.log({ agent, summary: label, nodeIds: [], docId: id });
    this.emitCommitted({ docId: id, prev: current, next: target, agent, summary: label, via: label === "Deshacer" ? "undo" : "redo" });
    return true;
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

  private scheduleSave(id: string) {
    this.dirty.add(id);
    if (this.removing.has(id)) return;
    clearTimeout(this.saveTimers.get(id));
    this.saveTimers.set(
      id,
      setTimeout(() => {
        this.saveTimers.delete(id);
        const doc = this.docs.get(id);
        if (doc) this.write(id, doc).catch((err) => console.error(`[jav] no se pudo guardar ${id}:`, err));
      }, 250),
    );
  }

  private write(id: string, doc: JavDocument): Promise<void> {
    // Un id que se está borrando no admite guardados nuevos: los ya encolados se drenan antes de `unlink`.
    if (this.removing.has(id)) return Promise.reject(new Error(`el documento "${id}" se está borrando`));
    // Serialize writes to the same temporary file, including shutdown flushes.
    const write = (this.writes.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const file = this.path(id);
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(doc, null, 2) + "\n");
      await rename(tmp, file);
      this.metadata.delete(id);
      if (this.docs.get(id) === doc) this.dirty.delete(id);
    });
    this.writes.set(id, write);
    void write.finally(() => {
      if (this.writes.get(id) === write) this.writes.delete(id);
      this.evictReadCache();
    }).catch(() => {});
    return write;
  }

  async flush() {
    // Cada borrado en curso decide antes: si termina no queda nada que guardar; si falla, lo pendiente se guarda aquí.
    await Promise.all([...this.removals.values()].map((r) => r.catch(() => {})));
    for (const timer of this.saveTimers.values()) clearTimeout(timer);
    this.saveTimers.clear();
    for (const id of this.dirty) {
      const doc = this.docs.get(id);
      if (doc && !this.removing.has(id)) await this.write(id, doc);
    }
    await Promise.all(this.writes.values());
    await this.stateWrite;
  }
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
