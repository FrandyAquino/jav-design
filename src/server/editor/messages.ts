import type { WebSocket } from "ws";
import { isAttachmentSource, type AgentProvider, type AgentRole } from "../../core/agents/chat.ts";
import type { SkillInfo } from "../../core/agents/skills.ts";
import { isPickAction } from "../../core/agents/variants.ts";
import type { FontInput } from "../../core/model/fontsPatch.ts";
import type { ThemeAxisInput } from "../../core/model/themes.ts";
import type { Variable } from "../../core/model/types.ts";
import type { Op } from "../../core/operations/ops.ts";
import { GROUP_NOT_FOUND, type Launcher } from "../agents/launcher.ts";
import type { AgentRunner, AttachmentInput, SendInput } from "../agents/runner.ts";
import type { CheckpointRecorder } from "../agents/checkpoints.ts";
import { QUEUE_ID } from "../agents/queue.ts";
import type { SkillStore } from "../agents/skills.ts";
import { LIBRARY_ID } from "../../core/library/shared.ts";
import type { VariableConflict } from "../../core/library/variableMerge.ts";
import type { VariableConflictMode } from "../../core/model/types.ts";
import { LIBRARY_ACTIONS, LibraryConflictError, type LibraryAction, type LibraryActionResult, type LibraryListResult } from "../api/libraryRpc.ts";
import type { Rpc } from "../api/rpc.ts";
import type { WebRpc } from "../api/webRpc.ts";
import type { DocStore } from "../storage/documents.ts";
import type { EditorHub } from "./hub.ts";

/** Mensajes que el editor manda por WebSocket. */
export type EditorMessage =
  | { type: "doc:subscribe"; protocol: number }
  | { type: "doc:resync" }
  | { type: "open"; id: string }
  | { type: "create"; name: string; template?: string }
  | { type: "kit"; kit: string; includeDemo?: boolean }
  | { type: "page"; id: string }
  | {
      type: "ops";
      ops: Op[];
      intent?: string;
      page?: string;
      variables?: Record<string, Variable | null>;
      themes?: Record<string, ThemeAxisInput | null>;
    }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "selection"; ids: string[] }
  /** Parche de variables y/o ejes de tema (al menos uno); `null` borra. Un solo commit. */
  | { type: "variables"; variables?: Record<string, Variable | null>; themes?: Record<string, ThemeAxisInput | null> }
  /**
   * Fuentes propias (solo la persona, nunca los agentes): alta (`add`, base64 sin prefijo) y baja (`remove`, ids
   * `f-…`) en un solo commit. Responde a este socket con `fonts:result` y el mismo `ref`.
   */
  | { type: "fonts"; ref?: string; add?: FontInput[]; remove?: string[] }
  /**
   * Importar un `.jav` desde la web (spec 024 · D1): crea un documento nuevo y lo activa. Responde solo a este
   * socket con `doc:imported` y el mismo `ref`; un fallo va en `ok:false`, nunca como `{type:"error"}`.
   */
  | { type: "doc:import"; ref: string; name: string; content: string }
  /**
   * Importar una web (spec 025 · D9): responde solo a este socket con `web:progress {ref, step}`* y un único
   * `web:imported {ref, ok: true, ...ImportWebResult}` | `{ref, ok: false, error, code?}`. Campo a campo y firmado «Tú».
   */
  | { type: "web:import"; ref: string; url: string; device?: string; selector?: string }
  /** Cancela la importación de este socket con ese `ref`; de otro socket u otro `ref` no hace nada. */
  | { type: "web:cancel"; ref: string }
  /**
   * Librerías compartidas (spec 032 · D11): estado del documento activo. Responde solo a este socket con
   * `library:list {ref, ok: true, self, available, links, units?}` | `{ref, ok: false, error}`.
   */
  | { type: "library:list"; ref: string; library?: unknown }
  /**
   * Publicar, dejar de compartir, usar, actualizar, reconectar o quitar en el documento activo. Responde solo a
   * este socket con `library:done {ref, ok: true, summary, added, updated, kept, removed, warnings, conflicts}` |
   * `{ref, ok: false, error, conflicts?}` (con `conflicts`: variables que chocan al «Usar» sin política elegida).
   * Campo a campo y firmado «Tú».
   */
  | { type: "library:action"; ref: string; action: unknown; library?: unknown; components?: unknown; to?: unknown; variables?: unknown }
  | {
      type: "agent:send";
      ref: string;
      threadId?: string;
      provider: AgentProvider;
      model?: string;
      settings?: unknown;
      prompt: string;
      role?: AgentRole;
      review?: number;
      withSelection?: boolean;
      attachments?: AttachmentInput[];
      agentNames?: unknown;
      /** Skill elegida con `/` (spec 022 · D4): solo el nombre; el servidor lee el cuerpo al enviar. */
      skill?: unknown;
      /** Con el hilo trabajando (D5): "queue" (por defecto) o "interrupt". */
      delivery?: unknown;
    }
  /** Cola de un hilo (D5): sin `ref`; la respuesta es el `agent:thread` emitido y un rechazo, `error`. */
  | { type: "agent:queue"; threadId: string; action: string; queueId?: string }
  /** Lista del menú `/` (D4): responde `agent:skills {skills, dir, errors}` solo a este socket, sin cuerpos. */
  | { type: "agent:skills" }
  /** «Deshacer lo que hizo Nova» (D7): responde `agent:reverted` o `agent:error`. */
  | { type: "agent:revert"; ref: string; threadId: string; checkpointId: string }
  /** Varios agentes en paralelo (spec 021 · D12): `spec` es un `LaunchSpec` sin validar; lo valida el lanzador. */
  | { type: "agent:launch"; ref: string; spec: unknown }
  | { type: "agent:stopGroup"; groupId: string }
  /** Crítico de variantes a mano (spec 019 · V6): responde `agent:judging {ref, threadId}` o `agent:error`. */
  | { type: "agent:judge"; ref: string; groupId: string }
  /** «Usar esta variante» (V7): responde `agent:picked` o `agent:error`. Solo grupos lanzados desde el editor. */
  | { type: "agent:pickVariant"; ref: string; groupId: string; zoneId: string; action: string }
  | { type: "agent:plan"; threadId: string; approve: boolean; note?: string }
  | { type: "agent:stop"; threadId: string }
  | { type: "agent:remove"; threadId: string }
  | { type: "result"; reqId: number; ok: boolean; data?: unknown; error?: string };

