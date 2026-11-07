// Sesión WebSocket de `jav` con el servidor aislado (Sprint 7 · R4): el mismo canal que el editor (`agent:send`,
// `agent:thread`, snapshots `doc`). Se conecta ANTES que el editor headless, así el puente de capturas (que pide al
// último editor conectado) va a Chrome; si aun así le llega una petición del puente, responde con error al instante.
import WebSocket from "ws";
import type { ChatThread, ProviderInfo } from "../../core/agents/chat.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { CliError } from "./errors.ts";

export interface DocSnapshot {
  id: string;
  doc: JavDocument;
}

export interface CliSession {
  providers(): ProviderInfo[];
  /** Último snapshot del documento activo. */
  latestDoc(): DocSnapshot | null;
  /** Pide un snapshot nuevo (`doc:resync`) y espera a recibirlo. */
  resync(timeoutMs: number): Promise<DocSnapshot>;
  send(msg: Record<string, unknown>): void;
  /** Espera la respuesta `agent:started`/`agent:error` con ese `ref`. */
  started(ref: string, timeoutMs: number): Promise<string>;
  thread(id: string): ChatThread | undefined;
  onThread(fn: (t: ChatThread) => void): () => void;
  /** Error del servidor sin `ref` (`{type:"error"}`), el último. */
  lastServerError(): string | null;
  close(): void;
  closed(): boolean;
}

const MAX_PAYLOAD = 100 * 1024 * 1024;

export async function connectSession(port: number, timeoutMs: number, signal: AbortSignal): Promise<CliSession> {
  const origin = `http://127.0.0.1:${port}`;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin, maxPayload: MAX_PAYLOAD, perMessageDeflate: false, handshakeTimeout: Math.min(timeoutMs, 15_000) });
  let providers: ProviderInfo[] | null = null;
  let latest: DocSnapshot | null = null;
  let serverError: string | null = null;
  let isClosed = false;
  const threads = new Map<string, ChatThread>();
  const threadListeners = new Set<(t: ChatThread) => void>();
  const docWaiters = new Set<(s: DocSnapshot) => void>();
  const refWaiters = new Map<string, { resolve: (id: string) => void; reject: (e: Error) => void }>();
  const closeWaiters = new Set<(e: Error) => void>();

  ws.on("message", (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = msg.type;
    // Petición del puente (captura…): esta sesión no es un editor.
    if (typeof msg.reqId === "number" && type !== "result") {
      ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: false, error: "el CLI no es un editor; abre el editor headless" }));
      return;
    }
    switch (type) {
      case "agents":
        providers = Array.isArray(msg.providers) ? (msg.providers as ProviderInfo[]) : [];
        for (const t of Array.isArray(msg.threads) ? (msg.threads as ChatThread[]) : []) threads.set(t.id, t);
        return;
      case "doc": {
        if (typeof msg.id !== "string" || !msg.doc || typeof msg.doc !== "object") return;
        latest = { id: msg.id, doc: msg.doc as JavDocument };
        for (const w of [...docWaiters]) w(latest);
        return;
      }
      case "agent:thread": {
        const t = msg.thread as ChatThread | undefined;
        if (!t || typeof t.id !== "string") return;
        threads.set(t.id, t);
        for (const fn of [...threadListeners]) fn(t);
        return;
      }
      case "agent:started":
      case "agent:queued": {
        const w = refWaiters.get(String(msg.ref));
        if (!w) return;
        refWaiters.delete(String(msg.ref));
        if (type === "agent:queued") w.reject(new CliError("agent", "el encargo quedó en cola inesperadamente"));
        else w.resolve(String(msg.threadId));
        return;
      }
      case "agent:error": {
        const w = refWaiters.get(String(msg.ref));
        if (!w) return;
        refWaiters.delete(String(msg.ref));
        w.reject(new Error(typeof msg.message === "string" ? msg.message.slice(0, 600) : "el agente no pudo empezar"));
        return;
      }
      case "error":
        serverError = typeof msg.message === "string" ? msg.message.slice(0, 600) : "error";
        return;
    }
  });
  ws.on("close", () => {
    isClosed = true;
    const err = new CliError("runtime", "se cerró la conexión con el servidor aislado");
    for (const w of refWaiters.values()) w.reject(err);
    refWaiters.clear();
    for (const fn of [...closeWaiters]) fn(err);
  });
  ws.on("error", () => {});

  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new CliError("runtime", "el servidor aislado no abrió el WebSocket a tiempo")), timeoutMs);
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    const done = () => {
      clearTimeout(t);
      signal.removeEventListener("abort", onAbort);
    };
    const check = setInterval(() => {
      if (providers && latest) {
        clearInterval(check);
        done();
        resolve();
      }
    }, 20);
    ws.once("close", (code, reason) => {
      clearInterval(check);
      done();
      reject(new CliError("runtime", `el servidor aislado cerró el WebSocket (${code} ${String(reason).slice(0, 80)})`));
    });
  }).catch((e) => {
    ws.terminate();
    throw e;
  });

  const waitFor = <T>(register: (resolve: (v: T) => void, reject: (e: Error) => void) => () => void, timeoutMs: number, what: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      let unregister = () => {};
      const t = setTimeout(() => finish(() => reject(new CliError("runtime", `sin respuesta del servidor: ${what}`))), timeoutMs);
      const onAbort = () => finish(() => reject(signal.reason));
      const onClose = (e: Error) => finish(() => reject(e));
      const finish = (fn: () => void) => {
        clearTimeout(t);
        signal.removeEventListener("abort", onAbort);
        closeWaiters.delete(onClose);
        unregister();
        fn();
      };
      signal.addEventListener("abort", onAbort, { once: true });
      closeWaiters.add(onClose);
      unregister = register(
        (v) => finish(() => resolve(v)),
        (e) => finish(() => reject(e)),
      );
    });

  return {
    providers: () => providers ?? [],
    latestDoc: () => latest,
    resync(ms) {
      return waitFor<DocSnapshot>(
        (resolve) => {
          const w = (s: DocSnapshot) => resolve(s);
          docWaiters.add(w);
          ws.send(JSON.stringify({ type: "doc:resync" }));
          return () => docWaiters.delete(w);
        },
        ms,
        "documento",
      );
    },
    send(msg) {
      if (ws.readyState !== WebSocket.OPEN) throw new CliError("runtime", "la conexión con el servidor aislado está cerrada");
      ws.send(JSON.stringify(msg));
    },
    started(ref, ms) {
      return waitFor<string>(
        (resolve, reject) => {
          refWaiters.set(ref, { resolve, reject });
          return () => refWaiters.delete(ref);
        },
        ms,
        "inicio del agente",
      );
    },
    thread: (id) => threads.get(id),
    onThread(fn) {
      threadListeners.add(fn);
      return () => threadListeners.delete(fn);
    },
    lastServerError: () => serverError,
    close() {
      if (isClosed) return;
      isClosed = true;
      try {
        ws.close(1000);
      } catch {
        /* ya cerrado */
      }
      setTimeout(() => ws.terminate(), 500).unref();
    },
    closed: () => isClosed,
  };
}
