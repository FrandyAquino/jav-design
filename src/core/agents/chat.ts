/** Conversaciones con agentes lanzados desde el editor (compartido por servidor y editor). */
import { foldText } from "../model/text.ts";
import type { ThreadGroup } from "./group.ts";
import { EDITOR_SIGNATURE, EXTERNAL_SIGNATURE } from "./signature.ts";
import type { JudgeLink } from "./variants.ts";
import type { AgentSettings } from "./settings.ts";
import type { DeliveryVerification, TurnDiagnostic } from "./deliveryVerification.ts";

/**
 * `claude`/`codex`: CLIs instalados. `api` (Sprint 7 · R3): un perfil de proveedor por API que configura la persona
 * (Gemini, OpenRouter, endpoints compatibles con OpenAI o Anthropic); su `settings.model` es el id del perfil.
 */
export type AgentProvider = "claude" | "codex" | "api";

/** Proveedores que son un CLI instalado (los únicos que lanzan grupos, el MCP y los que tienen catálogo fijo). */
export type CliProvider = Exclude<AgentProvider, "api">;
export const isCliProvider = (p: AgentProvider): p is CliProvider => p !== "api";

/**
 * Rol con que trabaja el agente. El Diseñador construye de punta a punta (UI + UX); el Crítico solo lee
 * y revisa. `ui` y `ux` son los diseñadores especializados de antes: se conservan para leer hilos antiguos.
 */
export type AgentRole = "designer" | "critic" | "ui" | "ux";

export interface RoleInfo {
  id: AgentRole;
  label: string;
  description: string;
  /** Ya no se ofrece al elegir; solo existe para mostrar conversaciones anteriores. */
  legacy?: boolean;
}

export const ROLES: RoleInfo[] = [
  { id: "designer", label: "Diseñador", description: "Diseña de punta a punta: estructura, flujo, visual y copy" },
  { id: "critic", label: "Crítico", description: "Solo revisa con capturas y señala cada problema; no edita" },
  { id: "ui", label: "Diseñador UI", description: "Jerarquía visual, tipografía, color, espaciado y detalle", legacy: true },
  { id: "ux", label: "Diseñador UX", description: "Flujos, estructura, estados, copy y accesibilidad", legacy: true },
];

export const PICKABLE_ROLES = ROLES.filter((r) => !r.legacy);

/** Largo máximo del nombre que la persona da a una conversación. */
export const THREAD_TITLE_MAX = 80;

/** Título corto de una conversación a partir del primer mensaje. */
export function threadTitle(prompt: string): string {
  const clean = prompt
    .replace(/\([^)]*\)/g, " ")
    .replace(/`?\bjav_\w+`?/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = clean.split(" ");
  const short = words.slice(0, 8).join(" ").replace(/[,.;:]+$/, "");
  return words.length > 8 ? `${short}…` : short || "Conversación";
}

/**
 * Nombres que reciben los agentes del chat: uno por conversación, sin repetir entre las abiertas,
 * para que varios hilos trabajando a la vez se distingan en el canvas y en la actividad.
 */
export const AGENT_NAMES = [
  "Nova", "Lía", "Bruno", "Iris", "Teo", "Vera", "Milo", "Alba", "Hugo", "Noa", "Leo", "Maya",
  "Íker", "Sara", "Gael", "Luna", "Dante", "Olga", "Rui", "Ada", "Enzo", "Kira", "Otto", "Zoe",
] as const;

/** Límites de los nombres propios: van en la presencia, la actividad y una variable de entorno del MCP. */
export const MAX_AGENT_NAMES = 40;
export const AGENT_NAME_MAX = 24;
const AGENT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u;

/** Sin acentos ni mayúsculas, para comparar nombres («Tú», «TU», «Tu» + acento combinado → «tu»). */

/**
 * Firmas que ya tienen dueño y no pueden ser nombre de agente: «Tú» (el editor, sin zona) y «Jav Agent»
 * (la de un agente externo sin `JAV_AGENT_NAME`). Un agente con ese nombre se confundiría con ellos en la
 * presencia, la actividad y las zonas.
 */
export const RESERVED_AGENT_NAMES = [EDITOR_SIGNATURE, EXTERNAL_SIGNATURE] as const;
const RESERVED = new Set(RESERVED_AGENT_NAMES.map(foldText));

