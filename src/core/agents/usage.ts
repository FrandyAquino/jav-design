/**
 * Uso de una conversación (spec 022 · D1): tokens, contexto ocupado y coste, leídos solo de los streams.
 *
 * Lo comprobado con los CLI instalados (Claude Code 2.1.316 y codex-cli 0.162.1, contra servidores falsos locales;
 * las salidas están en `tests/fixtures/streams/`):
 * - Claude: cada bloque de un mensaje llega como un evento `assistant` con el **mismo** `message.id` y el mismo
 *   `usage`, que es el de `message_start`: la entrada y la caché son exactas, pero `output_tokens` es parcial (1).
 *   El `result` trae `total_cost_usd` y `modelUsage[modelo]` (con `contextWindow`) **acumulados por sesión**: al
 *   reanudar con `--resume` incluyen lo de las llamadas anteriores.
 * - Codex: `turn.completed.usage` es el total **acumulado del hilo** (también tras `exec resume`), e `input_tokens`
 *   incluye `cached_input_tokens`. No trae coste, ni ventana, ni el uso de la última llamada.
 *
 * Por eso se guarda el último total por sesión (`bySession`, `costBySession`) y las cifras del hilo son su suma.
 * Todo es puro: devuelve un `ThreadUsage` nuevo y no toca el que recibe.
 */
import type { AgentRole, ChatThread, SessionTokens, ThreadUsage } from "./chat.ts";
import { RESERVED_KEYS } from "../model/safe.ts";

/** Clave de `costBySession` con el `costUsd` de un hilo antiguo (sumaba acumulados: se muestra «aprox.»). */
export const LEGACY_SESSION = "legacy";
/** Clave para eventos sin id de sesión. */
export const NO_SESSION = "sin-sesion";
/** Sesiones que se recuerdan por hilo; las que llegan después no se cuentan (un hilo usa una o dos por rol). */
export const MAX_USAGE_SESSIONS = 64;
/** Ids de sesión de los CLI (uuid y similares). Sin `_`, así nunca es `__proto__`. */
const SESSION_KEY = /^[A-Za-z0-9.:-]{1,128}$/;

/** Umbrales del medidor (D2). */
export const CONTEXT_WARN_PCT = 80;
export const CONTEXT_FULL_PCT = 95;

type Json = Record<string, unknown>;

const isObj = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);
/** Número del stream utilizable: finito y ≥ 0; si no, null (el campo se ignora). */
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);
// Las claves de sesión son claves de objeto en el estado privado del chat, cuyo lector rechaza `constructor` y
// `__proto__` (`chatRecoveryStorage.ts`): aceptarlas aquí guardaría un historial que luego no deja arrancar.
const validSessionKey = (x: string): boolean => SESSION_KEY.test(x) && !RESERVED_KEYS.has(x);
const sessionKey = (x: unknown): string => (typeof x === "string" && validSessionKey(x) ? x : NO_SESSION);

function emptyUsage(): ThreadUsage {
  return { inputTokens: 0, cachedTokens: 0, outputTokens: 0 };
}

function copy(usage: ThreadUsage | undefined): ThreadUsage {
  const u = usage ?? emptyUsage();
  const next: ThreadUsage = { inputTokens: u.inputTokens, cachedTokens: u.cachedTokens, outputTokens: u.outputTokens };
  if (u.bySession) next.bySession = Object.fromEntries(Object.entries(u.bySession).map(([k, v]) => [k, { ...v }]));
  if (u.costBySession) next.costBySession = { ...u.costBySession };
  if (u.context) next.context = { ...u.context };
  return next;
}

/** Recalcula las sumas del hilo desde `bySession`. */
function sumSessions(u: ThreadUsage): ThreadUsage {
  if (!u.bySession) return u;
  let input = 0, cached = 0, output = 0;
  for (const s of Object.values(u.bySession)) {
    input += s.input;
    cached += s.cached;
    output += s.output;
  }
  u.inputTokens = input;
  u.cachedTokens = cached;
  u.outputTokens = output;
  return u;
}

/** Hueco para la sesión `key` (null si ya hay `MAX_USAGE_SESSIONS` y es nueva). */
function slot(u: ThreadUsage, key: string): SessionTokens | null {
  u.bySession ??= {};
  if (Object.hasOwn(u.bySession, key)) return u.bySession[key]!;
  if (Object.keys(u.bySession).length >= MAX_USAGE_SESSIONS) return null;
  return (u.bySession[key] = { input: 0, cached: 0, output: 0 });
}

const maxInto = (s: SessionTokens, t: SessionTokens) => {
  s.input = Math.max(s.input, t.input);
  s.cached = Math.max(s.cached, t.cached);
  s.output = Math.max(s.output, t.output);
};

