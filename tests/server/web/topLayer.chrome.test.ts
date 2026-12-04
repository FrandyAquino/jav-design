// Capa superior del extractor v2 (spec 066 · D2.3) con Chrome real: el ayudante enumera `:modal`/`:popover-open`
// (con su `backendNodeId` por CDP) y el decodificador compone el árbol con esa lista antes de podar nada. Sin
// `CHROME_PATH` las pruebas se omiten, como el humo de v2.
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import { finishDecode, planDecode } from "../../../src/core/web/snapshot/snapshotDecode.ts";
import { parseWebTree, type WebNode } from "../../../src/core/web/webTree.ts";
import { type CdpParams, type RawCdpClient, createRawCdp } from "../../../src/server/web/cdp.ts";
import { launchChrome } from "../../../src/server/web/chrome.ts";
import { captureSnapshotBytes, prepareSnapshotSession, runSnapshotHelper } from "../../../src/server/web/snapshot.ts";
import type { SnapshotHelperOutput } from "../../../src/server/web/snapshotHelper.ts";

const chromePath = process.env.CHROME_PATH;
const hasChrome = (() => {
  try {
    return !!chromePath && statSync(chromePath).isFile();
  } catch {
    return false;
  }
})();
const withChrome = { skip: hasChrome ? false : "sin CHROME_PATH", timeout: 60_000 } as const;

const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null ? (v as CdpParams) : {});
type Box = Extract<WebNode, { k: "box" }>;

function* walk(node: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [node];
  while (stack.length > 0) {
    const x = stack.pop()!;
    yield x;
    if (x.k === "box") for (const c of x.children) stack.push(c);
  }
}
const texts = (n: WebNode): string[] => [...walk(n)].flatMap((x) => (x.k === "text" || x.k === "field" ? [x.text] : []));
/** Primer nodo (en preorden) cuyo subárbol contiene `text` y que es una caja con esa etiqueta. */
const boxWith = (root: WebNode, tag: string, text: string): Box | undefined =>
  [...walk(root)].find((n): n is Box => n.k === "box" && n.tag === tag && texts(n).some((t) => t.includes(text)));

interface Page {
  cdp: RawCdpClient;
  sessionId: string;
  contextId: number;
}

