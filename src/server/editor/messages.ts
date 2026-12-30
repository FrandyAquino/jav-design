import type { RegistriesRpc } from '../api/registriesRpc.ts';
import { EDITOR_CONTEXT } from "../collaboration/context.ts";
import { handleBranchRequest, type BranchesRpc } from "../api/branchesRpc.ts";
import type { PluginsRpc } from "../api/pluginsRpc.ts";
import { EDITOR_SIGNATURE, personSignature } from "../../core/agents/signature.ts";
import { createCodeMessageHandler } from "./codeMessages.ts";
import { commitPenEdit, type PenEditMessage } from "./penMessages.ts";
import { EDITOR_ORIGIN } from "../api/editorOrigin.ts";
import { captureDisabledReply, type CaptureMessageHandler } from "./captureMessages.ts";
import type { HomeSystemMessageHandler } from "./homeSystemMessages.ts";
import type { HandoffMessageHandler } from "./handoffMessages.ts";
import { TRAVEL_LOST, isEditorDocumentEdit, refOf, ASSET_PROCESS_KINDS, DELIVERIES, DOCUMENT_ACTIONS, MAX_IMPORT_DROPPED, MAX_IMPORT_MESSAGE_BYTES, QUEUE_ACTIONS, GROUP_RECOVERY_ACTIONS, type GroupRecoveryAction } from "../../core/editorProtocol.ts";
import { AsyncLocalStorage } from "node:async_hooks";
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
import { LIBRARY_ID, MAX_USE_UNITS } from "../../core/library/shared.ts";
import { isGroupId } from "../../core/agents/group.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";
import type { VariableConflict } from "../../core/library/variableMerge.ts";
import type { VariableConflictMode } from "../../core/model/types.ts";
import { LIBRARY_ACTIONS, LibraryConflictError, type LibraryAction, type LibraryActionResult, type LibraryListResult } from "../api/libraryRpc.ts";
import type { Rpc } from "../api/rpc.ts";
import { assetDoneOf, type AssetResult, type AssetsRpc } from "../api/assetsRpc.ts";
import type { AssetJobView } from "../../core/assets/assets.ts";
import { ASSET_SETTINGS_FIELDS, type AssetSettingsView } from "../../core/assets/settings.ts";
import { AssetSettingsError, SETTINGS_SAVE_FAILED, type LiveAssetSettings } from "../assets/settings.ts";
import type { WebRpc } from "../api/webRpc.ts";
import { DOCUMENT_ERRORS, DocumentActionError, type DocumentRpc } from "../api/documentRpc.ts";
import { handleVersionRequest, type VersionsRpc } from "../api/versionsRpc.ts";
import { handleShareRequest, type ShareRpc } from "../api/shareRpc.ts";
import { SHARE_ERRORS } from "../../core/export/share.ts";
import { handleApiProviderMessage } from "../agents/api/editorMessages.ts";
import type { ProfileStore } from "../agents/api/profileStore.ts";
import type { DocStore } from "../storage/documents.ts";
import type { EditorHub } from "./hub.ts";
import { withActor } from "../agents/activityActor.ts";

