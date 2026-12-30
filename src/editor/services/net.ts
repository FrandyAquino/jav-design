import { currentUndoGesture } from "../state/undoGesture.ts";
import { parseTaskChangeSummary, type TaskChangeSummary } from "../../core/operations/revertSummary.ts";
import { isAgentActivity } from "../../core/agents/activityActor.ts";
import { receiveDocNotice } from "../state/docNotice.ts";
import { cancelPendingClose } from "../state/pendingClose.ts";
import { finishPendingDrawing } from "../state/pendingDrawing.ts";
import { applyThreadDelta, reconcileThreadSnapshot, type ThreadDelta } from "../../core/agents/threadDelta.ts";
import type { TeamWsRequest, TeamResponse, TeamStateEvent } from '../../core/agents/teamProtocol.ts';
import { withActiveEntry } from "../lib/activeCatalog.ts";
import { receiveTeam, removeTeam, useTeams } from '../state/teams.ts';
import { useHumanPresence } from '../state/humanPresence.ts';
import type { HumanPeer } from '../../core/collaboration/presence.ts';
import { locate } from "../../core/model/tree.ts";
import { treeIndex } from "../../core/model/treeIndex.ts";
import { responsiveEdit, responsiveRoot } from "../../core/model/responsive.ts";
import { useResponsive } from "../state/responsive.ts";
import {
  fitsSocket, isEditorDocumentEdit, MAX_IMPORT_DROPPED, MAX_PENDING_CAPTURES,
  WEB_IMPORT_STEPS, NATIVE_RENDERER_QUERY, nativeRendererId,
  type PresenceEvent, type Delivery, type DocumentSaveStatus,
  type DocumentAction, type QueueAction, type WebImportStep,
  TRAVEL_LOST,
} from "../../core/editorProtocol.ts";
import type { CommitReceipt, JournalMessage } from "../../core/agents/activityJournal.ts";
import { createActivityStream } from "./activityStream.ts";
import { receiveCommit } from "./editableFrame.ts";
import { presenceExpiry, receivePresence } from "./agentPresence.ts";
import type { AgentSettings, ProviderCapabilities } from "../../core/agents/settings.ts";
import { historyChanged, setHistoryTransport, type HistoryRequest } from "../state/history.ts";
import { setShareTransport, sharesChanged, type ShareRequest } from "../state/share.ts";
import { handleApiProvidersReply, setApiProvidersTransport } from "../state/apiProviders.ts";
import type { LaunchSpec } from "../../core/agents/group.ts";
import { EXTERNAL_SIGNATURE } from "../../core/agents/signature.ts";
import type { PickAction } from "../../core/agents/variants.ts";
import { isAttachmentSource, type AgentProvider, type AgentRole, type AttachmentSource, type AttachmentType, type ChatAttachment, type ChatThread, type ProviderInfo } from "../../core/agents/chat.ts";
import type { SkillError, SkillInfo } from "../../core/agents/skills.ts";
import type { AssetSettingsField } from "../../core/assets/settings.ts";
import { ASSET_LIMITS, AssetError, VECTOR_DETAILS, type AssetProviderId, type AssetSize, type IconStyle, type VectorDetail } from "../../core/assets/assets.ts";
import type { AssetRunRequest, AssetRunResult } from "./assetClient.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";
import type { Op } from "../../core/operations/ops.ts";
import { boundEditOps } from "../../core/operations/instanceOps.ts";
import { applyDocumentDelta, type DocumentDelta } from "../../core/operations/documentDelta.ts";
import type { FontInput } from "../../core/model/fontsPatch.ts";
import type { JavDocument, Variable } from "../../core/model/types.ts";
import { MAX_UNITS_LISTED, MAX_USE_UNITS, type LibraryUnit } from "../../core/library/shared.ts";
import { MAX_FONTS } from "../../core/model/fontInfo.ts";
import type { LinkState, LinkStatus } from "../../core/library/sync.ts";
import type { ThemeAxisInput } from "../../core/model/themes.ts";
import { clearDrafts, draftViewFor, receiveDraft } from "../state/drafts.ts";
import { enterPage, useEditor, type ActivityEntry, type AgentPresence, type DocInfo, type SkillsState } from "../state/store.ts";
import { endCanvasGesture, patchesForIncomingDocument } from "../state/canvasGesture.ts";
import { pushToast } from "../state/toasts.ts";
import type { ConflictItem } from "../state/pasteConflicts.ts";
import type { LibrariesReply, LibraryActionInput, LibraryDone, LibraryEntry, LibraryUnitsReply } from "../state/libraries.ts";
import { createPendingRequests } from "./pendingRequests.ts";
import { createCaptureClient, type CaptureServerType } from "./captureClient.ts";
import { mayFocusAgentReply, type AgentReplyFocus } from '../lib/agentReplyFocus.ts';
import { batchTraceEnabled, sendDiagnostics } from './sendDiagnostics.ts';
import { prepareDiagnosticFrame } from './diagnosticFrame.ts';
import type { DiagnosticCommit, DiagnosticDelta, DiagnosticStage, FrameObservation } from '../../core/agents/diagnosticEvents.ts';
import { askHandoffConsent, useHandoffConsent, type HandoffConsent } from "../state/handoffConsent.ts";
import type { McpConnectionRequest, McpConnectionState } from "../../core/agents/mcpConnections.ts";
import type { HomeSystemReply, HomeSystemRequest } from "../../core/library/homeSystem.ts";

type ServerMessage = JournalMessage | TeamResponse | TeamStateEvent | {type:'team:archived';id:string}
  | HandoffConsent
  | ({ type: "plugin:result" | "branch:result" | "registry:result" | "mcp:result"; ref: string } & Record<string, unknown>)
  | { type: "human:self"; id: string }
  | { type: "human:peers"; peers: HumanPeer[] }
  | ({ type: "code:result"; ref: string } & Record<string, unknown>)
  | { type: "doc:confirmed"; ref: string; ok: boolean; revision?: string; sequence?: number; error?: string }
  | { type: "ops:result"; ref: string; ok: boolean; error?: string; ids?: Record<string, string> }
  | { type: "pen:result"; ref: string; ok: boolean; error?: string; warnings?: string[] }
  | { type: "screenshot:cancel"; reqId: number }
  | ({ type: "share:result"; ref: string } & Record<string, unknown>)
  | { type: "agent:providers"; providers: ProviderInfo[] }
  | ({ type: "agent:apiProviders" } & Record<string, unknown>)
  | ({ type: "history:result"; ref: string } & Record<string, unknown>)
  | ({ type: "handoff:result"; ref: string; ok: boolean; error?: string; result?: unknown })
  | { type: "handoff:changed"; docId: string }
  | { type: "history:changed"; docId: string }
  | { type: "doc:native-files"; available: boolean }
  | { type: "doc"; activitySession?: string; receipt?: CommitReceipt; id: string; page?: string; revision?: number; doc: JavDocument; documents: DocInfo[]; saveStatus?: DocumentSaveStatus }
  | { type: "agent:diagnostic-stage"; event: DiagnosticStage }
  | { type: "agent:diagnostic-commit"; commit: DiagnosticCommit; pageKey: string; headRevision: string; status: FrameObservation }
  | { type: "doc:delta"; receipt?: CommitReceipt; diagnostic?: DiagnosticDelta; id: string; baseRevision: number; revision: number; delta: DocumentDelta; documents?: DocInfo[]; saveStatus?: DocumentSaveStatus }
  | { type: "doc:save"; id: string; revision: number; status: DocumentSaveStatus }
  | { type: "page"; id: string; page: string }
  | { type: "activity"; entry: ActivityEntry }
  | { type: "activity:history"; entries: ActivityEntry[] }
  | { type: "error"; message: string }
  // #24: lo valida campo a campo `parseDamagedNotice` (dato hostil).
  | { type: "doc:notice"; kind?: unknown; id?: unknown; cause?: unknown; name?: unknown }
  | { type: "screenshot"; reqId: number; docId?: unknown; documentHash?: unknown; revision?: unknown; id?: string; page: string; scale: number; context?: number; expand?: unknown; format?: unknown; maxSide?: unknown; layout?: unknown }
  | ({ type: "motion:export"; reqId: number } & import("../../core/export/motion.ts").MotionExportRequest)
  | { type: "pptx:scene"; reqId: number; docId: string; pageId: string; revision: string; documentHash: string }
  | { type: "agents"; providers: ProviderInfo[]; capabilities?: Record<AgentProvider, ProviderCapabilities>; threads: ChatThread[]; threadRevisions?: Record<string, number> }
  | { type: "agent:thread"; thread: ChatThread; revision?: number }
  | { type: "agent:thread-delta"; id: string; baseRevision: number; revision: number; delta: ThreadDelta }
  | { type: "agent:removed"; id: string }
  // Vista previa de lo que un agente escribe: la valida `receiveDraft`.
  | { type: "agent:draft"; threadId?: unknown; docId?: unknown; delta?: unknown; settled?: unknown }
  | { type: "agent:started"; ref: string; threadId: string }
  | { type: "agent:queue-result"; ref: string; ok: boolean; error?: string }
  | { type: "agent:group-recovery-result"; ref: string; ok: boolean; error?: string }
  | { type: "agent:error"; ref: string; message: string }
  | { type: "agent:launched"; ref: string; groupId: string; threadIds: string[] }
  | { type: "agent:group"; groupId: string; origin: "mcp"; by: string; count: number; threadIds: string[] }
  | { type: "agent:judging"; ref: string; threadId: string }
  | { type: "agent:picked"; ref: string; groupId: string; threadId: string; zoneId: string; action: PickAction; archived: number; deleted: number }
  | { type: "agent:queued"; ref: string; threadId: string; queueId: string }
  | { type: "agent:skills"; skills: SkillInfo[]; dir: string; errors: SkillError[] }
  | { type: "agent:reverted"; ref: string; threadId: string; checkpointId: string; reverted: number; conflicts: RevertConflict[] }
  | { type: "agent:reviewed"; ref: string; threadId: string; checkpointId: string; docId: string; total: number; entries: unknown[]; truncated?: true; tooBig?: true }
  | PresenceEvent
  | { type: "fonts:result"; ref: string; ok: boolean; ids?: string[]; warnings?: string[]; error?: string }
  | { type: "doc:imported"; ref: string; ok: boolean; id?: string; name?: string; dropped?: unknown; droppedCount?: unknown; error?: string }
  | ({ type: "doc:managed"; ref: string; ok?: unknown; error?: unknown } & Record<string, unknown>)
  | { type: "home-system:result"; ref: string; ok: true; result: HomeSystemReply }
  | { type: "home-system:result"; ref: string; ok: false; error?: string }
  | { type: "web:progress"; ref: string; step?: unknown }
  | ({ type: "web:imported"; ref: string; ok: boolean; error?: unknown } & Record<string, unknown>)
  | ({ type: "library:list"; ref: string; ok?: unknown; error?: unknown } & Record<string, unknown>)
  | ({ type: "library:done"; ref: string; ok?: unknown; error?: unknown } & Record<string, unknown>)
  | { type: "library:changed"; id?: unknown; docId?: unknown }
  | { type: "share:changed"; id?: unknown }
  | ({ type: AssetServerType } & Record<string, unknown>)
  | ({ type: "assets:run"; reqId: number } & Record<string, unknown>)
  | ({ type: CaptureServerType } & Record<string, unknown>);

let socket: WebSocket | null = null;
let errorTimer: ReturnType<typeof setTimeout> | undefined;
let disconnect: (() => void) | undefined;
let captures: Promise<void> = Promise.resolve();
let pendingCaptures = 0;
const captureControllers = new Map<number, AbortController>();

/** Peticiones con `ref` que esperan respuesta: una entrada por petición, rechazadas juntas al perder el socket. */
const requests = createPendingRequests();
const OFFLINE = "Sin conexión con el servidor Jav";
const LATE = "El servidor no respondió a tiempo.";

/** Navegador de captura (spec 066 · F2-T10): mismo registro de peticiones y el socket vigente. */
export const captureClient = createCaptureClient({
  requests,
  isOpen: () => socket?.readyState === WebSocket.OPEN,
  send: (message) => {
    noteDocumentEdit(message.type, message);
    const ws = socket;
    if (ws?.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(message));
    return true;
  },
});

/** Manda `{type, ref, ...body}` por el socket abierto o rechaza con `offline` sin registrar nada. */
function request<T>(type: string, body: Record<string, unknown>, options: Omit<Parameters<typeof requests.start>[0], "kind"> & { kind?: string; offline: () => Error }): Promise<T> {
  noteDocumentEdit(type, body);
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(options.offline());
  return requests.start<T>({ ...options, kind: options.kind ?? type }, (ref) => ws.send(JSON.stringify({ type, ref, ...body }))).promise;
}

/** Team writes are never replayed after a lost acknowledgement. */
export async function requestTeam(body: Omit<TeamWsRequest, 'type' | 'ref'>): Promise<Extract<TeamResponse, {ok:true}>['result']> {
  const result = await request<Extract<TeamResponse, {ok:true}>['result']>('team:request', body, { kind:'team', timeoutMs:30_000,
    late:()=>new Error('No se confirmó la operación. Consulta el estado antes de volver a intentarlo.'),
    lost:()=>new Error('Se perdió la conexión. El resultado es desconocido; consulta el estado al reconectar.'), offline:()=>new Error(OFFLINE) });
  if ('archived' in result) removeTeam(result.archived);
  else if ('teams' in result) {
    const ids = new Set(result.teams.map(team => team.id));
    for (const id of Object.keys(useTeams.getState().teams)) if (!ids.has(id)) removeTeam(id);
    for (const state of result.teams) receiveTeam(state);
  }
  else receiveTeam('state' in result ? result.state : result);
  return result;
}

export const requestMcpConnection = (input: McpConnectionRequest): Promise<McpConnectionState> =>
  request("mcp:request", { request:input }, { kind:"mcp", timeoutMs:90_000, late:()=>new Error("Consulta el estado de la conexión antes de repetir la operación."), lost:()=>new Error(OFFLINE), offline:()=>new Error(OFFLINE) });

