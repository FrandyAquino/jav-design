import assert from 'node:assert/strict';
import {test} from 'node:test';
import {registryToolResult} from '../../../src/server/registries/mcpResult.ts';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP1sAAAAASUVORK5CYII=';
test('job completado devuelve imágenes MCP reales y metadata sin base64',()=>{
 const original={state:'done',result:{token:'review',items:[{name:'Button',preview:'data:image/png;base64,'+png,reasons:['Parcial']}]}};
 const result=registryToolResult(original);
 assert.equal(result.content.filter(c=>c.type==='image').length,1);
 const text=result.content.filter(c=>c.type==='text').map(c=>c.text).join('\n');
 assert.ok(!text.includes(png));assert.match(text,/review/);assert.match(text,/Parcial/);assert.ok(original.result.items[0].preview.includes(png));
});
test('previews grandes se consultan por índice sin inflar texto ni perder disponibilidad',()=>{
 const result=registryToolResult({token:'review',items:Array.from({length:6},(_,i)=>({name:String(i),preview:'data:image/png;base64,'+png}))});
 assert.equal(result.content.filter(c=>c.type==='image').length,4);
 assert.match(result.content[0].type==='text'?result.content[0].text:'',/previewAvailable/);
 const specific=registryToolResult({token:'review',items:[{name:'Fifth',previewIndex:5,preview:'data:image/png;base64,'+png}]});
 assert.equal(specific.content[0].type,'text');
 assert.equal(JSON.parse(specific.content[0].type==='text'?specific.content[0].text:'{}').items[0].previewIndex,5);
 assert.equal(specific.content.filter(c=>c.type==='text').length,1);
});
