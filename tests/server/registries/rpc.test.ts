import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRegistriesRpc} from '../../../src/server/api/registriesRpc.ts';
import {createGuards} from '../../../src/server/api/guards.ts';
import {blankDocument} from '../../../src/core/library/starter.ts';
import type {RegistryService} from '../../../src/server/registries/service.ts';
import type {RegistrySettings} from '../../../src/server/registries/settings.ts';
import type {RegistryResolver} from '../../../src/server/registries/resolver.ts';

test('registry RPC verifica solo lectura/grupo/chat antes de red y credenciales solo editor',async()=>{
 let reads=0,saves=0;
 const service={list:async()=>[]} as unknown as RegistryService;
 const settings={getView:()=>[],save:async()=>{saves++;return[];}} as unknown as RegistrySettings;
 const resolver={catalog:async()=>{reads++;return{};}} as unknown as RegistryResolver;
 const guards=createGuards({get:async()=>blankDocument('test')},{readOnlyOf:a=>a==='Critic',groupDocOf:a=>a==='Team'?'doc':null});
 const rpc=createRegistriesRpc({service,settings,resolver,guards,isChatAgent:a=>a==='Chat'});
 try{
  for(const agent of ['Critic','Team','Chat'])await assert.rejects(rpc.http.registry({action:'catalog',agent,url:'https://example.com/registry.json'}));
  await assert.rejects(rpc.http.registry({action:'catalog',agent:'External',chat:true,url:'https://example.com/registry.json'}));
  await assert.rejects(rpc.http.registry({action:'settings',agent:'External',settings:{token:'never-sent'}}),/solo desde Ajustes/);
  assert.equal(reads,0);assert.equal(saves,0);
  assert.deepEqual(await rpc.http.listRegistries({agent:'Critic'}),{subscriptions:[],origins:[]});
  await rpc.editor({}, {action:'settings',settings:{name:'Public',url:'https://example.com/registry.json'}});assert.equal(saves,1);
 }finally{rpc.dispose();}
});
test('consulta interactiva cancela y espera la comprobación periódica antes de reservar recursos',async()=>{
 let aborted=false;
 const service={list:async()=>[{id:'sub',policy:'notify',installedHash:'a'.repeat(64)}],check:async(_owner:unknown,_id:unknown,signal:AbortSignal)=>new Promise((_resolve,reject)=>{signal.addEventListener('abort',()=>{aborted=true;reject(Error('cancelled'));},{once:true});}),forget:()=>{}} as unknown as RegistryService;
 const resolver={catalog:async()=>({name:'Interactivo',items:[]})} as unknown as RegistryResolver;
 const settings={getView:()=>[]} as unknown as RegistrySettings;
 const rpc=createRegistriesRpc({service,resolver,settings,guards:createGuards({get:async()=>blankDocument('test')}),isChatAgent:()=>false});
 try{await rpc.editor({}, {action:'poll'});const owner={};const started=await rpc.editor(owner,{action:'catalog',url:'https://example.com/registry.json'}) as {jobId:string};assert.equal(aborted,true);await new Promise(resolve=>setTimeout(resolve,0));const job=await rpc.editor(owner,{action:'job',jobId:started.jobId}) as {state:string};assert.equal(job.state,'done');}finally{rpc.dispose();}
});
