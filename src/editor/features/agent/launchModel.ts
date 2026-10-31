/**
 * Borrador del lanzador de varios agentes (spec 017 · «Lanzar varios agentes»). Puro (sin React ni store):
 * `MultiLaunch` pinta el borrador y llama a estas funciones; `Composer` decide con `launchBlocker` si se puede
 * lanzar y envía `toLaunchSpec(...)` por `agent:launch`. El servidor vuelve a validar todo (`parseLaunchSpec`).
 *
 * Las funciones que cambian el borrador devuelven uno nuevo (inmutables, aptas para `useState`).
 */
import type { AgentProvider, ChatThread } from "../../../core/agents/chat.ts";
import {
  MAX_GROUP_AGENTS,
  MAX_RUNNING_GROUP_AGENTS,
  PART_MAX,
  SCREEN_PRESETS,
  cleanPart,
  modelShortLabel,
  pickColorSlots,
  type GroupMode,
  type LaunchAttachment,
  type LaunchSpec,
  type LaunchTarget,
  type ScreenPreset,
} from "../../../core/agents/group.ts";
import { CAPABILITIES, type AgentPermissions, type AgentSettings } from "../../../core/agents/settings.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { layerName } from "../../lib/doc.ts";
import { trimName } from "../../lib/deletion.ts";
import { MODE_LABEL, runningGroupColors } from "./groupModel.ts";

export const MIN_AGENTS = 1;
export { MAX_GROUP_AGENTS, PART_MAX };

/** Lo que se recuerda entre sesiones (`Prefs.multi`); las partes no. */
export interface MultiPrefs {
  mode: GroupMode;
  count: number;
  preset: ScreenPreset;
}

export const DEFAULT_MULTI: MultiPrefs = { mode: "split", count: 3, preset: "desktop" };

/** Un agente del lanzador: su modelo (y esfuerzo) y, en Repartir, su parte (sin limpiar: es lo que se escribe). */
export interface LaunchRow {
  provider: AgentProvider;
  model: string;
  /** null = el esfuerzo por defecto del modelo. */
  effort: string | null;
  part: string;
}

/**
 * Dónde van los contenedores. `null` = lo de por defecto: «Secciones dentro de «X»» si se ofrece (Repartir con
 * un frame con auto layout vertical seleccionado), si no pantallas nuevas con `preset`. Elegir secciones
 * explícitamente se mantiene mientras se ofrezcan; si deja de ofrecerse, vuelve a pantallas.
 */
export type TargetChoice = "sections" | "screens" | null;

export interface LaunchDraft {
  mode: GroupMode;
  rows: LaunchRow[];
  preset: ScreenPreset;
  where: TargetChoice;
}

/** Modelo del catálogo (los dos proveedores en orden: Claude y luego Codex). */
export interface CatalogModel {
  provider: AgentProvider;
  model: string;
}

/** Catálogo para elegir modelos nuevos: solo de los proveedores instalados (si no hay ninguno, todos). */
export function modelCatalog(available: Partial<Record<AgentProvider, boolean>>): CatalogModel[] {
  const providers = (["claude", "codex"] as const).filter((p) => available[p]);
  return (providers.length ? providers : (["claude", "codex"] as const)).flatMap((provider) =>
    CAPABILITIES[provider].models.map((m) => ({ provider, model: m.id })),
  );
}

const sameModel = (a: CatalogModel, b: CatalogModel) => a.provider === b.provider && a.model === b.model;

/** Esfuerzo que conserva una fila al cambiar de modelo: solo si el proveedor lo admite. */
function keepEffort(provider: AgentProvider, effort: string | null | undefined): string | null {
  return effort && CAPABILITIES[provider].efforts.some((e) => e.id === effort) ? effort : null;
}

const clampCount = (n: number) => (Number.isFinite(n) ? Math.max(MIN_AGENTS, Math.min(MAX_GROUP_AGENTS, Math.round(n))) : DEFAULT_MULTI.count);

