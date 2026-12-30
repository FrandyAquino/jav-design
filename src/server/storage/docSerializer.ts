import { createHash, randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import type { JavDocument } from "../../core/model/types.ts";

/**
 * Fase 5 · serializar un documento para guardarlo: el texto del `.jav` (indentado, legible en git), su huella y la
 * instantánea compacta del historial. Con documentos grandes se hace en un hilo aparte (`worker_threads`): el hilo
 * del servidor solo paga `JSON.stringify` compacto y pasar esa cadena (≈ 0,4× de lo de antes; la copia estructurada
 * del objeto cuesta un 30–40 % más que eso). El hilo la interpreta, escribe el texto indentado, su huella y la
 * instantánea comprimida. `docText(JSON.parse(JSON.stringify(doc))) === docText(doc)` para datos JSON (mismas claves
 * en el mismo orden, números con representación exacta), y la huella lo comprueba al leer cada instantánea. El código
 * del hilo es una cadena fija de este archivo (`eval: true`): no hay archivo aparte que empaquetar en escritorio, CLI
 * ni VSIX. Si el hilo no arranca o se cae, se hace en el hilo principal (`serializeDocumentSync`), igual que antes.
 *
 * Cadenas grandes (fotos en base64): no pasan por el `JSON.stringify` del hilo principal. `stripLargeStrings` las
 * cambia por una marca con un nonce aleatorio del trabajo (copia solo el camino hasta ellas, el documento no se toca)
 * y viajan aparte en el mensaje (una copia de bytes, ≈ 1 ms por 25 MB). El hilo las repone al interpretar, así que
 * serializa el MISMO objeto: mismo texto, misma huella, misma instantánea. Si el nonce aparece fuera de las marcas
 * (imposible salvo colisión), se manda el JSON completo como antes. Ver docs/sprints/performance.md.
 */

/** Texto canónico de un documento en disco (el mismo que siempre). */
export const docText = (doc: JavDocument) => JSON.stringify(doc, null, 2) + "\n";

/**
 * Cabecera de una instantánea en JSON compacto. NUL no puede abrir un JSON válido (ni un `.jav` antiguo guardado tal
 * cual), así que distingue los dos formatos sin ambigüedad. La huella de la instantánea sigue siendo la del texto
 * indentado (`docText`), que es la del `.jav`: el índice y la publicación no cambian.
 */
export const COMPACT_SNAPSHOT_MARK = "\u0000jav-compact-1\n";

export interface SerializedDocument {
  /** `docText(doc)` en UTF-8: lo que se escribe en `<id>.jav`. */
  bytes: Uint8Array;
  /** sha256 hex de `bytes` (= `sha256(docText(doc))`). */
  hash: string;
  /**
   * gzip (nivel 6) de `compactSnapshotText(doc)`, ya hecho en el hilo; `null` en el hilo principal: quien guarda la
   * pide a `HistoryFiles.putSnapshot({ doc })`, que comprime fuera del hilo (y solo si falta).
   */
  snapshot: Uint8Array | null;
}

/** Contenido (sin comprimir) de una instantánea compacta. */
export const compactSnapshotText = (doc: JavDocument) => COMPACT_SNAPSHOT_MARK + JSON.stringify(doc);

/** En el hilo principal: lo mismo que hacía el guardado antes (texto + huella), sin instantánea. */
export function serializeDocumentSync(doc: JavDocument): SerializedDocument {
  const bytes = Buffer.from(docText(doc), "utf8");
  const hash = createHash("sha256").update(bytes).digest("hex");
  return { bytes, hash, snapshot: null };
}

/**
 * Código del hilo. Solo módulos de Node: nada del repo, para que funcione igual desde `tsx`, `server.mjs` (esbuild) o
 * el servidor de la extensión. Los `ArrayBuffer` se transfieren (sin copia); `own` evita transferir un trozo de un
 * búfer compartido (el pool de `Buffer` no es transferible).
 */
const WORKER_SOURCE = `
const { parentPort } = require("node:worker_threads");
const { createHash } = require("node:crypto");
const { gzipSync } = require("node:zlib");
const MARK = ${JSON.stringify(COMPACT_SNAPSHOT_MARK)};
const encoder = new TextEncoder();
const own = (b) => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : new Uint8Array(b));
// Repone las cadenas grandes: una marca es exactamente token + índice válido; cualquier otra cosa es un error.
const restore = (json, token, big) => JSON.parse(json, (_key, value) => {
  if (typeof value !== "string" || !value.startsWith(token)) return value;
  const index = Number(value.slice(token.length));
  if (!Number.isInteger(index) || index < 0 || index >= big.length || String(index) !== value.slice(token.length)) throw new Error("marca de cadena grande inválida");
  return big[index];
});
parentPort.on("message", (msg) => {
  try {
    const doc = msg.big ? restore(msg.json, msg.token, msg.big) : JSON.parse(msg.json);
    const bytes = encoder.encode(JSON.stringify(doc, null, 2) + "\\n");
    const hash = createHash("sha256").update(bytes).digest("hex");
    const snapshot = own(gzipSync(encoder.encode(MARK + (msg.big ? JSON.stringify(doc) : msg.json)), { level: 6 }));
    parentPort.postMessage({ id: msg.id, bytes, hash, snapshot }, [bytes.buffer, snapshot.buffer]);
  } catch (err) {
    parentPort.postMessage({ id: msg.id, error: String((err && err.message) || err) });
  }
});
`;

interface Pending {
  doc: JavDocument;
  resolve: (out: SerializedDocument) => void;
  reject: (err: unknown) => void;
}

type WorkerReply = { id: number; bytes: Uint8Array; hash: string; snapshot: Uint8Array } | { id: number; error: string };

/** Cierra el hilo tras este tiempo sin trabajo (no retiene memoria ni el proceso). */
const IDLE_MS = 15_000;

export interface DocumentSerializerOptions {
  /**
   * Bytes del último guardado a partir de los cuales se usa el hilo (por debajo, la copia y el viaje cuestan más que
   * serializar aquí). `0`: siempre; `Infinity`: nunca.
   */
  workerFrom?: number;
}

/** Cadenas desde este tamaño viajan aparte al hilo (fotos, fuentes): ninguna propiedad corriente se acerca. */
export const LARGE_STRING_CHARS = 32 * 1024;

export interface StrippedDocument {
  /** JSON compacto con las cadenas grandes cambiadas por `token + índice`. */
  json: string;
  token: string;
  big: string[];
  /** Longitud aproximada (unidades UTF-16) del JSON compacto del documento original: decide si compensa el hilo. */
  length: number;
}

/**
 * JSON compacto del documento sin sus cadenas grandes. Copia solo objetos y listas en el camino hasta una cadena
 * grande; nunca modifica `doc`. `null` si el nonce aparece donde no hay marca (entonces se usa el JSON completo).
 */
export function stripLargeStrings(
  doc: JavDocument,
  minChars = LARGE_STRING_CHARS,
  nonce: string = randomUUID(),
  clean?: WeakSet<object>,
): StrippedDocument | null {
  const token = `\u0000jav-big:${nonce}:`;
  const big: string[] = [];
  let extra = 0;
  const strip = (value: unknown): unknown => {
    if (typeof value === "string") {
      if (value.length < minChars) return value;
      big.push(value);
      const mark = token + (big.length - 1);
      // Estimación (sin escapes: base64 no los tiene) frente al JSON de su marca (lleva un NUL: «\u0000», 6 caracteres).
      extra += value.length + 2 - (mark.length + 7);
      return mark;
    }
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      // Listas ya vistas sin cadenas grandes (los documentos son copia en escritura: una edición pequeña solo crea
      // listas nuevas en su camino). Si alguien mutara una en sitio, su cadena grande iría dentro del JSON: mismo
      // resultado, solo más lento. El `WeakSet` no retiene nada.
      if (clean?.has(value)) return value;
      let out: unknown[] | null = null;
      for (let i = 0; i < value.length; i++) {
        const next = strip(value[i]);
        if (next !== value[i]) (out ??= value.slice())[i] = next;
      }
      if (!out) clean?.add(value);
      return out ?? value;
    }
    const record = value as Record<string, unknown>;
    let out: Record<string, unknown> | null = null;
    // `for…in` (sin la lista de `Object.keys`) recorre 10.000 nodos en ≈ 0,5 ms en vez de ≈ 1,7. Solo se sustituyen
    // propiedades propias: una heredada nunca entra en la copia (y `JSON.stringify` tampoco la escribe).
    for (const key in record) {
      const next = strip(record[key]);
      if (next !== record[key] && Object.hasOwn(record, key)) (out ??= { ...record })[key] = next;
    }
    return out ?? value;
  };
  const json = JSON.stringify(strip(doc));
  if (!big.length) return { json, token, big, length: json.length };
  let seen = 0;
  for (let at = json.indexOf(token.slice(1)); at >= 0; at = json.indexOf(token.slice(1), at + 1)) seen++;
  if (seen !== big.length) return null;
  return { json, token, big, length: json.length + extra };
}

