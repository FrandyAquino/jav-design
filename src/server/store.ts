import { EventEmitter } from "node:events";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { slugify } from "../core/id.ts";
import { cloneDocumentData } from "../core/clone.ts";
import { repairDocument, validateDocument } from "../core/schema.ts";
import { KITS, kitById, kitDocument } from "../core/kits/index.ts";
import { blankDocument, starterDocument } from "../core/starter.ts";
import type { JavDocument, Variable } from "../core/types.ts";

export interface Activity {
  id: number;
  at: string;
  agent: string;
  summary: string;
  nodeIds: string[];
  docId: string;
}

export interface DocInfo {
  id: string;
  name: string;
  updatedAt: string;
}

const HISTORY_LIMIT = 100;
const READ_CACHE_LIMIT = 8;
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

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
    const saved = await this.readActive();
    this.active = saved && ids.includes(saved) ? saved : ids.includes("jav-starter") ? "jav-starter" : ids[0];
  }

  /** El documento activo se guarda aparte para que un reinicio del servidor no vuelva al de por defecto. */
  private get stateFile() {
    return join(this.dir, ".jav-state.json");
  }

  private async readActive(): Promise<string | null> {
    try {
      const { active } = JSON.parse(await readFile(this.stateFile, "utf8")) as { active?: unknown };
      return typeof active === "string" && ID_RE.test(active) ? active : null;
    } catch {
      return null;
    }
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
        out.push({ id, name: cached.name, updatedAt: cached.meta.updatedAt });
        continue;
      }
      try {
        const info = await stat(this.path(id));
        const signature = `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
        const known = this.metadata.get(id);
        if (known?.signature === signature) { out.push({ ...known.info }); continue; }
        // Validate external files as before, but do not retain their nodes/images just to list them.
        const doc = await this.readDocument(id);
        const entry = { id, name: doc.name, updatedAt: doc.meta.updatedAt };
        this.metadata.set(id, { signature, info: entry });
        out.push({ ...entry });
      } catch {
        this.metadata.delete(id);
        // Invalid/deleted documents are omitted, as in the original listing.
      }
    }
    return out;
  }

  async get(id = this.active): Promise<JavDocument> {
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

  private async readDocument(id: string): Promise<JavDocument> {
    let raw: string;
    try {
      raw = await readFile(this.path(id), "utf8");
    } catch {
      throw new Error(`el documento "${id}" no existe; usa jav_list_documents`);
    }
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
    writeFile(this.stateFile, JSON.stringify({ active: id }) + "\n").catch(() => {});
  }

  async commit(id: string, next: JavDocument, info: { agent: string; summary: string; nodeIds: string[] }) {
    const prev = await this.get(id);
    const undo = this.undoStack.get(id) ?? [];
    undo.push(prev);
    if (undo.length > HISTORY_LIMIT) undo.shift();
    this.undoStack.set(id, undo);
    this.redoStack.set(id, []);
    this.replace(id, next);
    this.log({ ...info, docId: id });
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
    const stack = from.get(id);
    const current = this.docs.get(id);
    if (!stack?.length || !current) return false;
    const target = stack.pop()!;
    const other = to.get(id) ?? [];
    other.push(current);
    to.set(id, other);
    this.replace(id, target);
    this.log({ agent, summary: label, nodeIds: [], docId: id });
    return true;
  }

  async setVariables(id: string, patch: Record<string, Variable | null>, agent: string) {
    const doc = cloneDocumentData(await this.get(id));
    for (const [name, value] of Object.entries(patch)) {
      if (value === null) delete doc.variables[name];
      else doc.variables[name] = value;
    }
    doc.meta.updatedAt = new Date().toISOString();
    await this.commit(id, doc, { agent, summary: `Variables: ${Object.keys(patch).join(", ")}`, nodeIds: [] });
  }

  private replace(id: string, doc: JavDocument) {
    this.docs.set(id, doc);
    this.scheduleSave(id);
    this.emit("change", id, doc);
  }

  private log(entry: Omit<Activity, "id" | "at">) {
    const full: Activity = { ...entry, id: ++this.activitySeq, at: new Date().toISOString() };
    this.activity.push(full);
    if (this.activity.length > 60) this.activity.shift();
    this.emit("activity", full);
  }

  private scheduleSave(id: string) {
    this.dirty.add(id);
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
    for (const timer of this.saveTimers.values()) clearTimeout(timer);
    this.saveTimers.clear();
    for (const id of this.dirty) {
      const doc = this.docs.get(id);
      if (doc) await this.write(id, doc);
    }
    await Promise.all(this.writes.values());
  }
}