/**
 * Siguiente modelo de Lado a lado: el siguiente del catálogo (tras el de la última fila) que no esté ya en la
 * lista; si están todos, se repite el de la última fila.
 */
export function nextCompareModel(rows: readonly Pick<LaunchRow, "provider" | "model">[], catalog: readonly CatalogModel[]): CatalogModel {
  const last = rows.at(-1);
  if (!catalog.length) return last ? { provider: last.provider, model: last.model } : { provider: "claude", model: CAPABILITIES.claude.defaultModel };
  const start = last ? catalog.findIndex((c) => sameModel(c, last)) + 1 : 0;
  for (let k = 0; k < catalog.length; k++) {
    const c = catalog[(start + k) % catalog.length]!;
    if (!rows.some((r) => sameModel(r, c))) return { ...c };
  }
  return { provider: last!.provider, model: last!.model };
}

function newRow(draft: Pick<LaunchDraft, "mode" | "rows">, base: LaunchRow, catalog: readonly CatalogModel[]): LaunchRow {
  if (draft.mode === "compare") {
    const next = nextCompareModel(draft.rows, catalog);
    const effort = next.provider === base.provider ? base.effort : null;
    return { provider: next.provider, model: next.model, effort: keepEffort(next.provider, effort), part: "" };
  }
  // Repartir: el mismo modelo que la última fila (normalmente todos usan el mismo).
  const last = draft.rows.at(-1) ?? base;
  return { provider: last.provider, model: last.model, effort: last.effort, part: "" };
}

/**
 * Borrador inicial con lo recordado (`multi`) y el modelo del compositor (`base`). En Lado a lado cada fila
 * nueva toma un modelo distinto del catálogo.
 */
export function initialDraft(
  multi: MultiPrefs,
  base: { provider: AgentProvider; settings: Pick<AgentSettings, "model" | "effort"> },
  catalog: readonly CatalogModel[],
): LaunchDraft {
  const first: LaunchRow = { provider: base.provider, model: base.settings.model, effort: keepEffort(base.provider, base.settings.effort), part: "" };
  let draft: LaunchDraft = { mode: multi.mode, rows: [first], preset: multi.preset, where: null };
  draft = setCount(draft, multi.count, catalog);
  return draft;
}

/**
 * Cambia el modo. Las partes se conservan (vuelven al regresar a Repartir). Al pasar a Lado a lado con todas
 * las filas en el mismo modelo, las demás toman modelos distintos: comparar un modelo consigo mismo no
 * suele ser lo que se busca. Las secciones solo existen en Repartir: en Lado a lado `where` vuelve a pantallas.
 */
export function setMode(draft: LaunchDraft, mode: GroupMode, catalog: readonly CatalogModel[]): LaunchDraft {
  if (draft.mode === mode) return draft;
  let rows = draft.rows;
  if (mode === "compare" && rows.length > 1 && rows.every((r) => sameModel(r, rows[0]!))) {
    rows = [rows[0]!];
    for (const r of draft.rows.slice(1)) {
      const next = nextCompareModel(rows, catalog);
      rows = [...rows, { ...r, provider: next.provider, model: next.model, effort: keepEffort(next.provider, next.provider === r.provider ? r.effort : null) }];
    }
  }
  return { ...draft, mode, rows, where: mode === "compare" ? null : draft.where };
}

/** Nº de agentes (1…6). Subir añade filas al final; bajar quita las últimas. */
export function setCount(draft: LaunchDraft, count: number, catalog: readonly CatalogModel[]): LaunchDraft {
  const n = clampCount(count);
  if (n === draft.rows.length) return draft;
  if (n < draft.rows.length) return { ...draft, rows: draft.rows.slice(0, n) };
  const base = draft.rows[0]!;
  let next: LaunchDraft = draft;
  while (next.rows.length < n) next = { ...next, rows: [...next.rows, newRow(next, base, catalog)] };
  return next;
}

