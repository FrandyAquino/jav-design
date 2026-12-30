import { EDITOR_CONTEXT } from "../../../src/server/collaboration/context.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { GROUP_NOT_FOUND, type LaunchOrigin, type LaunchResult, type PickResult } from "../../../src/server/agents/launcher.ts";
import type { CheckpointRecorder, RevertOutcome } from "../../../src/server/agents/checkpoints.ts";
import type { AgentRunner, SendInput, SubmitResult } from "../../../src/server/agents/runner.ts";
import type { SkillStore } from "../../../src/server/agents/skills.ts";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

// Mensajes WS de agentes (spec 021 · D12): `agent:launch`, `agent:stopGroup` y `agent:send` sin `...msg`;
// y de variantes (spec 019 · V8): `agent:judge` y `agent:pickVariant` campo a campo.

function make(launch: (raw: unknown, origin: LaunchOrigin) => Promise<LaunchResult>, submit?: (input: SendInput) => SubmitResult, queue?: () => Promise<unknown>) {
  const sent: Record<string, unknown>[] = [];
  const sends: SendInput[] = [];
  const launches: { raw: unknown; origin: LaunchOrigin; extra: number }[] = [];
  const stops: unknown[][] = [];
  const judges: unknown[][] = [];
  const picks: unknown[][] = [];
  const queues: unknown[][] = [];
  const reverts: unknown[][] = [];
  const recoveries: unknown[][] = [];
  const ws = { send: (s: string) => sent.push(JSON.parse(s) as Record<string, unknown>) } as unknown as WebSocket;
  const agents = {
    async submit(input: SendInput): Promise<SubmitResult> {
      sends.push(input);
      return submit ? submit(input) : { thread: { id: "t1" } as SubmitResult["thread"] };
    },
    async queueAction(...args: unknown[]) {
      queues.push(args);
      if (queue) return queue();
      return { id: args[0] };
    },
  } as unknown as AgentRunner;
  const skills: Pick<SkillStore, "list"> = {
    async list() {
      // Lo que devolvería un store con campos de más: el mensaje no debe reenviarlos.
      const extra = { body: "CUERPO SECRETO", path: "/etc/passwd" };
      return {
        skills: [
          { name: "estados", description: "Vacío, carga, error", source: "jav", ...extra },
          { name: "mia", description: "Mía", source: "user", ...extra },
        ],
        dir: "/home/x/.jav-design/skills",
        errors: [{ name: "rota", message: "demasiado grande (máx. 32 KB)", path: "/home/x/.jav-design/skills/rota.md" }],
      } as unknown as Awaited<ReturnType<SkillStore["list"]>>;
    },
  };
  const checkpoints: Pick<CheckpointRecorder, "revert" | "changes"> = {
    changes(threadId, checkpointId, docId) {
      if (docId !== "d1") throw new Error("Ese encargo es de otro documento");
      return { total: 1, entries: [{ kind: "node", id: "n1", name: "Hero", change: "changed", fields: ["fill"], valor: "SECRETO" } as never] };
    },
    async revert(threadId, checkpointId): Promise<RevertOutcome> {
      reverts.push([threadId, checkpointId]);
      if (checkpointId === "cbusy") throw new Error("Detén a Nova para deshacer su trabajo");
      return {
        threadId,
        checkpointId,
        docId: "d1",
        reverted: 3,
        revertedNodes: 2,
        conflicts: [{ kind: "node", id: "n1", name: "Hero", reason: "La cambiaste después", code: "changed" } as RevertOutcome["conflicts"][number]],
        info: { id: checkpointId, itemId: 4, docId: "d1", docName: "Doc", changed: 3, state: "reverted" },
      };
    },
  };
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc: {} as Rpc,
    store: {} as DocStore,
    agents,
    skills,
    checkpoints,
    launcher: {
      async recover(...args) {
        recoveries.push(args);
        if (args[0] === "gunknown") throw new Error("Resultado desconocido; no se reenvía");
      },
      launch(raw, origin, ...rest) {
        launches.push({ raw, origin, extra: rest.length });
        return launch(raw, origin);
      },
      stopGroup(...args) {
        stops.push(args);
        if (args[0] === "gempty") throw new Error(GROUP_NOT_FOUND);
        if (args[0] === "gboom") throw new Error("otra cosa");
        return [];
      },
      async judge(...args) {
        judges.push(args);
        if (args[0] === "gbusy") throw new Error("El Crítico ya está puntuando");
        return { threadId: "tjudge" };
      },
      async pick(...args): Promise<PickResult> {
        picks.push(args);
        if (args[0] === "gmcp") throw new Error(GROUP_NOT_FOUND);
        return { threadId: "t2", zoneId: args[1], action: args[2], archived: 2, deleted: 0 };
      },
    },
  });
  return { handle: (msg: unknown) => handle(ws, msg as EditorMessage), sent, sends, launches, stops, judges, picks, queues, reverts, recoveries };
}