export type EditorMessage =
  | {type:"screenshot:stage";reqId:number;stage:string}
  | { type:"mcp:request"; ref:string; request:unknown }
  | { type: "home-system:request"; ref: string; request: unknown }
  | { type: "handoff:status" | "handoff:accept" | "handoff:requirement"; ref: string; [key: string]: unknown }
  | ({ type: "branch:request" } & Record<string, unknown>)
  | ({ type: "plugin:request" } & Record<string, unknown>)
  | ({ type: "human:join" | "human:update" } & Record<string, unknown>)
  | ({ type: "code:request" | "code:cancel" } & Record<string, unknown>)
  | { type: "share:request"; ref: string; action: unknown; id: unknown; shareId?: unknown; analytics?: unknown }
  | { type: "agent:apiProviders"; ref: string }
  | { type: "agent:apiProviderSave"; ref: string; profile: unknown }
  | { type: "agent:apiProviderRemove"; ref: string; id: string }
  | { type: "history:request"; ref: string; action: unknown; id: unknown; versionId?: unknown; name?: unknown; revision?: unknown; warningId?: unknown }
  | { type: "agents:subscribe"; protocol: number }
  | { type: "agent:resync"; id: string }
  | { type: "doc:subscribe"; protocol: number; scans?: number; timeline?: number }
  | { type: "doc:resync" }
  /** Vuelve a listar la carpeta (cambios externos); el catálogo solo se reenvía si cambió (issue #25). */
  | { type: "doc:catalog" }
  | { type: "doc:retry-save"; id: string; revision: number }
  | { type: "doc:confirm"; docId: string; ref: string }
  | PenEditMessage
  | { type: "open"; id: string }
  | { type: "create"; name: string; template?: string }
  | { type: "kit"; kit: string; includeDemo?: boolean; docId?: string; page?: string }
  | { type: "page"; id: string; docId?: string }
  | {
      type: "ops";
      ref?: string;
      expectedVariables?: string;
      expectedThemes?: string;
      docId?: string;
      ops: Op[];
      intent?: string;
      page?: string;
      /** Lotes seguidos con el mismo id son un solo Deshacer (`state/undoGesture.ts`). */
      gesture?: string;
      variables?: Record<string, Variable | null>;
      themes?: Record<string, ThemeAxisInput | null>;
    }
  /** `docId`: el documento que la ventana tiene delante; si ya no es el que ve el socket, se rechaza. */
  | { type: "undo"; docId?: string; ref?: string }
  | { type: "redo"; docId?: string; ref?: string }
  | { type: "selection"; ids: string[]; docId?: string; page?: string; home?: boolean }
  /** Parche de variables y/o ejes de tema (al menos uno); `null` borra. Un solo commit. */
  | { type: "variables"; docId?: string; variables?: Record<string, Variable | null>; themes?: Record<string, ThemeAxisInput | null> }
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
   * Gestionar documentos (Sprint 6): solo este canal, nunca el RPC ni el MCP. Responden solo a este socket con
   * `doc:managed {ref, action, ok: true, id, active, name?, created?}` | `{ref, action, ok: false, error}`.
   * Borrar y enviar a la papelera requieren el nombre confirmado. Mostrar en carpeta solo recibe un id.
   */
  | { type: "doc:rename"; ref: string; id: unknown; name: unknown; expectedName?: unknown }
  | { type: "doc:duplicate"; ref: string; id: unknown }
  | { type: "doc:delete"; ref: string; id: unknown; name: unknown }
  | { type: "doc:trash"; ref: string; id: unknown; name: unknown }
  | { type: "doc:reveal"; ref: string; id: unknown }
  /**
   * Importar una web (spec 025 · D9): responde solo a este socket con `web:progress {ref, step}`* y un único
   * `web:imported {ref, ok: true, ...ImportWebResult}` | `{ref, ok: false, error, code?}`. Campo a campo y firmado «Tú».
   */
  | { type: "web:import"; ref: string; url: string; device?: string; selector?: string; docId?: unknown; page?: unknown }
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
  /** `ref` opcional para clientes que esperan confirmación; clientes antiguos reciben el hilo como siempre. */
  | { type: "agent:queue"; ref?: string; threadId: string; action: string; queueId?: string }
  /** Lista del menú `/` (D4): responde `agent:skills {skills, dir, errors}` solo a este socket, sin cuerpos. */
  | { type: "agent:skills" }
  /** «Deshacer lo que hizo Nova» (D7): responde `agent:reverted` o `agent:error`. */
  | { type: "agent:revert"; ref: string; threadId: string; checkpointId: string }
  /** U5 · «Revisar cambios»: resumen sin valores del encargo exacto. Responde `agent:reviewed` o `agent:error`. */
  | { type: "agent:review"; ref: string; threadId: string; checkpointId: string; docId: string }
  /** Varios agentes en paralelo (spec 021 · D12): `spec` es un `LaunchSpec` sin validar; lo valida el lanzador. */
  | { type: "team:request"; ref:string; action:string; spec?:unknown; teamId?:string; objective?:unknown; expectedGeneration?:number }
  | { type: "agent:launch"; ref: string; spec: unknown }
  | { type: "agent:stopGroup"; groupId: string }
  | { type: "agent:recoverGroup"; ref: string; groupId: string; action: string }
  /** Crítico de variantes a mano (spec 019 · V6): responde `agent:judging {ref, threadId}` o `agent:error`. */
  | { type: "agent:judge"; ref: string; groupId: string }
  /** «Usar esta variante» (V7): responde `agent:picked` o `agent:error`. Solo grupos lanzados desde el editor. */
  | { type: "agent:pickVariant"; ref: string; groupId: string; zoneId: string; action: string }
  | { type: "agent:plan"; threadId: string; approve: boolean; note?: string }
  | { type: "agent:stop"; threadId: string }
  | { type: "agent:remove"; threadId: string }
  | { type: "agent:rename"; threadId: string; title: string; was?: string }
  /**
   * Assets con IA (spec 034 · D12, S13): todos firmados «Tú» y construidos campo a campo; las respuestas
   * (`assets:status`, `assets:started`, `assets:done`, `assets:stockResults`) van solo a este socket.
   */
  | { type: "assets:status"; ref: string }
  | { type: "assets:generate"; ref: string; prompt: unknown; provider?: unknown; size?: unknown; parentId?: unknown; replaceId?: unknown }
  | { type: "assets:stockSearch"; ref: string; query: unknown; orientation?: unknown; page?: unknown }
  | { type: "assets:stockInsert"; ref: string; photoId: unknown; parentId?: unknown }
  | { type: "assets:icon"; ref: string; prompt: unknown; style?: unknown; parentId?: unknown; threadId?: unknown; provider?: unknown }
  | { type: "assets:process"; ref: string; kind: unknown; targetId: unknown; colors?: unknown; detail?: unknown; smooth?: unknown }
  /** Cualquier editor puede cancelar cualquier trabajo (la persona manda); llega `assets:jobs` a todos. */
  | { type: "assets:cancel"; jobId: unknown }
  /**
   * Ajustes › Proveedores de imágenes: estado sin secretos (`assets:settings {ref, ok, settings}`) y guardar
   * (`openaiKey`/`unsplashKey`/`localUrl`: ausente o vacío = sin cambios, `null` = borrar). Solo este canal
   * (Host/Origin del editor); nunca el RPC ni el MCP. La respuesta jamás lleva una clave.
   */
  | { type: "assets:settings"; ref: string }
  | { type: "assets:saveSettings"; ref: string; openaiKey?: unknown; unsplashKey?: unknown; localUrl?: unknown }
  | ({ type: "registry:request"; ref: string; action: string } & Record<string, unknown>)
  /**
   * «Capturar web» (spec 066 · fase 2, F2-T9): solo este canal, campo a campo y firmado «Tú» (`captureMessages.ts`).
   * Responden solo a este socket; `capture:state` va solo al socket dueño del navegador de captura.
   */
  | ({ type: "capture:open" | "capture:close" | "capture:take" | "capture:recover" | "capture:decide" | "capture:cancel" | "capture:settings" | "capture:saveSettings" | "capture:clearData"; ref: string } & Record<string, unknown>)
  /** Vista integrada del escritorio (spec 066 · F4-T4): mismo manejador; solo para el socket del renderer nativo. */
  | ({ type: "capture:viewRect" | "capture:navigate" | "capture:nav" | "capture:pick" | "capture:zoom" | "capture:device" | "capture:openFolder"; ref?: string } & Record<string, unknown>)
  /** Navegador integrado: búsqueda, «Elemento padre» e historial (`captureMessages.ts`). */
  | ({ type: "capture:search" | "capture:parent" | "capture:history" | "capture:historyDelete"; ref?: string } & Record<string, unknown>)
  | { type: "result"; reqId: number; ok: boolean; data?: unknown; error?: string };

interface Deps {
  homeSystems?: HomeSystemMessageHandler;
  /** U3 · estado y aceptación humana de la entrega (`handoffMessages.ts`). */
  handoff?: HandoffMessageHandler;
  mcpRegistration?: Pick<import("../mcpRegistration.ts").McpRegistration, "request">;
  hub: EditorHub;
  rpc: Rpc;
  teams?: Rpc;
  store: DocStore;
  agents: AgentRunner;
  /** Lanzador de grupos (el mismo que usa `spawnAgents` del MCP, con los mismos topes). */
  launcher: Pick<Launcher, "launch" | "stopGroup" | "judge" | "pick" | "recover">;
  /** Skills del usuario (spec 022 · D4). Sin él, `agent:skills` responde solo las de Jav… si el runner las tiene. */
  skills?: Pick<SkillStore, "list">;
  /** Puntos de control (D7). Sin él, `agent:revert` responde que el punto ya no existe. */
  checkpoints?: Pick<CheckpointRecorder, "revert"> & Partial<Pick<CheckpointRecorder, "changes">>;
  /** Importar una web (spec 025). Sin él, `web:import` responde que está desactivada. */
  web?: Pick<WebRpc, "runWebImport">;
  /** Assets con IA (spec 034). Sin él, los `assets:*` responden «desactivada». */
  assets?: AssetsWs;
  /** Ajustes de proveedores de imágenes. Sin él, `assets:settings`/`assets:saveSettings` responden «no disponibles». */
  assetSettings?: Pick<LiveAssetSettings, "view" | "update">;
  /** Gestión de documentos por el WS del editor. */
  documents?: DocumentRpc;
  versions?: VersionsRpc;
  registries?: RegistriesRpc;
  plugins?: PluginsRpc;
  branches?: BranchesRpc;
  share?: ShareRpc;
  apiProfiles?: Pick<ProfileStore, "list" | "save" | "remove">;
  /** «Capturar web» (spec 066 · F2-T9). Sin él (`JAV_WEB_IMPORT=0`), los `capture:*` responden `disabled`. */
  capture?: CaptureMessageHandler;
}

