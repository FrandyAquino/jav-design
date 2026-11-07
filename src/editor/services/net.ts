import type { AgentSettings, ProviderCapabilities } from "../../core/agents/settings.ts";
import { historyChanged, setHistoryTransport, type HistoryRequest } from "../state/history.ts";
import { setShareTransport, type ShareRequest } from "../state/share.ts";
import { handleApiProvidersReply, setApiProvidersTransport } from "../state/apiProviders.ts";
import type { LaunchSpec } from "../../core/agents/group.ts";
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
import type { LibraryUnit } from "../../core/library/shared.ts";
import type { LinkState, LinkStatus } from "../../core/library/sync.ts";
import type { ThemeAxisInput } from "../../core/model/themes.ts";
import { enterPage, useEditor, type ActivityEntry, type AgentPresence, type DocInfo, type SkillsState } from "../state/store.ts";
import { pushToast } from "../state/toasts.ts";
import type { ConflictItem } from "../state/pasteConflicts.ts";
import type { LibrariesReply, LibraryActionInput, LibraryDone, LibraryEntry, LibraryUnitsReply } from "../state/libraries.ts";

type ServerMessage =
  | { type: "screenshot:cancel"; reqId: number }
  | ({ type: "share:result"; ref: string } & Record<string, unknown>)
  | { type: "agent:providers"; providers: ProviderInfo[] }
  | ({ type: "agent:apiProviders" } & Record<string, unknown>)
  | ({ type: "history:result"; ref: string } & Record<string, unknown>)
  | { type: "history:changed"; docId: string }
  | { type: "doc"; id: string; page?: string; revision?: number; doc: JavDocument; documents: DocInfo[] }
  | { type: "doc:delta"; id: string; baseRevision: number; revision: number; delta: DocumentDelta; documents: DocInfo[] }
  | { type: "page"; id: string; page: string }
  | { type: "activity"; entry: ActivityEntry }
  | { type: "activity:history"; entries: ActivityEntry[] }
  | { type: "error"; message: string }
  | { type: "screenshot"; reqId: number; docId?: unknown; id?: string; page: string; scale: number; context?: number; expand?: unknown; format?: unknown }
  | { type: "agents"; providers: ProviderInfo[]; capabilities?: Record<AgentProvider, ProviderCapabilities>; threads: ChatThread[] }
  | { type: "agent:thread"; thread: ChatThread }
  | { type: "agent:removed"; id: string }
  | { type: "agent:started"; ref: string; threadId: string }
  | { type: "agent:error"; ref: string; message: string }
  | { type: "agent:launched"; ref: string; groupId: string; threadIds: string[] }
  | { type: "agent:group"; groupId: string; origin: "mcp"; by: string; count: number; threadIds: string[] }
  | { type: "agent:judging"; ref: string; threadId: string }
  | { type: "agent:picked"; ref: string; groupId: string; threadId: string; zoneId: string; action: PickAction; archived: number; deleted: number }
  | { type: "agent:queued"; ref: string; threadId: string; queueId: string }
  | { type: "agent:skills"; skills: SkillInfo[]; dir: string; errors: SkillError[] }
  | { type: "agent:reverted"; ref: string; threadId: string; checkpointId: string; reverted: number; conflicts: RevertConflict[] }
  | { type: "presence"; entry: Omit<AgentPresence, "at"> }
  | { type: "fonts:result"; ref: string; ok: boolean; ids?: string[]; warnings?: string[]; error?: string }
  | { type: "doc:imported"; ref: string; ok: boolean; id?: string; name?: string; dropped?: unknown; droppedCount?: unknown; error?: string }
  | ({ type: "doc:managed"; ref: string; ok?: unknown; error?: unknown } & Record<string, unknown>)
  | { type: "web:progress"; ref: string; step?: unknown }
  | ({ type: "web:imported"; ref: string; ok: boolean; error?: unknown } & Record<string, unknown>)
  | ({ type: "library:list"; ref: string; ok?: unknown; error?: unknown } & Record<string, unknown>)
  | ({ type: "library:done"; ref: string; ok?: unknown; error?: unknown } & Record<string, unknown>)
  | { type: "library:changed"; id?: unknown; docId?: unknown }
  | ({ type: AssetServerType } & Record<string, unknown>)
  | ({ type: "assets:run"; reqId: number } & Record<string, unknown>);

let socket: WebSocket | null = null;
let errorTimer: ReturnType<typeof setTimeout> | undefined;
let disconnect: (() => void) | undefined;
let captures: Promise<void> = Promise.resolve();
let pendingCaptures = 0;
const captureControllers = new Map<number, AbortController>();