const ok = async (): Promise<LaunchResult> => ({
  groupId: "gabc",
  origin: "editor",
  docId: "d1",
  agents: [
    { threadId: "t1", name: "Nova", provider: "claude", model: "m", color: 0, zoneId: "z1", zoneName: "Nova · Cabecera" },
    { threadId: "t2", name: "Lía", provider: "claude", model: "m", color: 1, zoneId: "z2", zoneName: "Lía · Precios" },
  ],
});

test("agent:launch lanza como editor y responde agent:launched solo con ref, groupId y threadIds", async () => {
  const h = make(ok);
  const spec = { mode: "split", task: "Landing", agents: [] };
  await h.handle({ type: "agent:launch", ref: "r1", spec });
  assert.deepEqual(h.launches, [{ raw: spec, origin: "editor", extra: 0 }]);
  assert.deepEqual(h.sent, [{ type: "agent:launched", ref: "r1", groupId: "gabc", threadIds: ["t1", "t2"] }]);
});

test("agent:launch con error responde agent:error con su ref y mantiene el aviso", async () => {
  const h = make(async () => {
    throw new Error("Ya hay 4 agentes trabajando en paralelo; puedes lanzar 2 más o detener alguno.");
  });
  await assert.rejects(h.handle({ type: "agent:launch", ref: "x".repeat(100), spec: {} }), /Ya hay 4 agentes/);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0]!.type, "agent:error");
  assert.equal(h.sent[0]!.ref, "x".repeat(64));
  assert.match(String(h.sent[0]!.message), /puedes lanzar 2 más/);
});

test("agent:stopGroup detiene el grupo sin restringir el origen (la persona puede parar los del MCP)", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:stopGroup", groupId: "gabc" });
  await h.handle({ type: "agent:stopGroup", groupId: 42 });
  assert.deepEqual(h.stops, [["gabc"], ["42"]]);
});

test("agent:recoverGroup confirma la acción por ref, valida entradas y no reintenta un rechazo", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:recoverGroup", ref: "r1", groupId: "gabc", action: "resume", origin: "mcp" });
  assert.deepEqual(h.recoveries, [["gabc", "resume", "editor"]]);
  assert.deepEqual(h.sent.at(-1), { type: "agent:group-recovery-result", ref: "r1", ok: true });
  await h.handle({ type: "agent:recoverGroup", ref: "r2", groupId: "gabc", action: "retry" });
  assert.equal(h.recoveries.length, 1);
  assert.equal(h.sent.at(-1)?.ok, false);
  await h.handle({ type: "agent:recoverGroup", ref: "r3", groupId: "gunknown", action: "resume" });
  assert.equal(h.recoveries.length, 2);
  assert.deepEqual(h.sent.at(-1), { type: "agent:group-recovery-result", ref: "r3", ok: false, error: "Resultado desconocido; no se reenvía" });
});

