// Orquestación de `jav` (Sprint 7 · R4): entrada protegida → runtime aislado → importación validada → (agente) →
// (imagen) → salidas atómicas → limpieza. Pase lo que pase (error, tiempo, señal) se cierran sesión, Chrome y
// servidor y se borra la carpeta temporal; el resultado dice qué se limpió.
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ChatThread } from "../../core/agents/chat.ts";
import { repairDocument, validateDocument } from "../../core/model/schema.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { privateDirOf } from "../assets/settings.ts";
import { API_PROFILES_FILE } from "../agents/api/profileStore.ts";
import { type AgentChoice, agentOutcome, chooseAgent, lastText, sendMessage, toolsUsed } from "./agent.ts";
import type { CliOptions, ImageFormat } from "./args.ts";
import { type EditorBrowser, launchEditor } from "./browser.ts";
import { CliError, errorText } from "./errors.ts";
import { assertDistinct, checkOutput, currentHash, type InputFile, type OutputTarget, readInput, readPromptFile, sha256, writeAtomic, type WrittenFile } from "./files.ts";
import { decodeImage, pngSize } from "./image.ts";
import { assertLayout, type IsolatedDirs, processAlive, runtimeLayout, type RuntimeLayout, type ServerProcess, startServer } from "./runtime.ts";
import { type CliSession, connectSession } from "./session.ts";

export const CLI_AGENT = "Jav CLI";
/** Tope del encargo leído de stdin. */
const MAX_STDIN_PROMPT = 2 * 1024 * 1024;
const MAX_RPC_BODY = 19 * 1024 * 1024;
/** Tope del archivo de perfiles por API (mismo que `profileStore.ts`). */
const MAX_PROFILES_BYTES = 64 * 1024;

export interface RunContext {
  options: CliOptions;
  env: NodeJS.ProcessEnv;
  /** Señales (SIGINT/SIGTERM) y tiempo total: `reason` es el `CliError` con el que se sale. */
  signal: AbortSignal;
  log: (m: string) => void;
  readStdin?: (signal: AbortSignal) => Promise<string>;
  layout?: RuntimeLayout;
}

export interface Cleanup {
  session: boolean;
  browser: { exited: boolean; profileRemoved: boolean } | null;
  server: { exited: boolean; forced: boolean } | null;
  tempRemoved: boolean;
  /** Procesos vivos después de limpiar (debería estar vacío). */
  alive: number[];
}

export interface CliResult {
  ok: boolean;
  exitCode: number;
  mode: "agent" | "render" | "convert";
  error?: { code: string; message: string };
  input?: { path: string; bytes: number; sha256: string; unchanged: boolean | null };
  output?: WrittenFile | null;
  image?: (WrittenFile & { format: ImageFormat; width: number | null; height: number | null; scale: number | null }) | null;
  document?: { name: string; pages: number; repaired: string[]; changed: boolean | null };
  agent?: {
    provider: string;
    model: string;
    effort: string | null;
    threadId: string | null;
    status: string;
    reply: string | null;
    tools: { tool: string; ok: boolean }[];
    usage: ChatThread["usage"] | null;
  } | null;
  warnings: string[];
  runtime?: { kind: string; port: number; serverPid: number; chromePid: number | null; blockedRequests: number; blockedSink: number; editorErrors: string[] };
  cleanup?: Cleanup;
  durationMs: number;
}

/** Valida el `.jav` como lo hará el servidor (para fallar con código 3 antes de arrancar nada). */
export function preflightDocument(bytes: Buffer): { name: string; pages: number } {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CliError("input", "entrada: no es UTF-8 válido");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CliError("input", "entrada: no es un documento Jav (JSON inválido)");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new CliError("input", "entrada: no es un documento Jav");
  let doc: JavDocument;
  try {
    doc = validateDocument(structuredClone(parsed), "entrada");
  } catch {
    try {
      const copy = structuredClone(parsed) as JavDocument;
      repairDocument(copy);
      doc = validateDocument(copy, "entrada");
    } catch (e) {
      throw new CliError("input", `entrada: documento Jav no válido (${errorText(e, 300)})`);
    }
  }
  return { name: typeof doc.name === "string" ? doc.name : "", pages: doc.pages.length };
}

