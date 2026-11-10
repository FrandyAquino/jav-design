import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import type { AgentProvider } from "../../core/agents/chat.ts";
import {
  ASSET_JOB_ID_RE,
  ASSET_JOB_KINDS,
  ASSET_LIMITS,
  ASSET_MESSAGES,
  ASSET_PROVIDER_IDS,
  unsplashProfileUrl,
  type AssetErrorCode,
  type AssetJobKind,
  type AssetJobView,
  type AssetProviderId,
  type AssetProvidersStatus,
  type AssetSize,
  type IconStyle,
  type ProviderStatus,
  type StockPhoto,
  type VectorDetail,
} from "../../core/assets/assets.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { VECTORIZE_DEFAULTS, newAssetRef, onAssetsMessage, sendAssets, type AssetEvent, type StockOrientation } from "../services/net.ts";
import { forgetSettingsDrafts, handleSettingsReply, requestAssetSettings, resetAssetSettingsForTests, settingsDisconnected } from "./assetSettings.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/**
 * Assets con IA en el editor (spec 034 · T5). Estado externo (como `webImport.ts`, sin tocar store.ts) que leen
 * los diálogos con `useSyncExternalStore`: estado de proveedores (caché 30 s), diálogo abierto, búsqueda de
 * Unsplash, trabajos vivos (`assets:jobs`) y lo pedido desde este editor (`ref` → `assets:done`), para
 * seleccionar el resultado y enseñar errores. Los motivos de desactivado viven en `features/assets/assetsModel.ts`.
 */

// ── Copy ──────────────────────────────────────────────────────────────────────────────────────────────

export const ASSETS_TOAST_GROUP = "assets";
export const OFFLINE_REASON = "Sin conexión con el servidor Jav";
export const STATUS_TTL_MS = 30_000;
/** Cuánto se espera a que el resultado llegue al documento para seleccionarlo (como en importar web). */
const ECHO_MS = 5000;

export const DONE_ANNOUNCE: Record<AssetJobKind, string> = {
  image: "Imagen generada",
  stock: "Foto insertada",
  icon: "Icono generado",
  removeBackground: "Fondo quitado",
  vectorize: "Imagen vectorizada",
};
export const CANCELED_ANNOUNCE = "Generación cancelada";

const FAIL_PREFIX: Record<AssetJobKind, string> = {
  image: "No se pudo generar la imagen: ",
  stock: "No se pudo insertar la foto: ",
  icon: "No se pudo generar el icono: ",
  removeBackground: "No se pudo quitar el fondo: ",
  vectorize: "No se pudo vectorizar la imagen: ",
};

export const STOCK_ERROR_PREFIX = "No se pudo buscar en Unsplash: ";
export const STOCK_LOST = "se perdió la conexión con el servidor";

const ERROR_CODES = new Set<string>(Object.keys(ASSET_MESSAGES));

/** «El proveedor tardó demasiado.» → «el proveedor tardó demasiado» (va tras «No se pudo …: »). */
export function reasonTail(reason: string): string {
  const t = reason.trim().replace(/\.$/, "");
  // Solo se baja la inicial de una palabra normal (no de siglas como «JAV_…» u «OpenAI»).
  return /^\p{Lu}\p{Ll}/u.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t;
}

/** Texto del aviso de un fallo. El del icono sin entregar va tal cual (§ Generar icono · 5). */
export function failureText(kind: AssetJobKind, error: string | null, code: AssetErrorCode | null): string {
  if (code === "agentQuit") return ASSET_MESSAGES.agentQuit.replace(/\.$/, "");
  const reason = error?.trim() || (code ? ASSET_MESSAGES[code] : "") || "el servidor no pudo terminar";
  return `${FAIL_PREFIX[kind]}${reasonTail(reason)}`;
}

// ── Validación de lo que llega (el servidor ya acota; esto es la segunda capa) ─────────────────────────

const text = (x: unknown, max = 200): string | undefined => (typeof x === "string" ? x.slice(0, max) : undefined);

function providerStatusOf(raw: unknown, label: string): ProviderStatus {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const reason = text(r.reason, 300);
  const origin = text(r.origin, 120);
  return {
    available: r.available === true,
    label: text(r.label, 60) || label,
    ...(reason ? { reason } : {}),
    ...(origin ? { origin } : {}),
  };
}

