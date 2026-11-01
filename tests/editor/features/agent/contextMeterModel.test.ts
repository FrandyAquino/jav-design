import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread, ThreadUsage } from "../../../../src/core/agents/chat.ts";
import { METER_NOTE, METER_NOTE_CODEX, METER_NOTE_NO_COST, METER_WARNING, meterView } from "../../../../src/editor/features/agent/contextMeterModel.ts";

type T = Pick<ChatThread, "usage" | "costUsd" | "provider" | "model">;
const usage = (extra: Partial<ThreadUsage> = {}): ThreadUsage => ({ inputTokens: 310_000, cachedTokens: 880_000, outputTokens: 42_000, ...extra });
const claude = (u: ThreadUsage | undefined, extra: Partial<T> = {}): T => ({ provider: "claude", model: "modelo-sin-catalogo", usage: u, ...extra });

test("sin uso ni coste antiguo: sin medidor", () => {
  assert.equal(meterView(claude(undefined)), null);
});

test("Claude con ventana: porcentaje, desglose y coste", () => {
  const v = meterView(claude(usage({ context: { tokens: 76_000, window: 200_000, role: "designer" }, costBySession: { s1: 0.3, s2: 0.12 } })))!;
  assert.equal(v.pct, 38);
  assert.equal(v.tone, "ok");
  assert.equal(v.short, "38 %");
  assert.equal(v.ring, 0.38);
  assert.equal(v.contextLine, "76 k de 200 k tokens (38 %)");
  assert.equal(v.contextApprox, false);
  assert.equal(v.totalLine, "1,2 M en total");
  assert.equal(v.breakdown, "Entrada 310 k · Caché 880 k · Salida 42 k");
  assert.equal(v.costLabel, "Coste estimado");
  assert.equal(v.costValue, "0,42 US$");
  assert.equal(v.ariaLabel, "Uso de la conversación: 38 % del contexto, 0,42 US$");
  assert.equal(v.warning, null);
  assert.equal(v.note, METER_NOTE);
});

test("sin ventana conocida: tokens en el botón y sin porcentaje", () => {
  const v = meterView(claude(usage({ context: { tokens: 76_400, role: "designer" } })))!;
  assert.equal(v.pct, null);
  assert.equal(v.short, "76 k");
  assert.equal(v.ring, 0);
  assert.equal(v.contextLine, "76 k tokens");
  assert.equal(v.costValue, "Sin datos todavía");
  assert.equal(v.note, METER_NOTE_NO_COST);
  assert.doesNotMatch(v.note, /suscripción/);
  assert.equal(v.ariaLabel, "Uso de la conversación: 76 k tokens de contexto");
});

test("tonos: 80 % avisa, 95 % lleno; más de 100 % llena el anillo y dice el valor real", () => {
  const at = (tokens: number) => meterView(claude(usage({ context: { tokens, window: 100_000, role: "designer" } })))!;
  assert.equal(at(79_000).tone, "ok");
  assert.equal(at(80_000).tone, "warn");
  assert.equal(at(80_000).warning, METER_WARNING);
  assert.equal(at(95_000).tone, "full");
  const over = at(130_000);
  assert.equal(over.ring, 1);
  assert.equal(over.short, "130 %");
});

test("Codex: «Codex no lo informa» y contexto aprox.", () => {
  const v = meterView({ provider: "codex", model: "x", usage: usage({ context: { tokens: 50_000, window: 100_000, role: "designer", approx: true } }) })!;
  assert.equal(v.costLabel, "Coste");
  assert.equal(v.costValue, "Codex no lo informa");
  assert.equal(v.contextApprox, true);
  assert.match(v.ariaLabel, /Codex no informa el coste$/);
  // Sin coste, la nota no habla de importes ni de cobros.
  assert.equal(v.note, METER_NOTE_CODEX);
  assert.doesNotMatch(v.note, /Estimado|suscripción|cobr/);
});

test("hilo antiguo con solo costUsd: coste aprox. sin contexto", () => {
  const v = meterView(claude(undefined, { costUsd: 0.5 }))!;
  assert.equal(v.costValue, "0,50 US$");
  assert.equal(v.costApprox, true);
  assert.equal(v.note, METER_NOTE);
  assert.equal(v.contextLine, null);
  assert.equal(v.short, "");
});
