/** Proyectos de Inicio, con documentos, historial y perfil independientes. La Papelera solo se prueba hasta Cancelar. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { kitDocument } from "../src/core/library/kits.ts";
import { blankDocument, starterDocument } from "../src/core/library/starter.ts";
import { startSession, until, sleep } from "./benchmark/harness.ts";

const out = resolve(process.env.JAV_PROJECT_SHOTS ?? ".factory/proyectos/shots");
await mkdir(out, { recursive: true });
const docs = Object.fromEntries(["jav", "jav", "arc", "jav", "blank", "shadcn"].map((kit, index) => {
  const name = index === 3 ? "Jav Starter" : index === 5 ? "Jav × shadcn" : "Proyecto Jav";
  const doc = kit === "jav" ? starterDocument(name) : kit === "blank" ? blankDocument(name) : kitDocument(kit, name);
  if (index === 0) doc.pages.push({ id: "detail", name: "Página 2", children: [{ id: "detail-frame", type: "frame", width: 360, height: 220, name: "Detalle" }] });
  if (index < 3) doc.pages[0]!.children.at(-1)!.name = ["Jav · Editor", "Metrics Dashboard", "Tablero Kanban"][index]!;
  doc.meta.updatedAt = new Date(Date.now() - [1, 22, 46, 47, 48, 49][index]! * 86400000).toISOString();
  return ["sample-" + index, doc];
}));
const session = await startSession({ docs, width: 1440, height: 900, distDir: process.env.JAV_PROJECT_DIST });
const p = session.page;
const wait = (expr: string) => until(() => p.evaluate<boolean>(expr), 15000, 50);
const check = async (expr: string, message: string) => {
  assert.equal(await p.evaluate<boolean>(expr), true, message);
  console.log(message);
};
const shot = async (name: string) => {
  await sleep(160);
  await writeFile(resolve(out, name + ".png"), Buffer.from((await p.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
};
const compare = async (name: string) => {
  for (const theme of ["light", "dark"]) {
    await p.evaluate(`document.body.dataset.javTheme='${theme}'`);
    await shot(name + "-" + theme);
  }
};
const click = async (selector: string) => {
  const pos = await p.evaluate<{x: number; y: number}>(`(()=>{
    const el=document.querySelector('${selector}');if(!el||el.disabled||el.closest('[inert]'))throw Error('Falta el control: ${selector}');
    const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    if(!el.contains(document.elementFromPoint(x,y)))throw Error('Control cubierto: ${selector}');
    return {x,y}})()`);
  for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, ...pos, button: "left", clickCount: 1 });
  await sleep(180);
};
const size = async (width: number, height: number) => {
  await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(180);
};
const input = async (selector: string, value: string) => {
  await p.evaluate(`(()=>{const el=document.querySelector('${selector}');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await sleep(160);
};
const projects = '[data-jav-home] button[aria-label="Proyectos"]';
const inspector = "[data-project-inspector]";
const grid = '[aria-label="Vista de cuadrícula"]';
const list = '[aria-label="Vista de lista"]';
const modal = "dialog[data-project-dialog][open]";
try {
  await size(1440,900);
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.requests=0;window.writes=[];const originalFetch=window.fetch;
    window.fetch=async(url,opts)=>{
      if(url==='/api/rpc'&&opts?.body&&JSON.parse(opts.body).method==='getHomeSummary'){
        requests++;if(requests===1) await new Promise(resolve=>window.resumeIndex=resolve);
      }
      return originalFetch(url,opts);
    };
    const Native=window.WebSocket;
    window.WebSocket=class extends Native{
      constructor(...args){super(...args);if(new URL(String(args[0]),location.href).pathname==='/ws'){window.testSocket=this;this.addEventListener('message',e=>{const msg=JSON.parse(e.data);if(msg.type==='doc')window.lastDoc=msg})}}
      send(data){const msg=JSON.parse(data);if(['doc:trash','doc:rename','doc:duplicate','doc:delete','open'].includes(msg.type))writes.push(msg);super.send(data)}
    };
  ` });
  if (session.runtime.kind === "electron") {
    // No interrumpir el loadURL inicial. La recarga conserva la identidad nativa del socket.
    await wait("document.readyState==='complete'&&!!document.querySelector('[data-home-document]')");
    await p.send("Page.reload", {}, 15000);
  }
  else await p.send("Page.navigate", { url: `http://127.0.0.1:${session.port}/` });
  await wait("typeof window.resumeIndex==='function'");
  await click(projects);
  await wait(`!!document.querySelector('[aria-label="Vista de lista"]:disabled')`);
  await compare("loading");
  await p.evaluate("window.resumeIndex()");
  await wait(`document.querySelectorAll('[data-home-document]').length===6&&document.querySelectorAll('[data-preview-status=loading]').length===0&&document.querySelectorAll('[data-preview-loaded=true]').length>=6`);
  await check(`document.querySelector('${inspector}').dataset.projectInspector==='sample-0' && document.querySelectorAll('${inspector} [aria-pressed]').length===2`, "Selección por fecha y páginas reales del inspector");
  await check(`(()=>{const r=document.querySelector('${inspector}').getBoundingClientRect();return r.x===1072&&r.y===185&&r.width===340&&r.height===691})()`, "Geometría del inspector a 1440 × 900");
  await compare("grid");
  await click(list);
  await compare("list");
  await click('[data-home-document="sample-2"]');
  await check(`document.querySelector('${inspector}').dataset.projectInspector==='sample-2'&&writes.length===0`, "Seleccionar en la lista no abre documentos");
  await click('[data-kit-filter=jav]');
  await check(`document.querySelectorAll('[data-home-document]').length===3`, "El filtro Jav Kit cuenta proyectos reales");
  await click('[data-kit-filter=all]');
  await click(grid);
  await click('[data-home-document="sample-0"]');
  await click('[data-rename-duplicates]');
  await check(`document.querySelectorAll('${modal} input').length===4`, "El grupo se identifica por nombre e ids");
  await compare("rename");
  await click(`${modal} button[type=button]`);
  if (session.runtime.kind !== "electron") {
    await check(`document.querySelector('[aria-label="Mover a la Papelera"]').disabled`, "El navegador no puede enviar a la Papelera");
    // Solo acredita el aspecto del diálogo. El servidor rechaza esta capacidad en un WS no nativo.
    await p.evaluate("testSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'doc:native-files',available:true})}))");
    await wait(`!!document.querySelector('[aria-label="Mover a la Papelera"]:enabled')`);
  }
  await click('[aria-label="Mover a la Papelera"]');
  await compare("trash");
  await click(`${modal} button[type=button]`);
  await check("writes.length===0 && requests===1", "Cancelar no modifica archivos y los filtros no consultan el índice de nuevo");
  await size(960,600);
  await shot("compact");
  await check(`document.querySelector('[data-project-open]').getBoundingClientRect().bottom<=innerHeight`, "Abrir sigue visible en la ventana compacta");
  await check(`document.querySelector('main:not([inert] main)')!==null&&[...document.querySelectorAll('[data-home-document]')].every(b=>b.getBoundingClientRect().right<=innerWidth)`, "Las tarjetas caben a 960 px");
  await size(1440,900);
  await click("[data-rename-duplicates]");
  await input(`${modal} input`, "Jav Starter");
  await check(`document.querySelector('${modal} button[type=submit]').disabled`, "El formulario detecta colisiones");
  await input(`${modal} input`, "Proyecto de ventas");
  await click(`${modal} button[type=submit]`);
  await wait(`!document.querySelector('${modal}')&&document.querySelector('[data-home-document="sample-0"]').textContent.includes('Proyecto de ventas')`);
  await check(`writes.length===4&&writes.every(w=>w.type==='doc:rename'&&w.expectedName==='Proyecto Jav')`, "Cuatro cambios confirmados con el nombre de origen");
  await click('[data-home-document="sample-0"]');
  await wait(`document.querySelectorAll('${inspector} [aria-pressed]').length===2`);
  await click(`${inspector} button[aria-pressed=false]`);
  await click('[data-project-open="sample-0"]');
  await wait(`!document.querySelector('[data-jav-home]')&&!!document.querySelector('[data-layer-id="detail-frame"]')`);
  console.log("Se abrió la página elegida");
  await click('[data-jav-home-trigger]');
  await click(projects);
  await wait(`!!document.querySelector('${inspector}')`);
  await p.evaluate("testSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({...lastDoc,documents:[]})}))");
  await wait(`document.querySelector('[data-jav-home]').textContent.includes("Tu biblioteca está vacía")`);
  await compare("empty");
  assert.deepEqual(p.errors, []);
  console.log("Estado vacío simulado y cero errores JS");
} catch (error) {
  console.error(error,p.errors);
  if (session.runtime.kind !== "electron" || !(error instanceof Error && error.message.includes("CDP timeout"))) await shot("failure");
  throw error;
} finally { await session.close(); }
