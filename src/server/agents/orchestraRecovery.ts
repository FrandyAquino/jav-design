import { z } from "zod";
import { createHash } from "node:crypto";
import { parseLaunchSpec, parseThreadGroup } from "../../core/agents/group.ts";
import { groupSettings, parseSettings } from "../../core/agents/settings.ts";
import type { PreparedMember } from "./launcher.ts";
import type { ChatThread } from "../../core/agents/chat.ts";

export type OrchestraRecoveryInfo = NonNullable<ChatThread["orchestraRecovery"]>;
export const recoveryHash = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const id = z.string().min(1).max(1000);
const memberSchema = z.object({
  index: z.number().int().min(0).max(5), provider: z.enum(["claude", "codex", "api"]), settings: z.unknown(), group: z.unknown(),
  name: z.string().min(1).max(100), brief: z.string().max(500_000), task: z.string().max(500_000),
  review: z.number().int().min(0).max(5), withSelection: z.boolean().optional(), attachments: z.array(z.unknown()).max(6).optional(),
}).strict();

export function recoverMember(raw: unknown, groupId: string, docId: string): PreparedMember {
  const parsed = memberSchema.parse(raw);
  const group = parseThreadGroup(parsed.group);
  if (!group || group.id !== groupId || group.docId !== docId) throw new Error("Identidad de variación guardada inválida");
  return { ...parsed, group, settings: groupSettings(parseSettings(parsed.provider, parsed.settings)) } as PreparedMember;
}

export const orchestraStateSchema = z.object({
  version: z.literal(1),
  leads: z.array(z.object({
    groupId: id, leadId: z.string().max(1000), spec: z.unknown().transform(raw => parseLaunchSpec(raw)), raw: z.record(z.string(), z.unknown()),
    origin: z.enum(["editor", "mcp"]), options: z.object({ by: z.string().optional(), docId: id }).strict(),
    phase: z.enum(["plan", "directions", "work", "review", "fixing", "done"]), attempts: z.number().int().min(0).max(2),
    awaiting: z.boolean(), sawRunning: z.boolean(), plan: z.unknown().optional(), directions: z.unknown().optional(),
    retried: z.array(id).max(6), launched: z.boolean(), sending: z.boolean(), effect: z.enum(["launch", "submit"]).optional(), cancelOnly: z.literal(true).optional(),
  }).strict()).max(30),
  sequences: z.array(z.object({
    groupId: id, docId: id, queue: z.array(z.unknown()).max(6), reserved: z.array(z.string()).max(6), launching: z.boolean(),
    done: z.array(z.object({ label: z.string(), threadId: id }).strict()).max(6),
    hashes: z.record(z.string(), z.string().length(64)), inFlight: id.optional(),
  }).strict()).max(30),
}).strict();
