/**
 * Ajustes de los agentes del chat: modelo, esfuerzo, planificación, permisos y presupuesto.
 * El servidor los valida y los convierte en flags y herramientas reales: un permiso que no está
 * concedido es una herramienta que el agente no recibe (no una instrucción en el prompt).
 */
import type { AgentProvider, AgentRole } from "./chat.ts";
import { API_PROFILE_ID } from "./apiProfiles.ts";
import { ASSET_NET_TOOLS, DESIGN_TOOLS, DOCUMENT_TOOLS, EXPORT_TOOLS, isGroupDenied, READ_TOOLS, TEAM_TOOLS } from "./tools.ts";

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
  /**
   * Quién hace de Crítico en la crítica automática: `same` = el mismo proveedor; `other` = la otra familia
   * (Claude ↔ Codex), porque un juez tiende a favorecer a su propia familia. Ausente = `other` si está instalada.
   */
  criticProvider?: CriticProviderPref;
  /**
   * Modo Experimento: el turno que diseña recibe una dirección de arte arriesgada elegida por el servidor. Ausente =
   * false; `parseSettings` solo lo escribe cuando es true. No cambia permisos ni herramientas.
   */
  experiment?: true;
  /** Destino y modelo de la API al preparar el encargo. No contiene claves. */
  apiTarget?: string;
}

export type CriticProviderPref = "same" | "other";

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
  /** false: el modelo no admite esfuerzo explícito; no se le aplica el esfuerzo por defecto de diseño. */
  supportsEffort?: false;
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
      { id: "claude-fable-5-2", label: "Fable 5.2", hint: "El más capaz, más lento y caro" },
      { id: "claude-opus-5-6", label: "Opus 5.6", hint: "Máxima calidad para diseño" },
      { id: "claude-sonnet-5-6", label: "Sonnet 5.6", hint: "Equilibrado" },
      { id: "claude-haiku-5-5", label: "Haiku 5.5", hint: "Rápido y económico", supportsEffort: false },
      { id: "claude-opus-5-5", label: "Opus 5.5", hint: "Versión anterior" },
      { id: "claude-sonnet-5-5", label: "Sonnet 5.5", hint: "Versión anterior" },
      { id: "claude-fable-5-1", label: "Fable 5.1", hint: "Versión anterior" },
    ],
    defaultModel: "claude-opus-5-6",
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
      { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", hint: "Razonamiento profundo", contextTokens: 258_400 },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", hint: "Equilibrado", contextTokens: 475_000 },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", hint: "Buen ojo para lo visual", contextTokens: 475_000 },
      { id: "gpt-6-luna", label: "GPT-6 Luna", hint: "Rápido y económico", contextTokens: 258_400 },
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", hint: "Versión anterior", contextTokens: 258_400 },
      { id: "gpt-6-astra", label: "GPT-6 Astra", hint: "Versión anterior", contextTokens: 258_400 },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", hint: "Versión anterior", contextTokens: 475_000 },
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
const LEGACY_MODELS: Record<string, string> = { sonnet: "claude-sonnet-5-6", opus: "claude-opus-5-6", haiku: "claude-haiku-5-5" };

/** Ventana de contexto del catálogo (`contextTokens`) o `undefined` si no se conoce. */
export function modelContextTokens(provider: AgentProvider, model: string | undefined): number | undefined {
  const id = model !== undefined && Object.hasOwn(LEGACY_MODELS, model) ? LEGACY_MODELS[model]! : model;
  return CAPABILITIES[provider]?.models.find((m) => m.id === id)?.contextTokens;
}

const DEFAULT_PERMISSIONS: AgentPermissions = { level: "design", export: false, remoteImages: false };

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

  const critic = input.criticProvider;
  if (provider === "api" && input.apiTarget !== undefined &&
      (typeof input.apiTarget !== "string" || !/^[a-f0-9]{64}$/.test(input.apiTarget))) throw new Error("Identificador de destino API inválido.");
  if (critic !== undefined && critic !== null && critic !== "same" && critic !== "other") throw new Error(`crítico desconocido "${String(critic).slice(0, 20)}"`);

  return {
    model,
    effort,
    plan: input.plan === true,
    permissions: { level, export: p.export === true, remoteImages: p.remoteImages === true, ...(p.assets === true ? { assets: true } : {}) },
    budgetUsd,
    ...(provider === "api" && input.apiTarget ? { apiTarget: input.apiTarget } : {}),
    ...(input.experiment === true ? { experiment: true as const } : {}),
    ...(critic === "same" || critic === "other" ? { criticProvider: critic } : {}),
  };
}

