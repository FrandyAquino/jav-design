/**
 * Memoria del renderer tras capturas de página repetidas (docs/perf/QUICKWINS.md · Q6): ¿fuga que crece con cada
 * captura o pico retenido? Tras cada captura: GC, espera y RSS; al final, aviso de presión de memoria crítica.
 * Documento temporal del arnés; nunca lee `documents/`.
 *
 *   npx tsx scripts/perf/capture-memory.ts [--app <ejecutable>] [--nodes 10000] [--captures 3] [--out <json>]
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT, sleep, startSession, until } from "../benchmark/harness.ts";
import { sizedDoc } from "./fixtures.ts";

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
const NODES = Number(arg("nodes") ?? 10_000);
const CAPTURES = Number(arg("captures") ?? 3);
const OUT = arg("out");
process.env.JAV_BENCH_DESKTOP = resolve(arg("app") ?? join(ROOT, "release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design"));

const session = await startSession({ docs: { benchmark: sizedDoc(NODES).doc } });
const { page } = session;
const { app } = session.runtime.processIds!;
const rendererMB = () => execFileSync("ps", ["-axo", "ppid=,pgid=,rss=,command="], { encoding: "utf8" }).split("\n")
  .filter((l) => /--type=renderer/.test(l)).map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)/.exec(l)!).filter((m) => +m[1]! === app || +m[2]! === app)
  .reduce((a, m) => a + +m[3]! / 1024, 0);
const snap = async (label: string) => {
  await page.send("HeapProfiler.collectGarbage").catch(() => {});
  await sleep(5000);
  const heap = await page.send("Runtime.getHeapUsage");
  const dom = await page.send("Memory.getDOMCounters");
  const row = { label, rendererMB: Math.round(rendererMB()), heapMB: Math.round((heap.usedSize as number) / 2 ** 20), embedderMB: Math.round(((heap.embedderHeapUsedSize as number) ?? 0) / 2 ** 20), documents: dom.documents, nodes: dom.nodes };
  console.log(JSON.stringify(row));
  return row;
};
const rows = [];
try {
  await session.open();
  await until(() => page.evaluate(`!!document.querySelector('[data-jav-world]')?.children.length`), 120_000, 50);
  await page.send("HeapProfiler.enable");
  rows.push(await snap("abierto"));
  for (let i = 1; i <= CAPTURES; i++) {
    const t = performance.now();
    await session.rpc("screenshot", {});
    console.log(`captura ${i}: ${Math.round(performance.now() - t)} ms`);
    rows.push(await snap(`tras captura ${i}`));
  }
  await page.send("Memory.simulatePressureNotification", { level: "critical" }).catch((e) => console.log(String(e)));
  rows.push(await snap("presión crítica"));
  if (OUT) writeFileSync(OUT, JSON.stringify(rows, null, 2));
} finally {
  await session.close();
}
