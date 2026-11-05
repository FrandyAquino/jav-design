import type { AssetSettingsField, AssetSettingsView } from "../../../core/assets/settings.ts";
import { OFFLINE_REASON } from "../../state/assets.ts";

/**
 * Lógica pura de Ajustes › Proveedores de imágenes: estado de cada fila (sin secretos), si se puede editar o
 * borrar, y motivos de «Guardar»/«Borrar» no disponibles. El componente solo pinta lo que devuelve esto.
 */

export const SETTINGS_TITLE = "Proveedores de imágenes";
export const SETTINGS_MENU_LABEL = "Proveedores de imágenes…";
export const SETTINGS_INTRO =
  "Tus claves se guardan solo en este equipo, en la carpeta privada de Jav. No van a los documentos ni a los agentes, y el editor no vuelve a mostrarlas. Puedes dejarlas vacías: los iconos, quitar fondo y vectorizar no las necesitan.";
export const EMPTY_DRAFT_REASON = "Escribe un valor para guardarlo";
export const SAVING_REASON = "Guardando…";
export const NOT_LOADED_REASON = "Cargando los ajustes…";

export interface SettingRow {
  field: AssetSettingsField;
  label: string;
  /** Clave (campo de contraseña) o la URL local (texto normal). */
  secret: boolean;
  status: string;
  tone: "ok" | "off" | "warn";
  /** false si viene del entorno del servidor o aún no hay estado. */
  editable: boolean;
  canClear: boolean;
  placeholder: string;
  /** Explicación bajo el campo. */
  note: string | null;
}

const ENV_NAME: Record<AssetSettingsField, string> = {
  openaiKey: "JAV_OPENAI_API_KEY",
  unsplashKey: "UNSPLASH_ACCESS_KEY",
  localUrl: "JAV_IMAGE_LOCAL_URL",
};

const BASE: Record<AssetSettingsField, { label: string; secret: boolean; placeholder: string; note: string }> = {
  openaiKey: {
    label: "Clave de API de OpenAI",
    secret: true,
    placeholder: "sk-…",
    note: "Para «Generar imagen» con OpenAI. Cada imagen se cobra en tu cuenta de OpenAI.",
  },
  unsplashKey: {
    label: "Access Key de Unsplash",
    secret: true,
    placeholder: "Access Key de tu app",
    note: "Para «Fotos de Unsplash». Créala gratis en unsplash.com/developers.",
  },
  localUrl: {
    label: "URL del generador local",
    secret: false,
    placeholder: "http://127.0.0.1:1234",
    note: "Una dirección de este equipo con una API compatible con WebUI (por ejemplo sd-server). No es una clave.",
  },
};

function row(field: AssetSettingsField, view: AssetSettingsView | null): SettingRow {
  const base = { field, ...BASE[field] };
  if (!view) return { ...base, status: "", tone: "off", editable: false, canClear: false };
  const fromEnv = (field === "localUrl" ? view.local.source : field === "openaiKey" ? view.openai.source : view.unsplash.source) === "env";
  const envNote = `Definida con ${ENV_NAME[field]} en el entorno del servidor, que tiene prioridad. Quítala de allí para gestionarla aquí.`;
  if (field === "localUrl") {
    const l = view.local;
    if (l.problem) return { ...base, status: l.problem, tone: "warn", editable: !fromEnv, canClear: l.source === "settings", note: fromEnv ? envNote : base.note };
    if (!l.url) return { ...base, status: "Sin configurar", tone: "off", editable: true, canClear: false };
    if (fromEnv) return { ...base, status: "Definida en el entorno del servidor", tone: "ok", editable: false, canClear: false, note: envNote };
    return { ...base, status: `Configurada · ${l.url}`, tone: "ok", editable: true, canClear: true, placeholder: "Escribe otra URL para sustituirla" };
  }
  const k = field === "openaiKey" ? view.openai : view.unsplash;
  if (fromEnv) {
    return k.configured
      ? { ...base, status: "Definida en el entorno del servidor", tone: "ok", editable: false, canClear: false, note: envNote }
      : { ...base, status: "La variable del servidor no tiene un formato válido", tone: "warn", editable: false, canClear: false, note: envNote };
  }
  if (!k.configured) return { ...base, status: "Sin configurar", tone: "off", editable: true, canClear: false };
  return { ...base, status: "Configurada", tone: "ok", editable: true, canClear: true, placeholder: "Escribe otra clave para sustituirla" };
}

export function settingRows(view: AssetSettingsView | null): Record<AssetSettingsField, SettingRow> {
  return { openaiKey: row("openaiKey", view), unsplashKey: row("unsplashKey", view), localUrl: row("localUrl", view) };
}

interface Ctx {
  connected: boolean;
  saving: AssetSettingsField | null;
}

export function saveBlocker(r: SettingRow, draft: string, c: Ctx): string | null {
  if (!c.connected) return OFFLINE_REASON;
  if (!r.editable) return r.status ? r.note : NOT_LOADED_REASON;
  if (c.saving) return SAVING_REASON;
  if (!draft.trim()) return EMPTY_DRAFT_REASON;
  return null;
}

export function clearBlocker(r: SettingRow, c: Ctx): string | null {
  if (!c.connected) return OFFLINE_REASON;
  if (!r.canClear) return null;
  if (c.saving) return SAVING_REASON;
  return null;
}
