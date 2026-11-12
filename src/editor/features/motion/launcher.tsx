import { createRoot } from "react-dom/client";
import { motionRoots } from "../../../core/model/motion.ts";
import { useEditor } from "../../state/store.ts";
import { showError } from "../../services/net.ts";
import MotionPanel from "./MotionPanel.tsx";
let closing: (() => void) | null = null;
export function openMotion(opener?: HTMLElement): void {
  closing?.();
  const { doc, docId, selection } = useEditor.getState();
  if (!doc) return;
  const frame = motionRoots(doc).find((n) => n.id === selection[0]);
  if (!frame) {
    showError("Motion: selecciona un frame raíz sin nota.");
    return;
  }
  const focus = opener ?? (document.activeElement as HTMLElement | null),
    host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    closing = null;
    root.unmount();
    host.remove();
    if (focus?.isConnected) focus.focus({ preventScroll: true });
  }
  closing = close;
  root.render(
    <MotionPanel
      snapshot={doc}
      docId={docId}
      frameId={frame.id}
      close={close}
    />,
  );
}
