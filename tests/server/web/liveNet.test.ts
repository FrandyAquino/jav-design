// Spec 066 · F2-T5: red del navegador de captura en vivo con un cliente CDP falso (emisor de eventos en proceso) y
// un `lookup` falso. Sin Chrome ni red. WebSocket no pasa por `Fetch`: la defensa real del servidor de Jav (421 por
// Host ajeno y rechazo por Origin) la prueban `tests/server/http/transport.test.ts` y las pruebas de `access.ts`,
// que esta tarea no toca.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { CaptureBlockKind } from "../../../src/core/editorProtocol.ts";
import type { LiveContext } from "../../../src/core/web/livePolicy.ts";
import type { CdpClient, CdpListener, CdpParams } from "../../../src/server/web/cdp.ts";
import { attachLiveNet, LIVE_NET_LIMITS, type LiveNet } from "../../../src/server/web/liveNet.ts";
import { selfAddresses } from "../../../src/server/web/netPolicy.ts";

interface Sent {
  method: string;
  params: CdpParams;
  sessionId: string | undefined;
}

/** Cliente CDP falso: apunta lo enviado (en orden) y deja emitir eventos como Chrome. */
function fakeCdp(opts: { failFetchEnable?: Set<string> } = {}) {
  const sent: Sent[] = [];
  const listeners = new Map<string, Set<CdpListener>>();
  const emit = (event: string, params: CdpParams, sessionId?: string) => {
    for (const fn of [...(listeners.get(event) ?? [])]) fn(params, sessionId);
  };
  const client: CdpClient = {
    async send(method, params = {}, sessionId) {
      sent.push({ method, params, sessionId });
      if (method === "Fetch.enable" && sessionId && opts.failFetchEnable?.has(sessionId)) throw new Error("no");
      return {};
    },
    on(event, fn) {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(fn);
      return () => set.delete(fn);
    },
    close() {},
    closed: () => false,
  };
  return { client, sent, emit };
}

const CTX: LiveContext = { javPorts: new Set([4573, 4590]), ownIps: () => new Set(["10.0.0.5"]) };

const DNS: Record<string, string[]> = {
  "example.com": ["93.184.216.34"],
  "jav.test": ["127.0.0.1"],
  "evil.test": ["93.184.216.35", "127.0.0.1"],
};

async function setup(options: { ctx?: LiveContext; lookup?: (h: string) => Promise<string[]>; failFetchEnable?: Set<string> } = {}) {
  const cdp = fakeCdp({ ...(options.failFetchEnable ? { failFetchEnable: options.failFetchEnable } : {}) });
  const blocks: CaptureBlockKind[] = [];
  const logs: string[] = [];
  const lookups: string[] = [];
  const lookup =
    options.lookup ??
    (async (h: string) => {
      lookups.push(h);
      const r = DNS[h];
      if (!r) throw new Error(`ENOTFOUND ${h}`);
      return r;
    });
  const net = await attachLiveNet(cdp.client, options.ctx ?? CTX, { lookup, onBlock: (k) => blocks.push(k), log: (c) => logs.push(c) });
  return { ...cdp, net, blocks, logs, lookups };
}

const flush = async (n = 20) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
};

/** Espera a que se decida `requestId` y devuelve `continue` o `fail`. */
async function decision(sent: Sent[], requestId: string): Promise<"continue" | "fail"> {
  for (let i = 0; i < 200; i++) {
    const hit = sent.find((s) => (s.method === "Fetch.continueRequest" || s.method === "Fetch.failRequest") && s.params.requestId === requestId);
    if (hit) return hit.method === "Fetch.continueRequest" ? "continue" : "fail";
    await new Promise<void>((r) => setImmediate(r));
  }
  return assert.fail(`sin decisión para ${requestId}`);
}

type Env = Awaited<ReturnType<typeof setup>>;

