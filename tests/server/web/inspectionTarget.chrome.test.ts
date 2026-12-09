// Chrome real por pipe y perfil temporal. El adaptador simula solo los avisos de la vista Electron.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { CaptureError } from "../../../src/server/web/captureSource.ts";
import { createRawCdp, type CdpParams } from "../../../src/server/web/cdp.ts";
import { launchChrome } from "../../../src/server/web/chrome.ts";
import { createDecoderPool } from "../../../src/server/web/decoderPool.ts";
import { DESKTOP_MAIN_SESSION, type DesktopConnection, type DesktopNotice } from "../../../src/server/web/desktopBridge.ts";
import { createDesktopCaptureSession } from "../../../src/server/web/desktopSource.ts";
import { inspectionPath } from "../../../src/server/web/inspectionTarget.ts";

const rec = (v: unknown) => v as CdpParams;
const chromePath = process.env.CHROME_PATH;

test("Chrome: dos ramas profundas, identidad entre mundos y rechazo antes de escribir una selección reubicada", { skip: chromePath ? false : "sin CHROME_PATH" }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "jav-deep-path-"));
  const store = new DocStore(dir);
  t.after(async () => { try { await store.flush(); } finally { await rm(dir, { recursive: true, force: true }); } });
  const chrome = await launchChrome({ chromePath: chromePath!, size: { width: 800, height: 600 } });
  const raw = createRawCdp(chrome.input, chrome.output);
  t.after(async () => { raw.close(); await chrome.kill(); });
  const targets = (await raw.send("Target.getTargets")).targetInfos as CdpParams[];
  const targetId = targets.find(target => target.type === "page")!.targetId;
  const sid = String((await raw.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
  const send = (method: string, params: CdpParams = {}) => raw.send(method, params, sid);
  const frameId = rec(rec((await send("Page.getFrameTree")).frameTree).frame).id;
  const world = async (name: string) => Number((await send("Page.createIsolatedWorld", { frameId, worldName: name })).executionContextId);
  const first = await world("jav-capture");
  const again = await world("jav-capture");
  const other = await world("jav-inspection-other");
  t.diagnostic(String((await raw.send("Browser.getVersion")).product) + " · contextos " + [first, again, other].join(", "));
  assert.equal(first, again);
  assert.notEqual(first, other);

  const branch = (name: string) => '<article id="' + name + '">' + "<div>".repeat(80) + '<button id="leaf-' + name + '">' + name + "</button>" + "</div>".repeat(80) + "</article>";
  await send("Page.setDocumentContent", { frameId, html: "<style>body{display:flex;margin:0}article{width:200px}button{height:50px;width:120px}</style>" + branch("a") + branch("b") });
  const notices = new Set<(n: DesktopNotice) => void>();
  const notify = (n: DesktopNotice) => notices.forEach(fn => fn(n));
  const connection: DesktopConnection = {
    cdp: { ...raw, send, on: (event, fn) => raw.on(event, (p,s) => { if (s === sid) fn(p, DESKTOP_MAIN_SESSION); }) },
    closed: raw.closed,
    close: () => raw.close(),
    onNotice(fn) { notices.add(fn); return () => { notices.delete(fn); }; },
    view(cmd) {
      if (cmd.op === "open") notify({ t:"view", state:"open", url:"https://example.test/", nativePointer:true, canBack:false, canForward:false, devtools:false, loading:false, loadError:null });
    },
  };
  const session = createDesktopCaptureSession({
    bridge:{ connection:() => connection, onConnection:() => () => {} }, decoderPool:createDecoderPool(),
    javPorts:new Set(), ownIps:() => new Set(), lookup:async () => [], log:() => {},
  });
  t.after(() => session.dispose());
  const who = Symbol();
  await session.open(who);
  const pick = async (x: number) => {
    const ctrl = new AbortController();
    const pending = session.pick(who,ctrl.signal);
    pending.catch(() => {});
    try {
      notify({t:"pointer",phase:"hover",x,y:15});
      const end = Date.now() + 5000;
      while (!session.view().inspection && Date.now() < end) await delay(10);
      const hover = session.view().inspection;
      assert.ok(hover && !hover.locked && hover.omittedAfter === 1);
      notify({t:"pointer",phase:"lock",x,y:15});
      await pending;
      return session.view().inspection!.activeKey;
    } finally { ctrl.abort(); }
  };
  const keyA = await pick(15);
  await session.validateSelection!(who,keyA);
  const keyB = await pick(215);
  assert.notEqual(keyA,keyB);
  await session.validateSelection!(who,keyB);
  const domId = async (expression:string) => {
    const obj = rec((await send("Runtime.evaluate",{contextId:first,expression})).result).objectId;
    return Number(rec((await send("DOM.describeNode",{objectId:obj})).node).backendNodeId);
  };
  const leaf = await domId("document.querySelector('#leaf-b')");
  const path = (ctx:number) => inspectionPath(connection,ctx,leaf,"deep-test");
  const before = await path(first);
  const anchors = (entries: typeof before) => entries.map(e => e.backendNodeId);
  const gap = (entries: typeof before) => entries.find(e => e.gapLineage)?.gapLineage;
  assert.deepEqual(anchors(before).slice(0,2), [await domId("document.documentElement"), await domId("document.body")]);
  const independent = await path(other);
  assert.deepEqual(anchors(before),anchors(independent));
  assert.notEqual(gap(before),gap(independent));
  await send("Runtime.evaluate",{ contextId:first, expression:`(() => {
    const a=document.querySelectorAll('#a div'), b=document.querySelectorAll('#b div');
    a[19].append(b[20]);
  })()` });
  const after = await path(again);
  assert.deepEqual(anchors(before),anchors(after), "la hoja, los anclajes y toda la cola conservan sus identidades");
  assert.notEqual(gap(before),gap(after), "la rama omitida cambió sin cambiar la profundidad");

  await store.init();
  const id = store.active;
  const base = await store.get(id);
  const next = { ...base, name: "Captura" };
  const revision = store.headRevision(id);
  await assert.rejects(store.commitIf(id,base,next,{ agent:"Tú",summary:"Captura",nodeIds:[] },undefined,undefined,
    () => session.validateSelection!(who,keyB)), (e:unknown) => e instanceof CaptureError && e.code === "canceled");
  assert.equal(await store.get(id),base);
  assert.equal(store.headRevision(id),revision);
  assert.equal(session.view().inspectionEnd,"changed");
});
