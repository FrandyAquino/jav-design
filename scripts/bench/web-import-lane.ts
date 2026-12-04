/**
 * Banco del carril de importación (spec 066 · D7; F3-T4): lo que cuesta en el servidor un lote de **10 000 nodos**
 * antes de encender `lane: "import"` (`IMPORT_LANE_ENABLED` en `server/api/batchGuard.ts`). Sin Chrome ni red.
 *
 *   node --expose-gc --import tsx scripts/bench/web-import-lane.ts [--lotes 20|100] [--out x.json]
 *   (sin `--expose-gc` el script se vuelve a lanzar a sí mismo con la bandera)
 *
 * Qué mide, en este proceso, con un `DocStore` real sobre una carpeta temporal (serializador en hilo con su umbral
 * de siempre, historial en `.jav-history/`):
 *
 * - **Lote**: lo que hace `rpc.batch` en el hilo principal con el carril (`maxCreated: MAX_CREATED_IMPORT_LANE`):
 *   `applyOps`, `describeBatch` (resumen y actividad), la comparación `isDeepStrictEqual` y `commitIf`. No pasa por
 *   `rpc.batch` porque el carril está apagado (con él apagado el lote se rechaza a los 2000 nodos).
 * - **Delta**: lo que `EditorHub` prepara para cada editor suscrito: `createDocumentDelta` + `JSON.stringify` del
 *   mensaje `doc:delta` (y sus bytes). No incluye el envío por el socket ni el trabajo del editor.
 * - **Persistencia**: `DocStore.flush()` (texto, huella, instantánea e historial). Si el `docSerializer` va fuera del
 *   hilo, y el **bloqueo máximo** del hilo principal mientras tanto (`monitorEventLoopDelay`, resolución 1 ms).
 * - **Historial y memoria** tras 1, 5 y 20 lotes (y 50 y 100 con `--lotes 100`, el tope de pasos de deshacer): pasos de deshacer, bytes de `.jav-history/`, tamaño del `.jav`,
 *   `heapUsed`, `arrayBuffers` y `rss` tras dos `gc()`. Al final, un deshacer (síncrono) con su delta.
 *
 * Contenido: el árbol de `tabla` grabado (`tests/fixtures/web-capture/snapshots/tabla.json`, 80 filas) pasa por el
 * decodificador v2 y `webImportOp` como en una importación real; como `webTreeToNode` aún corta a 1900 nodos (el tope
 * del carril en el núcleo es de F3-T5), las filas ya convertidas se repiten (clon profundo, misma forma) hasta
 * **exactamente 10 000 nodos**. Cada lote, desde el segundo, borra la captura anterior e inserta otra (`delete` +
 * `insert` en el mismo lote): el documento no crece sin límite (tope de 50 MB del `.jav`) y el historial acumula una
 * captura distinta por paso, que es lo que mide la memoria del historial. Escenarios: documento en blanco y documento
 * con 10 101 nodos (`makeDoc` del banco del servidor).
 *
 * Solo herramientas de desarrollo; nada de aquí entra en el producto.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import { HISTORY_STEP_LIMIT } from "../../src/core/model/history.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { describeBatch } from "../../src/core/operations/batchReport.ts";
import { createDocumentDelta } from "../../src/core/operations/documentDelta.ts";
import { MAX_CREATED_IMPORT_LANE } from "../../src/core/operations/limits.ts";
import type { NodeInput } from "../../src/core/model/schema.ts";
import { applyOps, type Op } from "../../src/core/operations/ops.ts";
import { finishDecode, planDecode } from "../../src/core/web/snapshot/snapshotDecode.ts";
import { webImportOp } from "../../src/core/web/webImport.ts";
import { parseWebTree } from "../../src/core/web/webTree.ts";
import { DocStore } from "../../src/server/storage/documents.ts";
import { countNodes, makeDoc } from "./fixtures.ts";
import { environment, summarize, type Summary } from "./stats.ts";

// ── Arranque con `--expose-gc` ──────────────────────────────────────────────

if (typeof globalThis.gc !== "function") {
  const r = spawnSync(process.execPath, ["--expose-gc", "--import", "tsx", ...process.argv.slice(1)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
const gc = globalThis.gc as () => void;

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
/** Hasta `HISTORY_STEP_LIMIT` (100): con 100 lotes se ve el techo real de la memoria del historial. */
const LOTES = Math.max(1, Math.min(HISTORY_STEP_LIMIT, Number(arg("--lotes") ?? 20)));
const OUT = arg("--out");
const ROOT = resolve(import.meta.dirname, "../..");
const CHECKPOINTS = [1, 5, 20, 50, 100].filter((k) => k <= LOTES);
const TARGET_NODES = MAX_CREATED_IMPORT_LANE;
const BASE_NODES = 10_101;

