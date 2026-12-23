import assert from "node:assert/strict";
import { test } from "node:test";
import { CRITERIA } from "../../../src/core/agents/critique.ts";
import {
  NO_DETAIL,
  analyzeTranscripts,
  categorizeError,
  createJsonArraySplitter,
  errorDetail,
  maskError,
  segmentTurns,
} from "../../../src/core/agents/transcriptStats.ts";

let n = 0;
const at = (s: number) => new Date(Date.UTC(2026, 10, 10, 10, 0, s)).toISOString();
const item = (kind: string, extra: Record<string, unknown> = {}, s = n) => ({ id: ++n, kind, text: "", at: at(s), ...extra });
const user = (text = "SECRETO del usuario") => item("user", { text, role: "designer" });
const tool = (name: string, role: string, ok = true, text = "intención secreta", s?: number) =>
  item("tool", { tool: name, role, status: ok ? "done" : "error", text, ref: `r${n}` }, s);
const say = (role: string, text: string, s?: number) => item("assistant", { role, text }, s);
const status = (text: string, role = "critic") => item("status", { text, role });
const thread = (items: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({ id: "t", provider: "claude", model: "opus", title: "TÍTULO PRIVADO", status: "idle", items, sessions: {}, createdAt: at(0), updatedAt: at(0), ...extra });

const block = (score: number, findings: unknown[], verdict: string) =>
  `Revisión\n\n\`\`\`json\n${JSON.stringify({ scores: Object.fromEntries(CRITERIA.map((c) => [c, score])), findings, verdict })}\n\`\`\``;

test("segmenta turnos por mensaje del usuario, avisos de estado y cambio de rol", () => {
  const items = [user(), tool("jav_get_state", "designer"), say("designer", "x"), status("Revisión · ronda 1 de 3"), tool("jav_screenshot", "critic"), say("critic", "y"), user(), say("designer", "z")];
  const turns = segmentTurns(items.map((i) => ({ kind: i.kind, text: i.text, role: (i as { role?: string }).role })));
  assert.deepEqual(turns.map((t) => [t.role, t.items.length]), [["designer", 2], ["critic", 2], ["designer", 1]]);
});

test("cuenta herramientas, errores por categoría, reintentos y verificación del Diseñador", () => {
  const r = analyzeTranscripts([
    thread([
      user(),
      tool("jav_get_guidelines", "designer", true, "", 0),
      tool("jav_batch_design", "designer", false, 'Crear hero · Error: op[0]: página "Home" no existe; usa el id', 10),
      tool("jav_batch_design", "designer", true, "", 20),
      tool("jav_screenshot", "designer", true, "", 30),
      say("designer", "Listo", 40),
      user(),
      tool("jav_batch_design", "designer", false, "Añadir · Enviar y generar", 50),
      tool("jav_batch_design", "designer", true),
      tool("jav_audit_design", "designer"),
    ]),
  ]);
  const batch = r.tools.find((t) => t.tool === "jav_batch_design")!;
  assert.equal(batch.calls, 4);
  assert.equal(batch.errors, 2);
  assert.deepEqual(batch.categories.map((c) => c.category).sort(), [NO_DETAIL, "página inexistente"].sort());
  assert.equal(r.batch.failuresRetried, 2);
  assert.equal(r.batch.retrySucceeded, 2);
  assert.equal(r.batch.failuresAbandoned, 0);
  assert.equal(r.verification.designerTurnsWithBatch, 2);
  assert.equal(r.verification.screenshotAfterLastBatch, 1);
  assert.equal(r.verification.withAudit, 1);
  assert.equal(r.verification.guidelinesFirstRate, 0.5);
  assert.equal(r.errorsWithoutDetail.claude, 1);
  const g = r.groups.find((x) => x.role === "designer")!;
  assert.equal(g.turns, 2);
  assert.equal(g.turnSecondsMedian, 40);
});

test("una herramienta sin confirmar no cuenta como error, reintento logrado ni captura de verificación", () => {
  const open = (name: string) => ({ ...tool(name, "designer"), status: "unconfirmed" });
  const r = analyzeTranscripts([
    thread([user(), tool("jav_batch_design", "designer", false), open("jav_batch_design"), open("jav_screenshot")]),
  ]);
  assert.equal(r.tools.find((t) => t.tool === "jav_batch_design")!.errors, 1);
  assert.equal(r.tools.find((t) => t.tool === "jav_screenshot")!.errors, 0);
  assert.deepEqual([r.batch.failed, r.batch.failuresRetried, r.batch.retrySucceeded], [1, 1, 0]);
  assert.equal(r.verification.screenshotAfterLastBatch, 0);
});

test("la cadena de revisión vuelve a leer las críticas: estructuradas, sin bloque y aprobadas", () => {
  const r = analyzeTranscripts([
    thread([
      user(),
      tool("jav_batch_design", "designer"),
      status("Revisión · ronda 1 de 3"),
      tool("jav_screenshot", "critic"),
      say("critic", block(5, [{ severity: "alta", node: "a", problem: "p", fix: "f" }, { severity: "baja", node: "b", problem: "p", fix: "f" }], "CAMBIOS")),
      status("Corrección · ronda 1 de 3", "designer"),
      tool("jav_batch_design", "designer"),
      status("Revisión · ronda 2 de 3"),
      tool("jav_screenshot", "critic"),
      say("critic", "narración previa"),
      tool("jav_get_nodes", "critic"),
      say("critic", block(9, [], "APROBADO")),
      status("Revisión · ronda 3 de 3"),
      say("critic", "Todo bien.\nVEREDICTO: APROBADO"),
    ]),
  ]);
  assert.equal(r.review.rounds, 3);
  assert.equal(r.review.correctionRounds, 1);
  assert.equal(r.review.criticTurns, 3);
  assert.equal(r.review.structured, 2);
  assert.equal(r.review.legacyMissing, 1);
  assert.equal(r.review.approved, 2);
  assert.equal(r.review.avgScores.color, 7);
  assert.deepEqual(r.review.findingsBySeverity, { alta: 1, media: 0, baja: 1 });
  assert.equal(r.review.criticTurnsWithScreenshot, 2);
});

test("uso por modelo y por rol, coste solo cuando existe y --since filtra items", () => {
  const usage = { inputTokens: 0, cachedTokens: 0, outputTokens: 0, bySession: { s1: { input: 10, cached: 100, output: 5 }, old: { input: 1, cached: 0, output: 1 } }, costBySession: { s1: 0.5 } };
  const r = analyzeTranscripts([thread([user(), say("designer", "x")], { usage, sessions: { designer: "s1" } }), thread([user()], { provider: "codex", model: "m", usage: { bySession: { a: { input: 1, cached: 0, output: 1 } } } })]);
  const claude = r.usage.find((u) => u.provider === "claude")!;
  assert.equal(claude.inputTokens, 11);
  assert.equal(claude.costUsd, 0.5);
  assert.deepEqual(claude.byRole, { designer: 115, "sin asignar": 2 });
  assert.equal(r.usage.find((u) => u.provider === "codex")!.costUsd, null);

  const old = { ...thread([user(), say("designer", "x")]) };
  old.items = old.items.map((i) => ({ ...i, at: "2026-01-01T00:00:00.000Z" }));
  assert.equal(analyzeTranscripts([old], { since: "2026-11-01" }).threads, 0);
});

test("el informe nunca contiene textos, títulos ni ids del historial", () => {
  const r = analyzeTranscripts([
    thread([user("PROMPT_PRIVADO"), tool("jav_batch_design", "designer", false, "INTENT_PRIVADO · Error: algo raro con abc123def en el nodo"), say("designer", "RESPUESTA_PRIVADA")]),
    "basura",
    { items: "no" },
  ]);
  const out = JSON.stringify(r);
  for (const s of ["PROMPT_PRIVADO", "INTENT_PRIVADO", "RESPUESTA_PRIVADA", "TÍTULO PRIVADO", "abc123def"]) assert.ok(!out.includes(s), s);
  assert.equal(r.skippedThreads, 2);
});

test("errores: detalle solo si el sufijo parece error, máscara de ids/rutas/dígitos y categorías", () => {
  assert.equal(errorDetail("Hero · Enviar y generar"), undefined);
  assert.equal(errorDetail("Hero · Error: op[0]: x"), "Error: op[0]: x");
  assert.equal(errorDetail("Error: el editor no respondió"), "Error: el editor no respondió");
  assert.equal(categorizeError(undefined), NO_DETAIL);
  assert.equal(categorizeError('Error: el editor no respondió a "capture" a tiempo'), "editor sin respuesta (tiempo agotado)");
  assert.equal(categorizeError("Error: op[1]: node.children[0].overrides.x: Unrecognized key: \"foo\""), "clave no reconocida en props/overrides");
  const masked = maskError('nodo sv7u2q en node.children[3].fill "Hola" 1234 deadbeefcafe');
  assert.ok(!/\d/.test(masked) && !masked.includes("Hola") && !masked.includes("sv7u2q"), masked);
  assert.ok(maskError("x".repeat(500)).length <= 120);
});

test("varios lotes con verificación final no sugieren capturar cada sección", () => {
  const report = analyzeTranscripts([thread([
    user(), ...Array.from({ length: 4 }, () => tool("jav_batch_design", "designer")),
    tool("jav_screenshot", "designer"), tool("jav_audit_design", "designer"),
  ])]);
  assert.equal(report.verification.screenshotsPerBatch, 0.25);
  assert.deepEqual(report.recommendations, []);
});

test("las recomendaciones salen ordenadas y con cifras", () => {
  const items = [user()];
  for (let i = 0; i < 4; i++) items.push(tool("jav_batch_design", "designer", false, "a · Error: op[0]: página \"x\" no existe"), tool("jav_batch_design", "designer"));
  const r = analyzeTranscripts([thread(items), thread([user(), tool("jav_batch_design", "designer")]), thread([user(), tool("jav_batch_design", "designer")])]);
  assert.ok(r.recommendations.length > 0 && r.recommendations.length <= 10);
  assert.match(r.recommendations[0]!, /jav_batch_design falla 40 %.*página inexistente/);
  assert.ok(r.recommendations.some((t) => t.includes("jav_audit_design")));
});

test("el separador de arrays lee elementos por trozos, con cadenas y escapes", () => {
  const data = [{ a: "x]}\"[{", items: [1, [2]] }, { b: "\\" }, { c: "ñ" }];
  const text = JSON.stringify(data, null, 1);
  for (const size of [1, 3, 7, 1000]) {
    const got: unknown[] = [];
    const s = createJsonArraySplitter((j) => got.push(JSON.parse(j)));
    for (let i = 0; i < text.length; i += size) s.push(text.slice(i, i + size));
    s.end();
    assert.deepEqual(got, data, `trozos de ${size}`);
  }
  assert.throws(() => createJsonArraySplitter(() => {}).push("{}"), /no es un array/);
  assert.throws(() => { const s = createJsonArraySplitter(() => {}); s.push("[{\"a\":"); s.end(); }, /truncado/);
  assert.throws(() => createJsonArraySplitter(() => {}, 10).push(`[{"a":"${"x".repeat(50)}`), /tope/);
});

test("ops por lote: se leen del resumen «· N ops», también en lotes fallidos; sin ellas, null", () => {
  const r = analyzeTranscripts([
    thread([
      user(),
      tool("jav_batch_design", "designer", true, "Crear hero · 12 ops"),
      tool("jav_batch_design", "designer", false, "Ajustar · 1 op · op[0]: la capa «x» no existe"),
      tool("jav_batch_design", "designer", true, "sin recuento"),
    ]),
  ]);
  assert.equal(r.batch.opsPerCall, 6.5);
  assert.equal(r.tools.find((t) => t.tool === "jav_batch_design")!.categories.length, 1);
  const old = analyzeTranscripts([thread([user(), tool("jav_batch_design", "designer", true, "Hero")])]);
  assert.equal(old.batch.opsPerCall, null);
});

test('diagnósticos: agregados de evidencia real separados de heurísticas, sin huellas ni prompts', () => {
  const report = analyzeTranscripts([thread([user()], { turnDiagnostics: [
    { startedAt: at(0), outcome: 'success', verification: 'verified', durationMs: 300, tokenStatus: 'delta', promptHash: 'HUELLA PRIVADA', requestedModel: 'MODELO PRIVADO', prompt: 'PROMPT PRIVADO' },
    { startedAt: at(1), outcome: 'error', verification: 'stale', durationMs: 700, tokenStatus: 'reset' },
  ] })]);
  assert.equal(report.diagnostics.turns, 2);
  assert.equal(report.diagnostics.verification.verified, 1);
  assert.equal(report.diagnostics.verification.stale, 1);
  assert.equal(report.diagnostics.outcomes.error, 1);
  assert.equal(report.diagnostics.tokenDeltaTurns, 1);
  assert.equal(report.diagnostics.tokenResetTurns, 1);
  assert.equal(report.verification.designerTurnsWithBatch, 0);
  assert.doesNotMatch(JSON.stringify(report), /HUELLA PRIVADA|MODELO PRIVADO|PROMPT PRIVADO/);
  const legacy = analyzeTranscripts([thread([user(), tool('jav_screenshot', 'designer')])]);
  assert.equal(legacy.diagnostics.turns, 0);
});

test('diagnósticos: Codex no publica USD heredados como coste observado', () => {
  const report = analyzeTranscripts([thread([user()], { provider: 'codex', costUsd: 123, usage: { bySession: {}, costBySession: { legacy: 123 } } })]);
  assert.equal(report.usage[0]?.costUsd, null);
});