/** Lo que el WS usa del RPC de assets (nunca su objeto `http`). */
export type AssetsWs = Pick<AssetsRpc, "status" | "generateImage" | "stockSearch" | "stockInsert" | "icon" | "removeBackground" | "vectorize" | "cancel" | "settled">;

/** Lo que hace el editor pasa por el mismo RPC que los agentes, firmado como la persona. */
const USER = EDITOR_SIGNATURE;


const PICK_ACTION_MESSAGE = 'acción desconocida: usa "archive" (archivar) o "delete" (borrar)';

function groupIdOf(raw: unknown): string {
  if (!isGroupId(raw)) throw new Error(GROUP_NOT_FOUND);
  return raw;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ── Librerías compartidas (spec 032) ──────────────────────────────────

const LIBRARY_PARAM_MAX = 200;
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
    const components = msg.components.filter((c): c is string => typeof c === "string" && c.length > 0 && c.length <= LIBRARY_PARAM_MAX).slice(0, MAX_USE_UNITS);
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
export const MAX_IMPORT_CHARS = MAX_IMPORT_MESSAGE_BYTES;
const IMPORT_NAME_MAX = 120;
const IMPORT_FALLBACK_NAME = "Importado";
const IMPORT_DROPPED_CHARS = 120;
const IMPORT_EMPTY = "el archivo está vacío";
const IMPORT_TOO_BIG = `el archivo es demasiado grande (máx. ${MAX_IMPORT_MESSAGE_BYTES / (1024 * 1024)} MB)`;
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
  return { dropped: all.slice(0, MAX_IMPORT_DROPPED).map((d) => oneLine(String(d), IMPORT_DROPPED_CHARS)), droppedCount: all.length };
}

// Ids que genera el servidor (hilos y `c…` puntos de control; la cola usa `QUEUE_ID`): cortos y sin estructura.
const THREAD_ID = /^[\w-]{1,64}$/;
const SHORT_ID = /^[a-z0-9]{1,40}$/;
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
    ...(typeof msg.delivery === "string" && (DELIVERIES as readonly string[]).includes(msg.delivery) ? { delivery: msg.delivery } : {}),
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

// ── Assets con IA (spec 034 · S13) ────────────────────────────────────

/**
 * Quién espera el id de un trabajo que está a punto de empezar: `main.ts` envuelve `jobs.start` y llama a
 * `announceAssetJob` con el id; el `assets:*` de este socket lo recibe por el contexto asíncrono y manda
 * `assets:started` antes de que el trabajo termine (las respuestas de `generateImage` y compañía llegan al final).
 */
const assetJobStarts = new AsyncLocalStorage<(jobId: string) => void>();
export function announceAssetJob(jobId: string): void {
  assetJobStarts.getStore()?.(jobId);
}

const ASSET_DISABLED = "La generación de assets está desactivada (JAV_ASSETS=0).";
const ASSET_TEXT_MAX = 2000;
const ASSET_ID_MAX = 128;
const ASSET_WARNINGS_MAX = 8;

/** Texto del cliente acotado o nada (la validación de verdad es la del RPC). */
const assetText = (raw: unknown, max = ASSET_ID_MAX): string | undefined => (typeof raw === "string" && raw.length <= max ? raw : undefined);
const assetNumber = (raw: unknown): number | undefined => (typeof raw === "number" && Number.isFinite(raw) ? raw : undefined);
/** Sin claves `undefined`: lo que no viene no llega. */
function defined(o: Record<string, unknown> & { agent: string }): Record<string, unknown> & { agent: string } {
  const out: Record<string, unknown> & { agent: string } = { agent: o.agent };
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out;
}

/** Parámetros de cada `assets:*` campo a campo y firmados «Tú» (`agent`, `chat`, `docId`, `group`, `x`, `y`… nunca llegan). */
export function assetParams(msg: Record<string, unknown>): (Record<string, unknown> & { agent: string }) | null {
  switch (msg.type) {
    case "assets:generate":
      return defined({ prompt: assetText(msg.prompt, ASSET_TEXT_MAX) ?? "", provider: assetText(msg.provider, 32), size: assetText(msg.size, 32), parentId: assetText(msg.parentId), replaceId: assetText(msg.replaceId), agent: USER });
    case "assets:stockSearch":
      return defined({ query: assetText(msg.query, ASSET_TEXT_MAX) ?? "", orientation: assetText(msg.orientation, 32), page: assetNumber(msg.page), thumbs: true, agent: USER });
    case "assets:stockInsert":
      return defined({ photoId: assetText(msg.photoId, 64) ?? "", parentId: assetText(msg.parentId), agent: USER });
    case "assets:icon":
      return defined({ prompt: assetText(msg.prompt, ASSET_TEXT_MAX) ?? "", style: assetText(msg.style, 32), parentId: assetText(msg.parentId), threadId: assetText(msg.threadId, 64), provider: assetText(msg.provider, 32), agent: USER });
    case "assets:process":
      if (typeof msg.kind !== "string" || !(ASSET_PROCESS_KINDS as readonly string[]).includes(msg.kind)) return null;
      return defined({
        id: assetText(msg.targetId) ?? "",
        ...(msg.kind === "vectorize" ? { colors: assetNumber(msg.colors), detail: assetText(msg.detail, 32), smooth: typeof msg.smooth === "boolean" ? msg.smooth : undefined } : {}),
        agent: USER,
      });
    default:
      return null;
  }
}

/** Vistas de trabajos para `assets:jobs` campo a campo: sin dueño, hilo ni prompt. */
export function assetJobsMessage(views: readonly AssetJobView[]): { type: "assets:jobs"; jobs: AssetJobView[] } {
  return {
    type: "assets:jobs",
    jobs: views.map((v) => ({
      id: v.id,
      kind: v.kind,
      docId: v.docId,
      pageId: v.pageId,
      parentId: v.parentId,
      targetId: v.targetId,
      box: v.box ? { x: v.box.x, y: v.box.y, width: v.box.width, height: v.box.height } : null,
      step: v.step,
      progress: v.progress,
      by: v.by,
      startedAt: v.startedAt,
    })),
  };
}