/** Adjunta una pestaña (`targetId` = id del marco principal) y espera a que tenga `Fetch.enable`. */
async function attachPage(env: Env, sessionId: string, targetId: string, extra: CdpParams = {}) {
  env.emit("Target.attachedToTarget", { sessionId, targetInfo: { type: "page", targetId, url: "about:blank", ...extra }, waitingForDebugger: true });
  await flush();
}

let rid = 0;
function pause(env: Env, sessionId: string, url: string, init: { type?: string; frameId?: string; redirectedRequestId?: string; headers?: CdpParams; method?: string } = {}): string {
  const requestId = `r${++rid}`;
  env.emit(
    "Fetch.requestPaused",
    {
      requestId,
      request: { url, method: init.method ?? "GET", headers: init.headers ?? {} },
      resourceType: init.type ?? "Document",
      ...(init.frameId !== undefined ? { frameId: init.frameId } : {}),
      ...(init.redirectedRequestId ? { redirectedRequestId: init.redirectedRequestId } : {}),
    },
    sessionId,
  );
  return requestId;
}

/** La persona navega la pestaña a `url` y la página se confirma. */
async function navigate(env: Env, sessionId: string, frameId: string, url: string): Promise<"continue" | "fail"> {
  const id = pause(env, sessionId, url, { frameId });
  const d = await decision(env.sent, id);
  if (d === "continue") env.emit("Page.frameNavigated", { frame: { id: frameId, url } }, sessionId);
  return d;
}

test("auto-attach a nivel de navegador, pausado, con el filtro de tipos", async () => {
  const env = await setup();
  const first = env.sent[0]!;
  assert.equal(first.method, "Target.setAutoAttach");
  assert.equal(first.sessionId, undefined);
  assert.deepEqual(first.params, {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
    filter: [{ type: "page" }, { type: "iframe" }, { type: "worker" }, { type: "service_worker" }, { type: "shared_worker" }],
  });
  env.net.dispose();
});

test("una pestaña nueva no se reanuda antes de su Fetch.enable (orden de mensajes)", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  const mine = env.sent.filter((s) => s.sessionId === "S1").map((s) => s.method);
  const fetchAt = mine.indexOf("Fetch.enable");
  const runAt = mine.indexOf("Runtime.runIfWaitingForDebugger");
  assert.ok(fetchAt === 0, `Fetch.enable primero: ${mine.join(", ")}`);
  assert.ok(runAt > fetchAt);
  // El auto-attach recursivo también va antes de reanudar.
  const childAttach = mine.indexOf("Target.setAutoAttach");
  assert.ok(childAttach > fetchAt && childAttach < runAt);
  const enable = env.sent.find((s) => s.method === "Fetch.enable" && s.sessionId === "S1")!;
  assert.deepEqual(enable.params, { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
  env.net.dispose();
});

test("un service worker que despierta sin página queda pausado hasta su Fetch.enable; si falla, nunca se reanuda", async () => {
  const env = await setup({ failFetchEnable: new Set(["SW2"]) });
  env.emit("Target.attachedToTarget", { sessionId: "SW1", targetInfo: { type: "service_worker", targetId: "W1", url: "https://example.com/sw.js" }, waitingForDebugger: true });
  env.emit("Target.attachedToTarget", { sessionId: "SW2", targetInfo: { type: "service_worker", targetId: "W2", url: "https://example.com/sw2.js" }, waitingForDebugger: true });
  await flush();
  const one = env.sent.filter((s) => s.sessionId === "SW1").map((s) => s.method);
  assert.ok(one.indexOf("Fetch.enable") >= 0 && one.indexOf("Fetch.enable") < one.indexOf("Runtime.runIfWaitingForDebugger"));
  const two = env.sent.filter((s) => s.sessionId === "SW2").map((s) => s.method);
  assert.ok(two.includes("Fetch.enable"));
  assert.ok(!two.includes("Runtime.runIfWaitingForDebugger"), "sin intercepción no se reanuda");
  assert.ok(env.logs.includes("liveNet:fetchEnable"));
  env.net.dispose();
});

test("una pestaña cuyo Fetch.enable falla se cierra", async () => {
  const env = await setup({ failFetchEnable: new Set(["S9"]) });
  await attachPage(env, "S9", "T9");
  assert.ok(env.sent.some((s) => s.method === "Target.closeTarget" && s.params.targetId === "T9"));
  assert.ok(!env.sent.some((s) => s.sessionId === "S9" && s.method === "Runtime.runIfWaitingForDebugger"));
  env.net.dispose();
});

test("puerto de Jav por localhost, por IP propia y por un nombre que resuelve a 127.0.0.1 → bloqueado (jav)", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  for (const url of ["http://localhost:4573/", "http://127.0.0.1:4590/x", "http://[::1]:4574/", "http://10.0.0.5:4573/", "http://jav.test:4573/"]) {
    assert.equal(await decision(env.sent, pause(env, "S1", url, { frameId: "T1" })), "fail", url);
  }
  const failed = env.sent.filter((s) => s.method === "Fetch.failRequest");
  assert.ok(failed.every((s) => s.params.errorReason === "BlockedByClient" && s.sessionId === "S1"));
  assert.equal(env.blocks[0], "jav");
  env.net.dispose();
});

