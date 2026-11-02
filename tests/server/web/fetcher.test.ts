import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { brotliCompressSync, gzipSync } from "node:zlib";
import {
  FETCH_LIMITS,
  type FetchResult,
  type FetchTimers,
  type FetchedResponse,
  createFetchBudget,
  createFetcher,
  pinnedLookup,
} from "../../../src/server/web/fetcher.ts";
import { type NetRequest, type NetSession, type PageState, createNetPolicy } from "../../../src/server/web/netPolicy.ts";

const MB = 1024 * 1024;

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

let server: Server;
let port = 0;
const seen: Seen[] = [];
// Se calculan una vez: comprimir 100 MB cuesta.
const GZIP_BOMB = gzipSync(Buffer.alloc(100 * MB));
const BR_BOMB = brotliCompressSync(Buffer.alloc(100 * MB));
const GZIP_7MB = gzipSync(Buffer.alloc(7 * MB));
const held: (() => void)[] = [];

function route(path: string, res: ServerResponse): void {
  if (path === "/hola") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": "sesion=secreto; HttpOnly",
      "Strict-Transport-Security": "max-age=31536000",
      "Alt-Svc": 'h3=":443"',
      Link: "</x.css>; rel=preload",
      Refresh: "0; url=http://127.0.0.1:4573/",
      "Content-Security-Policy": "script-src 'none'",
      "Access-Control-Allow-Origin": "*",
      "X-Propia": "no",
    });
    return void res.end("<h1>hola</h1>");
  }
  if (path === "/redir") return void (res.writeHead(302, { Location: "/destino?x=1" }), res.end());
  if (path === "/redir-js") return void (res.writeHead(302, { Location: "javascript:alert(1)" }), res.end());
  if (path === "/8mb") return void (res.writeHead(200, { "Content-Type": "image/png" }), res.end(Buffer.alloc(8 * MB)));
  if (path === "/8mb1") {
    // Sin Content-Length (troceado): el tope tiene que saltar al contar, no por la cabecera.
    res.writeHead(200, { "Content-Type": "image/png" });
    res.write(Buffer.alloc(4 * MB));
    return void res.end(Buffer.alloc(4 * MB + 1));
  }
  if (path === "/5mb1") return void (res.writeHead(200, { "Content-Type": "text/html" }), res.end(Buffer.alloc(5 * MB + 1)));
  if (path === "/bomba-gzip") return void (res.writeHead(200, { "Content-Type": "text/css", "Content-Encoding": "gzip" }), res.end(GZIP_BOMB));
  if (path === "/bomba-br") return void (res.writeHead(200, { "Content-Type": "text/css", "Content-Encoding": "br" }), res.end(BR_BOMB));
  if (path === "/7mb-gzip") return void (res.writeHead(200, { "Content-Type": "image/png", "Content-Encoding": "gzip" }), res.end(GZIP_7MB));
  if (path === "/gzip") return void (res.writeHead(200, { "Content-Type": "text/css", "Content-Encoding": "gzip" }), res.end(gzipSync("body{color:red}")));
  if (path === "/raro") return void (res.writeHead(200, { "Content-Encoding": "zstd-inventado" }), res.end("x"));
  if (path === "/retenida") {
    // 6 MB y se queda abierta hasta que la prueba la suelta: varias a la vez están en memoria juntas.
    res.writeHead(200, { "Content-Type": "image/png" });
    res.write(Buffer.alloc(6 * MB));
    held.push(() => res.end(Buffer.alloc(1)));
    return;
  }
  if (path === "/mudo") return; // nunca responde
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("no");
}

