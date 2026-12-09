// Extracción en vivo (spec 066 · F2-T4) con un cliente CDP falso en proceso: orden de la secuencia, fantasma antes del
// snapshot, nunca scroll ni foco, animaciones restauradas siempre, motivos de reserva → error en vivo sin v1 y espera
// acotada de las imágenes diferidas. Sin Chrome ni red.
import assert from "node:assert/strict";
import { test } from "node:test";
import { finishDecode, planDecode } from "../../../src/core/web/snapshot/snapshotDecode.ts";
import { readSnapshot } from "../../../src/core/web/snapshot/snapshotRead.ts";
import { SNAPSHOT_LIMITS, SNAPSHOT_STYLES, type SnapshotStyle } from "../../../src/core/web/snapshot/snapshotTypes.ts";
import { WEB_MAX_COORD } from "../../../src/core/web/webTree.ts";
import { CaptureError } from "../../../src/server/web/captureSource.ts";
import { CdpError, type CdpParams, type RawCdpClient } from "../../../src/server/web/cdp.ts";
import type { SnapshotDecodeOptions, SnapshotDecoderJob } from "../../../src/server/web/decoderPool.ts";
import { captureLive, jpegSize, readLayoutMetrics } from "../../../src/server/web/liveExtract.ts";
import { createDecoderSession, type SnapshotDecodeSession } from "../../../src/server/web/snapshotWorker.ts";
import { fakeJpeg } from "../../helpers/jpegFixture.ts";

const SID = "PAGE";
const CANARY = "CANARIO-066-VIVO";

/** Snapshot crudo mínimo: una sección con texto en y = 1000 dentro de una página de 4000 px. */
function snapshotBytes(): Uint8Array {
  const strings: string[] = [];
  const s = (v: string) => {
    const i = strings.indexOf(v);
    if (i >= 0) return i;
    strings.push(v);
    return strings.length - 1;
  };
  const empty = s("");
  const row = (st: Partial<Record<SnapshotStyle, string>>) =>
    SNAPSHOT_STYLES.map((p) => s(st[p] ?? ({ display: "block", visibility: "visible", opacity: "1", position: "static", color: "rgb(0, 0, 0)", "font-family": "Inter", "font-size": "16px", "font-weight": "400", "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", transform: "none", "overflow-x": "visible", "overflow-y": "visible" } as Partial<Record<SnapshotStyle, string>>)[p] ?? ""));
  const nodes = {
    parentIndex: [-1, 0, 1, 2, 3],
    nodeType: [9, 1, 1, 1, 3],
    nodeName: [s("#document"), s("HTML"), s("BODY"), s("SECTION"), s("#text")],
    nodeValue: [empty, empty, empty, empty, s(CANARY)],
    backendNodeId: [1, 2, 3, 4, 5],
    attributes: [[], [], [], [], []],
  };
  const layout = {
    nodeIndex: [1, 2, 3, 4],
    styles: [row({}), row({}), row({ "background-color": "rgb(0, 200, 0)" }), []],
    bounds: [[0, 0, 1000, 4000], [0, 0, 1000, 4000], [0, 1000, 1000, 100], [0, 1000, 120, 16]],
    text: [empty, empty, empty, s(CANARY)],
    stackingContexts: { index: [] },
  };
  const textBoxes = { layoutIndex: [3], bounds: [[0, 1000, 120, 16]], start: [0], length: [CANARY.length] };
  const doc = { documentURL: s("http://127.0.0.1/x"), title: empty, baseURL: empty, contentLanguage: empty, encodingName: empty, publicId: empty, systemId: empty, frameId: empty, nodes, layout, textBoxes, contentWidth: 1000, contentHeight: 4000, scrollOffsetX: 0, scrollOffsetY: 900 };
  return new TextEncoder().encode(JSON.stringify({ documents: [doc], strings }));
}