/** `assets:done` de un resultado: solo id y avisos de Jav (nunca el prompt ni textos del proveedor). */
function assetDoneBody(r: AssetResult): Record<string, unknown> {
  const warnings = Array.isArray(r.warnings) ? r.warnings.filter((w): w is string => typeof w === "string").slice(0, ASSET_WARNINGS_MAX).map((w) => oneLine(w, 200)) : [];
  return { ok: true, id: r.id, ...(warnings.length ? { warnings } : {}) };
}

/** `assets:*` → respuestas solo a `ws`. */
async function handleAsset(ws: WebSocket, msg: Record<string, unknown>, assets: AssetsWs | undefined, observe: (body: Record<string, unknown>) => void): Promise<void> {
  const ref = refOf(msg.ref);
  const send = (body: Record<string, unknown>) => ws.send(JSON.stringify(body));
  if (msg.type === "assets:cancel") {
    assets?.cancel(msg.jobId);
    return;
  }
  if (msg.type === "assets:status") {
    if (!assets) return send({ type: "assets:status", ref, status: null, error: ASSET_DISABLED });
    try {
      send({ type: "assets:status", ref, status: await assets.status() });
    } catch (err) {
      send({ type: "assets:status", ref, status: null, error: errorText(err) });
    }
    return;
  }
  if (msg.type === "assets:stockSearch") {
    const reply = (body: Record<string, unknown>) => send({ type: "assets:stockResults", ref, ...body });
    if (!assets) return reply({ ok: false, error: ASSET_DISABLED, code: "disabled" });
    try {
      const r = await assets.stockSearch(assetParams(msg) as unknown as Parameters<AssetsWs["stockSearch"]>[0]);
      reply({
        ok: true,
        results: r.results.map((p) => ({
          photoId: p.photoId,
          description: p.description,
          photographer: p.photographer,
          username: p.username,
          profileUrl: p.profileUrl,
          width: p.width,
          height: p.height,
          color: p.color,
          ...(typeof p.thumb === "string" ? { thumb: p.thumb } : {}),
        })),
        total: r.total,
        page: r.page,
        pages: r.pages,
      });
    } catch (err) {
      reply(assetDoneOf(err) as unknown as Record<string, unknown>);
    }
    return;
  }

  // Trabajos: `assets:started` en cuanto existe el trabajo y un único `assets:done` al final.
  let jobId: string | undefined;
  const done = (body: Record<string, unknown>) => {
    observe(body);
    send({ type: "assets:done", ref, ...(jobId ? { jobId } : {}), ...body });
  };
  if (!assets) return done({ ok: false, error: ASSET_DISABLED, code: "disabled" });
  const params = assetParams(msg);
  if (!params) return done({ ok: false, error: "acción desconocida", code: "rejected" });
  const started = (id: string) => {
    if (jobId) return;
    jobId = id;
    send({ type: "assets:started", ref, jobId: id });
  };
  try {
    if (msg.type === "assets:icon") {
      // El icono vuelve al encargar (con el hilo); su final llega cuando el agente entrega o termina sin entregar.
      const r = await assets.icon(params as unknown as Parameters<AssetsWs["icon"]>[0]);
      jobId = r.jobId;
      send({ type: "assets:started", ref, jobId: r.jobId, threadId: r.threadId });
      const outcome = await assets.settled(r.jobId);
      done(outcome ? (outcome as unknown as Record<string, unknown>) : { ok: false, error: "Generación cancelada.", code: "canceled" });
      return;
    }
    const run = (): Promise<AssetResult> => {
      if (msg.type === "assets:generate") return assets.generateImage(params as unknown as Parameters<AssetsWs["generateImage"]>[0]);
      if (msg.type === "assets:stockInsert") return assets.stockInsert(params as unknown as Parameters<AssetsWs["stockInsert"]>[0]);
      return msg.kind === "vectorize"
        ? assets.vectorize(params as unknown as Parameters<AssetsWs["vectorize"]>[0])
        : assets.removeBackground(params as unknown as Parameters<AssetsWs["removeBackground"]>[0]);
    };
    const result = await assetJobStarts.run(started, run);
    done(assetDoneBody(result));
  } catch (err) {
    done(assetDoneOf(err) as unknown as Record<string, unknown>);
  }
}

const SETTINGS_UNAVAILABLE = "Los ajustes de proveedores no están disponibles en este servidor.";

/** Vista de ajustes campo a campo: estados y la URL local, nunca una clave. */
export function settingsViewMessage(v: AssetSettingsView): AssetSettingsView {
  const key = (k: AssetSettingsView["openai"]) => ({ configured: k.configured === true, source: k.source === "env" || k.source === "settings" ? k.source : null });
  const source = v.local.source === "env" || v.local.source === "settings" ? v.local.source : null;
  return {
    openai: key(v.openai),
    unsplash: key(v.unsplash),
    local: { url: typeof v.local.url === "string" ? v.local.url : null, source, ...(typeof v.local.problem === "string" ? { problem: v.local.problem } : {}) },
  };
}

/** `assets:settings` y `assets:saveSettings` → `assets:settings` solo a `ws`. */
async function handleAssetSettings(ws: WebSocket, msg: Record<string, unknown>, settings: Deps["assetSettings"]): Promise<void> {
  const ref = refOf(msg.ref);
  const send = (body: Record<string, unknown>) => ws.send(JSON.stringify({ type: "assets:settings", ref, ...body }));
  if (!settings) return send({ ok: false, error: SETTINGS_UNAVAILABLE });
  if (msg.type === "assets:settings") return send({ ok: true, settings: settingsViewMessage(settings.view()) });
  // Campo a campo: solo los tres conocidos y solo si vienen (ausente ≠ borrar).
  const patch: Record<string, unknown> = {};
  for (const f of ASSET_SETTINGS_FIELDS) if (Object.hasOwn(msg, f) && msg[f] !== undefined) patch[f] = msg[f];
  try {
    send({ ok: true, saved: true, settings: settingsViewMessage(await settings.update(patch)) });
  } catch (err) {
    send({ ok: false, error: err instanceof AssetSettingsError ? err.message : SETTINGS_SAVE_FAILED });
  }
}

const DOCUMENTS_UNAVAILABLE = "Gestionar documentos no está disponible en este servidor.";
const DOCUMENT_FALLBACK = {
  rename: DOCUMENT_ERRORS.rename, duplicate: DOCUMENT_ERRORS.duplicate, delete: DOCUMENT_ERRORS.remove,
  trash: DOCUMENT_ERRORS.trash, reveal: DOCUMENT_ERRORS.reveal,
} as const;

/**
 * `doc:managed` solo a `ws`. El servidor copia únicamente los campos previstos de cada acción.
 */
