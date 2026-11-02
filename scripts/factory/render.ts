/** Vistas de un trabajo para personas: estado en terminal e informe/borrador de PR en Markdown. Puro. */
import { dedupe, stripControl } from "./findings.ts";
import { isReadOnly, receiptsFor, reviewsFor, totalUsage, type JobSnapshot, type JobState } from "./model.ts";
import { evaluateGate, planLanes, requiredChecks, type Live } from "./policy.ts";

const PIPELINE: { label: string; states: JobState[] }[] = [
  { label: "Intake y triage", states: ["RECEIVED", "TRIAGING", "AWAITING_SCOPE_APPROVAL"] },
  { label: "Spec (jav-spec-writer)", states: ["SPECIFYING", "AWAITING_SPEC_APPROVAL"] },
  { label: "Plan", states: ["PLANNING"] },
  { label: "Construcción", states: ["IMPLEMENTING", "FIXING"] },
  { label: "Comprobaciones", states: ["VERIFYING"] },
  { label: "Revisión en paralelo", states: ["REVIEWING"] },
  { label: "Gate", states: ["CONSOLIDATING", "AWAITING_DELIVERY_APPROVAL"] },
  { label: "Entrega (parche + borrador de PR)", states: ["PREPARING_PR", "PR_READY", "COMPLETED"] },
];

function stepMark(snap: JobSnapshot, states: JobState[]): string {
  const visited = new Set(snap.history.map((h) => h.to));
  const current = snap.resumeTo ?? snap.state;
  if (states.includes(current) && snap.state !== "COMPLETED") return "[~]";
  if (states.some((s) => visited.has(s))) return "[✓]";
  return "[ ]";
}

