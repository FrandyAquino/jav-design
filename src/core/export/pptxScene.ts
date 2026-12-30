import { z } from "zod";

/** Unidades de escena: píxeles CSS, sin cámara. Imágenes ya rasterizadas, nunca rutas ni URLs. */
export const PPTX_LIMITS = { slides: 200, objects: 20000, side: 16384, imageBytes: 5 * 1024 * 1024, totalBytes: 20 * 1024 * 1024, timeoutMs: 120000 } as const;
const xmlText = (max: number) => z.string().max(max).refine((s) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(s), "Texto no válido en XML");
const label = xmlText(500);
const coordinate = z.number().finite().min(-1000000).max(1000000);
const side = z.number().finite().positive().max(PPTX_LIMITS.side);
const color = z.string().regex(/^[0-9A-Fa-f]{6}$/);
const box = { name: label, x: coordinate, y: coordinate, width: side, height: side, rotation: z.number().finite().min(-36000).max(36000), opacity: z.number().min(0).max(1) };
/** U9 · trozos con formato propio (absoluto: negrita, cursiva y subrayado de cada trozo); juntos forman `text`. */
const textPart = z.object({ text: xmlText(100000), bold: z.boolean(), italic: z.boolean(), underline: z.boolean() }).strict();
const text = z.object({ ...box, kind: z.literal("text"), text: xmlText(100000), parts: z.array(textPart).min(1).max(256).optional(), fontFace: xmlText(200), fontSize: z.number().positive().max(2000), color, bold: z.boolean(), italic: z.boolean(), align: z.enum(["left", "center", "right", "justify"]), margin: z.tuple([z.number().min(0).max(16384), z.number().min(0).max(16384), z.number().min(0).max(16384), z.number().min(0).max(16384)]).optional(), valign: z.enum(["top", "middle", "bottom"]).optional(), underline: z.boolean().optional(), strike: z.boolean().optional(), lineSpacing: z.number().positive().max(4000).optional(), charSpacing: z.number().finite().min(-100).max(100).optional() }).strict();
const shape = z.object({ ...box, kind: z.literal("shape"), shape: z.enum(["rect", "roundRect", "ellipse"]), fill: color.optional(), stroke: color.optional(), fillOpacity: z.number().min(0).max(1).optional(), strokeOpacity: z.number().min(0).max(1).optional(), strokeWidth: z.number().min(0).max(1000).optional(), radius: z.number().min(0).max(PPTX_LIMITS.side).optional() }).strict();
const image = z.object({ ...box, kind: z.literal("image"), data: z.string().max(Math.ceil(PPTX_LIMITS.imageBytes * 4 / 3) + 100).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/) }).strict();
export const PptxSceneSchema = z.object({
  docId: z.string().min(1).max(200), pageId: z.string().min(1).max(200), revision: z.string().min(1).max(200), documentHash: z.string().regex(/^[a-f0-9]{64}$/),
  slides: z.array(z.object({ id: z.string().min(1).max(200), name: label, width: side, height: side, objects: z.array(z.discriminatedUnion("kind", [text, shape, image])).max(PPTX_LIMITS.objects) }).strict()).min(1).max(PPTX_LIMITS.slides),
  warnings: z.array(z.string().max(1000)).max(PPTX_LIMITS.objects),
}).strict().superRefine((scene, ctx) => {
  let objects = 0;
  let bytes = 0;
  for (const slide of scene.slides) for (const o of slide.objects) {
    objects++;
    if (o.kind === "text" && o.parts && o.parts.map((p) => p.text).join("") !== o.text) ctx.addIssue({ code: "custom", message: "Los trozos de un texto PPTX no coinciden con su texto" });
    bytes += o.kind === "image" ? o.data.length : o.kind === "text" ? o.text.length * 4 : 200;
  }
  if (objects > PPTX_LIMITS.objects || bytes > PPTX_LIMITS.totalBytes) ctx.addIssue({ code: "custom", message: "La escena PPTX supera el límite de objetos o tamaño" });
});
export type PptxScene = z.infer<typeof PptxSceneSchema>;
export type PptxObject = PptxScene["slides"][number]["objects"][number];
/** Los deltas pueden reconstruir claves en otro orden sin cambiar el documento. */
export const pptxDocumentJson = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : v);
export function parsePptxScene(value: unknown): PptxScene {
  // Antes del clonado de zod: entradas repetidas o enormes tampoco deben multiplicar memoria/CPU.
  let count = 0, bytes = 0;
  if (value && typeof value === "object" && "slides" in value && Array.isArray(value.slides)) {
    if (value.slides.length > PPTX_LIMITS.slides) throw new Error("Demasiadas diapositivas para PPTX");
    for (const slide of value.slides as unknown[]) {
      if (!slide || typeof slide !== "object" || !("objects" in slide) || !Array.isArray(slide.objects)) continue;
      count += slide.objects.length;
      if (count > PPTX_LIMITS.objects) throw new Error("Demasiados objetos para PPTX");
      for (const o of slide.objects as unknown[]) {
        if (o && typeof o === "object") {
          if ("data" in o && typeof o.data === "string") bytes += o.data.length;
          if ("text" in o && typeof o.text === "string") bytes += o.text.length * 4;
          if (bytes > PPTX_LIMITS.totalBytes) throw new Error("La escena PPTX supera el tamaño máximo");
        }
      }
    }
  }
  const scene = PptxSceneSchema.parse(value);
  // Incluye nombres/avisos y escapado JSON: queda por debajo de maxPayload del WS (25 MiB).
  if (new TextEncoder().encode(JSON.stringify(scene)).byteLength > PPTX_LIMITS.totalBytes) throw new Error("La escena PPTX supera el tamaño máximo");
  return scene;
}
