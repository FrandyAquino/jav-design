/**
 * Borrador del lanzador de varios agentes (spec 021 · «Lanzar varios agentes»). Puro (sin React ni store):
 * El popover «Ejecución» (`ExecutionPopover`, spec 065) pinta el borrador y llama a estas funciones; `Composer` decide con `launchBlocker` si se puede
 * lanzar y envía `toLaunchSpec(...)` por `agent:launch`. El servidor vuelve a validar todo (`parseLaunchSpec`).
 *
 * Las funciones que cambian el borrador devuelven uno nuevo (inmutables, aptas para `useState`).
 */
import { isCliProvider, type AgentProvider, type ChatThread } from "../../../core/agents/chat.ts";
import {
  MAX_GROUP_AGENTS,
  MAX_RUNNING_GROUP_AGENTS,
  PART_MAX,
  SCREEN_PRESETS,
  cleanPart,
  pickColorSlots,
  type GroupMode,
  type LaunchAttachment,
  type LaunchSpec,
  type LaunchTarget,
  type ScreenPreset,
} from "../../../core/agents/group.ts";
import { CAPABILITIES, type AgentPermissions, type AgentSettings } from "../../../core/agents/settings.ts";
import { DIRECTION_MAX, layoutDirection, variantSourceProblem, type PickAction, type VariantAxis } from "../../../core/agents/variants.ts";
import { MIN_VARIANTS } from "../../../core/agents/group.ts";
import { STYLES, STYLE_IDS } from "../../../core/library/styles/index.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { layerName } from "../../lib/doc.ts";
import { trimName } from "../../lib/deletion.ts";
import { MODE_LABEL, runningGroupColors } from "./groupModel.ts";
import { hasManualDirections, hasManualParts, sequentialOf } from "./launchFlags.ts";
import { teamBlocker, type TeamContext } from "./teamLaunch.ts";

export const MIN_AGENTS = 1;
/** Variaciones de «Explorar variaciones» (spec 065 · D1): 1…5 (los agentes del grupo llegan a 6). */
export const MAX_EXPLORE = MAX_GROUP_AGENTS;
const MAX_TEAM = 5;
export { DIRECTION_MAX, MAX_GROUP_AGENTS, MIN_VARIANTS, PART_MAX };

/**
 * Lo que se recuerda entre sesiones (`Prefs.multi`); las partes y direcciones no. `axis`, `judge` y
 * `pickAction` son de Variantes (spec 019): eje, juez automático y qué hacer con las demás al elegir.
 */
export interface MultiPrefs {
  mode: GroupMode;
  count: number;
  preset: ScreenPreset;
  axis: VariantAxis;
  judge: boolean;
  pickAction: PickAction;
  /** «Una a una» (spec 065 · D5): null = por defecto según el nº de agentes (`sequentialOf`). */
  sequential: boolean | null;
  /** «Mejorar el frame seleccionado» (spec 065 · D7): equipo coordinado en vez de un grupo; solo con Repartir. */
  team: boolean;
}

export const DEFAULT_MULTI: MultiPrefs = { mode: "split", count: 3, preset: "desktop", axis: "layout", judge: false, pickAction: "archive", sequential: null, team: false };

/**
 * Un agente del lanzador: su modelo (y esfuerzo); en Repartir, su parte; en Variantes, su dirección (Layout) o
 * su estilo (Estilo). Parte y dirección van sin limpiar: es lo que se escribe.
 */
export interface LaunchRow {
  provider: AgentProvider;
  model: string;
  /** null = el esfuerzo por defecto del modelo. */
  effort: string | null;
  part: string;
  /** Variantes: dirección escrita (vacía = la de `LAYOUT_DIRECTIONS` de su fila o el nombre del estilo). */
  direction: string;
  /** Variantes con eje Estilo: id de `STYLE_IDS` ("" = sin elegir; `setAxis` lo rellena). */
  style: string;
}

