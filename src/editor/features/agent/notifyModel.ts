/**
 * Avisos al terminar un encargo (spec 022 · D3). Puro: `useAgentNotifications` guarda la instantánea, llama a
 * `detectFinished` con cada cambio de `threads` y decide con `deliveryFor` si pinta un aviso en la app, una
 * notificación del sistema o nada.
 *
 * Reglas: solo avisa un hilo que pasa de `running` a `idle`/`error` en esta sesión (los que ya estaban parados
 * al conectar no); nunca si lo paró la persona («Detenido») o se interrumpió para cambiar de rumbo, ni si su cola
 * sigue (el encargo continúa). En un grupo, un único aviso cuando ya no trabaja ninguno. El cuerpo de la
 * notificación es solo el título de la conversación (lo escribió la persona); nunca texto del agente. En grupos lanzados
 * por MCP y en hilos del juez el título sale de texto de un agente externo, así que el cuerpo es genérico (se ve en
 * la pantalla de bloqueo).
 */
import type { ChatThread } from "../../../core/agents/chat.ts";
import { trimName } from "../../lib/deletion.ts";

type Threads = Record<string, ChatThread> | readonly ChatThread[];
const list = (threads: Threads): ChatThread[] => (Array.isArray(threads) ? [...threads] : Object.values(threads));

/** Lo mínimo que se recuerda de cada hilo entre cambios (sin `items`). */
export interface ThreadBrief {
  status: ChatThread["status"];
  groupId?: string;
}

/** Estado anterior por id de hilo. `null` = aún no se ha visto ninguna lista (primera conexión). */
export type NotifySnapshot = ReadonlyMap<string, ThreadBrief>;

export type NoticeKind = "done" | "plan" | "error" | "group";

export interface AgentNotice {
  kind: NoticeKind;
  /** `threadId` o `groupId`: un aviso por clave. */
  key: string;
  /** Hilo que abre «Ver»/«Revisar» o el clic en la notificación (en grupo, el último que terminó). */
  threadId: string;
  /** Hilos que cuentan como «a la vista» (el hilo, o todos los del grupo). */
  threadIds: string[];
  /** Título de la notificación del sistema: «Nova terminó», «Los 3 agentes terminaron · 1 con error». */
  title: string;
  /** Cuerpo de la notificación: el título de la conversación, o un texto genérico (grupo MCP, juez). */
  body: string;
  /** Texto del aviso en la app: «Nova terminó · «Login móvil»». */
  message: string;
  action: "Ver" | "Revisar";
  /** `tag` de la notificación del sistema. */
  tag: string;
  /** `group` del aviso en la app. */
  toastGroup: string;
}

export const NOTICE_DURATION = 6000;
export const NOTICE_TITLE_MAX = 40;

/** Estados de cierre que no merecen aviso: lo paró la persona o se cortó para seguir con otro mensaje. */
const SILENT_STATUS = /^(Detenido|Interrumpido)/;

export function notifySnapshot(threads: Threads): Map<string, ThreadBrief> {
  const snap = new Map<string, ThreadBrief>();
  for (const t of list(threads)) snap.set(t.id, t.group ? { status: t.status, groupId: t.group.id } : { status: t.status });
  return snap;
}

/** Último ítem de estado justo al final del hilo (sin recorrer el resto). */
function silentEnd(thread: ChatThread): boolean {
  const last = thread.items.at(-1);
  return last?.kind === "status" && SILENT_STATUS.test(last.text);
}

/** La cola enviará el siguiente: el encargo sigue, no ha terminado. */
const continues = (t: ChatThread) => !!t.queue?.length && !t.queuePaused;

const agentOf = (t: ChatThread) => t.agentName || "El agente";
const titleOf = (t: ChatThread) => t.title?.trim() || "Conversación";

/** Cuerpo genérico para hilos cuyo título escribió un agente externo (MCP) o el juez. */
export const MCP_GROUP_BODY = "Agentes de un agente externo";
export const JUDGE_BODY = "Crítico de variantes";
export const LEAD_BODY = "Orquestador";

/** Cuerpo de la notificación: el título solo si lo escribió la persona. */
function bodyOf(t: ChatThread): string {
  if (t.judge) return t.judge.lead ? LEAD_BODY : JUDGE_BODY;
  if (t.group?.origin === "mcp") return MCP_GROUP_BODY;
  return titleOf(t);
}

function threadNotice(t: ChatThread): AgentNotice {
  const kind: NoticeKind = t.status === "error" ? "error" : t.pendingPlan?.ready ? "plan" : "done";
  const name = agentOf(t);
  const title = kind === "error" ? `${name} se detuvo por un error` : kind === "plan" ? `${name} tiene un plan listo` : `${name} terminó`;
  const body = bodyOf(t);
  return {
    kind,
    key: t.id,
    threadId: t.id,
    threadIds: [t.id],
    title,
    body,
    message: `${title} · «${trimName(body, NOTICE_TITLE_MAX)}»`,
    action: kind === "plan" ? "Revisar" : "Ver",
    tag: `jav-${t.id}`,
    toastGroup: `agent-done:${t.id}`,
  };
}

