// S4 (destinos fijos) y S5 (respuestas hostiles) del cliente de red de assets. Solo servidores falsos en 127.0.0.1;
// los nombres «de la nube» se resuelven con un DNS inyectado y nunca se conecta a ellos.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { AssetError, type AssetErrorCode } from "../../../src/core/assets/assets.ts";
import { type AssetRequest, createAssetHttp } from "../../../src/server/assets/http.ts";
import type { ResolveFn } from "../../../src/server/web/netPolicy.ts";
import { type FakeProviders, startFakeProviders } from "./fakeProviders.ts";

let fake: FakeProviders;
before(async () => {
  fake = await startFakeProviders();
});
after(() => fake.close());
beforeEach(() => fake.reset());

const resolved: string[] = [];
const dns: Record<string, string[]> = {
  "fake.test": ["127.0.0.1"],
  "api.openai.com": ["127.0.0.1"], // DNS envenenado
  "mixed.test": ["93.184.216.34", "127.0.0.1"],
  "meta.test": ["169.254.169.254"],
  "public.test": ["93.184.216.34"],
};
const resolve: ResolveFn = async (host) => {
  resolved.push(host);
  const list = dns[host];
  if (!list) throw new Error("ENOTFOUND");
  return list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
};

const http = createAssetHttp({ javPorts: () => [9999], resolve, selfAddresses: () => ["203.0.113.77", "8.8.4.4"] });

function req(path: string, over: Partial<AssetRequest> = {}): AssetRequest {
  return {
    url: new URL(path, fake.origin),
    method: "GET",
    headers: {},
    destination: "loopback",
    maxBytes: 1024 * 1024,
    timeoutMs: 5000,
    ...over,
  };
}

async function rejectsWith(p: Promise<unknown>, code: AssetErrorCode): Promise<AssetError> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof AssetError, `esperaba AssetError, llegó ${String(e)}`);
    assert.equal(e.code, code, `código ${e.code} ≠ ${code}`);
    return e;
  }
  assert.fail(`esperaba AssetError(${code})`);
}

test("feliz: GET a loopback con cabeceras construidas", async () => {
  const res = await http.request(req("/sdapi/v1/progress", { headers: { "x-extra": "1" } }));
  assert.equal(res.status, 200);
  assert.equal(res.contentType, "application/json");
  assert.deepEqual(JSON.parse(Buffer.from(res.body).toString()), { progress: 0.4, eta_relative: 1 });
  const h = fake.hits[0]!.headers;
  assert.equal(h["user-agent"], "JavDesign/1");
  assert.equal(h["accept-encoding"], "identity");
  assert.equal(h["x-extra"], "1");
  assert.equal(h.cookie, undefined);
  assert.equal(h.referer, undefined);
});

test("POST con cuerpo JSON y content-length", async () => {
  const res = await http.request(req("/sdapi/v1/interrupt", { method: "POST", body: '{"a":"ñ"}', headers: { "content-type": "application/json" } }));
  assert.equal(res.status, 200);
  assert.equal(fake.hits[0]!.body, '{"a":"ñ"}');
  assert.equal(fake.hits[0]!.headers["content-length"], String(Buffer.byteLength('{"a":"ñ"}')));
});

test("un nombre se resuelve una vez y la conexión va a la IP fijada", async () => {
  resolved.length = 0;
  const url = new URL(`http://fake.test:${fake.port}/sdapi/v1/progress`);
  const res = await http.request(req("/", { url }));
  assert.equal(res.status, 200);
  assert.deepEqual(resolved, ["fake.test"]);
});

test("S4: ninguna redirección se sigue (169.254.169.254 y 127.0.0.1:4573)", async () => {
  for (const mode of ["redirectMeta", "redirectJav"] as const) {
    fake.reset();
    fake.modes = { progress: mode };
    await rejectsWith(http.request(req("/sdapi/v1/progress")), "provider");
    assert.equal(fake.hits.length, 1);
  }
});

test("S4: DNS envenenado de api.openai.com → 127.0.0.1 con destino público se bloquea sin conectar", async () => {
  const url = new URL(`https://api.openai.com:${fake.port}/v1/images/generations`);
  await rejectsWith(http.request(req("/", { url, destination: "public", method: "POST", body: "{}" })), "network");
  assert.equal(fake.hits.length, 0);
});

test("S4: un nombre con clases mezcladas o link-local se bloquea entero", async () => {
  for (const host of ["mixed.test", "meta.test"]) {
    await rejectsWith(http.request(req("/", { url: new URL(`https://${host}/`), destination: "public" })), "network");
  }
  await rejectsWith(http.request(req("/", { url: new URL(`http://mixed.test:${fake.port}/`), destination: "loopback" })), "network");
  assert.equal(fake.hits.length, 0);
});

test("S4: destino loopback solo a loopback (privada, link-local, 0.0.0.0, pública rechazadas)", async () => {
  for (const host of ["192.168.1.2", "10.0.0.1", "169.254.169.254", "0.0.0.0", "93.184.216.34", "[fe80::1]", "public.test"]) {
    await rejectsWith(http.request(req("/", { url: new URL(`http://${host}:${fake.port}/`) })), "network");
  }
  assert.equal(fake.hits.length, 0);
});

