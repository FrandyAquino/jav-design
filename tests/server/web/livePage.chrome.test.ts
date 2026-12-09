import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import type { WebNode } from "../../../src/core/web/webTree.ts";
import { createRawCdp, type CdpParams, type RawCdpClient } from "../../../src/server/web/cdp.ts";
import { launchChrome } from "../../../src/server/web/chrome.ts";
import { createDecoderPool } from "../../../src/server/web/decoderPool.ts";
import { captureLive } from "../../../src/server/web/liveExtract.ts";

const chromePath = process.env.CHROME_PATH;
const hasChrome = !!chromePath && statSync(chromePath, { throwIfNoEntry: false })?.isFile();
const withChrome = { skip: hasChrome ? false : "sin CHROME_PATH", timeout: 30_000 } as const;
const viewport = { width: 800, height: 600 };
const rec = (value: unknown) => value as CdpParams;

async function withPage(run: (page: {
  send(method: string, params?: CdpParams): Promise<CdpParams>;
  evaluate<T>(expression: string): Promise<T>;
  load(html: string): Promise<void>;
  capture(options?: { prepare?: boolean; beforeRaw?: () => Promise<unknown>; afterRaw?: () => Promise<unknown> }): ReturnType<typeof captureLive>;
}) => Promise<void>) {
  const chrome = await launchChrome({ chromePath: chromePath!, size: viewport });
  const client = createRawCdp(chrome.input, chrome.output);
  try {
    const targets = (await client.send("Target.getTargets")).targetInfos as CdpParams[];
    const { targetId } = targets.find(target => target.type === "page")!;
    const sessionId = String((await client.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    const send = (method: string, params: CdpParams = {}) => client.send(method, params, sessionId);
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { ...viewport, mobile: false, deviceScaleFactor: 1 });
    const frameId = rec(rec((await send("Page.getFrameTree")).frameTree).frame).id;
    const world = await send("Page.createIsolatedWorld", { frameId, worldName: "jav-prueba-m4" });
    const contextId = Number(world.executionContextId);
    const pool = createDecoderPool();
    await run({
      send,
      async evaluate<T>(expression: string) {
        const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        assert.equal(reply.exceptionDetails, undefined, expression);
        return rec(reply.result).value as T;
      },
      async load(html) {
        await send("Page.setDocumentContent", { frameId, html: '<!doctype html><style>body{margin:0}p{margin:0}</style>' + html });
      },
      capture({ prepare, beforeRaw, afterRaw } = {}) {
        const observed: RawCdpClient = beforeRaw || afterRaw ? {
          ...client,
          async sendRaw(...args) {
            await beforeRaw?.();
            const bytes = await client.sendRaw(...args);
            await afterRaw?.();
            return bytes;
          },
        } : client;
        const job = pool.start();
        return captureLive(observed, { sessionId, contextId }, job, { region: "page", prepareOffscreen: prepare }, {
          signal: new AbortController().signal,
          onGhost() {}, log() {},
        }).finally(() => job.close());
      },
    });
  } finally {
    client.close();
    await chrome.kill();
  }
}

function* walk(node: WebNode): Generator<WebNode> {
  yield node;
  if (node.k === "box") for (const child of node.children) yield* walk(child);
}

const texts = (root: WebNode) => [...walk(root)].flatMap(node => node.k === "text" ? [node.text] : []);

test("Chrome: body encierra la página y la tabla conserva su scroll, sus sticky y su recorte", withChrome, async () => {
  await withPage(async page => {
    await page.load(`
      <style>
        html,body { height: 100%; } html { overflow: hidden; } body { overflow: auto; }
        header { position: sticky; top: 0; height: 40px; background: #cfc; }
        #grid { width: 270px; height: 128px; overflow: auto; }
        table { width: 540px; table-layout: fixed; border-spacing: 0; }
        th,td { height: 39px; padding: 0; } thead th { position: sticky; top: 0; background: #cce; }
        tbody th { position: sticky; left: 0; background: #efe; }
        aside { display: flow-root; height: 36px; overflow: clip; }
      </style>
      <main>
        <div style="height:120px"></div><header>Cabecera de body</header>
        <div style="height:470px"></div>
        <div id="grid"><table><thead><tr><th>C1</th><th>C2</th><th>Columna lejana</th></tr></thead>
          <tbody>${Array.from({ length: 12 }, (_, i) =>
            '<tr><th>Fila ' + i + '</th><td>Datos ' + i + '</td><td>Datos lejanos ' + i + '</td></tr>').join("")}</tbody>
        </table></div>
        <aside><div style="margin-top:120px">Oculto en máscara</div></aside>
        <div style="height:700px"></div>
        <footer>Pie de body</footer>
      </main>`);
    const source = await page.evaluate<{ height: number; expectedHeader: number; expectedColumn: number }>(`(() => {
      document.body.scrollTop = 480;
      const grid = document.querySelector("#grid");
      grid.scrollTop = 115;
      grid.scrollLeft = 90;
      const heading = document.querySelector("thead th:nth-child(2)").getBoundingClientRect();
      const column = document.querySelector("tbody tr:nth-child(4) th").getBoundingClientRect();
      return { height: document.body.scrollHeight, expectedHeader: heading.y + 480, expectedColumn: column.x };
    })()`);
    const output = await page.capture();
    const root = output.v2.tree.root;
    const nodes = [...walk(root)];
    const boxWith = (text: string) => nodes.find(node => node.k === "box" && node.tag !== "body" &&
      node.children.some(child => child.k === "text" && child.text === text));
    assert.equal(root.box.h, source.height);
    assert.deepEqual(output.page!.coverage.reasons, []);
    assert.equal(boxWith("Cabecera de body")?.box.y, 120);
    assert.equal(boxWith("C2")?.box.y, source.expectedHeader, "la cabecera conserva el desplazamiento vertical de la tabla");
    assert.equal(boxWith("Fila 3")?.box.x, source.expectedColumn, "la primera columna conserva el desplazamiento horizontal de la tabla");
    assert.ok(texts(root).includes("Pie de body"));
    assert.deepEqual(texts(root).filter(text => /máscara|lejan[ao]|Fila 11/.test(text)), []);
    assert.deepEqual(await page.evaluate("[window.scrollY,document.body.scrollTop,grid.scrollLeft,grid.scrollTop]"), [0, 480, 90, 115]);
  });
});

test("Chrome: rápido y preparación desde el fondo conservan todo el contenido finito montado", withChrome, async () => {
  await withPage(async page => {
    await page.load('<main><header>Inicio finito</header><div style="height:14800px;background:#eee"></div><footer>Fin montado</footer></main>');
    const source = await page.evaluate<{ height: number; y: number }>(`(async () => {
      scrollTo(0, 14100);
      await new Promise(requestAnimationFrame);
      return {height:document.scrollingElement.scrollHeight,y:scrollY};
    })()`);
    const fast = await page.capture();
    assert.equal(fast.page!.coverage.steps, 0);
    assert.deepEqual(fast.page!.coverage.reasons, []);
    const prepared = await page.capture({ prepare: true });
    assert.deepEqual(prepared.page!.coverage, {
      reasons: ["end"], start: 0, end: source.height, extent: source.height, steps: 20,
      pendingImages: 0, missingImages: 0, panes: [],
    });
    for (const output of [fast, prepared]) {
      assert.equal(output.v2.tree.root.box.h, source.height);
      assert.deepEqual(texts(output.v2.tree.root), ["Inicio finito", "Fin montado"]);
    }
    assert.equal(await page.evaluate("scrollY"), source.y);
  });
});

test("Chrome: prepara las imágenes montadas del panel detrás del recorte de la carcasa", withChrome, async () => {
  await withPage(async page => {
    await page.load(`<style>html,body,main{height:100%}html,body{overflow:hidden}main{overflow:auto}</style>
      <main><div style="height:1800px"></div><img id="photo" loading="lazy" width="32" height="32"
      src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3C/svg%3E"></main>`);
    const out = await page.capture();
    assert.deepEqual(out.notes, ["lazyForced"]);
    assert.deepEqual(out.page!.coverage.reasons, []);
    assert.deepEqual(await page.evaluate("[document.querySelector('main').scrollTop,photo.loading]"), [0, "lazy"]);
  });
});

test("Chrome: un feed fuera del presupuesto conserva su intervalo visible", withChrome, async () => {
  await withPage(async page => {
    await page.load(`<main role="feed"><header>Inicio no visitado</header><div style="height:17000px"></div>
      <section style="height:400px">Entrada visible</section><div style="height:2000px"></div><footer>Fin no visitado</footer></main>`);
    const { extent, start } = await page.evaluate<{ extent: number; start: number }>(`(() => {
      scrollTo(0, 16980);
      return {extent:document.scrollingElement.scrollHeight,start:scrollY};
    })()`);
    const out = await page.capture({ prepare: true });
    assert.deepEqual(out.page!.coverage, { reasons: ["end", "limit"], start, end: start + viewport.height, extent, steps: 0,
      pendingImages: 0, missingImages: 0, panes: [] });
    assert.equal(out.v2.tree.root.box.h, viewport.height);
    assert.deepEqual(texts(out.v2.tree.root), ["Entrada visible"]);
    assert.equal(await page.evaluate("scrollY"), start);
  });
});

const SCROLL_PAGE = `
  <main><div id="before" style="height:80px"></div><header style="position:sticky;top:0;height:40px;background:#cfc">Ancla</header>
  <div id="after" style="height:2400px"></div></main>
  <button id="focus" style="position:fixed;top:10px;right:10px">Foco</button>`;

test("Chrome: scrollspy cancela y restaura el desplazamiento propio en el mismo documento", withChrome, async () => {
  await withPage(async page => {
    await page.load('<html style="scroll-behavior:smooth;overflow-anchor:none">' + SCROLL_PAGE);
    const before = await page.evaluate<unknown[]>(`(async () => {
      scrollTo({top:900,behavior:"instant"});
      await new Promise(requestAnimationFrame);
      addEventListener("scroll", () => {
        history.replaceState(null, "", "#scrollspy");
        document.querySelector("#focus").focus({preventScroll:true});
      }, {once:true});
      return [scrollY, document.documentElement.getAttribute("style")];
    })()`);
    await assert.rejects(page.capture({ prepare: true }), { code: "canceled" });
    assert.deepEqual(await page.evaluate("[scrollY,document.documentElement.getAttribute('style'),location.hash,document.activeElement.id]"),
      [...before, "#scrollspy", "focus"]);
  });
});

test("Chrome: la preparación deja el nuevo scroll y foco cuando interviene la persona", withChrome, async () => {
  await withPage(async page => {
    await page.load(SCROLL_PAGE);
    await page.evaluate(`(async () => {
      scrollTo(0, 900);
      await new Promise(requestAnimationFrame);
      window.firstVisit = new Promise(resolve => addEventListener("scroll", () => resolve(true), {once:true}));
    })()`);
    const result = page.capture({ prepare: true });
    void result.catch(() => {});
    await page.evaluate("window.firstVisit");
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 767, y: 18, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 767, y: 18, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 300, y: 100, deltaX: 0, deltaY: 260 });
    await assert.rejects(result, { code: "canceled" });
    const after = await page.evaluate<{ y: number; focus: string }>(`(async () => {
      await new Promise(requestAnimationFrame);
      return {y:scrollY,focus:document.activeElement.id};
    })()`);
    assert.equal(after.focus, "focus");
    assert.equal(after.y, 560, "la rueda cambia el último scroll propio de 300 a 560");
  });
});