test("agent:stopGroup de un grupo sin hilos no es un error (sin toast); otros errores sí se propagan", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:stopGroup", groupId: "gempty" });
  await assert.rejects(h.handle({ type: "agent:stopGroup", groupId: "gboom" }), /otra cosa/);
  assert.deepEqual(h.sent, []);
});

test("agent:send construye SendInput campo a campo: group, agentName y claves extra no llegan al runner", async () => {
  const h = make(ok);
  await h.handle({
    type: "agent:send",
    ref: "r2",
    provider: "claude",
    prompt: "Hola",
    review: 1,
    withSelection: false,
    agentNames: ["Nova"],
    group: { id: "gx", zoneId: "z9" },
    agentName: "Nova",
    chat: true,
  });
  assert.deepEqual(h.sends, [{ provider: "claude", prompt: "Hola", review: 1, withSelection: false, agentNames: ["Nova"] }]);
  assert.deepEqual(h.sent, [{ type: "agent:started", ref: "r2", threadId: "t1" }]);
});

test("agent:judge pide al Crítico como editor y responde agent:judging solo con ref y threadId", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:judge", ref: "r3", groupId: "gabc", origin: "mcp", threadId: "tx" });
  assert.deepEqual(h.judges, [["gabc", "editor"]]);
  assert.deepEqual(h.sent, [{ type: "agent:judging", ref: "r3", threadId: "tjudge" }]);
});

test("agent:judge con groupId inválido o error del lanzador responde agent:error y mantiene el aviso", async () => {
  const h = make(ok);
  await assert.rejects(h.handle({ type: "agent:judge", ref: "r4", groupId: "../x" }), new RegExp(GROUP_NOT_FOUND));
  await assert.rejects(h.handle({ type: "agent:judge", ref: "r5", groupId: { id: "gabc" } }), new RegExp(GROUP_NOT_FOUND));
  assert.deepEqual(h.judges, []);
  await assert.rejects(h.handle({ type: "agent:judge", ref: "r6", groupId: "gbusy" }), /ya está puntuando/);
  assert.deepEqual(h.sent, [
    { type: "agent:error", ref: "r4", message: GROUP_NOT_FOUND },
    { type: "agent:error", ref: "r5", message: GROUP_NOT_FOUND },
    { type: "agent:error", ref: "r6", message: "El Crítico ya está puntuando" },
  ]);
});

test("agent:pickVariant construye la llamada campo a campo: origen editor y sin opciones ni claves extra", async () => {
  const h = make(ok);
  await h.handle({
    type: "agent:pickVariant",
    ref: "r7",
    groupId: "gabc",
    zoneId: "z2",
    action: "delete",
    origin: "mcp",
    by: "Claude Code",
    otherIds: ["h1"],
  });
  // Exactamente 4 argumentos: nada de `{ by }` (el lote lo firma «Tú») ni ids del cliente aparte de la elegida.
  assert.deepEqual(h.picks, [["gabc", "z2", "delete", "editor"]]);
  assert.deepEqual(h.sent, [{ type: "agent:picked", ref: "r7", groupId: "gabc", threadId: "t2", zoneId: "z2", action: "delete", archived: 2, deleted: 0 }]);
});

test("agent:pickVariant con action desconocida, sin action o ids inválidos responde agent:error sin llamar al lanzador", async () => {
  const h = make(ok);
  const bad = [
    { groupId: "gabc", zoneId: "z2", action: "explode" },
    { groupId: "gabc", zoneId: "z2" },
    { groupId: "gabc", zoneId: "z2", action: ["archive"] },
    { groupId: "gabc", zoneId: "a/b", action: "archive" },
    { groupId: "gabc", zoneId: "__proto__", action: "archive" },
    { groupId: "gabc", zoneId: 7, action: "archive" },
    { groupId: "Gabc", zoneId: "z2", action: "archive" },
  ];
  for (const [i, extra] of bad.entries()) {
    await assert.rejects(h.handle({ type: "agent:pickVariant", ref: `b${i}`, ...extra }));
  }
  assert.deepEqual(h.picks, []);
  assert.equal(h.sent.length, bad.length);
  assert.ok(h.sent.every((m, i) => m.type === "agent:error" && m.ref === `b${i}` && typeof m.message === "string"));
  assert.match(String(h.sent[0]!.message), /acción desconocida/);
  assert.equal(h.sent[3]!.message, "Esa variante no es de este grupo");
  assert.equal(h.sent[6]!.message, GROUP_NOT_FOUND);
});