/** Hilo del decodificador falso: decodifica en el mismo proceso y guarda las opciones que recibe. */
function fakeJob(): SnapshotDecoderJob & { opts: SnapshotDecodeOptions[]; closes: number } {
  let planned: ReturnType<typeof planDecode> | null = null;
  const job = {
    opts: [] as SnapshotDecodeOptions[],
    closes: 0,
    ready: Promise.resolve(true),
    startupMs: 0,
    closed: false,
    plan: async (bytes: Uint8Array, opts: SnapshotDecodeOptions) => {
      job.opts.push(opts);
      planned = planDecode(JSON.parse(new TextDecoder().decode(bytes)), opts);
      return planned.plan;
    },
    tree: async () => finishDecode(planned!, null),
    close: async () => {
      job.closes += 1;
    },
  };
  return job;
}

interface FakeOptions {
  /** Cuenta del sondeo (`[total, comparables]`). */
  probe?: [number, number];
  /** Respuesta del snapshot: bytes, error de CDP o colgado. */
  snapshot?: "ok" | "error" | "hang";
  playbackRate?: number;
  /** Llamada a la que contestar con un error de CDP. */
  failOn?: string;
}

/** Lo que devolvería Chrome por `Page.captureScreenshot`: `clip × scale × escala de dispositivo` píxeles. */
function shotFor(params: CdpParams, deviceScale: number): CdpParams {
  const clip = params.clip as { width: number; height: number; scale: number };
  const w = Math.round(clip.width * clip.scale * deviceScale), h = Math.round(clip.height * clip.scale * deviceScale);
  return { data: Buffer.from(fakeJpeg(w, h)).toString("base64") };
}

/** Chrome falso en proceso: registra todo lo enviado, en orden. */
function fakeChrome(o: FakeOptions = {}) {
  const sent: { method: string; params: CdpParams }[] = [];
  let closed = false;
  const reply = async (method: string, params: CdpParams): Promise<CdpParams> => {
    if (o.failOn === method) throw new CdpError(method, "falló");
    switch (method) {
      case "Animation.getPlaybackRate":
        return { playbackRate: o.playbackRate ?? 1 };
      case "Page.getLayoutMetrics":
        return { cssVisualViewport: { pageX: 0, pageY: 900, clientWidth: 1000, clientHeight: 800 }, visualViewport: { clientWidth: 2000 } };
      case "Page.captureScreenshot":
        return shotFor(params, 1);
      case "Runtime.evaluate": {
        const expr = String(params.expression);
        if (expr.includes("__javLivePage")) {
          if (expr.includes(".state.panes.length")) return { result: { value: 0 } };
          if (expr.includes(".measure(")) return { result: { value: {
            extent: 4000, viewportScroll: { x: 0, y: 900 }, sticky: [], forced: 3, fallback: false,
            coverage: { reasons: [], start: 0, end: 4000, extent: 4000, steps: 0, pendingImages: 0, missingImages: 0, panes: [] },
          } } };
          return { result: { value: true } };
        }
        return { result: { value: o.probe ?? [5, 4] } };
      }
      case "Runtime.callFunctionOn":
        // Búsqueda de la capa superior: sin ella (heurística). Ayudante: respuesta vacía bien formada.
        if (params.returnByValue === false) throw new CdpError(method, "sin capa superior");
        return { result: { value: JSON.stringify({ v: 1, svg: [], backdrop: [], faces: [], missing: 0, select: [] }) } };
      default:
        return {};
    }
  };
  const client: RawCdpClient = {
    send: (method, params = {}, sessionId) => {
      assert.equal(sessionId, SID, method);
      sent.push({ method, params });
      return reply(method, params);
    },
    sendRaw: (method, params = {}) => {
      sent.push({ method, params });
      if (o.snapshot === "error") return Promise.reject(new CdpError(method, "falló"));
      if (o.snapshot === "hang") return new Promise<never>(() => {});
      return Promise.resolve(snapshotBytes());
    },
    on: () => () => {},
    close: () => {
      closed = true;
    },
    closed: () => closed,
    setSessionMaxMessage: () => {},
    rawStats: () => ({ raw: 0, rawFallback: 0 }),
  };
  return { client, sent };
}

const TARGET = { sessionId: SID, contextId: 7 };

