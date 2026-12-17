import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { compareDesign, type DesignManifest, type DesignReference } from "../../../src/server/cli/compareDesign.ts";
import { decodePng, encodePng } from "../../../src/server/cli/png.ts";

const box = { x: 2, y: 1, width: 3, height: 2 };
const common = {
  contextId: "contexto",
  revision: "r4",
  frameId: "tarjeta",
  theme: { color: "oscuro", densidad: "media" },
  viewportWidth: 390,
  scale: 2,
  width: 10,
  height: 5,
  regions: [{ name: "acción", box, text: "CONTENIDO_PRIVADO" }],
};
const reference: DesignReference = { ...common, warnings: [] };
const manifest: DesignManifest = {
  ...common, crop: "element", resourcesReady: true, overflow: false, clipped: false,
  buildId: "sha256:81a83f", buildIdAfter: "sha256:81a83f",
};

function png(width = 20, height = 10, changed = false) {
  const data = new Uint8Array(width * height * 4).fill(255);
  if (changed) data[(width * 2 + 4) * 4] = 0;
  return encodePng({ width, height, data });
}

async function folder(t: TestContext) {
  const base = await mkdtemp(join(await realpath(tmpdir()), "jav-design-diff-"));
  t.after(() => rm(base, { force: true, recursive: true }));
  return base;
}

test("el defecto y su corrección conservan la revisión, distinguen el build y no guardan texto ni las capturas", async (t) => {
  const base = await folder(t);
  const defect = join(base, "defecto");
  const first = await compareDesign(png(), png(20, 10, true), reference, manifest, defect);
  assert.equal(first.status, "different");
  assert.equal(first.buildId, manifest.buildId);
  assert.equal(first.different, 1);
  assert.equal(first.regions?.[0].different, 1);
  assert.deepEqual((await readdir(defect)).sort(), ["diff.png", "report.json"]);
  const report = await readFile(join(defect, "report.json"), "utf8");
  assert.deepEqual(JSON.parse(report), first);
  assert.doesNotMatch(report, /CONTENIDO_PRIVADO|"mask"|base64/);
  const decoded = decodePng(await readFile(join(defect, "diff.png")));
  const i = (2 * 20 + 4) * 4;
  assert.deepEqual([...decoded.data.slice(i, i + 4)], [255, 0, 0, 255]);
  const fixed = { ...manifest, theme: { densidad: "media", color: "oscuro" }, buildId: "nuevo", buildIdAfter: "nuevo" };
  const second = await compareDesign(png(), png(), reference, fixed, join(base, "corregido"));
  assert.equal(second.status, "match");
  assert.equal(second.revision, first.revision);
  assert.equal(second.buildId, "nuevo");
  assert.equal(second.score, 100);
});

test("identidad caducada, perfiles, escalas y recortes distintos suspenden la comparación antes de procesar el PNG", async (t) => {
  const base = await folder(t);
  const groups = {
    stale: [{ contextId: "otro" }, { revision: "r5" }, { frameId: "portada" }, { buildIdAfter: "otro" }],
    incomparable: [{ viewportWidth: 820 }, { scale: 1 }, { theme: { color: "claro" } }, { crop: "viewport" }],
    unverified: [
      { scale: undefined }, { scale: 0 }, { resourcesReady: false }, { buildId: undefined }, { buildIdAfter: undefined },
      { regions: [] }, { regions: [{ name: "acción", box }] }, { regions: [...common.regions, ...common.regions] },
      { regions: [{ name: "acción", box: { ...box, x: NaN } }] }, { extra: "CONTENIDO_PRIVADO" },
      { regions: Array.from({ length: 257 }, (_, index) => ({ name: String(index), box })) },
      { theme: JSON.parse('{"__proto__":"oscuro"}') },
      { buildId: "data:font/woff2;base64,CONTENIDO_PRIVADO" },
    ],
  };
  for (const [status, changes] of Object.entries(groups)) {
    for (const change of changes) {
      const result = await compareDesign(png(), new Uint8Array([1]), reference, { ...manifest, ...change }, join(base, "salida"));
      assert.equal(result.status, status, JSON.stringify(change));
      assert.doesNotMatch(JSON.stringify(result), /CONTENIDO_PRIVADO/);
    }
  }
  assert.deepEqual(await readdir(base), []);
});