export const requestRegistry = (action: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> =>
  request('registry:request', { ...params, action }, { kind: 'registry', timeoutMs: 30_000, late: () => new Error('No se confirmó la operación. Consulta el estado antes de reintentar.'), lost: () => new Error(OFFLINE), offline: () => new Error(OFFLINE) });

export const requestPlugin = (action: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> =>
  request('plugin:request', { ...params, action }, { kind: 'plugin', timeoutMs: 30_000, late: () => new Error('No se confirmó la ejecución. Revisa el documento antes de reintentar.'), lost: () => new Error(OFFLINE), offline: () => new Error(OFFLINE) });
export const requestBranch = (body: Record<string, unknown>): Promise<Record<string, unknown>> =>
  request('branch:request', body, { kind: 'branch', timeoutMs: 30_000, late: () => new Error('No se confirmó la operación. Revisa las ramas antes de reintentar.'), lost: () => new Error(OFFLINE), offline: () => new Error(OFFLINE) });

export function requestShare(request_: ShareRequest): Promise<Record<string, unknown>> {
  return request("share:request", { ...request_ }, { kind: "share", timeoutMs: 120_000, late: () => new Error(LATE), lost: () => new Error(OFFLINE), offline: () => new Error(OFFLINE) });
}

export function requestHistory(request_: HistoryRequest): Promise<Record<string, unknown>> {
  return request("history:request", { ...request_ }, { kind: "history", timeoutMs: 30_000, late: () => new Error(LATE), lost: () => new Error(OFFLINE), offline: () => new Error(OFFLINE) });
}

/** U3 · estado y aceptación humana de la entrega. El servidor revalida documento, frame, revisión y recibo. */
export function requestHandoff(body: { type: "handoff:status" | "handoff:accept" | "handoff:requirement"; docId: string; frameId: string; revision?: string; receiptId?: string; requirementsKey?: string; requirementId?: string; action?: "check" | "withdraw" }): Promise<unknown> {
  const { type, ...rest } = body;
  return request(type, rest, { kind: "handoff", timeoutMs: 15_000, late: () => new Error(LATE), lost: () => new Error(OFFLINE), offline: () => new Error(OFFLINE) });
}

export function requestCode(operation: "configure" | "run" | "session", body: Record<string, unknown>): Promise<unknown> {
  return request("code:request", { ...body, operation }, { kind: "code", timeoutMs: 40_000, late: () => new Error(LATE), lost: () => new Error(OFFLINE), offline: () => new Error(OFFLINE), onTimeout: () => cancelCode(String(body.docId), String(body.id)) });
}
export function cancelCode(docId: string, id: string) { send({ type: "code:cancel", docId, id }); }
let documentRevision: number | null = null;
/** Revisión sincronizada del documento abierto (null sin snapshot): se asigna antes de publicar el `doc` del store. */
export const syncedDocumentRevision = (): number | null => documentRevision;
let awaitingSnapshot = false;
let snapshotTimer: ReturnType<typeof setTimeout> | undefined;

function requestSnapshot() {
  if (awaitingSnapshot) return;
  awaitingSnapshot = true;
  send({ type: "doc:resync" });
  const current = socket;
  snapshotTimer = setTimeout(() => {
    // A failed recovery must not leave a connected editor silently stuck on old data.
    if (awaitingSnapshot && current === socket) current?.close();
  }, 10_000);
}

let editGeneration = 0;
let offlineEditDoc: string | undefined;
function noteDocumentEdit(type: unknown, body?: Parameters<typeof isEditorDocumentEdit>[1]) {
  if (!isEditorDocumentEdit(type, body)) return;
  editGeneration++;
  if (socket?.readyState !== WebSocket.OPEN) offlineEditDoc = useEditor.getState().docId;
}
/** El catálogo y las páginas provienen del mismo snapshot o delta confirmado de este socket. */
export const hasSynchronizedDocument = () => documentRevision !== null && !awaitingSnapshot && useEditor.getState().connected;

export function retryDocumentSave() {
  const { docId, saveStatus } = useEditor.getState();
  if (saveStatus === "failed" && hasSynchronizedDocument()) send({ type: "doc:retry-save", id: docId, revision: documentRevision });
}

export async function confirmSiteRevision(docId: string) {
  const ws = socket;
  if (offlineEditDoc === docId) {
    offlineEditDoc = undefined;
    throw new Error("Una edición se intentó sin conexión. Revisa el documento antes de descargarlo.");
  }
  const generation = editGeneration;
  const { revision, sequence } = await request<{ revision: string; sequence: number }>("doc:confirm", { docId }, {
    timeoutMs: 30_000, offline: () => new Error(OFFLINE), lost: () => new Error(OFFLINE), late: () => new Error(LATE),
  });
  const assertCurrent = () => {
    const state = useEditor.getState();
    if (!state.connected || ws !== socket || awaitingSnapshot || state.docId !== docId ||
        documentRevision !== sequence || generation !== editGeneration || state.editingText || Object.keys(state.patches).length) {
      throw new Error("Hay cambios sin confirmar o el documento cambió. Vuelve a descargar el sitio.");
    }
  };
  assertCurrent();
  return { revision, assertCurrent };
}

/**
 * Espera a que el servidor confirme las ediciones ya enviadas y a que su documento esté aplicado aquí, sin parches
 * de vista previa. La usa el chat tras aplicar un recorte: capturar antes saldría con el documento cambiando.
 */
export async function confirmPendingEdits(docId: string): Promise<void> {
  const ws = socket;
  const { sequence } = await request<{ revision: string; sequence: number }>("doc:confirm", { docId }, {
    timeoutMs: 15_000, offline: () => new Error(OFFLINE), lost: () => new Error(OFFLINE), late: () => new Error(LATE),
  });
  const state = useEditor.getState();
  if (ws !== socket || awaitingSnapshot || state.docId !== docId || documentRevision !== sequence || Object.keys(state.patches).length) {
    throw new Error("El documento cambió mientras se aplicaba el recorte. Revisa la imagen y vuelve a enviar.");
  }
}

/** Secuencia del documento ya aplicada en este editor, o null si no está sincronizado. */
export const documentSequence = (): number | null => hasSynchronizedDocument() ? documentRevision : null;

/**
 * Revisión del servidor que este editor ya tiene aplicada, tras confirmar sus ediciones enviadas.
 * Rechaza si el editor aún no alcanzó esa secuencia: no hay revisión común que acreditar.
 */
export async function confirmDocumentRevision(docId: string): Promise<{ revision: string; sequence: number }> {
  const ws = socket;
  const { revision, sequence } = await request<{ revision: string; sequence: number }>("doc:confirm", { docId }, {
    timeoutMs: 15_000, offline: () => new Error(OFFLINE), lost: () => new Error(OFFLINE), late: () => new Error(LATE),
  });
  if (ws !== socket || awaitingSnapshot || useEditor.getState().docId !== docId || documentRevision !== sequence) {
    throw new Error("El documento cambió mientras se confirmaba su revisión. Vuelve a intentarlo.");
  }
  return { revision, sequence };
}

function send(message: { type: string; [key: string]: unknown }): boolean {
  const json = JSON.stringify(message);
  if (!fitsSocket(json)) {
    showError(TOO_BIG_CHANGE);
    return false;
  }
  noteDocumentEdit(message.type, message as Record<string, unknown>);
  if (socket?.readyState === WebSocket.OPEN) socket.send(json);
  return true;
}
const TOO_BIG_CHANGE = "El cambio pesa demasiado para enviarlo de una vez (más de 24 MB, casi siempre por imágenes repetidas). Hazlo con menos capas.";

/**
 * Ops sobre la página activa del editor (el servidor la usa para insertar en la raíz y validar).
 * `variables` se aplica antes de las ops en el mismo commit: crear una variable y usarla se deshace de una vez.
 */
export const sendOps = (ops: Op[], intent?: string, variables?: Record<string, Variable | null>, target?: { docId: string; page: string }): boolean => {
  const state = useEditor.getState();
  const guarded = guardResponsiveOps(ops, target);
  if (!guarded) return false;
  ops = guarded;
  const page = target?.page ?? state.pageId;
  // #15: siempre el documento que muestra la ventana; el servidor rechaza un lote sin él.
  const docId = target?.docId ?? state.docId;
  const gesture = currentUndoGesture();
  return send({ type: "ops", ops, intent, ...(docId ? { docId } : {}), ...(page ? { page } : {}), ...(variables ? { variables } : {}), ...(gesture ? { gesture } : {}) });
};

/**
 * U9 · el lote se envió pero no se sabe si se aplicó (sin respuesta a tiempo o conexión perdida después de enviarlo).
 * Distinto de un rechazo explícito del servidor (`Error`) y de «sin conexión» (no se llegó a enviar).
 */
export class UnknownSaveOutcome extends Error {}

/**
 * Con la vista previa responsive activa solo se pueden editar propiedades: las ops de estructura (insertar, borrar,
 * mover…) se rechazan y las `update` de la raíz responsive se reescriben al perfil. `null` = rechazado (ya avisado).
 * Lo comparten todos los envíos de lotes del editor: ninguno debe saltarse esta guarda.
 */
export function guardResponsiveOps(ops: Op[], target?: { docId: string; page: string }): Op[] | null {
  const state = useEditor.getState(), preview = useResponsive.getState().preview;
  if (!(preview?.docId === state.docId && state.doc && locate(state.doc, preview.rootId)?.node.responsive?.enabled && locate(state.doc, preview.rootId)?.page.id === state.pageId && (!target || target.docId === state.docId))) return ops;
  try {
    return ops.map((op) => {
      if (op.op === "update" && op.expectedResponsive !== undefined) return op;
      if (op.op === "update" && responsiveRoot(state.doc!, op.id)?.id === preview.rootId) {
        // La condición de sitio del arrastre sigue valiendo para la op reescrita.
        const { expectedParent, expectedPage } = op;
        return { ...responsiveEdit(state.doc!, op.id, preview.profile, op.props as Record<string, unknown>), ...(expectedParent !== undefined && { expectedParent }), ...(expectedPage !== undefined && { expectedPage }) };
      }
      if (op.op === "update") return op;
      throw new Error("Sal de responsive para editar la estructura del documento.");
    });
  } catch (error) {
    showError(String(error));
    return null;
  }
}

/** Guardados explícitos: el borrador solo se cierra tras el commit confirmado. Devuelve el id que recibió cada alias `as`. */
export function sendConfirmedOps(input: { docId: string; page: string; ops: Op[]; intent: string; variables?: unknown; themes?: unknown; expectedVariables?: string; expectedThemes?: string }): Promise<Record<string, string>> {
  const gesture = currentUndoGesture();
  if (gesture) input = { ...input, gesture } as typeof input;
  // Con el sobre que añade `request` (tipo y referencia).
  if (!fitsSocket(JSON.stringify({ ...input, type: "ops", ref: "x".repeat(64) }))) return Promise.reject(new Error(TOO_BIG_CHANGE));
  return request<Record<string, string>>('ops', input, {
    kind: 'ops', timeoutMs: 30_000,
    late: () => new UnknownSaveOutcome('No se confirmó el guardado. Revisa el documento antes de reintentar.'),
    lost: () => new UnknownSaveOutcome('Se perdió la conexión antes de confirmar el guardado.'),
    offline: () => new Error('Sin conexión con el servidor Jav'),
  });
}
/**
 * Spec 032 · D10: ops + parche de variables **y ejes** en un solo lote (un commit, un ⌘Z). Lo usa pegar entre
 * documentos (T6); el servidor vuelve a validarlo todo (`applyOps` + zod + `applyVariablesPatch`).
 */
export const sendOpsPatch = (ops: Op[], intent: string, patch: { variables?: Record<string, Variable>; themes?: Record<string, ThemeAxisInput> }): boolean => {
  const { docId, pageId: page } = useEditor.getState();
  const guarded = guardResponsiveOps(ops);
  if (!guarded) return false;
  ops = guarded;
  const variables = patch.variables && Object.keys(patch.variables).length ? patch.variables : undefined;
  const themes = patch.themes && Object.keys(patch.themes).length ? patch.themes : undefined;
  return send({ type: "ops", ops, intent, ...(docId ? { docId } : {}), ...(page ? { page } : {}), ...(variables ? { variables } : {}), ...(themes ? { themes } : {}) });
};
/** Cuánto se espera el eco `{type:"page"}` de un cambio de página local antes de volver a aceptar la del servidor. */
const PAGE_ECHO_MS = 2000;
/**
 * Cambio de página local aún sin confirmar. Mientras dure, un `doc` del mismo documento que trae la página
 * anterior (salió antes de que el servidor viera el cambio) no deshace la vista.
 */
let pendingPage: { docId: string; page: string; until: number } | null = null;
const pagePending = (docId: string) => {
  if (pendingPage && Date.now() > pendingPage.until) pendingPage = null;
  return !!pendingPage && pendingPage.docId === docId;
};

/** Pide al servidor cambiar la página activa. Usa `useEditor.getState().setPage`, que además cambia la vista. */
export const openPage = (id: string) => {
  pendingPage = { docId: useEditor.getState().docId, page: id, until: Date.now() + PAGE_ECHO_MS };
  clearHumanCursor();
  send({ type: "page", id, docId: useEditor.getState().docId });
};
/**
 * Spec 031 · D14: un campo vinculado (`text`/`visible`) de una capa de primer nivel de una instancia escribe la
 * propiedad (`setInstance`, lote «Cambiar propiedad») y no un override; así cubre el texto del canvas, el
 * Inspector y el ojo de Capas. Lo demás sigue siendo el `update` de siempre.
 */
export const updateNode = (id: string, props: Record<string, unknown>) => {
  const doc = useEditor.getState().doc;
  const bound = doc ? boundEditOps(doc, id, boundProps(props)) : null;
  if (!bound) return sendOps([{ op: "update", id, props }]);
  // Lo que no estaba vinculado vuelve tal cual (un `visible: null` sigue quitando el override).
  const ops = bound.map((op): Op => {
    if (op.op !== "update" || props.visible !== null || !op.props || typeof op.props !== "object" || !("visible" in op.props)) return op;
    return { ...op, props: { ...op.props, visible: null } };
  });
  sendOps(ops, "Cambiar propiedad");
};

/**
 * El ojo de Capas «muestra» con `visible: null` (quitar el override); en una booleana vinculada eso volvería al
 * `default`, que puede ser `false`. Para la propiedad, mostrar es `true`.
 */
const boundProps = (props: Record<string, unknown>) => (props.visible === null ? { ...props, visible: true } : props);
// El servidor solo aplica la acción al documento que esta ventana ya recibió.
/**
 * El catálogo de proyectos viaja solo cuando cambia (issue #25). Al volver a la ventana se pide que el servidor
 * vuelva a listar la carpeta por si otro programa añadió, cambió o borró archivos.
 */
export const refreshCatalog = () => send({ type: "doc:catalog" });
if (typeof window !== "undefined") window.addEventListener("focus", refreshCatalog);
/** Deshacer o Rehacer pedido y sin confirmar: `false` si no se sabe qué pasó con él. */
let travel: Promise<boolean> | null = null;
const sendTravel = (type: "undo" | "redo") => {
  const pending: Promise<boolean> = request(type, { docId: useEditor.getState().docId }, {
    kind: "ops", timeoutMs: 15_000,
    late: () => new Error(TRAVEL_LOST), lost: () => new Error(TRAVEL_LOST), offline: () => new Error(TRAVEL_LOST),
  }).then(() => true, (error: Error) => error.message !== TRAVEL_LOST);
  travel = pending;
  void pending.then(() => { if (travel === pending) travel = null; });
};
export const undo = () => sendTravel("undo");
export const redo = () => sendTravel("redo");
/** Ejecuta `run` cuando ya se ve el último Deshacer o Rehacer: lo que se planea sobre el documento de antes puede no caber en el de después. */
export function afterTravel(run: () => void): void {
  if (!travel) return run();
  const { docId, pageId } = useEditor.getState();
  const here = () => { const now = useEditor.getState(); return now.docId === docId && now.pageId === pageId; };
  void travel.then((known) => {
    if (!here()) return;
    if (!known) return showError(TRAVEL_LOST);
    // El delta llega antes que la confirmación, salvo que se esté pidiendo el documento entero.
    if (!awaitingSnapshot) return run();
    const stop = useEditor.subscribe((s, prev) => { if (s.doc === prev.doc && s.docId === docId) return; stop(); if (here()) run(); });
  });
}
export function openDocument(id: string): boolean {
  cancelPendingClose();
  // Sin conexión no se abre nada: el trazado a medias sigue donde estaba.
  if (socket?.readyState !== WebSocket.OPEN) return false;
  // Lo que esté a medio trazar se guarda en el documento que se deja.
  finishPendingDrawing();
  return send({ type: "open", id });
}
export const createDocument = (name: string, template: string) => send({ type: "create", name, template });
export const importKit = (kit: string, includeDemo = true) => {
  const { docId, pageId: page } = useEditor.getState();
  return send({ type: "kit", kit, includeDemo, ...(docId ? { docId } : {}), ...(page ? { page } : {}) });
};
/**
 * Parche de variables y temas en un solo commit (se deshace de una vez). `themes`: `idEje → { name, modes }`
 * con la lista de modos completa y ordenada, o `null` para borrar el eje. `docId`: el documento donde se eligió el
 * cambio, si se envía con retraso. Sin conexión avisa y devuelve `false`.
 */
export const setVariables = (variables?: Record<string, Variable | null>, themes?: Record<string, ThemeAxisInput | null>, docId = useEditor.getState().docId): boolean => {
  if (socket?.readyState !== WebSocket.OPEN) {
    showError("Sin conexión: el cambio de variables no se ha guardado. Vuelve a intentarlo al reconectar.");
    return false;
  }
  return send({ type: "variables", ...(docId ? { docId } : {}), ...(variables ? { variables } : {}), ...(themes ? { themes } : {}) });
};
let humanCursor: { x: number; y: number } | null = null;
let homeVisible = true;
let humanSentAt = 0;
let humanTimer: ReturnType<typeof setTimeout> | undefined;
function clearHumanCursor() { clearTimeout(humanTimer); humanTimer = undefined; humanCursor = null; }
export function publishHumanCursor(cursor: { x: number; y: number } | null) {
  if (homeVisible) return;
  humanCursor = cursor;
  const elapsed = performance.now() - humanSentAt;
  if (cursor && elapsed < 60) {
    humanTimer ??= setTimeout(() => { humanTimer = undefined; humanSentAt = performance.now(); publishHuman(); }, 60 - elapsed);
    return;
  }
  clearTimeout(humanTimer); humanTimer = undefined;
  humanSentAt = performance.now();
  publishHuman();
}
export function joinHuman(name: string) { send({ type: 'human:join', name }); publishHuman(); }
function publishHuman() {
  const s = useEditor.getState();
  send({ type: 'human:update', docId: s.docId, pageId: s.pageId, selection: homeVisible ? [] : s.selection.slice(0, 100), cursor: homeVisible ? null : humanCursor });
}
export const publishSelection = (ids: string[], home = false) => {
  homeVisible = home;
  if (home) clearHumanCursor();
  const s = useEditor.getState();
  send({ type: 'selection', ids: home ? [] : ids, docId: s.docId, page: s.pageId, home }); publishHuman();
};

export interface FontsResult {
  ids: string[];
  warnings: string[];
}

function sendFonts(body: { add?: FontInput[]; remove?: string[] }): Promise<FontsResult> {
  return request<FontsResult>("fonts", body, {
    timeoutMs: 60_000,
    late: () => new Error("El servidor no confirmó las fuentes a tiempo."),
    lost: () => new Error("Se perdió la conexión con el servidor antes de confirmar las fuentes."),
    offline: () => new Error("Sin conexión con el servidor: no se pudieron guardar las fuentes."),
  });
}

/** Base64 por mensaje: el WebSocket admite 25 MB por mensaje (16 archivos de 4 MB son ~85 MB en base64). */
const FONTS_CHUNK_CHARS = 18 * 1024 * 1024;
/** Elementos por lista que acepta el servidor en un mensaje `fonts`. */
const FONTS_CHUNK_ITEMS = MAX_FONTS;

/** Trocea `add` en lotes de ≤ 18 MB de base64 y ≤ 16 archivos (puro, exportado para pruebas). */
export function chunkFontInputs<T extends { data: string }>(inputs: readonly T[], maxChars = FONTS_CHUNK_CHARS, maxItems = FONTS_CHUNK_ITEMS): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let size = 0;
  for (const input of inputs) {
    if (current.length > 0 && (size + input.data.length > maxChars || current.length >= maxItems)) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(input);
    size += input.data.length;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/**
 * Añade fuentes propias al documento. Si no caben en un mensaje se mandan en varios, uno detrás de otro
 * (cada uno es su commit); el primero que falle detiene el resto. Devuelve los ids y avisos de todos.
 */
export async function addFonts(inputs: FontInput[]): Promise<FontsResult> {
  const out: FontsResult = { ids: [], warnings: [] };
  for (const chunk of chunkFontInputs(inputs)) {
    const r = await sendFonts({ add: chunk });
    out.ids.push(...r.ids);
    out.warnings.push(...r.warnings);
  }
  return out;
}

/** Quita archivos de fuente del documento (un commit; se deshace con ⌘Z). `warnings` trae los textos afectados. */
export function removeFonts(ids: string[]): Promise<FontsResult> {
  return sendFonts({ remove: ids.slice(0, FONTS_CHUNK_ITEMS) });
}

/** Lo que confirma el servidor de un `.jav` importado (spec 024 · D1). `dropped` llega acotado a 50. */
export interface ImportedDocument {
  id: string;
  name: string;
  dropped: string[];
  droppedCount: number;
}

const IMPORT_TIMEOUT_MS = 60_000;
/**
 * Hueco del `ref` en el JSON de `doc:import`: mismo largo que un `crypto.randomUUID()`, así el tamaño se mide sobre un
 * único `JSON.stringify` (el contenido llega a 24 MB) y el `ref` real lo sustituye; `ref` va antes que `content`.
 */
const REF_SLOT = "00000000-0000-0000-0000-000000000000";

/** Medir el mensaje completo, incluidos los ids asignados y los textos UTF-8, antes de tocar el socket. */
export async function sendPenEdit(docId: string, page: string, edit:
  | { type: "pen:paste"; node: import("../../core/model/schema.ts").NodeInput }
  | { type: "pen:images"; rootId: string; updates: Op[] }): Promise<string[]> {
  const ws = socket;
  const s = useEditor.getState();
  if (ws?.readyState !== WebSocket.OPEN) throw new Error(OFFLINE);
  if (!s.doc || s.docId !== docId || s.pageId !== page || awaitingSnapshot) throw new Error("Cambió el destino del pegado de Pen.");
  const preview = useResponsive.getState().preview;
  if (preview?.docId === docId && locate(s.doc, preview.rootId)?.page.id === page) {
    throw new Error("Sal de responsive antes de pegar desde Pen.");
  }
  const json = JSON.stringify({ ref: REF_SLOT, docId, page, ...edit, ...(edit.type === "pen:images" ? { revision: documentRevision } : {}) });
  if (!fitsSocket(json)) {
    throw new Error("El pegado de Pen supera los 24 MiB. Copia menos secciones.");
  }
  noteDocumentEdit(edit.type);
  const uncertain = () => new Error("No se confirmó el cambio de Pen. Revisa el documento antes de volver a pegar.");
  return requests.start<string[]>({ kind: "pen", timeoutMs: IMPORT_TIMEOUT_MS, late: uncertain, lost: uncertain },
    ref => ws.send(json.replace(REF_SLOT, ref))).promise;
}

export class UnconfirmedSystemRequest extends Error {}

export function requestHomeSystem(input: HomeSystemRequest): Promise<HomeSystemReply> {
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error(OFFLINE));
  const json = JSON.stringify({ type: "home-system:request", ref: REF_SLOT, request: input });
  if (!fitsSocket(json)) {
    return Promise.reject(new Error("El archivo supera el máximo de 24 MB por solicitud."));
  }
  return requests.start<HomeSystemReply>({
    kind: "home-system:request",
    timeoutMs: 60_000,
    late: () => new UnconfirmedSystemRequest("El servidor no confirmó la operación. Revisa la lista de sistemas y proyectos."),
    lost: () => new UnconfirmedSystemRequest("Se perdió la conexión antes de confirmar el resultado. Revisa la lista de sistemas y proyectos."),
  }, ref => ws.send(json.replace(REF_SLOT, ref))).promise;
}

/**
 * Un `.jav` ya leído → `doc:import`. Rechaza con un Error cuyo `message` es el motivo en minúscula
 * (tabla de «Experiencia»): sin conexión, mensaje > 24 MB (sin enviar), `ok:false` del servidor, 60 s, conexión perdida.
 */
export function importDocumentText(content: string, name: string): Promise<ImportedDocument> {
  noteDocumentEdit("doc:import");
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("no hay conexión con el servidor"));
  // El tamaño se mide antes de registrar la petición; el `ref` (36 caracteres) ocupa el hueco reservado.
  const json = JSON.stringify({ type: "doc:import", ref: REF_SLOT, name, content });
  // Cada unidad UTF-16 da al menos un byte: si ya se pasa en caracteres, no hace falta codificarlo.
  if (!fitsSocket(json)) {
    return Promise.reject(new Error("es demasiado grande para enviarlo al servidor (máx. 24 MB)"));
  }
  return requests.start<ImportedDocument>(
    {
      kind: "doc:import",
      timeoutMs: IMPORT_TIMEOUT_MS,
      late: () => new Error("el servidor no confirmó la importación a tiempo"),
      lost: () => new Error("se perdió la conexión antes de confirmarlo; revisa la lista de documentos"),
    },
    (ref) => ws.send(json.replace(REF_SLOT, ref)),
  ).promise;
}

/** Lo que confirma el servidor: id afectado (o la copia), documento activo después y, si aplica, nombre o «creado». */
export interface ManagedDocument {
  id: string;
  active: string;
  name?: string;
  /** Al retirar el último: se creó uno en blanco. */
  created?: boolean;
}
export const DOCUMENT_OFFLINE = "Sin conexión con el servidor Jav";
const DOCUMENT_LOST = "Se perdió la conexión antes de confirmarlo; revisa la lista de documentos.";
const DOCUMENT_LATE = "El servidor no respondió a tiempo; revisa la lista de documentos.";
const DOCUMENT_TIMEOUT_MS = 30_000;
const TRASH_UNCONFIRMED = "No se confirmó el traslado a la Papelera. Puede seguir en curso. Revisa la biblioteca y la Papelera antes de realizar otra acción.";

/**
 * Gestiona el documento por WS y espera `doc:managed`. Los nombres confirmados se envían tal como se mostraron.
 */
export async function manageDocument(action: DocumentAction, input: { id: string; name?: string; expectedName?: string }): Promise<ManagedDocument> {
  if (action === "trash" && socket?.readyState === WebSocket.OPEN) {
    if (offlineEditDoc === input.id) {
      offlineEditDoc = undefined;
      throw new Error("Una edición se intentó sin conexión. Revisa el documento antes de enviarlo a la papelera.");
    }
    const state = useEditor.getState();
    if (state.docId === input.id && (state.editingText || Object.keys(state.patches).length)) {
      throw new Error("Hay cambios sin guardar en el documento. Revisa el documento antes de enviarlo a la papelera.");
    }
  }
  const body: Record<string, unknown> = { id: input.id };
  if (action === "rename" || action === "delete" || action === "trash") body.name = input.name ?? "";
  if (action === "rename" && input.expectedName !== undefined) body.expectedName = input.expectedName;
  return request<ManagedDocument>(`doc:${action}`, body, {
    kind: "doc:managed",
    timeoutMs: DOCUMENT_TIMEOUT_MS,
    late: () => new Error(action === "trash" ? TRASH_UNCONFIRMED : DOCUMENT_LATE),
    lost: () => new Error(action === "trash" ? TRASH_UNCONFIRMED : DOCUMENT_LOST),
    offline: () => new Error(DOCUMENT_OFFLINE),
  });
}

/** `doc:managed` con forma comprobada (el servidor ya acota); `null` si no la tiene. */
export function managedOf(msg: Record<string, unknown>): ManagedDocument | null {
  if (typeof msg.id !== "string" || !msg.id || typeof msg.active !== "string" || !msg.active) return null;
  return {
    id: msg.id.slice(0, 128),
    active: msg.active.slice(0, 128),
    ...(typeof msg.name === "string" && msg.name ? { name: msg.name.slice(0, 200) } : {}),
    ...(msg.created === true ? { created: true } : {}),
  };
}

/** `doc:imported` con forma comprobada (el servidor ya acota; aquí solo se descarta lo que no tenga forma). */
function importedOf(msg: { id?: unknown; name?: unknown; dropped?: unknown; droppedCount?: unknown }): ImportedDocument | null {
  if (typeof msg.id !== "string" || !msg.id) return null;
  const dropped = Array.isArray(msg.dropped) ? msg.dropped.filter((d): d is string => typeof d === "string").slice(0, MAX_IMPORT_DROPPED) : [];
  const count = typeof msg.droppedCount === "number" && Number.isSafeInteger(msg.droppedCount) && msg.droppedCount >= dropped.length ? msg.droppedCount : dropped.length;
  return { id: msg.id, name: typeof msg.name === "string" && msg.name ? msg.name : msg.id, dropped, droppedCount: count };
}

// ── Importar una web (spec 025 · Técnico › Editor) ───────────────────────────────────────────────────


/** Resumen de `web:imported` (D10): solo cifras y nombres construidos por Jav, nunca texto de la página. */
export interface ImportWebResult {
  id: string;
  name: string;
  origin: string;
  nodes: number;
  texts: number;
  images: number;
  warnings: string[];
}

export interface WebImportInput {
  url: string;
  device: "desktop" | "tablet" | "mobile";
  selector?: string;
}

/** El servidor confirmó que la importación se canceló antes de insertar nada: no es un error que haya que enseñar. */
export class WebImportCanceled extends Error {
  constructor() {
    super("importación cancelada");
    this.name = "WebImportCanceled";
  }
}

/**
 * La respuesta definitiva no llegó (conexión perdida o sin respuesta a tiempo): el servidor pudo haber insertado
 * las capas o no. Se enseña aparte para que la persona revise el documento antes de repetir (#21).
 */
export class WebImportUncertain extends Error {
  constructor(cause: "lost" | "late") {
    super(
      cause === "lost"
        ? "Se perdió la conexión antes de saber si la web se importó. Revisa el documento antes de volver a importarla."
        : "El servidor no confirmó a tiempo si la web se importó. Revisa el documento antes de volver a importarla.",
    );
    this.name = "WebImportUncertain";
  }
}

/** El servidor corta a 45 s; el cliente, por si acaso, a 60 s. */
const WEB_IMPORT_CLIENT_TIMEOUT_MS = 60_000;
const MAX_WEB_WARNINGS = 8;

const webCount = (x: unknown): number => (typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : 0);

/** `web:imported` con forma comprobada; lo que no tenga forma se descarta (el servidor ya acota). */
export function webResultOf(msg: Record<string, unknown>): ImportWebResult | null {
  if (typeof msg.id !== "string" || !msg.id) return null;
  const warnings = Array.isArray(msg.warnings) ? msg.warnings.filter((w): w is string => typeof w === "string").slice(0, MAX_WEB_WARNINGS) : [];
  return {
    id: msg.id,
    name: typeof msg.name === "string" && msg.name ? msg.name : "Web importada",
    origin: typeof msg.origin === "string" ? msg.origin : "",
    nodes: webCount(msg.nodes),
    texts: webCount(msg.texts),
    images: webCount(msg.images),
    warnings,
  };
}

/**
 * `web:import` → `web:progress`* → `web:imported` (solo a este socket). `cancel()` solo manda `web:cancel`: la
 * promesa sigue esperando el resultado definitivo, porque el servidor pudo haber confirmado ya el lote (#21). Se
 * cierra con el éxito (aunque se pidiera cancelar), con `WebImportCanceled` si el servidor confirma la cancelación,
 * con `WebImportUncertain` si se pierde la conexión o pasan 60 s, o con un Error con el motivo del servidor.
 */
export function importWeb(input: WebImportInput, onStep: (step: WebImportStep) => void): { promise: Promise<ImportWebResult>; cancel(): void } {
  noteDocumentEdit("web:import");
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return { promise: Promise.reject(new Error("no hay conexión con el servidor")), cancel: () => {} };
  let ref = "";
  const cancelOnServer = () => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "web:cancel", ref }));
  };
  const started = requests.start<ImportWebResult>(
    {
      kind: "web",
      timeoutMs: WEB_IMPORT_CLIENT_TIMEOUT_MS,
      onTimeout: cancelOnServer,
      late: () => new WebImportUncertain("late"),
      lost: () => new WebImportUncertain("lost"),
      data: onStep,
    },
    // Campo a campo (firma «Tú»). Documento y página son los que esta ventana muestra: el servidor solo los compara
    // con su destino y rechaza si no coinciden; nunca los usa como destino.
    (r) => {
      const { docId, pageId } = useEditor.getState();
      ws.send(JSON.stringify({ type: "web:import", ref: r, url: input.url, device: input.device, ...(input.selector ? { selector: input.selector } : {}), docId, page: pageId }));
    },
  );
  ref = started.ref;
  return {
    promise: started.promise,
    cancel: () => {
      if (requests.has(ref, "web")) cancelOnServer();
    },
  };
}


