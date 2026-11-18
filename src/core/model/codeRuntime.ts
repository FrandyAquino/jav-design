import { z } from "zod";
import { CODE_LIMITS } from "./codeLayer.ts";
const coordinate = z.number().finite().min(0).max(CODE_LIMITS.maxSide);
export const CodeInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("click"), x: coordinate, y: coordinate }).strict(),
  z.object({ type: z.literal("move"), x: coordinate, y: coordinate }).strict(),
  z.object({ type: z.literal("wheel"), x: coordinate, y: coordinate, deltaX: z.number().finite().min(-1920).max(1920), deltaY: z.number().finite().min(-1920).max(1920) }).strict(),
  z.object({ type: z.literal("text"), text: z.string().max(4096) }).strict(),
  z.object({ type: z.literal("key"), key: z.enum(["Enter", "Space", "Tab", "Backspace", "Delete", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]), shift: z.boolean().optional() }).strict(),
]);
export type CodeInput = z.infer<typeof CodeInputSchema>;
export const CodeResultSchema = z.object({
  docId: z.string().max(256), id: z.string().max(256), kind: z.enum(["react", "generator"]),
  width: z.number().int().min(1).max(CODE_LIMITS.maxSide), height: z.number().int().min(1).max(CODE_LIMITS.maxSide),
  src: z.string().max(4 * Math.ceil(CODE_LIMITS.imageBytes / 3) + 22).startsWith("data:image/png;base64,").optional(),
  sessionId: z.string().max(128).optional(), saved: z.boolean(), stopped: z.boolean().optional(),
}).strict();
export type CodeResult = z.infer<typeof CodeResultSchema>;
