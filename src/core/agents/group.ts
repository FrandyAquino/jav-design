/**
 * Agentes en paralelo (spec 021): un grupo son N conversaciones normales que comparten un lanzamiento.
 * Aquí viven los tipos compartidos por servidor y editor, su validación y la geometría de los contenedores
 * reservados. Todo es puro: el runner, el lanzador y el editor programan contra estos tipos.
 */
import { isNodeIdParam } from "../model/safe.ts";
import type { JavNode } from "../model/types.ts";
import type { Op } from "../operations/ops.ts";
import { ATTACHMENT_ID, MAX_ATTACHMENTS, MAX_REVIEW_ROUNDS, type AgentProvider, type ChatAttachment } from "./chat.ts";
import { CAPABILITIES } from "./settings.ts";
import { STYLE_IDS, unknownStyleMessage } from "../library/styles/index.ts";
import type { JudgeLink, PickAction, VariantAxis, VariantInfo, VariantPicked } from "./variants.ts";

/**
 * Unión cerrada a propósito: dependen del modo `planContainers` (o `planVariantContainers`) y `groupBrief`.
 * `variants` (spec 019): cada agente parte de una copia de la selección y explora otra dirección.
 */
export type GroupMode = "split" | "compare" | "variants";
export const GROUP_MODES: readonly GroupMode[] = ["split", "compare", "variants"];

export interface ThreadGroup {
  /** "g" + base36 del instante (+ sufijo si choca): `newGroupId`. */
  id: string;
  mode: GroupMode;
  /** 0…size-1, orden del lanzamiento. */
  index: number;
  /** 1…MAX_GROUP_AGENTS. */
  size: number;
  /** 0…5 → token `--color-agent-{color+1}`. */
  color: number;
  /** Id del frame reservado (contenedor). */
  zoneId: string;
  /** Documento del contenedor: la zona solo restringe en ese documento. */
  docId: string;
  /**
   * Nombre del contenedor al lanzar (`containerName`, ≤ CONTAINER_NAME_MAX). Fijo: cambiar luego de modelo no lo
   * altera. Los hilos anteriores no lo tienen y se recalcula (`zoneOf`).
   */
  zoneName?: string;
  /** Solo "split": la parte de este agente (≤ PART_MAX, limpiada con `cleanPart`). */
  part?: string;
  /** Solo "variants": dirección de este agente (≤ PART_MAX, `cleanPart`); también la etiqueta del contenedor. */
  direction?: string;
  /** Solo "variants" con eje `style`: id de `STYLE_IDS`. */
  style?: string;
  /** Solo "variants", obligatorio en ese modo: origen, eje, juez y resultado (igual en todos los hilos). */
  variant?: VariantInfo;
  origin: "editor" | "mcp";
  /** Firma de quien lanzó por MCP (≤ BY_MAX). */
  by?: string;
  /** ISO; solo origin "mcp": límite de reloj (Codex no admite presupuesto). */
  deadline?: string;
}

/** Agentes por lanzamiento. */
export const MAX_GROUP_AGENTS = 6;
/** Hilos de grupo trabajando a la vez sumando editor y MCP (= colores distintos disponibles). */
export const MAX_RUNNING_GROUP_AGENTS = 6;
/** Colores de agente (`--color-agent-1…6`). */
export const GROUP_COLORS = 6;
export const PART_MAX = 80;
export const BY_MAX = 60;
export const CONTAINER_NAME_MAX = 60;
/** Mismo tope que los prompts del chat. */
export const TASK_MAX = 20_000;
/** Límite de reloj por agente lanzado por MCP. */
export const MCP_AGENT_MINUTES = 20;
/** Presupuesto por agente y turno de los lanzados por MCP (solo Claude), en USD. */
export const MCP_BUDGET_DEFAULT = 1;
export const MCP_BUDGET_MAX = 5;
export const MCP_BUDGET_MIN = 0.05;
/** Espera máxima de `jav_agents_status` a que no quede ningún agente trabajando. */
export const MAX_WAIT_SECONDS = 50;
/** Separación entre contenedores de pantalla y respecto a lo que ya hay en la página (= `findSpace`). */
export const CONTAINER_GAP = 120;
/** Alto mínimo de una sección reservada: que se vea y se pueda seleccionar aunque esté vacía. */
export const SECTION_MIN_HEIGHT = 240;

export type ScreenPreset = "desktop" | "tablet" | "mobile";

