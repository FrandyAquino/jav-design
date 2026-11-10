/**
 * Grafo de dependencias de `src/` para las pasadas de `/untangle-codebase` (docs/untangle/).
 *
 *   npx tsx scripts/untangle-deps.ts [--dir src/server] [--top 20] [--json]
 *
 * Muestra, por carpeta, qué otras carpetas importa (aristas con recuento), los archivos con más dependientes
 * (fan-in) y más dependencias (fan-out), y los ciclos entre archivos. Solo lee el disco.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const SRC = join(ROOT, "src");
const IMPORT = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const scope = resolve(ROOT, arg("--dir") ?? "src");
const top = Number(arg("--top") ?? 20);
const json = process.argv.includes("--json");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return ["public", "iconsets", "generated"].includes(e.name) ? [] : sources(full);
    return /\.(ts|tsx)$/.test(e.name) && !e.name.includes(".gen.") ? [full] : [];
  });
}

const files = sources(SRC);
const known = new Set(files);
const edges = new Map<string, Set<string>>();
for (const file of files) {
  const out = new Set<string>();
  for (const m of readFileSync(file, "utf8").matchAll(IMPORT)) {
    const target = resolve(dirname(file), m[1]!);
    if (known.has(target)) out.add(target);
  }
  edges.set(file, out);
}

const rel = (f: string) => relative(SRC, f);
const folder = (f: string) => dirname(rel(f));
const inScope = (f: string) => f.startsWith(scope + "/") || f === scope;

const folderEdges = new Map<string, Map<string, number>>();
const fanIn = new Map<string, number>();
for (const [from, targets] of edges) {
  for (const to of targets) {
    fanIn.set(to, (fanIn.get(to) ?? 0) + 1);
    if (!inScope(from) || folder(from) === folder(to)) continue;
    const row = folderEdges.get(folder(from)) ?? new Map<string, number>();
    row.set(folder(to), (row.get(folder(to)) ?? 0) + 1);
    folderEdges.set(folder(from), row);
  }
}

/** Ciclos entre archivos (Tarjan): componentes fuertemente conexos de más de un archivo. */
function cycles(): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    onStack.add(v);
    for (const w of edges.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 && comp.some(inScope)) out.push(comp.map(rel).sort());
    }
  };
  for (const f of files) if (!idx.has(f)) visit(f);
  return out;
}

const scoped = files.filter(inScope);
const byFanIn = scoped.map((f) => [rel(f), fanIn.get(f) ?? 0] as const).sort((a, b) => b[1] - a[1]).slice(0, top);
const byFanOut = scoped.map((f) => [rel(f), edges.get(f)!.size] as const).sort((a, b) => b[1] - a[1]).slice(0, top);
const found = cycles();

if (json) {
  const folders = Object.fromEntries([...folderEdges].map(([k, v]) => [k, Object.fromEntries(v)]));
  console.log(JSON.stringify({ folders, fanIn: byFanIn, fanOut: byFanOut, cycles: found }, null, 1));
} else {
  console.log(`== Carpetas → carpetas (${rel(scope) || "src"})`);
  for (const [from, row] of [...folderEdges].sort()) {
    console.log(`${from}\n  ${[...row].sort((a, b) => b[1] - a[1]).map(([to, n]) => `${to} ${n}`).join(" · ")}`);
  }
  console.log(`\n== Más dependientes (fan-in)`);
  for (const [f, n] of byFanIn) console.log(`${String(n).padStart(4)}  ${f}`);
  console.log(`\n== Más dependencias (fan-out)`);
  for (const [f, n] of byFanOut) console.log(`${String(n).padStart(4)}  ${f}`);
  console.log(`\n== Ciclos (${found.length})`);
  for (const c of found) console.log(`  ${c.join(" ↔ ")}`);
}
