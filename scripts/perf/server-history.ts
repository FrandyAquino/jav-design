/**
 * Coste del SERVIDOR en deshacer/rehacer y confirmar texto (docs/perf/HISTORY.md). Solo herramienta de desarrollo.
 *
 *   npx tsx scripts/perf/server-history.ts [--sizes 10000,50000] [--rounds 20] [--app "<…>/Jav Design.app"]
 *     [--profile] [--out <dir>]
 *
 * Servidor aislado (documentos, `JAV_PRIVATE_DIR`, exportaciones y skills en un temporal; `JAV_SPAWN=0`): el de
 * `src/` con tsx o, con `--app`, el `server.mjs` empaquetado con `ELECTRON_RUN_AS_NODE` (el mismo binario que la app).
 * Un editor simulado (Origin exacto, `doc:subscribe` protocol 1) repite por ronda: mover una tarjeta (`ops`), deshacer,
 * rehacer y cambiar un texto (`ops`, como confirmar texto). Por paso: ms desde enviar hasta recibir el `doc:delta`
 * completo (servidor + WS en loopback) y bytes del mensaje. Cada mensaje se parsea aparte (coste del `JSON.parse` del
 * cliente, en este proceso). Con `--profile`, perfil de CPU del servidor por el inspector solo durante las rondas
 * y el tiempo inclusivo de las funciones del camino caliente.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket as NodeWs } from "ws";
import { freePort, sleep } from "../benchmark/harness.ts";
import { assertSafePorts } from "../safePorts.ts";
import { sizedDoc } from "./fixtures.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
const flag = (name: string) => argv.includes(`--${name}`);
const SIZES = (arg("sizes") ?? "10000,50000").split(",").map(Number).filter((n) => n > 0);
const ROUNDS = Number(arg("rounds") ?? 20);
const WARM = 3;
const APP = arg("app") ? resolve(arg("app")!) : undefined;
const PROFILE = flag("profile");
const STAMP = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = arg("out") ? resolve(arg("out")!) : undefined;
const r1 = (v: number) => Math.round(v * 10) / 10;
const log = (s: string) => process.stderr.write(`[history ${new Date().toISOString().slice(11, 19)}] ${s}\n`);

function stats(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const q = (p: number) => {
    if (!s.length) return null;
    const pos = (s.length - 1) * p, lo = Math.floor(pos), hi = Math.ceil(pos);
    return r1(s[lo]! + (s[hi]! - s[lo]!) * (pos - lo));
  };
  return { n: s.length, p50: q(0.5), p95: q(0.95), max: s.length ? r1(s.at(-1)!) : null };
}

// CDP del inspector de Node: JSON externo sin tipar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

async function inspector(port: number) {
  let url = "";
  for (let n = 0; n < 100 && !url; n++) {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json() as Promise<Json[]>).catch(() => null);
    url = list?.[0]?.webSocketDebuggerUrl ?? "";
    if (!url) await sleep(100);
  }
  if (!url) throw new Error("inspector: sin destino");
  const ws = new NodeWs(url);
  await new Promise<void>((r, j) => { ws.once("open", () => r()); ws.once("error", j); });
  let seq = 0;
  const waiting = new Map<number, (v: Json) => void>();
  ws.on("message", (d) => { const m = JSON.parse(String(d)); if (m.id && waiting.has(m.id)) { waiting.get(m.id)!(m); waiting.delete(m.id); } });
  const send = (method: string, params: Json = {}) => new Promise<Json>((r) => { const id = ++seq; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  return { send, close: () => ws.close() };
}

/** Tiempo inclusivo (ms) por nombre de función: cada muestra cuenta una vez por función distinta en su pila. */
function inclusive(profile: Json): { total: number; byName: Map<string, number>; self: Map<string, number> } {
  const nodes = new Map<number, Json>(profile.nodes.map((n: Json) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const byName = new Map<string, number>();
  const self = new Map<string, number>();
  let total = 0;
  const label = (n: Json) => `${n.callFrame.functionName || "(anónima)"} ${String(n.callFrame.url).split("/").slice(-2).join("/")}:${n.callFrame.lineNumber + 1}`;
  profile.samples.forEach((id: number, i: number) => {
    const dt = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    const leaf = nodes.get(id)!;
    total += dt;
    self.set(label(leaf), (self.get(label(leaf)) ?? 0) + dt);
    const seen = new Set<string>();
    for (let cur: number | undefined = id; cur !== undefined; cur = parent.get(cur)) {
      const name = label(nodes.get(cur)!);
      if (seen.has(name)) continue;
      seen.add(name);
      byName.set(name, (byName.get(name) ?? 0) + dt);
    }
  });
  return { total, byName, self };
}

async function suite(nodes: number) {
  const { doc, bytes } = sizedDoc(nodes);
  const tmp = await mkdtemp(join(tmpdir(), "jav-perf-history-"));
  const docs = join(tmp, "documents");
  await mkdir(docs);
  await writeFile(join(docs, "benchmark.jav"), JSON.stringify(doc));
  const port = await freePort();
  const inspectPort = PROFILE ? await freePort() : 0;
  assertSafePorts({ server: port });
  const env: NodeJS.ProcessEnv = { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: docs, JAV_PRIVATE_DIR: join(tmp, "private"), JAV_SPAWN: "0",
    JAV_EXPORT_SANDBOX: join(tmp, "exports"), JAV_SKILLS_DIR: join(tmp, "skills"), JAV_FONTS_OFFLINE: "1", JAV_FONTS_CACHE_DIR: join(tmp, "fonts"), JAV_WEB_IMPORT: "0" };
  for (const k of ["NODE_OPTIONS", "JAV_DEV"]) delete env[k];
  const inspect = PROFILE ? [`--inspect=127.0.0.1:${inspectPort}`] : [];
  let child: ChildProcess | undefined;
  let sock: NodeWs | undefined;
  try {
    if (APP) {
      const exe = join(APP, "Contents/MacOS/Jav Design");
      const res = join(APP, "Contents/Resources");
      child = spawn(exe, [...inspect, join(res, "server/server.mjs")], { env: { ...env, ELECTRON_RUN_AS_NODE: "1", JAV_DIST_DIR: join(res, "editor"), JAV_MCP_BUNDLE: join(res, "server/mcp.mjs") }, stdio: ["ignore", "ignore", "inherit"] });
    } else {
      child = spawn(process.execPath, [...inspect, "--import", "tsx", "src/server/main.ts"], { cwd: ROOT, env, stdio: ["ignore", "ignore", "inherit"] });
    }
    for (let n = 0; ; n++) {
      if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false)) break;
      if (n > 300) throw new Error("el servidor no arrancó");
      await sleep(100);
    }
    const origin = `http://127.0.0.1:${port}`;
    sock = new NodeWs(`ws://127.0.0.1:${port}/ws`, { headers: { origin }, maxPayload: 256 * 1024 * 1024 });
    let waiter: ((m: { at: number; text: string }) => void) | null = null;
    sock.on("message", (data) => {
      const at = performance.now();
      const text = String(data);
      if (!text.startsWith('{"type":"doc')) return;
      const w = waiter;
      waiter = null;
      w?.({ at, text });
    });
    await new Promise<void>((r, j) => { sock!.once("open", () => r()); sock!.once("error", j); });
    const next = (timeout = 60_000) => new Promise<{ at: number; text: string }>((r, j) => {
      const t = setTimeout(() => j(new Error("sin doc:* a tiempo")), timeout);
      waiter = (m) => { clearTimeout(t); r(m); };
    });
    let ready = next(120_000);
    sock.send(JSON.stringify({ type: "doc:subscribe", protocol: 1 }));
    await ready;
    ready = next(120_000);
    sock.send(JSON.stringify({ type: "open", id: "benchmark" }));
    // Primer snapshot del documento (puede llegar antes otro del activo anterior).
    for (let m = await ready; !m.text.includes('"id":"benchmark"'); ) { ready = next(120_000); m = await ready; }
    await sleep(1500);

    type Step = "nudge" | "undo" | "redo" | "text";
    const ms: Record<Step, number[]> = { nudge: [], undo: [], redo: [], text: [] };
    const sizes: Record<Step, number[]> = { nudge: [], undo: [], redo: [], text: [] };
    const parse: Record<Step, number[]> = { nudge: [], undo: [], redo: [], text: [] };
    const kinds = new Set<string>();
    const step = async (name: Step, message: unknown, keep: boolean) => {
      const seen = next();
      const t0 = performance.now();
      sock!.send(JSON.stringify(message));
      const m = await seen;
      const p0 = performance.now();
      JSON.parse(m.text);
      const p1 = performance.now();
      kinds.add(m.text.slice(9, m.text.indexOf('"', 9)));
      if (!keep) return;
      ms[name].push(m.at - t0);
      sizes[name].push(m.text.length);
      parse[name].push(p1 - p0);
    };
    const cards = nodes / 10;
    // Perfil por paso: una ventana por mensaje (enviar → delta recibido) y otra para el guardado agrupado posterior.
    const insp = PROFILE ? await inspector(inspectPort) : undefined;
    if (insp) {
      await insp.send("Profiler.enable");
      await insp.send("Profiler.setSamplingInterval", { interval: 100 });
    }
    const windows = new Map<string, { total: number; byName: Map<string, number>; self: Map<string, number> }>();
    const profiled = async (name: string, keep: boolean, fn: () => Promise<unknown>) => {
      if (!insp || !keep) return fn();
      await insp.send("Profiler.start");
      await fn();
      const { profile } = (await insp.send("Profiler.stop")).result;
      const cur = inclusive(profile);
      const acc = windows.get(name) ?? { total: 0, byName: new Map(), self: new Map() };
      acc.total += cur.total;
      for (const [k, v] of cur.byName) acc.byName.set(k, (acc.byName.get(k) ?? 0) + v);
      for (const [k, v] of cur.self) acc.self.set(k, (acc.self.get(k) ?? 0) + v);
      windows.set(name, acc);
    };
    for (let i = 0; i < ROUNDS + WARM; i++) {
      const keep = i >= WARM;
      const card = `c${(i * 37) % cards}`;
      await profiled("nudge", keep, () => step("nudge", { type: "ops", docId: "benchmark", ops: [{ op: "update", id: `${card}-card`, props: { x: 10 + i } }] }, keep));
      await sleep(30);
      await profiled("undo", keep, () => step("undo", { type: "undo" }, keep));
      await sleep(30);
      await profiled("redo", keep, () => step("redo", { type: "redo" }, keep));
      await sleep(30);
      await profiled("text", keep, () => step("text", { type: "ops", docId: "benchmark", ops: [{ op: "update", id: `${card}-title`, props: { text: `Título medido ${i}` } }] }, keep));
      // Guardado agrupado (250 ms después del último cambio), fuera de las ventanas de interacción.
      await profiled("save", keep, () => sleep(400));
    }
    let cpu: Json;
    if (insp) {
      insp.close();
      const pick = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1]).filter(([k]) => !/^\((root|idle|program)\)/.test(k)).slice(0, n)
        .map(([k, v]) => ({ fn: k, perStepMs: r1(v / ROUNDS) }));
      cpu = Object.fromEntries([...windows].map(([k, w]) => [k, { sampledPerStepMs: r1(w.total / ROUNDS), busyPerStepMs: r1((w.total - (w.self.get("(idle) :0") ?? 0)) / ROUNDS), inclusive: pick(w.byName, 45), self: pick(w.self, 20) }]));
    }
    const out = {
      nodes, docBytes: bytes, rounds: ROUNDS, kinds: [...kinds],
      roundTripMs: Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, stats(v)])),
      messageBytes: Object.fromEntries(Object.entries(sizes).map(([k, v]) => [k, stats(v)])),
      clientParseMs: Object.fromEntries(Object.entries(parse).map(([k, v]) => [k, stats(v)])),
      ...(cpu ? { cpu } : {}),
    };
    log(`${nodes}: ${Object.entries(out.roundTripMs).map(([k, v]) => `${k} p50 ${v.p50} p95 ${v.p95}`).join(" · ")}`);
    return out;
  } finally {
    sock?.close();
    if (child && child.exitCode === null) {
      const exit = new Promise((r) => child!.once("exit", r));
      child.kill("SIGTERM");
      await Promise.race([exit, sleep(5000)]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}

const report: Json = { at: new Date().toISOString(), server: APP ?? "src (tsx)", load: { before: loadavg().map(r1) }, sizes: [] };
for (const n of SIZES) report.sizes.push(await suite(n));
report.load.after = loadavg().map(r1);
const text = JSON.stringify(report, null, 2) + "\n";
if (OUT) {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `server-history-${APP ? "app" : "src"}-${STAMP}.json`);
  writeFileSync(file, text);
  log(`informe: ${file}`);
} else process.stdout.write(text);