export const SCREEN_PRESETS: Record<ScreenPreset, { label: string; width: number; height: number }> = {
  desktop: { label: "Escritorio", width: 1440, height: 1024 },
  tablet: { label: "Tableta", width: 834, height: 1194 },
  mobile: { label: "Móvil", width: 390, height: 844 },
};

// ── Lanzamiento (protocolo D12) ───────────────────────────────────────

/** Ajustes sin validar: el runner los pasa por `parseSettings` + `groupSettings` con su proveedor. */
export interface LaunchAgent {
  provider: AgentProvider;
  settings?: unknown;
  part?: string;
  /** Solo "variants": dirección (`cleanPart`). */
  direction?: string;
  /** Solo "variants" con eje `style`: id de `STYLE_IDS`. */
  style?: string;
}

export type LaunchTarget = { kind: "screens"; preset: ScreenPreset } | { kind: "sections"; parentId: string }
  /** Un frame raíz nuevo que contiene la parte de cada agente: todos trabajan en el mismo diseño. */
  | { kind: "design"; preset: ScreenPreset };

/** Misma forma que `AttachmentInput` del runner (core no puede importar del servidor). */
export interface LaunchAttachment {
  id: string;
  name?: string;
  source?: ChatAttachment["source"];
}

export interface LaunchSpec {
  mode: GroupMode;
  /** Encargo común: va por stdin dentro del bloque de trabajo en paralelo, nunca como argumento. */
  task: string;
  agents: LaunchAgent[];
  /** Destino de los contenedores (split/compare; por defecto pantallas de escritorio). En "variants" no hay. */
  target?: LaunchTarget;
  /** Rondas de crítica automática por agente (0…MAX_REVIEW_ROUNDS). */
  review?: number;
  withSelection?: boolean;
  attachments?: LaunchAttachment[];
  /** Sin validar aquí: el runner lo pasa por `parseAgentNames`. */
  agentNames?: unknown;
  /**
   * Obligatorio si `mode === "variants"` (y solo entonces). `sourceSize` lo mide el editor (enteros 1…10 000).
   * Spec 065: `auto` = un orquestador mira el frame y escribe la dirección de cada variante (las de `agents` se
   * ignoran); `sequential` = una a una, cada una sabiendo las anteriores (D5).
   */
  variant?: { sourceId: string; axis: VariantAxis; judge: boolean; sourceSize?: { width: number; height: number }; auto?: boolean; sequential?: boolean };
  /**
   * Solo "split" (spec 065 · D2): un orquestador lee el lienzo, divide el encargo en partes (como mucho una por
   * agente), escribe el encargo de cada una y revisa al final. Las partes de `agents` son opcionales y se ignoran.
   */
  orchestrate?: boolean;
}

/** Tope de `sourceSize` (lo mide el editor): enteros 1…SOURCE_SIZE_MAX. */
export const SOURCE_SIZE_MAX = 10_000;
/** Nombre visible del origen guardado en `variant.sourceName`. */
export const SOURCE_NAME_MAX = 60;
const AXES: readonly VariantAxis[] = ["layout", "style", "creative"];
const PICK_ACTIONS: readonly PickAction[] = ["archive", "delete"];

const PROVIDERS: readonly AgentProvider[] = ["claude", "codex"];
const DOC_ID = /^[a-z0-9][a-z0-9-]{0,127}$/;
const GROUP_ID = /^g[a-z0-9]{1,31}$/;

/** Id de grupo que da el servidor (`g…`): lo que no encaja no es un grupo de nadie. */
export const isGroupId = (v: unknown): v is string => typeof v === "string" && GROUP_ID.test(v);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/**
 * Parte de un agente: llega del editor o de un agente externo y acaba en el prompt de otro agente y en el
 * nombre de un frame, así que es dato de una línea. Misma lista blanca que los nombres propios (letras,
 * marcas, números, espacio y `. _ ' -`): sin control, saltos, comillas ni emoji. Recortada a `PART_MAX`.
 */
export function cleanPart(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N} ._'-]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.'_-]+/, "")
    .slice(0, PART_MAX)
    .trim();
}

/** Firma de quien lanza por MCP o nombre de zona: una línea sin control, recortada (va a la UI y a `.agents.json`). */
function cleanBy(raw: unknown, max = BY_MAX): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