function hooks(extra: Partial<Parameters<typeof captureLive>[4]> = {}) {
  const ghosts: { jpeg: Uint8Array; w: number; h: number; cssW: number; cssH: number }[] = [];
  const logs: string[] = [];
  const events: string[] = [];
  return {
    ghosts,
    logs,
    events,
    h: {
      signal: new AbortController().signal,
      onGhost: (g: (typeof ghosts)[number]) => {
        ghosts.push(g);
        events.push("ghost");
      },
      onStep: (s: string) => events.push(`step:${s}`),
      log: (c: string) => logs.push(c),
      ...extra,
    },
  };
}

const rates = (sent: { method: string; params: CdpParams }[]) => sent.filter((m) => m.method === "Animation.setPlaybackRate").map((m) => m.params.playbackRate);
const FORBIDDEN = /scrollTo|scrollIntoView|\.focus\(|\.blur\(/;

function assertNoScrollOrFocus(sent: { method: string; params: CdpParams }[]): void {
  for (const m of sent) {
    for (const key of ["expression", "functionDeclaration"] as const) {
      const v = m.params[key];
      if (typeof v === "string") assert.doesNotMatch(v, FORBIDDEN, `${m.method}.${key}`);
    }
    assert.notEqual(m.method, "Emulation.setFocusEmulationEnabled", "el foco lo emula la sesión, no la extracción");
    assert.ok(!/^(DOM\.focus|DOM\.scrollIntoViewIfNeeded|Input\.)/.test(m.method), m.method);
  }
}

test("Lo visible: animaciones → métricas → captura de pantalla (fantasma) → snapshot con clip; nunca scroll ni foco", async () => {
  const c = fakeChrome();
  const job = fakeJob();
  const k = hooks();
  const out = await captureLive(c.client, TARGET, job, { region: "viewport" }, k.h);
  const order = c.sent.map((m) => m.method);
  assert.deepEqual(order.slice(0, 5), ["Animation.enable", "Animation.getPlaybackRate", "Animation.setPlaybackRate", "Page.getLayoutMetrics", "Page.captureScreenshot"]);
  assert.ok(order.indexOf("Page.captureScreenshot") < order.indexOf("DOMSnapshot.captureSnapshot"), "la captura de pantalla sale antes que el snapshot");
  assert.deepEqual(k.events.slice(0, 2), ["ghost", "step:snapshot"]);
  const shot = c.sent.find((m) => m.method === "Page.captureScreenshot")!.params;
  assert.equal(shot.format, "jpeg");
  assert.equal(shot.quality, 70);
  assert.equal(shot.captureBeyondViewport, undefined);
  assert.deepEqual(shot.clip, { x: 0, y: 900, width: 1000, height: 800, scale: 1 });
  assert.equal(k.ghosts.length, 1);
  assert.deepEqual({ w: k.ghosts[0]!.w, h: k.ghosts[0]!.h, cssW: k.ghosts[0]!.cssW }, { w: 1000, h: 800, cssW: 1000 });
  assert.deepEqual(job.opts[0]!.crop, { x: 0, y: 900, w: 1000, h: 800, layoutX: 0, layoutY: 900 }, "sin cssLayoutViewport, layout = región");
  assert.equal(job.opts[0]!.deviceScale, undefined, "sin layoutViewport, escala 1 (no se envía)");
  assert.deepEqual(out.viewport, { w: 1000, h: 800, dpr: 2 });
  assert.deepEqual({ ...out.v2.tree.root.box }, { x: 0, y: 0, w: 1000, h: 800 }, "raíz del tamaño del recorte");
  assert.deepEqual(out.notes, []);
  assert.deepEqual(rates(c.sent), [0, 1], "congeladas y restauradas");
  assert.ok(!order.includes("Runtime.evaluate") || c.sent.every((m) => !String(m.params.expression ?? "").includes('loading === "lazy"')), "sin eager en Lo visible");
  assertNoScrollOrFocus(c.sent);
  assert.equal(job.closes, 1);
  assert.ok(!k.logs.join(" ").includes(CANARY));
});

test("fantasma de una pantalla grande: escala hasta 1280 px por el lado mayor", async () => {
  const c = fakeChrome();
  const orig = c.client.send;
  c.client.send = (method, params, sid) =>
    method === "Page.getLayoutMetrics" ? (c.sent.push({ method, params: params ?? {} }), Promise.resolve({ cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 2560, clientHeight: 1440 } })) : orig(method, params, sid);
  const k = hooks();
  await captureLive(c.client, TARGET, fakeJob(), { region: "viewport" }, k.h);
  const shot = c.sent.find((m) => m.method === "Page.captureScreenshot")!.params as { clip: { scale: number } };
  assert.equal(shot.clip.scale, 1279 / 2560, "un píxel de margen bajo el tope");
  assert.deepEqual({ w: k.ghosts[0]!.w, h: k.ghosts[0]!.h }, { w: 1279, h: 719 });
});

test("snapshot fallido: setPlaybackRate vuelve a 1, error en vivo `convert`, código a log y nunca la reserva v1", async () => {
  const c = fakeChrome({ snapshot: "error" });
  const job = fakeJob();
  const k = hooks();
  await assert.rejects(captureLive(c.client, TARGET, job, { region: "viewport" }, k.h), (e: unknown) => e instanceof CaptureError && e.code === "convert");
  assert.deepEqual(rates(c.sent), [0, 1]);
  assert.deepEqual(k.logs, ["v2:cdpError"]);
  for (const m of c.sent) assert.doesNotMatch(String(m.params.expression ?? ""), /extractPage/, "sin extractExpression de v1");
  assertNoScrollOrFocus(c.sent);
  assert.equal(job.closes, 1);
});

test("tooManyElements: «Lo visible» → tooComplex; «Página entera» → pageTooBig sin forzar imágenes", async () => {
  for (const [region, code] of [["viewport", "tooComplex"], ["page", "pageTooBig"]] as const) {
    const c = fakeChrome({ probe: [60_000, 60_000] });
    const k = hooks();
    await assert.rejects(captureLive(c.client, TARGET, fakeJob(), { region }, k.h), (e: unknown) => e instanceof CaptureError && e.code === code, region);
    assert.ok(!c.sent.some((m) => m.method === "DOMSnapshot.captureSnapshot"), region);
    assert.ok(!c.sent.some((m) => String(m.params.expression ?? "").includes('loading === "lazy"')), `${region}: sin eager`);
    assert.deepEqual(rates(c.sent), [0, 1]);
    assert.deepEqual(k.logs, ["v2:tooManyElements"]);
  }
});

test("Página entera rápida: prepara imágenes en el mundo aislado y compone la página sin recorte", async () => {
  const c = fakeChrome({ playbackRate: 0.5 });
  const job = fakeJob();
  const k = hooks();
  const out = await captureLive(c.client, TARGET, job, { region: "page" }, k.h);
  const measurement = c.sent.find(m => String(m.params.expression).includes(".measure("));
  assert.ok(measurement);
  assert.equal(measurement.params.contextId, TARGET.contextId);
  assert.match(String(measurement.params.expression), /\.measure\(-1,false,2000,/);
  assert.equal(job.opts[0]!.crop, undefined);
  assert.deepEqual(job.opts[0]!.pageProjection, { extent: 4000, viewportScroll: { x: 0, y: 900 }, sticky: [] });
  assert.deepEqual(out.notes, ["lazyForced"]);
  assert.equal(out.page?.coverage.steps, 0);
  assert.deepEqual(rates(c.sent), [0, 0.5]);
  const snapshot = c.sent.findIndex(m => m.method === "DOMSnapshot.captureSnapshot");
  const cleanup = c.sent.findIndex(m => String(m.params.expression).includes(".clear(); delete"));
  assert.ok(c.sent.indexOf(measurement) < snapshot && snapshot < cleanup);
});

test("Página entera cancelada durante el snapshot: limpia el estado del mundo aislado y restaura la tasa anterior", async () => {
  const c = fakeChrome({ snapshot: "hang", playbackRate: 0.25 });
  const ac = new AbortController();
  const k = hooks({ eagerWaitMs: 60_000, signal: ac.signal });
  const take = captureLive(c.client, TARGET, fakeJob(), { region: "page", prepareOffscreen: true }, k.h);
  const stop = setInterval(() => {
    if (c.sent.some(m => m.method === "DOMSnapshot.captureSnapshot")) ac.abort(new CaptureError("canceled"));
  }, 2);
  try {
    await assert.rejects(take, (e: unknown) => e instanceof CaptureError && e.code === "canceled");
  } finally {
    clearInterval(stop);
  }
  assert.ok(c.sent.some(m => String(m.params.expression).includes(".measure(-1,true,2000,")));
  assert.ok(c.sent.some(m => String(m.params.expression).includes(".clear(); delete")));
  assert.deepEqual(rates(c.sent), [0, 0.25]);
});

test("cancelación durante el snapshot: rechaza con el motivo y restaura las animaciones", async () => {
  const c = fakeChrome({ snapshot: "hang" });
  const ac = new AbortController();
  const reason = new CaptureError("canceled");
  const k = hooks({ signal: ac.signal });
  const p = captureLive(c.client, TARGET, fakeJob(), { region: "viewport" }, k.h);
  setTimeout(() => ac.abort(reason), 20);
  await assert.rejects(p, (e: unknown) => e === reason);
  assert.deepEqual(rates(c.sent), [0, 1]);
});

test("fallo de la captura de pantalla: sin fantasma, la captura sigue", async () => {
  const c = fakeChrome({ failOn: "Page.captureScreenshot" });
  const k = hooks();
  const out = await captureLive(c.client, TARGET, fakeJob(), { region: "viewport" }, k.h);
  assert.equal(k.ghosts.length, 0);
  assert.deepEqual(k.logs, ["ghostFailed"]);
  assert.ok(out.v2.tree);
});

test("readLayoutMetrics: región CSS y dpr; respuesta inservible → convert", () => {
  assert.deepEqual(readLayoutMetrics({ cssVisualViewport: { pageX: 10, pageY: 20, clientWidth: 800, clientHeight: 600 }, visualViewport: { clientWidth: 1600 } }), {
    region: { x: 10, y: 20, w: 800, h: 600 },
    dpr: 2,
    deviceScale: 1,
    zoom: 1,
    layout: { x: 10, y: 20, w: 800, h: 600 },
  });
  assert.equal(readLayoutMetrics({ cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 } }).dpr, 1);
  for (const bad of [{}, { cssVisualViewport: { pageX: Number.NaN, pageY: 0, clientWidth: 800, clientHeight: 600 } }, { cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 0, clientHeight: 600 } }, { cssVisualViewport: { pageX: 0, pageY: 1e9, clientWidth: 800, clientHeight: 600 } }]) {
    assert.throws(() => readLayoutMetrics(bad as CdpParams), (e: unknown) => e instanceof CaptureError && e.code === "convert");
  }
});

