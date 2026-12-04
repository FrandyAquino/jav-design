/**
 * Panel local de los trabajos de la fábrica: un HTML estático (sin scripts externos ni red) que se abre en el
 * navegador. Todo lo que muestra viene del registro y parte es texto de terceros (pedidos, títulos de
 * issues, hallazgos de revisores): se escapa siempre, y la CSP impide ejecutar nada.
 */
import { dedupe } from "./findings.ts";
import { totalUsage, type JobSnapshot, type JobState } from "./model.ts";

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Qué gate firma la persona en cada estado de espera (uno nuevo sin entrada aquí no muestra comando). */
const GATE_BY_STATE: Partial<Record<JobState, string>> = {
  AWAITING_SCOPE_APPROVAL: "scope",
  AWAITING_SPEC_APPROVAL: "spec",
  AWAITING_DELIVERY_APPROVAL: "delivery",
};

const TONE: Partial<Record<JobState, string>> = {
  COMPLETED: "ok",
  PR_READY: "ok",
  CANCELLED: "muted",
  FAILED: "bad",
  BLOCKED: "bad",
  INTERRUPTED: "warn",
  AWAITING_DELIVERY_APPROVAL: "warn",
  AWAITING_SPEC_APPROVAL: "warn",
  AWAITING_SCOPE_APPROVAL: "warn",
};

function jobCard(j: JobSnapshot): string {
  const usage = totalUsage(j);
  const findings = dedupe(j.reviews.flatMap((r) => r.findings));
  const lastByLane = new Map(j.reviews.map((r) => [r.lane, r]));
  return `<details class="job">
  <summary>
    <span class="state ${TONE[j.state] ?? "run"}">${esc(j.state)}</span>
    <span class="title">${esc(j.created.request.split("\n")[0]!.slice(0, 140))}</span>
    <span class="meta">${esc(j.created.workflow)} · ${esc(j.created.source)} · ${esc(j.id)}</span>
  </summary>
  <div class="body">
    <p class="meta">Base ${esc(j.created.base.slice(0, 12))} en ${esc(j.created.branch)} · rondas ${j.repairCycles}/${j.maxRepairs} · coste ${usage.costUsd.toFixed(2)} USD${usage.failedCostUsd ? ` (${usage.failedCostUsd.toFixed(2)} en fallidas)` : ""}</p>
    <h3>Recorrido</h3>
    <ol class="history">${j.history.map((h) => `<li><code>${esc(h.to)}</code> <span class="meta">${esc(h.at.slice(0, 19).replace("T", " "))} · ${esc(h.actor)}</span>${h.reason ? ` — ${esc(h.reason.slice(0, 300))}` : ""}</li>`).join("")}</ol>
    ${j.receipts.length ? `<h3>Comprobaciones</h3><table><tr><th>Comprobación</th><th>Estado</th><th>Sandbox</th><th>Candidato</th></tr>${j.receipts.map((r) => `<tr><td>${esc(r.name)}</td><td class="${r.status === "passed" ? "ok" : "bad"}">${esc(r.status)}</td><td>${esc(r.sandbox ?? "—")}${r.sandboxNote ? `<br><small>${esc(r.sandboxNote)}</small>` : ""}</td><td><code>${esc(r.candidate)}</code></td></tr>`).join("")}</table>` : ""}
    ${lastByLane.size ? `<h3>Revisiones (última por carril)</h3><table><tr><th>Carril</th><th>Proveedor</th><th>Lanzada por</th><th>Veredicto</th><th>Hallazgos</th><th>Coste</th></tr>${[...lastByLane.values()].map((r) => `<tr><td>${esc(r.lane)}</td><td>${esc(r.provider)}/${esc(r.model)}</td><td>${r.launchedBy === "factory" ? "fábrica" : "director"}</td><td class="${r.verdict === "approved" ? "ok" : "bad"}">${esc(r.verdict)}</td><td>${r.findings.length}</td><td>${r.costUsd !== undefined ? `${r.costUsd.toFixed(2)} USD` : "—"}</td></tr>`).join("")}</table>` : ""}
    ${findings.length ? `<h3>Hallazgos</h3><ul class="findings">${findings.slice(0, 40).map((f) => `<li><span class="sev ${esc(f.severity)}">${esc(f.severity)}</span> ${f.file ? `<code>${esc(f.file)}${f.line ? `:${esc(f.line)}` : ""}</code> ` : ""}${esc(f.title)}${j.resolutions.get(f.fingerprint) ? ` <em>(${esc(j.resolutions.get(f.fingerprint)!.status)})</em>` : ""}</li>`).join("")}</ul>` : ""}
    ${j.approvals.length ? `<h3>Aprobaciones</h3><ul>${j.approvals.map((a) => `<li>${esc(a.gate)}: ${esc(a.decision)} por ${esc(a.actor)}</li>`).join("")}</ul>` : ""}
  </div>
</details>`;
}

