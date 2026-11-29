import { z } from "zod";

export const MAX_GUIDES = 200;
export const GUIDE_LIMIT = 1_000_000;
const GuideSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).refine((id) => !["__proto__", "constructor", "prototype"].includes(id)),
  axis: z.enum(["x", "y"]),
  position: z.number().min(-GUIDE_LIMIT).max(GUIDE_LIMIT),
}).strict();
export const GuidesSchema = z.array(GuideSchema).max(MAX_GUIDES).refine((guides) => new Set(guides.map((g) => g.id)).size === guides.length, "ids de guía repetidos");
const GuideChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), guide: GuideSchema }).strict(),
  z.object({ action: z.literal("set"), guide: GuideSchema }).strict(),
  z.object({ action: z.literal("remove"), id: GuideSchema.shape.id }).strict(),
  z.object({ action: z.literal("offset"), id: GuideSchema.shape.id, delta: z.number().min(-GUIDE_LIMIT).max(GUIDE_LIMIT) }).strict(),
]);
export type GuideChange = z.infer<typeof GuideChangeSchema>;

/** Cambios por identidad sobre el estado vigente: no sobrescriben guías de otros editores. */
export function changeGuides(guides: ManualGuide[], raw: unknown): ManualGuide[] {
  const parsed = GuideChangeSchema.safeParse(raw);
  if (!parsed.success) throw new Error("guideChange: cambio de guía no válido");
  const change = parsed.data;
  const id = "guide" in change ? change.guide.id : change.id;
  const exists = guides.some((g) => g.id === id);
  if (change.action === "add" && exists) throw new Error("la guía ya existe");
  if (change.action !== "add" && !exists) throw new Error("la guía ya no existe");
  const next = change.action === "add" ? [...guides, change.guide] : change.action === "remove" ? guides.filter((g) => g.id !== id) :
    guides.map((g) => g.id !== id ? g : change.action === "set" ? change.guide : { ...g, position: g.position + change.delta });
  const result = GuidesSchema.safeParse(next);
  if (!result.success) throw new Error("guides: máximo 200 guías y posiciones entre −1000000 y 1000000");
  return result.data;
}

export const ColumnsSchema = z.object({
  count: z.number().int().min(1).max(64),
  margin: z.number().min(0).max(100000),
  gap: z.number().min(0).max(100000),
}).strict();
export type ManualGuide = z.infer<typeof GuidesSchema>[number];
export type ColumnGrid = z.infer<typeof ColumnsSchema>;

/** Las columnas no son layout: solo describen una ayuda visual sobre un frame. */
export function columnWidth(width: number, grid: ColumnGrid): number | null {
  const available = width - 2 * grid.margin - (grid.count - 1) * grid.gap;
  return Number.isFinite(available) && available > 0 ? available / grid.count : null;
}

export function precisionPropProblem(type: string, props: Record<string, unknown>): string | null {
  return props.columns != null && type !== "frame" ? "columns solo se admite en frames" : null;
}