/**
 * Dónde van los contenedores. `null` = lo de por defecto: «Secciones dentro de «X»» si se ofrece (Repartir con
 * un frame con auto layout vertical seleccionado), si no «Un solo diseño» con `preset` (Repartir) o pantallas nuevas. Elegir secciones
 * explícitamente se mantiene mientras se ofrezcan; si deja de ofrecerse, vuelve a pantallas.
 */
export type TargetChoice = "sections" | "design" | "screens" | null;

export interface LaunchDraft {
  mode: GroupMode;
  rows: LaunchRow[];
  preset: ScreenPreset;
  where: TargetChoice;
  /** Variantes: qué cambia (Layout / Estilo / Creativo). */
  axis: VariantAxis;
  /** Variantes: el Crítico puntúa al terminar todas. */
  judge: boolean;
  /** Estilo aplicado al documento (`style.id`): las filas de Estilo lo evitan (tiene que verse distinto). */
  appliedStyle: string | null;
  /** «Una a una» en Variantes (spec 065 · D5); null = por defecto según el nº de variaciones. */
  sequential: boolean | null;
  /**
   * «Mejorar el frame seleccionado» (spec 065 · D7): equipo coordinado (spec 062) en vez de un grupo. Solo con
   * `mode` "split"; no se recuerda entre sesiones.
   */
  team: boolean;
  /** Modo y nº de agentes a los que vuelve «Explorar variaciones: No» (null: Repartir con 1). */
  back: { mode: "split" | "compare"; count: number; team?: boolean } | null;
  /**
   * Lo preparó el texto del mensaje: se va si se borra la petición, y `auto` también si el texto deja de ser claro
   * (`accepted`: lo confirmó la persona). Al tocar el lanzador deja de serlo.
   */
  fromText?: "auto" | "accepted";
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

const clampCount = (n: number, min: number = MIN_AGENTS, max: number = MAX_GROUP_AGENTS) =>
  Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : Math.max(min, Math.min(max, DEFAULT_MULTI.count));

/** Mínimo de filas del modo (1 en todos desde la spec 065: se puede explorar una sola variación). */
export const minCount = (mode: GroupMode) => (mode === "variants" ? MIN_VARIANTS : MIN_AGENTS);
/** Máximo de filas del modo: 6 variaciones o agentes; 5 en un equipo coordinado. */
export const maxCount = (mode: GroupMode, team = false) => (mode === "variants" ? MAX_EXPLORE : team ? MAX_TEAM : MAX_GROUP_AGENTS);

/**
 * Siguiente estilo para una fila de Estilo: el primero del catálogo (en orden) que no sea el aplicado al
 * documento ni esté ya en otra fila; si no queda ninguno, el primero que no sea el aplicado.
 */
export function nextVariantStyle(rows: readonly Pick<LaunchRow, "style">[], applied: string | null): string {
  const used = new Set(rows.map((r) => r.style));
  return STYLE_IDS.find((id) => id !== applied && !used.has(id)) ?? STYLE_IDS.find((id) => id !== applied) ?? STYLE_IDS[0]!;
}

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

function newRow(draft: Pick<LaunchDraft, "mode" | "rows" | "axis" | "appliedStyle">, base: LaunchRow, catalog: readonly CatalogModel[]): LaunchRow {
  if (draft.mode === "compare") {
    const next = nextCompareModel(draft.rows, catalog);
    const effort = next.provider === base.provider ? base.effort : null;
    return { provider: next.provider, model: next.model, effort: keepEffort(next.provider, effort), part: "", direction: "", style: "" };
  }
  // Repartir y Variantes: el mismo modelo que la última fila (normalmente todos usan el mismo).
  const last = draft.rows.at(-1) ?? base;
  const row: LaunchRow = { provider: last.provider, model: last.model, effort: last.effort, part: "", direction: "", style: "" };
  // En Estilo, la fila nueva toma el siguiente estilo no usado.
  if (draft.mode === "variants" && draft.axis === "style") row.style = nextVariantStyle(draft.rows, draft.appliedStyle);
  return row;
}

/**
 * Borrador inicial con lo recordado (`multi`) y el modelo del compositor (`base`). En Lado a lado cada fila
 * nueva toma un modelo distinto del catálogo.
 */
export function initialDraft(
  multi: Pick<MultiPrefs, "mode" | "count" | "preset"> & Partial<MultiPrefs>,
  base: { provider: AgentProvider; settings: Pick<AgentSettings, "model" | "effort"> },
  catalog: readonly CatalogModel[],
  options: { appliedStyle?: string | null } = {},
): LaunchDraft {
  // Un grupo solo lo forman Claude y Codex: con un perfil por API elegido se parte del primer modelo instalado.
  const own = isCliProvider(base.provider) ? { provider: base.provider, model: base.settings.model } : nextCompareModel([], catalog);
  const first: LaunchRow = {
    provider: own.provider,
    model: own.model,
    effort: keepEffort(own.provider, base.settings.effort),
    part: "",
    direction: "",
    style: "",
  };
  const axis: VariantAxis = multi.axis === "style" || multi.axis === "creative" ? multi.axis : "layout";
  const appliedStyle = options.appliedStyle ?? null;
  let draft: LaunchDraft = { mode: multi.mode, rows: [first], preset: multi.preset, where: null, axis, judge: multi.judge === true, appliedStyle, sequential: multi.sequential ?? null, team: multi.team === true && multi.mode === "split", back: null };
  if (draft.mode === "variants" && axis === "style") draft = { ...draft, rows: [{ ...first, style: nextVariantStyle([], appliedStyle) }] };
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
  let next: LaunchDraft = { ...draft, mode, rows, where: mode === "compare" ? null : draft.where };
  if (mode === "variants") {
    // Variantes: como mucho 5 filas, y en Estilo cada una con un estilo distinto.
    if (next.axis === "style") next = fillStyles(next);
    next = setCount(next, next.rows.length, catalog);
  }
  return next;
}

/** Filas de Estilo sin estilo, con uno repetido o con el aplicado al documento: reciben el siguiente libre. */
function fillStyles(draft: LaunchDraft): LaunchDraft {
  const rows: LaunchRow[] = [];
  for (const r of draft.rows) {
    const ok = r.style && STYLE_IDS.includes(r.style) && r.style !== draft.appliedStyle && !rows.some((p) => p.style === r.style);
    rows.push(ok ? r : { ...r, style: nextVariantStyle(rows, draft.appliedStyle) });
  }
  return rows.every((r, i) => r === draft.rows[i]) ? draft : { ...draft, rows };
}

/** Nº de agentes (1…6; en Variantes, 1…5). Subir añade filas al final; bajar quita las últimas. */
export function setCount(draft: LaunchDraft, count: number, catalog: readonly CatalogModel[]): LaunchDraft {
  const n = clampCount(count, minCount(draft.mode), maxCount(draft.mode, draft.team));
  if (n === draft.rows.length) return draft;
  if (n < draft.rows.length) return { ...draft, rows: draft.rows.slice(0, n) };
  const base = draft.rows[0]!;
  let next: LaunchDraft = draft;
  while (next.rows.length < n) next = { ...next, rows: [...next.rows, newRow(next, base, catalog)] };
  return next;
}

/** ¿Se puede subir / bajar el contador? Con el motivo para `data-tip` si no. */
export const countUpBlocker = (draft: LaunchDraft): string | null => {
  const max = maxCount(draft.mode, draft.team);
  return draft.rows.length >= max ? `Máximo ${max} ${draft.mode === "variants" ? "variaciones" : "agentes"}` : null;
};
export const countDownBlocker = (draft: LaunchDraft): string | null => {
  if (draft.mode === "variants") return draft.rows.length <= MIN_VARIANTS ? `Mínimo ${MIN_VARIANTS} variación` : null;
  return draft.rows.length <= MIN_AGENTS ? "Mínimo 1 agente" : null;
};

/** Escribe la parte de una fila (recortada a `PART_MAX`; se limpia del todo al lanzar). */
export function setPart(draft: LaunchDraft, index: number, part: string): LaunchDraft {
  if (!draft.rows[index]) return draft;
  const rows = draft.rows.map((r, i) => (i === index ? { ...r, part: Array.from(part).slice(0, PART_MAX).join("") } : r));
  return { ...draft, rows };
}

// ── Variantes (spec 019) ─────────────────────────────────────────────

/** Qué cambia: Layout, Estilo o Creativo. Al pasar a Estilo, cada fila recibe un estilo distinto (`defaultStyles`). */
export function setAxis(draft: LaunchDraft, axis: VariantAxis): LaunchDraft {
  if (axis !== "layout" && axis !== "style" && axis !== "creative") return draft;
  const next = draft.axis === axis ? draft : { ...draft, axis };
  return axis === "style" ? fillStyles(next) : next;
}

/** Escribe la dirección de una fila (recortada a `DIRECTION_MAX`; se limpia del todo al pedir). */
export function setDirection(draft: LaunchDraft, index: number, direction: string): LaunchDraft {
  if (!draft.rows[index]) return draft;
  const rows = draft.rows.map((r, i) => (i === index ? { ...r, direction: Array.from(direction).slice(0, DIRECTION_MAX).join("") } : r));
  return { ...draft, rows };
}

/** Estilo de una fila (solo ids del catálogo). Dos filas pueden coincidir si la persona lo elige así. */
export function setRowStyle(draft: LaunchDraft, index: number, style: string): LaunchDraft {
  if (!draft.rows[index] || !STYLE_IDS.includes(style)) return draft;
  const rows = draft.rows.map((r, i) => (i === index ? { ...r, style } : r));
  return { ...draft, rows };
}

export const setJudge = (draft: LaunchDraft, judge: boolean): LaunchDraft => (draft.judge === judge ? draft : { ...draft, judge });
export const setSequential = (draft: LaunchDraft, sequential: boolean): LaunchDraft => (draft.sequential === sequential ? draft : { ...draft, sequential });

/** Estilo aplicado al documento (cambia si la persona aplica otro con el lanzador abierto). No toca las filas. */
export const setAppliedStyle = (draft: LaunchDraft, applied: string | null): LaunchDraft =>
  draft.appliedStyle === applied ? draft : { ...draft, appliedStyle: applied };

/** Origen de las variantes: el frame seleccionado, o por qué no sirve. */
export type VariantSource = { id: string; name: string } | { problem: string };

export const NO_SOURCE = "Selecciona un frame para pedir variantes";
const NOT_FRAME = "Las variantes salen de un frame: selecciona uno (o envuelve la selección en un frame con ⌘⌥G)";

/**
 * Origen desde la selección del momento: exactamente un nodo que sea un frame válido para `n` variantes
 * (`variantSourceProblem`, el mismo texto que el servidor). Un hijo de instancia («inst/hijo») no es un frame
 * propio: cae en «no es frame». `name` es el visible en la UI (recortado), no el que guarda el servidor.
 */
export function variantSource(doc: JavDocument | null, selection: readonly string[], n: number): VariantSource {
  if (!doc || selection.length !== 1) return { problem: NO_SOURCE };
  const id = selection[0]!;
  if (id.includes("/")) return { problem: NOT_FRAME };
  const problem = variantSourceProblem(doc, id, n);
  if (problem) return { problem };
  return { id, name: trimName(layerName(locate(doc, id)!.node)) };
}

export const sourceProblem = (source: VariantSource | null | undefined): string | null =>
  !source ? NO_SOURCE : "problem" in source ? source.problem : null;

export const AXIS_OPTIONS: { value: VariantAxis; label: string }[] = [
  { value: "layout", label: "Layout" },
  { value: "style", label: "Estilo" },
  { value: "creative", label: "Creativo" },
];

export const STYLE_OPTIONS: { value: string; label: string }[] = STYLES.map((s) => ({ value: s.id, label: s.name }));

export const directionPlaceholder = (index: number) => layoutDirection(index);
/** `aria-label` del campo «Dirección». */
export const directionAriaLabel = (index: number) => `Dirección de la variante ${index + 1}`;
export const styleAriaLabel = (index: number) => `Estilo de la variante ${index + 1}`;

export const JUDGE_LABEL = "Que el Crítico puntúe al terminar";
export const JUDGE_TIP = "Al terminar todas, el Crítico las compara y recomienda una";

/** Cambia el modelo (y el esfuerzo) de una fila. El esfuerzo que el proveedor no admite pasa a null. */
export function setRowModel(draft: LaunchDraft, index: number, provider: AgentProvider, model: string, effort?: string | null): LaunchDraft {
  const row = draft.rows[index];
  if (!row || !CAPABILITIES[provider].models.some((m) => m.id === model)) return draft;
  const nextEffort = keepEffort(provider, effort === undefined ? (provider === row.provider ? row.effort : null) : effort);
  const rows = draft.rows.map((r, i) => (i === index ? { ...r, provider, model, effort: nextEffort } : r));
  return { ...draft, rows };
}

export type TargetValue = "sections" | ScreenPreset | `design-${ScreenPreset}`;

export interface TargetOption {
  value: TargetValue;
  label: string;
  target: LaunchTarget;
}

const PRESET_ORDER: ScreenPreset[] = ["desktop", "tablet", "mobile"];
const DESIGN_VALUE = /^design-(desktop|tablet|mobile)$/;

export const designLabel = (preset: ScreenPreset) => `Un solo diseño · ${SCREEN_PRESETS[preset].label} ${SCREEN_PRESETS[preset].width}`;

export const screenLabel = (preset: ScreenPreset) => `Pantallas nuevas · ${SCREEN_PRESETS[preset].label} ${SCREEN_PRESETS[preset].width}`;

/**
 * Opciones de «Dónde». Repartir empieza por «Un solo diseño»: un frame nuevo en el que cada agente hace su parte. Con exactamente un frame con auto layout vertical seleccionado, antes va
 * «Secciones dentro de «Landing»». Usa `locate` (no `findResolved`): dentro de una instancia no se insertan hijos.
 */
export function targetOptions(doc: JavDocument | null, selection: readonly string[], mode: GroupMode): TargetOption[] {
  const screens = PRESET_ORDER.map((preset): TargetOption => ({ value: preset, label: screenLabel(preset), target: { kind: "screens", preset } }));
  if (mode !== "split") return screens;
  const all = [...PRESET_ORDER.map((preset): TargetOption => ({ value: `design-${preset}`, label: designLabel(preset), target: { kind: "design", preset } })), ...screens];
  if (!doc || selection.length !== 1) return all;
  const node = locate(doc, selection[0]!)?.node;
  if (!node || node.type !== "frame" || node.layout !== "vertical") return all;
  return [{ value: "sections", label: `Secciones dentro de «${trimName(layerName(node))}»`, target: { kind: "sections", parentId: node.id } }, ...all];
}

/** Opción elegida ahora (ver `TargetChoice`). */
export function selectedTarget(draft: LaunchDraft, options: readonly TargetOption[]): TargetOption {
  const sections = options.find((o) => o.value === "sections");
  if (sections && (draft.where === null || draft.where === "sections")) return sections;
  const design = draft.where !== "screens" && options.find((o) => o.value === `design-${draft.preset}`);
  if (design) return design;
  return options.find((o) => o.value === draft.preset) ?? options.find((o) => o.value !== "sections")!;
}

/** Elige en «Dónde». Una pantalla también pasa a ser el tamaño recordado. */
export function setTarget(draft: LaunchDraft, value: TargetValue): LaunchDraft {
  if (value === "sections") return { ...draft, where: "sections" };
  const design = DESIGN_VALUE.exec(value);
  if (design) return { ...draft, preset: design[1] as ScreenPreset, where: "design" };
  return { ...draft, preset: value as ScreenPreset, where: "screens" };
}

export const MODE_OPTIONS: { value: GroupMode; label: string }[] = [
  { value: "split", label: MODE_LABEL.split },
  { value: "compare", label: MODE_LABEL.compare },
  { value: "variants", label: MODE_LABEL.variants },
];

/**
 * Ayuda bajo la fila de modo. En Variantes depende del origen: con uno válido, «…una copia de «Hero»…»; sin
 * él, el motivo. Sin `source` (aún no calculado) habla de «la selección».
 */
export function modeHelp(mode: GroupMode, source?: VariantSource | null): string {
  if (mode === "split") return "Un coordinador divide el encargo y cada agente diseña su parte del mismo diseño.";
  if (mode === "compare") return "Todos hacen el mismo encargo, cada uno en su frame, para comparar.";
  if (source === undefined) return "Cada agente parte de una copia de la selección y explora otra dirección.";
  const problem = sourceProblem(source);
  return problem ?? `Cada agente parte de una copia de «${(source as { name: string }).name}» y explora otra dirección.`;
}

export const taskPlaceholder = (mode: GroupMode, team = false) =>
  team
    ? "Describe qué mejorar del frame; un coordinador reparte las tareas…"
    : mode === "split"
    ? "Describe el encargo completo; el coordinador lo reparte entre los agentes…"
    : mode === "compare"
      ? "Describe lo que quieres comparar…"
      : "Qué buscas en las variantes (opcional): p. ej. más clara en móvil…";

// Cortos: el campo es estrecho a 320 px de panel y «Parte 3: p. ej. Preguntas frecuentes» se cortaba.
const PART_EXAMPLES = ["Cabecera", "Precios", "FAQ", "Reseñas", "Contacto", "Pie"];

export const partPlaceholder = (index: number) => `Parte ${index + 1}: p. ej. ${PART_EXAMPLES[index] ?? PART_EXAMPLES[0]}`;
/** `aria-label` del campo «Parte». */
export const partAriaLabel = (index: number) => `Parte del agente ${index + 1}`;
export const agentRowLabel = (index: number) => `Agente ${index + 1}`;

const agents = (n: number) => `${n} ${n === 1 ? "agente" : "agentes"}`;
const variantsOf = (n: number) => `${n} ${n === 1 ? "variante" : "variantes"}`;
/** Sustantivo del contador y de la píldora: «agentes» o, en Variantes, «variantes». */
export const countNoun = (mode?: GroupMode) => (mode === "variants" ? "Variantes" : "Agentes");
/** Píldora de la fila de controles: «3 agentes» / «3 variantes». */
export const multiPillLabel = (n: number, mode?: GroupMode) => (mode === "variants" ? variantsOf(n) : agents(n));
/** `aria-label` y `data-tip` del botón: «Lanzar 3 agentes» / «Pedir 3 variantes». */
export const launchLabel = (n: number, mode?: GroupMode, team = false) =>
  mode === "variants" ? `Pedir ${variantsOf(n)}` : team ? `Iniciar equipo de ${n}` : `Lanzar ${agents(n)}`;

/** Nota bajo el lanzador si el rol guardado es Crítico. */
export const roleNote = (role: string): string | null => (role === "critic" ? "Los agentes en paralelo trabajan como Diseñador." : null);

/** Colores que recibirá cada fila (los primeros libres respecto a los grupos que trabajan, como el servidor). */
export function rowColors(threads: Record<string, ChatThread> | readonly ChatThread[], n: number): number[] {
  return pickColorSlots(runningGroupColors(threads), n);
}

export interface LaunchContext {
  connected: boolean;
  uploading: boolean;
  /** Entre `agent:launch` y `agent:launched` / `agent:error`. */
  launching?: boolean;
  /** Texto del área (el encargo común). */
  task: string;
  permissions: Pick<AgentPermissions, "level">;
  available: Partial<Record<AgentProvider, boolean>>;
  /** Hilos de grupo trabajando ahora (`runningGroupCount`). */
  runningGrouped: number;
  /** Solo Variantes: origen desde la selección (`variantSource`); sin él, «Selecciona un frame…». */
  source?: VariantSource | null;
  /** Solo con `draft.team`: destino, permisos e imágenes (`teamBlocker`). */
  team?: Omit<TeamContext, "task" | "available">;
}

/**
 * Filas de Repartir sin parte cuando alguna se escribió a mano en «Avanzado» (todas o ninguna); sin partes escritas
 * reparte el orquestador y no falta nada. Para `aria-invalid` tras un intento.
 */
export function missingParts(draft: LaunchDraft): number[] {
  if (!hasManualParts(draft)) return [];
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
  if (draft.team && draft.mode !== "variants") {
    const t = ctx.team ?? { check: { target: null, name: "", problem: "Selecciona un frame" } as const, readonlyReason: null, images: 0 };
    return teamBlocker(draft, { ...t, task: ctx.task, available: ctx.available });
  }
  if (draft.mode === "variants") {
    // Variantes (spec 019 · «Experiencia» 8): el encargo es opcional; el origen va en su lugar.
    const problem = sourceProblem(ctx.source);
    if (problem) return problem;
  } else {
    if (!ctx.task.trim()) return "Escribe el encargo";
    if (missingParts(draft).length) return "Escribe la parte de cada agente";
  }
  if (ctx.permissions.level === "read") return "Con Solo lectura los agentes no pueden diseñar; elige Editar";
  if (draft.rows.some((r) => r.provider === "codex") && !ctx.available.codex) return "Codex no está instalado";
  if (draft.rows.some((r) => r.provider === "claude") && !ctx.available.claude) return "Claude Code no está instalado";
  const room = Math.max(0, MAX_RUNNING_GROUP_AGENTS - ctx.runningGrouped);
  // Una a una trabaja de uno en uno; con orquestador, él va primero y los agentes cuando ha terminado.
  const needed = draft.mode === "variants" && sequentialOf(draft) ? 1 : draft.rows.length;
  if (needed > room) {
    const n = ctx.runningGrouped;
    return room > 0
      ? `Ya hay ${n} ${n === 1 ? "agente trabajando" : "agentes trabajando"} en paralelo; puedes lanzar ${room} más`
      : `Ya hay ${n} agentes trabajando en paralelo; detén alguno para lanzar más`;
  }
  return null;
}

export interface ToLaunchSpecInput {
  task: string;
  /** Permisos de la píldora Permisos (las imágenes remotas nunca salen activadas). */
  permissions: AgentPermissions;
  /** Ajustes recordados por proveedor: de aquí sale el presupuesto de cada fila. */
  settings: Partial<Record<AgentProvider, Pick<AgentSettings, "budgetUsd">>>;
  options: readonly TargetOption[];
  review?: number;
  /** Modo Experimento: cada agente recibe su propia dirección de arte arriesgada. */
  experiment?: boolean;
  withSelection?: boolean;
  attachments?: LaunchAttachment[];
  agentNames?: string;
  /** Solo Variantes: el origen (de `variantSource`) y su tamaño medido en el canvas (para orígenes `fill`). */
  source?: { id: string } | null;
  sourceSize?: { width: number; height: number } | null;
}

const SIZE_MAX = 10_000;
/** Medida del canvas a enteros 1…10 000 (el servidor descarta lo demás); null si no sirve. */
function measured(size: { width: number; height: number } | null | undefined): { width: number; height: number } | null {
  if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height)) return null;
  const w = Math.round(size.width);
  const h = Math.round(size.height);
  return w >= 1 && w <= SIZE_MAX && h >= 1 && h <= SIZE_MAX ? { width: w, height: h } : null;
}