// ── Contenido: `tabla` grabada → 10 000 nodos ───────────────────────────────

type Input = Omit<NodeInput, "children"> & { children?: Input[]; y?: unknown; height?: unknown };

function countInput(n: Input): number {
  let c = 1;
  for (const k of n.children ?? []) c += countInput(k);
  return c;
}

/** El frame con más hijos (el `tbody`): sus hijos son las filas ya convertidas. */
function widest(n: Input): Input {
  let best = n;
  const stack: Input[] = [n];
  while (stack.length) {
    const x = stack.pop()!;
    if ((x.children?.length ?? 0) > (best.children?.length ?? 0)) best = x;
    for (const k of x.children ?? []) stack.push(k);
  }
  return best;
}

function captureNode(): Input {
  const rec = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/web-capture/snapshots/tabla.json"), "utf8")) as { snapshot: unknown; meta: { viewport: { w: number; h: number } } };
  const tree = parseWebTree(JSON.parse(finishDecode(planDecode(rec.snapshot, { viewport: rec.meta.viewport }), null)));
  const { op } = webImportOp(tree, { name: "Captura · tabla", images: new Map() }, null);
  const root = (op as Extract<Op, { op: "insert" }>).node as Input;
  const body = widest(root);
  const rows = body.children ?? [];
  if (rows.length < 2) throw new Error("tabla: no hay filas que repetir");
  const pitch = typeof rows[1]!.y === "number" && typeof rows[0]!.y === "number" ? (rows[1]!.y as number) - (rows[0]!.y as number) : 0;
  const per = countInput(rows[0]!);
  const others = countInput(root) - rows.reduce((s: number, r: Input) => s + countInput(r), 0);
  const out: Input[] = [];
  let total = others;
  for (let k = 0; total + per <= TARGET_NODES; k++) {
    const row = structuredClone(rows[k % rows.length]!);
    if (pitch && typeof rows[0]!.y === "number") row.y = (rows[0]!.y as number) + k * pitch;
    out.push(row);
    total += countInput(row);
  }
  // Lo que falta hasta 10 000: una fila más recortada por el final (mismo tipo de nodos).
  const rest = TARGET_NODES - total;
  if (rest > 0) {
    const row = structuredClone(rows[0]!);
    const trim = (n: Input, budget: number): number => {
      let used = 1;
      const kept: Input[] = [];
      for (const k of n.children ?? []) {
        if (used >= budget) break;
        const c = countInput(k);
        if (used + c <= budget) {
          kept.push(k);
          used += c;
        } else {
          used += trim(k, budget - used);
          kept.push(k);
        }
      }
      if (n.children) n.children = kept;
      return used;
    };
    trim(row, rest);
    out.push(row);
  }
  body.children = out;
  const n = countInput(root);
  if (n !== TARGET_NODES) throw new Error(`tabla: ${n} nodos en vez de ${TARGET_NODES}`);
  return root;
}

// ── Medida ──────────────────────────────────────────────────────────────────

interface LoteSample {
  lote: number;
  applyMs: number;
  reportMs: number;
  commitMs: number;
  /** `applyOps` + informe + comparación + commit: lo síncrono de `rpc.batch` en el hilo principal. */
  batchMs: number;
  deltaMs: number;
  deltaBytes: number;
  batchDeltaMs: number;
  flushMs: number;
  /** Bloqueo máximo del hilo principal durante `flush()` (ms). */
  flushBlockMs: number;
  serializerThread: boolean;
  docNodes: number;
  fileBytes: number;
  historyBytes: number;
  undoSteps: number;
}

interface Checkpoint {
  lote: number;
  heapUsedMB: number;
  arrayBuffersMB: number;
  rssMB: number;
  historyMB: number;
  fileMB: number;
  undoSteps: number;
}

interface Scenario {
  name: string;
  baseNodes: number;
  lotes: LoteSample[];
  checkpoints: Checkpoint[];
  baseline: Omit<Checkpoint, "lote" | "undoSteps" | "historyMB" | "fileMB">;
  summary: Record<"applyMs" | "batchMs" | "deltaMs" | "batchDeltaMs" | "flushMs" | "flushBlockMs", Summary>;
  /** Primer guardado tras el primer lote (el umbral del serializador mira el tamaño del guardado anterior). */
  firstFlush: { ms: number; blockMs: number; serializerThread: boolean };
  undo: { ms: number; deltaMs: number; deltaBytes: number };
  maxBlockMs: number;
}

const MB = 1024 * 1024;
const r1 = (v: number) => Math.round(v * 10) / 10;

