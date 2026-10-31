/**
 * Vista de un grupo de Variantes (spec 019 · «Barra del grupo en Variantes», «Selector de variante», menú
 * contextual). Puro (sin React ni store): `GroupBar`, `VariantPicker` y el menú contextual pintan lo que sale de
 * aquí. Todo se deriva de los hilos (`groupOf`, `judgeOf`): las notas no se guardan aparte.
 */
import type { ChatThread } from "../../../core/agents/chat.ts";
import { MAX_RUNNING_GROUP_AGENTS } from "../../../core/agents/group.ts";
import { ARCHIVE_PAGE, PICK_MISSING, type Judgement, type PickAction } from "../../../core/agents/variants.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import type { Toast } from "../../state/toasts.ts";
import { groupOf, judgeOf, scoreLabel, type GroupMember, type GroupView, type JudgeState } from "./groupModel.ts";

export { scoreLabel };

type Threads = Record<string, ChatThread> | readonly ChatThread[];
const list = (threads: Threads): ChatThread[] => (Array.isArray(threads) ? [...threads] : Object.values(threads));

export const WAIT_MEMBERS = "Espera a que terminen o detenlos";
export const WAIT_JUDGE = "El Crítico está puntuando; espera o detenlo";
export const JUDGE_BUSY = "El Crítico ya está puntuando";
export const OFFLINE = "Sin conexión con el servidor";
export const JUDGE_TIP = "Que el Crítico compare las variantes y recomiende una";
export const PICKING = "Aplicando…";

/**
 * Crítico de variantes del grupo `groupId`, con el juicio leído de su última respuesta (`parseJudgement`
 * contra los nombres de los miembros). null si el grupo no tiene juez.
 */
export function judgeView(threads: Threads, groupId: string): JudgeState | null {
  const names = list(threads)
    .filter((t) => t.group?.id === groupId)
    .sort((a, b) => a.group!.index - b.group!.index)
    .map((t) => t.agentName ?? `Agente ${t.group!.index + 1}`);
  return judgeOf(threads, groupId, names);
}

/** «Puntuar» o, si el grupo ya tiene Crítico, «Volver a puntuar». */
export const judgeActionLabel = (view: Pick<GroupView, "variant">): string => (view.variant?.judge ? "Volver a puntuar" : "Puntuar");

/** Miembros que trabajan (sin contar al Crítico). */
const membersRunning = (view: Pick<GroupView, "members">) => view.members.some((m) => m.state === "running");
const judgeRunning = (view: Pick<GroupView, "variant">) => view.variant?.judge?.state === "running";

/**
 * «Puntuar» se ofrece en Variantes sin nadie trabajando (ni el Crítico) y con al menos 2 variantes terminadas
 * (solo las `done` entran en la comparación).
 */
export function canJudge(view: Pick<GroupView, "mode" | "members" | "variant">): boolean {
  if (view.mode !== "variants" || !view.variant) return false;
  if (membersRunning(view) || judgeRunning(view)) return false;
  return view.members.filter((m) => m.state === "done").length >= 2;
}

export interface JudgeContext {
  connected: boolean;
  /** `runningGroupCount(threads)`: hilos de grupo y Críticos trabajando. */
  runningGrouped: number;
}

/** Motivo por el que «Puntuar» no está disponible (aria-disabled) o null. Orden de la spec: tope, conexión. */
export function judgeBlocker(view: Pick<GroupView, "variant">, ctx: JudgeContext): string | null {
  if (judgeRunning(view)) return JUDGE_BUSY;
  if (ctx.runningGrouped >= MAX_RUNNING_GROUP_AGENTS) {
    return `Ya hay ${MAX_RUNNING_GROUP_AGENTS} agentes trabajando en paralelo; detén alguno para lanzar más`;
  }
  if (!ctx.connected) return OFFLINE;
  return null;
}

/**
 * Motivo por el que no se puede elegir ahora (V7) o null: sin conexión, miembros trabajando, Crítico puntuando.
 * `connected` se omite donde solo importa el grupo (botón «Elegir», que abre el selector sin red).
 */
export function pickBlocker(view: Pick<GroupView, "members" | "variant">, connected = true): string | null {
  if (!connected) return OFFLINE;
  if (membersRunning(view)) return WAIT_MEMBERS;
  if (judgeRunning(view)) return WAIT_JUDGE;
  return null;
}

// ── Selector de variante ─────────────────────────────────────────────

export interface PickOption {
  threadId: string;
  zoneId: string;
  name: string;
  /** Dirección o estilo (la etiqueta del chip). */
  label: string;
  /** «Nova · Dos columnas». */
  zoneName: string;
  colorVar: string;
  state: GroupMember["state"];
  score?: number;
  recommended: boolean;
  picked: boolean;
  /** Motivo de `aria-disabled` (su frame ya no existe) o null. */
  disabled: string | null;
}

/** Filas del selector en orden de `index`; las que no tienen frame en el documento, desactivadas con su motivo. */
export function pickOptions(view: Pick<GroupView, "members">, doc: JavDocument | null): PickOption[] {
  return view.members.map((m) => {
    const option: PickOption = {
      threadId: m.threadId,
      zoneId: m.zoneId,
      name: m.name,
      label: m.label,
      zoneName: m.zoneName,
      colorVar: m.colorVar,
      state: m.state,
      recommended: !!m.recommended,
      picked: !!m.picked,
      disabled: doc && locate(doc, m.zoneId) ? null : PICK_MISSING,
    };
    if (m.score !== undefined) option.score = m.score;
    return option;
  });
}

