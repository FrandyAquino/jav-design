import { createHash } from "node:crypto";
import { lstat, mkdir, opendir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type Database from "libsql";
import { documentNameProblem, isDocumentId } from "../../core/model/documentName.ts";
import type { DocStore } from "./documents.ts";
import { statSig } from "./historyFiles.ts";
import { HOME_KIT_IDS, HOME_SYSTEMS, type HomeFacts } from "./homeMetadata.ts";
import { homeTargetsSchema, MAX_HOME_PROJECTS, MAX_SEARCH_RESULTS, type HomeTargets } from "./homeSearch.ts";

const MAX_ENTRIES = 8192;
const factsSchema = z.object({
  pages: z.number().int().positive(), screens: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime().optional(),
  width: z.number().positive().optional(), height: z.number().positive().optional(),
  kits: z.array(z.enum(HOME_KIT_IDS)).max(HOME_KIT_IDS.length),
}).strict().nullable();

interface FileVersion { id: string; signature: string; updatedAt: string }
interface Indexed { signature: string; facts: HomeFacts | null; name?: string; search?: HomeTargets }
interface SearchProject { id: string; updatedAt: string; entries: HomeTargets["entries"] }
interface HomeProject {
  id: string; updatedAt: string; pages: number | null; screens: number | null;
  kits: string[] | null; width?: number; height?: number;
}
interface HomeSummary {
  projects: HomeProject[];
  systems: { id: string; name: string; components: number; usedBy: number | null }[];
  folder: string;
}

function folderLabel(dir: string) {
  const label = basename(resolve(dir));
  return resolve(dir) !== homedir() && /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,47}$/u.test(label) ? label : "Documentos";
}

/** El id desempata para que el recorte no dependa del orden en que el sistema enumera la carpeta. */
function newestFirst(a: { id: string; updatedAt: string }, b: { id: string; updatedAt: string }) {
  return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
}

/** Solo se inspeccionan nombres y stat durante la consulta. Los archivos fríos se validan de uno en uno. */
export class HomeIndex {
  private readonly entries = new Map<string, Indexed>();
  private readonly changed = new Set<string>();
  private database?: Database.Database;
  private opened?: Promise<void>;
  private query?: Promise<HomeSummary>;
  private nextQuery?: Promise<HomeSummary>;
  private background?: Promise<void>;
  private search?: { readers: number; controller: AbortController; result: Promise<{ projects: SearchProject[]; complete: boolean }> };
  private stopped = false;

  constructor(private readonly store: Pick<DocStore, "dir" | "list" | "maxFileBytes" | "cachedHomeFacts" | "readHomeFacts">,
    private readonly privateDir: string) {}

