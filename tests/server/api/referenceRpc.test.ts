import assert from "node:assert/strict";
import { test } from "node:test";
import { ReferenceInput, referenceScene } from "../../../src/core/library/references/read.ts";
import { REFERENCE_ENTRIES } from "../../../src/core/library/references/index.ts";
import { countNodes } from "../../../src/core/operations/batchReport.ts";
import { createReferenceRpc, type ReferenceResult } from "../../../src/server/api/referenceRpc.ts";
import { bundledReference, prepareReference, renderReferenceFrame } from "../../../src/server/export/referenceRenderer.ts";
import { decodePng } from "../../../src/server/cli/png.ts";
import { designer, priorRoot, reader, referenceDeliveryFixture, requestedRoot } from "../../helpers/referenceDelivery.ts";

const image = { data: "cG5n", width: 100, height: 100, limitations: [] };
const fakeRender = async () => image;

test("las 16 vistas del catálogo se leen sin arrancar Chrome y no sobreviven a un cambio visual", async () => {
  const signal = new AbortController().signal;
  const views = new Set<string>();
  for (const { node: { id } } of REFERENCE_ENTRIES) {
    for (const mode of ["claro", "oscuro"] as const) {
      const { doc } = referenceScene({ id, mode });
      const prepared = await prepareReference(doc, id, signal);
      const bundled = await bundledReference(prepared, signal);
      assert.ok(bundled, `Regenera ${id} (${mode}) con scripts/gen-reference-images.ts`);
      assert.equal(bundled.precomputed, true);
      const png = decodePng(Buffer.from(bundled.data, "base64"));
      assert.equal(png.width, prepared.width);
      assert.equal(png.height, bundled.height);
      assert.ok(png.height > 0 && png.height <= prepared.height);
      views.add(bundled.data);
      assert.equal(await bundledReference({ ...prepared, html: prepared.html + " " }, signal), undefined);
      assert.equal(await bundledReference({ ...prepared, width: prepared.width + 1 }, signal), undefined);
    }
  }
  assert.equal(views.size, 2 * REFERENCE_ENTRIES.length);
});

test("cada referencia expone su estructura canónica y resuelve sus tokens en Claro y Oscuro", () => {
  for (const entry of REFERENCE_ENTRIES) {
    const { metadata: clear, doc } = referenceScene(ReferenceInput.parse({ id: entry.node.id }));
    const { metadata: dark } = referenceScene(ReferenceInput.parse({ id: entry.node.id, mode: "oscuro" }));
    assert.equal(doc.pages[0].children.length, 1);
    assert.deepEqual(clear.structure, { ...entry.node, theme: { modo: "claro" } });
    assert.deepEqual(dark.structure, { ...entry.node, theme: { modo: "oscuro" } });
    assert.equal(clear.lesson, entry.lesson);
    assert.equal(clear.tokens["jav.paper"]?.resolved, clear.tokens["jav.paper"]?.value);
    assert.equal(dark.tokens["jav.paper"]?.resolved, dark.tokens["jav.paper"]?.values?.oscuro);
    assert.notEqual(clear.tokens["jav.paper"]?.resolved, dark.tokens["jav.paper"]?.resolved);
    assert.ok(Buffer.byteLength(JSON.stringify(clear)) < 64 * 1024);
    assert.equal(entry.node.theme, undefined);
  }
});

test("la lectura no escribe ni aporta evidencia de entrega, con y sin una raíz previa", async () => {
  for (const withPrior of [false, true]) {
    const f = await referenceDeliveryFixture({ withPrior, render: fakeRender });
    try {
      const initial = await f.store.getVersioned(f.docId);
      const history = await f.store.historyView(f.docId);
      const page = f.store.activePage();
      const evidence = f.thread.deliveryVerification;
      const args = { id: "rf-set", agent: designer, chat: true };
      const first = await f.rpc.getReference(args) as ReferenceResult;
      assert.deepEqual(await f.rpc.getReference({ ...args, agent: reader }), first);
      assert.equal(first.verification, "canonical-reference-only");
      assert.equal(first.structure.id, "rf-set");
      assert.deepEqual(await f.store.getVersioned(f.docId), initial);
      assert.deepEqual(await f.store.historyView(f.docId), history);
      assert.equal(f.store.active, f.docId);
      assert.equal(f.store.activePage(), page);
      assert.deepEqual(f.store.selection, withPrior ? [priorRoot] : []);
      assert.strictEqual(f.thread.deliveryVerification, evidence);
      assert.deepEqual(f.stats, { commits: 0, referenceRenders: 1, screenshotRenders: 0, audits: 0 });
      await assert.rejects(f.rpc.importKit({ kit: "referencias", agent: reader, chat: true }), /solo puede mirar/i);
      await f.edit();
      const pending = f.thread.deliveryVerification;
      assert.equal(pending?.status, "unverified");
      await f.rpc.getReference({ ...args, mode: "oscuro" });
      assert.strictEqual(f.thread.deliveryVerification, pending);
      const delivery = await f.certify([requestedRoot]);
      assert.equal(delivery.status, "verified");
      assert.deepEqual(delivery.roots, [{ docId: f.docId, rootId: requestedRoot, revision: f.store.headRevision(f.docId), captured: true, audited: true }]);
      await f.rpc.getReference(args);
      assert.strictEqual(f.thread.deliveryVerification, delivery);
      assert.equal(f.stats.commits, 1);
    } finally { await f.close(); }
  }
});

