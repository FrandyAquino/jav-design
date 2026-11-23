import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nativeOwnedProcesses, type NativeProcessRow } from '../../scripts/sprint15/nativeProcesses.ts';
const row=(pid:number,parent:number,command='/app/Jav Design',started='first'):NativeProcessRow=>({pid,parent,command,started});
test('limpieza nativa conserva otra instancia del mismo ejecutable y sus descendientes',()=>{
 const own=row(10,1),other=row(20,1);const rows=[own,other,row(11,10,'/app/Helper'),row(21,20,'/app/Helper'),row(12,11,'/app/Renderer')];
 assert.deepEqual(nativeOwnedProcesses(rows,new Map([[10,own]]),'/tmp/unique-test').map(r=>r.pid),[10,11,12]);
});
test('reconoce hijos propios reparentados y rechaza PID reutilizado aunque el comando coincida',()=>{
 const known=new Map([[10,row(10,1)],[11,row(11,10,'/app/Helper')]]);
 const rows=[row(10,1,'/app/Jav Design','new-start'),row(11,1,'/app/Helper'),row(30,1,'Chrome --user-data-dir=/tmp/unique-test/chrome'),row(40,1,'Chrome --user-data-dir=/tmp/unique-test-other/chrome')];
 assert.deepEqual(nativeOwnedProcesses(rows,known,'/tmp/unique-test').map(r=>r.pid),[11,30]);
});
