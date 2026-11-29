/**
 * Analiza el historial del chat de agentes y muestra solo agregados (cifras, nombres de herramienta y categorías de
 * error enmascaradas). Nunca imprime mensajes, prompts, adjuntos, títulos ni ids; no usa la red.
 *
 *   npx tsx scripts/analyze-agent-transcripts.ts [--file documents/.agents.json] [--since 2026-11-01] [--json]
 */
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createJsonArraySplitter, createTranscriptAnalyzer, type TranscriptReport } from "../src/core/agents/transcriptStats.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const file = resolve(arg("file") ?? "documents/.agents.json");
const since = arg("since");
if (since && !Number.isFinite(Date.parse(since))) {
  console.error(`--since no es una fecha: usa AAAA-MM-DD`);
  process.exit(2);
}

async function analyze(): Promise<TranscriptReport> {
  const analyzer = createTranscriptAnalyzer(since ? { since } : {});
  const splitter = createJsonArraySplitter((json) => {
    let thread: unknown;
    try { thread = JSON.parse(json); } catch { thread = undefined; }
    analyzer.add(thread);
  });
  const decoder = new StringDecoder("utf8");
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) splitter.push(decoder.write(chunk as Buffer));
  splitter.push(decoder.end());
  splitter.end();
  return analyzer.report();
}

const p = (r: number) => `${Math.round(r * 100)} %`;
const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} k` : String(n));

function table(rows: (string | number)[][]) {
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => String(r[c]).length)));
  for (const r of rows) console.log(r.map((v, c) => String(v).padEnd(widths[c]!)).join("  "));
}

function print(r: TranscriptReport) {
  console.log(`Hilos ${r.threads} (descartados ${r.skippedThreads}) · items ${r.items} · turnos ${r.turns}${r.since ? ` · desde ${r.since}` : ""}\n`);
  console.log("## Rol × proveedor/modelo");
  table([["rol", "proveedor/modelo", "hilos", "turnos", "herr.", "herr./turno", "turno s (mediana)", "p90"],
    ...r.groups.map((g) => [g.role, `${g.provider}/${g.model}`, g.threads, g.turns, g.toolCalls, g.toolCallsPerTurn, g.turnSecondsMedian ?? "–", g.turnSecondsP90 ?? "–"])]);
  console.log("\n## Uso (por hilo entero)");
  table([["proveedor/modelo", "hilos", "entrada", "caché", "salida", "USD", "por rol"],
    ...r.usage.map((u) => [`${u.provider}/${u.model}`, u.threads, fmt(u.inputTokens), fmt(u.cachedTokens), fmt(u.outputTokens), u.costUsd ?? "–",
      Object.entries(u.byRole).map(([k, v]) => `${k} ${fmt(v)}`).join(", ")])]);
  console.log("\n## Herramientas");
  table([["herramienta", "llamadas", "errores", "tasa", "categorías"],
    ...r.tools.map((t) => [t.tool, t.calls, t.errors, p(t.errorRate), t.categories.map((c) => `${c.count}× ${c.category}`).join(" | ")])]);
  if (r.turnErrors.length) console.log(`\nErrores de turno: ${r.turnErrors.map((e) => `${e.count}× ${e.category}`).join(" | ")}`);
  const b = r.batch;
  console.log(`\n## jav_batch_design\nllamadas ${b.calls} · fallidas ${b.failed} (${p(b.failedRate)}) · reintentadas ${b.failuresRetried} (éxito ${b.retrySucceeded}) · abandonadas ${b.failuresAbandoned} · ops/llamada: no guardado`);
  const v = r.verification;
  console.log(`\n## Verificación (Diseñador)\nturnos ${v.designerTurns}, con lotes ${v.designerTurnsWithBatch} · captura tras el último lote ${v.screenshotAfterLastBatch} (${p(v.screenshotAfterLastBatchRate)}) · con auditoría ${v.withAudit} (${p(v.withAuditRate)}) · capturas/lote ${v.screenshotsPerBatch} · get_nodes/lote ${v.getNodesPerBatch} · lotes/turno (mediana) ${v.batchesPerTurnMedian ?? "–"} · empieza con estado/guías ${p(v.guidelinesFirstRate)}`);
  const rv = r.review;
  console.log(`\n## Cadena de revisión\nrondas ${rv.rounds} · correcciones ${rv.correctionRounds} · turnos del Crítico ${rv.criticTurns} · aprobadas ${rv.approved} (${p(rv.approveRate)}) · estructuradas ${rv.structured} · sin bloque ${rv.legacyMissing} · bloque inválido ${rv.legacyInvalid} · con captura ${rv.criticTurnsWithScreenshot}`);
  console.log(`notas medias ${JSON.stringify(rv.avgScores)} · hallazgos ${JSON.stringify(rv.findingsBySeverity)} · hallazgos/crítica ${rv.avgFindingsPerCritique}`);
  console.log("\n## Recomendaciones");
  r.recommendations.forEach((t, i) => console.log(`${i + 1}. ${t}`));
}

analyze().then((r) => (process.argv.includes("--json") ? console.log(JSON.stringify(r, null, 2)) : print(r)), (err: unknown) => {
  console.error(`No se pudo analizar: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
