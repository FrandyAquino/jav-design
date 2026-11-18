/** Opt-in real OpenAI acceptance. Isolated documents, server and Chrome; no fake CLI or provider. */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, createWriteStream } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { WebSocket } from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { assertSafePorts } from "./safePorts.ts";
import { findChrome } from "./benchmark/chrome.ts";
import type { ChatThread } from "../src/core/agents/chat.ts";
import { defaultSettings } from "../src/core/agents/settings.ts";
import type { JavNode } from "../src/core/model/types.ts";

if (!process.argv.includes("--live")) throw new Error("Usa --live para ejecutar un encargo real con Codex.");
const root = resolve(import.meta.dirname, "..");
const port = Number(process.argv[process.argv.indexOf("--port") + 1]) || 4874;
const debugPort = port + 1000;
assertSafePorts({ server: port, chrome: debugPort });
const out = join(root, ".factory", "sprint12-live", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(out, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), "jav-s12-live-")), docs = join(temp, "documents");
mkdirSync(docs);
const children: ChildProcess[] = [];
let browser: WebSocket | undefined, monitor: WebSocket | undefined, client: Client | undefined;
const threads = new Map<string, ChatThread>();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(check: () => Promise<boolean>, timeout: number, what: string) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await check()) return; await sleep(250); }
  throw new Error(`Tiempo agotado: ${what}`);
}
const base = `http://127.0.0.1:${port}`;
async function rpc<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`${base}/api/rpc`, { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "sprint12-live" }, body: JSON.stringify({ method, params }) });
  const data = await res.json() as { ok: boolean; result: T; error?: string };
  if (!data.ok) throw new Error(data.error); return data.result;
}
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
let seq = 0;
function cdp(method: string, params: Record<string, unknown> = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, 15000);
    pending.set(id, { resolve, reject, timer }); browser!.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate<T = unknown>(expression: string): Promise<T> {
  const reply = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text + " " + reply.exceptionDetails.exception?.description);
  return reply.result.value as T;
}
async function click(selector: string) {
  const point = await evaluate<{ x: number; y: number }>(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw new Error('Button absent/disabled');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
}
async function clickText(text: string) {
  const id = await evaluate<string>(`(()=>{const e=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)throw new Error('Button absent');e.dataset.liveButton='target';return '[data-live-button="target"]'})()`);
  await click(id); await evaluate(`document.querySelector('[data-live-button]')?.removeAttribute('data-live-button')`);
}
async function input(selector: string, value: string) {
  await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`); await sleep(60);
}
async function shot(name: string) { const { data } = await cdp("Page.captureScreenshot", { format: "png" }); writeFileSync(join(out, `${name}.png`), Buffer.from(data, "base64")); }
async function completeNewThread(previous: Set<string>, what: string) {
  let chosen: ChatThread | undefined;
  await until(async () => { chosen = [...threads.values()].find(t => !previous.has(t.id)); return !!chosen; }, 30000, `${what}: inicio`);
  await until(async () => { chosen = threads.get(chosen!.id); return chosen?.status !== "running"; }, 480000, `${what}: final`);
  assert.equal(chosen!.provider, "codex"); assert.equal(chosen!.settings?.model, "gpt-6.1-sol"); assert.equal(chosen!.status, "idle");
  writeFileSync(join(out, `${what}-thread.json`), JSON.stringify(chosen, null, 2));
  return chosen!;
}
try {
  for (const p of [port, debugPort]) assert.equal(await fetch(`http://127.0.0.1:${p}`, { signal: AbortSignal.timeout(800) }).then(() => true, () => false), false, `Puerto ${p} ocupado`);
  const { JAV_DEV: _dev, JAV_ALLOWED_TOOLS: _allowed, JAV_EXPORT_SANDBOX: _sandbox, ...inherited } = process.env;
  const env = { ...inherited, JAV_PORT: String(port), JAV_DOCS_DIR: docs, JAV_PRIVATE_DIR: join(temp, "private"), JAV_SKILLS_DIR: join(temp, "skills"), JAV_FONTS_OFFLINE: "1", JAV_INSTANCE_ID: `s12-live-${process.pid}` };
  const log = createWriteStream(join(out, "server.log"));
  const server = spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  server.stdout!.pipe(log); server.stderr!.pipe(log); children.push(server);
  await until(() => fetch(`${base}/api/health`).then(r => r.ok, () => false), 20000, "servidor");
  const { id: docId } = await rpc<{ id: string }>("createDocument", { name: "Sprint12 Codex real", template: "blank" });
  const { page } = await rpc<{ page: string }>("getState", { docId });
  monitor = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: base });
  monitor.on("message", raw => { const m = JSON.parse(String(raw)); if (m.type === "agent:thread") threads.set(m.thread.id, m.thread); if (m.type === "agents") for (const t of m.threads) threads.set(t.id, t); });
  await once(monitor, "open");
  children.push(spawn(findChrome(), ["--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(temp, "chrome")}`, "--window-size=1440,1000", base], { detached: true, stdio: "ignore" }));
  let target: { webSocketDebuggerUrl: string } | undefined;
  await until(async () => { try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t: { type: string }) => t.type === "page"); return !!target; } catch { return false; } }, 20000, "Chrome");
  browser = new WebSocket(target!.webSocketDebuggerUrl); await once(browser, "open");
  browser.on("message", raw => { const m = JSON.parse(String(raw)); const p = pending.get(m.id); if (!p) return; pending.delete(m.id); clearTimeout(p.timer); if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); });
  await cdp("Runtime.enable"); await cdp("Page.enable");
  await until(() => evaluate<boolean>(`!!document.querySelector('[aria-label="Herramientas IA"]')`), 20000, "primera carga del editor");
  const settings = { ...defaultSettings("codex"), model: "gpt-6.1-sol", effort: "medium", plan: false };
  await evaluate(`localStorage.setItem('jav.agent.prefs',${JSON.stringify(JSON.stringify({ provider: "codex", role: "designer", review: 0, settings: { codex: settings } }))});location.reload()`);
  await until(() => evaluate<boolean>(`!!document.querySelector('[aria-label="Herramientas IA"]')`), 20000, "editor");
  client = new Client({ name: "sprint12-acceptance", version: "1.0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/server/mcp.ts"], cwd: root, env: { ...env, JAV_MCP_AUTOSTART: "0" } as Record<string, string>, stderr: "pipe" });
  await client.connect(transport);
  const listed = await client.listTools();
  for (const name of ["jav_list_comments", "jav_create_comment", "jav_reply_comment", "jav_set_comment_resolved", "jav_audit_design", "jav_save_brand_style", "jav_get_brand_style", "jav_prepare_localization", "jav_resize_design", "jav_get_text_fit"]) assert.ok(listed.tools.some(t => t.name === name), name);
  const readAudit = await client.callTool({ name: "jav_audit_design", arguments: { docId } }); assert.ok(!readAudit.isError);
  await click('[aria-label="Herramientas IA"]'); await sleep(150); await clickText("Boceto");
  // Real canvas pixels become a real uploaded PNG through the product's clipboard handler.
  await evaluate(`(()=>{const c=document.createElement('canvas');c.width=480;c.height=300;const g=c.getContext('2d');g.fillStyle='#fff7ed';g.fillRect(0,0,480,300);g.fillStyle='#c26633';g.fillRect(30,30,80,80);g.fillStyle='#242424';g.font='bold 30px Arial';g.fillText('CAFÉ AURA',130,78);g.font='20px Arial';g.fillText('Café de origen · Desde 2024',30,160);g.strokeRect(30,200,150,50);g.fillText('Ver menú',48,232);c.toBlob(b=>{const d=new DataTransfer();d.items.add(new File([b],'cafe-aura.png',{type:'image/png'}));document.querySelector('[aria-labelledby=creative-title]').dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true}));});})()`);
  await until(() => evaluate<boolean>(`!!document.querySelector('img[alt="Referencia elegida"]')`), 8000, "imagen adjunta");
  await input('[aria-label="Brief creativo"]', "Prueba funcional acotada: crea SOLO un frame 480x300 con id s12-real-card, título editable CAFÉ AURA, un subtítulo español coherente, botón y un avatar ilustrado con formas nativas. Usa como referencia visual la imagen adjunta; no insertes la captura entera. Después extrae su marca naranja/crema: toma un JavStyle con jav_get_style como estructura, adáptalo a la imagen y guarda jav_save_brand_style con name Café Aura. Prepara una copia inglesa con jav_prepare_localization languages [en], traduce sus textos con jav_batch_design y llama jav_get_text_fit. Crea formato post mediante jav_resize_design del original y ejecuta jav_audit_design. Comprueba visualmente y termina. No crees ni abras documentos ni uses shell/red externa.");
  await shot("sketch-source");
  const before = new Set(threads.keys()); await clickText("Convertir con Codex");
  console.log("Encargo real iniciado: boceto + marca + contenido + localización + formato + auditoría");
  const created = await completeNewThread(before, "creative");
  const result = await rpc<{ nodes: JavNode[] }>("getNodes", { docId, ids: ["s12-real-card"], depth: 5 });
  const nodes: JavNode[] = []; const visit = (n: JavNode) => { nodes.push(n); n.children?.forEach(visit); }; result.nodes.forEach(visit);
  assert.ok(nodes.filter(n => n.type === "text").length >= 2); assert.ok(nodes.some(n => n.type === "rect" || n.type === "ellipse"));
  const guide = await rpc<{ style: unknown }>("getBrandStyle", { docId }); assert.ok(guide.style);
  writeFileSync(join(out, "brand.json"), JSON.stringify(guide, null, 2));
  const whole = await rpc("getState", { docId }); writeFileSync(join(out, "state.json"), JSON.stringify(whole, null, 2));
  assert.equal((whole as { topLevel: JavNode[] }).topLevel.some(n => n.type === "image"), false, "la referencia pegada no debe insertarse en canvas");
  const roots = (whole as { topLevel: JavNode[] }).topLevel;
  assert.ok(roots.some(n => n.type === "frame" && n.width === 1080 && n.height === 1080), "formato post real");
  const localized = roots.find(n => n.type === "frame" && n.id !== "s12-real-card" && n.width === 480 && n.height === 300);
  assert.ok(localized, "copia inglesa real");
  const translated = await rpc<{ nodes: JavNode[] }>("getNodes", { docId, ids: [localized.id], depth: 10 });
  const texts: string[] = []; const textOf = (n: JavNode) => { if (n.type === "text") texts.push(n.text ?? ""); n.children?.forEach(textOf); }; translated.nodes.forEach(textOf);
  assert.ok(texts.some(text => /since|view.*menu|see.*menu|origin coffee/i.test(text)), "textos de la copia traducidos al inglés");
  writeFileSync(join(out, "localized.json"), JSON.stringify(translated, null, 2));
  writeFileSync(join(out, "card.json"), JSON.stringify(result, null, 2)); await shot("editable-result");
  const { comment } = await rpc<{ comment: { id: string } }>("createComment", { docId, anchor: { kind: "node", nodeId: "s12-real-card" }, body: "Cambia el título CAFÉ AURA por Café Aura — recién hecho, conserva lo demás. Verifica el cambio y responde, luego resuelve este comentario.", agent: "Tú" });
  await click('[aria-label="Herramientas IA"]'); await sleep(150);
  await until(() => evaluate<boolean>(`!!document.querySelector('article[id=${JSON.stringify(`comment-${comment.id}`)}]')`), 10000, "comentario visible");
  const beforeComment = new Set(threads.keys()); await clickText("Pedir al agente");
  console.log("Encargo real iniciado: responder y resolver comentario");
  const resolved = await completeNewThread(beforeComment, "comments");
  const comments = await rpc<{ comments: { resolved: boolean; messages: unknown[] }[] }>("listComments", { docId });
  assert.ok(comments.comments[0]?.resolved); assert.ok(comments.comments[0]!.messages.length >= 2);
  const afterComment = await rpc<{ nodes: JavNode[] }>("getNodes", { docId, ids: ["s12-real-card"], depth: 5 });
  const updated: JavNode[] = []; const collect = (n: JavNode) => { updated.push(n); n.children?.forEach(collect); }; afterComment.nodes.forEach(collect);
  const originalTitle = nodes.find(n => n.type === "text" && /^caf[eé] aura$/i.test(n.text ?? ""));
  assert.ok(originalTitle, "título inicial identificable");
  assert.equal(updated.find(n => n.id === originalTitle.id)?.text, "Café Aura — recién hecho", "el comentario produce el cambio solicitado");
  for (const original of nodes) {
    if (original.id === originalTitle.id) continue;
    const { children: _beforeChildren, ...beforeProps } = original;
    const afterNode = updated.find(n => n.id === original.id); assert.ok(afterNode);
    const { children: _afterChildren, ...afterProps } = afterNode;
    assert.deepEqual(afterProps, beforeProps, `se conserva el resto: ${original.id}`);
  }
  writeFileSync(join(out, "after-comment.json"), JSON.stringify(afterComment, null, 2));
  await shot("comment-resolved");
  writeFileSync(join(out, "result.json"), JSON.stringify({ ok: true, docId, page, provider: created.provider, modelRequested: settings.model, threadIds: [created.id, resolved.id], editableNodes: nodes.length, comments, mcpTools: listed.tools.map(t => t.name).filter(n => /comment|brand|audit|localization|resize|text_fit/.test(n)) }, null, 2));
  console.log(`ACEPTACIÓN REAL APROBADA: ${out}`);
} finally {
  for (const t of threads.values()) if (t.status === "running" && monitor?.readyState === WebSocket.OPEN) monitor.send(JSON.stringify({ type: "agent:stop", threadId: t.id }));
  await sleep(1000);
  await client?.close().catch(() => {}); monitor?.close(); browser?.close();
  for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error("QA cerrada")); } pending.clear();
  for (const child of children.reverse()) { try { if (child.pid) process.kill(-child.pid, "SIGTERM"); } catch {} }
  await sleep(1000);
  for (const child of children) { try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch {} }
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
