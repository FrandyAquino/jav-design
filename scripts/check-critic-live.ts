/**
 * Cadena de crítica automática con un modelo REAL (Claude): Diseñador → Crítico con rúbrica json → veredicto del
 * servidor → corrección o fin. Servidor, documentos, `JAV_PRIVATE_DIR` y Chrome del editor aislados (el editor hace
 * de puente para `jav_screenshot`). Gasta dinero: sin `--live` solo describe lo que haría.
 *
 *   npx tsx scripts/check-critic-live.ts [--live] [--scenario default|flawed] [--brief «…»] [--port 4990] [--dist dist] [--timeout-min 15]
 *
 * Evidencia JSON en una carpeta temporal propia (se imprime la ruta). Para leer el mensaje del Crítico tal como lo
 * escribió (antes de que el servidor oculte el bloque) se leen, solo lectura, las sesiones que el CLI de Claude
 * guarda en `~/.claude/projects/*\/<sesión>.jsonl`.
 */
import { copyFile, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItem, ChatThread } from "../src/core/agents/chat.ts";
import { judgeCritique, lowScores } from "../src/core/agents/critique.ts";
import { auditDesign, type DesignAudit } from "../src/core/agents/designAudit.ts";
import type { JavDocument, JavNode } from "../src/core/model/types.ts";
import { threadCost } from "../src/core/agents/usage.ts";
import { blankDocument } from "../src/core/library/starter.ts";
import { startSession, sleep, until } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
};
const live = argv.includes("--live");
const port = Number(opt("--port") ?? 4990);
const distDir = opt("--dist");
const timeoutMs = Number(opt("--timeout-min") ?? 15) * 60_000;
const MODEL = "claude-sonnet-5-5";
const BUDGET_USD = 1.5;
const scenario = opt("--scenario") ?? "default";
if (scenario !== "default" && scenario !== "flawed") throw new Error("--scenario debe ser default o flawed");
const flawed = scenario === "flawed";
const PROMPT = opt("--brief") ?? (flawed
  ? "Cambia solo el texto del botón a «Empezar ahora». No toques nada más."
  : "Diseña una tarjeta de precios para un plan Pro en un frame de 1280×800: nombre, precio mensual, 4 ventajas y un botón principal.");
const settings = { model: MODEL, effort: null, plan: false, permissions: { level: "design", export: false, remoteImages: false }, budgetUsd: BUDGET_USD };

assertSafePorts({ server: port, cdp: port + 1 });

if (!live) {
  console.log([
    "check-critic-live (simulacro: no se lanza nada ni se gasta dinero).",
    `Con --live: servidor aislado en 127.0.0.1:${port}, Chrome del editor por CDP en ${port + 1}, documentos y JAV_PRIVATE_DIR temporales.`,
    `Envía por el WS del editor agent:send {provider: claude, model: ${MODEL}, role: designer, review: 1, budgetUsd: ${BUDGET_USD}/turno}`,
    `Escenario: ${scenario}${flawed ? " (tarjeta con defectos sembrados; se espera CAMBIOS → corrección)" : ""}`,
    `Encargo: «${PROMPT}»`,
    `Espera a que el hilo deje de trabajar (máx. ${timeoutMs / 60_000} min) y comprueba herramientas por turno, rúbrica estructurada,`,
    "veredicto del servidor, bloque json oculto, turno de corrección con hallazgos compactos y uso/coste. Coste esperado ≤ ~5 USD.",
  ].join("\n"));
  process.exit(0);
}

/* ───────── utilidades de evidencia ───────── */

type Json = Record<string, unknown>;

async function sessionFile(sessionId: string): Promise<string | undefined> {
  const root = join(homedir(), ".claude", "projects");
  for (const dir of await readdir(root).catch(() => [] as string[])) {
    const file = join(root, dir, `${sessionId}.jsonl`);
    if (await readFile(file, "utf8").then(() => true, () => false)) return file;
  }
  return undefined;
}