/**
 * `LaunchSpec` para `agent:launch`. Sin rol: el grupo siempre lanza Diseñadores (aunque el rol guardado sea
 * Crítico) y sin plan. Partes limpias con `cleanPart` (solo en Repartir); encargo sin espacios sobrantes.
 */
export function toLaunchSpec(draft: LaunchDraft, input: ToLaunchSpecInput): LaunchSpec {
  const permissions: AgentPermissions = { level: input.permissions.level, export: input.permissions.export, remoteImages: false };
  // Sin partes ni direcciones escritas a mano, las escribe el orquestador (spec 065 · D2/D4).
  const orchestrate = draft.mode === "split" && !hasManualParts(draft);
  const auto = draft.mode === "variants" && !hasManualDirections(draft);
  const spec: LaunchSpec = {
    mode: draft.mode,
    task: input.task.trim(),
    agents: draft.rows.map((r) => {
      const settings: AgentSettings = {
        model: r.model,
        effort: r.effort,
        plan: false,
        permissions: { ...permissions },
        budgetUsd: CAPABILITIES[r.provider].supportsBudget ? (input.settings[r.provider]?.budgetUsd ?? null) : null,
        ...(input.experiment ? { experiment: true as const } : {}),
      };
      if (draft.mode === "split") return orchestrate ? { provider: r.provider, settings } : { provider: r.provider, settings, part: cleanPart(r.part) };
      if (draft.mode === "variants") {
        const agent: LaunchSpec["agents"][number] = { provider: r.provider, settings };
        if (auto) return agent;
        const direction = cleanPart(r.direction);
        if (direction) agent.direction = direction;
        if (draft.axis === "style" && STYLE_IDS.includes(r.style)) agent.style = r.style;
        return agent;
      }
      return { provider: r.provider, settings };
    }),
  };
  // Las copias van siempre junto al original: el servidor rechaza `target` en Variantes.
  if (draft.mode !== "variants") spec.target = selectedTarget(draft, input.options).target;
  if (orchestrate) spec.orchestrate = true;
  if (draft.mode === "variants") {
    // El Crítico solo compara con 2 o más (`MIN_JUDGED_VARIANTS`).
    const variant: NonNullable<LaunchSpec["variant"]> = { sourceId: input.source?.id ?? "", axis: draft.axis, judge: draft.judge && draft.rows.length >= 2 };
    if (auto) variant.auto = true;
    if (draft.rows.length >= 2 && sequentialOf(draft)) variant.sequential = true;
    const size = measured(input.sourceSize);
    if (size) variant.sourceSize = size;
    spec.variant = variant;
  }
  if (input.review !== undefined) spec.review = input.review;
  if (input.withSelection !== undefined) spec.withSelection = input.withSelection;
  if (input.attachments?.length) spec.attachments = input.attachments;
  if (input.agentNames) spec.agentNames = input.agentNames;
  return spec;
}

