/**
 * Modos de permisos del compositor del chat (Solo lectura / Editar / Acceso completo) y normalización
 * de los ajustes guardados. Puro (sin React ni store) para poder probarlo con `npm test`.
 *
 * El protocolo con el servidor no cambia: cada modo es una combinación fija de `AgentPermissions`.
 * Las imágenes remotas no se ofrecen en el compositor: siempre salen desactivadas desde aquí.
 */
import { defaultSettings, parseSettings, type AgentPermissions, type AgentSettings } from "../../../core/agents/settings.ts";
import type { AgentProvider, AgentRole } from "../../../core/agents/chat.ts";

export type PermissionMode = "read" | "edit" | "full";

export const MODE_PERMISSIONS: Record<PermissionMode, AgentPermissions> = {
  read: { level: "read", export: false, remoteImages: false },
  edit: { level: "design", export: false, remoteImages: false },
  full: { level: "documents", export: true, remoteImages: false },
};

export const DEFAULT_MODE: PermissionMode = "edit";

/**
 * Modo de unos permisos. Los ajustes antiguos (spec 005) permitían combinaciones sueltas; se asignan
 * al modo más permisivo que NO concede más de lo guardado, para no ampliar permisos en silencio:
 *   read → Solo lectura · design (con o sin exportar) → Editar · documents sin exportar → Editar ·
 *   documents + exportar → Acceso completo.
 */
export function permissionMode(p: AgentPermissions): PermissionMode {
  if (p.level === "read") return "read";
  return p.level === "documents" && p.export ? "full" : "edit";
}

/**
 * Aplica un modo. Solo lectura apaga el plan (no hay cambios que aprobar) y el permiso «Imágenes con IA y fotos»
 * (spec 034 · D12); los otros modos lo conservan.
 */
export function withMode(settings: AgentSettings, mode: PermissionMode): AgentSettings {
  const assets = mode !== "read" && settings.permissions.assets === true;
  return {
    ...settings,
    plan: mode === "read" ? false : settings.plan,
    permissions: { ...MODE_PERMISSIONS[mode], ...(assets ? { assets: true } : {}) },
  };
}

/** ¿Se puede activar «Imágenes con IA y fotos»? En Solo lectura, no (D12). */
export const canUseAssets = (settings: AgentSettings) => settings.permissions.level !== "read";

/** Alterna «Imágenes con IA y fotos» (sin efecto en Solo lectura). Apagado = ausente, como lo guarda el núcleo. */
export function toggleAssets(settings: AgentSettings): AgentSettings {
  if (!canUseAssets(settings)) return settings;
  const { assets, ...rest } = settings.permissions;
  return { ...settings, permissions: assets === true ? rest : { ...rest, assets: true } };
}

export const canPlan = (settings: AgentSettings) => settings.permissions.level !== "read";

/** ¿Admite el plan este rol con estos ajustes? Ni el Crítico ni Solo lectura cambian nada que aprobar. */
export const planAllowed = (settings: AgentSettings, role: AgentRole) => role !== "critic" && canPlan(settings);

/**
 * Ajustes que salen hacia el servidor en `sendToAgent`. El plan guardado se conserva en las preferencias
 * (para cuando vuelvas a Editar o a un diseñador), pero solo se envía si el rol y el modo lo admiten.
 * Las imágenes remotas nunca salen activadas desde el compositor; «Imágenes con IA y fotos» (`assets`) sale tal cual.
 */
export function settingsToSend(settings: AgentSettings, role: AgentRole, experiment = false): AgentSettings {
  const { experiment: _saved, ...rest } = settings;
  return {
    ...rest,
    ...(experiment && role !== "critic" && settings.permissions.level !== "read" ? { experiment: true as const } : {}),
    plan: settings.plan && planAllowed(settings, role),
    permissions: { ...settings.permissions, remoteImages: false },
  };
}

/** Alterna el modo plan (sin efecto en Solo lectura). */
export const togglePlan = (settings: AgentSettings): AgentSettings => (canPlan(settings) ? { ...settings, plan: !settings.plan } : settings);

/**
 * Ajustes guardados (localStorage) normalizados: validados por el núcleo y encajados en uno de los tres
 * modos (ver `permissionMode`). Si no son válidos, los de por defecto.
 */
export function normalizeSettings(provider: AgentProvider, raw: unknown, legacyModel?: string): AgentSettings {
  let settings: AgentSettings;
  try {
    settings = parseSettings(provider, raw, legacyModel);
  } catch {
    settings = defaultSettings(provider);
  }
  return withMode(settings, permissionMode(settings.permissions));
}
