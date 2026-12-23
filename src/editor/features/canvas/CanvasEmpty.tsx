import { Bot, Hash } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { newId } from "../../../core/model/id.ts";
import { collectIds } from "../../../core/model/tree.ts";
import { sendConfirmedOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { newNode } from "./canvasNodes.ts";
import type { Point } from "./canvasDrag.ts";
import { frameCamera } from "./emptyFrameCamera.ts";
import styles from "./CanvasEmpty.module.css";

/** Tamaño del frame que promete el marco fantasma (Pen · «Ghost Frame»). */
export const EMPTY_FRAME = { w: 1440, h: 900 } as const;

/** Página vacía: crear un frame en el centro de la vista o pedírselo al agente. */
export function CanvasEmpty({ viewportRef, toWorld }: { viewportRef: RefObject<HTMLDivElement | null>; toWorld: (x: number, y: number) => Point }) {
  const tool = useEditor((s) => s.tool);
  const connected = useEditor(s => s.connected);
  const [creating, setCreating] = useState(false);

  const createCenteredFrame = async () => {
    const st = useEditor.getState();
    const vp = viewportRef.current;
    if (!st.doc || !vp || !st.connected || creating) return;
    const r = vp.getBoundingClientRect();
    const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const id = newId(collectIds(st.doc));
    const { w, h } = EMPTY_FRAME;
    const node = { ...newNode("frame", st.doc, { w, h }), id, x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2) };
    const { docId, pageId } = st;
    setCreating(true);
    try {
      await sendConfirmedOps({ docId, page: pageId, ops: [{ op: "insert", parent: null, node }], intent: "Crear" });
    } catch (error) {
      useEditor.setState({ error: error instanceof Error ? error.message : String(error) });
      return;
    } finally {
      setCreating(false);
    }
    // Solo tras el commit confirmado y si la persona sigue en el mismo sitio: un fallo no mueve la vista ni selecciona
    // un id inexistente. Encuadre local con la caja conocida (un `requestFit` podría medir antes del delta).
    const now = useEditor.getState(), view = viewportRef.current;
    if (now.docId !== docId || now.pageId !== pageId || !view) return;
    now.setCamera(frameCamera({ x: node.x, y: node.y, width: w, height: h }, { w: view.clientWidth, h: view.clientHeight }, now.camera.zoom));
    now.setTool("select");
    now.setSelection([id]);
  };

  const pendingFocus = useRef<MutationObserver | null>(null);
  const cancelFocus = () => {
    pendingFocus.current?.disconnect();
    pendingFocus.current = null;
  };
  useEffect(() => cancelFocus, []);

  const askAgent = (trigger: HTMLButtonElement) => {
    cancelFocus();
    trigger.focus();
    useEditor.getState().setTab("agent");
    // El primer montaje del chat es diferido. Si la persona ya salió del botón, no robarle el foco.
    const panel = document.getElementById("inspector-panel-agent");
    if (!panel) return;
    const focus = () => {
      if (document.activeElement !== trigger) return cancelFocus();
      panel.querySelector<HTMLButtonElement>('button[aria-label="Volver al chat"][aria-pressed=false]')?.click();
      panel.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    };
    pendingFocus.current = new MutationObserver(focus);
    pendingFocus.current.observe(panel.closest("aside") ?? panel, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    focus();
  };

  const idle = tool === "select" || tool === "hand";
  return (
    <div className={styles.layer}>
      <section aria-labelledby="canvas-empty-title" className={styles.empty}>
        <div aria-hidden className={styles.ghostLabel}><span>Frame 1</span><span className={styles.ghostSize}>{EMPTY_FRAME.w} × {EMPTY_FRAME.h}</span></div>
        <div aria-hidden className={styles.ghost}>
          <svg className={styles.ghostStroke} width="300" height="188" viewBox="0 0 300 188"><rect x=".75" y=".75" width="298.5" height="186.5" rx="5.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 5" /></svg>
          <span className={`jav-raised ${styles.key}`}>F</span>
        </div>
        <h2 id="canvas-empty-title" className={styles.title}>Página vacía</h2>
        <p className={styles.meta}>
          {idle ? "Dibuja un frame con F o arrastra una imagen aquí."
            : tool === "zoom" ? "Haz clic para acercar, ⌥/Alt clic para alejar o arrastra un recuadro. Esc vuelve a Seleccionar."
              : "Haz clic o arrastra para dibujar. Esc cancela."}
        </p>
        {/* Sin esto el pointerdown llega al lienzo, que captura el puntero y el clic puede no llegar al botón. */}
        {idle && <div className={styles.actions} data-jav-ignore="" onPointerDown={e => e.stopPropagation()}>
          <button type="button" disabled={!connected || creating} data-tip={`Frame de ${EMPTY_FRAME.w} × ${EMPTY_FRAME.h} en el centro de la vista`}
            onClick={() => { void createCenteredFrame(); }} className={`jav-primary ${styles.button} ${styles.primary}`}>
            <Hash size={15} aria-hidden /> Crear frame <kbd className={styles.keycap}>F</kbd>
          </button>
          <button type="button" onClick={event => askAgent(event.currentTarget)} onBlur={cancelFocus} className={`jav-raised ${styles.button}`}>
            <Bot size={15} aria-hidden /> Pedir al agente
          </button>
        </div>}
      </section>
    </div>
  );
}
