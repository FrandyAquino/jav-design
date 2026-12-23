import assert from "node:assert/strict";
import { test } from "node:test";
import { type LiveContext, type LiveDecision, type LiveRequest, decideLive, decideResolved } from "../../../src/core/web/livePolicy.ts";

const JAV = new Set([4573, 4574, 5173, 4871]);
const OWN = "203.0.113.77"; // rango de documentación: reservada, nunca se permite
const PUBLIC_OWN = "8.8.4.4";

function ctx(own: readonly string[] = [PUBLIC_OWN, "192.168.1.50"]): LiveContext {
  return { javPorts: JAV, ownIps: () => new Set(own) };
}

const nav = (url: string): LiveRequest => ({ url, kind: "navigation", initiator: null });
const sub = (url: string, initiator: LiveRequest["initiator"] = "public"): LiveRequest => ({ url, kind: "subresource", initiator });

const ALLOW: LiveDecision = { allow: true };
const JAVB: LiveDecision = { allow: false, reason: "jav" };
const OTHER: LiveDecision = { allow: false, reason: "other" };

test("tabla de casos de D11 (sin DNS)", () => {
  const c = ctx();
  const cases: Array<[LiveRequest, LiveDecision]> = [
    [nav("http://127.0.0.1:4573/"), JAVB],
    [nav("http://localhost:5173/"), JAVB],
    [nav("http://[::1]:4574/"), JAVB],
    [nav("http://[::ffff:127.0.0.1]:4573/"), JAVB],
    [nav("http://[::ffff:7f00:1]:4573/"), JAVB],
    [nav(`http://${PUBLIC_OWN}:4573/`), JAVB],
    [nav("http://192.168.1.10:4573/"), JAVB],
    [nav("http://jav.localhost:4573/"), JAVB],
    [nav("http://127.0.0.1:4871/"), JAVB], // puerto real del servidor (javPorts del contexto)
    [nav("http://169.254.169.254/latest/meta-data"), OTHER],
    [nav("http://0.0.0.0:3000/"), OTHER],
    [nav("http://[::]:3000/"), OTHER],
    [nav("http://[fe80::1]/"), OTHER],
    [nav(`http://${OWN}/`), OTHER], // reservada
    [nav("http://localhost:6000/"), OTHER], // BAD_PORTS
    [nav("https://ejemplo.com:6000/"), OTHER],
    [nav("file:///etc/passwd"), OTHER],
    [nav("data:text/html,<p>hola</p>"), OTHER],
    [nav("javascript:alert(1)"), OTHER],
    [nav("chrome://settings"), OTHER],
    [nav("devtools://devtools/bundled/inspector.html"), OTHER],
    [nav("about:config"), OTHER],
    [nav("no es una url"), OTHER],
    [nav("about:blank"), ALLOW],
    [nav("https://ejemplo.com/"), { resolve: "ejemplo.com" }], // navegación a un nombre: se resuelve siempre
    [nav("http://localhost:3000/"), ALLOW],
    [nav("http://192.168.1.10:8080/"), ALLOW],
    [nav("http://93.184.216.34:4573/"), ALLOW], // IP pública ajena con 4573: es otra máquina
    [sub("http://localhost:3000/api"), OTHER], // subrecurso de una página pública: sin escalada
    [sub("http://192.168.1.10/x.png"), OTHER],
    [sub(`http://${PUBLIC_OWN}/x.png`), OTHER], // IP propia = loopback
    [sub("http://localhost:3000/api", "loopback"), ALLOW],
    [sub("http://192.168.1.10/x.png", "private"), ALLOW],
    [sub("http://localhost:3000/api", "private"), OTHER],
    [sub("https://cdn.ejemplo.com/a.png", "loopback"), { resolve: "cdn.ejemplo.com" }], // todo nombre se resuelve, también desde loopback
    [sub("data:image/png;base64,AAAA"), ALLOW],
    [sub("blob:https://ejemplo.com/1234"), ALLOW],
    [sub("http://127.0.0.1:4573/api/rpc", "loopback"), JAVB],
    [{ url: "ws://localhost:4573/ws", kind: "subresource", initiator: "loopback" }, JAVB], // ws(s) = websocket
    [{ url: "wss://ejemplo.com/socket", kind: "websocket", initiator: "public" }, { resolve: "ejemplo.com" }],
    [{ url: "ws://localhost:3000/hmr", kind: "navigation", initiator: null }, OTHER], // ws nunca es navegación de la persona
    [{ url: "http://localhost:3000/sw.js", kind: "worker", initiator: "public" }, OTHER],
  ];
  for (const [req, want] of cases) assert.deepEqual(decideLive(req, c), want, `${req.kind} ${req.url} (${req.initiator})`);
});

test("nombres: resolver si hay puerto de Jav, navegación o escalada posible", () => {
  const c = ctx();
  assert.deepEqual(decideLive(nav("http://jav.test:4573/"), c), { resolve: "jav.test" });
  // Navegación a un nombre: siempre se resuelve (podría acabar en link-local o reservada).
  assert.deepEqual(decideLive(nav("https://Ejemplo.COM./"), c), { resolve: "ejemplo.com" });
  assert.deepEqual(decideLive(nav("http://metadata.google.internal/"), c), { resolve: "metadata.google.internal" });
  // También la que no origina la persona (`location =` desde una página local).
  assert.deepEqual(
    decideLive({ url: "http://metadata.google.internal/", kind: "navigation", initiator: "loopback" }, c),
    { resolve: "metadata.google.internal" },
  );
  assert.deepEqual(decideLive(sub("https://cdn.ejemplo.com/a.png"), c), { resolve: "cdn.ejemplo.com" });
  assert.deepEqual(decideLive(sub("https://cdn.ejemplo.com/a.png", "private"), c), { resolve: "cdn.ejemplo.com" });
});