test("la persona navega a http://localhost:3000 → continúa sin tocar la petición", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  const id = pause(env, "S1", "http://localhost:3000/", { frameId: "T1" });
  assert.equal(await decision(env.sent, id), "continue");
  const cont = env.sent.find((s) => s.method === "Fetch.continueRequest" && s.params.requestId === id)!;
  assert.deepEqual(cont.params, { requestId: id });
  assert.equal(cont.sessionId, "S1");
  env.net.dispose();
});

test("redirecciones: de pública a localhost o a Jav → bloqueado; dentro de localhost → continúa", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  const pub = pause(env, "S1", "https://example.com/", { frameId: "T1" });
  assert.equal(await decision(env.sent, pub), "continue");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://localhost:3000/", { frameId: "T1", redirectedRequestId: pub })), "fail");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://localhost:4573/", { frameId: "T1", redirectedRequestId: pub })), "fail");
  const local = pause(env, "S1", "http://localhost:3000/", { frameId: "T1" });
  assert.equal(await decision(env.sent, local), "continue");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://localhost:3000/login", { frameId: "T1", redirectedRequestId: local })), "continue");
  env.net.dispose();
});

test("subrecursos: de una página pública a 192.168.1.10 o a Jav → bloqueado; de localhost a localhost → continúa", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  assert.equal(await navigate(env, "S1", "T1", "https://example.com/"), "continue");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://192.168.1.10/a.png", { type: "Image", frameId: "T1" })), "fail");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://127.0.0.1:4573/api/rpc", { type: "Fetch", frameId: "T1" })), "fail");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://evil.test/x.js", { type: "Script", frameId: "T1" })), "fail", "un nombre que resuelve en parte a loopback");
  assert.equal(await decision(env.sent, pause(env, "S1", "https://example.com/app.js", { type: "Script", frameId: "T1" })), "continue");

  await attachPage(env, "S2", "T2");
  assert.equal(await navigate(env, "S2", "T2", "http://localhost:3000/"), "continue");
  assert.equal(await decision(env.sent, pause(env, "S2", "http://localhost:3000/app.js", { type: "Script", frameId: "T2" })), "continue");
  assert.equal(await decision(env.sent, pause(env, "S2", "http://localhost:4573/api", { type: "Fetch", frameId: "T2" })), "fail");
  env.net.dispose();
});

