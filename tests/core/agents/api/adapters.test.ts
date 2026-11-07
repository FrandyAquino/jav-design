import assert from "node:assert/strict";
import test from "node:test";
import { adapterFor, redactSecrets, REDACTED } from "../../../../src/core/agents/api/index.ts";
import { createSseParser } from "../../../../src/core/agents/api/sse.ts";
import { ProviderError, type CallResult, type ProtocolAdapter, type StreamDelta } from "../../../../src/core/agents/api/types.ts";
import { ANTHROPIC_VERSION } from "../../../../src/core/agents/api/anthropic.ts";
import { geminiModelPath } from "../../../../src/core/agents/api/gemini.ts";

/** Pasa un stream SSE por el adaptador en trozos de `size` bytes (prueba la fragmentación). */
function run(adapter: ProtocolAdapter, raw: string, size = 7): { deltas: StreamDelta[]; result: CallResult } {
  const sse = createSseParser();
  const parser = adapter.parser();
  const deltas: StreamDelta[] = [];
  for (let i = 0; i < raw.length; i += size) for (const ev of sse.push(raw.slice(i, i + size))) deltas.push(...parser.feed(ev));
  for (const ev of sse.end()) deltas.push(...parser.feed(ev));
  return { deltas, result: parser.finish() };
}
const sse = (events: [string | null, unknown][]) => events.map(([e, d]) => `${e ? `event: ${e}\n` : ""}data: ${typeof d === "string" ? d : JSON.stringify(d)}\n\n`).join("");
const text = (deltas: StreamDelta[]) => deltas.flatMap((d) => (d.type === "text" ? [d.text] : [])).join("");
const base = { baseUrl: "https://x.example/v1", model: "m", system: "sis", history: [], tools: [{ name: "jav_get_state", description: "d", schema: { $schema: "x", type: "object" } }], maxOutputTokens: 1000, explicitMaxOutput: false };

// ── Anthropic ───────────────────────────────────────────────────────────