/** Por debajo de esto (≈ 1.500 nodos) serializar en el hilo principal cuesta < 1 ms. */
export const DEFAULT_WORKER_FROM_BYTES = 512 * 1024;

/**
 * Un hilo perezoso por `DocStore`, sin referencia al proceso mientras no hay trabajo. Los trabajos se resuelven en
 * el orden en que se piden (un solo hilo, cola FIFO); el orden de los guardados lo sigue poniendo `DocStore.write`.
 */
export class DocumentSerializer {
  private worker: Worker | null = null;
  private broken = false;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private idle: NodeJS.Timeout | null = null;
  private readonly workerFrom: number;
  /** Listas sin cadenas grandes ya recorridas (ver `stripLargeStrings`). */
  private readonly clean = new WeakSet<object>();

  constructor(options: DocumentSerializerOptions = {}) {
    this.workerFrom = options.workerFrom ?? DEFAULT_WORKER_FROM_BYTES;
  }

  /** `sizeHint`: bytes del último guardado de ese documento (o `undefined` si no hay). */
  serialize(doc: JavDocument, sizeHint?: number): Promise<SerializedDocument> {
    if (this.broken || this.workerFrom === Infinity) return new Promise((resolve) => resolve(serializeDocumentSync(doc)));
    // Siempre sin cadenas grandes: da el tamaño real (la pista es del guardado ANTERIOR, y una foto recién insertada
    // la deja corta: ese primer guardado pagaba aquí texto indentado, UTF-8 y huella, 9–15 ms con 4 MB) y es justo lo
    // que se manda al hilo. `JSON.stringify` de una foto en el hilo principal costaba hasta 30 ms (Node 24, o una
    // cadena concatenada en Node 26).
    const stripped = stripLargeStrings(doc, LARGE_STRING_CHARS, randomUUID(), this.clean);
    const length = stripped?.length ?? Infinity;
    const big = this.workerFrom === 0 || length >= this.workerFrom || (sizeHint !== undefined && sizeHint >= this.workerFrom);
    if (!big) return new Promise((resolve) => resolve(serializeDocumentSync(doc)));
    const worker = this.ensureWorker();
    if (!worker) return new Promise((resolve) => resolve(serializeDocumentSync(doc)));
    const id = ++this.seq;
    return new Promise<SerializedDocument>((resolve, reject) => {
      this.pending.set(id, { doc, resolve, reject });
      if (this.idle) {
        clearTimeout(this.idle);
        this.idle = null;
      }
      worker.ref();
      try {
        worker.postMessage(
          stripped?.big.length ? { id, json: stripped.json, token: stripped.token, big: stripped.big } : { id, json: stripped?.json ?? JSON.stringify(doc) },
        );
      } catch {
        // No se pudo copiar (no debería con datos JSON): aquí mismo, con el mismo resultado o el mismo error.
        this.settleSync(id);
      }
    });
  }