/** ¿Se puede subir / bajar el contador? Con el motivo para `data-tip` si no. */
export const countUpBlocker = (draft: LaunchDraft): string | null => (draft.rows.length >= MAX_GROUP_AGENTS ? `Máximo ${MAX_GROUP_AGENTS} agentes` : null);
export const countDownBlocker = (draft: LaunchDraft): string | null => (draft.rows.length <= MIN_AGENTS ? "Mínimo 1 agente" : null);

/** Escribe la parte de una fila (recortada a `PART_MAX`; se limpia del todo al lanzar). */
export function setPart(draft: LaunchDraft, index: number, part: string): LaunchDraft {
  if (!draft.rows[index]) return draft;
  const rows = draft.rows.map((r, i) => (i === index ? { ...r, part: Array.from(part).slice(0, PART_MAX).join("") } : r));
  return { ...draft, rows };
}

/** Cambia el modelo (y el esfuerzo) de una fila. El esfuerzo que el proveedor no admite pasa a null. */
export function setRowModel(draft: LaunchDraft, index: number, provider: AgentProvider, model: string, effort?: string | null): LaunchDraft {
  const row = draft.rows[index];
  if (!row || !CAPABILITIES[provider].models.some((m) => m.id === model)) return draft;
  const nextEffort = keepEffort(provider, effort === undefined ? (provider === row.provider ? row.effort : null) : effort);
  const rows = draft.rows.map((r, i) => (i === index ? { ...r, provider, model, effort: nextEffort } : r));
  return { ...draft, rows };
}

// ── Destino («Dónde») ────────────────────────────────────────────────

export type TargetValue = "sections" | ScreenPreset;

export interface TargetOption {
  /** Valor del `SelectInput`. */
  value: TargetValue;
  label: string;
  target: LaunchTarget;
}

const PRESET_ORDER: ScreenPreset[] = ["desktop", "tablet", "mobile"];

/** «Pantallas nuevas · Escritorio 1440». */
export const screenLabel = (preset: ScreenPreset) => `Pantallas nuevas · ${SCREEN_PRESETS[preset].label} ${SCREEN_PRESETS[preset].width}`;

/**
 * Opciones de «Dónde». En Repartir, con exactamente un frame con auto layout vertical seleccionado, primero
 * «Secciones dentro de «Landing»». Usa `locate` (no `findResolved`): dentro de una instancia no se insertan hijos.
 */
export function targetOptions(doc: JavDocument | null, selection: readonly string[], mode: GroupMode): TargetOption[] {
  const screens = PRESET_ORDER.map((preset): TargetOption => ({ value: preset, label: screenLabel(preset), target: { kind: "screens", preset } }));
  if (mode !== "split" || !doc || selection.length !== 1) return screens;
  const node = locate(doc, selection[0]!)?.node;
  if (!node || node.type !== "frame" || node.layout !== "vertical") return screens;
  return [{ value: "sections", label: `Secciones dentro de «${trimName(layerName(node))}»`, target: { kind: "sections", parentId: node.id } }, ...screens];
}

/** Opción elegida ahora (ver `TargetChoice`). */
export function selectedTarget(draft: LaunchDraft, options: readonly TargetOption[]): TargetOption {
  const sections = options.find((o) => o.value === "sections");
  if (sections && draft.where !== "screens") return sections;
  return options.find((o) => o.value === draft.preset) ?? options.find((o) => o.value !== "sections")!;
}

/** Elige en «Dónde». Una pantalla también pasa a ser el tamaño recordado. */
export function setTarget(draft: LaunchDraft, value: TargetValue): LaunchDraft {
  if (value === "sections") return { ...draft, where: "sections" };
  return { ...draft, preset: value, where: "screens" };
}

// ── Textos ───────────────────────────────────────────────────────────

