import assert from "node:assert/strict";
import { test } from "node:test";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { captureProposal, proposalHtml, checkProposalSize } from "../../../src/server/export/proposalRenderer.ts";
import type { CdpClient, CdpParams } from "../../../src/server/web/cdp.ts";
import type { ChromeProcess } from "../../../src/server/web/chrome.ts";
import { mkdtemp, mkdir, rm, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoogleFontCache, fontFileId } from "../../../src/server/storage/fontCache.ts";
const doc = (): JavDocument => ({ format: "jav", version: 2, name: "Preview", variables: {}, pages: [{ id: "page", name: "Page", children: [{ id: "root", type: "frame", width: 320, height: 240, fill: "#ffffff", children: [{ id: "text", type: "text", text: "<script>alert(1)</script>", color: "#111111", fontSize: 16 }] }] }], meta: { createdWith: "Jav Design", createdAt: "2026-01-01", updatedAt: "2026-01-01" } });
const signal = () => new AbortController().signal;

test("cache real fría y vencida: una propuesta no descarga CSS ni woff2", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-preview-fonts-"));
  let requests = 0;
  const fonts = new GoogleFontCache({ dir, offline: false, fetch: async () => { requests++; return new Response("", { status: 503 }); } });
  const input = doc(); input.pages[0]!.children[0]!.children![0]!.fontFamily = "Roboto";
  try {
    const cold = await proposalHtml(input, "root", signal(), fonts.cacheOnly());
    assert.equal(requests, 0, "caché fría sin red");
    assert.ok(cold.limitations.some(message => message.includes("fuente de reserva")));
    await mkdir(join(dir, "css"), { recursive: true });
    await mkdir(join(dir, "files"), { recursive: true });
    const url = "https://fonts.gstatic.com/s/roboto/v1/test.woff2";
    const id = fontFileId(url);
    const file = join(dir, "css", "roboto.css");
    await writeFile(file, `@font-face{font-family:'Roboto';font-style:normal;font-weight:400;src:url('/api/fonts/google/files/${id}.woff2') format('woff2');}`);
    await utimes(file, new Date(1), new Date(1));
    await writeFile(join(dir, "files", `${id}.url`), url);
    const stale = await proposalHtml(input, "root", signal(), fonts.cacheOnly());
    assert.equal(requests, 0, "CSS vencido y woff2 ausente no activan descarga");
    assert.ok(stale.limitations.some(message => message.includes("fuente de reserva")));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("HTML real reutiliza exportación, escapa texto, elimina navegación y solo lee fuentes offline", async () => {
  const input = doc(); input.pages[0]!.children[0]!.href = "http://127.0.0.1:4573/api/rpc";
  input.pages[0]!.children[0]!.children!.push({ id: "icon", type: "icon", icon: "home", width: 24, height: 24 });
  const before = JSON.stringify(input); let reads = 0;
  const result = await proposalHtml(input, "root", signal(), { cacheOnly: true, css: async (_slug, preview) => { assert.equal(preview, false); reads++; return { reason: "offline" }; }, file: async () => { throw new Error("No hay archivo en caché"); } });
  assert.equal(JSON.stringify(input), before); assert.ok(reads > 0);
  assert.match(result.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(result.html, /<script|href=|https?:\/\/127/);
  assert.match(result.html, /default-src 'none'/); assert.match(result.html, /<svg/);
  assert.ok(result.limitations.some(x => x.includes("fuente de reserva")));
});

test("contenido remoto y cuotas fallan explícitamente, no se recortan silenciosamente", async () => {
  const remote = doc(); remote.pages[0]!.children[0]!.children!.push({ id: "img", type: "image", src: "https://example.com/a.png", width: 20, height: 20 });
  await assert.rejects(proposalHtml(remote, "root", signal()), /sin red/);
  const large = doc(); large.pages[0]!.children[0]!.width = 2049;
  await assert.rejects(proposalHtml(large, "root", signal()), /tamaño fijo/);
  const many = doc(); many.pages[0]!.children[0]!.children = Array.from({ length: 1501 }, (_, i) => ({ id: `n${i}`, type: "rect" }));
  await assert.rejects(proposalHtml(many, "root", signal()), /nodos renderizados/);
  many.pages[0]!.children = Array.from({ length: 10001 }, (_, i) => ({ id: `n${i}`, type: "rect" }));
  assert.throws(() => checkProposalSize(many), /nodos/);
  const abort = new AbortController(); abort.abort(new Error("cancelado"));
  await assert.rejects(proposalHtml(doc(), "root", abort.signal), /cancelado/);
});

function fakeBrowser(failAt?: string, rootHeight = 120) {
  let kills = 0, closes = 0;
  const calls: { method: string; params: CdpParams }[] = [];
  let pendingReject: ((error: Error) => void) | undefined;
  const chrome: ChromeProcess = { child: {} as ChildProcess, profile: "temporary", input: new PassThrough(), output: new PassThrough(), sink: { port: 0, hits: () => 0, close: async () => {} }, exited: new Promise(() => {}), kill: async () => { kills++; } };
  const client: CdpClient = {
    async send(method, params = {}) {
      calls.push({ method, params });
      if (method === failAt) throw new Error("falló navegador");
      if (method === "Target.createBrowserContext") return { browserContextId: "ctx" };
      if (method === "Target.createTarget") return { targetId: "target" };
      if (method === "Target.attachToTarget") return { sessionId: "session" };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame" } } };
      if (method === "Runtime.evaluate") {
        const measure = params.expression === "document.body.firstElementChild.offsetHeight";
        return { result: { value: measure ? rootHeight : true } };
      }
      if (method === "Page.captureScreenshot") {
        if (failAt === "hang") return new Promise((_resolve, reject) => { pendingReject = reject; });
        return { data: "cGl4ZWxz" };
      }
      return {};
    },
    on: () => () => {}, close: () => { closes++; pendingReject?.(new Error("canal cerrado")); }, closed: () => closes > 0,
  };
  return { calls, get kills() { return kills; }, get closes() { return closes; }, adapters: { chromePath: "/fake/chrome", launch: async () => chrome, cdp: () => client } };
}
const prepared = { html: "<html></html>", width: 320, height: 240, limitations: [] };
test("la referencia hug usa el alto de la caja del editor y rechaza una medición fuera de límites", async () => {
  const fit = { ...prepared, fitRootHeight: true as const };
  const f = fakeBrowser();
  const image = await captureProposal(fit, signal(), f.adapters);
  assert.equal(image.height, 120);
  assert.deepEqual(f.calls.find(c => c.method === "Page.captureScreenshot")?.params.clip,
    { x: 0, y: 0, width: 320, height: 120, scale: 1 });
  for (const h of [0, 241, 120.5]) {
    const bad = fakeBrowser(undefined, h);
    await assert.rejects(captureProposal(fit, signal(), bad.adapters), /altura medida/);
    assert.equal(bad.calls.some(c => c.method === "Page.captureScreenshot"), false);
    assert.equal(bad.kills, 1);
  }
});

test("captura aislada: scripts/red/descargas bloqueados, salida solo imagen y cleanup al terminar/fallar", async () => {
  const f = fakeBrowser(); const result = await captureProposal(prepared, signal(), f.adapters);
  assert.deepEqual(result, { data: "cGl4ZWxz", width: 320, height: 240, limitations: [] });
  assert.equal(f.kills, 1); assert.equal(f.closes, 1);
  for (const method of ["Fetch.enable", "Emulation.setScriptExecutionDisabled", "Network.setBlockedURLs", "Browser.setDownloadBehavior"])
    assert.ok(f.calls.some(c => c.method === method));
  const failure = fakeBrowser("Page.setDocumentContent");
  await assert.rejects(captureProposal(prepared, signal(), failure.adapters), /falló navegador/);
  assert.equal(failure.kills, 1); assert.equal(failure.closes, 1);
});

test("abortar una captura pendiente cierra el canal y siempre recoge el proceso", async () => {
  const f = fakeBrowser("hang"), controller = new AbortController();
  const run = captureProposal(prepared, controller.signal, f.adapters);
  await new Promise(resolve => setTimeout(resolve, 10)); controller.abort();
  await assert.rejects(run, /cerrado/); assert.ok(f.kills >= 1); assert.ok(f.closes >= 1);
});

test("fuentes propias permanecen dentro del renderer; la respuesta solo contiene píxeles y limitaciones", async () => {
  const input = doc();
  input.fonts = { "f-private": { family: "Private Type", weight: 400, style: "normal", format: "woff2", data: "AQIDBA==" } };
  input.pages[0]!.children[0]!.children![0]!.fontFamily = "Private Type";
  const local = await proposalHtml(input, "root", signal());
  assert.match(local.html, /data:font\/woff2;base64,AQIDBA==/);
  const f = fakeBrowser();
  const result = await captureProposal(local, signal(), f.adapters);
  assert.doesNotMatch(JSON.stringify(result), /AQIDBA|font-face|Private Type|<html/);
  assert.equal(f.calls.find(c => c.method === "Page.setDocumentContent")!.params.html, local.html);
});
