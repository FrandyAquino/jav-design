/**
 * Agentes en paralelo (spec 017): un grupo son N conversaciones normales que comparten un lanzamiento.
 * Aquí viven los tipos compartidos por servidor y editor, su validación y la geometría de los contenedores
 * reservados. Todo es puro: el runner, el lanzador y el editor programan contra estos tipos.
 */
import type { JavNode } from "../model/types.ts";
import type { Op } from "../operations/ops.ts";
import { ATTACHMENT_ID, MAX_ATTACHMENTS, MAX_REVIEW_ROUNDS, type AgentProvider, type ChatAttachment } from "./chat.ts";
import { CAPABILITIES } from "./settings.ts";

/** Unión cerrada a propósito: 2.2 (variantes) la ampliará y solo `planContainers` y `groupBrief` dependen del modo. */
export type GroupMode = "split" | "compare";
export const GROUP_MODES: readonly GroupMode[] = ["split", "compare"];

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
  origin: "editor" | "mcp";
  /** Firma de quien lanzó por MCP (≤ BY_MAX). */
  by?: string;
  /** ISO; solo origin "mcp": límite de reloj (Codex no admite presupuesto). */
  deadline?: string;
}

// ── Constantes ────────────────────────────────────────────────────────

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
}

export type LaunchTarget = { kind: "screens"; preset: ScreenPreset } | { kind: "sections"; parentId: string };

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
  target: LaunchTarget;
  /** Rondas de crítica automática por agente (0…MAX_REVIEW_ROUNDS). */
  review?: number;
  withSelection?: boolean;
  attachments?: LaunchAttachment[];
  /** Sin validar aquí: el runner lo pasa por `parseAgentNames`. */
  agentNames?: unknown;
}

const PROVIDERS: readonly AgentProvider[] = ["claude", "codex"];
const NODE_ID = /^[\w-]{1,128}$/;
const DOC_ID = /^[a-z0-9][a-z0-9-]{0,127}$/;
const GROUP_ID = /^g[a-z0-9]{1,31}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isNodeId = (v: unknown): v is string => typeof v === "string" && NODE_ID.test(v) && !RESERVED.has(v);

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
  if (raw.kind === "screens") {
    const preset = raw.preset ?? "desktop";
    if (typeof preset !== "string" || !Object.hasOwn(SCREEN_PRESETS, preset)) {
      throw new Error(`tamaño de pantalla desconocido "${String(preset).slice(0, 20)}": usa desktop, tablet o mobile`);
    }
    return { kind: "screens", preset: preset as ScreenPreset };
  }
  if (raw.kind === "sections") {
    // Repartir por secciones solo tiene sentido con una parte por agente.
    if (mode !== "split") throw new Error("Las secciones solo sirven para repartir; para comparar usa pantallas nuevas");
    if (!isNodeId(raw.parentId)) throw new Error("Para repartir por secciones elige un frame con auto layout vertical");
    return { kind: "sections", parentId: raw.parentId };
  }
  throw new Error(`destino desconocido "${String(raw.kind).slice(0, 20)}": usa "screens" o "sections"`);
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

/**
 * Valida un lanzamiento que llega del editor (`agent:launch`) o del MCP (`spawnAgents`). Lanza errores en
 * español que se muestran tal cual. Construye un objeto nuevo campo a campo: nada del cliente pasa sin mirar.
 */
export function parseLaunchSpec(raw: unknown): LaunchSpec {
  if (!isRecord(raw)) throw new Error("lanzamiento no válido");
  const mode = raw.mode;
  if (typeof mode !== "string" || !GROUP_MODES.includes(mode as GroupMode)) {
    throw new Error(`modo desconocido "${String(mode).slice(0, 20)}": usa "split" (Repartir) o "compare" (Lado a lado)`);
  }
  const m = mode as GroupMode;

  if (typeof raw.task !== "string" || !raw.task.trim()) throw new Error("Escribe el encargo");
  if (raw.task.length > TASK_MAX) throw new Error(`el encargo es demasiado largo (máx. ${TASK_MAX} caracteres)`);

  if (!Array.isArray(raw.agents) || raw.agents.length < 1) throw new Error("Lanza al menos 1 agente");
  if (raw.agents.length > MAX_GROUP_AGENTS) throw new Error(`Como mucho ${MAX_GROUP_AGENTS} agentes por lanzamiento`);
  const agents = raw.agents.map((a, i): LaunchAgent => {
    if (!isRecord(a)) throw new Error(`agente ${i + 1} no válido`);
    if (typeof a.provider !== "string" || !PROVIDERS.includes(a.provider as AgentProvider)) {
      throw new Error(`proveedor desconocido en el agente ${i + 1}: usa claude o codex`);
    }
    const agent: LaunchAgent = { provider: a.provider as AgentProvider };
    if (a.settings !== undefined) agent.settings = a.settings;
    if (m === "split") {
      const part = cleanPart(a.part);
      if (!part) throw new Error(`Escribe la parte de cada agente (falta la del agente ${i + 1})`);
      agent.part = part;
    }
    // En "compare" todos hacen el encargo completo: la parte se ignora.
    return agent;
  });

  const spec: LaunchSpec = { mode: m, task: raw.task, agents, target: parseTarget(raw.target, m) };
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
  if (typeof id !== "string" || !GROUP_ID.test(id)) return undefined;
  if (typeof mode !== "string" || !GROUP_MODES.includes(mode as GroupMode)) return undefined;
  if (!isInt(size, 1, MAX_GROUP_AGENTS) || !isInt(index, 0, size - 1)) return undefined;
  if (!isInt(color, 0, GROUP_COLORS - 1)) return undefined;
  if (!isNodeId(zoneId) || typeof docId !== "string" || !DOC_ID.test(docId)) return undefined;
  if (origin !== "editor" && origin !== "mcp") return undefined;

  const group: ThreadGroup = { id, mode: mode as GroupMode, index, size, color, zoneId, docId, origin };
  const zoneName = cleanBy(raw.zoneName, CONTAINER_NAME_MAX);
  if (zoneName) group.zoneName = zoneName;
  if (mode === "split") {
    const part = cleanPart(raw.part);
    if (part) group.part = part;
  }
  if (origin === "mcp") {
    const by = cleanBy(raw.by);
    if (by) group.by = by;
    if (typeof raw.deadline === "string" && Number.isFinite(Date.parse(raw.deadline))) group.deadline = new Date(raw.deadline).toISOString();
  }
  return group;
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

// ── Colores, nombres y modelos ────────────────────────────────────────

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
  const n = names.length;
  if (n < 1 || n > MAX_GROUP_AGENTS) throw new Error(`Como mucho ${MAX_GROUP_AGENTS} agentes por lanzamiento`);
  if (labels.length !== n || ids.length !== n) throw new Error("planContainers: hacen falta un nombre, una etiqueta y un id por agente");
  if (new Set(ids).size !== n || !ids.every(isNodeId)) throw new Error("planContainers: ids de contenedor no válidos");

  const ops: Op[] = [];
  if (target.kind === "screens") {
    const { width, height } = SCREEN_PRESETS[target.preset];
    let x = input.rightEdge + CONTAINER_GAP;
    for (let i = 0; i < n; i++) {
      const node = { type: "frame", id: ids[i]!, name: containerName(names[i]!, labels[i]!), x, y: 0, width, height, fill: "#FFFFFF", clip: true };
      ops.push(input.page ? { op: "insert", parent: null, page: input.page, node } : { op: "insert", parent: null, node });
      x += width + CONTAINER_GAP;
    }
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
