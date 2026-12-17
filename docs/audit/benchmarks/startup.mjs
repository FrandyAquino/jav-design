import {startSession} from './scripts/benchmark/harness.ts'
import {blankDocument} from './src/core/library/starter.ts'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {resolve} from 'node:path'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const s=await startSession({docs:{startup:blankDocument('Inicio')}})
assert.notEqual(s.port,4573)
const observations=[]
async function once(kind,i){
const cli=new Client({name:'audit',version:'1.0'})
const args=kind==='src'?['--import',import.meta.resolve('tsx'),resolve('src/server/mcp.ts')]:[resolve('native/build/desktop/server/mcp.mjs')]
const start=performance.now()
try{
await cli.connect(new StdioClientTransport({command:process.execPath,args,env:{JAV_PORT:String(s.port),JAV_ALLOWED_TOOLS:'jav_get_state',JAV_AGENT_NAME:'Prueba'+i,JAV_EXPORT_SANDBOX:'1',JAV_MCP_AUTOSTART:'0'}}))
const init=performance.now()-start
const tools=await cli.listTools()
assert.deepEqual(tools.tools.map(x=>x.name),['jav_get_state'])
const list=performance.now()-start
const response=await cli.callTool({name:'jav_get_state',arguments:{detail:'concise'}})
assert.ok(!response.isError)
return {i,init,list,first:performance.now()-start}
}finally{await cli.close()}
}
try{
for(let j=0;j<4;j++)for(const n of [1,5])for(const kind of (j%2?['bundle','src']:['src','bundle'])){
const values=await Promise.all(Array.from({length:n},(_,i)=>once(kind,i)))
observations.push({j,n,kind,values})
writeFileSync('out/startup.json',JSON.stringify(observations,null,2))
}
}finally{await s.close()}
