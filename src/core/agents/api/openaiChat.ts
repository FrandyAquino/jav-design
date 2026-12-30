/**
 * Chat Completions (`POST {base}/chat/completions`, `stream: true`) para OpenRouter y endpoints compatibles con
 * OpenAI (Ollama, LM Studio, vLLM…). OpenRouter (documentación oficial, nov. 2026): comentarios SSE
 * `: OPENROUTER PROCESSING` (los ignora `sse.ts`), un último trozo con `usage` (y `usage.cost`) antes de `[DONE]`, y
 * errores a mitad del stream con `error` en el nivel superior y `finish_reason: "error"` con HTTP 200. Las llamadas a
 * herramientas llegan troceadas en `delta.tool_calls[]` por `index`. `reasoning_details` se concatena en orden y se
 * devuelve completo en el mensaje del asistente (lo exige OpenRouter para seguir tras las herramientas).
 *
 * Nota: OpenAI documenta que sus modelos GPT-6 Astra y GPT-6.1 Sol no admiten herramientas por Chat Completions; para
 * ellos está el perfil «OpenAI (Responses)».
 */
import { clip, isObj, num, parseArgs, ProviderError, type CallResult, type FinishReason, type Native, type ProtocolAdapter, type StreamDelta, type ToolCall } from "./types.ts";

const FINISH: Record<string, FinishReason> = { stop: "stop", tool_calls: "tool", function_call: "tool", length: "length", content_filter: "filter" };
const dataUrl = (img: { mediaType: string; data: string }) => `data:${img.mediaType};base64,${img.data}`;

/** Une un fragmento de `reasoning_details` al anterior si es la continuación del mismo bloque (mismo tipo e índice). */
function mergeReasoning(list: Record<string, unknown>[], part: Record<string, unknown>) {
  const last = list.at(-1);
  if (last && last.type === part.type && part.index !== undefined && last.index === part.index) {
    for (const k of ["text", "summary"] as const) if (typeof part[k] === "string") last[k] = String(last[k] ?? "") + (part[k] as string);
    for (const k of ["signature", "data", "id", "format"] as const) if (part[k] !== undefined && part[k] !== null) last[k] = part[k];
    return;
  }
  list.push({ ...part });
}