test("worker: `crop` revalidado (números finitos, ≤ WEB_MAX_COORD, solo x/y/w/h) y pasado al decodificador", () => {
  const seen: SnapshotDecodeOptions[] = [];
  const decoder = (_v: unknown, opts: SnapshotDecodeOptions): SnapshotDecodeSession => {
    seen.push(opts);
    return { plan: { svg: [], topLayer: [] }, finish: () => "{}" };
  };
  const bytes = () => snapshotBytes().buffer as ArrayBuffer;
  const base = { viewport: { w: 1000, h: 800 }, maxPageHeight: 16_000 };
  const ok = createDecoderSession({ decoder }).handle({ type: "decode", bytes: bytes(), opts: { ...base, crop: { x: 0, y: 900, w: 1000, h: 800 } } });
  assert.equal(ok.type, "plan");
  assert.deepEqual(seen[0]!.crop, { x: 0, y: 900, w: 1000, h: 800 });
  const none = createDecoderSession({ decoder }).handle({ type: "decode", bytes: bytes(), opts: base });
  assert.equal(none.type, "plan");
  assert.equal(seen[1]!.crop, undefined);
  for (const crop of [{ x: Number.NaN, y: 0, w: 1, h: 1 }, { x: 0, y: WEB_MAX_COORD + 1, w: 1, h: 1 }, { x: 0, y: 0, w: 0, h: 1 }, { x: 0, y: 0, w: 1, h: Infinity }, { x: 0, y: 0, w: 1, h: 1, z: 1 }, [0, 0, 1, 1], "0,0,1,1"]) {
    const r = createDecoderSession({ decoder }).handle({ type: "decode", bytes: bytes(), opts: { ...base, crop } });
    assert.deepEqual(r, { type: "error", code: "contract" }, JSON.stringify(crop));
  }
  assert.equal(seen.length, 2);
});

