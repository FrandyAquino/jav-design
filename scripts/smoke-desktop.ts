/** Real Electron lifecycle smoke test, with isolated app state and documents.
 * npm run build && npx tsx scripts/build-desktop.ts && npx tsx scripts/smoke-desktop.ts
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";

const root = resolve(import.meta.dirname, "..");
const precision = process.argv.includes("--sprint6");
const shots = join(root, ".factory/shots/sprint6-electron");
if (precision) await mkdir(shots, { recursive: true });
const tmp = await mkdtemp(join(tmpdir(), "jav-electron-smoke-"));
const probe = createServer();
await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
const port = (probe.address() as { port: number }).port;
await new Promise<void>((r) => probe.close(() => r()));
const docs = join(tmp, "documents");
await mkdir(docs);
await writeFile(join(docs, "smoke.jav"), JSON.stringify(blankDocument("Electron smoke")));
for (const name of ["node_modules", "src", "dist", "desktop"]) await symlink(join(root, name), join(tmp, name));
await writeFile(join(tmp, "package.json"), JSON.stringify({ name: "jav-smoke", main: "runner.cjs" }));
await writeFile(join(tmp, "runner.cjs"), `
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
app.setPath('userData', ${JSON.stringify(join(tmp, "user-data"))});
const started = performance.now();
let tested = false;
app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', async () => {
    if (tested) return;
    tested = true;
    try {
      for (let i = 0; i < 100; i++) {
        if (await win.webContents.executeJavaScript('document.body.textContent.includes("Electron smoke")')) break;
        await new Promise(r => setTimeout(r, 50));
      }
      assert.ok(await win.webContents.executeJavaScript('document.body.textContent.includes("Electron smoke")'));
      const prefs = win.webContents.getLastWebPreferences();
      assert.equal(prefs.sandbox, true);
      assert.equal(prefs.contextIsolation, true);
      assert.equal(prefs.nodeIntegration, false);
      assert.equal(await win.webContents.executeJavaScript('typeof require'), 'undefined');
      await win.webContents.executeJavaScript('(() => { const s = document.createElement("script"); s.textContent = "window.__injected = true"; document.body.append(s); window.open("http://example.invalid/"); })()');
      assert.equal(await win.webContents.executeJavaScript('window.__injected === true'), false);
      assert.equal(BrowserWindow.getAllWindows().length, 1);
      const firstLoadMs = performance.now() - started;
      let precisionResult;
      if (${precision}) {
        const pause = ms => new Promise(r => setTimeout(r,ms));
        const evaluate = source => win.webContents.executeJavaScript(source);
        const rpc = async (method, params={}) => {
          const response = await fetch('http://127.0.0.1:${port}/api/rpc', {method:'POST', headers:{'content-type':'application/json','x-jav-client':'smoke'}, body:JSON.stringify({method,params})});
          const body=await response.json(); assert.equal(body.ok,true,JSON.stringify(body)); return body.result;
        };
        await rpc('batch',{ops:[{op:'insert',node:{id:'precision-frame',type:'frame',width:400,height:300,fill:'#ffffff',columns:{count:4,margin:20,gap:16},children:[{id:'precision-note',type:'rect',x:50,y:60,width:100,height:100,fill:'#635bff'}]}}]});
        await pause(350);
        const vp=await evaluate(${JSON.stringify("(()=>{const r=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()")});
        win.focus();
        for(let i=0;i<40 && !await evaluate('document.hasFocus()');i++) await pause(50);
        assert.equal(await evaluate('document.hasFocus()'),true,'la ventana aislada debe tener el foco antes del gesto');
        await pause(500);
        win.webContents.debugger.attach('1.3');
        let pressed=false;
        const input = async (type,x,y) => {
          if(type==='mouseDown')pressed=true;
          if(type==='mouseUp')pressed=false;
          await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:{mouseMove:'mouseMoved',mouseDown:'mousePressed',mouseUp:'mouseReleased'}[type],x:Math.round(x),y:Math.round(y),button:'left',buttons:pressed?1:0,clickCount:type==='mouseMove'?0:1,pointerType:'mouse'});
          await pause(40);
        };
        await input('mouseMove',vp.x+100,vp.y+10);
        assert.equal(await evaluate('document.elementFromPoint('+ (vp.x+100) +','+ (vp.y+10) +')?.closest("button")?.getAttribute("aria-label")'),'Regla horizontal: arrastrar para crear guía horizontal');
        await input('mouseDown',vp.x+100,vp.y+10);
        assert.equal(await evaluate('!!document.querySelector("[data-jav-guide=preview]")'),true,'pointerdown debe comenzar una guía provisional');
        for(let i=1;i<=8;i++)await input('mouseMove',vp.x+100,vp.y+10+i*20);
        await input('mouseUp',vp.x+100,vp.y+170);await pause(200);
        await win.webContents.capturePage().then(image=>writeFileSync(${JSON.stringify(join(shots, "guide.png"))},image.toPNG()));
        let state=await rpc('getState');
        for(let i=0;i<40 && state.pages[0].guides?.length!==1;i++){await pause(50);state=await rpc('getState');}
        assert.equal(state.pages[0].guides?.length,1,JSON.stringify(state.pages));
        await rpc('undo');await pause(100);assert.equal((await rpc('getState')).pages[0].guides,undefined);
        await rpc('redo');await pause(100);assert.equal((await rpc('getState')).pages[0].guides.length,1);
        const camera=()=>evaluate("new DOMMatrix(getComputedStyle(document.querySelector('[data-jav-world]')).transform).a");
        win.webContents.sendInputEvent({type:'keyDown',keyCode:'Z'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Z'});await pause(100);
        const beforeZoom=await camera();await input('mouseDown',vp.x+250,vp.y+230);await input('mouseUp',vp.x+250,vp.y+230);await pause(100);
        assert.equal(await camera(),Math.min(8,beforeZoom*2));
        assert.equal(await evaluate("document.querySelector('[data-jav-columns=precision-frame]').children.length"),4);
        await win.webContents.capturePage().then(image=>writeFileSync(${JSON.stringify(join(shots, "precision.png"))},image.toPNG()));
        precisionResult={guideDrag:true,undoRedo:true,zoomClick:true,columns:true};
      }

      const res = await fetch('http://127.0.0.1:${port}/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jav-client': 'smoke' },
        body: JSON.stringify({ method: 'batch', params: { ops: [{ op: 'insert', node: { id: 'shutdown-save', type: 'rect', width: 10, height: 10 } }] } }) });
      assert.equal((await res.json()).ok, true);
      writeFileSync(${JSON.stringify(join(tmp, "result.json"))}, JSON.stringify({ firstLoadMs, electron: process.versions.electron, node: process.versions.node, sandbox: prefs.sandbox, isolated: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration, ...(precisionResult ? {precision:precisionResult} : {}) }));
      // Quit before the 250ms document save debounce expires.
      app.quit();
    } catch (err) { console.error(err); process.exitCode = 1; app.quit(); }
  });
});
require(${JSON.stringify(join(root, "build/desktop/main.cjs"))});
`);
const child = spawn(join(root, "node_modules/.bin/electron"), [tmp], {
  cwd: root, env: { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: docs, JAV_REUSE: "0", JAV_IMAGE_LOCAL_URL: "", JAV_OPENAI_API_KEY: "", UNSPLASH_ACCESS_KEY: "", JAV_OPENAI_IMAGE_MODEL: "", JAV_IMAGE_LOCAL_STEPS: "", JAV_FONTS_OFFLINE: "1" }, stdio: "pipe",
});
let output = "";
child.stdout?.on("data", (data) => output += String(data));
child.stderr?.on("data", (data) => output += String(data));
const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
try {
  const code = await new Promise<number | null>((r, reject) => { child.on("exit", r); child.on("error", reject); });
  assert.equal(code, 0, output);
  const report = JSON.parse(await readFile(join(tmp, "result.json"), "utf8"));
  const doc = JSON.parse(await readFile(join(docs, "smoke.jav"), "utf8"));
  assert.ok(doc.pages.some((p: { children: { id: string }[] }) => p.children.some((n) => n.id === "shutdown-save")), "quit must flush the pending mutation");
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`), "server must exit with Electron");
  console.log(JSON.stringify({ ...report, shutdownSaved: true, serverStopped: true, cspBlockedInlineScript: true }, null, 2));
} catch (err) {
  console.error(output);
  throw err;
} finally {
  clearTimeout(timer);
  child.kill("SIGTERM");
  await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
