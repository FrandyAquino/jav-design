import { useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Diamond } from "lucide-react";
import { nodeEl, orientedRect, rectIn, type OrientedRect, type ScreenRect } from "../../lib/dom.ts";
import { isAbsolute, isLocked, layerName, pageRoots } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { observeCanvas } from "./observeCanvas.ts";
import { AgentCursors, agentColor } from "./AgentPresence.tsx";
import { CORNERS, handlePosition, resizeCursor, rotateCursor, rotateZonePosition } from "./handleModel.ts";

interface Measured {
  /** `o`: caja orientada (gira con el nodo); `r`: AABB visual, para colocar la píldora sin girarla. */
  selection: { id: string; o: OrientedRect; r: ScreenRect; component: boolean; instance: boolean }[];
  hover: OrientedRect | null;
  flash: { id: string; o: OrientedRect; agent: string }[];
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
  /** Ángulo mientras se arrastra el tirador de rotación: la píldora lo muestra en vez de las medidas. */
  rotating?: number | null;
}

export function Overlay({ viewportRef, box, guides, dropLine, rotating = null }: OverlayProps) {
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
      const zoom = s.camera.zoom || 1;
      const now = Date.now();
      let deadline: number | undefined;
      const next: Measured = { selection: [], hover: null, flash: [], labels: [] };
      for (const id of s.selection) {
        const el = nodeEl(id);
        if (el) next.selection.push({ id, o: orientedRect(el, box, zoom), r: rectIn(el, box), component: el.hasAttribute("data-jav-component"), instance: el.hasAttribute("data-jav-instance") });
      }
      if (s.hover && !s.selection.includes(s.hover)) {
        const el = nodeEl(s.hover);
        if (el) next.hover = orientedRect(el, box, zoom);
      }
      for (const [id, f] of Object.entries(s.flash)) {
        if (f.until <= now) continue;
        deadline = Math.min(deadline ?? Infinity, f.until);
        const el = nodeEl(id);
        if (el) next.flash.push({ id, o: orientedRect(el, box, zoom), agent: f.agent });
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
  const locked = !single || (doc && isLocked(doc, single.id));
  const handles = locked ? [] : absolute ? CORNERS : (["se"] as const);
  // Zonas de rotación en las cuatro esquinas, también en auto layout y dentro de instancias (D6).
  const zones = locked ? [] : CORNERS;
  const zoom = useEditor.getState().camera.zoom || 1;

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

      {m.hover && <OrientedBox o={m.hover} className="border border-accent/70" />}

      {/* Lo que acaba de editar un agente: contorno con su color (el nombre lo lleva su cursor). */}
      {m.flash.map((f) => (
        <OrientedBox key={f.id} o={f.o} className="jav-flash rounded-sm border-2 border-dashed" style={{ borderColor: agentColor(f.agent) }} />
      ))}

      {m.selection.map((s) => (
        <OrientedBox key={s.id} o={s.o} className={`border-[1.5px] ${s.component || s.instance ? "border-component" : "border-accent"}`} />
      ))}

      {single && (
        <div
          className={`absolute rounded px-1.5 py-1 text-[11px] leading-none font-medium tabular-nums ${single.component || single.instance ? "bg-component text-canvas" : "bg-accent text-white"}`}
          style={{ left: single.r.x + single.r.w / 2, top: single.r.y + single.r.h + 6, transform: "translateX(-50%)" }}
        >
          {rotating !== null ? `${rotating}°` : `${Math.round(single.o.w / zoom)} × ${Math.round(single.o.h / zoom)}`}
        </div>
      )}

      {/* Tiradores y zonas de rotación: hijos de una caja sin borde que gira con el nodo (esquinas locales). */}
      {single && (zones.length > 0 || handles.length > 0) && (
        <OrientedBox o={single.o}>
          {zones.map((c) => {
            const z = rotateZonePosition(c, single.o.w, single.o.h);
            return (
              <div
                key={`rotate-${c}`}
                data-jav-handle={`rotate-${c}`}
                aria-hidden
                className="pointer-events-auto absolute"
                style={{ left: z.left, top: z.top, width: z.size, height: z.size, cursor: rotateCursor(c, single.o.m) }}
              />
            );
          })}
          {handles.map((h) => (
            <div
              key={h}
              data-jav-handle={h}
              className="pointer-events-auto absolute size-2 rounded-[2px] border-[1.5px] border-accent bg-white"
              style={{ ...handlePosition(h, single.o.w, single.o.h), cursor: resizeCursor(h, single.o.m) }}
            />
          ))}
        </OrientedBox>
      )}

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

const isIdentity = (m: OrientedRect["m"]) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

/** Caja que gira con el nodo: centrada en su centro, con su tamaño sin transformar y su matriz lineal. Sin giro no lleva `transform`. */
function OrientedBox({ o, className = "", style, children }: { o: OrientedRect; className?: string; style?: CSSProperties; children?: ReactNode }) {
  return (
    <div
      className={`absolute ${className}`}
      style={{
        left: o.cx - o.w / 2,
        top: o.cy - o.h / 2,
        width: o.w,
        height: o.h,
        ...(isIdentity(o.m) ? {} : { transform: `matrix(${o.m.join(", ")}, 0, 0)` }),
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Box({ r, className }: { r: ScreenRect; className: string }) {
  return <div className={`absolute ${className}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />;
}
