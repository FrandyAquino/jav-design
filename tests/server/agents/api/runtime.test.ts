import assert from "node:assert/strict";
import test from "node:test";
import type { ApiProfile } from "../../../../src/core/agents/apiProfiles.ts";
import { profileView } from "../../../../src/core/agents/apiProfiles.ts";
import { CONVERSATION_TEXT, createFileConversations, createMemoryConversations, MAX_STORED_BYTES } from "../../../../src/server/agents/api/conversations.ts";
import { ApiHttpError, type ApiHttp, type StreamRequest } from "../../../../src/server/agents/api/http.ts";
import type { ToolSession, ToolSessionFactory } from "../../../../src/server/agents/api/mcpTools.ts";
import type { ProfileSource } from "../../../../src/server/agents/api/profileStore.ts";
import { API_TEXT, ApiTurnError, createApiRuntime, type ApiTurnEvent, type ApiTurnInput } from "../../../../src/server/agents/api/runtime.ts";

const KEY = "sk-ant-SENTINEL-0123456789abcdef";
const PROFILE: ApiProfile = { id: "p-aaaaaaaaaa", label: "Anthropic", kind: "anthropic-compatible", baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5", contextTokens: 200_000 };

function profiles(list: ApiProfile[] = [PROFILE], keys: Record<string, string> = { [PROFILE.id]: KEY }): ProfileSource {
  return {
    list: () => list.map((p) => profileView(p, Object.hasOwn(keys, p.id))),
    resolve: (id) => {
      const profile = list.find((p) => p.id === id);
      return profile ? { profile, key: keys[id] ?? null } : null;
    },
  };
}

const ev = (e: string, d: unknown) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`;
const msgStart = (input = 10) => ev("message_start", { type: "message_start", message: { usage: { input_tokens: input, output_tokens: 1 } } });
const textBlock = (i: number, text: string) => ev("content_block_start", { type: "content_block_start", index: i, content_block: { type: "text", text: "" } }) + ev("content_block_delta", { type: "content_block_delta", index: i, delta: { type: "text_delta", text } }) + ev("content_block_stop", { type: "content_block_stop", index: i });
const toolBlock = (i: number, id: string, name: string, json: string) => ev("content_block_start", { type: "content_block_start", index: i, content_block: { type: "tool_use", id, name, input: {} } }) + ev("content_block_delta", { type: "content_block_delta", index: i, delta: { type: "input_json_delta", partial_json: json } }) + ev("content_block_stop", { type: "content_block_stop", index: i });
const thinking = (i: number) => ev("content_block_start", { type: "content_block_start", index: i, content_block: { type: "thinking", thinking: "" } }) + ev("content_block_delta", { type: "content_block_delta", index: i, delta: { type: "signature_delta", signature: "OPAQUE-SIG" } }) + ev("content_block_stop", { type: "content_block_stop", index: i });
const end = (stop: string, out = 5) => ev("message_delta", { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: out } }) + ev("message_stop", { type: "message_stop" });

/** Red falsa: cada llamada responde el siguiente guion, partido en trozos de 11 caracteres. */
function fakeHttp(script: (string | ((r: StreamRequest) => Promise<string>))[]): ApiHttp & { requests: StreamRequest[] } {
  const requests: StreamRequest[] = [];
  return {
    requests,
    async stream(r, onText) {
      requests.push(r);
      const step = script[Math.min(requests.length - 1, script.length - 1)]!;
      const body = typeof step === "string" ? step : await step(r);
      for (let i = 0; i < body.length; i += 11) onText(body.slice(i, i + 11));
    },
  };
}

function fakeTools(): ToolSessionFactory & { calls: string[]; closed: number; opened: number; allowed: string[][] } {
  const f = (async (input) => {
    f.opened++;
    f.allowed.push([...input.allowed]);
    const session: ToolSession = {
      tools: [{ name: "jav_get_state", description: "estado", schema: { type: "object" } }, { name: "jav_batch_design", description: "diseña", schema: { type: "object" } }, { name: "jav_get_nodes", description: "nodos", schema: { type: "object" } }].filter((t) => input.allowed.includes(t.name)),
      async call(name, args, signal) {
        f.calls.push(`${name}:${JSON.stringify(args)}`);
        if (name === "jav_batch_design" && args.slow) await new Promise((_, rej) => signal.addEventListener("abort", () => rej(new Error("abortado"))));
        return { ok: true, text: `ok ${name}`, images: name === "jav_get_state" ? [{ mediaType: "image/png", data: "QUJD" }] : [] };
      },
      async close() {
        f.closed++;
      },
    };
    return session;
  }) as ToolSessionFactory & { calls: string[]; closed: number; opened: number; allowed: string[][] };
  f.calls = [];
  f.closed = 0;
  f.opened = 0;
  f.allowed = [];
  return f;
}

const input = (extra: Partial<ApiTurnInput> = {}): ApiTurnInput => ({
  threadId: "t1",
  role: "designer",
  profileId: PROFILE.id,
  system: "sistema",
  prompt: "haz un botón",
  images: [],
  tools: ["jav_get_state", "jav_get_nodes"],
  mcpEnv: { JAV_ALLOWED_TOOLS: "jav_get_state,jav_get_nodes" },
  signal: new AbortController().signal,
  ...extra,
});

test("Gemini incompleto o bloqueado no ejecuta herramientas en el runtime", async () => {
  const profile: ApiProfile = { ...PROFILE, kind: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-test" };
  for (const finishReason of [undefined, "SAFETY", "MAX_TOKENS"]) {
    const http = fakeHttp([ev("message", { candidates: [{ content: { parts: [{ functionCall: { name: "jav_get_state", args: {} } }] }, ...(finishReason ? { finishReason } : {}) }] })]);
    const tools = fakeTools();
    const rt = createApiRuntime({ profiles: profiles([profile]), conversations: createMemoryConversations(), http, tools, mcp: { command: "x", args: [] }, cwd: "/tmp" });
    await assert.rejects(rt.run(input(), () => {}), ApiTurnError);
    assert.deepEqual(tools.calls, []);
    assert.equal(tools.closed, 1);
  }
});

test("runtime: bucle real con llamadas en paralelo; lo no permitido y el JSON roto no se ejecutan", async () => {
  const http = fakeHttp([
    msgStart(100) + thinking(0) + textBlock(1, "Miro") + toolBlock(2, "t_a", "jav_get_state", "{}") + toolBlock(3, "t_b", "jav_batch_design", '{"ops":[]}') + toolBlock(4, "t_c", "jav_get_nodes", '{"ids":') + end("tool_use", 40),
    msgStart(300) + textBlock(0, "Listo") + end("end_turn", 7),
  ]);
  const tools = fakeTools();
  const conversations = createMemoryConversations();
  const rt = createApiRuntime({ profiles: profiles(), conversations, http, tools, mcp: { command: "x", args: [] }, cwd: "/tmp" });
  const events: ApiTurnEvent[] = [];
  await rt.run(input(), (e) => events.push(e));
  // Solo la permitida y con argumentos válidos llega al MCP.
  assert.deepEqual(tools.calls, ["jav_get_state:{}"]);
  assert.equal(tools.opened, 1);
  assert.equal(tools.closed, 1);
  const ends = events.filter((e) => e.type === "tool_end");
  assert.deepEqual(ends.map((e) => (e as { ok: boolean }).ok), [true, false, false]);
  assert.match((ends[1] as { detail: string }).detail, /no está permitida/);
  assert.match((ends[2] as { detail: string }).detail, /no válidos/);
  assert.deepEqual(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join(""), "MiroListo");
  const usage = events.filter((e) => e.type === "usage") as Extract<ApiTurnEvent, { type: "usage" }>[];
  assert.deepEqual(usage.map((u) => u.usage), [{ input: 100, cached: null, output: 40 }, { input: 300, cached: null, output: 7 }]);
  assert.equal(usage[0]!.window, 200_000);
  // La segunda llamada lleva los tres resultados juntos, en orden, y la captura de la primera.
  const second = JSON.parse(http.requests[1]!.body) as { messages: { role: string; content: Record<string, unknown>[] }[]; tools: { name: string }[] };
  assert.deepEqual(second.tools.map((t) => t.name), ["jav_get_state", "jav_get_nodes"]);
  const results = second.messages.at(-1)!.content;
  assert.deepEqual(results.map((r) => [r.tool_use_id, r.is_error ?? false]), [["t_a", false], ["t_b", true], ["t_c", true]]);
  assert.equal(((results[0]!.content as Record<string, unknown>[])[1]!).type, "image");
  // Cabeceras con la clave solo en la petición, nunca en eventos.
  assert.equal(http.requests[0]!.headers["x-api-key"], KEY);
  assert.ok(!JSON.stringify(events).includes(KEY));
  const session = (events.find((e) => e.type === "session") as { id: string }).id;
  const saved = conversations.all.get(session)!;
  assert.equal(saved.turns.length, 1);
  assert.equal(saved.turns[0]!.length, 4); // usuario, asistente, resultados, asistente
});

test("runtime: continuar conserva los bloques opacos; otro perfil empieza conversación nueva", async () => {
  const http = fakeHttp([msgStart() + thinking(0) + textBlock(1, "a") + end("end_turn")]);
  const conversations = createMemoryConversations();
  const other: ApiProfile = { ...PROFILE, id: "p-bbbbbbbbbb", kind: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen" };
  const rt = createApiRuntime({ profiles: profiles([PROFILE, other]), conversations, http, tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
  const events: ApiTurnEvent[] = [];
  await rt.run(input({ tools: [] }), (e) => events.push(e));
  const session = (events.find((e) => e.type === "session") as { id: string }).id;
  const again: ApiTurnEvent[] = [];
  await rt.run(input({ tools: [], session, prompt: "sigue" }), (e) => again.push(e));
  assert.equal(again.some((e) => e.type === "session"), false, "misma conversación");
  const body = JSON.parse(http.requests[1]!.body) as { messages: { role: string; content: unknown }[] };
  assert.equal(body.messages.length, 3);
  assert.deepEqual((body.messages[1]!.content as unknown[])[0], { type: "thinking", thinking: "", signature: "OPAQUE-SIG" });
  assert.equal("tools" in body, false, "sin herramientas no se ofrece ninguna");
  const switched: ApiTurnEvent[] = [];
  const http2 = fakeHttp([`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "x" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`]);
  const rt2 = createApiRuntime({ profiles: profiles([PROFILE, other]), conversations, http: http2, tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
  await rt2.run(input({ tools: [], session, profileId: other.id }), (e) => switched.push(e));
  assert.ok(switched.some((e) => e.type === "session"));
  assert.equal(http2.requests[0]!.destination, "loopback");
  assert.equal(JSON.parse(http2.requests[0]!.body).messages.length, 2);
});

test("runtime: cancelar a mitad de una herramienta cierra el MCP y deja la conversación bien formada", async () => {
  const http = fakeHttp([msgStart() + toolBlock(0, "t1", "jav_get_state", "{}") + toolBlock(1, "t2", "jav_batch_design", '{"slow":true}') + toolBlock(2, "t3", "jav_get_nodes", "{}") + end("tool_use")]);
  const tools = fakeTools();
  const conversations = createMemoryConversations();
  const rt = createApiRuntime({ profiles: profiles(), conversations, http, tools, mcp: { command: "x", args: [] }, cwd: "/tmp" });
  const ctl = new AbortController();
  const events: ApiTurnEvent[] = [];
  const p = rt.run(input({ tools: ["jav_get_state", "jav_batch_design", "jav_get_nodes"], signal: ctl.signal }), (e) => {
    events.push(e);
    if (e.type === "tool_start" && e.tool === "jav_batch_design") setImmediate(() => ctl.abort());
  });
  await assert.rejects(p, (e: unknown) => e instanceof ApiTurnError && e.message === API_TEXT.canceled);
  assert.equal(tools.closed, 1);
  assert.deepEqual(tools.calls.map((c) => c.split(":")[0]), ["jav_get_state", "jav_batch_design"]);
  const session = (events.find((e) => e.type === "session") as { id: string }).id;
  const items = conversations.all.get(session)!.turns[0]!;
  const last = items.at(-1) as { content: Record<string, unknown>[] };
  // Las tres llamadas tienen resultado: la ejecutada con el suyo y las demás como canceladas.
  assert.deepEqual(last.content.map((c) => [c.tool_use_id, c.is_error ?? false]), [["t1", false], ["t2", true], ["t3", true]]);
});

test("runtime: cancelar durante la red aborta la petición", async () => {
  const ctl = new AbortController();
  const http = fakeHttp([(r) => new Promise((_, rej) => r.signal.addEventListener("abort", () => rej(new ApiHttpError("canceled", "cancelado"))))]);
  const tools = fakeTools();
  const rt = createApiRuntime({ profiles: profiles(), conversations: createMemoryConversations(), http, tools, mcp: { command: "x", args: [] }, cwd: "/tmp" });
  const p = rt.run(input({ signal: ctl.signal }), () => {});
  setTimeout(() => ctl.abort(), 10);
  await assert.rejects(p, { message: API_TEXT.canceled });
  assert.equal(tools.closed, 1);
});

test("runtime: tope de pasos, de tiempo y de tamaño de petición", async () => {
  const loop = msgStart() + toolBlock(0, "t", "jav_get_state", "{}") + end("tool_use");
  const tools = fakeTools();
  const rt = createApiRuntime({ profiles: profiles(), conversations: createMemoryConversations(), http: fakeHttp([loop]), tools, mcp: { command: "x", args: [] }, cwd: "/tmp", limits: { steps: 3 } });
  await assert.rejects(rt.run(input(), () => {}), { message: API_TEXT.steps });
  assert.equal(tools.calls.length, 3);
  assert.equal(tools.closed, 1);
  const slow = createApiRuntime({ profiles: profiles(), conversations: createMemoryConversations(), http: fakeHttp([(r) => new Promise((_, rej) => r.signal.addEventListener("abort", () => rej(new ApiHttpError("canceled", "x"))))]), tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp", limits: { turnMs: 20 } });
  await assert.rejects(slow.run(input(), () => {}), { message: API_TEXT.turnTime });
  const big = createApiRuntime({ profiles: profiles(), conversations: createMemoryConversations(), http: fakeHttp([loop]), tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp", limits: { requestBytes: 50 } });
  await assert.rejects(big.run(input(), () => {}), { message: API_TEXT.requestTooBig });
});

test("runtime: errores del proveedor sin la clave (a mitad del stream y HTTP)", async () => {
  const mid = msgStart() + ev("error", { type: "error", error: { type: "api_error", message: `fallo con ${KEY}` } });
  const rt = createApiRuntime({ profiles: profiles(), conversations: createMemoryConversations(), http: fakeHttp([mid]), tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
  await assert.rejects(rt.run(input(), () => {}), (e: unknown) => e instanceof ApiTurnError && !e.message.includes(KEY) && e.message.includes("fallo con"));
  const status: ApiHttp = { stream: async () => Promise.reject(new ApiHttpError("status", "HTTP 401", 401, JSON.stringify({ error: { message: `invalid x-api-key: ${KEY}` } }))) };
  const rt2 = createApiRuntime({ profiles: profiles(), conversations: createMemoryConversations(), http: status, tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
  await assert.rejects(rt2.run(input(), () => {}), (e: unknown) => e instanceof ApiTurnError && /HTTP 401 \(revisa la clave\)/.test(e.message) && !e.message.includes(KEY) && !e.message.includes(KEY.slice(0, 12)));
});

test("runtime: perfil que falta, sin clave remota y '' = el primero utilizable", async () => {
  const cloud: ApiProfile = { ...PROFILE, kind: "openrouter", baseUrl: "https://openrouter.ai/api/v1" };
  const noKey = createApiRuntime({ profiles: profiles([cloud], {}), conversations: createMemoryConversations(), http: fakeHttp([""]), tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
  await assert.rejects(noKey.run(input(), () => {}), { message: API_TEXT.missingKey });
  assert.equal(noKey.resolveProfileId(""), null);
  await assert.rejects(noKey.run(input({ profileId: "p-zzzzzzzzzz" }), () => {}), { message: API_TEXT.missingProfile });
  const local: ApiProfile = { ...PROFILE, id: "p-cccccccccc", baseUrl: "http://127.0.0.1:8080/v1" };
  const rt = createApiRuntime({ profiles: profiles([cloud, local], {}), conversations: createMemoryConversations(), http: fakeHttp([""]), tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
  assert.equal(rt.resolveProfileId(""), local.id);
});

// ── S7-R5: tamaño y persistencia de la conversación ────────────────────────────────────────────────

const { mkdtemp, readFile: readText, rm: rmDir, writeFile: writeText } = await import("node:fs/promises");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");

/** MCP falso cuya captura pesa `imageBytes` (base64). */
function heavyTools(imageBytes: number): ToolSessionFactory & { calls: string[] } {
  const calls: string[] = [];
  const f = (async () => ({
    tools: [{ name: "jav_get_state", description: "estado", schema: { type: "object" } }],
    async call(name: string) {
      calls.push(name);
      return { ok: true, text: `ok ${name}`, images: [{ mediaType: "image/png", data: "A".repeat(imageBytes) }] };
    },
    async close() {},
  })) as unknown as ToolSessionFactory & { calls: string[] };
  f.calls = calls;
  return f;
}

async function tempDir() {
  return mkdtemp(join(tmpdir(), "jav-rt-conv-"));
}

test("S7-R5: un encargo con capturas que cruza 16 MiB (sin pasar de 24) con archivos reales: error explícito, anterior + nota, y se continúa", async () => {
  const dir = await tempDir();
  try {
    const conversations = createFileConversations(join(dir, ".agents-api"));
    const tools = heavyTools(6 * 1024 * 1024);
    const http = fakeHttp([
      msgStart() + textBlock(0, "Hola") + end("end_turn"),
      msgStart() + textBlock(0, "Miro") + toolBlock(1, "t1", "jav_get_state", "{}") + toolBlock(2, "t2", "jav_get_state", "{}") + toolBlock(3, "t3", "jav_get_state", "{}") + end("tool_use"),
      msgStart() + textBlock(0, "Sigo") + end("end_turn"),
    ]);
    const rt = createApiRuntime({ profiles: profiles(), conversations, http, tools, mcp: { command: "x", args: [] }, cwd: "/tmp" });
    const events: ApiTurnEvent[] = [];
    await rt.run(input({ tools: ["jav_get_state"] }), (e) => events.push(e));
    const session = (events.find((e) => e.type === "session") as { id: string }).id;
    // Segundo encargo: tres capturas de 6 MiB (≈18 MiB) caben en una petición de 24 MiB pero no en el archivo.
    await assert.rejects(
      rt.run(input({ tools: ["jav_get_state"], session, prompt: "revisa todo" }), () => {}),
      (e: unknown) => e instanceof ApiTurnError && e.message === `${API_TEXT.turnTooBig} · ${API_TEXT.turnNotSaved}`,
    );
    assert.equal(tools.calls.length, 3, "las tres herramientas se ejecutaron (irreversible)");
    assert.equal(http.requests.length, 2, "no se pidió otra respuesta con el encargo al tope");
    const saved = await conversations.load(session);
    assert.ok(saved, "la conversación sigue continuable (no hay sesión nueva silenciosa)");
    assert.equal(saved.turns.length, 1, "se conserva la conversación anterior");
    assert.equal(saved.notes?.length, 1);
    assert.match(saved.notes![0]!, /revisa todo/);
    assert.match(saved.notes![0]!, /jav_get_state ✓; jav_get_state ✓; jav_get_state ✓/);
    // Continuar: misma conversación, con la nota delante del mensaje nuevo, y la nota se consume.
    const again: ApiTurnEvent[] = [];
    await rt.run(input({ tools: ["jav_get_state"], session, prompt: "sigue" }), (e) => again.push(e));
    assert.equal(again.some((e) => e.type === "session"), false);
    const body = JSON.parse(http.requests[2]!.body) as { messages: { role: string; content: unknown }[] };
    assert.equal(body.messages.length, 3, "encargo anterior (2) + el nuevo");
    assert.match(JSON.stringify(body.messages[2]), /\[Nota de Jav\][^"]*revisa todo[\s\S]*sigue/);
    const after = await conversations.load(session);
    assert.equal(after!.turns.length, 2);
    assert.equal(after!.notes, undefined);
    assert.ok(Buffer.byteLength(await readText(join(dir, ".agents-api", `${session}.json`))) <= MAX_STORED_BYTES);
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }
});

test("S7-R5: con el encargo ya al tope, las llamadas de la respuesta no se ejecutan (se cierran canceladas)", async () => {
  const tools = fakeTools();
  const conversations = createMemoryConversations();
  const http = fakeHttp([msgStart() + textBlock(0, "y".repeat(5000)) + toolBlock(1, "t1", "jav_get_state", "{}") + end("tool_use")]);
  const rt = createApiRuntime({ profiles: profiles(), conversations, http, tools, mcp: { command: "x", args: [] }, cwd: "/tmp", limits: { turnBytes: 3000 } });
  const events: ApiTurnEvent[] = [];
  await assert.rejects(rt.run(input(), (e) => events.push(e)), { message: API_TEXT.turnTooBig });
  assert.deepEqual(tools.calls, []);
  const session = (events.find((e) => e.type === "session") as { id: string }).id;
  const last = conversations.all.get(session)!.turns[0]!.at(-1) as { content: Record<string, unknown>[] };
  assert.deepEqual(last.content.map((c) => [c.tool_use_id, c.is_error ?? false]), [["t1", true]], "llamada con su resultado (cancelado)");
});

test("S7-R5: un fallo de disco al guardar no se traga ni simula una continuación; no tapa cancelar ni el error original", async () => {
  const dir = await tempDir();
  const original = console.error;
  console.error = () => {};
  try {
    const blocker = join(dir, "archivo");
    await writeText(blocker, "x");
    const conversations = createFileConversations(blocker);
    const ok = createApiRuntime({ profiles: profiles(), conversations, http: fakeHttp([msgStart() + textBlock(0, "a") + end("end_turn")]), tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
    await assert.rejects(ok.run(input({ tools: [] }), () => {}), (e: unknown) => e instanceof ApiTurnError && e.message === API_TEXT.saveFailed && !e.message.includes(dir));
    // Cancelar sigue siendo «cancelado»; el fallo de disco va aparte.
    const ctl = new AbortController();
    const slow = createApiRuntime({ profiles: profiles(), conversations, http: fakeHttp([(r) => new Promise((_, rej) => r.signal.addEventListener("abort", () => rej(new ApiHttpError("canceled", "x"))))]), tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
    const p = slow.run(input({ signal: ctl.signal }), () => {});
    setTimeout(() => ctl.abort(), 10);
    await assert.rejects(p, (e: unknown) => e instanceof ApiTurnError && e.message === API_TEXT.canceled && e.persistence === API_TEXT.saveFailed);
    // Un error del proveedor se conserva delante.
    const status: ApiHttp = { stream: async () => Promise.reject(new ApiHttpError("status", "HTTP 401", 401, "{}")) };
    const bad = createApiRuntime({ profiles: profiles(), conversations, http: status, tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
    await assert.rejects(bad.run(input(), () => {}), (e: unknown) => e instanceof ApiTurnError && e.message.startsWith("el proveedor respondió HTTP 401 (revisa la clave)") && e.message.endsWith(API_TEXT.saveFailed));
  } finally {
    console.error = original;
    await rmDir(dir, { recursive: true, force: true });
  }
});

test("S7-R5: una conversación guardada dañada o enorme no se sustituye en silencio por una nueva", async () => {
  const dir = await tempDir();
  try {
    const folder = join(dir, ".agents-api");
    const conversations = createFileConversations(folder);
    const http = fakeHttp([msgStart() + textBlock(0, "a") + end("end_turn")]);
    const rt = createApiRuntime({ profiles: profiles(), conversations, http, tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
    const events: ApiTurnEvent[] = [];
    await rt.run(input({ tools: [] }), (e) => events.push(e));
    const session = (events.find((e) => e.type === "session") as { id: string }).id;
    await writeText(join(folder, `${session}.json`), "{ dañado");
    const later: ApiTurnEvent[] = [];
    await assert.rejects(rt.run(input({ tools: [], session }), (e) => later.push(e)), (e: unknown) => e instanceof ApiTurnError && e.message === CONVERSATION_TEXT.corrupt && !e.message.includes(dir));
    await writeText(join(folder, `${session}.json`), Buffer.alloc(MAX_STORED_BYTES + 1, 0x20));
    await assert.rejects(rt.run(input({ tools: [], session }), (e) => later.push(e)), { message: CONVERSATION_TEXT["too-big"] });
    assert.deepEqual(later, [], "ni sesión nueva ni eventos");
    assert.equal(http.requests.length, 1, "no se llamó al proveedor");
    // Ausente (otro id) sí empieza una nueva, como siempre.
    const fresh: ApiTurnEvent[] = [];
    await rt.run(input({ tools: [], session: "api-zzzzzzzzzzzz" }), (e) => fresh.push(e));
    assert.ok(fresh.some((e) => e.type === "session"));
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }
});

test("una edición del perfil no redirige la revisión ni transfiere el historial al nuevo destino", async () => {
  const { apiTargetOf } = await import("../../../../src/server/agents/api/runtime.ts");
  const list = [{ ...PROFILE }];
  const http = fakeHttp([msgStart() + textBlock(0, "Hecho") + end("end_turn")]);
  const conversations = createMemoryConversations();
  const rt = createApiRuntime({ profiles: profiles(list), conversations, http, tools: fakeTools(), mcp: { command:"x", args:[] }, cwd:"/tmp" });
  const events: ApiTurnEvent[] = [];
  const apiTarget = apiTargetOf(PROFILE);
  await rt.run(input({ tools: [], apiTarget, prompt:"MENSAJE_PRIVADO" }), e => events.push(e));
  const session = events.find(e => e.type === "session")!.id;
  for (const change of [{baseUrl:"https://other.invalid/v1"}, {model:"otro-modelo"}]) {
    list[0] = { ...PROFILE, ...change };
    await assert.rejects(rt.run(input({ tools: [], role:"critic", session, apiTarget }), () => {}), {message:API_TEXT.changedTarget});
    assert.equal(http.requests.length,1);
  }
  const next: ApiTurnEvent[] = [];
  await rt.run(input({ tools: [], session, apiTarget:apiTargetOf(list[0]), prompt:"NUEVO" }), e => next.push(e));
  assert.notEqual(next.find(e => e.type === "session")!.id,session);
  assert.doesNotMatch(http.requests[1]!.body,/MENSAJE_PRIVADO/);
});

test("la aprobación de un plan no ejecuta una sesión vacía si se perdió el historial", async () => {
  const http = fakeHttp([]);
  const rt = createApiRuntime({profiles:profiles(),conversations:createMemoryConversations(),http,tools:fakeTools(),mcp:{command:"x",args:[]},cwd:"/tmp"});
  await assert.rejects(rt.run(input({ session:"api-zzzzzzzzzzzz",requirePlanSession:true }),()=>{}),{message:API_TEXT.missingPlan});
  assert.equal(http.requests.length,0);
});

test("#35: olvidar una conversación con el turno en curso no la recrea al cerrarse; detener sin borrar la conserva", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "jav-api-forget-"));
  let release: () => void = () => {};
  try {
    let entered!: () => void;
    const reached = new Promise<void>((r) => { entered = r; });
    const done = msgStart() + textBlock(0, "a") + end("end_turn");
    const http = fakeHttp([done, async () => { entered(); await new Promise<void>((r) => { release = r; }); return done; }]);
    const rt = createApiRuntime({ profiles: profiles(), conversations: createFileConversations(dir), http, tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
    const events: ApiTurnEvent[] = [];
    await rt.run(input({ tools: [] }), (e) => events.push(e));
    const session = (events.find((e) => e.type === "session") as { id: string }).id;
    const ctl = new AbortController();
    const pending = rt.run(input({ tools: [], session, prompt: "sigue", signal: ctl.signal }), () => {});
    await reached;
    ctl.abort();
    rt.forget([session]);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(await createFileConversations(dir).load(session), null, "ausente tras el borrado");
    release();
    await pending.catch(() => {});
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(await createFileConversations(dir).load(session), null, "sigue ausente tras el cierre del turno");

    // Detener sin borrar: el historial sigue disponible para continuar.
    const kept: ApiTurnEvent[] = [];
    const http2 = fakeHttp([done, async () => { entered(); await new Promise<void>((r) => { release = r; }); return done; }]);
    const rt2 = createApiRuntime({ profiles: profiles(), conversations: createFileConversations(dir), http: http2, tools: fakeTools(), mcp: { command: "x", args: [] }, cwd: "/tmp" });
    await rt2.run(input({ tools: [] }), (e) => kept.push(e));
    const other = (kept.find((e) => e.type === "session") as { id: string }).id;
    const stop = new AbortController();
    const running = rt2.run(input({ tools: [], session: other, prompt: "sigue", signal: stop.signal }), () => {});
    await new Promise((r) => setTimeout(r, 20));
    stop.abort(); release();
    await running.catch(() => {});
    assert.ok((await createFileConversations(dir).load(other))?.turns.length, "detener conserva la conversación");
  } finally { release(); await rm(dir, { recursive: true, force: true }); }
});
