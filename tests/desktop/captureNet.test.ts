import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CAPTURE_NET_LIMITS,
  type CaptureNetContext,
  type CaptureNetDecision,
  type CaptureNetListener,
  type CaptureNetSession,
  type CaptureRequestDetails,
  decideRequest,
  installCaptureNet,
} from "../../desktop/captureNet.ts";
import type { LiveContext } from "../../src/core/web/livePolicy.ts";

// Puerto real del servidor (no es uno de los fijos): solo lo sabe el origen del editor.
const REAL_PORT = 4871;
const EDITOR = `http://127.0.0.1:${REAL_PORT}`;
const PUBLIC_OWN = "8.8.4.4";
const TOKEN = "a1b2c3d4e5f6a7b8c9d0";
const PUB_PAGE = "https://93.184.216.34"; // documento público sin DNS
const CANARIO = "CANARIO-captureNet-7f3a";

const live = (own: readonly string[] = [PUBLIC_OWN, "192.168.1.50"]): LiveContext => ({
  javPorts: new Set([4573, 4574, 5173]),
  ownIps: () => new Set(own),
});

function ctx(over: Partial<CaptureNetContext> = {}, dns: Record<string, string[]> = {}): CaptureNetContext {
  return {
    live: live(),
    editorOrigin: EDITOR,
    folderToken: TOKEN,
    userNavigation: null,
    addressesOf: (h) => dns[h] ?? null,
    ...over,
  };
}

const frame = (url: string, parent: CaptureRequestDetails["frame"] = null) => ({ url, parent: parent ?? null });

