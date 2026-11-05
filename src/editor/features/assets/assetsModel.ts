import { CAPABILITIES } from "../../../core/agents/settings.ts";
import type { AgentProvider, ChatThread, ProviderInfo } from "../../../core/agents/chat.ts";
import { ASSET_LIMITS, ASSET_SIZES, type AssetProviderId, type AssetProvidersStatus, type AssetSize, type VectorDetail } from "../../../core/assets/assets.ts";
import { libraryPageOf } from "../../../core/library/shared.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { OFFLINE_REASON, type AssetSlot, type StockState } from "../../state/assets.ts";

/**
 * Lógica pura de los diálogos y menús de assets (spec 034 · T5): motivos de desactivado (estado de proveedores ×
 * selección × trabajos vivos × conexión), notas, píxeles por formato y vista del diálogo de Unsplash. Los
 * componentes solo pintan lo que devuelve esto; T6 la usa también en el menú contextual.
 */

// ── Copy (§ Experiencia) ──────────────────────────────────────────────────────────────────────────────

export const ASSETS_DISABLED_REASON = "La generación de assets está desactivada (JAV_ASSETS=0)";
export const EMPTY_PROMPT_REASON = "Escribe una descripción";
export const NO_PROVIDER_REASON = "Configura un proveedor para generar imágenes";
export const SETTINGS_PATH = "Ajustes › Proveedores de imágenes";
export const IMAGE_BUSY_REASON = "Ya se está generando una imagen";
export const STOCK_BUSY_REASON = "Ya se está descargando una foto";
export const ICON_BUSY_REASON = "Ya se está dibujando un icono";
export const PROCESS_BUSY_REASON = "Ya se está procesando una imagen";
export const LOCAL_CONFIG_REASON = `Añade la URL de tu generador local en ${SETTINGS_PATH} (p. ej. http://127.0.0.1:1234)`;
export const OPENAI_CONFIG_REASON = `Añade tu clave de OpenAI en ${SETTINGS_PATH}`;
export const UNSPLASH_CONFIG_REASON = `Añade tu Access Key de Unsplash en ${SETTINGS_PATH}`;
export const localDownReason = (origin: string) => `El servidor local no responde en ${origin}`;

export const OPENAI_NOTE = "Tu descripción se envía a OpenAI y puede tener coste.";
export const localNote = (origin: string) => `Se genera en tu equipo con el servidor de modelos de ${origin}.`;
export const IMAGE_PROMPT_PLACEHOLDER = "Un escritorio de madera con una lámpara, luz de mañana, fotografía";

export const STOCK_INITIAL = "Busca una foto para insertarla en el lienzo.";
export const STOCK_SEARCHING = "Buscando…";
export const stockEmptyText = (query: string) => `No hay fotos para «${query}». Prueba con otras palabras.`;
export const STOCK_RATE = "Has llegado al límite de búsquedas de Unsplash por esta hora. Vuelve a intentarlo más tarde.";
export const STOCK_NO_KEY = `Para buscar fotos, añade la Access Key de tu app de unsplash.com/developers en ${SETTINGS_PATH}. Se aplica sin reiniciar Jav.`;
export const STOCK_HELP = "Jav guarda una copia de la foto en el documento y avisa a Unsplash de la descarga. Usa tu propia Access Key.";

export const ICON_PLACEHOLDER = "Cohete despegando";
export const ICON_WORKING_REASON = "El agente está trabajando; espera a que termine o abre otra conversación";
export const ICON_READ_ONLY_REASON = "Ese agente está en Solo lectura; cambia sus permisos a Editar";
export const NO_AGENT_REASON = "No hay ningún agente instalado (Claude Code o Codex)";

export const MODEL_REASON = "Instala el modelo con npm run models:bg y recarga";
export const TARGET_REASON = "Solo se procesan imágenes guardadas en Jav";
export const LIBRARY_REASON = "Esta imagen es de una librería: cámbiala en su documento";

export const DETAIL_TIPS: Record<VectorDetail, string | undefined> = {
  low: "Menos puntos, formas más simples",
  medium: undefined,
  high: "Más fiel a la imagen, más puntos",
};

// ── Menú «Insertar imagen» ────────────────────────────────────────────────────────────────────────────

export type InsertOption = "image" | "stock" | "icon";

/**
 * `blocked`: la opción no hace nada (`aria-disabled` + motivo). `hint`: se puede abrir, pero el diálogo dirá
 * que falta algo (sin proveedor se abre en el estado vacío que explica cómo configurarlo).
 */
export interface OptionState {
  blocked: string | null;
  hint: string | null;
}

export interface InsertInput {
  status: AssetProvidersStatus | null;
  connected: boolean;
  busy: ReadonlySet<AssetSlot>;
  agentsInstalled: boolean;
}