test("worker: `deviceScale` y el origen del viewport de layout se revalidan; el lector recibe la escala", () => {
  const seen: SnapshotDecodeOptions[] = [];
  const scales: number[] = [];
  const decoder = (_v: unknown, opts: SnapshotDecodeOptions): SnapshotDecodeSession => {
    seen.push(opts);
    return { plan: { svg: [], topLayer: [] }, finish: () => "{}" };
  };
  const read = (rawSnap: unknown, k: number) => {
    scales.push(k);
    return readSnapshot(rawSnap, SNAPSHOT_LIMITS, k);
  };
  const bytes = () => snapshotBytes().buffer as ArrayBuffer;
  const base = { viewport: { w: 1000, h: 800 }, maxPageHeight: 16_000 };
  const crop = { x: 101, y: 121, w: 400, h: 300, layoutX: 0, layoutY: 0 };
  assert.equal(createDecoderSession({ decoder, read }).handle({ type: "decode", bytes: bytes(), opts: { ...base, deviceScale: 2, crop } }).type, "plan");
  assert.equal(seen[0]!.deviceScale, 2);
  assert.deepEqual(seen[0]!.crop, crop);
  assert.equal(createDecoderSession({ decoder, read }).handle({ type: "decode", bytes: bytes(), opts: base }).type, "plan");
  assert.deepEqual(scales, [2, 1], "sin deviceScale, el lector lee a escala 1");
  for (const bad of [{ deviceScale: 0 }, { deviceScale: Number.NaN }, { deviceScale: 100 }, { deviceScale: "2" }, { crop: { x: 0, y: 0, w: 1, h: 1, layoutX: 0 } }, { crop: { x: 0, y: 0, w: 1, h: 1, layoutX: 0, layoutY: Number.NaN } }]) {
    const r = createDecoderSession({ decoder, read }).handle({ type: "decode", bytes: bytes(), opts: { ...base, ...bad } });
    assert.deepEqual(r, { type: "error", code: "contract" }, JSON.stringify(bad));
  }
  assert.equal(seen.length, 2);
});

