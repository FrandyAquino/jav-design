import { createRoot } from "react-dom/client";
import { useEditor } from "../../state/store.ts";
import { CreativePanel } from "./CreativePanel.tsx";

let closing: (() => void) | null = null;
export function openCreativeTools(opener?: HTMLElement) {
  closing?.();
  const s = useEditor.getState();
  if (!s.doc) return;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const back = opener ?? document.activeElement as HTMLElement | null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    closing = null;
    root.unmount(); host.remove();
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  closing = close;
  root.render(<CreativePanel docId={s.docId} pageId={s.pageId} close={close} />);
}
