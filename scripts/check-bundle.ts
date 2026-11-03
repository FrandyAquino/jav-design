// Spec 033 · D5: peso del bundle del editor con un `vite build` real y topes que se hacen cumplir.
// Uso: `npx tsx scripts/check-bundle.ts` (tabla) o `--json` (informe en JSON). Sale con 1 si se pasa algún tope.
// `bundleReport` es puro (chunks → informe): lo prueban tests/scripts/checkBundle.test.ts con chunks sintéticos.
import { gzipSync } from "node:zlib";
import { resolve } from "node:path";

export interface BundleModule {
  /** Id del módulo tal como lo da el bundler (ruta absoluta o con `\0` para virtuales). */
  id: string;
  /** Bytes que aporta al chunk (renderizado). */
  bytes: number;
}

export interface BundleChunk {
  fileName: string;
  isEntry: boolean;
  /** Chunks importados estáticamente (fileName). */
  imports: readonly string[];
  /** Chunks importados con import() (fileName). */
  dynamicImports: readonly string[];
  modules: readonly BundleModule[];
  raw: number;
  gzip: number;
}

export interface BundleCaps {
  initialRawKB: number;
  initialGzipKB: number;
  lucideIconModules: number;
  shardRawKB: number;
  namesRawKB: number;
  deferredRawKB: Readonly<Record<"lucide" | "material" | "phosphor", number>>;
}

export const BUNDLE_CAPS: BundleCaps = {
  initialRawKB: 2300,
  initialGzipKB: 660,
  lucideIconModules: 160,
  shardRawKB: 48,
  namesRawKB: 96,
  deferredRawKB: { lucide: 700, material: 2200, phosphor: 1200 },
};

export interface BundleReport {
  ok: boolean;
  failures: string[];
  initial: { raw: number; gzip: number; chunks: string[] };
  entry: { raw: number; gzip: number };
  lucideIconModules: number;
  /** Módulos de src/core/render/iconsets/ en el grafo inicial (solo debería estar index.gen.ts). */
  iconsetModulesInInitial: string[];
  /** Módulos de @phosphor-icons/* o @material-symbols/* en cualquier chunk. */
  forbiddenModules: string[];
  shards: { id: string; bytes: number }[];
  names: { id: string; bytes: number }[];
  deferred: Record<"lucide" | "material" | "phosphor", number>;
}

const KB = 1024;
const norm = (id: string) => id.replace(/\\/g, "/");
const LUCIDE_ICON = /\/lucide-react\/dist\/esm\/icons\/[^/]+\.(?:m?js)$/;
const ICONSETS = /\/src\/core\/render\/iconsets\/([^/]+)$/;
const SHARD = /^(lucide|material|phosphor)\.\d+\.gen\.ts$/;
const NAMES = /^(material|phosphor)\.names\.gen\.ts$/;
const FORBIDDEN = /\/node_modules\/@(?:phosphor-icons|material-symbols)\//;

/** Chunks del grafo inicial: las entradas y todo lo que importan estáticamente (lo que va en `modulepreload`). */
function initialChunks(chunks: readonly BundleChunk[]): BundleChunk[] {
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const seen = new Set<string>();
  const queue = chunks.filter((c) => c.isEntry).map((c) => c.fileName);
  while (queue.length) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    seen.add(name);
    for (const next of byName.get(name)?.imports ?? []) if (!seen.has(next)) queue.push(next);
  }
  return chunks.filter((c) => seen.has(c.fileName));
}

const kb = (bytes: number) => `${(bytes / KB).toFixed(0)} KB`;

