// Conversación de un hilo por API (Sprint 7 · R3): una por hilo y rol (`thread.sessions[rol]`), en el formato nativo
// del proveedor para que la continuación lleve intactos los bloques opacos (firmas, razonamiento cifrado). Acotada:
// se guardan encargos enteros (`turns`, cada uno empieza por un mensaje de la persona) y, si pasan del tope, se
// quitan los más antiguos (nunca a medias: una llamada a herramienta sin su resultado rompería la API). Se guarda en
// `<datos>/.agents-api/<id>.json` (0700/0600, atómico): contiene prompts, como `.agents.json`.
//
// Un único presupuesto serializado (`MAX_STORED_BYTES`) para escribir y para leer: lo que `save` acepta, `load` lo
// vuelve a abrir. Lo que no cabe se rechaza al guardar (el archivo anterior queda intacto), nunca se recorta por
// dentro. `load` distingue «no existe» (`null`) de «dañada», «demasiado grande» o «ilegible» (`ConversationError`,
// con un mensaje sin rutas que se puede enseñar).
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { ApiProtocol } from "../../../core/agents/apiProfiles.ts";
import type { Native } from "../../../core/agents/api/types.ts";

export const CONVERSATION_ID = /^api-[a-z0-9]{12}$/;
/** Historial que se intenta conservar: por encima se quitan encargos antiguos enteros (las capturas pesan). */
export const MAX_CONVERSATION_BYTES = 8 * 1024 * 1024;
/** Tope del archivo guardado, el mismo al escribir y al leer. Un encargo solo no puede pasar de aquí. */
export const MAX_STORED_BYTES = 16 * 1024 * 1024;
/** Notas de encargos que no cupieron (texto que se antepone al siguiente mensaje). */
export const MAX_NOTES = 3;
export const MAX_NOTE_CHARS = 8000;

export type ConversationErrorKind = "corrupt" | "too-big" | "unreadable" | "write";

/** Mensajes para la persona: sin rutas, ids de archivo ni contenido. */
export const CONVERSATION_TEXT: Record<ConversationErrorKind, string> = {
  corrupt: "la conversación guardada de este hilo está dañada y no se puede continuar; empieza una conversación nueva",
  "too-big": "la conversación guardada de este hilo es demasiado grande para continuarla; empieza una conversación nueva",
  unreadable: "no se pudo leer la conversación guardada de este hilo; empieza una conversación nueva o revisa los permisos de la carpeta de datos",
  write: "no se pudo guardar la conversación en disco",
};

export class ConversationError extends Error {
  constructor(readonly kind: ConversationErrorKind) {
    super(CONVERSATION_TEXT[kind]);
    this.name = "ConversationError";
  }
}

/** Bytes con los que se guardaría (el mismo `JSON.stringify` que escribe `save`). */
export const storedBytes = (c: Conversation): number => Buffer.byteLength(JSON.stringify(c));

export interface Conversation {
  id: string;
  protocol: ApiProtocol;
  profileId: string;
  apiTarget?: string;
  model: string;
  turns: Native[][];
  /** Resúmenes en texto de encargos que no cupieron enteros (se anteponen al siguiente mensaje y se vacían). */
  notes?: string[];
}

export interface ConversationStore {
  /** `null` si no existe; lanza `ConversationError` si existe pero no se puede continuar. */
  load(id: string): Promise<Conversation | null>;
  /** Lanza `ConversationError("too-big")` sin escribir nada si pasa de `MAX_STORED_BYTES`, `("write")` si falla el disco. */
  save(c: Conversation): Promise<void>;
  remove(id: string): Promise<void>;
}

export const newConversationId = () => `api-${randomBytes(9).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "0").slice(0, 12)}`;

/**
 * Quita encargos antiguos enteros hasta caber en `maxBytes` (el último siempre se queda). Si el último solo pasa de
 * `MAX_STORED_BYTES`, `save` lo rechaza; el runtime lo evita con `API_LIMITS.turnBytes` y, si aun así no cabe, guarda la
 * conversación anterior con una nota (`runtime.ts · persist`).
 */
export function boundConversation(c: Conversation, maxBytes = MAX_CONVERSATION_BYTES): Conversation {
  const turns = [...c.turns];
  let size = Buffer.byteLength(JSON.stringify(turns));
  while (turns.length > 1 && size > maxBytes) {
    size -= Buffer.byteLength(JSON.stringify(turns.shift()));
  }
  return { ...c, turns };
}

/**
 * Valida una conversación leída del disco (forma, no contenido: el contenido es del proveedor). Todo o nada: un
 * encargo con otra forma no se salta (podría dejar una llamada sin su resultado), la conversación entera es inválida.
 */
