import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isArtifactProcess, ownedArtifactGroups, parseDesktopProcesses } from '../../scripts/benchmark/desktopSession.ts';

const app='/tmp/Jav Design.app';
const executable=`${app}/Contents/MacOS/Jav Design`;
test('inventario usa ejecutable completo, no argumentos de la shell que menciona la app',()=>{
  const rows=parseDesktopProcesses(`  10 1 10 ${executable}\n11 10 11 ${executable}\n12 10 10 ${app}/Contents/Frameworks/Jav Design Helper.app/Contents/MacOS/Jav Design Helper\n99 1 99 /bin/zsh\n`);
  assert.equal(rows.length,4);
  assert.equal(rows[0].executable,executable);
  assert.deepEqual(rows.map(row=>isArtifactProcess(row,app)),[true,true,true,false]);
  assert.equal(isArtifactProcess({...rows[0],executable:'/tmp/Jav Design.app-copy/Contents/MacOS/Jav Design'},app),false);
});

test('limpieza conserva grupos propios reparentados y excluye otra instancia del mismo artefacto',()=>{
  const rows=parseDesktopProcesses(`10 1 10 ${executable}\n11 10 11 ${executable}\n12 10 10 ${app}/Contents/Frameworks/Helper\n13 11 13 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n90 1 90 ${executable}\n91 90 91 ${executable}`);
  const groups=ownedArtifactGroups(rows,10,app,new Set());
  assert.deepEqual([...groups].sort((a,b)=>a-b),[10,11,13]);
  const later=rows.filter(row=>row.pid!==10).map(row=>row.pid===11?{...row,parent:1}:row);
  const remaining=ownedArtifactGroups(later,10,app,groups);
  assert.deepEqual(later.filter(row=>remaining.has(row.group)).map(row=>row.pid),[11,12,13]);
  assert.deepEqual([...ownedArtifactGroups(rows,undefined,app,new Set())],[]);
});