// ── Assets con IA (spec 034 · T5) ─────────────────────────────────────────────────────────────────────

/** Respuestas y difusiones `assets:*` que se reenvían tal cual a `state/assets.ts` (allí se validan campo a campo). */
export type AssetServerType = "assets:status" | "assets:started" | "assets:done" | "assets:stockResults" | "assets:jobs" | "assets:settings";
/** Lo que reciben los oyentes: los mensajes del servidor y dos avisos locales (conexión perdida, paso del worker). */
export type AssetEvent =
  | ({ type: AssetServerType } & Record<string, unknown>)
  | { type: "assets:disconnected" }
  | { type: "assets:localStep"; step: "model" | "running" | null };

/** Orientaciones de Unsplash tal como las pide su API («Todas» = sin campo). */
export type StockOrientation = "landscape" | "portrait" | "squarish";

/** Mensajes del editor (§ Protocolo WS). El servidor firma «Tú» y no acepta más campos que estos. */
export type AssetClientMessage =
  | { type: "assets:status"; ref: string }
  | { type: "assets:generate"; ref: string; prompt: string; provider: AssetProviderId; size: AssetSize; parentId?: string; replaceId?: string }
  | { type: "assets:stockSearch"; ref: string; query: string; orientation?: StockOrientation; page: number }
  | { type: "assets:stockInsert"; ref: string; photoId: string; parentId?: string }
  | { type: "assets:icon"; ref: string; prompt: string; style: IconStyle; parentId?: string; threadId?: string; provider?: AgentProvider }
  | { type: "assets:process"; ref: string; kind: "removeBackground" | "vectorize"; targetId: string; colors?: number; detail?: VectorDetail; smooth?: boolean }
  | { type: "assets:cancel"; jobId: string }
  /** Ajustes › Proveedores de imágenes: pedir el estado (sin secretos) y guardar o borrar (`null`) un campo. */
  | { type: "assets:settings"; ref: string }
  | { type: "assets:saveSettings"; ref: string; field: AssetSettingsField; value: string | null };

