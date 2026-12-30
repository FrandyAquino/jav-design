/**
 * Bloqueo del hilo del servidor al GUARDAR una edición pequeña en un documento con fotos grandes incrustadas
 * (base64). Solo herramienta de desarrollo: `DocStore` real en un temporal, nunca `documents/`.
 *
 *   node --import tsx scripts/perf/photo-save.ts [--nodes 1000] [--photos 1] [--mib 3] [--rounds 20] [--json]
 *
 * Cada ronda: mover un nodo (`applyOps`), `commit` y `flush()`. Un muestreador con `setImmediate` registra el hueco
 * más largo entre vueltas del bucle durante el guardado (cualquier trabajo síncrono: serializar, codificar, huella…).
 * Las fotos son bytes aleatorios (incompresibles, como un JPEG real). Imprime mediana, p95 y máximo del hueco y la
 * memoria del proceso tras las rondas. Con `--rest`, además la memoria en reposo: 16 s sin trabajo (el hilo de guardado
 * se cierra a los 15 s) y `gc()` (ejecutar con `--expose-gc`).
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { PerformanceObserver } from "node:perf_hooks";
import { applyOps } from "../../src/core/operations/ops.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { DocStore } from "../../src/server/storage/documents.ts";
import { docText } from "../../src/server/storage/docSerializer.ts";
import { sizedDoc } from "./fixtures.ts";

const argv = process.argv.slice(2);
const arg = (name: string, fallback: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1]!; };
const NODES = Number(arg("nodes", "1000"));
const PHOTOS = Number(arg("photos", "1"));
const MIB = Number(arg("mib", "3"));
const ROUNDS = Number(arg("rounds", "20"));
const WARM = 3;
/** `edit`: mover un nodo con las fotos ya guardadas. `insert`: cada ronda en un documento nuevo sin fotos, insertarlas
 * (como al capturar o pegar) y medir ESE guardado, el primero con la foto. */
const MODE = arg("mode", "edit");
const r2 = (v: number) => Math.round(v * 100) / 100;

function photoDoc(): JavDocument {
  const { doc } = sizedDoc(NODES);
  const page = doc.pages[0]!;
  for (let i = 0; i < PHOTOS; i++) {
    const src = "data:image/jpeg;base64," + randomBytes(Math.round(MIB * 1024 * 1024)).toString("base64");
    page.children.push({ id: `foto-${i}`, type: "image", x: -2000 - i * 900, y: 0, width: 800, height: 600, src } as JavNode);
  }
  return doc;
}

/** Hueco más largo entre vueltas del bucle mientras `work` corre. */
async function longestGap(work: () => Promise<void>): Promise<number> {
  let running = true;
  let last = performance.now();
  let max = 0;
  const tick = () => {
    const now = performance.now();
    if (now - last > max) max = now - last;
    last = now;
    if (running) setImmediate(tick);
  };
  setImmediate(tick);
  await work();
  running = false;
  tick();
  return max;
}

const q = (s: number[], p: number) => s[Math.min(s.length - 1, Math.floor((s.length - 1) * p + 0.5))]!;

/** Pausas de GC del hilo principal (ms): para separar un hueco del guardado de una recolección. */
const gcPauses: number[] = [];
new PerformanceObserver((list) => { for (const e of list.getEntries()) gcPauses.push(e.duration); }).observe({ entryTypes: ["gc"] });

async function main() {
  const dir = await mkdtemp(join(tmpdir(), "jav-photo-save-"));
  try {
    const doc = photoDoc();
    const photos = doc.pages[0]!.children.filter((n) => n.id.startsWith("foto-"));
    const plain: JavDocument = { ...doc, pages: [{ ...doc.pages[0]!, children: doc.pages[0]!.children.filter((n) => !n.id.startsWith("foto-")) }, ...doc.pages.slice(1)] };
    const gaps: number[] = [];
    const traces: string[] = [];
    const store = new DocStore(dir, argv.includes("--trace") ? { trace: (l) => traces.push(l) } : {});
    if (MODE === "insert") {
      await writeFile(join(dir, "base.jav"), docText(plain));
      await store.init();
      for (let i = 0; i < WARM + ROUNDS; i++) {
        const id = `r${i}`;
        await writeFile(join(dir, `${id}.jav`), docText(plain));
        const before = await store.get(id);
        const next: JavDocument = { ...before, pages: [{ ...before.pages[0]!, children: [...before.pages[0]!.children, ...photos] }, ...before.pages.slice(1)] };
        const gap = await longestGap(async () => {
          await store.commit(id, next, { agent: "Tú", summary: "insertar", nodeIds: photos.map((p) => p.id) });
          await store.flush();
        });
        if (i >= WARM) gaps.push(gap);
      }
    } else {
      await writeFile(join(dir, "fotos.jav"), docText(doc));
      await store.init();
      let current = await store.get("fotos");
      const target = current.pages[0]!.children[0]!.id;
      for (let i = 0; i < WARM + ROUNDS; i++) {
        const next = applyOps(current, [{ op: "move", id: target, x: i * 3, y: 7 } as never]).doc;
        const gap = await longestGap(async () => {
          await store.commit("fotos", next, { agent: "Tú", summary: "mover", nodeIds: [target] });
          await store.flush();
        });
        current = next;
        if (i >= WARM) gaps.push(gap);
      }
      // Comprobación: lo medido es un guardado real (el archivo es el texto canónico de lo último confirmado).
      if ((await readFile(join(dir, "fotos.jav"), "utf8")) !== docText(current)) throw new Error("el archivo no coincide con el documento");
    }
    if (traces.length) console.error(traces.slice(-6).join("\n"));
    global.gc?.();
    const mem = process.memoryUsage();
    const s = [...gaps].sort((a, b) => a - b);
    const out = {
      node: process.version, mode: MODE, nodes: NODES, photos: PHOTOS, mib: MIB, rounds: ROUNDS,
      gapMs: { p50: r2(q(s, 0.5)), p95: r2(q(s, 0.95)), max: r2(s.at(-1)!), min: r2(s[0]!) },
      rssMiB: r2(mem.rss / 2 ** 20), heapMiB: r2(mem.heapUsed / 2 ** 20), externalMiB: r2(mem.external / 2 ** 20),
      load: loadavg().map(r2),
      gcMaxMs: r2(Math.max(0, ...gcPauses)),
      restRssMiB: undefined as number | undefined,
    };
    if (argv.includes("--rest")) {
      await new Promise((r) => setTimeout(r, 16_000));
      global.gc?.();
      const rest = process.memoryUsage();
      out.restRssMiB = r2(rest.rss / 2 ** 20);
      if (argv.includes("--trace")) console.error("reposo", { heap: r2(rest.heapUsed / 2 ** 20), external: r2(rest.external / 2 ** 20), arrayBuffers: r2(rest.arrayBuffers / 2 ** 20), hilo: (store as unknown as { serializer: { running: boolean } }).serializer.running });
    }
    await store.flush();
    console.log(argv.includes("--json") ? JSON.stringify(out) : out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

await main();