/** true si `name` es una firma reservada (sin distinguir mayúsculas ni acentos). */
export function isReservedAgentName(name: string): boolean {
  return RESERVED.has(foldText(name.replace(/\s+/g, " ").trim()));
}

/**
 * Nombres que eligió la persona, como texto (separados por comas o líneas) o lista: recortados, sin repetir
 * (sin distinguir mayúsculas), solo letras, números, espacios y `. _ ' -` y nunca una firma reservada
 * (`RESERVED_AGENT_NAMES`). Lo que no cumple se descarta.
 */
export function parseAgentNames(raw: unknown): string[] {
  const parts = typeof raw === "string" ? raw.split(/[,\n]/) : Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const name = part.replace(/\s+/g, " ").trim();
    if (!name || name.length > AGENT_NAME_MAX || !AGENT_NAME.test(name) || isReservedAgentName(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
    if (out.length === MAX_AGENT_NAMES) break;
  }
  return out;
}

/**
 * Nombre libre al azar de `pool` (los de la persona o, si no hay, `AGENT_NAMES`); si están todos en uso,
 * el primero libre con número (`Nova 2`).
 */
export function pickAgentName(taken: Iterable<string | undefined>, random: () => number = Math.random, pool: readonly string[] = AGENT_NAMES): string {
  const names = pool.length ? pool : AGENT_NAMES;
  const used = new Set(taken);
  const free = names.filter((n) => !used.has(n));
  if (free.length) return free[Math.floor(random() * free.length)] ?? free[0]!;
  for (let i = 2; ; i++) {
    const name = names.map((n) => `${n} ${i}`).find((n) => !used.has(n));
    if (name) return name;
  }
}

/** Cómo firma un agente del chat en el canvas: `Nova · Diseñador`; sin nombre (hilos antiguos), solo el rol. */
export function agentLabel(name: string | undefined, role: AgentRole): string {
  const label = ROLES.find((r) => r.id === role)?.label ?? role;
  return name ? `${name} · ${label}` : label;
}

/** Rondas de crítica automática tras cada encargo a un diseñador. */
export const MAX_REVIEW_ROUNDS = 3;

export interface ChatItem {
  id: number;
  kind: "user" | "assistant" | "tool" | "error" | "status";
  text: string;
  /** Herramienta sin prefijo MCP (`jav_batch_design`, `Bash`…). */
  tool?: string;
  /** `unconfirmed`: el turno se cerró sin el resultado de la herramienta; no se sabe si llegó a hacer su trabajo. */
  status?: "running" | "done" | "error" | "unconfirmed";
  /** Rol que produjo el mensaje (o al que se dirigió, en mensajes del usuario). */
  role?: AgentRole;
  /** Id de la llamada en el stream del proveedor, para cerrar la herramienta. */
  ref?: string;
  /** Imágenes adjuntas a un mensaje del usuario (metadatos validados por el servidor). */
  attachments?: ChatAttachment[];
  /** Documento desde el que se pidió: las menciones `@` del mensaje son capas suyas. */
  docId?: string;
  /** Skill que eligió la persona para este mensaje (solo el nombre; el cuerpo nunca se guarda). Spec 022 · D4. */
  skill?: string;
  at: string;
}

/* ───────────── Uso: tokens, contexto y coste (spec 022 · D1) ───────────── */

/**
 * Último total conocido de una sesión del proveedor. Claude (`result.modelUsage`) y Codex (`turn.completed.usage`)
 * informan totales **acumulados por sesión**, también al reanudar con `--resume`/`exec resume` (comprobado con los
 * CLI instalados: `tests/fixtures/streams/`). Guardar el último por sesión evita sumar acumulados.
 */
export interface SessionTokens {
  /** Entrada sin caché. */
  input: number;
  /** Caché leída + creada (Claude) · `cached_input_tokens` (Codex). */
  cached: number;
  output: number;
}

export interface ThreadUsage {
  /** Suma de todas las llamadas del hilo (todos los roles): suma de `bySession`. */
  inputTokens: number;
  /** cache_read + cache_creation (Claude) · cached_input_tokens (Codex). */
  cachedTokens: number;
  outputTokens: number;
  /** Último total por sesión del proveedor (las cifras de arriba se derivan de aquí). */
  bySession?: Record<string, SessionTokens>;
  /** Último `total_cost_usd` por sesión (Claude). Ausente en Codex. `legacy` = `costUsd` de un hilo antiguo. */
  costBySession?: Record<string, number>;
  /** Ocupación de la conversación tras la última llamada. */
  context?: { tokens: number; window?: number; role: AgentRole; model?: string; approx?: true };
}

/* ───────────── Cola de mensajes (spec 022 · D5) ───────────── */

export interface QueuedMessage {
  /** "q" + base36. */
  id: string;
  /** ≤ MAX_PROMPT. */
  text: string;
  skill?: string;
  role: AgentRole;
  review: number;
  /** Ya validados al encolar (`parseSettings` / `groupSettings`). */
  settings: AgentSettings;
  withSelection: boolean;
  /** Contexto fijado por el servidor al encolar, también tras reiniciar. */
  context?: { docId: string; pageId: string; selection: string[] };
  /** Ya resueltos al encolar. */
  attachments?: ChatAttachment[];
  at: string;
}

export const MAX_QUEUE = 5;

/* ───────────── Puntos de control (spec 022 · D7) ───────────── */

/** Resumen de un punto de control; los valores guardados solo viven en el servidor. */
export interface CheckpointInfo {
  /** "c" + base36. */
  id: string;
  /** Id del ChatItem del mensaje que abrió el encargo. */
  itemId: number;
  /** Documento tocado (un punto por documento). */
  docId: string;
  docName: string;
  /** Unidades tocadas. */
  changed: number;
  state: "open" | "ready" | "reverted";
  tooBig?: true;
  /** U5 · proyección acotada para «Revisar cambios»; ausente en servidores antiguos. */
  review?: CheckpointReview;
}

/** Máximo de raíces que el servidor proyecta por punto. */
export const MAX_REVIEW_ROOTS = 24;

/**
 * Resumen revisable de un punto (U5). Solo ids y recuentos: nunca valores, argumentos ni el contenido privado
 * del punto. Las raíces salen de commits confirmados con la firma del encargo, no del texto del agente.
 */
export interface CheckpointReview {
  /** Raíces tocadas por commits del encargo; `removed` si la raíz ya no existía tras el commit. */
  roots: { id: string; removed?: true }[];
  /** Más raíces de las proyectadas, o un commit tan grande que no se pudo desglosar. */
  rootsTruncated?: true;
  /** Commits confirmados en el documento (de cualquiera, también deshacer) desde que se cerró el encargo. El hilo solo
   * se reenvía al pasar de 0 a 1: en el editor úsalo como «hay cambios posteriores», no como recuento exacto. */
  laterCommits: number;
  /** Unidades del encargo que otra firma cambió después, por firma visible (no concede identidad). */
  laterEdits: { you: number; sameAgent: number; other: number };
  /** Cargado del archivo privado tras reiniciar: sin raíces ni recuentos posteriores fiables. */
  restored?: true;
  /**
   * Cambios que afectan a raíces no listadas (dependencias globales): variables/guía, ejes de tema, metadatos de
   * página y componentes reutilizables. Solo recuentos; no se inventan las raíces afectadas.
   */
  global?: { variables: number; themes: number; pages: number; components: number };
}

export interface ChatThread {
  /** Evidencia del servidor; ausente en historiales antiguos. */
  deliveryVerification?: DeliveryVerification;
  /** Últimos turnos: metadatos locales acotados, sin contenido de los prompts. */
  turnDiagnostics?: TurnDiagnostic[];
  /** Identidad interna del equipo; el nombre visible no concede permisos. */
  team?: { id: string; participantId: string; target: {docId:string;pageId:string;frameId:string} };
  id: string;
  provider: AgentProvider;
  model: string;
  title: string;
  /** El título lo puso la persona: no se vuelve a calcular desde el primer mensaje. */
  renamed?: true;
  /** Nombre del agente de esta conversación (`AGENT_NAMES`); los hilos antiguos lo reciben al volver a usarse. */
  agentName?: string;
  status: "idle" | "running" | "error";
  items: ChatItem[];
  /** Sesión del proveedor por rol, para reanudar cada conversación por separado. */
  sessions: Partial<Record<AgentRole, string>>;
  /** Proveedor dueño de `sessions.critic` cuando no es `provider` (Crítico de la otra familia). */
  criticProvider?: AgentProvider;
  /** Rondas de crítica pendientes del encargo en curso. */
  reviewLeft?: number;
  /** @deprecated Solo para leer historiales antiguos (sumaba acumulados); usa `usage` y `usageOf`. */
  costUsd?: number;
  /** Tokens, contexto y coste (spec 022 · D1). */
  usage?: ThreadUsage;
  orchestraRecovery?: { state: "paused" | "unknown"; reason: string; canResume: boolean };
  queue?: QueuedMessage[];
  /** Intención persistida antes de consumir la cola; nunca se reproduce tras reiniciar. */
  queueInFlight?: QueuedMessage;
  /** Versión del estado de recuperación de cola; ausente en historiales antiguos. */
  queueVersion?: 1;
  /** La cola no avanza sola (tras un error, «Detenido» o el tope de agentes trabajando). */
  queuePaused?: true;
  /** Puntos de control de los últimos encargos (D7), solo resumen. */
  checkpoints?: CheckpointInfo[];
  /** Ajustes con que se envió el último mensaje (modelo, esfuerzo, plan, permisos…). */
  settings?: AgentSettings;
  /** Plan propuesto (modo "planificar primero"): ready = terminado, esperando aprobación. */
  pendingPlan?: { role: AgentRole; task: string; rounds: number; ready: boolean };
  /**
   * Agentes en paralelo (spec 021): este hilo es uno de los N de un lanzamiento. No hay «hilo de grupo»;
   * la vista de grupo se deriva de los hilos. Fija su contenedor (zona), su color y sus herramientas.
   */
  group?: ThreadGroup;
  /**
   * Crítico de variantes (spec 019 · V6): hilo propio, de solo lectura, que puntúa las variantes de un grupo.
   * No es miembro (no tiene `group` ni zona). Se valida al cargar con `parseJudgeLink`.
   */
  judge?: JudgeLink;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderInfo {
  id: AgentProvider;
  label: string;
  /** Nombre con que el agente aparece en el canvas y en la actividad. */
  agentName: string;
  available: boolean;
  /** `needsKey` (solo `api`): perfil remoto sin clave; se ve pero no se elige. */
  models: { id: string; label: string; hint: string; apiTarget?: string; needsKey?: true }[];
}

/** Proveedor por API: sus modelos son los perfiles guardados (los manda el servidor en `providers`). */
export const API_PROVIDER: Omit<ProviderInfo, "available"> = { id: "api", label: "Proveedores por API", agentName: "API", models: [] };

export const PROVIDERS: Omit<ProviderInfo, "available">[] = [
  {
    id: "claude",
    label: "Claude Code",
    agentName: "Claude",
    models: [
      { id: "sonnet", label: "Sonnet", hint: "Equilibrado" },
      { id: "opus", label: "Opus", hint: "Máxima calidad, más lento" },
      { id: "haiku", label: "Haiku", hint: "Rápido y económico" },
    ],
  },
  {
    id: "codex",
    label: "Codex",
    agentName: "Codex",
    models: [
      { id: "", label: "Codex por defecto", hint: "Tu modelo de Codex" },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", hint: "Equilibrado" },
      { id: "gpt-6-luna", label: "GPT-6 Luna", hint: "Rápido y económico" },
    ],
  },
];

/** Etiquetas en español de las herramientas de Jav (sin el prefijo MCP). */
export const TOOL_LABELS: Record<string, string> = {
  jav_get_state: "Leyendo el estado",
  jav_get_guidelines: "Guías",
  jav_get_reference: "Consultando referencia",
  jav_batch_design: "Diseñando",
  jav_get_nodes: "Midiendo nodos",
  jav_search_nodes: "Buscando",
  jav_get_variables: "Variables",
  jav_set_variables: "Ajustando variables",
  jav_screenshot: "Captura",
  jav_find_space: "Buscando espacio",
  jav_export_react: "Exportando React",
  jav_export_html: "Exportando HTML",
  jav_export_image: "Exportando imagen",
  jav_export_presentation: "Exportando presentación",
  jav_list_kits: "Kits",
  jav_import_kit: "Importando kit",
  jav_undo: "Deshaciendo",
  jav_redo: "Rehaciendo",
  jav_list_documents: "Documentos",
  jav_open_document: "Abriendo documento",
  jav_create_document: "Creando documento",
  jav_import_document: "Importando documento",
};

/** Etiqueta en español; nunca devuelve un nombre jav_* crudo. */
export function toolLabel(tool: string | undefined): string {
  if (!tool) return "Paso";
  if (Object.hasOwn(TOOL_LABELS, tool)) return TOOL_LABELS[tool];
  return tool.startsWith("jav_") ? "Paso de Jav" : tool;
}

/**
 * Quita "(jav_x)" y "(`jav_x`)" (consumiendo el espacio previo) y sustituye "jav_x" / "`jav_x`" sueltos por «Etiqueta».
 * No toca los bloques ``` (tampoco uno aún sin cerrar, como durante el streaming) ni colapsa espacios en el resto.
 */
export function humanizeToolNames(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$))/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/[ \t]*\(\s*`?\bjav_\w+`?\s*\)/g, "")
            .replace(/`?\b(jav_\w+)`?/g, (_, name: string) => `«${toolLabel(name)}»`),
    )
    .join("");
}

