import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ThreadUsage } from "../../../src/core/agents/chat.ts";
import { modelContextTokens } from "../../../src/core/agents/settings.ts";
import {
  applyClaudeUsage,
  applyCodexUsage,
  contextLevel,
  costIsApprox,
  formatTokens,
  formatUsd,
  LEGACY_SESSION,
  MAX_USAGE_SESSIONS,
  parseUsage,
  threadCost,
  usageOf,
} from "../../../src/core/agents/usage.ts";

/**
 * Fixtures reales: salida de `claude -p --output-format stream-json --verbose` (2.1.316) y `codex exec --json`
 * (0.162.1) contra servidores locales que imitan las APIs (sin modelos de pago); el segundo de cada par reanuda la
 * misma sesión. Ver la cabecera de `src/core/agents/usage.ts`.
 */
const fixture = (name: string): unknown[] =>
  readFileSync(new URL(`../../fixtures/streams/${name}`, import.meta.url), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as unknown);

const claudeRun = (usage: ThreadUsage | undefined, name: string, role: "designer" | "critic" = "designer") => {
  const seen = new Set<string>();
  for (const ev of fixture(name)) usage = applyClaudeUsage(usage, ev, role, seen);
  return usage;
};

const codexRun = (usage: ThreadUsage | undefined, name: string, calls?: number) => {
  let session: string | undefined;
  for (const ev of fixture(name) as { type?: string; thread_id?: string }[]) {
    if (ev.type === "thread.started") session = ev.thread_id;
    usage = applyCodexUsage(usage, ev, "designer", { session, calls });
  }
  return usage;
};

test("fixtures: forma real de los streams", () => {
  const claude = fixture("claude-turn.jsonl") as { type: string; message?: { id: string; usage: { output_tokens: number } }; modelUsage?: Record<string, { contextWindow: number }> }[];
  const assistants = claude.filter((e) => e.type === "assistant");
  assert.equal(assistants.length, 2, "un mensaje con dos bloques llega en dos eventos");
  assert.equal(assistants[0]!.message!.id, assistants[1]!.message!.id);
  assert.equal(assistants[0]!.message!.usage.output_tokens, 1, "la salida del evento assistant es parcial (message_start)");
  assert.equal(claude.at(-1)!.modelUsage!["claude-sonnet-5-5"]!.contextWindow, 1_000_000);
  const codex = fixture("codex-resume.jsonl") as { type: string; usage?: Record<string, number> }[];
  assert.deepEqual(Object.keys(codex.find((e) => e.type === "turn.completed")!.usage!).sort(), [
    "cache_write_input_tokens", "cached_input_tokens", "input_tokens", "output_tokens", "reasoning_output_tokens",
  ]);
});

test("Claude: dos eventos del mismo message.id cuentan una vez y el result da el total exacto", () => {
  const seen = new Set<string>();
  let u: ThreadUsage | undefined;
  const [, a1, a2, result] = fixture("claude-turn.jsonl");
  u = applyClaudeUsage(u, a1, "designer", seen);
  u = applyClaudeUsage(u, a2, "designer", seen);
  assert.deepEqual([u!.inputTokens, u!.cachedTokens, u!.outputTokens], [5, 21_000, 1]);
  u = applyClaudeUsage(u, result, "designer", seen);
  assert.deepEqual([u!.inputTokens, u!.cachedTokens, u!.outputTokens], [5, 21_000, 40]);
  assert.equal(threadCost(u), 0.00491);
  assert.deepEqual(u!.context, { tokens: 21_006, role: "designer", model: "claude-sonnet-5-5", window: 1_000_000 });
});

test("Claude: la sesión reanudada no suma acumulados (coste ni tokens)", () => {
  const u = claudeRun(claudeRun(undefined, "claude-turn.jsonl"), "claude-resume.jsonl");
  // total_cost_usd 0,00491 y luego 0,01223 (incluye el anterior) → 0,01223, no 0,01714.
  assert.equal(threadCost(u), 0.01223);
  assert.deepEqual([u!.inputTokens, u!.cachedTokens, u!.outputTokens], [15, 62_000, 120]);
  assert.equal(u!.context!.tokens, 41_011, "contexto = última llamada");
});