/** Texto final del documento, validado otra vez (lo que se escribe siempre es un `.jav` que Jav abre). */
export function documentBytes(doc: JavDocument): Buffer {
  try {
    validateDocument(structuredClone(doc), "resultado");
  } catch (e) {
    throw new CliError("agent", `el documento resultante no es válido (${errorText(e, 300)})`);
  }
  return Buffer.from(`${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

const docHash = (doc: JavDocument) => sha256(JSON.stringify(doc));

async function rpc(origin: string, method: string, params: Record<string, unknown>, signal: AbortSignal, timeoutMs: number): Promise<Record<string, unknown>> {
  const body = JSON.stringify({ method, params });
  if (Buffer.byteLength(body) > MAX_RPC_BODY) throw new CliError("input", "entrada: demasiado grande para importarla una vez codificada");
  let res: Response;
  try {
    res = await fetch(`${origin}/api/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-jav-client": "jav-cli" },
      body,
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
  } catch (e) {
    if (signal.aborted) throw signal.reason;
    throw new CliError("runtime", `el servidor aislado no respondió a ${method} (${errorText(e, 120)})`);
  }
  const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: unknown; error?: unknown } | null;
  if (!json || json.ok !== true) throw new Error(typeof json?.error === "string" ? json.error.slice(0, 600) : `${method} falló (HTTP ${res.status})`);
  return (json.result && typeof json.result === "object" ? json.result : {}) as Record<string, unknown>;
}

/** Espera una promesa o el aborto (tiempo/señal), lo primero que ocurra. */
function race<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Copia SOLO `agent-providers.json` (perfiles y claves por API) a la carpeta privada temporal, de solo lectura respecto
 * al original: sin seguir enlaces, archivo regular ≤ 64 KiB, 0600. Nunca toca `assets.json` ni nada más de la carpeta.
 */
export async function stageProviders(source: string, privateDir: string): Promise<void> {
  let handle;
  try {
    handle = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new CliError("provider", code === "ENOENT" ? "no hay perfiles de proveedores por API (falta agent-providers.json)" : `no se pudo leer el archivo de perfiles (${code === "ELOOP" ? "es un enlace simbólico" : (code ?? "error")})`);
  }
  let bytes: Buffer;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > MAX_PROFILES_BYTES) throw new CliError("provider", "el archivo de perfiles no es un archivo regular o pasa de 64 KiB");
    bytes = Buffer.alloc(st.size);
    let n = 0;
    while (n < bytes.length) {
      const { bytesRead } = await handle.read(bytes, n, bytes.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    bytes = bytes.subarray(0, n);
  } finally {
    await handle.close().catch(() => {});
  }
  await writeFile(join(privateDir, API_PROFILES_FILE), bytes, { mode: 0o600, flag: "wx" });
}

async function readStdinDefault(signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const cleanup = () => {
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("error", onError);
      signal.removeEventListener("abort", onAbort);
      process.stdin.pause();
    };
    const onError = (error: unknown) => { cleanup(); reject(error); };
    const onAbort = () => onError(signal.reason);
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_STDIN_PROMPT) return onError(new CliError("usage", "el encargo de stdin es demasiado grande"));
      chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) reject(new CliError("usage", "el encargo de stdin está vacío"));
      else resolve(text);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    process.stdin.on("data", onData).once("end", onEnd).once("error", onError);
  });
}

