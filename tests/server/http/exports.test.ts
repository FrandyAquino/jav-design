import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { MAX_EXPORT_IDS } from "../../../src/core/agents/toolLimits.ts";
import { createExportHandler } from "../../../src/server/http/exports.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// GET /api/export: errores de quien llama son 400, no 500.

const bridge: EditorBridge = { connected: () => false, async request() { return {}; } };

let dir = "";
let store: DocStore;
let server: Server;
let base = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-http-export-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  await rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "hero", name: "Hero", width: 100, height: 80 } }] });
  const handler = createExportHandler(rpc, store, { isAllowedOrigin: origin => origin === base });
  server = createServer((req, res) => {
    handler(req, res, new URL(req.url ?? "/", "http://127.0.0.1")).catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((r, reject) => {
    server.once("error", reject);
    server.listen(Number(process.env.JAV_HTTP_EXPORT_TEST_PORT ?? 0), "127.0.0.1", r);
  });
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterEach(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const get = (q: string, headers?: Record<string, string>) => fetch(`${base}/api/export?${q}`, { headers });

test('descarga React conserva avisos de fallback Code Connect como comentarios seguros',async()=>{
  const rpc=createRpc(store,bridge,new AttachmentStore(dir));
  await rpc.batch({ops:[
    {op:'insert',node:{id:'mapped',type:'frame',reusable:true,codeConnect:{module:'./Button',export:'Button'},children:[{id:'mapped-label',type:'text',text:'Hola'}]}},
    {op:'insert',node:{id:'custom',name:'Botón\nexport const injected = true;',type:'instance',ref:'mapped',overrides:{'mapped-label':{fill:'#ff0000'}}}},
  ]});
  const response=await get('format=react&node=custom');assert.equal(response.status,200);
  const body=await response.text();
  assert.match(body,/\/\/ Aviso: Code Connect:.*overrides/);
  assert.doesNotMatch(body,/\nexport const injected/);
});

test("export: más de uno de node/nodes/page → 400", async () => {
  const page = encodeURIComponent(store.activePage());
  for (const q of [`format=react&node=hero&nodes=hero`, `format=react&node=hero&page=${page}`, `format=react&nodes=hero&page=${page}`, `format=html&node=hero&page=${page}`]) {
    const res = await get(q);
    assert.equal(res.status, 400, q);
    assert.match(((await res.json()) as { error: string }).error, /usa solo uno de "node", "nodes" o "page"/);
  }
});

test(`export: nodes con más de ${MAX_EXPORT_IDS} ids → 400`, async () => {
  const res = await get(`format=react&nodes=${Array.from({ length: MAX_EXPORT_IDS + 1 }, () => "hero").join(",")}`);
  assert.equal(res.status, 400);
  assert.match(((await res.json()) as { error: string }).error, new RegExp(`como máximo ${MAX_EXPORT_IDS}`));
});

test("export: un solo destino sigue descargando", async () => {
  assert.equal((await get("format=react&nodes=hero")).status, 200);
  assert.equal((await get("format=react&node=hero")).status, 200);
  assert.equal((await get(`format=html&page=${encodeURIComponent(store.activePage())}`)).status, 200);
  // `node=` vacío cuenta como ausente.
  assert.equal((await get(`format=html&node=&page=${encodeURIComponent(store.activePage())}`)).status, 200);
});

test("la descarga HTML adapta un frame solo por petición explícita; el RPC conserva su salida", async () => {
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  const { html } = await rpc.exportHtml({ id: "hero" }) as { html: string };
  assert.equal(await (await get("format=html&node=hero")).text(), html);
  assert.doesNotMatch(html, /100cqw/);
  const fitted = await get(`format=html&node=hero&fitFrame=1&docId=${store.active}`, { "x-jav-client": "editor" });
  assert.equal(fitted.status, 200);
  assert.match(await fitted.text(), /atan2\(100cqw, 100px\)/);
});

test("una descarga del editor conserva docId aunque otro documento tenga la misma capa activa", async () => {
  const original = store.active;
  await store.activate(await store.create("Otro documento", "blank"));
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  await rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "hero", name: "Otro frame", width: 300, height: 300 } }] });
  const html = `format=html&node=hero&fitFrame=1&docId=${original}`;
  assert.equal((await get(html)).status, 403);
  assert.equal((await get(html, { "x-jav-client": "editor", "sec-fetch-site": "cross-site" })).status, 403);
  const headers = { "x-jav-client": "editor", origin: base };
  const expected = await get(html, headers);
  assert.equal(expected.status, 200);
  assert.match(await expected.text(), /atan2\(100cqw, 100px\)/);
  const react = await get(`format=react&node=hero&docId=${original}`, headers);
  assert.match(await react.text(), /export function Hero\(/);
  assert.ok(Number(react.headers.get("content-length")) > 0);
});

test("sitio: descarga index.html y exige la identidad explícita del documento", async () => {
  assert.equal((await get("format=site&node=hero")).status, 400);
  const revision = store.headRevision(store.active);
  const query = `format=site&docId=${encodeURIComponent(store.active)}&node=hero`;
  assert.equal((await get(query + "&revision=obsoleta")).status, 400);
  const res = await get(query + `&revision=${revision}`);
  assert.equal(res.headers.get("X-Jav-Revision"), revision);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition")!, /index.html/);
  assert.match(await res.text(), /Content-Security-Policy/);
  assert.equal((await get(`format=site&docId=${encodeURIComponent(store.active)}&node=missing`)).status, 400);
});

// U1 · paquete React: revisión previa, descarga ligada a la revisión y cancelación si cambió.
test("paquete React: preflight con identidad, ZIP determinista y revisión cambiada cancela", async () => {
  const docId = store.active;
  const pre = await get(`format=react-package&preflight=1&docId=${docId}&node=hero`);
  assert.equal(pre.status, 200);
  const { preflight } = await pre.json() as { preflight: { revision: string; docId: string; files: { path: string }[]; root: { id: string } } };
  assert.equal(preflight.docId, docId);
  assert.equal(preflight.root.id, "hero");
  assert.ok(preflight.files.some((f) => f.path === "jav-package.json"));
  const q = `format=react-package&docId=${docId}&node=hero&revision=${encodeURIComponent(preflight.revision)}`;
  const a = await get(q), b = await get(q);
  assert.equal(a.status, 200);
  assert.equal(a.headers.get("content-type"), "application/zip");
  assert.match(a.headers.get("content-disposition") ?? "", /filename="hero-react\.zip"/);
  const zipA = Buffer.from(await a.arrayBuffer()), zipB = Buffer.from(await b.arrayBuffer());
  assert.equal(zipA.readUInt32LE(0), 0x04034b50);
  assert.ok(zipA.equals(zipB), "misma revisión, mismos bytes");
  assert.ok(zipA.includes(Buffer.from("hero-react/jav-package.json")));
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  await rpc.batch({ ops: [{ op: "update", id: "hero", props: { name: "Hero 2" } }] });
  const stale = await get(q);
  assert.equal(stale.status, 409);
  assert.match(((await stale.json()) as { error: string }).error, /Cambió la revisión/);
});

test("paquete React: parámetros inválidos son 400 sin construir nada", async () => {
  const docId = store.active;
  for (const q of [
    `format=react-package&docId=${docId}&node=hero`,
    `format=react-package&preflight=1&node=hero`,
    `format=react-package&preflight=1&docId=../x&node=hero`,
    `format=react-package&preflight=1&docId=${docId}&nodes=hero`,
    `format=react-package&preflight=1&docId=${docId}&node=nope`,
  ]) assert.equal((await get(q)).status, 400, q);
});