test("readLayoutMetrics: escala fraccionaria cuando cuadra con la de layout; con pellizco manda la de layout", () => {
  // Retina: layout y visual a 2×.
  const retina = readLayoutMetrics({
    cssVisualViewport: { pageX: 0, pageY: 300, clientWidth: 958, clientHeight: 751, zoom: 1 },
    visualViewport: { clientWidth: 1916 },
    cssLayoutViewport: { pageX: 0, pageY: 300, clientWidth: 958, clientHeight: 751 },
    layoutViewport: { clientWidth: 1916 },
  });
  assert.equal(retina.deviceScale, 2);
  assert.deepEqual(retina.layout, { x: 0, y: 300, w: 958, h: 751 });
  // Retina con zoom de página al 115 %: el de layout llega redondeado (1602 / 696); el visual, fraccionario.
  const zoomed = readLayoutMetrics({
    cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 696.521728515625, clientHeight: 600, zoom: 1.15 },
    visualViewport: { clientWidth: 1602 },
    cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 696, clientHeight: 600 },
    layoutViewport: { clientWidth: 1602 },
  });
  assert.ok(Math.abs(zoomed.deviceScale - 2.3) < 1e-6, `escala ${zoomed.deviceScale}`);
  // Origen de layout redondeado a menos de un píxel del visual (sin pellizco): se toma el fraccionario.
  const rounded = readLayoutMetrics({
    cssVisualViewport: { pageX: 0, pageY: 60000.00390625, clientWidth: 695.65, clientHeight: 521.74, zoom: 1.15 },
    visualViewport: { clientWidth: 1600 },
    cssLayoutViewport: { pageX: 0, pageY: 60001, clientWidth: 695, clientHeight: 520 },
    layoutViewport: { clientWidth: 1600 },
  });
  assert.deepEqual(rounded.layout, { x: 0, y: 60000.00390625, w: 695.65, h: 520 });
  assert.equal(zoomed.zoom, 1.15);
  // Pellizco 2× sin escala de dispositivo: el cociente visual se dispara (no cuadra) y manda el de layout.
  const pinch = readLayoutMetrics({
    cssVisualViewport: { pageX: 101, pageY: 121, clientWidth: 400, clientHeight: 300 },
    visualViewport: { clientWidth: 800 },
    cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 },
    layoutViewport: { clientWidth: 800 },
  });
  assert.equal(pinch.deviceScale, 1);
  assert.deepEqual(pinch.layout, { x: 0, y: 0, w: 800, h: 600 });
  // Sin métricas de layout no se puede descartar el pellizco: 1.
  assert.equal(readLayoutMetrics({ cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 }, visualViewport: { clientWidth: 1600 } }).deviceScale, 1);
  for (const lv of [0, 1e9, Number.NaN]) {
    assert.equal(readLayoutMetrics({ cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 }, cssLayoutViewport: { clientWidth: 800 }, layoutViewport: { clientWidth: lv } }).deviceScale, 1);
  }
});

