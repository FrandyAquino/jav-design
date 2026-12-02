import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { JavDocument } from "../../../src/core/model/types.ts";
import {
  connect,
  confirmGroupRecovery,
  onAgentQueued,
  onAgentReverted,
  parseSkillsMessage,
  pickVariant,
  queueAction,
  requestSkills,
  revertCheckpoint,
  sendToAgent,
} from "../../../src/editor/services/net.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { sendDiagnostics } from '../../../src/editor/services/sendDiagnostics.ts';

/** WebSocket falso: guarda lo enviado y deja inyectar mensajes del servidor. */
class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = FakeSocket.OPEN;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const g = globalThis as Record<string, unknown>;
const saved = { WebSocket: g.WebSocket, location: g.location };
let dispose: () => void;
const doc = { version: 2, name: "P", variables: {}, pages: [{ id: "p1", name: "Página 1", children: [] }] } as unknown as JavDocument;
const ws = () => FakeSocket.last!;

beforeEach(() => {
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:5173" };
  dispose = connect();
  ws().onopen?.();
  ws().receive({ type: "doc", id: "d1", page: "p1", doc, documents: [] });
  ws().sent.length = 0;
  useEditor.setState({ skills: null });
});

afterEach(() => {
  dispose();
  Object.assign(g, saved);
});

const base = { threadId: "t1", provider: "claude" as const, settings: {} as never, prompt: "hola", role: "designer" as const, review: 0, withSelection: true };

test('diagnóstico WS: ACK real por ref, rechazo tardío no revoca aceptación', () => {
  const first = sendToAgent(base), second = sendToAgent(base);
  ws().receive({ type: 'agent:queued', ref: second, threadId: 't1', queueId: 'q1' });
  ws().receive({ type: 'agent:started', ref: first, threadId: 't1' });
  ws().receive({ type: 'agent:error', ref: first, message: 'SECRETO' });
  assert.equal(sendDiagnostics.snapshot().find(x => x.ref === first)!.status, 'accepted');
  assert.equal(sendDiagnostics.snapshot().find(x => x.ref === second)!.status, 'queued');
  assert.doesNotMatch(JSON.stringify(sendDiagnostics.snapshot()), /SECRETO|hola/);
});

test("recuperación se confirma por referencia y no se reenvía al reconectar", async () => {
  const resumed = confirmGroupRecovery("gabc", "resume");
  const sent = ws().sent.at(-1)!;
  assert.equal(sent.type, "agent:recoverGroup");
  ws().receive({ type: "agent:group-recovery-result", ref: "otro", ok: true });
  ws().receive({ type: "agent:group-recovery-result", ref: sent.ref, ok: false, error: "Resultado desconocido" });
  await assert.rejects(resumed, /Resultado desconocido/);
  const cancelled = confirmGroupRecovery("gabc", "cancel");
  ws().receive({ type: "agent:group-recovery-result", ref: ws().sent.at(-1)!.ref, ok: true });
  await cancelled;
  const lost = confirmGroupRecovery("gabc", "resume");
  ws().onclose?.();
  await assert.rejects(lost, /No se repetirá automáticamente/);
  dispose();
  dispose = connect();
  ws().onopen?.();
  assert.equal(ws().sent.some(message => message.type === "agent:recoverGroup"), false);
});

test("sendToAgent lleva skill y delivery; sin ellos el mensaje no gana claves", () => {
  sendToAgent({ ...base, skill: "estados", delivery: "interrupt" });
  const msg = ws().sent.at(-1)!;
  assert.equal(msg.type, "agent:send");
  assert.equal(msg.skill, "estados");
  assert.equal(msg.delivery, "interrupt");
  sendToAgent(base);
  const plain = ws().sent.at(-1)!;
  assert.equal("skill" in plain, false);
  assert.equal("delivery" in plain, false);
});

test("sendToAgent manda adjuntos de selección con su origen", () => {
  const a = { id: "0123456789abcdef0123456789abcdef", name: "seleccion-login.png", type: "png" as const, width: 10, height: 10, bytes: 100, source: "selection" as const };
  sendToAgent({ ...base, attachments: [a] });
  assert.deepEqual(ws().sent.at(-1)!.attachments, [{ id: a.id, name: a.name, source: "selection" }]);
});

test("agent:queued llega a quien escucha con ref, hilo e id de cola", () => {
  const seen: string[] = [];
  const off = onAgentQueued((ref, threadId, queueId) => seen.push(`${ref}:${threadId}:${queueId}`));
  ws().receive({ type: "agent:queued", ref: "r1", threadId: "t1", queueId: "q1" });
  ws().receive({ type: "agent:queued", ref: "r2", threadId: 3, queueId: "q2" });
  off();
  ws().receive({ type: "agent:queued", ref: "r3", threadId: "t1", queueId: "q3" });
  assert.deepEqual(seen, ["r1:t1:q1"]);
});

