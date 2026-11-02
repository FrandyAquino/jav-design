/** Utilidades compartidas de los benchmarks: percentiles por interpolación, warmup, pausas de GC y entorno.
 * Solo herramientas de desarrollo; nada de aquí entra en el producto.
 */
import { execFileSync } from "node:child_process";
import { cpus, totalmem } from "node:os";
import { PerformanceObserver, performance } from "node:perf_hooks";

export const MIN_P99 = 1000;
export const MIN_P999 = 10_000;

export interface Summary {
  n: number;
  p50: number;
  p95: number;
  p99: number | "insuficiente";
  p999: number | "insuficiente";
  max: number;
  mean: number;
  stdev: number;
}

/** Percentil q∈[0,1] por interpolación lineal entre rangos (tipo 7 de Hyndman-Fan) sobre muestras ordenadas. */
export function percentile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/** No ordena en sitio: las muestras originales conservan su orden temporal (útil para cruzar con el GC). */
export function summarize(samples: readonly number[]): Summary {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = n ? sorted.reduce((s, v) => s + v, 0) / n : NaN;
  const variance = n > 1 ? sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  return {
    n,
    p50: round(percentile(sorted, 0.5)),
    p95: round(percentile(sorted, 0.95)),
    p99: n >= MIN_P99 ? round(percentile(sorted, 0.99)) : "insuficiente",
    p999: n >= MIN_P999 ? round(percentile(sorted, 0.999)) : "insuficiente",
    max: round(sorted[n - 1] ?? NaN),
    mean: round(mean),
    stdev: round(Math.sqrt(variance)),
  };
}

export interface GcWindow {
  /** Pausas de GC (inicio y duración en ms, reloj de `performance.now()`). */
  pauses: { start: number; duration: number }[];
  stop(): void;
}

/** Registra pausas de GC mientras está activo. Asíncrono: hay que ceder el bucle antes de leer `pauses`. */
export function trackGc(): GcWindow {
  const pauses: { start: number; duration: number }[] = [];
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) pauses.push({ start: e.startTime, duration: e.duration });
  });
  obs.observe({ entryTypes: ["gc"] });
  return { pauses, stop: () => obs.disconnect() };
}

export interface BenchResult extends Summary {
  name: string;
  /** Muestras que coinciden con al menos una pausa de GC, y su p99 sin ellas: separa cola de GC y de algoritmo. */
  gc: { samplesWithGc: number; gcPauses: number; gcTotalMs: number; p99WithoutGc: number | "insuficiente" };
}

export interface BenchOptions {
  warmup?: number;
  iterations?: number;
  /** Prepara cada iteración fuera del tiempo medido (p. ej. un documento nuevo). */
  setup?: () => unknown;
}

/** Mide `fn` con warmup descartado. `fn` recibe lo que devuelva `setup` (si lo hay). */
export async function bench<T>(name: string, fn: (input: T) => unknown | Promise<unknown>, opts: BenchOptions = {}): Promise<BenchResult> {
  const warmup = opts.warmup ?? 200;
  const iterations = opts.iterations ?? MIN_P99;
  for (let i = 0; i < warmup; i++) await fn(opts.setup?.() as T);
  globalThis.gc?.();
  const gc = trackGc();
  const samples: number[] = [];
  const starts: number[] = [];
  let sink: unknown;
  for (let i = 0; i < iterations; i++) {
    const input = opts.setup?.() as T;
    const t0 = performance.now();
    sink = await fn(input);
    samples.push(performance.now() - t0);
    starts.push(t0);
  }
  void sink;
  await new Promise((r) => setTimeout(r, 20));
  gc.stop();
  const clean: number[] = [];
  let withGc = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = starts[i]!, e = s + samples[i]!;
    if (gc.pauses.some((p) => p.start < e && p.start + p.duration > s)) withGc++;
    else clean.push(samples[i]!);
  }
  const cleanSummary = summarize(clean);
  return {
    name,
    ...summarize(samples),
    gc: {
      samplesWithGc: withGc,
      gcPauses: gc.pauses.length,
      gcTotalMs: round(gc.pauses.reduce((s, p) => s + p.duration, 0)),
      p99WithoutGc: cleanSummary.p99,
    },
  };
}

export function environment() {
  let commit = "desconocido";
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {}
  return {
    cpu: cpus()[0]?.model ?? "?",
    cores: cpus().length,
    memGB: Math.round(totalmem() / 1024 ** 3),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    commit,
    date: new Date().toISOString(),
  };
}

export function printTable(rows: readonly BenchResult[]) {
  const pad = (v: unknown, w: number) => String(v).padStart(w);
  console.log(`${"ruta".padEnd(58)} ${pad("n", 6)} ${pad("p50", 9)} ${pad("p95", 9)} ${pad("p99", 9)} ${pad("max", 9)} ${pad("gc%", 5)}`);
  for (const r of rows) {
    const gcPct = Math.round((r.gc.samplesWithGc / r.n) * 100);
    console.log(`${r.name.slice(0, 58).padEnd(58)} ${pad(r.n, 6)} ${pad(r.p50, 9)} ${pad(r.p95, 9)} ${pad(r.p99, 9)} ${pad(r.max, 9)} ${pad(gcPct, 5)}`);
  }
}
