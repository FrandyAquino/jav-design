/** Isolated real-Chrome proof for the tracked-link viewer. No editor or user documents. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { ShareStore } from "../src/server/share/store.ts";
import { createShareHandler } from "../src/server/http/share.ts";
import { createAccessPolicy } from "../src/server/http/access.ts";
import { SHARE_META_CSP } from "../src/core/export/shareHtml.ts";
import { createCdp } from "../src/server/web/cdp.ts";
import { findChrome } from "../src/server/web/chrome.ts";
import { assertSafePorts } from "./safePorts.ts";

const port = 4955;
assertSafePorts({ "analytics QA": port });
const chrome = findChrome(process.env, process.platform);
if (!chrome) throw new Error("Chrome no está disponible; no se ejecutó la comprobación.");
const tmp = await mkdtemp(join(tmpdir(), "jav-share-browser-"));
const out = resolve(".factory/shots/sprint13-analytics");
await mkdir(out, { recursive: true });
const shares = new ShareStore({ dir: join(tmp, "shares") });
await shares.init();
const font = (await readFile(new URL('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url))).toString('base64');
const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64" rx="12" fill="#2858bd"/></svg>');
const doc = (title: string, color: string) => `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}"><style>@font-face{font-family:QAInter;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:100 900}body{margin:0;padding:56px;background:${color};font-family:QAInter,system-ui}h1{font-size:56px}</style></head><body><h1>${title}</h1><p>Documento aislado de prueba</p><img id="embedded-image" src="${image}" alt="Imagen incorporada" width="96" height="64"><script>window.__scriptRan=true;parent.__escaped=true</script></body></html>`;
const record = await shares.create({ docId: "fixture", title: "Presentación de prueba", pages: 1, revision: "fixture", createdAt: new Date().toISOString(), fileName: "fixture.html" }, Buffer.from("<!doctype html><p>Descarga sin instrumentación</p>"), [{ name: "Portada", html: doc("Portada", "#e4ebff") }, { name: "Cierre", html: doc("Cierre", "#e1f2e6") }]);
const handler = createShareHandler(shares);
const access = createAccessPolicy(port, null);
const server = createServer((req, res) => {
  if (!access.isAllowedHost(req.headers.host)) { res.writeHead(421); res.end(); return; }
  void handler(req, res).catch(() => { res.writeHead(500); res.end(); });
});
await new Promise<void>((done, fail) => { server.once("error", fail); server.listen(port, "127.0.0.1", done); });
const child = spawn(chrome, ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${join(tmp, "chrome")}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-extensions", "--window-size=1280,900", "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const cdp = createCdp(child.stdio[3] as Writable, child.stdio[4] as Readable);
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const deadline = setTimeout(() => { child.kill("SIGKILL"); server.close(); }, 30_000);
try {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method: string, params: Record<string, unknown> = {}) => cdp.send(method, params, sessionId as string);
  const evaluate = async <T>(expression: string): Promise<T> => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return (result.result as { value: T }).value;
  };
  const waitFor = async (expression: string) => {
    for (let i = 0; i < 100; i++) { if (await evaluate<boolean>(expression)) return; await delay(50); }
    throw new Error(`No se cumplió: ${expression}`);
  };
  const shot = async (name: string) => { const { data } = await send("Page.captureScreenshot", { format: "png" }); await writeFile(join(out, `${name}.png`), Buffer.from(data as string, "base64")); };
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/s/${record.token}/view` });
  await send("Page.bringToFront");
  await waitFor("!!document.getElementById('start')");
  assert.equal((await shares.analyticsView(record.id)).views, 0);
  await shot("consent");
  await evaluate("document.getElementById('start').click()");
  await waitFor("document.getElementById('viewer').hidden === false && document.getElementById('design').srcdoc.length > 0");
  await delay(2400);
  const targets = await cdp.send('Target.getTargets');
  const iframe = (targets.targetInfos as Record<string, unknown>[]).find(target => target.type === 'iframe' && target.parentId === targetId);
  assert.ok(iframe, 'el diseño tiene su propio target opaco');
  const attachedFrame = await cdp.send('Target.attachToTarget', { targetId: iframe.targetId, flatten: true });
  const assetResult = await cdp.send('Runtime.evaluate', {
    expression: `(async()=>{await document.fonts.ready;return {imageWidth:document.getElementById('embedded-image').naturalWidth,fontLoaded:[...document.fonts].some(font=>font.family==='QAInter'&&font.status==='loaded'),hostileScriptRan:window.__scriptRan===true}})()`,
    awaitPromise: true, returnByValue: true,
  }, String(attachedFrame.sessionId));
  assert.equal(assetResult.exceptionDetails, undefined);
  const assets = (assetResult.result as { value: { imageWidth: number; fontLoaded: boolean; hostileScriptRan: boolean } }).value;
  assert.deepEqual(assets, { imageWidth: 96, fontLoaded: true, hostileScriptRan: false }, 'imagen y WOFF2 incorporados cargan sin habilitar scripts');
  await shot("frame-one");
  assert.equal(await evaluate("window.__escaped === undefined"), true);
  assert.equal(await evaluate("document.getElementById('design').contentDocument === null"), true, "opaque iframe cannot be read from parent");
  await evaluate("document.getElementById('picker').value='1';document.getElementById('picker').dispatchEvent(new Event('change'))");
  await delay(2400);
  await shot("frame-two");
  const view = await shares.analyticsView(record.id);
  assert.equal(view.views, 1);
  assert.ok(view.frames[0]!.milliseconds > 500, JSON.stringify(view));
  assert.ok(view.frames[1]!.milliseconds > 500, JSON.stringify(view));
  await evaluate("document.getElementById('design').style.display='none'");
  await delay(2200);
  const hidden = await shares.analyticsView(record.id);
  await delay(2200);
  assert.deepEqual(await shares.analyticsView(record.id), hidden, "a non-visible iframe does not accumulate time");
  await evaluate("document.getElementById('design').style.display='block'");
  await delay(200);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await shot("mobile");
  await send("Page.setWebLifecycleState", { state: "frozen" });
  await delay(200);
  const frozen = await shares.analyticsView(record.id);
  await delay(2200);
  assert.deepEqual(await shares.analyticsView(record.id), frozen, "frozen page does not accumulate time");
  await send("Page.setWebLifecycleState", { state: "active" });
  await shares.revoke(record.id);
  await delay(2300);
  assert.equal(await evaluate("document.getElementById('status').textContent.includes('se detuvieron')"), true);
  await shot("revoked");
  console.log(JSON.stringify({ passed: true, assets, statsBeforeFreeze: view, screenshots: out, scope: "Chrome aislado; consentimiento, dos frames, aislamiento opaco, pausa y revocación" }, null, 2));
} finally {
  clearTimeout(deadline); cdp.close(); child.kill("SIGKILL");
  await new Promise<void>((r) => { if (child.exitCode !== null || child.signalCode !== null) r(); else child.once("exit", () => r()); });
  server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r()));
  await rm(tmp, { recursive: true, force: true });
}
