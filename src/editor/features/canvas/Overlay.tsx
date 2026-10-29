import { useEffect, useState, type RefObject } from "react";
import { Diamond } from "lucide-react";
import { nodeEl, rectIn, type ScreenRect } from "../../lib/dom.ts";
import { isAbsolute, isLocked, layerName, pageRoots } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { observeCanvas } from "./observeCanvas.ts";
import { AgentCursors, agentColor } from "./AgentPresence.tsx";

interface Measured {
  selection: { id: string; r: ScreenRect; component: boolean; instance: boolean }[];
  hover: ScreenRect | null;
  flash: { id: string; r: ScreenRect; agent: string }[];
  labels: { id: string; r: ScreenRect; name: string; component: boolean }[];
}

const EMPTY: Measured = { selection: [], hover: null, flash: [], labels: [] };

/** Guía de alineación en pantalla: w = 0 es vertical, h = 0 es horizontal. */
export type Guide = ScreenRect;

interface OverlayProps {
  viewportRef: RefObject<HTMLDivElement | null>;
  box: { r: ScreenRect; kind: "create" | "marquee" } | null;
  guides: Guide[];
  dropLine: ScreenRect | null;
}

export function Overlay({ viewportRef, box, guides, dropLine }: OverlayProps) {
  const [m, setM] = useState<Measured>(EMPTY);
  const editingText = useEditor((s) => s.editingText);
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let last = "";
    return observeCanvas(vp, () => {
      const s = useEditor.getState();
      if (!s.doc) return;
      const box = vp.getBoundingClientRect();
      const now = Date.now();
      let deadline: number | undefined;
      const next: Measured = { selection: [], hover: null, flash: [], labels: [] };
      for (const id of s.selection) {
        const el = nodeEl(id);
        if (el) next.selection.push({ id, r: rectIn(el, box), component: el.hasAttribute("data-jav-component"), instance: el.hasAttribute("data-jav-instance") });
      }
      if (s.hover && !s.selection.includes(s.hover)) {
        const el = nodeEl(s.hover);
        if (el) next.hover = rectIn(el, box);
      }
      for (const [id, f] of Object.entries(s.flash)) {
        if (f.until <= now) continue;
        deadline = Math.min(deadline ?? Infinity, f.until);
        const el = nodeEl(id);
        if (el) next.flash.push({ id, r: rectIn(el, box), agent: f.agent });
      }
      for (const n of pageRoots(s.doc, s.pageId)) {
        const el = nodeEl(n.id);
        if (el && n.type !== "text") next.labels.push({ id: n.id, r: rectIn(el, box), name: layerName(n), component: !!n.reusable });
      }
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setM(next);
      }
      return deadline;
    });
  }, [viewportRef]);

  const single = m.selection.length === 1 && !editingText ? m.selection[0] : null;
  const absolute = single && doc ? isAbsolute(doc, single.id) : false;
  // Bloqueado: se ve seleccionado pero sin tiradores.
  const handles = !single || (doc && isLocked(doc, single.id)) ? [] : absolute ? (["nw", "ne", "sw", "se"] as const) : (["se"] as const);

  return (
    <div className="pointer-events-none absolute inset-0">
      <AgentCursors viewportRef={viewportRef} />
      {m.labels.map((l) => {
        // Recortada arriba del todo, la etiqueta queda sobre el propio frame: fondo de lienzo para mantener el contraste. Solo mientras el frame siga asomando en el viewport.
        const clamped = l.r.y - 20 < 4 && l.r.y + l.r.h > 24;
        return (
        <div
          key={l.id}
          data-jav-label={l.id}
          data-tip={l.name}
          className={`pointer-events-auto absolute flex min-w-0 items-center gap-1 text-[11px] leading-4 font-medium transition-colors duration-150 motion-reduce:transition-none ${clamped ? "rounded bg-canvas/85 px-1" : "pb-1"} ${
            l.component ? "text-component" : selection.includes(l.id)
                ? "text-accent-soft"
                : clamped
                  ? "text-muted-hi hover:text-fg"
                  : // Sobre el lienzo: el Canvas oscurece estas variables si la página tiene un fondo claro.
                    "text-[var(--stage-label,var(--color-muted-hi))] hover:text-[var(--stage-label-hover,var(--color-fg))]"
          }`}
          style={{ left: l.r.x, top: clamped ? 4 : l.r.y - 20, maxWidth: Math.min(Math.max(l.r.w, 60), 320) }}
        >
          {l.component && <Diamond size={11} aria-hidden className="shrink-0" />}
          <span className="min-w-0 truncate">{l.name}</span>
        </div>
        );
      })}

      {m.hover && <Box r={m.hover} className="border border-accent/70" />}

      {/* Lo que acaba de editar un agente: contorno con su color (el nombre lo lleva su cursor). */}
      {m.flash.map((f) => (
        <div
          key={f.id}
          aria-hidden
          className="jav-flash absolute rounded-sm border-2 border-dashed"
          style={{ left: f.r.x, top: f.r.y, width: f.r.w, height: f.r.h, borderColor: agentColor(f.agent) }}
        />
      ))}

      {m.selection.map((s) => (
        <Box key={s.id} r={s.r} className={`border-[1.5px] ${s.component || s.instance ? "border-component" : "border-accent"}`} />
      ))}

      {single && (
        <div
          className={`absolute rounded px-1.5 py-1 text-[11px] leading-none font-medium tabular-nums ${single.component || single.instance ? "bg-component text-canvas" : "bg-accent text-white"}`}
          style={{ left: single.r.x + single.r.w / 2, top: single.r.y + single.r.h + 6, transform: "translateX(-50%)" }}
        >
          {Math.round(single.r.w / (useEditor.getState().camera.zoom || 1))} × {Math.round(single.r.h / (useEditor.getState().camera.zoom || 1))}
        </div>
      )}

      {single &&
        handles.map((h) => (
          <div
            key={h}
            data-jav-handle={h}
            className="pointer-events-auto absolute size-2 rounded-[2px] border-[1.5px] border-accent bg-white"
            style={{
              left: single.r.x + (h.includes("e") ? single.r.w : 0) - 4,
              top: single.r.y + (h.includes("s") ? single.r.h : 0) - 4,
              cursor: h === "nw" || h === "se" ? "nwse-resize" : "nesw-resize",
            }}
          />
        ))}

      {box && <Box r={box.r} className={box.kind === "marquee" ? "border border-accent/80 bg-accent/8" : "border border-accent bg-accent/10"} />}

      {guides.map((g, i) => (
        <div
          key={i}
          className="absolute bg-agent"
          style={{ left: g.x - (g.w ? 0 : 0.5), top: g.y - (g.h ? 0 : 0.5), width: g.w || 1, height: g.h || 1 }}
        />
      ))}

      {dropLine && (
        <div
          className="absolute rounded-full bg-accent"
          style={{ left: dropLine.x - (dropLine.w ? 0 : 1), top: dropLine.y - (dropLine.h ? 0 : 1), width: dropLine.w || 2, height: dropLine.h || 2 }}
        />
      )}
    </div>
  );
}

function Box({ r, className }: { r: ScreenRect; className: string }) {
  return <div className={`absolute ${className}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />;
}