type AssetListener = (event: AssetEvent) => void;
const assetListeners = new Set<AssetListener>();

/** Suscripción a los `assets:*` (la usa `state/assets.ts`, que se registra al cargarse). */
export function onAssetsMessage(listener: AssetListener): () => void {
  assetListeners.add(listener);
  return () => assetListeners.delete(listener);
}

function emitAssets(event: AssetEvent) {
  for (const listener of assetListeners) listener(event);
}

const opt = <K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> =>
  value === undefined ? {} : ({ [key]: value } as Record<K, V>);

/** Construye el mensaje campo a campo (nada de lo que traiga el objeto de más sale por el socket). */
export function assetWireMessage(m: AssetClientMessage): Record<string, unknown> {
  switch (m.type) {
    case "assets:status":
      return { type: m.type, ref: m.ref };
    case "assets:generate":
      return { type: m.type, ref: m.ref, prompt: m.prompt, provider: m.provider, size: m.size, ...opt("parentId", m.parentId), ...opt("replaceId", m.replaceId) };
    case "assets:stockSearch":
      return { type: m.type, ref: m.ref, query: m.query, ...opt("orientation", m.orientation), page: m.page };
    case "assets:stockInsert":
      return { type: m.type, ref: m.ref, photoId: m.photoId, ...opt("parentId", m.parentId) };
    case "assets:icon":
      return { type: m.type, ref: m.ref, prompt: m.prompt, style: m.style, ...opt("parentId", m.parentId), ...opt("threadId", m.threadId), ...opt("provider", m.provider) };
    case "assets:process":
      return { type: m.type, ref: m.ref, kind: m.kind, targetId: m.targetId, ...opt("colors", m.colors), ...opt("detail", m.detail), ...opt("smooth", m.smooth) };
    case "assets:cancel":
      return { type: m.type, jobId: m.jobId };
    case "assets:settings":
      return { type: m.type, ref: m.ref };
    case "assets:saveSettings":
      return { type: m.type, ref: m.ref, [m.field]: m.value };
  }
}

/** Envía un `assets:*`. false si no hay conexión (el estado lo enseña como «Sin conexión»). */
export function sendAssets(m: AssetClientMessage): boolean {
  noteDocumentEdit(m.type);
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(assetWireMessage(m)));
  return true;
}

export const newAssetRef = () => `as-${Math.random().toString(36).slice(2, 12)}`;

// ── Puente `assets:run` (D15): el servidor pide quitar el fondo o vectorizar en el worker del editor ──

type AssetRunner = (req: AssetRunRequest, o: { onStep?(s: "model" | "running"): void }) => Promise<AssetRunResult>;
let assetRunner: AssetRunner | null = null;
let assetRunBusy = false;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** Base64 de como mucho 5 MB de imagen (el servidor ya lo acota; esto es la segunda capa). */
const MAX_RUN_B64 = Math.ceil(ASSET_LIMITS.imageBytes / 3) * 4;
const RUN_NAME_MAX = 60;

/** Solo pruebas: sustituye a `runAsset` (el worker real no existe en Node). null vuelve al real. */
export function setAssetRunnerForTests(fn: AssetRunner | null): void {
  assetRunner = fn;
  assetRunBusy = false;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Petición del puente con forma comprobada, o el motivo del rechazo. */
export function parseAssetRun(msg: Record<string, unknown>): AssetRunRequest | string {
  if (typeof msg.image !== "string" || !msg.image || msg.image.length > MAX_RUN_B64 || msg.image.length % 4 !== 0 || !B64.test(msg.image)) {
    return "la imagen no es válida";
  }
  const image = base64ToBytes(msg.image);
  if (msg.kind === "removeBackground") return { kind: "removeBackground", image };
  if (msg.kind !== "vectorize") return "tipo de proceso desconocido";
  const colors = typeof msg.colors === "number" && Number.isInteger(msg.colors) && msg.colors >= 2 && msg.colors <= 16 ? msg.colors : VECTORIZE_DEFAULTS.colors;
  const detail = VECTOR_DETAILS.find((d) => d === msg.detail) ?? VECTORIZE_DEFAULTS.detail;
  const smooth = typeof msg.smooth === "boolean" ? msg.smooth : VECTORIZE_DEFAULTS.smooth;
  const rawName = typeof msg.name === "string" ? msg.name.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim() : "";
  const name = [...rawName].slice(0, RUN_NAME_MAX).join("") || "Imagen · vector";
  return { kind: "vectorize", image, colors, detail, smooth, name };
}

/** `data` del `result`: la imagen vuelve en base64; el vector, como `NodeInput` (el servidor lo revalida). */
export function assetRunData(r: AssetRunResult): Record<string, unknown> {
  if (r.kind === "removeBackground") return { image: bytesToBase64(r.image), width: r.width, height: r.height };
  return { node: r.node, paths: r.paths, points: r.points, trimmed: r.trimmed };
}

export const VECTORIZE_DEFAULTS: { colors: number; detail: VectorDetail; smooth: boolean } = { colors: 6, detail: "medium", smooth: true };

function handleAssetRun(msg: { reqId: number } & Record<string, unknown>, ws: WebSocket) {
  if (typeof msg.reqId !== "number") return;
  const reply = (body: { ok: true; data: unknown } | { ok: false; error: string }) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ...body }));
  };
  // Un proceso a la vez (el worker es uno): otro mientras tanto se rechaza con el código del catálogo.
  if (assetRunBusy) return reply({ ok: false, error: "busy" });
  const req = parseAssetRun(msg);
  if (typeof req === "string") return reply({ ok: false, error: req });
  assetRunBusy = true;
  const run: Promise<AssetRunner> = assetRunner ? Promise.resolve(assetRunner) : import("./assetClient.ts").then((m) => m.runAsset);
  run
    .then((fn) => fn(req, { onStep: (step) => emitAssets({ type: "assets:localStep", step }) }))
    .then(
      (result) => reply({ ok: true, data: assetRunData(result) }),
      (err: unknown) => reply({ ok: false, error: err instanceof AssetError ? err.code : "badImage" }),
    )
    .finally(() => {
      assetRunBusy = false;
      emitAssets({ type: "assets:localStep", step: null });
    });
}