test("un subrecurso que llega antes de la confirmación del documento espera a su clase (carrera commit/petición)", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  const nav = pause(env, "S1", "http://localhost:3000/", { frameId: "T1" });
  assert.equal(await decision(env.sent, nav), "continue");
  const sub = pause(env, "S1", "http://localhost:3000/app.css", { type: "Stylesheet", frameId: "T1" });
  await flush();
  assert.ok(!env.sent.some((s) => s.params.requestId === sub), "espera al commit");
  env.emit("Page.frameNavigated", { frame: { id: "T1", url: "http://localhost:3000/" } }, "S1");
  assert.equal(await decision(env.sent, sub), "continue");
  env.net.dispose();
});

test("navegaciones que no inicia la persona llevan la clase del documento: enlace/location, Referer, POST y window.open", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  assert.equal(await navigate(env, "S1", "T1", "https://example.com/"), "continue");
  env.emit("Page.frameRequestedNavigation", { frameId: "T1", reason: "scriptInitiated", url: "http://localhost:3000/" }, "S1");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://localhost:3000/", { frameId: "T1" })), "fail", "location = …");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://localhost:3000/", { frameId: "T1", headers: { Referer: "https://example.com/" } })), "fail", "con Referer");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://localhost:3000/", { frameId: "T1", method: "POST" })), "fail", "formulario");
  // Ventana de `window.open` desde la pública: su primera navegación es de la pública.
  await attachPage(env, "S3", "T3", { openerId: "T1" });
  assert.equal(await decision(env.sent, pause(env, "S3", "http://localhost:3000/", { frameId: "T3" })), "fail", "window.open");
  // Prerender: nunca la persona.
  await attachPage(env, "S4", "T4", { subtype: "prerender" });
  assert.equal(await decision(env.sent, pause(env, "S4", "http://localhost:3000/", { frameId: "T4" })), "fail", "prerender");
  // La persona, desde la misma pestaña pública, escribe la dirección: sí.
  assert.equal(await decision(env.sent, pause(env, "S1", "http://localhost:3000/", { frameId: "T1" })), "continue");
  env.net.dispose();
});

test("un iframe de una página pública no navega a localhost; sus sesiones se exponen por frameId", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  assert.equal(await navigate(env, "S1", "T1", "https://example.com/"), "continue");
  env.emit("Page.frameAttached", { frameId: "F1", parentFrameId: "T1" }, "S1");
  assert.equal(await decision(env.sent, pause(env, "S1", "http://localhost:3000/", { frameId: "F1" })), "fail");

  const seen: Array<[string, string]> = [];
  const off = env.net.onFrameSession((f, s) => seen.push([f, s]));
  env.emit("Target.attachedToTarget", { sessionId: "IF1", targetInfo: { type: "iframe", targetId: "F2", url: "https://other.example/" }, waitingForDebugger: true }, "S1");
  await flush();
  assert.deepEqual(seen, [["F2", "IF1"]]);
  assert.equal(env.net.frameSessions().get("F2"), "IF1");
  const mine = env.sent.filter((s) => s.sessionId === "IF1").map((s) => s.method);
  assert.ok(mine.indexOf("Fetch.enable") < mine.indexOf("Runtime.runIfWaitingForDebugger"));
  env.emit("Target.detachedFromTarget", { sessionId: "IF1", targetId: "F2" });
  assert.equal(env.net.frameSessions().has("F2"), false);
  off();
  env.net.dispose();
});

test("desde la sesión de un service worker, Jav y la escalada a loopback → bloqueado", async () => {
  const env = await setup();
  env.emit("Target.attachedToTarget", { sessionId: "SW1", targetInfo: { type: "service_worker", targetId: "W1", url: "https://example.com/sw.js" }, waitingForDebugger: true });
  await flush();
  assert.equal(await decision(env.sent, pause(env, "SW1", "http://localhost:4573/api", { type: "Fetch" })), "fail");
  assert.equal(await decision(env.sent, pause(env, "SW1", "http://localhost:3000/x", { type: "Fetch" })), "fail");
  assert.equal(await decision(env.sent, pause(env, "SW1", "https://example.com/data.json", { type: "Fetch" })), "continue");
  // Worker creado por una página de localhost: puede pedir a localhost (no a Jav).
  await attachPage(env, "S2", "T2");
  assert.equal(await navigate(env, "S2", "T2", "http://localhost:3000/"), "continue");
  env.emit("Target.attachedToTarget", { sessionId: "DW1", targetInfo: { type: "worker", targetId: "W2", url: "http://localhost:3000/w.js" }, waitingForDebugger: true }, "S2");
  await flush();
  assert.equal(await decision(env.sent, pause(env, "DW1", "http://localhost:3000/data", { type: "Fetch" })), "continue");
  assert.equal(await decision(env.sent, pause(env, "DW1", "http://localhost:4573/api", { type: "Fetch" })), "fail");
  env.net.dispose();
});

