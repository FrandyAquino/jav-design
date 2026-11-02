// Cliente CDP por pipe (spec 025 · D1): mensajes JSON terminados en `\0` por los descriptores 3 (escritura) y
// 4 (lectura) del proceso de Chrome. Lo que llega es de un proceso que ejecuta una página hostil: un mensaje
// sin terminar que pase de 16 MB es un error fatal (el importador mata el navegador), nunca memoria sin tope.
import type { Readable, Writable } from "node:stream";

export const MAX_CDP_MESSAGE = 16 * 1024 * 1024;

export type CdpParams = Record<string, unknown>;

export class CdpError extends Error {
  constructor(
    readonly method: string,
    message: string,
  ) {
    super(message);
    this.name = "CdpError";
  }
}

/** El canal se cerró o se rompió: todo lo pendiente falla con esto. */
export class CdpClosedError extends Error {
  constructor(
    readonly reason: "closed" | "tooBig" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "CdpClosedError";
  }
}

export type CdpListener = (params: CdpParams, sessionId: string | undefined) => void;

export interface CdpClient {
  send(method: string, params?: CdpParams, sessionId?: string): Promise<CdpParams>;
  on(event: string, listener: CdpListener): () => void;
  /** Cierra el cliente: rechaza lo pendiente y deja de leer. Idempotente. */
  close(err?: CdpClosedError): void;
  closed(): boolean;
}

export interface CdpOptions {
  maxMessage?: number;
  /** Error fatal del canal (mensaje enorme, JSON roto, fin del pipe). Se llama una vez. */
  onFatal?: (err: CdpClosedError) => void;
}

interface Pending {
  method: string;
  resolve: (v: CdpParams) => void;
  reject: (e: Error) => void;
}

const isRecord = (v: unknown): v is CdpParams => typeof v === "object" && v !== null && !Array.isArray(v);

export function createCdp(input: Writable, output: Readable, options: CdpOptions = {}): CdpClient {
  const maxMessage = options.maxMessage ?? MAX_CDP_MESSAGE;
  const pending = new Map<number, Pending>();
  const listeners = new Map<string, Set<CdpListener>>();
  let nextId = 1;
  let chunks: Buffer[] = [];
  let buffered = 0;
  let isClosed = false;

  const close = (err?: CdpClosedError) => {
    if (isClosed) return;
    isClosed = true;
    const reason = err ?? new CdpClosedError("closed", "canal CDP cerrado");
    output.off("data", onData);
    output.off("end", onEnd);
    output.off("close", onEnd);
    chunks = [];
    buffered = 0;
    for (const p of pending.values()) p.reject(reason);
    pending.clear();
    if (err) options.onFatal?.(err);
  };

  const dispatch = (raw: Buffer) => {
    let msg: unknown;
    try {
      msg = JSON.parse(raw.toString("utf8"));
    } catch {
      return close(new CdpClosedError("invalid", "mensaje CDP que no es JSON"));
    }
    if (!isRecord(msg)) return;
    if (typeof msg.id === "number") {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (isRecord(msg.error)) {
        const text = typeof msg.error.message === "string" ? msg.error.message.slice(0, 300) : "error";
        p.reject(new CdpError(p.method, text));
      } else p.resolve(isRecord(msg.result) ? msg.result : {});
      return;
    }
    if (typeof msg.method === "string") {
      const set = listeners.get(msg.method);
      if (!set) return;
      const params = isRecord(msg.params) ? msg.params : {};
      const sessionId = typeof msg.sessionId === "string" ? msg.sessionId : undefined;
      for (const fn of [...set]) fn(params, sessionId);
    }
  };

  const onData = (chunk: Buffer) => {
    let start = 0;
    while (!isClosed) {
      const end = chunk.indexOf(0, start);
      if (end === -1) break;
      const piece = chunk.subarray(start, end);
      if (buffered + piece.length > maxMessage) return close(new CdpClosedError("tooBig", "mensaje CDP de más de 16 MB"));
      const message = chunks.length ? Buffer.concat([...chunks, piece]) : piece;
      chunks = [];
      buffered = 0;
      start = end + 1;
      dispatch(message);
    }
    if (isClosed || start >= chunk.length) return;
    const rest = chunk.subarray(start);
    buffered += rest.length;
    // Sin terminador y ya por encima del tope: no se espera a que llegue el resto.
    if (buffered > maxMessage) return close(new CdpClosedError("tooBig", "mensaje CDP de más de 16 MB"));
    chunks.push(Buffer.from(rest));
  };
  const onEnd = () => close(new CdpClosedError("closed", "el navegador cerró el canal CDP"));

  output.on("data", onData);
  output.on("end", onEnd);
  output.on("close", onEnd);

  return {
    send(method, params = {}, sessionId) {
      if (isClosed) return Promise.reject(new CdpClosedError("closed", "canal CDP cerrado"));
      const id = nextId++;
      const message: CdpParams = { id, method, params };
      if (sessionId) message.sessionId = sessionId;
      return new Promise<CdpParams>((resolve, reject) => {
        pending.set(id, { method, resolve, reject });
        input.write(`${JSON.stringify(message)}\0`, (err) => {
          if (err && pending.delete(id)) reject(new CdpClosedError("closed", "no se pudo escribir en el canal CDP"));
        });
      });
    },
    on(event, listener) {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(listener);
      return () => set.delete(listener);
    },
    close,
    closed: () => isClosed,
  };
}