// ── Librerías compartidas (spec 032 · T4/T5) ─────────────────────────────────────────────────────────

/** Rechazo de `libraryAction`: el texto del servidor y, si los hay, los conflictos de variables (D9). */
export class LibraryRequestError extends Error {
  readonly conflicts: ConflictItem[];
  constructor(message: string, conflicts: ConflictItem[] = []) {
    super(message);
    this.name = "LibraryRequestError";
    this.conflicts = conflicts;
  }
}

/** Texto de los motivos sin conexión (copy de la spec). */
export const LIBRARY_OFFLINE = "Sin conexión con Jav";
const LIBRARY_LOST = "Se perdió la conexión con Jav antes de confirmar.";
const LIBRARY_LIST_TIMEOUT_MS = 15_000;
/** Una acción lee el origen y sustituye una página entera: más margen que listar. */
const LIBRARY_ACTION_TIMEOUT_MS = 60_000;
const LINK_STATES: readonly LinkState[] = ["ok", "outdated", "moved", "ambiguous", "missing", "unpublished", "broken"];
/** Topes de lo que se acepta del servidor (ya acota; aquí solo se descarta lo que no tenga forma). */
const MAX_REPLY_ITEMS = 200;
const MAX_REPLY_TEXT = 400;

function requestLibrary<T>(kind: "list" | "action", body: Record<string, unknown>, timeout: number, late: string, library?: string): Promise<T> {
  return request<T>(kind === "list" ? "library:list" : "library:action", body, {
    kind: `library:${kind}`,
    timeoutMs: timeout,
    late: () => new LibraryRequestError(late),
    lost: () => new LibraryRequestError(LIBRARY_LOST),
    offline: () => new LibraryRequestError(LIBRARY_OFFLINE),
    data: library,
  });
}

/** Librerías de la carpeta, este documento y sus vínculos con estado; con `library`, además sus unidades. */
export function listLibraries(library?: string): Promise<LibrariesReply> {
  return requestLibrary<LibrariesReply>("list", library ? { library } : {}, LIBRARY_LIST_TIMEOUT_MS, "El servidor no respondió a tiempo.", library);
}

/** Publicar, dejar de compartir, usar, actualizar, reconectar o quitar: un lote firmado «Tú» en el servidor. */
export function libraryAction(input: LibraryActionInput): Promise<LibraryDone> {
  // Campo a campo: el servidor no acepta nada más (firma, documento y grupo son suyos).
  const body: Record<string, unknown> = { action: input.action };
  if (input.library !== undefined) body.library = input.library;
  if (input.components?.length) body.components = input.components.slice(0, MAX_USE_UNITS);
  if (input.to !== undefined) body.to = input.to;
  if (input.variables !== undefined) body.variables = input.variables;
  return requestLibrary<LibraryDone>("action", body, LIBRARY_ACTION_TIMEOUT_MS, "El servidor no confirmó la acción a tiempo.");
}

type LibraryChangedListener = (id: string) => void;
const libraryChangedListeners = new Set<LibraryChangedListener>();
/** `library:changed { id }`: el origen de esa librería guardó cambios (sin contenido; D7). */
export function onLibraryChanged(cb: LibraryChangedListener): () => void {
  libraryChangedListeners.add(cb);
  return () => libraryChangedListeners.delete(cb);
}

const replyText = (x: unknown, max = MAX_REPLY_TEXT): string | null => (typeof x === "string" && x.length > 0 ? x.slice(0, max) : null);
const whole = (x: unknown): number => (typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : 0);
const records = (x: unknown, limit = MAX_REPLY_ITEMS): Record<string, unknown>[] =>
  (Array.isArray(x) ? x : []).slice(0, limit).filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r));
const strings = (x: unknown): string[] => (Array.isArray(x) ? x : []).flatMap((s) => (replyText(s) ? [replyText(s)!] : [])).slice(0, MAX_REPLY_ITEMS);

function namedList(x: unknown): { id: string; name: string }[] {
  return records(x).flatMap((r) => {
    const id = replyText(r.id);
    return id ? [{ id, name: replyText(r.name) ?? id }] : [];
  });
}

function variableOf(x: unknown): Variable | null {
  if (!x || typeof x !== "object") return null;
  const v = x as Record<string, unknown>;
  if (v.type !== "color" && v.type !== "number" && v.type !== "string") return null;
  if (typeof v.value !== "string" && typeof v.value !== "number") return null;
  const out: Variable = { type: v.type, value: v.value };
  if (typeof v.axis === "string") out.axis = v.axis;
  if (v.values && typeof v.values === "object" && !Array.isArray(v.values)) {
    const values: Record<string, string | number> = {};
    for (const [k, val] of Object.entries(v.values as Record<string, unknown>)) {
      if (typeof val === "string" || typeof val === "number") values[k] = val;
    }
    out.values = values;
  }
  return out;
}

/**
 * Conflictos de variables con forma comprobada (D9). El servidor puede mandar solo nombres (`string[]`) o
 * conflictos completos; los valores que no tengan forma se omiten (la fila enseña lo que haya).
 */
export function parseVariableConflicts(raw: unknown): ConflictItem[] {
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_REPLY_ITEMS).flatMap((item): ConflictItem[] => {
    if (typeof item === "string") return item ? [{ name: item.slice(0, 120) }] : [];
    if (!item || typeof item !== "object") return [];
    const r = item as Record<string, unknown>;
    const name = replyText(r.name, 120);
    if (!name) return [];
    const out: ConflictItem = { name };
    const here = variableOf(r.here);
    const copied = variableOf(r.copied);
    const renameTo = replyText(r.renameTo, 120);
    if (here) out.here = here;
    if (copied) out.copied = copied;
    if (renameTo) out.renameTo = renameTo;
    return [out];
  });
}

function parseLinkStatus(r: Record<string, unknown>): LinkStatus | null {
  const id = replyText(r.id);
  const state = LINK_STATES.find((s) => s === r.state);
  if (!id || !state) return null;
  return { id, name: replyText(r.name) ?? id, docId: replyText(r.docId) ?? "", state, outdated: namedList(r.outdated), removed: namedList(r.removed), units: whole(r.units) };
}

function parseEntry(r: Record<string, unknown>): LibraryEntry | null {
  const id = replyText(r.id);
  const docId = replyText(r.docId);
  if (!id || !docId) return null;
  return { id, docId, name: replyText(r.name) ?? docId, units: whole(r.units), updatedAt: replyText(r.updatedAt, 40) ?? "", duplicate: r.duplicate === true };
}

function parseUnit(r: Record<string, unknown>): LibraryUnit | null {
  const id = replyText(r.id);
  if (!id) return null;
  const unit: LibraryUnit = { id, name: replyText(r.name) ?? id, kind: r.kind === "set" ? "set" : "component", page: replyText(r.page) ?? "", nodes: whole(r.nodes) };
  if (whole(r.variants) > 0) unit.variants = whole(r.variants);
  return unit;
}

function parseUnits(msg: Record<string, unknown>, library: string | undefined): LibraryUnitsReply | undefined {
  if (!library || msg.units === undefined) return undefined;
  // `units` puede llegar como lista o como `{ items, total }`; `total` también suelto.
  const box = msg.units && typeof msg.units === "object" && !Array.isArray(msg.units) ? (msg.units as Record<string, unknown>) : null;
  const items = records(box ? (box.items ?? box.units) : msg.units, MAX_UNITS_LISTED).flatMap((r) => parseUnit(r) ?? []);
  const total = Math.max(items.length, whole(box?.total ?? msg.unitsTotal ?? msg.total));
  return { library, items, total };
}

/** `library:list` con forma comprobada (lo que no encaja se descarta). Puro; exportado para pruebas. */
export function parseLibrariesReply(msg: Record<string, unknown>, library?: string): LibrariesReply {
  const selfRaw = msg.self && typeof msg.self === "object" ? (msg.self as Record<string, unknown>) : null;
  const selfId = selfRaw ? replyText(selfRaw.id) : null;
  const reply: LibrariesReply = {
    self: selfRaw && selfId ? { id: selfId, name: replyText(selfRaw.name) ?? selfId, units: whole(selfRaw.units) } : null,
    available: records(msg.available).flatMap((r) => parseEntry(r) ?? []),
    links: records(msg.links).flatMap((r) => parseLinkStatus(r) ?? []),
  };
  const units = parseUnits(msg, library);
  if (units) reply.units = units;
  return reply;
}

/** `library:done` con forma comprobada. Puro; exportado para pruebas. */
export function parseLibraryDone(msg: Record<string, unknown>): LibraryDone {
  const added = records(msg.added).flatMap((r) => {
    const original = replyText(r.original);
    const id = replyText(r.id);
    return original && id ? [{ original, id, name: replyText(r.name) ?? original }] : [];
  });
  return {
    summary: replyText(msg.summary) ?? "",
    added,
    updated: strings(msg.updated),
    kept: strings(msg.kept),
    warnings: strings(msg.warnings).slice(0, 8),
    conflicts: parseVariableConflicts(msg.conflicts),
  };
}

let pendingRef = "";
let pendingFocusOwner: AgentReplyFocus | null = null;
let agentFocusIntent = 0;
export function captureAgentReplyFocus(): AgentReplyFocus {
  return { docId: useEditor.getState().docId, threadId: useEditor.getState().activeThread, intent: agentFocusIntent };
}
type AgentErrorListener = (ref: string, message: string) => void;
const agentErrorListeners = new Set<AgentErrorListener>();
const agentStartedListeners = new Set<(ref: string, threadId: string) => void>();
export function onAgentStarted(listener: (ref: string, threadId: string) => void): () => void {
  agentStartedListeners.add(listener);
  return () => agentStartedListeners.delete(listener);
}
/** Errores de un `agent:send` concreto (llevan su `ref`). El aviso visible llega aparte como `error`. */
export function onAgentError(listener: AgentErrorListener): () => void {
  agentErrorListeners.add(listener);
  return () => agentErrorListeners.delete(listener);
}

/**
 * Envía un mensaje al agente. Devuelve el `ref` con el que el servidor confirma (`agent:started`, o `agent:queued`
 * si quedó en cola) o falla (`agent:error`). Con el hilo parado, `delivery` se ignora (envío normal).
 */
export function sendToAgent(input: {
  threadId: string | null;
  provider: AgentProvider;
  settings: AgentSettings;
  prompt: string;
  role: AgentRole;
  review: number;
  withSelection: boolean;
  attachments?: ChatAttachment[];
  /** Nombres propios ya validados (`parseAgentNames`); vacío = los del banco. */
  agentNames?: string[];
  /** Skill elegida con `/` (solo el nombre: el servidor lee el cuerpo al enviar). Spec 022 · D4. */
  skill?: string;
  delivery?: Delivery;
}, focusOwner: AgentReplyFocus = captureAgentReplyFocus(), ref: string = crypto.randomUUID()): string {
  sendDiagnostics.begin(ref, input.threadId);
  pendingRef = input.threadId === null ? ref : '';
  pendingFocusOwner = focusOwner;
  // Del adjunto solo viajan id, nombre y origen: tipo y medidas los deriva el servidor del disco.
  const attachments = input.attachments?.length
    ? input.attachments.map((a) => ({ id: a.id, name: a.name, source: a.source }))
    : undefined;
  sendDiagnostics.sent(ref);
  send({ type: "agent:send", ref, ...input, threadId: input.threadId ?? undefined, attachments });
  if (socket?.readyState !== WebSocket.OPEN) sendDiagnostics.connectionLost();
  return ref;
}

/**
 * Sube una imagen del chat (`POST /api/attachments`). Devuelve el adjunto con tipo y medidas del servidor.
 * Lanza un `Error` con el texto listo para `showError` («No se pudo adjuntar «x»: …» o el de cuota llena).
 */
export async function uploadAttachment(
  blob: Blob,
  name: string,
  source: AttachmentSource = "upload",
  type?: AttachmentType,
  signal?: AbortSignal,
): Promise<ChatAttachment> {
  const fail = (reason: string) => new Error(`No se pudo adjuntar «${name}»: ${reason}`);
  let res: Response;
  try {
    // El servidor exige un Content-Type de imagen; `blob.type` puede venir vacío, así que manda el tipo detectado.
    const detected = type ?? (await sniffType(blob));
    // Lista blanca también aquí: el valor acaba en la URL.
    const origin = isAttachmentSource(source) ? source : "upload";
    signal?.throwIfAborted();
    res = await fetch(`/api/attachments?name=${encodeURIComponent(name)}&source=${origin}`, {
      method: "POST",
      headers: { "x-jav-client": "editor", "Content-Type": detected ? `image/${detected}` : blob.type || "application/octet-stream" },
      body: blob,
      signal,
    });
  } catch {
    throw fail("no hay conexión con el servidor Jav");
  }
  type UploadReply = { ok?: boolean; attachment?: ChatAttachment; error?: string };
  // Respuesta sin JSON: se informa con el código.
  const body = (await res.json().catch(() => null)) as UploadReply | null;
  if (res.ok && body?.ok && body.attachment) return body.attachment;
  const reason = typeof body?.error === "string" && body.error ? body.error : `el servidor respondió ${res.status}`;
  // La cuota llena ya es una frase completa (B1).
  if (res.status === 507) throw new Error(reason);
  throw fail(reason);
}
/** Tipo de imagen por magic bytes (lo que basta para la cabecera); `null` si no se reconoce. */
async function sniffType(blob: Blob): Promise<AttachmentType | null> {
  try {
    return sniffImage(new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer()))?.type ?? null;
  } catch {
    return null;
  }
}
export const stopAgent = (threadId: string) => send({ type: "agent:stop", threadId });

// ── Chat más completo (spec 022) ──

