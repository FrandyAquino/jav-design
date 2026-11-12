import { createRoot } from "react-dom/client";
import { prototypeFrames } from "../../../core/model/prototype.ts";
import { useEditor } from "../../state/store.ts";
import { showError } from "../../services/net.ts";
import PrototypePlayer from "./PrototypePlayer.tsx";
let closing: (() => void) | null = null;
export function playPrototype(opener?: HTMLElement): void {
  closing?.();
  const { doc, docId, selection, pageId } = useEditor.getState();
  if (!doc) return;
  const frames = prototypeFrames(doc);
  const start = frames.find((n) => n.id === selection[0]) ?? frames.find((n) => doc.pages.find((p) => p.id === pageId)?.children.includes(n));
  if (!start) { showError("Prototipo: esta página no tiene frames raíz visibles."); return; }
  const focus = opener ?? document.activeElement as HTMLElement | null, host = document.createElement("div");
  document.body.append(host); const root = createRoot(host);
  const unsubscribe = useEditor.subscribe((s) => { if (s.docId !== docId || s.doc !== doc) { close(); showError("El prototipo se cerró porque cambió el documento o su revisión."); } });
  function close() { unsubscribe(); closing = null; root.unmount(); host.remove(); if (focus?.isConnected) focus.focus({ preventScroll: true }); }
  closing = close; root.render(<PrototypePlayer doc={doc} start={start.id} close={close} />);
}
