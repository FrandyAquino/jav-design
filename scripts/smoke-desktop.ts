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
      const res = await fetch('http://127.0.0.1:${port}/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jav-client': 'smoke' },
        body: JSON.stringify({ method: 'batch', params: { ops: [{ op: 'insert', node: { id: 'shutdown-save', type: 'rect', width: 10, height: 10 } }] } }) });
      assert.equal((await res.json()).ok, true);
      writeFileSync(${JSON.stringify(join(tmp, "result.json"))}, JSON.stringify({ firstLoadMs, electron: process.versions.electron, node: process.versions.node, sandbox: prefs.sandbox, isolated: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration }));
      // Quit before the 250ms document save debounce expires.
      app.quit();
    } catch (err) { console.error(err); process.exitCode = 1; app.quit(); }
  });
});
require(${JSON.stringify(join(root, "build/desktop/main.cjs"))});
`);
const child = spawn(join(root, "node_modules/.bin/electron"), [tmp], {
  // Sin ELECTRON_RUN_AS_NODE heredado (p. ej. una terminal dentro de otra app de Electron): arrancaría como Node.
  cwd: root, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "ELECTRON_RUN_AS_NODE")), JAV_PORT: String(port), JAV_DOCS_DIR: docs, JAV_REUSE: "0" }, stdio: "pipe",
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
  // Documentos v2: los nodos raíz viven en `pages[].children`.
  const roots: { id: string }[] = doc.pages ? doc.pages.flatMap((p: { children: { id: string }[] }) => p.children) : doc.children;
  assert.ok(roots.some((n) => n.id === "shutdown-save"), "quit must flush the pending mutation");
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
