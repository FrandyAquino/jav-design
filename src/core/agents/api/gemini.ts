/**
 * Gemini `generateContent` en streaming (`POST {base}/models/{modelo}:streamGenerateContent?alt=sse`, cabecera
 * `x-goog-api-key`). Referencia oficial (aistudio.google.com · api-reference/generate-content, nov. 2026): `Part` con
 * `text`, `inlineData`, `functionCall {id?, name, args}`, `functionResponse {id?, name, response, parts?}`, `thought`
 * y `thoughtSignature` opaca; herramientas en `tools[].functionDeclarations[]` con `parametersJsonSchema`;
 * `usageMetadata` con `promptTokenCount` (incluye la caché), `cachedContentTokenCount`, `candidatesTokenCount` y
 * `thoughtsTokenCount`. Firmas (guía de thought signatures): en llamadas en paralelo solo la primera `functionCall`
 * lleva firma y hay que devolver el turno del modelo **entero, en orden y sin mover, copiar ni inventar firmas**. Por
 * eso cada parte se guarda tal como llegó y solo se unen textos contiguos sin firma.
 */
import { clip, isObj, num, ProviderError, type CallResult, type FinishReason, type Native, type ProtocolAdapter, type StreamDelta, type ToolCall } from "./types.ts";

const FINISH: Record<string, FinishReason> = { STOP: "stop", MAX_TOKENS: "length", SAFETY: "filter", RECITATION: "filter", PROHIBITED_CONTENT: "filter", BLOCKLIST: "filter", SPII: "filter" };
const BAD_CALL = new Set(["MALFORMED_FUNCTION_CALL", "UNEXPECTED_TOOL_CALL", "TOO_MANY_TOOL_CALLS", "MISSING_THOUGHT_SIGNATURE"]);

/** Ruta del modelo: «gemini-3-pro» o «models/gemini-3-pro» → `models/gemini-3-pro`, cada segmento codificado. */
export function geminiModelPath(model: string): string {
  const bare = model.replace(/^models\//, "");
  return `models/${bare.split("/").map(encodeURIComponent).join("/")}`;
}

/** Quita lo que la API no admite en `parametersJsonSchema` (`$schema`). */
function cleanSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _s, ...rest } = schema;
  return rest;
}

