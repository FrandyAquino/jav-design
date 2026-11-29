/**
 * Benchmark de calidad de diseño con modelos REALES: 6 encargos fijos, cada uno en su frame vacío sembrado, con el
 * Diseñador (Claude Sonnet, 1 USD por turno) y crítica automática (Crítico de la otra familia por defecto). Puntúa
 * auditoría final, notas del Crítico, veredicto, rondas, coste, duración y hábitos de herramientas; guarda PNG + JSON.
 * Gasta dinero: sin `--live` solo describe el plan. Comparar dos ejecuciones no gasta nada.
 *
 *   npx tsx scripts/bench-design.ts [--live] [--critic other|same] [--rounds 1] [--only pricing,login] [--concurrency 2]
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
import { blankDocument } from "../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../src/core/model/types.ts";
import { chainOf, countTool, liveInitScript, providersReady, rawCriticTexts, resolvedOf, sendAgent, toolsOf, waitThread } from "./benchmark/criticHarness.ts";
import { ROOT, sleep, startSession, type Session } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
};

/* ───────── encargos ───────── */

interface Brief {
  id: string;
  title: string;
  frames: { id: string; width: number; height: number }[];
  prompt: string;
}

const scope = (ids: string[]) =>
  `Trabaja solo dentro de ${ids.length > 1 ? "los frames" : "el frame"} ${ids.map((i) => `\`${i}\``).join(", ")} (ya ${ids.length > 1 ? "existen y están vacíos" : "existe y está vacío"}). No crees otros frames raíz ni toques el resto de la página.`;

export const BRIEFS: Brief[] = [
  { id: "pricing", title: "Tarjeta de precios (escritorio)", frames: [{ id: "b-pricing", width: 1280, height: 800 }],
    prompt: "Diseña una tarjeta de precios para el plan Pro en escritorio: nombre del plan, precio mensual, 4 ventajas y un botón principal." },
  { id: "login", title: "Login móvil 390×844", frames: [{ id: "b-login", width: 390, height: 844 }],
    prompt: "Diseña una pantalla de inicio de sesión móvil: marca, título, email, contraseña con «mostrar», botón Entrar, enlace «¿Olvidaste tu contraseña?» y alternativa con Google." },
  { id: "dashboard", title: "Cabecera de dashboard con 4 KPIs (1440)", frames: [{ id: "b-dashboard", width: 1440, height: 360 }],
    prompt: "Diseña la cabecera de un dashboard de 1440 px: título, selector de rango de fechas, acción principal y 4 KPIs (ingresos, usuarios activos, conversión, cancelaciones) con su variación frente al periodo anterior." },
  { id: "settings", title: "Formulario de ajustes", frames: [{ id: "b-settings", width: 1280, height: 900 }],
    prompt: "Diseña un formulario de ajustes de perfil: nombre, email, zona horaria (desplegable), idioma, 3 interruptores de notificaciones, Guardar/Cancelar y un error de validación visible en el email." },
  { id: "hero", title: "Hero de landing", frames: [{ id: "b-hero", width: 1440, height: 900 }],
    prompt: "Diseña el hero de una landing para una app de facturación para autónomos: titular, subtítulo, 2 CTAs, prueba social y una maqueta del producto construida con formas." },
  { id: "deck", title: "Mini deck de 3 diapositivas", frames: [1, 2, 3].map((n) => ({ id: `b-deck-${n}`, width: 1280, height: 720 })),
    prompt: "Diseña un mini deck de 3 diapositivas: portada, problema con 3 puntos y cierre con llamada a la acción. Mismo estilo en las tres." },
];

/* ───────── resultado ───────── */

interface BriefResult {
  id: string;
  title: string;
  status: "ok" | "error" | "aborted";
  error?: string;
  threadId?: string;
  criticProvider: string;
  audit: { errors: number; warnings: number; byKind: Record<string, number> } | { error: string };
  rounds: number;
  /** Veredicto final del servidor: aprobado en alguna ronda. */
  approved: boolean;
  scores: { first?: Record<string, number>; last?: Record<string, number>; firstAvg?: number; lastAvg?: number; low?: string };
  findings: { alta: number; media: number; baja: number };
  structured: boolean;
  resolved?: unknown[];
  costUsd: number;
  tokens: { input: number; cached: number; output: number; critic?: { input: number; cached: number; output: number } };
  durationMs: { total: number; designer: number; critic: number; fix: number };
  habits: { firstTools: string[]; batches: number; screenshots: number; audits: number; getNodes: number; guidelines: number; textFit: number; criticTools: string[] };
  screenshots: string[];
}

const avg = (s: Record<string, number> | undefined) => (s ? Math.round((CRITERIA.reduce((a, k) => a + (s[k] ?? 0), 0) / CRITERIA.length) * 10) / 10 : undefined);

function auditOf(doc: JavDocument, ids: string[]): BriefResult["audit"] {
  try {
    const a = auditDesign(doc, { ids });
    return { errors: a.summary.errors, warnings: a.summary.warnings, byKind: a.summary.byKind as Record<string, number> };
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
const money = (n: number) => `$${n.toFixed(2)}`;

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
  const num = (f: (r: BriefResult) => number | undefined) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);
  const mean = (f: (r: BriefResult) => number | undefined) => {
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
    ms: num((r) => r.durationMs.total),
  };
}

async function compare(oldPath: string, newPath: string) {
  const load = async (p: string) => JSON.parse(await readFile(p, "utf8")) as { results: BriefResult[]; config?: unknown };
  const [a, b] = [await load(oldPath), await load(newPath)];
  const delta = (x: number | undefined, y: number | undefined, lowerBetter = false) => {
    if (x === undefined || y === undefined) return "—";
    const d = Math.round((y - x) * 100) / 100;
    const mark = d === 0 ? "=" : (d < 0) === lowerBetter ? "+" : "-";
    return `${x}→${y} (${d > 0 ? "+" : ""}${d}${mark === "=" ? "" : mark === "+" ? " mejor" : " peor"})`;
  };
  const auditN = (r: BriefResult | undefined, k: "errors" | "warnings") => (!r || "error" in r.audit ? undefined : r.audit[k]);
  console.log(`antes: ${oldPath}\ndespués: ${newPath}\n`);
  for (const id of [...new Set([...a.results, ...b.results].map((r) => r.id))]) {
    const x = a.results.find((r) => r.id === id), y = b.results.find((r) => r.id === id);
    console.log(`${pad(id, 10)} errores ${delta(auditN(x, "errors"), auditN(y, "errors"), true)} · avisos ${delta(auditN(x, "warnings"), auditN(y, "warnings"), true)} · nota final ${delta(x?.scores.lastAvg, y?.scores.lastAvg)} · aprobado ${x?.approved ?? "—"}→${y?.approved ?? "—"} · coste ${delta(x?.costUsd, y?.costUsd, true)}`);
  }
  const [ta, tb] = [totals(a.results), totals(b.results)];
  console.log(`\nTOTAL errores ${delta(ta.errors, tb.errors, true)} · avisos ${delta(ta.warnings, tb.warnings, true)} · nota final ${delta(ta.lastAvg, tb.lastAvg)} · aprobados ${delta(ta.approved, tb.approved)} · coste ${delta(ta.costUsd, tb.costUsd, true)}`);
}

/* ───────── ejecución ───────── */

async function runBrief(s: Session, brief: Brief, cfg: Config, spent: () => number, outDir: string, onCost: (usd: number) => void): Promise<BriefResult> {
  const p = s.page;
  const ids = brief.frames.map((f) => f.id);
  const base: BriefResult = {
    id: brief.id, title: brief.title, status: "error", criticProvider: "?", audit: { error: "sin ejecutar" }, rounds: 0, approved: false, scores: {},
    findings: { alta: 0, media: 0, baja: 0 }, structured: false, costUsd: 0, tokens: { input: 0, cached: 0, output: 0 },
    durationMs: { total: 0, designer: 0, critic: 0, fix: 0 }, habits: habitsOf([], []), screenshots: [],
  };
  const started = Date.now();
  let thread: ChatThread | undefined;
  try {
    const threadId = await sendAgent(p, {
      ref: `bench-${brief.id}`, provider: "claude", model: cfg.model, settings: cfg.settings, role: "designer", review: cfg.rounds, withSelection: false,
      prompt: `${brief.prompt}\n\n${scope(ids)}`,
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
  base.costUsd = Math.round((threadCost(u) ?? 0) * 1000) / 1000;
  base.tokens = { input: u?.inputTokens ?? 0, cached: u?.cachedTokens ?? 0, output: u?.outputTokens ?? 0 };
  const cs = thread.sessions.critic;
  const ct = cs ? u?.bySession?.[cs] : undefined;
  if (ct) base.tokens.critic = { input: ct.input, cached: ct.cached, output: ct.output };

  await sleep(1500); // el DocStore escribe con retardo
  const doc = JSON.parse(await readFile(join(s.docsDir, "bench.jav"), "utf8")) as JavDocument;
  base.audit = auditOf(doc, ids);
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
  const briefs = only ? BRIEFS.filter((b) => only.includes(b.id)) : BRIEFS;
  if (!briefs.length) throw new Error(`--only sin encargos conocidos (${BRIEFS.map((b) => b.id).join(", ")})`);
  const model = "claude-sonnet-5-5";
  const budgetUsd = 1;
  const cfg: Config = {
    model, rounds: Math.max(0, Math.min(3, Number(opt("--rounds") ?? 1))), critic,
    maxUsd: Number(opt("--max-usd") ?? 10), timeoutMs: Number(opt("--timeout-min") ?? 20) * 60_000,
    concurrency: Math.max(1, Math.min(3, Number(opt("--concurrency") ?? 2))),
    settings: { model, effort: null, plan: false, permissions: { level: "design", export: false, remoteImages: false }, budgetUsd, criticProvider: critic },
  };
  assertSafePorts({ server: port, cdp: port + 1 });
  if (!live) {
    console.log([
      "bench-design (simulacro: no se lanza nada ni se gasta dinero).",
      `Con --live: servidor aislado en 127.0.0.1:${port} y Chrome por CDP en ${port + 1}, documentos y JAV_PRIVATE_DIR temporales.`,
      `Diseñador claude/${model} (${budgetUsd} USD/turno), ${cfg.rounds} ronda(s) de crítica, Crítico ${critic === "other" ? "de la otra familia (Codex)" : "del mismo proveedor"}.`,
      `Concurrencia ${cfg.concurrency}, tope total ${money(cfg.maxUsd)} (se paran los hilos al superarlo), ${cfg.timeoutMs / 60_000} min por encargo.`,
      ...briefs.map((b) => `  · ${b.id}: ${b.title} → ${b.frames.map((f) => `${f.id} ${f.width}×${f.height}`).join(", ")}`),
    ].join("\n"));
    return;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = resolve(opt("--out") ?? join(ROOT, ".factory", "bench", `design-${stamp}`));
  await mkdir(outDir, { recursive: true });
  const doc = blankDocument("Benchmark de diseño");
  let x = 0;
  const roots: JavNode[] = [];
  for (const b of BRIEFS) for (const f of b.frames) {
    roots.push({ id: f.id, type: "frame", name: `${b.title} · ${f.id}`, x, y: 0, width: f.width, height: f.height, fill: "#ffffff" } as JavNode);
    x += f.width + 200;
  }
  doc.pages[0]!.children = roots;

  const s = await startSession({ docs: { bench: doc }, port, ...(opt("--dist") ? { distDir: opt("--dist")! } : {}) });
  const results: BriefResult[] = [];
  const spentDone = () => results.reduce((a, r) => a + r.costUsd, 0);
  // Gasto de los hilos aún en marcha: cada uno se vigila con lo terminado + lo suyo; con concurrencia, se suma lo vivo.
  const live$ = new Map<string, number>();
  try {
    await s.open(liveInitScript({ provider: "claude", role: "designer", review: cfg.rounds, withSelection: false, captureSelection: false, notify: false, settings: { claude: cfg.settings } }));
    const providers = await providersReady(s.page);
    if (!providers.some((x) => x.id === "claude" && x.available)) throw new Error("Claude no está disponible en el servidor aislado");
    if (critic === "other" && !providers.some((x) => x.id === "codex" && x.available)) console.log("aviso: Codex no está instalado; el Crítico será Claude");
    const queue = [...briefs];
    let stop = false;
    const worker = async () => {
      while (!stop) {
        const b = queue.shift();
        if (!b) return;
        const spent = () => spentDone() + [...live$].filter(([k]) => k !== b.id).reduce((a, [, v]) => a + v, 0);
        live$.set(b.id, 0);
        const r = await runBrief(s, b, cfg, spent, outDir, (usd) => live$.set(b.id, usd));
        live$.delete(b.id);
        results.push(r);
        console.log(`[${b.id}] ${r.status} · ${money(r.costUsd)} · total ${money(spentDone())}`);
        if (r.status === "aborted" || spentDone() > cfg.maxUsd) stop = true;
      }
    };
    await Promise.all(Array.from({ length: cfg.concurrency }, worker));
    for (const b of queue) results.push({ id: b.id, title: b.title, status: "aborted", error: "no se lanzó: tope de gasto", criticProvider: "—", audit: { error: "sin ejecutar" }, rounds: 0, approved: false, scores: {}, findings: { alta: 0, media: 0, baja: 0 }, structured: false, costUsd: 0, tokens: { input: 0, cached: 0, output: 0 }, durationMs: { total: 0, designer: 0, critic: 0, fix: 0 }, habits: habitsOf([], []), screenshots: [] });
    results.sort((a, b) => BRIEFS.findIndex((x) => x.id === a.id) - BRIEFS.findIndex((x) => x.id === b.id));
    await writeFile(join(outDir, "bench.jav"), await readFile(join(s.docsDir, "bench.jav"), "utf8")).catch(() => {});
  } finally {
    const summary = { startedAt: stamp, config: { ...cfg, settings: undefined, runtime: s.runtime }, totals: totals(results), results, editorErrors: s.page.errors.slice(0, 20) };
    await writeFile(join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
    await s.close();
    console.log(`\n${table(results)}\n`);
    console.log(`evidencia: ${outDir}`);
    console.log(`resumen: ${join(outDir, "summary.json")}`);
  }
}

await main();