export function parseAssetStatus(raw: unknown): AssetProvidersStatus | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return {
    enabled: r.enabled === true,
    local: providerStatusOf(r.local, "Local"),
    openai: providerStatusOf(r.openai, "OpenAI"),
    unsplash: providerStatusOf(r.unsplash, "Unsplash"),
    backgroundModel: providerStatusOf(r.backgroundModel, "Modelo de fondo"),
  };
}

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function jobOf(raw: unknown): AssetJobView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = ASSET_JOB_KINDS.find((k) => k === r.kind);
  if (typeof r.id !== "string" || !ASSET_JOB_ID_RE.test(r.id) || !kind) return null;
  if (typeof r.docId !== "string" || typeof r.pageId !== "string") return null;
  const b = r.box as Record<string, unknown> | null | undefined;
  const box = b && finite(b.x) && finite(b.y) && finite(b.width) && finite(b.height) && b.width > 0 && b.height > 0
    ? { x: b.x, y: b.y, width: b.width, height: b.height }
    : null;
  const targetId = typeof r.targetId === "string" ? r.targetId : null;
  if (!box && !targetId) return null;
  const step = r.step === "model" || r.step === "running" ? r.step : "queued";
  const progress = finite(r.progress) ? Math.min(1, Math.max(0, r.progress)) : null;
  return {
    id: r.id,
    kind,
    docId: r.docId,
    pageId: r.pageId,
    parentId: typeof r.parentId === "string" ? r.parentId : null,
    targetId,
    box,
    step,
    progress,
    by: (text(r.by, 60) ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim() || EDITOR_SIGNATURE,
    startedAt: finite(r.startedAt) ? r.startedAt : Date.now(),
  };
}

export function parseAssetJobs(raw: unknown): AssetJobView[] {
  return (Array.isArray(raw) ? raw : []).slice(0, ASSET_LIMITS.maxJobs * 2).flatMap((j) => jobOf(j) ?? []);
}

/** Foto de la rejilla: miniatura `data:` (o nada) y enlace de perfil reconstruido aquí (D11). */
export interface StockPhotoView extends StockPhoto {
  thumb: string | null;
}

const PHOTO_ID = /^[\w-]{1,32}$/;
const THUMB = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_THUMB_CHARS = Math.ceil(ASSET_LIMITS.thumbBytes / 3) * 4 + 40;
const clean = (x: unknown, max: number): string =>
  typeof x === "string" ? x.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

export function parseStockPhoto(raw: unknown): StockPhotoView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.photoId !== "string" || !PHOTO_ID.test(r.photoId)) return null;
  const int = (x: unknown) => (typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 20_000 ? x : 1);
  const username = typeof r.username === "string" && /^[A-Za-z0-9_]{1,64}$/.test(r.username) ? r.username : null;
  const thumb = typeof r.thumb === "string" && r.thumb.length <= MAX_THUMB_CHARS && THUMB.test(r.thumb) ? r.thumb : null;
  return {
    photoId: r.photoId,
    description: clean(r.description, 120),
    photographer: clean(r.photographer, 60) || "Fotógrafo de Unsplash",
    username,
    profileUrl: unsplashProfileUrl(username),
    width: int(r.width),
    height: int(r.height),
    color: typeof r.color === "string" && COLOR.test(r.color) ? r.color : null,
    thumb,
  };
}

const count = (x: unknown, fallback = 0) => (typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : fallback);

export function parseStockResults(msg: Record<string, unknown>): { results: StockPhotoView[]; total: number; page: number; pages: number } {
  const results = (Array.isArray(msg.results) ? msg.results : []).slice(0, ASSET_LIMITS.perPage).flatMap((p) => parseStockPhoto(p) ?? []);
  return { results, total: count(msg.total, results.length), page: Math.max(1, count(msg.page, 1)), pages: count(msg.pages) };
}

const codeOf = (x: unknown): AssetErrorCode | null => (typeof x === "string" && ERROR_CODES.has(x) ? (x as AssetErrorCode) : null);

// ── Funciones puras de estado ─────────────────────────────────────────────────────────────────────────

