import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { isValidatedWebTree } from "../../../src/core/web/webTree.ts";
import type { ExtractorMode } from "../../../src/server/web/captureSource.ts";
import { createDecoderPool, type DecoderPool, type SnapshotDecodeOptions } from "../../../src/server/web/decoderPool.ts";
import { isLaneTree, V2_AUTO_MAX_ELEMENTS } from "../../../src/server/web/extractV2.ts";
import { createWebImporter, type ImporterLimits, type WebExtractReport, type WebLaneCaptureRequest } from "../../../src/server/web/importer.ts";
import { createNetPolicy } from "../../../src/server/web/netPolicy.ts";
import { type FakeScenario, writeFakeChrome } from "./fakeChrome.ts";

// Spec 066 · D7, F3-T6: el importador pasa el carril a v2 solo cuando se pide, sin tocar `preferV1`. Chrome falso
// (`fakeChrome.ts`) con el snapshot grabado y el hilo real; sin red real.

const FORMULARIO = join(import.meta.dirname, "../../fixtures/web-capture/snapshots/formulario.json");
const V1_TREE = JSON.stringify({
  v: 1,
  viewport: { w: 1440, h: 900 },
  page: { w: 1440, h: 900, measuredH: 900, bg: "rgb(255, 255, 255)" },
  root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 900 }, style: {}, children: [] },
  images: [],
  svgs: [],
  counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
});

const dir = mkdtempSync(join(tmpdir(), "jav-importer-lane-"));
let server: Server;
let base = "";
before(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<h1>hola</h1>");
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
const laneReq = (): WebLaneCaptureRequest => ({ url: `${base}/`, device: "desktop", lane: true });

/** Pool real que apunta las opciones de cada `plan`. */
function spyPool(): DecoderPool & { plans: SnapshotDecodeOptions[] } {
  const inner = createDecoderPool();
  const plans: SnapshotDecodeOptions[] = [];
  return {
    plans,
    start(signal) {
      const job = inner.start(signal);
      const plan = job.plan.bind(job);
      return Object.assign(job, {
        plan(bytes: Uint8Array, opts: SnapshotDecodeOptions) {
          plans.push(opts);
          return plan(bytes, opts);
        },
      });
    },
  };
}

function setup(scenario: Omit<FakeScenario, "log">, extractor?: ExtractorMode) {
  n += 1;
  const log = join(dir, `fake-${n}.log`);
  const tmpRoot = mkdtempSync(join(dir, `root-${n}-`));
  const path = writeFakeChrome(dir, { log, tree: V1_TREE, ...scenario }, `fake-${n}.mjs`);
  const pool = spyPool();
  const reports: WebExtractReport[] = [];
  const importer = createWebImporter({
    policy: createNetPolicy({ javPorts: () => [], allowPrivate: false, selfAddresses: () => [] }),
    findChrome: () => path,
    tmpRoot,
    limits: FAST,
    ...(extractor ? { extractor } : {}),
    decoderPool: pool,
    log: () => {},
    onReport: (r) => reports.push(r),
  });
  return { importer, pool, reports };
}

test("con lane: el worker decodifica con el carril y el árbol v2 sale validado con WEB_LIMITS_LANE (marcado)", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO, elements: 120 });
  const cap = await ctx.importer.capture(laneReq(), {});
  assert.equal(ctx.reports[0]?.extractor, "v2");
  assert.equal(ctx.pool.plans[0]?.lane, true);
  assert.ok(isValidatedWebTree(cap.parsed));
  assert.equal(isLaneTree(cap.parsed), true);
});

test("sin lane: opciones del worker y árbol de siempre (sin marca del carril)", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO, elements: 120 });
  const cap = await ctx.importer.capture({ url: `${base}/`, device: "desktop" }, {});
  assert.equal(ctx.reports[0]?.extractor, "v2");
  assert.equal(Object.hasOwn(ctx.pool.plans[0]!, "lane"), false);
  assert.equal(isLaneTree(cap.parsed), false);
});

test("auto con lane y más de V2_AUTO_MAX_ELEMENTS elementos comparables: sigue yendo a v1, sin carril", async () => {
  const ctx = setup({ snapshotFile: FORMULARIO, elements: V2_AUTO_MAX_ELEMENTS + 10, comparable: V2_AUTO_MAX_ELEMENTS + 1 });
  const cap = await ctx.importer.capture(laneReq(), {});
  assert.equal(ctx.reports[0]?.fallback, "preferV1");
  assert.equal(ctx.reports[0]?.extractor, "v1");
  assert.equal(ctx.pool.plans.length, 0, "no se pidió el snapshot");
  assert.equal(isLaneTree(cap.parsed), false);
});