export const MODE_OPTIONS: { value: GroupMode; label: string }[] = [
  { value: "split", label: MODE_LABEL.split },
  { value: "compare", label: MODE_LABEL.compare },
];

export const modeHelp = (mode: GroupMode) =>
  mode === "split" ? "Cada agente diseña una parte en su propio frame." : "Todos hacen el mismo encargo, cada uno en su frame, para comparar.";

export const taskPlaceholder = (mode: GroupMode) =>
  mode === "split" ? "Describe el encargo completo; cada agente hará su parte…" : "Describe lo que quieres comparar…";

// Cortos: el campo es estrecho a 320 px de panel y «Parte 3: p. ej. Preguntas frecuentes» se cortaba.
const PART_EXAMPLES = ["Cabecera", "Precios", "FAQ", "Reseñas", "Contacto", "Pie"];

/** Placeholder del campo «Parte»: «Parte 1: p. ej. Cabecera». */
export const partPlaceholder = (index: number) => `Parte ${index + 1}: p. ej. ${PART_EXAMPLES[index] ?? PART_EXAMPLES[0]}`;
/** `aria-label` del campo «Parte». */
export const partAriaLabel = (index: number) => `Parte del agente ${index + 1}`;
/** Etiqueta de la fila en Lado a lado. */
export const agentRowLabel = (index: number) => `Agente ${index + 1}`;

const agents = (n: number) => `${n} ${n === 1 ? "agente" : "agentes"}`;
/** Píldora de la fila de controles: «3 agentes». */
export const multiPillLabel = (n: number) => agents(n);
/** `aria-label` y `data-tip` del botón: «Lanzar 3 agentes». */
export const launchLabel = (n: number) => `Lanzar ${agents(n)}`;

/** Nota bajo el lanzador si el rol guardado es Crítico. */
export const roleNote = (role: string): string | null => (role === "critic" ? "Los agentes en paralelo trabajan como Diseñador." : null);

/** Etiqueta del modelo de una fila (píldora compacta). */
export const rowModelLabel = (row: Pick<LaunchRow, "provider" | "model">) => modelShortLabel(row.provider, row.model);

/** Colores que recibirá cada fila (los primeros libres respecto a los grupos que trabajan, como el servidor). */
export function rowColors(threads: Record<string, ChatThread> | readonly ChatThread[], n: number): number[] {
  return pickColorSlots(runningGroupColors(threads), n);
}

// ── ¿Se puede lanzar? ────────────────────────────────────────────────

export interface LaunchContext {
  connected: boolean;
  /** Hay imágenes subiendo. */
  uploading: boolean;
  /** Entre `agent:launch` y `agent:launched` / `agent:error`. */
  launching?: boolean;
  /** Texto del área (el encargo común). */
  task: string;
  /** Permisos de la píldora Permisos. */
  permissions: Pick<AgentPermissions, "level">;
  available: Partial<Record<AgentProvider, boolean>>;
  /** Hilos de grupo trabajando ahora (`runningGroupCount`). */
  runningGrouped: number;
}

/** Filas de Repartir sin parte (tras limpiarla); en Lado a lado nunca hay. Para `aria-invalid` tras un intento. */
export function missingParts(draft: LaunchDraft): number[] {
  if (draft.mode !== "split") return [];
  return draft.rows.flatMap((r, i) => (cleanPart(r.part) ? [] : [i]));
}

/**
 * Motivo por el que no se puede lanzar (para el `data-tip` del botón deshabilitado) o null. Orden de
 * «Experiencia» 5: conexión, imágenes, encargo, partes, permisos, proveedores, tope.
 */