/** Entrada de `modelUsage` del modelo `model`: exacta, con sufijo (`modelo[1m]`) o la única que haya. */
function modelEntry(modelUsage: Json, model: string | undefined): Json | undefined {
  const entries = Object.entries(modelUsage).filter((e): e is [string, Json] => isObj(e[1]));
  if (model) {
    const exact = entries.find(([k]) => k === model) ?? entries.find(([k]) => k.startsWith(model));
    if (exact) return exact[1];
  }
  return entries.length === 1 ? entries[0]![1] : undefined;
}

/**
 * Suma un evento de `claude -p --output-format stream-json`. `seen` guarda los `message.id` ya contados en este
 * proceso (vive en memoria del runner, no se guarda): los eventos repetidos de un mismo mensaje cuentan una vez.
 * - `assistant`: suma la llamada a su sesión (provisional: la salida llega parcial) y, si es del agente principal
 *   (sin `parent_tool_use_id`), fija el contexto = entrada + caché + salida de esa llamada, con su rol.
 * - `result`: la sesión pasa a ser el máximo campo a campo entre lo sumado y `modelUsage` (acumulado exacto);
 *   `costBySession[sesión] = max(anterior, total_cost_usd)` (un resultado a 0 tras un fallo no borra nada) y la
 *   ventana del contexto sale de `modelUsage[modelo].contextWindow`.
 */
export function applyClaudeUsage(usage: ThreadUsage | undefined, ev: unknown, role: AgentRole, seen: Set<string>): ThreadUsage | undefined {
  if (!isObj(ev)) return usage;
  const key = sessionKey(ev.session_id);

  if (ev.type === "assistant") {
    const msg = isObj(ev.message) ? ev.message : undefined;
    const u = msg && isObj(msg.usage) ? msg.usage : undefined;
    if (!msg || !u) return usage;
    const call: SessionTokens = {
      input: num(u.input_tokens) ?? 0,
      cached: (num(u.cache_read_input_tokens) ?? 0) + (num(u.cache_creation_input_tokens) ?? 0),
      output: num(u.output_tokens) ?? 0,
    };
    const id = typeof msg.id === "string" && msg.id ? msg.id : null;
    const next = copy(usage);
    if (!id || !seen.has(id)) {
      if (id) seen.add(id);
      const s = slot(next, key);
      if (s) {
        s.input += call.input;
        s.cached += call.cached;
        s.output += call.output;
      }
    }
    if (ev.parent_tool_use_id === null || ev.parent_tool_use_id === undefined) {
      const model = typeof msg.model === "string" && msg.model ? msg.model.slice(0, 80) : undefined;
      const prev = next.context;
      const window = prev && prev.model === model && !prev.approx ? prev.window : undefined;
      next.context = { tokens: call.input + call.cached + call.output, role };
      if (model) next.context.model = model;
      if (window !== undefined) next.context.window = window;
    }
    return sumSessions(next);
  }

  if (ev.type === "result") {
    const next = copy(usage);
    const cost = num(ev.total_cost_usd);
    if (cost !== null) {
      next.costBySession ??= {};
      const prev = Object.hasOwn(next.costBySession, key) ? next.costBySession[key]! : 0;
      if (Object.hasOwn(next.costBySession, key) || Object.keys(next.costBySession).length < MAX_USAGE_SESSIONS) next.costBySession[key] = Math.max(prev, cost);
    }
    if (isObj(ev.modelUsage)) {
      const total: SessionTokens = { input: 0, cached: 0, output: 0 };
      let any = false;
      for (const m of Object.values(ev.modelUsage)) {
        if (!isObj(m)) continue;
        any = true;
        total.input += num(m.inputTokens) ?? 0;
        total.cached += (num(m.cacheReadInputTokens) ?? 0) + (num(m.cacheCreationInputTokens) ?? 0);
        total.output += num(m.outputTokens) ?? 0;
      }
      const s = any ? slot(next, key) : null;
      if (s) maxInto(s, total);
      const entry = next.context && !next.context.approx ? modelEntry(ev.modelUsage, next.context.model) : undefined;
      const window = entry ? num(entry.contextWindow) : null;
      if (next.context && window) next.context.window = window;
    }
    return sumSessions(next);
  }

  return usage;
}

/**
 * Suma un `turn.completed` de `codex exec --json`. Su `usage` es el acumulado del hilo de Codex, así que se
 * guarda el último por sesión (`opts.session`: el `thread_id` de `thread.started`); si baja, es una cuenta nueva.
 * Codex no informa la última llamada: con `opts.calls` (llamadas al modelo del turno ≈ herramientas + 1) el
 * contexto se estima como la entrada media por llamada del turno, marcado `approx`; sin `calls`, no se toca.
 */
