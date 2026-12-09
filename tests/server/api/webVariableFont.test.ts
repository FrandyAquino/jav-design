import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { locate, walk } from "../../../src/core/model/tree.ts";
import { nodeStyle } from "../../../src/core/render/style.ts";
import { documentFontFaceCss } from "../../../src/editor/lib/fontFaces.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { createWebRpc } from "../../../src/server/api/webRpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { writeSite } from "../../../src/server/storage/siteExport.ts";
import { createRawCdp, type CdpParams } from "../../../src/server/web/cdp.ts";
import { findChrome, launchChrome } from "../../../src/server/web/chrome.ts";
import { createWebImporter, type WebExtractReport } from "../../../src/server/web/importer.ts";
import { createNetPolicy } from "../../../src/server/web/netPolicy.ts";
import { WOFF2_LATIN } from "../../helpers/shareFixtures.ts";

const FAMILY = "Fuente Variable";
const SAMPLE = "Jav Design 123";
const WOFF2 = WOFF2_LATIN.toString("base64");
const chromePath = findChrome(process.env, process.platform);
const record = (value: unknown): CdpParams => value && typeof value === "object" ? value as CdpParams : {};

function sourceHtml(fontUrl: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face{font-family:"${FAMILY}";src:url(${fontUrl}) format("woff2");font-weight:100 900}
  body{margin:0}p{margin:0;font-family:"${FAMILY}";font-size:48px;line-height:60px}
  </style></head><body><p style="font-weight:400">${SAMPLE}</p><p style="font-weight:700">${SAMPLE}</p></body></html>`;
}

/** Mide y rasteriza glifos con la tipografía calculada de los dos textos en un perfil nuevo. */
async function renderWeights(executable: string, file: string, dir: string) {
  const chrome = await launchChrome({ chromePath: executable, size: { width: 640, height: 480 }, tmpRoot: dir });
  const cdp = createRawCdp(chrome.input, chrome.output);
  try {
    const list = (await cdp.send("Target.getTargets")).targetInfos as unknown[];
    const targetId = record(list.find((entry) => record(entry).type === "page")).targetId;
    const session = String((await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    const send = (method: string, params = {}) => cdp.send(method, params, session);
    await send("Page.enable");
    await send("Network.enable");
    await send("Network.setBlockedURLs", { urls: ["http://*", "https://*"] });
    let outgoing = 0;
    cdp.on("Network.requestWillBeSent", (p, sid) => {
      if (sid === session && /^https?:/i.test(String(record(p.request).url))) outgoing++;
    });
    const loaded = new Promise<void>((resolve) => {
      const dispose = cdp.on("Page.loadEventFired", (_p, sid) => { if (sid === session) { dispose(); resolve(); } });
    });
    assert.equal((await send("Page.navigate", { url: pathToFileURL(file).href })).errorText, undefined);
    await loaded;
    const result = await send("Runtime.evaluate", {
      expression: `(async () => {
        const sample = ${JSON.stringify(SAMPLE)};
        const elements = [...document.body.querySelectorAll('*')].filter((el) => !el.children.length && el.textContent.trim() === sample);
        const canvas = document.createElement('canvas'); canvas.width = 500; canvas.height = 90;
        const ctx = canvas.getContext('2d');
        const frames = [];
        for (const el of elements) {
          const style = getComputedStyle(el);
          const font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
          const faces = await document.fonts.load(font, sample);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.font = font;
          ctx.fillText(sample, 0, 60);
          frames.push({ weight: style.fontWeight, width: ctx.measureText(sample).width, png: canvas.toDataURL(),
            faces: faces.map((face) => [face.family.replaceAll('"', ''), face.weight, face.status]) });
        }
        return frames;
      })()`,
      awaitPromise: true, returnByValue: true,
    });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    assert.equal(outgoing, 0);
    const samples = record(result.result).value as { weight: string; width: number; faces: string[][]; png: string }[];
    return samples.map(({ png, ...sample }) => ({ ...sample, pixels: createHash("sha256").update(png).digest("hex") }));
  } finally {
    cdp.close();
    await chrome.kill();
  }
}

test("WOFF2 variable local: una cara importada renderiza 400 y 700 como el origen en Chrome sin red", { skip: !chromePath, timeout: 60_000 }, async (t) => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "jav-variable-font-"));
  const store = new DocStore(join(dir, "docs"));
  let fontRequests = 0;
  const fixture = createServer((req, res) => {
    if (req.url === "/variable.woff2") {
      fontRequests++;
      res.writeHead(200, { "Content-Type": "font/woff2" }).end(WOFF2_LATIN);
    } else {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(sourceHtml("/variable.woff2"));
    }
  });
  const reports: WebExtractReport[] = [];
  const importer = createWebImporter({
    policy: createNetPolicy({ javPorts: () => [], allowPrivate: false, selfAddresses: () => [] }),
    findChrome: () => chromePath, extractor: "v2", tmpRoot: dir, onReport: (report) => reports.push(report),
  });
  try {
    await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
    await store.init();
    await store.activate(await store.create("Fuente variable", "blank"));
    const attachments = new AttachmentStore(dir);
    const rpc = createRpc(store, { connected: () => false, async request() { return {}; } }, attachments);
    const web = createWebRpc({ importer, batch: rpc.batch, findSpace: rpc.findSpace, attachments, enabled: true,
      runner: { isChatAgent: () => false, readOnlyOf: () => false, groupDocOf: () => null } });
    const importInput = { url: `http://localhost:${(fixture.address() as AddressInfo).port}/`, width: 640, x: 0, y: 0 };
    const loaded = await web.runWebImport({ ...importInput, agent: "Tú", embedFonts: true });
    const doc = await store.get();
    assert.equal(fontRequests, 1);
    assert.equal(reports[0]?.extractor, "v2");
    assert.equal(reports[0]?.fallback, null);
    const faces = Object.values(doc.fonts ?? {});
    assert.deepEqual(faces.map((f) => [f.family, f.weightRange, f.data]), [[FAMILY, [100, 900], WOFF2]]);
    const css = documentFontFaceCss(doc.fonts);
    const site = await rpc.exportSite({ id: loaded.id }) as { html: string };
    assert.match(site.html, /font-weight: 100 900;/);
    assert.equal(site.html.split(WOFF2).length, 2);
    assert.doesNotMatch(site.html, /http:\/\/localhost|variable\.woff2/);
    const weights = [100, 200, 300, 400, 500, 600, 700, 800, 900];
    const state = await rpc.getState({}) as { fonts: unknown };
    assert.deepEqual(state.fonts, [{ family: FAMILY, weights, italic: false }]);
    const listed = await rpc.listFonts({ query: FAMILY }) as { document: unknown };
    assert.deepEqual(listed.document, [{ family: FAMILY, source: "propia", weights, italic: false, uses: 2 }]);
    const externalDoc = await store.create("Externo", "blank");
    const external = await web.http.importWeb({ ...importInput, docId: externalDoc, agent: "Externo", embedFonts: true });
    const importedByAgent = await store.get(externalDoc);
    assert.ok(locate(importedByAgent, external.id));
    assert.equal(importedByAgent.fonts, undefined);
    assert.doesNotMatch(JSON.stringify(external), /woff2|Fuente Variable/);
    assert.deepEqual((await store.get()).fonts, doc.fonts);
    await new Promise<void>((resolve) => fixture.close(() => resolve()));

    const paragraphs: string[] = [];
    walk([locate(doc, loaded.id)!.node], (node) => {
      if (node.type === "text") paragraphs.push(renderToStaticMarkup(createElement("p", { style: nodeStyle(doc, node, "none") }, node.text)));
    });
    const referenceFile = join(dir, "source.html");
    const rendererFile = join(dir, "editor.html");
    const siteDir = join(dir, "site");
    await Promise.all([
      writeFile(referenceFile, sourceHtml(`data:font/woff2;base64,${WOFF2}`)),
      writeFile(rendererFile, `<!doctype html><meta charset="utf-8"><style>${css}</style>${paragraphs.join("")}`),
      writeSite(siteDir, site.html),
    ]);
    const reference = await renderWeights(chromePath!, referenceFile, dir);
    assert.deepEqual(reference.map(({ weight, faces }) => [weight, faces]), ["400", "700"].map((weight) => [weight, [[FAMILY, "100 900", "loaded"]]]));
    assert.notEqual(reference[0]!.pixels, reference[1]!.pixels);
    assert.deepEqual(await renderWeights(chromePath!, rendererFile, dir), reference);
    assert.deepEqual(await renderWeights(chromePath!, join(siteDir, "index.html"), dir), reference);
    t.diagnostic(`Glifos coincidentes por peso: ${reference.map((r) => `${r.weight} ${r.width.toFixed(3)} px ${r.pixels.slice(0, 12)}`).join(", ")}.`);
  } finally {
    await importer.dispose();
    if (fixture.listening) await new Promise<void>((resolve) => fixture.close(() => resolve()));
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