/** Navegación del marco principal que pidió la persona (la anuncia el proceso principal). */
function userNav(url: string, over: Partial<CaptureNetContext> = {}, dns: Record<string, string[]> = {}): CaptureNetDecision {
  return decideRequest({ id: 1, url, resourceType: "mainFrame" }, ctx({ userNavigation: url.replace(/#.*$/, ""), ...over }, dns));
}

/** Subrecurso pedido por un documento de `page`. */
function sub(url: string, page: string, resourceType = "image", dns: Record<string, string[]> = {}): CaptureNetDecision {
  // En Electron, `jav-local` es `standard`: su origen es `jav-local://<token>` (Node da "null" a esquemas no especiales).
  const local = /^(jav-local:\/\/[^/]+)/.exec(page)?.[1];
  let origin: string;
  try {
    origin = local ?? new URL(page).origin;
  } catch {
    origin = "null";
  }
  return decideRequest({ id: 2, url, resourceType, initiatorOrigin: origin, frame: frame(page) }, ctx({}, dns));
}

const ALLOW: CaptureNetDecision = { allow: true };
const JAVB: CaptureNetDecision = { allow: false, reason: "jav" };
const OTHER: CaptureNetDecision = { allow: false, reason: "other" };

test("tabla de F2-T2 traducida a peticiones de Electron", () => {
  const cases: Array<[string, CaptureNetDecision, CaptureNetDecision]> = [
    ["http://127.0.0.1:4573/", userNav("http://127.0.0.1:4573/"), JAVB],
    ["http://localhost:5173/", userNav("http://localhost:5173/"), JAVB],
    ["http://[::1]:4574/", userNav("http://[::1]:4574/"), JAVB],
    ["http://[::ffff:127.0.0.1]:4573/", userNav("http://[::ffff:127.0.0.1]:4573/"), JAVB],
    ["IP propia con puerto de Jav", userNav(`http://${PUBLIC_OWN}:4573/`), JAVB],
    ["http://192.168.1.10:4573/", userNav("http://192.168.1.10:4573/"), JAVB],
    ["169.254.169.254", userNav("http://169.254.169.254/latest/meta-data"), OTHER],
    ["0.0.0.0:3000", userNav("http://0.0.0.0:3000/"), OTHER],
    ["localhost:3000 navegación de la persona", userNav("http://localhost:3000/"), ALLOW],
    ["localhost:3000 subrecurso de pública", sub("http://localhost:3000/api", PUB_PAGE, "xhr"), OTHER],
    ["jav.test:4573 → 127.0.0.1", userNav("http://jav.test:4573/", {}, { "jav.test": ["127.0.0.1"] }), JAVB],
    ["puerto 6000 (BAD_PORTS)", userNav("http://localhost:6000/"), OTHER],
    ["file:///etc/passwd", userNav("file:///etc/passwd"), OTHER],
    ["192.168.1.10:8080 navegación de la persona", userNav("http://192.168.1.10:8080/"), ALLOW],
    ["pública por nombre", userNav("https://ejemplo.com/", {}, { "ejemplo.com": ["93.184.216.34"] }), ALLOW],
  ];
  for (const [name, got, want] of cases) assert.deepEqual(got, want, name);
  // Un nombre sin resolver todavía: lo pide a quien llama.
  assert.deepEqual(userNav("http://jav.test:4573/"), { resolve: "jav.test" });
});

test("origen del editor y puerto real de Jav: bloqueados, también por WebSocket", () => {
  assert.deepEqual(sub("ws://127.0.0.1:4573/ws", "http://localhost:3000", "webSocket"), JAVB);
  assert.deepEqual(sub(`ws://127.0.0.1:${REAL_PORT}/ws`, PUB_PAGE, "webSocket"), JAVB);
  assert.deepEqual(userNav(`http://127.0.0.1:${REAL_PORT}/`), JAVB);
  assert.deepEqual(userNav(`http://localhost:${REAL_PORT}/`), JAVB); // puerto real en otro host local
  assert.deepEqual(sub(`http://127.0.0.1:${REAL_PORT}/api/rpc`, "http://localhost:3000", "xhr"), JAVB);
  assert.deepEqual(sub(`http://192.168.1.50:${REAL_PORT}/`, "http://192.168.1.10", "xhr"), JAVB); // IP propia
  // El puerto real no se olvida aunque `live.javPorts` no lo traiga (solo lo sabe el origen del editor).
  assert.equal(live().javPorts.has(REAL_PORT), false);
});

test("jav-local: solo el token de la carpeta abierta, y su página cuenta como pública", () => {
  const local = `jav-local://${TOKEN}`;
  assert.deepEqual(userNav(`${local}/index.html`), ALLOW);
  assert.deepEqual(userNav("jav-local://otro-token/index.html"), OTHER);
  assert.deepEqual(userNav(`${local}/index.html`, { folderToken: null }), OTHER);
  // Su propia carpeta: sí.
  assert.deepEqual(sub(`${local}/img/a.png`, `${local}/index.html`), ALLOW);
  assert.deepEqual(sub(`${local}/otra.html`, `${local}/index.html`, "subFrame"), ALLOW);
  // Subrecursos hacia loopback o red privada: no (clase de origen `public`).
  assert.deepEqual(sub("http://localhost:3000/", `${local}/index.html`, "xhr"), OTHER);
  assert.deepEqual(sub("http://192.168.1.10/", `${local}/index.html`, "xhr"), OTHER);
  assert.deepEqual(sub("http://127.0.0.1:4573/api/rpc", `${local}/index.html`, "xhr"), JAVB);
  assert.deepEqual(sub("https://cdn.ejemplo.com/a.css", `${local}/index.html`, "stylesheet", { "cdn.ejemplo.com": ["93.184.216.34"] }), ALLOW);
  // Una web que conoce el token no lee la carpeta.
  assert.deepEqual(sub(`${local}/secreto.txt`, PUB_PAGE, "xhr"), OTHER);
  assert.deepEqual(sub(`${local}/secreto.txt`, "http://localhost:3000", "xhr"), OTHER);
  // Ni otro token desde la carpeta abierta, ni `file:`.
  assert.deepEqual(sub("jav-local://otro-token/x.png", `${local}/index.html`), OTHER);
  assert.deepEqual(sub("file:///etc/passwd", `${local}/index.html`), OTHER);
});

test("sin escalada: la clase del que pide es la más estricta conocida", () => {
  // Iframe local dentro de una pública: el origen dice loopback, pero el padre de un `about:blank` manda si es más estricto.
  const pub = frame(PUB_PAGE + "/");
  const blank = frame("about:blank", pub);
  assert.deepEqual(
    decideRequest({ id: 3, url: "http://localhost:3000/x", resourceType: "xhr", initiatorOrigin: "null", frame: blank }, ctx()),
    OTHER,
  );
  // Origen opaco (iframe sandbox, data:) cuenta como público.
  assert.deepEqual(
    decideRequest({ id: 4, url: "http://192.168.1.10/", resourceType: "image", initiatorOrigin: "null", frame: frame("http://192.168.1.10/") }, ctx()),
    OTHER,
  );
  // Navegación de un iframe: la pide su padre (público), no el propio marco.
  assert.deepEqual(
    decideRequest({ id: 5, url: "http://localhost:3000/", resourceType: "subFrame", initiatorOrigin: new URL(PUB_PAGE).origin, frame: frame("about:blank", pub) }, ctx()),
    OTHER,
  );
  // Iframe que ya estaba en localhost dentro de una pública y navega sin `initiatorOrigin`: cuenta su padre.
  assert.deepEqual(
    decideRequest({ id: 51, url: "http://localhost:3001/", resourceType: "subFrame", frame: frame("http://localhost:3000/", pub) }, ctx()),
    OTHER,
  );
  // Documento cuyo nombre no resolvió: público, nunca más.
  assert.deepEqual(sub("http://localhost:3000/api", "https://roto.test/", "xhr", { "roto.test": [] }), OTHER);
  // Sin ningún dato del que pide (no es la persona): público.
  assert.deepEqual(decideRequest({ id: 6, url: "http://localhost:3000/", resourceType: "mainFrame" }, ctx()), OTHER);
  // `location =` desde una pública a localhost: no es la persona.
  assert.deepEqual(
    decideRequest({ id: 7, url: "http://localhost:3000/", resourceType: "mainFrame", initiatorOrigin: new URL(PUB_PAGE).origin, frame: pub }, ctx({ userNavigation: "http://localhost:3000/" })),
    OTHER,
  );
  // Desde localhost a la red local de la misma máquina sí.
  assert.deepEqual(sub("http://localhost:3001/api", "http://localhost:3000/", "xhr"), ALLOW);
  // Documento con nombre aún sin resolver: se pide el nombre del documento antes de decidir.
  assert.deepEqual(sub("http://localhost:3000/api", "https://app.ejemplo.com/", "xhr"), { resolve: "app.ejemplo.com" });
  assert.deepEqual(sub("http://localhost:3000/api", "https://app.ejemplo.com/", "xhr", { "app.ejemplo.com": ["93.184.216.34"] }), OTHER);
  assert.deepEqual(sub("http://localhost:3000/api", "http://dev.test/", "xhr", { "dev.test": ["127.0.0.1"] }), ALLOW);
  // Un `WebFrameMain` destruido no rompe la decisión.
  const dead = Object.defineProperty({ parent: null }, "url", {
    get() {
      throw new Error("destruido");
    },
  }) as CaptureRequestDetails["frame"];
  assert.deepEqual(decideRequest({ id: 8, url: "http://localhost:3000/", resourceType: "xhr", initiatorOrigin: new URL(PUB_PAGE).origin, frame: dead }, ctx()), OTHER);
  // Una redirección de una navegación de la persona hereda la clase del destino anterior.
  assert.deepEqual(
    decideRequest({ id: 9, url: "http://localhost:3000/", resourceType: "mainFrame" }, ctx({ userNavigation: "http://localhost:3000/", redirectClass: "public" })),
    OTHER,
  );
});

test("esquemas que no son red y URLs rotas", () => {
  for (const url of ["javascript:alert(1)", "chrome://settings", "devtools://devtools/x", "data:text/html,<p>x</p>", "no es una url", ""]) {
    assert.deepEqual(userNav(url), OTHER, url);
  }
  assert.deepEqual(userNav("about:blank"), ALLOW);
  assert.deepEqual(sub("data:image/png;base64,AAAA", PUB_PAGE), ALLOW);
});

test("DevTools de la vista (F4-T8): su interfaz carga en la misma sesión; nada más usa devtools:", () => {
  const FRONT = "devtools://devtools/bundled/devtools_app.html?remoteBase=x&experiments=true";
  // La carga que empieza el navegador en el `webContents` de DevTools: sin `initiatorOrigin` ni anuncio.
  assert.deepEqual(decideRequest({ id: 7, url: FRONT, resourceType: "mainFrame", frame: frame("") }, ctx()), ALLOW);
  // Lo que pide la propia interfaz.
  assert.deepEqual(decideRequest({ id: 8, url: "devtools://devtools/bundled/entrypoints/main/main.js", resourceType: "script", initiatorOrigin: "devtools://devtools" }, ctx()), ALLOW);
  // Una página nunca: ni como subrecurso, ni como iframe, ni como redirección, ni por un window.open anunciado.
  assert.deepEqual(sub(FRONT, PUB_PAGE, "subFrame"), OTHER);
  assert.deepEqual(sub("devtools://devtools/bundled/x.js", "http://127.0.0.1:3000/", "script"), OTHER);
  assert.deepEqual(decideRequest({ id: 7, url: FRONT, resourceType: "mainFrame" }, ctx({ redirectClass: "public" })), OTHER);
  assert.deepEqual(decideRequest({ id: 7, url: FRONT, resourceType: "mainFrame", initiatorOrigin: "null" }, ctx()), OTHER);
  assert.deepEqual(decideRequest({ id: 7, url: FRONT, resourceType: "mainFrame" }, ctx({ openedNavigation: { url: FRONT, openers: [PUB_PAGE] } })), OTHER);
  // Otro host del esquema y otro iniciador con el mismo aspecto: bloqueados.
  assert.deepEqual(decideRequest({ id: 9, url: "devtools://theme/colors.css", resourceType: "mainFrame" }, ctx()), OTHER);
  assert.deepEqual(decideRequest({ id: 9, url: "devtools://devtools/x.js", resourceType: "script", initiatorOrigin: "devtools://devtools.evil" }, ctx()), OTHER);
});

// ── installCaptureNet con una sesión falsa ────────────────────────────────────────────────────────────────

function fakeSession() {
  const calls: Array<{ filter: { urls: string[] }; listener: CaptureNetListener | null }> = [];
  const session: CaptureNetSession = {
    webRequest: { onBeforeRequest: (filter, listener) => void calls.push({ filter, listener }) },
  };
  const active = () => calls.at(-1)?.listener ?? null;
  const send = (details: CaptureRequestDetails) =>
    new Promise<{ cancel?: boolean }>((done) => {
      const l = active();
      assert.ok(l, "sin oyente");
      l(details, done);
    });
  return { session, calls, send };
}

test("installCaptureNet: un solo onBeforeRequest con <all_urls> y una segunda instalación falla", () => {
  const { session, calls } = fakeSession();
  const net = installCaptureNet(session, { live: live(), editorOrigin: EDITOR }, { lookup: async () => [] });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]!.filter, { urls: ["<all_urls>"] });
  assert.equal(calls[0]!.filter.urls.includes("<all_urls>"), true);
  assert.throws(() => installCaptureNet(session, { live: live(), editorOrigin: EDITOR }, { lookup: async () => [] }), /ya tiene/);
  assert.equal(calls.length, 1);
  net.dispose();
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.listener, null);
  // Tras quitarlo, se puede volver a instalar (una vista nueva con la misma partición persistente).
  installCaptureNet(session, { live: live(), editorOrigin: EDITOR }, { lookup: async () => [] }).dispose();
});

test("installCaptureNet: navegación de la persona, DNS inyectado, caché y fallo cerrado", async () => {
  const { session, send } = fakeSession();
  const looked: string[] = [];
  const answers: Record<string, string[] | Error> = { "ejemplo.com": ["93.184.216.34"], "jav.test": ["127.0.0.1"], "roto.test": new Error("sin red") };
  const blocks: string[] = [];
  const logs: string[] = [];
  const net = installCaptureNet(
    session,
    { live: live(), editorOrigin: EDITOR },
    {
      lookup: async (h) => {
        looked.push(h);
        const a = answers[h];
        if (a instanceof Error) throw a;
        return a ?? [];
      },
      onBlock: (k) => blocks.push(k),
      log: (c) => logs.push(c),
    },
  );
  try {
    // Sin anuncio, una navegación del navegador a localhost cuenta como pública → bloqueada.
    assert.deepEqual(await send({ id: 10, url: "http://localhost:3000/", resourceType: "mainFrame" }), { cancel: true });
    net.userNavigation("http://localhost:3000/#x");
    assert.deepEqual(await send({ id: 11, url: "http://localhost:3000/", resourceType: "mainFrame" }), {});
    // El anuncio se gasta.
    assert.deepEqual(await send({ id: 12, url: "http://localhost:3000/", resourceType: "mainFrame" }), { cancel: true });

    net.userNavigation("https://ejemplo.com/");
    assert.deepEqual(await send({ id: 13, url: "https://ejemplo.com/", resourceType: "mainFrame" }), {});
    assert.deepEqual(await send({ id: 14, url: "https://ejemplo.com/a.png", resourceType: "image", initiatorOrigin: "https://ejemplo.com", frame: frame("https://ejemplo.com/") }), {});
    assert.equal(looked.filter((h) => h === "ejemplo.com").length, 1, "caché de DNS");

    net.userNavigation("http://jav.test:4573/");
    assert.deepEqual(await send({ id: 15, url: "http://jav.test:4573/", resourceType: "mainFrame" }), { cancel: true });
    net.userNavigation("http://roto.test/");
    assert.deepEqual(await send({ id: 16, url: "http://roto.test/", resourceType: "mainFrame" }), { cancel: true });
    // Los fallos no se guardan: se vuelve a preguntar.
    net.userNavigation("http://roto.test/");
    await send({ id: 17, url: "http://roto.test/", resourceType: "mainFrame" });
    assert.equal(looked.filter((h) => h === "roto.test").length, 2);

    // Redirección de una navegación de la persona a una pública → la vuelta a localhost ya no es suya.
    net.userNavigation("https://ejemplo.com/r");
    assert.deepEqual(await send({ id: 18, url: "https://ejemplo.com/r", resourceType: "mainFrame" }), {});
    assert.deepEqual(await send({ id: 18, url: "http://localhost:3000/", resourceType: "mainFrame" }), { cancel: true });

    // WebSocket al servidor de Jav desde una página local.
    assert.deepEqual(
      await send({ id: 19, url: `ws://127.0.0.1:${REAL_PORT}/ws`, resourceType: "webSocket", initiatorOrigin: "http://localhost:3000", frame: frame("http://localhost:3000/") }),
      { cancel: true },
    );
    assert.ok(blocks.includes("jav") || blocks.includes("other"));
    assert.ok(logs.includes("captureNet:dnsFail"));
    assert.ok(logs.every((l) => /^captureNet:[a-zA-Z:]+$/.test(l)), "el registro solo lleva códigos");
  } finally {
    net.dispose();
  }
});

test("installCaptureNet: carpeta abierta y el canario de la URL nunca sale por el registro ni el aviso", async () => {
  const { session, send } = fakeSession();
  const out: string[] = [];
  const net = installCaptureNet(session, { live: live(), editorOrigin: EDITOR }, { lookup: async () => [], onBlock: (k) => out.push(k), log: (c) => out.push(c) });
  try {
    const page = `jav-local://${TOKEN}/index.html`;
    net.userNavigation(page);
    assert.deepEqual(await send({ id: 20, url: page, resourceType: "mainFrame" }), { cancel: true }, "sin carpeta abierta");
    net.setFolderToken(TOKEN);
    net.userNavigation(page);
    assert.deepEqual(await send({ id: 21, url: page, resourceType: "mainFrame" }), {});
    const fromLocal = { initiatorOrigin: `jav-local://${TOKEN}`, frame: frame(page) };
    assert.deepEqual(await send({ id: 22, url: `jav-local://${TOKEN}/a.png`, resourceType: "image", ...fromLocal }), {});
    assert.deepEqual(await send({ id: 23, url: `http://localhost:3000/?q=${CANARIO}`, resourceType: "xhr", ...fromLocal }), { cancel: true });
    assert.deepEqual(await send({ id: 24, url: `http://192.168.1.10/${CANARIO}`, resourceType: "image", ...fromLocal }), { cancel: true });
    assert.deepEqual(await send({ id: 25, url: `jav-local://otro-token/${CANARIO}`, resourceType: "image", ...fromLocal }), { cancel: true });
    net.setFolderToken(null);
    assert.deepEqual(await send({ id: 26, url: `jav-local://${TOKEN}/a.png`, resourceType: "image", ...fromLocal }), { cancel: true });
    assert.equal(out.join("\n").includes(CANARIO), false);
    assert.equal(out.join("\n").includes(TOKEN), false);
  } finally {
    net.dispose();
  }
});

test("installCaptureNet: un lookup colgado se corta al tope y queda bloqueado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { session, send } = fakeSession();
  const net = installCaptureNet(session, { live: live(), editorOrigin: EDITOR }, { lookup: () => new Promise<string[]>(() => {}) });
  try {
    net.userNavigation("http://colgado.test/");
    const p = send({ id: 30, url: "http://colgado.test/", resourceType: "mainFrame" });
    await Promise.resolve();
    t.mock.timers.tick(CAPTURE_NET_LIMITS.lookupMs);
    assert.deepEqual(await p, { cancel: true });
  } finally {
    net.dispose();
  }
});

