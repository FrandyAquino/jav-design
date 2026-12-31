import { z } from "zod";

const FlushRequest = z.strictObject({ type: z.literal("jav:flush-documents"), ref: z.uuid() });
export const FlushReply = z.strictObject({
  type: z.literal("jav:flush-documents-result"),
  ref: z.uuid(),
  result: z.enum(["saved", "failed", "busy"]),
});

/** Canal privado con el padre. Comprobar el guardado mantiene en servicio el editor y sus agentes. */
export function createQuitFlush(flush: () => Promise<"busy" | "saved">, reply: (message: z.infer<typeof FlushReply>) => void) {
  let saving = false;
  let pending: string | undefined;
  return async (message: unknown) => {
    const request = FlushRequest.safeParse(message);
    if (!request.success) return;
    // El padre espera una sola referencia. Si caduca, comprobar de nuevo solo la más reciente.
    pending = request.data.ref;
    if (saving) return;
    saving = true;
    try {
      while (pending) {
        const ref = pending;
        pending = undefined;
        let result: z.infer<typeof FlushReply>["result"];
        try { result = await flush(); }
        catch { result = "failed"; }
        reply({ type: "jav:flush-documents-result", ref, result });
      }
    } finally { saving = false; }
  };
}
