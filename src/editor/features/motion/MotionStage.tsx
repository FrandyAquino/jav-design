import {
  motionRoots,
  evaluateMotion,
  type Motion,
} from "../../../core/model/motion.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { NodeView } from "../canvas/NodeView.tsx";
export function MotionStage({
  doc,
  frameId,
  timeMs,
  motion,
}: {
  doc: JavDocument;
  frameId: string;
  timeMs: number;
  motion: Motion;
}) {
  const base = motionRoots(doc).find((n) => n.id === frameId)!;
  const root = motionRoots(evaluateMotion(doc, frameId, timeMs, motion)).find(
    (n) => n.id === frameId,
  )!;
  return (
    <div
      data-motion-stage
      style={{
        position: "relative",
        width: typeof base.width === "number" ? base.width : 800,
        height: typeof base.height === "number" ? base.height : 600,
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      <NodeView
        node={{
          ...root,
          x: (root.x ?? 0) - (base.x ?? 0),
          y: (root.y ?? 0) - (base.y ?? 0),
        }}
        parentLayout="root"
      />
    </div>
  );
}