  /** Termina el hilo (lo pendiente se resuelve en el hilo principal). */
  async close(): Promise<void> {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const worker = this.worker;
    this.worker = null;
    for (const id of [...this.pending.keys()]) this.settleSync(id);
    if (worker) await worker.terminate().catch(() => {});
  }

  /** ¿Hay un hilo vivo? (pruebas). */
  get running(): boolean {
    return this.worker !== null;
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    try {
      const worker = new Worker(WORKER_SOURCE, { eval: true, name: "jav-serializer", env: {} });
      worker.unref();
      worker.on("message", (reply: WorkerReply) => this.onReply(reply));
      worker.on("error", (err) => this.fail(worker, err));
      worker.on("exit", (code) => {
        if (this.worker === worker) this.fail(worker, new Error(`el hilo terminó (código ${code})`));
      });
      this.worker = worker;
      return worker;
    } catch (err) {
      this.fail(null, err);
      return null;
    }
  }

  private onReply(reply: WorkerReply) {
    const job = this.pending.get(reply.id);
    if (!job) return;
    if ("error" in reply) {
      // El mismo cálculo aquí da el mismo error (o el resultado, si el fallo fue del hilo): visible para quien guarda.
      this.settleSync(reply.id);
    } else {
      this.pending.delete(reply.id);
      job.resolve({ bytes: reply.bytes, hash: reply.hash, snapshot: reply.snapshot });
    }
    this.afterJob();
  }

  private settleSync(id: number) {
    const job = this.pending.get(id);
    if (!job) return;
    this.pending.delete(id);
    try {
      job.resolve(serializeDocumentSync(job.doc));
    } catch (err) {
      job.reject(err);
    }
  }

  private afterJob() {
    const worker = this.worker;
    if (!worker || this.pending.size) return;
    worker.unref();
    this.idle = setTimeout(() => {
      this.idle = null;
      if (this.worker === worker && !this.pending.size) {
        this.worker = null;
        void worker.terminate().catch(() => {});
      }
    }, IDLE_MS);
    this.idle.unref();
  }

  /** El hilo no está disponible: lo pendiente y lo que venga se hace en el hilo principal (con aviso, una vez). */
  private fail(worker: Worker | null, err: unknown) {
    if (worker && this.worker !== worker) return;
    if (!this.broken) console.error("[jav] el hilo de guardado no está disponible; se serializa en el hilo principal:", err);
    this.broken = true;
    this.worker = null;
    for (const id of [...this.pending.keys()]) this.settleSync(id);
    if (worker) void worker.terminate().catch(() => {});
  }
}