async function handleDocument(ws: WebSocket, msg: Record<string, unknown>, documents: DocumentRpc | undefined, observe: (body: Record<string, unknown>) => void, nativeEditor: boolean, pendingEdit: boolean): Promise<void> {
  const ref = refOf(msg.ref);
  const action = DOCUMENT_ACTIONS[msg.type as keyof typeof DOCUMENT_ACTIONS];
  const send = (body: Record<string, unknown>) => {
    observe(body);
    ws.send(JSON.stringify({ type: "doc:managed", ref, action, ...body }));
  };
  if (!documents) return send({ ok: false, error: DOCUMENTS_UNAVAILABLE });
  try {
    if (action === "rename") {
      const r = await documents.rename({ id: msg.id, name: msg.name, ...(msg.expectedName !== undefined ? { expectedName: msg.expectedName } : {}) });
      return send({ ok: true, id: r.id, name: r.name, active: r.active });
    }
    if (action === "duplicate") {
      const r = await documents.duplicate({ id: msg.id });
      return send({ ok: true, id: r.id, name: r.name, active: r.active });
    }
    if ((action === "trash" || action === "reveal") && !nativeEditor) {
      throw new DocumentActionError(DOCUMENT_ERRORS.nativeOnly);
    }
    if (action === "reveal") {
      const r = await documents.reveal({ id: msg.id });
      return send({ ok: true, id: r.id, active: r.active });
    }
    if (action === "trash" && pendingEdit) throw new DocumentActionError(DOCUMENT_ERRORS.pending);
    const params = { id: msg.id, name: msg.name };
    const r = action === "trash" ? await documents.trash(params) : await documents.remove(params);
    return send({ ok: true, id: r.id, active: r.active, created: r.created });
  } catch (err) {
    if (!(err instanceof DocumentActionError)) console.error("[jav] gestionar documentos:", err);
    // Sin relanzar: el diálogo muestra el motivo; `{type:"error"}` daría un segundo aviso.
    send({ ok: false, error: err instanceof DocumentActionError ? err.message : DOCUMENT_FALLBACK[action] });
  }
}

/** Mensaje de `web:import` sin `web` (no debería pasar: main.ts siempre lo da). */
const WEB_UNAVAILABLE = "La importación de webs está desactivada (JAV_WEB_IMPORT=0).";
const WEB_RUNNING = "Ya hay una importación de web en curso; espera a que termine.";
const WEB_CANCELED = "Importación cancelada";

const socketKeys = new WeakMap<object, number>();
let socketCount = 0;
/** Número de la conexión dentro de este proceso. */
function socketKey(ws: object): number {
  const known = socketKeys.get(ws);
  if (known) return known;
  socketKeys.set(ws, ++socketCount);
  return socketCount;
}

