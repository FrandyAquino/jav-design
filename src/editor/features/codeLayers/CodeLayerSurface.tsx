import { useRef, type PointerEvent, type WheelEvent } from "react";
import { apply, invert } from "../../../core/model/transform.ts";
import { CodeInputSchema } from "../../../core/model/codeRuntime.ts";
import { linearMatrixOf } from "../../lib/dom.ts";
import { sendCodeInput, stopCode } from "../../services/codeClient.ts";
import { useCodeSession } from "../../state/codeSession.ts";
import { useEditor } from "../../state/store.ts";

export default function CodeLayerSurface() {
  const session = useCodeSession(s => s.session);
  const lastMove = useRef(0);
  if (!session?.src) return null;
  const point = (event: PointerEvent<HTMLDivElement> | WheelEvent<HTMLDivElement>) => {
    const el = event.currentTarget, rect = el.getBoundingClientRect(), zoom = useEditor.getState().camera.zoom;
    const delta = apply(invert(linearMatrixOf(el)), { x: (event.clientX - rect.left - rect.width / 2) / zoom, y: (event.clientY - rect.top - rect.height / 2) / zoom });
    return { x: Math.max(0, Math.min(session.width - 1, (delta.x / el.offsetWidth + 0.5) * session.width)), y: Math.max(0, Math.min(session.height - 1, (delta.y / el.offsetHeight + 0.5) * session.height)) };
  };
  return <div data-jav-code-runtime="" data-text-region="" role="application" aria-label="Componente React interactivo. Escape para salir." tabIndex={0}
    style={{ position: "absolute", inset: 0, zIndex: 2147483000, overflow: "hidden", cursor: "default", outline: "2px solid #8b5cf6" }}
    onPointerDown={e => { e.stopPropagation(); e.currentTarget.focus({ preventScroll: true }); }}
    onPointerUp={e => { e.stopPropagation(); if (e.button === 0) void sendCodeInput({ type: "click", ...point(e) }); }}
    onPointerMove={e => { e.stopPropagation(); if (performance.now() - lastMove.current > 120) { lastMove.current = performance.now(); void sendCodeInput({ type: "move", ...point(e) }); } }}
    onDoubleClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}
    onWheel={e => { e.stopPropagation(); void sendCodeInput({ type: "wheel", ...point(e), deltaX: Math.max(-1920, Math.min(1920, e.deltaX)), deltaY: Math.max(-1920, Math.min(1920, e.deltaY)) }); }}
    onPaste={e => { e.preventDefault(); e.stopPropagation(); void sendCodeInput({ type: "text", text: e.clipboardData.getData("text/plain").slice(0, 4096) }); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); void stopCode(); return; }
      if (e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
      const key = CodeInputSchema.safeParse({ type: "key", key: e.key === " " ? "Space" : e.key, shift: e.shiftKey });
      if (key.success) { e.preventDefault(); void sendCodeInput(key.data); }
      else if (e.key.length === 1) { e.preventDefault(); void sendCodeInput({ type: "text", text: e.key }); }
    }}>
    <img alt="Vista en vivo del componente React" src={session.src} draggable={false} style={{ width: "100%", height: "100%", display: "block", pointerEvents: "none" }} />
  </div>;
}
