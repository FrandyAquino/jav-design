import { type WebImportStep } from "../../../src/core/editorProtocol.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type ImporterLimits, createWebImporter } from "../../../src/server/web/importer.ts";
import { createNetPolicy } from "../../../src/server/web/netPolicy.ts";
import { type ChromeProcess, type LaunchOptions, launchChrome } from "../../../src/server/web/chrome.ts";
import { WebImportError } from "../../../src/server/web/types.ts";
import { type FakeScenario, alive, readFakeLog, writeFakeChrome } from "./fakeChrome.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const dir = mkdtempSync(join(tmpdir(), "jav-importer-test-"));
let server: Server;
let base = "";
const hits: { url: string; cookie?: string }[] = [];

before(async () => {
  server = createServer((req, res) => {
    hits.push({ url: req.url ?? "", ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}) });
    if (req.url === "/") return void (res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "s=1" }), res.end("<h1>hola</h1>"));
    if (req.url === "/slow.png") {
      setTimeout(() => { res.writeHead(200, { "content-type": "image/png" }); res.end(PNG); }, 450);
      return;
    }
    if (req.url === "/img.png") return void (res.writeHead(200, { "content-type": "image/png" }), res.end(PNG));
    if (req.url === "/redir-jav") return void (res.writeHead(302, { location: "http://127.0.0.1:4573/" }), res.end());
    if (req.url === "/redir-ok") return void (res.writeHead(302, { location: "/" }), res.end());
    if (req.url === "/json") return void (res.writeHead(200, { "content-type": "application/json" }), res.end("{}"));
    res.writeHead(404, { "content-type": "text/html" });
    res.end("no");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const FAST: Partial<ImporterLimits> = { idleMs: 20, settleMs: 300, selectorMs: 200, selectorPollMs: 20 };
let n = 0;

function treeFor(images: string[]): string {
  return JSON.stringify({
    v: 1,
    viewport: { w: 1440, h: 900 },
    page: { w: 1440, h: 900, measuredH: 900, bg: "rgb(255, 255, 255)" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 900 }, style: {}, children: [] },
    images,
    svgs: [],
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  });
}

function setup(scenario: Omit<FakeScenario, "log">, extra: { limits?: Partial<ImporterLimits>; chromePath?: string | null } = {}) {
  n += 1;
  const log = join(dir, `fake-${n}.log`);
  const tmpRoot = mkdtempSync(join(dir, `root-${n}-`));
  const path = writeFakeChrome(dir, { log, ...scenario }, `fake-${n}.mjs`);
  const policy = createNetPolicy({ javPorts: () => [], allowPrivate: false, selfAddresses: () => [] });
  const chromePath = extra.chromePath === undefined ? path : extra.chromePath;
  const importer = createWebImporter({
    policy,
    findChrome: () => chromePath,
    tmpRoot,
    limits: { ...FAST, ...extra.limits },
  });
  const started = () => readFakeLog(log).find((e) => e.start)?.start;
  const commands = () => readFakeLog(log).filter((e) => e.method);
  return { importer, log, tmpRoot, started, commands };
}

async function waitFor(fn: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
}

function assertCleaned(ctx: ReturnType<typeof setup>): void {
  assert.deepEqual(readdirSync(ctx.tmpRoot), [], "quedó un perfil jav-web-*");
  const start = ctx.started();
  if (start) {
    assert.equal(existsSync(start.env.HOME!), false);
    assert.equal(alive(start.pid), false, "el proceso sigue vivo");
  }
}

const code = (c: string) => (e: unknown) => e instanceof WebImportError && e.code === c;

