import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { decodePng } from "../../../scripts/web-capture/png.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  FIXTURE_FONT_ROUTES,
  FIXTURE_INTER_FILE,
  type FixtureServer,
  FIXTURE_SESSION,
  fixturePortProblem,
  hasFixtureSession,
  parseFixturePath,
  sessionImageKib,
  sessionImagePng,
  startFixtureServer,
} from "../../../scripts/web-capture/fixtureServer.ts";

interface Reply {
  status: number;
  type: string;
  body: string;
}

/** Petición cruda: `path` sale tal cual (sin normalizar `..` ni descodificar), como la mandaría un atacante. */
function get(server: FixtureServer, path: string, opts: { method?: string; host?: string; cookie?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: opts.host ?? `127.0.0.1:${server.port}` };
    if (opts.cookie !== undefined) headers.cookie = opts.cookie;
    const req = request(
      { host: "127.0.0.1", port: server.port, path, method: opts.method ?? "GET", headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

let dir = "";
let outside = "";
let server: FixtureServer;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-fixtures-"));
  outside = await mkdtemp(join(tmpdir(), "jav-fuera-"));
  await writeFile(join(outside, "secreto.html"), "SECRETO-FUERA");
  await writeFile(join(outside, "fuente.woff2"), "wOF2-falsa");
  await writeFile(join(dir, "index.html"), "<p>hola</p>");
  await writeFile(join(dir, "programa.exe"), "MZ");
  await writeFile(join(dir, ".oculto.html"), "oculto");
  await mkdir(join(dir, "sub"));
  await writeFile(join(dir, "sub", "a.css"), "p{}");
  await mkdir(join(dir, "carpeta.html"));
  await symlink(join(outside, "secreto.html"), join(dir, "enlace.html"));
  await symlink(outside, join(dir, "enlazada"));
  await symlink(join(outside, "fuente.woff2"), join(dir, "fuente-enlace.woff2"));
  server = await startFixtureServer({
    root: dir,
    virtual: { "fonts/propia.woff2": join(outside, "fuente.woff2"), "fonts/enlazada.woff2": join(dir, "fuente-enlace.woff2") },
  });
});

after(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

test("escucha solo en 127.0.0.1 y elige un puerto que no es de Jav", () => {
  assert.equal(server.host, "127.0.0.1");
  assert.ok(server.port > 0);
  assert.ok(![4573, 4574, 5173].includes(server.port));
  assert.equal(server.origin, `http://127.0.0.1:${server.port}`);
});

test("puertos: 0 o el bloque 4880–4889; nunca uno de Jav", () => {
  assert.equal(fixturePortProblem(0), null);
  assert.equal(fixturePortProblem(4880), null);
  assert.equal(fixturePortProblem(4889), null);
  assert.match(fixturePortProblem(4573) ?? "", /Jav/);
  assert.match(fixturePortProblem(5173) ?? "", /Jav/);
  assert.notEqual(fixturePortProblem(4890), null);
  assert.notEqual(fixturePortProblem(80), null);
  return assert.rejects(startFixtureServer({ root: dir, port: 4574 }), /Jav/);
});

test("sirve un archivo con su tipo fijo, con y sin query", async () => {
  const a = await get(server, "/index.html");
  assert.equal(a.status, 200);
  assert.equal(a.type, "text/html; charset=utf-8");
  assert.equal(a.body, "<p>hola</p>");
  const b = await get(server, "/index.html?filas=100");
  assert.equal(b.status, 200);
  assert.equal(b.body, "<p>hola</p>");
  const c = await get(server, "/sub/a.css");
  assert.equal(c.status, 200);
  assert.equal(c.type, "text/css; charset=utf-8");
  assert.equal(server.url("tabla.html", "filas=100"), `${server.origin}/tabla.html?filas=100`);
});

test("la fuente virtual sale de la ruta fijada en código, como font/woff2", async () => {
  const r = await get(server, "/fonts/propia.woff2");
  assert.equal(r.status, 200);
  assert.equal(r.type, "font/woff2");
  assert.equal(r.body, "wOF2-falsa");
  // Una ruta virtual que apunta a un enlace simbólico tampoco se sigue.
  assert.equal((await get(server, "/fonts/enlazada.woff2")).status, 403);
  // La ruta por defecto apunta a la Inter de node_modules.
  assert.ok(existsSync(FIXTURE_FONT_ROUTES["fonts/propia.woff2"]!), "falta @fontsource-variable/inter en node_modules");
});

test("las rutas por defecto sirven la Inter que empaqueta el editor, como Inter y como «Propia Fixture»", async () => {
  assert.deepEqual(Object.keys(FIXTURE_FONT_ROUTES).sort(), ["fonts/inter.woff2", "fonts/propia.woff2"]);
  assert.equal(FIXTURE_FONT_ROUTES["fonts/inter.woff2"], FIXTURE_INTER_FILE);
  assert.equal(FIXTURE_FONT_ROUTES["fonts/propia.woff2"], FIXTURE_INTER_FILE);
  assert.match(FIXTURE_INTER_FILE, /node_modules[\\/]@fontsource-variable[\\/]inter[\\/]files[\\/]inter-latin-wght-normal\.woff2$/);
  assert.ok(existsSync(FIXTURE_INTER_FILE), "falta @fontsource-variable/inter en node_modules");
  const real = await startFixtureServer();
  try {
    const head = Buffer.from(await (await fetch(`${real.origin}/fonts/inter.woff2`)).arrayBuffer());
    assert.equal(head.subarray(0, 4).toString("latin1"), "wOF2");
    const res = await fetch(`${real.origin}/fonts/inter.woff2`, { method: "HEAD" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "font/woff2");
    // La ruta virtual no abre la carpeta `fonts/`: otro archivo ahí no existe.
    assert.equal((await fetch(`${real.origin}/fonts/otra.woff2`)).status, 404);
    assert.ok(real.onlyLoopback());
  } finally {
    await real.close();
  }
});

test("rechaza .. crudo y codificado, barras codificadas, \\ y segmentos ocultos", async () => {
  for (const path of [
    "/../secreto.html",
    "/sub/../../secreto.html",
    "/%2e%2e/secreto.html",
    "/%2E%2E/secreto.html",
    "/sub%2f..%2f..%2fsecreto.html",
    "/sub%5ca.css",
    "/sub\\a.css",
    "/index.html%00.css",
    "/.oculto.html",
    "//etc/passwd",
    "/%zz.html",
  ]) {
    const r = await get(server, path);
    assert.ok(r.status === 400 || r.status === 403, `${path} → ${r.status}`);
    assert.ok(!r.body.includes("SECRETO-FUERA"), path);
  }
});

test("rechaza enlaces simbólicos (archivo y carpeta intermedia), directorios y extensiones desconocidas", async () => {
  const link = await get(server, "/enlace.html");
  assert.equal(link.status, 403);
  assert.ok(!link.body.includes("SECRETO-FUERA"));
  const viaDir = await get(server, "/enlazada/secreto.html");
  assert.equal(viaDir.status, 403);
  assert.ok(!viaDir.body.includes("SECRETO-FUERA"));
  assert.equal((await get(server, "/carpeta.html")).status, 403);
  assert.equal((await get(server, "/sub")).status, 404);
  assert.equal((await get(server, "/programa.exe")).status, 404);
  assert.equal((await get(server, "/no-existe.html")).status, 404);
  const since = server.mark();
  assert.equal((await get(server, "/favicon.ico")).status, 404);
  assert.equal(server.requests(since)[0]!.rejected, null);
});

test("solo GET/HEAD y Host de loopback en su puerto", async () => {
  assert.equal((await get(server, "/index.html", { method: "POST" })).status, 405);
  const head = await get(server, "/index.html", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.body, "");
  assert.equal((await get(server, "/index.html", { host: "evil.example" })).status, 421);
  assert.equal((await get(server, "/index.html", { host: "127.0.0.1:4573" })).status, 421);
  assert.equal((await get(server, "/index.html", { host: `localhost:${server.port}` })).status, 200);
});

test("registra cada petición con origen, query y motivo de rechazo", async () => {
  const since = server.mark();
  await get(server, "/index.html?filas=7");
  await get(server, "/../secreto.html");
  await get(server, "/enlace.html");
  const log = server.requests(since);
  assert.equal(log.length, 3);
  assert.deepEqual(
    log.map((e) => [e.method, e.url, e.path, e.query, e.status, e.rejected]),
    [
      ["GET", "/index.html?filas=7", "index.html", "filas=7", 200, null],
      ["GET", "/../secreto.html", null, "", 403, "traversal"],
      ["GET", "/enlace.html", "enlace.html", "", 403, "symlink"],
    ],
  );
  for (const e of log) {
    assert.equal(e.remoteAddress, "127.0.0.1");
    assert.equal(e.localAddress, "127.0.0.1");
    assert.equal(e.localPort, server.port);
  }
  assert.equal(log[0]!.bytes, "<p>hola</p>".length);
  assert.equal(server.onlyLoopback(since), true);
  // El registro devuelto es una copia.
  log[0]!.remoteAddress = "203.0.113.9";
  assert.equal(server.onlyLoopback(since), true);
});

test("parseFixturePath valida sin normalizar", () => {
  assert.deepEqual(parseFixturePath("/tabla.html?filas=2000#x"), { ok: true, segments: ["tabla.html"], query: "filas=2000" });
  assert.deepEqual(parseFixturePath("/fonts/propia.woff2"), { ok: true, segments: ["fonts", "propia.woff2"], query: "" });
  assert.deepEqual(parseFixturePath("/a/../b.html"), { ok: false, reason: "traversal" });
  assert.deepEqual(parseFixturePath("/%2e%2e/b.html"), { ok: false, reason: "encoding" });
  assert.deepEqual(parseFixturePath("/a%2fb.html"), { ok: false, reason: "encoding" });
  assert.deepEqual(parseFixturePath("/.env"), { ok: false, reason: "hidden" });
  assert.deepEqual(parseFixturePath("/a//b.html"), { ok: false, reason: "url" });
  assert.deepEqual(parseFixturePath("relativa.html"), { ok: false, reason: "url" });
  assert.deepEqual(parseFixturePath("/" + "a".repeat(3000)), { ok: false, reason: "url" });
});

test("cierra limpio: idempotente y sin aceptar más conexiones", async () => {
  const own = await startFixtureServer({ root: dir });
  assert.equal((await get(own, "/index.html")).status, 200);
  await Promise.all([own.close(), own.close()]);
  await own.close();
  await assert.rejects(get(own, "/index.html"), (e: NodeJS.ErrnoException) => e.code === "ECONNREFUSED");
});

test("la política del runner solo deja pasar 127.0.0.1:<puerto del fixture>, sin DNS", async () => {
  const { fixtureOnlyPolicy } = await import("../../../scripts/web-capture/runner.ts");
  const policy = fixtureOnlyPolicy(server.port);
  for (const bad of [`http://localhost:${server.port}/`, "http://127.0.0.1:4573/", "http://127.0.0.1:1/", "https://example.com/", `http://[::1]:${server.port}/`]) {
    await assert.rejects(policy.checkTarget(bad), bad);
  }
  const session = await policy.checkTarget(`${server.origin}/index.html`);
  const page = { origin: null, redirects: 0 };
  const doc = await session.decide({ url: `${server.origin}/index.html?filas=3`, method: "GET", resourceType: "Document", frame: "main" }, page);
  assert.equal(doc.allow, true);
  const loaded = { origin: server.origin, redirects: 0 };
  const font = await session.decide({ url: `${server.origin}/fonts/propia.woff2`, method: "GET", resourceType: "Font", frame: "main" }, loaded);
  assert.equal(font.allow, true);
  for (const url of ["https://fonts.gstatic.com/x.woff2", "http://127.0.0.1:4573/api/rpc", `http://localhost:${server.port}/a.png`, "http://10.0.0.1/a.png"]) {
    const d = await session.decide({ url, method: "GET", resourceType: "Image", frame: "main" }, loaded);
    assert.equal(d.allow, false, url);
  }
});

// ── Imagen con sesión (spec 066 · F2-T14) ──────────────────────────────────

/** Como `get`, pero con el cuerpo en bytes (la imagen es binaria). */
function getBytes(server: FixtureServer, path: string, cookie?: string): Promise<{ status: number; type: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: `127.0.0.1:${server.port}` };
    if (cookie !== undefined) headers.cookie = cookie;
    const req = request({ host: "127.0.0.1", port: server.port, path, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

const SESSION_COOKIE = `${FIXTURE_SESSION.cookie}=${FIXTURE_SESSION.value}`;

test("sesion/imagen.png solo se sirve con la cookie de la página; sin ella, 403 «session» registrado", async () => {
  const since = server.mark();
  const sin = await getBytes(server, `/${FIXTURE_SESSION.path}`);
  assert.equal(sin.status, 403);
  const otra = await getBytes(server, `/${FIXTURE_SESSION.path}`, `${FIXTURE_SESSION.cookie}=otra`);
  assert.equal(otra.status, 403);
  const con = await getBytes(server, `/${FIXTURE_SESSION.path}`, `otra=1; ${SESSION_COOKIE}; mas=2`);
  assert.equal(con.status, 200);
  assert.equal(con.type, "image/png");
  const img = decodePng(new Uint8Array(con.body));
  assert.equal(img.width, 300);
  assert.equal(img.height, 300);
  const log = server.requests(since);
  assert.deepEqual(log.map((e) => [e.status, e.rejected]), [[403, "session"], [403, "session"], [200, null]]);
  // El valor de la cookie nunca entra al registro (solo método, ruta, query y estado).
  assert.equal(JSON.stringify(log).includes(FIXTURE_SESSION.value), false);
});

test("sesion/imagen.png?kib=N rellena hasta ~N KiB con un bloque auxiliar y sigue siendo un PNG válido", async () => {
  const r = await getBytes(server, `/${FIXTURE_SESSION.path}?kib=512`, SESSION_COOKIE);
  assert.equal(r.status, 200);
  assert.equal(r.body.length, 512 * 1024);
  assert.equal(decodePng(new Uint8Array(r.body)).width, 300);
  const big = sessionImagePng(FIXTURE_SESSION.maxKib);
  assert.equal(big.length, 8 * 1024 * 1024);
  assert.equal(decodePng(new Uint8Array(big)).height, 300);
});

test("hasFixtureSession y sessionImageKib son estrictos", () => {
  assert.equal(hasFixtureSession(undefined), false);
  assert.equal(hasFixtureSession(""), false);
  assert.equal(hasFixtureSession(`x${SESSION_COOKIE}`), false);
  assert.equal(hasFixtureSession(`${SESSION_COOKIE}x`), false);
  assert.equal(hasFixtureSession([`a=1`, SESSION_COOKIE]), true);
  assert.equal(sessionImageKib(""), null);
  assert.equal(sessionImageKib("kib=0"), null);
  assert.equal(sessionImageKib("kib=8193"), null);
  assert.equal(sessionImageKib("kib=-1"), null);
  assert.equal(sessionImageKib("kib=12x"), null);
  assert.equal(sessionImageKib("a=1&kib=64"), 64);
  assert.equal(sessionImageKib("kib=8192"), 8192);
});