async function dirBytes(path: string): Promise<number> {
  let total = 0;
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = join(path, e.name);
    if (e.isDirectory()) total += await dirBytes(p);
    else if (e.isFile()) total += (await stat(p)).size;
  }
  return total;
}

function memory(): { heapUsedMB: number; arrayBuffersMB: number; rssMB: number } {
  gc();
  gc();
  const m = process.memoryUsage();
  return { heapUsedMB: r1(m.heapUsed / MB), arrayBuffersMB: r1(m.arrayBuffers / MB), rssMB: r1(m.rss / MB) };
}

/** Acceso de solo lectura a lo privado del `DocStore` que el banco necesita observar. */
interface StoreInternals {
  serializer: { running: boolean };
  undoStack: Map<string, unknown[]>;
}
const internals = (store: DocStore) => store as unknown as StoreInternals;

function rootIds(doc: JavDocument): Set<string> {
  return new Set(doc.pages.flatMap((p) => p.children.map((n: JavNode) => n.id)));
}

async function scenario(name: string, base: JavDocument | null, capture: Input): Promise<Scenario> {
  const tmp = await mkdtemp(join(tmpdir(), "jav-bench-lane-"));
  const docs = join(tmp, "documents");
  await mkdir(docs);
  try {
    if (base) await writeFile(join(docs, "base.jav"), JSON.stringify(base, null, 2) + "\n");
    const store = new DocStore(docs);
    await store.init();
    const id = base ? "base" : await store.create("Carril", "blank");
    await store.activate(id);
    await store.flush();
    const baseNodes = countNodes(await store.get(id));
    const baseline = memory();
    const lotes: LoteSample[] = [];
    const checkpoints: Checkpoint[] = [];
    const whole = monitorEventLoopDelay({ resolution: 1 });
    whole.enable();
    let prevCapture: string | null = null;

    for (let k = 1; k <= LOTES; k++) {
      const insert: Op = { op: "insert", parent: null, node: structuredClone(capture), as: "web" };
      const ops: Op[] = prevCapture ? [{ op: "delete", id: prevCapture }, insert] : [insert];
      const before = await store.get(id);
      const pageId = before.pages[0]!.id;

      const t0 = performance.now();
      const result = applyOps(before, ops, { page: pageId, maxCreated: MAX_CREATED_IMPORT_LANE });
      const t1 = performance.now();
      describeBatch(result.doc, result.entries, result.bindings);
      describeBatch(result.doc, result.entries, result.bindings, { ids: false });
      const unchanged = isDeepStrictEqual(before, { ...result.doc, meta: { ...result.doc.meta, updatedAt: before.meta.updatedAt } });
      if (unchanged) throw new Error("el lote no cambió nada");
      const t2 = performance.now();
      const ok = await store.commitIf(id, before, result.doc, { agent: "Tú", summary: "Capturar web", nodeIds: result.changed.slice(0, 50) });
      if (!ok) throw new Error("commitIf falló");
      const t3 = performance.now();
      const delta = JSON.stringify({ type: "doc:delta", id, baseRevision: "r0", revision: "r1", delta: createDocumentDelta(before, result.doc), documents: [] });
      const t4 = performance.now();

      const fresh = [...rootIds(result.doc)].filter((x) => !rootIds(before).has(x));
      if (fresh.length !== 1) throw new Error("se esperaba una sola raíz nueva");
      prevCapture = fresh[0]!;

      const h = monitorEventLoopDelay({ resolution: 1 });
      h.enable();
      const f0 = performance.now();
      await store.flush();
      const f1 = performance.now();
      h.disable();
      const serializerThread = internals(store).serializer.running;
      const doc = await store.get(id);
      const historyBytes = await dirBytes(join(docs, ".jav-history", id));
      const fileBytes = (await stat(join(docs, `${id}.jav`))).size;
      const undoSteps = internals(store).undoStack.get(id)?.length ?? 0;
      lotes.push({
        lote: k,
        applyMs: r1(t1 - t0),
        reportMs: r1(t2 - t1),
        commitMs: r1(t3 - t2),
        batchMs: r1(t3 - t0),
        deltaMs: r1(t4 - t3),
        deltaBytes: delta.length,
        batchDeltaMs: r1(t4 - t0),
        flushMs: r1(f1 - f0),
        flushBlockMs: r1(h.max / 1e6),
        serializerThread,
        docNodes: countNodes(doc),
        fileBytes,
        historyBytes,
        undoSteps,
      });
      process.stdout.write(`  ${name} · lote ${k}: lote+delta ${r1(t4 - t0)} ms, guardado ${r1(f1 - f0)} ms (bloqueo ${r1(h.max / 1e6)} ms)\n`);
      if (CHECKPOINTS.includes(k)) {
        checkpoints.push({ lote: k, ...memory(), historyMB: r1(historyBytes / MB), fileMB: r1(fileBytes / MB), undoSteps });
      }
    }

    // Un deshacer (⌘Z) del último lote: síncrono en el hilo principal, más su delta.
    const cur = await store.get(id);
    const u0 = performance.now();
    if (!store.undo(id, "Tú")) throw new Error("no se pudo deshacer");
    const u1 = performance.now();
    const back = await store.get(id);
    const ud = JSON.stringify({ type: "doc:delta", id, delta: createDocumentDelta(cur, back) });
    const u2 = performance.now();
    await store.flush();
    whole.disable();

    const pick = (key: keyof LoteSample) => summarize(lotes.map((l) => l[key] as number));
    const first = lotes[0]!;
    return {
      name,
      baseNodes,
      lotes,
      checkpoints,
      baseline,
      summary: {
        applyMs: pick("applyMs"),
        batchMs: pick("batchMs"),
        deltaMs: pick("deltaMs"),
        batchDeltaMs: pick("batchDeltaMs"),
        flushMs: pick("flushMs"),
        flushBlockMs: pick("flushBlockMs"),
      },
      firstFlush: { ms: first.flushMs, blockMs: first.flushBlockMs, serializerThread: first.serializerThread },
      undo: { ms: r1(u1 - u0), deltaMs: r1(u2 - u1), deltaBytes: ud.length },
      maxBlockMs: r1(whole.max / 1e6),
    };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

function baseDocument(): JavDocument {
  const doc = makeDoc(1003);
  // `makeDoc(1003)` da 10 095 nodos: seis rectángulos más hasta 10 101.
  const extra = BASE_NODES - countNodes(doc);
  for (let i = 0; i < extra; i++) doc.pages[0]!.children.push({ id: `lane-pad-${i}`, type: "rect", x: -400, y: i * 20, width: 10, height: 10 } as JavNode);
  if (countNodes(doc) !== BASE_NODES) throw new Error(`base: ${countNodes(doc)} nodos`);
  return doc;
}

// ── Principal ───────────────────────────────────────────────────────────────

const env = environment();
const capture = captureNode();
console.log(`Carril de importación · ${TARGET_NODES} nodos por lote · ${LOTES} lotes · ${env.cpu} · Node ${env.node}`);
const scenarios = [await scenario("en blanco", null, capture), await scenario(`${BASE_NODES} nodos`, baseDocument(), capture)];

const report = { kind: "web-import-lane", env, lotes: LOTES, nodesPerLote: TARGET_NODES, scenarios };
const out = OUT ?? join(ROOT, ".factory/perf", `web-import-lane-${env.date.replace(/[:.]/g, "-")}.json`);
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(report, null, 2) + "\n");

const row = (label: string, s: Summary) => `${label.padEnd(30)} p50 ${String(s.p50).padStart(8)}  p95 ${String(s.p95).padStart(8)}  max ${String(s.max).padStart(8)}`;
for (const s of scenarios) {
  console.log(`\n${s.name} (base ${s.baseNodes} nodos)`);
  console.log(row("applyOps (ms)", s.summary.applyMs));
  console.log(row("lote síncrono (ms)", s.summary.batchMs));
  console.log(row("delta (ms)", s.summary.deltaMs));
  console.log(row("lote + delta (ms)", s.summary.batchDeltaMs));
  console.log(row("guardado flush (ms)", s.summary.flushMs));
  console.log(row("bloqueo en guardado (ms)", s.summary.flushBlockMs));
  console.log(`primer guardado: ${s.firstFlush.ms} ms, bloqueo ${s.firstFlush.blockMs} ms, hilo ${s.firstFlush.serializerThread ? "sí" : "no"}`);
  console.log(`deshacer: ${s.undo.ms} ms + delta ${s.undo.deltaMs} ms (${s.undo.deltaBytes} B) · bloqueo máximo de toda la serie ${s.maxBlockMs} ms`);
  console.log(`memoria base: heap ${s.baseline.heapUsedMB} MB, arrayBuffers ${s.baseline.arrayBuffersMB} MB, rss ${s.baseline.rssMB} MB`);
  for (const c of s.checkpoints) console.log(`  tras ${String(c.lote).padStart(2)} lotes: heap ${c.heapUsedMB} MB, arrayBuffers ${c.arrayBuffersMB} MB, rss ${c.rssMB} MB, historial ${c.historyMB} MB en disco (${c.undoSteps} pasos), .jav ${c.fileMB} MB`);
}
console.log(`\nInforme: ${out}`);
