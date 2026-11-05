import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** PNG mínimo (firma + IHDR + IEND). */
function png(w: number, h: number): Buffer {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...ascii("IHDR"), ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0];
  const tail = [...be32(0), ...ascii("IEND"), 0xae, 0x42, 0x60, 0x82];
  return Buffer.from([...head, ...tail]);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

let port = 0;
let docs = "";
let child: ChildProcess | null = null;

/** Petición cruda: la ruta se envía tal cual (sin normalizar `..` ni `%2e%2e`, como haría fetch). */
function http(method: string, path: string, headers: Record<string, string> = {}, body?: Buffer): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.setTimeout(10_000, () => req.destroy(new Error(`sin respuesta: ${method} ${path}`)));
    req.end(body);
  });
}

const json = (r: Reply): Record<string, unknown> => JSON.parse(r.body.toString("utf8")) as Record<string, unknown>;

before(async () => {
  port = await freePort();
  docs = mkdtempSync(join(tmpdir(), "jav-attachments-http-"));
  const env: NodeJS.ProcessEnv = { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: docs, JAV_PRIVATE_DIR: join(docs, ".private") };
  delete env.JAV_DEV;
  // Un solo proceso (sin el envoltorio de tsx) para poder matarlo sin dejar huérfanos.
  child = spawn(process.execPath, ["--import", "tsx", join(ROOT, "src/server/main.ts")], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout?.on("data", (c: Buffer) => { log += c.toString(); });
  child.stderr?.on("data", (c: Buffer) => { log += c.toString(); });
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      const r = await http("GET", "/api/health");
      if (r.status === 200) break;
    } catch {
      // Aún no escucha.
    }
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`el servidor no arrancó:\n${log}`);
    await new Promise((r) => setTimeout(r, 100));
  }
});

after(() => {
  child?.kill("SIGKILL");
  rmSync(docs, { recursive: true, force: true });
});

const ORIGIN = () => `http://localhost:${port}`;
const upload = (headers: Record<string, string>, body: Buffer, query = "?name=boceto.png&source=upload") =>
  http("POST", `/api/attachments${query}`, { "content-type": "image/png", ...headers }, body);

test("POST /api/attachments: sin Origin, con Origin ajeno o sin x-jav-client → 403", async () => {
  const body = png(10, 10);
  assert.equal((await upload({ "x-jav-client": "editor" }, body)).status, 403);
  assert.equal((await upload({ "x-jav-client": "editor", origin: "http://evil.example" }, body)).status, 403);
  assert.equal((await upload({ "x-jav-client": "editor", origin: "http://localhost:1" }, body)).status, 403);
  assert.equal((await upload({ origin: ORIGIN() }, body)).status, 403);
});

test("POST /api/attachments: content-type que no es imagen → 415; contenido que no es imagen → 400", async () => {
  const headers = { "x-jav-client": "editor", origin: ORIGIN() };
  assert.equal((await upload({ ...headers, "content-type": "text/plain" }, png(10, 10))).status, 415);
  const svg = await upload({ ...headers, "content-type": "image/png" }, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
  assert.equal(svg.status, 400);
  assert.equal(json(svg).ok, false);
});

test("POST /api/attachments: más de 5 MB → 413", async () => {
  const r = await upload({ "x-jav-client": "editor", origin: ORIGIN() }, Buffer.alloc(5 * 1024 * 1024 + 1));
  // Hasta 16 MB el servidor descarta el resto y contesta 413 (más allá corta la conexión).
  assert.equal(r.status, 413);
  assert.equal(json(r).error, "la imagen pesa más de 5 MB");
});

test("POST /api/attachments: source de la lista blanca (selection) se respeta; otro valor cuenta como upload", async () => {
  const headers = { "x-jav-client": "editor", origin: ORIGIN() };
  const sel = json(await upload(headers, png(20, 20), "?name=seleccion-hero.png&source=selection"));
  assert.equal((sel.attachment as Record<string, unknown>).source, "selection");
  for (const bad of ["admin", "Selection", "selection%00", "__proto__"]) {
    const r = json(await upload(headers, png(20, 20), `?name=x.png&source=${bad}`));
    assert.equal((r.attachment as Record<string, unknown>).source, "upload", bad);
  }
});

test("POST con Origin bueno → 200 con metadatos; GET válido con nosniff, CORP y tipo real", async () => {
  const bytes = png(1280, 720);
  const r = await upload({ "x-jav-client": "editor", origin: ORIGIN() }, bytes, "?name=../../captura%20login.png&source=capture");
  assert.equal(r.status, 200);
  const body = json(r);
  assert.equal(body.ok, true);
  const a = body.attachment as Record<string, unknown>;
  assert.match(String(a.id), /^[a-f0-9]{32}$/);
  assert.deepEqual(
    { type: a.type, width: a.width, height: a.height, bytes: a.bytes, source: a.source },
    { type: "png", width: 1280, height: 720, bytes: bytes.length, source: "capture" },
  );
  assert.ok(!String(a.name).includes("/"), `nombre limpio: ${String(a.name)}`);
  assert.equal("path" in a, false, "no expone la ruta en disco");

  const g = await http("GET", `/api/attachments/${String(a.id)}.png`);
  assert.equal(g.status, 200);
  assert.equal(g.headers["content-type"], "image/png");
  assert.equal(g.headers["x-content-type-options"], "nosniff");
  assert.equal(g.headers["cross-origin-resource-policy"], "same-origin");
  assert.match(String(g.headers["cache-control"]), /immutable/);
  assert.match(String(g.headers["content-security-policy"]), /default-src 'none'/);
  assert.deepEqual(g.body, bytes);

  // Extensión que no es la del tipo real, mayúsculas o longitudes incorrectas → 404.
  const id = String(a.id);
  for (const path of [
    `/api/attachments/${id}.gif`,
    `/api/attachments/${id}.svg`,
    `/api/attachments/${id.toUpperCase()}.png`,
    `/api/attachments/${id.slice(1)}.png`,
    `/api/attachments/${id}0.png`,
    `/api/attachments/${id}.png/`,
    `/api/attachments/${id}`,
  ]) {
    assert.equal((await http("GET", path)).status, 404, path);
  }
});

test("GET /api/attachments: recorridos y ids mal formados → 404", async () => {
  for (const path of [
    "/api/attachments/../../package.json",
    "/api/attachments/..%2f..%2fpackage.json",
    "/api/attachments/%2e%2e/%2e%2e/package.json",
    "/api/attachments/%2E%2E%2Fdocuments%2F.jav-state.json",
    "/api/attachments/0123456789abcdef0123456789abcdef.svg",
    "/api/attachments/0123456789abcdef0123456789abcdef.png",
    "/api/attachments/not-an-id.png",
    "/api/attachments/",
    "/api/attachments",
  ]) {
    const r = await http("GET", path);
    assert.equal(r.status, 404, path);
  }
});

test("Host ajeno → 421 también en adjuntos (DNS rebinding)", async () => {
  const r = await http("GET", "/api/attachments/0123456789abcdef0123456789abcdef.png", { host: "evil.example" });
  assert.equal(r.status, 421);
});
