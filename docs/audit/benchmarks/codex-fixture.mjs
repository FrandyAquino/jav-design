// Ejecutar en la raíz de una copia desechable del commit indicado.
import {readFileSync,writeFileSync} from 'node:fs';
import {pagesFixture} from './scripts/benchmark/pagesFixture.ts';
let src=readFileSync('scripts/benchmark-prompt-send.ts','utf8');
if(!src.includes('Proveedor prohibido')||!src.includes("qa-send-fixture")) throw Error('Revisar arnés');
src=src.replaceAll('codex','UNUSED').replaceAll('claude','codex').replaceAll('UNUSED','claude')
.replace(/for\(const x of \[.*?\]\)process.stdout/,"for(const x of [{type:'thread.started',thread_id:'qa-send-fixture'},{type:'turn.started'},{type:'item.completed',item:{id:'m0',type:'agent_message',text:'Sólo prueba sintética.'}},{type:'turn.completed',usage:{input_tokens:0,output_tokens:0}}])process.stdout")
.replace("fakeInvocations: invocations.length","inputChars: invocations[0]?.bytes, fakeInvocations: invocations.length");
if(!src.includes('findBinary("codex"), join(privateDir, "codex")')||!src.includes("thread.started")) throw Error('Falta stub');
writeFileSync('scripts/audit-send.ts',src,{flag:'wx'});
const {doc,nodes}=pagesFixture();
console.log(nodes,doc.pages[0].children.length);
writeFileSync('audit.jav',JSON.stringify(doc),{flag:'wx'});
