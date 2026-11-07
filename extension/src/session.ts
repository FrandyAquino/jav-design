/**
 * Una sesión = un servidor de Jav Design propio para UN documento abierto en el IDE.
 *
 * - Carpeta temporal 0700 (`jav-ide-*`) con `docs/documento.jav` (copia del archivo), adjuntos y ajustes privados
 *   vacíos: nada de `documents/` ni de `~/.jav-design` del usuario (salvo la caché de fuentes de la extensión).
 * - Historial (deshacer/rehacer y versiones): con `historyKey`, en la carpeta privada y duradera del documento dentro
 *   del `globalStorage` (`durableHistory.ts`), que sobrevive al cierre; sin clave u ocupado por otra sesión, en la
 *   carpeta temporal (solo dura la sesión).
 * - Proceso hijo con `fork` (Node del propio host con `ELECTRON_RUN_AS_NODE`) y canal IPC: el puente
 *   (`src/server/ide/bridge.ts`) da instantáneas consistentes, sustituciones atómicas y el `frame-ancestors`.
 * - Puerto libre de loopback, `JAV_INSTANCE_ID` único y comprobado en `/api/health`, arranque acotado y cancelable.
 * - Apagado: SIGTERM al grupo (el servidor guarda y sale), SIGKILL al grupo si tarda, y borrado de la carpeta.
 */
import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimHistory, type HistoryClaim } from "./durableHistory.ts";

export const SESSION_DOC_ID = "documento";
export const MAX_DOC_BYTES = 50 * 1024 * 1024;
const START_TIMEOUT_MS = 20_000;
const STOP_GRACE_MS = 5_000;
const REQUEST_TIMEOUT_MS = 30_000;
const PORT_ATTEMPTS = 3;

export interface SessionPaths {
  /** `server.mjs` y `mcp.mjs` empaquetados. */
  serverDir: string;
  /** Editor compilado (`dist/` de Vite). */
  editorDir: string;
  /** Almacenamiento global de la extensión: caché de fuentes e historial duradero por documento. */
  storageDir: string;
}

export interface SessionOptions {
  /** Clave del documento (`historyKey`): su historial persiste entre sesiones. Sin ella, solo dura esta sesión. */
  historyKey?: string;
}

/**
 * Dónde vive el historial de la sesión: `durable` (carpeta del documento en `globalStorage`), `session` (temporal,
 * sin identidad estable) o `busy` (otra ventana o proceso tiene abierto el mismo documento: temporal y se avisa).
 */
export type HistoryMode = "durable" | "session" | "busy";

export interface ChangedEvent {
  revision: string;
  own: boolean;
  via: string;
}

export interface SessionExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Tras el plazo de gracia se mandó SIGKILL (el apagado no guardó a tiempo). */
  forced: boolean;
}

export interface ReplaceResult {
  changed: boolean;
  revision: string;
  /** La revisión esperada ya no era la actual: no se sustituyó nada. */
  stale?: boolean;
}

export interface SessionStatus {
  editors: number;
  docId: string;
  active: string;
  revision: string;
  frameAncestors: string[];
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/** Variables del host que el servidor puede heredar (agentes del chat necesitan PATH/HOME); nada de claves ni JAV_*. */
const INHERITED_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ", "SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"];

export function sessionEnv(base: NodeJS.ProcessEnv, extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of INHERITED_ENV) if (typeof base[key] === "string") env[key] = base[key];
  return { ...env, ...extra };
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => (port ? resolve(port) : reject(new Error("sin puerto libre"))));
    });
  });
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Señal al grupo de procesos (servidor + agentes/Chrome que lance); en Windows, al proceso. */
function signalTree(pid: number, signal: NodeJS.Signals) {
  try {
    if (process.platform === "win32") process.kill(pid, signal);
    else process.kill(-pid, signal);
  } catch {
    // Ya no existe.
  }
}

export class Session extends EventEmitter {
  private seq = 0;
  private pending = new Map<number, Pending>();
  private exited = false;
  private disposing: Promise<void> | null = null;
  private logTail: string[] = [];
  private exitState: SessionExit | null = null;
  private forcedKill = false;

