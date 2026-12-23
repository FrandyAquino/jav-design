import { z } from "zod";
import {
  TeamLaunchSchema,
  TeamTaskSchema,
  TeamMessageSchema,
  type TeamState,
} from "./team.ts";
export const MAX_TEAM_MESSAGES = 200;
export const MAX_TEAM_DECISIONS = 280;
/** Solo datos persistidos; nunca procesos ni permisos ejecutables restaurados. */
export const TeamStateSchema = z
  .object({
    id: z.string().regex(/^team-[a-f0-9-]{36}$/),
    objective: TeamLaunchSchema.shape.objective,
    target: TeamLaunchSchema.shape.target,
    options: TeamLaunchSchema.shape.options,
    phase: z.enum([
      "planning",
      "working",
      "reviewing",
      "completed",
      "blocked",
      "stopped",
      "interrupted",
      "failed",
    ]),
    generation: z.number().int().nonnegative(),
    round: z.number().int().min(0).max(6),
    planRound: z.number().int().min(1).max(6).optional(),
    tasks: z
      .array(
        TeamTaskSchema.extend({
          state: z.enum([
            "pending",
            "running",
            "waiting",
            "blocked",
            "reviewing",
            "completed",
            "failed",
          ]),
          attempts: z.number().int().min(0).max(4),
          participantId: z.string().optional(),
          result: z.string().max(100000).optional(),
          error: z.string().max(100000).optional(),
        }),
      )
      .max(24),
    participants: z
      .array(
        z
          .object({
            id: z.string().regex(/^member-[a-f0-9-]{36}$/),
            name: z.string().min(1).max(60),
            color: z.number().int().min(0).max(5),
            role: z.enum(["coordinator", "worker", "reviewer"]),
            provider: z.enum(["codex", "claude", "api"]),
            threadId: z.string().max(128).optional(),
            taskId: z.string().max(128).optional(),
            activity: z.enum(["working", "reading", "editing", "waiting", "idle"]),
          })
          .strict(),
      )
      .min(1)
      .max(6),
    decisions: z.array(TeamMessageSchema.shape.text).max(MAX_TEAM_DECISIONS),
    messages: z
      .array(
        TeamMessageSchema.extend({
          id: z.number().int().positive(),
          from: z.string().max(128),
          at: z.string().max(40),
        }),
      )
      .max(MAX_TEAM_MESSAGES),
    summary: z.string().max(4000).optional(),
    error: z.string().max(100000).optional(),
    createdAt: z.string().max(40),
    updatedAt: z.string().max(40),
    usage: z
      .object({
        inputTokens: z.number().finite().nonnegative(),
        outputTokens: z.number().finite().nonnegative(),
        costUsd: z.number().finite().nonnegative(),
        costKnown: z.boolean(),
      })
      .strict(),
    checkpoint: z
      .object({
        changed: z.number().int().nonnegative(),
        reverted: z.boolean(),
      })
      .strict(),
  })
  .strict() satisfies z.ZodType<TeamState>;