function parseTarget(raw: unknown, mode: GroupMode): LaunchTarget {
  if (raw === undefined || raw === null) return { kind: "screens", preset: "desktop" };
  if (!isRecord(raw)) throw new Error("destino no válido: usa pantallas nuevas o secciones de un frame");
  if (raw.kind === "screens" || raw.kind === "design") {
    if (raw.kind === "design" && mode !== "split") throw new Error("Un solo diseño solo sirve para repartir; para comparar usa pantallas nuevas");
    const preset = raw.preset ?? "desktop";
    if (typeof preset !== "string" || !Object.hasOwn(SCREEN_PRESETS, preset)) {
      throw new Error(`tamaño de pantalla desconocido "${String(preset).slice(0, 20)}": usa desktop, tablet o mobile`);
    }
    return { kind: raw.kind, preset: preset as ScreenPreset };
  }
  if (raw.kind === "sections") {
    // Repartir por secciones solo tiene sentido con una parte por agente.
    if (mode !== "split") throw new Error("Las secciones solo sirven para repartir; para comparar usa pantallas nuevas");
    if (!isNodeIdParam(raw.parentId)) throw new Error("Para repartir por secciones elige un frame con auto layout vertical");
    return { kind: "sections", parentId: raw.parentId };
  }
  throw new Error(`destino desconocido "${String(raw.kind).slice(0, 20)}": usa "design", "screens" o "sections"`);
}

function parseAttachments(raw: unknown): LaunchAttachment[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw new Error("adjuntos no válidos");
  if (raw.length > MAX_ATTACHMENTS) throw new Error(`como mucho ${MAX_ATTACHMENTS} imágenes por mensaje`);
  return raw.map((a): LaunchAttachment => {
    if (!isRecord(a) || typeof a.id !== "string" || !ATTACHMENT_ID.test(a.id)) throw new Error("adjunto no válido");
    const out: LaunchAttachment = { id: a.id };
    if (typeof a.name === "string") out.name = a.name.slice(0, 200);
    if (a.source === "upload" || a.source === "capture") out.source = a.source;
    return out;
  });
}

/** Variantes mínimas de un lanzamiento en modo `variants` (spec 019; desde la 065, una sola vale: explorar 1). */
export const MIN_VARIANTS = 1;
/** Variantes terminadas que hacen falta para que el Crítico compare. */
export const MIN_JUDGED_VARIANTS = 2;

function parseSourceSize(raw: unknown): { width: number; height: number } | undefined {
  if (!isRecord(raw)) return undefined;
  const { width, height } = raw;
  return isInt(width, 1, SOURCE_SIZE_MAX) && isInt(height, 1, SOURCE_SIZE_MAX) ? { width, height } : undefined;
}

function parseLaunchVariant(raw: unknown): NonNullable<LaunchSpec["variant"]> {
  if (!isRecord(raw) || !isNodeIdParam(raw.sourceId)) throw new Error("Selecciona un frame para pedir variantes");
  const axis = raw.axis ?? "layout";
  if (typeof axis !== "string" || !AXES.includes(axis as VariantAxis)) {
    throw new Error(`eje desconocido "${String(axis).slice(0, 20)}": usa "layout", "style" o "creative"`);
  }
  const judge = raw.judge ?? false;
  if (typeof judge !== "boolean") throw new Error("judge no válido: usa true o false");
  const out: NonNullable<LaunchSpec["variant"]> = { sourceId: raw.sourceId, axis: axis as VariantAxis, judge };
  if (raw.auto === true) out.auto = true;
  if (raw.sequential === true) out.sequential = true;
  const size = parseSourceSize(raw.sourceSize);
  if (size) out.sourceSize = size;
  return out;
}

/**
 * Valida un lanzamiento que llega del editor (`agent:launch`) o del MCP (`spawnAgents`). Lanza errores en
 * español que se muestran tal cual. Construye un objeto nuevo campo a campo: nada del cliente pasa sin mirar.
 */