test("file: en el marco principal → about:blank con aviso; la página de error de un bloqueo no se toca", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  env.emit("Page.frameNavigated", { frame: { id: "T1", url: "file:///etc/passwd" } }, "S1");
  await flush();
  const nav = env.sent.filter((s) => s.method === "Page.navigate" && s.sessionId === "S1");
  assert.deepEqual(nav.map((n) => n.params), [{ url: "about:blank" }]);
  assert.deepEqual(env.blocks, ["other"]);
  env.emit("Page.frameNavigated", { frame: { id: "T1", url: "chrome-error://chromewebdata/" } }, "S1");
  env.emit("Page.frameNavigated", { frame: { id: "T1", url: "about:blank" } }, "S1");
  await flush();
  assert.equal(env.sent.filter((s) => s.method === "Page.navigate").length, 1);
  // Un iframe con `data:` no es el marco principal.
  env.emit("Page.frameNavigated", { frame: { id: "F1", parentId: "T1", url: "data:text/html,hola" } }, "S1");
  await flush();
  assert.equal(env.sent.filter((s) => s.method === "Page.navigate").length, 1);
  env.net.dispose();
});

test("DNS que falla, vacío o que no responde → bloqueado; la caché evita repetir la resolución", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  assert.equal(await decision(env.sent, pause(env, "S1", "https://nadie.test/", { frameId: "T1" })), "fail");
  assert.ok(env.logs.includes("liveNet:dnsFail"));
  assert.equal(await navigate(env, "S1", "T1", "https://example.com/"), "continue");
  assert.equal(await decision(env.sent, pause(env, "S1", "https://example.com/otra", { frameId: "T1" })), "continue");
  assert.equal(env.lookups.filter((h) => h === "example.com").length, 1, "caché de 60 s");
  env.net.dispose();

  const empty = await setup({ lookup: async () => [] });
  await attachPage(empty, "S1", "T1");
  assert.equal(await decision(empty.sent, pause(empty, "S1", "https://example.com/", { frameId: "T1" })), "fail");
  empty.net.dispose();

  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const hang = await setup({ lookup: () => new Promise<string[]>(() => {}) });
    await attachPage(hang, "S1", "T1");
    const id = pause(hang, "S1", "https://example.com/", { frameId: "T1" });
    await flush();
    assert.ok(!hang.sent.some((s) => s.params.requestId === id));
    mock.timers.tick(LIVE_NET_LIMITS.lookupMs);
    assert.equal(await decision(hang.sent, id), "fail");
    assert.ok(hang.logs.includes("liveNet:dnsTimeout"));
    hang.net.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("onBlock se agrupa a ≤ 1 por segundo y `jav` gana dentro del grupo", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  try {
    const env = await setup();
    await attachPage(env, "S1", "T1");
    assert.equal(await navigate(env, "S1", "T1", "https://example.com/"), "continue");
    assert.equal(await decision(env.sent, pause(env, "S1", "http://192.168.1.10/a", { type: "Image", frameId: "T1" })), "fail");
    assert.deepEqual(env.blocks, ["other"]);
    assert.equal(await decision(env.sent, pause(env, "S1", "http://192.168.1.10/b", { type: "Image", frameId: "T1" })), "fail");
    assert.equal(await decision(env.sent, pause(env, "S1", "http://127.0.0.1:4573/c", { type: "Fetch", frameId: "T1" })), "fail");
    assert.equal(await decision(env.sent, pause(env, "S1", "http://192.168.1.10/d", { type: "Image", frameId: "T1" })), "fail");
    assert.deepEqual(env.blocks, ["other"], "dentro del segundo no hay otro aviso");
    mock.timers.tick(LIVE_NET_LIMITS.blockEveryMs);
    assert.deepEqual(env.blocks, ["other", "jav"]);
    mock.timers.tick(5 * LIVE_NET_LIMITS.blockEveryMs);
    assert.deepEqual(env.blocks, ["other", "jav"]);
    env.net.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("una URL bloqueada con un canario en la query, el host o la ruta no llega al registro", async () => {
  const CANARY = "CANARIO-liveNet-7f3a";
  const env = await setup();
  await attachPage(env, "S1", "T1");
  assert.equal(await navigate(env, "S1", "T1", "https://example.com/"), "continue");
  const urls = [
    `http://127.0.0.1:4573/?token=${CANARY}`,
    `http://192.168.1.10/${CANARY}.png`,
    `https://${CANARY.toLowerCase()}.test/`,
    `file:///tmp/${CANARY}`,
  ];
  for (const url of urls) await decision(env.sent, pause(env, "S1", url, { type: "Image", frameId: "T1" }));
  env.emit("Page.frameNavigated", { frame: { id: "T1", url: `file:///tmp/${CANARY}` } }, "S1");
  await flush();
  assert.ok(env.logs.length > 0);
  for (const line of env.logs) {
    assert.ok(!line.includes(CANARY) && !line.toLowerCase().includes(CANARY.toLowerCase()), line);
    assert.match(line, /^liveNet:[a-zA-Z]+(:[a-z]+)?$/);
  }
  env.net.dispose();
});

test("ownIps se relee en cada decisión (cambio de VPN o wifi)", async () => {
  let own = new Set<string>();
  const env = await setup({ ctx: { javPorts: new Set([4573]), ownIps: () => own } });
  await attachPage(env, "S1", "T1");
  // 203.0.113.0/24 es reservada; se usa una pública que pasa a ser propia.
  assert.equal(await decision(env.sent, pause(env, "S1", "http://93.184.216.40:4573/", { frameId: "T1" })), "continue");
  own = new Set(["93.184.216.40"]);
  assert.equal(await decision(env.sent, pause(env, "S1", "http://93.184.216.40:4573/", { frameId: "T1" })), "fail");
  env.net.dispose();
});

test("dispose deja de decidir (lo pausado no se reanuda) y el canal falso queda sin oyentes", async () => {
  const env = await setup();
  await attachPage(env, "S1", "T1");
  env.net.dispose();
  const id = pause(env, "S1", "http://localhost:3000/", { frameId: "T1" });
  await flush();
  assert.ok(!env.sent.some((s) => s.params.requestId === id));
});

test("si el auto-attach del navegador falla, attachLiveNet rechaza", async () => {
  const client: CdpClient = {
    send: async (method) => {
      if (method === "Target.setAutoAttach") throw new Error("no");
      return {};
    },
    on: () => () => {},
    close() {},
    closed: () => false,
  };
  await assert.rejects(attachLiveNet(client, CTX, { lookup: async () => [], onBlock() {}, log() {} }));
});

test("netPolicy exporta su lectura de IPs propias sin cambiarla", () => {
  const ips = selfAddresses();
  assert.ok(Array.isArray(ips));
  assert.ok(ips.every((ip) => typeof ip === "string"));
});

// Tipo exportado (contrato F5-T5): solo comprueba que compila.
const _contract: (n: LiveNet) => ReadonlyMap<string, string> = (n) => n.frameSessions();
void _contract;