type AgentQueuedListener = (ref: string, threadId: string, queueId: string) => void;
const agentQueuedListeners = new Set<AgentQueuedListener>();
/** Un `agent:send` con el hilo trabajando quedó en cola (D5). La cola en sí llega con el hilo (`agent:thread`). */
export function onAgentQueued(listener: AgentQueuedListener): () => void {
  agentQueuedListeners.add(listener);
  return () => agentQueuedListeners.delete(listener);
}

/**
 * Cola de un hilo (D5): `remove` quita `queueId`, `now` interrumpe y envía `queueId` ya, `resume` reanuda una cola
 * en pausa (envía el primero). La respuesta es el hilo actualizado (`agent:thread`); un rechazo llega como `error`.
 */
export function queueAction(threadId: string, action: "resume"): void;
export function queueAction(threadId: string, action: "remove" | "now", queueId: string): void;
export function queueAction(threadId: string, action: QueueAction, queueId?: string): void {
  send({ type: "agent:queue", threadId, action, ...(queueId ? { queueId } : {}) });
}

export class QueueActionError extends Error {
  constructor(message: string, readonly outcome: 'rejected' | 'unknown') { super(message); }
}

/** Una respuesta perdida no reenvía una orden que puede haber reanudado agentes. */
export function confirmGroupRecovery(groupId: string, action: import("../../core/editorProtocol.ts").GroupRecoveryAction): Promise<void> {
  return request<void>("agent:recoverGroup", { groupId, action }, {
    timeoutMs: 20_000,
    late: () => new Error("No se confirmó la recuperación. Revisa el estado antes de repetirla."),
    lost: () => new Error("Conexión perdida antes de confirmar la recuperación. No se repetirá automáticamente."),
    offline: () => new Error("Sin conexión con Jav."),
  });
}

/** La cola puede cambiar antes del recibo; el snapshot no basta para atribuir la acción a esta ventana. */
export function confirmQueueAction(threadId: string, action: QueueAction, queueId?: string): Promise<void> {
  return request<void>('agent:queue', { threadId, action, ...(queueId ? { queueId } : {}) }, {
    timeoutMs: 20_000,
    late: () => new QueueActionError('No se confirmó el cambio de cola. Revisa el estado antes de repetirlo.', 'unknown'),
    lost: () => new QueueActionError('Conexión perdida antes de confirmar la cola. No se repetirá automáticamente.', 'unknown'),
    offline: () => new QueueActionError('Sin conexión con Jav.', 'rejected'),
  });
}

/**
 * Pide la lista de skills para el menú `/` (D4). La respuesta (`agent:skills`, solo a este editor) se guarda en
 * `useEditor().skills`; hasta entonces queda la última conocida (o `null`). Devuelve false sin conexión.
 */
export function requestSkills(): boolean {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  send({ type: "agent:skills" });
  return true;
}

/** Capa de un punto de control que se quedó como estaba al deshacer (D7). */
export interface RevertConflict {
  id: string;
  name: string;
  reason: string;
}

/** Respuesta de `agent:reverted`: cuántas unidades se restauraron y cuáles no. */
export interface RevertedCheckpoint {
  threadId: string;
  checkpointId: string;
  reverted: number;
  conflicts: RevertConflict[];
}

type AgentRevertedListener = (ref: string, result: RevertedCheckpoint) => void;
const agentRevertedListeners = new Set<AgentRevertedListener>();
/** Cualquier `agent:reverted` (con su `ref`); quien pidió el deshacer ya lo recibe en la promesa de `revertCheckpoint`. */
export function onAgentReverted(listener: AgentRevertedListener): () => void {
  agentRevertedListeners.add(listener);
  return () => agentRevertedListeners.delete(listener);
}

// ── Varios agentes (spec 021 · D12) ──

/** `ref` del último `agent:launch`: solo su `agent:launched` abre el primer agente del grupo. */
let pendingLaunchRef = "";
let pendingLaunchFocusOwner: AgentReplyFocus | null = null;
/** Una navegación explícita prevalece sobre recibos de trabajos que siguen en segundo plano. */
export function cancelAgentReplyFocus() { agentFocusIntent++; pendingRef = ''; pendingLaunchRef = ''; }
type AgentLaunchedListener = (ref: string, groupId: string, threadIds: string[]) => void;
const agentLaunchedListeners = new Set<AgentLaunchedListener>();
/** Confirmación de un `agent:launch` concreto (su error llega por `onAgentError` con el mismo `ref`). */
export function onAgentLaunched(listener: AgentLaunchedListener): () => void {
  agentLaunchedListeners.add(listener);
  return () => agentLaunchedListeners.delete(listener);
}

/** Lanza un grupo de agentes. Devuelve el `ref` con el que el servidor confirma (`agent:launched`) o falla (`agent:error`). */
export function launchAgents(spec: LaunchSpec, focusOwner: AgentReplyFocus = captureAgentReplyFocus()): string {
  pendingLaunchRef = Math.random().toString(36).slice(2);
  pendingLaunchFocusOwner = focusOwner;
  send({ type: "agent:launch", ref: pendingLaunchRef, spec });
  return pendingLaunchRef;
}

// ── Variantes (spec 019 · V8) ──

/** Respuesta de `agent:picked`: la elegida, su hilo y cuántos frames se archivaron o borraron (incluido el original). */
export interface PickedVariant {
  groupId: string;
  threadId: string;
  zoneId: string;
  action: PickAction;
  archived: number;
  deleted: number;
}

type VariantKind = "judge" | "pick" | "revert" | "review";
/** El lote de elegir es un paso del documento; lanzar al Crítico, reservar un nombre: ninguno tarda tanto. */
const VARIANT_TIMEOUT_MS = 30_000;
const REQUEST_TYPE: Record<VariantKind, string> = { judge: "agent:judge", pick: "agent:pickVariant", revert: "agent:revert", review: "agent:review" };

/**
 * `agent:judge` / `agent:pickVariant` / `agent:revert`: solo la respuesta del tipo pedido (`agent:judging`,
 * `agent:picked`, `agent:reverted`) cierra la promesa; su `agent:error` (mismo `ref`) la rechaza.
 */
function requestVariant<T>(kind: VariantKind, body: Record<string, unknown>, late: string): Promise<T> {
  return request<T>(REQUEST_TYPE[kind], body, {
    kind: `variant:${kind}`,
    timeoutMs: VARIANT_TIMEOUT_MS,
    late: () => new Error(late),
    lost: () => new Error("Se perdió la conexión con el servidor antes de confirmar."),
    offline: () => new Error("Sin conexión con el servidor"),
  });
}

/**
 * «Puntuar» / «Volver a puntuar»: el Crítico compara las variantes terminadas. Resuelve con el hilo juez
 * (`agent:judging`; el hilo en sí llega por `agent:thread`) y rechaza con el mensaje de `agent:error`.
 */
export const judgeVariants = (groupId: string): Promise<{ threadId: string }> =>
  requestVariant("judge", { groupId }, "El servidor no confirmó la puntuación a tiempo.");

/**
 * «Usar esta variante»: un lote deshacible en el servidor. Resuelve con `agent:picked` y rechaza con el mensaje de
 * `agent:error`. Abrir el hilo, seleccionar el frame y el aviso con «Deshacer» los hace quien llama (barra del
 * grupo o menú contextual), que sabe el nombre de la variante y si el original existía al pedir.
 */
export const pickVariant = (groupId: string, zoneId: string, action: PickAction): Promise<PickedVariant> =>
  requestVariant("pick", { groupId, zoneId, action }, "El servidor no confirmó la elección a tiempo.");

/**
 * «Deshacer lo que hizo Nova» (D7): un solo commit firmado «Tú» en el servidor. Resuelve con `agent:reverted` y
 * rechaza con el mensaje de `agent:error` (hilo trabajando, otro documento abierto, conflicto de commits…).
 */
export const revertCheckpoint = (threadId: string, checkpointId: string): Promise<RevertedCheckpoint> =>
  requestVariant("revert", { threadId, checkpointId }, "El servidor no confirmó el deshacer a tiempo.");

/** U5 · Resumen sin valores de lo que cambió un encargo exacto (solo el editor; `docId` del encargo). */
export interface ReviewedTask { threadId: string; checkpointId: string; docId: string; summary: TaskChangeSummary }
export const reviewTaskChanges = (threadId: string, checkpointId: string, docId: string): Promise<ReviewedTask> =>
  requestVariant("review", { threadId, checkpointId, docId }, "El servidor no envió el resumen del encargo a tiempo.");

/** Detiene a todos los agentes de un grupo que sigan trabajando. Detener a uno es `stopAgent`. */
export const stopGroup = (groupId: string) => send({ type: "agent:stopGroup", groupId });

const agentsWord = (n: number) => `${n} ${n === 1 ? "agente" : "agentes"}`;

/** Texto del aviso de un grupo lanzado por MCP: «Claude Code lanzó 3 agentes» o «Un agente externo lanzó 3 agentes». */
export function externalGroupMessage(by: string, count: number): string {
  const who = by.trim();
  return `${who && who !== EXTERNAL_SIGNATURE ? who : "Un agente externo"} lanzó ${agentsWord(count)}`;
}

const isText = (x: unknown): x is string => typeof x === "string";
const count = (n: unknown) => (Number.isSafeInteger(n) && (n as number) > 0 ? (n as number) : 0);

/** Lista de skills del servidor con forma comprobada (lo que no encaja se descarta). */
export function parseSkillsMessage(msg: { skills?: unknown; dir?: unknown; errors?: unknown }): SkillsState {
  const list = (Array.isArray(msg.skills) ? msg.skills : []).flatMap((s: unknown): SkillInfo[] => {
    const r = s as Partial<SkillInfo> | null;
    return r && isText(r.name) && r.name && (r.source === "jav" || r.source === "user")
      ? [{ name: r.name, description: isText(r.description) ? r.description : "", source: r.source }]
      : [];
  });
  const errors = (Array.isArray(msg.errors) ? msg.errors : []).flatMap((e: unknown): SkillError[] => {
    const r = e as Partial<SkillError> | null;
    return r && isText(r.name) && isText(r.message) ? [{ name: r.name, message: r.message }] : [];
  });
  return { list, dir: isText(msg.dir) ? msg.dir : "", errors };
}

function parseConflicts(raw: unknown): RevertConflict[] {
  return (Array.isArray(raw) ? raw : []).flatMap((c: unknown): RevertConflict[] => {
    const r = c as Partial<RevertConflict> | null;
    return r && isText(r.id) ? [{ id: r.id, name: isText(r.name) ? r.name : r.id, reason: isText(r.reason) ? r.reason : "" }] : [];
  });
}

/** Rechaza todo lo que espera respuesta del servidor: la conexión se perdió o se cerró y no llegará. */
function rejectPending() {
  requests.rejectAll();
  for (const controller of captureControllers.values()) controller.abort();
  // Las generaciones viven en el servidor: al perder el socket no llegará su `assets:done` a este editor.
  emitAssets({ type: "assets:disconnected" });
  captureClient.disconnected();
}

/**
 * El Coordinador ya repartió: si la persona seguía mirando su conversación, pasa a la del primer agente, que es quien
 * diseña. Solo con el hilo nuevo (nunca al reconectar) y sin robar el foco si eligió otra conversación.
 */
function followFirstMember(before: Record<string, ChatThread>, thread: ChatThread) {
  if (before[thread.id] || !thread.group || thread.group.index !== 0 || thread.status !== "running") return;
  const s = useEditor.getState();
  const current = s.activeThread ? s.threads[s.activeThread] : undefined;
  if (current?.judge?.lead && current.judge.groupId === thread.group.id) s.setActiveThread(thread.id);
}

function openThread(threadId: string | undefined) {
  if (!threadId) return;
  const state = useEditor.getState();
  state.setTab("agent");
  state.setActiveThread(threadId);
}
/** Aprueba (y ejecuta) o descarta el plan que propuso el agente. */
export const decidePlan = (threadId: string, approve: boolean, note = "") => send({ type: "agent:plan", threadId, approve, note });
export const removeThread = (threadId: string) => send({ type: "agent:remove", threadId });
/** Cambia el nombre de una conversación; vacío vuelve al título automático. */
/** `was`: título que se estaba viendo; si otra ventana lo cambió mientras tanto, el servidor no lo pisa. */
export const renameThread = (threadId: string, title: string, was: string) => send({ type: "agent:rename", threadId, title, was });

export function showError(message: string) {
  useEditor.setState({ error: message });
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => useEditor.setState({ error: null }), 6000);
}

let activitySession: string | undefined;
let presenceTimer: ReturnType<typeof setTimeout> | undefined;

/** Un solo despertar para sesiones externas, incluso cuando ya no llegan mensajes. */
function schedulePresenceExpiry(presence: Record<string, AgentPresence>, now: number) {
  clearTimeout(presenceTimer);
  let next = Infinity;
  for (const p of Object.values(presence)) if (p.sessionId || p.scan) next = Math.min(next, presenceExpiry(p));
  if (next === Infinity) return;
  presenceTimer = setTimeout(() => {
    const time = Date.now();
    const current = useEditor.getState().presence;
    const live = Object.entries(current).filter(([, p]) => (!p.sessionId && !p.scan) || presenceExpiry(p) > time);
    const remaining = Object.fromEntries(live);
    if (live.length < Object.keys(current).length) useEditor.setState({ presence: remaining });
    schedulePresenceExpiry(remaining, time);
  }, Math.max(0, next - now));
}

// La línea de tiempo conserva todas las transiciones. El panel necesita el último estado por equipo.
const teamUpdates = new Map<string, TeamStateEvent>();
let teamFrame: number | undefined;
function cancelProjection() {
  activityStream.cancel();
  if (teamFrame !== undefined) cancelAnimationFrame(teamFrame);
  teamFrame = undefined;
  teamUpdates.clear();
}

