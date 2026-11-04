import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { AssetProviders } from "../../../src/server/assets/providers.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { ASSET_PARENT_GONE_WARNING, createAssetsRpc } from "../../../src/server/api/assetsRpc.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { createSvgRpc, ICON_JOB_MISSING, IMPORT_SVG_LABEL } from "../../../src/server/api/svgRpc.ts";
import { createAssetJobs, type AssetJobs } from "../../../src/server/assets/jobs.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><path d="M4 12 L12 4 L20 12 Z" fill="currentColor"/></svg>';
const bridge: EditorBridge = { connected: () => true, request: async () => ({}) };
const providers: AssetProviders = {
  status: async () => {
    const on = { available: false, label: "-" };
    return { enabled: true, local: on, openai: on, unsplash: on, backgroundModel: on };
  },
  image: () => null,
  stock: null,
};

let dir = "";
let store: DocStore;
let rpc: Rpc;
let jobs: AssetJobs;
let svg: ReturnType<typeof createSvgRpc>;
let assets: ReturnType<typeof createAssetsRpc>;

const THREADS = new Map([
  ["Nova · Diseñador", "t-nova"],
  ["Zoe · Diseñador", "t-zoe"],
]);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-svgicon-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
  jobs = createAssetJobs({ onChange: () => {} });
  assets = createAssetsRpc({
    providers,
    jobs,
    enabled: true,
    batch: (p) => rpc.batch!(p),
    findSpace: (p) => rpc.findSpace!(p),
    getDocument: async (docId) => {
      const id = docId ?? store.active;
      return { id, doc: await store.get(id) };
    },
    attachments: { save: async () => ({ id: "x", width: 1, height: 1 }), read: async () => null },
    bridge,
    runner: {
      isChatAgent: (a) => THREADS.has(a),
      readOnlyOf: () => false,
      groupDocOf: () => null,
      zoneOf: () => null,
      assetsAllowedOf: () => false,
      threadIdOf: (a) => THREADS.get(a) ?? null,
    },
    commissionIcon: async () => ({ threadId: "t-nova" }),
  });
  svg = createSvgRpc({ batch: (p) => rpc.batch!(p), iconJobs: assets.iconJobs });
});

afterEach(async () => {
  jobs.cancelAll();
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

async function commission(parentId?: string) {
  const r = await assets.icon({ agent: "Tú", prompt: "Cohete", ...(parentId ? { parentId } : {}) });
  return { ...r, done: assets.settled(r.jobId)! };
}

test("S10: solo el hilo encargado reclama, con la posición del trabajo (ignora x/y/parentId/docId del agente), una vez", async () => {
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "caja", name: "Caja", width: 200, height: 200 } }] });
  const { jobId, done } = await commission("caja");
  const job = jobs.get(jobId)!;

  await assert.rejects(svg.importSvg({ svg: ICON, jobId, agent: "Zoe · Diseñador" }), new RegExp(ICON_JOB_MISSING));
  await assert.rejects(svg.importSvg({ svg: ICON, jobId, agent: "Claude" }), new RegExp(ICON_JOB_MISSING), "externo sin hilo");
  await assert.rejects(svg.importSvg({ svg: ICON, jobId: "../../x", agent: "Nova · Diseñador" }), new RegExp(ICON_JOB_MISSING));

  const activity = store.activity.length;
  const r = await svg.importSvg({ svg: ICON, jobId, agent: "Nova · Diseñador", x: 9999, y: -9999, parentId: "otra", docId: "otro-doc" });
  assert.equal(store.activity.length, activity + 1);
  const entry = store.activity.at(-1)!;
  assert.ok(entry.summary.startsWith("Generar icono · "), entry.summary);
  assert.equal(entry.agent, "Nova · Diseñador");
  const located = locate(await store.get(), r.id)!;
  assert.equal(located.parent?.id, "caja");
  assert.deepEqual([located.node.x, located.node.y], [job.box!.x, job.box!.y]);
  assert.deepEqual(await done, { ok: true, id: r.id });
  assert.equal(jobs.get(jobId), null, "trabajo cerrado");

  await assert.rejects(svg.importSvg({ svg: ICON, jobId, agent: "Nova · Diseñador" }), new RegExp(ICON_JOB_MISSING), "un solo uso");
});

test("un SVG inválido no consume el encargo (R7); padre borrado → raíz con aviso; cancelado → no existe", async () => {
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "caja", name: "Caja", width: 200, height: 200 } }] });
  const { jobId } = await commission("caja");
  await assert.rejects(svg.importSvg({ svg: "<svg><script>alert(1)</script>", jobId, agent: "Nova · Diseñador" }));
  assert.ok(jobs.get(jobId), "sigue vivo para reintentar");
  await rpc.batch!({ ops: [{ op: "delete", id: "caja" }] });
  const r = await svg.importSvg({ svg: ICON, jobId, agent: "Nova · Diseñador" });
  assert.ok(r.warnings.includes(ASSET_PARENT_GONE_WARNING));
  assert.equal(locate(await store.get(), r.id)?.parent, null);

  const second = await commission();
  assets.cancel(second.jobId);
  assert.deepEqual(await second.done, { ok: false, error: "Generación cancelada.", code: "canceled" });
  await assert.rejects(svg.importSvg({ svg: ICON, jobId: second.jobId, agent: "Nova · Diseñador" }), new RegExp(ICON_JOB_MISSING));
});

test("sin jobId igual que antes; sin iconJobs un jobId siempre se rechaza", async () => {
  const r = await svg.importSvg({ svg: ICON, x: 40, y: 80, agent: "Claude" });
  assert.ok(store.activity.at(-1)!.summary.startsWith(`${IMPORT_SVG_LABEL} · `));
  const node = locate(await store.get(), r.id)!.node;
  assert.deepEqual([node.x, node.y], [40, 80]);
  const plain = createSvgRpc({ batch: (p) => rpc.batch!(p) });
  const { jobId } = await commission();
  await assert.rejects(plain.importSvg({ svg: ICON, jobId, agent: "Nova · Diseñador" }), new RegExp(ICON_JOB_MISSING));
});

test("cancelar icono mientras espera el lote no inserta capas", async () => {
  const { jobId, done } = await commission();
  const delayed = createSvgRpc({ iconJobs: assets.iconJobs, batch: async (p) => {
    jobs.cancelAll();
    return rpc.batch!(p);
  } });
  await assert.rejects(delayed.importSvg({ svg: ICON, jobId, agent: "Nova · Diseñador" }));
  assert.equal((await store.get()).pages[0]!.children.length, 0);
  assert.equal((await done).ok, false);
});
