/**
 * Atribuye un `.cpuprofile` del editor de producción a `src/` con los sourcemaps de un build idéntico.
 *   npx vite build --sourcemap --outDir <dir>   (mismo código: los nombres con hash deben coincidir con los de la app)
 *   npx tsx scripts/perf/attribute.ts <perfil.cpuprofile> <dir> [--top 30]
 * Sin dependencias nuevas: `node:module · SourceMap`. Solo herramientas de desarrollo.
 */
import { readFileSync, existsSync } from "node:fs";
import { SourceMap } from "node:module";
import { join } from "node:path";

// Perfil de V8: JSON externo sin tipar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const [profilePath, distDir] = process.argv.slice(2);
const top = Number(process.argv[process.argv.indexOf("--top") + 1]) || 30;
if (!profilePath || !distDir) throw new Error("uso: attribute.ts <perfil.cpuprofile> <dir-del-build-con-sourcemaps>");
const profile = JSON.parse(readFileSync(profilePath, "utf8")) as { nodes: Json[]; samples: number[]; timeDeltas: number[] };
const maps = new Map<string, SourceMap | null>();
function mapFor(url: string): SourceMap | null {
  const file = url.replace(/^.*\/assets\//, "assets/").replace(/\?.*$/, "");
  if (!file.startsWith("assets/")) return null;
  if (!maps.has(file)) {
    const path = join(distDir, `${file}.map`);
    maps.set(file, existsSync(path) ? new SourceMap(JSON.parse(readFileSync(path, "utf8"))) : null);
  }
  return maps.get(file) ?? null;
}
function where(frame: Json): { fn: string; loc: string; file: string } {
  const map = mapFor(String(frame.url));
  if (map && frame.lineNumber >= 0) {
    const e = map.findEntry(frame.lineNumber, frame.columnNumber) as Json;
    if (e && e.originalSource) {
      const file = String(e.originalSource).replace(/^.*?\/(src\/|node_modules\/)/, "$1");
      return { fn: e.name || frame.functionName || "(anónima)", loc: `${file}:${e.originalLine + 1}`, file };
    }
  }
  const raw = frame.url ? String(frame.url).replace(/^.*\//, "") : `(${frame.functionName || "nativo"})`;
  return { fn: frame.functionName || "(anónima)", loc: `${raw}:${frame.lineNumber + 1}`, file: raw };
}

const byId = new Map<number, Json>(profile.nodes.map((n) => [n.id, n]));
const parent = new Map<number, number>();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const self = new Map<string, number>(), totalByFile = new Map<string, number>(), totalByFn = new Map<string, number>();
// Lecturas de geometría que obligan a calcular estilo y layout: el tiempo cae en la función nativa; aquí va a quien la llama.
const LAYOUT_READS = new Set(["getBoundingClientRect", "getClientRects", "offsetWidth", "offsetHeight", "offsetLeft", "offsetTop",
  "clientWidth", "clientHeight", "scrollWidth", "scrollHeight", "scrollTop", "scrollLeft", "getComputedStyle", "elementFromPoint", "elementsFromPoint"]);
const forced = new Map<string, number>();
let total = 0;
profile.samples.forEach((id, i) => {
  const dt = (profile.timeDeltas[i] ?? 0) / 1000;
  total += dt;
  const leaf = where(byId.get(id).callFrame);
  const key = `${leaf.fn} ${leaf.loc}`;
  self.set(key, (self.get(key) ?? 0) + dt);
  const leafFn = String(byId.get(id).callFrame.functionName);
  if (LAYOUT_READS.has(leafFn)) {
    let caller = "(sin marco de src/)";
    for (let at = parent.get(id); at !== undefined; at = parent.get(at)) {
      const w = where(byId.get(at).callFrame);
      if (w.file.startsWith("src/")) { caller = `${w.fn} ${w.loc}`; break; }
    }
    const k = `${leafFn} ← ${caller}`;
    forced.set(k, (forced.get(k) ?? 0) + dt);
  }
  const files = new Set<string>(), fns = new Set<string>();
  for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) {
    const w = where(byId.get(at).callFrame);
    if (w.file.startsWith("src/")) { files.add(w.file); fns.add(`${w.fn} ${w.loc}`); }
  }
  for (const f of files) totalByFile.set(f, (totalByFile.get(f) ?? 0) + dt);
  for (const f of fns) totalByFn.set(f, (totalByFn.get(f) ?? 0) + dt);
});
const fmt = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => `${v.toFixed(1).padStart(8)} ms  ${(100 * v / total).toFixed(1).padStart(5)}%  ${k}`).join("\n");
console.log(`Perfil: ${profilePath}\nTotal muestreado: ${total.toFixed(1)} ms · mapas: ${[...maps].filter(([, m]) => m).length}/${maps.size}\n`);
console.log(`## Tiempo propio (top ${top})\n${fmt(self)}\n`);
console.log(`## Tiempo total por función de src/ (inclusivo)\n${fmt(totalByFn)}\n`);
console.log(`## Tiempo total por archivo de src/ (inclusivo)\n${fmt(totalByFile)}\n`);
console.log(`## Lecturas de layout (tiempo nativo ← primer llamador de src/)\n${fmt(forced) || "  (ninguna)"}`);