function presentTeam(msg: TeamStateEvent) {
  if (typeof requestAnimationFrame === "undefined" || !useEditor.getState().timeline) return receiveTeam(msg.state, msg.presence);
  const previous = teamUpdates.get(msg.state.id)?.state;
  if (previous && (previous.generation > msg.state.generation ||
      (previous.generation === msg.state.generation && previous.updatedAt > msg.state.updatedAt))) return;
  teamUpdates.set(msg.state.id, msg);
  teamFrame ??= requestAnimationFrame(() => {
    teamFrame = undefined;
    const latest = [...teamUpdates.values()];
    teamUpdates.clear();
    for (const item of latest) receiveTeam(item.state, item.presence);
  });
}

const activityStream = createActivityStream(next => {
  const state = useEditor.getState();
  if (!state.connected || next.timeline.docId !== state.docId) return;
  useEditor.setState(next);
  schedulePresenceExpiry(next.presence, Date.now());
}, requestSnapshot);

function onMessage(msg: ServerMessage, ws: WebSocket) {
  const state = useEditor.getState();
  switch (msg.type) {
    case 'human:self': useHumanPresence.setState({ self: msg.id }); publishHuman(); return;
    case 'human:peers': useHumanPresence.setState({ peers: msg.peers }); return;
    case "doc:native-files": useEditor.setState({ nativeDocumentFiles: msg.available === true }); return;
    case "doc:save":
      if (msg.id === state.docId && hasSynchronizedDocument() && msg.revision === documentRevision) {
        useEditor.setState({ saveStatus: msg.status });
      }
      return;
    case "doc": {
      documentRevision = Number.isSafeInteger(msg.revision) ? msg.revision! : null;
      awaitingSnapshot = false;
      clearTimeout(snapshotTimer);
      const switched = msg.id !== state.docId;
      activitySession = msg.activitySession;
      if (switched) { clearTimeout(presenceTimer); activityStream.cancel(); }
      else if (batchTraceEnabled) receiveCommit(msg.doc, msg.receipt, documentRevision, state.timeline?.session);
      // Con un cambio de página local sin confirmar, la página que trae este doc puede ser la vieja: se ignora.
      const held = !switched && (pagePending(msg.id) || !!useHumanPresence.getState().self) && msg.doc.pages.some((p) => p.id === state.pageId);
      const page = held
        ? state.pageId
        : typeof msg.page === "string" && msg.page ? msg.page : (!switched && state.pageId) || msg.doc.pages[0]?.id || "";
      const moved = switched || page !== state.pageId;
      useEditor.setState({
        doc: msg.doc,
        draftView: draftViewFor(msg.doc, msg.id),
        saveStatus: msg.saveStatus ?? null,
        documents: withActiveEntry(msg.documents, msg.id, msg.doc),
        patches: patchesForIncomingDocument(msg.id, page, msg.doc, state.patches),
        ...(moved ? enterPage(state, msg.id, page) : {}),
        ...(switched ? { flash: {}, presence: {}, timeline: null } : {}),
      });
      if (switched) { clearHumanCursor(); publishHuman(); }
      return;
    }
    case "agent:diagnostic-stage":
      sendDiagnostics.observeStage(msg.event);
      return;
    case "agent:diagnostic-commit":
      sendDiagnostics.observeCommit(msg.commit, msg.pageKey, msg.status, undefined, msg.headRevision);
      return;
    case "doc:delta": {
      const marker = msg.diagnostic;
      const measured = marker?.commit?.revision === msg.revision ? marker : undefined;
      const report = (status: FrameObservation) => {
        if (measured) sendDiagnostics.observeCommit(measured.commit, measured.pageKey, status, measured.publishedMs, measured.headRevision);
      };
      if (awaitingSnapshot) { report("resync"); return; }
      if (!state.doc || documentRevision === null || !Number.isSafeInteger(msg.baseRevision) || msg.id !== state.docId || msg.baseRevision !== documentRevision ||
        !Number.isSafeInteger(msg.revision) || msg.revision <= msg.baseRevision) {
        report("resync");
        requestSnapshot();
        return;
      }
      let probe: ReturnType<typeof prepareDiagnosticFrame>;
      try {
        if (measured) {
          report("pending");
          sendDiagnostics.received(measured.commit, { documentKey: measured.commit.documentKey, revision: msg.revision });
        }
        const doc = applyDocumentDelta(state.doc, msg.delta);
        const initialStatus = homeVisible || document.visibilityState !== "visible" ? "hidden"
          : measured?.pageId !== state.pageId ? "other-page" : undefined;
        if (measured && !initialStatus) {
          try {
            const before = treeIndex(state.doc), after = treeIndex(doc);
            probe = prepareDiagnosticFrame(measured.nodeIds, before, after, measured.backgroundChanged === true);
          } catch { /* Un diagnóstico fallido no invalida el delta. */ }
        }
        documentRevision = msg.revision;
        if (batchTraceEnabled && !measured) receiveCommit(doc, msg.receipt, documentRevision, state.timeline?.session);
        const missingPage = !doc.pages.some(p => p.id === state.pageId);
        useEditor.setState({ doc, draftView: draftViewFor(doc, msg.id), documents: withActiveEntry(msg.documents ?? state.documents, msg.id, doc), saveStatus: msg.saveStatus ?? null, patches: patchesForIncomingDocument(msg.id, missingPage ? doc.pages[0]?.id ?? '' : state.pageId, doc, state.patches), ...(missingPage ? enterPage(state, state.docId, doc.pages[0]?.id ?? '') : {}) });
        if (missingPage) { clearHumanCursor(); publishHuman(); }
        if (measured) {
          const { commit } = measured;
          sendDiagnostics.applied(commit);
          if (initialStatus || !probe) report(initialStatus ?? "unobserved");
          else probe.start(() => {
            const now = useEditor.getState();
            if (socket !== ws || ws.readyState !== WebSocket.OPEN) return "disconnected";
            if (awaitingSnapshot) return "resync";
            if (homeVisible) return "hidden";
            if (now.pageId !== measured.pageId) return "other-page";
            if (now.doc !== doc || now.docId !== msg.id || documentRevision !== msg.revision) return "superseded";
            if (Object.keys(now.patches).length || now.editingText) return "unobserved";
          }, status => {
            if (status === "observed") sendDiagnostics.frame(commit, { ...commit, editableToolCallId: commit.toolCallId });
            else report(status);
          });
        }
      } catch {
        probe?.dispose();
        report("resync");
        requestSnapshot();
      }
      return;
    }
    case "page":
      if (pagePending(msg.id)) {
        // Eco del cambio local: desde aquí vuelve a mandar el servidor. Otro anterior: ya está superado.
        if (msg.page !== pendingPage?.page) return;
        pendingPage = null;
      }
      // De otro documento: llegará su "doc" con la página. Puede llegar antes del "doc" que la contiene.
      if (msg.id !== state.docId || !msg.page || msg.page === state.pageId) return;
      useEditor.setState(enterPage(state, state.docId, msg.page));
      return;
    case "timeline:sync":
      if (msg.docId === state.docId && (!activitySession || activitySession === msg.session)) activityStream.sync(msg, state.timeline);
      return;
    case "timeline:event":
      if (state.timeline) activityStream.append(msg, { timeline: state.timeline, presence: state.presence });
      return;
    case "activity:history":
      useEditor.setState({ activity: msg.entries });
      return;
    case "activity": {
      const flash = Object.fromEntries(Object.entries(state.flash).filter(([, f]) => f.until > Date.now()));
      // La firma visible no decide nada: solo el actor tipado del servidor anuncia un agente.
      if (isAgentActivity(msg.entry)) {
        const until = Date.now() + 2600;
        for (const id of msg.entry.nodeIds) flash[id] = { agent: msg.entry.agent, until };
      }
      useEditor.setState({ activity: [...state.activity, msg.entry].slice(-60), flash });
      return;
    }
    case "agents":
      for (const thread of msg.threads) sendDiagnostics.observe(thread);
      threadRevisions.clear();
      threadResyncs.clear();
      for (const [id, revision] of Object.entries(msg.threadRevisions ?? {})) if (validThreadRevision(revision)) threadRevisions.set(id, revision);
      useEditor.setState({
        providers: msg.providers,
        capabilities: msg.capabilities ?? null,
        threads: Object.fromEntries(msg.threads.map((t) => [t.id, reconcileThreadSnapshot(state.threads[t.id], t)])),
      });
      return;
    case "agent:thread":
      sendDiagnostics.observe(msg.thread);
      threadResyncs.delete(msg.thread.id);
      if (validThreadRevision(msg.revision)) threadRevisions.set(msg.thread.id, msg.revision);
      else threadRevisions.delete(msg.thread.id);
      useEditor.setState({ threads: { ...state.threads, [msg.thread.id]: reconcileThreadSnapshot(state.threads[msg.thread.id], msg.thread) } });
      followFirstMember(state.threads, msg.thread);
      return;
    case "agent:thread-delta": {
      if (threadResyncs.has(msg.id)) return;
      try {
        const previous = state.threads[msg.id];
        if (!previous || !validThreadRevision(msg.revision) || msg.revision !== msg.baseRevision + 1 || threadRevisions.get(msg.id) !== msg.baseRevision)
          throw new Error("Revisión de conversación perdida");
        const thread = applyThreadDelta(previous, msg.delta);
        sendDiagnostics.observe(thread);
        threadRevisions.set(msg.id, msg.revision);
        useEditor.setState({ threads: { ...state.threads, [msg.id]: thread } });
      } catch {
        threadResyncs.add(msg.id);
        send({ type: "agent:resync", id: msg.id });
      }
      return;
    }
    case "agent:draft":
      receiveDraft(msg);
      return;
    case "agent:removed": {
      threadRevisions.delete(msg.id);
      threadResyncs.delete(msg.id);
      const { [msg.id]: _, ...threads } = state.threads;
      useEditor.setState({ threads, activeThread: state.activeThread === msg.id ? null : state.activeThread });
      return;
    }
    case "agent:started":
      sendDiagnostics.ack(msg.ref, 'accepted', msg.threadId);
      if (msg.ref === pendingRef) {
        pendingRef = '';
        if (mayFocusAgentReply(pendingFocusOwner, captureAgentReplyFocus())) useEditor.setState({ activeThread: msg.threadId });
      }
      for (const listener of agentStartedListeners) listener(msg.ref, msg.threadId);
      return;
    case 'agent:queue-result':
      requests.settle(msg.ref, msg.ok ? { ok: true, value: undefined } : { ok: false, error: new QueueActionError(msg.error || 'No se pudo cambiar la cola.', 'rejected') }, 'agent:queue');
      return;
    case "agent:group-recovery-result":
      requests.settle(msg.ref, msg.ok ? { ok: true, value: undefined } : { ok: false, error: new Error(msg.error || "No se pudo recuperar el trabajo.") }, "agent:recoverGroup");
      return;
    case "presence": {
      // Solo cuenta lo que pasa en el documento que tienes abierto.
      if (msg.entry.docId !== state.docId) return;
      if (state.timeline) {
        activityStream.presence(msg.entry, { timeline: state.timeline, presence: state.presence });
        return;
      }
      const now = Date.now();
      const presence = receivePresence(state.presence, msg.entry, now);
      if (presence === state.presence) return;
      useEditor.setState({ presence });
      schedulePresenceExpiry(presence, now);
      return;
    }
    case "agent:error":
      sendDiagnostics.reject(msg.ref);
      for (const kind of ["judge", "pick", "revert", "review"] as const) {
        requests.settle(msg.ref, { ok: false, error: new Error(typeof msg.message === "string" && msg.message ? msg.message : "El servidor rechazó la petición.") }, `variant:${kind}`);
      }
      for (const listener of agentErrorListeners) listener(msg.ref, msg.message);
      return;
    case "agent:judging":
      if (typeof msg.threadId === "string") requests.settle(msg.ref, { ok: true, value: { threadId: msg.threadId } }, "variant:judge");
      return;
    case "agent:picked": {
      if (typeof msg.threadId !== "string" || typeof msg.zoneId !== "string") return;
      const value: PickedVariant = {
        groupId: msg.groupId,
        threadId: msg.threadId,
        zoneId: msg.zoneId,
        action: msg.action === "delete" ? "delete" : "archive",
        archived: count(msg.archived),
        deleted: count(msg.deleted),
      };
      requests.settle(msg.ref, { ok: true, value }, "variant:pick");
      return;
    }
    case "agent:queued":
      if (!isText(msg.ref) || !isText(msg.threadId) || !isText(msg.queueId)) return;
      sendDiagnostics.ack(msg.ref, 'queued', msg.threadId);
      for (const listener of agentQueuedListeners) listener(msg.ref, msg.threadId, msg.queueId);
      return;
    case "agent:skills":
      useEditor.setState({ skills: parseSkillsMessage(msg) });
      return;
    case "agent:reviewed": {
      if (!isText(msg.threadId) || !isText(msg.checkpointId) || !isText(msg.docId)) return;
      const summary = parseTaskChangeSummary(msg);
      if (!summary) return;
      requests.settle(msg.ref, { ok: true, value: { threadId: msg.threadId, checkpointId: msg.checkpointId, docId: msg.docId, summary } }, "variant:review");
      return;
    }
    case "agent:reverted": {
      if (!isText(msg.threadId) || !isText(msg.checkpointId)) return;
      const value: RevertedCheckpoint = { threadId: msg.threadId, checkpointId: msg.checkpointId, reverted: count(msg.reverted), conflicts: parseConflicts(msg.conflicts) };
      requests.settle(msg.ref, { ok: true, value }, "variant:revert");
      for (const listener of agentRevertedListeners) listener(msg.ref, value);
      return;
    }
    case "agent:launched":
      if (!Array.isArray(msg.threadIds)) return;
      if (msg.ref === pendingLaunchRef) {
        pendingLaunchRef = "";
        if (msg.threadIds[0] && mayFocusAgentReply(pendingLaunchFocusOwner, captureAgentReplyFocus())) state.setActiveThread(msg.threadIds[0]);
      }
      for (const listener of agentLaunchedListeners) listener(msg.ref, msg.groupId, msg.threadIds);
      return;
    case "agent:group": {
      // Visible y detenible (D9 · 5): la persona ve que un agente externo lanzó agentes y puede pararlos.
      if (msg.origin !== "mcp" || typeof msg.groupId !== "string" || !Array.isArray(msg.threadIds)) return;
      const { groupId, threadIds } = msg;
      const count = Number.isSafeInteger(msg.count) && msg.count > 0 ? msg.count : threadIds.length;
      pushToast({
        message: externalGroupMessage(typeof msg.by === "string" ? msg.by : "", count),
        tone: "info",
        duration: 8000,
        group: "agent-group",
        actions: [
          { label: "Ver", run: () => openThread(threadIds[0]) },
          { label: "Detener todos", tone: "danger", run: () => stopGroup(groupId) },
        ],
      });
      return;
    }
    case "fonts:result":
      if (msg.ok) requests.settle(msg.ref, { ok: true, value: { ids: msg.ids ?? [], warnings: msg.warnings ?? [] } }, "fonts");
      else requests.settle(msg.ref, { ok: false, error: new Error(msg.error ?? "No se pudieron guardar las fuentes.") }, "fonts");
      return;
    case "doc:imported": {
      const value = msg.ok ? importedOf(msg) : null;
      if (value) requests.settle(msg.ref, { ok: true, value }, "doc:import");
      else requests.settle(msg.ref, { ok: false, error: new Error(typeof msg.error === "string" && msg.error ? msg.error : "el servidor no pudo importar el documento") }, "doc:import");
      return;
    }
    case "doc:managed": {
      const value = msg.ok === true ? managedOf(msg) : null;
      if (value) requests.settle(msg.ref, { ok: true, value }, "doc:managed");
      else requests.settle(msg.ref, { ok: false, error: new Error(typeof msg.error === "string" && msg.error ? msg.error.slice(0, 400) : "El servidor rechazó la acción.") }, "doc:managed");
      return;
    }
    case "home-system:result":
      requests.settle(msg.ref, msg.ok === true
        ? { ok: true, value: msg.result }
        : { ok: false, error: new Error(msg.error || "El servidor rechazó la operación del sistema.") }, "home-system:request");
      return;
    case "code:result":
      requests.settle(msg.ref, msg.ok === true ? { ok: true, value: msg.result } : { ok: false, error: new Error(typeof msg.error === "string" ? msg.error : "No se pudo ejecutar el código.") }, "code");
      return;
    case "doc:confirmed":
      requests.settle(msg.ref, msg.ok && typeof msg.revision === "string" && Number.isSafeInteger(msg.sequence)
        ? { ok: true, value: { revision: msg.revision, sequence: msg.sequence } }
        : { ok: false, error: new Error(msg.error || "No se pudo confirmar el documento.") }, "doc:confirm");
      return;
    case "pen:result":
      requests.settle(msg.ref, msg.ok ? { ok: true, value: msg.warnings ?? [] } :
        { ok: false, error: new Error(msg.error || "No se pudo aplicar el cambio de Pen.") }, "pen");
      return;
    case 'ops:result':
      requests.settle(msg.ref, msg.ok ? {ok:true, value:msg.ids ?? {}} : {ok:false, error:new Error(msg.error ?? 'No se pudo guardar.')}, 'ops');
      return;
    case "history:result":
      requests.settle(msg.ref, { ok: true, value: msg }, "history");
      return;
    case "handoff:result":
      requests.settle(msg.ref, msg.ok ? { ok: true, value: msg.result } : { ok: false, error: new Error(msg.error || "No se pudo consultar la entrega.") }, "handoff");
      return;
    case "handoff:changed":
      // Aviso sin contenido: el recorrido abierto vuelve a pedir su estado.
      window.dispatchEvent(new CustomEvent("jav:handoff-changed", { detail: msg.docId }));
      return;
    case 'team:state': presentTeam(msg); return;
    case 'team:archived': teamUpdates.delete(msg.id); removeTeam(msg.id); return;
    case 'team:result': if (msg.ref) requests.settle(msg.ref, msg.ok ? {ok:true,value:msg.result} : {ok:false,error:new Error(msg.error)}, 'team'); return;
    case 'mcp:result': requests.settle(msg.ref, msg.ok ? { ok:true, value:msg.result } : {ok:false, error:new Error(typeof msg.error === 'string' ? msg.error : 'No se pudo comprobar la conexión.')}, 'mcp'); return;
    case 'registry:result': requests.settle(msg.ref, msg.ok ? { ok: true, value: msg.result } : { ok: false, error: new Error(typeof msg.error === 'string' ? msg.error : 'No se pudo completar la operación.') }, 'registry'); return;
    case 'plugin:result': requests.settle(msg.ref, { ok: true, value: msg }, 'plugin'); return;
    case 'branch:result': requests.settle(msg.ref, { ok: true, value: msg }, 'branch'); return;
    case "share:result":
      requests.settle(msg.ref, { ok: true, value: msg }, "share");
      return;
    case "agent:providers":
      useEditor.setState({ providers: msg.providers });
      return;
    case "agent:apiProviders":
      handleApiProvidersReply(msg);
      return;
    case "history:changed":
      if (typeof msg.docId === "string") historyChanged(msg.docId);
      return;
    case "web:progress": {
      const step = WEB_IMPORT_STEPS.find((s) => s === msg.step);
      if (step) requests.data<(step: WebImportStep) => void>(msg.ref, "web")?.(step);
      return;
    }
    case "web:imported": {
      const value = msg.ok ? webResultOf(msg) : null;
      if (value) requests.settle(msg.ref, { ok: true, value }, "web");
      else if (msg.code === "canceled") requests.settle(msg.ref, { ok: false, error: new WebImportCanceled() }, "web");
      else requests.settle(msg.ref, { ok: false, error: new Error(typeof msg.error === "string" && msg.error ? msg.error : "el servidor no pudo importar la web") }, "web");
      return;
    }
    case "library:list": {
      if (!requests.has(msg.ref, "library:list")) return;
      const library = requests.data<string>(msg.ref, "library:list");
      if (msg.ok === false) requests.settle(msg.ref, { ok: false, error: new LibraryRequestError(replyText(msg.error) ?? "No se pudo leer la carpeta de documentos.") }, "library:list");
      else requests.settle(msg.ref, { ok: true, value: parseLibrariesReply(msg, library) }, "library:list");
      return;
    }
    case "library:done":
      if (msg.ok === false) {
        requests.settle(msg.ref, { ok: false, error: new LibraryRequestError(replyText(msg.error) ?? "El servidor rechazó la acción.", parseVariableConflicts(msg.conflicts)) }, "library:action");
      } else requests.settle(msg.ref, { ok: true, value: parseLibraryDone(msg) }, "library:action");
      return;
    case "share:changed":
      sharesChanged(msg.id);
      return;
    case "library:changed": {
      const id = replyText(msg.id, 64);
      if (!id) return;
      for (const listener of libraryChangedListeners) listener(id);
      return;
    }
    case "assets:status":
    case "assets:started":
    case "assets:done":
    case "assets:stockResults":
    case "assets:jobs":
    case "assets:settings":
      emitAssets(msg);
      return;
    case "assets:run":
      handleAssetRun(msg, ws);
      return;
    case "capture:opened":
    case "capture:closed":
    case "capture:countdown":
    case "capture:ghost":
    case "capture:progress":
    case "capture:receipt":
    case "capture:proposalClosed":
    case "capture:done":
    case "capture:settings":
    case "capture:cleared":
    case "capture:state":
    case "capture:navigated":
    case "capture:picked":
    case "capture:zoomChanged":
    case "capture:deviceChanged":
    case "capture:folder":
    case "capture:history":
      captureClient.receive(msg);
      return;
    case "doc:notice":
      // #24: aviso de proyecto dañado, persistente y fuera del editor inerte (también se ve en Inicio).
      receiveDocNotice(msg);
      return;
    case "error":
      // Si falló el cambio de página (el servidor cita su id) no llegará su eco; otros errores no lo tocan.
      if (pendingPage && typeof msg.message === "string" && msg.message.includes(`"${pendingPage.page}"`)) pendingPage = null;
      // Un ⌘W cuyo destino no se abrió no quita después la pestaña de origen.
      cancelPendingClose();
      // El prefijo «op[n]: » es para agentes que envían lotes; a la persona solo le sirve el motivo.
      showError(msg.message.replace(/\bop\[\d+\]:\s*/g, ""));
      return;
    case "handoff:consent": {
      const reply = (accepted:boolean) => {
        if (ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({type:"result",reqId:msg.reqId,ok:true,
          data:accepted && msg.docId===useEditor.getState().docId}));
      };
      if (state.docId!==msg.docId) return reply(false);
      askHandoffConsent(msg,reply);
      return;
    }
    case "screenshot:cancel":
      if (useHandoffConsent.getState().pending?.reqId===msg.reqId) useHandoffConsent.getState().pending?.answer(false);
      captureControllers.get(msg.reqId)?.abort();
      return;
    case "motion:export":
    case "pptx:scene":
    case "screenshot": {
      if (pendingCaptures >= MAX_PENDING_CAPTURES) {
        ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: false, error: "hay demasiadas capturas pendientes" }));
        return;
      }
      const docId = state.docId;
      const controller = new AbortController();
      captureControllers.set(msg.reqId, controller);
      pendingCaptures++;
      // Large canvas captures allocate image buffers; never run several in parallel.
      captures = captures.then(async () => {
        if (ws.readyState !== WebSocket.OPEN || controller.signal.aborted) return;
        try {
          // El código de captura es grande y solo hace falta cuando un agente pide una captura.
          const { captureRequest } = await import("./captureRequest.ts");
          // Cancelar (el servidor agotó su tiempo) suelta la cola aunque un paso del navegador no termine nunca: si no,
          // una captura colgada dejaría esperando a todas las siguientes de este editor.
          const progress = (stage:string) => {
            if (!controller.signal.aborted && ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({type:"screenshot:stage",reqId:msg.reqId,stage}));
          };
          const data = await captureRequest(msg.type === "screenshot" ? {...msg,progress} : msg, controller.signal, docId);
          if (!controller.signal.aborted && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: true, data }));
        } catch (err) {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: false, error: err instanceof Error ? err.message : String(err) }));
        }
      }).finally(() => { pendingCaptures--; captureControllers.delete(msg.reqId); });
      return;
    }
  }
}