export function parseLaunchSpec(raw: unknown): LaunchSpec {
  if (!isRecord(raw)) throw new Error("lanzamiento no válido");
  const mode = raw.mode;
  if (typeof mode !== "string" || !GROUP_MODES.includes(mode as GroupMode)) {
    throw new Error(`modo desconocido "${String(mode).slice(0, 20)}": usa "split" (Repartir), "compare" (Lado a lado) o "variants" (Variantes)`);
  }
  const m = mode as GroupMode;
  const variants = m === "variants";
  // Las copias van siempre junto al original: un destino aquí es un error del cliente, no algo que ignorar.
  if (variants && raw.target !== undefined && raw.target !== null) {
    throw new Error("Las variantes van siempre junto al original: no indiques destino");
  }

  // En variantes el encargo es opcional (el lanzador pone `variantTask`).
  let task: string;
  if (variants && (raw.task === undefined || raw.task === null)) task = "";
  else if (typeof raw.task !== "string" || (!variants && !raw.task.trim())) throw new Error("Escribe el encargo");
  else task = variants && !raw.task.trim() ? "" : raw.task;
  if (task.length > TASK_MAX) throw new Error(`el encargo es demasiado largo (máx. ${TASK_MAX} caracteres)`);

  if (variants && (!Array.isArray(raw.agents) || raw.agents.length < MIN_VARIANTS)) throw new Error("Pide al menos 1 variante");
  if (!Array.isArray(raw.agents) || raw.agents.length < 1) throw new Error("Lanza al menos 1 agente");
  if (raw.agents.length > MAX_GROUP_AGENTS) throw new Error(`Como mucho ${MAX_GROUP_AGENTS} agentes por lanzamiento`);
  const variant = variants ? parseLaunchVariant(raw.variant) : undefined;
  const orchestrate = m === "split" && raw.orchestrate === true;
  const agents = raw.agents.map((a, i): LaunchAgent => {
    if (!isRecord(a)) throw new Error(`agente ${i + 1} no válido`);
    if (typeof a.provider !== "string" || !PROVIDERS.includes(a.provider as AgentProvider)) {
      throw new Error(`proveedor desconocido en el agente ${i + 1}: usa claude o codex`);
    }
    const agent: LaunchAgent = { provider: a.provider as AgentProvider };
    if (a.settings !== undefined) agent.settings = a.settings;
    if (m === "split" && !orchestrate) {
      const part = cleanPart(a.part);
      if (!part) throw new Error(`Escribe la parte de cada agente (falta la del agente ${i + 1})`);
      agent.part = part;
    }
    if (variant) {
      const direction = variant.auto ? "" : cleanPart(a.direction);
      if (direction) agent.direction = direction;
      if (a.style !== undefined && a.style !== null && a.style !== "") {
        if (typeof a.style !== "string" || !STYLE_IDS.includes(a.style)) throw new Error(unknownStyleMessage(String(a.style)));
        if (variant.axis !== "style") throw new Error(`El estilo solo sirve en variantes de estilo (agente ${i + 1}): usa el eje "style"`);
        agent.style = a.style;
      }
    }
    // En "compare" todos hacen el encargo completo: la parte se ignora (y en "variants", también).
    return agent;
  });

  // En "variants" no hay destino: las copias van siempre junto al original.
  const spec: LaunchSpec = { mode: m, task, agents };
  if (!variant) spec.target = parseTarget(raw.target, m);
  if (variant) spec.variant = variant;
  if (orchestrate) spec.orchestrate = true;
  if (raw.review !== undefined && raw.review !== null) {
    const n = Number(raw.review);
    spec.review = Number.isFinite(n) ? Math.max(0, Math.min(MAX_REVIEW_ROUNDS, Math.floor(n))) : 0;
  }
  if (typeof raw.withSelection === "boolean") spec.withSelection = raw.withSelection;
  const attachments = parseAttachments(raw.attachments);
  if (attachments) spec.attachments = attachments;
  if (raw.agentNames !== undefined) spec.agentNames = raw.agentNames;
  return spec;
}

/**
 * Valida el `group` de un hilo al cargar `.agents.json` (o al recibirlo en el editor). Un grupo inválido se
 * descarta (`undefined`) y el hilo queda como uno normal: mejor perder la zona que confiar en datos rotos.
 */
export function parseThreadGroup(raw: unknown): ThreadGroup | undefined {
  if (!isRecord(raw)) return undefined;
  const { id, mode, index, size, color, zoneId, docId, origin } = raw;
  if (!isGroupId(id)) return undefined;
  if (typeof mode !== "string" || !GROUP_MODES.includes(mode as GroupMode)) return undefined;
  if (!isInt(size, 1, MAX_GROUP_AGENTS) || !isInt(index, 0, size - 1)) return undefined;
  if (!isInt(color, 0, GROUP_COLORS - 1)) return undefined;
  if (!isNodeIdParam(zoneId) || typeof docId !== "string" || !DOC_ID.test(docId)) return undefined;
  if (origin !== "editor" && origin !== "mcp") return undefined;

  const group: ThreadGroup = { id, mode: mode as GroupMode, index, size, color, zoneId, docId, origin };
  const zoneName = cleanBy(raw.zoneName, CONTAINER_NAME_MAX);
  if (zoneName) group.zoneName = zoneName;
  if (mode === "split") {
    const part = cleanPart(raw.part);
    if (part) group.part = part;
  }
  if (mode === "variants") {
    // Sin origen válido no hay variantes: el hilo queda suelto (como cualquier grupo roto).
    const variant = parseVariantInfo(raw.variant);
    if (!variant) return undefined;
    group.variant = variant;
    const direction = cleanPart(raw.direction);
    if (direction) group.direction = direction;
    if (variant.axis === "style" && typeof raw.style === "string" && STYLE_IDS.includes(raw.style)) group.style = raw.style;
  }
  if (origin === "mcp") {
    const by = cleanBy(raw.by);
    if (by) group.by = by;
    const deadline = isoOf(raw.deadline);
    if (deadline) group.deadline = deadline;
  }
  return group;
}

