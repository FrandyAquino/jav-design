/**
 * OpenAI Responses (`POST {base}/responses`, `stream: true`, `store: false`). Documentación oficial (nov. 2026):
 * GPT-6 Astra y GPT-6.1 Sol exigen Responses para herramientas; las llamadas son elementos `function_call`
 * (`call_id`, `name`, `arguments` JSON) y los resultados `function_call_output` (`output` texto o lista con
 * imágenes). Sin estado en el servidor, cada elemento de salida (también `reasoning`, con su `encrypted_content`) se
 * reenvía tal cual. Eventos: `response.output_text.delta`, `response.output_item.added/done`,
 * `response.completed` (con `usage`), `response.incomplete`, `response.failed` y `error`.
 */
import { clip, isObj, num, parseArgs, ProviderError, type CallResult, type Native, type ProtocolAdapter, type StreamDelta, type ToolCall } from "./types.ts";

const dataUrl = (img: { mediaType: string; data: string }) => `data:${img.mediaType};base64,${img.data}`;

function codeKind(code: string) {
  if (/auth|key|permission/i.test(code)) return "auth" as const;
  if (/rate|quota/i.test(code)) return "rate" as const;
  if (/invalid|not_found|unsupported/i.test(code)) return "request" as const;
  return "server" as const;
}

export const openaiResponsesAdapter: ProtocolAdapter = {
  protocol: "openai-responses",
  request(i) {
    const body: Record<string, unknown> = {
      model: i.model,
      instructions: i.system,
      input: i.history,
      stream: true,
      store: false,
      include: ["reasoning.encrypted_content"],
    };
    if (i.tools.length) body.tools = i.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.schema, strict: false }));
    if (i.explicitMaxOutput) body.max_output_tokens = i.maxOutputTokens;
    const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream" };
    if (i.key) headers.authorization = `Bearer ${i.key}`;
    return { url: `${i.baseUrl}/responses`, headers, body: JSON.stringify(body) };
  },
  user(text, images) {
    return [{ role: "user", content: [...images.map((img) => ({ type: "input_image", image_url: dataUrl(img) })), { type: "input_text", text }] }];
  },
  toolResults(results) {
    return results.map((r) => {
      const text = r.text || (r.ok ? "Hecho." : "Error.");
      const output = r.images.length ? [{ type: "input_text", text }, ...r.images.map((img) => ({ type: "input_image", image_url: dataUrl(img) }))] : text;
      return { type: "function_call_output", call_id: r.call.id, output };
    });
  },
  parser() {
    const items: (Native | undefined)[] = [];
    let text = "";
    let final: Native[] | null = null;
    let usage: CallResult["usage"] = null;
    let incomplete: string | null = null;
    let completed = false;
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
          case "response.output_text.delta":
            if (typeof d.delta === "string") {
              text += d.delta;
              out.push({ type: "text", text: d.delta });
            }
            break;
          case "response.output_item.added":
            if (isObj(d.item) && d.item.type === "function_call") out.push({ type: "tool", id: String(d.item.call_id ?? ""), name: String(d.item.name ?? "") });
            break;
          case "response.output_item.done": {
            const index = num(d.output_index);
            if (index !== null && index < 512 && isObj(d.item)) items[index] = d.item;
            break;
          }
          case "response.completed":
          case "response.incomplete": {
            completed = true;
            const r = isObj(d.response) ? d.response : {};
            if (Array.isArray(r.output)) final = r.output.filter(isObj);
            if (d.type === "response.incomplete") incomplete = isObj(r.incomplete_details) ? String(r.incomplete_details.reason ?? "") : "";
            if (isObj(r.usage)) {
              const u = r.usage;
              const input = num(u.input_tokens);
              const cached = isObj(u.input_tokens_details) ? num(u.input_tokens_details.cached_tokens) : null;
              const cost = num(u.cost);
              usage = { input: input === null ? null : Math.max(0, input - (cached ?? 0)), cached, output: num(u.output_tokens), ...(cost !== null ? { costUsd: cost } : {}) };
            }
            break;
          }
          case "response.failed": {
            const r = isObj(d.response) ? d.response : {};
            const e = isObj(r.error) ? r.error : {};
            throw new ProviderError(codeKind(String(e.code ?? "")), clip(String(e.message ?? "la respuesta falló")));
          }
          case "error":
            throw new ProviderError(codeKind(String(d.code ?? "")), clip(String(d.message ?? "error del proveedor")));
        }
        return out;
      },
      finish(): CallResult {
        if (!completed) throw new ProviderError("stream", "la respuesta del proveedor se cortó antes de terminar");
        const output = final && final.length ? final : items.filter((x): x is Native => !!x);
        const calls: ToolCall[] = [];
        let fullText = "";
        for (const item of output) {
          if (item.type === "function_call") {
            const p = parseArgs(typeof item.arguments === "string" ? item.arguments : "");
            calls.push({ id: String(item.call_id ?? ""), name: String(item.name ?? ""), args: p.args, ...(p.argsError ? { argsError: p.argsError } : {}) });
          } else if (item.type === "message" && Array.isArray(item.content)) {
            for (const c of item.content) if (isObj(c) && c.type === "output_text" && typeof c.text === "string") fullText += c.text;
          }
        }
        return {
          text: fullText || text,
          calls,
          assistant: output,
          usage,
          finish: incomplete !== null ? (incomplete === "content_filter" ? "filter" : "length") : calls.length ? "tool" : "stop",
        };
      },
    };
  },
};