  private constructor(
    readonly dir: string,
    readonly port: number,
    readonly instanceId: string,
    private child: ChildProcess,
    readonly historyMode: HistoryMode = "session",
    private claim: HistoryClaim | null = null,
  ) {
    super();
    child.on("message", (m) => this.onMessage(m));
    child.on("exit", (code, signal) => {
      this.exited = true;
      this.exitState = { code, signal, forced: this.forcedKill };
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error("el servidor del documento se detuvo"));
      }
      this.pending.clear();
      this.emit("exit", code, signal);
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8");
      stream?.on("data", (chunk: string) => this.log(chunk));
    }
  }

  get pid(): number {
    return this.child.pid ?? 0;
  }

  get running(): boolean {
    return !this.exited;
  }

  /** Cómo terminó el servidor (diagnóstico): código, señal y si hizo falta SIGKILL. `null` mientras vive. */
  get exit(): SessionExit | null {
    return this.exitState ? { ...this.exitState } : null;
  }

  /** Últimas líneas del servidor, sin la ruta de la carpeta temporal ni la del historial. */
  get logs(): string[] {
    return [...this.logTail];
  }

  private log(chunk: string) {
    for (const line of chunk.split(/\r?\n/)) {
      if (!line) continue;
      let clean = line.split(this.dir).join("<sesión>");
      if (this.claim) clean = clean.split(this.claim.dataDir).join("<historial>");
      this.logTail.push(clean.slice(0, 500));
      if (this.logTail.length > 200) this.logTail.shift();
    }
  }

  /** Arranca un servidor para `text` (contenido del `.jav`). Lanza (y limpia) si no responde a tiempo o se cancela. */
  static async start(paths: SessionPaths, text: string, signal?: AbortSignal, options: SessionOptions = {}): Promise<Session> {
    if (Buffer.byteLength(text) > MAX_DOC_BYTES) throw new Error("el documento es demasiado grande (máx. 50 MB)");
    const dir = await mkdtemp(join(tmpdir(), "jav-ide-"));
    let claim: HistoryClaim | null = null;
    let historyMode: HistoryMode = "session";
    try {
      if (options.historyKey) {
        const claimed = await claimHistory(paths.storageDir, options.historyKey);
        if (claimed.kind === "ok") {
          claim = claimed.claim;
          historyMode = "durable";
        } else {
          historyMode = "busy";
        }
      }
      const docs = join(dir, "docs");
      await mkdir(docs, { mode: 0o700 });
      for (const sub of ["private", "skills", "shares", "exports", "models"]) await mkdir(join(dir, sub), { mode: 0o700 });
      await writeFile(join(docs, `${SESSION_DOC_ID}.jav`), text, { mode: 0o600 });
      let lastError: Error = new Error("no se pudo iniciar el servidor");
      for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt++) {
        if (signal?.aborted) throw new Error("apertura cancelada");
        const port = await freePort();
        const instanceId = `jav-ide-${randomBytes(12).toString("hex")}`;
        const child = fork(join(paths.serverDir, "server.mjs"), [], {
          execPath: process.execPath,
          execArgv: [],
          cwd: dir,
          detached: process.platform !== "win32",
          stdio: ["ignore", "pipe", "pipe", "ipc"],
          serialization: "json",
          env: sessionEnv(process.env, {
            ELECTRON_RUN_AS_NODE: "1",
            JAV_PORT: String(port),
            JAV_INSTANCE_ID: instanceId,
            JAV_IDE_DOC: SESSION_DOC_ID,
            JAV_DOCS_DIR: docs,
            JAV_DIST_DIR: paths.editorDir,
            JAV_MCP_BUNDLE: join(paths.serverDir, "mcp.mjs"),
            JAV_PRIVATE_DIR: join(dir, "private"),
            JAV_SKILLS_DIR: join(dir, "skills"),
            JAV_SHARES_DIR: join(dir, "shares"),
            JAV_EXPORT_SANDBOX: join(dir, "exports"),
            JAV_MODELS_DIR: join(dir, "models"),
            ...(claim ? { JAV_IDE_HISTORY_DIR: claim.dataDir } : {}),
            JAV_FONTS_CACHE_DIR: join(paths.storageDir, "fonts"),
            // Lanzar agentes desde fuera e importar webs con Chrome no forman parte del editor del IDE.
            JAV_SPAWN: "0",
            JAV_WEB_IMPORT: "0",
          }),
        });
        const session = new Session(dir, port, instanceId, child, historyMode, claim);
        try {
          await session.waitReady(signal);
          if (claim && child.pid) await claim.setServerPid(child.pid);
          return session;
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
          // Sin soltar el historial: el siguiente intento lo reutiliza; si no hay más, se suelta abajo.
          await session.stopProcess();
          if (signal?.aborted) throw new Error("apertura cancelada");
          // Puerto ocupado entre la sonda y el arranque: otro intento con otro puerto.
          if (!/código 1\b/.test(lastError.message)) break;
        }
      }
      throw lastError;
    } catch (err) {
      await claim?.release();
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }

  private async waitReady(signal?: AbortSignal) {
    let ready = false;
    const onReady = () => {
      ready = true;
    };
    this.once("ready", onReady);
    const deadline = Date.now() + START_TIMEOUT_MS;
    try {
      while (Date.now() < deadline) {
        if (signal?.aborted) throw new Error("apertura cancelada");
        if (this.exited) throw new Error(`el servidor terminó con código ${this.child.exitCode ?? "?"}: ${this.logTail.slice(-3).join(" · ")}`);
        if (ready && (await this.healthy())) return;
        await delay(60);
      }
      throw new Error("el servidor del documento no respondió a tiempo");
    } finally {
      this.off("ready", onReady);
    }
  }

  private async healthy(): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (!res.ok) return false;
      const body = (await res.json()) as { instance?: unknown; app?: unknown };
      return body.app === "Jav Design" && body.instance === this.instanceId;
    } catch {
      return false;
    }
  }

  private onMessage(raw: unknown) {
    if (!raw || typeof raw !== "object") return;
    const m = raw as Record<string, unknown>;
    if (m.t === "ready") {
      this.emit("ready");
    } else if (m.t === "changed" && typeof m.revision === "string" && typeof m.own === "boolean") {
      this.emit("changed", { revision: m.revision, own: m.own, via: typeof m.via === "string" ? m.via : "commit" } satisfies ChangedEvent);
    } else if (m.t === "reply" && typeof m.rid === "number") {
      const p = this.pending.get(m.rid);
      if (!p) return;
      this.pending.delete(m.rid);
      clearTimeout(p.timer);
      if (m.ok === true) p.resolve(m.result);
      else p.reject(new Error(typeof m.error === "string" ? m.error : "error del servidor"));
    }
  }

  private request<T>(message: Record<string, unknown>): Promise<T> {
    if (this.exited || !this.child.connected) return Promise.reject(new Error("el servidor del documento no está en marcha"));
    const rid = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new Error("el servidor del documento no respondió a tiempo"));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(rid, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.child.send({ ...message, rid }, (err) => {
        if (!err || !this.pending.delete(rid)) return;
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  /** Texto canónico del documento tal como está ahora en el servidor (memoria, bajo su candado). */
  snapshot(): Promise<{ text: string; revision: string }> {
    return this.request({ t: "snapshot" });
  }

  /**
   * Sustituye el documento (revertir o recarga externa): validado, un commit deshacible, sin marcarlo sucio.
   * `expectedRevision` (obligatoria para `external`): solo si el servidor sigue en esa revisión, comprobado bajo el
   * candado del documento; si no, `{ changed: false, stale: true }` y el documento vivo queda intacto.
   */
  replace(text: string, reason: "revert" | "external", expectedRevision?: string): Promise<ReplaceResult> {
    if (Buffer.byteLength(text) > MAX_DOC_BYTES) return Promise.reject(new Error("el documento es demasiado grande (máx. 50 MB)"));
    return this.request({ t: "replace", text, reason, ...(expectedRevision !== undefined ? { expectedRevision } : {}) });
  }

  allowFrame(origins: string[]): Promise<{ frameAncestors: string[] }> {
    return this.request({ t: "frame", origins });
  }

  status(): Promise<SessionStatus> {
    return this.request({ t: "status" });
  }

  /** Solo pruebas: manda un mensaje crudo (mal formado) y devuelve la respuesta o el error. */
  rawRequest(message: Record<string, unknown>): Promise<unknown> {
    return this.request(message);
  }

  private async stopProcess() {
    const pid = this.child.pid;
    if (!pid || this.exited) return;
    signalTree(pid, "SIGTERM");
    const deadline = Date.now() + STOP_GRACE_MS;
    while (!this.exited && Date.now() < deadline) await delay(50);
    if (!this.exited) {
      this.forcedKill = true;
      signalTree(pid, "SIGKILL");
    }
    // El grupo (agentes, Chrome) también: tras SIGTERM del servidor pueden quedar hijos.
    signalTree(pid, "SIGKILL");
    const killDeadline = Date.now() + 2000;
    while (alive(pid) && Date.now() < killDeadline) await delay(50);
  }

  /**
   * Apaga el servidor (que guarda documento e historial al salir), suelta el historial duradero (sin borrarlo) y
   * elimina la carpeta temporal. Idempotente.
   */
  dispose(): Promise<void> {
    this.disposing ??= (async () => {
      try {
        if (this.child.connected) this.child.disconnect();
      } catch {
        // Canal ya cerrado.
      }
      await this.stopProcess();
      // Solo cuando el proceso ya salió (o se mató): un servidor que aún guarda sigue siendo el dueño.
      if (!this.child.pid || !alive(this.child.pid)) await this.claim?.release();
      await rm(this.dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      this.removeAllListeners("changed");
    })();
    return this.disposing;
  }
}