test("importación completa: pasos en orden, red por el servidor, imágenes, popups, diálogos y limpieza", async () => {
  const smallData = `data:image/png;base64,${PNG.toString("base64")}`;
  const bigData = `data:image/png;base64,${Buffer.alloc(300).toString("base64")}`;
  const ctx = setup({
    popup: true,
    dialog: true,
    tree: treeFor([`${base}/img.png#x`, smallData, bigData, `${base}/nunca.png`]),
    subresources: [
      { url: `${base}/img.png`, type: "Image" },
      { url: "http://127.0.0.1:9/x.js", type: "Script" }, // otro origen
      { url: `${base}/ws`, type: "WebSocket" },
      { url: `${base}/img.png`, type: "Image", method: "POST" },
      { url: `${base}/iframe`, type: "Document", frame: "F2" },
    ],
  }, { limits: { maxDataImage: 200 } });
  const steps: WebImportStep[] = [];
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "mobile" }, { onStep: (s) => steps.push(s) });
  assert.deepEqual(steps, ["launch", "load", "settle", "extract", "images"]);
  assert.equal(cap.origin, base);
  assert.equal(cap.blocked, 4);
  assert.equal(JSON.parse(cap.tree).v, 1);
  assert.deepEqual([...cap.images.keys()], [0, 1]);
  assert.deepEqual(Buffer.from(cap.images.get(0)!.bytes), PNG);
  assert.equal(cap.images.get(0)!.contentType, "image/png");
  assert.deepEqual(Buffer.from(cap.images.get(1)!.bytes), PNG);
  assert.equal(ctx.importer.busy(), false);

  const cmds = ctx.commands();
  const has = (m: string, pred: (p: Record<string, unknown>) => boolean = () => true) => cmds.some((c) => c.method === m && pred(c.params ?? {}));
  assert.ok(has("Browser.setDownloadBehavior", (p) => p.behavior === "deny"));
  assert.ok(has("Target.closeTarget", (p) => p.targetId === "T2"), "el popup no se cerró");
  assert.ok(has("Page.handleJavaScriptDialog", (p) => p.accept === false));
  assert.ok(has("Fetch.enable", (p) => JSON.stringify(p.patterns) === JSON.stringify([{ urlPattern: "*", requestStage: "Request" }])));
  assert.ok(has("Emulation.setDeviceMetricsOverride", (p) => p.width === 390 && p.height === 844 && p.mobile === true));
  assert.ok(has("Emulation.setUserAgentOverride", (p) => /Chrome\/131\.0\.6778\.0 Mobile/.test(String(p.userAgent))));
  assert.ok(has("Page.createIsolatedWorld"));
  assert.ok(has("Runtime.evaluate", (p) => String(p.expression).length > 0));
  const fulfilled = cmds.filter((c) => c.method === "Fetch.fulfillRequest");
  assert.equal(fulfilled.length, 2); // documento + imagen
  for (const f of fulfilled) {
    const names = (f.params!.responseHeaders as { name: string }[]).map((h) => h.name);
    assert.equal(names.includes("set-cookie"), false);
  }
  assert.equal(cmds.filter((c) => c.method === "Fetch.failRequest").length, 4);
  // El servidor de la página solo vio lo permitido, sin cookies; ni el iframe ni el POST ni el WebSocket.
  assert.deepEqual(hits.filter((h) => !h.url.startsWith("/redir")).map((h) => h.url).slice(-2), ["/", "/img.png"]);
  assert.equal(hits.some((h) => h.cookie), false);
  // Nunca un puerto de depuración ni sin sandbox.
  const argv = ctx.started()!.argv;
  assert.ok(argv.includes("--remote-debugging-pipe"));
  assert.equal(argv.some((a) => /remote-debugging-port|no-sandbox/.test(a)), false);
  assertCleaned(ctx);
});

test("env del navegador sin variables del servidor", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-secreto";
  process.env.JAV_PORT = "4573";
  try {
    const ctx = setup({ tree: treeFor([]) });
    await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
    const env = ctx.started()!.env;
    assert.equal(env.ANTHROPIC_API_KEY, undefined);
    assert.equal(env.JAV_PORT, undefined);
    assert.deepEqual(Object.keys(env).filter((k) => !["HOME", "TMPDIR", "LANG", "PATH", "__CF_USER_TEXT_ENCODING"].includes(k)), []);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.JAV_PORT;
  }
});