test("importar referencias de forma explícita conserva las nueve raíces editables y su historial", async () => {
  const f = await referenceDeliveryFixture({ render: fakeRender });
  try {
    const before = await f.store.get(f.docId);
    await f.rpc.importKit({ kit: "referencias", agent: designer, chat: true });
    const imported = await f.store.get(f.docId);
    assert.equal(imported.pages[0].children.length - before.pages[0].children.length, 9);
    const nodes = (roots: typeof imported.pages[0]["children"]) => roots.reduce((total, root) => total + countNodes(root), 0);
    assert.equal(nodes(imported.pages[0].children) - nodes(before.pages[0].children), 590);
    assert.deepEqual(Object.keys(imported.variables).filter(x => !Object.hasOwn(before.variables, x)), ["ref.positive", "ref.negative"]);
    assert.equal(f.stats.commits, 1);
    await f.rpc.batch({ agent: designer, ops: [{ op: "update", id: "rf-set-title", props: { text: "Nombre nuevo" } }] });
    const reference = await f.rpc.getReference({ id: "rf-set" }) as ReferenceResult;
    assert.doesNotMatch(JSON.stringify(reference.structure), /Nombre nuevo/);
    assert.equal(f.store.undo(f.docId, designer), true);
    assert.deepEqual((await f.store.get(f.docId)).pages, imported.pages);
  } finally { await f.close(); }
});

test("el límite de entradas precede al render y los fallos no quedan en caché", async () => {
  let renders = 0;
  const getReference = createReferenceRpc(async () => {
    if (++renders === 1) throw new Error("Chrome no disponible");
    return image;
  });
  for (const params of [
    {}, { id: "rf-set", mode: "dark" }, { id: "rf-set", mode: null }, { id: "rf-index" },
    { id: "rf-" + "x".repeat(60) }, { id: "../rf-set" }, { id: "https://localhost/rf-set" },
    { id: "rf-set", docId: "usuario" }, { id: "rf-set", scale: 4 },
  ]) await assert.rejects(getReference(params), /referencia/i);
  assert.equal(renders, 0);
  await assert.rejects(getReference({ id: "rf-set" }), /Chrome no disponible/);
  assert.equal((await getReference({ id: "rf-set" })).data, image.data);
  assert.equal(renders, 2);
});

test("un navegador a la vez; una consulta idéntica comparte el render en curso", async () => {
  let renders = 0;
  let finish!: (value: typeof image) => void;
  const work = new Promise<typeof image>(resolve => { finish = resolve; });
  const getReference = createReferenceRpc(() => { renders++; return work; });
  const a = getReference({ id: "rf-set" });
  const b = getReference({ id: "rf-set" });
  await assert.rejects(getReference({ id: "rf-price" }), /renderizándose/);
  finish(image);
  assert.deepEqual(await a, await b);
  assert.equal(renders, 1);
});

test("el renderer rechaza dimensiones y contenido remoto antes de abrir Chrome", async () => {
  const { doc, metadata } = referenceScene(ReferenceInput.parse({ id: "rf-set" }));
  const signal = new AbortController().signal;
  metadata.structure.width = 1569;
  await assert.rejects(renderReferenceFrame(doc, "rf-set", signal), /1568 px/);
  metadata.structure.width = 1280;
  metadata.structure.children!.push({ id: "remote", type: "image", src: "https://example.invalid/x.png", width: 100, height: 100 });
  await assert.rejects(renderReferenceFrame(doc, "rf-set", signal), /HTML sin red/);
});
