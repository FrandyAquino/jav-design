import assert from "node:assert/strict";
import { test } from "node:test";
import { WebUrlError, type WebUrlProblem } from "../../../src/core/web/urlPolicy.ts";
import {
  type NetPolicyOptions,
  type NetRequest,
  type NetSession,
  type PageState,
  type ResolvedAddress,
  createNetPolicy,
} from "../../../src/server/web/netPolicy.ts";
import { WebImportError } from "../../../src/server/web/types.ts";

/** Resolvedor falso: cada nombre da una lista de respuestas sucesivas (la última se repite) y cuenta llamadas. */
function fakeResolver(table: Record<string, string[][]>) {
  const calls: string[] = [];
  const seen = new Map<string, number>();
  const resolve = async (host: string): Promise<ResolvedAddress[]> => {
    calls.push(host);
    const answers = table[host];
    if (!answers) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    const n = seen.get(host) ?? 0;
    seen.set(host, n + 1);
    const list = answers[Math.min(n, answers.length - 1)]!;
    return list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
  return { resolve, calls };
}

const PUBLIC = "93.184.216.34";
const TABLE: Record<string, string[][]> = {
  "ejemplo.com": [[PUBLIC]],
  "cdn.ejemplo.net": [["151.101.1.1", "2a04:4e42::1"]],
  "dev.test": [["127.0.0.1"]],
  "mixto.com": [[PUBLIC, "10.0.0.5"]],
  "mixto-lo.com": [[PUBLIC, "127.0.0.1"]],
  "lan.test": [["192.168.1.20"]],
  "meta.test": [["169.254.169.254"]],
  "rebind.com": [[PUBLIC], ["127.0.0.1"]],
  "mapeada.test": [["::ffff:127.0.0.1"]],
  "mi-mac.local": [["192.168.1.50"]],
  "publica-propia.test": [["203.0.114.7"]],
};

function policy(extra: Partial<NetPolicyOptions> = {}) {
  const fake = fakeResolver(TABLE);
  const p = createNetPolicy({
    javPorts: () => [4871, 9999],
    selfAddresses: () => ["127.0.0.1", "::1", "192.168.1.50", "203.0.114.7", "fe80::1%en0"],
    allowPrivate: false,
    resolve: fake.resolve,
    ...extra,
  });
  return { p, calls: fake.calls };
}

async function targetProblem(raw: string, extra: Partial<NetPolicyOptions> = {}): Promise<WebUrlProblem | "dns" | null> {
  try {
    await policy(extra).p.checkTarget(raw);
    return null;
  } catch (err) {
    if (err instanceof WebImportError) return err.code === "dns" ? "dns" : (assert.fail(String(err)) as never);
    assert.ok(err instanceof WebUrlError, String(err));
    return err.problem;
  }
}

const doc = (url: string): NetRequest => ({ url, method: "GET", resourceType: "Document", frame: "main" });
const sub = (url: string, resourceType: string, method = "GET"): NetRequest => ({ url, method, resourceType, frame: "main" });
const loading: PageState = { origin: null, redirects: 0 };

async function reason(session: NetSession, req: NetRequest, page: PageState): Promise<string> {
  const d = await session.decide(req, page);
  return d.allow ? "ok" : d.reason;
}

test("S2: un nombre que resuelve a 127.0.0.1 con puerto de Jav se rechaza; con otro puerto, se permite", async () => {
  assert.equal(await targetProblem("http://dev.test:4573/"), "javPort");
  assert.equal(await targetProblem("http://dev.test:4871/"), "javPort"); // puerto real del servidor
  assert.equal(await targetProblem("http://dev.test:9999/"), "javPort"); // JAV_PORT / JAV_DEV_PORT
  assert.equal(await targetProblem("http://mapeada.test:5173/"), "javPort");
  assert.equal(await targetProblem("http://dev.test:3000/"), null);
  // Las formas literales también llegan aquí (además de parseWebUrl).
  for (const host of ["localhost", "LOCALHOST.", "127.1", "2130706433", "0x7f000001", "0177.0.0.1", "[::1]", "[::ffff:127.0.0.1]", "[::ffff:7f00:1]", "x.localhost"]) {
    for (const port of [4573, 4574, 5173, 4871, 9999]) assert.equal(await targetProblem(`http://${host}:${port}/`), "javPort", `${host}:${port}`);
  }
});

test("localhost nunca se pregunta al DNS", async () => {
  const { p, calls } = policy();
  const s = await p.checkTarget("http://app.localhost:3000/");
  assert.deepEqual(calls, []);
  assert.equal(s.cls, "loopback");
  assert.deepEqual(s.addresses.map((a) => a.address), ["127.0.0.1", "::1"]);
});

test("IP propia de la máquina (selfAddresses) = loopback: sin JAV_WEB_IMPORT_PRIVATE y con puertos de Jav prohibidos", async () => {
  assert.equal(await targetProblem("http://192.168.1.50:3000/"), null);
  assert.equal(await targetProblem("http://192.168.1.50:4573/"), "javPort");
  assert.equal(await targetProblem("http://mi-mac.local:3000/"), null);
  assert.equal(await targetProblem("http://mi-mac.local:4871/"), "javPort");
  // Una IP pública propia también es esta máquina: 4573 ahí es Jav.
  assert.equal(await targetProblem("http://publica-propia.test:4573/"), "javPort");
  assert.equal((await policy().p.checkTarget("http://mi-mac.local:3000/")).cls, "loopback");
  // Una link-local propia sigue prohibida.
  assert.equal(await targetProblem("http://[fe80::1]:3000/"), "forbidden");
});

test("S3: clases del destino", async () => {
  assert.equal(await targetProblem("http://0.0.0.0:3000/"), "unspecified");
  assert.equal(await targetProblem("http://[::]:3000/"), "unspecified");
  for (const raw of ["http://169.254.169.254/latest/meta-data/", "http://meta.test/", "http://[fe80::1]/", "http://224.0.0.1/", "http://192.0.2.1/", "http://[ff02::1]/", "http://[::ffff:169.254.169.254]/"]) {
    assert.equal(await targetProblem(raw), "forbidden", raw);
    assert.equal(await targetProblem(raw, { allowPrivate: true }), "forbidden", `${raw} con privadas`);
  }
  for (const raw of ["http://10.0.0.1/", "http://172.16.0.1/", "http://192.168.0.1/", "http://100.64.0.1/", "http://[fc00::1]/", "http://lan.test/", "http://[::ffff:10.0.0.1]/"]) {
    assert.equal(await targetProblem(raw), "private", raw);
    assert.equal(await targetProblem(raw, { allowPrivate: true }), null, `${raw} con privadas`);
  }
  assert.equal(await targetProblem("http://10.0.0.1:4573/", { allowPrivate: true }), "javPort");
  assert.equal(await targetProblem("https://ejemplo.com/"), null);
  assert.equal(await targetProblem("https://no-existe.test/"), "dns");
});

test("varias IPs con una prohibida o mezcladas → rechazo del nombre entero", async () => {
  assert.equal(await targetProblem("http://mixto.com/"), "private");
  assert.equal(await targetProblem("http://mixto.com/", { allowPrivate: true }), "forbidden");
  assert.equal(await targetProblem("http://mixto-lo.com/"), "forbidden");
  const s = await policy().p.checkTarget("https://cdn.ejemplo.net/");
  assert.equal(s.addresses.length, 2);
});

test("S4: rebinding — la IP se fija en la primera resolución y no se vuelve a preguntar", async () => {
  const { p, calls } = policy();
  const s = await p.checkTarget("http://rebind.com/");
  assert.deepEqual(s.addresses.map((a) => a.address), [PUBLIC]);
  const page: PageState = { origin: "http://rebind.com", redirects: 0 };
  for (let i = 0; i < 3; i += 1) {
    const d = await s.decide(sub(`http://rebind.com/app.js?${i}`, "Script"), page);
    assert.ok(d.allow);
    assert.deepEqual(d.request.addresses.map((a) => a.address), [PUBLIC]);
    assert.equal(d.request.cls, "public");
  }
  assert.deepEqual(calls, ["rebind.com"]);
});

test("resolvedor lento → dns tras el tope", async () => {
  const p = createNetPolicy({ javPorts: () => [], selfAddresses: () => [], allowPrivate: false, resolve: () => new Promise(() => {}), resolveTimeoutMs: 20 });
  await assert.rejects(p.checkTarget("http://lento.test/"), (err: unknown) => err instanceof WebImportError && err.code === "dns" && err.message === "no se encontró el servidor «lento.test»");
});

test("D6: documento principal, redirecciones y navegación posterior", async () => {
  const s = await policy().p.checkTarget("http://localhost:4872/");
  assert.equal(await reason(s, doc("http://localhost:4872/"), loading), "ok");
  // Redirección a un puerto de Jav, a otro esquema o a 169.254.169.254: bloqueada.
  assert.equal(await reason(s, doc("http://127.0.0.1:4871/"), { origin: null, redirects: 1 }), "javPort");
  assert.equal(await reason(s, doc("file:///etc/passwd"), { origin: null, redirects: 1 }), "scheme");
  assert.equal(await reason(s, doc("http://169.254.169.254/"), { origin: null, redirects: 1 }), "forbidden");
  assert.equal(await reason(s, doc("http://u:p@localhost:4872/"), { origin: null, redirects: 1 }), "credentials");
  // De localhost a Internet sí.
  assert.equal(await reason(s, doc("https://ejemplo.com/"), { origin: null, redirects: 1 }), "ok");
  // Máximo 5 redirecciones.
  assert.equal(await reason(s, doc("http://localhost:4872/r"), { origin: null, redirects: 5 }), "ok");
  assert.equal(await reason(s, doc("http://localhost:4872/r"), { origin: null, redirects: 6 }), "redirects");
  // Ya cargada: otra navegación del marco principal se bloquea; los iframes siempre.
  assert.equal(await reason(s, doc("http://localhost:4872/otra"), { origin: "http://localhost:4872", redirects: 0 }), "navigation");
  assert.equal(await reason(s, { ...doc("http://localhost:4872/"), frame: "child" }, loading), "iframe");
});

test("D6: una web pública no redirige ni escala a localhost o a la red privada", async () => {
  const s = await policy({ allowPrivate: true }).p.checkTarget("https://ejemplo.com/");
  assert.equal(await reason(s, doc("http://localhost:3000/"), { origin: null, redirects: 1 }), "escalation");
  assert.equal(await reason(s, doc("http://10.0.0.1/"), { origin: null, redirects: 1 }), "escalation");
  const page: PageState = { origin: "https://ejemplo.com", redirects: 0 };
  for (const url of ["http://localhost:3000/x.png", "http://127.0.0.1:8080/x.png", "http://[::1]:8080/x.png", "http://dev.test:3000/x.png", "http://192.168.1.1/x.png", "http://mi-mac.local/x.png"]) {
    assert.equal(await reason(s, sub(url, "Image"), page), "escalation", url);
  }
  // Sin allowPrivate la privada da su propio problema.
  const s2 = await policy().p.checkTarget("https://ejemplo.com/");
  assert.equal(await reason(s2, sub("http://192.168.1.1/x.png", "Image"), page), "private");
});

test("D6: tipos, métodos y orígenes de subrecursos", async () => {
  const s = await policy().p.checkTarget("http://localhost:4872/");
  const page: PageState = { origin: "http://localhost:4872", redirects: 0 };
  const same = "http://localhost:4872/recurso";
  const third = "https://cdn.ejemplo.net/recurso";
  const table: [string, string, string][] = [
    // Solo mismo origen.
    ...["Script", "XHR", "Fetch", "EventSource", "Manifest", "Other"].flatMap((t): [string, string, string][] => [
      [t, same, "ok"],
      [t, third, "crossOrigin"],
      [t, "http://localhost:4873/recurso", "crossOrigin"],
    ]),
    // Mismo origen o terceros que pasen D4.
    ...["Stylesheet", "Image", "Font", "Media"].flatMap((t): [string, string, string][] => [
      [t, same, "ok"],
      [t, third, "ok"],
      [t, "http://localhost:4873/x", "ok"],
      [t, "http://localhost:4573/x", "javPort"],
      [t, "http://169.254.169.254/x", "forbidden"],
      [t, "http://10.1.1.1/x", "private"],
      [t, "http://ejemplo.com:25/x", "badPort"],
      [t, "data:image/png;base64,AAAA", "scheme"],
    ]),
    // Siempre bloqueados.
    ...["Ping", "CSPViolationReport", "Prefetch", "SignedExchange", "TextTrack", "WebSocket", "Preflight", "FedCM", "Inventado"].map(
      (t): [string, string, string] => [t, same, "type"],
    ),
  ];
  for (const [type, url, expected] of table) assert.equal(await reason(s, sub(url, type), page), expected, `${type} ${url}`);
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS", "PATCH", "CONNECT"]) assert.equal(await reason(s, sub(same, "Fetch", method), page), "method", method);
  assert.equal(await reason(s, sub(same, "Fetch", "head"), page), "ok");
  assert.equal(await reason(s, sub("ws://localhost:4872/ws", "Script"), page), "scheme");
  assert.equal(await reason(s, sub("blob:http://localhost:4872/uuid", "Image"), page), "scheme");
  // Antes de tener documento no hay subrecursos.
  assert.equal(await reason(s, sub(same, "Image"), loading), "crossOrigin");
  const d = await s.decide(sub(same, "Image"), page);
  assert.ok(d.allow);
  assert.deepEqual([d.request.kind, d.request.method, d.request.host, d.request.port], ["subresource", "GET", "localhost", 4872]);
});

test("S7: tope de 400 peticiones por importación", async () => {
  const s = await policy().p.checkTarget("http://localhost:4872/");
  const page: PageState = { origin: "http://localhost:4872", redirects: 0 };
  for (let i = 0; i < 400; i += 1) assert.equal(await reason(s, sub(`http://localhost:4872/${i}.png`, "Image"), page), "ok");
  assert.equal(await reason(s, sub("http://localhost:4872/401.png", "Image"), page), "limit");
  assert.equal(s.requests(), 401);
});

test("S12: la política no lee el entorno (privadas solo por la opción)", async () => {
  const before = process.env.JAV_WEB_IMPORT_PRIVATE;
  process.env.JAV_WEB_IMPORT_PRIVATE = "1";
  try {
    assert.equal(await targetProblem("http://10.0.0.1/"), "private");
  } finally {
    if (before === undefined) delete process.env.JAV_WEB_IMPORT_PRIVATE;
    else process.env.JAV_WEB_IMPORT_PRIVATE = before;
  }
});