  private async open() {
    try {
      const dir = resolve(this.privateDir, "home-index");
      await mkdir(dir, { recursive: true, mode: 0o700 });
      if (!(await lstat(dir)).isDirectory()) return;
      // El nombre incluye la versión del formato y separa directorios sin almacenar sus rutas.
      const workspace = createHash("sha256").update(resolve(this.store.dir)).digest("hex");
      const file = join(dir, `v4-${workspace}.db`);
      for (const suffix of ["", "-journal", "-wal", "-shm"]) {
        const st = await lstat(file + suffix).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "ENOENT") throw err;
        });
        if (st && (!st.isFile() || st.nlink !== 1)) return;
      }
      const { default: LocalDatabase } = await import("libsql");
      const db = this.database = new LocalDatabase(file);
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, version TEXT NOT NULL, facts TEXT NOT NULL, name TEXT)");
      db.exec("CREATE TABLE IF NOT EXISTS search_targets (id TEXT PRIMARY KEY, version TEXT NOT NULL, targets TEXT NOT NULL)");
      const rows = db.prepare("SELECT id, version, facts, name FROM projects WHERE (name IS NULL OR length(name)<=120) AND length(id)<=128 AND length(version)<=160 AND length(facts)<=2048 LIMIT ?").all(MAX_HOME_PROJECTS);
      for (const row of rows) {
        const { id, version, facts, name } = row as Record<string, unknown>;
        if (!isDocumentId(id) || typeof version !== "string" || typeof facts !== "string") continue;
        try {
          const parsed = factsSchema.safeParse(JSON.parse(facts));
          if (parsed.success) this.entries.set(id, { signature: version, facts: parsed.data, name: typeof name === "string" && !documentNameProblem(name) ? name : undefined });
        } catch { /* La siguiente lectura del documento reconstruye la fila. */ }
      }
    } catch { this.disconnect(); }
  }

  private disconnect() {
    try { this.database?.close(); } catch { /* Índice prescindible. */ }
    this.database = undefined;
  }

  /** Solo reutilizamos el nombre en el listado del WS. Nunca se confía en el índice para abrir o publicar. */
  async listForEditor() {
    await (this.opened ??= this.open());
    return this.store.list((id, signature) => {
      const entry = this.entries.get(id);
      return entry?.signature === signature && entry.name && entry.facts?.updatedAt
        ? { id, name: entry.name, updatedAt: entry.facts.updatedAt } : undefined;
    });
  }

  private remember(file: FileVersion, facts: HomeFacts | null, name?: string, search?: HomeTargets) {
    const known = this.entries.get(file.id);
    if (known?.signature === file.signature) {
      if ((!name || known.name === name) && (!search || known.search === search)) return;
      name ??= known.name;
      search ??= known.search;
    }
    this.entries.set(file.id, { signature: file.signature, facts, name, search });
    if (this.database) this.changed.add(file.id);
  }

  // Una transacción breve para todo el lote. Si otro proceso escribe, conservamos las filas pendientes.
  private persist() {
    const db = this.database;
    if (!db || !this.changed.size) return;
    try {
      const save = db.prepare("INSERT OR REPLACE INTO projects (id, version, facts, name) VALUES (?, ?, ?, ?)");
      const remove = db.prepare("DELETE FROM projects WHERE id=?");
      const saveTargets = db.prepare("INSERT OR REPLACE INTO search_targets (id,version,targets) VALUES (?,?,?)");
      const removeTargets = db.prepare("DELETE FROM search_targets WHERE id=? AND version IS NOT ?");
      db.transaction(() => {
        for (const id of this.changed) {
          const entry = this.entries.get(id);
          if (entry) save.run(id, entry.signature, JSON.stringify(entry.facts), entry.name ?? null);
          else remove.run(id);
          if (entry?.search) saveTargets.run(id, entry.signature, JSON.stringify(entry.search));
          else removeTargets.run(id, entry?.signature ?? null);
        }
      }).immediate();
      this.changed.clear();
    } catch (cause) {
      if (cause instanceof Error && /busy|locked/i.test(cause.message)) return;
      this.disconnect();
      this.changed.clear();
    }
  }

  private async version(id: string): Promise<FileVersion | null> {
    const stat = await lstat(join(this.store.dir, id + ".jav")).catch(() => null);
    return stat?.isFile() && stat.size <= this.store.maxFileBytes
      ? { id, signature: statSig(stat), updatedAt: stat.mtime.toISOString() } : null;
  }

  private async inventory(signal?: AbortSignal) {
    const ids: string[] = [];
    const dir = await opendir(this.store.dir).catch(() => null);
    if (!dir) throw new Error("No se pudo consultar la carpeta de proyectos.");
    let inspected = 0, complete = true;
    for await (const entry of dir) {
      if (++inspected > MAX_ENTRIES) { complete = false; break; }
      if (!entry.isFile() || !entry.name.endsWith(".jav")) continue;
      const id = entry.name.slice(0, -4);
      if (isDocumentId(id)) ids.push(id);
    }
    const files: FileVersion[] = [];
    for (let i = 0; i < ids.length; i += 16) {
      signal?.throwIfAborted();
      const batch = await Promise.all(ids.slice(i, i + 16).map(id => this.version(id)));
      for (const file of batch) if (file) files.push(file);
    }
    // Recortar antes de conocer las fechas dejaría fuera proyectos recién guardados.
    files.sort(newestFirst);
    if (files.length > MAX_HOME_PROJECTS) { files.length = MAX_HOME_PROJECTS; complete = false; }
    const present = new Set(files.map(file => file.id));
    for (const id of this.entries.keys()) if (!present.has(id)) {
      this.entries.delete(id);
      if (this.database) this.changed.add(id);
    }
    return { files, complete };
  }

  private async fill(files: FileVersion[]) {
    for (const file of files) {
      // Ceder antes de leer también el primero: la petición puede enviar su respuesta inmediatamente.
      await delay(5);
      if (this.stopped) return;
      try {
        if (this.entries.get(file.id)?.signature === file.signature) continue;
        const cached = this.store.cachedHomeFacts(file.id, file.signature);
        if (cached?.pending) continue;
        const metadata = cached ?? await this.store.readHomeFacts(file.id, file.signature);
        if (!this.stopped && (await this.version(file.id))?.signature === file.signature) {
          this.remember(file, metadata?.facts ?? null, cached?.name, metadata?.search);
        }
      } catch { /* Archivo retirado, ocupado o reemplazado. Se reintenta en otra consulta. */ }
    }
  }

  private storedTargets(file: FileVersion, row: Indexed) {
    if (row.search || !this.database) return row.search;
    try {
      // Inicio y el listado WS nunca hidratan todas las etiquetas al abrir la base.
      const saved = this.database.prepare("SELECT targets FROM search_targets WHERE id=? AND version=? AND length(CAST(targets AS BLOB))<=65536")
        .get(file.id, file.signature) as { targets?: unknown } | undefined;
      if (typeof saved?.targets === "string") {
        const parsed = homeTargetsSchema.safeParse(JSON.parse(saved.targets));
        if (parsed.success) row.search = parsed.data;
      }
    } catch { /* Fila descartable: se vuelve a proyectar el documento. */ }
    return row.search;
  }

  private async projectTargets(file: FileVersion) {
    const live = this.store.cachedHomeFacts(file.id, file.signature);
    if (live?.search) {
      if (!live.pending) this.remember(file, live.facts, live.name, live.search);
      return { updatedAt: live.facts.updatedAt, search: live.search };
    }
    const row = this.entries.get(file.id);
    if (row?.signature === file.signature) {
      if (!row.facts) return null;
      const search = this.storedTargets(file, row);
      if (search) return { updatedAt: row.facts.updatedAt, search };
    }
    const read = await this.store.readHomeFacts(file.id, file.signature);
    if ((await this.version(file.id))?.signature !== file.signature) throw new Error("El proyecto cambió durante la búsqueda.");
    const current = this.store.cachedHomeFacts(file.id, file.signature);
    if (current?.pending && current.search) return { updatedAt: current.facts.updatedAt, search: current.search };
    this.remember(file, read?.facts ?? null, current?.name ?? read?.name, read?.search);
    return read && { updatedAt: read.facts.updatedAt, search: read.search };
  }

  async searchIndex(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.stopped) throw new Error("Índice cerrado.");
    if (!this.search || this.search.controller.signal.aborted) {
      const controller = new AbortController();
      const result = this.collectTargets(controller.signal).finally(() => {
        if (this.search?.controller === controller) this.search = undefined;
      });
      this.search = { readers: 0, controller, result };
    }
    const batch = this.search;
    batch.readers++;
    // El cierre de un editor no interrumpe la consulta que aún necesita otro.
    const release = () => { if (--batch.readers === 0) batch.controller.abort(); };
    signal?.addEventListener("abort", release, { once: true });
    try {
      const result = await batch.result;
      signal?.throwIfAborted();
      return result;
    } finally {
      signal?.removeEventListener("abort", release);
      if (!signal?.aborted) release();
    }
  }

  private async collectTargets(signal: AbortSignal) {
    await (this.opened ??= this.open());
    const inventory = await this.inventory(signal);
    let complete = inventory.complete, remaining = MAX_SEARCH_RESULTS;
    const projects: SearchProject[] = [];
    for (const file of inventory.files) {
      signal.throwIfAborted();
      if (!remaining || this.stopped) { complete = false; break; }
      try {
        const data = await this.projectTargets(file);
        if (!data) continue;
        const { entries } = data.search;
        if (!data.search.complete || entries.length > remaining) complete = false;
        const selected = entries.slice(0, remaining);
        projects.push({ id: file.id, updatedAt: data.updatedAt ?? file.updatedAt, entries: selected });
        remaining -= selected.length;
      } catch { complete = false; }
    }
    this.persist();
    return { projects, complete };
  }

  summary(): Promise<HomeSummary> {
    // Las peticiones que llegan durante una consulta comparten una segunda lectura. El
    // inventario debe volver a observar los archivos, incluso si el primer listado sigue en curso.
    if (this.query) {
      return this.nextQuery ??= this.query.catch(() => undefined).then(() => {
        this.nextQuery = undefined;
        return this.summary();
      });
    }
    return this.query = this.collect().finally(() => { this.query = undefined; });
  }

  private async collect(): Promise<HomeSummary> {
    await (this.opened ??= this.open());
    const { files, complete } = await this.inventory();
    const projects: HomeProject[] = [], missing: FileVersion[] = [];
    for (const file of files) {
      const live = this.store.cachedHomeFacts(file.id, file.signature);
      if (live && !live.pending) this.remember(file, live.facts, live.name, live.search);
      const row = this.entries.get(file.id);
      const facts = live ? live.facts : row?.signature === file.signature ? row.facts : undefined;
      if (facts === null) continue; // Archivo validado como ilegible en esta versión.
      const { id, updatedAt } = file;
      if (facts) projects.push({ id, updatedAt, ...facts });
      else {
        projects.push({ id, updatedAt, pages: null, screens: null, kits: null });
        missing.push(file);
      }
    }
    this.persist();
    if (missing.length && !this.background && !this.stopped) {
      this.background = this.fill(missing).finally(() => { this.persist(); this.background = undefined; });
    }
    const systems = HOME_SYSTEMS.map(system => ({ ...system, usedBy: complete && !missing.length
      ? projects.filter(project => project.kits?.includes(system.id)).length : null }));
    return { projects: projects.sort(newestFirst),
      systems, folder: folderLabel(this.store.dir) };
  }

  async close() {
    this.stopped = true;
    await this.query?.catch(() => {});
    await this.nextQuery?.catch(() => {});
    this.search?.controller.abort();
    await this.search?.result.catch(() => {});
    await this.background;
    this.persist();
    this.disconnect();
  }
}