/**
 * Variante marcada al abrir el selector (su `zoneId`): la recomendada; si no hay juicio, la del hilo abierto si
 * es una variante; si no, la primera terminada; si no, la primera que se pueda elegir. Con `options`, las filas
 * desactivadas no se preseleccionan.
 */
export function defaultPick(view: Pick<GroupView, "members">, activeThreadId: string | null | undefined, options?: readonly PickOption[]): string | null {
  const enabled = (zoneId: string) => !options || options.some((o) => o.zoneId === zoneId && !o.disabled);
  const ok = view.members.filter((m) => enabled(m.zoneId));
  return (
    ok.find((m) => m.recommended)?.zoneId ??
    ok.find((m) => m.threadId === activeThreadId)?.zoneId ??
    ok.find((m) => m.state === "done")?.zoneId ??
    ok[0]?.zoneId ??
    null
  );
}

/**
 * Línea del Crítico bajo la lista cuando la marcada es la recomendada: «Crítico: <motivo>», o, si se dedujo por la
 * mejor nota, «Crítico: no dijo cuál recomienda; esta tiene la mejor nota». null en los demás casos.
 */
export function judgeReasonLine(judgement: Judgement | null | undefined, name: string): string | null {
  if (!judgement || judgement.recommended !== name) return null;
  if (judgement.inferred) return "Crítico: no dijo cuál recomienda; esta tiene la mejor nota";
  const reason = judgement.scores.find((s) => s.name === name)?.reason;
  return reason ? `Crítico: ${reason}` : null;
}

/** Ayuda del selector según lo que se hará con las demás y si el original sigue en el documento. */
export function pickHelp(action: PickAction, sourceName: string, sourceExists: boolean): string {
  if (!sourceExists) return `«${sourceName}» ya no existe: la elegida se queda donde está.`;
  return action === "delete"
    ? `Ocupa el lugar de «${sourceName}». El original y las demás se borran. Se deshace con ⌘Z.`
    : `Ocupa el lugar de «${sourceName}». El original y las demás pasan a la página «${ARCHIVE_PAGE}». Se deshace con ⌘Z.`;
}

/** ¿Sigue el original en el documento? */
export const sourceExists = (view: Pick<GroupView, "variant">, doc: JavDocument | null): boolean =>
  !!view.variant && !!doc && !!locate(doc, view.variant.sourceId);

export const PICK_ACTION_OPTIONS: { value: PickAction; label: string }[] = [
  { value: "archive", label: "Archivar" },
  { value: "delete", label: "Borrar" },
];

/** Botón primario: «Usar «Nova · Dos columnas»». */
export const pickButtonLabel = (zoneName: string) => `Usar «${zoneName}»`;

// ── Menú contextual ──────────────────────────────────────────────────

export interface NodeVariant {
  groupId: string;
  threadId: string;
  zoneId: string;
  zoneName: string;
  /** Motivo para desactivar «Usar esta variante» (alguien trabaja) o null. */
  blocker: string | null;
}

/**
 * ¿Es `nodeId` el contenedor de una variante? Solo grupos de Variantes lanzados desde el editor (el editor no
 * elige en grupos MCP) y, si se da `docId`, de ese documento. null si no.
 */
export function variantOfNode(threads: Threads, nodeId: string, docId?: string): NodeVariant | null {
  const t = list(threads).find(
    (x) => x.group?.mode === "variants" && x.group.variant && x.group.origin === "editor" && x.group.zoneId === nodeId && (docId === undefined || x.group.docId === docId),
  );
  if (!t) return null;
  const view = groupOf(threads, t.id);
  const member = view?.members.find((m) => m.threadId === t.id);
  if (!view || !member) return null;
  return { groupId: view.id, threadId: t.id, zoneId: member.zoneId, zoneName: member.zoneName, blocker: pickBlocker(view) };
}

// ── Resultado ────────────────────────────────────────────────────────

/** Lo que devuelve `agent:picked` (V8). */
export interface PickResult {
  threadId: string;
  zoneId: string;
  action: PickAction;
  archived: number;
  deleted: number;
}

const variantsCount = (n: number) => `${n} ${n === 1 ? "variante" : "variantes"}`;

/**
 * Aviso tras elegir: «Usando «Nova · Dos columnas» · 2 variantes archivadas en «Variantes»» (o «· 2 variantes
 * borradas»). La acción «Deshacer» (el deshacer normal del documento) la pone quien lo muestra.
 * `archived`/`deleted` del servidor cuentan también el original (no es una variante): con `withOriginal`
 * (lo normal: el original existía al pedir) se descuenta. Quien pide lo sabe antes de enviar (`sourceExists`).
 */
export function pickToast(
  result: Pick<PickResult, "action" | "archived" | "deleted">,
  zoneName: string,
  withOriginal = true,
): Pick<Toast, "message" | "tone" | "duration" | "group"> {
  const raw = result.action === "delete" ? result.deleted : result.archived;
  const n = Math.max(0, raw - (withOriginal ? 1 : 0));
  let message = `Usando «${zoneName}»`;
  if (n > 0) {
    message +=
      result.action === "delete"
        ? ` · ${variantsCount(n)} ${n === 1 ? "borrada" : "borradas"}`
        : ` · ${variantsCount(n)} ${n === 1 ? "archivada" : "archivadas"} en «${ARCHIVE_PAGE}»`;
  }
  return { message, tone: "info", duration: 6000, group: "variant-pick" };
}
