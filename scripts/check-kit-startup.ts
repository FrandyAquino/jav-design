/** Creación real de proyectos con Arc en Chrome y una carpeta desechable por muestra. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { starterDocument } from "../src/core/library/starter.ts";
import { startSession, until, sleep, type Page, type Session } from "./benchmark/harness.ts";

const arg = (name: string) => {
  const index = process.argv.indexOf("--" + name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const baseline = process.argv.includes("--baseline");
const out = resolve(arg("out") ?? ".factory/kit-startup");
const runs = Number(arg("runs") ?? 1);
assert.ok(Number.isInteger(runs) && runs >= 1 && runs <= 20);
await mkdir(out, { recursive: true });

async function click(p: Page, selector: string) {
  const query = `document.querySelector(${JSON.stringify(selector)})`;
  await until(() => p.evaluate(`!!${query} && !${query}.disabled`), 15_000);
  await p.evaluate(`${query}.click()`);
}

// Un único reloj del navegador. Se espera un cuadro más después de que aparezca el lienzo
// con el panel solicitado, para incluir el trabajo de estilo y layout del primer cuadro.
const probe = `
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', event => {
        if (window.started && typeof event.data === 'string' && event.data.startsWith('{"type":"doc",')) {
          window.received ??= performance.now() - window.started;
          window.docCount = (window.docCount ?? 0) + 1;
        }
      });
    }
  };
  window.measureStart = (selector, systems) => {
    window.started = performance.now();
    let previous = window.started, maxGap = 0, editorAt, gridAt;
    function frame() {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - previous);
      previous = now;
      const editor = !document.querySelector('[data-jav-home]') && document.querySelector('[data-jav-world]');
      const first = document.querySelector('#lib-section-components [role=option] [data-jav-thumb] [data-jav-id]');
      if (editor) editorAt ??= Math.round(now - window.started);
      if (document.querySelector('#lib-section-components')) gridAt ??= Math.round(now - window.started);
      if (!editor || !window.received || (systems && !first)) return requestAnimationFrame(frame);
      requestAnimationFrame(() => {
        const end = performance.now();
        window.result = {
          readyMs: Math.round(end - window.started), receivedMs: Math.round(window.received),
          editorMs: editorAt, gridMs: gridAt, snapshots: window.docCount,
          maxGapMs: Math.round(Math.max(maxGap, end - previous)),
          active: document.querySelector('[data-page-id][aria-selected=true]')?.dataset.pageId,
          worldNodes: editor.querySelectorAll('[data-jav-id]').length,
          thumbnails: document.querySelectorAll('[data-jav-thumb]:has([data-jav-id])').length,
          previewNodes: document.querySelectorAll('[data-jav-thumb] [data-jav-id]').length,
          options: document.querySelectorAll('#lib-section-components [role=option]').length,
          empty: !!document.querySelector('#canvas-empty-title')
        };
      });
    }
    requestAnimationFrame(frame);
    document.querySelector(selector).click();
  };
`;

interface Measurement {
  readyMs: number; receivedMs: number; maxGapMs: number; active: string;
  editorMs: number; gridMs?: number; snapshots: number;
  worldNodes: number; thumbnails: number; previewNodes: number; options: number; empty: boolean;
}

async function checkInteraction({ page: p, rpc }: Session, systems: boolean) {
  const world = "[data-jav-world]";
  const wait = (expression: string) => until(() => p.evaluate<boolean>(expression), 15_000);
  if (!systems) {
    await click(p, '[aria-labelledby="canvas-empty-title"] button');
    await wait(`!!document.querySelector('${world} [data-jav-type="frame"]')`);
  } else {
    const option = "#lib-section-components [role=option]";
    const key = async (key: string, windowsVirtualKeyCode: number) => {
      for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
    };
    await p.evaluate(`document.querySelector('${option}').focus()`);
    await key("End", 35);
    await wait(`document.activeElement.matches('${option}:last-child') &&
      !!document.querySelector('${option}:last-child [data-jav-id]') && !document.querySelector('${option}:first-child [data-jav-id]')`);
    await p.evaluate(`document.querySelector('input[aria-label="Buscar en librerías"]').focus()`);
    await p.send("Input.insertText", { text: "Arc/Button/Primary" });
    await wait(`document.querySelectorAll('${option}').length < 398 && !!document.querySelector('${option} [data-jav-id="arc-button"]')`);
    await key("ArrowDown", 40);
    await key("Enter", 13);
    await wait(`!!document.querySelector('${world} [data-jav-instance]')`);
  }
  const work = await rpc("getNodes", { page: "page-2", depth: 0 });
  assert.equal(work.nodes.length, 1);
  assert.equal(work.nodes[0].type, systems ? "instance" : "frame");
  if (systems) assert.equal(work.nodes[0].ref, "arc-button");
  await click(p, '[data-page-id="page-1"]');
  await wait(`!!document.querySelector('${world} [data-jav-id="arc-kit"]')`);
  await click(p, '[data-page-id="page-2"]');
  await wait(`!!document.querySelector('${world} [data-jav-id="${work.nodes[0].id}"]') && !document.querySelector('${world} [data-jav-id="arc-kit"]')`);
  const state = await rpc("getState", { detail: "concise" });
  assert.equal(state.pages[0].topLevel, 18);
  assert.equal(state.componentCount, 398);
}

async function run(systems: boolean, iteration: number) {
  const session = await startSession({ docs: { original: starterDocument("Original") }, width: 1440, height: 900,
    distDir: arg("dist"), serverRoot: arg("server-root") });
  const p = session.page;
  try {
    await p.send("Page.addScriptToEvaluateOnNewDocument", { source: probe });
    await p.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await p.send("Page.navigate", { url: `http://127.0.0.1:${session.port}/` });
    await click(p, systems ? '[data-jav-home] button[aria-label="Sistemas de diseño"]' : '[aria-label="Nuevo proyecto · Arc UI"]');
    const create = systems ? '[data-home-kit="arc"]' : '[data-jav-home] form button[type=submit]';
    await until(() => p.evaluate(`!!document.querySelector('${create}:enabled')`), 15_000);
    await sleep(250);
    await p.evaluate(`window.measureStart('${create}', ${systems})`);
    const measured = await until(() => p.evaluate<Measurement | undefined>("window.result"), 45_000);
    const state = await session.rpc("getState", { detail: "concise" });
    const route = systems ? "systems" : "form";
    console.log(route, iteration, JSON.stringify(measured));
    assert.equal(state.componentCount, 398);
    assert.equal(state.pages[0].topLevel, 18);
    assert.equal(measured.active, state.activePage.id);
    if (!baseline) {
      assert.equal(measured.snapshots, 1);
      assert.equal(state.pages.length, 2);
      assert.equal(state.pages[1].topLevel, 0);
      assert.equal(measured.active, state.pages[1].id);
      assert.ok(measured.empty);
      assert.equal(measured.worldNodes, 0);
      if (systems) assert.ok(measured.thumbnails > 0 && measured.thumbnails <= 24);
    }
    if (systems) assert.equal(measured.options, 398);
    if (!iteration) {
      const shot = await p.send("Page.captureScreenshot", { format: "png" });
      await writeFile(resolve(out, route + ".png"), Buffer.from(shot.data, "base64"));
      if (!baseline) await checkInteraction(session, systems);
    }
    assert.deepEqual(p.errors, []);
    return { route, iteration, ...measured };
  } catch (error) {
    console.error(p.errors, await p.evaluate("document.body.innerText.slice(0, 450)"));
    throw error;
  } finally { await session.close(); }
}

const samples = [];
for (let i = 0; i < runs; i++) {
  for (const systems of [false, true]) samples.push(await run(systems, i));
}
await writeFile(resolve(out, "report.json"), JSON.stringify(samples, null, 2) + "\n");