/** Mensajes de una sesión de Claude: textos del asistente, nombres de herramientas y textos del usuario. */
async function readSession(sessionId: string | undefined) {
  const out = { file: undefined as string | undefined, assistantTexts: [] as string[], tools: [] as string[], userTexts: [] as string[], audits: [] as unknown[], shots: [] as unknown[] };
  if (!sessionId) return out;
  out.file = await sessionFile(sessionId);
  if (!out.file) return out;
  for (const line of (await readFile(out.file, "utf8")).split("\n")) {
    let ev: Json;
    try {
      ev = JSON.parse(line) as Json;
    } catch {
      continue;
    }
    const msg = ev.message as { content?: unknown } | undefined;
    const content = typeof msg?.content === "string" ? [{ type: "text", text: msg.content }] : Array.isArray(msg?.content) ? (msg!.content as Json[]) : [];
    if (ev.type === "assistant") {
      const text = content.filter((c) => c.type === "text").map((c) => String(c.text)).join("\n\n");
      if (text.trim()) out.assistantTexts.push(text);
      for (const c of content) {
        if (c.type !== "tool_use") continue;
        const name = String(c.name).replace(/^mcp__[^_]+(?:_[^_]+)*?__/, "");
        out.tools.push(name);
        const input = (c.input ?? {}) as Json;
        if (name === "jav_audit_design") out.audits.push(input.ids ?? input.page ?? "(documento)");
        if (name === "jav_screenshot") out.shots.push(input.id ?? input.ids ?? "(página)");
      }
    } else if (ev.type === "user") {
      const text = content.filter((c) => c.type === "text").map((c) => String(c.text)).join("\n\n");
      if (text.trim()) out.userTexts.push(text);
    }
  }
  return out;
}

const toolsOf = (items: ChatItem[]) => [...new Set(items.filter((i) => i.kind === "tool" && i.tool).map((i) => i.tool!))];
const count = (items: ChatItem[], tool: string) => items.filter((i) => i.kind === "tool" && i.tool === tool).length;

/** Texto de un nodo por id (o `undefined`). */
function findText(d: JavDocument, id: string): string | undefined {
  let out: string | undefined;
  const walk = (n: JavNode) => { if (n.id === id) out = n.text; for (const c of n.children ?? []) walk(c); };
  for (const page of d.pages) for (const n of page.children) walk(n);
  return out;
}

/** Estado final de cada defecto sembrado (true = sigue ahí). */
function flawsOf(d: JavDocument) {
  const nodes = new Map<string, JavNode>();
  const radii = new Set<string>();
  const walk = (n: JavNode, inCard: boolean) => {
    const here = inCard || n.id === "card";
    if (here) { nodes.set(n.id, n); if (n.radius !== undefined) radii.add(JSON.stringify(n.radius)); }
    for (const c of n.children ?? []) walk(c, here);
  };
  for (const page of d.pages) for (const n of page.children) walk(n, false);
  const texts = [...nodes.values()].filter((n) => n.type === "text");
  const card = nodes.get("card");
  const cta = nodes.get("cta");
  const price = nodes.get("price");
  const name = nodes.get("plan-name");
  return {
    cardPresent: !!card,
    text11px: texts.filter((n) => n.fontSize === 11).map((n) => n.id),
    gray9a: texts.filter((n) => String(n.color).toLowerCase() === "#9a9a9a").map((n) => n.id),
    padding13: card?.padding === 13, gap18: card?.gap === 18,
    button30: cta?.height === 30,
    distinctRadii: radii.size,
    priceNotDominant: !!price && !!name && Number(price.fontSize) <= Number(name.fontSize),
  };
}

/* ───────── ejecución ───────── */

const evidenceDir = await mkdtemp(join(tmpdir(), "jav-critic-live-"));
const doc = blankDocument("Crítica en vivo");
// El harness espera a que el mundo pinte alguna raíz: un frame vacío del tamaño del encargo (el diseñador puede usarlo).
doc.pages[0]!.children = [{ id: "canvas-1280", type: "frame", name: "Frame 1280×800", x: 0, y: 0, width: 1280, height: 800, fill: "#ffffff", ...(flawed ? { children: [flawedCard()] } : {}) }];

/**
 * Tarjeta con defectos a propósito: texto de 11 px, ventajas #9a9a9a sobre blanco (contraste < 4,5), padding/gap 13 y
 * 18 fuera de escala, botón de 30 px, cinco radios distintos y precio que no domina (mismo tamaño que el nombre).
 */