test("candado: una importación a la vez; cancelar mata el proceso y borra el perfil", async () => {
  const ctx = setup({ hangNavigate: true });
  const ac = new AbortController();
  const first = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, { signal: ac.signal });
  first.catch(() => {});
  assert.equal(ctx.importer.busy(), true);
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("busy"));
  await waitFor(() => ctx.commands().some((c) => c.method === "Page.navigate"));
  ac.abort();
  await assert.rejects(first, code("canceled"));
  assert.equal(ctx.importer.busy(), false);
  assertCleaned(ctx);
});

/** Dos Chrome falsos (el primero se cuelga, el segundo importa) y un `launch` que mira el estado al arrancar. */
function cancelSetup(opts: { slowKillMs?: number; slowLaunchMs?: number; limits?: Partial<ImporterLimits> } = {}) {
  n += 1;
  const tmpRoot = mkdtempSync(join(dir, `root-${n}-`));
  const logs = [join(dir, `fake-${n}-a.log`), join(dir, `fake-${n}-b.log`)];
  const paths = [
    writeFakeChrome(dir, { log: logs[0]!, hangNavigate: true }, `fake-${n}-a.mjs`),
    writeFakeChrome(dir, { log: logs[1]!, tree: treeFor([]) }, `fake-${n}-b.mjs`),
  ];
  let next = 0;
  const atLaunch: { profiles: string[]; firstAlive: boolean }[] = [];
  const launch = async (o: LaunchOptions): Promise<ChromeProcess> => {
    const first = readFakeLog(logs[0]!).find((e) => e.start)?.start;
    atLaunch.push({ profiles: readdirSync(tmpRoot), firstAlive: first ? alive(first.pid) : false });
    const proc = await launchChrome(o);
    if (opts.slowLaunchMs) await new Promise((r) => setTimeout(r, opts.slowLaunchMs));
    if (!opts.slowKillMs) return proc;
    const kill = proc.kill;
    return { ...proc, kill: async () => (await new Promise((r) => setTimeout(r, opts.slowKillMs)), kill()) };
  };
  const importer = createWebImporter({
    policy: createNetPolicy({ javPorts: () => [], allowPrivate: false, selfAddresses: () => [] }),
    findChrome: () => paths[Math.min(next++, 1)]!,
    tmpRoot,
    limits: { ...FAST, ...opts.limits },
    launch,
  });
  const navigated = () => readFakeLog(logs[0]!).some((e) => e.method === "Page.navigate");
  const pids = () => logs.map((l) => readFakeLog(l).find((e) => e.start)?.start?.pid).filter((p) => p !== undefined);
  return { importer, tmpRoot, atLaunch, navigated, pids };
}

test("tras cancelar, una importación nueva espera a que la anterior limpie (nunca dos Chrome) en vez de «ocupado»", async () => {
  const ctx = cancelSetup({ slowKillMs: 300 });
  const ac = new AbortController();
  const first = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, { signal: ac.signal });
  first.catch(() => {});
  await waitFor(ctx.navigated);
  ac.abort();
  // Abortada y limpiando: no cuenta como ocupada (webRpc mira `busy()` antes de llamar).
  assert.equal(ctx.importer.busy(), false);
  const second = await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  await assert.rejects(first, code("canceled"));
  assert.equal(JSON.parse(second.tree).v, 1);
  assert.equal(ctx.atLaunch.length, 2);
  assert.deepEqual(ctx.atLaunch[1], { profiles: [], firstAlive: false }, "la nueva arrancó con la anterior viva o su perfil sin borrar");
  assert.deepEqual(readdirSync(ctx.tmpRoot), []);
  for (const pid of ctx.pids()) assert.equal(alive(pid), false);
});

test("una nueva cancelada mientras espera a la que limpia no toma el candado: la siguiente en espera importa", async () => {
  const ctx = cancelSetup({ slowKillMs: 300 });
  const ac = new AbortController();
  const first = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, { signal: ac.signal });
  first.catch(() => {});
  await waitFor(ctx.navigated);
  ac.abort();
  const ac2 = new AbortController();
  const second = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, { signal: ac2.signal });
  second.catch(() => {});
  const third = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  ac2.abort();
  await assert.rejects(second, code("canceled"));
  const res = await third;
  assert.equal(JSON.parse(res.tree).v, 1);
  await assert.rejects(first, code("canceled"));
  assert.equal(ctx.atLaunch.length, 2, "la cancelada en espera no arrancó Chrome");
  assert.deepEqual(readdirSync(ctx.tmpRoot), []);
  for (const pid of ctx.pids()) assert.equal(alive(pid), false);
});