export function bundleReport(chunks: readonly BundleChunk[], caps: BundleCaps = BUNDLE_CAPS): BundleReport {
  const failures: string[] = [];
  const initial = initialChunks(chunks);
  const entries = chunks.filter((c) => c.isEntry);
  if (entries.length === 0) failures.push("no hay chunk de entrada");
  const initialRaw = initial.reduce((s, c) => s + c.raw, 0);
  const initialGzip = initial.reduce((s, c) => s + c.gzip, 0);
  const initialModules = initial.flatMap((c) => c.modules.map((m) => norm(m.id)));

  const lucideIconModules = new Set(initialModules.filter((id) => LUCIDE_ICON.test(id))).size;
  const iconsetModulesInInitial = [...new Set(initialModules.filter((id) => ICONSETS.test(id)))].sort();
  const forbiddenModules = [...new Set(chunks.flatMap((c) => c.modules.map((m) => norm(m.id))).filter((id) => FORBIDDEN.test(id)))].sort();

  const shards: { id: string; bytes: number }[] = [];
  const names: { id: string; bytes: number }[] = [];
  const deferred = { lucide: 0, material: 0, phosphor: 0 };
  const counted = new Set<string>();
  for (const chunk of chunks) {
    for (const m of chunk.modules) {
      const id = norm(m.id);
      const file = ICONSETS.exec(id)?.[1];
      if (!file || counted.has(id)) continue;
      counted.add(id);
      const shard = SHARD.exec(file);
      const list = NAMES.exec(file);
      if (shard) {
        shards.push({ id: file, bytes: m.bytes });
        deferred[shard[1] as keyof typeof deferred] += m.bytes;
      } else if (list) {
        names.push({ id: file, bytes: m.bytes });
        deferred[list[1] as keyof typeof deferred] += m.bytes;
      }
    }
  }
  shards.sort((a, b) => a.id.localeCompare(b.id));
  names.sort((a, b) => a.id.localeCompare(b.id));

  if (initialRaw > caps.initialRawKB * KB) failures.push(`JS inicial ${kb(initialRaw)} raw > ${caps.initialRawKB} KB`);
  if (initialGzip > caps.initialGzipKB * KB) failures.push(`JS inicial ${kb(initialGzip)} gzip > ${caps.initialGzipKB} KB`);
  if (lucideIconModules > caps.lucideIconModules) failures.push(`${lucideIconModules} módulos de lucide-react/dist/esm/icons en el grafo inicial > ${caps.lucideIconModules}`);
  const extra = iconsetModulesInInitial.filter((id) => !id.endsWith("/index.gen.ts"));
  if (extra.length) failures.push(`módulos de iconsets/ en el grafo inicial además de index.gen.ts: ${extra.map((id) => ICONSETS.exec(id)?.[1]).join(", ")}`);
  if (forbiddenModules.length) failures.push(`módulos de @phosphor-icons/@material-symbols en el editor: ${forbiddenModules.length}`);
  for (const s of shards) if (s.bytes > caps.shardRawKB * KB) failures.push(`fragmento ${s.id} ${kb(s.bytes)} > ${caps.shardRawKB} KB`);
  for (const n of names) if (n.bytes > caps.namesRawKB * KB) failures.push(`catálogo ${n.id} ${kb(n.bytes)} > ${caps.namesRawKB} KB`);
  for (const set of ["lucide", "material", "phosphor"] as const) {
    if (deferred[set] > caps.deferredRawKB[set] * KB) failures.push(`diferido de ${set} ${kb(deferred[set])} > ${caps.deferredRawKB[set]} KB`);
  }

  return {
    ok: failures.length === 0,
    failures,
    initial: { raw: initialRaw, gzip: initialGzip, chunks: initial.map((c) => c.fileName).sort() },
    entry: { raw: entries.reduce((s, c) => s + c.raw, 0), gzip: entries.reduce((s, c) => s + c.gzip, 0) },
    lucideIconModules,
    iconsetModulesInInitial,
    forbiddenModules,
    shards,
    names,
    deferred,
  };
}

interface RolldownChunkLike {
  type: "chunk" | "asset";
  fileName: string;
  isEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  modules?: Record<string, { renderedLength: number }>;
  code?: string;
}

/** `vite build` real (sin escribir a disco) y los chunks JS con sus módulos, tamaños y gzip (nivel por defecto). */
async function buildChunks(): Promise<BundleChunk[]> {
  const { build } = await import("vite");
  const root = resolve(import.meta.dirname, "..");
  const result = await build({
    configFile: resolve(root, "vite.config.ts"),
    logLevel: "warn",
    build: { write: false, emptyOutDir: false, sourcemap: false, reportCompressedSize: false },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as { output: RolldownChunkLike[] }[];
  const chunks: BundleChunk[] = [];
  for (const out of outputs) {
    for (const item of out.output ?? []) {
      if (item.type !== "chunk" || typeof item.code !== "string") continue;
      const code = Buffer.from(item.code);
      chunks.push({
        fileName: item.fileName,
        isEntry: item.isEntry === true,
        imports: item.imports ?? [],
        dynamicImports: item.dynamicImports ?? [],
        modules: Object.entries(item.modules ?? {}).map(([id, m]) => ({ id, bytes: m.renderedLength })),
        raw: code.length,
        gzip: gzipSync(code).length,
      });
    }
  }
  return chunks;
}

function printReport(r: BundleReport, caps: BundleCaps): void {
  const row = (label: string, value: string, cap: string) => console.log(`${label.padEnd(44)} ${value.padStart(18)}   tope ${cap}`);
  console.log(`Bundle del editor (vite build real) · ${r.initial.chunks.length} chunks iniciales`);
  row("JS inicial (entrada + grafo estático)", `${kb(r.initial.raw)} / ${kb(r.initial.gzip)} gz`, `${caps.initialRawKB} / ${caps.initialGzipKB} KB`);
  row("Solo el chunk de entrada", `${kb(r.entry.raw)} / ${kb(r.entry.gzip)} gz`, "—");
  row("Módulos lucide-react/dist/esm/icons iniciales", String(r.lucideIconModules), String(caps.lucideIconModules));
  row("Módulos de iconsets/ iniciales", r.iconsetModulesInInitial.map((id) => id.split("/").pop()).join(", ") || "ninguno", "solo index.gen.ts");
  row("Módulos @phosphor-icons/@material-symbols", String(r.forbiddenModules.length), "0");
  const biggestShard = r.shards.reduce((m, s) => Math.max(m, s.bytes), 0);
  row(`Fragmentos (${r.shards.length}), el mayor`, kb(biggestShard), `${caps.shardRawKB} KB`);
  const biggestNames = r.names.reduce((m, s) => Math.max(m, s.bytes), 0);
  row(`Catálogos (${r.names.length}), el mayor`, kb(biggestNames), `${caps.namesRawKB} KB`);
  for (const set of ["lucide", "material", "phosphor"] as const) row(`Diferido ${set}`, kb(r.deferred[set]), `${caps.deferredRawKB[set]} KB`);
  console.log(r.ok ? "\nTopes de D5: aprobado." : `\nTopes de D5: SUSPENSO\n${r.failures.map((f) => `  · ${f}`).join("\n")}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const json = process.argv.includes("--json");
  const chunks = await buildChunks();
  const report = bundleReport(chunks);
  if (json) console.log(JSON.stringify(report, null, 2));
  else printReport(report, BUNDLE_CAPS);
  process.exit(report.ok ? 0 : 1);
}