before(async () => {
  server = createServer((req, res) => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers });
    route(new URL(req.url ?? "/", "http://x").pathname, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** `web.test` no existe en el DNS real: si la conexión no usara la IP fijada, fallaría. */
async function session(answers: string[][] = [["127.0.0.1"]]): Promise<NetSession> {
  let n = 0;
  const p = createNetPolicy({
    javPorts: () => [],
    selfAddresses: () => [],
    allowPrivate: false,
    resolve: async (host) => {
      assert.equal(host, "web.test");
      const list = answers[Math.min(n++, answers.length - 1)]!;
      return list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    },
  });
  return p.checkTarget(`http://web.test:${port}/`);
}

const page = (): PageState => ({ origin: `http://web.test:${port}`, redirects: 0 });
const loading: PageState = { origin: null, redirects: 0 };
const req = (path: string, resourceType = "Image", method = "GET"): NetRequest => ({ url: `http://web.test:${port}${path}`, method, resourceType, frame: "main" });

function ok(result: FetchResult): FetchedResponse {
  assert.ok(!("blocked" in result), `bloqueada: ${"blocked" in result ? result.blocked : ""}`);
  return result;
}

const lastSeen = (path: string) => [...seen].reverse().find((s) => s.url === path)!;

test("S6: cabeceras salientes construidas, sin cookie/authorization/referer/origin", async () => {
  const f = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA-Jav\r\nCookie: x=1" });
  const res = ok(await f.load(req("/hola", "Document"), loading));
  assert.equal(res.status, 200);
  assert.equal(res.kind, "document");
  const h = lastSeen("/hola").headers;
  for (const name of ["cookie", "authorization", "referer", "origin", "proxy-authorization"]) assert.equal(h[name], undefined, name);
  assert.equal(h["user-agent"], "UA-Jav Cookie: x=1"); // una sola línea: no inyecta cabeceras
  assert.equal(h["accept-language"], "es-ES,es;q=0.9,en;q=0.8");
  assert.equal(h["accept-encoding"], "gzip, deflate, br");
  assert.match(String(h.accept), /^text\/html/);
  assert.equal(h.host, `web.test:${port}`);
});

test("S6: hacia Chrome solo la lista blanca (sin set-cookie, hsts, alt-svc, link ni refresh)", async () => {
  const f = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA" });
  const res = ok(await f.load(req("/hola", "Document"), loading));
  assert.deepEqual(
    res.headers.map((x) => x.name).sort(),
    ["access-control-allow-origin", "content-security-policy", "content-type"],
  );
  assert.equal(res.contentType, "text/html");
  assert.equal(new TextDecoder().decode(res.body), "<h1>hola</h1>");
});

test("S6: métodos distintos de GET/HEAD no salen del servidor", async () => {
  const f = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA" });
  const before = seen.length;
  assert.deepEqual(await f.load(req("/hola", "Fetch", "POST"), page()), { blocked: "method" });
  assert.deepEqual(await f.load(req("/hola", "WebSocket"), page()), { blocked: "type" });
  assert.equal(seen.length, before);
  const head = ok(await f.load(req("/hola", "Fetch", "HEAD"), page()));
  assert.equal(head.body.byteLength, 0);
  assert.equal(lastSeen("/hola").method, "HEAD");
});

test("3xx se devuelve tal cual, con location absoluta; una location no http(s) se quita", async () => {
  const f = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA" });
  const res = ok(await f.load(req("/redir", "Document"), loading));
  assert.equal(res.status, 302);
  assert.deepEqual(res.headers, [{ name: "location", value: `http://web.test:${port}/destino?x=1` }]);
  assert.equal(seen.some((s) => s.url.startsWith("/destino")), false, "no sigue la redirección");
  const js = ok(await f.load(req("/redir-js", "Document"), loading));
  assert.deepEqual(js.headers, []);
});

test("S7: 8 MB por respuesta (troceada) y 5 MB el documento principal", async () => {
  const f = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA" });
  assert.equal(ok(await f.load(req("/8mb"), page())).body.byteLength, 8 * MB);
  assert.deepEqual(await f.load(req("/8mb1"), page()), { blocked: "tooBig" });
  assert.deepEqual(await f.load(req("/5mb1", "Document"), loading), { blocked: "tooBig" });
});

test("S7: bomba gzip y brotli: se corta en 8 MB descomprimidos sin inflarla entera", async () => {
  const f = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA" });
  assert.ok(GZIP_BOMB.byteLength < 200 * 1024);
  const t0 = Date.now();
  assert.deepEqual(await f.load(req("/bomba-gzip", "Stylesheet"), page()), { blocked: "tooBig" });
  assert.deepEqual(await f.load(req("/bomba-br", "Stylesheet"), page()), { blocked: "tooBig" });
  assert.ok(Date.now() - t0 < 5000);
  const css = ok(await f.load(req("/gzip", "Stylesheet"), page()));
  assert.equal(new TextDecoder().decode(css.body), "body{color:red}");
  assert.deepEqual(await f.load(req("/raro", "Stylesheet"), page()), { blocked: "encoding" });
});

test("S7: 40 MB en total por importación (descomprimidos)", async () => {
  const budget = createFetchBudget();
  assert.equal(budget.limit, FETCH_LIMITS.maxTotal);
  const f = createFetcher({ policy: await session(), budget, userAgent: "UA" });
  for (let i = 0; i < 5; i += 1) ok(await f.load(req("/7mb-gzip"), page()));
  assert.equal(budget.used, 35 * MB);
  assert.deepEqual(await f.load(req("/7mb-gzip"), page()), { blocked: "budget" });
  assert.equal(budget.used, 35 * MB);
});

test("S7: el tope total se reserva mientras llegan los bytes (descargas en paralelo)", async () => {
  let used = 0;
  let peak = 0;
  const budget = {
    limit: FETCH_LIMITS.maxTotal,
    get used() { return used; },
    set used(v: number) { used = v; peak = Math.max(peak, v); },
  };
  const f = createFetcher({ policy: await session(), budget, userAgent: "UA" });
  held.length = 0;
  // 8 × 6 MB = 48 MB > 40 MB, todas abiertas a la vez.
  const results: (FetchResult | null)[] = Array(8).fill(null);
  const all = Array.from({ length: 8 }, (_, i) => f.load(req(`/retenida?n=${i}`), page()).then((r) => (results[i] = r)));
  const deadline = Date.now() + 10_000;
  const blocked = () => results.filter((r) => r && "blocked" in r).length;
  while ((blocked() < 2 || used !== 36 * MB) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  assert.equal(blocked(), 2, "las que no caben se cortan sin esperar al final");
  for (const r of results) if (r && "blocked" in r) assert.equal(r.blocked, "budget");
  assert.equal(used, 36 * MB, "lo reservado por las cortadas se devuelve");
  assert.ok(peak <= budget.limit, `pico ${peak} > ${budget.limit}`);
  for (const release of held.splice(0)) release();
  await Promise.all(all);
  const good = results.filter((r): r is FetchedResponse => !!r && !("blocked" in r));
  assert.equal(good.length, 6);
  assert.equal(used, good.reduce((n, r) => n + r.body.byteLength, 0));
  assert.ok(peak <= budget.limit);
});

/** Reloj falso: guarda los temporizadores y deja dispararlos a mano. */
function fakeTimers() {
  const pending: { fn: () => void; ms: number; cleared: boolean }[] = [];
  let notify: (() => void) | null = null;
  const timers: FetchTimers = {
    setTimeout(fn, ms) {
      const t = { fn, ms, cleared: false };
      pending.push(t);
      notify?.();
      return t;
    },
    clearTimeout(h) {
      if (h) (h as { cleared: boolean }).cleared = true;
    },
  };
  const fire = async (ms: number) => {
    while (!pending.some((t) => t.ms === ms)) await new Promise<void>((r) => (notify = r));
    for (const t of pending) if (t.ms === ms && !t.cleared) t.fn();
  };
  return { timers, fire, pending };
}

test("S7: un servidor que no responde se corta a los 5 s hasta cabeceras (reloj falso)", async () => {
  const clock = fakeTimers();
  const f = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA", timers: clock.timers });
  const pending = f.load(req("/mudo"), page());
  assert.deepEqual(clock.pending.map((t) => t.ms), []);
  // Espera a que la petición llegue al servidor antes de pasar el tiempo.
  while (!seen.some((s) => s.url === "/mudo")) await new Promise((r) => setTimeout(r, 5));
  await clock.fire(5000);
  assert.deepEqual(await pending, { blocked: "timeout" });
  assert.deepEqual(clock.pending.map((t) => t.ms).sort(), [10_000, 5000].sort());
  assert.ok(clock.pending.every((t) => t.cleared || t.ms === 5000));
});

test("S7: el tope total de 10 s también corta (reloj falso)", async () => {
  const clock = fakeTimers();
  const f = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA", timers: clock.timers, limits: { totalMs: 10_000 } });
  const pending = f.load(req("/mudo"), page());
  await clock.fire(10_000);
  assert.deepEqual(await pending, { blocked: "timeout" });
});

test("S4: la conexión va a la IP fijada aunque el nombre resuelva otra cosa después", async () => {
  // 1.ª respuesta: el servidor de prueba; después, una IP de la red privada (que la política rechazaría).
  const s = await session([["127.0.0.1"], ["10.0.0.9"], ["169.254.169.254"]]);
  const f = createFetcher({ policy: s, budget: createFetchBudget(), userAgent: "UA" });
  const before = seen.filter((x) => x.url === "/hola").length;
  for (let i = 0; i < 3; i += 1) assert.equal(ok(await f.load(req("/hola", "Stylesheet"), page())).status, 200);
  assert.equal(seen.filter((x) => x.url === "/hola").length, before + 3);
});

test("pinnedLookup solo devuelve IPs fijadas que pasan la comprobación", async () => {
  const lookup = pinnedLookup(
    [
      { address: "127.0.0.1", family: 4 },
      { address: "::1", family: 6 },
    ],
    (ip) => ip !== "::1",
  );
  const call = (options: object) =>
    new Promise<unknown>((resolve) => (lookup as (h: string, o: object, cb: (...a: unknown[]) => void) => void)("lo-que-sea.com", options, (...args) => resolve(args)));
  assert.deepEqual(await call({ all: true }), [null, [{ address: "127.0.0.1", family: 4 }]]);
  assert.deepEqual(await call({}), [null, "127.0.0.1", 4]);
  const [err] = (await call({ family: 6 })) as [NodeJS.ErrnoException];
  assert.equal(err.code, "ENOTFOUND");
});

test("errores de red: puerto cerrado → refused; abortar → aborted", async () => {
  const closed = createServer();
  await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
  const closedPort = (closed.address() as AddressInfo).port;
  await new Promise<void>((r) => closed.close(() => r()));
  const p = createNetPolicy({ javPorts: () => [], selfAddresses: () => [], allowPrivate: false });
  const s = await p.checkTarget(`http://127.0.0.1:${closedPort}/`);
  const f = createFetcher({ policy: s, budget: createFetchBudget(), userAgent: "UA" });
  assert.deepEqual(await f.load({ url: `http://127.0.0.1:${closedPort}/`, method: "GET", resourceType: "Document", frame: "main" }, loading), { blocked: "refused" });

  const ctrl = new AbortController();
  const g = createFetcher({ policy: await session(), budget: createFetchBudget(), userAgent: "UA", signal: ctrl.signal });
  const pending = g.load(req("/mudo"), page());
  setTimeout(() => ctrl.abort(), 20);
  assert.deepEqual(await pending, { blocked: "aborted" });
  assert.deepEqual(await g.load(req("/hola"), page()), { blocked: "aborted" });
});
