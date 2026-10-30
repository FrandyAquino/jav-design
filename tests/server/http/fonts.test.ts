import assert from "node:assert/strict";
import { createServer, request, type Server } from "node:http";
import { after, before, test } from "node:test";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import { createAccessPolicy } from "../../../src/server/http/access.ts";
import { createHttpHandler } from "../../../src/server/http/router.ts";
import type { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";
import type { FontCssResult } from "../../../src/server/storage/fontCache.ts";

const ID = "0123456789abcdef0123456789abcdef";
const WOFF2 = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(60, 7)]);
const CSS = '@font-face {\n  font-family: "Roboto";\n}\n';

const calls: string[] = [];
const fonts = {
  async css(slug: string, preview: boolean): Promise<FontCssResult> {
    calls.push(`css:${slug}:${preview}`);
    if (slug === "roboto") return { css: preview ? "/* preview */" : CSS };
    if (slug === "lobster") return { reason: "offline" };
    if (slug === "broken") return { reason: "error" };
    return { reason: "not-found" };
  },
  async file(id: string): Promise<Buffer | null> {
    calls.push(`file:${id}`);
    return id === ID ? WOFF2 : null;
  },
};

let server: Server;
let port = 0;

before(async () => {
  let handler: ReturnType<typeof createHttpHandler> | null = null;
  server = createServer((req, res) => void handler!(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  port = typeof addr === "object" && addr ? addr.port : 0;
  handler = createHttpHandler({
    access: createAccessPolicy(port, null),
    rpc: {} as Rpc,
    store: {} as DocStore,
    attachments: {} as AttachmentStore,
    fonts,
    dist: "/nonexistent",
  });
});
after(() => server.close());

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}
/** Ruta cruda (sin normalizar `..` ni `%2e%2e`). */
function http(method: string, path: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}
const body = (r: Reply) => JSON.parse(r.body.toString("utf8")) as Record<string, unknown>;

test("GET <slug>.css: 200 con cabeceras exactas; preview=1 y nada más llega a la caché", async () => {
  const r = await http("GET", "/api/fonts/google/roboto.css");
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-type"], "text/css; charset=utf-8");
  assert.equal(r.headers["cache-control"], "no-cache");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.equal(r.headers["content-length"], String(Buffer.byteLength(CSS)));
  assert.equal(r.body.toString("utf8"), CSS);
  assert.equal((await http("GET", "/api/fonts/google/roboto.css?preview=1&family=Evil&text=x")).body.toString(), "/* preview */");
  assert.equal((await http("GET", "/api/fonts/google/roboto.css?preview=true")).body.toString(), CSS);
  assert.deepEqual(calls.splice(0), ["css:roboto:false", "css:roboto:true", "css:roboto:false"]);
});

test("GET files/<id>.woff2: 200 font/woff2 inmutable, same-origin y nosniff", async () => {
  const r = await http("GET", `/api/fonts/google/files/${ID}.woff2`);
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-type"], "font/woff2");
  assert.equal(r.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(r.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.deepEqual(r.body, WOFF2);
  const missing = await http("GET", `/api/fonts/google/files/${"f".repeat(32)}.woff2`);
  assert.equal(missing.status, 404);
  assert.deepEqual(body(missing), { ok: false, reason: "not-found" });
  calls.splice(0);
});

test("HEAD sin cuerpo y con content-length", async () => {
  const c = await http("HEAD", "/api/fonts/google/roboto.css");
  assert.equal(c.status, 200);
  assert.equal(c.body.length, 0);
  assert.equal(c.headers["content-length"], String(Buffer.byteLength(CSS)));
  const f = await http("HEAD", `/api/fonts/google/files/${ID}.woff2`);
  assert.equal(f.status, 200);
  assert.equal(f.body.length, 0);
  assert.equal(f.headers["content-length"], String(WOFF2.length));
  calls.splice(0);
});

test("errores: offline/error → 503, desconocida → 404, con JSON", async () => {
  const off = await http("GET", "/api/fonts/google/lobster.css");
  assert.equal(off.status, 503);
  assert.deepEqual(body(off), { ok: false, reason: "offline" });
  const err = await http("GET", "/api/fonts/google/broken.css");
  assert.equal(err.status, 503);
  assert.deepEqual(body(err), { ok: false, reason: "error" });
  const nf = await http("GET", "/api/fonts/google/no-existe.css");
  assert.equal(nf.status, 404);
  assert.deepEqual(body(nf), { ok: false, reason: "not-found" });
  calls.splice(0);
});

test("rutas raras → 404 sin llegar a la caché: .., %2e%2e, mayúsculas, ids malos", async () => {
  for (const path of [
    "/api/fonts/google/../roboto.css",
    "/api/fonts/google/%2e%2e/roboto.css",
    "/api/fonts/google/%2E%2E%2Fetc%2Fpasswd.css",
    "/api/fonts/google/Roboto.css",
    "/api/fonts/google/rob%6fto.css",
    "/api/fonts/google/roboto.css/",
    "/api/fonts/google/files/../../x.woff2",
    `/api/fonts/google/files/${ID.toUpperCase()}.woff2`,
    `/api/fonts/google/files/${ID}.ttf`,
    `/api/fonts/google/files/%2e%2e%2f${ID}.woff2`,
    "/api/fonts/",
    "/api/fonts/other/roboto.css",
  ]) {
    const r = await http("GET", path);
    assert.equal(r.status, 404, path);
  }
  assert.deepEqual(calls, []);
});

test("POST y otros métodos → 404", async () => {
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
    assert.equal((await http(method, "/api/fonts/google/roboto.css")).status, 404, method);
  }
  assert.deepEqual(calls, []);
});

test("misma política de Host/Origin: Host ajeno → 421; Origin u otro sitio → 403", async () => {
  assert.equal((await http("GET", "/api/fonts/google/roboto.css", { host: "evil.example" })).status, 421);
  assert.equal((await http("GET", "/api/fonts/google/roboto.css", { origin: "http://evil.example" })).status, 403);
  assert.equal((await http("GET", "/api/fonts/google/roboto.css", { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await http("GET", `/api/fonts/google/files/${ID}.woff2`, { "sec-fetch-site": "same-site" })).status, 403);
  assert.deepEqual(calls, []);
  assert.equal((await http("GET", "/api/fonts/google/roboto.css", { origin: `http://localhost:${port}`, "sec-fetch-site": "same-origin" })).status, 200);
  calls.splice(0);
});