export const geminiAdapter: ProtocolAdapter = {
  protocol: "gemini",
  request(i) {
    const body: Record<string, unknown> = { contents: i.history, systemInstruction: { parts: [{ text: i.system }] } };
    if (i.tools.length) body.tools = [{ functionDeclarations: i.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: cleanSchema(t.schema) })) }];
    if (i.explicitMaxOutput) body.generationConfig = { maxOutputTokens: i.maxOutputTokens };
    const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream" };
    if (i.key) headers["x-goog-api-key"] = i.key;
    return { url: `${i.baseUrl}/${geminiModelPath(i.model)}:streamGenerateContent?alt=sse`, headers, body: JSON.stringify(body) };
  },
  user(text, images) {
    return [{ role: "user", parts: [...images.map((img) => ({ inlineData: { mimeType: img.mediaType, data: img.data } })), { text }] }];
  },
  toolResults(results) {
    const parts = results.map((r) => ({
      functionResponse: {
        ...(r.call.id && !r.call.id.startsWith("jav-") ? { id: r.call.id } : {}),
        name: r.call.name,
        response: r.ok ? { result: r.text || "Hecho." } : { error: r.text || "Error." },
        ...(r.images.length ? { parts: r.images.map((img) => ({ inlineData: { mimeType: img.mediaType, data: img.data } })) } : {}),
      },
    }));
    return [{ role: "user", parts }];
  },
  parser() {
    const parts: Native[] = [];
    let text = "";
    let finish: string | null = null;
    let usage: CallResult["usage"] = null;
    let any = false;
    return {
      feed(ev) {
        let d: unknown;
        try {
          d = JSON.parse(ev.data);
        } catch {
          throw new ProviderError("stream", "el proveedor mandó un evento que no es JSON");
        }
        if (Array.isArray(d)) d = d[0];
        if (!isObj(d)) return [];
        if (isObj(d.error)) {
          const code = num(d.error.code);
          throw new ProviderError(code === 401 || code === 403 ? "auth" : code === 429 ? "rate" : "server", clip(String(d.error.message ?? "error del proveedor")));
        }
        any = true;
        const out: StreamDelta[] = [];
        if (isObj(d.promptFeedback) && typeof d.promptFeedback.blockReason === "string") throw new ProviderError("filter", `el proveedor bloqueó el mensaje (${clip(d.promptFeedback.blockReason, 40)})`);
        if (isObj(d.usageMetadata)) {
          const u = d.usageMetadata;
          const prompt = num(u.promptTokenCount);
          const cached = num(u.cachedContentTokenCount);
          const cand = num(u.candidatesTokenCount);
          const thoughts = num(u.thoughtsTokenCount);
          usage = {
            input: prompt === null ? null : Math.max(0, prompt - (cached ?? 0)),
            cached,
            output: cand === null && thoughts === null ? null : (cand ?? 0) + (thoughts ?? 0),
          };
        }
        const cand = Array.isArray(d.candidates) && isObj(d.candidates[0]) ? d.candidates[0] : null;
        if (!cand) return out;
        if (typeof cand.finishReason === "string" && cand.finishReason) finish = cand.finishReason;
        const content = isObj(cand.content) ? cand.content : {};
        for (const raw of Array.isArray(content.parts) ? content.parts : []) {
          if (!isObj(raw)) continue;
          if (parts.length >= 4096) throw new ProviderError("stream", "la respuesta del proveedor tiene demasiadas partes");
          const part = { ...raw };
          const last = parts.at(-1);
          const plainText = typeof part.text === "string" && part.thoughtSignature === undefined && Object.keys(part).every((k) => k === "text" || k === "thought");
          if (typeof part.text === "string" && part.thought !== true) {
            text += part.text;
            if (part.text) out.push({ type: "text", text: part.text });
          }
          if (isObj(part.functionCall)) out.push({ type: "tool", id: String(part.functionCall.id ?? ""), name: String(part.functionCall.name ?? "") });
          // Solo se unen textos contiguos sin firma y del mismo tipo (pensamiento o no): el resto, tal cual.
          if (plainText && last && typeof last.text === "string" && last.thoughtSignature === undefined && (last.thought === true) === (part.thought === true) && Object.keys(last).every((k) => k === "text" || k === "thought")) {
            last.text = last.text + (part.text as string);
          } else parts.push(part);
        }
        return out;
      },
      finish(): CallResult {
        if (!any) throw new ProviderError("stream", "la respuesta del proveedor llegó vacía");
        if (!finish) throw new ProviderError("stream", "la respuesta del proveedor llegó incompleta");
        if (finish && BAD_CALL.has(finish)) throw new ProviderError("request", `el modelo generó una llamada a herramienta no válida (${finish})`);
        if (!Object.hasOwn(FINISH, finish)) throw new ProviderError("stream", "la respuesta del proveedor no terminó correctamente");
        const calls: ToolCall[] = [];
        parts.forEach((p, i) => {
          if (!isObj(p.functionCall)) return;
          const fc = p.functionCall;
          const args = fc.args === undefined ? {} : fc.args;
          const ok = isObj(args);
          calls.push({
            id: typeof fc.id === "string" && fc.id ? fc.id : `jav-${i}`,
            name: String(fc.name ?? ""),
            args: ok ? (args as Record<string, unknown>) : null,
            ...(ok ? {} : { argsError: "los argumentos no son un objeto JSON" }),
          });
        });
        if (calls.length && finish !== "STOP") throw new ProviderError(FINISH[finish] === "filter" ? "filter" : "stream", "la respuesta con herramientas no terminó correctamente");
        return {
          text,
          calls,
          assistant: parts.length ? [{ role: "model", parts }] : [],
          usage,
          finish: calls.length ? "tool" : (FINISH[finish ?? ""] ?? "other"),
        };
      },
    };
  },
};
