import type { AgentProvider, AgentRole } from "../../../core/agents/chat.ts";
import { CAPABILITIES, defaultSettings, type AgentSettings } from "../../../core/agents/settings.ts";
import { DEFAULT_MULTI, normalizeMulti, type MultiPrefs } from "./launchModel.ts";
import { normalizeSettings } from "./modes.ts";

const PREFS_KEY = "jav.agent.prefs";
/** 2: la crítica automática y el juez de variantes pasan a ser opcionales (apagados); el rol ya no se recuerda. */
const PREFS_VERSION = 2;
export interface Prefs {
  provider: AgentProvider;
  role: AgentRole;
  review: number;
  withSelection: boolean;
  /** Ajustes recordados por proveedor (modelo, esfuerzo, plan, permisos, presupuesto). */
  settings: Record<AgentProvider, AgentSettings>;
  /** Nombres propios de los agentes tal como se escribieron (separados por comas); vacío = los del banco. */
  agentNames: string;
  /**
   * Lanzador de varios agentes (spec 021): modo, nº de agentes y tamaño de pantalla; de Variantes (spec 019), eje,
   * juez automático y qué hacer con las demás al elegir. Las partes y direcciones no se guardan.
   */
  multi: MultiPrefs;
  /** Modo Experimento: el agente recibe una dirección de arte arriesgada y distinta cada vez. Apagado de serie. */
  experiment: boolean;
  /** Avisos al terminar un encargo, en la app y del sistema (spec 022 · D3). Apagada, no avisa por ningún sitio. */
  notify: boolean;
  /** Adjuntar al enviar una captura de la selección (spec 022 · D6). Solo actúa con `withSelection`. */
  captureSelection: boolean;
}

const DEFAULT_PREFS: Prefs = {
  provider: "claude",
  role: "designer",
  review: 0,
  withSelection: true,
  agentNames: "",
  multi: { ...DEFAULT_MULTI },
  experiment: false,
  notify: true,
  captureSelection: true,
  settings: { claude: defaultSettings("claude"), codex: defaultSettings("codex"), api: defaultSettings("api") },
};

/** El modelo que venía de serie pasa una vez al vigente; otro elegido a mano se respeta. */
const upgraded = (settings: AgentSettings | undefined): AgentSettings | undefined =>
  settings?.model === "claude-opus-5-5" ? { ...settings, model: CAPABILITIES.claude.defaultModel } : settings;

export function loadPrefs(): Prefs {
  try {
    const { version, ...raw } = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs> & { model?: string; version?: number };
    // Antes la revisión venía encendida de serie: lo guardado entonces no es una elección, así que se apaga una vez.
    const fresh = version === PREFS_VERSION;
    const saved = fresh ? raw : { ...raw, review: DEFAULT_PREFS.review, multi: { ...(raw.multi ?? DEFAULT_MULTI), judge: DEFAULT_MULTI.judge } };
    const provider: AgentProvider = saved.provider === "codex" || saved.provider === "api" ? saved.provider : "claude";
    // Preferencias anteriores solo guardaban `model` del proveedor elegido.
    const legacy = (p: AgentProvider) => (p === provider ? saved.model : undefined);
    return {
      ...DEFAULT_PREFS,
      ...saved,
      provider,
      // «Solo revisar» vale para el mensaje en curso: una sesión nueva siempre empieza con el Diseñador.
      role: "designer",
      multi: normalizeMulti(saved.multi),
      experiment: saved.experiment === true,
      notify: typeof saved.notify === "boolean" ? saved.notify : DEFAULT_PREFS.notify,
      captureSelection: typeof saved.captureSelection === "boolean" ? saved.captureSelection : DEFAULT_PREFS.captureSelection,
      agentNames: typeof saved.agentNames === "string" ? saved.agentNames.slice(0, 2000) : "",
      settings: {
        claude: normalizeSettings("claude", fresh ? saved.settings?.claude : upgraded(saved.settings?.claude), legacy("claude")),
        codex: normalizeSettings("codex", saved.settings?.codex, legacy("codex")),
        api: normalizeSettings("api", saved.settings?.api),
      },
    };
  } catch {
    return { ...DEFAULT_PREFS, multi: { ...DEFAULT_MULTI } };
  }
}

export function savePrefs(prefs: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, role: "designer", version: PREFS_VERSION }));
  } catch {
    // Sin almacenamiento disponible.
  }
}

/* ───────────── Captura de la selección (spec 022 · D6) ───────────── */

export const CAPTURE_TEXT = {
  /** Distinta de «Adjuntar captura de la selección» (manual, una vez): esta se repite en cada envío. */
  option: "Captura automática al enviar",
  optionTip: "Adjunta una captura de la selección a cada mensaje",
  needsSelection: "Activa “Enviar la selección como contexto” para adjuntar su captura",
  chipTip: "Se adjuntará una captura de la selección",
  noRoom: "Sin hueco para la captura (máx. 6 imágenes)",
  failed: "No se pudo capturar la selección; se envió sin imagen",
} as const;

/** Opción del menú +: marcada según la preferencia; deshabilitada (con motivo) sin «Enviar la selección como contexto». */
export function captureOption(prefs: Pick<Prefs, "withSelection" | "captureSelection">): { checked: boolean; disabled: string | null } {
  return { checked: prefs.captureSelection, disabled: prefs.withSelection ? null : CAPTURE_TEXT.needsSelection };
}

/**
 * ¿Se adjunta la captura al enviar? Hace falta selección, las dos preferencias, hueco en la bandeja y que la
 * bandeja no tenga ya una captura (`source: "capture"`, o una `selection` de antes). `noRoom` = se habría
 * adjuntado pero no cabe (para el motivo del chip).
 */
export function selectionCapture(input: {
  prefs: Pick<Prefs, "withSelection" | "captureSelection">;
  selected: number;
  tray: readonly { source?: string }[];
  maxAttachments: number;
}): { capture: boolean; noRoom: boolean } {
  const wanted = input.selected > 0 && input.prefs.withSelection && input.prefs.captureSelection;
  if (!wanted || input.tray.some((a) => a.source === "capture" || a.source === "selection")) return { capture: false, noRoom: false };
  if (input.tray.length >= input.maxAttachments) return { capture: false, noRoom: true };
  return { capture: true, noRoom: false };
}