test("Claude: coste 0,10 y luego 0,25 en la misma sesión → 0,25; un result a 0 no borra", () => {
  const seen = new Set<string>();
  let u = applyClaudeUsage(undefined, { type: "result", session_id: "s1", total_cost_usd: 0.1 }, "designer", seen);
  u = applyClaudeUsage(u, { type: "result", session_id: "s1", total_cost_usd: 0.25 }, "designer", seen);
  assert.equal(threadCost(u), 0.25);
  u = applyClaudeUsage(u, { type: "result", session_id: "s1", total_cost_usd: 0, modelUsage: { m: { inputTokens: 0 } } }, "designer", seen);
  assert.equal(threadCost(u), 0.25);
});

test("Claude: Diseñador y Crítico con sesiones distintas suman; el contexto es del último que habló", () => {
  const seen = new Set<string>();
  let u = applyClaudeUsage(undefined, { type: "assistant", session_id: "d", message: { id: "m1", model: "claude-opus-5-5", usage: { input_tokens: 10, cache_read_input_tokens: 90_000, output_tokens: 5 } } }, "designer", seen);
  u = applyClaudeUsage(u, { type: "result", session_id: "d", total_cost_usd: 0.3, modelUsage: { "claude-opus-5-5": { inputTokens: 10, cacheReadInputTokens: 90_000, outputTokens: 500, contextWindow: 200_000 } } }, "designer", seen);
  u = applyClaudeUsage(u, { type: "assistant", session_id: "c", message: { id: "m2", model: "claude-opus-5-5", usage: { input_tokens: 4, cache_creation_input_tokens: 30_000, output_tokens: 2 } } }, "critic", seen);
  assert.equal(u!.context!.role, "critic");
  assert.equal(u!.context!.tokens, 30_006);
  assert.equal(u!.context!.window, 200_000, "misma ventana mientras no cambie el modelo");
  u = applyClaudeUsage(u, { type: "result", session_id: "c", total_cost_usd: 0.12, modelUsage: { "claude-opus-5-5": { inputTokens: 4, cacheCreationInputTokens: 30_000, outputTokens: 80, contextWindow: 200_000 } } }, "critic", seen);
  assert.equal(threadCost(u), 0.42);
  assert.deepEqual([u!.inputTokens, u!.cachedTokens, u!.outputTokens], [14, 120_000, 580]);
});

test("Claude: los eventos de subagentes cuentan tokens pero no mueven el contexto", () => {
  const seen = new Set<string>();
  let u = applyClaudeUsage(undefined, { type: "assistant", session_id: "s", parent_tool_use_id: null, message: { id: "a", usage: { input_tokens: 100 } } }, "designer", seen);
  u = applyClaudeUsage(u, { type: "assistant", session_id: "s", parent_tool_use_id: "toolu_1", message: { id: "b", usage: { input_tokens: 7 } } }, "designer", seen);
  assert.equal(u!.inputTokens, 107);
  assert.equal(u!.context!.tokens, 100);
});

test("contextWindow del stream gana a contextTokens del catálogo; sin ventana → pct null", () => {
  const withStream: ThreadUsage = { inputTokens: 0, cachedTokens: 0, outputTokens: 0, context: { tokens: 50_000, window: 100_000, role: "designer" } };
  assert.equal(contextLevel(withStream, 1_000_000).pct, 50);
  const noWindow: ThreadUsage = { ...withStream, context: { tokens: 50_000, role: "designer" } };
  assert.equal(contextLevel(noWindow, 200_000).pct, 25);
  assert.deepEqual(contextLevel(noWindow), { pct: null, tone: "ok" });
  assert.deepEqual(contextLevel(undefined, 100), { pct: null, tone: "ok" });
});

test("contextLevel: 79 / 80 / 95 % y por encima de 100", () => {
  const at = (tokens: number) => contextLevel({ inputTokens: 0, cachedTokens: 0, outputTokens: 0, context: { tokens, window: 1000, role: "designer" } });
  assert.deepEqual(at(799), { pct: 79, tone: "ok" });
  assert.deepEqual(at(800), { pct: 80, tone: "warn" });
  assert.deepEqual(at(949), { pct: 94, tone: "warn" });
  assert.deepEqual(at(950), { pct: 95, tone: "full" });
  assert.deepEqual(at(1500), { pct: 150, tone: "full" });
});

