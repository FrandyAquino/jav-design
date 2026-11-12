import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { MotionRenderer } from "../../services/motionRenderer.ts";
import { MotionStage } from "./MotionStage.tsx";
export function mountMotionRenderer(
  host: HTMLElement,
  signal: AbortSignal,
): MotionRenderer {
  signal.throwIfAborted();
  const root = createRoot(host);
  let closed = false;
  return {
    render(doc, frameId, timeMs, motion) {
      signal.throwIfAborted();
      if (closed) throw new Error("Motion cerrado");
      flushSync(() =>
        root.render(
          <MotionStage
            doc={doc}
            frameId={frameId}
            timeMs={timeMs}
            motion={motion}
          />,
        ),
      );
    },
    close() {
      if (!closed) {
        closed = true;
        root.unmount();
      }
    },
  };
}