interface Deps {
  hub: EditorHub;
  rpc: Rpc;
  store: DocStore;
  agents: AgentRunner;
  /** Lanzador de grupos (el mismo que usa `spawnAgents` del MCP, con los mismos topes). */
  launcher: Pick<Launcher, "launch" | "stopGroup" | "judge" | "pick">;
  /** Skills del usuario (spec 022 · D4). Sin él, `agent:skills` responde solo las de Jav… si el runner las tiene. */
  skills?: Pick<SkillStore, "list">;
  /** Puntos de control (D7). Sin él, `agent:revert` responde que el punto ya no existe. */
  checkpoints?: Pick<CheckpointRecorder, "revert">;
  /** Importar una web (spec 025). Sin él, `web:import` responde que está desactivada. */
  web?: Pick<WebRpc, "runWebImport">;
}

/** Lo que hace el editor pasa por el mismo RPC que los agentes, firmado como "Tú". */
const USER = "Tú";

/** `ref` solo sirve para emparejar la respuesta: corto y sin estructura. */
const refOf = (raw: unknown): string | null => (typeof raw === "string" ? raw.slice(0, 64) : null);

// Mismos formatos que `core/agents/group.ts` (ids de grupo y de nodo): lo que no encaja no llega al lanzador.
const GROUP_ID = /^g[a-z0-9]{1,31}$/;
const NODE_ID = /^[\w-]{1,128}$/;
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
const PICK_ACTION_MESSAGE = 'acción desconocida: usa "archive" (archivar) o "delete" (borrar)';