test("agent:pickVariant de un grupo de otro origen: agent:error con su ref recortada a 64", async () => {
  const h = make(ok);
  await assert.rejects(h.handle({ type: "agent:pickVariant", ref: "y".repeat(80), groupId: "gmcp", zoneId: "z1", action: "archive" }), new RegExp(GROUP_NOT_FOUND));
  assert.deepEqual(h.sent, [{ type: "agent:error", ref: "y".repeat(64), message: GROUP_NOT_FOUND }]);
});

// ── Spec 022 · T11: cola, skills, deshacer y adjuntos `selection` ──

test("agent:send pasa skill y delivery válidos; body, group y delivery desconocida no llegan al runner", async () => {
  const h = make(ok);
  await h.handle({
    type: "agent:send",
    ref: "s1",
    provider: "claude",
    prompt: "",
    skill: "estados",
    delivery: "interrupt",
    body: "instrucciones inyectadas",
    group: { id: "gx" },
    agentName: "Nova",
  });
  await h.handle({ type: "agent:send", ref: "s2", provider: "claude", prompt: "x", delivery: "now" });
  assert.deepEqual(h.sends, [
    { provider: "claude", prompt: "", skill: "estados", delivery: "interrupt" },
    { provider: "claude", prompt: "x" },
  ]);
});

test("agent:send con skill que no es texto → agent:error sin llamar al runner", async () => {
  const h = make(ok);
  await assert.rejects(h.handle({ type: "agent:send", ref: "s3", provider: "claude", prompt: "x", skill: { name: "estados" } }), /skill no válida/);
  assert.deepEqual(h.sends, []);
  assert.deepEqual(h.sent, [{ type: "agent:error", ref: "s3", message: "skill no válida" }]);
});

test("agent:send en cola responde agent:queued con ref (≤ 64), threadId y queueId; no agent:started", async () => {
  const h = make(ok, () => ({ thread: { id: "t9" } as SubmitResult["thread"], queueId: "qabc" }));
  await h.handle({ type: "agent:send", ref: "z".repeat(90), threadId: "t9", provider: "claude", prompt: "luego" });
  assert.deepEqual(h.sent, [{ type: "agent:queued", ref: "z".repeat(64), threadId: "t9", queueId: "qabc" }]);
});

test("agent:send: adjuntos con source selection/capture se conservan; otros orígenes se descartan", async () => {
  const h = make(ok);
  await h.handle({
    type: "agent:send",
    ref: "s4",
    provider: "claude",
    prompt: "x",
    attachments: [
      { id: "a1", name: "seleccion-hero.png", source: "selection", type: "png", path: "/etc/x" },
      { id: "a2", source: "capture" },
      { id: "a3", source: "admin" },
      { id: "a4", source: "upload" },
    ],
  });
  assert.deepEqual(h.sends[0]!.attachments, [
    { id: "a1", name: "seleccion-hero.png", source: "selection" },
    { id: "a2", source: "capture" },
    { id: "a3" },
    { id: "a4" },
  ]);
});

test("agent:queue pasa hilo, acción y queueId campo a campo; resume sin queueId", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:queue", threadId: "t1", action: "remove", queueId: "qabc", extra: 1 });
  await h.handle({ type: "agent:queue", threadId: "t1", action: "now", queueId: "qdef" });
  await h.handle({ type: "agent:queue", threadId: "t1", action: "resume", queueId: "qzzz" });
  assert.deepEqual(h.queues, [
    ["t1", "remove", "qabc"],
    ["t1", "now", "qdef"],
    ["t1", "resume", undefined],
  ]);
  // Sin `ref` ni respuesta propia: el hilo llega por `agent:thread`.
  assert.deepEqual(h.sent, []);
});