export function createEditorMessageHandler({ hub, rpc, teams, store, agents, launcher, skills, checkpoints, web, assets, assetSettings, documents, versions, apiProfiles, share, plugins, branches, registries, capture, mcpRegistration, homeSystems, handoff }: Deps) {
  const codeMessage = createCodeMessageHandler(rpc);
  /** Importación de web en curso por socket (con su `ref`): `web:cancel` y el cierre del socket la cancelan. */
  const webImports = new Map<WebSocket, { ref: string | null; controller: AbortController }>();
  /** Documento activo y página de esta ventana (o la activa), como `targetOf` de «Capturar web». */
  const WEB_DOCUMENT_CHANGED = "Cambió el documento. La importación no se inició; vuelve a intentarlo.";
  const webTargetOf = (ws: WebSocket): { docId: string; pageId: string } | undefined => {
    if (typeof store.activePage !== "function" || typeof store.active !== "string" || !store.active) return undefined;
    const docId = store.active;
    const peer = hub.humans?.get(ws);
    const pageId = store.activePage(docId, peer?.docId === docId ? (peer.pageId ?? undefined) : undefined);
    return pageId ? { docId, pageId } : undefined;
  };

  type Edits = { docId: string; pending: Set<Promise<unknown>>; failed: boolean };
  const edits = new WeakMap<WebSocket, Edits>();
  function editsFor(ws: WebSocket) {
    let state = edits.get(ws);
    if (!state || state.docId !== store.active) {
      state = { docId: store.active, pending: new Set(), failed: false };
      edits.set(ws, state);
    }
    return state;
  }

  // Lo que llega por este socket lo hace la persona: actor fijado al recibir el mensaje, no por nombre ni firma.
  return function handle(ws: WebSocket, msg: EditorMessage) {
    return withActor("human", () => handleMessage(ws, msg));
  };

  async function handleMessage(ws: WebSocket, msg: EditorMessage) {
    if (msg.type === "doc:confirm") {
      const ref = refOf(msg.ref);
      try {
        const state = editsFor(ws);
        await Promise.allSettled([...state.pending]);
        if (state.failed) {
          state.failed = false;
          throw new Error("Una edición no se guardó. Revisa el documento antes de descargarlo.");
        }
        const receipt = await hub.confirmDocument(ws, msg.docId);
        ws.send(JSON.stringify({ type: "doc:confirmed", ref, ok: true, ...receipt }));
      } catch (err) {
        ws.send(JSON.stringify({ type: "doc:confirmed", ref, ok: false, error: errorText(err) }));
      }
      return;
    }
    if (!isEditorDocumentEdit(msg.type, msg as Record<string, unknown>)) return dispatch(ws, msg);
    const state = editsFor(ws);
    const work = dispatch(ws, msg, state).catch(err => { state.failed = true; throw err; });
    state.pending.add(work);
    try { return await work; } finally { state.pending.delete(work); }
  }

  async function dispatch(ws: WebSocket, msg: Exclude<EditorMessage, { type: "doc:confirm" }>, edits?: Edits) {
    const rejected = () => { if (edits) edits.failed = true; };
    const observe = (body: Record<string, unknown>) => { if (body.ok === false) rejected(); };
    switch (msg.type) {
      case "home-system:request":
        if (homeSystems) return homeSystems(ws, msg.ref, msg.request);
        ws.send(JSON.stringify({ type: "home-system:result", ref: refOf(msg.ref), ok: false, error: "Importar sistemas no está disponible." }));
        return;
      case "handoff:status":
      case "handoff:accept":
      case "handoff:requirement":
        if (handoff) return handoff(ws, msg);
        ws.send(JSON.stringify({ type: "handoff:result", ref: refOf(msg.ref), ok: false, error: "La entrega guiada no está disponible." }));
        return;
      case "team:request": {
        const methods:Record<string,string>={launch:"teamLaunch",status:"teamStatus",correct:"teamCorrect",stop:"teamStop",resume:"teamResume",revert:"teamRevert",archive:"teamArchive"};
        try {
          const method=Object.hasOwn(methods,msg.action)?methods[msg.action]:undefined;if(!method||!teams?.[method])throw new Error("Acción de equipo no disponible.");
          const spec=msg.spec && typeof msg.spec==="object"?msg.spec as Record<string,unknown>:{};
          const context=await hub.humanContext?.(ws);
          const result=await teams[method]({[EDITOR_CONTEXT]:context,[EDITOR_ORIGIN]:true,agent:USER,objective:msg.action==="launch"?spec.objective:msg.objective,target:spec.target,options:spec.options,teamId:msg.teamId,expectedGeneration:msg.expectedGeneration});
          ws.send(JSON.stringify({type:"team:result",ref:refOf(msg.ref),ok:true,result}));
        }catch(error){rejected();ws.send(JSON.stringify({type:"team:result",ref:refOf(msg.ref),ok:false,error:error instanceof Error?error.message:String(error)}));}
        return;
      }
      case "code:request":
      case "code:cancel":
        return codeMessage(ws, msg, rejected);
      case "capture:open":
      case "capture:close":
      case "capture:take":
      case "capture:recover":
      case "capture:decide":
      case "capture:cancel":
      case "capture:settings":
      case "capture:saveSettings":
      case "capture:clearData":
      case "capture:viewRect":
      case "capture:navigate":
      case "capture:nav":
      case "capture:pick":
      case "capture:zoom":
      case "capture:device":
      case "capture:openFolder":
      case "capture:search":
      case "capture:parent":
      case "capture:history":
      case "capture:historyDelete":
        if (capture) return capture(ws, msg as unknown as Record<string, unknown>, rejected);
        rejected();
        return captureDisabledReply(ws, msg as unknown as Record<string, unknown>);
      case "branch:request": {
        const body = branches ? await handleBranchRequest(branches, msg) : { ok: false, error: 'Ramas no disponibles.' };
        observe(body);
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'branch:result', ref: refOf(msg.ref), ...body }));
        return;
      }
      case "registry:request": {
        try {
          if (!registries) throw new Error('Registries no disponibles.');
          const result = await registries.editor(ws, { action: msg.action, id: msg.id, url: msg.url, references: msg.references, name: msg.name, settings: msg.settings, jobId: msg.jobId, hash: msg.hash, item: msg.item, token: msg.token, resolutions: msg.resolutions, acceptPartial: msg.acceptPartial, revision: msg.revision, patch: msg.patch });
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'registry:result', ref: refOf(msg.ref), ok: true, result }));
        } catch (error) {
          rejected();
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'registry:result', ref: refOf(msg.ref), ok: false, error: error instanceof Error ? error.message : 'No se pudo completar la operación.' }));
        }
        return;
      }
      case "plugin:request": {
        const body = plugins ? await plugins.request(ws, msg) : { ok: false, error: 'Plugins no disponibles.' };
        observe(body);
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'plugin:result', ref: refOf(msg.ref), ...body }));
        return;
      }
      case "share:request": {
        const body = share
          ? await handleShareRequest(share, { action: msg.action, id: msg.id, shareId: msg.shareId, analytics: msg.analytics })
          : { ok: false, error: SHARE_ERRORS.unavailable };
        ws.send(JSON.stringify({ type: "share:result", ref: refOf(msg.ref), ...body }));
        // Otra ventana con la lista abierta no debe seguir ofreciendo un enlace revocado.
        if (body.ok === true && (msg.action === "create" || msg.action === "revoke")) hub.broadcast?.({ type: "share:changed", id: msg.id });
        return;
      }
      case "agent:apiProviders":
      case "agent:apiProviderSave":
      case "agent:apiProviderRemove":
        ws.send(JSON.stringify(await handleApiProviderMessage(msg as unknown as Record<string, unknown>, apiProfiles)));
        return;
      case "history:request": {
        const body = versions
          ? await handleVersionRequest(versions, { action: msg.action, id: msg.id, versionId: msg.versionId, name: msg.name, revision: msg.revision, warningId: msg.warningId })
          : { ok: false, error: "El historial no está disponible en este servidor." };
        observe(body);
        ws.send(JSON.stringify({ type: "history:result", ref: refOf(msg.ref), ...body }));
        return;
      }
      case "assets:status":
      case "assets:generate":
      case "assets:stockSearch":
      case "assets:stockInsert":
      case "assets:icon":
      case "assets:process":
      case "assets:cancel":
        return handleAsset(ws, msg as unknown as Record<string, unknown>, assets, observe);
      case "assets:settings":
      case "assets:saveSettings":
        return handleAssetSettings(ws, msg as unknown as Record<string, unknown>, assetSettings);
      case "doc:rename":
      case "doc:duplicate":
      case "doc:delete":
      case "doc:trash":
      case "doc:reveal": {
        const nativeAction = msg.type === "doc:trash" || msg.type === "doc:reveal";
        const pendingEdit = msg.type === "doc:trash" && !!edits && edits.docId === msg.id && edits.pending.size > 0;
        return handleDocument(ws, msg, documents, observe, nativeAction && hub.isNativeEditor(ws), pendingEdit);
      }
      case "web:import": {
        const ref = refOf(msg.ref);
        const reply = (body: Record<string, unknown>) => {
          observe(body);
          ws.send(JSON.stringify({ type: "web:imported", ref, ...body }));
        };
        if (!web) return reply({ ok: false, error: WEB_UNAVAILABLE });
        if (webImports.has(ws)) return reply({ ok: false, error: WEB_RUNNING, code: "busy" });
        // #15 + #23: el destino lo fija el servidor (documento activo y página de esta ventana), antes de cualquier
        // espera. La ventana manda el documento y la página que está mostrando solo para compararlos: el último
        // snapshot enviado puede no haberse pintado aún si otra ventana activó otro proyecto. Sin identidad, o con
        // una distinta, se rechaza antes de lanzar Chrome; nunca se usa la del cliente como destino.
        const target = webTargetOf(ws);
        if (!target || typeof msg.docId !== "string" || typeof msg.page !== "string" ||
          msg.docId !== target.docId || msg.page !== target.pageId ||
          (typeof hub.visibleDocument === "function" && hub.visibleDocument(ws) !== target.docId)) {
          return reply({ ok: false, error: WEB_DOCUMENT_CHANGED });
        }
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
              ...(target ? { target } : {}),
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
      case "mcp:request": {
        const ref = refOf(msg.ref);
        if (!ref) return;
        try {
          if (!mcpRegistration) throw Error("Las conexiones MCP no están disponibles en esta instancia.");
          const result = await mcpRegistration.request(msg.request, hub.isNativeEditor(ws));
          ws.send(JSON.stringify({type:"mcp:result",ref,ok:true,result}));
        } catch (error) {
          ws.send(JSON.stringify({type:"mcp:result",ref,ok:false,error:errorText(error)}));
        }
        return;
      }
      case "human:join":
        return hub.joinHuman(ws, msg.name);
      case "human:update":
        return hub.humanUpdate(ws, msg);
      case "agents:subscribe":
        hub.threadUpdates.subscribe(ws, msg.protocol);
        return;
      case "agent:resync": {
        if (typeof msg.id !== "string") return;
        const thread = agents.list().find(thread => thread.id === msg.id);
        if (thread) hub.threadUpdates.resync(ws, thread);
        else hub.send(ws, JSON.stringify({ type: "agent:removed", id: msg.id }));
        return;
      }
      case "doc:subscribe":
        return hub.subscribe(ws, msg.protocol, msg.scans, msg.timeline);
      case "doc:resync":
        return hub.resync(ws);
      case "doc:retry-save":
        return hub.retrySave(ws, msg.id, msg.revision);
      case "open": {
        const result = await rpc.openDocument({ id: msg.id });
        capture?.targetChanged();
        return result;
      }
      case "create": {
        const result = await rpc.createDocument({ name: msg.name, template: msg.template });
        capture?.targetChanged();
        return result;
      }
      case "page": {
        if (typeof msg.id !== "string" || !msg.id) throw new Error("falta el id de la página");
        const result = await (hub.humans?.get(ws) ? hub.humanPage(ws, msg.id, msg.docId) : store.setActivePage(store.active, msg.id));
        capture?.targetChanged();
        return result;
      }
      case "pen:paste":
      case "pen:images": {
        const ref = refOf(msg.ref);
        if (!ref) throw new Error("Falta la referencia del pegado de Pen.");
        try {
          const peer = hub.humans?.get(ws);
          const warnings = await commitPenEdit(msg, peer ? personSignature(peer.name) : USER, store, rpc,
            () => hub.matchesPenTarget(ws, msg.docId, msg.page, msg.type === "pen:images" ? msg.revision : undefined));
          ws.send(JSON.stringify({ type: "pen:result", ref, ok: true, warnings }));
        } catch (err) {
          rejected();
          ws.send(JSON.stringify({ type: "pen:result", ref, ok: false, error: errorText(err) }));
        }
        return;
      }
      case "ops": {
        const ref = typeof msg.ref === 'string' ? refOf(msg.ref) : undefined;
        try {
        // #15: el documento que muestra la ventana es obligatorio. Los documentos en blanco comparten id de página,
        // así que sin él un lote retrasado se resolvería contra el activo que otra ventana eligió.
        if (typeof msg.docId !== "string" || msg.docId !== store.active) throw new Error("Cambió el documento. Vuelve a preparar la inserción.");
        // Sin `page`, la activa (la que resuelve rpc.batch).
        const result = await rpc.batch({
          docId: store.active,
          ops: msg.ops,
          intent: msg.intent,
          agent: hub.humans?.get(ws) ? personSignature(hub.humans.get(ws)!.name) : USER,
          // La persona en el editor: única que puede poner la dirección de un frame web (`EDITOR_ORIGIN`).
          [EDITOR_ORIGIN]: true,
          // Dos ventanas con la misma firma nunca comparten gesto.
          ...(typeof msg.gesture === "string" ? { gesture: `${socketKey(ws)}-${msg.gesture}` } : {}),
          ...(typeof msg.page === "string" && msg.page ? { page: msg.page } : {}),
          ...(msg.variables !== undefined ? { variables: msg.variables } : {}),
          ...(msg.themes !== undefined ? { themes: msg.themes } : {}),
          ...(msg.expectedVariables !== undefined ? { expectedVariables: msg.expectedVariables } : {}),
          ...(msg.expectedThemes !== undefined ? { expectedThemes: msg.expectedThemes } : {}),
        });
        if (ref) {
          // Los ids que recibieron los alias `as` del lote: el editor elige así sus propias copias.
          const ids = (result as { bindings?: Record<string, string> } | undefined)?.bindings;
          ws.send(JSON.stringify({type:'ops:result',ref,ok:true,...(ids && Object.keys(ids).length ? {ids} : {})}));
        }
        return result;
        } catch (err) {
          if (edits) edits.failed = true;
          if (!ref) throw err;
          ws.send(JSON.stringify({type:'ops:result',ref,ok:false,error:err instanceof Error ? err.message : 'No se pudo guardar.'}));
          return;
        }
      }
      case "kit":
        if (msg.docId !== undefined && msg.docId !== store.active) throw new Error("Cambió el documento. El kit no se añadió; vuelve a intentarlo.");
        // La página que se veía al pulsar, no la última que abrió otra ventana.
        return rpc.importKit({ docId: store.active, ...(typeof msg.page === "string" ? { page: msg.page } : {}), kit: msg.kit, includeDemo: msg.includeDemo, agent: USER });
      // Por el RPC (mismo candado que lotes y gestionar documentos), con el activo de ahora fijado: un deshacer no se
      // cuela en mitad de un borrado ni cambia el nombre que la persona confirmó.
      // El destino es el documento que ya recibió este socket: un clic retrasado tras un cambio de proyecto desde otra
      // ventana se rechaza sin tocar las pilas del nuevo activo.
      case "doc:catalog":
        return hub.refreshCatalog?.();
      case "undo":
      case "redo": {
        const ref = typeof msg.ref === "string" ? refOf(msg.ref) : undefined;
        try {
        const target = hub.visibleDocument?.(ws);
        if (!target || (msg.docId !== undefined && msg.docId !== target)) {
          throw new Error(`Cambió el documento. ${msg.type === "undo" ? "Deshacer" : "Rehacer"} no se aplicó; vuelve a intentarlo.`);
        }
        // `EDITOR_ORIGIN`: el deshacer de la persona puede reponer la dirección de un frame web (C12).
        const travel = { docId: target, agent: USER, [EDITOR_ORIGIN]: true };
        const result = await (msg.type === "undo" ? rpc.undo(travel) : rpc.redo(travel));
        // El cambio sale antes que su confirmación: quien espera a verlo deshecho (⌘Z y ⌘V seguidos) puede seguir.
        // Deshecho ya está: un fallo al publicarlo no es un fallo de Deshacer, solo deja sin saber qué ve esta ventana.
        const seen = !ref || !hub.publishTo || (await hub.publishTo(ws, target).catch(() => false));
        if (ref && !seen) ws.send(JSON.stringify({ type: "ops:result", ref, ok: false, error: TRAVEL_LOST }));
        else if (ref) ws.send(JSON.stringify({ type: "ops:result", ref, ok: true }));
        return result;
        } catch (err) {
          if (ref) ws.send(JSON.stringify({ type: "ops:result", ref, ok: false, error: errorText(err) }));
          throw err;
        }
      }
      case "selection":
        if (msg.docId !== undefined && msg.docId !== store.active) return;
        hub.setView?.(ws, msg);
        if (msg.home) return;
        store.selection = Array.isArray(msg.ids) ? msg.ids.slice(0, 200).filter(id => typeof id === "string" && id.length <= 256) : [];
        if (hub.humans?.get(ws)) return hub.humanSelection(ws, msg.ids, msg.docId, msg.page);
        return;
      case "variables":
        if (msg.docId !== undefined && msg.docId !== store.active) throw new Error("Cambió el documento. Las variables no se guardaron; vuelve a intentarlo.");
        return rpc.setVariables({
          docId: store.active,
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
        const fail = (error: string) => {
          rejected();
          ws.send(JSON.stringify({ type: "doc:imported", ref, ok: false, error }));
        };
        const content: unknown = msg.content;
        if (typeof content !== "string" || !content) return fail(IMPORT_EMPTY);
        if (content.length > MAX_IMPORT_CHARS) return fail(IMPORT_TOO_BIG);
        let reply: Record<string, unknown>;
        try {
          // Campo a campo y firmado «Tú»: `agent`, `docId`, `chat` o `group` del cliente no llegan al RPC.
          const result = (await rpc.importDocument({ content, name: importNameOf(msg.name), agent: USER, [EDITOR_ORIGIN]: true })) as { id: string; dropped: string[] };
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
          rejected();
          ws.send(JSON.stringify({ type: "library:done", ref, ok: false, error: LIBRARY_ACTION_MESSAGE }));
          return;
        }
        let reply: Record<string, unknown>;
        try {
          const r = (await rpc.library({ ...params, [EDITOR_ORIGIN]: true })) as LibraryActionResult;
          reply = { type: "library:done", ref, ok: true, summary: r.summary, added: r.added, updated: r.updated, kept: r.kept, removed: r.removed, warnings: r.warnings, conflicts: r.conflicts };
        } catch (err) {
          // Sin relanzar: el editor muestra el texto (o el diálogo de conflictos); `{type:"error"}` daría un segundo aviso.
          reply = { type: "library:done", ref, ok: false, error: errorText(err), ...(err instanceof LibraryConflictError ? { conflicts: conflictsOf(err.conflicts) } : {}) };
        }
        observe(reply);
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
          const input = sendInputOf(msg, attachments);
          const context = await hub.humanContext?.(ws);
          if (context) input[EDITOR_CONTEXT] = context;
          result = await agents.submit(input, ref ?? undefined, hub.diagnosticOrigin?.(ws));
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
        const ref = refOf(msg.ref);
        try {
        // Campo a campo: hilo, acción de la lista blanca y, si hace falta, el id del mensaje.
        const threadId = msg.threadId;
        if (typeof threadId !== "string" || !THREAD_ID.test(threadId)) throw new Error("la conversación ya no existe");
        const action: unknown = msg.action;
        if (typeof action !== "string" || !(QUEUE_ACTIONS as readonly string[]).includes(action)) throw new Error("acción de cola desconocida");
        const queueId: unknown = msg.queueId;
        if (action !== "resume" && (typeof queueId !== "string" || !QUEUE_ID.test(queueId))) throw new Error("ese mensaje ya no está en la cola");
        // La respuesta es el hilo, que el runner difunde (`agent:thread`).
        await agents.queueAction(threadId, action, action === "resume" ? undefined : queueId);
        if (ref) ws.send(JSON.stringify({ type: 'agent:queue-result', ref, ok: true }));
        } catch (error) {
          if (ref) ws.send(JSON.stringify({ type: 'agent:queue-result', ref, ok: false, error: errorText(error) }));
          throw error;
        }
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
      case "agent:review": {
        const ref = refOf(msg.ref);
        try {
          const { threadId, checkpointId, docId } = msg;
          if (typeof threadId !== "string" || !THREAD_ID.test(threadId)) throw new Error("la conversación ya no existe");
          if (!checkpoints?.changes || typeof checkpointId !== "string" || !SHORT_ID.test(checkpointId)) throw new Error(CHECKPOINT_MISSING);
          if (typeof docId !== "string" || !docId || docId.length > 128) throw new Error("Falta el documento del encargo");
          const summary = checkpoints.changes(threadId, checkpointId, docId);
          // Reconstruido campo a campo: ids, nombres y claves; ningún valor del punto de control.
          ws.send(JSON.stringify({
            type: "agent:reviewed", ref, threadId, checkpointId, docId,
            total: summary.total,
            ...(summary.truncated ? { truncated: true } : {}),
            ...(summary.tooBig ? { tooBig: true } : {}),
            entries: summary.entries.map((e) => ({ kind: e.kind, id: e.id, name: e.name, change: e.change, fields: [...e.fields], ...(e.moved ? { moved: true } : {}), ...(e.changedAfter ? { changedAfter: true } : {}) })),
          }));
        } catch (err) {
          ws.send(JSON.stringify({ type: "agent:error", ref, message: errorText(err) }));
          throw err;
        }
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
        // Con orquestador (spec 065) el primero es su hilo: los agentes llegan después.
        const threadIds = [...(result.leadThreadId ? [result.leadThreadId] : []), ...result.agents.map((a) => a.threadId)];
        ws.send(JSON.stringify({ type: "agent:launched", ref, groupId: result.groupId, threadIds }));
        return;
      }
      case "agent:recoverGroup": {
        const ref = refOf(msg.ref);
        if (!ref) throw new Error("Falta la referencia de recuperación");
        try {
          if (!GROUP_RECOVERY_ACTIONS.includes(msg.action as GroupRecoveryAction)) throw new Error("Acción de recuperación desconocida");
          await launcher.recover(groupIdOf(msg.groupId), msg.action as GroupRecoveryAction, "editor");
          ws.send(JSON.stringify({ type: "agent:group-recovery-result", ref, ok: true }));
        } catch (error) {
          ws.send(JSON.stringify({ type: "agent:group-recovery-result", ref, ok: false, error: errorText(error) }));
        }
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
          if (!isNodeIdParam(zoneId)) throw new Error("Esa variante no es de este grupo");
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
      case "agent:rename":
        if (typeof msg.threadId !== "string" || typeof msg.title !== "string" || msg.title.length > 1_000) return;
        return agents.rename(msg.threadId, msg.title, typeof msg.was === "string" ? msg.was : undefined);
      case "screenshot:stage":
        return hub.captureStage(ws, msg.reqId, msg.stage);
      case "result":
        return hub.resolve(ws, msg);
    }
  };
}
