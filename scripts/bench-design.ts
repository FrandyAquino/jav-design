/**
 * Benchmark de calidad de diseño con modelos REALES: encargos fijos de creación y edición, con semillas reproducibles, con el
 * Diseñador (Claude Sonnet, 1 USD por turno) y crítica automática (Crítico de la otra familia por defecto). Puntúa
 * auditoría final, notas del Crítico, veredicto, rondas, coste, duración y hábitos de herramientas; guarda PNG + JSON.
 * Gasta dinero: sin `--live` solo describe el plan. Comparar dos ejecuciones no gasta nada.
 *
 *   npx tsx scripts/bench-design.ts [--live] [--critic other|same] [--rounds 1] [--set core|extended|contextual|all] [--repeat 1] [--only pricing,login]
 *     [--model claude-opus-5-5] [--effort high] [--budget 1]
 *                                   [--server-root ../otra-rama] [--concurrency 2]
 *                                   [--max-usd 10] [--timeout-min 20] [--port 4996] [--dist dist] [--out dir]
 *   npx tsx scripts/bench-design.ts --compare old/summary.json new/summary.json
 *
 * Servidor, documentos, `JAV_PRIVATE_DIR` y Chrome aislados (`scripts/benchmark/harness.ts`). Guía: docs/agents/benchmark.md.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ChatItem, ChatThread } from "../src/core/agents/chat.ts";
import { CRITERIA, lowScores } from "../src/core/agents/critique.ts";
import { auditDesign } from "../src/core/agents/designAudit.ts";
import { threadCost } from "../src/core/agents/usage.ts";
import { DESIGN_CRITERIA_VERSION } from "../src/core/agents/contextualDesign.ts";
import { auditEvidence } from "../src/core/agents/designEvidence.ts";
import { CAPABILITIES } from "../src/core/agents/settings.ts";
import { aggregateSamples, benchmarkMetadata, checkEditContract, comparableConfig, comparableSkillTreatment, designAcceptance, seedDocument } from "./benchmark/designReport.ts";
import { BUILTIN_SKILLS_VERSION } from "../src/core/agents/skills.ts";
import { SKILL_CONTRACT_VERSION } from "../src/core/agents/skillContracts.ts";
import type { JavDocument } from "../src/core/model/types.ts";
import { chainOf, countTool, liveInitScript, providersReady, rawCriticTexts, resolvedOf, sendAgent, toolsOf, waitThread } from "./benchmark/criticHarness.ts";
import { ROOT, sleep, startSession, type Session } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
};

import { ALL_BRIEFS, BRIEFS, EXTENDED_BRIEFS, CONTEXTUAL_BRIEFS, SKILL_BRIEFS, scope, type Brief } from "./benchmark/briefs.ts";

/* ───────── resultado ───────── */

interface BriefResult {
  id: string;
  title: string;
  repetition?: number;
  configurationValid?: boolean;
  models?: { designerSelected: string; lastObserved: string | null; lastObservedRole: string | null };
  editContract?: ReturnType<typeof checkEditContract>;
  status: "ok" | "error" | "aborted";
  error?: string;
  threadId?: string;
  criticProvider: string;
  audit: { errors: number; warnings: number; byKind: Record<string, number>; evidence: ReturnType<typeof auditEvidence> } | { error: string };
  rounds: number;
  /** Veredicto final del servidor: aprobado en alguna ronda. */
  approved: boolean;
  scores: { first?: Record<string, number>; last?: Record<string, number>; firstAvg?: number; lastAvg?: number; low?: string };
  findings: { alta: number; media: number; baja: number };
  structured: boolean;
  resolved?: unknown[];
  costUsd: number | null;
  costCoverage?: "reported-only";
  tokens: { input: number; cached: number; output: number; critic?: { input: number; cached: number; output: number } };
  durationMs: { total: number; designer: number; critic: number; fix: number };
  habits: { firstTools: string[]; batches: number; screenshots: number; audits: number; getNodes: number; guidelines: number; textFit: number; criticTools: string[] };
  screenshots: string[];
  expectedScreenshots?: number;
  skill?: string;
  editScope?: "document" | "frames";
}

