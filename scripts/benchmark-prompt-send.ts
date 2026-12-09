/** Envío real a CLI falso, nunca modelos: --doc copia.jav --page 1 --selected 10 --capture on|off --dist ruta --out archivo. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { validateDocument } from "../src/core/model/schema.ts";
import { attachmentUrl } from "../src/core/agents/chat.ts";
import { flattenLayers, ROW_HEIGHT, TREE_PAD } from "../src/editor/features/layers/layerWindow.ts";
import { findBinary } from "../src/server/agents/cli.ts";
import { startSession, until, sleep } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";
import { validatePromptDiagnostics } from "./benchmark/performanceGate.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
if (process.env.JAV_BENCH_DESKTOP) throw new Error("Esta prueba usa Node aislado: Electron recompone PATH y podría lanzar un proveedor real");
const doc = validateDocument(JSON.parse(await readFile(resolve(arg("doc")!), "utf8")));
const pageIndex = Number(arg("page") ?? 0), selected = Number(arg("selected") ?? 10);
const activePage = doc.pages[pageIndex];
if (!activePage || !Number.isSafeInteger(selected) || selected < 1 || selected > activePage.children.length) throw new Error("Página/selección inválida");
const capture = arg("capture") !== "off";
const changeSelection = process.argv.includes("--change-selection");
const changeAfterMs = Number(arg("change-after-ms") ?? 0);
if (!Number.isFinite(changeAfterMs) || changeAfterMs < 0 || changeAfterMs > 2000) throw new Error("--change-after-ms debe estar entre 0 y 2000");
const agentSelection = process.argv.includes("--agent-selection");
if (changeSelection && !capture) throw new Error("La prueba de cambio de selección requiere captura");
const out = resolve(arg("out") ?? ".factory/prompt-performance/send.json");
await mkdir(dirname(out), { recursive: true });
const privateDir = await mkdtemp(join(tmpdir(), "jav-send-provider-"));
const marker = join(privateDir, "invocations.jsonl");
await writeFile(join(privateDir, "claude"), `#!${process.execPath}\nconst fs=require('node:fs');if(process.argv.includes('--version')){console.log('qa-fake');process.exit(0)}let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{fs.appendFileSync(${JSON.stringify(marker)},JSON.stringify({at:Date.now(),bytes:input.length})+'\\n');for(const x of [{type:'system',subtype:'init',session_id:'qa-send-fixture'},{type:'assistant',message:{content:[{type:'text',text:'Respuesta de prueba local; ningún modelo ejecutado.'}]}},{type:'result',subtype:'success',is_error:false,total_cost_usd:0,session_id:'qa-send-fixture'}])process.stdout.write(JSON.stringify(x)+'\\n')});\n`, { mode: 0o700 });
await writeFile(join(privateDir, "codex"), "#!/bin/sh\necho 'Proveedor prohibido en esta prueba' >&2\nexit 64\n", { mode: 0o700 });
const savedPath = process.env.PATH;
process.env.PATH = `${privateDir}:${savedPath ?? ""}`;
const session = await (async () => {
  try {
    assert.equal(findBinary("claude"), join(privateDir, "claude"));
    return await startSession({ docs: { benchmark: doc }, distDir: arg("dist") });
  } catch (error) {
    await rm(privateDir, { recursive: true, force: true });
    throw error;
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
  }
})();
const { page } = session;
let completed = false;
let result: unknown;
let selectionResult: unknown;
const mouse = (type: string, x: number, y: number, down = false, modifiers = 0) => page.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !down ? "none" : "left", buttons: down ? 1 : 0, clickCount: 1, modifiers });
const key = async (key: string, code: string, windowsVirtualKeyCode: number, modifiers = 0) => {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, modifiers });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode, modifiers: 0 });
};
async function waitFor<T>(stage: string, read: () => Promise<T>, timeoutMs?: number) {
  try { return await until(read, timeoutMs); }
  catch (cause) { throw new Error(`Envío de prueba: tiempo agotado en ${stage}`, { cause }); }
}
const showAgent = async () => {
  await page.evaluate(`(()=>{const el=[...document.querySelectorAll('[role="tab"]')].find(el=>el.textContent.trim()==='Agente');if(!el)throw new Error('Falta pestaña Agente');el.click()})()`);
  await waitFor('abrir compositor', () => page.evaluate(`!!document.querySelector('textarea[aria-label="Mensaje para el agente"]')`));
};
const taskMs = async () => ((await page.send("Performance.getMetrics")).metrics as { name: string; value: number }[]).find(metric => metric.name === "TaskDuration")!.value * 1000;
try {
  assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}) });
  await session.open(`localStorage.setItem('jav.agent.prefs',JSON.stringify({provider:'claude',role:'designer',review:0,notify:false,withSelection:true,captureSelection:${capture}}));
    window.__sendBench={click:null,sent:null,ack:null,busyFrame:null,attachments:0,longTasks:[],frames:[],styles:0,clones:0};
    const NativeWS=window.WebSocket;
    window.WebSocket=class extends NativeWS{constructor(...args){super(...args);this.addEventListener('message',e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.type==='agent:started'&&m.ref===window.__sendBench.ref)window.__sendBench.ack=performance.now();if(m.type==='agent:error')window.__sendBench.error=m.message})}send(data){let m;try{m=JSON.parse(data)}catch{}if(['agent:launch','team:request'].includes(m?.type))throw new Error('Lanzamiento no permitido en benchmark');if(m?.type==='agent:send'){if(m.provider!=='claude'||m.review!==0)throw new Error('Solo CLI falso sin crítica');Object.assign(window.__sendBench,{sent:performance.now(),ref:m.ref,attachments:m.attachments?.length??0,attachmentId:m.attachments?.[0]?.id})}return super.send(data)}};
  `);
  await page.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]').focus()`);
  for (let i = 0; i < pageIndex; i++) await key("PageDown", "PageDown", 34);
  await waitFor("cambiar de página", async () => (await session.rpc("getState", { detail: "concise" })).activePage.id === activePage.id);
  if (agentSelection) { await showAgent(); await sleep(200); }
  const rows = flattenLayers(doc, activePage.children, {}, null);
  const ids = activePage.children.slice(0, selected).map(node => node.id);
  const selectionCpuStart = await taskMs(), selectionStart = performance.now();
  for (const [i, id] of ids.entries()) {
    const index = rows.findIndex(row => row.node.id === id);
    const selector = `'[data-layer-id="' + CSS.escape(${JSON.stringify(id)}) + '"]'`;
    const p = await waitFor(`localizar fila ${i + 1} de ${selected}`, () => page.evaluate<{ x: number; y: number } | null>(`(() => {
      const tree = document.querySelector('[role="tree"][aria-label="Capas"]');
      // Revelar la selección anterior puede desplazar la lista después de que se haya montado la fila.
      tree.scrollTop = ${TREE_PAD + index * ROW_HEIGHT};
      const row = tree.querySelector(${selector});
      if (!row) return null;
      const r = row.getBoundingClientRect();
      const x = r.left + Math.min(120, r.width / 2), y = r.top + r.height / 2;
      return document.elementFromPoint(x, y)?.closest('[data-layer-id]') === row ? { x, y } : null;
    })()`));
    await mouse("mousePressed", p.x, p.y, true, i ? 8 : 0);
    await mouse("mouseReleased", p.x, p.y, false, i ? 8 : 0);
    await waitFor(`confirmar fila ${i + 1} de ${selected}`, () => page.evaluate(`document.querySelector(${selector})?.getAttribute('aria-selected') === 'true'`));
  }
  await waitFor("sincronizar selección", async () => (await session.rpc("getState", { detail: "concise" })).selection.length === selected);
  selectionResult = { wallMs: Math.round(performance.now() - selectionStart), cpuMs: Math.round(await taskMs() - selectionCpuStart) };
  if (!agentSelection) await showAgent();
  await page.evaluate(`document.querySelector('textarea[aria-label="Mensaje para el agente"]').focus()`);
  await page.send("Input.insertText", { text: "Prueba local de latencia. Responde sin cambiar el documento." });
  await waitFor("habilitar envío", () => page.evaluate(`!!document.querySelector('button[aria-label="Enviar"]:not(:disabled)')`));
  await sleep(300);
  const before = (await page.send("Performance.getMetrics")).metrics as { name: string; value: number }[];
  await page.evaluate(`(()=>{const b=window.__sendBench;const style=window.getComputedStyle,clone=Node.prototype.cloneNode,dataUrl=HTMLCanvasElement.prototype.toDataURL;b.canvasEncodeMs=0;HTMLCanvasElement.prototype.toDataURL=function(...args){const start=performance.now();try{return dataUrl.apply(this,args)}finally{b.canvasEncodeMs+=performance.now()-start}};window.getComputedStyle=function(...args){b.styles++;return style.apply(this,args)};Node.prototype.cloneNode=function(...args){b.clones++;return clone.apply(this,args)};const obs=new PerformanceObserver(list=>b.longTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration}))));obs.observe({type:'longtask'});let last=performance.now(),frame;const tick=()=>{const now=performance.now();b.frames.push(now-last);last=now;if(b.busyFrame===null&&document.querySelector('button[aria-busy="true"]'))b.busyFrame=now;frame=requestAnimationFrame(tick)};frame=requestAnimationFrame(tick);window.__stopSendBench=()=>{cancelAnimationFrame(frame);obs.disconnect();window.getComputedStyle=style;Node.prototype.cloneNode=clone;HTMLCanvasElement.prototype.toDataURL=dataUrl};b.click=performance.now();if(${changeSelection})setTimeout(()=>{b.selectionChangedAt=performance.now();[...document.querySelectorAll('[data-layer-id]')].find(el=>el.getAttribute('data-layer-id')===${JSON.stringify(ids.at(-1))}).click()},${changeAfterMs});document.querySelector('button[aria-label="Enviar"]').click()})()`);
  await waitFor("confirmar envío", () => page.evaluate(`window.__sendBench.ack!==null || window.__sendBench.error || (${changeSelection} && document.querySelector('textarea[aria-label="Mensaje para el agente"]')?.value === 'Prueba local de latencia. Responde sin cambiar el documento.')`), 45_000);
  await sleep(1000);
  const after = (await page.send("Performance.getMetrics")).metrics as { name: string; value: number }[];
  const measured = await page.evaluate<Record<string, unknown>>("window.__stopSendBench();window.__sendBench");
  result = measured;
  // El ack precede la salida del proveedor. Comprobar el fixture aparte no amplía la ventana de latencia medida.
  if (!changeSelection && measured.ack && !measured.error) await waitFor("observar CLI simulado", async () => (await readFile(marker, "utf8")).trim().length > 0, 5000);
  const invocationText = await readFile(marker, "utf8").catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return ""; throw error; });
  const invocations = invocationText.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  if (changeSelection) {
    assert.equal(invocations.length, 0, "una selección cambiada durante la captura no debe iniciar un encargo");
    assert.equal(measured.sent, null);
  } else {
    assert.equal(invocations.length, 1, "debe ejecutarse exactamente un CLI falso");
    assert.ok(measured.ack && !measured.error, "envío confirmado por el servidor");
    if (!process.argv.includes("--allow-missing-capture")) assert.equal(measured.attachments, capture ? 1 : 0, "la mejora no debe consistir en omitir la captura");
  }
  if (process.argv.includes("--require-diagnostics") && !changeSelection) {
    const diagnostics = await waitFor("recibir diagnóstico del envío", () => page.evaluate<Record<string, unknown> | null>(`(()=>{const d=window.javSendDiagnostics?.snapshot().find(d=>d.ref===window.__sendBench.ref);return d?.responseObservedMs!=null&&d?.server?.firstResponseMs!=null?d:null})()`), 5000);
    validatePromptDiagnostics(diagnostics, measured.ref, capture);
    measured.diagnostics = diagnostics;
  }
  if (process.argv.includes("--save-image") && measured.attachmentId) {
    const response = await fetch(`http://127.0.0.1:${session.port}${attachmentUrl({ id: String(measured.attachmentId), type: "png" })}`);
    assert.ok(response.ok && response.headers.get("content-type")?.includes("image/png"));
    const png = Buffer.from(await response.arrayBuffer());
    assert.ok(png.length >= 24 && png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), "captura PNG válida");
    measured.captureImage = { bytes: png.length, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    await writeFile(/\.json$/.test(out) ? out.replace(/\.json$/, ".png") : `${out}.png`, png);
  }
  const delta = (name: string) => Math.round(((after.find(m => m.name === name)?.value ?? 0) - (before.find(m => m.name === name)?.value ?? 0)) * 1000);
  result = { ...measured, clickToSendMs: measured.sent === null ? null : Number(measured.sent) - Number(measured.click), clickToAckMs: measured.ack === null ? null : Number(measured.ack) - Number(measured.click), cpuMs: delta("TaskDuration"), scriptMs: delta("ScriptDuration"), layoutMs: delta("LayoutDuration"), fakeInvocations: invocations.length };
  completed = true;
  console.log(JSON.stringify(result));
} finally {
  try {
    await writeFile(out, JSON.stringify({ selected, capture, changeSelection, changeAfterMs, agentSelection, selectionResult, runtime: session.runtime, completed, result, errors: page.errors, console: page.console }, null, 2));
  } finally {
    try { await session.close(); }
    finally { await rm(privateDir, { recursive: true, force: true }); }
  }
}