test("installCaptureNet: un anuncio caducado no vale", async () => {
  let clock = 1000;
  const { session, send } = fakeSession();
  const net = installCaptureNet(session, { live: live(), editorOrigin: EDITOR }, { lookup: async () => [], now: () => clock });
  try {
    net.userNavigation("http://localhost:3000/");
    clock += CAPTURE_NET_LIMITS.userNavMs + 1;
    assert.deepEqual(await send({ id: 40, url: "http://localhost:3000/", resourceType: "mainFrame" }), { cancel: true });
  } finally {
    net.dispose();
  }
});

// Revisión de la ola 4A: el `window.open` que F4-T3 carga en la misma vista llega como navegación del marco principal
// sin `initiatorOrigin` ni anuncio. No hereda la clase del documento que se va (loopback): falla cerrado como `public`.
test("window.open cargado sin anuncio: cuenta como public, no como el documento que lo abre", () => {
  const opener = frame("http://localhost:3000/app");
  const open = (url: string, dns: Record<string, string[]> = {}) =>
    decideRequest({ id: 9, url, resourceType: "mainFrame", frame: opener }, ctx({}, dns));
  assert.deepEqual(open("http://localhost:3001/"), OTHER, "loopback desde una página loopback: bloqueado");
  assert.deepEqual(open("http://192.168.1.10:8080/"), OTHER, "red privada: bloqueada");
  assert.deepEqual(open("http://127.0.0.1:4573/"), JAVB);
  assert.deepEqual(open("https://ejemplo.com/", { "ejemplo.com": ["93.184.216.34"] }), ALLOW, "pública: permitida");
  // Con el anuncio de la persona la misma URL sí pasa: la diferencia es solo quién la pidió.
  assert.deepEqual(userNav("http://localhost:3001/"), ALLOW);
});
