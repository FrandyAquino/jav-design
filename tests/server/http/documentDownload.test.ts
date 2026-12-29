import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createDocumentDownloadHandler, downloadFileName } from "../../../src/server/http/documentDownload.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const ORIGIN = "http://127.0.0.1:4573";
let dir = "";
let store: DocStore;
let server: Server;
let base = "";
let id = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-http-document-"));
  store = new DocStore(dir);
  await store.init();
  id = await store.create("Diseño Común", "blank");
  const handler = createDocumentDownloadHandler(store, { isAllowedOrigin: (origin) => origin === ORIGIN });
  server = createServer((req, res) => {
    handler(req, res, new URL(req.url ?? "/", "http://127.0.0.1")).catch(() => { res.writeHead(500); res.end(); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterEach(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const get = (docId: string, headers: Record<string, string> = { "x-jav-client": "editor" }) =>
  fetch(`${base}/api/document?docId=${encodeURIComponent(docId)}`, { headers });

test("descarga el .jav completo como adjunto, reimportable por DocStore", async () => {
  const response = await get(id);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition") ?? "", /^attachment; filename="Diseno Comun\.jav"; filename\*=UTF-8''Dise%C3%B1o%20Com%C3%BAn\.jav$/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const text = await response.text();
  const doc = JSON.parse(text) as { name: string; pages: unknown[] };
  assert.equal(doc.name, "Diseño Común");
  assert.ok(doc.pages.length >= 1);
  const copy = await store.importDocument(text, "copia");
  assert.notEqual(copy.id, id);
  assert.deepEqual(copy.dropped, []);
});

test("rechaza peticiones que no vienen del editor", async () => {
  assert.equal((await get(id, {})).status, 403);
  assert.equal((await get(id, { "x-jav-client": "editor", origin: "https://evil.example" })).status, 403);
  assert.equal((await get(id, { "x-jav-client": "editor", "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await get(id, { "x-jav-client": "editor", origin: ORIGIN, "sec-fetch-site": "same-origin" })).status, 200);
});

test("ids no válidos o inexistentes no tocan otras rutas", async () => {
  assert.equal((await get("../secreto")).status, 400);
  assert.equal((await get("")).status, 400);
  assert.equal((await get("no-existe")).status, 404);
});

test("el nombre de archivo nunca lleva separadores ni comillas", () => {
  const { ascii, encoded } = downloadFileName('a/b\\c"d\n<e>', "x");
  assert.doesNotMatch(ascii, /[/\\"\n<>]/);
  assert.doesNotMatch(decodeURIComponent(encoded), /[/\\"\n<>]/);
  assert.equal(downloadFileName("   ", "doc-id").ascii, "doc-id.jav");
  // Sustituto suelto, emoji en el corte y controles bidi: nunca lanza ni deja marcas invisibles.
  assert.doesNotThrow(() => downloadFileName("a\ud800b", "x"));
  assert.doesNotThrow(() => downloadFileName("x".repeat(119) + "😀😀", "x"));
  assert.doesNotMatch(decodeURIComponent(downloadFileName("ab\u202ecd", "x").encoded), /\u202e/);
});
