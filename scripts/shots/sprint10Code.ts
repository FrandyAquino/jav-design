import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { blankDocument } from "../../src/core/library/starter.ts";
import type { JavNode } from "../../src/core/model/types.ts";
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";

const COUNTER = `import { useState } from 'react'; export default function Counter(){const [n,set]=useState(0);return <button onClick={()=>set(n+1)} style={{width:'100vw',height:'100vh',border:0,background:n?'#44aa55':'#112233',color:'white',fontSize:40}}>Clics: {n}</button>}`;
const GENERATOR = `export default ({width,height,count=4})=>Array.from({length:count},(_,i)=>({type:'rect',name:'Barra '+i,x:i*80,y:20,width:60,height:50+i*30,fill:'#7c3aed'}))`;
const FORM = `import {useState} from 'react';export default function Form(){const [v,set]=useState(''),[wheel,scrolled]=useState(false);return <main onWheel={()=>scrolled(true)} style={{height:'200vh',fontFamily:'system-ui'}}><input value={v} onChange={e=>set(e.target.value)} style={{width:160,height:40,boxSizing:'border-box'}}/><button onClick={()=>set(v==='ab'?'x':'ab')} style={{position:'absolute',left:200,top:0,height:40}}>Alternar</button><div style={{position:'fixed',left:0,top:50,width:'100vw',height:'calc(100vh - 50px)',background:wheel?'#ffaa00':v==='ab'?'#44aa55':'#112233'}}>{v}</div></main>}`;

