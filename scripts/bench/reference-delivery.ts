/** #58: npx tsx scripts/bench/reference-delivery.ts [repeticiones ≥ 20]. JSON en stdout. */
import assert from "node:assert/strict";
import { arch, platform, release } from "node:os";
import { execFileSync } from "node:child_process";
import { decodePng } from "../../src/server/cli/png.ts";
import type { ReferenceResult } from "../../src/server/api/referenceRpc.ts";
import { readReferenceFrame, renderReferenceFrame } from "../../src/server/export/referenceRenderer.ts";
import { findChrome } from "../../src/server/web/chrome.ts";
import { designer, priorRoot, referenceDeliveryFixture, requestedRoot } from "../../tests/helpers/referenceDelivery.ts";

const repetitions = Number(process.argv[2] ?? 20);
assert.ok(Number.isInteger(repetitions) && repetitions >= 20, "Se requieren al menos 20 repeticiones.");
const chrome = findChrome(process.env, process.platform);
assert.ok(chrome, "Se requiere Chrome local.");
const id = "rf-set";
const viewOf = (image: { data: string; width: number; height: number }) => {
  const png = decodePng(Buffer.from(image.data, "base64"));
  assert.deepEqual([png.width, png.height], [image.width, image.height]);
  assert.ok(png.data.some((value, i) => i % 4 !== 3 && value !== png.data[i % 4]), "PNG sin contenido");
  return png;
};

async function sample(arm: "read" | "import", withPrior: boolean) {
  const f = await referenceDeliveryFixture({ withPrior, render: renderReferenceFrame, read: readReferenceFrame });
  try {
    const before = await f.store.get(f.docId);
    const start = performance.now();
    let shot: ReferenceResult | { data: string; width: number; height: number };
    let queryMs: number;
    let repeatMs: number | undefined;
    if (arm === "read") {
      const args = { id, mode: "claro", agent: designer, chat: true };
      const result = await f.rpc.getReference(args) as ReferenceResult;
      queryMs = performance.now() - start;
      const repeated = performance.now();
      const copy = await f.rpc.getReference(args) as ReferenceResult;
      repeatMs = performance.now() - repeated;
      assert.deepEqual(copy, result);
      assert.equal(result.structure.layout, "horizontal");
      assert.equal(result.structure.height, "hug");
      assert.equal(result.tokens["jav.paper"].resolved, before.variables["jav.paper"].value);
      shot = result;
    } else {
      await f.rpc.importKit({ kit: "referencias", agent: designer, chat: true });
      shot = await f.rpc.screenshot({ id, agent: designer, chat: true }) as typeof shot;
      queryMs = performance.now() - start;
    }
    const reference = viewOf(shot);
    const after = await f.store.get(f.docId);
    const beforeDelivery = { ...f.stats };
    assert.equal(beforeDelivery.referenceRenders, 0, "El catálogo publicado debe servir la imagen sin iniciar Chrome");
    const addedRoots = after.pages[0].children.length - before.pages[0].children.length;
    const addedVariables = Object.keys(after.variables).length - Object.keys(before.variables).length;
    assert.deepEqual([addedRoots, addedVariables, beforeDelivery.commits], arm === "read" ? [0, 0, 0] : [9, 2, 1]);
    await f.edit();
    const edited = performance.now();
    const scope = f.thread.deliveryVerification!.roots.map(root => root.rootId);
    assert.equal(scope.length, arm === "read" ? 1 : withPrior ? 11 : 10);
    if (arm === "read") assert.deepEqual(scope, [requestedRoot]);
    else if (withPrior) assert.ok(scope.includes(priorRoot));
    const delivery = await f.certify(scope);
    const deliveryMs = performance.now() - edited;
    assert.equal(delivery.status, "verified", JSON.stringify(delivery));
    return { reference, queryMs, repeatMs, deliveryMs, addedRoots, addedVariables, beforeDelivery,
      delivery: { commits: f.stats.commits - beforeDelivery.commits, renders: f.stats.screenshotRenders - beforeDelivery.screenshotRenders, audits: f.stats.audits, roots: delivery.roots.length } };
  } finally { await f.close(); }
}

const samples = [];
for (let i = 0; i < repetitions; i++) {
  // Alterna el orden para repartir el coste de arranque y la carga del host.
  const first = i % 2 ? "read" : "import";
  const a = await sample(first, true);
  const b = await sample(first === "read" ? "import" : "read", true);
  const { reference: imported, ...legacy } = first === "import" ? a : b;
  const { reference: consulted, ...readOnly } = first === "read" ? a : b;
  assert.deepEqual([consulted.width, consulted.height], [imported.width, imported.height]);
  // Dos procesos Chrome pueden redondear un canal a valores contiguos. Comparar también el alfa y
  // registrar la desviación en vez de volcar dos búferes de varios MiB al fallar.
  let maxChannelDelta = 0, changedChannels = 0;
  for (let j = 0; j < consulted.data.length; j++) {
    const delta = Math.abs(consulted.data[j]! - imported.data[j]!);
    if (delta) changedChannels++;
    maxChannelDelta = Math.max(maxChannelDelta, delta);
  }
  assert.ok(maxChannelDelta <= 1, `Diferencia de ${maxChannelDelta}/255 en la pareja ${i + 1} (${changedChannels} canales)`);
  samples.push({ legacy, readOnly, maxChannelDelta, changedChannels });
}

for (const [id, width, height] of [["rf-set", 1280], ["rf-login", 390, 844]] as const) {
  const f = await referenceDeliveryFixture({ render: renderReferenceFrame, read: readReferenceFrame });
  try {
    const clear = await f.rpc.getReference({ id, mode: "claro" }) as ReferenceResult;
    const dark = await f.rpc.getReference({ id, mode: "oscuro" }) as ReferenceResult;
    for (const shot of [clear, dark]) {
      assert.equal(viewOf(shot).width, width);
      if (height) assert.equal(shot.height, height);
    }
    assert.equal(clear.height, dark.height);
    assert.notDeepEqual(viewOf(clear).data, viewOf(dark).data);
    assert.notEqual(clear.tokens["jav.paper"].resolved, dark.tokens["jav.paper"].resolved);
  } finally { await f.close(); }
}

const p95 = (values: number[]) => values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
const ms = {
  import: { query: p95(samples.map(x => x.legacy.queryMs)), delivery: p95(samples.map(x => x.legacy.deliveryMs)) },
  read: { query: p95(samples.map(x => x.readOnly.queryMs)), repeat: p95(samples.map(x => x.readOnly.repeatMs!)), delivery: p95(samples.map(x => x.readOnly.deliveryMs)) },
};
console.log(JSON.stringify({
  renderer: execFileSync(chrome, ["--version"], { encoding: "utf8" }).trim(),
  environment: `${platform()} ${release()} ${arch()} · Node ${process.version}`,
  repetitions, fixture: id, msP95: ms, samples,
}, null, 2));
assert.ok(ms.read.query < ms.import.query && ms.read.delivery < ms.import.delivery, "El p95 debe mejorar en ambas etapas.");
