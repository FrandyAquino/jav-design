// Cliente CDP por pipe (spec 025 · D1): mensajes JSON terminados en `\0` por los descriptores 3 (escritura) y
// 4 (lectura) del proceso de Chrome. Lo que llega es de un proceso que ejecuta una página hostil: un mensaje
// sin terminar que pase del tope es un error fatal (el importador mata el navegador), nunca memoria sin tope.
//
// Spec 066 · D6: `sendRaw` devuelve los **bytes** del `result` de una respuesta sin parsearla en el hilo principal
// (para transferirlos al worker del snapshot), y el tope de mensaje puede ser **por sesión**
// (`setSessionMaxMessage`): la sesión del snapshot sube a 32 MB y el resto sigue con 16 MB.
//
// Cómo se identifica una respuesta cruda sin parsearla (verificado con Chrome 158, macOS arm64, 2026-12-03, pipe y
// `flatten: true`): Chrome serializa `id` primero y añade `sessionId` al final, así que el marco es exactamente
// `{"id":N,"result":<RESULT>,"sessionId":"<S>"}` (o `{"id":N,"result":<RESULT>}` sin sesión); los errores son
// `{"id":N,"error":{…},…}`. Si la respuesta a una petición cruda no tiene esa forma exacta (prefijo o cola), `sendRaw`
// rechaza con `CdpError` (`rawFallback` cuenta cuántas): el extractor v2 cae a v1 (`cdpError`). Antes se parseaba y
// se volvía a serializar el `result` entero (hasta 32 MB) en el hilo principal; ahora un marco con el prefijo
// `{"id":N,"result":` se rechaza sin parsearlo, y uno sin prefijo reconocible solo se parsea para encontrar su `id`.
import type { Readable, Writable } from "node:stream";
import { SNAPSHOT_LIMITS } from "../../core/web/snapshot/snapshotTypes.ts";

export const MAX_CDP_MESSAGE = 16 * 1024 * 1024;
/** Techo de cualquier tope por sesión (D6: el de la sesión del snapshot). */
export const MAX_CDP_SESSION_MESSAGE = SNAPSHOT_LIMITS.maxBytes;

export type CdpParams = Record<string, unknown>;

/** Chrome 143 anuncia el marco padre; versiones posteriores también anuncian el target padre. */
export function isDirectIframeTarget(info: CdpParams, contextId: unknown, parentTargetId: unknown, parentFrameId: string): boolean {
  if (info.type !== "iframe" || typeof contextId !== "string" || !contextId || info.browserContextId !== contextId ||
      typeof parentTargetId !== "string" || !parentTargetId || !parentFrameId || typeof info.targetId !== "string" || !info.targetId) return false;
  if (info.parentId !== undefined && info.parentId !== parentTargetId) return false;
  if (info.parentFrameId !== undefined && info.parentFrameId !== parentFrameId) return false;
  return info.parentId === parentTargetId || info.parentFrameId === parentFrameId;
}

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

/** Cuántas respuestas crudas salieron sin parsear y cuántas se rechazaron por no tener la forma exacta (D6). */
export interface RawCdpStats {
  raw: number;
  rawFallback: number;
}

/** Cliente con transporte crudo (spec 066 · D6). `createRawCdp` lo crea; `createCdp` da la vista de siempre. */
export interface RawCdpClient extends CdpClient {
  /**
   * Como `send`, pero devuelve los bytes UTF-8 del `result` (JSON sin parsear, dato hostil) en un `Uint8Array`
   * con su propio `ArrayBuffer` (transferible sin copia). Un error de CDP rechaza con `CdpError`, igual que `send`,
   * y también una respuesta sin la forma exacta `{"id":N,"result":{…}[,"sessionId":S]}` (`rawFallback`).
   *
   * Con `signal`, abortar **abandona** la petición: la promesa rechaza con `signal.reason`, pero la entrada se
   * queda reservada con su tope para que una respuesta tardía no sea un error fatal del canal (lo que mataría la
   * reserva v1) y, cuando llega, se descarta sin copiarla ni parsearla.
   */
  sendRaw(method: string, params?: CdpParams, sessionId?: string, options?: { signal?: AbortSignal }): Promise<Uint8Array>;
  /**
   * Tope de las respuestas a peticiones **nuevas** de esa sesión (`null` = vuelve al tope del cliente): cada
   * petición fija su tope al enviarse, así que bajarlo no afecta a una respuesta ya en vuelo. Solo cambia esa
   * sesión: el resto de respuestas y **todos los eventos** siguen con el tope del cliente. ≤ `MAX_CDP_SESSION_MESSAGE`.
   */
  setSessionMaxMessage(sessionId: string, maxMessage: number | null): void;
  rawStats(): RawCdpStats;
}

