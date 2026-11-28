/**
 * npx tsx scripts/benchmark-persistence.ts [--out informe.json] [--runs 9]
 *
 * Fase 5 del plan `docs/optimize/2026-11-28-performance-plan.md`: cuánto bloquea el hilo del servidor guardar un
 * documento, cuánto ocupa y cuesta leer una instantánea del historial y cuánto cuesta validar al abrir. Compara el
 * camino anterior (reproducido aquí tal cual) con el actual. Solo Node y carpetas temporales; no toca documentos.
 *
 * - `saveBlockingBefore`: lo que hacía `DocStore.write` en el hilo principal (texto indentado + sha256 + dos
 *   codificaciones UTF-8: la del gzip y la de `writeFile`).
 * - `saveBlockingWorker`: la parte síncrona de `DocumentSerializer.serialize` con hilo (copia estructurada).
 * - `storeMaxBlock*`: bloqueo máximo del bucle de eventos durante commit + guardado completo de un `DocStore` real
 *   (fsync incluido), sin hilo y con hilo. El «antes» de este punto se midió con el mismo método
 *   sobre el commit anterior a la fase 5 (`docs/optimize/2026-11-28-phase5-results.md`).
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { compile } from "zod";
import { pagesFixture } from "./benchmark/pagesFixture.ts";
import { mixedRenderEditFixture } from "./benchmark/renderEditFixture.ts";
import { median } from "./benchmark/harness.ts";
import { installNodeHeadCompiler, validateDocument } from "../src/core/model/schema.ts";
import type { JavDocument } from "../src/core/model/types.ts";
import { DocStore } from "../src/server/storage/documents.ts";
import { COMPACT_SNAPSHOT_MARK, DocumentSerializer, docText, serializeDocumentSync } from "../src/server/storage/docSerializer.ts";
import { HistoryFiles, sha256 } from "../src/server/storage/historyFiles.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const runs = Number(arg("runs") ?? 9);
const round = (n: number) => Math.round(n * 100) / 100;

function time(fn: () => unknown): number {
  for (let i = 0; i < 2; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return round(median(samples));
}

async function timeAsync(fn: () => Promise<unknown>): Promise<number> {
  for (let i = 0; i < 2; i++) await fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    samples.push(performance.now() - t0);
  }
  return round(median(samples));
}

/**
 * Bloqueo máximo del bucle durante `fn` (ms), mediana de `runs`: hueco más largo entre dos disparos de un intervalo
 * de 1 ms (`monitorEventLoopDelay` no registra bien bloqueos encadenados en microtareas).
 */
async function maxBlock(fn: () => Promise<void>): Promise<{ max: number; busy: number }> {
  const maxes: number[] = [];
  const busies: number[] = [];
  for (let i = 0; i < runs + 1; i++) {
    let last = performance.now();
    let max = 0;
    let busy = 0;
    const tick = () => {
      const now = performance.now();
      max = Math.max(max, now - last);
      // Lo que pasa de 2 ms entre disparos es trabajo síncrono (aproximado; el intervalo es de 1 ms).
      busy += Math.max(0, now - last - 2);
      last = now;
    };
    const probe = setInterval(tick, 1);
    await fn();
    clearInterval(probe);
    tick();
    if (i > 0) {
      maxes.push(max);
      busies.push(busy);
    }
  }
  return { max: round(median(maxes)), busy: round(median(busies)) };
}

/** Validar con el esquema de nodo de siempre y con el compilado, alternando en el mismo proceso (la máquina es ruidosa). */
function validateBoth(text: string): { runtime: number; compiled: number } {
  const out = { runtime: [] as number[], compiled: [] as number[] };
  for (let i = 0; i < runs + 2; i++) {
    for (const mode of ["runtime", "compiled"] as const) {
      installNodeHeadCompiler(mode === "compiled" ? (s) => compile(s) : (s) => s);
      const parsed = JSON.parse(text);
      const t0 = performance.now();
      validateDocument(parsed);
      if (i >= 2) out[mode].push(performance.now() - t0);
    }
  }
  installNodeHeadCompiler((s) => compile(s));
  return { runtime: round(median(out.runtime)), compiled: round(median(out.compiled)) };
}

