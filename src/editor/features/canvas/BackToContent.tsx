import { LocateFixed } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { measuredRootBox } from "../../lib/canvasMount.ts";
import { findResolvedInEditor } from "../../lib/documentLookup.ts";
import { pageRoots } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { modelBox } from "./cullModel.ts";
import { centerOn, nearestOffscreen } from "./offscreenModel.ts";

/** Se decide con la cámara quieta: durante un paneo no aparece ni cuesta nada. */
const SETTLE_MS = 350;
const boxOf = (node: JavNode) => measuredRootBox(node) ?? modelBox(node);

function lookup(viewport: HTMLElement | null) {
  const s = useEditor.getState();
  if (!viewport || !s.doc) return null;
  const size = { w: viewport.clientWidth, h: viewport.clientHeight };
  // Una instancia puede heredar de su componente que no se vea.
  const roots = pageRoots(s.doc, s.pageId).filter((n) => {
    const seen = n.type === "instance" ? findResolvedInEditor(s.doc!, n.id) : n;
    return seen && seen.visible !== false && seen.opacity !== 0;
  });
  const target = nearestOffscreen(roots, boxOf, s.camera, size);
  return target && !overflowInView(viewport) ? { ...target, size } : null;
}

/** Algo que sobresale de un frame sin recorte y sí se ve. Lejos de todo casi no hay capas montadas, así que cuesta poco. */
function overflowInView(viewport: HTMLElement): boolean {
  const v = viewport.getBoundingClientRect();
  for (const el of viewport.querySelectorAll("[data-jav-id]")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= v.left || r.left >= v.right || r.bottom <= v.top || r.top >= v.bottom) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    let clipped = false;
    for (let up = el.parentElement; up && up !== viewport && !clipped; up = up.parentElement) {
      if (getComputedStyle(up).overflow === "visible") continue;
      const c = up.getBoundingClientRect();
      clipped = c.right <= v.left || c.left >= v.right || c.bottom <= v.top || c.top >= v.bottom;
    }
    if (!clipped) return true;
  }
  return false;
}

/** «Volver al contenido»: salida cuando la cámara quedó lejos de todo y el lienzo parece vacío. */
export function BackToContent({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => { clearTimeout(timer); timer = setTimeout(() => setLost(!!lookup(viewportRef.current)), SETTLE_MS); };
    check();
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.camera !== prev.camera || s.doc !== prev.doc || s.pageId !== prev.pageId) check();
    });
    const resize = new ResizeObserver(check);
    if (viewportRef.current) resize.observe(viewportRef.current);
    return () => { unsubscribe(); resize.disconnect(); clearTimeout(timer); };
  }, [viewportRef]);
  if (!lost) return null;
  const back = () => {
    setLost(false);
    const target = lookup(viewportRef.current);
    if (!target) return;
    const s = useEditor.getState();
    const camera = centerOn(target.box, s.camera, target.size);
    if (camera) s.setCamera(camera);
    else s.requestFit([target.id]);
  };
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center">
      <button
        type="button"
        data-jav-ignore=""
        data-jav-chrome=""
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={back}
        className="jav-glass pointer-events-auto inline-flex h-8 animate-fade-in items-center gap-2 rounded-[10px] px-3 text-[12px] font-medium text-fg hover:bg-panel-hi motion-reduce:animate-none"
      >
        <LocateFixed size={13} aria-hidden className="text-muted" />
        Volver al contenido
      </button>
    </div>
  );
}
