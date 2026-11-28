import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDeliveryLedger } from '../../../../src/editor/features/agent/deliveryLedger.ts';

test('recibos sobreviven al compositor y solo confirman el ref y destino correctos', () => {
  const released:string[]=[], recovered:string[]=[];
  const ledger=createDeliveryLedger<string>({release:e=>released.push(e.ref),recover:e=>{recovered.push(e.payload);return true;}});
  ledger.track({ref:'a',tray:'one',threadId:'one',payload:'primero'});
  ledger.track({ref:'b',tray:'two',threadId:'two',payload:'segundo'});
  ledger.accept('a','wrong');
  assert.equal(ledger.getSnapshot().length,2);
  ledger.reject('a','Rechazado');
  assert.deepEqual(recovered,['primero']);
  ledger.accept('b','two');
  ledger.reject('b','Error tardío');
  assert.deepEqual(released,['b']);
  assert.deepEqual(ledger.getSnapshot(),[]);
});

test('timeout y desconexión conservan borrador como desconocido, sin aceptación ni replay', () => {
  let released=0,recovered=0;
  const ledger=createDeliveryLedger<string>({release:()=>released++,recover:()=>{recovered++;return true;}});
  ledger.track({ref:'a',tray:'new',payload:'mensaje'});
  ledger.expire('a');
  assert.equal(ledger.getSnapshot()[0]?.status,'unknown');
  ledger.connectionLost();
  assert.equal(released,0);assert.equal(recovered,0);
  ledger.accept('a','created');
  assert.equal(released,1);assert.equal(ledger.getSnapshot().length,0);
});

test('rechazo conserva el mensaje si el borrador actual no admite recuperarlo', () => {
  let available=false,recovered=0;
  const ledger=createDeliveryLedger<string>({release:()=>{},recover:()=>{if(!available)return false;recovered++;return true;}});
  ledger.track({ref:'a',tray:'a',payload:'original'});
  ledger.reject('a','No aceptado');
  assert.equal(ledger.getSnapshot()[0]?.status,'rejected');
  assert.equal(ledger.recover('a'),false);
  available=true;assert.equal(ledger.recover('a'),true);assert.equal(recovered,1);
  assert.equal(ledger.recover('a'),false);
});