const cases: { name: string; doc: JavDocument; nodes: number }[] = [
  (() => { const f = pagesFixture({ roots: 7 }); return { name: "pages-13k", doc: f.doc, nodes: f.nodes }; })(),
  (() => { const f = mixedRenderEditFixture(); return { name: "mixed-15k", doc: f.doc, nodes: f.sourceNodes }; })(),
  (() => { const f = pagesFixture({ roots: 26 }); return { name: "pages-50k", doc: f.doc, nodes: f.nodes }; })(),
];

const tmp = await mkdtemp(join(tmpdir(), "jav-bench-persist-"));
const rows = [];
try {
  for (const c of cases) {
    const doc = validateDocument(JSON.parse(JSON.stringify(c.doc)));
    const text = docText(doc);
    const compact = COMPACT_SNAPSHOT_MARK + JSON.stringify(doc);
    const worker = new DocumentSerializer({ workerFrom: 0 });
    await worker.serialize(doc); // arranque del hilo fuera de la medida

    // Instantáneas: tamaño y lectura (formato anterior = texto indentado; actual = compacto).
    await mkdir(join(tmp, c.name), { recursive: true });
    const history = new HistoryFiles(join(tmp, c.name), () => 64 * 1024 * 1024);
    await history.ensure("doc");
    const hash = sha256(text);
    const legacyKnown = new Map<string, number>();
    const legacyBytes = await history.putSnapshot("doc", hash, { raw: text }, legacyKnown);
    const readLegacy = await timeAsync(() => history.readSnapshot("doc", hash));
    await history.removeSnapshot("doc", hash);
    const compactBytes = await history.putSnapshot("doc", hash, { doc }, new Map());
    const readCompact = await timeAsync(() => history.readSnapshot("doc", hash));

    // DocStore real: un commit de nombre + guardado completo, sin hilo y con hilo.
    const storeBlock = async (workerFrom: number) => {
      const docsDir = join(tmp, `${c.name}-${workerFrom}`);
      const store = new DocStore(docsDir, { serializer: { workerFrom } });
      await store.init();
      await writeFile(join(docsDir, "bench.jav"), text);
      await store.get("bench");
      let n = 0;
      const block = await maxBlock(async () => {
        const current = await store.get("bench");
        await store.commit("bench", { ...current, name: `Bench ${n++}` }, { agent: "Tú", summary: "bench", nodeIds: [] });
        await store.flush();
      });
      await store.flush();
      return block;
    };

    const stages = {
      saveBlockingBefore: time(() => { const t = docText(doc); sha256(t); Buffer.from(t, "utf8"); Buffer.from(t, "utf8"); }),
      saveSyncAfter: time(() => serializeDocumentSync(doc)),
      saveBlockingWorker: time(() => { void worker.serialize(doc); }),
      saveLatencyWorker: await timeAsync(() => worker.serialize(doc)),
      gzipIndented: time(() => gzipSync(Buffer.from(text), { level: 6 })),
      gzipCompact: time(() => gzipSync(Buffer.from(compact), { level: 6 })),
      readSnapshotLegacy: readLegacy,
      readSnapshotCompact: readCompact,
      ...(() => { const v = validateBoth(JSON.stringify(doc)); return { validateRuntime: v.runtime, validateCompiled: v.compiled }; })(),
      storeMaxBlockMain: await storeBlock(Number.POSITIVE_INFINITY),
      storeMaxBlockWorker: await storeBlock(0),
    };
    await worker.close();
    const row = {
      name: c.name, nodes: c.nodes, megabytesIndented: round(text.length / 1e6), megabytesCompact: round(compact.length / 1e6),
      snapshotBytesLegacy: legacyBytes, snapshotBytesCompact: compactBytes, stages,
    };
    rows.push(row);
    process.stderr.write(`${c.name} (${c.nodes} nodos): ${JSON.stringify(row)}\n`);
  }
} finally {
  await rm(tmp, { recursive: true, force: true });
}
const report = { date: new Date().toISOString(), node: process.version, runs, rows };
if (arg("out")) await writeFile(resolve(arg("out")!), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