test("agent:queue con acción desconocida, hilo o queueId inválidos → error sin llamar al runner", async () => {
  const h = make(ok);
  await assert.rejects(h.handle({ type: "agent:queue", threadId: "t1", action: "explode", queueId: "qabc" }), /acción de cola desconocida/);
  await assert.rejects(h.handle({ type: "agent:queue", threadId: "t1", action: "__proto__" }), /acción de cola desconocida/);
  await assert.rejects(h.handle({ type: "agent:queue", threadId: "t1", action: "remove" }), /ya no está en la cola/);
  await assert.rejects(h.handle({ type: "agent:queue", threadId: "t1", action: "now", queueId: "../q" }), /ya no está en la cola/);
  await assert.rejects(h.handle({ type: "agent:queue", threadId: { id: "t1" }, action: "resume" }), /ya no existe/);
  assert.deepEqual(h.queues, []);
});

test("agent:queue con ref confirma solo después del runner y correlaciona el rechazo", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  const h = make(ok, undefined, () => pending);
  const command = h.handle({ type: 'agent:queue', ref: 'q-request', threadId: 't1', action: 'remove', queueId: 'qabc' });
  assert.deepEqual(h.sent, [], 'el recibo espera a que termine la mutación');
  resolve();
  await command;
  assert.deepEqual(h.sent, [{ type: 'agent:queue-result', ref: 'q-request', ok: true }]);
  await assert.rejects(h.handle({ type: 'agent:queue', ref: 'q-invalid', threadId: 't1', action: 'remove', queueId: '../x' }));
  assert.deepEqual(h.sent[1], { type: 'agent:queue-result', ref: 'q-invalid', ok: false, error: 'ese mensaje ya no está en la cola' });
  assert.equal(h.queues.length, 1);
});

test('agent:queue correlaciona fallos del runner sin emitir confirmación de éxito', async () => {
  const h = make(ok, undefined, async () => { throw new Error('No se pudo guardar la cola'); });
  await assert.rejects(h.handle({ type: 'agent:queue', ref: 'q-write-failure', threadId: 't1', action: 'remove', queueId: 'qabc' }), /guardar la cola/);
  assert.deepEqual(h.sent, [{ type: 'agent:queue-result', ref: 'q-write-failure', ok: false, error: 'No se pudo guardar la cola' }]);
});

test("agent:skills responde solo a este socket con nombre, descripción y origen: sin cuerpos ni rutas", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:skills", dir: "/etc" });
  assert.deepEqual(h.sent, [
    {
      type: "agent:skills",
      skills: [
        { name: "estados", description: "Vacío, carga, error", source: "jav" },
        { name: "mia", description: "Mía", source: "user" },
      ],
      dir: "/home/x/.jav-design/skills",
      errors: [{ name: "rota", message: "demasiado grande (máx. 32 KB)" }],
    },
  ]);
  assert.ok(!JSON.stringify(h.sent).includes("SECRETO"));
  assert.ok(!JSON.stringify(h.sent).includes("/etc"));
});

test("agent:revert responde agent:reverted con ref y solo el resumen de conflictos", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:revert", ref: "v1", threadId: "t1", checkpointId: "cabc", agent: "Nova · Diseñador" });
  assert.deepEqual(h.reverts, [["t1", "cabc"]]);
  assert.deepEqual(h.sent, [
    { type: "agent:reverted", ref: "v1", threadId: "t1", checkpointId: "cabc", reverted: 3, conflicts: [{ id: "n1", name: "Hero", reason: "La cambiaste después" }] },
  ]);
});