function groupIdOf(raw: unknown): string {
  if (typeof raw !== "string" || !GROUP_ID.test(raw)) throw new Error(GROUP_NOT_FOUND);
  return raw;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ── Librerías compartidas (spec 032) ──────────────────────────────────

const LIBRARY_PARAM_MAX = 200;
const LIBRARY_COMPONENTS_MAX = 20;
const LIBRARY_MODES: readonly VariableConflictMode[] = ["keep", "replace", "rename"];
const LIBRARY_ACTION_MESSAGE = `acción desconocida: usa ${LIBRARY_ACTIONS.join(", ")}`;
/** Conflictos que viajan al diálogo del editor: solo estos campos (y como mucho 500, el tope de D3). */
const MAX_WS_CONFLICTS = 500;

/** Texto corto o nada (lo demás lo valida `libraryRpc`). */
const libraryText = (raw: unknown): string | undefined => (typeof raw === "string" && raw && raw.length <= LIBRARY_PARAM_MAX ? raw : undefined);

/**
 * Parámetros de `library:action` campo a campo (S10): solo `action`, `library`, `components`, `to` y `variables`,
 * más `agent: USER`. `agent`, `docId`, `chat`, `group`, `noRemote` o `askConflicts` del cliente nunca llegan.
 * Devuelve null si la acción no es de la lista (no se llama al RPC).
 */
export function libraryActionParams(msg: { action?: unknown; library?: unknown; components?: unknown; to?: unknown; variables?: unknown }): Record<string, unknown> | null {
  const action = msg.action;
  if (typeof action !== "string" || !(LIBRARY_ACTIONS as readonly string[]).includes(action)) return null;
  const params: Record<string, unknown> = { action: action as LibraryAction };
  const library = libraryText(msg.library);
  if (library !== undefined) params.library = library;
  if (Array.isArray(msg.components)) {
    const components = msg.components.filter((c): c is string => typeof c === "string" && c.length > 0 && c.length <= LIBRARY_PARAM_MAX).slice(0, LIBRARY_COMPONENTS_MAX);
    if (components.length) params.components = components;
  }
  const to = libraryText(msg.to);
  if (to !== undefined) params.to = to;
  const variables = typeof msg.variables === "string" && LIBRARY_MODES.includes(msg.variables as VariableConflictMode) ? msg.variables : undefined;
  if (variables !== undefined) params.variables = variables;
  // «Usar» sin política: si hay variables que chocan, el editor pregunta con el diálogo de pegar (D9).
  if (action === "use" && variables === undefined) params.askConflicts = true;
  params.agent = USER;
  return params;
}

const conflictsOf = (list: readonly VariableConflict[]) =>
  list.slice(0, MAX_WS_CONFLICTS).map((c) => ({ name: c.name, here: c.here, copied: c.copied, renameTo: c.renameTo }));

/** Antirrebote de `library:changed` por librería (D7, S9). */
export const LIBRARY_CHANGED_DELAY_MS = 1500;

interface LibraryNotifierDeps {
  broadcast: (message: { type: "library:changed"; id: string; docId: string }) => void;
  delayMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

/**
 * Avisa a los editores de que una librería guardó cambios (D7 en vivo, S9): `library:changed {id, docId}` sin
 * contenido, como mucho uno pendiente por librería. El primer cambio arma el reloj y los siguientes solo actualizan
 * el `docId` (no lo reinician: un agente que edita sin parar no deja la librería sin aviso). Dejar de compartir
 * también avisa con el id que tenía. El consumidor nunca se escribe: el editor vuelve a pedir el estado.
 */
export function createLibraryChangeNotifier({ broadcast, delayMs = LIBRARY_CHANGED_DELAY_MS, setTimer, clearTimer }: LibraryNotifierDeps) {
  const arm =
    setTimer ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return t;
    });
  const disarm = clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const pending = new Map<string, { docId: string; timer: unknown }>();
  /** Documento → id de librería de su último cambio (para avisar al dejar de compartir). */
  const libraryOfDoc = new Map<string, string>();

  const schedule = (id: string, docId: string) => {
    const entry = pending.get(id);
    if (entry) {
      entry.docId = docId;
      return;
    }
    const next = { docId, timer: null as unknown };
    next.timer = arm(() => {
      pending.delete(id);
      broadcast({ type: "library:changed", id, docId: next.docId });
    }, delayMs);
    pending.set(id, next);
  };

  return {
    change(docId: string, doc: { library?: { id?: unknown } } | null | undefined) {
      const raw = doc?.library?.id;
      const id = typeof raw === "string" && LIBRARY_ID.test(raw) ? raw : null;
      const prev = libraryOfDoc.get(docId);
      if (prev && prev !== id) schedule(prev, docId);
      if (id) {
        libraryOfDoc.set(docId, id);
        schedule(id, docId);
      } else libraryOfDoc.delete(docId);
    },
    /** Avisos pendientes (pruebas). */
    get pending() {
      return pending.size;
    },
    dispose() {
      for (const { timer } of pending.values()) disarm(timer);
      pending.clear();
      libraryOfDoc.clear();
    },
  };
}