export function insertMenuOptions(i: InsertInput): Record<InsertOption, OptionState> {
  const blocked = !i.connected ? OFFLINE_REASON : i.status && !i.status.enabled ? ASSETS_DISABLED_REASON : null;
  const s = i.status;
  const hint = {
    image: i.busy.has("image") ? IMAGE_BUSY_REASON : s && !hasImageProvider(s) ? NO_PROVIDER_REASON : null,
    stock: i.busy.has("stock") ? STOCK_BUSY_REASON : s && !s.unsplash.available ? UNSPLASH_CONFIG_REASON : null,
    icon: i.busy.has("icon") ? ICON_BUSY_REASON : !i.agentsInstalled ? NO_AGENT_REASON : null,
  };
  return {
    image: { blocked, hint: blocked ? null : hint.image },
    stock: { blocked, hint: blocked ? null : hint.stock },
    icon: { blocked, hint: blocked ? null : hint.icon },
  };
}

// ── Generar imagen ────────────────────────────────────────────────────────────────────────────────────

export function hasImageProvider(status: AssetProvidersStatus | null): boolean {
  return !!status?.enabled && (status.local.available || status.openai.available);
}

/** Motivo de un proveedor no disponible (para `aria-disabled` + `data-tip` del segmentado), o null. */
export function providerReason(status: AssetProvidersStatus | null, id: AssetProviderId): string | null {
  if (!status) return null;
  if (!status.enabled) return ASSETS_DISABLED_REASON;
  const p = status[id];
  if (p.available) return null;
  if (id === "openai") return OPENAI_CONFIG_REASON;
  // Configurado pero sin respuesta: el servidor nos da su origen. Mal configurado: su motivo. Sin variable: cómo.
  if (p.origin) return localDownReason(p.origin);
  return p.reason?.trim() || LOCAL_CONFIG_REASON;
}

/** «1216 × 832 px» (el `data-tip` de cada formato con el proveedor elegido). */
export function sizeTip(size: AssetSize, provider: AssetProviderId | null): string {
  const [w, h] = ASSET_SIZES[size][provider ?? "local"];
  return `${w} × ${h} px`;
}

export function imageNote(provider: AssetProviderId | null, status: AssetProvidersStatus | null): string | null {
  if (provider === "openai") return OPENAI_NOTE;
  if (provider === "local") return localNote(status?.local.origin ?? "tu equipo");
  return null;
}

/** Contador «812/1000»: solo desde el 90 % del tope (con 1000, desde 900). */
export function promptCounter(length: number, max: number = ASSET_LIMITS.promptChars): string | null {
  return length >= Math.floor(max * 0.9) ? `${length}/${max}` : null;
}

export interface GenerateInput {
  prompt: string;
  /** El efectivo (`effectiveProvider`). */
  provider: AssetProviderId | null;
  status: AssetProvidersStatus | null;
  busy: ReadonlySet<AssetSlot>;
  connected: boolean;
}

/** Motivo de «Generar» no disponible, o null. */
export function generateBlocker(i: GenerateInput): string | null {
  if (!i.connected) return OFFLINE_REASON;
  if (i.status && !i.status.enabled) return ASSETS_DISABLED_REASON;
  if (!i.prompt.trim()) return EMPTY_PROMPT_REASON;
  if (!i.provider) return NO_PROVIDER_REASON;
  if (i.busy.has("image")) return IMAGE_BUSY_REASON;
  return null;
}

/** Cuerpo del diálogo: cargando el estado, vacío de configuración (sin ningún proveedor) o formulario. */
export function imageDialogView(status: AssetProvidersStatus | null, loading: boolean): "loading" | "empty" | "form" {
  if (!status) return loading ? "loading" : "form";
  return hasImageProvider(status) ? "form" : "empty";
}

// ── Unsplash ──────────────────────────────────────────────────────────────────────────────────────────

export type StockView = "nokey" | "initial" | "loading" | "empty" | "results" | "error" | "rate";

export function stockView(stock: StockState, status: AssetProvidersStatus | null): StockView {
  if ((status && !status.unsplash.available) || stock.phase === "nokey") return "nokey";
  switch (stock.phase) {
    case "idle":
      return "initial";
    case "loading":
      return stock.loadingMore ? "results" : "loading";
    case "done":
      return stock.results.length ? "results" : "empty";
    case "error":
      return stock.results.length ? "results" : "error";
    case "rate":
      return "rate";
  }
}

export const hasMoreStock = (stock: StockState) => stock.phase === "done" && stock.page < stock.pages;

/** Nombre accesible de una foto: «Insertar foto de {nombre}: {descripción}» (sin descripción, sin los dos puntos). */
export function stockPhotoLabel(photographer: string, description: string): string {
  return description ? `Insertar foto de ${photographer}: ${description}` : `Insertar foto de ${photographer}`;
}

// ── Generar icono ─────────────────────────────────────────────────────────────────────────────────────