const isoOf = (v: unknown): string | undefined =>
  typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : undefined;

function parseVariantInfo(raw: unknown): VariantInfo | undefined {
  if (!isRecord(raw)) return undefined;
  const { sourceId, pageId, axis, judge } = raw;
  if (!isNodeIdParam(sourceId) || !isNodeIdParam(pageId)) return undefined;
  if (typeof axis !== "string" || !AXES.includes(axis as VariantAxis) || typeof judge !== "boolean") return undefined;
  if (typeof raw.sourceName !== "string") return undefined;
  // Un frame puede no tener nombre visible: se muestra su id, que siempre es una línea segura.
  const sourceName = cleanBy(raw.sourceName, SOURCE_NAME_MAX) || sourceId;
  const info: VariantInfo = { sourceId, sourceName, pageId, axis: axis as VariantAxis, judge };
  const picked = parsePicked(raw.picked);
  if (picked) info.picked = picked;
  return info;
}

/** `picked` roto se descarta solo (la etiqueta «elegida» es cosmética): el grupo sigue siendo válido. */
function parsePicked(raw: unknown): VariantPicked | undefined {
  if (!isRecord(raw)) return undefined;
  const at = isoOf(raw.at);
  if (!isNodeIdParam(raw.zoneId) || typeof raw.action !== "string" || !PICK_ACTIONS.includes(raw.action as PickAction) || !at) return undefined;
  return { zoneId: raw.zoneId, action: raw.action as PickAction, at };
}

/**
 * Valida el `judge` de un hilo (Crítico de variantes, spec 019 · V6) con el mismo criterio que
 * `parseThreadGroup`: inválido → `undefined` y el hilo queda suelto. `by`/`deadline` solo en MCP.
 */
export function parseJudgeLink(raw: unknown): JudgeLink | undefined {
  if (!isRecord(raw)) return undefined;
  const { groupId, origin } = raw;
  if (typeof groupId !== "string" || !GROUP_ID.test(groupId)) return undefined;
  if (origin !== "editor" && origin !== "mcp") return undefined;
  const link: JudgeLink = { groupId, origin };
  if (raw.lead === true) link.lead = true;
  if (origin === "mcp") {
    const by = cleanBy(raw.by);
    if (by) link.by = by;
    const deadline = isoOf(raw.deadline);
    if (deadline) link.deadline = deadline;
  }
  return link;
}

/** Id de grupo: "g" + base36 del instante; si ya existe, con sufijo base36 creciente. */
export function newGroupId(now: number, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = `g${Math.max(0, Math.floor(now)).toString(36)}`;
  if (!used.has(base)) return base;
  for (let i = 1; ; i++) {
    const id = `${base}${i.toString(36)}`;
    if (!used.has(id)) return id;
  }
}

/**
 * Colores para `n` agentes nuevos: los primeros huecos libres en orden 0…5 respecto a `taken` (colores de
 * los hilos de grupo que trabajan). Con el tope de `MAX_RUNNING_GROUP_AGENTS` siempre hay sitio; si no, se
 * reparte en ciclo para no fallar nunca por un color.
 */
export function pickColorSlots(taken: Iterable<number>, n: number): number[] {
  const used = new Set(taken);
  const out: number[] = [];
  for (let c = 0; c < GROUP_COLORS && out.length < n; c++) if (!used.has(c)) out.push(c);
  for (let k = 0; out.length < n; k++) out.push(k % GROUP_COLORS);
  return out;
}