/** Tope de `content` en `doc:import` (defensa en profundidad: el WS corta a 25 MB y `DocStore` a 50 MB). */
export const MAX_IMPORT_CHARS = 24 * 1024 * 1024;
const IMPORT_NAME_MAX = 120;
const IMPORT_FALLBACK_NAME = "Importado";
const IMPORT_DROPPED_MAX = 50;
const IMPORT_DROPPED_CHARS = 120;
const IMPORT_EMPTY = "el archivo está vacío";
const IMPORT_TOO_BIG = "el archivo es demasiado grande (máx. 24 MB)";
// Controles, DEL y separadores de línea/párrafo Unicode: el texto vuelve al editor y debe caber en una línea.
const LINE_BREAKS = /[\u0000-\u001f\u007f\u2028\u2029]/g;
const oneLine = (s: string, max: number) => s.replace(LINE_BREAKS, " ").trim().slice(0, max);

/** Nombre de reserva de `doc:import`: una línea, ≤ 120; si no es texto o queda vacío, «Importado». */
export function importNameOf(raw: unknown): string {
  if (typeof raw !== "string") return IMPORT_FALLBACK_NAME;
  return oneLine(raw, IMPORT_NAME_MAX) || IMPORT_FALLBACK_NAME;
}

/** Valores descartados acotados: un `.jav` con miles de valores rotos no debe dar una respuesta enorme. */
export function droppedOf(list: string[]): { dropped: string[]; droppedCount: number } {
  const all = Array.isArray(list) ? list : [];
  return { dropped: all.slice(0, IMPORT_DROPPED_MAX).map((d) => oneLine(String(d), IMPORT_DROPPED_CHARS)), droppedCount: all.length };
}

// Ids que genera el servidor (hilos y `c…` puntos de control; la cola usa `QUEUE_ID`): cortos y sin estructura.
const THREAD_ID = /^[\w-]{1,64}$/;
const SHORT_ID = /^[a-z0-9]{1,40}$/;
const DELIVERIES = new Set(["queue", "interrupt"]);
const QUEUE_ACTIONS = new Set(["remove", "now", "resume"]);
const CHECKPOINT_MISSING = "Ese punto de control ya no existe";

/** Lista del menú `/` campo a campo: nombre, descripción y origen (nunca el cuerpo ni rutas de archivos). */
function skillInfoOf(s: SkillInfo): SkillInfo {
  return { name: String(s.name), description: String(s.description), source: s.source === "jav" ? "jav" : "user" };
}

/**
 * `SendInput` campo a campo: nada de `...msg`, así `group`, `agentName` u otras claves que mande un cliente
 * nunca llegan al runner (solo `sendGrouped` pone grupo y nombre).
 */