export async function runCli(ctx: RunContext): Promise<CliResult> {
  const t0 = Date.now();
  const { options, signal, log } = ctx;
  const mode: CliResult["mode"] = options.prompt !== undefined || options.promptFile !== undefined ? "agent" : options.image ? "render" : "convert";
  const result: CliResult = { ok: false, exitCode: 1, mode, warnings: [], durationMs: 0 };
  let input: InputFile | null = null;
  let tmp: string | null = null;
  let server: ServerProcess | null = null;
  let browser: EditorBrowser | null = null;
  let session: CliSession | null = null;
  let threadId: string | null = null;
  try {
    // 1. Entrada, encargo y salidas: todo lo que puede fallar sin arrancar nada.
    signal.throwIfAborted();
    input = await readInput(options.input);
    result.input = { path: input.path, bytes: input.bytes.length, sha256: input.sha256, unchanged: null };
    const pre = preflightDocument(input.bytes);
    let prompt: string | undefined;
    if (options.promptFile !== undefined) prompt = await readPromptFile(options.promptFile);
    else if (options.prompt === "-") prompt = await race((ctx.readStdin ?? readStdinDefault)(signal), signal);
    else prompt = options.prompt;
    signal.throwIfAborted();
    const outDoc: OutputTarget | null = options.output ? await checkOutput(options.output, input, options.force, "salida") : null;
    const outImage: OutputTarget | null = options.image ? await checkOutput(options.image, input, options.force, "imagen") : null;
    if (outDoc && outImage) assertDistinct(outDoc, outImage);
    const layout = ctx.layout ?? runtimeLayout();
    assertLayout(layout);

    // 2. Carpeta temporal 0700 con todo el estado del runtime.
    tmp = await mkdtemp(join(resolve(tmpdir()), "jav-cli-"));
    await chmod(tmp, 0o700);
    const dirs: IsolatedDirs = {
      root: tmp,
      docs: join(tmp, "documents"),
      privateDir: join(tmp, "private"),
      fonts: join(tmp, "fonts"),
      models: join(tmp, "models"),
      skills: join(tmp, "skills"),
    };
    for (const d of [dirs.docs, dirs.privateDir, dirs.fonts, dirs.models, dirs.skills]) await mkdir(d, { mode: 0o700 });
    if (mode === "agent" && options.provider === "api") {
      const source = options.providersFile !== undefined ? resolve(options.providersFile) : join(privateDirOf(ctx.env), API_PROFILES_FILE);
      await stageProviders(source, dirs.privateDir);
    }

    // 3. Servidor aislado e importación validada (la misma de «Importar…» del editor).
    server = await startServer({ layout, parentEnv: ctx.env, dirs, offlineFonts: options.offlineFonts, signal, log });
    result.runtime = { kind: layout.kind, port: server.port, serverPid: server.pid, chromePid: null, blockedRequests: 0, blockedSink: 0, editorErrors: [] };
    let imported: Record<string, unknown>;
    try {
      imported = await rpc(server.origin, "importDocument", { content: input.bytes.toString("utf8"), name: pre.name || "Documento", agent: CLI_AGENT }, signal, 60_000);
    } catch (e) {
      if (e instanceof CliError || signal.aborted) throw e;
      throw new CliError("input", `entrada: el servidor rechazó el documento (${errorText(e, 300)})`);
    }
    const docId = String(imported.id);
    const repaired = Array.isArray(imported.dropped) ? imported.dropped.map(String).slice(0, 50) : [];
    if (repaired.length) result.warnings.push(`se repararon ${repaired.length} valores no válidos al importar`);

    // 4. Sesión del CLI ANTES que el editor headless (el puente de capturas va al último editor conectado).
    session = await connectSession(server.port, 20_000, signal);
    const before = session.latestDoc();
    if (!before || before.id !== docId) throw new CliError("runtime", "el servidor aislado no abrió el documento importado");
    const beforeHash = docHash(before.doc);
    result.document = { name: before.doc.name, pages: before.doc.pages.length, repaired, changed: null };

    let choice: AgentChoice | null = null;
    if (mode === "agent") choice = chooseAgent(session.providers(), options);

    if (options.browser && (mode === "agent" || outImage)) {
      browser = await launchEditor({
        chromePath: options.chrome,
        env: ctx.env,
        origin: server.origin,
        serverPort: server.port,
        tmpRoot: tmp,
        noSandbox: options.chromeNoSandbox,
        readyMs: 45_000,
        signal,
        log,
      });
      result.runtime.chromePid = browser.pid;
    }

    // 5. Agente: el runner de siempre por `agent:send`; se observa por `agent:thread`.
    let finalDoc = before.doc;
    if (choice && prompt !== undefined) {
      const ref = `cli-${randomBytes(6).toString("hex")}`;
      result.agent = { provider: choice.provider, model: choice.settings.model, effort: choice.settings.effort, threadId: null, status: "starting", reply: null, tools: [], usage: null };
      let seenRunning = false;
      let finish: (() => void) | null = null;
      const unsubscribe = session.onThread((t) => {
        if (threadId && t.id !== threadId) return;
        if (t.status === "running") seenRunning = true;
        finish?.();
      });
      try {
        session.send(sendMessage(ref, choice, prompt));
        try {
          threadId = await session.started(ref, 120_000);
        } catch (e) {
          if (signal.aborted || e instanceof CliError) throw e;
          const text = errorText(e);
          throw new CliError(/no está instalado|no están disponibles|perfil|clave|proveedor/i.test(text) ? "provider" : "agent", `el agente no pudo empezar: ${text}`);
        }
        result.agent.threadId = threadId;
        log(`agente ${choice.provider}${choice.settings.model ? ` · ${choice.settings.model}` : ""} trabajando (hilo ${threadId})`);
        if (session.thread(threadId)?.status === "running") seenRunning = true;
        // Un hilo que ya no está `running` al recibir `agent:started` con mensajes después del encargo terminó deprisa.
        const startedThread = session.thread(threadId);
        if (startedThread && startedThread.status !== "running" && startedThread.items.length > 1) seenRunning = true;
        await race(
          new Promise<void>((resolveDone) => {
            finish = () => {
              if (agentOutcome(session!.thread(threadId!), seenRunning).state !== "running") resolveDone();
            };
            finish();
          }),
          signal,
        );
      } finally {
        unsubscribe();
      }
      const thread = session.thread(threadId)!;
      const outcome = agentOutcome(thread, true);
      result.agent.status = thread.status;
      result.agent.reply = lastText(thread, "assistant");
      result.agent.tools = toolsUsed(thread);
      result.agent.usage = thread.usage ?? null;
      if (outcome.state === "error") throw new CliError("agent", `el agente terminó con error: ${outcome.message}`);
      const after = await session.resync(30_000);
      if (after.id !== docId) throw new CliError("agent", "el agente cambió de documento; no se guarda nada");
      finalDoc = after.doc;
      result.document.changed = docHash(finalDoc) !== beforeHash;
      result.document.name = finalDoc.name;
      result.document.pages = finalDoc.pages.length;
      if (options.requireChange && !result.document.changed) throw new CliError("agent", "el agente no cambió el documento (--require-change)");
    }
    // La sesión ya no hace falta: el editor headless queda como único editor del puente.
    session.close();

    // 6. Imagen por el RPC de siempre (`exportImage`): el editor materializa la página entera (sin culling).
    let image: Buffer | null = null;
    let imageMeta: { width: number | null; height: number | null; scale: number | null } = { width: null, height: null, scale: null };
    if (outImage && options.format) {
      let shot: Record<string, unknown>;
      try {
        shot = await rpc(
          server.origin,
          "exportImage",
          {
            format: options.format,
            ...(options.scale !== undefined ? { scale: options.scale } : {}),
            ...(options.node ? { id: options.node } : {}),
            ...(options.page ? { page: options.page } : {}),
            agent: CLI_AGENT,
          },
          signal,
          120_000,
        );
      } catch (e) {
        if (e instanceof CliError || signal.aborted) throw e;
        throw new CliError("render", `no se pudo exportar la imagen: ${errorText(e, 400)}`);
      }
      image = decodeImage(options.format === "pdf" ? shot.pdf : shot.data, options.format);
      const png = options.format === "png" ? pngSize(image) : null;
      imageMeta = {
        width: png?.width ?? (typeof shot.width === "number" ? shot.width : null),
        height: png?.height ?? (typeof shot.height === "number" ? shot.height : null),
        scale: typeof shot.scale === "number" ? shot.scale : null,
      };
      const asked = options.scale ?? 1;
      if (imageMeta.scale !== null && imageMeta.scale < asked - 1e-6) {
        result.warnings.push(`la escala bajó de ${asked} a ${Math.round(imageMeta.scale * 1000) / 1000}: el editor limita la imagen a 4000 px por lado`);
      }
      if (Array.isArray(shot.warnings)) for (const w of shot.warnings.slice(0, 20)) if (typeof w === "string") result.warnings.push(w.slice(0, 300));
    }
    if (browser) {
      const errs = browser.errors();
      result.runtime.editorErrors = errs;
      if (errs.length) result.warnings.push(`el editor headless tuvo ${errs.length} errores de JavaScript`);
    }

    // 7. La entrada no se tocó: se comprueba en disco antes de publicar nada.
    const now = await currentHash(input.path);
    result.input.unchanged = now === input.sha256;
    if (!result.input.unchanged) throw new CliError("input", "la entrada cambió en disco durante la ejecución; no se publica nada");

    // 8. Salidas atómicas. El documento primero: es lo que pidió quien usa -o.
    if (outDoc) result.output = await writeAtomic(outDoc, documentBytes(finalDoc), input, options.force, "salida");
    if (outImage && image && options.format) result.image = { ...(await writeAtomic(outImage, image, input, options.force, "imagen")), format: options.format, ...imageMeta };
    result.ok = true;
    result.exitCode = 0;
  } catch (err) {
    const e = err instanceof CliError ? err : signal.aborted && signal.reason instanceof CliError ? signal.reason : new CliError("internal", errorText(err));
    result.ok = false;
    result.exitCode = e.exitCode;
    result.error = { code: e.code, message: e.message };
    const thread = threadId && session ? session.thread(threadId) : undefined;
    if (thread && result.agent) {
      result.agent.status = thread.status;
      result.agent.reply ??= lastText(thread, "assistant");
    }
    // Con el agente aún trabajando (tiempo agotado, señal): se le para antes de apagar el servidor.
    if (threadId && session && !session.closed()) {
      try {
        session.send({ type: "agent:stop", threadId });
      } catch {
        /* el servidor ya no está */
      }
    }
    if (server && e.code === "runtime") {
      const tail = server.tail().trim().split("\n").slice(-5).join("\n");
      if (tail) log(`últimas líneas del servidor:\n${tail}`);
    }
  } finally {
    result.cleanup = await cleanup({ session, browser, server, tmp });
    if (result.runtime && browser) {
      const b = browser.blocked();
      result.runtime.blockedRequests = b.requests;
      result.runtime.blockedSink = b.sink;
    }
    if (input && result.input && result.input.unchanged === null) result.input.unchanged = (await currentHash(input.path)) === input.sha256;
    result.durationMs = Date.now() - t0;
  }
  return result;
}

async function cleanup(o: { session: CliSession | null; browser: EditorBrowser | null; server: ServerProcess | null; tmp: string | null }): Promise<Cleanup> {
  o.session?.close();
  const browser = o.browser ? await o.browser.close().catch(() => ({ exited: false, profileRemoved: false })) : null;
  const server = o.server ? await o.server.stop().catch(() => ({ exited: false, forced: true })) : null;
  let tempRemoved = o.tmp === null;
  if (o.tmp) {
    try {
      await rm(o.tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      tempRemoved = true;
    } catch {
      tempRemoved = false;
    }
  }
  const alive = [o.server?.pid, o.browser?.pid].filter((p): p is number => typeof p === "number" && p > 0 && processAlive(p));
  return { session: true, browser, server, tempRemoved, alive };
}

