// Ajustes de proveedores de imágenes (Ajustes › Proveedores de imágenes). Puro: el servidor valida y guarda; el
// editor solo ve el estado (configurado o no, y de dónde sale), nunca una clave. La URL local no es un secreto.

/** Campos que la persona puede guardar. Las claves son secretos; `localUrl` es una dirección de este equipo. */
export type AssetSettingsField = "openaiKey" | "unsplashKey" | "localUrl";
export const ASSET_SETTINGS_FIELDS: readonly AssetSettingsField[] = ["openaiKey", "unsplashKey", "localUrl"];

/** Valores guardados (solo en el servidor). */
export type AssetSettingsValues = Partial<Record<AssetSettingsField, string>>;

/**
 * Cambio pedido desde el editor. Campo ausente, vacío o con solo espacios = no se toca (un campo en blanco nunca
 * borra lo guardado); `null` = borrar; texto = sustituir.
 */
export type AssetSettingsPatch = Partial<Record<AssetSettingsField, string | null>>;

/** `settings` = guardado en Ajustes; `env` = variable del entorno del servidor (gana y no se edita aquí). */
export type AssetSettingSource = "settings" | "env" | null;

export interface AssetSettingsView {
  openai: { configured: boolean; source: AssetSettingSource };
  unsplash: { configured: boolean; source: AssetSettingSource };
  local: { url: string | null; source: AssetSettingSource; problem?: string };
}

export const OPENAI_KEY_RE = /^[\x21-\x7e]{20,300}$/;
export const UNSPLASH_KEY_RE = /^[\w-]{20,128}$/;
export const LOCAL_URL_MAX = 200;

/** Textos fijos: nunca repiten lo que escribió la persona. */
export const ASSET_SETTINGS_MESSAGES = {
  openaiKey: "La clave de OpenAI no tiene un formato válido.",
  unsplashKey: "La Access Key de Unsplash no tiene un formato válido.",
  localUrl: "La URL del generador local debe ser una dirección de este equipo, como http://127.0.0.1:1234.",
  localJavPort: "La URL del generador local apunta a un puerto de Jav Design; usa el de tu servidor de modelos, como http://127.0.0.1:1234.",
  invalid: "Los ajustes recibidos no son válidos.",
} as const;

const KEY_RE: Record<"openaiKey" | "unsplashKey", RegExp> = { openaiKey: OPENAI_KEY_RE, unsplashKey: UNSPLASH_KEY_RE };

export type ParsedSettingsPatch = { ok: true; patch: AssetSettingsPatch } | { ok: false; error: string; field?: AssetSettingsField };

/** Valida forma y formato de un parche campo a campo (la URL local la comprueba además el servidor). */
export function parseSettingsPatch(raw: unknown): ParsedSettingsPatch {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: ASSET_SETTINGS_MESSAGES.invalid };
  const patch: AssetSettingsPatch = {};
  for (const field of ASSET_SETTINGS_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(raw, field)) continue;
    const value = (raw as Record<string, unknown>)[field];
    if (value === undefined) continue;
    if (value === null) {
      patch[field] = null;
      continue;
    }
    if (typeof value !== "string") return { ok: false, error: ASSET_SETTINGS_MESSAGES[field], field };
    const v = value.trim();
    if (!v) continue;
    if (field === "localUrl") {
      if (v.length > LOCAL_URL_MAX) return { ok: false, error: ASSET_SETTINGS_MESSAGES.localUrl, field };
    } else if (!KEY_RE[field].test(v)) return { ok: false, error: ASSET_SETTINGS_MESSAGES[field], field };
    patch[field] = v;
  }
  return { ok: true, patch };
}

export function emptySettingsView(): AssetSettingsView {
  return { openai: { configured: false, source: null }, unsplash: { configured: false, source: null }, local: { url: null, source: null } };
}

function keyState(saved: string | undefined, env: string | undefined, re: RegExp): AssetSettingsView["openai"] {
  if (env) return { configured: re.test(env), source: "env" };
  if (saved) return { configured: re.test(saved), source: "settings" };
  return { configured: false, source: null };
}

/** Estado sin secretos: el entorno (si trae valor) tiene prioridad sobre lo guardado. */
export function settingsViewOf(saved: AssetSettingsValues, env: AssetSettingsValues): AssetSettingsView {
  const url = env.localUrl || saved.localUrl || null;
  return {
    openai: keyState(saved.openaiKey, env.openaiKey, OPENAI_KEY_RE),
    unsplash: keyState(saved.unsplashKey, env.unsplashKey, UNSPLASH_KEY_RE),
    local: { url, source: env.localUrl ? "env" : saved.localUrl ? "settings" : null },
  };
}
