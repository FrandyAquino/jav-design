import type { ChatAttachment } from "../../core/agents/chat.ts";
import type { CaptureBlob } from "./screenshot.ts";

/** La captura automática y su subida comparten un plazo; nunca se reintenta una subida incierta. */
export async function selectionCaptureTask(
  capture: (signal: AbortSignal) => Promise<CaptureBlob>,
  upload: (shot: CaptureBlob, signal: AbortSignal) => Promise<ChatAttachment>,
  timeoutMs: number,
): Promise<ChatAttachment | null> {
  const controller = new AbortController();
  const deadline = performance.now() + timeoutMs;
  const expire = () => controller.abort(new DOMException("La captura de selección agotó su plazo", "TimeoutError"));
  const assertActive = () => {
    // Un tramo síncrono puede retrasar el timer; tampoco puede empezar otra fase después del plazo.
    if (!controller.signal.aborted && performance.now() >= deadline) expire();
    controller.signal.throwIfAborted();
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => {
    timer = setTimeout(() => {
      expire();
      resolve(null);
    }, timeoutMs);
  });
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
  finally { clearTimeout(timer); }
}
