import assert from "node:assert/strict";
import { test } from "node:test";
import { BUNDLE_CAPS, bundleReport, type BundleChunk } from "../../scripts/check-bundle.ts";

const KB = 1024;
const ROOT = "/repo/src/core/render/iconsets";
const chunk = (fileName: string, over: Partial<BundleChunk> = {}): BundleChunk => ({
  fileName,
  isEntry: false,
  imports: [],
  dynamicImports: [],
  modules: [],
  raw: 0,
  gzip: 0,
  ...over,
});

const healthy = (): BundleChunk[] => [
  chunk("index.js", {
    isEntry: true,
    imports: ["vendor.js"],
    dynamicImports: ["lucide.00.js", "material.names.js"],
    modules: [{ id: "/repo/src/editor/main.tsx", bytes: 1000 }, { id: `${ROOT}/index.gen.ts`, bytes: 2000 }],
    raw: 1500 * KB,
    gzip: 400 * KB,
  }),
  chunk("vendor.js", {
    modules: [{ id: "/repo/node_modules/lucide-react/dist/esm/icons/x.mjs", bytes: 300 }],
    raw: 500 * KB,
    gzip: 150 * KB,
  }),
  chunk("lucide.00.js", { modules: [{ id: `${ROOT}/lucide.00.gen.ts`, bytes: 40 * KB }], raw: 40 * KB, gzip: 10 * KB }),
  chunk("material.names.js", { modules: [{ id: `${ROOT}/material.names.gen.ts`, bytes: 60 * KB }], raw: 60 * KB, gzip: 20 * KB }),
  // Diferido (no lo importa estáticamente nadie): no cuenta en el inicial.
  chunk("CodePanel.js", { raw: 900 * KB, gzip: 300 * KB }),
];

test("aprueba un bundle sano: grafo estático, gzip y diferidos", () => {
  const r = bundleReport(healthy());
  assert.equal(r.ok, true, r.failures.join("; "));
  assert.deepEqual(r.initial.chunks, ["index.js", "vendor.js"]);
  assert.equal(r.initial.raw, 2000 * KB);
  assert.equal(r.initial.gzip, 550 * KB);
  assert.equal(r.entry.raw, 1500 * KB);
  assert.equal(r.lucideIconModules, 1);
  assert.deepEqual(r.iconsetModulesInInitial, [`${ROOT}/index.gen.ts`]);
  assert.equal(r.deferred.lucide, 40 * KB);
  assert.equal(r.deferred.material, 60 * KB);
  assert.equal(r.shards.length, 1);
  assert.equal(r.names.length, 1);
});

test("suspende por JS inicial raw o gzip con su motivo", () => {
  const chunks = healthy();
  chunks[1] = { ...chunks[1], raw: 900 * KB, gzip: 300 * KB };
  const r = bundleReport(chunks);
  assert.equal(r.ok, false);
  assert.deepEqual(r.failures, ["JS inicial 2400 KB raw > 2300 KB", "JS inicial 700 KB gzip > 660 KB"]);
});

test("suspende con demasiados iconos de lucide-react, fragmentos en el inicial o paquetes prohibidos", () => {
  const chunks = healthy();
  const icons = Array.from({ length: BUNDLE_CAPS.lucideIconModules + 1 }, (_, i) => ({ id: `/repo/node_modules/lucide-react/dist/esm/icons/i${i}.mjs`, bytes: 10 }));
  chunks[1] = { ...chunks[1], modules: [...icons, { id: `${ROOT}/phosphor.03.gen.ts`, bytes: 10 }] };
  chunks.push(chunk("ph.js", { modules: [{ id: "/repo/node_modules/@phosphor-icons/react/dist/index.mjs", bytes: 10 }] }));
  const r = bundleReport(chunks);
  assert.equal(r.ok, false);
  assert.ok(r.failures.includes(`161 módulos de lucide-react/dist/esm/icons en el grafo inicial > 160`), r.failures.join("; "));
  assert.ok(r.failures.includes("módulos de iconsets/ en el grafo inicial además de index.gen.ts: phosphor.03.gen.ts"), r.failures.join("; "));
  assert.ok(r.failures.includes("módulos de @phosphor-icons/@material-symbols en el editor: 1"), r.failures.join("; "));
});

test("suspende por un fragmento, un catálogo o un diferido por encima de su tope", () => {
  const chunks = healthy();
  chunks[2] = { ...chunks[2], modules: [{ id: `${ROOT}/lucide.00.gen.ts`, bytes: 49 * KB }] };
  chunks[3] = { ...chunks[3], modules: [{ id: `${ROOT}/material.names.gen.ts`, bytes: 97 * KB }] };
  const r = bundleReport(chunks, { ...BUNDLE_CAPS, deferredRawKB: { lucide: 700, material: 50, phosphor: 1200 } });
  assert.deepEqual(r.failures, ["fragmento lucide.00.gen.ts 49 KB > 48 KB", "catálogo material.names.gen.ts 97 KB > 96 KB", "diferido de material 97 KB > 50 KB"]);
});

test("sin entrada no aprueba", () => {
  assert.deepEqual(bundleReport([chunk("a.js")]).failures, ["no hay chunk de entrada"]);
});