export function launchBlocker(draft: LaunchDraft, ctx: LaunchContext): string | null {
  if (!ctx.connected) return "Sin conexión con el servidor";
  if (ctx.launching) return "Lanzando…";
  if (ctx.uploading) return "Esperando a que suban las imágenes";
  if (!ctx.task.trim()) return "Escribe el encargo";
  if (missingParts(draft).length) return "Escribe la parte de cada agente";
  if (ctx.permissions.level === "read") return "Con Solo lectura los agentes no pueden diseñar; elige Editar";
  if (draft.rows.some((r) => r.provider === "codex") && !ctx.available.codex) return "Codex no está instalado";
  if (draft.rows.some((r) => r.provider === "claude") && !ctx.available.claude) return "Claude Code no está instalado";
  const room = Math.max(0, MAX_RUNNING_GROUP_AGENTS - ctx.runningGrouped);
  if (draft.rows.length > room) {
    const n = ctx.runningGrouped;
    return room > 0
      ? `Ya hay ${n} ${n === 1 ? "agente trabajando" : "agentes trabajando"} en paralelo; puedes lanzar ${room} más`
      : `Ya hay ${n} agentes trabajando en paralelo; detén alguno para lanzar más`;
  }
  return null;
}

// ── Lo que se envía ──────────────────────────────────────────────────

export interface ToLaunchSpecInput {
  task: string;
  /** Permisos de la píldora Permisos (las imágenes remotas nunca salen activadas). */
  permissions: AgentPermissions;
  /** Ajustes recordados por proveedor: de aquí sale el presupuesto de cada fila. */
  settings: Record<AgentProvider, Pick<AgentSettings, "budgetUsd">>;
  options: readonly TargetOption[];
  review?: number;
  withSelection?: boolean;
  attachments?: LaunchAttachment[];
  agentNames?: string;
}

/**
 * `LaunchSpec` para `agent:launch`. Sin rol: el grupo siempre lanza Diseñadores (aunque el rol guardado sea
 * Crítico) y sin plan. Partes limpias con `cleanPart` (solo en Repartir); encargo sin espacios sobrantes.
 */
export function toLaunchSpec(draft: LaunchDraft, input: ToLaunchSpecInput): LaunchSpec {
  const permissions: AgentPermissions = { level: input.permissions.level, export: input.permissions.export, remoteImages: false };
  const spec: LaunchSpec = {
    mode: draft.mode,
    task: input.task.trim(),
    target: selectedTarget(draft, input.options).target,
    agents: draft.rows.map((r) => {
      const settings: AgentSettings = {
        model: r.model,
        effort: r.effort,
        plan: false,
        permissions: { ...permissions },
        budgetUsd: CAPABILITIES[r.provider].supportsBudget ? (input.settings[r.provider]?.budgetUsd ?? null) : null,
      };
      return draft.mode === "split" ? { provider: r.provider, settings, part: cleanPart(r.part) } : { provider: r.provider, settings };
    }),
  };
  if (input.review !== undefined) spec.review = input.review;
  if (input.withSelection !== undefined) spec.withSelection = input.withSelection;
  if (input.attachments?.length) spec.attachments = input.attachments;
  if (input.agentNames) spec.agentNames = input.agentNames;
  return spec;
}

/** Lo que se recuerda del borrador (`Prefs.multi`). */
export const multiPrefsOf = (draft: LaunchDraft): MultiPrefs => ({ mode: draft.mode, count: draft.rows.length, preset: draft.preset });

/** `multi` guardado normalizado: lo que no sea válido vuelve al valor por defecto. */
export function normalizeMulti(raw: unknown): MultiPrefs {
  const r = raw && typeof raw === "object" ? (raw as Partial<Record<keyof MultiPrefs, unknown>>) : {};
  return {
    mode: r.mode === "compare" ? "compare" : "split",
    count: typeof r.count === "number" ? clampCount(r.count) : DEFAULT_MULTI.count,
    preset: typeof r.preset === "string" && Object.hasOwn(SCREEN_PRESETS, r.preset) ? (r.preset as ScreenPreset) : DEFAULT_MULTI.preset,
  };
}
