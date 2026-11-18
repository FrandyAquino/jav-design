import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { SHARE_ERRORS } from "../../../src/core/export/share.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createShareRpc, handleShareRequest } from "../../../src/server/api/shareRpc.ts";
import { ShareStore } from "../../../src/server/share/store.ts";
import type { FontCssResult } from "../../../src/server/storage/fontCache.ts";
import { richDocument, seededFontCache } from "../../helpers/shareFixtures.ts";

const root = mkdtempSync(join(tmpdir(), "jav-share-rpc-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

/** DocStore mínimo en memoria: `get` devuelve el objeto vivo (como el real), así se ve si alguien lo clona. */
function memoryStore(docs: Record<string, JavDocument>) {
  let revision = 0;
  return {
    docs,
    bump: () => revision++,
    fileInfo: async (id: string) => (Object.hasOwn(docs, id) ? { regular: true, size: 1 } : null),
    getVersioned: async (id: string) => ({ doc: docs[id]!, revision: `e-${revision}` }),
  };
}

async function setup(opts: { docs?: Record<string, JavDocument>; fonts?: Parameters<typeof createShareRpc>[0]["fonts"]; limits?: ConstructorParameters<typeof ShareStore>[0]["limits"] } = {}) {
  const store = memoryStore(opts.docs ?? { "doc-a": richDocument("A"), "doc-b": richDocument("B") });
  const shares = new ShareStore({ dir: join(root, `s${n++}`), limits: opts.limits });
  await shares.init();
  const exclusive = createDocLocks();
  const fonts = opts.fonts ?? seededFontCache(join(root, `f${n++}`)).cache;
  const rpc = createShareRpc({ store, exclusive, shares, fonts, origin: "http://127.0.0.1:4573" });
  return { store, shares, exclusive, rpc };
}

test("el origen de los enlaces solo puede ser 127.0.0.1 con puerto", () => {
  for (const origin of ["http://0.0.0.0:4573", "http://192.168.1.2:4573", "https://example.com", "http://localhost:4573"]) {
    assert.throws(() => createShareRpc({ store: memoryStore({}), exclusive: createDocLocks(), shares: {} as never, fonts: {} as never, origin }));
  }
});

test("crear clona dentro del candado del documento: espera al lote en curso y no ve cambios posteriores", async () => {
  const { store, exclusive, rpc, shares } = await setup();
  let release!: () => void;
  const batch = exclusive("doc-a", () => new Promise<void>((r) => (release = r)));
  const creating = rpc.create({ id: "doc-a" });
  await new Promise((r) => setTimeout(r, 20));
  // El lote todavía tiene el candado: aplica su cambio antes de soltarlo.
  store.docs["doc-a"] = { ...store.docs["doc-a"]!, name: "Tras el lote" };
  store.bump();
  release();
  await batch;
  // Mientras se materializa, otro cambio (y una mutación del objeto vivo) no deben colarse.
  const live = store.docs["doc-a"]!;
  setImmediate(() => {
    (live.pages[0]!.children[0]!.children![0] as { text?: string }).text = "MUTADO";
    live.name = "Mutado";
  });
  const { info } = await creating;
  assert.equal(live.name, "Mutado", "la mutación ocurrió mientras se creaba");
  const saved = await shares.read(new URL(info.url).pathname.slice(3));
  assert.doesNotMatch(saved!.html.toString(), /MUTADO|Mutado/);
  assert.equal(info.title, "Tras el lote");
  assert.equal(info.revision, "e-1");
  const list = await rpc.list({ id: "doc-a" });
  assert.equal(list.view.items[0]!.title, "Tras el lote");
});

test("la vista no lleva docId ni tokens fuera de la URL; lista por documento y huérfanos", async () => {
  const { store, rpc } = await setup();
  await rpc.create({ id: "doc-a" });
  const b = await rpc.create({ id: "doc-b" });
  const viewA = await rpc.list({ id: "doc-a" });
  assert.equal(viewA.view.items.length, 1);
  assert.equal(viewA.view.orphans.length, 0, "los de otros documentos vivos no salen");
  assert.equal(viewA.view.total, 2);
  const json = JSON.stringify(viewA);
  assert.doesNotMatch(json, /docId|doc-a|doc-b|"token"|sha256/);
  // doc-b se borra: su snapshot aparece como huérfano en la vista de doc-a y se puede revocar.
  delete store.docs["doc-b"];
  const after = await rpc.list({ id: "doc-a" });
  assert.deepEqual(after.view.orphans.map((o) => o.id), [b.info.id]);
  const revoked = await rpc.revoke({ id: "doc-a", shareId: b.info.id });
  assert.equal(revoked.view.orphans.length, 0);
});

test("una creación a la vez y cuotas antes de materializar", async () => {
  const { rpc } = await setup({ limits: { perDocument: 1 } });
  const first = rpc.create({ id: "doc-a" });
  await assert.rejects(rpc.create({ id: "doc-b" }), { message: SHARE_ERRORS.busy });
  await first;
  await assert.rejects(rpc.create({ id: "doc-a" }), { message: SHARE_ERRORS.perDocument });
});

test("imagen remota: se rechaza con los nombres de las capas y no se guarda nada", async () => {
  const doc = richDocument("Remota");
  doc.pages[0]!.children.push({ id: "r", type: "image", name: "Portada", src: "https://images.example/p.jpg", x: 0, y: 0 } as JavNode);
  const { rpc, shares } = await setup({ docs: { "doc-a": doc } });
  const r = await handleShareRequest(rpc, { action: "create", id: "doc-a" });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /una imagen que no está guardada dentro del archivo \(por ejemplo en «Portada»\)/);
  assert.equal(shares.list().length, 0);
});

test("fuente de Google sin caché ni red: error accionable con la familia; sin snapshot", async () => {
  const fonts = {
    async css(slug: string): Promise<FontCssResult> {
      return slug === "lobster" ? { reason: "offline" } : { reason: "error" };
    },
    async file() {
      return null;
    },
  };
  const { rpc, shares } = await setup({ fonts });
  const r = await handleShareRequest(rpc, { action: "create", id: "doc-a" });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /^No se pudo incrustar la fuente «Inter»: no está en la caché local de Jav/);
  assert.equal(shares.list().length, 0);
  // Hoja sí, woff2 no.
  const half = seededFontCache(join(root, `half${n++}`), ["inter"]);
  const { rpc: rpc2 } = await setup({ fonts: half.cache });
  const r2 = await handleShareRequest(rpc2, { action: "create", id: "doc-a" });
  assert.match(String(r2.error), /«Lobster»/);
});

