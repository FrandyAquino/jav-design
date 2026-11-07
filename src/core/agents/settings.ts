/**
 * Ajustes de los agentes del chat: modelo, esfuerzo, planificación, permisos y presupuesto.
 * El servidor los valida y los convierte en flags y herramientas reales: un permiso que no está
 * concedido es una herramienta que el agente no recibe (no una instrucción en el prompt).
 */
import type { AgentProvider, AgentRole } from "./chat.ts";
import { API_PROFILE_ID } from "./apiProfiles.ts";

export type PermissionLevel = "read" | "design" | "documents";

export interface AgentPermissions {
  /** read: solo mirar · design: editar el documento activo · documents: además crear y abrir documentos. */
  level: PermissionLevel;
  /** Exportar a disco (siempre dentro de ~/.jav-design/exports). */
  export: boolean;
  /** Usar imágenes y variables con URL remota (abre un canal de salida de datos: desactivado por defecto). */
  remoteImages: boolean;
  /**
   * Spec 034 · D12: generar imágenes y buscar fotos con los proveedores del servidor (su texto sale hacia ellos).
   * Ausente = false; `parseSettings` solo lo escribe cuando es true (hilos y ajustes antiguos no cambian).
   */
  assets?: boolean;
}

export interface AgentSettings {
  model: string;
  /** null = el esfuerzo por defecto del modelo. */
  effort: string | null;
  /** Primero un plan de solo lectura que apruebas; luego se ejecuta. */
  plan: boolean;
  permissions: AgentPermissions;
  /** Gasto máximo por turno en USD (solo Claude). null = sin límite. */
  budgetUsd: number | null;
}

export interface ModelOption {
  id: string;
  label: string;
  hint: string;
  /**
   * Ventana de contexto en tokens, solo si se conoce de una fuente fiable (spec 022 · D1): es el respaldo
   * cuando el stream no la trae. Claude la manda en `result.modelUsage[…].contextWindow`, así que sus modelos
   * no la llevan. Codex: `model_context_window` que registra el propio CLI en sus sesiones.
   */
  contextTokens?: number;
}

export interface ProviderCapabilities {
  models: ModelOption[];
  defaultModel: string;
  efforts: { id: string; label: string }[];
  supportsBudget: boolean;
}

export const CAPABILITIES: Record<AgentProvider, ProviderCapabilities> = {
  claude: {
    models: [
      { id: "claude-fable-5-1", label: "Fable 5.1", hint: "El más capaz, más lento y caro" },
      { id: "claude-opus-5-5", label: "Opus 5.5", hint: "Máxima calidad para diseño" },
      { id: "claude-sonnet-5-5", label: "Sonnet 5.5", hint: "Equilibrado" },
      { id: "claude-haiku-5-5", label: "Haiku 5.5", hint: "Rápido y económico" },
    ],
    defaultModel: "claude-sonnet-5-5",
    efforts: [
      { id: "low", label: "Bajo" },
      { id: "medium", label: "Medio" },
      { id: "high", label: "Alto" },
      { id: "xhigh", label: "Muy alto" },
      { id: "max", label: "Máximo" },
    ],
    supportsBudget: true,
  },
  codex: {
    models: [
      { id: "", label: "Codex por defecto", hint: "Tu modelo de Codex" },
      { id: "gpt-6-astra", label: "GPT-6 Astra", hint: "Razonamiento profundo", contextTokens: 258_400 },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", hint: "Equilibrado", contextTokens: 475_000 },
      { id: "gpt-6-luna", label: "GPT-6 Luna", hint: "Rápido y económico", contextTokens: 258_400 },
    ],
    defaultModel: "",
    efforts: [
      { id: "low", label: "Bajo" },
      { id: "medium", label: "Medio" },
      { id: "high", label: "Alto" },
      { id: "xhigh", label: "Muy alto" },
    ],
    supportsBudget: false,
  },
  // Sprint 7 · R3: los modelos son perfiles del servidor (`p-…`; "" = el primero utilizable). Sin esfuerzo ni
  // presupuesto: cada API los expresa distinto y no se inventa una equivalencia.
  api: {
    models: [{ id: "", label: "Proveedor por API", hint: "El primero configurado" }],
    defaultModel: "",
    efforts: [],
    supportsBudget: false,
  },
};

