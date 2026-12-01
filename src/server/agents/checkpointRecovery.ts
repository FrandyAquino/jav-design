import { z } from "zod";
import { createHash } from "node:crypto";
import { nodeHeadSchemas, ThemeAxisSchema, VariableSchema } from "../../core/model/schema.ts";
import { CommentThreadSchema } from "../../core/model/comments.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { MAX_REVERT_UNITS, type RevertRecord } from "../../core/operations/revert.ts";

export const checkpointHash = (doc: JavDocument): string => createHash("sha256").update(JSON.stringify(doc)).digest("hex");
const text = z.string().max(1000);
const index = z.number().int().min(0);
const unit = <T extends z.ZodType>(value: T) => z.object({ base: value.nullable(), last: value.nullable(), moved: z.literal(true).optional(), interleaved: z.literal(true).optional() }).strict();
const entries = <T extends z.ZodType>(value: T) => z.array(z.tuple([text, value])).max(MAX_REVERT_UNITS).refine(list => new Set(list.map(([key]) => key)).size === list.length);
const node = z.object({ props: nodeHeadSchemas().runtime, hasChildren: z.boolean(), page: text, parent: text.nullable(), index }).strict();
const axis = z.object({ axis: ThemeAxisSchema, index }).strict();
const page = z.object({ props: z.object({ id: text, name: text }).passthrough(), index }).strict();
const recordSchema = z.object({
  nodes: entries(unit(node)), variables: entries(unit(VariableSchema)), themes: entries(unit(axis)), pages: entries(unit(page)),
  comments: entries(unit(CommentThreadSchema)),
  tooBig: z.boolean(), guardOrder: z.literal(true).optional(), orders: entries(z.array(text)).optional(),
  brand: z.object({ last: z.object({ variables: z.record(z.string(), VariableSchema), mode: axis.nullable() }), interleaved: z.literal(true).optional() }).optional(),
}).strict();

export function encodeCheckpoint(rec: RevertRecord): unknown {
  return { ...rec, nodes: [...rec.nodes], variables: [...rec.variables], themes: [...rec.themes], pages: [...rec.pages], comments: [...rec.comments], ...(rec.orders ? { orders: [...rec.orders] } : {}) };
}

export function decodeCheckpoint(raw: unknown): RevertRecord {
  const data = recordSchema.parse(raw);
  const size = data.nodes.length + data.variables.length + data.themes.length + data.pages.length + data.comments.length;
  if (size > MAX_REVERT_UNITS) throw new Error("Punto de control demasiado grande");
  return { ...data, nodes: new Map(data.nodes), variables: new Map(data.variables), themes: new Map(data.themes), pages: new Map(data.pages), comments: new Map(data.comments), ...(data.orders ? { orders: new Map(data.orders) } : {}) } as RevertRecord;
}

export const savedCheckpointSchema = z.object({
  id: text, threadId: text, task: index, itemId: index, docId: text, docName: text, agentName: text,
  signatures: z.array(text).min(1).max(4), rec: z.unknown(), state: z.enum(["open", "ready", "reverted"]),
  writers: entries(text), changed: z.number().nullable(),
  intent: z.object({ before: z.string().length(64), after: z.string().length(64) }).strict().optional(),
}).strict();

export const savedCheckpointsSchema = z.object({ version: z.literal(1), points: z.array(savedCheckpointSchema).max(1500) }).strict();
