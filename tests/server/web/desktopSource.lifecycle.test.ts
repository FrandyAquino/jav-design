import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { setImmediate, setTimeout } from "node:timers/promises";
import { CaptureError, type LiveCaptureHooks } from "../../../src/server/web/captureSource.ts";
import type { CdpParams } from "../../../src/server/web/cdp.ts";
import { createDecoderPool } from "../../../src/server/web/decoderPool.ts";
import type { BridgeViewCommand, DesktopConnection, DesktopNotice, DesktopViewState } from "../../../src/server/web/desktopBridge.ts";
import { createDesktopCaptureSession, type DesktopSessionOptions } from "../../../src/server/web/desktopSource.ts";
import { fakeJpegBase64 } from "../../helpers/jpegFixture.ts";

const urlA = "https://example.test/cuenta";
const urlB = "https://example.org/pedidos";
const rect = { x: 4, y: 10, w: 400, h: 600 };
const emptyRect = { x: 0, y: 0, w: 0, h: 0 };
const snapshotFixture = new URL("../../fixtures/web-capture/snapshots/formulario.json", import.meta.url);
const { snapshot } = JSON.parse(readFileSync(snapshotFixture, "utf8")) as { snapshot: unknown };
const snapshotJson = JSON.stringify(snapshot);
const helperJson = JSON.stringify({ v: 1, svg: [], backdrop: [], faces: [], missing: 0 });
const isCode = (code: string) => (error: unknown) => error instanceof CaptureError && error.code === code;
const hooks: LiveCaptureHooks = { signal: new AbortController().signal, onStep() {}, onGhost() {} };

