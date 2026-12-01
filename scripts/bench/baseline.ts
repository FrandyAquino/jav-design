/** Corre todas las suites y escribe `.factory/perf/baseline-<fecha>.json`.
 * npm run build && node --import tsx scripts/bench/baseline.ts [--skip editor,server,core,legacy]
 * Cada suite en su propio proceso (aislamiento de JIT/GC entre suites).
 */
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { environment } from "./stats.ts";

const root = resolve(import.meta.dirname, "../..");
const dir = join(root, ".factory", "perf");
await mkdir(dir, { recursive: true });
const skipArg = process.argv.indexOf("--skip");
const skip = new Set(skipArg >= 0 ? (process.argv[skipArg + 1] ?? "").split(",") : []);
const day = new Date().toISOString().slice(0, 10);
const suites: { key: string; group: string; args: string[] }[] = [
  { key: "core", group: "core", args: ["--expose-gc", "--import", "tsx", "scripts/bench/core.ts", "--out"] },
  { key: "server", group: "server", args: ["--import", "tsx", "scripts/bench/server.ts", "--out"] },
  { key: "editor", group: "editor", args: ["--import", "tsx", "scripts/bench/editor.ts", "--out"] },
  { key: "sync", group: "legacy", args: ["--import", "tsx", "scripts/benchmark-document-sync.ts"] },
  { key: "memory", group: "legacy", args: ["--expose-gc", "--import", "tsx", "scripts/benchmark-documents.ts"] },
  { key: "renderer", group: "legacy", args: ["--import", "tsx", "scripts/benchmark-renderer.ts", "--out"] },
];
const report: Record<string, unknown> = { env: environment() };
let failed = false;
for (const s of suites) {
  if (skip.has(s.group) || skip.has(s.key)) continue;
  const file = join(dir, `.tmp-${s.key}.json`);
  console.error(`▶ ${s.key}`);
  const r = spawnSync(process.execPath, [...s.args, file], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  if (r.status !== 0) {
    failed = true;
    console.error(`✗ ${s.key} salió con ${r.status}`);
  }
  report[s.key] = await readFile(file, "utf8").then(JSON.parse, () => ({ error: `sin resultado (estado ${r.status})` }));
  await rm(file, { force: true });
}
const out = join(dir, `baseline-${day}.json`);
await writeFile(out, JSON.stringify(report, null, 2) + "\n");
console.log(out);
if (failed) process.exitCode = 1;
