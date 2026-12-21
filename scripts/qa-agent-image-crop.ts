/**
 * Imagen del lienzo enviada al agente con el modo recorte abierto (doble clic sobre la imagen): --dist ruta/dist --out carpeta.
 * Envío real por el compositor a un `claude` falso (nunca un modelo): la captura automática de la selección debe tener
 * el contenido de la imagen (no un rectángulo uniforme), el recorte debe cerrarse y `jav_screenshot` debe funcionar después.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { attachmentUrl } from "../src/core/agents/chat.ts";
import { blankDocument } from "../src/core/library/starter.ts";
import { findBinary } from "../src/server/agents/cli.ts";
import { startSession, sleep, until } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
if (process.env.JAV_BENCH_DESKTOP) throw new Error("Esta prueba usa Node aislado: Electron recompone PATH y podría lanzar un proveedor real");
const out = resolve(arg("out") ?? `.factory/agent-image-crop/${Date.now()}`);
await mkdir(out, { recursive: true });

/** PNG con bandas de color: contenido claramente no uniforme. */
function png(w: number, h: number): string {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3, band = Math.floor(x / 100) % 3;
    raw[o] = band === 0 ? 255 : 40; raw[o + 1] = band === 1 ? 200 : 60; raw[o + 2] = band === 2 ? 240 : (y % 64 < 32 ? 30 : 160);
  }
  const crc = (b: Buffer) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return "data:image/png;base64," + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
const doc = blankDocument("Imagen para el agente");
doc.pages[0]!.children = [{ id: "img", type: "image", name: "image", x: 0, y: 0, width: 800, height: 496, src: png(800, 496) }];

// `claude` falso en el PATH del servidor; Codex prohibido.
const privateDir = await mkdtemp(join(tmpdir(), "jav-image-provider-"));
const dropPrivate = () => rm(privateDir, { recursive: true, force: true });
const marker = join(privateDir, "invocations.jsonl");
// Si algo falla antes de tener sesión (crear los CLI falsos, arrancar), el directorio temporal no se queda.
try {
await writeFile(join(privateDir, "claude"), `#!${process.execPath}\nconst fs=require('node:fs');if(process.argv.includes('--version')){console.log('qa-fake');process.exit(0)}let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{fs.appendFileSync(${JSON.stringify(marker)},JSON.stringify({bytes:input.length})+'\\n');for(const x of [{type:'system',subtype:'init',session_id:'qa-image-fixture'},{type:'assistant',message:{content:[{type:'text',text:'Respuesta de prueba local; ningún modelo ejecutado.'}]}},{type:'result',subtype:'success',is_error:false,total_cost_usd:0,session_id:'qa-image-fixture'}])process.stdout.write(JSON.stringify(x)+'\\n')});\n`, { mode: 0o700 });
await writeFile(join(privateDir, "codex"), "#!/bin/sh\necho 'Proveedor prohibido en esta prueba' >&2\nexit 64\n", { mode: 0o700 });
} catch (error) {
  await dropPrivate();
  throw error;
}
const savedPath = process.env.PATH;
process.env.PATH = `${privateDir}:${savedPath ?? ""}`;
const session = await (async () => {
  try {
    assert.equal(findBinary("claude"), join(privateDir, "claude"));
    return await startSession({ docs: { benchmark: doc }, distDir: arg("dist") });
  } catch (error) {
    await dropPrivate();
    throw error;
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
  }
})();

const { page } = session;
const checks: { name: string; passed: boolean; detail?: string }[] = [];
const report: Record<string, unknown> = {};
let completed = false;
const check = (name: string, passed: boolean, detail?: string) => { checks.push({ name, passed, ...(detail ? { detail } : {}) }); if (!passed) console.error(`FALLA: ${name}${detail ? ` (${detail})` : ""}`); };
const ev = <T>(js: string) => page.evaluate<T>(js);
const mouse = (type: string, p: { x: number; y: number }, clickCount = 1) =>
  page.send("Input.dispatchMouseEvent", { type, ...p, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount });
/** Desviación típica del brillo: ~0 = rectángulo uniforme. */
const spread = (dataUrl: string) => ev<{ w: number; h: number; sd: number }>(`new Promise((r,j)=>{const i=new Image();i.onerror=()=>j(new Error('imagen ilegible'));i.onload=()=>{const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);const d=x.getImageData(0,0,c.width,c.height).data;let s=0,q=0,n=0;for(let k=0;k<d.length;k+=16){const v=(d[k]+d[k+1]+d[k+2])/3;s+=v;q+=v*v;n++}const m=s/n;r({w:i.width,h:i.height,sd:Math.round(Math.sqrt(q/n-m*m)*10)/10})};i.src=${JSON.stringify(dataUrl)}})`);
const opacity = () => ev<string>(`getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="img"]')).opacity`);