/** HTML completo del panel, del más reciente al más antiguo. `broken`: trabajos cuyo registro no se puede leer. */
export function renderDashboard(jobs: JobSnapshot[], broken: string[] = [], now = new Date()): string {
  const sorted = [...jobs].sort((a, b) => b.id.localeCompare(a.id));
  const count = (pred: (j: JobSnapshot) => boolean) => sorted.filter(pred).length;
  const cost = sorted.reduce((s, j) => s + totalUsage(j).costUsd, 0);
  const waiting = sorted.filter((j) => j.state.startsWith("AWAITING_"));
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Trabajos de la fábrica</title>
<style>
:root { --bg: #fafaf9; --fg: #1c1917; --muted: #78716c; --line: #e7e5e4; --card: #fff; --ok: #15803d; --bad: #b91c1c; --warn: #b45309; --run: #1d4ed8; }
@media (prefers-color-scheme: dark) { :root { --bg: #0c0a09; --fg: #f5f5f4; --muted: #a8a29e; --line: #292524; --card: #1c1917; --ok: #4ade80; --bad: #f87171; --warn: #fbbf24; --run: #93c5fd; } }
body { margin: 0; padding: 24px 16px; background: var(--bg); color: var(--fg); font: 14px/1.5 -apple-system, system-ui, sans-serif; }
main { max-width: 1000px; margin: 0 auto; }
h1 { font-size: 20px; margin: 0 0 4px; } h3 { font-size: 13px; margin: 16px 0 6px; color: var(--muted); font-weight: 600; }
.meta { color: var(--muted); font-size: 12px; }
.stats { display: flex; gap: 12px; flex-wrap: wrap; margin: 16px 0; }
.stat { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 10px 14px; min-width: 110px; }
.stat b { display: block; font-size: 20px; }
.job { background: var(--card); border: 1px solid var(--line); border-radius: 8px; margin: 8px 0; }
.job summary { cursor: pointer; padding: 10px 14px; display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; align-items: baseline; }
.job summary .meta { grid-column: 2; }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.body { padding: 0 14px 14px; border-top: 1px solid var(--line); }
.state { font-size: 11px; font-weight: 600; padding: 2px 6px; border-radius: 4px; border: 1px solid currentColor; }
.ok { color: var(--ok); } .bad { color: var(--bad); } .warn { color: var(--warn); } .run { color: var(--run); } .muted { color: var(--muted); }
table { border-collapse: collapse; width: 100%; font-size: 12px; } th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--line); }
code { font: 12px ui-monospace, monospace; }
.history, .findings { padding-left: 18px; margin: 0; font-size: 12px; }
.sev { font-size: 11px; font-weight: 600; } .sev.critical, .sev.high { color: var(--bad); } .sev.medium { color: var(--warn); } .sev.low { color: var(--muted); }
.alert { border: 1px solid var(--warn); color: var(--warn); border-radius: 8px; padding: 8px 12px; margin: 8px 0; }
</style>
</head>
<body>
<main>
<h1>Trabajos de la fábrica</h1>
<p class="meta">Generado ${esc(now.toISOString().slice(0, 16).replace("T", " "))} desde .factory/jobs · solo lectura</p>
<div class="stats">
  <div class="stat"><b>${sorted.length}</b><span class="meta">trabajos</span></div>
  <div class="stat"><b class="ok">${count((j) => j.state === "COMPLETED")}</b><span class="meta">completados</span></div>
  <div class="stat"><b class="warn">${waiting.length}</b><span class="meta">esperan a una persona</span></div>
  <div class="stat"><b class="bad">${count((j) => j.state === "BLOCKED" || j.state === "FAILED")}</b><span class="meta">bloqueados o fallidos</span></div>
  <div class="stat"><b>${cost.toFixed(2)}</b><span class="meta">USD registrados</span></div>
</div>
${waiting.map((j) => `<div class="alert">${esc(j.id)} espera tu aprobación (${esc(j.state)})${GATE_BY_STATE[j.state] ? `: <code>npx tsx scripts/factory.ts approve ${esc(j.id)} ${GATE_BY_STATE[j.state]}</code>` : ""}</div>`).join("")}
${broken.length ? `<div class="alert">No se pudo leer el registro de: ${broken.map(esc).join(", ")}</div>` : ""}
${sorted.map(jobCard).join("\n")}
</main>
</body>
</html>
`;
}