test("decideResolved: nombre que resuelve a loopback/privada/propia con puerto de Jav → jav", () => {
  const c = ctx();
  const req = nav("http://jav.test:4573/");
  assert.deepEqual(decideResolved(req, ["127.0.0.1"], c), JAVB);
  assert.deepEqual(decideResolved(req, ["::1"], c), JAVB);
  assert.deepEqual(decideResolved(req, ["10.0.0.3"], c), JAVB);
  assert.deepEqual(decideResolved(req, [PUBLIC_OWN], c), JAVB);
  assert.deepEqual(decideResolved(req, ["93.184.216.34"], c), ALLOW);
  // Una sola dirección mala bloquea el nombre entero; `jav` gana a `other`.
  assert.deepEqual(decideResolved(req, ["93.184.216.34", "169.254.169.254"], c), OTHER);
  assert.deepEqual(decideResolved(req, ["169.254.169.254", "127.0.0.1"], c), JAVB);
});

test("decideResolved: navegación a un nombre que resuelve a link-local, 0.0.0.0 o reservada → bloqueada", () => {
  const c = ctx();
  const meta = nav("http://metadata.google.internal/");
  assert.deepEqual(decideResolved(meta, ["169.254.169.254"], c), OTHER);
  assert.deepEqual(decideResolved(meta, ["0.0.0.0"], c), OTHER);
  assert.deepEqual(decideResolved(meta, ["fe80::1"], c), OTHER);
  assert.deepEqual(decideResolved({ ...meta, initiator: "loopback" }, ["169.254.169.254"], c), OTHER);
  // La persona sigue pudiendo ir a una pública, a localhost o a la red privada por nombre.
  assert.deepEqual(decideResolved(nav("https://ejemplo.com/"), ["93.184.216.34"], c), ALLOW);
  assert.deepEqual(decideResolved(nav("http://dev.local:3000/"), ["127.0.0.1"], c), ALLOW);
  assert.deepEqual(decideResolved(nav("http://nas.lan/"), ["192.168.1.20"], c), ALLOW);
});

test("decideResolved: escalada, DNS fallido y direcciones raras", () => {
  const c = ctx();
  const s = sub("https://cdn.ejemplo.com/a.png");
  assert.deepEqual(decideResolved(s, ["93.184.216.34"], c), ALLOW);
  assert.deepEqual(decideResolved(s, ["127.0.0.1"], c), OTHER);
  assert.deepEqual(decideResolved(s, ["192.168.1.10"], c), OTHER);
  assert.deepEqual(decideResolved(s, [], c), OTHER); // DNS que falla → bloqueado
  assert.deepEqual(decideResolved(s, ["no-ip"], c), OTHER);
  assert.deepEqual(decideResolved(s, ["0.0.0.0"], c), OTHER);
  // Lo que se decide sin DNS no cambia por tener direcciones.
  assert.deepEqual(decideResolved(nav("file:///etc/passwd"), ["93.184.216.34"], c), OTHER);
  assert.deepEqual(decideResolved(nav("http://ejemplo.com:6000/"), ["93.184.216.34"], c), OTHER);
});

test("ownIps se relee en cada decisión (cambio de VPN o wifi)", () => {
  let own = new Set<string>();
  let calls = 0;
  const c: LiveContext = { javPorts: JAV, ownIps: () => (calls++, own) };
  const req = nav("http://100.64.0.9:4573/"); // CGNAT (privada) — jav siempre
  assert.deepEqual(decideLive(req, c), JAVB);
  const pub = nav(`http://${PUBLIC_OWN}:4573/`);
  assert.deepEqual(decideLive(pub, c), ALLOW); // aún no es propia: pública ajena
  own = new Set([PUBLIC_OWN]);
  assert.deepEqual(decideLive(pub, c), JAVB); // la segunda decisión ve la IP nueva
  assert.deepEqual(decideResolved(nav("http://jav.test:4573/"), [PUBLIC_OWN], c), JAVB);
  assert.ok(calls >= 3);
});

test("solo bloquea los puertos donde escucha Jav: el Vite de la persona en 5173 o un 4574 se abren", () => {
  const c: LiveContext = { javPorts: new Set([4573]), ownIps: () => new Set() };
  assert.deepEqual(decideLive(nav("http://127.0.0.1:4573/"), c), JAVB);
  assert.deepEqual(decideLive(nav("http://localhost:5173/"), c), ALLOW);
  assert.deepEqual(decideLive(nav("http://[::1]:4574/"), c), ALLOW);
  const d = decideLive(nav("http://localhost:3000/"), c);
  assert.ok(Object.isFrozen(d));
});

test("subrecurso desde una página loopback a un nombre que resuelve a link-local → se resuelve y se bloquea", () => {
  const c = ctx();
  const req: LiveRequest = { url: "http://metadata.google.internal/computeMetadata/v1/", kind: "subresource", initiator: "loopback" };
  assert.deepEqual(decideLive(req, c), { resolve: "metadata.google.internal" });
  assert.deepEqual(decideResolved(req, ["169.254.169.254"], c), OTHER);
});