test("jpegSize: lee el SOF; cabeceras rotas, truncadas o hostiles → null sin leer fuera del búfer", () => {
  assert.deepEqual(jpegSize(fakeJpeg(1916, 1502)), { w: 1916, h: 1502 });
  assert.equal(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null, "sin SOF");
  assert.equal(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null, "no es JPEG");
  const good = fakeJpeg(50, 40);
  const shortLen = good.slice();
  shortLen[5] = 0x02;
  assert.equal(jpegSize(shortLen), null, "SOF con longitud 2");
  const truncated = good.slice(0, 12);
  truncated[4] = 0xff;
  truncated[5] = 0xff;
  assert.equal(jpegSize(truncated), null, "SOF que declara 65 535 bytes en un búfer de 12");
  const badComponents = good.slice();
  badComponents[11] = 0x04;
  assert.equal(jpegSize(badComponents), null, "longitud que no cuadra con los componentes");
  // Relleno 0xFF entre marcadores y un APP0 antes del SOF.
  const app0 = new Uint8Array([0xff, 0xd8, 0xff, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, ...good.slice(2)]);
  assert.deepEqual(jpegSize(app0), { w: 50, h: 40 });
  for (let n = 0; n < good.length; n++) jpegSize(good.slice(0, n));
});

/** Chrome falso con escala de dispositivo: métricas Retina y capturas de pantalla físicas. */
function retinaChrome(deviceScale: number, css: { w: number; h: number }) {
  const c = fakeChrome();
  const orig = c.client.send;
  c.client.send = (method, params, sid) => {
    if (method === "Page.getLayoutMetrics") {
      c.sent.push({ method, params: params ?? {} });
      const vp = { pageX: 0, pageY: 0, clientWidth: css.w, clientHeight: css.h };
      return Promise.resolve({ cssVisualViewport: vp, cssLayoutViewport: vp, visualViewport: { clientWidth: css.w * deviceScale }, layoutViewport: { clientWidth: css.w * deviceScale } });
    }
    if (method === "Page.captureScreenshot") {
      c.sent.push({ method, params: params ?? {} });
      return Promise.resolve(shotFor(params ?? {}, deviceScale));
    }
    return orig(method, params, sid);
  };
  return c;
}

test("Retina: el fantasma respeta 1280 px físicos y el worker recibe la escala de dispositivo", async () => {
  const c = retinaChrome(2, { w: 958, h: 751 });
  const job = fakeJob();
  const k = hooks();
  await captureLive(c.client, TARGET, job, { region: "viewport" }, k.h);
  const shot = c.sent.find((m) => m.method === "Page.captureScreenshot")!.params as { clip: { scale: number } };
  assert.ok(Math.abs(shot.clip.scale - 1279 / 1916) < 1e-9);
  assert.equal(k.ghosts.length, 1);
  assert.ok(Math.max(k.ghosts[0]!.w, k.ghosts[0]!.h) <= 1280, `fantasma ${k.ghosts[0]!.w}×${k.ghosts[0]!.h}`);
  assert.deepEqual({ cssW: k.ghosts[0]!.cssW, cssH: k.ghosts[0]!.cssH }, { cssW: 958, cssH: 751 });
  assert.equal(job.opts[0]!.deviceScale, 2);
});

