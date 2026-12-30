/* global document, window, Image, devicePixelRatio */
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {join} from 'node:path';

// Rutas reales de rasterizado en una escena aislada. La fuente se sirve en memoria y sin red externa.
export async function run({page,base,out,report}) {
  const font=await readFile('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2');
  const bundle=await build({stdin:{contents:`
    export {rasterCanvas, paintRasterLayer} from './src/editor/services/rasterize.ts';
    export {selectionRasterCanvas} from './src/editor/services/selectionRaster.ts';
  `,resolveDir:process.cwd()},bundle:true,write:false,platform:'browser',format:'esm'});
  await page.route(base+'/test.js',route=>route.fulfill({contentType:'text/javascript',body:Buffer.from(bundle.outputFiles[0].contents)}));
  await page.route(base+'/assets-test',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8">
    <style>@font-face{font-family:QA;src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2')}</style>
    <body style="margin:0"><div id="sample" style="position:relative;width:300px;height:200px;background:white;color:#111">
      <div style="font:16px/1.4 Arial;position:absolute;left:8px;top:6px;width:112px;height:24px">QA 003</div>
      <div style="font:15.5px/1.4 QA;position:absolute;left:8px;top:38px;width:140px">Cuerpo de texto con varias líneas.</div>
      <div style="font:12px/1.4 Arial;position:absolute;left:8px;top:118px">Fila 04</div>
      <img width="80" height="64" style="position:absolute;left:184px;top:50px" alt="">
    </div>`}));
  const bounded=async (stage,work)=>{
    let timer;
    try{return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Plazo agotado: '+stage)),8000);})]);}
    finally{clearTimeout(timer);}
  };
  await page.goto(base+'/assets-test');
  await bounded('carga',page.evaluate(async()=>{
    window.qa=await import('/test.js');
    const source=document.createElement('canvas');
    source.width=80;source.height=64;
    const ctx=source.getContext('2d');ctx.fillStyle='#376bed';ctx.fillRect(0,0,80,64);
    const img=document.querySelector('img');img.src=source.toDataURL();
    await img.decode();
    await document.fonts.load('15.5px QA');
    await document.fonts.ready;
  }));
  const clip={x:0,y:0,width:300,height:200};
  const screen=await page.screenshot({clip,path:join(out,'asset-dom-'+report.dpr+'.png')});
  report.measurements=await bounded('comparar',page.evaluate(async data=>{
    const sample=document.querySelector('#sample');
    const o={width:300,height:200,pixelRatio:devicePixelRatio,backgroundColor:'#ffffff',selectionFonts:true};
    const expected=new Image();expected.src='data:image/png;base64,'+data;
    await expected.decode();
    const diff=(a,b)=>{
      const canvas=document.createElement('canvas');
      canvas.width=a.width;canvas.height=a.height;
      const ctx=canvas.getContext('2d');
      return [[0,0,160,36],[0,36,180,76],[0,115,160,30],[184,50,80,64]].map(rect=>{
        const values=image=>{ctx.drawImage(image,0,0);return ctx.getImageData(...rect.map(n=>n*devicePixelRatio)).data;};
        const x=values(a),y=values(b);
        let total=0,max=0,ink=0;
        for(let i=0;i<x.length;i++){
          const delta=Math.abs(x[i]-y[i]);total+=delta;max=Math.max(max,delta);
          if(x[i]<220)ink++;
        }
        return {mean:total/x.length,max,ink};
      });
    };
    const {rasterCanvas,selectionRasterCanvas,paintRasterLayer}=window.qa;
    const fast=await selectionRasterCanvas(sample,o);
    const canonical=await rasterCanvas(sample,o);
    const controller=new AbortController();
    const sink=document.createElement('canvas');
    const work=paintRasterLayer(sink,sample,o,controller.signal);
    controller.abort();
    const cancelled=await work.then(()=>false,error=>error===controller.signal.reason);
    return {fastToDom:diff(expected,fast),canonicalToDom:diff(expected,canonical),between:diff(fast,canonical),
      cancelled,blank:sink.getContext('2d').getImageData(0,0,1,1).data[3]===0};
  },screen.toString('base64')));
  const m=report.measurements;
  assert.ok(m.cancelled&&m.blank);
  assert.ok(m.fastToDom.every(v=>v.ink>0));
  return {same:m.between.every(v=>v.max<=8&&v.mean<=.05),dom:[...m.fastToDom,...m.canonicalToDom].every(v=>v.max<=8&&v.mean<=.1)};
}