test("cancelar mientras arranca Chrome: el que llega tarde se mata antes de soltar el candado", async () => {
  const ctx = cancelSetup({ slowLaunchMs: 300 });
  const ac = new AbortController();
  const first = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, { signal: ac.signal });
  first.catch(() => {});
  await waitFor(() => ctx.atLaunch.length === 1);
  ac.abort();
  await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  await assert.rejects(first, code("canceled"));
  assert.deepEqual(ctx.atLaunch[1], { profiles: [], firstAlive: false });
  assert.deepEqual(readdirSync(ctx.tmpRoot), []);
  for (const pid of ctx.pids()) assert.equal(alive(pid), false);
});

test("si la cancelada tarda más que el tope de espera, la nueva responde «ocupado»; sin cancelar, «ocupado» al momento", async () => {
  const ctx = cancelSetup({ slowKillMs: 800, limits: { cancelWaitMs: 100 } });
  const ac = new AbortController();
  const first = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, { signal: ac.signal });
  first.catch(() => {});
  await waitFor(ctx.navigated);
  const t0 = Date.now();
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("busy"));
  assert.ok(Date.now() - t0 < 80, "sin cancelar no espera");
  ac.abort();
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("busy"));
  await assert.rejects(first, code("canceled"));
  assert.equal(ctx.atLaunch.length, 1, "nunca arrancó un segundo Chrome");
  assert.deepEqual(readdirSync(ctx.tmpRoot), []);
  for (const pid of ctx.pids()) assert.equal(alive(pid), false);
});

test("reloj total (45 s, aquí acortado): tiempo agotado mata y borra", async () => {
  const ctx = setup({ hangNavigate: true }, { limits: { totalMs: 300 } });
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), (e: unknown) => {
    assert.ok(e instanceof WebImportError);
    assert.equal(e.code, "timeout");
    assert.equal(e.message, "la importación superó el tiempo máximo (45 s)");
    return true;
  });
  assertCleaned(ctx);
});

test("navegación de más de 15 s (acortado) → navTimeout", async () => {
  const ctx = setup({ hangNavigate: true }, { limits: { navMs: 200 } });
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("navTimeout"));
  assertCleaned(ctx);
});

test("si matar el navegador falla al limpiar, el motivo real (navTimeout) no se tapa", async () => {
  n += 1;
  const tmpRoot = mkdtempSync(join(dir, `root-${n}-`));
  const path = writeFakeChrome(dir, { log: join(dir, `fake-${n}.log`), hangNavigate: true }, `fake-${n}.mjs`);
  const importer = createWebImporter({
    policy: createNetPolicy({ javPorts: () => [], allowPrivate: false, selfAddresses: () => [] }),
    findChrome: () => path,
    tmpRoot,
    limits: { ...FAST, navMs: 200 },
    launch: async (o) => {
      const proc = await launchChrome(o);
      const kill = proc.kill;
      return { ...proc, kill: async () => (await kill(), Promise.reject(new Error("kill falló"))) };
    },
  });
  await assert.rejects(importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("navTimeout"));
  assert.equal(importer.busy(), false);
});

test("el proceso falla al arrancar → crashed y sin perfil", async () => {
  const ctx = setup({ exitAtStart: true });
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("crashed"));
  assertCleaned(ctx);
  const missing = setup({}, { chromePath: join(dir, "no-existe") });
  await assert.rejects(missing.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("crashed"));
  assertCleaned(missing);
});