const anthropicStream = sse([
  ["message_start", { type: "message_start", message: { id: "msg_1", usage: { input_tokens: 25, cache_read_input_tokens: 10, cache_creation_input_tokens: 5, output_tokens: 1 } } }],
  ["ping", { type: "ping" }],
  ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } }],
  ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "pienso" } }],
  ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "EqQBsig" } }],
  ["content_block_stop", { type: "content_block_stop", index: 0 }],
  ["content_block_start", { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }],
  ["content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hola " } }],
  ["content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "mundo" } }],
  ["content_block_stop", { type: "content_block_stop", index: 1 }],
  ["content_block_start", { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_a", name: "jav_get_state", input: {} } }],
  ["content_block_delta", { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"doc' } }],
  ["content_block_delta", { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: 'Id":"d1"}' } }],
  ["content_block_stop", { type: "content_block_stop", index: 2 }],
  ["content_block_start", { type: "content_block_start", index: 3, content_block: { type: "tool_use", id: "toolu_b", name: "jav_screenshot", input: {} } }],
  ["content_block_delta", { type: "content_block_delta", index: 3, delta: { type: "input_json_delta", partial_json: '{"id":' } }],
  ["content_block_stop", { type: "content_block_stop", index: 3 }],
  ["message_delta", { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 89 } }],
  ["message_stop", { type: "message_stop" }],
]);

test("Anthropic: texto en vivo, llamadas en paralelo, JSON roto, firma de thinking y uso acumulado", () => {
  const { deltas, result } = run(adapterFor("anthropic"), anthropicStream);
  assert.equal(text(deltas), "Hola mundo");
  assert.equal(result.text, "Hola mundo");
  assert.equal(result.finish, "tool");
  assert.deepEqual(result.calls[0], { id: "toolu_a", name: "jav_get_state", args: { docId: "d1" } });
  assert.equal(result.calls[1]!.args, null);
  assert.match(result.calls[1]!.argsError!, /JSON/);
  // message_delta.usage es acumulado: la salida final es 89 (no 1 + 89); caché = lectura + escritura.
  assert.deepEqual(result.usage, { input: 25, cached: 15, output: 89 });
  const content = (result.assistant[0] as { content: Record<string, unknown>[] }).content;
  assert.deepEqual(content[0], { type: "thinking", thinking: "pienso", signature: "EqQBsig" });
  assert.deepEqual(content[3], { type: "tool_use", id: "toolu_b", name: "jav_screenshot", input: {} });
});

test("Anthropic: error a mitad del stream y stream cortado", () => {
  const err = sse([["message_start", { type: "message_start", message: { usage: {} } }], ["error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]]);
  assert.throws(() => run(adapterFor("anthropic"), err), (e: unknown) => e instanceof ProviderError && e.kind === "server" && e.message === "Overloaded");
  const cut = anthropicStream.slice(0, anthropicStream.indexOf("event: message_delta"));
  assert.throws(() => run(adapterFor("anthropic"), cut), /se cortó/);
});

test("Anthropic: petición, resultados con imagen y sin clave para local", () => {
  const a = adapterFor("anthropic");
  const req = a.request({ ...base, key: "sk-ant-secret-123456" });
  assert.equal(req.url, "https://x.example/v1/messages");
  assert.equal(req.headers["x-api-key"], "sk-ant-secret-123456");
  assert.equal(req.headers["anthropic-version"], ANTHROPIC_VERSION);
  const body = JSON.parse(req.body);
  assert.equal(body.stream, true);
  assert.equal(body.max_tokens, 1000);
  assert.deepEqual(body.tools[0].name, "jav_get_state");
  assert.ok(!("x-api-key" in a.request({ ...base, key: null }).headers));
  const [msg] = a.toolResults([
    { call: { id: "t1", name: "jav_screenshot", args: {} }, ok: true, text: "captura", images: [{ mediaType: "image/png", data: "QUJD" }] },
    { call: { id: "t2", name: "jav_x", args: {} }, ok: false, text: "no", images: [] },
  ]) as [{ role: string; content: Record<string, unknown>[] }];
  assert.equal(msg.role, "user");
  assert.equal(msg.content[0]!.type, "tool_result");
  assert.deepEqual((msg.content[0]!.content as unknown[])[1], { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } });
  assert.equal(msg.content[1]!.is_error, true);
});

// ── OpenAI Chat / OpenRouter ─────────────────────────────────────────────

const chatStream =
  ": OPENROUTER PROCESSING\n\n" +
  sse([
    [null, { choices: [{ index: 0, delta: { role: "assistant", content: "Mir" } }] }],
    [null, { choices: [{ index: 0, delta: { content: "o", reasoning_details: [{ type: "reasoning.text", text: "a", index: 0, format: "anthropic-claude-v1" }] } }] }],
    [null, { choices: [{ index: 0, delta: { reasoning_details: [{ type: "reasoning.text", text: "b", index: 0, signature: "sig" }] } }] }],
    [null, { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "jav_get_state", arguments: "" } }, { index: 1, id: "call_2", type: "function", function: { name: "jav_get_nodes", arguments: '{"ids":' } }] } }] }],
    [null, { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: "{}" } }, { index: 1, function: { arguments: '["a"]}' } }] } }] }],
    [null, { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }],
    [null, { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 }, cost: 0.0012 } }],
    [null, "[DONE]"],
  ]);

test("OpenRouter: comentarios, deltas de herramientas por índice, reasoning_details y uso con coste", () => {
  const { deltas, result } = run(adapterFor("openai-chat"), chatStream, 5);
  assert.equal(text(deltas), "Miro");
  assert.deepEqual(result.calls, [
    { id: "call_1", name: "jav_get_state", args: {} },
    { id: "call_2", name: "jav_get_nodes", args: { ids: ["a"] } },
  ]);
  assert.deepEqual(result.usage, { input: 60, cached: 40, output: 20, costUsd: 0.0012 });
  const msg = result.assistant[0] as Record<string, unknown>;
  assert.deepEqual(msg.reasoning_details, [{ type: "reasoning.text", text: "ab", index: 0, format: "anthropic-claude-v1", signature: "sig" }]);
  assert.equal((msg.tool_calls as unknown[]).length, 2);
});

test("OpenRouter: error en el nivel superior con HTTP 200 y fin sin [DONE] ni finish_reason", () => {
  const mid = sse([[null, { choices: [{ index: 0, delta: { content: "a" } }] }], [null, { id: "x", object: "chat.completion.chunk", error: { code: 502, message: "Provider returned error" }, choices: [{ index: 0, delta: {}, finish_reason: "error" }] }]]);
  assert.throws(() => run(adapterFor("openai-chat"), mid), (e: unknown) => e instanceof ProviderError && /Provider returned error/.test(e.message));
  assert.throws(() => run(adapterFor("openai-chat"), sse([[null, { choices: [{ index: 0, delta: { content: "a" } }] }]])), /se cortó/);
});