test("referencia parcial, región fuera de vista o dimensiones declaradas que contradicen los PNG quedan sin verificar", async (t) => {
  const dir = join(await folder(t), "salida");
  const compare = (ref: DesignReference, actual = manifest) => compareDesign(png(), png(), ref, actual, dir);
  assert.equal((await compare({ ...reference, warnings: ["fuente ausente"] })).status, "unverified");
  assert.equal((await compare({ ...reference, regions: [{ name: "acción", box: { ...box, x: -100 } }] })).status, "unverified");
  assert.equal((await compare({ ...reference, width: 9 })).status, "unverified");
  assert.equal((await compare(reference, { ...manifest, height: 6 })).status, "unverified");
  const empty = await compareDesign(new Uint8Array(), png(), reference, manifest, dir);
  assert.equal(empty.status, "unverified");
});

test("un desbordamiento, recorte accidental o tamaño cambiado son diferencias con las cajas medidas", async (t) => {
  const base = await folder(t);
  for (const [i, change] of [{ overflow: true }, { clipped: true }, { width: 9 }].entries()) {
    const actual = { ...manifest, ...change };
    const result = await compareDesign(png(), png(actual.width * 2), reference, actual, join(base, String(i)));
    assert.equal(result.status, "different");
    assert.deepEqual(result.referenceSize, { width: 10, height: 5 });
    assert.deepEqual(result.actualSize, { width: actual.width, height: 5 });
  }
});

test("rechaza el PNG roto, por encima de 4000 px o de 16 MiB sin publicar una salida", async (t) => {
  const base = await folder(t);
  for (const bytes of [new Uint8Array(2), png(4001, 1), new Uint8Array(16 * 1024 * 1024 + 1)]) {
    await assert.rejects(compareDesign(png(), bytes, reference, manifest, join(base, "salida")), { code: "input" });
  }
  assert.deepEqual(await readdir(base), []);
});

test("revalida antes de publicar y no deja artefactos si se cancela o cambia el contexto", async (t) => {
  const base = await folder(t);
  const out = join(base, "salida");
  const controller = new AbortController();
  const stale = await compareDesign(png(), png(), reference, manifest, out, { revalidate: async () => false });
  assert.equal(stale.status, "stale");
  assert.equal(stale.score, undefined);
  await assert.rejects(compareDesign(png(), png(), reference, manifest, out, {
    signal: controller.signal,
    revalidate: async () => { controller.abort(); return true; },
  }), { name: "AbortError" });
  await assert.rejects(compareDesign(png(), png(), reference, manifest, out, { signal: controller.signal }), { name: "AbortError" });
  assert.deepEqual(await readdir(base), []);
});

test("no pisa carpetas existentes, no sigue enlaces y solo una publicación concurrente puede ganar", async (t) => {
  const base = await folder(t);
  const same = join(base, "existente");
  await mkdir(same);
  const alias = join(base, "enlace");
  await symlink(same, alias, "dir");
  const write = (dir: string) => compareDesign(png(), png(), reference, manifest, dir);
  for (const path of [same, alias, join(alias, "salida")]) await assert.rejects(write(path), { code: "output" });
  assert.deepEqual(await readdir(same), []);
  const out = join(base, "salida");
  const all = await Promise.allSettled([write(out), write(out)]);
  assert.equal(all.filter((r) => r.status === "fulfilled").length, 1);
  assert.deepEqual((await readdir(out)).sort(), ["diff.png", "report.json"]);
});