function peer() {
  const watchers = new Set<(n: DesktopNotice) => void>();
  const views: BridgeViewCommand[] = [];
  const calls: { method: string; params: CdpParams }[] = [];
  let closed = false;
  let intercept: ((method: string) => Promise<CdpParams> | undefined) | undefined;
  const connection: DesktopConnection = {
    view: cmd => { views.push(cmd); },
    onNotice(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    closed: () => closed,
    close: () => { closed = true; },
    cdp: {
      closed: () => closed,
      close: () => { closed = true; },
      on: () => () => {},
      sendRaw: async () => new TextEncoder().encode(snapshotJson),
      setSessionMaxMessage() {},
      rawStats: () => ({ raw: 0, rawFallback: 0 }),
      async send(method, params = {}) {
        calls.push({ method, params });
        const pending = intercept?.(method);
        if (pending) return pending;
        switch (method) {
          case "Page.getFrameTree": return { frameTree: { frame: { id: "F1" } } };
          case "Page.createIsolatedWorld": return { executionContextId: 7 };
          case "Page.getLayoutMetrics": return { cssVisualViewport: { pageX: 0, pageY: 311, clientWidth: 390, clientHeight: 844 } };
          case "Page.captureScreenshot": return { data: fakeJpegBase64(390, 844) };
          case "DOM.describeNode": return { node: { localName: "article" } };
          case "DOM.resolveNode": return { object: { objectId: "nodo" } };
          case "Runtime.callFunctionOn":
            if (params.objectId === undefined) return { result: { value: helperJson } };
            return { result: { value: String(params.functionDeclaration).includes("out.unshift") ? ["body", "article"] : [120, 60] } };
          case "Runtime.evaluate":
            if (String(params.expression).includes("javReadinessSample"))
              return { result: { value: { usable: true, pending: 0, failed: 0, signature: "120-100" } } };
            return { result: { value: [120, 100] } };
          default: return {};
        }
      },
    },
  };
  const notice = (n: DesktopNotice) => { for (const fn of [...watchers]) fn(n); };
  return {
    connection, notice, views, calls,
    state(patch: Partial<DesktopViewState> = {}) {
      notice({ t: "view", state: "open", url: urlA, canBack: true, canForward: false, devtools: false, loading: false, loadError: null, ...patch });
    },
    openId() {
      const cmd = views.findLast(cmd => cmd.op === "open");
      return cmd?.op === "open" ? cmd.requestId : undefined;
    },
    intercept(fn?: (method: string) => Promise<CdpParams> | undefined) { intercept = fn; },
  };
}

function harness(t: TestContext, extra: Partial<Pick<DesktopSessionOptions, "remember" | "limits" | "lookup">> = {}) {
  const d = peer();
  let current: DesktopConnection | null = d.connection;
  let announce: (c: DesktopConnection | null) => void = () => {};
  const session = createDesktopCaptureSession({
    bridge: {
      connection: () => current,
      onConnection(fn) { announce = fn; return () => { announce = () => {}; }; },
    },
    decoderPool: createDecoderPool(),
    javPorts: new Set(),
    ownIps: () => new Set(),
    lookup: async () => ["93.184.216.34"],
    log: () => {},
    ...extra,
  });
  t.after(() => session.dispose());
  return {
    d, session,
    replace(next: DesktopConnection | null) {
      current?.close();
      current = null;
      announce(null);
      if (next) { current = next; announce(next); }
    },
    async open(who: symbol, patch: Partial<DesktopViewState> = {}) {
      const opened = session.open(who);
      d.state({ requestId: d.openId(), ...patch });
      await opened;
    },
  };
}

test("conserva la página del dueño, limpia su selección y permite otra toma sin navegación ni reiniciar el colector", async t => {
  const { d, session, open } = harness(t, { remember: () => true });
  const who = Symbol();
  await open(who, { navigation: { generation: 1, phase: "committed" } });
  const end = Date.now() + 2000;
  while (session.view().readiness?.phase !== "ready" && Date.now() < end) await setTimeout(10);
  assert.equal(session.view().readiness?.phase, "ready");
  const check = session.captureGuard!(who);
  const label = session.pick(who, hooks.signal);
  d.notice({ t: "picked", backendNodeId: 5 });
  assert.match(await label, /^article/);
  assert.equal(session.view().picked, true);
  session.viewRect(who, rect);
  session.viewRect(who, { ...rect, w: 500 });
  await session.close(who);
  assert.equal(session.owner(), null);
  assert.equal(session.view().state, "closed");
  assert.equal(session.view().url, null);
  assert.equal(session.view().href, null);
  assert.deepEqual(session.pickedPath(), []);
  assert.throws(check, isCode("canceled"));
  assert.throws(() => session.nav(who, "back"), isCode("notOwner"));
  await assert.rejects(session.take(who, { region: "viewport" }, hooks), isCode("notOwner"));
  session.viewRect(who, { ...rect, w: 700 });
  await setTimeout(40);
  const sentRects = d.views.filter(cmd => cmd.op === "bounds").map(cmd => cmd.rect);
  assert.deepEqual(sentRects, [rect, emptyRect]);
  assert.ok(d.views.some(cmd => cmd.op === "bounds" && cmd.parked === true));
  assert.ok(d.views.some(cmd => cmd.op === "pickCancel"));
  assert.ok(d.calls.some(cmd => cmd.method === "Overlay.hideHighlight"));

  await session.open(who);
  session.viewRect(who, rect);
  assert.equal(session.view().url, "example.test/cuenta");
  assert.equal(session.view().canBack, true);
  assert.equal(session.view().picked, false);
  assert.equal(session.view().readiness?.phase, "ready");
  const result = await session.takeImage!(who, { region: "viewport" }, hooks);
  assert.equal(result.host, "example.test");
  assert.equal(result.raster.tiles.length, 1);
  assert.equal((d.calls.find(cmd => cmd.method === "Page.captureScreenshot")?.params.clip as CdpParams).y, 311);
  const layers = await session.take(who, { region: "viewport" }, hooks);
  assert.equal(layers.host, "example.test");
  assert.equal(layers.tree.v, 2);
  assert.ok(layers.tree.root);
  assert.deepEqual(d.views.filter(cmd => ["open", "close", "navigate", "reload"].includes(cmd.op)).map(cmd => cmd.op), ["open"]);
  assert.equal(d.calls.filter(cmd => cmd.method === "Network.enable").length, 1);
});

test("la vista oculta sigue la navegación, sin publicar direcciones ni aceptar acciones hasta regresar su dueño", async t => {
  const { d, session, open } = harness(t, { remember: () => true });
  const who = Symbol();
  await open(who);
  const updates: unknown[] = [];
  session.onView(v => updates.push(v));
  await session.close(who);
  const count = updates.length;
  d.state({ url: urlB, canBack: false, canForward: true });
  assert.equal(updates.length, count);
  assert.equal(session.view().url, null);
  await assert.rejects(session.navigate(who, urlA), isCode("notOwner"));
  await session.release(Symbol());
  await session.open(who);
  assert.equal(session.view().url, "example.org/pedidos");
  assert.equal(session.view().canForward, true);
});

test("cancelar una dirección pendiente de DNS conserva el documento cargado y descarta la respuesta tardía", async t => {
  let resolveDns!: (addresses: string[]) => void;
  const { d, session, open } = harness(t, {
    remember: () => true,
    lookup: () => new Promise(resolve => { resolveDns = resolve; }),
  });
  const who = Symbol();
  await open(who);
  const navigation = assert.rejects(session.navigate(who, urlB), isCode("canceled"));
  assert.equal(session.view().url, "example.org/pedidos");
  await session.close(who);
  await session.open(who);
  resolveDns(["93.184.216.34"]);
  await navigation;
  assert.equal(session.view().url, "example.test/cuenta");
  assert.equal(d.views.filter(cmd => ["navigate", "open", "close"].includes(cmd.op)).length, 1);
});

test("cerrar cancela una toma y una elección pendientes; su limpieza no cancela la elección siguiente", async t => {
  const { d, session, open } = harness(t, { remember: () => true });
  const who = Symbol();
  await open(who);
  let reachedScreenshot!: () => void;
  const screenshotPending = new Promise<void>(resolve => { reachedScreenshot = resolve; });
  d.intercept(method => {
    if (method !== "Page.captureScreenshot") return;
    reachedScreenshot();
    return new Promise(() => {});
  });
  const take = assert.rejects(session.takeImage!(who, { region: "viewport" }, hooks), isCode("canceled"));
  await screenshotPending;
  await session.close(who);
  await take;
  await session.open(who);

  d.intercept(method => method === "DOM.enable" ? new Promise(() => {}) : undefined);
  const pick = assert.rejects(session.pick(who, hooks.signal), isCode("canceled"));
  void session.close(who);
  void session.open(who);
  d.intercept();
  const next = session.pick(who, hooks.signal);
  d.notice({ t: "picked", backendNodeId: 5 });
  await pick;
  assert.match(await next, /^article/);
  assert.equal(d.views.filter(cmd => cmd.op === "open").length, 1);
  assert.equal(d.views.filter(cmd => cmd.op === "close").length, 0);
});

test("destruye la vista al liberar el dueño oculto, cambiar el ajuste, limpiar datos o disponer la sesión", async t => {
  for (const reason of ["release", "remember", "clear", "dispose"] as const) {
    await t.test(reason, async sub => {
      const { d, session, open } = harness(sub, { remember: () => true });
      const who = Symbol();
      await open(who);
      await session.close(who);
      assert.equal(d.views.filter(cmd => cmd.op === "close").length, 0);
      if (reason === "release") await session.release(who);
      else if (reason === "remember") session.discardParked!();
      else if (reason === "dispose") await session.dispose();
      else {
        const cleared = session.clearData(null);
        await assert.rejects(session.open(who), isCode("busy"));
        d.notice({ t: "cleared", ok: true });
        await cleared;
        assert.deepEqual(d.views.slice(-2).map(cmd => cmd.op), ["close", "clearData"]);
      }
      assert.equal(d.views.filter(cmd => cmd.op === "close").length, 1);
      assert.equal(session.view().url, null);
      assert.equal(session.owner(), null);
    });
  }
});

test("un dueño distinto recibe una vista nueva y la pérdida del puente descarta la vista oculta", async t => {
  const { d, session, open, replace } = harness(t, { remember: () => true });
  const a = Symbol();
  const b = Symbol();
  await open(a);
  await session.close(a);
  const bOpened = session.open(b);
  assert.deepEqual(d.views.slice(-2).map(cmd => cmd.op), ["close", "open"]);
  assert.equal(session.view().url, null);
  d.state({ state: "closed", url: null });
  d.state({ url: urlB, requestId: d.openId() });
  await bOpened;
  assert.equal(session.view().url, "example.org/pedidos");
  await session.release(a);
  assert.equal(session.owner(), b);
  await session.close(b);

  const next = peer();
  replace(next.connection);
  assert.equal(session.view().state, "closed");
  const reopened = session.open(b);
  assert.deepEqual(next.views.map(cmd => cmd.op), ["open"]);
  next.state({ url: "about:blank", requestId: next.openId() });
  await reopened;
  assert.equal(session.view().url, null);
});

test("la partición se decide al abrir y una pestaña con DevTools se destruye al cerrar", async t => {
  let remember = true;
  const { d, session } = harness(t, { remember: () => remember });
  const who = Symbol();
  const opened = session.open(who);
  remember = false;
  assert.ok(d.views.some(cmd => cmd.op === "open" && cmd.remember === true));
  d.state({ requestId: d.openId(), devtools: true });
  await opened;
  remember = true;
  await session.close(who);
  assert.equal(d.views.at(-1)?.op, "close");
});

test("el ajuste debe estar activo al abrir y cerrar; una vista local o con selector pendiente se destruye", async t => {
  for (const variant of ["ausente", "al abrir", "al cerrar", "local", "carpeta registrada", "selector pendiente"] as const) {
    await t.test(variant, async sub => {
      let remember = variant !== "al abrir";
      const { d, session, open } = harness(sub, variant === "ausente" ? {} : { remember: () => remember });
      const who = Symbol();
      await open(who, variant === "local" ? { url: "jav-local://simulado/index.html" } : {});
      remember = variant !== "al cerrar";
      if (variant === "carpeta registrada") {
        const folder = session.openFolder(who);
        d.notice({ t: "folder", ok: true, label: "local" });
        await folder;
      }
      const folder = variant === "selector pendiente"
        ? assert.rejects(session.openFolder(who), isCode("canceled"))
        : null;
      await session.close(who);
      assert.equal(d.views.at(-1)?.op, "close");
      d.notice({ t: "folder", ok: true, label: "local" });
      await folder;
    });
  }
});

test("cerrar A y abrir B descarta el éxito, el fallo y el plazo de la apertura anterior", async t => {
  for (const earlyResult of ["open", "crashed", "none"] as const) {
    await t.test(earlyResult, async sub => {
      const { d, session } = harness(sub, { limits: { openMs: 30 } });
      const who = Symbol();
      const a = assert.rejects(session.open(who), isCode("closedDuring"));
      const aId = d.openId();
      if (earlyResult !== "none") d.state({ state: earlyResult, requestId: aId });
      void session.close(who);
      const b = session.open(who);
      const bId = d.openId();
      assert.notEqual(aId, bId);
      d.state({ state: "crashed" });
      d.state({ requestId: aId });
      assert.equal(session.view().state, "opening");
      d.state({ state: "closed", url: null });
      d.state({ requestId: bId, url: urlB });
      await Promise.all([a, b]);
      d.state({ requestId: aId, state: "crashed" });
      await setTimeout(40);
      assert.equal(session.owner(), who);
      assert.equal(session.view().url, "example.org/pedidos");
      assert.equal(d.views.filter(cmd => cmd.op === "close").length, 1);
    });
  }
});

test("una apertura que agota su plazo se cierra y sus avisos etiquetados no completan la siguiente", async t => {
  const { d, session } = harness(t, { limits: { openMs: 20 } });
  const who = Symbol();
  const timedOut = assert.rejects(session.open(who), isCode("closedDuring"));
  const first = d.openId();
  await setTimeout(30);
  await timedOut;
  assert.equal(d.views.at(-1)?.op, "close");
  const opened = session.open(who);
  d.state({ state: "closed", url: null });
  d.state({ requestId: first });
  assert.equal(session.view().state, "opening");
  d.state({ requestId: d.openId(), url: urlB });
  await opened;
  await setImmediate();
  assert.equal(session.view().url, "example.org/pedidos");
});

test("frame web: `navigate` devuelve su orden y la vista solo la informa cuando llega la página de esa orden", async t => {
  const { d, session, open } = harness(t);
  const who = Symbol();
  await open(who, { navigation: { generation: 1, phase: "committed" } });
  const first = session.view().navigationId;
  assert.equal(first, d.openId());
  const reply = await session.navigate(who, urlB);
  assert.equal(reply.ok, true);
  const id = reply.ok ? reply.navigationId! : -1;
  assert.ok(id > first!);
  // El acuse ya salió; la vista aún enseña la página anterior (su orden) y sin dirección confirmable.
  assert.equal(session.view().navigationId, first);
  assert.equal(session.view().href ?? null, null);
  d.state({ url: urlB, requestId: id, navigation: { generation: 2, phase: "committed" } });
  assert.equal(session.view().navigationId, id);
});
