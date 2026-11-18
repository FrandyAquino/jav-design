import { CodeResultSchema } from "../../core/model/codeRuntime.ts";

export function codeToolResult(raw: unknown): { content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] } {
  const { src, ...metadata } = CodeResultSchema.parse(raw);
  return { content: [
    { type: "text", text: JSON.stringify(metadata, null, 1) },
    ...(src ? [{ type: "image" as const, data: src.slice("data:image/png;base64,".length), mimeType: "image/png" }] : []),
  ] };
}