test("Codex: turn.completed es acumulado del hilo; al reanudar no se duplica", () => {
  const one = codexRun(undefined, "codex-turn.jsonl");
  assert.deepEqual([one!.inputTokens, one!.cachedTokens, one!.outputTokens], [900, 100, 10], "input_tokens incluye la caché");
  assert.equal(one!.context, undefined, "sin número de llamadas no se estima el contexto");
  const two = codexRun(one, "codex-resume.jsonl");
  assert.deepEqual([two!.inputTokens, two!.cachedTokens, two!.outputTokens], [2700, 300, 30]);
  assert.equal(threadCost(two), null, "Codex no informa coste");
});

test("Codex: contexto aprox. = entrada del turno / llamadas; ventana del catálogo", () => {
  const one = codexRun(undefined, "codex-turn.jsonl", 1);
  assert.deepEqual(one!.context, { tokens: 1000, role: "designer", approx: true });
  const two = codexRun(one, "codex-resume.jsonl", 2);
  assert.deepEqual(two!.context, { tokens: 1000, role: "designer", approx: true }, "(3000 − 1000) / 2");
  assert.equal(contextLevel(two, modelContextTokens("codex", "gpt-6-luna")).pct, 0);
  assert.equal(contextLevel({ ...two!, context: { ...two!.context!, tokens: 240_000 } }, modelContextTokens("codex", "gpt-6-luna")).tone, "warn");
});

test("Codex: sesiones distintas suman; un total menor es una cuenta nueva", () => {
  let u = applyCodexUsage(undefined, { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 0, output_tokens: 5 } }, "designer", { session: "a" });
  u = applyCodexUsage(u, { type: "turn.completed", usage: { input_tokens: 50, cached_input_tokens: 10, output_tokens: 2 } }, "critic", { session: "b" });
  assert.deepEqual([u!.inputTokens, u!.cachedTokens, u!.outputTokens], [140, 10, 7]);
  u = applyCodexUsage(u, { type: "turn.completed", usage: { input_tokens: 20, output_tokens: 1 } }, "designer", { session: "a" });
  assert.equal(u!.bySession!.a!.input, 20);
});

test("valores negativos, NaN, Infinity o de otro tipo se ignoran", () => {
  const seen = new Set<string>();
  let u = applyClaudeUsage(undefined, { type: "assistant", session_id: "s", message: { id: "x", usage: { input_tokens: -5, cache_read_input_tokens: Number.NaN, output_tokens: "9" } } }, "designer", seen);
  assert.deepEqual([u!.inputTokens, u!.cachedTokens, u!.outputTokens], [0, 0, 0]);
  u = applyClaudeUsage(u, { type: "result", session_id: "s", total_cost_usd: Number.POSITIVE_INFINITY }, "designer", seen);
  assert.equal(threadCost(u), null);
  assert.equal(applyCodexUsage(undefined, { type: "turn.completed", usage: { input_tokens: -1, output_tokens: Number.NaN } }, "designer"), undefined);
  assert.equal(applyClaudeUsage(undefined, null, "designer", seen), undefined);
  assert.equal(applyClaudeUsage(undefined, { type: "system", subtype: "init" }, "designer", seen), undefined);
});

test("ids de sesión raros no se usan como clave (ni __proto__)", () => {
  const u = applyClaudeUsage(undefined, { type: "result", session_id: "__proto__", total_cost_usd: 1 }, "designer", new Set());
  assert.deepEqual(Object.keys(u!.costBySession!), ["sin-sesion"]);
  assert.equal(Object.getPrototypeOf(u!.costBySession), Object.prototype);
});

test("no muta el usage que recibe", () => {
  const before: ThreadUsage = { inputTokens: 1, cachedTokens: 0, outputTokens: 0, bySession: { s: { input: 1, cached: 0, output: 0 } } };
  const snapshot = structuredClone(before);
  applyClaudeUsage(before, { type: "assistant", session_id: "s", message: { id: "n", usage: { input_tokens: 5 } } }, "designer", new Set());
  assert.deepEqual(before, snapshot);
});