const avg = (s: Record<string, number> | undefined) => (s ? Math.round((CRITERIA.reduce((a, k) => a + (s[k] ?? 0), 0) / CRITERIA.length) * 10) / 10 : undefined);

function auditOf(doc: JavDocument, ids: string[]): BriefResult["audit"] {
  try {
    const a = auditDesign(doc, { ids });
    return { errors: a.summary.errors, warnings: a.summary.warnings, byKind: a.summary.byKind as Record<string, number>, evidence: auditEvidence(a) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

function habitsOf(designer: ChatItem[], all: ChatItem[]): BriefResult["habits"] {
  const mine = all.filter((i) => i.role !== "critic");
  return {
    firstTools: designer.filter((i) => i.kind === "tool" && i.tool).slice(0, 3).map((i) => i.tool!),
    batches: countTool(mine, "jav_batch_design"),
    screenshots: countTool(mine, "jav_screenshot"),
    audits: countTool(mine, "jav_audit_design"),
    getNodes: countTool(mine, "jav_get_nodes"),
    guidelines: countTool(mine, "jav_get_guidelines"),
    textFit: countTool(mine, "jav_get_text_fit"),
    criticTools: toolsOf(all.filter((i) => i.role === "critic")),
  };
}

/* ───────── tabla y comparación ───────── */

const pad = (v: unknown, n: number) => String(v ?? "—").padEnd(n).slice(0, n);
const money = (n: number | null) => n === null ? "sin USD" : `$${n.toFixed(2)}`;

function table(rows: BriefResult[]): string {
  const head = `${pad("encargo", 10)} ${pad("estado", 8)} ${pad("crítico", 7)} ${pad("err", 4)} ${pad("warn", 5)} ${pad("nota1", 6)} ${pad("notaN", 6)} ${pad("veredicto", 10)} ${pad("rondas", 6)} ${pad("coste", 7)} ${pad("min", 5)} ${pad("lotes", 5)} ${pad("capt", 5)} ${pad("audit", 5)}`;
  const lines = rows.map((r) => {
    const a = "error" in r.audit ? { errors: "?", warnings: "?" } : r.audit;
    return `${pad(r.id, 10)} ${pad(r.status, 8)} ${pad(r.criticProvider, 7)} ${pad(a.errors, 4)} ${pad(a.warnings, 5)} ${pad(r.scores.firstAvg, 6)} ${pad(r.scores.lastAvg, 6)} ${pad(r.approved ? "APROBADO" : "CAMBIOS", 10)} ${pad(r.rounds, 6)} ${pad(money(r.costUsd), 7)} ${pad((r.durationMs.total / 60_000).toFixed(1), 5)} ${pad(r.habits.batches, 5)} ${pad(r.habits.screenshots, 5)} ${pad(r.habits.audits, 5)}`;
  });
  const t = totals(rows);
  lines.push(`${pad("TOTAL", 10)} ${pad(`${t.ok}/${rows.length}`, 8)} ${pad("", 7)} ${pad(t.errors, 4)} ${pad(t.warnings, 5)} ${pad(t.firstAvg, 6)} ${pad(t.lastAvg, 6)} ${pad(`${t.approved} ok`, 10)} ${pad(t.rounds, 6)} ${pad(money(t.costUsd), 7)} ${pad((t.ms / 60_000).toFixed(1), 5)}`);
  return [head, ...lines].join("\n");
}

function totals(rows: BriefResult[]) {
  const num = (f: (r: BriefResult) => number | null | undefined) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);
  const mean = (f: (r: BriefResult) => number | null | undefined) => {
    const v = rows.map(f).filter((x): x is number => typeof x === "number");
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : undefined;
  };
  return {
    ok: rows.filter((r) => r.status === "ok").length,
    errors: num((r) => ("error" in r.audit ? 0 : r.audit.errors)),
    warnings: num((r) => ("error" in r.audit ? 0 : r.audit.warnings)),
    firstAvg: mean((r) => r.scores.firstAvg),
    lastAvg: mean((r) => r.scores.lastAvg),
    approved: rows.filter((r) => r.approved).length,
    rounds: num((r) => r.rounds),
    costUsd: Math.round(num((r) => r.costUsd) * 100) / 100,
    costCoverage: "reported-only",
    missingCost: rows.filter((r) => r.costUsd === null).length,
    ms: num((r) => r.durationMs.total),
  };
}

function aggregates(rows: BriefResult[]) {
  return [...new Set(rows.map((r) => r.id))].map((id) => {
    const samples = rows.filter((r) => r.id === id);
    return {
      id, samples: samples.length, successful: samples.filter((r) => r.status === "ok").length,
      objectiveDefects: aggregateSamples(samples.map((r) => r.status !== "ok" || "error" in r.audit ? undefined : r.audit.evidence?.objective)),
      contextualSignals: aggregateSamples(samples.map((r) => r.status !== "ok" || "error" in r.audit ? undefined : r.audit.evidence?.contextual)),
      editViolations: aggregateSamples(samples.map((r) => r.status === "ok" && r.editContract ? r.editContract.violations.length + r.editContract.unmet.length : undefined)),
      subjectiveScore: aggregateSamples(samples.map((r) => r.status === "ok" ? r.scores.lastAvg : undefined)),
      reportedUsd: aggregateSamples(samples.map((r) => r.costUsd)),
    };
  });
}

async function compare(oldPath: string, newPath: string) {
  type Saved = { results: BriefResult[]; metadata?: Awaited<ReturnType<typeof benchmarkMetadata>> };
  const load = async (p: string) => JSON.parse(await readFile(p, "utf8")) as Saved;
  const [a, b] = await Promise.all([load(oldPath), load(newPath)]);
  if (a.metadata?.schemaVersion !== 2 || b.metadata?.schemaVersion !== 2) throw new Error("Comparación no reproducible: faltan metadatos v2; vuelve a ejecutar ambos conjuntos.");
  const skillExperiment = argv.includes("--compare-skills");
  const sameSettings = skillExperiment ? comparableSkillTreatment(a.metadata.settings, b.metadata.settings) : comparableConfig(a.metadata.settings, b.metadata.settings);
  if (a.metadata.casesHash !== b.metadata.casesHash || a.metadata.seedHash !== b.metadata.seedHash || !sameSettings) {
    throw new Error("Ejecuciones no comparables: cambiaron encargos, semillas o configuración de modelos/rondas/concurrencia.");
  }
  if (!comparableConfig(a.metadata.evaluatorSources, b.metadata.evaluatorSources)) throw new Error("Cambió el evaluador estático: vuelve a auditar ambos documentos con la misma versión antes de compararlos.");
  if (skillExperiment && !comparableConfig(a.metadata.serverSources, b.metadata.serverSources)) throw new Error("El experimento de skills requiere las mismas fuentes del servidor; solo puede cambiar la activación de la skill.");
  if (skillExperiment && !comparableConfig(a.metadata.harnessSources, b.metadata.harnessSources)) throw new Error("El experimento de skills requiere el mismo harness de envío y evaluación.");
  console.log(`antes: ${oldPath}\ndespués: ${newPath}\n`);
  console.log("Defectos estáticos y cumplimiento de edición separados de heurísticas y notas subjetivas. Menos avisos no certifica mejor diseño.");
  console.log("Las notas del Crítico son muestras; un modelo observado desconocido impide atribuir causalidad a un cambio de prompt.");
  console.log(JSON.stringify({ experiment: skillExperiment ? "skill-off/on" : "same-configuration", before: aggregates(a.results), after: aggregates(b.results), sourceChanges: Object.keys(b.metadata.serverSources).filter((key) => a.metadata!.serverSources[key] !== b.metadata!.serverSources[key]) }, null, 2));
}

/* ───────── ejecución ───────── */

async function runBrief(s: Session, brief: Brief, cfg: Config, spent: () => number, outDir: string, initial: JavDocument, onCost: (usd: number) => void): Promise<BriefResult> {
  const p = s.page;
  const ids = brief.frames.map((f) => f.id);
  const base: BriefResult = {
    id: brief.id, title: brief.title, status: "error", criticProvider: "?", audit: { error: "sin ejecutar" }, rounds: 0, approved: false, scores: {},
    findings: { alta: 0, media: 0, baja: 0 }, structured: false, costUsd: null, costCoverage: "reported-only", tokens: { input: 0, cached: 0, output: 0 },
    durationMs: { total: 0, designer: 0, critic: 0, fix: 0 }, habits: habitsOf([], []), screenshots: [], expectedScreenshots: ids.length,
    ...(brief.skill && cfg.skills === "on" ? { skill: brief.skill } : {}),
  };
  const started = Date.now();
  let thread: ChatThread | undefined;
  try {
    const threadId = await sendAgent(p, {
      ref: `bench-${brief.id}`, provider: "claude", model: cfg.model, settings: cfg.settings, role: "designer", review: cfg.rounds, withSelection: false,
      prompt: `${brief.prompt}\n\n${scope(ids, !!brief.edits)}`,
      ...(base.skill ? { skill: base.skill } : {}),
    });
    base.threadId = threadId;
    console.log(`[${brief.id}] hilo ${threadId}`);
    let lastLog = 0;
    thread = await waitThread(p, threadId, cfg.timeoutMs, (t) => {
      const now = threadCost(t?.usage) ?? 0;
      onCost(now);
      if (Date.now() - lastLog > 60_000) {
        lastLog = Date.now();
        console.log(`[${brief.id}] ${Math.round((Date.now() - started) / 1000)}s · ${t?.status} · ${money(now)} · ${t?.items.filter((i) => i.kind === "status").at(-1)?.text ?? ""}`);
      }
      return spent() + now > cfg.maxUsd ? `tope de gasto superado (${money(spent() + now)} > ${money(cfg.maxUsd)})` : undefined;
    });
    base.status = thread.status === "idle" ? "ok" : "error";
    if (thread.status !== "idle") base.error = thread.items.filter((i) => i.kind === "error").map((i) => i.text).join(" | ").slice(0, 500);
  } catch (err) {
    base.status = /tope de gasto/.test(String(err)) ? "aborted" : "error";
    base.error = err instanceof Error ? err.message : String(err);
    thread = base.threadId ? await p.evaluate<ChatThread | undefined>(`window.__liveThreads[${JSON.stringify(base.threadId)}]`) : undefined;
  }
  base.durationMs.total = Date.now() - started;
  if (!thread) return base;

  const raw = await rawCriticTexts(p, thread.id);
  const chain = chainOf(thread, raw);
  base.criticProvider = thread.criticProvider ?? thread.provider;
  base.models = { designerSelected: thread.model, lastObserved: thread.usage?.context?.model ?? null, lastObservedRole: thread.usage?.context?.role ?? null };
  base.configurationValid = thread.model === cfg.model && (cfg.rounds === 0 || base.criticProvider === (cfg.critic === "other" ? "codex" : "claude"));
  if (!base.configurationValid) {
    base.status = "error";
    base.error = "Proveedor o modelo seleccionado distinto del solicitado; muestra no válida para comparar.";
  }
  base.rounds = chain.rounds.length;
  base.approved = chain.rounds.some((r) => r.approved);
  const judged = chain.rounds.map((r) => r.judgement).filter((j) => j.kind === "structured");
  base.structured = chain.rounds.length > 0 && judged.length === chain.rounds.length;
  const first = judged[0], last = judged.at(-1);
  if (first?.kind === "structured") base.scores.first = { ...first.critique.scores };
  if (last?.kind === "structured") {
    base.scores.last = { ...last.critique.scores };
    base.scores.low = lowScores(last.critique) || undefined;
    for (const f of last.critique.findings) base.findings[f.severity]++;
  }
  base.scores.firstAvg = avg(base.scores.first);
  base.scores.lastAvg = avg(base.scores.last);
  const resolved = chain.rounds.slice(1).map((r) => resolvedOf(r.raw)).find(Boolean);
  if (resolved) base.resolved = resolved;
  base.durationMs.designer = chain.designerMs;
  base.durationMs.critic = chain.rounds.reduce((a, r) => a + (r.ms.critic || 0), 0);
  base.durationMs.fix = chain.rounds.reduce((a, r) => a + (r.ms.fix || 0), 0);
  base.habits = habitsOf(chain.designer, thread.items);
  const u = thread.usage;
  base.costUsd = threadCost(u);
  base.tokens = { input: u?.inputTokens ?? 0, cached: u?.cachedTokens ?? 0, output: u?.outputTokens ?? 0 };
  const cs = thread.sessions.critic;
  const ct = cs ? u?.bySession?.[cs] : undefined;
  if (ct) base.tokens.critic = { input: ct.input, cached: ct.cached, output: ct.output };

  await sleep(1500); // el DocStore escribe con retardo
  const doc = JSON.parse(await readFile(join(s.docsDir, "bench.jav"), "utf8")) as JavDocument;
  base.audit = auditOf(doc, ids);
  const isolated = cfg.concurrency === 1 && initial.pages.length === 1 && initial.pages[0]!.children.length === brief.frames.length;
  base.editScope = isolated ? "document" : "frames";
  base.editContract = checkEditContract(initial, doc, brief, isolated);
  for (const id of ids) {
    try {
      const shot = (await s.rpc("screenshot", { id, scale: 1 })) as { data?: string };
      if (typeof shot.data !== "string") continue;
      const file = join(outDir, `${id}.png`);
      await writeFile(file, Buffer.from(shot.data, "base64"));
      base.screenshots.push(file);
    } catch (err) {
      console.log(`[${brief.id}] sin captura de ${id}: ${err instanceof Error ? err.message : err}`);
    }
  }
  await writeFile(join(outDir, `${brief.id}.thread.json`), JSON.stringify({ thread, rawCritic: raw }, null, 2));
  return base;
}

interface Config {
  model: string;
  rounds: number;
  critic: "other" | "same";
  maxUsd: number;
  timeoutMs: number;
  concurrency: number;
  settings: Record<string, unknown>;
  skills: "on" | "off";
}

async function main() {
  const cmp = argv.indexOf("--compare");
  if (cmp >= 0) {
    const [a, b] = [argv[cmp + 1], argv[cmp + 2]];
    if (!a || !b) throw new Error("uso: --compare antes.json después.json");
    return compare(a, b);
  }
  const live = argv.includes("--live");
  const port = Number(opt("--port") ?? 4996);
  const critic = (opt("--critic") ?? "other") as Config["critic"];
  if (critic !== "other" && critic !== "same") throw new Error("--critic debe ser other o same");
  const only = opt("--only")?.split(",").map((x) => x.trim());
  const set = opt("--set") ?? "core";
  if (!["core", "extended", "contextual", "skills", "all"].includes(set)) throw new Error("--set debe ser core, extended, contextual, skills o all");
  const pool = set === "core" ? BRIEFS : set === "extended" ? EXTENDED_BRIEFS : set === "contextual" ? CONTEXTUAL_BRIEFS : set === "skills" ? SKILL_BRIEFS : ALL_BRIEFS;
  const briefs = only ? ALL_BRIEFS.filter((b) => only.includes(b.id)) : pool;
  if (!briefs.length) throw new Error(`--only sin encargos conocidos (${ALL_BRIEFS.map((b) => b.id).join(", ")})`);
  if (only?.some((id) => !ALL_BRIEFS.some((b) => b.id === id))) throw new Error("--only contiene encargos desconocidos");
  const repeats = Number(opt("--repeat") ?? 1);
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10) throw new Error("--repeat debe ser un entero de 1 a 10");
  const serverRoot = opt("--server-root");
  // Por defecto Sonnet sin esfuerzo (barato y comparable con ejecuciones anteriores); `--model`/`--effort` reproducen la
  // configuración real de la app (Opus + esfuerzo de diseño).
  const model = opt("--model") ?? "claude-sonnet-5-5";
  if (!CAPABILITIES.claude.models.some((m) => m.id === model)) throw new Error(`Modelo Claude desconocido: ${model}; no se permite fallback`);
  const effort = opt("--effort") ?? null;
  if (effort && !CAPABILITIES.claude.efforts.some((e) => e.id === effort)) throw new Error(`Esfuerzo desconocido: ${effort}`);
  const budgetUsd = Number(opt("--budget") ?? 1);
  const skills = opt("--skills") ?? "on";
  if (skills !== "on" && skills !== "off") throw new Error("--skills debe ser on o off");
  const cfg: Config = {
    model, rounds: Number(opt("--rounds") ?? 1), critic, skills,
    maxUsd: Number(opt("--max-usd") ?? 10), timeoutMs: Number(opt("--timeout-min") ?? 20) * 60_000,
    concurrency: Number(opt("--concurrency") ?? 2),
    settings: { model, effort, plan: false, permissions: { level: "design", export: false, remoteImages: false }, budgetUsd, criticProvider: critic },
  };
  for (const [name, value] of Object.entries({ budgetUsd, maxUsd: cfg.maxUsd, timeoutMs: cfg.timeoutMs, concurrency: cfg.concurrency, rounds: cfg.rounds })) {
    if (!Number.isFinite(value) || value < 0 || (name !== "rounds" && value === 0)) throw new Error(`Configuración numérica inválida: ${name}`);
  }
  if (!Number.isInteger(cfg.rounds) || cfg.rounds > 3 || !Number.isInteger(cfg.concurrency) || cfg.concurrency > 3) throw new Error("--rounds debe ser 0–3 y --concurrency 1–3, enteros");
  const metadata = await benchmarkMetadata(resolve(serverRoot ?? ROOT), ROOT, briefs, { ...cfg.settings, skills, rounds: cfg.rounds, concurrency: cfg.concurrency, timeoutMs: cfg.timeoutMs, maxUsd: cfg.maxUsd });
  assertSafePorts({ server: port, cdp: port + 1 });
  if (!live) {
    console.log([
      "bench-design (simulacro: no se lanza nada ni se gasta dinero).",
      `Criterio ${DESIGN_CRITERIA_VERSION} · ${repeats} repetición(es) con documentos/sesiones nuevos · semilla ${metadata.seedHash}.`,
      `Skills ${skills} · catálogo ${BUILTIN_SKILLS_VERSION} · contratos ${SKILL_CONTRACT_VERSION}.`,
      `Con --live: servidor aislado en 127.0.0.1:${port} y Chrome por CDP en ${port + 1}, documentos y JAV_PRIVATE_DIR temporales.`,
      `Diseñador claude/${model}${effort ? ` (esfuerzo ${effort})` : ""} (${budgetUsd} USD/turno), ${cfg.rounds} ronda(s) de crítica, Crítico ${critic === "other" ? "de la otra familia (Codex)" : "del mismo proveedor"}.`,
      `Concurrencia ${cfg.concurrency}, tope de USD informados ${money(cfg.maxUsd)} (Codex no informa USD) (se paran los hilos al superarlo), ${cfg.timeoutMs / 60_000} min por encargo.`,
      ...briefs.map((b) => `  · ${b.id}: ${b.title} → ${b.frames.map((f) => `${f.id} ${f.width}×${f.height}`).join(", ")}`),
    ].join("\n"));
    return;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = resolve(opt("--out") ?? join(ROOT, ".factory", "bench", `design-${stamp}`));
  await mkdir(outDir, { recursive: true });
  const results: BriefResult[] = [];
  const runtimes: Session["runtime"][] = [];
  const editorErrors: string[] = [];
  let invalidConfiguration = false;
  const spentDone = () => results.reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
  try {
    for (let repetition = 1; repetition <= repeats; repetition++) {
      if (invalidConfiguration || spentDone() >= cfg.maxUsd) break;
      const runDir = join(outDir, `run-${String(repetition).padStart(2, "0")}`);
      await mkdir(runDir, { recursive: true });
      const initial = seedDocument(briefs);
      const s = await startSession({ docs: { bench: initial }, port, ...(serverRoot ? { serverRoot } : {}), ...(opt("--dist") ? { distDir: opt("--dist")! } : {}) });
      runtimes.push(s.runtime);
      const liveCosts = new Map<string, number>();
      try {
        await s.open(liveInitScript({ provider: "claude", role: "designer", review: cfg.rounds, withSelection: false, captureSelection: false, notify: false, settings: { claude: cfg.settings } }));
        const providers = await providersReady(s.page);
        if (!providers.some((x) => x.id === "claude" && x.available)) throw new Error("Claude no está disponible en el servidor aislado");
        const models = await s.page.evaluate<string[]>("(window.__liveCapabilities?.claude?.models??[]).map(m=>m.id)");
        if (!models.includes(model)) throw new Error("El servidor no ofrece el modelo solicitado; no se permite fallback");
        if (cfg.rounds > 0 && critic === "other" && !providers.some((x) => x.id === "codex" && x.available)) throw new Error("Codex no está disponible: no se permite cambiar de Crítico silenciosamente; usa --critic same explícitamente");
        const queue = [...briefs];
        let stop = false;
        const worker = async () => {
          while (!stop) {
            const brief = queue.shift();
            if (!brief) return;
            const spent = () => spentDone() + [...liveCosts].filter(([id]) => id !== brief.id).reduce((sum, [, v]) => sum + v, 0);
            liveCosts.set(brief.id, 0);
            const result = await runBrief(s, brief, cfg, spent, runDir, initial, (usd) => liveCosts.set(brief.id, usd));
            liveCosts.delete(brief.id);
            result.repetition = repetition;
            results.push(result);
            console.log(`[${brief.id} · ${repetition}/${repeats}] ${result.status} · ${money(result.costUsd)} informados · total informado ${money(spentDone())}`);
            if (result.configurationValid === false) invalidConfiguration = true;
            if (invalidConfiguration || result.status === "aborted" || spentDone() >= cfg.maxUsd) stop = true;
          }
        };
        await Promise.all(Array.from({ length: cfg.concurrency }, worker));
        await writeFile(join(runDir, "bench.jav"), await readFile(join(s.docsDir, "bench.jav"), "utf8"));
      } finally {
        editorErrors.push(...s.page.errors.slice(0, 20));
        await s.close();
      }
    }
  } finally {
    // Toda muestra planificada sin resultado queda explícita, incluso si falló el preflight o se agotó el gasto.
    for (let repetition = 1; repetition <= repeats; repetition++) for (const brief of briefs) {
      if (results.some((r) => r.id === brief.id && r.repetition === repetition)) continue;
      results.push({ id: brief.id, title: brief.title, repetition, status: "aborted", error: "sin resultado: preflight, interrupción o tope de gasto", criticProvider: "—", audit: { error: "sin ejecutar" }, rounds: 0, approved: false, scores: {}, findings: { alta: 0, media: 0, baja: 0 }, structured: false, costUsd: null, costCoverage: "reported-only", tokens: { input: 0, cached: 0, output: 0 }, durationMs: { total: 0, designer: 0, critic: 0, fix: 0 }, habits: habitsOf([], []), screenshots: [] });
    }
    results.sort((a, b) => (a.repetition ?? 0) - (b.repetition ?? 0) || briefs.findIndex((x) => x.id === a.id) - briefs.findIndex((x) => x.id === b.id));
    const acceptance = designAcceptance(results, repeats * briefs.length, editorErrors);
    const summary = { startedAt: stamp, metadata, skillVersions: { catalog: BUILTIN_SKILLS_VERSION, contracts: SKILL_CONTRACT_VERSION }, config: { ...cfg, repeats, runtimes, serverRoot: serverRoot ?? null, set }, acceptance, totals: totals(results), aggregates: aggregates(results), results, editorErrors };
    await writeFile(join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
    console.log(`\n${table(results)}\n`);
    console.log(`resumen: ${join(outDir, "summary.json")}`);
    console.log("USD = solo costes informados, no coste total. Notas subjetivas ≠ defectos medidos. Repeticiones: consultar n/missing y min/max en aggregates.");
    if (!acceptance.accepted) process.exitCode = 1;
  }
}

await main();