test("OpenAI Chat: sin uso informado queda null; imágenes de herramientas van en un mensaje del usuario", () => {
  const { result } = run(adapterFor("openai-chat"), sse([[null, { choices: [{ index: 0, delta: { content: "hola" }, finish_reason: "stop" }] }], [null, "[DONE]"]]));
  assert.equal(result.usage, null);
  assert.equal(result.finish, "stop");
  const out = adapterFor("openai-chat").toolResults([{ call: { id: "c1", name: "jav_screenshot", args: {} }, ok: true, text: "ok", images: [{ mediaType: "image/png", data: "QQ==" }] }]);
  assert.deepEqual(out[0], { role: "tool", tool_call_id: "c1", content: "ok" });
  assert.equal((out[1] as { role: string }).role, "user");
  const req = adapterFor("openai-chat").request({ ...base, key: null });
  assert.ok(!("authorization" in req.headers));
  assert.equal(JSON.parse(req.body).messages[0].role, "system");
});

// ── OpenAI Responses ────────────────────────────────────────────────────

test("Responses: elementos de salida completos (razonamiento cifrado) y llamadas", () => {
  const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "gAAA…", summary: [] };
  const call = { type: "function_call", id: "fc_1", call_id: "call_9", name: "jav_get_state", arguments: '{"docId":"d1"}', status: "completed" };
  const stream = sse([
    [null, { type: "response.created", response: { id: "r1" } }],
    [null, { type: "response.output_item.added", output_index: 0, item: { type: "reasoning" } }],
    [null, { type: "response.output_item.done", output_index: 0, item: reasoning }],
    [null, { type: "response.output_text.delta", item_id: "msg_1", delta: "Voy" }],
    [null, { type: "response.output_item.added", output_index: 1, item: { type: "function_call", call_id: "call_9", name: "jav_get_state", arguments: "" } }],
    [null, { type: "response.function_call_arguments.delta", item_id: "fc_1", delta: '{"docId"' }],
    [null, { type: "response.output_item.done", output_index: 1, item: call }],
    [null, { type: "response.completed", response: { output: [reasoning, call], usage: { input_tokens: 50, input_tokens_details: { cached_tokens: 20 }, output_tokens: 7 } } }],
  ]);
  const { deltas, result } = run(adapterFor("openai-responses"), stream);
  assert.equal(text(deltas), "Voy");
  assert.deepEqual(result.assistant, [reasoning, call]);
  assert.deepEqual(result.calls, [{ id: "call_9", name: "jav_get_state", args: { docId: "d1" } }]);
  assert.deepEqual(result.usage, { input: 30, cached: 20, output: 7 });
  const body = JSON.parse(adapterFor("openai-responses").request({ ...base, key: "sk-x1234567" }).body);
  assert.equal(body.store, false);
  assert.deepEqual(body.include, ["reasoning.encrypted_content"]);
  assert.equal(body.tools[0].strict, false);
  const [out] = adapterFor("openai-responses").toolResults([{ call: { id: "call_9", name: "jav_screenshot", args: {} }, ok: true, text: "img", images: [{ mediaType: "image/png", data: "QQ==" }] }]);
  assert.deepEqual(out, { type: "function_call_output", call_id: "call_9", output: [{ type: "input_text", text: "img" }, { type: "input_image", image_url: "data:image/png;base64,QQ==" }] });
});

test("Responses: response.failed y error", () => {
  assert.throws(() => run(adapterFor("openai-responses"), sse([[null, { type: "response.failed", response: { error: { code: "rate_limit_exceeded", message: "Too many" } } }]])), (e: unknown) => e instanceof ProviderError && e.kind === "rate");
  assert.throws(() => run(adapterFor("openai-responses"), sse([[null, { type: "error", code: "invalid_api_key", message: "bad key" }]])), (e: unknown) => e instanceof ProviderError && e.kind === "auth");
  assert.throws(() => run(adapterFor("openai-responses"), sse([[null, { type: "response.output_text.delta", delta: "a" }]])), /se cortó/);
});

// ── Gemini ──────────────────────────────────────────────────────────────

