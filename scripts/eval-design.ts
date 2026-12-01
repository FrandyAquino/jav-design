/**
 * Evaluación medible del pipeline de calidad de diseño: cobertura de `auditDesign` con defectos sembrados, falsos
 * positivos sobre diseños propios y tabla del parser del Crítico. Sale con 1 si falta un defecto o el parser falla.
 *
 *   npx tsx scripts/eval-design.ts [--json]
 */
import { performance } from "node:perf_hooks";
import { runDesignEval } from "../src/core/agents/designEval.ts";

const report = runDesignEval(() => performance.now());

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  console.log(`\nCriterio ${report.criteriaVersion} · casos sembrados (defectos y heurísticas) · detección ${report.recall.found}/${report.recall.total} (${pct(report.recall.found, report.recall.total)})`);
  for (const s of report.seeded) console.log(`  ${s.found ? "ok  " : "FALTA"} ${s.id.padEnd(24)} ${s.kind.padEnd(26)}${s.extra.length ? ` ruido: ${s.extra.join(", ")}` : ""}`);
  console.log("\nPor tipo:");
  for (const [kind, r] of Object.entries(report.recall.byKind)) console.log(`  ${kind.padEnd(26)} ${r!.found}/${r!.total}`);

  const refs = report.references;
  const clean = refs.filter((r) => Object.keys(r.byKind).length === 0).length;
  console.log(`\nReferencias · ${clean}/${refs.length} sin avisos · hallazgos para triaje (warning/error): ${report.falsePositives.total}`);
  console.log(`Defectos estáticos: ${report.referenceSignals.objective} · heurísticas por confirmar: ${report.referenceSignals.contextual}. No son falsos positivos confirmados.`);
  for (const [kind, n] of Object.entries(report.falsePositives.byKind).sort((a, b) => b[1]! - a[1]!)) console.log(`  ${kind.padEnd(26)} ${n}`);
  const worst = refs.filter((r) => Object.keys(r.byKind).length).sort((a, b) => Object.values(b.byKind).reduce((x, y) => x + y!, 0) - Object.values(a.byKind).reduce((x, y) => x + y!, 0)).slice(0, 8);
  if (worst.length) {
    console.log("Más avisos:");
    for (const r of worst) console.log(`  ${r.id.padEnd(30)} ${Object.entries(r.byKind).map(([k, n]) => `${k} ${n}`).join(" · ")}${r.truncated ? " (truncado)" : ""}`);
  }
  if (report.falsePositives.top.length) {
    console.log("Mensajes más repetidos:");
    for (const m of report.falsePositives.top) console.log(`  ${String(m.count).padStart(4)} ${m.kind}: ${m.message}`);
  }

  console.log(`\nParser del Crítico · ${report.critic.length - report.criticMismatches.length}/${report.critic.length}`);
  for (const c of report.critic) console.log(`  ${c.expected === c.actual ? "ok  " : "MAL "} ${c.id.padEnd(32)} esperado ${c.expected ? "aprobado" : "cambios "} · ${c.kind.padEnd(10)} ${c.ms.toFixed(1)} ms`);
  console.log(report.ok ? "\nResultado: OK" : "\nResultado: FALLA");
}
process.exit(report.ok ? 0 : 1);
