import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inferRegistrySamples } from '../../../src/server/registries/inference.ts';

test('infiere CVA literal, export y muestras acotadas sin evaluar código', () => {
  const info = inferRegistrySamples(`import {cva} from 'class-variance-authority';const styles=cva('x',{variants:{size:{sm:'p-2',lg:'p-4'},tone:{plain:'bg-white',red:'bg-red-500'}},defaultVariants:{size:'sm',tone:'plain'}});export function Button({children='Hola',label='Enviar',disabled=false}) {return <button>{label}{children}</button>}`);
  assert.deepEqual(info.exports,['Button']);
  assert.equal(info.samples.length,4);
  assert.deepEqual(info.axes.map(a=>a.id),['size','tone']);
  assert.equal(info.props.find(p=>p.id==='label')?.default,'Enviar');
  assert.equal(info.children,true);
});
test('código dinámico no se interpreta como objeto de variantes fiable', () => {
  const info = inferRegistrySamples(`const styles=cva('',getOptions());export default function Demo(){return <p>Hola</p>}`);
  assert.equal(info.axes.length,0);
  assert.deepEqual(info.exports,['default']);
  assert.ok(info.warnings.length);
});
test('fuente hostil y producto cartesiano tienen límites',()=>{
 assert.throws(()=>inferRegistrySamples('x'.repeat(300000)));
 const info=inferRegistrySamples(`const x=cva('',{variants:{a:{a:'',b:'',c:'',d:'',e:'',f:'',g:'',h:'',i:''},b:{a:'',b:'',c:'',d:'',e:'',f:'',g:'',h:'',i:''}}});export function Demo(){return <div/>}`);
 assert.equal(info.axes.length,0);
 assert.equal(info.samples.length,1);
 assert.ok(info.warnings.length);
});
