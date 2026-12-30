import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { JOURNAL_BYTES, type JournalMessage } from "../../../src/core/agents/activityJournal.ts";
import type { PresenceEntry } from "../../../src/core/editorProtocol.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";

function fixture() {
  const doc = blankDocument("Documento");
  const source = Object.assign(new EventEmitter(), {
    active: "a", doc, activity: [] as { nodeIds: string[] }[],
    async get() { return this.doc; }, async list() { return []; }, activePage: () => doc.pages[0].id,
    saveStatus: () => "saved", headRevision: () => "r-1",
  });
  return { source, hub: new EditorHub(source as unknown as DocStore) };
}
function socket() {
  const sent: string[] = [];
  let terminated = false;
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0,
    terminate() { terminated = true; }, send(data: string) { sent.push(data); } } as unknown as WebSocket;
  return { ws, sent, terminated: () => terminated,
    sync() {
      const raw = sent.findLast(m => JSON.parse(m).type === "timeline:sync");
      assert.ok(raw && Buffer.byteLength(raw) <= JOURNAL_BYTES);
      return JSON.parse(raw) as Extract<JournalMessage, { type: "timeline:sync" }>;
    } };
}
function scan(id: string, phase: "start" | "done", docId = "a"): PresenceEntry {
  return { agent: "QA", docId, action: "Capturando", nodeIds: ["f"], frameId: "f", frameIds: ["f"],
    scan: { id, method: "screenshot", phase }, detail: "CONTENIDO PRIVADO", expiresAt: Date.now() + 125000 };
}

test("reconectar repone solo lecturas en curso, nunca argumentos, destinos de otro documento ni eventos repetidos", async () => {
  const { source, hub } = fixture();
  const legacy = socket(), first = socket();
  hub.add(legacy.ws); hub.add(first.ws);
  hub.subscribe(first.ws, 1, 1, 1);
  await hub.sendDoc();
  const session = first.sync().session;
  hub.remove(first.ws);
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  hub.publishScan(scan(a, "start"));
  hub.publishScan(scan(b, "start"));
  hub.publishScan(scan(b, "done"), scan(b,"done"));
  hub.publishScan(scan(b, "done"));
  hub.publishScan(scan(crypto.randomUUID(), "start", "other"));
  const second = socket();
  hub.add(second.ws); await hub.sendDoc(second.ws); hub.subscribe(second.ws, 1, 1, 1);
  const synced = second.sync();
  assert.equal(synced.session, session);
  assert.deepEqual(synced.events.map(e => e.seq), [1, 2, 3]);
  assert.deepEqual(synced.active.map(e => e.scan?.id), [a]);
  assert.doesNotMatch(JSON.stringify(synced), /CONTENIDO PRIVADO|other/);
  assert.ok(legacy.sent.every(m => !m.includes("timeline:")));
  source.active = "other"; source.emit("active", "other");
  await hub.sendDoc();
  hub.publishScan(scan(a,"done"));
  const next = second.sync();
  assert.notEqual(next.session, session);
  assert.deepEqual(next.events, []);
  assert.deepEqual(next.active, []);
});

test("límite circular, descarte de datos de herramienta y corte de cliente lento", async () => {
  const { hub } = fixture();
  for (let i = 0; i < 230; i++) {
    hub.publishPresence({ agent: "QA", action: "privado", detail: "privado", docId: "a",
      nodeIds: Array.from({length:40},(_, j)=>"f".repeat(120) + j) });
  }
  const modern = socket();
  hub.add(modern.ws); hub.subscribe(modern.ws,1,1,1); await hub.sendDoc(modern.ws);
  const history = modern.sync();
  assert.equal(history.omitted, 30);
  assert.equal(history.events.length, 200);
  assert.equal(history.events[0].seq, 31);
  assert.equal(history.events.at(-1)?.seq, 230);
  assert.doesNotMatch(JSON.stringify(history), /privado/);
  Reflect.set(modern.ws,"bufferedAmount",33 * 1024 * 1024);
  hub.publishScan(scan(crypto.randomUUID(),"start"));
  assert.ok(modern.terminated());
});

