/** Contratos reales de modal pendiente/error/reconexión; documento y navegador aislados. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import { startSession, sleep, until } from "./benchmark/harness.ts";

const arg = (key: string) => { const i = process.argv.indexOf(`--${key}`); return i < 0 ? undefined : process.argv[i + 1]; };
const out = resolve(arg("out") ?? ".factory/dialog-contracts");
await mkdir(out, { recursive: true });
const doc = blankDocument("Contrato de diálogo");
doc.pages[0]!.children = [{ id: "dialog-fixture", type: "frame", width: 320, height: 200, fill: "#ffffff" }];
const session = await startSession({ docs: { benchmark: doc }, distDir: arg("dist") });
const { page } = session;
const DIALOG = '[data-jav-document-dialog="rename"][data-state="open"]';
const check = async (expression: string, message: string) => assert.equal(await page.evaluate<boolean>(expression), true, message);
const click = async (selector: string) => {
  const point = await page.evaluate<{ x: number; y: number }>(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('control ausente');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  await sleep(180);
};
const escape = async () => {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(180);
};

try {
  await session.open();
  await click('button[aria-label^="Documento: "]');
  await page.evaluate(`(()=>{const e=[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Renombrar…');if(!e)throw Error('falta Renombrar');e.dataset.dialogRenameTrigger=''})()`);
  await click("[data-dialog-rename-trigger]");
  await until(() => page.evaluate(`!!document.querySelector(${JSON.stringify(DIALOG)})`));
  await check(`document.activeElement?.getAttribute('aria-label')==='Nombre del documento'`, "el campo recibe foco inicial");
  await page.evaluate(`(()=>{const i=document.querySelector(${JSON.stringify(DIALOG)}+' input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Borrador retenido');i.dispatchEvent(new Event('input',{bubbles:true}));const original=WebSocket.prototype.send;window.__dialogHold={original,messages:[],socket:null};WebSocket.prototype.send=function(data){let m;try{m=JSON.parse(data)}catch{}if(m?.type==='doc:rename'){window.__dialogHold.messages.push(m);window.__dialogHold.socket=this;return}return original.call(this,data)}})()`);
  await click(`${DIALOG} button[type="submit"]`);
  await until(() => page.evaluate(`document.querySelector(${JSON.stringify(DIALOG)})?.getAttribute('aria-busy')==='true'`));
  await click(`${DIALOG} button[type="submit"]`);
  await escape();
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: 10, y: 10, button: "left", clickCount: 1 });
  await sleep(250);
  await check(`!!document.querySelector(${JSON.stringify(DIALOG)})&&window.__dialogHold.messages.length===1`, "pendiente bloquea Escape, fuera y envío duplicado");
  await check(`document.querySelector(${JSON.stringify(DIALOG)}+' button[aria-label="Cerrar"]').disabled`, "cerrar queda deshabilitado durante la solicitud");
  const pendingPng = await page.send("Page.captureScreenshot", { format: "png" });
  await writeFile(resolve(out, "pending.png"), Buffer.from(pendingPng.data as string, "base64"));

  await page.evaluate(`(()=>{const h=window.__dialogHold;h.socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'doc:managed',action:'rename',ref:h.messages[0].ref,ok:false,error:'Fallo controlado de la prueba'})}))})()`);
  await until(() => page.evaluate(`document.querySelector(${JSON.stringify(DIALOG)})?.getAttribute('aria-busy')!=='true'`));
  await check(`document.querySelector(${JSON.stringify(DIALOG)}+' input').value==='Borrador retenido'&&document.getElementById('document-dialog-error').textContent.includes('Fallo controlado')`, "el rechazo retiene el borrador y explica el error");

  await page.evaluate("window.__dialogHold.socket.close()");
  await until(() => page.evaluate(`!!document.querySelector('[aria-label="Sin conexión con el servidor Jav"]')||!document.querySelector('[aria-label="Conectado al servidor Jav"]')`));
  await check(`document.querySelector(${JSON.stringify(DIALOG)}+' input').value==='Borrador retenido'`, "la desconexión conserva el borrador");
  await until(() => page.evaluate(`!!document.querySelector('[aria-label="Conectado al servidor Jav"]')`));
  await check(`document.querySelector(${JSON.stringify(DIALOG)}+' input').value==='Borrador retenido'&&window.__dialogHold.messages.length===1`, "reconectar no reproduce la escritura");
  await escape();
  await until(() => page.evaluate(`!document.querySelector(${JSON.stringify(DIALOG)})`));
  await sleep(250);
  await check(`document.activeElement?.getAttribute('aria-label')?.startsWith('Documento: ')`, "cerrar devuelve foco después de liberar la trampa");
  const documents = await session.rpc("listDocuments") as { documents: { id: string; name: string }[] };
  assert.equal(documents.documents.find(item => item.id === "benchmark")?.name, "Contrato de diálogo", "el servidor no recibió el borrador retenido");

  const imageDialog = '[data-jav-asset-dialog="asset-image"][data-state="open"]';
  const openImage = async () => {
    await click("[data-jav-assets-trigger]");
    await page.evaluate(`(()=>{const e=[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Generar imagen…');if(!e)throw Error('falta Generar imagen');e.dataset.dialogImageTrigger=''})()`);
    await click("[data-dialog-image-trigger]");
    await until(() => page.evaluate(`!!document.querySelector(${JSON.stringify(imageDialog)})`));
  };
  await openImage();
  await page.evaluate(`(()=>{window.__assetExit=[];let n=0;const sample=()=>{const e=document.querySelector('[data-jav-asset-dialog="asset-image"]');window.__assetExit.push(e?{state:e.dataset.state,opacity:Number(getComputedStyle(e).opacity)}:null);if(++n<30)requestAnimationFrame(sample)};requestAnimationFrame(sample)})()`);
  await click(`${imageDialog} button[aria-label="Cerrar"]`);
  await until(() => page.evaluate(`!document.querySelector('[data-jav-asset-dialog="asset-image"]')`));
  await check(`window.__assetExit.some(x=>x?.state==='closed'&&x.opacity>0)`, "assets conservan la superficie durante la salida real de Arc");

  await openImage();
  // Interrupción imperativa por los handlers públicos del DOM; el clic físico de cierre se prueba arriba.
  const reopening = await page.evaluate<{ closing: boolean; reopened: boolean }>(`new Promise(resolve=>{const d=document.querySelector(${JSON.stringify(imageDialog)});d.querySelector('[aria-label="Cerrar"]').click();requestAnimationFrame(()=>{const closing=d.dataset.state==='closed';document.querySelector('[data-jav-assets-trigger]').click();requestAnimationFrame(()=>{const e=[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Generar imagen…');e?.click();requestAnimationFrame(()=>resolve({closing,reopened:!!document.querySelector(${JSON.stringify(imageDialog)})}))})})})`);
  assert.equal(reopening.closing && reopening.reopened, true, "reabrir el mismo tipo interrumpe su salida");
  await sleep(350);
  await check(`document.querySelectorAll('[data-jav-asset-dialog][data-state="open"]').length===1&&!!document.querySelector(${JSON.stringify(imageDialog)})`, "el callback de salida antiguo no desmonta la reapertura");
  await page.evaluate(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(imageDialog)}+' button')].find(e=>e.textContent.trim()==='Abrir ajustes');if(!e)throw Error('fixture esperaba proveedores vacíos');e.dataset.dialogSettingsTrigger=''})()`);
  await click("[data-dialog-settings-trigger]");
  await until(() => page.evaluate(`!!document.querySelector('[data-jav-asset-dialog="asset-settings"][data-state="open"]')`));
  await check(`!document.querySelector('[data-jav-asset-dialog="asset-image"]')&&document.querySelectorAll('[data-jav-asset-dialog][data-state="open"]').length===1`, "cambiar de tipo no conserva un formulario activo obsoleto");
  await click('[data-jav-asset-dialog="asset-settings"] button[aria-label="Cerrar"]');
  await until(() => page.evaluate(`!document.querySelector('[data-jav-asset-dialog]')`));

  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await openImage();
  await click(`${imageDialog} button[aria-label="Cerrar"]`);
  await until(() => page.evaluate(`!document.querySelector('[data-jav-asset-dialog]')`));
  await check(`document.activeElement?.hasAttribute('data-jav-assets-trigger')`, "reduced motion libera la presencia y devuelve foco");
  assert.deepEqual(page.errors, []);
  await writeFile(resolve(out, "report.json"), JSON.stringify({ ok: true, assertions: ["initial-focus", "pending-escape-outside", "duplicate-submit", "error-retains-draft", "disconnect-retains-draft", "reconnect-no-replay", "return-focus", "server-unchanged", "asset-exit-retention", "asset-interrupted-reopen", "asset-stale-exit-ignored", "asset-kind-replacement", "asset-reduced-motion-cleanup"], errors: page.errors }, null, 2));
  console.log(`Diálogos: 13 contratos aprobados · ${out}`);
} finally {
  await session.close();
}