test("queueAction: remove y now llevan queueId; resume no", () => {
  queueAction("t1", "remove", "q1");
  queueAction("t1", "now", "q2");
  queueAction("t1", "resume");
  assert.deepEqual(ws().sent, [
    { type: "agent:queue", threadId: "t1", action: "remove", queueId: "q1" },
    { type: "agent:queue", threadId: "t1", action: "now", queueId: "q2" },
    { type: "agent:queue", threadId: "t1", action: "resume" },
  ]);
});

test("requestSkills pide la lista y agent:skills la guarda limpia en el store", () => {
  assert.equal(requestSkills(), true);
  assert.deepEqual(ws().sent.at(-1), { type: "agent:skills" });
  ws().receive({
    type: "agent:skills",
    dir: "/Users/x/.jav-design/skills",
    skills: [
      { name: "estados", description: "Vacío, carga…", source: "jav", body: "no debería quedarse" },
      { name: "mia", source: "user" },
      { name: "rara", description: "x", source: "otra" },
      null,
    ],
    errors: [{ name: "grande", message: "demasiado grande (máx. 32 KB)" }, { name: 1 }],
  });
  assert.deepEqual(useEditor.getState().skills, {
    dir: "/Users/x/.jav-design/skills",
    list: [
      { name: "estados", description: "Vacío, carga…", source: "jav" },
      { name: "mia", description: "", source: "user" },
    ],
    errors: [{ name: "grande", message: "demasiado grande (máx. 32 KB)" }],
  });
});

test("requestSkills sin conexión devuelve false y conserva la última lista", () => {
  const last = { list: [{ name: "estados", description: "", source: "jav" as const }], dir: "/d", errors: [] };
  useEditor.setState({ skills: last });
  ws().readyState = 3;
  assert.equal(requestSkills(), false);
  assert.equal(ws().sent.length, 0);
  assert.equal(useEditor.getState().skills, last);
});

test("parseSkillsMessage tolera un mensaje sin campos", () => {
  assert.deepEqual(parseSkillsMessage({}), { list: [], dir: "", errors: [] });
});

test("revertCheckpoint resuelve con su agent:reverted y avisa a los oyentes", async () => {
  const heard: string[] = [];
  const off = onAgentReverted((ref, r) => heard.push(`${ref}:${r.checkpointId}`));
  const p = revertCheckpoint("t1", "c1");
  const msg = ws().sent.at(-1)!;
  assert.equal(msg.type, "agent:revert");
  assert.equal(msg.threadId, "t1");
  assert.equal(msg.checkpointId, "c1");
  ws().receive({ type: "agent:reverted", ref: "otro", threadId: "t1", checkpointId: "c9", reverted: 1, conflicts: [] });
  ws().receive({
    type: "agent:reverted",
    ref: msg.ref,
    threadId: "t1",
    checkpointId: "c1",
    reverted: 12,
    conflicts: [{ id: "a", name: "Botón", reason: "la cambiaste después" }, { id: "b" }, { name: "sin id" }],
  });
  assert.deepEqual(await p, {
    threadId: "t1",
    checkpointId: "c1",
    reverted: 12,
    conflicts: [{ id: "a", name: "Botón", reason: "la cambiaste después" }, { id: "b", name: "b", reason: "" }],
  });
  off();
  assert.deepEqual(heard, ["otro:c9", `${msg.ref}:c1`]);
});

test("revertCheckpoint rechaza con el mensaje de su agent:error", async () => {
  const p = revertCheckpoint("t1", "c1");
  const ref = ws().sent.at(-1)!.ref;
  ws().receive({ type: "agent:error", ref, message: "Detén a Nova para deshacer su trabajo" });
  await assert.rejects(p, { message: "Detén a Nova para deshacer su trabajo" });
});

test("revertCheckpoint sin conexión rechaza sin mandar nada", async () => {
  ws().readyState = 3;
  await assert.rejects(revertCheckpoint("t1", "c1"), /Sin conexión/);
  assert.equal(ws().sent.length, 0);
});

test("perder la conexión rechaza las peticiones de variantes y de deshacer pendientes", async () => {
  const pick = pickVariant("g1", "z1", "archive");
  const revert = revertCheckpoint("t1", "c1");
  ws().onclose?.();
  await assert.rejects(pick, /Se perdió la conexión/);
  await assert.rejects(revert, /Se perdió la conexión/);
});

test("cerrar la conexión (dispose) también rechaza lo pendiente", async () => {
  const pick = pickVariant("g1", "z1", "archive");
  dispose();
  await assert.rejects(pick, /Se perdió la conexión/);
  // afterEach vuelve a llamar a dispose: no debe fallar.
  dispose = connect();
  ws().onopen?.();
});
