import { Bot, Frame } from "lucide-react";
import type { RefObject } from "react";
import { newId } from "../../../core/model/id.ts";
import { collectIds } from "../../../core/model/tree.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { newNode } from "./canvasNodes.ts";
import type { Point } from "./canvasDrag.ts";

/** Página vacía: crear un frame en el centro de la vista o pedírselo al agente. */
export function CanvasEmpty({ viewportRef, toWorld }: { viewportRef: RefObject<HTMLDivElement | null>; toWorld: (x: number, y: number) => Point }) {
  const tool = useEditor((s) => s.tool);

  const createCenteredFrame = () => {
    const st = useEditor.getState();
    const vp = viewportRef.current;
    if (!st.doc || !vp) return;
    const r = vp.getBoundingClientRect();
    const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const id = newId(collectIds(st.doc));
    const [w, h] = [390, 844];
    const node = { ...newNode("frame", st.doc, { w, h }), id, x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2) };
    sendOps([{ op: "insert", parent: null, node }], "Crear");
    st.setTool("select");
    st.setSelection([id]);
  };

  const askAgent = () => {
    useEditor.getState().setTab("agent");
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensaje para el agente"]')?.focus()));
  };

  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center">
      <div className="flex max-w-[360px] animate-fade-in flex-col items-center px-6 text-center motion-reduce:animate-none">
        <p className="text-[15px] font-semibold text-fg">Página vacía</p>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
          Crea un frame para empezar, dibújalo con <kbd className="rounded border border-line px-1 font-mono text-[11px] text-muted-hi">F</kbd> o arrastra una imagen aquí.
        </p>
        {tool === "select" || tool === "hand" ? (
          <div className="pointer-events-auto mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              data-tip="Frame de 390 × 844 en el centro de la vista"
              onClick={createCenteredFrame}
              className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-accent-hi active:scale-[0.97] active:duration-100 motion-reduce:transition-none"
            >
              <Frame size={14} /> Crear frame
            </button>
            <button
              type="button"
              onClick={askAgent}
              className="flex h-8 items-center gap-1.5 rounded-md bg-field px-3 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
            >
              <Bot size={14} /> Pedir al agente
            </button>
          </div>
        ) : tool === "zoom" ? (
          <p className="mt-4 text-[12px] text-muted-hi">Haz clic para acercar, {"⌥"}/Alt clic para alejar o arrastra un recuadro. Esc vuelve a Seleccionar.</p>
        ) : (
          <p className="mt-4 text-[12px] text-muted-hi">Haz clic o arrastra para dibujar. Esc cancela.</p>
        )}
      </div>
    </div>
  );
}
