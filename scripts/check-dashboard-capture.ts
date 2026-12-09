/**
 * Captura en vivo del dashboard sintético con v2 y comparación del origen con el PNG del canvas.
 * Uso: node --import tsx scripts/check-dashboard-capture.ts <dist> <carpeta de evidencia>
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { locate, walk } from "../src/core/model/tree.ts";
import { createCaptureRpc } from "../src/server/api/captureRpc.ts";
import { createRpc } from "../src/server/api/rpc.ts";
import { createWebCommit } from "../src/server/api/webCommit.ts";
import { AttachmentStore } from "../src/server/storage/attachments.ts";
import { DocStore } from "../src/server/storage/documents.ts";
import { DEFAULT_CAPTURE_SETTINGS } from "../src/server/web/captureSettings.ts";
import { findChrome } from "../src/server/web/chrome.ts";
import { createDecoderPool } from "../src/server/web/decoderPool.ts";
import { createHeadedCaptureSession } from "../src/server/web/headedSource.ts";
import { startFixtureServer } from "./web-capture/fixtureServer.ts";
import { diffImages, type Box, type Region } from "./web-capture/pixelDiff.ts";
import { decodePng, encodePng, type RgbaImage } from "./web-capture/png.ts";
import { startRenderSession } from "./web-capture/render.ts";

const [dist, output] = process.argv.slice(2);
if (!dist || !output) throw new Error("Uso: check-dashboard-capture.ts <dist> <carpeta de evidencia>");
const out = resolve(output);
const chromePath = findChrome(process.env, process.platform);
assert.ok(chromePath, "No se encontró Chrome");

const interruption = new AbortController();
const signal = AbortSignal.any([interruption.signal, AbortSignal.timeout(90_000)]);
for (const [name, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
  process.once(name, () => {
    process.exitCode = code;
    interruption.abort(new Error(name));
  });
}

const pixel = (image: RgbaImage, x: number, y: number) => image.data[4 * (y * image.width + x)]!;

function ink(image: RgbaImage, box: Box): number {
  let count = 0;
  for (let y = Math.ceil(box.y); y < Math.floor(box.y + box.height); y++) {
    for (let x = Math.ceil(box.x); x < Math.floor(box.x + box.width); x++) {
      if (pixel(image, x, y) < 156) count++;
    }
  }
  return count;
}

function dots(image: RgbaImage, box: Box): number[] {
  return [17, 77, 157].map((dy) => {
    const y = Math.round(box.y) + dy;
    const x = Math.round(box.x);
    return pixel(image, x + 175, y) - pixel(image, x + 177, y);
  });
}

await mkdir(out, { recursive: true });
const temp = await mkdtemp(join(tmpdir(), "jav-dashboard-capture-"));
const fixtures = await startFixtureServer().catch(async (error) => {
  await rm(temp, { recursive: true, force: true });
  throw error;
});
const store = new DocStore(join(temp, "docs"));
const session = createHeadedCaptureSession({
  chromePath, privateDir: join(temp, "private"), settings: { get: () => ({ ...DEFAULT_CAPTURE_SETTINGS, remember: false }) },
  javPorts: new Set(), ownIps: () => new Set(), lookup: async () => [],
  decoderPool: createDecoderPool(), headlessForTests: true, log: () => {},
});
let renderer: Awaited<ReturnType<typeof startRenderSession>> | undefined;
try {
  await store.init();
  const docId = await store.create("Captura de métricas", "blank");
  await store.activate(docId);
  const attachments = new AttachmentStore(store.dir);
  await attachments.init();
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, attachments);
  const capture = createCaptureRpc({
    session, commit: createWebCommit({ batch: (params) => rpc.batch!(params), attachments }),
    findSpace: (params) => rpc.findSpace!(params), enabled: true,
  });

  const owner = Symbol();
  await session.open(owner);
  const tab = session.testClient?.();
  assert.ok(tab);
  const send = (method: string, params: Record<string, unknown> = {}) => tab.client.send(method, params, tab.sessionId);
  await send("Page.navigate", { url: fixtures.url("dashboard-metrics.html") });
  const deadline = Date.now() + 20_000;
  while (session.view().readiness?.phase !== "ready") {
    if (Date.now() > deadline) throw new Error("El dashboard no quedó listo para la captura");
    await delay(50, undefined, { signal });
  }
  const { result } = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `
    document.fonts.ready.then(() => ({
      dpr: devicePixelRatio,
      regions: Array.from(document.querySelectorAll("[data-capture-region]"), (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { name: el.dataset.captureRegion, box: { x, y, width, height } };
      }),
    }))
  ` });
  const { dpr, regions } = (result as { value: { dpr: number; regions: Region[] } }).value;
  assert.equal(dpr, 1);
  assert.equal(regions.length, 20);
  const source = await send("Page.captureScreenshot", { format: "png" });
  const referencePng = Buffer.from(String(source.data), "base64");
  await writeFile(join(out, "reference.png"), referencePng);
  const mark = fixtures.mark();
  const steps: string[] = [];
  const receipt = await capture.take(owner, { region: "viewport", delayMs: 0 }, {
    docId, pageId: store.activePage(docId),
  }, { signal, onStep: (step) => steps.push(step) });
  assert.equal(fixtures.requests(mark).length, 0, "La toma hizo nuevas peticiones al fixture");
  const document = await store.get(docId);
  const captured = locate(document, receipt.id)?.node;
  assert.ok(captured, "La toma no insertó el frame");
  const layerTexts = new Set<string>();
  let cards = 0, vectors = 0, images = 0;
  walk([captured], (node) => {
    if (node.type === "text" && node.text) layerTexts.add(node.text);
    if (node.semantic === "article") cards++;
    if (node.type === "path") vectors++;
    if (node.type === "image") images++;
  });

  renderer = await startRenderSession({ distDir: dist, document, chromePath, signal });
  const rendered = await renderer.exportNode(receipt.id, signal);
  await writeFile(join(out, "render.png"), rendered.png);
  const reference = decodePng(referencePng), actual = decodePng(rendered.png);
  const { mask, ...diff } = diffImages(reference, actual, { regions, mask: true });
  await writeFile(join(out, "diff.png"), encodePng(mask!));

  const witnesses = regions.map(({ name, box }) => name.startsWith("tarjeta-")
    ? { name, sourceDots: dots(reference, box), canvasDots: dots(actual, box) }
    : { name, sourceInk: ink(reference, box), canvasInk: ink(actual, box) });
  await writeFile(join(out, "report.json"), JSON.stringify({
    chrome: renderer.chromeVersion, extractor: 2, steps, warnings: receipt.warnings, jsErrors: rendered.jsErrors,
    cards, vectors, images, texts: [...layerTexts], diff, witnesses,
  }, null, 2) + "\n");

  assert.deepEqual(rendered.jsErrors, []);
  assert.ok(steps.includes("snapshot") && !diff.sizeMismatch, "Falta el snapshot o cambió el tamaño de la toma");
  assert.ok(cards === 4 && vectors >= 4 && images === 0, "Las cuatro tarjetas y sus iconos deben ser capas editables");
  for (const value of ["12", "7", "86.4%", "23"]) assert.ok(layerTexts.has(value), `Falta el texto editable ${value}`);
  for (const region of diff.regions) {
    assert.ok(region.score >= (region.name.startsWith("tarjeta-") ? 96 : 80), `Diferencia de geometría o color en ${region.name}: ${region.score.toFixed(2)}%`);
  }
  for (const witness of witnesses) {
    if (witness.sourceDots) {
      assert.ok(witness.sourceDots[0]! >= 20 && witness.sourceDots[2]! <= 5, `Falta el patrón o su fundido en ${witness.name}`);
      assert.ok(witness.canvasDots.every((value, i) => Math.abs(value - witness.sourceDots[i]!) <= 4), `El patrón difiere en ${witness.name}`);
    } else {
      assert.ok(witness.sourceInk > 10 && witness.canvasInk >= 0.65 * witness.sourceInk && witness.canvasInk <= 1.4 * witness.sourceInk,
        `Tinta visible fuera de rango en ${witness.name}: ${witness.canvasInk}/${witness.sourceInk}`);
    }
  }
  console.log(`Dashboard v2: ${diff.score.toFixed(2)}% del viewport, cuatro tarjetas editables. ${join(out, "report.json")}`);
} finally {
  await Promise.allSettled([renderer?.close(), session.dispose(), fixtures.close(), store.flush()]);
  await rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
