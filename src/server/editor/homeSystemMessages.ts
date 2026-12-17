import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { z } from "zod";
import { refOf } from "../../core/editorProtocol.ts";
import type { HomeSystemReply, HomeSystemRequest, HomeSystemSource } from "../../core/library/homeSystem.ts";
import { homeKitSource, inspectHomeSystem, MAX_HOME_SYSTEM_GROUPS, parseHomeSystem, planHomeSystem, type HomeSystemInventory } from "../../core/library/homeSystemPlan.ts";
import { libraryPages, LibraryError, LibraryInfoSchema } from "../../core/library/shared.ts";
import { blankDocument } from "../../core/library/starter.ts";
import { planUse, validateComponentCopies } from "../../core/library/sync.ts";
import { MAX_IMPORT_CONTENT_BYTES } from "../../core/model/docImport.ts";
import { documentNameProblem, isDocumentId } from "../../core/model/documentName.ts";
import { JavValidationError } from "../../core/model/schema.ts";
import type { Exclusive } from "../api/docLocks.ts";
import type { DocStore, HomeSystemCreation } from "../storage/documents.ts";
import type { LibraryIndex } from "../storage/libraries.ts";

const LIFETIME_MS = 10 * 60_000;
const token = z.uuid();
const docId = z.string().refine(isDocumentId);
const json = z.string().min(1).max(MAX_IMPORT_CONTENT_BYTES).refine(value => Buffer.byteLength(value) <= MAX_IMPORT_CONTENT_BYTES);
const name = z.string().max(120);
const requestSchema: z.ZodType<HomeSystemRequest> = z.discriminatedUnion("action", [
  z.object({ action: z.literal("prepare"), source: z.union([
    z.strictObject({ json }),
    z.strictObject({ docId }),
    z.strictObject({ kitId: z.string().regex(/^[a-z0-9-]{1,128}$/) }),
  ]) }),
  z.object({
    action: z.literal("import"), token, name, groups: z.array(z.string().regex(/^group-[1-9]\d?$/)).min(1).max(MAX_HOME_SYSTEM_GROUPS),
    resolution: z.enum(["arc", "skip", "file"]).optional(), dependencyJson: json.optional(),
  }),
  z.object({ action: z.literal("undo"), token }),
  z.object({ action: z.literal("use"), docId, name }),
]);