/** Alias antiguos (conversaciones guardadas antes del catálogo). */
const LEGACY_MODELS: Record<string, string> = { sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5", haiku: "claude-haiku-5-5" };

/** Ventana de contexto del catálogo (`contextTokens`) o `undefined` si no se conoce. */
export function modelContextTokens(provider: AgentProvider, model: string | undefined): number | undefined {
  const id = model !== undefined && Object.hasOwn(LEGACY_MODELS, model) ? LEGACY_MODELS[model]! : model;
  return CAPABILITIES[provider]?.models.find((m) => m.id === id)?.contextTokens;
}

export const DEFAULT_PERMISSIONS: AgentPermissions = { level: "design", export: false, remoteImages: false };

export function defaultSettings(provider: AgentProvider): AgentSettings {
  return { model: CAPABILITIES[provider].defaultModel, effort: null, plan: false, permissions: { ...DEFAULT_PERMISSIONS }, budgetUsd: null };
}

/** Valida y normaliza lo que llega del editor; lanza un error en español si algo no es válido. */
export function parseSettings(provider: AgentProvider, raw: unknown, legacyModel?: string): AgentSettings {
  const caps = CAPABILITIES[provider];
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<AgentSettings> & { permissions?: Partial<AgentPermissions> };
  const base = defaultSettings(provider);

  const wanted = typeof input.model === "string" ? input.model : (legacyModel ?? base.model);
  const model = Object.hasOwn(LEGACY_MODELS, wanted) ? LEGACY_MODELS[wanted]! : wanted;
  const known = provider === "api" ? model === "" || API_PROFILE_ID.test(String(model)) : caps.models.some((m) => m.id === model);
  if (!known) throw new Error(`modelo desconocido "${String(model).slice(0, 40)}"`);

  const effort = input.effort ?? null;
  if (effort !== null && !caps.efforts.some((e) => e.id === effort)) throw new Error(`esfuerzo no válido para ${provider}: "${String(effort).slice(0, 20)}"`);

  const p: Partial<AgentPermissions> = input.permissions ?? {};
  const level = p.level ?? base.permissions.level;
  if (!["read", "design", "documents"].includes(level)) throw new Error(`nivel de permisos desconocido "${String(level).slice(0, 20)}"`);

  let budgetUsd: number | null = null;
  if (input.budgetUsd !== undefined && input.budgetUsd !== null) {
    const n = Number(input.budgetUsd);
    if (!Number.isFinite(n) || n < 0.05 || n > 100) throw new Error("el presupuesto por turno debe estar entre 0,05 y 100 USD");
    budgetUsd = caps.supportsBudget ? Math.round(n * 100) / 100 : null;
  }

  return {
    model,
    effort,
    plan: input.plan === true,
    permissions: { level, export: p.export === true, remoteImages: p.remoteImages === true, ...(p.assets === true ? { assets: true } : {}) },
    budgetUsd,
  };
}

// ── Herramientas por permiso ──────────────────────────────────────────

export const READ_TOOLS = [
  "jav_get_state",
  "jav_get_guidelines",
  "jav_get_nodes",
  "jav_search_nodes",
  "jav_get_variables",
  "jav_screenshot",
  "jav_list_documents",
  "jav_list_kits",
  "jav_list_fonts",
  "jav_list_styles",
  "jav_get_style",
  // Spec 032 · D11/S10: solo nombres, ids, recuentos y estado de vínculos (nada que no den ya
  // `jav_list_documents` + `jav_get_state`). También para el Crítico y los turnos de plan.
  "jav_list_libraries",
  // Spec 033 · D12: solo nombres de iconos del catálogo (no lee ni escribe nada del usuario).
  "jav_list_icons",
];
// `jav_import_svg` (spec 023 · D5) escribe: es un `insert` por el mismo `batch`, nunca va en READ_TOOLS.
// `jav_library` y `jav_copy_nodes` (spec 032 · D11) escriben en el documento: diseño, nunca en READ_TOOLS.
const DESIGN_TOOLS = [
  "jav_batch_design",
  "jav_set_variables",
  "jav_find_space",
  "jav_import_kit",
  "jav_apply_style",
  "jav_import_svg",
  "jav_undo",
  // Sprint 7 · R7: mismo permiso que deshacer (y fuera de grupos, como él).
  "jav_redo",
  "jav_library",
  "jav_copy_nodes",
  // Spec 034 · D12: sin red (el editor procesa en local) y escriben por `batch`; también en grupo, con zona.
  "jav_remove_background",
  "jav_vectorize",
];
// Sprint 7 · R7: `jav_import_document` crea un documento nuevo (y lo abre): mismo nivel que crear y abrir.
const DOCUMENT_TOOLS = ["jav_create_document", "jav_open_document", "jav_import_document"];
// `jav_export_image` (spec 027 · D6) y `jav_export_presentation` (spec 029) escriben a disco aunque sea dentro del
// sandbox: van aquí, nunca en READ_TOOLS.
const EXPORT_TOOLS = ["jav_export_html", "jav_export_react", "jav_export_image", "jav_export_presentation"];

/**
 * Herramientas para que un agente externo lance subagentes (spec 021 · D9). Solo existen en el MCP sin
 * `JAV_ALLOWED_TOOLS`: `toolsFor` no las concede nunca, así un agente lanzado por Jav no puede lanzar más
 * ni elegir variantes (`jav_pick_variant`, spec 019 · V9).
 */
export const SPAWN_TOOLS = ["jav_spawn_agents", "jav_agents_status", "jav_stop_agents", "jav_pick_variant"] as const;

/**
 * Importar una web (spec 025 · D9). Como `SPAWN_TOOLS`: solo en el MCP sin `JAV_ALLOWED_TOOLS` y `toolsFor` no la
 * concede nunca (ningún rol, nivel, plan, `remoteImages` ni grupo): sería una salida a Internet para procesos que
 * leen contenido hostil y pueden leer el disco (la URL misma es un canal de exfiltración). El RPC rechaza además
 * `chat: true` y las firmas de hilos del chat.
 */
export const WEB_TOOLS = ["jav_import_web"] as const;

/**
 * Generar imágenes y fotos de stock (spec 034 · D12, S1, S14): salen a la red con destinos fijos (proveedor local,
 * OpenAI, Unsplash). Solo con `permissions.assets`, nivel distinto de `read`, nunca al Crítico ni en plan ni en
 * grupo (también en `GROUP_DENIED`). El RPC lo repite con `assetsAllowedOf`.
 */
export const ASSET_NET_TOOLS = ["jav_generate_image", "jav_stock_photo"] as const;

/**
 * Lo que un agente en paralelo no recibe (spec 021 · D5), porque afecta a lo que es de todos:
 * - `jav_undo` / `jav_redo`: el historial es compartido (desharía o reharía el trabajo de otro agente o de la persona).
 * - `jav_import_kit`: añade componentes y variables globales de golpe.
 * - `jav_create_document` / `jav_open_document` / `jav_import_document`: cambian el documento activo de todos.
 * - `jav_apply_style` (spec 018): escribe un juego entero de variables `style.*` compartidas y, con
 *   `overwrite`, pisa las existentes; en paralelo solo se pueden añadir variables nuevas (D4). Las nuevas
 *   que necesite las crea con `jav_set_variables`. Leer estilos (`jav_list_styles`/`jav_get_style`) sí puede.
 * - `jav_library` (spec 032 · S10): vincular, actualizar o quitar una librería sustituye una página oculta
 *   entera y variables poseídas, fuera de cualquier zona (el RPC lo rechaza también con zona). Sí recibe
 *   `jav_copy_nodes`, que va por `batch` (zona y «variables solo nuevas»).
 */
// Spec 034 · D12: las de red (`ASSET_NET_TOOLS`) tampoco; segunda capa además de `toolsFor`.
const GROUP_DENIED = new Set([
  "jav_undo",
  "jav_redo",
  "jav_import_kit",
  "jav_create_document",
  "jav_open_document",
  "jav_import_document",
  "jav_apply_style",
  "jav_library",
  ...ASSET_NET_TOOLS,
]);

/**
 * Herramientas que recibe un turno. El Crítico y los turnos de plan solo leen, sean cuales sean los permisos.
 * `grouped` (agente en paralelo) solo quita herramientas, nunca añade.
 */
export function toolsFor(permissions: AgentPermissions, role: AgentRole, planning: boolean, grouped = false): string[] {
  if (role === "critic" || planning || permissions.level === "read") return [...READ_TOOLS];
  const tools = [...READ_TOOLS, ...DESIGN_TOOLS];
  if (permissions.level === "documents") tools.push(...DOCUMENT_TOOLS);
  if (permissions.export) tools.push(...EXPORT_TOOLS);
  if (permissions.assets === true && !grouped) tools.push(...ASSET_NET_TOOLS);
  return grouped ? tools.filter((t) => !GROUP_DENIED.has(t)) : tools;
}

/**
 * Ajustes efectivos de un agente en paralelo (D5): sin plan previo (no hay a quién pedir aprobación por
 * agente), `documents` baja a `design` (no puede cambiar de documento) y `read` es un error, porque un
 * agente que no puede escribir no puede construir su parte.
 */
export function groupSettings(settings: AgentSettings): AgentSettings {
  if (settings.permissions.level === "read") throw new Error("Con Solo lectura los agentes no pueden diseñar; elige Editar.");
  // Spec 034 · D12: un agente en paralelo nunca sale a la red (sin `assets`, que ausente es false).
  const { assets: _assets, ...permissions } = settings.permissions;
  return {
    ...settings,
    plan: false,
    permissions: { ...permissions, level: "design" },
  };
}