function flawedCard(): JavNode {
  const benefit = (id: string, text: string): JavNode => ({ id, type: "text", name: "Ventaja", text, fontSize: 11, color: "#9a9a9a", width: "fill" });
  return {
    id: "card", type: "frame", name: "Tarjeta Pro", x: 440, y: 160, width: 400, layout: "vertical", padding: 13, gap: 18, fill: "#ffffff",
    radius: 14, stroke: { color: "#e5e5e5", width: 1 },
    children: [
      { id: "badge", type: "frame", name: "Insignia", layout: "horizontal", padding: [3, 7, 3, 7], radius: 3, fill: "#f1f1f1",
        children: [{ id: "badge-text", type: "text", name: "Texto insignia", text: "Popular", fontSize: 11, color: "#9a9a9a" }] },
      { id: "plan-name", type: "text", name: "Nombre", text: "Plan Pro", fontSize: 18, fontWeight: 600, color: "#222222" },
      { id: "price-row", type: "frame", name: "Precio", layout: "horizontal", gap: 5, radius: 9, fill: "#fafafa", padding: 6, align: "end",
        children: [
          { id: "price", type: "text", name: "Importe", text: "$29", fontSize: 18, fontWeight: 400, color: "#555555" },
          { id: "period", type: "text", name: "Periodo", text: "/mes", fontSize: 11, color: "#9a9a9a" },
        ] },
      { id: "desc", type: "text", name: "Descripción", text: "Todo lo que necesitas para crecer con tu equipo.", fontSize: 11, color: "#777777", width: "fill" },
      { id: "benefits", type: "frame", name: "Ventajas", layout: "vertical", gap: 7, width: "fill", radius: 6,
        children: [benefit("b1", "Proyectos ilimitados"), benefit("b2", "10 miembros del equipo"), benefit("b3", "Soporte prioritario"), benefit("b4", "Analíticas avanzadas")] },
      { id: "cta", type: "frame", name: "Botón principal", layout: "horizontal", height: 30, width: "fill", justify: "center", align: "center", radius: 21, fill: "#4f46e5",
        children: [{ id: "cta-label", type: "text", name: "Etiqueta botón", text: "Comprar", fontSize: 11, color: "#ffffff" }] },
    ],
  } as JavNode;
}