export type IconAgent =
  | { mode: "thread"; threadId: string; provider: AgentProvider; name: string; model: string; blocked: string | null }
  | { mode: "new"; provider: AgentProvider; label: string; blocked: null }
  | { mode: "none"; blocked: string };

function modelLabelOf(provider: AgentProvider, model: string | undefined, providers: readonly ProviderInfo[]): string {
  const caps = CAPABILITIES[provider];
  const id = model ?? caps.defaultModel;
  return (
    caps.models.find((m) => m.id === id)?.label ??
    providers.find((p) => p.id === provider)?.models.find((m) => m.id === id)?.label ??
    caps.models.find((m) => m.id === caps.defaultModel)?.label ??
    id
  );
}

/**
 * A quién se encarga el icono (D7): la conversación abierta si puede editar (no es de un grupo ni un juez); si
 * no, una nueva con los ajustes por defecto del proveedor preferido (o el primero instalado).
 */
export function iconAgent(i: {
  threads: Record<string, ChatThread>;
  activeThread: string | null;
  providers: readonly ProviderInfo[];
  preferred: AgentProvider;
}): IconAgent {
  const t = i.activeThread ? i.threads[i.activeThread] : undefined;
  if (t && !t.group && !t.judge) {
    const name = t.agentName?.trim() || i.providers.find((p) => p.id === t.provider)?.agentName || (t.provider === "codex" ? "Codex" : "Claude");
    const model = modelLabelOf(t.provider, t.settings?.model ?? t.model, i.providers);
    const blocked = t.status === "running" ? ICON_WORKING_REASON : t.settings?.permissions.level === "read" ? ICON_READ_ONLY_REASON : null;
    return { mode: "thread", threadId: t.id, provider: t.provider, name, model, blocked };
  }
  const installed = i.providers.filter((p) => p.available);
  const p = installed.find((x) => x.id === i.preferred) ?? installed[0];
  if (!p) return { mode: "none", blocked: NO_AGENT_REASON };
  return { mode: "new", provider: p.id, label: `${p.agentName} · ${modelLabelOf(p.id, undefined, i.providers)}`, blocked: null };
}

export function iconNote(agent: IconAgent): string | null {
  if (agent.mode === "thread") return `Lo dibuja ${agent.name} (${agent.model}) en esta conversación y llega como vectores editables.`;
  if (agent.mode === "new") return `Lo dibujará un agente nuevo (${agent.label}) y llega como vectores editables.`;
  return null;
}

export function iconBlocker(i: { prompt: string; agent: IconAgent; busy: ReadonlySet<AssetSlot>; connected: boolean; status: AssetProvidersStatus | null }): string | null {
  if (!i.connected) return OFFLINE_REASON;
  if (i.status && !i.status.enabled) return ASSETS_DISABLED_REASON;
  if (!i.prompt.trim()) return EMPTY_PROMPT_REASON;
  if (i.agent.blocked) return i.agent.blocked;
  if (i.busy.has("icon")) return ICON_BUSY_REASON;
  return null;
}

// ── Quitar fondo y vectorizar (menú contextual de T6 y popover) ───────────────────────────────────────

const RASTER_DATA = /^data:image\/(?:png|jpeg|gif|webp)[;,]/i;

/** Solo imágenes guardadas en Jav (D15): `attachment:` o `data:` raster. Remotas y SVG, no. */
export function isProcessableSrc(src: string | undefined): boolean {
  return typeof src === "string" && (src.startsWith("attachment:") || RASTER_DATA.test(src));
}

export interface ProcessInput {
  doc: JavDocument | null;
  nodeId: string;
  status: AssetProvidersStatus | null;
  busy: ReadonlySet<AssetSlot>;
  connected: boolean;
}

/** Motivos de «Quitar fondo» y «Vectorizar…» no disponibles para una imagen, o null en cada uno. */
export function processReasons(i: ProcessInput): { removeBackground: string | null; vectorize: string | null } {
  const common = ((): string | null => {
    if (!i.connected) return OFFLINE_REASON;
    if (i.status && !i.status.enabled) return ASSETS_DISABLED_REASON;
    const node = i.doc ? locate(i.doc, i.nodeId)?.node : undefined;
    if (!node || node.type !== "image") return TARGET_REASON;
    if (i.doc && libraryPageOf(i.doc, i.nodeId)) return LIBRARY_REASON;
    if (!isProcessableSrc(node.src)) return TARGET_REASON;
    if (i.busy.has("process")) return PROCESS_BUSY_REASON;
    return null;
  })();
  const model = i.status && !i.status.backgroundModel.available ? MODEL_REASON : null;
  return { removeBackground: common ?? model, vectorize: common };
}

export function vectorizeBlocker(i: ProcessInput): string | null {
  return processReasons(i).vectorize;
}

/** Colores del vectorizado: entero 2…16 (lo escrito fuera de rango se ajusta al límite). */
export function clampColors(v: number | string | null): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number.parseFloat(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(16, Math.max(2, Math.round(n)));
}
