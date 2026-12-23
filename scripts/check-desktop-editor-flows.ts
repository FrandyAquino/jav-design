/** Regresión de clics, persistencia, selección MCP y atajos en la app empaquetada, con perfil desechable. */
import assert from "node:assert/strict";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { blankDocument } from "../src/core/library/starter.ts";
import { mcpProfile } from "../src/server/mcpInstance.ts";
import { startSession, until } from "./benchmark/harness.ts";

assert.ok(process.env.JAV_BENCH_DESKTOP, "Define JAV_BENCH_DESKTOP con el ejecutable de prueba.");
const out = resolve(".factory/four-fixes/shots");
await mkdir(out,{recursive:true});
const session = await startSession({docs:{fixture:blankDocument("Prueba de escritorio")},width:1440,height:900});
const p = session.page;
const client = new Client({name:"jav-editor-flows",version:"1"});
const file = join(session.docsDir,"fixture.jav");
const wait = (expression:string) => until(() => p.evaluate<boolean>(expression),15000,40);
const shot = async (name:string) => {
  await writeFile(join(out,name+".png"),Buffer.from((await p.send("Page.captureScreenshot",{format:"png"})).data,"base64"));
};
async function click(selector:string) {
  const point = await until(() => p.evaluate<{x:number;y:number}|null>(`(()=>{
    const el=document.querySelector(${JSON.stringify(selector)});
    if (!el||el.disabled) return null;
    const rect=el.getBoundingClientRect(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    return el.contains(document.elementFromPoint(x,y))?{x,y}:null;
  })()`),8000,50);
  for (const type of ["mousePressed","mouseReleased"]) await p.send("Input.dispatchMouseEvent",{type,...point,button:"left",clickCount:1});
  await p.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:10,y:66});
}
async function tool(name:string,args:Record<string,unknown>) {
  const result = await client.callTool({name,arguments:args});
  assert.ok(Array.isArray(result.content));
  const text = result.content.find(item => item.type==="text")?.text;
  assert.ok(typeof text==="string");
  if (result.isError) throw Error(text);
  return JSON.parse(text) as { selection:string[]; status:string; frameId:string; contextId:string; capture?:{status:string} };
}
const state = () => tool("jav_get_state",{detail:"concise"});
const context = (capture=false) => tool("jav_get_design_context",{capture});
const back = "[data-jav-home] header button:last-child";
const failed = ".jav-topbar [role=alert]";
const saved = "document.querySelector('.jav-topbar [role=status]')?.textContent?.startsWith('Guardado')";
try {
  assert.equal(session.runtime.kind,"electron");
  console.log(session.runtime.version);
  await client.connect(new StdioClientTransport({
    command:process.execPath, args:[join(session.runtime.editorDir,"../server/mcp.mjs")],
    env:{HOME:join(session.docsDir,".."),JAV_MCP_PROFILE:mcpProfile(join(session.docsDir,"../private")),JAV_MCP_AUTOSTART:"0",JAV_PORT:String(session.port)},
  }));
  await wait("!!document.querySelector('[data-jav-home]') && !!document.querySelector('[data-jav-capture-only]')");
  assert.equal(await p.evaluate("!!document.querySelector('[data-jav-world]')"), false);
  await click(back);
  await wait("!document.querySelector('[data-jav-home]') && !!document.querySelector('#canvas-empty-title')");
  await click("section[aria-labelledby=canvas-empty-title] button:last-child");
  await wait("document.activeElement?.matches('#inspector-panel-agent:not([hidden]) textarea')");
  console.log("Pedir al agente abre y enfoca el compositor");
  await shot("agent");
  await click("section[aria-labelledby=canvas-empty-title] button:first-child");
  await wait("!!document.querySelector('[data-layer-id]') && !document.querySelector('#canvas-empty-title')");
  await wait(saved);
  const doc = JSON.parse(await readFile(file,"utf8"));
  const frames = doc.pages[0].children;
  assert.equal(frames.length,1);
  const frame = frames[0];
  assert.deepEqual([frame.type,frame.width,frame.height],["frame",1440,900]);
  assert.deepEqual((await state()).selection,[frame.id]);
  const current = await context(true);
  assert.equal(current.frameId,frame.id);
  assert.equal(current.capture?.status,"ready");
  console.log("Crear frame guardó y seleccionó un único frame de 1440 × 900, con captura MCP");
  await click("[data-jav-home-trigger]");
  await wait("!!document.querySelector('[data-jav-home]')");
  await until(async () => !(await state()).selection.length,5000);
  assert.equal((await context()).status,"selection_required");
  await assert.rejects(tool("jav_get_design_context",{contextId:current.contextId,check:true}),/cambió|caducó/);
  await p.evaluate(`[...document.querySelectorAll('[data-jav-home] button')].find(el=>el.textContent.includes("Atajos de teclado")).id="open-keys";true`);
  await click("#open-keys");
  await wait("!!document.querySelector('[data-shortcuts] input')");
  assert.deepEqual((await state()).selection,[]);
  assert.equal((await context()).status,"selection_required");
  for (const query of ["⌘+","Ctrl+-","Ctrl++"]) {
    if (query === "Ctrl++") await click('[data-shortcuts] [aria-label="Sistema operativo"] button:last-child');
    await p.evaluate("document.querySelector('[data-shortcuts] input').select()");
    await p.send("Input.insertText",{text:query});
    await wait("document.querySelector('[data-shortcuts] [role=status]')?.textContent==='1 atajo' && document.querySelector('[aria-label=\"Lista de atajos\"] button')?.textContent.includes('Zoom')");
  }
  await shot("zoom");
  console.log("Zoom es el único resultado para ⌘+, Ctrl++ y Ctrl+-");
  await click("[data-shortcuts] [aria-label=Cerrar]");
  await wait("!document.querySelector('[data-shortcuts]') && document.activeElement?.id==='open-keys'");
  await click(back);
  await until(async () => (await state()).selection[0]===frame.id,5000);
  assert.equal((await context()).frameId,frame.id);
  console.log("Inicio y Atajos sin selección MCP, vuelta al editor con el mismo frame");
  const before = await readFile(file,"utf8");
  const mode = (await stat(session.docsDir)).mode & 0o777;
  try {
    await chmod(session.docsDir,0o500);
    await session.rpc("batch",{docId:"fixture",ops:[{op:"update",id:frame.id,props:{name:"Edición recuperada"}}]});
    await wait("document.querySelector('.jav-topbar [role=alert]')?.textContent==='Sin guardar'");
    assert.equal(await p.evaluate('!!(' + saved + ')'),false);
    assert.equal(await readFile(file,"utf8"),before);
    await shot("save-failed");
    await click("[data-jav-home-trigger]");
    await wait("document.querySelector('[data-jav-home] aside')?.textContent.includes('Sin guardar')");
    await click(back);
    await wait("!document.querySelector('[data-jav-home]')");
  } finally { await chmod(session.docsDir,mode); }
  await click(failed+"+button");
  await wait(saved);
  assert.equal(JSON.parse(await readFile(file,"utf8")).pages[0].children[0].name,"Edición recuperada");
  await shot("save-recovered");
  console.log("Fallo real de escritura, aviso, reintento y contenido comprobado en disco");
  assert.deepEqual(p.errors,[]);
} catch (error) {
  console.error(error,p.errors,await p.evaluate("document.querySelector('.jav-topbar')?.innerText"));
  await shot("failure");
  throw error;
} finally {
  try { await client.close(); } finally { await session.close(); }
}