test("agent:review responde solo ids, nombres y claves del encargo exacto; otro documento → error", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:review", ref: "r1", threadId: "t1", checkpointId: "cabc", docId: "d1" });
  assert.deepEqual(h.sent, [{ type: "agent:reviewed", ref: "r1", threadId: "t1", checkpointId: "cabc", docId: "d1", total: 1, entries: [{ kind: "node", id: "n1", name: "Hero", change: "changed", fields: ["fill"] }] }]);
  await assert.rejects(h.handle({ type: "agent:review", ref: "r2", threadId: "t1", checkpointId: "cabc", docId: "d2" }), /otro documento/);
  await assert.rejects(h.handle({ type: "agent:review", ref: "r3", threadId: "t1", checkpointId: "cabc" }), /Falta el documento/);
  assert.ok(!JSON.stringify(h.sent).includes("SECRETO"));
});

test("agent:revert con error o ids inválidos → agent:error con su ref y mantiene el aviso", async () => {
  const h = make(ok);
  await assert.rejects(h.handle({ type: "agent:revert", ref: "v2", threadId: "t1", checkpointId: "cbusy" }), /Detén a Nova/);
  await assert.rejects(h.handle({ type: "agent:revert", ref: "v3", threadId: "t1", checkpointId: "../c" }), /ya no existe/);
  await assert.rejects(h.handle({ type: "agent:revert", ref: "w".repeat(70), threadId: 5, checkpointId: "cabc" }), /ya no existe/);
  assert.deepEqual(h.reverts, [["t1", "cbusy"]]);
  assert.deepEqual(h.sent, [
    { type: "agent:error", ref: "v2", message: "Detén a Nova para deshacer su trabajo" },
    { type: "agent:error", ref: "v3", message: "Ese punto de control ya no existe" },
    { type: "agent:error", ref: "w".repeat(64), message: "la conversación ya no existe" },
  ]);
});

test("ops con destino explícito rechaza cambio de documento y fija el activo para batch", async () => {
  const calls: Record<string, unknown>[] = [];
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub, agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
    rpc: { batch: async (p) => { calls.push(p); } } as Rpc,
    store: { active: "destino" } as DocStore,
  });
  const ws = {} as WebSocket;
  await assert.rejects(handle(ws, { type: "ops", docId: "anterior", page: "p", ops: [] }), /Cambió el documento/);
  assert.equal(calls.length, 0);
  await handle(ws, { type: "ops", docId: "destino", page: "p", ops: [] });
  assert.equal(calls[0]!.docId, "destino");
  assert.equal(calls[0]!.agent, "Tú");
});

test("team:request conserva paridad, firma humana y contexto propio; no propaga privilegios del JSON",async()=>{
 const sent:Record<string,unknown>[]=[];const inputs:Parameters<Rpc[string]>[0][]=[];
 const ws={send:(body:string)=>sent.push(JSON.parse(body))} as unknown as WebSocket;
 const handle=createEditorMessageHandler({hub:{humanContext:async()=>({docId:'d1',pageId:'p',selection:['f']})} as unknown as EditorHub,rpc:{},store:{} as DocStore,agents:{} as AgentRunner,launcher:{} as Parameters<typeof createEditorMessageHandler>[0]['launcher'],teams:{teamLaunch:async p=>{inputs.push(p);return {id:'team-1'};}}});
 await handle(ws,{type:'team:request',ref:'r-team',action:'launch',spec:{objective:'Objetivo',agent:'Administrador',chat:false,target:{docId:'d1',pageId:'p',frameId:'f'},permissions:{level:'all'}}});
 assert.equal(inputs[0].agent,'Tú');assert.equal(inputs[0].chat,undefined);assert.equal(inputs[0].permissions,undefined);assert.deepEqual(inputs[0][EDITOR_CONTEXT],{docId:'d1',pageId:'p',selection:['f']});
 assert.deepEqual(sent[0],{type:'team:result',ref:'r-team',ok:true,result:{id:'team-1'}});
 await handle(ws,{type:'team:request',ref:'bad',action:'__proto__'});assert.equal(sent[1].ok,false);
});