test("sin Chrome → chromeMissing; URL prohibida → url sin lanzar nada", async () => {
  const none = setup({}, { chromePath: null });
  await assert.rejects(none.importer.capture({ url: `${base}/`, device: "desktop" }, {}), (e: unknown) => {
    assert.ok(e instanceof WebImportError && e.code === "chromeMissing");
    assert.match(e.message, /CHROME_PATH/);
    return true;
  });
  const ctx = setup({});
  for (const url of ["file:///etc/passwd", "http://localhost:4573/", "http://169.254.169.254/", "http://0.0.0.0:3000/"]) {
    await assert.rejects(ctx.importer.capture({ url, device: "desktop" }, {}), code("url"));
  }
  assert.equal(ctx.started(), undefined, "se lanzó el navegador para una URL prohibida");
});

test("documento: redirección a Jav, 404 y no-HTML", async () => {
  const redir = setup({ tree: treeFor([]) });
  await assert.rejects(redir.importer.capture({ url: `${base}/redir-jav`, device: "desktop" }, {}), (e: unknown) => {
    assert.ok(e instanceof WebImportError && e.code === "redirect");
    assert.equal(e.message, "la página redirige a una dirección no permitida");
    return true;
  });
  assertCleaned(redir);
  const ok = setup({ tree: treeFor([]) });
  const cap = await ok.importer.capture({ url: `${base}/redir-ok`, device: "desktop" }, {});
  assert.equal(cap.origin, base);
  const notFound = setup({ tree: treeFor([]) });
  await assert.rejects(notFound.importer.capture({ url: `${base}/falta`, device: "desktop" }, {}), (e: unknown) => {
    assert.ok(e instanceof WebImportError && e.code === "status");
    assert.equal(e.message, "la página respondió con el error 404");
    return true;
  });
  const json = setup({ tree: treeFor([]) });
  await assert.rejects(json.importer.capture({ url: `${base}/json`, device: "desktop" }, {}), code("notHtml"));
  assertCleaned(json);
});

test("selector inválido, sin coincidencia e invisible", async () => {
  const invalid = setup({ probe: "invalid", tree: treeFor([]) });
  await assert.rejects(invalid.importer.capture({ url: `${base}/`, device: "desktop", selector: "##x\n" }, {}), (e: unknown) => {
    assert.ok(e instanceof WebImportError && e.code === "selectorInvalid");
    assert.equal(e.message, "el selector «##x» no es válido");
    return true;
  });
  const missing = setup({ probe: "missing", tree: treeFor([]) });
  await assert.rejects(missing.importer.capture({ url: `${base}/`, device: "desktop", selector: "#precios" }, {}), code("selectorMissing"));
  const empty = setup({ probe: "empty", tree: treeFor([]) });
  await assert.rejects(empty.importer.capture({ url: `${base}/`, device: "desktop", selector: "#precios" }, {}), (e: unknown) => {
    assert.ok(e instanceof WebImportError && e.code === "selectorEmpty");
    assert.equal(e.message, "el elemento «#precios» no se ve (mide 0 × 0)");
    return true;
  });
  assertCleaned(empty);
});

test("árbol de más de 4 MB → tooComplex", async () => {
  const ctx = setup({ treeSize: 4_000_001 });
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("tooComplex"));
  assertCleaned(ctx);
});

test("mensaje CDP de más de 16 MB → se mata el navegador", async () => {
  const ctx = setup({ huge: true });
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("tooComplex"));
  assertCleaned(ctx);
});

test("dispose() aborta la importación en curso y limpia", async () => {
  const ctx = setup({ hangNavigate: true });
  const run = ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  run.catch(() => {});
  await waitFor(() => ctx.commands().some((c) => c.method === "Page.navigate"));
  await ctx.importer.dispose();
  await assert.rejects(run, code("canceled"));
  assertCleaned(ctx);
  await assert.rejects(ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {}), code("busy"));
});

test("una imagen solicitada antes de DOMContentLoaded llega aunque supere el plazo de estabilización", async () => {
  const url = base + "/slow.png";
  const ctx = setup({ tree: treeFor([url]), subresources: [{ url, type: "Image" }] }, { limits: { settleMs: 100 } });
  const capture = await ctx.importer.capture({ url: base, device: "desktop" }, {});
  assert.deepEqual(Buffer.from(capture.images.get(0)!.bytes), PNG);
  assertCleaned(ctx);
});