test("tope de bytes del snapshot: error claro", async () => {
  const { rpc } = await setup({ limits: { bytes: 50_000 } });
  const r = await handleShareRequest(rpc, { action: "create", id: "doc-a" });
  assert.equal(r.error, SHARE_ERRORS.tooBig);
});

test("errores inesperados del almacén → texto genérico (sin detalles internos)", async () => {
  const store = memoryStore({ "doc-a": richDocument() });
  const rpc = createShareRpc({
    store: { ...store, getVersioned: async () => { throw new Error("EACCES /Users/secreto/documents/doc-a.jav"); } },
    exclusive: createDocLocks(),
    shares: { list: () => [], get: () => null, quotaProblem: () => null, maxBytes: 1e6, create: async () => { throw new Error("x"); }, revoke: async () => false },
    fonts: {} as never,
    origin: "http://127.0.0.1:4573",
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    const r = await handleShareRequest(rpc, { action: "create", id: "doc-a" });
    assert.deepEqual(r, { ok: false, action: "create", error: SHARE_ERRORS.create });
  } finally {
    console.error = originalError;
  }
});

test("analytics are opt-in, materialize visible frames and private metrics are document scoped", async () => {
  const { rpc, shares } = await setup();
  const plain = await rpc.create({ id: "doc-a" });
  assert.equal(plain.info.analytics, undefined);
  const tracked = await rpc.create({ id: "doc-a", analytics: true });
  assert.equal(tracked.info.analytics, true);
  assert.match(tracked.info.url, /\/view$/);
  const token = new URL(tracked.info.url).pathname.split("/")[2]!;
  const frames = await shares.analyticsFrames(token);
  assert.ok(frames?.length);
  assert.doesNotMatch(frames![0]!.html, /<script|<iframe|<object/i);
  const metrics = await handleShareRequest(rpc, { action: "analytics", id: "doc-a", shareId: tracked.info.id });
  assert.equal(metrics.ok, true);
  assert.equal((metrics.analytics as { views: number }).views, 0);
  const other = await handleShareRequest(rpc, { action: "analytics", id: "doc-b", shareId: tracked.info.id });
  assert.equal(other.ok, false);
  await assert.rejects(rpc.analytics({ id: "doc-a", shareId: plain.info.id }));
});
