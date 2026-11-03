import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

// Spec 033 · D5: topes de los datos generados y «nadie importa un fragmento o un catálogo estáticamente».
const ROOT = join(import.meta.dirname, "../../..");
const DIR = join(ROOT, "src/core/render/iconsets");
const KB = 1024;
const TOTAL: Record<string, number> = { lucide: 700 * KB, material: 2200 * KB, phosphor: 1200 * KB };

const files = readdirSync(DIR);

test("cada fragmento ≤ 48 KB, cada catálogo ≤ 96 KB y el total diferido por familia dentro de su tope", () => {
  const totals: Record<string, number> = { lucide: 0, material: 0, phosphor: 0 };
  for (const f of files) {
    const size = statSync(join(DIR, f)).size;
    const shard = /^(lucide|material|phosphor)\.\d\d\.gen\.ts$/.exec(f);
    const names = /^(material|phosphor)\.names\.gen\.ts$/.exec(f);
    if (shard) assert.ok(size <= 48 * KB, `${f}: ${size} B`);
    if (names) assert.ok(size <= 96 * KB, `${f}: ${size} B`);
    const set = (shard ?? names)?.[1];
    if (set) totals[set] += size;
  }
  for (const [set, total] of Object.entries(totals)) {
    assert.ok(total > 0, `${set}: sin datos`);
    assert.ok(total <= TOTAL[set], `${set}: ${total} B > ${TOTAL[set]} B`);
  }
  assert.ok(files.includes("index.gen.ts"));
  for (const lic of ["LICENSE-lucide.txt", "LICENSE-material-symbols.txt", "LICENSE-phosphor.txt"]) assert.ok(files.includes(lic), lic);
});

test("cada generado lleva en la cabecera paquete, versión, autor y licencia", () => {
  for (const f of files.filter((x) => /\.(\d\d|names)\.gen\.ts$/.test(x))) {
    const head = readFileSync(join(DIR, f), "utf8").split("\n", 1)[0];
    assert.match(head, /^\/\/ Generado por scripts\/gen-icon-sets\.ts desde \S+ \d+\.\d+\.\d+ \([^,]+, (ISC|Apache-2\.0|MIT)\)\. No editar a mano\.$/, f);
  }
});

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name.startsWith(".") ? [] : sources(full);
    return /\.(ts|tsx|mts)$/.test(e.name) ? [full] : [];
  });
}

test("ningún archivo fuera de index.gen.ts importa un fragmento o un catálogo; index.gen.ts solo con import()", () => {
  const ref = /["'][^"']*\b(?:lucide|material|phosphor)\.(?:\d\d|names)\.gen(?:\.ts)?["']/;
  const offenders: string[] = [];
  for (const file of [...sources(join(ROOT, "src")), ...sources(join(ROOT, "scripts"))]) {
    if (file === join(DIR, "index.gen.ts")) continue;
    if (ref.test(readFileSync(file, "utf8"))) offenders.push(relative(ROOT, file));
  }
  assert.deepEqual(offenders, []);
  const index = readFileSync(join(DIR, "index.gen.ts"), "utf8");
  assert.doesNotMatch(index, /^\s*(?:import|export)\s[^(]*from\s+["']\.\/[^"']*\.(?:\d\d|names)\.gen/m);
  assert.match(index, /import\("\.\/material\.names\.gen\.ts"\)/);
});
