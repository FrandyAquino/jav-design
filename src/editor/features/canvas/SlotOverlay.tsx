import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import { SquareDashed } from "lucide-react";
import { nodeEl, orientedRect, type OrientedRect } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { observeCanvas } from "./observeCanvas.ts";
import { SLOT_MARK_CAP, slotMarks, slotNameOf, type SlotMark, type SlotMeasure } from "./slotOverlayModel.ts";

type Drawn = SlotMark & { o: OrientedRect };

/** Caja que gira con el frame (como la de selección); sin giro no lleva `transform`. */
function boxStyle(o: OrientedRect): CSSProperties {
  const identity = o.m[0] === 1 && o.m[1] === 0 && o.m[2] === 0 && o.m[3] === 1;
  return { left: o.cx - o.w / 2, top: o.cy - o.h / 2, width: o.w, height: o.h, ...(identity ? {} : { transform: `matrix(${o.m.join(", ")}, 0, 0)` }) };
}

/**
 * Indicador de slots (spec 030 · D7): caja discontinua con etiqueta en los vacíos y contorno en los llenos de la
 * instancia activa. Es chrome, no contenido: no sale en capturas ni en la exportación. Sin transiciones; se
 * recalcula con la cámara, el documento, la página y la selección (`observeCanvas`), nunca por puntero.
 */
export function SlotOverlay({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const interact = useEditor((s) => s.tool === "interact");
  // El mundo se vuelve a montar al cambiar de página: hay que observar el nuevo.
  const pageId = useEditor((s) => s.pageId);
  const [marks, setMarks] = useState<Drawn[]>([]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || interact) {
      setMarks([]);
      return;
    }
    let last = "";
    return observeCanvas(vp, () => {
      const s = useEditor.getState();
      const els = s.doc ? [...vp.querySelectorAll<HTMLElement>("[data-jav-world] [data-jav-slot]")].slice(0, SLOT_MARK_CAP) : [];
      let next: Drawn[] = [];
      if (els.length && s.doc) {
        const box = vp.getBoundingClientRect();
        const zoom = s.camera.zoom || 1;
        const active = [...s.selection, ...(s.hover ? [s.hover] : [])].map((id) => nodeEl(id)).filter((el): el is HTMLElement => !!el);
        const rects = new Map<string, OrientedRect>();
        const items: SlotMeasure[] = els.map((el) => {
          const id = el.getAttribute("data-jav-id") ?? "";
          const o = orientedRect(el, box, zoom);
          rects.set(id, o);
          const empty = el.hasAttribute("data-jav-slot-empty");
          return { id, name: slotNameOf(s.doc!, id), empty, w: o.w, h: o.h, inside: !empty && active.some((a) => a !== el && el.contains(a)) };
        });
        next = slotMarks(items, { selection: s.selection, hover: s.hover, interact: false }).map((mk) => ({ ...mk, o: rects.get(mk.id)! }));
      }
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setMarks(next);
      }
    });
  }, [viewportRef, interact, pageId]);

  if (!marks.length) return null;
  return (
    <div aria-hidden data-jav-ignore="" className="pointer-events-none absolute inset-0">
      {marks.map((mk) =>
        mk.kind === "outline" ? (
          <div key={mk.id} data-jav-slot-mark={mk.id} className="absolute border border-dashed border-component/50" style={boxStyle(mk.o)} />
        ) : (
          <div
            key={mk.id}
            data-jav-slot-mark={mk.id}
            className="absolute flex items-center justify-center rounded-[2px] border border-dashed border-component/70 bg-component/10"
            style={boxStyle(mk.o)}
          >
            {mk.label !== null && (
              <span
                className="flex min-w-0 items-center gap-1 rounded-sm bg-canvas/80 px-1 text-[11px] leading-4 font-medium text-component"
                style={{ maxWidth: mk.labelMax }}
              >
                <SquareDashed size={12} aria-hidden className="shrink-0" />
                <span className="min-w-0 truncate">{mk.label}</span>
              </span>
            )}
          </div>
        ),
      )}
    </div>
  );
}