function sendInputOf(msg: Extract<EditorMessage, { type: "agent:send" }>, attachments: AttachmentInput[] | undefined): SendInput {
  return {
    provider: msg.provider,
    prompt: typeof msg.prompt === "string" ? msg.prompt : "",
    ...(typeof msg.threadId === "string" && msg.threadId ? { threadId: msg.threadId } : {}),
    ...(typeof msg.model === "string" ? { model: msg.model } : {}),
    ...(msg.settings !== undefined ? { settings: msg.settings } : {}),
    ...(typeof msg.role === "string" ? { role: msg.role } : {}),
    ...(typeof msg.review === "number" ? { review: msg.review } : {}),
    ...(typeof msg.withSelection === "boolean" ? { withSelection: msg.withSelection } : {}),
    ...(attachments ? { attachments } : {}),
    ...(msg.agentNames !== undefined ? { agentNames: msg.agentNames } : {}),
    ...(typeof msg.skill === "string" && msg.skill ? { skill: msg.skill.slice(0, 64) } : {}),
    ...(typeof msg.delivery === "string" && DELIVERIES.has(msg.delivery) ? { delivery: msg.delivery } : {}),
  };
}

/** Del cliente solo se toman id, nombre y origen; tipo y medidas los deriva el servidor del disco. */
function attachmentsOf(raw: unknown): AttachmentInput[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.map((a): AttachmentInput => ({
    id: typeof a?.id === "string" ? a.id : "",
    ...(typeof a?.name === "string" ? { name: a.name.slice(0, 200) } : {}),
    ...(isAttachmentSource(a?.source) && a.source !== "upload" ? { source: a.source } : {}),
  }));
}

/** Mensaje de `web:import` sin `web` (no debería pasar: main.ts siempre lo da). */
const WEB_UNAVAILABLE = "La importación de webs está desactivada (JAV_WEB_IMPORT=0).";
const WEB_RUNNING = "Ya hay una importación de web en curso; espera a que termine.";
const WEB_CANCELED = "Importación cancelada";