export function statesSprint10Code(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs } = ctx;
  async function wait(p: Page, expression: string, label: string, max = 12000) {
    for (let i = 0; i < max / 100; i++) { if (await p.eval<boolean>(expression)) return; await p.wait(100); }
    throw new Error(label);
  }
  async function fill(p: Page, label: string, value: string) {
    await p.eval(`(()=>{const el=document.querySelector('textarea[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await p.wait(60);
  }
  const pixel = (src: string, x = 10, y = 10) => `(async()=>{const image=new Image();image.src=${JSON.stringify(src)};await image.decode();const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);return [...context.getImageData(${x},${y},1,1).data].slice(0,3).join(',');})()`;
  async function hold(p: Page, operation: string, action: string | null, sending = false) {
    await p.eval(`(()=>{const h=window.__codeHold={send:WebSocket.prototype.send,sent:[],used:false,released:false};WebSocket.prototype.send=function(raw){let m;try{m=JSON.parse(raw)}catch{}if(m?.type==='code:request'){h.sent.push({operation:m.operation,action:m.action});if(!h.used&&m.operation===${JSON.stringify(operation)}&&(${JSON.stringify(action)}===null||m.action===${JSON.stringify(action)})){h.used=true;h.socket=this;if(${sending}){h.release=()=>{if(!h.released){h.released=true;h.send.call(this,raw)}};return;}h.handler=this.onmessage;this.onmessage=e=>{let r;try{r=JSON.parse(e.data)}catch{}if(r?.type==='code:result'&&r.ref===m.ref&&!h.released){h.release=()=>{if(!h.released){h.released=true;this.onmessage=h.handler;h.handler.call(this,e)}};}else h.handler.call(this,e);};}}return h.send.call(this,raw);};})()`);
  }
  async function release(p: Page) { await p.eval("window.__codeHold?.release?.()"); }
  async function restore(p: Page) { await p.eval("(()=>{const h=window.__codeHold;if(!h)return;h.release?.();WebSocket.prototype.send=h.send;if(h.handler)h.socket.onmessage=h.handler;})()"); }
  return {
    "code-inputs": { about: "Real CDP typing, caret movement, delete/backspace, Tab/Enter, wheel and Escape", timeout: 90000, run: async p => {
      const name = "code-inputs", doc = blankDocument("Entradas React aisladas");
      doc.pages[0]!.children = [{ id: "code-web", type: "frame", width: 640, height: 360, code: { kind: "react", source: FORM } }];
      const { id: docId } = await rpc<{ id: string }>("importDocument", { content: JSON.stringify(doc), name: doc.name, strict: true, open: true });
      const before = (await rpc<{ html: string }>("exportHtml", { docId, id: "code-web" })).html;
      await p.reload(); await p.wait(500); await p.tab("Diseño"); await p.click('[data-layer-id="code-web"]'); await p.wait(200);
      await p.clickText("Previsualizar e interactuar"); await wait(p, "!!document.querySelector('[data-jav-code-runtime] img')", "no inició formulario React");
      const pos = await p.eval<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[data-jav-code-runtime]').getBoundingClientRect();return {x:r.left+r.width*20/640,y:r.top+r.height*20/360};})()`);
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, ...pos, button: "left", clickCount: 1 });
      const color = async (expected: string, label: string) => {
        for (let i = 0; i < 80; i++) {
          const src = await p.eval<string>("document.querySelector('[data-jav-code-runtime] img')?.src");
          if (src && await p.eval<string>(pixel(src, 300, 200)) === expected) return;
          await p.wait(100);
        }
        throw new Error(label);
      };
      await p.key("a", "KeyA", 65); await p.key("b", "KeyB", 66); await p.key("c", "KeyC", 67);
      await p.key("ArrowLeft", "ArrowLeft", 37); await p.key("Delete", "Delete", 46);
      await color("68,170,85", "texto/cursor/Delete no produjo ab");
      await shotAs(p, "code-keyboard");
      await p.key("Home", "Home", 36); await p.key("ArrowRight", "ArrowRight", 39); await p.key("Backspace", "Backspace", 8);
      await color("17,34,51", "Home/flecha/Backspace no editaron el texto");
      await p.key("Tab", "Tab", 9); await p.key("Enter", "Enter", 13);
      await color("68,170,85", "Tab/Enter no activaron el botón React");
      await p.key(" ", "Space", 32);
      await color("17,34,51", "Espacio no activó el botón React");
      const camera = await p.eval<string>("document.querySelector('[data-jav-world]').style.transform");
      const center = await p.eval<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[data-jav-code-runtime]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...center });
      await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...center, deltaX: 0, deltaY: 120 });
      await color("255,170,0", "la rueda no llegó al componente");
      expect(name, await p.eval<string>("document.querySelector('[data-jav-world]').style.transform") === camera, "rueda de React no desplaza la cámara");
      await shotAs(p, "code-wheel");
      await p.key("Escape", "Escape", 27); await wait(p, "!document.querySelector('[data-jav-code-runtime]')", "Escape no cerró preview");
      expect(name, (await rpc<{ html: string }>("exportHtml", { docId, id: "code-web" })).html === before, "entradas y salida no guardan ni borran el frame");
      ctx.notes[name] = "Entradas CDP reales de puntero/teclado/rueda; píxeles comprueban estado y caret, foco Tab/Enter, rueda sin mover cámara y Escape. Sin ops ni source ejecutado en editor.";
    } },
    "code-async": { about: "Delayed WS: protect draft while save, queued save cannot drop, stop barrier and selection identity", timeout: 120000, run: async p => {
      const name = "code-async", doc = blankDocument("Código async aislado");
      doc.pages[0]!.children = [{ id: "code-web", type: "frame", width: 640, height: 360, code: { kind: "react", source: COUNTER } }, { id: "other", type: "frame", x: 800, width: 100, height: 100 }];
      await rpc("importDocument", { content: JSON.stringify(doc), name: doc.name, strict: true, open: true });
      await p.reload(); await p.wait(500); await p.tab("Diseño"); await p.click('[data-layer-id="code-web"]'); await p.wait(200);
      await fill(p, "Código del frame", COUNTER + "\n// edición");
      await hold(p, "configure", null, true);
      try {
        await p.clickText("Guardar código");
        await wait(p, "!!window.__codeHold.release", "no se retuvo la escritura");
        expect(name, await p.eval<boolean>(`['Código del frame','Propiedades del código','Modo de código'].every(label=>document.querySelector('[aria-label="'+label+'"]').disabled)`), "los campos no admiten ediciones que una respuesta tardía descartaría");
        await release(p); await p.wait(250);
      } finally { await restore(p); }
      await p.clickText("Previsualizar e interactuar");
      await wait(p, "!!document.querySelector('[data-jav-code-runtime]')", "preview no inició");
      await hold(p, "session", "input");
      try {
        await p.eval(`(()=>{const surface=document.querySelector('[data-jav-code-runtime]');for(let i=0;i<18;i++)surface.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));})()`);
        await wait(p, "!!window.__codeHold.release", "no se retuvo el input");
        await p.clickText("Guardar vista");
        expect(name, await p.eval<boolean>(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Guardar vista'&&b.disabled)`), "guardar queda pendiente incluso con la cola de inputs llena");
        await release(p);
        for (let i = 0; i < 60; i++) { if (await p.eval<boolean>("window.__codeHold.sent.some(m=>m.action==='save')")) break; await p.wait(100); }
        expect(name, await p.eval<boolean>("window.__codeHold.sent.filter(m=>m.action==='save').length===1"), "la escritura solicitada no se descarta ni se duplica");
        await p.wait(500);
      } finally { await restore(p); }
      await hold(p, "session", "stop");
      try {
        await p.click('[data-layer-id="other"]');
        await wait(p, "!!window.__codeHold.release", "no se retuvo el cierre");
        expect(name, await p.eval<boolean>("!document.body.textContent.includes('Hay demasiadas acciones pendientes')"), "el error de una sesión no aparece en otro frame");
        await p.click('[data-layer-id="code-web"]'); await p.wait(100);
        await p.clickText("Previsualizar e interactuar"); await p.wait(100);
        expect(name, await p.eval<boolean>("!window.__codeHold.sent.some(m=>m.operation==='run')"), "reanudar espera al cierre anterior");
        await p.click('[data-layer-id="other"]');
        await release(p); await p.wait(400);
        expect(name, await p.eval<boolean>("!window.__codeHold.sent.some(m=>m.operation==='run')"), "una selección cambiada durante la espera no ejecuta el frame anterior");
      } finally { await restore(p); }
      await shotAs(p, "code-async-complete");
      ctx.notes[name] = "Respuestas WS demoradas deliberadamente en un servidor/documentos aislados; sin hooks de producción. Cubre controles de borrador, save al llenar la cola, cierre previo y cambio de selección durante la espera.";
    } },
    "code-layers": { about: "React state in canvas, saved-only capture, generators, undo, error/cancel and real MCP", timeout: 180000, run: async p => {
      const name = "code-layers", fixture = blankDocument("Código aislado QA");
      fixture.pages[0]!.children = [
        { id: "code-web", type: "frame", name: "Código", width: 640, height: 360, fill: "#ffffff", layout: "vertical", padding: 24, gap: 16, children: [{ id: "old", type: "rect", absolute: true, x: 0, y: 0, width: 640, height: 360, fill: "#778899" }] },
        { id: "other", type: "frame", name: "Otro frame", x: 800, width: 100, height: 100 },
      ];
      const { id: docId } = await rpc<{ id: string }>("importDocument", { content: JSON.stringify(fixture), name: fixture.name, strict: true, open: true });
      const html = async () => (await rpc<{ html: string }>("exportHtml", { docId, id: "code-web" })).html;
      const nodes = async () => (await rpc<{ nodes: JavNode[] }>("getNodes", { docId, ids: ["code-web"], depth: 5 })).nodes[0]!;
      await p.reload(); await p.wait(500); await p.tab("Diseño"); await p.click('[data-layer-id="code-web"]'); await p.wait(250);
      expect(name, await p.clickText("Componente React"), "configuración React disponible"); await p.wait(100);
      await fill(p, "Código del frame", COUNTER);
      await p.clickText("Guardar código");
      await wait(p, `[...document.querySelectorAll('button')].some(e=>e.textContent==='Guardar código'&&e.disabled)`, "guardado de código");
      expect(name, (await nodes()).children?.[0]?.id === "old", "guardar source no ejecuta ni reemplaza hijos");
      await shotAs(p, "code-configured");
      await p.eval(ctx.watchOps); await ctx.takeOps(p);
      const initial = await html();
      await p.clickText("Previsualizar e interactuar");
      await wait(p, `!!document.querySelector('[data-jav-code-runtime] img')`, "React no se abrió en el canvas");
      expect(name, await html() === initial && (await nodes()).children?.[0]?.id === "old", "abrir preview conserva los hijos guardados");
      const first = await p.eval<string>(`document.querySelector('[data-jav-code-runtime] img').src`);
      expect(name, await p.eval<string>(pixel(first)) === "17,34,51", "React pinta estado inicial real");
      await shotAs(p, "code-react-initial");
      const center = await p.eval<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[data-jav-code-runtime]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...center });
      await p.send("Input.dispatchMouseEvent", { type: "mousePressed", ...center, button: "left", clickCount: 1 });
      await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...center, button: "left", clickCount: 1 });
      await wait(p, `document.querySelector('[data-jav-code-runtime] img')?.src!==${JSON.stringify(first)}`, "clic React no actualizó la superficie");
      const clicked = await p.eval<string>(`document.querySelector('[data-jav-code-runtime] img').src`);
      expect(name, await p.eval<string>(pixel(clicked)) === "68,170,85", "hook useState actualiza color tras clic");
      expect(name, await html() === initial, "interactuar no cambia el documento ni el HTML guardado");
      expect(name, (await ctx.takeOps(p)).length === 0, "no ops por input/refresh");
      const capture = await rpc<{ data: string }>("screenshot", { id: "code-web", scale: 1, context: 0 });
      expect(name, await p.eval<string>(pixel(`data:image/png;base64,${capture.data}`)) === "119,136,153", "captura omite superficie efímera y conserva resultado anterior");
      await shotAs(p, "code-react-clicked");
      await p.clickText("Guardar vista");
      for (let i = 0; i < 80 && await html() === initial; i++) await p.wait(100);
      const saved = await html();
      expect(name, saved !== initial && !saved.includes("useState"), "guardar vista cambia salida raster sin exportar source");
      const savedCapture = await rpc<{ data: string }>("screenshot", { id: "code-web", scale: 1, context: 0 });
      expect(name, await p.eval<string>(pixel(`data:image/png;base64,${savedCapture.data}`)) === "68,170,85", "la vista guardada coincide con preview incluso con auto layout y padding");
      await p.click('[data-layer-id="other"]'); await p.wait(300);
      expect(name, await p.eval<boolean>(`!document.querySelector('[data-jav-code-runtime]')`), "cambiar selección detiene superficie");
      await p.click('[data-layer-id="code-web"]'); await p.wait(200);
      await p.eval(`document.activeElement?.blur()`); await p.keyMod("z", "KeyZ", 90, 4); await p.wait(250);
      expect(name, await html() === initial, "un deshacer restaura vista anterior");
      await p.keyMod("z", "KeyZ", 90, 12); await p.wait(250);
      expect(name, await html() === saved, "rehacer restaura vista guardada");

      await p.eval(`(()=>{const e=document.querySelector('select[aria-label="Modo de código"]');e.value='generator';e.dispatchEvent(new Event('change',{bubbles:true}));})()`); await p.wait(80);
      await fill(p, "Código del frame", GENERATOR); await fill(p, "Propiedades del código", '{"count":4}');
      await p.clickText("Guardar código"); await p.wait(250);
      await p.clickText("Ejecutar y reemplazar");
      await wait(p, `!document.body.textContent.includes('Preparando ejecución aislada')`, "generador no termina");
      expect(name, (await nodes()).children?.[0]?.children?.length === 4 && (await nodes()).children?.[0]?.children?.every(n => n.type === "rect") === true, "generador crea cuatro rectángulos editables");
      await shotAs(p, "code-generated");
      const generated = await html();
      await fill(p, "Código del frame", 'export default ()=>{while(true){}}'); await p.clickText("Guardar código"); await p.wait(200);
      await p.clickText("Ejecutar y reemplazar"); await p.wait(250); await p.clickText("Detener código"); await p.wait(350);
      expect(name, await html() === generated, "cancelar conserva resultado anterior");
      await fill(p, "Código del frame", GENERATOR); await p.clickText("Guardar código"); await p.wait(250);
      const client = new Client({ name: "code-qa", version: "1" });
      try {
        await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/server/mcp.ts"], cwd: resolve(import.meta.dirname, "../.."), env: { PATH: process.env.PATH ?? "", JAV_PORT: String(ctx.port) }, stderr: "pipe" }));
        const result = await client.callTool({ name: "jav_run_code", arguments: { docId, id: "code-web" } });
        expect(name, !result.isError, "MCP stdio real ejecuta generador tras cancelar");
        writeFileSync(join(ctx.out, "code-mcp.json"), JSON.stringify(result, null, 2));
        const kept = await html();
        await rpc("batch", { docId, ops: [{ op: "update", id: "code-web", props: { code: { kind: "react", source: COUNTER } } }] });
        const preview = await client.callTool({ name: "jav_run_code", arguments: { docId, id: "code-web", keepAlive: true } });
        const blocks = preview.content as { type: string; text?: string; data?: string }[];
        expect(name, !preview.isError && blocks.some(b => b.type === "image"), "MCP preview entrega contenido de imagen a clientes de visión");
        const metadata = JSON.parse(blocks.find(b => b.type === "text")!.text!) as { sessionId: string; saved: boolean };
        expect(name, !metadata.saved && !blocks.find(b => b.type === "text")!.text!.includes("data:image") && await html() === kept, "MCP preview mantiene resultados guardados y separa base64 del texto");
        try {
          const input = await client.callTool({ name: "jav_code_session", arguments: { docId, id: "code-web", sessionId: metadata.sessionId, action: "input", input: { type: "click", x: 320, y: 180 } } });
          const image = (input.content as { type: string; data?: string }[]).find(b => b.type === "image");
          expect(name, !!image?.data && await p.eval<string>(pixel(`data:image/png;base64,${image!.data}`)) === "68,170,85", "el agente ve el estado interactivo antes de guardar");
          writeFileSync(join(ctx.out, "code-mcp-preview.json"), JSON.stringify(input, null, 2));
        } finally { await client.callTool({ name: "jav_code_session", arguments: { docId, id: "code-web", sessionId: metadata.sessionId, action: "stop" } }); }
        expect(name, await html() === kept, "MCP stop conserva el resultado previo a la sesión");
      } finally { await client.close(); }
      await fill(p, "Código del frame", GENERATOR + "\n// borrador local");
      await rpc("batch", { docId, ops: [{ op: "update", id: "code-web", props: { code: { kind: "generator", source: GENERATOR, props: { count: 5 } } } }] }); await p.wait(200);
      expect(name, await p.eval<boolean>(`document.body.textContent.includes('Tu borrador se conserva')`), "borrador detecta edición concurrente");
      await shotAs(p, "code-conflict");
      ctx.notes[name] = "UI + WS y MCP stdio, clic CDP real sobre React/Chrome separado; controles del inspector por eventos sintéticos del harness. Píxeles verifican useState, captura guardada sin superficie en vivo, generador editable, undo/redo, cancelación y borrador concurrente. Sin documentos reales ni modelos/proveedores invocados.";
    } },
  };
}
