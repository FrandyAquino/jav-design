/**
 * Orquestador de la spec 065 con modelos REALES (Claude): servidor, documentos, `JAV_PRIVATE_DIR` y Chrome del editor
 * aislados. Gasta dinero: sin `--live` solo describe lo que haría.
 *
 *   npx tsx scripts/check-orchestra-live.ts [--live] [--scenario variants|split] [--axis layout|style|creative] [--n 2] [--port 4992] [--dist dist] [--timeout-min 20]
 *
 * `variants`: N variaciones automáticas de un frame (el orquestador escribe las direcciones).
 * `split`: Repartir con orquestador (plan → agentes → revisión → correcciones).
 * Imprime la evidencia (direcciones/partes, estados, herramientas del orquestador y coste) y sale con 1 si algo falla.
 */
import type { ChatThread } from "../src/core/agents/chat.ts";
import { threadCost } from "../src/core/agents/usage.ts";
import type { JavDocument } from "../src/core/model/types.ts";
import { blankDocument } from "../src/core/library/starter.ts";
import { liveInitScript, providersReady, readThread, toolsOf } from "./benchmark/criticHarness.ts";
import { sleep, startSession, until } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
};
const live = argv.includes("--live");
const scenario = opt("--scenario") ?? "variants";
if (scenario !== "variants" && scenario !== "split") throw new Error("--scenario debe ser variants o split");
const axis = opt("--axis") ?? "layout";
if (!["layout", "style", "creative"].includes(axis)) throw new Error("--axis debe ser layout, style o creative");
const n = Math.max(1, Math.min(4, Number(opt("--n") ?? 2)));
const port = Number(opt("--port") ?? 4992);
const distDir = opt("--dist");
const timeoutMs = Number(opt("--timeout-min") ?? 20) * 60_000;
const MODEL = "claude-sonnet-5-5";
const BUDGET_USD = 1;
const settings = { model: MODEL, effort: null, plan: false, permissions: { level: "design", export: false, remoteImages: false }, budgetUsd: BUDGET_USD };
assertSafePorts({ server: port, cdp: port + 1 });

const TASK = scenario === "split" ? "Landing breve de una app de notas: cabecera con CTA y una sección de 3 ventajas." : "";
const spec =
  scenario === "split"
    ? { mode: "split", orchestrate: true, task: TASK, agents: Array.from({ length: n }, () => ({ provider: "claude", settings })), target: { kind: "screens", preset: "desktop" }, withSelection: false }
    : { mode: "variants", task: "", agents: Array.from({ length: n }, () => ({ provider: "claude", settings })), variant: { sourceId: "hero", axis, judge: n >= 2, auto: true }, withSelection: false };

if (!live) {
  console.log([
    "check-orchestra-live (simulacro: no se lanza nada ni se gasta dinero).",
    `Con --live: servidor aislado en 127.0.0.1:${port} y Chrome del editor por CDP en ${port + 1}.`,
    `Envía agent:launch ${JSON.stringify(spec)}`,
    `Espera al orquestador y a los agentes (máx. ${timeoutMs / 60_000} min). Coste esperado ≈ ${(n + 2) * BUDGET_USD} USD como mucho.`,
  ].join("\n"));
  process.exit(0);
}

function heroDoc(): JavDocument {
  const doc = blankDocument("Orquestador");
  doc.pages[0]!.children.push({
    type: "frame",
    id: "hero",
    name: "Hero",
    x: 0,
    y: 0,
    width: 1200,
    height: 640,
    layout: "vertical",
    gap: 24,
    padding: 64,
    fill: "#FFFFFF",
    children: [
      { type: "text", id: "hero-title", text: "Tus notas, siempre a mano", fontSize: 56, fontWeight: 700, color: "#111111" },
      { type: "text", id: "hero-sub", text: "Escribe, organiza y encuentra cualquier idea en segundos.", fontSize: 20, color: "#555555" },
      { type: "frame", id: "hero-cta", name: "CTA", padding: [14, 24], radius: 10, fill: "#4F46E5", children: [{ type: "text", id: "hero-cta-t", text: "Empezar gratis", color: "#FFFFFF", fontWeight: 600 }] },
    ],
  } as never);
  return doc;
}