/** Primer proveedor de imagen disponible (orden de § Generar imagen · 3), o null. */
export function firstAvailableProvider(status: AssetProvidersStatus | null): AssetProviderId | null {
  if (!status?.enabled) return null;
  return ASSET_PROVIDER_IDS.find((id) => status[id].available) ?? null;
}

/** El proveedor que se usará: el elegido si está disponible; si no, el primero que lo esté. */
export function effectiveProvider(status: AssetProvidersStatus | null, chosen: AssetProviderId | null): AssetProviderId | null {
  if (chosen && status?.enabled && status[chosen].available) return chosen;
  return firstAvailableProvider(status);
}

/** Hueco de concurrencia (D13): quitar fondo y vectorizar comparten uno (el worker es uno). */
export type AssetSlot = "image" | "stock" | "icon" | "process";
export const slotOf = (kind: AssetJobKind): AssetSlot => (kind === "removeBackground" || kind === "vectorize" ? "process" : kind);

/** Huecos ocupados por los trabajos vivos (de cualquier editor o agente) y lo pedido aquí sin confirmar aún. */
export function busySlots(jobs: readonly AssetJobView[], pending: readonly { kind: AssetJobKind }[]): Set<AssetSlot> {
  return new Set([...jobs.map((j) => slotOf(j.kind)), ...pending.map((p) => slotOf(p.kind))]);
}

/** Frame donde cae el resultado (D14): solo si hay exactamente un frame seleccionado. */
export function targetParentId(doc: JavDocument | null, selection: readonly string[]): string | undefined {
  if (!doc || selection.length !== 1) return undefined;
  const node = locate(doc, selection[0]!)?.node;
  return node?.type === "frame" ? node.id : undefined;
}