test("tope del fantasma exacto: 1280 px pasa, 1281 se descarta con ghostSkipped y la captura sigue", async () => {
  for (const [side, kept] of [[1280, 1], [1281, 0]] as const) {
    const c = fakeChrome();
    const orig = c.client.send;
    c.client.send = (method, params, sid) =>
      method === "Page.captureScreenshot" ? (c.sent.push({ method, params: params ?? {} }), Promise.resolve({ data: Buffer.from(fakeJpeg(side, 700)).toString("base64") })) : orig(method, params, sid);
    const k = hooks();
    const out = await captureLive(c.client, TARGET, fakeJob(), { region: "viewport" }, k.h);
    assert.equal(k.ghosts.length, kept, `${side} px`);
    assert.deepEqual(k.logs, kept ? [] : ["ghostSkipped"]);
    assert.ok(out.v2.tree);
  }
});

test("zoom de página: el clip de la captura de pantalla va en DIP (px CSS × zoom) y el fantasma conserva el tamaño CSS", async () => {
  const c = fakeChrome();
  const orig = c.client.send;
  c.client.send = (method, params, sid) => {
    if (method === "Page.getLayoutMetrics") {
      c.sent.push({ method, params: params ?? {} });
      return Promise.resolve({
        cssVisualViewport: { pageX: 0, pageY: 400, clientWidth: 800, clientHeight: 600, zoom: 0.8 },
        visualViewport: { clientWidth: 1280 },
        cssLayoutViewport: { pageX: 0, pageY: 400, clientWidth: 800, clientHeight: 600 },
        layoutViewport: { clientWidth: 1280 },
      });
    }
    if (method === "Page.captureScreenshot") {
      c.sent.push({ method, params: params ?? {} });
      return Promise.resolve(shotFor(params ?? {}, 2));
    }
    return orig(method, params, sid);
  };
  const job = fakeJob();
  const k = hooks();
  await captureLive(c.client, TARGET, job, { region: "viewport" }, k.h);
  const clip = (c.sent.find((m) => m.method === "Page.captureScreenshot")!.params as { clip: { x: number; y: number; width: number; height: number; scale: number } }).clip;
  assert.deepEqual({ x: clip.x, y: clip.y, width: clip.width, height: clip.height }, { x: 0, y: 320, width: 640, height: 480 });
  assert.equal(k.ghosts.length, 1);
  assert.ok(Math.max(k.ghosts[0]!.w, k.ghosts[0]!.h) <= 1280);
  assert.deepEqual({ cssW: k.ghosts[0]!.cssW, cssH: k.ghosts[0]!.cssH }, { cssW: 800, cssH: 600 });
  assert.equal(job.opts[0]!.deviceScale, 1.6);
});

test("«Página entera» con pellizco: el decodificador recibe el viewport de layout, no el visual", async () => {
  const c = fakeChrome();
  const orig = c.client.send;
  c.client.send = (method, params, sid) =>
    method === "Page.getLayoutMetrics"
      ? (c.sent.push({ method, params: params ?? {} }),
        Promise.resolve({
          cssVisualViewport: { pageX: 98, pageY: 110, clientWidth: 195, clientHeight: 422 },
          visualViewport: { clientWidth: 390 },
          cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 390, clientHeight: 844 },
          layoutViewport: { clientWidth: 390 },
        }))
      : orig(method, params, sid);
  const job = fakeJob();
  await captureLive(c.client, TARGET, job, { region: "page" }, hooks().h);
  assert.deepEqual(job.opts[0]!.viewport, { w: 390, h: 844 });
  assert.equal(job.opts[0]!.crop, undefined);
});
