import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { parseNodeInput, repairDocument, validateDocument } from '../../../src/core/model/schema.ts';
import { applyOps } from '../../../src/core/operations/ops.ts';
import { exportCode } from '../../../src/core/export/code.ts';

test('anotaciones dev se validan en capas; listo para dev solo en frames', () => {
  assert.equal(parseNodeInput({type:'text',devAnnotation:'Usar título semántico'}).devAnnotation, 'Usar título semántico');
  assert.equal(parseNodeInput({type:'frame',devReady:false}).devReady, false);
  assert.throws(()=>parseNodeInput({type:'rect',devReady:true}), /devReady/);
  assert.throws(()=>parseNodeInput({type:'frame',devAnnotation:'x'.repeat(2001)}), /2000/);
  assert.throws(()=>parseNodeInput({type:'frame',devAnnotation:'a\u0000'}), /control/);
});

test('batch guarda, duplica y quita metadatos; conflicto deja el documento intacto', () => {
  const doc=blankDocument('Dev'); doc.pages[0]!.children=[{id:'f',type:'frame',children:[{id:'t',type:'text',text:'Hola'}]}];
  const saved=applyOps(doc,[{op:'update',id:'f',props:{devReady:true,devAnnotation:'Entregar'},expectedDev:JSON.stringify([null,null])}]).doc;
  assert.equal(saved.pages[0]!.children[0]!.devAnnotation,'Entregar');
  assert.throws(()=>applyOps(saved,[{op:'update',id:'f',props:{devReady:false},expectedDev:JSON.stringify([null,null])}]), /cambiaron/);
  assert.equal(saved.pages[0]!.children[0]!.devReady,true);
  const copied=applyOps(saved,[{op:'duplicate',id:'f'}]).doc;
  assert.equal(copied.pages[0]!.children[1]!.devAnnotation,'Entregar');
  const cleared=applyOps(saved,[{op:'update',id:'f',props:{devAnnotation:null,devReady:null}}]).doc;
  assert.equal(cleared.pages[0]!.children[0]!.devReady,undefined);
  validateDocument(cleared);
});

test('anotaciones de instancias virtuales se rechazan y no salen en HTML ni React', () => {
  const doc=blankDocument('Dev'); doc.pages[0]!.children=[{id:'c',type:'frame',reusable:true,devAnnotation:'SECRETO DEV',children:[{id:'t',type:'text',text:'Hola'}]},{id:'i',type:'instance',ref:'c'}];
  assert.throws(()=>applyOps(doc,[{op:'update',id:'i/t',props:{devAnnotation:'x'}}]), /devAnnotation/);
  for(const format of ['html-css','react-tailwind'] as const) assert.ok(!exportCode(doc,{ids:['c']},format).code.includes('SECRETO DEV'));
});

test('repair elimina devReady de tipos no frame y conserva anotaciones de grupos',()=>{
  const doc=blankDocument('Dev');doc.pages[0]!.children=[{id:'g',type:'group',devAnnotation:'Grupo',children:[{id:'t',type:'text',text:'Hola',devReady:true}]}];
  repairDocument(doc);
  const repaired=doc;
  assert.equal(repaired.pages[0]!.children[0]!.devAnnotation,'Grupo');
  assert.equal(repaired.pages[0]!.children[0]!.children![0]!.devReady,undefined);
});
