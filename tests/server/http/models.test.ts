import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { U2NETP } from "../../../src/core/assets/matte.ts";
import { createModelsHandler, createModelStore, isModelRoute, MODEL_MISSING_REASON, MODEL_ROUTE } from "../../../src/server/http/models.ts";
import { createHttpHandler } from "../../../src/server/http/router.ts";
import { createAccessPolicy } from "../../../src/server/http/access.ts";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import type { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

// Spec 034 · S12: `GET/HEAD /api/models/u2netp.onnx` exacto, tras Host; archivo regular, sin enlaces, tamaño y hash
// fijados; 404 sin rutas en cualquier otro caso. Nunca red: el «modelo» es un archivo de prueba.

function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => (body += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

/** Un store falso que devuelve bytes (el hash real exige el archivo verdadero). */
const okStore = { read: async () => Buffer.from("MODELO") };

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => unknown) {
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("modelStore: carpeta y archivo hostiles → null; status sin rutas", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "jav-models-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "models");
  await mkdir(dir, { mode: 0o700 });
  await chmod(dir, 0o700);
  const store = createModelStore(dir);
  assert.equal(await store.read(), null, "sin archivo");
  const status = await store.status();
  assert.deepEqual(status, { available: false, label: "Modelo de fondo", reason: MODEL_MISSING_REASON });
  assert.ok(!JSON.stringify(status).includes(root));

  // Tamaño exacto pero hash distinto.
  await writeFile(join(dir, U2NETP.file), Buffer.alloc(U2NETP.bytes, 1));
  assert.equal(await store.read(), null, "hash distinto");
  // 9 MB.
  await writeFile(join(dir, U2NETP.file), Buffer.alloc(9 * 1024 * 1024));
  assert.equal(await store.read(), null, "demasiado grande");
  // Enlace simbólico al archivo.
  await rm(join(dir, U2NETP.file));
  const outside = join(root, "fuera.onnx");
  await writeFile(outside, Buffer.alloc(U2NETP.bytes, 2));
  await symlink(outside, join(dir, U2NETP.file));
  assert.equal(await store.read(), null, "enlace simbólico");
  // Carpeta en lugar de archivo.
  await rm(join(dir, U2NETP.file));
  await mkdir(join(dir, U2NETP.file));
  assert.equal(await store.read(), null, "carpeta");
  // Carpeta del modelo como enlace, o escribible por otros.
  const linked = join(root, "enlace");
  await symlink(dir, linked);
  assert.equal(await createModelStore(linked).read(), null, "carpeta enlazada");
  const open = join(root, "abierta");
  await mkdir(open);
  await chmod(open, 0o777);
  assert.equal(await createModelStore(open).read(), null, "carpeta escribible por otros");
});

test("handler: solo GET/HEAD de la ruta exacta; otro nombre, `..`, query o POST → 404 sin rutas", async (t) => {
  const s = await serve(createModelsHandler(okStore));
  t.after(s.close);
  const ok = await fetch(s.url + MODEL_ROUTE);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), "MODELO");
  assert.equal(ok.headers.get("content-type"), "application/octet-stream");
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  const head = await fetch(s.url + MODEL_ROUTE, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  for (const path of ["/api/models/otro.onnx", "/api/models/../models/u2netp.onnx", "/api/models/%2e%2e/u2netp.onnx", "/api/models/U2NETP.onnx", "/api/models/u2netp.onnx/", "/api/models/u2netp.onnx%00"]) {
    // Petición cruda: `fetch` normalizaría el `..` antes de enviarlo.
    const r = await rawGet(s.port, path);
    assert.equal(r.status, 404, path);
    assert.doesNotMatch(r.body, /\//);
  }
  assert.equal((await fetch(s.url + MODEL_ROUTE, { method: "POST" })).status, 404);
  const missing = await serve(createModelsHandler({ read: async () => null }));
  t.after(missing.close);
  assert.equal((await fetch(missing.url + MODEL_ROUTE)).status, 404);
});

test("router: la ruta del modelo pasa por la comprobación de Host y lleva la CSP", async (t) => {
  let port = 0;
  const s = await serve((req, res) =>
    // La política se construye con el puerto real del servidor de prueba.
    createHttpHandler({
      access: createAccessPolicy(port, null),
      rpc: {} as Rpc,
      store: {} as DocStore,
      attachments: {} as AttachmentStore,
      fonts: { css: async () => ({ reason: "not-found" }), file: async () => null } as never,
      models: okStore,
      dist: join(tmpdir(), "no-existe-jav"),
    })(req, res),
  );
  port = s.port;
  t.after(s.close);
  const ok = await fetch(`http://localhost:${port}${MODEL_ROUTE}`);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-security-policy")!, /script-src 'self' 'wasm-unsafe-eval';/);
  assert.doesNotMatch(ok.headers.get("content-security-policy")!, /'unsafe-eval'/);
  // Host ajeno (DNS rebinding): 421 antes de mirar el modelo.
  const evil = await new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: MODEL_ROUTE, headers: { host: `evil.example:${port}` } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(evil, 421);
  assert.ok(isModelRoute({ url: "/api/models/x" } as never, new URL("http://localhost/api/models/x")));
});