/** Nombre del contenedor reservado: `Nova · Cabecera`, `Lía · Opus 5.5`, recortado a 60. */
export function containerName(name: string, label: string): string {
  const l = label.replace(/\s+/g, " ").trim();
  return (l ? `${name} · ${l}` : name).slice(0, CONTAINER_NAME_MAX).trim();
}

/** Etiqueta corta del modelo para el contenedor y la UI; el modelo por defecto de Codex es «Codex». */
export function modelShortLabel(provider: AgentProvider, model: string): string {
  if (provider === "codex" && model === "") return "Codex";
  return CAPABILITIES[provider].models.find((m) => m.id === model)?.label ?? (model.slice(0, 40) || (provider === "claude" ? "Claude" : "Codex"));
}

/**
 * Proveedor de un modelo del catálogo (para `jav_spawn_agents`, que solo recibe el modelo). Sin modelo,
 * el primero disponible (Claude antes que Codex). Desconocido o sin proveedores → null.
 */
export function providerOfModel(model: string | undefined, available: readonly AgentProvider[] = PROVIDERS): AgentProvider | null {
  if (model === undefined) return PROVIDERS.find((p) => available.includes(p)) ?? null;
  for (const p of PROVIDERS) if (CAPABILITIES[p].models.some((m) => m.id === model)) return p;
  return null;
}

// ── Geometría de los contenedores (D2) ───────────────────────────────

export interface PlanContainersInput {
  /** Solo para rechazar "variants", que tiene su propio plan (copias del origen). */
  mode?: GroupMode;
  target: LaunchTarget;
  /** Etiqueta de cada contenedor: la parte (split) o `modelShortLabel` (compare). */
  labels: readonly string[];
  /** Nombres de los agentes, ya reservados (`runner.reserveNames`). */
  names: readonly string[];
  /** Ids de los frames, generados por el llamador contra el documento (inyectados para las pruebas). */
  ids: readonly string[];
  /** Borde derecho de lo que hay en la página (como `findSpace`). Página vacía: `-CONTAINER_GAP` → x = 0. */
  rightEdge: number;
  /** Solo "sections": el frame padre tal como está en el documento, para comprobar su layout. */
  parent?: JavNode;
  /** Solo "screens": página donde van los frames raíz (id); sin ella, la página por defecto del lote. */
  page?: string;
}

/**
 * Ops de **un solo lote** que reservan un contenedor por agente (un ⌘Z los quita todos). Lanza un error en
 * español si el destino no sirve; el lanzador no debe lanzar a nadie en ese caso.
 */
export function planContainers(input: PlanContainersInput): { ops: Op[]; ids: string[] } {
  const { target, labels, names, ids } = input;
  if (input.mode === "variants") throw new Error("planContainers: en variantes usa planVariantContainers");
  const n = names.length;
  if (n < 1 || n > MAX_GROUP_AGENTS) throw new Error(`Como mucho ${MAX_GROUP_AGENTS} agentes por lanzamiento`);
  if (labels.length !== n || ids.length !== n) throw new Error("planContainers: hacen falta un nombre, una etiqueta y un id por agente");
  if (new Set(ids).size !== n || !ids.every(isNodeIdParam)) throw new Error("planContainers: ids de contenedor no válidos");

  const ops: Op[] = [];
  if (target.kind === "screens") {
    const { width, height } = SCREEN_PRESETS[target.preset];
    let x = input.rightEdge + CONTAINER_GAP;
    for (let i = 0; i < n; i++) {
      const node = { type: "frame", id: ids[i]!, name: containerName(names[i]!, labels[i]!), x, y: 0, width, height, fill: "#FFFFFF", clip: true };
      ops.push(input.page ? { op: "insert", parent: null, page: input.page, node } : { op: "insert", parent: null, node });
      x += width + CONTAINER_GAP;
    }
  } else if (target.kind === "design") {
    throw new Error("planContainers: un solo diseño usa planDesignContainers");
  } else {
    const parent = input.parent;
    if (!parent || parent.id !== target.parentId || parent.type !== "frame" || parent.layout !== "vertical") {
      throw new Error("Para repartir por secciones elige un frame con auto layout vertical");
    }
    // Sin índice: cada insert va al final, así quedan en el orden del lanzamiento.
    for (let i = 0; i < n; i++) {
      ops.push({
        op: "insert",
        parent: target.parentId,
        node: { type: "frame", id: ids[i]!, name: containerName(names[i]!, labels[i]!), width: "fill", height: "hug", minHeight: SECTION_MIN_HEIGHT, layout: "vertical" },
      });
    }
  }
  return { ops, ids: [...ids] };
}