export const openaiChatAdapter: ProtocolAdapter = {
  protocol: "openai-chat",
  request(i) {
    const body: Record<string, unknown> = {
      model: i.model,
      messages: [{ role: "system", content: i.system }, ...i.history],
      stream: true,
      // OpenAI y los compatibles solo mandan el uso con esto; en OpenRouter no hace falta (y no estorba).
      stream_options: { include_usage: true },
    };
    if (i.tools.length) body.tools = i.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
    if (i.explicitMaxOutput) body.max_tokens = i.maxOutputTokens;
    const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream" };
    if (i.key) headers.authorization = `Bearer ${i.key}`;
    return { url: `${i.baseUrl}/chat/completions`, headers, body: JSON.stringify(body) };
  },
  user(text, images) {
    if (!images.length) return [{ role: "user", content: text }];
    return [{ role: "user", content: [...images.map((img) => ({ type: "image_url", image_url: { url: dataUrl(img) } })), { type: "text", text }] }];
  },
  toolResults(results) {
    const out: Native[] = results.map((r) => ({ role: "tool", tool_call_id: r.call.id, content: r.text || (r.ok ? "Hecho." : "Error.") }));
    // Un mensaje `tool` solo lleva texto: las capturas van detrás en un mensaje del usuario, citando la llamada.
    const withImages = results.filter((r) => r.images.length);
    if (withImages.length) {
      out.push({
        role: "user",
        content: withImages.flatMap((r) => [
          { type: "text", text: `[Imagen devuelta por ${r.call.name} (${r.call.id})]` },
          ...r.images.map((img) => ({ type: "image_url", image_url: { url: dataUrl(img) } })),
        ]),
      });
    }
    return out;
  },
  parser() {
    let text = "";
    const calls: { id: string; name: string; args: string }[] = [];
    const reasoning: Record<string, unknown>[] = [];
    let reasoningText = "";
    let finish: string | null = null;
    let usage: CallResult["usage"] = null;
    let done = false;
    let any = false;
    return {
      feed(ev) {
        if (ev.data.trim() === "[DONE]") {
          done = true;
          return [];
        }
        let d: unknown;
        try {
          d = JSON.parse(ev.data);
        } catch {
          throw new ProviderError("stream", "el proveedor mandó un evento que no es JSON");
        }
        if (!isObj(d)) return [];
        any = true;
        if (d.error !== undefined && d.error !== null) {
          const e = d.error;
          const msg = isObj(e) && typeof e.message === "string" ? e.message : typeof e === "string" ? e : "error del proveedor";
          const code = isObj(e) ? num(e.code) : null;
          throw new ProviderError(code === 401 || code === 403 ? "auth" : code === 429 ? "rate" : "server", clip(msg));
        }
        const out: StreamDelta[] = [];
        if (isObj(d.usage)) {
          const u = d.usage;
          const prompt = num(u.prompt_tokens);
          const details = isObj(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
          const cachedRead = num(details.cached_tokens);
          const cachedWrite = num(details.cache_write_tokens);
          const cached = cachedRead === null && cachedWrite === null ? null : (cachedRead ?? 0) + (cachedWrite ?? 0);
          const cost = num(u.cost);
          usage = {
            // `prompt_tokens` incluye la caché leída; la escrita, según OpenRouter, también es entrada del prompt.
            input: prompt === null ? null : Math.max(0, prompt - (cached ?? 0)),
            cached,
            output: num(u.completion_tokens),
            ...(cost !== null ? { costUsd: cost } : {}),
          };
        }
        const choice = Array.isArray(d.choices) && isObj(d.choices[0]) ? d.choices[0] : null;
        if (!choice) return out;
        if (typeof choice.finish_reason === "string") {
          if (choice.finish_reason === "error") throw new ProviderError("server", "el proveedor cortó la respuesta con un error");
          finish = choice.finish_reason;
        }
        const delta = isObj(choice.delta) ? choice.delta : {};
        if (typeof delta.content === "string" && delta.content) {
          text += delta.content;
          out.push({ type: "text", text: delta.content });
        }
        if (typeof delta.reasoning === "string") reasoningText += delta.reasoning;
        if (Array.isArray(delta.reasoning_details)) for (const r of delta.reasoning_details) if (isObj(r)) mergeReasoning(reasoning, r);
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            if (!isObj(tc)) continue;
            const index = num(tc.index) ?? calls.length;
            if (index > 127) throw new ProviderError("stream", "demasiadas llamadas a herramientas en una respuesta");
            const fn = isObj(tc.function) ? tc.function : {};
            let c = calls[index];
            if (!c) {
              c = calls[index] = { id: "", name: "", args: "" };
            }
            if (typeof tc.id === "string" && tc.id) c.id = tc.id;
            if (typeof fn.name === "string" && fn.name) {
              const first = !c.name;
              c.name += fn.name;
              if (first) out.push({ type: "tool", id: c.id, name: c.name });
            }
            if (typeof fn.arguments === "string") {
              c.args += fn.arguments;
              if (c.name && fn.arguments) out.push({ type: "args", index, name: c.name, json: c.args });
            }
          }
        }
        return out;
      },
      finish(): CallResult {
        if (!any || (!done && finish === null)) throw new ProviderError("stream", "la respuesta del proveedor se cortó antes de terminar");
        const parsed: ToolCall[] = [];
        const toolCalls: Native[] = [];
        calls.forEach((c, i) => {
          if (!c) return;
          const id = c.id || `call_${i}`;
          const p = parseArgs(c.args);
          parsed.push({ id, name: c.name, args: p.args, ...(p.argsError ? { argsError: p.argsError } : {}) });
          toolCalls.push({ id, type: "function", function: { name: c.name, arguments: c.args } });
        });
        const message: Native = { role: "assistant", content: text || null };
        if (toolCalls.length) message.tool_calls = toolCalls;
        if (reasoning.length) message.reasoning_details = reasoning;
        else if (reasoningText) message.reasoning = reasoningText;
        return {
          text,
          calls: parsed,
          assistant: text || toolCalls.length || reasoning.length ? [message] : [],
          usage,
          finish: FINISH[finish ?? ""] ?? (parsed.length ? "tool" : "stop"),
        };
      },
    };
  },
};