/** La imagen seleccionada (una sola), o undefined. */
export function selectedImageId(doc: JavDocument | null, selection: readonly string[]): string | undefined {
  if (!doc || selection.length !== 1) return undefined;
  const node = locate(doc, selection[0]!)?.node;
  return node?.type === "image" ? node.id : undefined;
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** D9 de la Experiencia: se selecciona el resultado solo si la persona no cambió la selección mientras tanto. */
export function shouldSelectResult(before: readonly string[], now: readonly string[]): boolean {
  return sameIds(before, now);
}

// ── Estado ────────────────────────────────────────────────────────────────────────────────────────────

export type AssetDialog =
  | { kind: "image" }
  | { kind: "stock" }
  | { kind: "icon" }
  /** Ajustes › Proveedores de imágenes (`state/assetSettings.ts`). */
  | { kind: "settings" }
  | { kind: "vectorize"; targetId: string; anchor: { x: number; y: number } | null };

export type StockOrientationChoice = "all" | StockOrientation;
export type StockPhase = "idle" | "loading" | "done" | "error" | "rate" | "nokey";

export interface StockState {
  query: string;
  orientation: StockOrientationChoice;
  phase: StockPhase;
  /** Búsqueda de los resultados que se ven (para «No hay fotos para «…»» y «Más resultados»). */
  searched: string;
  results: StockPhotoView[];
  page: number;
  pages: number;
  total: number;
  /** «Más resultados» en curso: las celdas pulsantes van detrás de las que ya hay. */
  loadingMore: boolean;
  error: string | null;
}

export interface PendingAsset {
  ref: string;
  kind: AssetJobKind;
  jobId: string | null;
  /** Selección al pedirlo: si cambia, el resultado no se selecciona. */
  selection: string[];
  docId: string | null;
  pageId: string | null;
  prompt: string;
}

export interface AssetsState {
  status: AssetProvidersStatus | null;
  statusAt: number;
  statusLoading: boolean;
  dialog: AssetDialog | null;
  /** Sube con cada apertura: el diálogo enfoca su primer campo al cambiar. */
  openSeq: number;
  image: { prompt: string; provider: AssetProviderId | null; size: AssetSize; replace: boolean };
  stock: StockState;
  icon: { prompt: string; style: IconStyle };
  vectorize: { colors: number; detail: VectorDetail; smooth: boolean };
  jobs: AssetJobView[];
  pending: PendingAsset[];
  /** Último trabajo pedido aquí: el lienzo lo revela si cae fuera de la vista (T6, sin seleccionar). */
  reveal: { jobId: string; seq: number } | null;
  /** Paso del worker local mientras atiende `assets:run` («Cargando modelo…» antes de la primera vez). */
  localStep: "model" | "running" | null;
  /** Región viva de `InsertImageMenu`: «Imagen generada», «Generación cancelada»… */
  announce: { text: string; seq: number } | null;
}

const INITIAL_STOCK: StockState = {
  query: "",
  orientation: "all",
  phase: "idle",
  searched: "",
  results: [],
  page: 0,
  pages: 0,
  total: 0,
  loadingMore: false,
  error: null,
};

function initial(): AssetsState {
  return {
    status: null,
    statusAt: 0,
    statusLoading: false,
    dialog: null,
    openSeq: 0,
    image: { prompt: "", provider: null, size: "square", replace: false },
    stock: { ...INITIAL_STOCK },
    icon: { prompt: "", style: "outline" },
    vectorize: { ...VECTORIZE_DEFAULTS },
    jobs: [],
    pending: [],
    reveal: null,
    localStep: null,
    announce: null,
  };
}

let state: AssetsState = initial();
const listeners = new Set<() => void>();
let opener: HTMLElement | null = null;
let statusRef: string | null = null;
let stockRef: string | null = null;
let seq = 0;
const now = () => Date.now();

function set(patch: Partial<AssetsState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function getAssets(): AssetsState {
  return state;
}

export function subscribeAssets(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** A quién devolver el foco al cerrar (el botón de la barra, el menú contextual…). */
export function assetsOpener(): HTMLElement | null {
  return opener;
}

/** Texto para la región viva de `InsertImageMenu` (T6 la usa para el progreso del placeholder cada 25 %). */
export function announce(text: string) {
  set({ announce: { text, seq: ++seq } });
}

// ── Estado de proveedores ─────────────────────────────────────────────────────────────────────────────

/** Pide `assets:status` si no hay uno de menos de 30 s (o siempre con `force`). Lo llaman menús y diálogos. */
export function ensureAssetStatus(force = false): void {
  if (state.statusLoading && !force) return;
  if (!force && state.status && now() - state.statusAt < STATUS_TTL_MS) return;
  const ref = newAssetRef();
  if (!sendAssets({ type: "assets:status", ref })) return;
  statusRef = ref;
  set({ statusLoading: true });
}

// ── Diálogos ──────────────────────────────────────────────────────────────────────────────────────────

function open(dialog: AssetDialog, from?: HTMLElement | null) {
  if (!state.dialog) {
    const active = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    opener = from ?? active;
  }
  ensureAssetStatus();
  set({ dialog, openSeq: state.openSeq + 1 });
}

export const openGenerateImage = (from?: HTMLElement | null) => open({ kind: "image" }, from);
export const openStockPhotos = (from?: HTMLElement | null) => open({ kind: "stock" }, from);
export const openIconDialog = (from?: HTMLElement | null) => open({ kind: "icon" }, from);
/** Ajustes › Proveedores de imágenes: desde la barra superior, «Insertar imagen» o el aviso de un diálogo. */
export function openProviderSettings(from?: HTMLElement | null): void {
  open({ kind: "settings" }, from);
  requestAssetSettings();
}
/** «Vectorizar…» (menú contextual, T6): `anchor` en coordenadas de ventana (donde se abrió el menú). */
export const openVectorize = (targetId: string, anchor: { x: number; y: number } | null = null, from?: HTMLElement | null) =>
  open({ kind: "vectorize", targetId, anchor }, from);

export function closeAssetDialog(): void {
  if (!state.dialog) return;
  if (state.dialog.kind === "settings") forgetSettingsDrafts();
  set({ dialog: null });
}

export function setImageField(patch: Partial<AssetsState["image"]>): void {
  const next = { ...state.image, ...patch };
  if (patch.prompt !== undefined) next.prompt = patch.prompt.slice(0, ASSET_LIMITS.promptChars);
  set({ image: next });
}

export function setIconField(patch: Partial<AssetsState["icon"]>): void {
  const next = { ...state.icon, ...patch };
  if (patch.prompt !== undefined) next.prompt = patch.prompt.slice(0, ASSET_LIMITS.iconPromptChars);
  set({ icon: next });
}

export function setVectorizeField(patch: Partial<AssetsState["vectorize"]>): void {
  const next = { ...state.vectorize, ...patch };
  next.colors = Math.min(16, Math.max(2, Math.round(Number.isFinite(next.colors) ? next.colors : VECTORIZE_DEFAULTS.colors)));
  set({ vectorize: next });
}

// ── Pedir y seguir un trabajo ─────────────────────────────────────────────────────────────────────────

function track(ref: string, kind: AssetJobKind): void {
  const { selection, docId, pageId } = useEditor.getState();
  const prompt = kind === "icon" ? state.icon.prompt : state.image.prompt;
  set({ pending: [...state.pending, { ref, kind, jobId: null, selection: [...selection], docId, pageId, prompt }] });
}

function offline(): false {
  pushToast({ message: OFFLINE_REASON, tone: "info", actions: [], duration: 4000, group: ASSETS_TOAST_GROUP });
  return false;
}

const busy = (kind: AssetJobKind) => busySlots(state.jobs, state.pending).has(slotOf(kind));

/** «Generar»: false si no se envió (el diálogo ya enseña el motivo con `aria-disabled`). Cierra en el acto. */
export function submitGenerateImage(): boolean {
  const prompt = state.image.prompt.trim();
  const provider = effectiveProvider(state.status, state.image.provider);
  if (!prompt || !provider || busy("image")) return false;
  if (!useEditor.getState().connected) return offline();
  const { doc, selection } = useEditor.getState();
  const replaceId = state.image.replace ? selectedImageId(doc, selection) : undefined;
  const parentId = replaceId ? undefined : targetParentId(doc, selection);
  const ref = newAssetRef();
  if (!sendAssets({ type: "assets:generate", ref, prompt, provider, size: state.image.size, parentId, replaceId })) return offline();
  track(ref, "image");
  set({ dialog: null });
  return true;
}

/** Busca en Unsplash (Enter o cambiar la orientación). `more`: la página siguiente, detrás de lo que ya hay. */
export function searchStock(more = false): boolean {
  const query = more ? state.stock.searched : state.stock.query.replace(/\s+/g, " ").trim().slice(0, ASSET_LIMITS.queryChars);
  if (!query) return false;
  if (more && (state.stock.page >= state.stock.pages || state.stock.phase === "loading")) return false;
  const page = more ? state.stock.page + 1 : 1;
  const ref = newAssetRef();
  const o = state.stock.orientation;
  if (!sendAssets({ type: "assets:stockSearch", ref, query, orientation: o === "all" ? undefined : o, page })) {
    set({ stock: { ...state.stock, phase: "error", loadingMore: false, error: `${STOCK_ERROR_PREFIX}${STOCK_LOST}` } });
    return false;
  }
  stockRef = ref;
  set({
    stock: more
      ? { ...state.stock, phase: "loading", loadingMore: true, error: null }
      : { ...state.stock, query, phase: "loading", searched: query, results: [], page: 0, pages: 0, total: 0, loadingMore: false, error: null },
  });
  return true;
}

export function setStockQuery(query: string): void {
  set({ stock: { ...state.stock, query: query.slice(0, ASSET_LIMITS.queryChars) } });
}

/** Cambiar la orientación vuelve a buscar lo último buscado (si hay algo). */
export function setStockOrientation(orientation: StockOrientationChoice): void {
  set({ stock: { ...state.stock, orientation } });
  if (state.stock.searched && state.stock.query.trim()) searchStock();
}

/** Clic en una foto: el diálogo se cierra y entra el placeholder «Descargando foto…». */
export function insertStockPhoto(photoId: string): boolean {
  if (!PHOTO_ID.test(photoId) || busy("stock")) return false;
  if (!useEditor.getState().connected) return offline();
  const { doc, selection } = useEditor.getState();
  const ref = newAssetRef();
  if (!sendAssets({ type: "assets:stockInsert", ref, photoId, parentId: targetParentId(doc, selection) })) return offline();
  track(ref, "stock");
  set({ dialog: null });
  return true;
}

/** A quién se encarga el icono: la conversación abierta o una nueva con ese proveedor (lo decide `assetsModel`). */
export type IconTarget = { threadId: string } | { provider: AgentProvider };

export function submitIcon(target: IconTarget): boolean {
  const prompt = state.icon.prompt.trim();
  if (!prompt || busy("icon")) return false;
  if (!useEditor.getState().connected) return offline();
  const { doc, selection } = useEditor.getState();
  const ref = newAssetRef();
  const sent = sendAssets({
    type: "assets:icon",
    ref,
    prompt,
    style: state.icon.style,
    parentId: targetParentId(doc, selection),
    ...("threadId" in target ? { threadId: target.threadId } : { provider: target.provider }),
  });
  if (!sent) return offline();
  track(ref, "icon");
  set({ dialog: null });
  return true;
}

/** «Quitar fondo» (menú contextual, T6). El motivo de no poder lo calcula `assetsModel.processReasons`. */
export function startRemoveBackground(targetId: string): boolean {
  if (busy("removeBackground")) return false;
  if (!useEditor.getState().connected) return offline();
  const ref = newAssetRef();
  if (!sendAssets({ type: "assets:process", ref, kind: "removeBackground", targetId })) return offline();
  track(ref, "removeBackground");
  return true;
}

/** «Vectorizar» del popover: un lote que sustituye la imagen por un frame de trazados. */
export function submitVectorize(): boolean {
  const d = state.dialog;
  if (d?.kind !== "vectorize" || busy("vectorize")) return false;
  if (!useEditor.getState().connected) return offline();
  const { colors, detail, smooth } = state.vectorize;
  const ref = newAssetRef();
  if (!sendAssets({ type: "assets:process", ref, kind: "vectorize", targetId: d.targetId, colors, detail, smooth })) return offline();
  track(ref, "vectorize");
  set({ dialog: null });
  return true;
}

/** Botón «Cancelar» del placeholder (T6): cualquiera puede cancelar cualquier trabajo (la persona manda). */
export function cancelAssetJob(jobId: string): boolean {
  if (!ASSET_JOB_ID_RE.test(jobId)) return false;
  return sendAssets({ type: "assets:cancel", jobId });
}

// ── Respuestas del servidor ───────────────────────────────────────────────────────────────────────────

/** El resultado llega por `doc:delta` antes que `assets:done`; aun así se espera a verlo (≤ 5 s). */
function selectWhenPresent(id: string, pending: PendingAsset): void {
  const select = () => {
    const s = useEditor.getState();
    if (s.docId !== pending.docId || s.pageId !== pending.pageId) return true;
    const found = s.doc && locate(s.doc, id);
    if (!found) return false;
    if (found.page.id === pending.pageId && shouldSelectResult(pending.selection, s.selection)) {
      s.setTool("select");
      s.setSelection([id]);
    }
    return true;
  };
  if (select()) return;
  let unsubscribe = () => {};
  const timer = setTimeout(() => unsubscribe(), ECHO_MS);
  unsubscribe = useEditor.subscribe((s, prev) => {
    if ((s.doc === prev.doc && s.docId === prev.docId && s.pageId === prev.pageId) || !select()) return;
    clearTimeout(timer);
    unsubscribe();
  });
}

function retryAction(kind: AssetJobKind): { label: string; run: () => void }[] {
  if (kind === "image") return [{ label: "Reintentar", run: () => openGenerateImage() }];
  if (kind === "icon") return [{ label: "Reintentar", run: () => openIconDialog() }];
  return [];
}

function onDone(msg: Record<string, unknown>): void {
  const ref = typeof msg.ref === "string" ? msg.ref : "";
  const p = state.pending.find((x) => x.ref === ref);
  if (!p) return;
  set({ pending: state.pending.filter((x) => x !== p) });
  const id = typeof msg.id === "string" && msg.id ? msg.id : null;
  if (msg.ok === true && id) {
    if (p.kind === "image" && state.image.prompt === p.prompt) setImageField({ prompt: "", replace: false });
    if (p.kind === "icon" && state.icon.prompt === p.prompt) setIconField({ prompt: "" });
    selectWhenPresent(id, p);
    announce(DONE_ANNOUNCE[p.kind]);
    const warnings = (Array.isArray(msg.warnings) ? msg.warnings : []).flatMap((w) => (typeof w === "string" && w.trim() ? [clean(w, 200)] : [])).slice(0, 4);
    if (warnings.length) pushToast({ message: warnings[0]!, tip: warnings.length > 1 ? warnings.join("\n") : undefined, tone: "info", actions: [], duration: 6000, group: ASSETS_TOAST_GROUP });
    return;
  }
  const code = codeOf(msg.code);
  if (code === "canceled") {
    announce(CANCELED_ANNOUNCE);
    return;
  }
  const message = failureText(p.kind, typeof msg.error === "string" ? clean(msg.error, 300) : null, code);
  pushToast({ message, tone: "info", actions: retryAction(p.kind), duration: 8000, group: ASSETS_TOAST_GROUP });
}

function onStockResults(msg: Record<string, unknown>): void {
  if (msg.ref !== stockRef) return;
  stockRef = null;
  const prev = state.stock;
  if (msg.ok !== true) {
    const code = codeOf(msg.code);
    const phase: StockPhase = code === "rate" ? "rate" : code === "notConfigured" ? "nokey" : "error";
    const reason = typeof msg.error === "string" && msg.error.trim() ? clean(msg.error, 300) : ASSET_MESSAGES[code ?? "provider"];
    set({ stock: { ...prev, phase, loadingMore: false, error: phase === "error" ? `${STOCK_ERROR_PREFIX}${reasonTail(reason)}` : null } });
    return;
  }
  const r = parseStockResults(msg);
  const results = prev.loadingMore ? [...prev.results, ...r.results.filter((x) => !prev.results.some((y) => y.photoId === x.photoId))] : r.results;
  set({ stock: { ...prev, phase: "done", loadingMore: false, error: null, results, page: r.page, pages: r.pages, total: r.total } });
}

export function handleAssetEvent(event: AssetEvent): void {
  switch (event.type) {
    case "assets:status": {
      if (event.ref !== statusRef) return;
      statusRef = null;
      const status = parseAssetStatus(event.status);
      set({ status, statusAt: now(), statusLoading: false });
      return;
    }
    case "assets:started": {
      const jobId = typeof event.jobId === "string" && ASSET_JOB_ID_RE.test(event.jobId) ? event.jobId : null;
      const p = state.pending.find((x) => x.ref === event.ref);
      if (!p || !jobId) return;
      set({ pending: state.pending.map((x) => (x === p ? { ...x, jobId } : x)), reveal: { jobId, seq: ++seq } });
      // El encargo del icono es un mensaje normal de la persona en esa conversación: se abre (sin cambiar de pestaña).
      if (p.kind === "icon" && typeof event.threadId === "string" && useEditor.getState().threads[event.threadId]) {
        useEditor.getState().setActiveThread(event.threadId);
      }
      return;
    }
    case "assets:done":
      onDone(event);
      return;
    case "assets:stockResults":
      onStockResults(event);
      return;
    case "assets:jobs":
      set({ jobs: parseAssetJobs(event.jobs) });
      return;
    case "assets:settings":
      // Guardar o borrar cambia qué proveedores hay: el estado se vuelve a pedir en el acto (sin esperar a la caché).
      if (handleSettingsReply(event)) ensureAssetStatus(true);
      return;
    case "assets:localStep":
      set({ localStep: event.step });
      return;
    case "assets:disconnected": {
      // Lo pedido sigue (o no) en el servidor, pero su `assets:done` ya no llegará a este socket.
      statusRef = null;
      settingsDisconnected();
      const lostStock = stockRef !== null;
      stockRef = null;
      set({
        pending: [],
        jobs: [],
        status: null,
        statusAt: 0,
        statusLoading: false,
        localStep: null,
        stock: lostStock ? { ...state.stock, phase: "error", loadingMore: false, error: `${STOCK_ERROR_PREFIX}${STOCK_LOST}` } : state.stock,
      });
      return;
    }
  }
}

const stopListening = onAssetsMessage(handleAssetEvent);
if (import.meta.hot) import.meta.hot.dispose(stopListening);

/** Solo para pruebas: vuelve al estado inicial. */
export function resetAssetsForTests(): void {
  resetAssetSettingsForTests();
  opener = null;
  statusRef = null;
  stockRef = null;
  state = initial();
  listeners.forEach((fn) => fn());
}