export function createEditorMessageHandler({ hub, rpc, store, agents, launcher, skills, checkpoints, web }: Deps) {
  /** Importación de web en curso por socket (con su `ref`): `web:cancel` y el cierre del socket la cancelan. */
  const webImports = new Map<WebSocket, { ref: string | null; controller: AbortController }>();

  return async function handle(ws: WebSocket, msg: EditorMessage) {
    switch (msg.type) {
      case "web:import": {
        const ref = refOf(msg.ref);
        const reply = (body: Record<string, unknown>) => ws.send(JSON.stringify({ type: "web:imported", ref, ...body }));
        if (!web) return reply({ ok: false, error: WEB_UNAVAILABLE });
        if (webImports.has(ws)) return reply({ ok: false, error: WEB_RUNNING, code: "busy" });
        const controller = new AbortController();
        const entry = { ref, controller };
        webImports.set(ws, entry);
        // Sin socket no hay a quién entregar el resultado: cerrar cancela (y el servidor mata Chrome y borra el perfil).
        const onClose = () => controller.abort();
        const closable = ws as unknown as { once?: (e: string, f: () => void) => void; off?: (e: string, f: () => void) => void };
        closable.once?.("close", onClose);
        let body: Record<string, unknown>;
        try {
          // Campo a campo y firmado «Tú»: `agent`, `chat`, `docId`, `group`, `parentId`… del cliente no llegan.
          const result = await web.runWebImport(
            {
              url: typeof msg.url === "string" ? msg.url : "",
              ...(typeof msg.device === "string" ? { device: msg.device } : {}),
              ...(typeof msg.selector === "string" ? { selector: msg.selector } : {}),
              agent: USER,
              embedFonts: true,
            },
            {
              signal: controller.signal,
              onStep: (step) => {
                if (!controller.signal.aborted) ws.send(JSON.stringify({ type: "web:progress", ref, step }));
              },
            },
          );
          body = { ok: true, ...result };
        } catch (err) {
          const canceled = controller.signal.aborted;
          // Sin relanzar: el diálogo muestra el motivo; `{type:"error"}` daría un segundo aviso.
          body = { ok: false, error: canceled ? WEB_CANCELED : errorText(err), ...(canceled ? { code: "canceled" } : {}) };
        } finally {
          if (webImports.get(ws) === entry) webImports.delete(ws);
          closable.off?.("close", onClose);
        }
        reply(body);
        return;
      }
      case "web:cancel": {
        const entry = webImports.get(ws);
        if (!entry || entry.ref !== refOf(msg.ref)) return;
        // Fuera del mapa ya: un `web:import` justo después no es «en curso»; el importador espera a que la
        // cancelada termine de limpiar (mata Chrome, borra el perfil) antes de lanzar la nueva.
        webImports.delete(ws);
        entry.controller.abort();
        return;
      }
      case "doc:subscribe":
        return hub.subscribe(ws, msg.protocol);
      case "doc:resync":
        return hub.resync(ws);
      case "open":
        return rpc.openDocument({ id: msg.id });
      case "create":
        return rpc.createDocument({ name: msg.name, template: msg.template });
      case "page":
        if (typeof msg.id !== "string" || !msg.id) throw new Error("falta el id de la página");
        return store.setActivePage(store.active, msg.id);
      case "ops":
        // Sin `page`, la activa (la que resuelve rpc.batch).
        return rpc.batch({
          ops: msg.ops,
          intent: msg.intent,
          agent: USER,
          ...(typeof msg.page === "string" && msg.page ? { page: msg.page } : {}),
          ...(msg.variables !== undefined ? { variables: msg.variables } : {}),
          ...(msg.themes !== undefined ? { themes: msg.themes } : {}),
        });
      case "kit":
        return rpc.importKit({ kit: msg.kit, includeDemo: msg.includeDemo, agent: USER });
      case "undo":
        return store.undo(store.active, USER);
      case "redo":
        return store.redo(store.active, USER);
      case "selection":
        store.selection = Array.isArray(msg.ids) ? msg.ids.slice(0, 200) : [];
        return;
      case "variables":
        return rpc.setVariables({
          ...(msg.variables !== undefined ? { variables: msg.variables } : {}),
          ...(msg.themes !== undefined ? { themes: msg.themes } : {}),
          agent: USER,
        });
      case "fonts": {
        const ref = refOf(msg.ref);
        try {
          const result = (await rpc.setFonts({ add: msg.add, remove: msg.remove, agent: USER })) as { ids: string[]; warnings: string[] };
          ws.send(JSON.stringify({ type: "fonts:result", ref, ok: true, ids: result.ids, warnings: result.warnings }));
        } catch (err) {
          ws.send(JSON.stringify({ type: "fonts:result", ref, ok: false, error: err instanceof Error ? err.message : String(err) }));
          // Y el aviso de siempre (`{type:"error"}` → showError).
          throw err;
        }
        return;
      }
      case "doc:import": {
        const ref = refOf(msg.ref);
        const fail = (error: string) => ws.send(JSON.stringify({ type: "doc:imported", ref, ok: false, error }));
        const content: unknown = msg.content;
        if (typeof content !== "string" || !content) return fail(IMPORT_EMPTY);
        if (content.length > MAX_IMPORT_CHARS) return fail(IMPORT_TOO_BIG);
        let reply: Record<string, unknown>;
        try {
          // Campo a campo y firmado «Tú»: `agent`, `docId`, `chat` o `group` del cliente no llegan al RPC.
          const result = (await rpc.importDocument({ content, name: importNameOf(msg.name), agent: USER })) as { id: string; dropped: string[] };
          const doc = await store.get(result.id);
          reply = { type: "doc:imported", ref, ok: true, id: result.id, name: doc.name, ...droppedOf(result.dropped) };
        } catch (err) {
          // Sin relanzar: el editor ya avisa con el nombre del archivo; `{type:"error"}` daría un segundo aviso rojo.
          return fail(errorText(err));
        }
        ws.send(JSON.stringify(reply));
        return;
      }
      case "library:list": {
        const ref = refOf(msg.ref);
        let reply: Record<string, unknown>;
        try {
          // Campo a campo: solo `library` (documento activo, firmado «Tú»).
          const library = libraryText(msg.library);
          const result = (await rpc.listLibraries({ ...(library !== undefined ? { library } : {}), agent: USER })) as LibraryListResult;
          reply = {
            type: "library:list",
            ref,
            ok: true,
            self: result.self,
            available: result.available,
            links: result.links,
            ...(result.units ? { units: { items: result.units, total: result.unitsTotal ?? result.units.length } } : {}),
          };
        } catch (err) {
          reply = { type: "library:list", ref, ok: false, error: errorText(err) };
        }
        ws.send(JSON.stringify(reply));
        return;
      }
      case "library:action": {
        const ref = refOf(msg.ref);
        const params = libraryActionParams(msg);
        if (!params) {
          ws.send(JSON.stringify({ type: "library:done", ref, ok: false, error: LIBRARY_ACTION_MESSAGE }));
          return;
        }
        let reply: Record<string, unknown>;
        try {
          const r = (await rpc.library(params)) as LibraryActionResult;
          reply = { type: "library:done", ref, ok: true, summary: r.summary, added: r.added, updated: r.updated, kept: r.kept, removed: r.removed, warnings: r.warnings, conflicts: r.conflicts };
        } catch (err) {
          // Sin relanzar: el editor muestra el texto (o el diálogo de conflictos); `{type:"error"}` daría un segundo aviso.
          reply = { type: "library:done", ref, ok: false, error: errorText(err), ...(err instanceof LibraryConflictError ? { conflicts: conflictsOf(err.conflicts) } : {}) };
        }
        ws.send(JSON.stringify(reply));
        return;
      }
      case "agent:send": {
        const ref = refOf(msg.ref);
        const attachments = attachmentsOf(msg.attachments);
        let result: Awaited<ReturnType<typeof agents.submit>>;
        try {
          if (msg.attachments !== undefined && !attachments) throw new Error("adjuntos inválidos");
          if (msg.skill !== undefined && msg.skill !== null && msg.skill !== "" && typeof msg.skill !== "string") throw new Error("skill no válida");
          result = await agents.submit(sendInputOf(msg, attachments));
        } catch (err) {
          // Con su `ref`, para que el compositor que lo envió (y solo ese) recupere texto y adjuntos.
          // El `throw` mantiene el aviso visible de siempre (`{type:"error"}`).
          ws.send(JSON.stringify({ type: "agent:error", ref, message: errorText(err) }));
          throw err;
        }
        // En cola (D5): el compositor se vacía; la cola llega con el hilo (`agent:thread`).
        if (result.queueId) {
          ws.send(JSON.stringify({ type: "agent:queued", ref, threadId: result.thread.id, queueId: result.queueId }));
          return;
        }
        // Solo quien lo pidió abre la conversación nueva.
        ws.send(JSON.stringify({ type: "agent:started", ref, threadId: result.thread.id }));
        return;
      }
      case "agent:queue": {
        // Campo a campo: hilo, acción de la lista blanca y, si hace falta, el id del mensaje.
        const threadId = msg.threadId;
        if (typeof threadId !== "string" || !THREAD_ID.test(threadId)) throw new Error("la conversación ya no existe");
        const action: unknown = msg.action;
        if (typeof action !== "string" || !QUEUE_ACTIONS.has(action)) throw new Error("acción de cola desconocida");
        const queueId: unknown = msg.queueId;
        if (action !== "resume" && (typeof queueId !== "string" || !QUEUE_ID.test(queueId))) throw new Error("ese mensaje ya no está en la cola");
        // La respuesta es el hilo, que el runner difunde (`agent:thread`).
        await agents.queueAction(threadId, action, action === "resume" ? undefined : queueId);
        return;
      }
      case "agent:skills": {
        const list = skills ? await skills.list() : null;
        // Solo a este socket. Sin cuerpos: `SkillInfo` y errores reconstruidos campo a campo; `dir` es el del servidor.
        ws.send(
          JSON.stringify({
            type: "agent:skills",
            skills: (list?.skills ?? []).map(skillInfoOf),
            dir: list?.dir ?? "",
            errors: (list?.errors ?? []).map((e) => ({ name: String(e.name), message: String(e.message) })),
          }),
        );
        return;
      }
      case "agent:revert": {
        const ref = refOf(msg.ref);
        let outcome: Awaited<ReturnType<CheckpointRecorder["revert"]>>;
        try {
          const threadId = msg.threadId;
          const checkpointId = msg.checkpointId;
          if (typeof threadId !== "string" || !THREAD_ID.test(threadId)) throw new Error("la conversación ya no existe");
          if (!checkpoints || typeof checkpointId !== "string" || !SHORT_ID.test(checkpointId)) throw new Error(CHECKPOINT_MISSING);
          // Hilo parado, documento activo, un solo commit firmado «Tú»: lo comprueba el recorder.
          outcome = await checkpoints.revert(threadId, checkpointId);
        } catch (err) {
          ws.send(JSON.stringify({ type: "agent:error", ref, message: errorText(err) }));
          throw err;
        }
        ws.send(
          JSON.stringify({
            type: "agent:reverted",
            ref,
            threadId: outcome.threadId,
            checkpointId: outcome.checkpointId,
            reverted: outcome.reverted,
            // Solo el resumen que pinta el editor; nunca valores del documento.
            conflicts: outcome.conflicts.map((c) => ({ id: c.id, name: c.name, reason: c.reason })),
          }),
        );
        return;
      }
      case "agent:launch": {
        const ref = refOf(msg.ref);
        let result: Awaited<ReturnType<typeof launcher.launch>>;
        try {
          // Firmado como «Tú» por el lanzador; mismos topes (6 trabajando) que el MCP.
          result = await launcher.launch(msg.spec, "editor");
        } catch (err) {
          ws.send(JSON.stringify({ type: "agent:error", ref, message: err instanceof Error ? err.message : String(err) }));
          throw err;
        }
        // Solo a quien lo pidió: abre el primer agente del grupo.
        ws.send(JSON.stringify({ type: "agent:launched", ref, groupId: result.groupId, threadIds: result.agents.map((a) => a.threadId) }));
        return;
      }
      case "agent:stopGroup":
        // Sin `origin`: la persona puede detener cualquier grupo, también los lanzados por un agente externo.
        try {
          launcher.stopGroup(String(msg.groupId));
        } catch (err) {
          // Grupo sin hilos (se borraron todos, o el editor tenía una vista antigua): no hay nada que detener.
          if (!(err instanceof Error && err.message === GROUP_NOT_FOUND)) throw err;
        }
        return;
      case "agent:judge": {
        const ref = refOf(msg.ref);
        let result: Awaited<ReturnType<typeof launcher.judge>>;
        try {
          result = await launcher.judge(groupIdOf(msg.groupId), "editor");
        } catch (err) {
          ws.send(JSON.stringify({ type: "agent:error", ref, message: errorText(err) }));
          throw err;
        }
        // Solo a quien lo pidió; el hilo del juez llega a todos por `agent:thread`.
        ws.send(JSON.stringify({ type: "agent:judging", ref, threadId: result.threadId }));
        return;
      }
      case "agent:pickVariant": {
        const ref = refOf(msg.ref);
        let result: Awaited<ReturnType<typeof launcher.pick>>;
        let groupId: string;
        try {
          // Campo a campo: el cliente solo da grupo, elegida y acción; qué se mueve o borra sale de los hilos del grupo.
          groupId = groupIdOf(msg.groupId);
          const zoneId = msg.zoneId;
          if (typeof zoneId !== "string" || !NODE_ID.test(zoneId) || RESERVED_IDS.has(zoneId)) throw new Error("Esa variante no es de este grupo");
          const action: unknown = msg.action;
          if (!isPickAction(action)) throw new Error(PICK_ACTION_MESSAGE);
          result = await launcher.pick(groupId, zoneId, action, "editor");
        } catch (err) {
          ws.send(JSON.stringify({ type: "agent:error", ref, message: errorText(err) }));
          throw err;
        }
        ws.send(
          JSON.stringify({
            type: "agent:picked",
            ref,
            groupId,
            threadId: result.threadId,
            zoneId: result.zoneId,
            action: result.action,
            archived: result.archived,
            deleted: result.deleted,
          }),
        );
        return;
      }
      case "agent:plan":
        return agents.decidePlan(msg.threadId, msg.approve === true, typeof msg.note === "string" ? msg.note : "");
      case "agent:stop":
        return agents.stop(msg.threadId);
      case "agent:remove":
        return agents.remove(msg.threadId);
      case "result":
        return hub.resolve(ws, msg);
    }
  };
}