test(`como mucho ${MAX_USAGE_SESSIONS} sesiones por hilo`, () => {
  let u: ThreadUsage | undefined;
  for (let i = 0; i < MAX_USAGE_SESSIONS + 5; i++) u = applyCodexUsage(u, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 0 } }, "designer", { session: `s${i}` });
  assert.equal(Object.keys(u!.bySession!).length, MAX_USAGE_SESSIONS);
});

test("hilos antiguos: costUsd → costBySession.legacy, aprox.", () => {
  const u = usageOf({ costUsd: 0.37 });
  assert.equal(threadCost(u), 0.37);
  assert.ok(costIsApprox(u));
  assert.equal(usageOf({}), undefined);
  assert.equal(usageOf({ costUsd: 0 }), undefined);
  const next = applyClaudeUsage(u, { type: "result", session_id: "s", total_cost_usd: 0.1 }, "designer", new Set());
  assert.equal(threadCost(next), 0.47);
  assert.ok(Object.hasOwn(next!.costBySession!, LEGACY_SESSION));
  const fresh = usageOf({ usage: { inputTokens: 1, cachedTokens: 0, outputTokens: 0 }, costUsd: 9 });
  assert.ok(!costIsApprox(fresh));
});

test("parseUsage: valida lo leído del disco", () => {
  const parsed = parseUsage({
    inputTokens: 999,
    bySession: { a: { input: 10, cached: 5, output: 1 }, "../x": { input: 1 }, b: { input: -1, cached: "2", output: 3 } },
    costBySession: { a: 0.2, b: Number.NaN, legacy: 0.1 },
    context: { tokens: 12, window: 100, role: "critic", approx: true, extra: 1 },
    junk: true,
  });
  assert.deepEqual(parsed, {
    inputTokens: 10,
    cachedTokens: 5,
    outputTokens: 4,
    bySession: { a: { input: 10, cached: 5, output: 1 }, b: { input: 0, cached: 0, output: 3 } },
    costBySession: { a: 0.2, legacy: 0.1 },
    context: { tokens: 12, window: 100, role: "critic", approx: true },
  });
  assert.equal(parseUsage(null), undefined);
  assert.equal(parseUsage({ context: { tokens: 1, role: "admin" } }), undefined);
  assert.equal(JSON.stringify(parseUsage(JSON.parse('{"costBySession":{"__proto__":1}}'))), undefined);
});

test("formatTokens", () => {
  assert.equal(formatTokens(0), "0");
  assert.equal(formatTokens(850), "850");
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(1000), "1 k");
  assert.equal(formatTokens(1500), "1,5 k");
  assert.equal(formatTokens(76_400), "76 k");
  assert.equal(formatTokens(999_600), "1 M");
  assert.equal(formatTokens(1_234_567), "1,2 M");
  assert.equal(formatTokens(250_000_000), "250 M");
  assert.equal(formatTokens(Number.NaN), "0");
});

test("formatUsd", () => {
  assert.equal(formatUsd(0.42), "0,42 US$");
  assert.equal(formatUsd(0.004), "< 0,01 US$");
  assert.equal(formatUsd(0), "0,00 US$");
  assert.equal(formatUsd(12.3), "12,30 US$");
  assert.equal(formatUsd(12_345.5), "12.345,50 US$");
});

test("una sesión llamada como una clave de Object.prototype no entra como clave (el estado privado no la leería)", () => {
  const seen = new Set<string>();
  let u = applyClaudeUsage(undefined, { type: "assistant", session_id: "constructor", message: { id: "m1", usage: { input_tokens: 10, output_tokens: 2 } } }, "designer", seen);
  u = applyClaudeUsage(u, { type: "result", session_id: "constructor", total_cost_usd: 0.2 }, "designer", seen);
  assert.ok(u);
  assert.ok(!Object.hasOwn(u.bySession ?? {}, "constructor"));
  assert.ok(!Object.hasOwn(u.costBySession ?? {}, "constructor"));
  assert.equal(threadCost(u), 0.2);
  const parsed = parseUsage({ inputTokens: 1, cachedTokens: 0, outputTokens: 1, bySession: { constructor: { input: 1, cached: 0, output: 1 } }, costBySession: { constructor: 1 } });
  assert.ok(!Object.hasOwn(parsed?.bySession ?? {}, "constructor"));
  assert.ok(!Object.hasOwn(parsed?.costBySession ?? {}, "constructor"));
});
