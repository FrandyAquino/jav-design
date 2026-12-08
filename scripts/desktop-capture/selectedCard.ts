// Prueba nativa del elemento elegido, el documento editable y la descarga que se abre sin el sitio original.
import assert from "node:assert/strict";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { walk } from "../../src/core/model/tree.ts";
import type { JavNode } from "../../src/core/model/types.ts";
import { createCdp } from "../../src/server/web/cdp.ts";
import { findChrome, launchChrome } from "../../src/server/web/chrome.ts";
import { diffImages } from "../web-capture/pixelDiff.ts";
import { decodePng } from "../web-capture/png.ts";

interface Page {
  eval<T>(expression: string): Promise<T>;
  send<T>(method: string, params?: Record<string, unknown>): Promise<T>;
  close(): void;
}

async function waitFor<T>(label: string, probe: () => Promise<T | false | undefined>): Promise<T> {
  const deadline = Date.now() + 12_000;
  do {
    const value = await probe();
    if (value) return value;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error("Sin respuesta: " + label);
}

const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)} || e.getAttribute('aria-label') === ${JSON.stringify(label)})`;

async function click(page: Page, element: string) {
  await waitFor(element, () => page.eval<boolean>(`(() => { const e = ${element}; if (!e || e.disabled || e.getAttribute('aria-disabled') === 'true') return false; e.click(); return true; })()`));
}

interface CardContext {
  editor: Page;
  openGuest(): Promise<Page>;
  navigate(): Promise<void>;
  origin: string;
  downloads: string;
  out: string;
}

export async function checkSelectedCard({ editor, openGuest, navigate, origin, downloads, out }: CardContext) {
  async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const response = await fetch(origin + "/api/rpc", {
      method: "POST", headers: { "content-type": "application/json", "x-jav-client": "qa" }, body: JSON.stringify({ method, params }),
    });
    const result = await response.json() as { ok: boolean; result: T; error?: string };
    assert.ok(result.ok, result.error || method);
    return result.result;
  }

  await click(editor, button("Navegador web"));
  await waitFor("vista integrada", () => editor.eval<boolean>("window.__f4.msgs.some(x => x.m.type === 'capture:state' && x.m.embedded && x.m.state === 'open')"));
  await navigate();
  const guest = await openGuest();
  let rootId: string;
  try {
    await waitFor("contenido del catálogo", () => guest.eval<boolean>("!!document.querySelector('article img') && document.readyState === 'complete'"));
    await waitFor("ancho de la vista integrada", () => guest.eval<boolean>("innerWidth >= 430"));
    const box = await guest.eval<{ x: number; y: number; width: number; height: number }>(
      "(async () => { await document.fonts.ready; await document.images[0].decode(); return document.querySelector('article').getBoundingClientRect().toJSON(); })()",
    );
    const source = await guest.send<{ data: string }>("Page.captureScreenshot", { format: "png", clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 / await guest.eval<number>("devicePixelRatio") } });
    await writeFile(join(out, "source.png"), Buffer.from(source.data, "base64"));
    await click(editor, button("Elegir elemento"));
    const point = await guest.eval<{ x: number; y: number }>("(() => { const b = document.querySelector('button svg').getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()");
    // Repetir el movimiento permite que la instalación del inspector y la pintura del candidato acaben antes del clic.
    await delay(300);
    await guest.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await waitFor("resaltado del botón", () => editor.eval<boolean>("window.__f4.msgs.some(x => x.m.hoverLabel?.startsWith('button'))"));
    await guest.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await guest.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
    const picked = await waitFor("botón elegido", () => editor.eval<string>("window.__f4.msgs.find(x => x.m.type === 'capture:picked')?.m.label"));
    assert.match(picked, /^button\b/);
    const hoverKey = await editor.eval<string>("window.__f4.msgs.find(x => x.m.hoverLabel?.startsWith('button'))?.m.hoverKey");
    assert.ok(hoverKey);
    assert.equal(await editor.eval("document.querySelector('nav [aria-current]')?.getAttribute('data-inspection-key')"), hoverKey);
    assert.equal(await guest.eval("document.title"), "Catálogo local");
    await click(editor, "document.querySelector('nav button[aria-label*=article]')");
    await waitFor("artículo seleccionado", () => editor.eval<boolean>("window.__f4.msgs.some(x => x.m.label?.startsWith('article'))"));
    await click(editor, button("Capturar"));
    const done = await waitFor("importación", () => editor.eval<{ id: string; ok: boolean; width: number; height: number }>("window.__f4.msgs.find(x => x.m.type === 'capture:done')?.m"));
    assert.ok(done.ok, JSON.stringify(done));
    assert.ok(Math.abs(done.width - box.width) <= 2 && Math.abs(done.height - box.height) <= 2, JSON.stringify({ done, box, trail: await editor.eval("window.__f4.msgs.filter(x => x.m.type === 'capture:picked').map(x=>x.m.label)") }));
    const ghost = await editor.eval<{ w: number; h: number }>("window.__f4.msgs.find(x => x.m.type === 'capture:ghost')?.m");
    assert.ok(ghost && Math.abs(ghost.w - box.width) <= 2 && Math.abs(ghost.h - box.height) <= 2, "La vista previa debe medir lo mismo que la tarjeta");
    rootId = done.id;
  } finally {
    guest.close();
  }
  await click(editor, button("Navegador web"));
  const result = await rpc<{ nodes: JavNode[] }>("getNodes", { ids: [rootId], depth: 24 });
  const nodes: JavNode[] = [];
  walk(result.nodes, node => { nodes.push(node); });
  const title = nodes.find(n => n.text === "Plan inicial");
  assert.ok(title);
  assert.ok(nodes.some(n => n.type === "image") && nodes.some(n => n.type === "path") && nodes.some(n => n.text?.includes("★")));
  const canvasImage = async (name: string) => {
    const image = await rpc<{ data: string }>("exportImage", { id: rootId, format: "png", scale: 1 });
    await writeFile(join(out, name), Buffer.from(image.data, "base64"));
  };
  await canvasImage("canvas-before.png");
  await click(editor, `document.querySelector('[data-layer-id="${rootId}"]')`);
  await click(editor, "document.querySelector('[role=tab][data-value=code]')");
  const download = button("Descargar sitio estático");
  await waitFor("botón de descarga", () => editor.eval<boolean>(`!!(${download}) && !(${download}).disabled`));
  const edit = { type: "ops", ops: [{ op: "update", id: title.id, props: { text: "Plan editado" } }, { op: "update", id: rootId, props: { width: 333 } }] };
  // Mismo socket y mismo turno: la barrera de descarga tiene que esperar estas ediciones.
  await editor.eval(`window.__f4.ws.send(${JSON.stringify(JSON.stringify(edit))}); (${download}).click(); true`);
  await waitFor("descarga de index.html", async () => {
    try { return (await readFile(join(downloads, "index.html"), "utf8")).includes("Plan editado"); } catch { return false; }
  });
  await canvasImage("canvas-edited.png");
  await copyFile(join(downloads, "index.html"), join(out, "index.html"));
  // Primero se deshacen las dos propiedades editadas en lote y luego, con un solo deshacer, la importación.
  assert.ok((await rpc<{ undone: boolean }>("undo", {})).undone);
  const fonts = () => rpc<{ document: unknown[] }>("listFonts", { query: "PruebaLocal" });
  assert.ok((await fonts()).document.length > 0);
  assert.ok((await rpc<{ undone: boolean }>("undo", {})).undone);
  assert.equal((await fonts()).document.length, 0);
  assert.ok(!(await rpc<{ nodes: JavNode[] }>("getNodes", { depth: 0 })).nodes.some(n => n.id === rootId));
  return rootId;
}

export async function reopenSelectedCard(out: string) {
  const chromePath = findChrome(process.env, process.platform);
  assert.ok(chromePath, "Se necesita Chrome para reabrir la descarga");
  const chrome = await launchChrome({ chromePath, size: { width: 900, height: 700 } });
  const cdp = createCdp(chrome.input, chrome.output);
  try {
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const sid = String(sessionId);
    const remote: string[] = [];
    cdp.on("Network.requestWillBeSent", (event, session) => {
      const url = (event.request as { url?: string })?.url ?? "";
      if (session === sid && /^https?:/.test(url)) remote.push(url);
    });
    await cdp.send("Network.enable", {}, sid);
    await cdp.send("Network.setBlockedURLs", { urls: ["http://*", "https://*"] }, sid);
    await cdp.send("Page.navigate", { url: pathToFileURL(join(out, "index.html")).href }, sid);
    const result = await waitFor("sitio editado", async () => {
      const r = await cdp.send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const root = document.body?.firstElementChild;
        if (!root?.textContent.includes('Plan editado')) return false;
        await document.fonts.ready;
        const background = [...root.querySelectorAll('*')].map(e => getComputedStyle(e).backgroundImage).find(s => s.startsWith('url("data:image/'));
        const image = new Image(); image.src = background.slice(5, -2); await image.decode();
        const box = root.getBoundingClientRect();
        return { width: box.width, height: box.height, image: image.naturalWidth, vector: !!root.querySelector('[style*="clip-path:path"]'), fonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family) };
      })()` }, sid);
      return (r.result as { value?: { width: number; height: number; image: number; vector: boolean; fonts: string[] } }).value;
    });
    assert.equal(result.width, 333);
    assert.ok(result.image && result.vector && result.fonts.some(f => f.includes("PruebaLocal")), JSON.stringify(result));
    assert.deepEqual(remote, []);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: result.width, height: result.height, scale: 1 } }, sid);
    await writeFile(join(out, "offline.png"), Buffer.from(String(shot.data), "base64"));
    const compare = async (a: string, b: string, minScore: number) => {
      const diff = diffImages(decodePng(await readFile(join(out, a))), decodePng(await readFile(join(out, b))));
      assert.ok(!diff.sizeMismatch, a + " / " + b);
      assert.ok(diff.score >= minScore, `${a} / ${b}: ${diff.score} < ${minScore}`);
      return { score: diff.score, minScore, different: diff.different, pixels: diff.pixels };
    };
    return { ...result, remote, sourceToCanvas: await compare("source.png", "canvas-before.png", 95), editedToSite: await compare("canvas-edited.png", "offline.png", 97.7) };
  } finally {
    cdp.close();
    await chrome.kill();
  }
}