export function parseConversation(raw: unknown, id: string): Conversation | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const protocols: ApiProtocol[] = ["anthropic", "openai-chat", "openai-responses", "gemini"];
  if (r.id !== id || !protocols.includes(r.protocol as ApiProtocol) || typeof r.profileId !== "string" || typeof r.model !== "string" || !Array.isArray(r.turns)) return null;
  const valid = (t: unknown): t is Native[] => Array.isArray(t) && t.every((x) => x && typeof x === "object" && !Array.isArray(x));
  if (!r.turns.every(valid)) return null;
  let notes: string[] | undefined;
  if (r.notes !== undefined) {
    if (!Array.isArray(r.notes) || r.notes.length > MAX_NOTES || !r.notes.every((n) => typeof n === "string" && n.length <= MAX_NOTE_CHARS)) return null;
    notes = r.notes as string[];
  }
  const apiTarget = typeof r.apiTarget === "string" && /^[0-9a-f]{64}$/.test(r.apiTarget) ? r.apiTarget : undefined;
  return { id, protocol: r.protocol as ApiProtocol, profileId: r.profileId, ...(apiTarget && { apiTarget }), model: r.model, turns: r.turns as Native[][], ...(notes?.length ? { notes } : {}) };
}

/** En memoria (pruebas): mismo presupuesto que el de archivos para que se comporten igual. */
export function createMemoryConversations(maxBytes = MAX_STORED_BYTES): ConversationStore & { all: Map<string, Conversation> } {
  const all = new Map<string, Conversation>();
  return {
    all,
    async load(id) {
      const c = all.get(id);
      return c ? structuredClone(c) : null;
    },
    async save(c) {
      if (storedBytes(c) > maxBytes) throw new ConversationError("too-big");
      all.set(c.id, structuredClone(c));
    },
    async remove(id) {
      all.delete(id);
    },
  };
}

export function createFileConversations(dir: string, maxBytes = MAX_STORED_BYTES): ConversationStore {
  const path = (id: string) => join(dir, `${id}.json`);
  const queue = new Map<string, Promise<unknown>>();
  const serial = (id: string, fn: () => Promise<void>) => {
    const run = (queue.get(id) ?? Promise.resolve()).catch(() => {}).then(fn);
    queue.set(id, run);
    void run.finally(() => {
      if (queue.get(id) === run) queue.delete(id);
    }).catch(() => {});
    return run;
  };
  return {
    async load(id) {
      if (!CONVERSATION_ID.test(id)) return null;
      let handle;
      try {
        try {
          handle = await open(path(id), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code === "ENOENT" || code === "ENOTDIR") return null;
          // Un enlace (O_NOFOLLOW) o algo que no es un archivo: no es una conversación de Jav.
          throw new ConversationError(code === "ELOOP" || code === "EMLINK" ? "corrupt" : "unreadable");
        }
        const st = await handle.stat();
        if (!st.isFile()) throw new ConversationError("corrupt");
        if (st.size > maxBytes) throw new ConversationError("too-big");
        let bytes: Buffer;
        try {
          bytes = await handle.readFile();
        } catch {
          throw new ConversationError("unreadable");
        }
        if (bytes.byteLength > maxBytes) throw new ConversationError("too-big");
        let json: unknown;
        try {
          json = JSON.parse(bytes.toString("utf8"));
        } catch {
          throw new ConversationError("corrupt");
        }
        const c = parseConversation(json, id);
        if (!c) throw new ConversationError("corrupt");
        return c;
      } finally {
        await handle?.close().catch(() => {});
      }
    },
    save(c) {
      if (!CONVERSATION_ID.test(c.id)) return Promise.reject(new Error("conversación inválida"));
      // Mismo presupuesto que `load`, antes de tocar el disco: el archivo anterior se queda como estaba.
      const body = JSON.stringify(c);
      if (Buffer.byteLength(body) > maxBytes) return Promise.reject(new ConversationError("too-big"));
      return serial(c.id, () => write(c.id, body).catch((err: unknown) => {
        // El detalle (con rutas) solo al registro del servidor; quien llama recibe un error sin rutas.
        console.error("[jav] no se pudo guardar una conversación por API:", err instanceof Error ? err.message.split(dir).join("<datos>") : err);
        throw new ConversationError("write");
      }));
    },
    remove(id) {
      if (!CONVERSATION_ID.test(id)) return Promise.resolve();
      return serial(id, () => unlink(path(id)).catch(() => {}));
    },
  };

  async function write(id: string, body: string): Promise<void> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("la carpeta de conversaciones no es válida");
    await chmod(dir, 0o700);
    const tmp = join(dir, `.${id}.${randomBytes(6).toString("hex")}.tmp`);
    const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await handle.writeFile(body, "utf8");
      await handle.sync();
    } catch (err) {
      await handle.close().catch(() => {});
      await unlink(tmp).catch(() => {});
      throw err;
    }
    await handle.close();
    await rename(tmp, path(id)).catch(async (err: unknown) => {
      await unlink(tmp).catch(() => {});
      throw err;
    });
  }
}