test("S4: IPs propias cuentan como loopback (nunca como nube)", async () => {
  await rejectsWith(http.request(req("/", { url: new URL("https://203.0.113.77/"), destination: "public" })), "network");
  await rejectsWith(http.request(req("/", { url: new URL("https://8.8.4.4/"), destination: "public" })), "network");
});

test("S4: puertos de Jav prohibidos en loopback y la nube solo por https", async () => {
  for (const port of [4573, 4574, 5173, 9999]) {
    await rejectsWith(http.request(req("/", { url: new URL(`http://127.0.0.1:${port}/`) })), "network");
  }
  await rejectsWith(http.request(req("/", { url: new URL("http://public.test/"), destination: "public" })), "network");
  await rejectsWith(http.request(req("/", { url: new URL("https://public.test:25/"), destination: "public" })), "network");
  await rejectsWith(http.request(req("/", { url: new URL(`http://user:pw@127.0.0.1:${fake.port}/`) })), "network");
  await rejectsWith(http.request(req("/", { url: new URL("ftp://127.0.0.1/") })), "network");
});

test("S4: el adaptador no puede pisar cabeceras reservadas ni inyectar saltos", async () => {
  const cases: Record<string, string>[] = [{ cookie: "a=1" }, { Host: "evil" }, { "accept-encoding": "gzip" }, { referer: "x" }, { "x-a": "1\r\nX-B: 2" }, { "bad name": "1" }];
  for (const headers of cases) {
    await rejectsWith(http.request(req("/sdapi/v1/progress", { headers })), "provider");
  }
  assert.equal(fake.hits.length, 0);
});

test("S5: cuerpo infinito → tooBig", async () => {
  fake.modes = { image: "infinite" };
  await rejectsWith(http.request(req("/photo-x", { maxBytes: 256 * 1024 })), "tooBig");
});

test("S5: content-length mayor que el tope → tooBig sin leer", async () => {
  fake.modes = { image: "bigLength" };
  await rejectsWith(http.request(req("/photo-x", { maxBytes: 1024 })), "tooBig");
});

test("S5: content-length falso (cuerpo más corto) → network", async () => {
  fake.modes = { progress: "shortBody" };
  await rejectsWith(http.request(req("/sdapi/v1/progress")), "network");
});

test("S5: content-encoding gzip se rechaza (sin descompresión)", async () => {
  fake.modes = { progress: "gzip" };
  await rejectsWith(http.request(req("/sdapi/v1/progress")), "provider");
});

test("S5: goteo de 1 byte/s corta por el tiempo total", async () => {
  fake.modes = { progress: "drip" };
  const t0 = Date.now();
  await rejectsWith(http.request(req("/sdapi/v1/progress", { timeoutMs: 400 })), "timeout");
  assert.ok(Date.now() - t0 < 2000);
});

test("S5: sin cabeceras corta por el reloj de cabeceras", async () => {
  const quick = createAssetHttp({ javPorts: () => [], headersMs: 150 });
  fake.modes = { progress: "silent" };
  const t0 = Date.now();
  await rejectsWith(quick.request(req("/sdapi/v1/progress", { timeoutMs: 60_000 })), "timeout");
  assert.ok(Date.now() - t0 < 2000);
});

test("una generación espera sus cabeceras hasta su propio tope, no el general", async () => {
  // Las generaciones (txt2img, images/generations) no envían cabeceras hasta terminar.
  const quick = createAssetHttp({ javPorts: () => [], headersMs: 150 });
  fake.modes = { progress: "silent" };
  const t0 = Date.now();
  await rejectsWith(quick.request(req("/sdapi/v1/progress", { timeoutMs: 700, headersMs: 700 })), "timeout");
  assert.ok(Date.now() - t0 >= 600, "no debe cortar a los 150 ms del reloj general de cabeceras");
});

test("S5: JSON de 50 MB troceado se corta en el tope", async () => {
  fake.modes = { txt2img: "hugeJson" };
  await rejectsWith(http.request(req("/sdapi/v1/txt2img", { method: "POST", body: "{}", maxBytes: 2 * 1024 * 1024 })), "tooBig");
});

test("cancelar: signal ya abortado y a mitad → canceled", async () => {
  const pre = new AbortController();
  pre.abort();
  await rejectsWith(http.request(req("/sdapi/v1/progress", { signal: pre.signal })), "canceled");
  assert.equal(fake.hits.length, 0);
  fake.modes = { progress: "silent" };
  const ac = new AbortController();
  const p = http.request(req("/sdapi/v1/progress", { signal: ac.signal }));
  setTimeout(() => ac.abort(), 50);
  await rejectsWith(p, "canceled");
});

test("nada escucha: conexión rechazada → network", async () => {
  const dead = new URL("http://127.0.0.1:1/");
  // Puerto 1 está en BAD_PORTS: también es network, pero por la política. Uno libre de verdad:
  await rejectsWith(http.request(req("/", { url: dead })), "network");
  const { createServer } = await import("node:net");
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  await rejectsWith(http.request(req("/", { url: new URL(`http://127.0.0.1:${port}/`) })), "network");
});