/** Tipos de imagen admitidos, detectados por magic bytes (`imageInfo.ts`), nunca por extensión. */
export type AttachmentType = "png" | "jpeg" | "webp" | "gif";

export interface ChatAttachment {
  /** 32 hex del SHA-256 del contenido. */
  id: string;
  type: AttachmentType;
  width: number;
  height: number;
  bytes: number;
  /** Nombre limpio (`cleanAttachmentName`); es dato, no instrucciones. */
  name: string;
  /** `selection`: captura automática de la selección al enviar (spec 022 · D6). */
  source: AttachmentSource;
}

/** Lista blanca de orígenes de un adjunto. */
export const ATTACHMENT_SOURCES = ["upload", "capture", "selection"] as const;
export type AttachmentSource = (typeof ATTACHMENT_SOURCES)[number];

export function isAttachmentSource(x: unknown): x is AttachmentSource {
  return typeof x === "string" && (ATTACHMENT_SOURCES as readonly string[]).includes(x);
}

/** Máximo de imágenes por mensaje. */
export const MAX_ATTACHMENTS = 6;
/** Máximo por imagen subida. */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** Máximo de píxeles por lado. */
export const MAX_ATTACHMENT_SIDE = 8000;
/** Máximo por imagen colocada en el canvas (`attachment:` → `data:`). */
export const MAX_CANVAS_IMAGE_BYTES = 3 * 1024 * 1024;
/** Adjuntos que coloca un solo lote del canvas, sumados. */
export const MAX_CANVAS_BATCH_BYTES = 12 * 1024 * 1024;
/** Largo máximo del nombre de un adjunto. */
export const ATTACHMENT_NAME_MAX = 80;