export function applyCodexUsage(
  usage: ThreadUsage | undefined,
  ev: unknown,
  role: AgentRole,
  opts: { session?: string; calls?: number } = {},
): ThreadUsage | undefined {
  if (!isObj(ev) || ev.type !== "turn.completed" || !isObj(ev.usage)) return usage;
  const u = ev.usage;
  const input = num(u.input_tokens);
  const cachedRaw = num(u.cached_input_tokens) ?? 0;
  const output = num(u.output_tokens);
  if (input === null && output === null) return usage;
  const allIn = input ?? 0;
  const cached = Math.min(cachedRaw, allIn);
  const now: SessionTokens = { input: allIn - cached, cached, output: output ?? 0 };

  const next = copy(usage);
  const key = sessionKey(opts.session);
  const had = next.bySession && Object.hasOwn(next.bySession, key) ? { ...next.bySession[key]! } : null;
  const s = slot(next, key);
  if (!s) return sumSessions(next);
  const fresh = !had || allIn < had.input + had.cached || now.output < had.output;
  const turnInput = fresh ? allIn : allIn - (had.input + had.cached);
  if (fresh) Object.assign(s, now);
  else maxInto(s, now);

  const calls = opts.calls;
  if (typeof calls === "number" && Number.isFinite(calls) && calls >= 1 && turnInput > 0) {
    next.context = { tokens: Math.round(turnInput / Math.floor(calls)), role, approx: true };
  }
  return sumSessions(next);
}

/** Uso de un hilo; los antiguos con solo `costUsd` lo reciben como `costBySession.legacy` (se muestra «aprox.»). */
export function usageOf(thread: Pick<ChatThread, "usage" | "costUsd">): ThreadUsage | undefined {
  if (thread.usage) return thread.usage;
  const legacy = num(thread.costUsd);
  return legacy ? { ...emptyUsage(), costBySession: { [LEGACY_SESSION]: legacy } } : undefined;
}

/** Coste estimado del hilo: suma de sesiones; null si el proveedor no lo informa (Codex). */
export function threadCost(usage: ThreadUsage | undefined): number | null {
  const costs = usage?.costBySession ? Object.values(usage.costBySession) : [];
  if (!costs.length) return null;
  return Math.round(costs.reduce((a, b) => a + b, 0) * 1e6) / 1e6;
}

/** true si el coste incluye el de un historial antiguo (mal sumado antes de esta spec). */
export function costIsApprox(usage: ThreadUsage | undefined): boolean {
  return !!usage?.costBySession && Object.hasOwn(usage.costBySession, LEGACY_SESSION);
}

export type ContextTone = "ok" | "warn" | "full";

/**
 * Nivel de ocupación: `pct` entero (hacia abajo, puede pasar de 100) o null sin ventana conocida.
 * La ventana del stream gana; si no hay, `fallbackWindow` (`modelContextTokens` del catálogo).
 */
export function contextLevel(usage: ThreadUsage | undefined, fallbackWindow?: number): { pct: number | null; tone: ContextTone } {
  const ctx = usage?.context;
  const window = num(ctx?.window) || num(fallbackWindow) || null;
  if (!ctx || !window) return { pct: null, tone: "ok" };
  const pct = Math.floor((ctx.tokens / window) * 100);
  return { pct, tone: pct >= CONTEXT_FULL_PCT ? "full" : pct >= CONTEXT_WARN_PCT ? "warn" : "ok" };
}

/** Decimal en español sin ceros de más: 1.0 → «1», 1.25 → «1,3» (con `digits` 1). */
function decimal(n: number, digits: number): string {
  return n.toFixed(digits).replace(/\.?0+$/, "").replace(".", ",");
}

/** Tokens en corto: «850», «1 k», «1,5 k», «76 k», «1,2 M». */
export function formatTokens(n: number): string {
  const v = num(n) ?? 0;
  if (Math.round(v) < 1000) return String(Math.round(v));
  const k1 = Math.round(v / 100) / 10;
  if (k1 < 10) return `${decimal(k1, 1)} k`;
  const k = Math.round(v / 1000);
  if (k < 1000) return `${k} k`;
  const m1 = Math.round(v / 100_000) / 10;
  return m1 < 100 ? `${decimal(m1, 1)} M` : `${Math.round(v / 1_000_000)} M`;
}

/** Dólares: «0,42 US$», «12,30 US$»; menos de un centavo, «< 0,01 US$». */
export function formatUsd(n: number): string {
  const v = num(n) ?? 0;
  if (v > 0 && v < 0.01) return "< 0,01 US$";
  const [int, dec] = v.toFixed(2).split(".") as [string, string];
  const grouped = int.length > 4 ? int.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : int;
  return `${grouped},${dec} US$`;
}