test("Gemini rechaza streams sin finalización y nunca ejecuta llamadas truncadas o bloqueadas", () => {
  for (const part of [{ text: "incompleto" }, { functionCall: { name: "jav_batch_design", args: { ops: [] } } }]) {
    assert.throws(() => run(adapterFor("gemini"), sse([[null, { candidates: [{ content: { parts: [part] } }] }]])), /incompleta/);
  }
  for (const finishReason of ["SAFETY", "MAX_TOKENS"]) {
    assert.throws(() => run(adapterFor("gemini"), sse([[null, { candidates: [{ content: { parts: [{ functionCall: { name: "jav_batch_design", args: {} } }] }, finishReason }] }]])), /no terminó/);
  }
});

test("Gemini: firma solo en la primera llamada en paralelo, partes intactas y uso", () => {
  const stream = sse([
    [null, { candidates: [{ content: { role: "model", parts: [{ text: "Vale, " }] } }] }],
    [null, { candidates: [{ content: { role: "model", parts: [{ text: "miro" }] } }] }],
    [null, { candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "jav_get_state", args: {} }, thoughtSignature: "SIG1" }, { functionCall: { name: "jav_get_nodes", args: { ids: ["a"] } } }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 120, cachedContentTokenCount: 20, candidatesTokenCount: 10, thoughtsTokenCount: 5, totalTokenCount: 135 } }],
  ]);
  const { deltas, result } = run(adapterFor("gemini"), stream, 9);
  assert.equal(text(deltas), "Vale, miro");
  assert.deepEqual(result.assistant, [{ role: "model", parts: [{ text: "Vale, miro" }, { functionCall: { name: "jav_get_state", args: {} }, thoughtSignature: "SIG1" }, { functionCall: { name: "jav_get_nodes", args: { ids: ["a"] } } }] }]);
  assert.equal(result.calls.length, 2);
  assert.equal(result.finish, "tool");
  assert.deepEqual(result.usage, { input: 100, cached: 20, output: 15 });
  // Sin id del modelo, la respuesta no inventa uno.
  const [resp] = adapterFor("gemini").toolResults(result.calls.map((call) => ({ call, ok: true, text: "r", images: [] }))) as [{ parts: { functionResponse: Record<string, unknown> }[] }];
  assert.deepEqual(resp.parts[0]!.functionResponse, { name: "jav_get_state", response: { result: "r" } });
});

test("Gemini: firma en una parte de texto vacía no se fusiona; error y bloqueo", () => {
  const stream = sse([[null, { candidates: [{ content: { parts: [{ text: "fin" }] } }] }], [null, { candidates: [{ content: { parts: [{ text: "", thoughtSignature: "S" }] }, finishReason: "STOP" }] }]]);
  const { result } = run(adapterFor("gemini"), stream);
  assert.deepEqual((result.assistant[0] as { parts: unknown[] }).parts, [{ text: "fin" }, { text: "", thoughtSignature: "S" }]);
  assert.equal(result.usage, null);
  assert.throws(() => run(adapterFor("gemini"), sse([[null, { error: { code: 429, message: "quota" } }]])), (e: unknown) => e instanceof ProviderError && e.kind === "rate");
  assert.throws(() => run(adapterFor("gemini"), sse([[null, { promptFeedback: { blockReason: "SAFETY" } }]])), (e: unknown) => e instanceof ProviderError && e.kind === "filter");
  assert.throws(() => run(adapterFor("gemini"), sse([[null, { candidates: [{ content: { parts: [] }, finishReason: "MALFORMED_FUNCTION_CALL" }] }]])), /no válida/);
});

test("Gemini: petición con parametersJsonSchema, ruta del modelo y cabecera de clave", () => {
  const req = adapterFor("gemini").request({ ...base, baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "models/gemini-3-pro", key: "AIzaSyTest-key-123456789" });
  assert.equal(req.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse");
  assert.equal(req.headers["x-goog-api-key"], "AIzaSyTest-key-123456789");
  const body = JSON.parse(req.body);
  assert.deepEqual(body.tools[0].functionDeclarations[0].parametersJsonSchema, { type: "object" });
  assert.equal(geminiModelPath("a/b c"), "models/a/b%20c");
});

test("redactSecrets: clave, prefijo, Bearer y cabeceras", () => {
  const key = "sk-or-v1-0123456789abcdef";
  const out = redactSecrets(`bad key ${key} / sk-or-v1-0123… / Authorization: Bearer abcdefghijkl / x-goog-api-key: AIzaXXXXXXXXXXXXXXXXXXXXXX`, [key]);
  assert.ok(!out.includes(key) && !out.includes("sk-or-v1-0123") && !out.includes("abcdefghijkl") && !out.includes("AIzaXXXX"), out);
  assert.ok(out.includes(REDACTED));
});