test("Chrome: comprueba offsets, identidad y ancla normal justo después del snapshot", withChrome, async () => {
  await withPage(async page => {
    for (const change of [
      "scrollTo(0, 700)",
      "document.body.replaceWith(document.body.cloneNode(true))",
      "before.style.height='130px';after.style.height='2350px'",
    ]) {
      await page.load(SCROLL_PAGE);
      await page.evaluate("scrollTo(0, 500)");
      await assert.rejects(page.capture({ afterRaw: () => page.evaluate(change) }), { code: "canceled" }, change);
    }
  });
});

test("Chrome: rechaza los offsets transitorios grabados en el snapshot", withChrome, async () => {
  await withPage(async page => {
    for (const [style, scroller] of [
      ["", "document.scrollingElement"],
      ["<style>html,body{height:100%}html{overflow:hidden}body{overflow:auto}</style>", "document.body"],
    ] as const) {
      await page.load(style + SCROLL_PAGE);
      if (style) await page.send("Emulation.setDeviceMetricsOverride", { ...viewport, mobile: false, deviceScaleFactor: 2 });
      await page.evaluate(scroller + ".scrollTop=500");
      assert.ok((await page.capture()).v2.tree.root);
      await assert.rejects(page.capture({
        beforeRaw: () => page.evaluate(scroller + ".scrollTop=700"),
        afterRaw: () => page.evaluate(scroller + ".scrollTop=500"),
      }), { code: "convert" });
    }
  });
});

test("Chrome: la captura rápida acepta un cambio de foco por script que no altera la geometría", withChrome, async () => {
  await withPage(async page => {
    await page.load(SCROLL_PAGE);
    await page.evaluate("scrollTo(0, 500)");
    const out = await page.capture({ afterRaw: () => page.evaluate("document.querySelector('#focus').focus({preventScroll:true})") });
    assert.deepEqual(out.page!.coverage.reasons, []);
    assert.deepEqual(await page.evaluate("[scrollY,document.activeElement.id]"), [500, "focus"]);
  });
});