const threadRevisions = new Map<string, number>();
const threadResyncs = new Set<string>();
const validThreadRevision = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export function connect() {
  setHistoryTransport(requestHistory);
  setShareTransport(requestShare);
  disconnect?.();
  pendingPage = null;
  const renderer = nativeRendererId(new URLSearchParams(location.search).get(NATIVE_RENDERER_QUERY));
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws${renderer ? `?${NATIVE_RENDERER_QUERY}=${renderer}` : ""}`;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let current: WebSocket;
  const open = () => {
    if (stopped) return;
    const ws = new WebSocket(url);
    current = socket = ws;
    ws.onopen = () => {
      if (stopped || socket !== ws) return;
      setApiProvidersTransport((message) => {
        if (ws.readyState !== WebSocket.OPEN) return false;
        ws.send(JSON.stringify(message));
        return true;
      });
      threadRevisions.clear();
      threadResyncs.clear();
      documentRevision = null;
      awaitingSnapshot = false;
      clearTimeout(snapshotTimer);
      // La nueva conexión no hereda el cursor ni la selección de la anterior.
      // App confirma la vista al publicar la selección del documento conectado.
      homeVisible = true;
      clearHumanCursor();
      useEditor.setState({ connected: true, nativeDocumentFiles: false, saveStatus: null });
      // Antes del primer snapshot la ventana aún no tiene identidad de documento confirmada.
      send({ type:"selection", ids:[], home:true });
      send({ type: 'doc:subscribe', protocol: 1, scans: 1, timeline: 1 });
      send({ type: 'agents:subscribe', protocol: 1 });
      void requestTeam({action:'status'}).catch(() => {});
      let name = 'Persona';
      try { name = sessionStorage.getItem('jav.person.name') || name; } catch {}
      joinHuman(name);

    };
    ws.onmessage = (event) => {
      if (stopped || socket !== ws) return;
      try { onMessage(JSON.parse(event.data as string) as ServerMessage, ws); }
      catch { showError("Respuesta inválida del servidor Jav"); }
    };
    ws.onclose = () => {
      if (socket===ws) useHandoffConsent.getState().pending?.answer(false);
      if (stopped || socket !== ws) return;
      sendDiagnostics.connectionLost();
      cancelProjection();
      endCanvasGesture();
      clearHumanCursor();
      useHumanPresence.setState({ self: null, peers: [] });
      setApiProvidersTransport(null);
      clearTimeout(snapshotTimer);
      clearTimeout(presenceTimer);
      useEditor.setState({ connected: false, nativeDocumentFiles: false, presence: {}, flash: {} });
      clearDrafts();
      useTeams.setState({ presence: [] });
      rejectPending();
      retry = setTimeout(open, 1200);
    };
  };
  const dispose = () => {
    sendDiagnostics.connectionLost();
    cancelProjection();
    stopped = true;
    clearTimeout(retry);
    clearTimeout(errorTimer);
    clearTimeout(snapshotTimer);
    current.onopen = current.onmessage = current.onclose = null;
    useHandoffConsent.getState().pending?.answer(false);
    current.close();
    // Sin `onclose` (se acaba de quitar), nadie más las rechazaría: esperarían a su temporizador.
    rejectPending();
    if (socket === current) {
      clearTimeout(presenceTimer);
      endCanvasGesture();
      clearHumanCursor();
      useHumanPresence.setState({ self: null, peers: [] });
      setApiProvidersTransport(null);
      socket = null;
      useEditor.setState({ connected: false, nativeDocumentFiles: false, presence: {}, flash: {} });
      clearDrafts();
      useTeams.setState({ presence: [] });
    }
  };
  open();
  disconnect = dispose;
  return dispose;
}

if (import.meta.hot) import.meta.hot.dispose(() => disconnect?.());