function groupNotice(groupId: string, members: ChatThread[], last: ChatThread): AgentNotice {
  const errors = members.filter((m) => m.status === "error").length;
  const n = members.length;
  const base = n === 1 ? `${agentOf(last)} terminó` : `Los ${n} agentes terminaron`;
  const title = errors ? `${base} · ${errors} con error` : base;
  const body = bodyOf(last);
  return {
    kind: "group",
    key: groupId,
    threadId: last.id,
    threadIds: members.map((m) => m.id),
    title,
    body,
    message: `${title} · «${trimName(body, NOTICE_TITLE_MAX)}»`,
    action: "Ver",
    tag: `jav-${groupId}`,
    toastGroup: `agent-done:${groupId}`,
  };
}

/**
 * Avisos que tocan al pasar de `prev` a `threads`, y la instantánea nueva para la próxima vez. Con `prev`
 * null (primera lista tras conectar) no avisa de nada: solo aprende el estado.
 */
export function detectFinished(prev: NotifySnapshot | null, threads: Threads): { notices: AgentNotice[]; snapshot: Map<string, ThreadBrief> } {
  const all = list(threads);
  const snapshot = notifySnapshot(all);
  if (!prev) return { notices: [], snapshot };

  const notices: AgentNotice[] = [];
  const finishedGroups = new Map<string, ChatThread>();
  for (const t of all) {
    const before = prev.get(t.id);
    if (before?.status !== "running" || t.status === "running") continue;
    // A team turn is an intermediate orchestration step; its panel owns completion.
    if (t.team || silentEnd(t) || continues(t)) continue;
    if (t.group) finishedGroups.set(t.group.id, t);
    else notices.push(threadNotice(t));
  }
  for (const [groupId, last] of finishedGroups) {
    const members = all.filter((m) => m.group?.id === groupId);
    // Aún trabaja alguno (o lo hará su cola): el aviso llega con el último.
    if (members.some((m) => m.status === "running" || continues(m))) continue;
    notices.push(groupNotice(groupId, members, last));
  }
  return { notices, snapshot };
}

/** Lo que el hook sabe de la pantalla en el momento del aviso. */
export interface ScreenState {
  /** Pestaña del inspector («design», «variables», «agent»). */
  tab: string;
  activeThread: string | null;
  /** `document.hidden`. */
  hidden: boolean;
  /** `document.hasFocus()`. */
  focused: boolean;
}

/** El hilo (o alguno del grupo) está abierto en la pestaña Agente de una ventana visible y con foco. */
export function onScreen(notice: Pick<AgentNotice, "threadIds">, screen: ScreenState): boolean {
  return screen.tab === "agent" && !!screen.activeThread && notice.threadIds.includes(screen.activeThread) && !screen.hidden && screen.focused;
}

export type NotifyPermission = "default" | "granted" | "denied" | "unsupported";

/**
 * Por dónde avisar. Campana apagada: por ningún sitio. Aviso en la app si el hilo no está a la vista;
 * notificación del sistema si la ventana está oculta o sin foco y el sistema la permite.
 */
export function deliveryFor(notice: Pick<AgentNotice, "threadIds">, screen: ScreenState, opts: { enabled: boolean; permission: NotifyPermission }): { toast: boolean; system: boolean } {
  if (!opts.enabled) return { toast: false, system: false };
  return {
    toast: !onScreen(notice, screen),
    system: (screen.hidden || !screen.focused) && opts.permission === "granted",
  };
}

export interface BellView {
  pressed: boolean;
  label: string;
  icon: "Bell" | "BellOff";
  /** `text-muted`: el sistema bloquea las notificaciones. */
  muted: boolean;
  /** `data-tip` (si difiere de `label`). */
  tip?: string;
}

export const BELL_TEXT = {
  on: "Avisarme al terminar",
  off: "No avisarme",
  denied: "El sistema bloquea las notificaciones de Jav; solo verás avisos dentro de la app",
} as const;

export function bellView(notify: boolean, permission: NotifyPermission): BellView {
  if (!notify) return { pressed: false, label: BELL_TEXT.off, icon: "BellOff", muted: false };
  if (permission === "denied") return { pressed: true, label: BELL_TEXT.on, icon: "BellOff", muted: true, tip: BELL_TEXT.denied };
  return { pressed: true, label: BELL_TEXT.on, icon: "Bell", muted: false };
}

/**
 * Pulsar la campana. Si el sistema aún no ha preguntado (`default`), el gesto se usa para pedir permiso y la
 * campana queda encendida (es lo que quiere quien la pulsa la primera vez con ella activa por defecto). Si no,
 * alterna.
 */
export function bellPress(notify: boolean, permission: NotifyPermission): { notify: boolean; requestPermission: boolean } {
  if (permission === "default") return { notify: true, requestPermission: true };
  return { notify: !notify, requestPermission: false };
}