/**
 * Valida un `usage` leído de `.agents.json` (dato del disco): solo números finitos ≥ 0, claves de sesión válidas y
 * como mucho `MAX_USAGE_SESSIONS`; lo que no cumple se descarta. Devuelve undefined si no queda nada útil.
 */
export function parseUsage(raw: unknown): ThreadUsage | undefined {
  if (!isObj(raw)) return undefined;
  const out = emptyUsage();
  if (isObj(raw.bySession)) {
    const by: Record<string, SessionTokens> = {};
    for (const [k, v] of Object.entries(raw.bySession)) {
      if (Object.keys(by).length >= MAX_USAGE_SESSIONS) break;
      if ((k !== NO_SESSION && !validSessionKey(k)) || !isObj(v)) continue;
      by[k] = { input: num(v.input) ?? 0, cached: num(v.cached) ?? 0, output: num(v.output) ?? 0 };
    }
    if (Object.keys(by).length) out.bySession = by;
  }
  if (out.bySession) sumSessions(out);
  else {
    out.inputTokens = num(raw.inputTokens) ?? 0;
    out.cachedTokens = num(raw.cachedTokens) ?? 0;
    out.outputTokens = num(raw.outputTokens) ?? 0;
  }
  if (isObj(raw.costBySession)) {
    const cost: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.costBySession)) {
      if (Object.keys(cost).length >= MAX_USAGE_SESSIONS) break;
      const n = num(v);
      if (n !== null && (k === NO_SESSION || validSessionKey(k))) cost[k] = n;
    }
    if (Object.keys(cost).length) out.costBySession = cost;
  }
  const c = raw.context;
  if (isObj(c) && num(c.tokens) !== null && typeof c.role === "string" && ["designer", "critic", "ui", "ux"].includes(c.role)) {
    out.context = { tokens: num(c.tokens)!, role: c.role as AgentRole };
    const w = num(c.window);
    if (w) out.context.window = w;
    if (typeof c.model === "string" && c.model) out.context.model = c.model.slice(0, 80);
    if (c.approx === true) out.context.approx = true;
  }
  const empty = !out.bySession && !out.costBySession && !out.context && !out.inputTokens && !out.cachedTokens && !out.outputTokens;
  return empty ? undefined : out;
}

/**
 * Uso de **una** llamada a un proveedor por API (Sprint 7 · R3), ya normalizado por su adaptador a partir de lo que
 * el proveedor informó: `input` sin caché, `cached` leída/escrita y `output` (con razonamiento si lo cuenta aparte).
 * Cada campo ausente en la respuesta llega como null y no se inventa; si no hay ninguno, el adaptador no emite uso.
 */
export interface ApiCallUsage {
  input: number | null;
  cached: number | null;
  output: number | null;
  /** Coste que informó el proveedor (OpenRouter `usage.cost`), nunca calculado aquí. */
  costUsd?: number;
}

/**
 * Suma una llamada de un proveedor por API a su sesión (`session`: id de la conversación de ese rol). A diferencia de
 * los CLI, cada llamada informa solo lo suyo, así que se **suma**. El contexto = entrada + caché + salida de la última
 * llamada (lo que el proveedor procesó y devolvió), con la ventana que indicó la persona en el perfil (`window`), si la
 * hay. Sin ningún número válido, devuelve `usage` intacto (el uso queda desconocido).
 */
export function applyApiUsage(
  usage: ThreadUsage | undefined,
  call: ApiCallUsage,
  role: AgentRole,
  opts: { session?: string; model?: string; window?: number } = {},
): ThreadUsage | undefined {
  const input = num(call.input);
  const cached = num(call.cached);
  const output = num(call.output);
  const cost = num(call.costUsd);
  if (input === null && cached === null && output === null && cost === null) return usage;
  const next = copy(usage);
  const key = sessionKey(opts.session);
  if (input !== null || cached !== null || output !== null) {
    const s = slot(next, key);
    if (s) {
      s.input += input ?? 0;
      s.cached += cached ?? 0;
      s.output += output ?? 0;
    }
    next.context = { tokens: (input ?? 0) + (cached ?? 0) + (output ?? 0), role };
    if (opts.model) next.context.model = opts.model.slice(0, 80);
    const window = num(opts.window);
    if (window) next.context.window = window;
  }
  if (cost !== null) {
    next.costBySession ??= {};
    const had = Object.hasOwn(next.costBySession, key);
    if (had || Object.keys(next.costBySession).length < MAX_USAGE_SESSIONS) next.costBySession[key] = Math.round(((had ? next.costBySession[key]! : 0) + cost) * 1e9) / 1e9;
  }
  return sumSessions(next);
}
