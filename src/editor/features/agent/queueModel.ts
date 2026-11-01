/**
 * Cola de mensajes del compositor (spec 022 · D5 y Experiencia 4). Puro: `QueueList` pinta `queueView`,
 * `Composer` decide el botón Enviar con `sendState` y el teclado con `composerKeyAction`. La cola vive en el
 * servidor (`ChatThread.queue`); aquí solo se deriva la vista y los textos.
 */
import { MAX_QUEUE, type ChatThread, type QueuedMessage } from "../../../core/agents/chat.ts";
import { isSkillName } from "../../../core/agents/skills.ts";

export { MAX_QUEUE };

export const QUEUE_TEXT = {
  queue: "Poner en cola",
  sendNow: "Enviar ya",
  remove: "Quitar de la cola",
  resume: "Reanudar",
  interrupted: "Interrumpido · cambio de rumbo",
  full: `Ya hay ${MAX_QUEUE} mensajes en cola; espera o quita alguno`,
  pausedRunning: "Cola en pausa: ya hay 6 agentes trabajando",
} as const;

/** Atajo de interrumpir según la plataforma. */
export const interruptKeys = (mac: boolean) => (mac ? "⌘↵" : "Ctrl+↵");

export interface QueueRow {
  id: string;
  /** 1, 2… */
  index: number;
  /** Una línea (saltos y espacios colapsados); la fila la trunca. */
  text: string;
  /** `data-tip` con el texto completo (null si cabe en la línea tal cual). */
  tip: string | null;
  skill?: string;
  /** Nº de imágenes adjuntas (0 = sin icono). */
  images: number;
  /** `aria-label` de «Enviar ya». */
  sendNowLabel: string;
}

export interface QueueView {
  paused: boolean;
  count: number;
  /** «En cola · 2» / «En pausa · 2». */
  header: string;
  /** Ayuda de 11 px (solo en cola activa). */
  help: string | null;
  rows: QueueRow[];
  full: boolean;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Vista de la cola del hilo; null si no hay nada en cola (no se pinta la lista). */
export function queueView(thread: Pick<ChatThread, "queue" | "queuePaused" | "agentName"> | undefined, opts: { mac?: boolean } = {}): QueueView | null {
  const queue = thread?.queue ?? [];
  if (!queue.length) return null;
  const paused = !!thread?.queuePaused;
  const name = thread?.agentName || "al agente";
  const rows = queue.slice(0, MAX_QUEUE).map((q, i): QueueRow => {
    const text = oneLine(q.text);
    const row: QueueRow = {
      id: q.id,
      index: i + 1,
      text,
      tip: text !== q.text.trim() || text.length > 60 ? q.text.trim() : null,
      images: q.attachments?.length ?? 0,
      sendNowLabel: `Interrumpir a ${name} y enviar este ya`,
    };
    if (isSkillName(q.skill)) row.skill = q.skill;
    return row;
  });
  return {
    paused,
    count: queue.length,
    header: `${paused ? "En pausa" : "En cola"} · ${queue.length}`,
    help: paused ? null : `Se envían al terminar. ${interruptKeys(opts.mac ?? true)} interrumpe y envía ya.`,
    rows,
    full: queue.length >= MAX_QUEUE,
  };
}

/** Quitar un mensaje para reescribirlo (editar no existe: se quita y vuelve al compositor). */
export function takeBack(item: Pick<QueuedMessage, "text" | "skill">): { text: string; skill: string | null } {
  return { text: item.text, skill: isSkillName(item.skill) ? item.skill : null };
}

/* ───────────── Botón Enviar ───────────── */

export interface SendInput {
  connected: boolean;
  /** El proveedor del hilo está instalado. */
  available: boolean;
  /** Alguna imagen de la bandeja sigue subiendo. */
  uploading: boolean;
  /** Captura de la selección en curso (D6). */
  capturing: boolean;
  /** El hilo trabaja: Enviar pone en cola. */
  running: boolean;
  text: string;
  skill?: string | null;
  /** Imágenes en la bandeja. */
  images: number;
  /** Mensajes ya en cola del hilo. */
  queued: number;
  /** El servidor está deteniendo al agente (interrumpir en curso). */
  stopping?: boolean;
}

export interface SendState {
  enabled: boolean;
  /** Qué hace el botón (y Enter): enviar o poner en cola. */
  mode: "send" | "queue";
  /** `data-tip` y `aria-label` del botón. */
  tip: string;
  /** Chip del atajo (solo habilitado). */
  key?: "↵";
  /** Spinner en el botón (captura). */
  busy: boolean;
}

/** Estado del botón Enviar con su motivo cuando no se puede (en orden de lo más útil de saber). */
export function sendState(s: SendInput): SendState {
  const mode = s.running ? "queue" : "send";
  const off = (tip: string, busy = false): SendState => ({ enabled: false, mode, tip, busy });
  if (s.capturing) return off("Capturando la selección…", true);
  if (!s.connected) return off("Sin conexión con Jav");
  if (!s.available) return off("No disponible");
  if (s.uploading) return off("Esperando a que suban las imágenes");
  if (!s.text.trim() && !isSkillName(s.skill)) return off(s.images ? "Escribe un mensaje para enviar las imágenes" : "Escribe un mensaje");
  if (s.stopping) return off("El agente se está deteniendo; espera un momento");
  if (s.running && s.queued >= MAX_QUEUE) return off(QUEUE_TEXT.full);
  return { enabled: true, mode, tip: s.running ? QUEUE_TEXT.queue : "Enviar", key: "↵", busy: false };
}

/* ───────────── Teclado ───────────── */

export type ComposerKeyAction = "send" | "queue" | "interrupt" | null;

/**
 * Enter en el área de texto: enviar (parado) o poner en cola (trabajando). ⌘↵ / Ctrl+↵ con el agente
 * trabajando: interrumpir y enviar; parado, es un envío normal. Mayús+Enter (salto de línea) y la composición
 * de un IME no hacen nada. `mac` decide si el modificador es ⌘ o Ctrl.
 */
export function composerKeyAction(
  e: { key: string; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; isComposing?: boolean },
  running: boolean,
  mac: boolean,
): ComposerKeyAction {
  if (e.key !== "Enter" || e.isComposing || e.shiftKey || e.altKey) return null;
  const mod = mac ? e.metaKey : e.ctrlKey;
  const other = mac ? e.ctrlKey : e.metaKey;
  if (other) return null;
  if (mod) return running ? "interrupt" : "send";
  return running ? "queue" : "send";
}