interface Draft {
  token: string;
  inventory: HomeSystemInventory;
  timer: NodeJS.Timeout;
}
interface Imported {
  token: string;
  expires: number;
  receipt?: HomeSystemCreation;
  reply: Extract<HomeSystemReply, { kind: "imported" }>;
  undone?: true;
}
interface Session {
  pending: boolean;
  draft?: Draft;
  imported: Imported[];
  lastUse?: { ref: string; name: string; sourceId: string; reply: Extract<HomeSystemReply, { kind: "created" }> };
}
interface Deps {
  store: DocStore;
  libraries: LibraryIndex;
  exclusive: Exclusive;
  randomId: (alphabet: string, length: number) => string;
  inUse: (id: string) => string | null;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

function clearDraft(session: Session) {
  if (session.draft) clearTimeout(session.draft.timer);
  delete session.draft;
}

function checkedName(value: string) {
  const problem = documentNameProblem(value);
  if (problem) throw new LibraryError(problem);
  return value.trim();
}

/** Las propuestas y recibos solo existen en el socket del editor que inició la operación. */
export function createHomeSystemMessages({ store, libraries, exclusive, randomId, inUse }: Deps) {
  const sessions = new WeakMap<WebSocket, Session>();
  const publishing = new Set<string>();

  async function local(id: string) {
    const source = await store.readHomeSystemSource(id);
    if (!source) throw new LibraryError("El documento de origen ya no está disponible.");
    return source;
  }

  async function prepare(source: HomeSystemSource) {
    if ("kitId" in source) {
      const kit = homeKitSource(source.kitId);
      return inspectHomeSystem(kit.primary, kit.dependencies);
    }
    return inspectHomeSystem("docId" in source ? await local(source.docId) : parseHomeSystem(source.json, "Sistema importado"));
  }

  async function run(ws: WebSocket, session: Session, input: HomeSystemRequest, ref: string): Promise<HomeSystemReply> {
    const guard = () => {
      if (ws.readyState !== WebSocket.OPEN) throw new LibraryError("Se cerró la conexión que inició la operación.");
    };
    guard();
    if (input.action === "prepare") {
      clearDraft(session);
      const inventory = await prepare(input.source);
      guard();
      const token = randomUUID();
      const timer = setTimeout(() => clearDraft(session), LIFETIME_MS).unref();
      session.draft = { token, inventory, timer };
      return { kind: "preview", token, name: inventory.name, groups: inventory.groups };
    }

    session.imported = session.imported.filter(imported => imported.expires >= Date.now());
    if (input.action === "undo") {
      const current = session.imported.find(imported => imported.reply.undoToken === input.token);
      if (current?.reply.undoToken !== input.token || !current.receipt) throw new LibraryError("La importación ya no se puede deshacer desde esta ventana.");
      if (current.undone) return { kind: "undone" };
      const receipt = current.receipt;
      // Deja margen frente a los 60 s del cliente incluso si se espera por el candado.
      const deadline = performance.now() + 50_000;
      await exclusive(receipt.id, () => store.undoHomeSystemCreation(receipt, () => {
        guard();
        if (performance.now() >= deadline) throw new LibraryError("No se pudo verificar a tiempo si hay proyectos vinculados. Se conserva el sistema.");
        const busy = inUse(receipt.id);
        if (busy) throw new LibraryError(busy);
      }));
      current.undone = true;
      return { kind: "undone" };
    }

    const name = checkedName(input.name);
    if (input.action === "use") {
      const last = session.lastUse;
      if (last?.ref === ref && last.name === name && last.sourceId === input.docId) return last.reply;
      return exclusive(input.docId, async () => {
        const doc = await local(input.docId);
        if (!doc.library) throw new LibraryError("Ese sistema ya no está publicado.");
        const available = await libraries.list();
        if (available.some(entry => entry.id === doc.library!.id && entry.docId !== input.docId)) {
          throw new LibraryError("Hay varios documentos con el mismo id de sistema.");
        }
        const consumer = blankDocument(name);
        // Las variables y modos de un proyecto nuevo provienen del sistema elegido.
        consumer.variables = {};
        delete consumer.themes;
        const plan = planUse(consumer, { docId: input.docId, doc }, "all", {
          prefix: `l${randomId(ALPHABET, 4)}_`, pageId: "system-library", now: consumer.meta.updatedAt,
        });
        validateComponentCopies(plan.doc, libraryPages(plan.doc));
        if (plan.warnings.length) throw new LibraryError(plan.warnings[0]);
        const { id } = await store.createHomeSystemDocument(plan.doc, guard);
        const reply = { kind: "created" as const, docId: id };
        session.lastUse = { ref, name, sourceId: input.docId, reply };
        return reply;
      });
    }

    const current = session.imported.find(imported => imported.token === input.token);
    if (current) {
      if (current.undone) throw new LibraryError("La importación ya se deshizo. Prepara el sistema de nuevo.");
      return current.reply;
    }
    const draft = session.draft;
    if (draft?.token !== input.token) throw new LibraryError("La preparación caducó. Vuelve a elegir el origen.");
    if ((input.resolution === "file") !== (input.dependencyJson !== undefined)) {
      throw new LibraryError("Elige un archivo Jav con los componentes que faltan.");
    }
    const dependency = input.dependencyJson === undefined ? undefined : parseHomeSystem(input.dependencyJson, "Dependencias");
    const now = new Date().toISOString();
    const plan = planHomeSystem(draft.inventory, name, input.groups, input.resolution, now, dependency);
    if (plan.kind === "missing") return { ...plan, token: draft.token };

    const entries = await libraries.list();
    const ids = new Set(entries.map(entry => entry.id));
    let libraryId = "";
    for (let i = 0; i < 64; i++) {
      const candidate = `lib-${randomId(ALPHABET, 10)}`;
      if (!ids.has(candidate) && !publishing.has(candidate)) { libraryId = candidate; break; }
    }
    const info = LibraryInfoSchema.safeParse({ id: libraryId, name, publishedAt: now });
    if (!info.success) throw new LibraryError("No se pudo publicar el sistema. Usa un nombre válido de una sola línea.");
    plan.doc.library = info.data;
    publishing.add(libraryId);
    try {
      const { id, receipt } = await store.createHomeSystemDocument(plan.doc, () => {
        guard();
        if (session.draft !== draft) throw new LibraryError("La preparación caducó. Vuelve a elegir el origen.");
      });
      const reply = {
        kind: "imported" as const, docId: id, name, units: plan.units, groups: plan.groups, linked: plan.linked, undoToken: randomUUID(),
      };
      if (session.draft === draft) clearDraft(session);
      session.imported.push({ token: draft.token, expires: Date.now() + LIFETIME_MS, receipt, reply });
      if (session.imported.length > 8) session.imported.shift();
      return reply;
    } finally {
      publishing.delete(libraryId);
    }
  }

  return async (ws: WebSocket, rawRef: unknown, request: unknown) => {
    const ref = refOf(rawRef);
    if (!ref || ws.readyState !== WebSocket.OPEN) return;
    let session = sessions.get(ws);
    if (!session) {
      const created: Session = { pending: false, imported: [] };
      sessions.set(ws, created);
      ws.once("close", () => {
        clearDraft(created);
        sessions.delete(ws);
      });
      session = created;
    }
    const send = (body: { ok: true; result: HomeSystemReply } | { ok: false; error: string }) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "home-system:result", ref, ...body }));
    };
    if (session.pending) return send({ ok: false, error: "Ya hay una operación con sistemas en curso." });
    const input = requestSchema.safeParse(request);
    if (!input.success) return send({ ok: false, error: "La solicitud del sistema no es válida o supera el tamaño permitido." });
    session.pending = true;
    try {
      send({ ok: true, result: await run(ws, session, input.data, ref) });
    } catch (err) {
      const message = err instanceof LibraryError || err instanceof JavValidationError
        ? err.message.slice(0, 400) : "El servidor no pudo completar la operación del sistema.";
      send({ ok: false, error: message });
    } finally {
      session.pending = false;
    }
  };
}

export type HomeSystemMessageHandler = ReturnType<typeof createHomeSystemMessages>;
