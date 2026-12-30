/**
 * Messages API de Anthropic y endpoints compatibles (`POST {base}/messages`, `stream: true`). Comprobado contra la
 * documentación oficial (platform.claude.com · streaming y handle-tool-calls, nov. 2026): eventos `message_start`,
 * `content_block_start/delta/stop`, `message_delta` (su `usage` es **acumulado**), `message_stop`, `ping` y `error`;
 * deltas `text_delta`, `input_json_delta`, `thinking_delta` y `signature_delta`. Los bloques `thinking` y
 * `redacted_thinking` se guardan completos con su firma; los de tipo desconocido, tal como llegaron.
 */
import { clip, isObj, num, parseArgs, ProviderError, type CallResult, type FinishReason, type Native, type ProtocolAdapter, type StreamDelta, type ToolCall } from "./types.ts";

/** Versión de la API: la de 2023-06-01 la aceptan Anthropic (con este cuerpo) y los compatibles. */
export const ANTHROPIC_VERSION = "2023-06-01";

type Block = Record<string, unknown> & { type: string };

const STOP: Record<string, FinishReason> = { end_turn: "stop", stop_sequence: "stop", tool_use: "tool", max_tokens: "length", refusal: "filter", pause_turn: "other" };

function errorKind(type: string) {
  if (type === "authentication_error" || type === "permission_error") return "auth" as const;
  if (type === "rate_limit_error") return "rate" as const;
  if (type === "invalid_request_error" || type === "not_found_error" || type === "request_too_large") return "request" as const;
  return "server" as const;
}

export const anthropicAdapter: ProtocolAdapter = {
  protocol: "anthropic",
  request(i) {
    const body: Record<string, unknown> = { model: i.model, max_tokens: i.maxOutputTokens, system: i.system, messages: i.history, stream: true };
    if (i.tools.length) body.tools = i.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
    const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream", "anthropic-version": ANTHROPIC_VERSION };
    if (i.key) headers["x-api-key"] = i.key;
    return { url: `${i.baseUrl}/messages`, headers, body: JSON.stringify(body) };
  },
  user(text, images) {
    const content: Native[] = images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } }));
    content.push({ type: "text", text });
    return [{ role: "user", content }];
  },
  toolResults(results) {
    // Los `tool_result` van primero y juntos en un único mensaje del usuario.
    const content = results.map((r) => ({
      type: "tool_result",
      tool_use_id: r.call.id,
      content: [
        { type: "text", text: r.text || (r.ok ? "Hecho." : "Error.") },
        ...r.images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } })),
      ],
      ...(r.ok ? {} : { is_error: true }),
    }));
    return [{ role: "user", content }];
  },
  parser() {
    const blocks: (Block | undefined)[] = [];
    const json = new Map<number, string>();
    const usage = { input: null as number | null, cached: null as number | null, output: null as number | null };
    let stop: string | null = null;
    let started = false;
    let stopped = false;
    const readUsage = (u: unknown) => {
      if (!isObj(u)) return;
      const input = num(u.input_tokens);
      const read = num(u.cache_read_input_tokens);
      const write = num(u.cache_creation_input_tokens);
      const out = num(u.output_tokens);
      if (input !== null) usage.input = input;
      if (read !== null || write !== null) usage.cached = (read ?? 0) + (write ?? 0);
      if (out !== null) usage.output = out;
    };
    return {
      feed(ev) {
        let d: unknown;
        try {
          d = JSON.parse(ev.data);
        } catch {
          throw new ProviderError("stream", "el proveedor mandó un evento que no es JSON");
        }
        if (!isObj(d)) return [];
        const out: StreamDelta[] = [];
        switch (d.type) {
          case "message_start":
            started = true;
            if (isObj(d.message)) readUsage(d.message.usage);
            break;
          case "content_block_start": {
            const index = num(d.index);
            if (index === null || !isObj(d.content_block) || typeof d.content_block.type !== "string") break;
            const b = { ...(d.content_block as Block) };
            if (b.type === "tool_use") {
              b.input = {};
              out.push({ type: "tool", id: String(b.id ?? ""), name: String(b.name ?? "") });
            }
            blocks[index] = b;
            break;
          }
          case "content_block_delta": {
            const index = num(d.index);
            const b = index === null ? undefined : blocks[index];
            const delta = d.delta;
            if (!b || !isObj(delta)) break;
            if (delta.type === "text_delta" && typeof delta.text === "string") {
              b.text = String(b.text ?? "") + delta.text;
              out.push({ type: "text", text: delta.text });
            } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
              json.set(index!, (json.get(index!) ?? "") + delta.partial_json);
              out.push({ type: "args", index: index!, name: String(b.name ?? ""), json: json.get(index!)! });
            } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
              b.thinking = String(b.thinking ?? "") + delta.thinking;
            } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
              b.signature = String(b.signature ?? "") + delta.signature;
            }
            break;
          }
          case "message_delta":
            if (isObj(d.delta) && typeof d.delta.stop_reason === "string") stop = d.delta.stop_reason;
            readUsage(d.usage);
            break;
          case "message_stop":
            stopped = true;
            break;
          case "error": {
            const e = isObj(d.error) ? d.error : {};
            throw new ProviderError(errorKind(String(e.type ?? "")), clip(String(e.message ?? "error del proveedor")));
          }
        }
        return out;
      },
      finish(): CallResult {
        if (!started || !stopped) throw new ProviderError("stream", "la respuesta del proveedor se cortó antes de terminar");
        const calls: ToolCall[] = [];
        const content: Native[] = [];
        let text = "";
        blocks.forEach((b, index) => {
          if (!b) return;
          if (b.type === "tool_use") {
            const parsed = parseArgs(json.get(index) ?? "");
            // En la conversación, siempre un objeto (la API rechaza otra cosa); el error vuelve en el resultado.
            b.input = parsed.args ?? {};
            calls.push({ id: String(b.id ?? ""), name: String(b.name ?? ""), args: parsed.args, ...(parsed.argsError ? { argsError: parsed.argsError } : {}) });
          }
          if (b.type === "text") text += String(b.text ?? "");
          content.push(b);
        });
        const any = usage.input !== null || usage.cached !== null || usage.output !== null;
        return {
          text,
          calls,
          assistant: content.length ? [{ role: "assistant", content }] : [],
          usage: any ? usage : null,
          finish: STOP[stop ?? ""] ?? (calls.length ? "tool" : "other"),
        };
      },
    };
  },
};
