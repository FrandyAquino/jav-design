/**
 * npx tsx scripts/spike-html-in-canvas.ts
 *
 * Spike de la fase 6 del plan de rendimiento (docs/optimize/2026-11-28-phase6-spike.md): comprueba en el Chrome del
 * sistema si existe HTML-in-Canvas (`drawElementImage`, `texElementSubImage2D`, `captureElementImage`, `onpaint`) y
 * mide registrar un subárbol DOM de 3.001 nodos y recomponerlo escalado. Perfil temporal, sin red; no toca el editor.
 */
import { spawn } from 'node:child_process';
import { freePort } from './benchmark/harness.ts';
import { findChrome } from './benchmark/chrome.ts';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const chrome = findChrome();
const dir = mkdtempSync(join(tmpdir(), 'hic-'));
const page = join(dir, 'p.html');
writeFileSync(page, `<!doctype html><canvas id=c width=400 height=200 layoutsubtree drawable content="drawable"><div id=d drawable style="width:200px;height:100px;background:#4f46e5;color:white;font:20px sans-serif">Hola canvas</div></canvas>`);
const port = await freePort();
const run = async (flags: string[]) => {
  const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${join(dir, 'u' + flags.length)}`, ...flags, 'file://' + page], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));
  const t = ((await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[]).find((x) => x.type === 'page')!;
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const res = await new Promise<any>((r) => { ws.onmessage = (e) => r(JSON.parse(String(e.data))); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { returnByValue: true, awaitPromise: true, expression: `(async()=>{const c=document.getElementById('c');const x=c.getContext('2d');const gl=document.createElement('canvas').getContext('webgl2');
    const api={drawElementImage:typeof x.drawElementImage,drawElement:typeof x.drawElement,texElementImage2D:gl?typeof gl.texElementImage2D:'sin webgl2',texElementSubImage2D:gl?typeof gl.texElementSubImage2D:'-',requestPaint:typeof c.requestPaint,onpaint:'onpaint' in c,captureElementImage:typeof c.captureElementImage, ua:navigator.userAgent.match(/Chrome\\/[\\d.]+/)[0]};
    let drawn=null;try{await new Promise(r=>{c.onpaint=r;c.requestPaint?.();setTimeout(r,500)}); if(x.drawElementImage){x.drawElementImage(document.getElementById('d'),0,0);} else if(x.drawElement){x.drawElement(document.getElementById('d'),0,0);} const px=x.getImageData(20,20,1,1).data; drawn=Array.from(px);}catch(e){drawn='error: '+e.message}
    const heavy=document.createElement('div');heavy.setAttribute('drawable','');heavy.style.cssText='width:1280px;display:flex;flex-wrap:wrap;gap:4px;background:#fff';
    for(let i=0;i<3000;i++){const e=document.createElement('div');e.style.cssText='width:120px;padding:6px;border:1px solid #ddd;border-radius:6px;box-shadow:0 1px 3px #0002;font:12px sans-serif';e.textContent='Tarjeta sintética '+i;heavy.appendChild(e);}
    const big=document.createElement('canvas');big.width=1280;big.height=1200;big.setAttribute('layoutsubtree','');big.setAttribute('content','drawable');big.appendChild(heavy);document.body.appendChild(big);
    await new Promise(r=>{big.onpaint=r;big.requestPaint?.();setTimeout(r,1500)});
    const bx=big.getContext('2d');let t=performance.now();let heavyErr=null;try{bx.drawElementImage(heavy,0,0);}catch(e){heavyErr=e.message}const drawMs=performance.now()-t;
    const hp=Array.from(bx.getImageData(10,10,1,1).data);
    t=performance.now();for(let i=0;i<60;i++){x.setTransform(1+i/60,0,0,1+i/60,-i,-i);x.drawImage(big,0,0);}const composeMs=(performance.now()-t)/60;
    let snap=null;try{t=performance.now();const img=big.captureElementImage?.(heavy);snap={type:Object.prototype.toString.call(img),ms:performance.now()-t};}catch(e){snap='error '+e.message}
    return {...api,drawn,heavy:{nodes:3001,drawMs:Math.round(drawMs*10)/10,heavyErr,pixel:hp,composePerFrameMs:Math.round(composeMs*100)/100,snap}};})()` } })); });
  ws.close(); p.kill('SIGKILL'); return res.result?.result?.value ?? res;
};
console.log('sin flags', JSON.stringify(await run([])));
console.log('con flag', JSON.stringify(await run(['--enable-features=CanvasDrawElement', '--enable-blink-features=CanvasDrawElement'])));
rmSync(dir, { recursive: true, force: true });
process.exit(0);
