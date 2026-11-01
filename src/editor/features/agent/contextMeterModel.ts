import type { ChatThread } from "../../../core/agents/chat.ts";
import { modelContextTokens } from "../../../core/agents/settings.ts";
import { contextLevel, costIsApprox, formatTokens, formatUsd, threadCost, usageOf, type ContextTone } from "../../../core/agents/usage.ts";

/**
 * Lo que pinta el medidor de uso (spec 020 · D2) a partir del hilo: textos ya formateados y tono. Puro, para que
 * `ContextMeter.tsx` solo pinte. null = sin medidor (hilo sin `usage` ni coste antiguo).
 */
export interface MeterView {
  tone: ContextTone;
  /** Porcentaje entero (puede pasar de 100) o null sin ventana conocida. */
  pct: number | null;
  /** Fracción del anillo, recortada a 0…1 (≥ 100 % llena el anillo; el texto dice el valor real). */
  ring: number;
  /** Texto del botón: «38 %» o, sin ventana, «76 k» (vacío si no hay contexto). */
  short: string;
  ariaLabel: string;
  /** «76 k de 200 k tokens (38 %)» · «76 k tokens» · null sin contexto. */
  contextLine: string | null;
  /** El contexto es una estimación (Codex). */
  contextApprox: boolean;
  /** «1,2 M en total». */
  totalLine: string;
  /** «Entrada 310 k · Caché 880 k · Salida 42 k». */
  breakdown: string;
  /** «Coste estimado» (Claude) o «Coste» (sin dato del proveedor). */
  costLabel: string;
  /** «0,42 US$» · «Codex no lo informa» · «Sin datos todavía». */
  costValue: string;
  costApprox: boolean;
  /** Aviso de conversación llena (tono warn/full). */
  warning: string | null;
  /** Nota al pie: habla del coste solo si lo hay. */
  note: string;
}

/** Nota con coste: el importe lo estima el CLI. */
export const METER_NOTE = "Estimado por el CLI del agente; con tu suscripción puede no cobrarse aparte.";
/** Nota de Codex (sin coste): lo único que informa son tokens acumulados, y el contexto es aproximado. */
export const METER_NOTE_CODEX = "Tokens según el CLI de Codex; el contexto es aproximado.";
/** Nota sin coste todavía (Claude antes del primer total). */
export const METER_NOTE_NO_COST = "Tokens según el CLI del agente; el coste aparece al terminar un turno.";
export const METER_WARNING = "La conversación se está llenando: el agente puede olvidar lo del principio. Empieza una nueva para un encargo distinto.";

export function meterView(thread: Pick<ChatThread, "usage" | "costUsd" | "provider" | "model">): MeterView | null {
  const usage = usageOf(thread);
  if (!usage) return null;
  const ctx = usage.context;
  const fallback = modelContextTokens(thread.provider, ctx?.model ?? thread.model);
  const { pct, tone } = contextLevel(usage, fallback);
  const window = ctx?.window || fallback;
  const cost = threadCost(usage);
  const codex = thread.provider === "codex";

  const contextLine = !ctx ? null : pct !== null && window ? `${formatTokens(ctx.tokens)} de ${formatTokens(window)} tokens (${pct} %)` : `${formatTokens(ctx.tokens)} tokens`;
  const short = !ctx ? "" : pct !== null ? `${pct} %` : formatTokens(ctx.tokens);
  const total = usage.inputTokens + usage.cachedTokens + usage.outputTokens;
  const costValue = cost !== null ? formatUsd(cost) : codex ? "Codex no lo informa" : "Sin datos todavía";

  const aria: string[] = [];
  if (ctx) aria.push(pct !== null ? `${pct} % del contexto` : `${formatTokens(ctx.tokens)} tokens de contexto`);
  if (cost !== null) aria.push(formatUsd(cost));
  else if (codex) aria.push("Codex no informa el coste");

  return {
    tone,
    pct,
    ring: pct === null ? 0 : Math.min(1, Math.max(0, pct / 100)),
    short,
    ariaLabel: aria.length ? `Uso de la conversación: ${aria.join(", ")}` : "Uso de la conversación",
    contextLine,
    contextApprox: !!ctx?.approx || codex,
    totalLine: `${formatTokens(total)} en total`,
    breakdown: `Entrada ${formatTokens(usage.inputTokens)} · Caché ${formatTokens(usage.cachedTokens)} · Salida ${formatTokens(usage.outputTokens)}`,
    costLabel: cost !== null ? "Coste estimado" : "Coste",
    costValue,
    costApprox: costIsApprox(usage),
    warning: tone === "ok" ? null : METER_WARNING,
    note: cost !== null ? METER_NOTE : codex ? METER_NOTE_CODEX : METER_NOTE_NO_COST,
  };
}

/** Clase de color por tono (literal completa para Tailwind). */
export const TONE_TEXT: Record<ContextTone, string> = { ok: "text-muted", warn: "text-role-critic", full: "text-danger" };