/** Recuento de la auditoría sobre la tarjeta (por tipo y gravedad) para comparar antes/después. */
function auditSummary(d: JavDocument): { errors: number; warnings: number; byKind: DesignAudit["summary"]["byKind"]; findings: { kind: string; severity: string; nodeIds: string[]; message: string }[] } | { error: string } {
  try {
    const a = auditDesign(d, { ids: ["card"] });
    return { errors: a.summary.errors, warnings: a.summary.warnings, byKind: a.summary.byKind, findings: a.findings.filter((f) => f.severity !== "info").map((f) => ({ kind: f.kind, severity: f.severity, nodeIds: f.nodeIds, message: f.message })) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
const auditBefore = flawed ? auditSummary(doc) : undefined;
const report: Json = { startedAt: new Date().toISOString(), scenario, port, provider: "claude", model: MODEL, budgetUsdPerTurn: BUDGET_USD, prompt: PROMPT, evidenceDir };
const checks: { name: string; ok: boolean; required: boolean; detail?: unknown }[] = [];
const check = (name: string, ok: boolean, required = true, detail?: unknown) => checks.push({ name, ok, required, ...(detail === undefined ? {} : { detail }) });

const s = await startSession({ docs: { critic: doc }, port, ...(distDir ? { distDir } : {}) });
const p = s.page;
let threadId: string | undefined;
try {
  report.runtime = s.runtime;
  await s.open(`(()=>{const Native=window.WebSocket;window.__liveEvents=[];window.__liveThreads={};window.WebSocket=class extends Native{constructor(...args){super(...args);if(String(args[0]).endsWith('/ws')){window.__liveSocket=this;this.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.type.startsWith('agent:')&&message.type!=='agent:thread')window.__liveEvents.push({type:message.type,ref:message.ref,threadId:message.threadId,message:message.message,at:Date.now()});if(message.type==='agents')window.__liveProviders=message.providers;if(message.type==='agent:thread')window.__liveThreads[message.thread.id]=message.thread;if(message.type==='agent:started')window.__liveThreadId=message.threadId;});}}};localStorage.setItem('jav.agent.prefs',JSON.stringify({provider:'claude',role:'designer',review:1,withSelection:false,captureSelection:false,notify:false,settings:{claude:${JSON.stringify(settings)}}}));})();`);
  await until(() => p.evaluate("!!window.__liveProviders"), 30_000);
  const available = await p.evaluate<boolean>(`window.__liveProviders.some(x=>x.id==='claude'&&x.available)`);
  if (!available) throw new Error("Claude no está disponible en el servidor aislado");

  const send = { type: "agent:send", ref: "critic-live-1", provider: "claude", model: MODEL, settings, prompt: PROMPT, role: "designer", review: 1, withSelection: false };
  const started = Date.now();
  await p.evaluate(`window.__liveSocket.send(${JSON.stringify(JSON.stringify(send))})`);
  await until(() => p.evaluate("window.__liveThreadId || window.__liveEvents.find(e=>e.type==='agent:error')"), 30_000);
  threadId = await p.evaluate<string | undefined>("window.__liveThreadId");
  if (!threadId) throw new Error(`agent:send rechazado: ${JSON.stringify(await p.evaluate("window.__liveEvents"))}`);
  console.log(`hilo ${threadId} en marcha; esperando (máx. ${timeoutMs / 60_000} min)…`);

  let thread: ChatThread | undefined;
  let lastLog = 0;
  await until(async () => {
    await p.evaluate(`window.__liveSocket.send(JSON.stringify({type:'agent:resync',id:${JSON.stringify(threadId)}}))`);
    await sleep(500);
    thread = await p.evaluate<ChatThread>(`window.__liveThreads[${JSON.stringify(threadId)}]`);
    if (Date.now() - lastLog > 30_000) {
      lastLog = Date.now();
      const st = thread?.items.filter((i) => i.kind === "status").map((i) => i.text).at(-1) ?? "";
      console.log(`  ${Math.round((Date.now() - started) / 1000)}s · ${thread?.status} · ${thread?.items.length ?? 0} items · ${st}`);
    }
    return thread && thread.status !== "running" ? thread : null;
  }, timeoutMs, 2_000);
  const t = thread!;
  report.elapsedMs = Date.now() - started;
  report.threadStatus = t.status;

  /* Turnos por las líneas de estado de la cadena. */
  const items = t.items;
  const idx = (pred: (i: ChatItem) => boolean) => items.findIndex(pred);
  const reviewAt = idx((i) => i.kind === "status" && i.text.startsWith("Revisión · ronda"));
  const fixAt = idx((i) => i.kind === "status" && i.text.startsWith("Corrección · ronda"));
  const approvedAt = idx((i) => i.kind === "status" && i.text === "El Crítico aprobó el diseño");
  const designerItems = items.slice(0, reviewAt < 0 ? items.length : reviewAt);
  const criticItems = reviewAt < 0 ? [] : items.slice(reviewAt, fixAt < 0 ? items.length : fixAt).filter((i) => i.role === "critic");
  const fixItems = fixAt < 0 ? [] : items.slice(fixAt + 1);
  const statuses = items.filter((i) => i.kind === "status").map((i) => i.text);
  const errors = items.filter((i) => i.kind === "error").map((i) => i.text);

  const criticSession = await readSession(t.sessions.critic);
  const designerSession = await readSession(t.sessions.designer);
  const rawCritic = criticSession.assistantTexts.at(-1) ?? "";
  const judged = judgeCritique(rawCritic);
  const visibleCritic = criticItems.filter((i) => i.kind === "assistant").map((i) => i.text).join("\n\n");
  const fixPrompt = designerSession.userTexts.find((u) => u.includes("El Crítico revisó tu trabajo"));

  report.turns = {
    designer: { tools: toolsOf(designerItems), batchCalls: count(designerItems, "jav_batch_design"), screenshots: count(designerItems, "jav_screenshot"), audits: count(designerItems, "jav_audit_design"), finalText: designerItems.filter((i) => i.kind === "assistant").at(-1)?.text.slice(0, 1500) },
    critic: reviewAt < 0 ? null : {
      tools: toolsOf(criticItems), sessionTools: criticSession.tools, auditScopes: criticSession.audits, screenshotIds: criticSession.shots,
      judgement: judged.kind === "structured"
        ? { kind: judged.kind, approvedByServer: judged.approved, modelVerdict: judged.critique.verdict, scores: judged.critique.scores, lowScores: lowScores(judged.critique), findings: judged.critique.findings }
        : judged,
      rawTail: rawCritic.slice(-3000), visibleFinal: visibleCritic.slice(-3000),
    },
    fix: fixAt < 0 ? null : { tools: toolsOf(fixItems), prompt: fixPrompt?.slice(0, 7000), promptChars: fixPrompt?.length, finalText: fixItems.filter((i) => i.kind === "assistant").at(-1)?.text.slice(0, 1500) },
  };
  report.statuses = statuses;
  report.errors = errors;
  report.sessions = { critic: criticSession.file, designer: designerSession.file };
  const usage = t.usage;
  report.usage = { costUsd: threadCost(usage), inputTokens: usage?.inputTokens, cachedTokens: usage?.cachedTokens, outputTokens: usage?.outputTokens, bySession: usage?.bySession, costBySession: usage?.costBySession };

  /* Comprobaciones. */
  check("hilo terminó sin error", t.status === "idle", true, errors);
  check("diseñador: jav_batch_design", count(designerItems, "jav_batch_design") > 0);
  check("diseñador: jav_screenshot", count(designerItems, "jav_screenshot") > 0);
  check("diseñador: jav_audit_design antes de terminar", count(designerItems, "jav_audit_design") > 0, false);
  check("hubo turno del Crítico", reviewAt >= 0 && criticItems.length > 0);
  for (const tool of ["jav_screenshot", "jav_audit_design", "jav_get_nodes"]) check(`crítico: ${tool}`, count(criticItems, tool) > 0);
  check("sesión del Crítico legible", !!criticSession.file && !!rawCritic, true, criticSession.file);
  check("rúbrica por la vía estructurada", judged.kind === "structured", true, judged.kind === "legacy" ? judged.reason : undefined);
  check("sin línea de respaldo «no trajo…»", !statuses.some((x) => x.startsWith("La crítica no trajo")));
  if (judged.kind === "structured") {
    check("ocho notas presentes", Object.keys(judged.critique.scores).length === 8);
    const serverApproved = approvedAt >= 0;
    check("veredicto del servidor coincide con judgeCritique", serverApproved === judged.approved, true, { serverApproved, expected: judged.approved, model: judged.critique.verdict });
  }
  check("bloque json oculto en el chat", !!visibleCritic && !visibleCritic.includes('"scores"'), true);
  if (fixAt >= 0) {
    check("turno de corrección con hallazgos compactos", !!fixPrompt && !fixPrompt.includes("```") && !fixPrompt.includes('"scores"') && /\[(alta|media|baja)\]|Notas por debajo/.test(fixPrompt), true, fixPrompt?.length);
    check("corrección: el diseñador trabajó", fixItems.some((i) => i.kind === "tool"), true, toolsOf(fixItems));
  } else check("sin corrección: el servidor aprobó", approvedAt >= 0, true);
  if (flawed) {
    check("escenario flawed: el servidor decidió CAMBIOS", judged.kind === "structured" && !judged.approved && fixAt >= 0 && approvedAt < 0, true);
    check("escenario flawed: el Crítico marcó alta/media", judged.kind === "structured" && judged.critique.findings.some((f) => f.severity !== "baja"), true);
    check("corrección: jav_batch_design tras «Corrección»", count(fixItems, "jav_batch_design") > 0, true, toolsOf(fixItems));
    const finalDoc = JSON.parse(await readFile(join(s.docsDir, "critic.jav"), "utf8")) as JavDocument;
    const auditAfter = auditSummary(finalDoc);
    report.audit = { before: auditBefore, after: auditAfter, ctaLabel: findText(finalDoc, "cta-label") };
    report.flaws = flawsOf(finalDoc);
  }
  check("uso y coste informados", typeof threadCost(usage) === "number" && (usage?.outputTokens ?? 0) > 0);
  check("editor sin errores de JS", p.errors.length === 0, false, p.errors);

  await copyFile(join(s.docsDir, "critic.jav"), join(evidenceDir, "critic.jav")).catch(() => {});
  await writeFile(join(evidenceDir, "thread.json"), JSON.stringify(t, null, 2));
  report.outcome = checks.every((c) => c.ok || !c.required) ? "passed" : "not-passed";
} catch (error) {
  report.outcome = "error";
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  report.events = await p.evaluate("window.__liveEvents").catch(() => []);
} finally {
  // Si algo cortó la espera, el turno no sigue gastando.
  if (threadId && report.outcome === "error") await p.evaluate(`window.__liveSocket.send(JSON.stringify({type:'agent:stop',threadId:${JSON.stringify(threadId)}}))`).catch(() => {});
  report.checks = checks;
  await writeFile(join(evidenceDir, "report.json"), JSON.stringify(report, null, 2));
  await s.close();
  for (const c of checks) console.log(`${c.ok ? "ok  " : c.required ? "FALLA" : "aviso"} ${c.name}${c.ok || c.detail === undefined ? "" : ` · ${JSON.stringify(c.detail).slice(0, 300)}`}`);
  console.log(`resultado: ${report.outcome}${report.error ? ` · ${String(report.error).split("\n")[0]}` : ""}`);
  console.log(`coste: ${JSON.stringify((report.usage as Json | undefined)?.costUsd ?? null)} USD`);
  console.log(`evidencia: ${join(evidenceDir, "report.json")}`);
  if (report.outcome !== "passed") process.exitCode = 1;
}
