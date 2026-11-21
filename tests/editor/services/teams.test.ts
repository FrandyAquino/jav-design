import { useEditor } from '../../../src/editor/state/store.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect,requestTeam } from '../../../src/editor/services/net.ts';
import { useTeams } from '../../../src/editor/state/teams.ts';
class Socket {
  static OPEN=1;static last:Socket;
  readyState=1;sent:Record<string,unknown>[]=[];
  onopen:(()=>void)|null=null;onclose:(()=>void)|null=null;onmessage:((e:{data:string})=>void)|null=null;
  constructor(){Socket.last=this;}
  send(data:string){this.sent.push(JSON.parse(data));}close(){}
  receive(data:unknown){this.onmessage?.({data:JSON.stringify(data)});}
}
test('team request rejects errors and connection loss, restores only status without replay',async()=>{
  const globals=globalThis as Record<string,unknown>;
  const saved={WebSocket:globals.WebSocket,location:globals.location};
  globals.WebSocket=Socket;globals.location={protocol:'http:',host:'localhost'};
  let dispose=connect();
  try {
    const socket=Socket.last;socket.onopen?.();
    const status=socket.sent.find(m=>m.type==='team:request');assert.equal(status?.action,'status');
    socket.receive({type:'team:result',ref:status?.ref,ok:true,result:{teams:[]}});
    const correction=requestTeam({action:'correct',teamId:'team',objective:'Keep this',expectedGeneration:3});
    const req=socket.sent.at(-1)!;assert.equal(req.expectedGeneration,3);
    socket.receive({type:'team:result',ref:req.ref,ok:false,error:'Conflicto de generación'});
    await assert.rejects(correction,/Conflicto/);
    const unknown=requestTeam({action:'launch',spec:{objective:'Shared task'}});
    useEditor.setState({presence:{external:{agent:'External',action:'Mirando',docId:'doc',pageId:'page',frameId:'frame',nodeIds:[],expiresAt:Date.now()+15000,at:Date.now()}}});
    socket.onclose?.();assert.deepEqual(useEditor.getState().presence,{});await assert.rejects(unknown,/resultado es desconocido/);
    assert.deepEqual(useTeams.getState().presence,[]);
    dispose();dispose=connect();Socket.last.onopen?.();
    const requests=Socket.last.sent.filter(m=>m.type==='team:request');assert.deepEqual(requests.map(m=>m.action),['status']);
    Socket.last.receive({type:'team:result',ref:requests[0].ref,ok:true,result:{teams:[]}});
  } finally {dispose();Object.assign(globals,saved);}
});