/**
 * Lo que se recuerda del borrador (`Prefs.multi`). `pickAction` no es del borrador (es del selector de
 * variante): se conserva el de `prev`.
 */
export const multiPrefsOf = (draft: LaunchDraft, prev?: Pick<MultiPrefs, "pickAction">): MultiPrefs => ({
  mode: draft.mode,
  count: draft.rows.length,
  preset: draft.preset,
  axis: draft.axis,
  judge: draft.judge,
  pickAction: prev?.pickAction ?? DEFAULT_MULTI.pickAction,
  sequential: draft.sequential,
  // Explorando, el equipo queda guardado en `back` y se recupera con «No».
  team: draft.mode === "variants" ? !!draft.back?.team : draft.team,
});

/** `multi` guardado normalizado: lo que no sea válido vuelve al valor por defecto. */
export function normalizeMulti(raw: unknown): MultiPrefs {
  const r = raw && typeof raw === "object" ? (raw as Partial<Record<keyof MultiPrefs, unknown>>) : {};
  const mode: GroupMode = r.mode === "compare" || r.mode === "variants" ? r.mode : "split";
  return {
    mode,
    count: typeof r.count === "number" ? clampCount(r.count, minCount(mode), maxCount(mode)) : Math.max(minCount(mode), Math.min(maxCount(mode), DEFAULT_MULTI.count)),
    preset: typeof r.preset === "string" && Object.hasOwn(SCREEN_PRESETS, r.preset) ? (r.preset as ScreenPreset) : DEFAULT_MULTI.preset,
    axis: r.axis === "style" || r.axis === "creative" ? r.axis : DEFAULT_MULTI.axis,
    judge: typeof r.judge === "boolean" ? r.judge : DEFAULT_MULTI.judge,
    pickAction: r.pickAction === "delete" ? "delete" : DEFAULT_MULTI.pickAction,
    sequential: typeof r.sequential === "boolean" ? r.sequential : null,
    team: r.team === true && mode !== "compare",
  };
}
