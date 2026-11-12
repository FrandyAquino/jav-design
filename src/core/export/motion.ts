import { z } from "zod";
export const MotionFormatSchema = z.enum(["mp4", "webm", "gif", "lottie"]);
export const MotionResultSchema = z
  .object({
    data: z
      .string()
      .max(22371000)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/),
    mimeType: z.string(),
    format: MotionFormatSchema,
    width: z.number().int().positive().max(1920),
    height: z.number().int().positive().max(1920),
    durationMs: z.number().min(100).max(30000),
    frames: z.number().int().min(1).max(1800),
    fps: z.number().int().min(1).max(60),
    warnings: z.array(z.string().max(4000)).max(500),
  })
  .strict();
export interface MotionExportRequest {
  docId: string;
  frameId: string;
  format: z.infer<typeof MotionFormatSchema>;
  revision: string;
  documentHash: string;
}