export const ATTACHMENT_ID = /^[a-f0-9]{32}$/;

export const ATTACHMENT_EXT: Record<AttachmentType, "png" | "jpg" | "webp" | "gif"> = {
  png: "png",
  jpeg: "jpg",
  webp: "webp",
  gif: "gif",
};

/** URL de la miniatura servida por el editor: `/api/attachments/<id>.<ext>`. */
export function attachmentUrl(a: Pick<ChatAttachment, "id" | "type">): string {
  return `/api/attachments/${encodeURIComponent(a.id)}.${ATTACHMENT_EXT[a.type] ?? "png"}`;
}

/**
 * Lista blanca: letras, números, espacios y `._()-`, hasta 80 caracteres.
 * Sin separadores de ruta, control, emoji ni puntos o guiones al inicio. Si no queda nada, `imagen.{ext}`.
 */
export function cleanAttachmentName(name: string, type: AttachmentType): string {
  const ext = ATTACHMENT_EXT[type] ?? "png";
  let clean = String(name ?? "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N} ._()-]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/\.{2,}/g, ".")
    .trim();
  // Sin nombre antes de la extensión («.png»): no queda nada útil.
  if (!/[\p{L}\p{N}]/u.test(clean.replace(/\.[\p{L}\p{N}]{1,5}$/u, ""))) return `imagen.${ext}`;
  clean = clean.replace(/^[\s.-]+/, "");
  if (clean.length > ATTACHMENT_NAME_MAX) {
    const dot = clean.lastIndexOf(".");
    const tail = dot > 0 && clean.length - dot <= 6 ? clean.slice(dot) : "";
    clean = clean.slice(0, ATTACHMENT_NAME_MAX - tail.length).replace(/[\s.]+$/, "") + tail;
  }
  return /[\p{L}\p{N}]/u.test(clean) ? clean : `imagen.${ext}`;
}