const pendingHistory = new Map<string, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
const pendingShare = new Map<string, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
function settleShare(ref: string, value: Record<string, unknown> | Error) {
  const pending = pendingShare.get(ref);
  if (!pending) return;
  pendingShare.delete(ref);
  clearTimeout(pending.timer);
  if (value instanceof Error) pending.reject(value);
  else pending.resolve(value);
}
export function requestShare(request: ShareRequest): Promise<Record<string, unknown>> {
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Sin conexión con el servidor Jav"));
  const ref = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    pendingShare.set(ref, { resolve, reject, timer: setTimeout(() => settleShare(ref, new Error("El servidor no respondió a tiempo.")), 120_000) });
    try { ws.send(JSON.stringify({ type: "share:request", ref, ...request })); }
    catch { settleShare(ref, new Error("Sin conexión con el servidor Jav")); }
  });
}
function settleHistory(ref: string, value: Record<string, unknown> | Error) {
  const pending = pendingHistory.get(ref);
  if (!pending) return;
  pendingHistory.delete(ref);
  clearTimeout(pending.timer);
  if (value instanceof Error) pending.reject(value);
  else pending.resolve(value);
}

export function requestHistory(request: HistoryRequest): Promise<Record<string, unknown>> {
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Sin conexión con el servidor Jav"));
  const ref = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    pendingHistory.set(ref, { resolve, reject, timer: setTimeout(() => settleHistory(ref, new Error("El servidor no respondió a tiempo.")), 30_000) });
    try {
      ws.send(JSON.stringify({ type: "history:request", ref, ...request }));
    } catch {
      settleHistory(ref, new Error("Sin conexión con el servidor Jav"));
    }
  });
}
let documentRevision: number | null = null;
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