async function withPage<T>(html: string, run: (p: Page) => Promise<T>): Promise<T> {
  const chrome = await launchChrome({ chromePath: chromePath!, size: { width: 800, height: 600 } });
  const cdp = createRawCdp(chrome.input, chrome.output);
  try {
    const infos = (await cdp.send("Target.getTargets")).targetInfos as unknown[];
    const targetId = String(rec(infos.find((t) => rec(t).type === "page")).targetId);
    const sessionId = String((await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    prepareSnapshotSession(cdp, sessionId);
    const s = (m: string, p: CdpParams = {}) => cdp.send(m, p, sessionId);
    await s("Page.enable");
    const frameId = String(rec(rec((await s("Page.getFrameTree")).frameTree).frame).id);
    await s("Page.setDocumentContent", { frameId, html });
    const world = await s("Page.createIsolatedWorld", { frameId, worldName: "jav-prueba", grantUniveralAccess: false });
    return await run({ cdp, sessionId, contextId: Number(world.executionContextId) });
  } finally {
    cdp.close();
    await chrome.kill();
  }
}

/** Camino real: snapshot → plan → ayudante (con la capa superior) → árbol. */
async function decodeV2(p: Page): Promise<{ root: WebNode; helper: SnapshotHelperOutput }> {
  const bytes = await captureSnapshotBytes(p.cdp, p.sessionId);
  const planned = planDecode(JSON.parse(new TextDecoder().decode(bytes)), { viewport: { w: 800, h: 600 } });
  const helper = await runSnapshotHelper(p.cdp, { sessionId: p.sessionId, contextId: p.contextId }, planned.plan);
  return { root: parseWebTree(finishDecode(planned, helper.json)).root, helper: JSON.parse(helper.json) as SnapshotHelperOutput };
}

const PAGE = `<!doctype html><html><head><style>
  body { margin: 0; font: 16px/1.2 sans-serif; }
  dialog { margin: 0; padding: 0; border: 0; background: #fff; }
</style></head><body>
  <main style="position: relative; width: 100px; height: 100px; overflow: hidden; background: #eee">
    <dialog id="nm" open style="position: absolute; inset: auto; left: 300px; top: 300px; width: 50px; height: 50px">NOMODAL</dialog>
    <section style="position: absolute; left: 500px; top: 500px; width: 40px; height: 40px; overflow: hidden">
      <dialog id="mb" style="position: absolute; inset: auto; left: 200px; top: 150px; width: 200px; height: 80px">MODALB</dialog>
    </section>
  </main>
  <article style="width: 100px; height: 100px; margin: 20px; transform: rotate(90deg); background: #ddd">
    <dialog id="mc" style="position: absolute; inset: auto; left: 400px; top: 300px; width: 200px; height: 60px">MODALC</dialog>
  </article>
  <div style="position: relative; width: 300px; height: 100px; overflow: hidden; background: #ccc">
    <div style="margin-top: -60px; height: 40px; opacity: 0.5; background: red">ESCONDIDO<span style="position: absolute; left: 10px; top: 60px; width: 80px; height: 30px; background: blue">GLOBO</span></div>
  </div>
  <script>
    document.getElementById("mb").showModal();
    document.getElementById("mc").showModal();
  </script>
</body></html>`;

test("Chrome real: (a) no modal fuera del recorte se poda, (b) modal bajo un ancestro que recorta fuera sigue, (c) sin el giro de su ancestro, opacidad del intermedio rescatado", withChrome, async () => {
  await withPage(PAGE, async (p) => {
    const { root, helper } = await decodeV2(p);
    assert.equal(helper.topKnown, true);
    assert.equal(helper.top.length, 2, "los dos modales, enumerados por el ayudante");
    const all = texts(root);
    assert.ok(!all.some((t) => t.includes("NOMODAL")), "(a) un <dialog open> no modal fuera del recorte no sale");
    const b = boxWith(root, "dialog", "MODALB");
    assert.ok(b, "(b) el modal bajo una sección fuera del recorte sale");
    assert.equal(b.abs, true);
    assert.deepEqual({ ...b.box }, { x: 200, y: 150, w: 200, h: 80 });
    const c = boxWith(root, "dialog", "MODALC");
    assert.ok(c, "(c)");
    assert.equal(c.rot, undefined, "(c) la capa superior no hereda el rotate(90deg) de su ancestro");
    assert.deepEqual({ ...c.box }, { x: 400, y: 300, w: 200, h: 60 });
    // Los dos al final de la raíz, cada uno con su fondo delante.
    const tail = (root as Box).children.slice(-4).map((n) => (n.k === "box" ? n.tag : n.k));
    assert.deepEqual(tail, ["backdrop", "dialog", "backdrop", "dialog"]);
    // Intermedio fuera del recorte con opacity 0.5: envoltorio sin pintura propia (sin el rojo) con el globo dentro.
    assert.ok(!all.some((t) => t.includes("ESCONDIDO")));
    const wrap = [...walk(root)].find((n): n is Box => n.k === "box" && n.style.opacity === 0.5);
    assert.ok(wrap, "el envoltorio conserva la opacidad");
    assert.deepEqual({ ...wrap.style }, { opacity: 0.5 });
    assert.ok(texts(wrap).some((t) => t.includes("GLOBO")), "el globo va dentro del envoltorio (pinta al 50 %)");
  });
});

test("Chrome real: 8 diálogos no modales no gastan el tope y un <button popover> abierto absoluto está en la capa superior", withChrome, async () => {
  const nonModal = Array.from({ length: 8 }, (_, k) => `<dialog open style="position: absolute; inset: auto; left: ${k * 60}px; top: 10px; width: 50px; height: 30px">NM${k}</dialog>`).join("");
  const html = `<!doctype html><html><head><style>body { margin: 0; font: 16px sans-serif; } dialog { margin: 0; padding: 0; border: 0; }</style></head><body>
    ${nonModal}
    <dialog id="m" style="position: absolute; inset: auto; left: 100px; top: 200px; width: 300px; height: 100px">REALMODAL</dialog>
    <button id="b" popover="manual" style="position: absolute; inset: auto; left: 500px; top: 400px; width: 120px; height: 40px; margin: 0">BOTONPOP</button>
    <script>document.getElementById("m").showModal(); document.getElementById("b").showPopover();</script>
  </body></html>`;
  await withPage(html, async (p) => {
    const { root, helper } = await decodeV2(p);
    assert.equal(helper.top.length, 2, "solo lo que de verdad está en la capa superior");
    const kids = (root as Box).children;
    // Fondo del modal delante; el `::backdrop` de un popover es transparente por defecto y no sale.
    assert.deepEqual(kids.slice(-3).map((n) => (n.k === "box" ? n.tag : n.k)), ["backdrop", "dialog", "field"]);
    const modal = boxWith(root, "dialog", "REALMODAL");
    assert.ok(modal && modal.abs === true, "el modal real sube a la raíz");
    assert.ok(kids.includes(modal), "hijo directo de la raíz");
    const button = kids.find((n) => n.k === "field" && n.text.includes("BOTONPOP"));
    assert.ok(button && button.abs === true, "el botón popover (hoja) sube a la raíz");
    assert.deepEqual({ ...button.box }, { x: 500, y: 400, w: 120, h: 40 });
    for (let k = 0; k < 8; k++) assert.ok(texts(root).some((t) => t.includes(`NM${k}`)), `NM${k} sigue en su sitio`);
  });
});