test("el comprobante pertenece a una revisión publicada, sin recuperación ni sustitución por el siguiente delta", async () => {
  const { source, hub } = fixture();
  const modern = socket();
  hub.add(modern.ws); hub.subscribe(modern.ws,1,1,1); await hub.sendDoc();
  const session = modern.sync().session;
  const commit = (id:string, traced:boolean) => {
    const prev = source.doc, next = structuredClone(prev);
    next.pages[0].children.push({ id, type:"frame" });
    if (traced) hub.traceProposal(next, value => ({...value, phase:"commit",clock:"server",elapsedMs:4,
      ref:crypto.randomUUID(),threadId:"t",turnId:crypto.randomUUID(),participantId:"t",toolCallId:"a".repeat(64)}));
    source.activity.push({nodeIds:[id]});
    source.doc = next;
    source.emit("change","a",next);
    source.emit("committed",{prev,next,docId:"a",via:"commit"});
  };
  commit("f",true); await hub.sendDoc();
  const message = JSON.parse(modern.sent.at(-1)!);
  assert.equal(message.receipt.proof.revision,message.revision);
  assert.equal(message.receipt.proof.documentKey,session);
  assert.deepEqual(message.receipt.inserted,["f"]);
  await hub.resync(modern.ws);
  commit("second",true); commit("third",false); await hub.sendDoc();
  assert.equal(modern.sent.filter(m=>JSON.parse(m).receipt).length,1);
});

test("dos MCP homónimos mantienen la identidad entre lectura y commit real", async () => {
  const { source, hub } = fixture();
  for (const sessionId of [crypto.randomUUID(), crypto.randomUUID()]) {
    const callId = crypto.randomUUID();
    hub.publishScan({...scan(callId,"start"), sessionId});
    hub.publishScan({...scan(callId,"done"), sessionId});
    const prev = source.doc, next = structuredClone(prev);
    hub.traceProposal(next, undefined, sessionId);
    source.doc = next;
    source.emit("change","a",next);
    source.emit("committed",{prev,next,docId:"a",agent:"QA",via:"commit"});
  }
  const client = socket();
  hub.add(client.ws); hub.subscribe(client.ws,1,1,1);
  await hub.sendDoc(client.ws);
  const events = client.sync().events;
  assert.equal(events.length,6);
  assert.equal(events[0].participant, events[2].participant);
  assert.equal(events[3].participant, events[5].participant);
  assert.notEqual(events[0].participant, events[3].participant);
});

test("confirmar Deshacer espera a que esta ventana reciba el cambio aunque lleguen más ediciones, y si no llega lo dice", async () => {
  const { source, hub } = fixture();
  const one = socket();
  hub.add(one.ws); await hub.sendDoc(one.ws); hub.subscribe(one.ws, 1, 1, 1);
  // Siete ediciones más mientras se publica: cada uno aplaza el envío.
  let bumps = 7;
  source.get = async function () { if (bumps-- > 0) source.emit("change", "a", source.doc); return this.doc; };
  source.emit("change", "a", source.doc);
  const before = one.sent.length;
  assert.equal(await hub.publishTo(one.ws, "a"), true);
  assert.ok(one.sent.slice(before).some((m) => /^doc(:delta)?$/.test(JSON.parse(m).type)));
  source.get = async function () { source.emit("change", "a", source.doc); return this.doc; };
  source.emit("change", "a", source.doc);
  assert.equal(await hub.publishTo(one.ws, "a", 40), false);
  source.get = async function () { return this.doc; };
});

test("confirmar Deshacer no espera más del plazo ni da por visto otro documento", async () => {
  const { source, hub } = fixture();
  const one = socket();
  hub.add(one.ws); await hub.sendDoc(one.ws); hub.subscribe(one.ws, 1, 1, 1);
  source.emit("change", "a", source.doc);
  let release!: () => void;
  const held = new Promise<void>((done) => { release = done; });
  source.get = async function () { await held; return this.doc; };
  assert.equal(await hub.publishTo(one.ws, "a", 30), false);
  source.emit("change", "a", source.doc);
  const waiting = hub.publishTo(one.ws, "a", 500);
  source.active = "b"; source.emit("active", "b");
  release();
  assert.equal(await waiting, false);
});
