import type { ChatAttachment } from "../../core/agents/chat.ts";
import type { CaptureBlob } from "./screenshot.ts";

/** La captura automática y su subida comparten un plazo; nunca se reintenta una subida incierta. */
export async function selectionCaptureTask(
  capture: (signal: AbortSignal) => Promise<CaptureBlob>,
  upload: (shot: CaptureBlob, signal: AbortSignal) => Promise<ChatAttachment>,
  timeoutMs: number,
  context?: AbortSignal,
): Promise<ChatAttachment | null> {
  const controller = new AbortController();
  const deadline = performance.now() + timeoutMs;
  const expire = () => controller.abort(new DOMException("La captura de selección agotó su plazo", "TimeoutError"));
  const assertActive = () => {
    // Un tramo síncrono puede retrasar el timer; tampoco puede empezar otra fase después del plazo.
    if (!controller.signal.aborted && performance.now() >= deadline) expire();
    controller.signal.throwIfAborted();
  };
  const cancel = () => controller.abort(context?.reason);
  const timeout = new Promise<null>(resolve => {
    controller.signal.addEventListener("abort", () => resolve(null), { once: true });
  });
  const timer = setTimeout(expire, timeoutMs);
  if (context?.aborted) cancel();
  else context?.addEventListener("abort", cancel, { once: true });
  const work = (async () => {
    assertActive();
    const shot = await capture(controller.signal);
    // Una captura puede terminar después de abortar: nunca convertir ese resultado descartado en otra subida.
    assertActive();
    const attachment = await upload(shot, controller.signal);
    assertActive();
    return attachment;
  })();
  try { return await Promise.race([work, timeout]); }
  catch (err) { if (controller.signal.aborted) return null; throw err; }
  finally { clearTimeout(timer); context?.removeEventListener("abort", cancel); }
}