function send(message: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

/**
 * Ops sobre la página activa del editor (el servidor la usa para insertar en la raíz y validar).
 * `variables` se aplica antes de las ops en el mismo commit: crear una variable y usarla se deshace de una vez.
 */
export const sendOps = (ops: Op[], intent?: string, variables?: Record<string, Variable | null>) => {
  const page = useEditor.getState().pageId;
  send({ type: "ops", ops, intent, ...(page ? { page } : {}), ...(variables ? { variables } : {}) });
};
/**
 * Spec 032 · D10: ops + parche de variables **y ejes** en un solo lote (un commit, un ⌘Z). Lo usa pegar entre
 * documentos (T6); el servidor vuelve a validarlo todo (`applyOps` + zod + `applyVariablesPatch`).
 */
export const sendOpsPatch = (ops: Op[], intent: string, patch: { variables?: Record<string, Variable>; themes?: Record<string, ThemeAxisInput> }) => {
  const page = useEditor.getState().pageId;
  const variables = patch.variables && Object.keys(patch.variables).length ? patch.variables : undefined;
  const themes = patch.themes && Object.keys(patch.themes).length ? patch.themes : undefined;
  send({ type: "ops", ops, intent, ...(page ? { page } : {}), ...(variables ? { variables } : {}), ...(themes ? { themes } : {}) });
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
  send({ type: "page", id });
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
export const undo = () => send({ type: "undo" });
export const redo = () => send({ type: "redo" });
export const openDocument = (id: string) => send({ type: "open", id });
export const createDocument = (name: string, template: string) => send({ type: "create", name, template });
export const importKit = (kit: string, includeDemo = true) => send({ type: "kit", kit, includeDemo });
/**
 * Parche de variables y temas en un solo commit (se deshace de una vez). `themes`: `idEje → { name, modes }`
 * con la lista de modos completa y ordenada, o `null` para borrar el eje.
 */
export const setVariables = (variables?: Record<string, Variable | null>, themes?: Record<string, ThemeAxisInput | null>) =>
  send({ type: "variables", ...(variables ? { variables } : {}), ...(themes ? { themes } : {}) });
export const publishSelection = (ids: string[]) => send({ type: "selection", ids });

export interface FontsResult {
  ids: string[];
  warnings: string[];
}

interface PendingFonts {
  resolve: (r: FontsResult) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
/** Peticiones `fonts` sin respuesta, por `ref` (el servidor contesta `fonts:result` con el mismo `ref`). */
const pendingFonts = new Map<string, PendingFonts>();

function settleFonts(ref: string, result: { ok: true; value: FontsResult } | { ok: false; error: Error }) {
  const p = pendingFonts.get(ref);
  if (!p) return;
  pendingFonts.delete(ref);
  clearTimeout(p.timer);
  if (result.ok) p.resolve(result.value);
  else p.reject(result.error);
}

function sendFonts(body: { add?: FontInput[]; remove?: string[] }): Promise<FontsResult> {
  if (socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Sin conexión con el servidor: no se pudieron guardar las fuentes."));
  const ref = Math.random().toString(36).slice(2);
  return new Promise<FontsResult>((resolve, reject) => {
    pendingFonts.set(ref, {
      resolve,
      reject,
      timer: setTimeout(() => settleFonts(ref, { ok: false, error: new Error("El servidor no confirmó las fuentes a tiempo.") }), 60_000),
    });
    send({ type: "fonts", ref, ...body });
  });
}

/** Base64 por mensaje: el WebSocket admite 25 MB por mensaje (16 archivos de 4 MB son ~85 MB en base64). */
const FONTS_CHUNK_CHARS = 18 * 1024 * 1024;
/** Elementos por lista que acepta el servidor en un mensaje `fonts`. */
const FONTS_CHUNK_ITEMS = 16;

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

/**
 * Tope del mensaje `doc:import` ya serializado (spec 024 · D2): el WS corta a 25 MB **cerrando el socket**, así
 * que lo que se pase no se envía. 1 MB de margen cubre `type`, `ref` y `name`.
 */
export const MAX_IMPORT_MESSAGE_BYTES = 24 * 1024 * 1024;
/** Lo que confirma el servidor de un `.jav` importado (spec 024 · D1). `dropped` llega acotado a 50. */
export interface ImportedDocument {
  id: string;
  name: string;
  dropped: string[];
  droppedCount: number;
}

interface PendingImport {
  resolve: (r: ImportedDocument) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
/** Peticiones `doc:import` sin respuesta, por `ref` (el servidor contesta `doc:imported` con el mismo `ref`). */
const pendingImports = new Map<string, PendingImport>();
const IMPORT_TIMEOUT_MS = 60_000;

function settleImport(ref: string, result: { ok: true; value: ImportedDocument } | { ok: false; error: Error }) {
  const p = pendingImports.get(ref);
  if (!p) return;
  pendingImports.delete(ref);
  clearTimeout(p.timer);
  if (result.ok) p.resolve(result.value);
  else p.reject(result.error);
}

/**
 * Un `.jav` ya leído → `doc:import`. Rechaza con un Error cuyo `message` es el motivo en minúscula
 * (tabla de «Experiencia»): sin conexión, mensaje > 24 MB (sin enviar), `ok:false` del servidor, 60 s, conexión perdida.
 */
export function importDocumentText(content: string, name: string): Promise<ImportedDocument> {
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("no hay conexión con el servidor"));
  const ref = Math.random().toString(36).slice(2);
  const json = JSON.stringify({ type: "doc:import", ref, name, content });
  // Cada unidad UTF-16 da al menos un byte: si ya se pasa en caracteres, no hace falta codificarlo.
  if (json.length > MAX_IMPORT_MESSAGE_BYTES || new TextEncoder().encode(json).byteLength > MAX_IMPORT_MESSAGE_BYTES) {
    return Promise.reject(new Error("es demasiado grande para enviarlo al servidor (máx. 24 MB)"));
  }
  return new Promise<ImportedDocument>((resolve, reject) => {
    pendingImports.set(ref, {
      resolve,
      reject,
      timer: setTimeout(() => settleImport(ref, { ok: false, error: new Error("el servidor no confirmó la importación a tiempo") }), IMPORT_TIMEOUT_MS),
    });
    ws.send(json);
  });
}

// ── Gestionar documentos (Sprint 6): renombrar, duplicar y borrar ──────────────────────────────────

export type DocumentAction = "rename" | "duplicate" | "delete";
/** Lo que confirma el servidor: id afectado (o la copia), documento activo después y, si aplica, nombre o «creado». */
export interface ManagedDocument {
  id: string;
  active: string;
  name?: string;
  /** Al borrar el último: se creó uno en blanco. */
  created?: boolean;
}
export const DOCUMENT_OFFLINE = "Sin conexión con el servidor Jav";
const DOCUMENT_LOST = "Se perdió la conexión antes de confirmarlo; revisa la lista de documentos.";
const DOCUMENT_LATE = "El servidor no respondió a tiempo; revisa la lista de documentos.";
const DOCUMENT_TIMEOUT_MS = 30_000;

interface PendingDocument {
  action: DocumentAction;
  resolve: (r: ManagedDocument) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
const pendingDocuments = new Map<string, PendingDocument>();

function settleDocument(ref: string, result: { ok: true; value: ManagedDocument } | { ok: false; error: Error }) {
  const p = pendingDocuments.get(ref);
  if (!p) return;
  pendingDocuments.delete(ref);
  clearTimeout(p.timer);
  if (result.ok) p.resolve(result.value);
  else p.reject(result.error);
}

/**
 * `doc:rename {id, name}`, `doc:duplicate {id}` o `doc:delete {id, name}` → `doc:managed`. Campo a campo; el
 * `name` de borrar es el que vio la persona al confirmar. Rechaza con el motivo listo para pintar.
 */
export function manageDocument(action: DocumentAction, input: { id: string; name?: string }): Promise<ManagedDocument> {
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error(DOCUMENT_OFFLINE));
  const ref = Math.random().toString(36).slice(2);
  const body: Record<string, unknown> = { type: `doc:${action}`, ref, id: input.id };
  if (action !== "duplicate") body.name = input.name ?? "";
  return new Promise<ManagedDocument>((resolve, reject) => {
    pendingDocuments.set(ref, { action, resolve, reject, timer: setTimeout(() => settleDocument(ref, { ok: false, error: new Error(DOCUMENT_LATE) }), DOCUMENT_TIMEOUT_MS) });
    ws.send(JSON.stringify(body));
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
  const dropped = Array.isArray(msg.dropped) ? msg.dropped.filter((d): d is string => typeof d === "string").slice(0, 50) : [];
  const count = typeof msg.droppedCount === "number" && Number.isSafeInteger(msg.droppedCount) && msg.droppedCount >= dropped.length ? msg.droppedCount : dropped.length;
  return { id: msg.id, name: typeof msg.name === "string" && msg.name ? msg.name : msg.id, dropped, droppedCount: count };
}

// ── Importar una web (spec 025 · Técnico › Editor) ───────────────────────────────────────────────────

export type WebImportStep = "launch" | "load" | "settle" | "extract" | "images" | "insert";
export const WEB_IMPORT_STEPS: readonly WebImportStep[] = ["launch", "load", "settle", "extract", "images", "insert"];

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

/** Rechazo de `importWeb` al cancelar desde el editor: no es un error que haya que enseñar. */
export class WebImportCanceled extends Error {
  constructor() {
    super("importación cancelada");
    this.name = "WebImportCanceled";
  }
}

interface PendingWeb {
  resolve: (r: ImportWebResult) => void;
  reject: (err: Error) => void;
  onStep: (step: WebImportStep) => void;
  timer: ReturnType<typeof setTimeout>;
}
/** Importaciones de web sin respuesta, por `ref`. El servidor corta a 45 s; el cliente, por si acaso, a 60 s. */
const pendingWeb = new Map<string, PendingWeb>();
const WEB_IMPORT_CLIENT_TIMEOUT_MS = 60_000;
const MAX_WEB_WARNINGS = 8;

function settleWeb(ref: string, result: { ok: true; value: ImportWebResult } | { ok: false; error: Error }) {
  const p = pendingWeb.get(ref);
  if (!p) return;
  pendingWeb.delete(ref);
  clearTimeout(p.timer);
  if (result.ok) p.resolve(result.value);
  else p.reject(result.error);
}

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
 * `web:import` → `web:progress`* → `web:imported` (solo a este socket). `cancel()` manda `web:cancel` y rechaza
 * con `WebImportCanceled`; la respuesta que llegue después se ignora (ya no hay `ref` pendiente). Rechaza con
 * un Error cuyo `message` es el motivo: sin conexión, `ok:false` del servidor, 60 s o conexión perdida.
 */
export function importWeb(input: WebImportInput, onStep: (step: WebImportStep) => void): { promise: Promise<ImportWebResult>; cancel(): void } {
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return { promise: Promise.reject(new Error("no hay conexión con el servidor")), cancel: () => {} };
  const ref = Math.random().toString(36).slice(2);
  const cancelOnServer = () => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "web:cancel", ref }));
  };
  const promise = new Promise<ImportWebResult>((resolve, reject) => {
    pendingWeb.set(ref, {
      resolve,
      reject,
      onStep,
      timer: setTimeout(() => {
        cancelOnServer();
        settleWeb(ref, { ok: false, error: new Error("el servidor no respondió a tiempo; la importación se canceló") });
      }, WEB_IMPORT_CLIENT_TIMEOUT_MS),
    });
    // Campo a campo: el servidor no acepta nada más (firma «Tú», página y documento son suyos).
    ws.send(JSON.stringify({ type: "web:import", ref, url: input.url, device: input.device, ...(input.selector ? { selector: input.selector } : {}) }));
  });
  return {
    promise,
    cancel: () => {
      if (!pendingWeb.has(ref)) return;
      cancelOnServer();
      settleWeb(ref, { ok: false, error: new WebImportCanceled() });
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

interface PendingLibrary {
  kind: "list" | "action";
  /** `library:list` con `library`: a qué librería pertenecen las `units` de la respuesta. */
  library?: string;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
/** `library:list` / `library:action` sin respuesta, por `ref` (como `pendingImports`). */
const pendingLibraries = new Map<string, PendingLibrary>();

function settleLibrary(ref: string, kind: PendingLibrary["kind"] | null, result: { ok: true; value: unknown } | { ok: false; error: Error }) {
  const p = pendingLibraries.get(ref);
  if (!p || (kind && p.kind !== kind)) return;
  pendingLibraries.delete(ref);
  clearTimeout(p.timer);
  if (result.ok) p.resolve(result.value);
  else p.reject(result.error);
}

function requestLibrary<T>(kind: PendingLibrary["kind"], body: Record<string, unknown>, timeout: number, late: string, library?: string): Promise<T> {
  const ws = socket;
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new LibraryRequestError(LIBRARY_OFFLINE));
  const ref = Math.random().toString(36).slice(2);
  return new Promise<T>((resolve, reject) => {
    pendingLibraries.set(ref, {
      kind,
      library,
      resolve: resolve as (value: unknown) => void,
      reject,
      timer: setTimeout(() => settleLibrary(ref, null, { ok: false, error: new LibraryRequestError(late) }), timeout),
    });
    ws.send(JSON.stringify({ type: kind === "list" ? "library:list" : "library:action", ref, ...body }));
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
  if (input.components?.length) body.components = input.components.slice(0, 20);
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
const records = (x: unknown): Record<string, unknown>[] =>
  (Array.isArray(x) ? x : []).slice(0, MAX_REPLY_ITEMS).filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r));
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
  const items = records(box ? (box.items ?? box.units) : msg.units).flatMap((r) => parseUnit(r) ?? []);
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
type AgentErrorListener = (ref: string, message: string) => void;
const agentErrorListeners = new Set<AgentErrorListener>();
/** Errores de un `agent:send` concreto (llevan su `ref`). El aviso visible llega aparte como `error`. */
export function onAgentError(listener: AgentErrorListener): () => void {
  agentErrorListeners.add(listener);
  return () => agentErrorListeners.delete(listener);
}

/** Con el hilo trabajando: `queue` lo deja en cola (por defecto en el servidor) e `interrupt` corta el turno y lo envía ya. */
export type Delivery = "queue" | "interrupt";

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
}): string {
  pendingRef = Math.random().toString(36).slice(2);
  // Del adjunto solo viajan id, nombre y origen: tipo y medidas los deriva el servidor del disco.
  const attachments = input.attachments?.length
    ? input.attachments.map((a) => ({ id: a.id, name: a.name, source: a.source }))
    : undefined;
  send({ type: "agent:send", ref: pendingRef, ...input, threadId: input.threadId ?? undefined, attachments });
  return pendingRef;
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
): Promise<ChatAttachment> {
  const fail = (reason: string) => new Error(`No se pudo adjuntar «${name}»: ${reason}`);
  let res: Response;
  try {
    // El servidor exige un Content-Type de imagen; `blob.type` puede venir vacío, así que manda el tipo detectado.
    const detected = type ?? (await sniffType(blob));
    // Lista blanca también aquí: el valor acaba en la URL.
    const origin = isAttachmentSource(source) ? source : "upload";
    res = await fetch(`/api/attachments?name=${encodeURIComponent(name)}&source=${origin}`, {
      method: "POST",
      headers: { "x-jav-client": "editor", "Content-Type": detected ? `image/${detected}` : blob.type || "application/octet-stream" },
      body: blob,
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

export type QueueAction = "remove" | "now" | "resume";
/**
 * Cola de un hilo (D5): `remove` quita `queueId`, `now` interrumpe y envía `queueId` ya, `resume` reanuda una cola
 * en pausa (envía el primero). La respuesta es el hilo actualizado (`agent:thread`); un rechazo llega como `error`.
 */
export function queueAction(threadId: string, action: "resume"): void;
export function queueAction(threadId: string, action: "remove" | "now", queueId: string): void;
export function queueAction(threadId: string, action: QueueAction, queueId?: string): void {
  send({ type: "agent:queue", threadId, action, ...(queueId ? { queueId } : {}) });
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
type AgentLaunchedListener = (ref: string, groupId: string, threadIds: string[]) => void;
const agentLaunchedListeners = new Set<AgentLaunchedListener>();
/** Confirmación de un `agent:launch` concreto (su error llega por `onAgentError` con el mismo `ref`). */
export function onAgentLaunched(listener: AgentLaunchedListener): () => void {
  agentLaunchedListeners.add(listener);
  return () => agentLaunchedListeners.delete(listener);
}

/** Lanza un grupo de agentes. Devuelve el `ref` con el que el servidor confirma (`agent:launched`) o falla (`agent:error`). */
export function launchAgents(spec: LaunchSpec): string {
  pendingLaunchRef = Math.random().toString(36).slice(2);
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

interface PendingVariant {
  /** `agent:judging` / `agent:picked` / `agent:reverted`: solo la respuesta del tipo pedido cierra la promesa. */
  kind: "judge" | "pick" | "revert";
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
/**
 * `agent:judge` / `agent:pickVariant` / `agent:revert` sin respuesta, por `ref`. Su `agent:error` (mismo `ref`) las
 * rechaza; también perder la conexión (`onclose`) o cerrarla (`dispose`): la respuesta ya no puede llegar.
 */
const pendingVariants = new Map<string, PendingVariant>();
/** El lote de elegir es un paso del documento; lanzar al Crítico, reservar un nombre: ninguno tarda tanto. */
const VARIANT_TIMEOUT_MS = 30_000;

function settleVariant(ref: string, kind: PendingVariant["kind"] | null, result: { ok: true; value: unknown } | { ok: false; error: Error }): boolean {
  const p = pendingVariants.get(ref);
  if (!p || (kind && p.kind !== kind)) return false;
  pendingVariants.delete(ref);
  clearTimeout(p.timer);
  if (result.ok) p.resolve(result.value);
  else p.reject(result.error);
  return true;
}

const REQUEST_TYPE: Record<PendingVariant["kind"], string> = { judge: "agent:judge", pick: "agent:pickVariant", revert: "agent:revert" };

function requestVariant<T>(kind: PendingVariant["kind"], body: Record<string, unknown>, late: string): Promise<T> {
  if (socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Sin conexión con el servidor"));
  const ref = Math.random().toString(36).slice(2);
  return new Promise<T>((resolve, reject) => {
    pendingVariants.set(ref, {
      kind,
      resolve: resolve as (value: unknown) => void,
      reject,
      timer: setTimeout(() => settleVariant(ref, null, { ok: false, error: new Error(late) }), VARIANT_TIMEOUT_MS),
    });
    send({ type: REQUEST_TYPE[kind], ref, ...body });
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

/** Detiene a todos los agentes de un grupo que sigan trabajando. Detener a uno es `stopAgent`. */
export const stopGroup = (groupId: string) => send({ type: "agent:stopGroup", groupId });

const agentsWord = (n: number) => `${n} ${n === 1 ? "agente" : "agentes"}`;
/** Firma genérica del MCP cuando el agente externo no se identifica (`JAV_AGENT_NAME` sin definir). */
const UNNAMED_SIGNER = "Jav Agent";

/** Texto del aviso de un grupo lanzado por MCP: «Claude Code lanzó 3 agentes» o «Un agente externo lanzó 3 agentes». */
export function externalGroupMessage(by: string, count: number): string {
  const who = by.trim();
  return `${who && who !== UNNAMED_SIGNER ? who : "Un agente externo"} lanzó ${agentsWord(count)}`;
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

/** Conflictos de `agent:reverted` con forma comprobada. */
function parseConflicts(raw: unknown): RevertConflict[] {
  return (Array.isArray(raw) ? raw : []).flatMap((c: unknown): RevertConflict[] => {
    const r = c as Partial<RevertConflict> | null;
    return r && isText(r.id) ? [{ id: r.id, name: isText(r.name) ? r.name : r.id, reason: isText(r.reason) ? r.reason : "" }] : [];
  });
}

/** Rechaza todo lo que espera respuesta del servidor: la conexión se perdió o se cerró y no llegará. */
function rejectPending() {
  for (const ref of [...pendingFonts.keys()]) {
    settleFonts(ref, { ok: false, error: new Error("Se perdió la conexión con el servidor antes de confirmar las fuentes.") });
  }
  for (const ref of [...pendingVariants.keys()]) {
    settleVariant(ref, null, { ok: false, error: new Error("Se perdió la conexión con el servidor antes de confirmar.") });
  }
  for (const ref of [...pendingImports.keys()]) {
    settleImport(ref, { ok: false, error: new Error("se perdió la conexión antes de confirmarlo; revisa la lista de documentos") });
  }
  for (const ref of [...pendingDocuments.keys()]) settleDocument(ref, { ok: false, error: new Error(DOCUMENT_LOST) });
  for (const ref of [...pendingHistory.keys()]) settleHistory(ref, new Error("Sin conexión con el servidor Jav"));
  for (const controller of captureControllers.values()) controller.abort();
  for (const ref of [...pendingShare.keys()]) settleShare(ref, new Error("Sin conexión con el servidor Jav"));
  for (const ref of [...pendingWeb.keys()]) {
    settleWeb(ref, { ok: false, error: new Error("se perdió la conexión con el servidor; la importación se canceló") });
  }
  for (const ref of [...pendingLibraries.keys()]) {
    settleLibrary(ref, null, { ok: false, error: new LibraryRequestError(LIBRARY_LOST) });
  }
  // Las generaciones viven en el servidor: al perder el socket no llegará su `assets:done` a este editor.
  emitAssets({ type: "assets:disconnected" });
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

export function showError(message: string) {
  useEditor.setState({ error: message });
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => useEditor.setState({ error: null }), 6000);
}

function onMessage(msg: ServerMessage, ws: WebSocket) {
  const state = useEditor.getState();
  switch (msg.type) {
    case "doc": {
      documentRevision = Number.isSafeInteger(msg.revision) ? msg.revision! : null;
      awaitingSnapshot = false;
      clearTimeout(snapshotTimer);
      const switched = msg.id !== state.docId;
      // Con un cambio de página local sin confirmar, la página que trae este doc puede ser la vieja: se ignora.
      const held = !switched && pagePending(msg.id) && msg.doc.pages.some((p) => p.id === state.pageId);
      const page = held
        ? state.pageId
        : typeof msg.page === "string" && msg.page ? msg.page : (!switched && state.pageId) || msg.doc.pages[0]?.id || "";
      const moved = switched || page !== state.pageId;
      useEditor.setState({
        doc: msg.doc,
        documents: msg.documents,
        patches: {},
        ...(moved ? enterPage(state, msg.id, page) : {}),
        ...(switched ? { flash: {}, presence: {} } : {}),
      });
      return;
    }
    case "doc:delta": {
      if (awaitingSnapshot) return;
      if (!state.doc || documentRevision === null || !Number.isSafeInteger(msg.baseRevision) || msg.id !== state.docId || msg.baseRevision !== documentRevision ||
        !Number.isSafeInteger(msg.revision) || msg.revision <= msg.baseRevision) {
        requestSnapshot();
        return;
      }
      try {
        const doc = applyDocumentDelta(state.doc, msg.delta);
        documentRevision = msg.revision;
        useEditor.setState({ doc, documents: msg.documents, patches: {} });
      } catch {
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
    case "activity:history":
      useEditor.setState({ activity: msg.entries });
      return;
    case "activity": {
      const flash = Object.fromEntries(Object.entries(state.flash).filter(([, f]) => f.until > Date.now()));
      if (msg.entry.agent !== "Tú") {
        const until = Date.now() + 2600;
        for (const id of msg.entry.nodeIds) flash[id] = { agent: msg.entry.agent, until };
      }
      useEditor.setState({ activity: [...state.activity, msg.entry].slice(-60), flash });
      return;
    }
    case "agents":
      useEditor.setState({
        providers: msg.providers,
        capabilities: msg.capabilities ?? null,
        threads: Object.fromEntries(msg.threads.map((t) => [t.id, t])),
      });
      return;
    case "agent:thread":
      useEditor.setState({ threads: { ...state.threads, [msg.thread.id]: msg.thread } });
      return;
    case "agent:removed": {
      const { [msg.id]: _, ...threads } = state.threads;
      useEditor.setState({ threads, activeThread: state.activeThread === msg.id ? null : state.activeThread });
      return;
    }
    case "agent:started":
      if (msg.ref === pendingRef) useEditor.setState({ activeThread: msg.threadId });
      return;
    case "presence":
      // Solo cuenta lo que pasa en el documento que tienes abierto.
      if (msg.entry.docId !== state.docId) return;
      useEditor.setState({ presence: {
        ...Object.fromEntries(Object.entries(state.presence).filter(([, p]) => Date.now() - p.at < 9000)),
        [msg.entry.agent]: { ...msg.entry, at: Date.now() },
      } });
      return;
    case "agent:error":
      settleVariant(msg.ref, null, { ok: false, error: new Error(typeof msg.message === "string" && msg.message ? msg.message : "El servidor rechazó la petición.") });
      for (const listener of agentErrorListeners) listener(msg.ref, msg.message);
      return;
    case "agent:judging":
      if (typeof msg.threadId === "string") settleVariant(msg.ref, "judge", { ok: true, value: { threadId: msg.threadId } });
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
      settleVariant(msg.ref, "pick", { ok: true, value });
      return;
    }
    case "agent:queued":
      if (!isText(msg.ref) || !isText(msg.threadId) || !isText(msg.queueId)) return;
      for (const listener of agentQueuedListeners) listener(msg.ref, msg.threadId, msg.queueId);
      return;
    case "agent:skills":
      useEditor.setState({ skills: parseSkillsMessage(msg) });
      return;
    case "agent:reverted": {
      if (!isText(msg.threadId) || !isText(msg.checkpointId)) return;
      const value: RevertedCheckpoint = { threadId: msg.threadId, checkpointId: msg.checkpointId, reverted: count(msg.reverted), conflicts: parseConflicts(msg.conflicts) };
      settleVariant(msg.ref, "revert", { ok: true, value });
      for (const listener of agentRevertedListeners) listener(msg.ref, value);
      return;
    }
    case "agent:launched":
      if (!Array.isArray(msg.threadIds)) return;
      if (msg.ref === pendingLaunchRef) {
        pendingLaunchRef = "";
        if (msg.threadIds[0]) state.setActiveThread(msg.threadIds[0]);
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
      if (msg.ok) settleFonts(msg.ref, { ok: true, value: { ids: msg.ids ?? [], warnings: msg.warnings ?? [] } });
      else settleFonts(msg.ref, { ok: false, error: new Error(msg.error ?? "No se pudieron guardar las fuentes.") });
      return;
    case "doc:imported": {
      const value = msg.ok ? importedOf(msg) : null;
      if (value) settleImport(msg.ref, { ok: true, value });
      else settleImport(msg.ref, { ok: false, error: new Error(typeof msg.error === "string" && msg.error ? msg.error : "el servidor no pudo importar el documento") });
      return;
    }
    case "doc:managed": {
      const value = msg.ok === true ? managedOf(msg) : null;
      if (value) settleDocument(msg.ref, { ok: true, value });
      else settleDocument(msg.ref, { ok: false, error: new Error(typeof msg.error === "string" && msg.error ? msg.error.slice(0, 400) : "El servidor rechazó la acción.") });
      return;
    }
    case "history:result":
      settleHistory(msg.ref, msg);
      return;
    case "share:result":
      settleShare(msg.ref, msg);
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
      if (step) pendingWeb.get(msg.ref)?.onStep(step);
      return;
    }
    case "web:imported": {
      const value = msg.ok ? webResultOf(msg) : null;
      if (value) settleWeb(msg.ref, { ok: true, value });
      else settleWeb(msg.ref, { ok: false, error: new Error(typeof msg.error === "string" && msg.error ? msg.error : "el servidor no pudo importar la web") });
      return;
    }
    case "library:list": {
      const p = pendingLibraries.get(msg.ref);
      if (!p || p.kind !== "list") return;
      if (msg.ok === false) settleLibrary(msg.ref, "list", { ok: false, error: new LibraryRequestError(replyText(msg.error) ?? "No se pudo leer la carpeta de documentos.") });
      else settleLibrary(msg.ref, "list", { ok: true, value: parseLibrariesReply(msg, p.library) });
      return;
    }
    case "library:done":
      if (msg.ok === false) {
        settleLibrary(msg.ref, "action", { ok: false, error: new LibraryRequestError(replyText(msg.error) ?? "El servidor rechazó la acción.", parseVariableConflicts(msg.conflicts)) });
      } else settleLibrary(msg.ref, "action", { ok: true, value: parseLibraryDone(msg) });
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
    case "error":
      // Si falló el cambio de página (el servidor cita su id) no llegará su eco; otros errores no lo tocan.
      if (pendingPage && typeof msg.message === "string" && msg.message.includes(`"${pendingPage.page}"`)) pendingPage = null;
      // El prefijo «op[n]: » es para agentes que envían lotes; a la persona solo le sirve el motivo.
      showError(msg.message.replace(/\bop\[\d+\]:\s*/g, ""));
      return;
    case "screenshot:cancel":
      captureControllers.get(msg.reqId)?.abort();
      return;
    case "screenshot": {
      if (pendingCaptures >= 16) {
        ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: false, error: "hay demasiadas capturas pendientes" }));
        return;
      }
      // El servidor dice en qué documento resolvió la capa; si es otro el abierto, el id podría ser otra capa.
      if (typeof msg.docId === "string" && msg.docId !== state.docId) {
        ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: false, error: "el editor tiene abierto otro documento" }));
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
          if (useEditor.getState().docId !== docId) throw new Error("el documento cambió antes de la captura");
          // El código de captura es grande y solo hace falta cuando un agente pide una captura.
          const { screenshot } = await import("./screenshot.ts");
          // Cancelar (el servidor agotó su tiempo) suelta la cola aunque un paso del navegador no termine nunca: si no,
          // una captura colgada dejaría esperando a todas las siguientes de este editor.
          const cancelled = new Promise<never>((_, reject) => {
            if (controller.signal.aborted) reject(controller.signal.reason);
            controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
          });
          const data = await Promise.race([screenshot({ id: msg.id, page: msg.page, scale: msg.scale, context: msg.context, expand: msg.expand, format: msg.format }, controller.signal), cancelled]);
          if (!controller.signal.aborted && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: true, data }));
        } catch (err) {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", reqId: msg.reqId, ok: false, error: err instanceof Error ? err.message : String(err) }));
        }
      }).finally(() => { pendingCaptures--; captureControllers.delete(msg.reqId); });
      return;
    }
  }
}

export function connect() {
  setHistoryTransport(requestHistory);
  setShareTransport(requestShare);
  disconnect?.();
  pendingPage = null;
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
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
      documentRevision = null;
      awaitingSnapshot = false;
      clearTimeout(snapshotTimer);
      useEditor.setState({ connected: true });
      publishSelection(useEditor.getState().selection);
      send({ type: "doc:subscribe", protocol: 1 });
    };
    ws.onmessage = (event) => {
      if (stopped || socket !== ws) return;
      try { onMessage(JSON.parse(event.data as string) as ServerMessage, ws); }
      catch { showError("Respuesta inválida del servidor Jav"); }
    };
    ws.onclose = () => {
      if (stopped || socket !== ws) return;
      setApiProvidersTransport(null);
      clearTimeout(snapshotTimer);
      useEditor.setState({ connected: false });
      rejectPending();
      retry = setTimeout(open, 1200);
    };
  };
  const dispose = () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(errorTimer);
    clearTimeout(snapshotTimer);
    current.onopen = current.onmessage = current.onclose = null;
    current.close();
    // Sin `onclose` (se acaba de quitar), nadie más las rechazaría: esperarían a su temporizador.
    rejectPending();
    if (socket === current) {
      setApiProvidersTransport(null);
      socket = null;
      useEditor.setState({ connected: false });
    }
  };
  open();
  disconnect = dispose;
  return dispose;
}

if (import.meta.hot) import.meta.hot.dispose(() => disconnect?.());