/** La otra familia de un proveedor de CLI (el de API no tiene pareja). */
export function otherFamily(provider: AgentProvider): AgentProvider | null {
  return provider === "claude" ? "codex" : provider === "codex" ? "claude" : null;
}

/**
 * Proveedor del turno del Crítico en la crítica automática. `other` (o sin elegir) usa la otra familia solo si está
 * instalada; si no, el mismo proveedor del diseñador.
 */
export function criticProviderFor(provider: AgentProvider, settings: Pick<AgentSettings, "criticProvider">, installed: (p: AgentProvider) => boolean): AgentProvider {
  if (settings.criticProvider === "same") return provider;
  const other = otherFamily(provider);
  return other && installed(other) ? other : provider;
}

/**
 * Ajustes del Crítico de la otra familia: su modelo y esfuerzo por defecto, los permisos del encargo (el Crítico solo
 * recibe `READ_TOOLS` igualmente) y el presupuesto solo si el proveedor lo admite. Sin plan.
 */
export function crossCriticSettings(critic: AgentProvider, designer: AgentSettings): AgentSettings {
  const base = defaultSettings(critic);
  return {
    ...base,
    permissions: { ...designer.permissions },
    budgetUsd: CAPABILITIES[critic].supportsBudget ? designer.budgetUsd : null,
  };
}

/**
 * Esfuerzo de los turnos que diseñan cuando la persona no eligió uno (null = por defecto). Opus piensa mucho más que los
 * demás al mismo nivel: medido con el mismo encargo, en `medium` tarda más de un minuto en empezar a dibujar y en `low`
 * medio, con una calidad parecida.
 */
export const DESIGN_DEFAULT_EFFORT: Partial<Record<AgentProvider, string>> = { claude: "medium", codex: "medium" };

/**
 * Esfuerzo efectivo de un turno: el elegido por la persona; si no eligió, uno contenido en los turnos de diseño, también
 * en paralelo (el de fábrica del modelo es más alto y tarda el doble en empezar a dibujar). Crítico, plan y modelos sin
 * esfuerzo: el del modelo (null).
 */
export function effectiveEffort(provider: AgentProvider, settings: AgentSettings, role: AgentRole, planning = false): string | null {
  const model = Object.hasOwn(LEGACY_MODELS, settings.model) ? LEGACY_MODELS[settings.model]! : settings.model;
  if (CAPABILITIES[provider].models.find((m) => m.id === model)?.supportsEffort === false) return null;
  if (settings.effort) return settings.effort;
  if (role === "critic" || planning) return null;
  const effort = provider === "claude" && /opus|fable/.test(settings.model) ? "low" : DESIGN_DEFAULT_EFFORT[provider];
  return effort && CAPABILITIES[provider].efforts.some((e) => e.id === effort) ? effort : null;
}

/**
 * Ajustes del coordinador: reparte, no diseña, y hasta que responde no dibuja nadie. Esfuerzo bajo si la persona no
 * eligió uno y nunca por encima de medio.
 */
export function leadSettings(settings: AgentSettings): AgentSettings {
  return { ...settings, effort: settings.effort && settings.effort !== "low" ? "medium" : "low" };
}

// ── Herramientas por permiso (catálogo en tools.ts) ──────────────────

/**
 * Herramientas que recibe un turno. El Crítico y los turnos de plan solo leen, sean cuales sean los permisos.
 * `grouped` (agente en paralelo) solo quita herramientas, nunca añade. `team` (participante de un equipo coordinado,
 * lo decide el servidor) añade solo el canal del equipo, que es de lectura.
 */
export function toolsFor(permissions: AgentPermissions, role: AgentRole, planning: boolean, grouped = false, team = false): string[] {
  const read = team ? [...READ_TOOLS, ...TEAM_TOOLS] : [...READ_TOOLS];
  if (role === "critic" || planning || permissions.level === "read") return read;
  const tools: string[] = [...read, ...DESIGN_TOOLS];
  if (permissions.level === "documents") tools.push(...DOCUMENT_TOOLS);
  if (permissions.export) tools.push(...EXPORT_TOOLS);
  if (permissions.assets === true && !grouped) tools.push(...ASSET_NET_TOOLS);
  return grouped ? tools.filter((t) => !isGroupDenied(t)) : tools;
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