export interface CdpOptions {
  maxMessage?: number;
  /** Error fatal del canal (mensaje enorme, JSON roto, fin del pipe). Se llama una vez. */
  onFatal?: (err: CdpClosedError) => void;
}

interface Pending {
  method: string;
  /** Sesión de la petición (`""` = navegador). */
  session: string;
  /** Tope de su respuesta, fijado al enviarla con el de su sesión en ese momento. */
  limit: number;
  /** Abandonada por su `signal`: la respuesta tardía se descarta sin copiarla ni parsearla. */
  abandoned: boolean;
  /** Petición de `sendRaw`: se resuelve con bytes. */
  raw: boolean;
  resolve: (v: CdpParams) => void;
  resolveBytes: (b: Uint8Array) => void;
  reject: (e: Error) => void;
}

const isRecord = (v: unknown): v is CdpParams => typeof v === "object" && v !== null && !Array.isArray(v);

/** Bytes que se miran al principio del marco para reconocer `{"id":N,"result":` (D6: primeros 32 bytes). */
const HEAD_BYTES = 32;
const RESPONSE_HEAD = /^\{"id":(\d{1,15}),/;
const RESULT_KEY = '"result":';
const EVENT_HEAD = '{"method":';
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

const megabytes = (n: number) => `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;

/** Primeros `n` bytes de un marco repartido en trozos, como texto latin1 (solo se compara ASCII). */
function headOf(parts: readonly Uint8Array[], n: number): string {
  let out = "";
  for (const p of parts) {
    const take = Math.min(n - out.length, p.length);
    out += Buffer.from(p.buffer, p.byteOffset, take).toString("latin1");
    if (out.length >= n) break;
  }
  return out;
}

/** ¿Terminan los trozos exactamente con `suffix`? */
function endsWith(parts: readonly Uint8Array[], size: number, suffix: Uint8Array): boolean {
  if (suffix.length > size) return false;
  let k = suffix.length - 1;
  for (let i = parts.length - 1; i >= 0 && k >= 0; i--) {
    const p = parts[i]!;
    for (let j = p.length - 1; j >= 0 && k >= 0; j--, k--) if (p[j] !== suffix[k]) return false;
  }
  return k < 0;
}

/** Byte `at` (posición absoluta) de un marco repartido en trozos. */
function byteAt(parts: readonly Uint8Array[], at: number): number {
  let off = 0;
  for (const p of parts) {
    if (at < off + p.length) return p[at - off]!;
    off += p.length;
  }
  return -1;
}

/** Copia `[from, to)` del marco a un `Uint8Array` con `ArrayBuffer` propio (una sola copia, sin cadena). */
function copyRange(parts: readonly Uint8Array[], from: number, to: number): Uint8Array {
  const out = new Uint8Array(to - from);
  let off = 0;
  let pos = 0;
  for (const p of parts) {
    const s = Math.max(from - off, 0);
    const e = Math.min(to - off, p.length);
    if (e > s) {
      out.set(p.subarray(s, e), pos);
      pos += e - s;
    }
    off += p.length;
    if (off >= to) break;
  }
  return out;
}

const encoder = new TextEncoder();

/** Cliente con `send` de siempre. Su tipo no cambia (lo usan pruebas con clientes falsos). */
export function createCdp(input: Writable, output: Readable, options: CdpOptions = {}): CdpClient {
  return createRawCdp(input, output, options);
}

export function createRawCdp(input: Writable, output: Readable, options: CdpOptions = {}): RawCdpClient {
  const maxMessage = options.maxMessage ?? MAX_CDP_MESSAGE;
  const pending = new Map<number, Pending>();
  const listeners = new Map<string, Set<CdpListener>>();
  const sessionMax = new Map<string, number>();
  const stats: RawCdpStats = { raw: 0, rawFallback: 0 };
  /** Lo más que se acumula de un marco sin terminar: el mayor tope vigente. */
  let ceiling = maxMessage;
  let nextId = 1;
  let chunks: Buffer[] = [];
  let buffered = 0;
  let isClosed = false;

  const limitOf = (session: string) => sessionMax.get(session) ?? maxMessage;
  /** Peticiones en vuelo con un tope mayor que el del cliente (id → tope): sostienen el `ceiling`. */
  const elevated = new Map<number, number>();
  const recomputeCeiling = () => {
    ceiling = Math.max(maxMessage, ...sessionMax.values(), ...elevated.values());
  };
  /** Saca una petición de lo pendiente (y, si tenía tope alto, del cálculo del `ceiling`). */
  const take = (id: number): Pending | undefined => {
    const p = pending.get(id);
    if (!p) return undefined;
    pending.delete(id);
    if (elevated.delete(id)) recomputeCeiling();
    return p;
  };
  const tooBig = (limit: number) => close(new CdpClosedError("tooBig", `mensaje CDP de más de ${megabytes(limit)}`));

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
    elevated.clear();
    if (err) options.onFatal?.(err);
  };

  const settle = (p: Pending, msg: CdpParams) => {
    if (isRecord(msg.error)) {
      const text = typeof msg.error.message === "string" ? msg.error.message.slice(0, 300) : "error";
      return p.reject(new CdpError(p.method, text));
    }
    if (p.raw) return rejectRaw(p);
    p.resolve(isRecord(msg.result) ? msg.result : {});
  };
  /**
   * Respuesta a una petición cruda sin la forma exacta de Chrome: error de CDP (reserva v1), sin volver a serializar
   * el `result` (hasta 32 MB) en el hilo principal.
   */
  const rejectRaw = (p: Pending) => {
    stats.rawFallback += 1;
    p.reject(new CdpError(p.method, "respuesta cruda con una forma inesperada"));
  };

  /** Marco completo ya identificado o no: lo parsea y lo reparte. `size` = bytes del marco (sin el `\0`). */
  const dispatch = (raw: Buffer, size: number) => {
    let msg: unknown;
    try {
      msg = JSON.parse(raw.toString("utf8"));
    } catch {
      return close(new CdpClosedError("invalid", "mensaje CDP que no es JSON"));
    }
    if (!isRecord(msg)) return;
    if (typeof msg.id === "number") {
      const p = pending.get(msg.id);
      // Marco grande sin prefijo reconocible: su tope es el de la petición a la que responde.
      const limit = p ? p.limit : maxMessage;
      if (size > limit) return tooBig(limit);
      if (!p) return;
      take(msg.id);
      if (p.abandoned) return;
      return settle(p, msg);
    }
    if (size > maxMessage) return tooBig(maxMessage);
    if (typeof msg.method === "string") {
      const set = listeners.get(msg.method);
      if (!set) return;
      const params = isRecord(msg.params) ? msg.params : {};
      const sessionId = typeof msg.sessionId === "string" ? msg.sessionId : undefined;
      for (const fn of [...set]) fn(params, sessionId);
    }
  };

  /** Un marco completo, todavía en trozos. Decide su tope y si sale crudo sin parsearlo. */
  const onFrame = (parts: Buffer[], size: number) => {
    const head = headOf(parts, HEAD_BYTES);
    const m = RESPONSE_HEAD.exec(head);
    if (m) {
      const id = Number(m[1]);
      const p = pending.get(id);
      const limit = p ? p.limit : maxMessage;
      if (size > limit) return tooBig(limit);
      // Respuesta tardía de una petición abandonada: ni se copia ni se parsea.
      if (p?.abandoned) {
        take(id);
        return;
      }
      if (p?.raw && head.startsWith(RESULT_KEY, m[0].length)) {
        const from = m[0].length + RESULT_KEY.length;
        const suffix = encoder.encode(p.session ? `,"sessionId":${JSON.stringify(p.session)}}` : "}");
        const to = size - suffix.length;
        // El `result` es siempre un objeto: empieza por `{` y acaba en `}` justo antes de la cola esperada.
        if (to - from >= 2 && endsWith(parts, size, suffix) && byteAt(parts, from) === OPEN_BRACE && byteAt(parts, to - 1) === CLOSE_BRACE) {
          take(id);
          stats.raw += 1;
          return p.resolveBytes(copyRange(parts, from, to));
        }
        // `{"id":N,"result":` pero con otra cola (otra sesión, `result` que no es objeto…): ni se parsea.
        take(id);
        return rejectRaw(p);
      }
    } else if (size > maxMessage && head.startsWith(EVENT_HEAD)) {
      // Un evento nunca usa el tope de una sesión: se rechaza sin parsearlo.
      return tooBig(maxMessage);
    }
    dispatch(parts.length === 1 ? parts[0]! : Buffer.concat(parts, size), size);
  };

  const onData = (chunk: Buffer) => {
    let start = 0;
    while (!isClosed) {
      const end = chunk.indexOf(0, start);
      if (end === -1) break;
      const piece = chunk.subarray(start, end);
      const size = buffered + piece.length;
      if (size > ceiling) return tooBig(ceiling);
      const parts = chunks.length ? [...chunks, piece] : [piece];
      chunks = [];
      buffered = 0;
      start = end + 1;
      onFrame(parts, size);
    }
    if (isClosed || start >= chunk.length) return;
    const rest = chunk.subarray(start);
    buffered += rest.length;
    // Sin terminador y ya por encima del mayor tope vigente: no se espera a que llegue el resto.
    if (buffered > ceiling) return tooBig(ceiling);
    chunks.push(Buffer.from(rest));
  };
  const onEnd = () => close(new CdpClosedError("closed", "el navegador cerró el canal CDP"));

  output.on("data", onData);
  output.on("end", onEnd);
  output.on("close", onEnd);

  const request = (method: string, params: CdpParams, sessionId: string | undefined, raw: boolean, entry: Pick<Pending, "resolve" | "resolveBytes" | "reject">): number => {
    const id = nextId++;
    const message: CdpParams = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    const session = sessionId ?? "";
    const limit = limitOf(session);
    pending.set(id, { method, session, limit, abandoned: false, raw, ...entry });
    if (limit > maxMessage) {
      elevated.set(id, limit);
      recomputeCeiling();
    }
    input.write(`${JSON.stringify(message)}\0`, (err) => {
      if (err && take(id)) entry.reject(new CdpClosedError("closed", "no se pudo escribir en el canal CDP"));
    });
    return id;
  };
  const noBytes = () => {};
  const noParams = () => {};

  return {
    send(method, params = {}, sessionId) {
      if (isClosed) return Promise.reject(new CdpClosedError("closed", "canal CDP cerrado"));
      return new Promise<CdpParams>((resolve, reject) => request(method, params, sessionId, false, { resolve, resolveBytes: noBytes, reject }));
    },
    sendRaw(method, params = {}, sessionId, options = {}) {
      if (isClosed) return Promise.reject(new CdpClosedError("closed", "canal CDP cerrado"));
      const { signal } = options;
      if (signal?.aborted) return Promise.reject(signal.reason);
      return new Promise<Uint8Array>((resolve, reject) => {
        const onAbort = () => {
          const p = pending.get(id);
          if (!p || p.abandoned) return;
          // Se queda en `pending` (con su tope) hasta que llegue la respuesta o se cierre el canal.
          p.abandoned = true;
          reject(signal?.reason);
        };
        const done = () => signal?.removeEventListener("abort", onAbort);
        const id = request(method, params, sessionId, true, {
          resolve: noParams,
          resolveBytes: (b) => {
            done();
            resolve(b);
          },
          reject: (e) => {
            done();
            reject(e);
          },
        });
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    },
    setSessionMaxMessage(sessionId, limit) {
      if (typeof sessionId !== "string" || !sessionId) throw new TypeError("sesión CDP inválida");
      if (limit === null) sessionMax.delete(sessionId);
      else {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CDP_SESSION_MESSAGE) throw new RangeError("tope de mensaje CDP fuera de rango");
        sessionMax.set(sessionId, limit);
      }
      recomputeCeiling();
    },
    rawStats: () => ({ ...stats }),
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