export function renderStatus(snap: JobSnapshot, live: Live): string {
  const c = snap.created;
  const plan = planLanes(snap, live.files, live.diffLines);
  const receipts = receiptsFor(snap, live.candidate);
  const reviews = reviewsFor(snap, live.candidate);
  const lines = [
    `Trabajo ${snap.id} · ${c.workflow} · origen ${c.source}`,
    `Pedido: ${c.request}`,
    `Estado: ${snap.state}${snap.resumeTo ? ` (desde ${snap.resumeTo})` : ""} · riesgo ${plan.risk} · rondas ${snap.repairCycles}/${c.maxRepairs} · reintentos de checks ${snap.verifyRetries}/${c.maxRepairs}`,
    `Base ${c.base.slice(0, 12)} en ${c.branch} · candidato ${live.candidate} · ${live.files.length} archivos, ${live.diffLines} líneas`,
    "",
  ];
  for (const step of PIPELINE) {
    if (isReadOnly(snap) && ["Spec (jav-spec-writer)", "Plan", "Construcción", "Entrega (parche + borrador de PR)"].includes(step.label)) continue;
    lines.push(`${stepMark(snap, step.states)} ${step.label}`);
    if (step.label === "Comprobaciones") {
      for (const check of requiredChecks(snap, live.files, live.root)) {
        const r = receipts.get(check.name);
        lines.push(`    ${r ? (r.status === "passed" ? "[✓]" : "[✗]") : "[ ]"} ${check.name}${r ? ` ${r.status}` : ""} — ${check.reason}`);
      }
    }
    if (step.label === "Revisión en paralelo") {
      for (const lane of plan.lanes) {
        const r = reviews.get(lane.lane);
        const mark = !r ? "[ ]" : r.verdict === "approved" ? "[✓]" : "[✗]";
        lines.push(`    ${mark} ${lane.lane} (${lane.agent})${r ? ` ${r.verdict}, ${r.findings.length} hallazgos` : ""} — ${lane.reason}`);
      }
      for (const lane of plan.skipped) lines.push(`    [—] ${lane.lane} — ${lane.reason}`);
    }
  }
  const stale = snap.reviews.filter((r) => r.candidate !== live.candidate).length + snap.receipts.filter((r) => r.candidate !== live.candidate).length;
  if (stale) lines.push("", `${stale} recibos/revisiones de candidatos anteriores ya no cuentan.`);
  const active = snap.runs.filter((r) => !r.finished);
  if (active.length) lines.push("", ...active.map((r) => `En curso: ${r.role} · ${r.agent} (${r.provider}/${r.model}) desde ${r.at}`));
  if (!["COMPLETED", "CANCELLED", "FAILED"].includes(snap.state)) {
    const gate = evaluateGate(snap, live);
    if (gate.missing.length) lines.push("", "Falta:", ...gate.missing.map((m) => `  · ${m}`));
    if (gate.blockers.length) lines.push("", "Bloquea:", ...gate.blockers.map((b) => `  · ${b}`));
    if (gate.humanApproval.length) lines.push("", "Requiere aprobación humana:", ...gate.humanApproval.map((h) => `  · ${h}`));
  }
  return stripControl(lines.join("\n"));
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Informe del trabajo; en la entrega es también el borrador de la descripción del PR. */
export function renderReport(snap: JobSnapshot, live: Live): string {
  const c = snap.created;
  const plan = planLanes(snap, live.files, live.diffLines);
  const receipts = [...receiptsFor(snap, live.candidate).values()];
  const reviews = [...reviewsFor(snap, live.candidate).values()];
  const findings = dedupe(reviews.flatMap((r) => r.findings));
  const out = [
    `# ${cell(c.request.split("\n")[0]!.slice(0, 120))}`,
    "",
    `Trabajo \`${snap.id}\` · flujo \`${c.workflow}\` · estado \`${snap.state}\` · riesgo **${plan.risk}** (${plan.riskReasons.join("; ")})`,
    `Base \`${c.base.slice(0, 12)}\` (${c.branch}) · candidato \`${live.candidate}\` · política v${c.policyVersion} · cerebro \`${c.brainSnapshot}\``,
    "",
    `## Cambios (${live.files.length} archivos, ${live.diffLines} líneas)`,
    ...live.files.map((f) => `- \`${f}\``),
    "",
    "## Comprobaciones (recibos sobre el candidato)",
    "| Comprobación | Estado | Código | Duración | Log |",
    "|---|---|---|---|---|",
    ...receipts.map((r) => `| ${r.name} | ${r.status}${r.reason ? ` (${cell(r.reason)})` : ""} | ${r.exitCode ?? "—"} | ${Math.round(r.durationMs / 1000)} s | \`${r.log}\` |`),
    "",
    "## Revisiones",
    "| Carril | Agente | Proveedor/modelo | Lanzado por | Veredicto | Hallazgos | Coste |",
    "|---|---|---|---|---|---|---|",
    ...reviews.map((r) => `| ${r.lane} | ${r.agent} | ${r.provider}/${r.model} | ${r.launchedBy === "factory" ? "fábrica" : "director"} | ${r.verdict} | ${r.findings.length} | ${r.costUsd !== undefined ? `${r.costUsd.toFixed(2)} USD` : "—"} |`),
    ...plan.skipped.map((l) => `| ${l.lane} | — | — | — | omitido | ${cell(l.reason)} | — |`),
    "",
  ];
  if (findings.length) {
    out.push("## Hallazgos", ...findings.map((f) => {
      const res = snap.resolutions.get(f.fingerprint);
      return `- [${f.severity}] ${f.file ? `\`${f.file}${f.line ? `:${f.line}` : ""}\` ` : ""}${f.title} (${f.lanes.join(", ")})${res ? ` — **${res.status}** por ${res.actor}: ${res.rationale}` : ""}`;
    }), "");
  }
  const approvals = snap.approvals;
  if (approvals.length) out.push("## Aprobaciones", ...approvals.map((a) => `- ${a.gate}: ${a.decision} por ${a.actor}${a.note ? ` — ${a.note}` : ""} (atada a \`${a.boundTo.slice(0, 16)}\`)`), "");
  out.push("## Recorrido", ...snap.history.map((h) => `- ${h.at} · ${h.from} → ${h.to} · ${h.actor}${h.reason ? ` — ${h.reason}` : ""}`), "");
  if (snap.runs.length) {
    const usage = totalUsage(snap);
    out.push(
      "## Agentes",
      ...snap.runs.map((r) => `- ${r.role} · ${r.agent} (${r.provider}/${r.model}) · ${r.finished ? r.finished.status : "en curso"}${r.finished?.costUsd !== undefined ? ` · ${r.finished.costUsd.toFixed(2)} USD` : ""}${r.finished?.note ? ` — ${r.finished.note}` : ""}`),
      "",
      `Coste registrado: ${usage.costUsd.toFixed(2)} USD (${usage.failedCostUsd.toFixed(2)} USD en ejecuciones fallidas) · ${usage.inputTokens} tokens de entrada, ${usage.outputTokens} de salida. Solo cuenta lo que informan los proveedores (Codex no informa coste).`,
      "",
    );
  }
  return stripControl(out.join("\n"));
}
