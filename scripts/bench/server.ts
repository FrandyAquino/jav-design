/** Latencia de punta a punta del servidor con documentos sintéticos y servidor aislado (sin agentes reales).
 * node --import tsx scripts/bench/server.ts [--out archivo.json] [--iterations N]
 *
 * Mide para cada lote `batch` por `POST /api/rpc` (como el MCP):
 *  - rpc: hasta la respuesta HTTP (validación + applyOps + commit, en cola con `exclusive`).
 *  - delta: hasta que un editor suscrito (protocol 1) recibe el `doc:delta` con ese cambio.
 * Con 1, 4 y 6 clientes concurrentes (el tope de agentes de grupo trabajando). Y `ops` del editor por WebSocket.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { environment, printTable, summarize, type BenchResult } from "./stats.ts";
import { makeDoc } from "./fixtures.ts";
import { assertSafePorts } from "../safePorts.ts";

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const out = arg("--out");
const iterations = Number(arg("--iterations") ?? 1000);
const root = resolve(import.meta.dirname, "../..");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

const results: BenchResult[] = [];
const asResult = (name: string, samples: number[]): BenchResult => ({
  name, ...summarize(samples), gc: { samplesWithGc: 0, gcPauses: 0, gcTotalMs: 0, p99WithoutGc: "insuficiente" },
});

async function suite(label: string, cards: number) {
  const tmp = await mkdtemp(join(tmpdir(), "jav-bench-server-"));
  const docs = join(tmp, "documents");
  await mkdir(docs);
  await writeFile(join(docs, "bench.jav"), JSON.stringify(makeDoc(cards)));
  const port = await freePort();
  assertSafePorts({ server: port });
  let child: ChildProcess | undefined;
  let ws: WebSocket | undefined;
  try {
    child = spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
      cwd: root,
      // Sin agentes reales: JAV_SPAWN=0. Exportaciones y skills en el temporal.
      env: { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: docs, JAV_PRIVATE_DIR: join(tmp, "private"), JAV_SPAWN: "0", JAV_EXPORT_SANDBOX: join(tmp, "exports"), JAV_SKILLS_DIR: join(tmp, "skills"), JAV_FONTS_OFFLINE: "1" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    for (let n = 0; ; n++) {
      if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false)) break;
      if (n > 150) throw new Error("bench server: el servidor no arrancó");
      await sleep(100);
    }
    const origin = `http://127.0.0.1:${port}`;
    // Editor simulado: Origin exacto, suscripción incremental. Node 22+ trae WebSocket global (sin cabeceras),
    // así que usamos `ws`, que sí permite fijar Origin.
    const { WebSocket: NodeWs } = await import("ws");
    const sock = new NodeWs(`ws://127.0.0.1:${port}/ws`, { headers: { origin } });
    ws = sock as unknown as WebSocket;
    const pending = new Map<string, (t: number) => void>();
    let deltas = 0, snapshots = 0;
    sock.on("message", (data) => {
      const now = performance.now();
      const text = String(data);
      if (text.startsWith('{"type":"doc:delta"')) deltas++;
      else if (text.startsWith('{"type":"doc"')) snapshots++;
      else return;
      for (const [marker, done] of pending) {
        if (text.includes(marker)) {
          pending.delete(marker);
          done(now);
        }
      }
    });
    await new Promise<void>((r, j) => { sock.once("open", () => r()); sock.once("error", j); });
    sock.send(JSON.stringify({ type: "doc:subscribe", protocol: 1 }));
    await sleep(500);
    const docId = "bench";

    const rpc = async (body: unknown) => {
      const res = await fetch(`${origin}/api/rpc`, { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "mcp" }, body: JSON.stringify(body) });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) throw new Error(`rpc: ${json.error}`);
    };

    let seq = 0;
    for (const concurrency of [1, 4, 6]) {
      const rpcMs: number[] = [], deltaMs: number[] = [];
      const per = Math.ceil(iterations / concurrency);
      const warm = 50;
      const worker = async (w: number) => {
        for (let i = 0; i < per + warm; i++) {
          const marker = `m${++seq}x`;
          // Cada «agente» toca su propia tarjeta: sin conflictos, solo cola y coste.
          const id = `c${(w * 37 + i) % cards}-title`;
          const seen = new Promise<number>((r) => pending.set(marker, r));
          const t0 = performance.now();
          await rpc({ method: "batch", params: { docId, agent: `Bench${w} · Diseñador`, ops: [{ op: "update", id, props: { text: marker } }] } });
          const t1 = performance.now();
          const t2 = await Promise.race([seen, sleep(10_000).then(() => NaN)]);
          if (i >= warm) {
            rpcMs.push(t1 - t0);
            deltaMs.push(t2 - t0);
          }
        }
      };
      await Promise.all(Array.from({ length: concurrency }, (_, w) => worker(w)));
      const lost = deltaMs.filter(Number.isNaN).length;
      results.push(asResult(`rpc batch → respuesta · ${label} · ${concurrency} agentes`, rpcMs));
      results.push(asResult(`rpc batch → doc:delta en editor · ${label} · ${concurrency} agentes${lost ? ` (${lost} perdidos)` : ""}`, deltaMs.filter((v) => !Number.isNaN(v))));
      console.error(`· ${label} ×${concurrency} hecho (deltas ${deltas}, snapshots ${snapshots})`);
    }

    // Edición de la persona: `ops` por el WebSocket del editor → doc:delta de vuelta.
    const editorMs: number[] = [];
    for (let i = 0; i < iterations + 50; i++) {
      const marker = `e${++seq}x`;
      const seen = new Promise<number>((r) => pending.set(marker, r));
      const t0 = performance.now();
      sock.send(JSON.stringify({ type: "ops", docId, ops: [{ op: "update", id: `c${i % cards}-body`, props: { text: marker } }] }));
      const t1 = await Promise.race([seen, sleep(10_000).then(() => NaN)]);
      if (i >= 50 && !Number.isNaN(t1)) editorMs.push(t1 - t0);
    }
    results.push(asResult(`editor ops (WS) → doc:delta · ${label}`, editorMs));

    // Lectura que hacen los agentes antes de editar.
    const readMs: number[] = [];
    for (let i = 0; i < Math.min(iterations, 1000) + 20; i++) {
      const t0 = performance.now();
      await rpc({ method: "getNodes", params: { docId, ids: [`c${i % cards}-card`] } }).catch(async () => rpc({ method: "getState", params: { docId } }));
      if (i >= 20) readMs.push(performance.now() - t0);
    }
    results.push(asResult(`rpc getNodes (lectura) · ${label}`, readMs));
  } finally {
    ws?.close();
    if (child && child.exitCode === null) {
      const exit = new Promise((r) => child!.once("exit", r));
      child.kill("SIGTERM");
      await Promise.race([exit, sleep(3000)]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}

await suite("1k", 100);
await suite("10k", 1000);
printTable(results);
if (out) await writeFile(resolve(out), JSON.stringify({ suite: "server", env: environment(), results }, null, 2) + "\n");