const s = await startSession({ docs: { live: heroDoc() }, port, ...(distDir ? { distDir } : {}) });
let failed = false;
try {
  await s.open(liveInitScript({ review: 0 }));
  const p = s.page;
  const providers = await providersReady(p);
  if (!providers.find((x) => x.id === "claude")?.available) throw new Error("Claude Code no está disponible");
  await p.evaluate(`window.__liveSocket.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='agent:launched'||m.type==='agent:error')window.__launch=m;})`);
  await p.evaluate(`window.__liveSocket.send(${JSON.stringify(JSON.stringify({ type: "agent:launch", ref: "live-1", spec }))})`);
  const launched = await until(() => p.evaluate<{ type: string; groupId?: string; threadIds?: string[]; message?: string } | null>("window.__launch||null"), 60_000);
  if (launched.type !== "agent:launched") throw new Error(`lanzamiento rechazado: ${launched.message}`);
  const groupId = launched.groupId!;
  const leadId = launched.threadIds![0]!;
  console.log(`grupo ${groupId} · orquestador ${leadId}`);

  const started = Date.now();
  const groupThreads = async (): Promise<ChatThread[]> => {
    const all = Object.values(await p.evaluate<Record<string, ChatThread>>("window.__liveThreads"));
    const ids = all.filter((t) => t.group?.id === groupId || t.judge?.groupId === groupId).map((t) => t.id);
    const fresh: ChatThread[] = [];
    for (const id of ids) {
      const t = await readThread(p, id);
      if (t) fresh.push(t);
    }
    return fresh;
  };
  let last = "";
  let idleSince = 0;
  for (;;) {
    if (Date.now() - started > timeoutMs) throw new Error("tiempo agotado");
    const threads = await groupThreads();
    const members = threads.filter((t) => t.group);
    const running = threads.filter((t) => t.status === "running").length;
    const line = `${Math.round((Date.now() - started) / 1000)} s · ${members.length} agentes · ${running} trabajando`;
    if (line.replace(/^\d+ s/, "") !== last) console.log(line);
    last = line.replace(/^\d+ s/, "");
    // El orquestador puede volver tras unos segundos (revisión, siguiente variación): se espera 20 s sin nadie.
    if (members.length && running === 0) {
      idleSince ||= Date.now();
      if (Date.now() - idleSince > 20_000) break;
    } else idleSince = 0;
    const lead = threads.find((t) => t.id === leadId);
    if (!members.length && lead && lead.status !== "running" && lead.items.some((i) => i.kind === "status" && /No se pudo|detenida/.test(i.text))) break;
    await sleep(5_000);
  }

  const threads = await groupThreads();
  const lead = threads.find((t) => t.id === leadId);
  const members = threads.filter((t) => t.group).sort((a, b) => a.group!.index - b.group!.index);
  const cost = threads.reduce((sum, t) => sum + (threadCost(t.usage) ?? 0), 0);
  console.log("\n── Orquestador");
  console.log(`estados: ${lead?.items.filter((i) => i.kind === "status").map((i) => i.text).join(" | ")}`);
  console.log(`herramientas: ${toolsOf(lead?.items ?? []).join(", ")}`);
  console.log("\n── Agentes");
  for (const m of members) {
    const said = m.items.findLast((i) => i.kind === "assistant")?.text ?? "";
    console.log(`${m.agentName} · ${m.group!.part ?? m.group!.direction ?? ""} · ${m.status} · ${toolsOf(m.items).length} herramientas\n   ${said.slice(0, 300).replace(/\n/g, " ")}`);
  }
  const judge = threads.find((t) => t.judge && !t.judge.lead);
  if (judge) console.log(`\n── Crítico: ${(judge.items.findLast((i) => i.kind === "assistant")?.text ?? "").slice(0, 600)}`);
  console.log(`\nCoste total ≈ ${cost.toFixed(2)} USD · ${Math.round((Date.now() - started) / 1000)} s`);

  const writes = (lead?.items ?? []).filter((i) => i.kind === "tool" && /batch_design|set_variables|apply_style/.test(i.tool ?? "")).length;
  if (writes) throw new Error(`el orquestador intentó escribir (${writes} llamadas)`);
  if (members.length !== n && scenario === "variants") throw new Error(`se esperaban ${n} variaciones y hay ${members.length}`);
  if (!members.length) throw new Error("no se lanzó ningún agente");
  if (members.some((m) => m.status === "error")) throw new Error("algún agente terminó con error");
  if (scenario === "variants" && new Set(members.map((m) => m.group!.direction)).size !== members.length) throw new Error("direcciones repetidas");
} catch (err) {
  failed = true;
  console.error(`FALLO: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  await s.close();
}
process.exit(failed ? 1 : 0);