try {
  assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}) });
  await until(() => ev("document.readyState === 'complete'"), 30_000);
  await session.open(`localStorage.setItem('jav.agent.prefs',JSON.stringify({provider:'claude',role:'designer',review:0,notify:false,withSelection:true,captureSelection:true}));
    window.__send={ref:null,ack:false,error:null,attachmentId:null};
    const NativeWS=window.WebSocket;
    window.WebSocket=class extends NativeWS{constructor(...a){super(...a);this.addEventListener('message',e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.type==='agent:started'&&m.ref===window.__send.ref)window.__send.ack=true;if(m.type==='agent:error')window.__send.error=m.message})}send(data){let m;try{m=JSON.parse(data)}catch{}if(['agent:launch','team:request'].includes(m?.type))throw new Error('Lanzamiento no permitido');if(m?.type==='agent:send'){if(m.provider!=='claude')throw new Error('Solo CLI falso');const sel=(m.attachments??[]).find(a=>a.source==='selection');Object.assign(window.__send,{ref:m.ref,attachmentId:sel?.id??null})}return super.send(data)}};`);
  await until(() => ev("!!document.querySelector('[data-jav-world] [data-jav-id=\"img\"]')"), 15_000);
  await sleep(500);
  const p = await ev<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[data-jav-world] [data-jav-id="img"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);

  // Como la persona: el chat ya está abierto antes de tocar la imagen (abrir la pestaña después cerraría el recorte).
  await ev(`(()=>{const el=[...document.querySelectorAll('[role="tab"]')].find(el=>el.textContent.trim()==='Agente');if(!el)throw new Error('Falta pestaña Agente');el.click()})()`);
  await until(() => ev(`!!document.querySelector('textarea[aria-label="Mensaje para el agente"]')`), 10_000);
  await sleep(300);

  // Reproducción: seleccionar la imagen y hacer doble clic (entra en el modo recorte sin que la persona lo note).
  await mouse("mouseMoved", p); await mouse("mousePressed", p); await mouse("mouseReleased", p); await sleep(200);
  await mouse("mousePressed", p, 2); await mouse("mouseReleased", p, 2); await sleep(600);
  report.opacityInCrop = await opacity();
  check("el doble clic deja la imagen en modo recorte (reproducción)", report.opacityInCrop === "0");

  // Escribir y enviar por el compositor real (el chat ya estaba abierto).
  await ev(`document.querySelector('textarea[aria-label="Mensaje para el agente"]').focus()`);
  report.opacityAfterFocus = await opacity();
  await page.send("Input.insertText", { text: "Replica esta imagen como componente." });
  report.opacityAfterTyping = await opacity();
  await until(() => ev(`!!document.querySelector('button[aria-label="Enviar"]:not(:disabled)')`), 10_000);
  await ev(`document.querySelector('button[aria-label="Enviar"]').click()`);
  await until(() => ev("window.__send.ack || !!window.__send.error"), 45_000);
  const sent = await ev<{ ack: boolean; error: string | null; attachmentId: string | null }>("window.__send");
  report.send = sent;
  check("el envío llega al agente", sent.ack && !sent.error, sent.error ?? undefined);
  check("el mensaje lleva la captura de la selección", !!sent.attachmentId);
  if (sent.attachmentId) {
    const res = await fetch(`http://127.0.0.1:${session.port}${attachmentUrl({ id: sent.attachmentId, type: "png" })}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    await writeFile(join(out, "captura-enviada.png"), bytes);
    const s = await spread(`data:image/png;base64,${bytes.toString("base64")}`);
    report.sentCapture = s;
    check("la captura enviada tiene el contenido de la imagen (no un rectángulo uniforme)", s.sd > 10, JSON.stringify(s));
  }
  report.opacityAfterSend = await opacity();
  check("al enviar se cierra el recorte y la imagen vuelve a verse", report.opacityAfterSend === "1", String(report.opacityAfterSend));

  // Lo que hace el agente durante el turno: jav_screenshot de la imagen.
  try {
    const shot = await session.rpc("screenshot", { id: "img" }) as { data?: string };
    const s = shot.data ? await spread(`data:image/png;base64,${shot.data}`) : null;
    report.agentScreenshot = s;
    check("jav_screenshot de la imagen funciona después de enviar", !!s && s.sd > 10, JSON.stringify(s));
  } catch (error) {
    report.agentScreenshot = (error as Error).message;
    check("jav_screenshot de la imagen funciona después de enviar", false, (error as Error).message);
  }
  // El ack precede al lanzamiento del proveedor: se espera a que el CLI falso registre su turno.
  await until(async () => (await readFile(marker, "utf8").catch(() => "")).trim().length > 0, 10_000).catch(() => {});
  const invocations = (await readFile(marker, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).length;
  check("se ejecutó exactamente un CLI falso", invocations === 1, String(invocations));

  // Segundo caso: recorte MODIFICADO y sin aplicar al enviar. Se aplica, se espera su confirmación y luego se captura.
  await until(() => ev(`!document.querySelector('button[aria-label="Enviar"][aria-busy="true"]')`), 20_000);
  await sleep(300);
  const q = await ev<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[data-jav-world] [data-jav-id="img"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await mouse("mouseMoved", q); await mouse("mousePressed", q); await mouse("mouseReleased", q); await sleep(200);
  await mouse("mousePressed", q, 2); await mouse("mouseReleased", q, 2);
  await until(() => ev(`!!document.querySelector('[data-jav-handle="crop-e"]')`), 5000);
  await sleep(300);
  const e = await ev<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[data-jav-handle="crop-e"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await mouse("mouseMoved", e); await mouse("mousePressed", e);
  for (let i = 1; i <= 10; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: e.x - i * 15, y: e.y, button: "left", buttons: 1 });
  await mouse("mouseReleased", { x: e.x - 150, y: e.y }); await sleep(200);
  check("el recorte quedó modificado y sin aplicar antes de enviar", await opacity() === "0" && !((await session.rpc("getNodes", { ids: ["img"], depth: 0 })) as { nodes: { crop?: unknown }[] }).nodes[0]?.crop);
  await ev(`window.__send={ref:null,ack:false,error:null,attachmentId:null}`);
  await ev(`document.querySelector('textarea[aria-label="Mensaje para el agente"]').focus()`);
  await page.send("Input.insertText", { text: "Y ahora con este recorte." });
  await until(() => ev(`!!document.querySelector('button[aria-label="Enviar"]:not(:disabled)')`), 10_000);
  const dialogButton = (label: string) => `[...document.querySelectorAll('[data-jav-editor-dialog] button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
  // Nunca se aplica sin preguntar: «Cancelar» no envía y deja borrador y recorte como estaban.
  await ev(`document.querySelector('button[aria-label="Enviar"]').click()`);
  await until(() => ev(`!!${dialogButton("Cancelar")}`), 5000);
  await ev(`${dialogButton("Cancelar")}.click()`);
  await sleep(500);
  const afterCancel = await ev<{ sent: boolean; draft: string; hidden: boolean }>(`({sent:!!window.__send.ref,draft:document.querySelector('textarea[aria-label="Mensaje para el agente"]').value,hidden:getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="img"]')).opacity==="0"})`);
  const cropAfterCancel = ((await session.rpc("getNodes", { ids: ["img"], depth: 0 })) as { nodes: { crop?: unknown }[] }).nodes[0]?.crop;
  report.cancelCrop = { ...afterCancel, crop: cropAfterCancel ?? null };
  check("con recorte modificado, «Cancelar» no envía y conserva borrador y recorte sin aplicar", !afterCancel.sent && afterCancel.draft === "Y ahora con este recorte." && afterCancel.hidden && !cropAfterCancel, JSON.stringify(report.cancelCrop));
  // «Aplicar y enviar»: se aplica, se confirma y se captura ya recortada.
  await ev(`document.querySelector('button[aria-label="Enviar"]').click()`);
  await until(() => ev(`!!${dialogButton("Aplicar y enviar")}`), 5000);
  await ev(`${dialogButton("Aplicar y enviar")}.click()`);
  await until(() => ev("window.__send.ack || !!window.__send.error"), 45_000);
  const second = await ev<{ ack: boolean; error: string | null; attachmentId: string | null }>("window.__send");
  report.sendCropped = second;
  check("con recorte modificado el envío llega con captura", second.ack && !second.error && !!second.attachmentId, JSON.stringify(second));
  if (second.attachmentId) {
    const res = await fetch(`http://127.0.0.1:${session.port}${attachmentUrl({ id: second.attachmentId, type: "png" })}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    await writeFile(join(out, "captura-recortada.png"), bytes);
    const s2 = await spread(`data:image/png;base64,${bytes.toString("base64")}`);
    report.croppedCapture = s2;
    check("la captura con recorte tiene contenido y es más estrecha que la imagen entera", s2.sd > 10 && s2.w < 800, JSON.stringify(s2));
  }
  const node = ((await session.rpc("getNodes", { ids: ["img"], depth: 0 })) as { nodes: { crop?: unknown; width?: number }[] }).nodes[0];
  report.croppedNode = node ? { crop: node.crop, width: node.width } : null;
  check("el recorte se guardó en el documento", !!node?.crop);
  check("tras el envío con recorte la imagen se ve", await opacity() === "1");
  check("sin errores JavaScript", page.errors.length === 0, page.errors.join(" | "));
  completed = true;
} finally {
  try {
    await writeFile(join(out, "report.json"), JSON.stringify({ runtime: session.runtime, ...report, checks, errors: page.errors, completed, ok: completed && checks.every((c) => c.passed) }, null, 2));
  } finally {
    try { await session.close(); } finally { await dropPrivate(); }
  }
}
console.log(JSON.stringify(report, null, 2));
console.log(`${checks.filter((c) => c.passed).length}/${checks.length} · ${out}`);
if (checks.some((c) => !c.passed)) process.exitCode = 1;
