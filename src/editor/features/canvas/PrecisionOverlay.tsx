import { useEffect, useState, type RefObject } from "react";
import { ColumnsSchema, columnWidth, type ColumnGrid } from "../../../core/model/precision.ts";
import { locate } from "../../../core/model/tree.ts";
import { nodeEl, orientedRect, type OrientedRect } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { observeCanvas } from "./observeCanvas.ts";
import { distances, type Distance } from "./precisionModel.ts";
import { unionRect } from "./groupDrag.ts";
import { clipColumns } from "./columnClip.ts";
import { apply } from "../../../core/model/transform.ts";

export function DistanceLines({ lines }: { lines: Distance[] }) {
  return <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
    {lines.map((d, i) => <g key={i} stroke="var(--color-accent)" fill="var(--color-accent)">
      <path d={`M${d.x},${d.y}h${d.w}v${d.h}`} fill="none" />
      <path d={d.w ? `M${d.x},${d.y - 3}v6 M${d.x + d.w},${d.y - 3}v6` : `M${d.x - 3},${d.y}h6 M${d.x - 3},${d.y + d.h}h6`} />
      <g transform={`translate(${d.x + d.w / 2 + (d.w ? 0 : 5)},${d.y + d.h / 2 - 5})`} stroke="none">
        <rect x={d.w ? -(String(Math.round(d.value * 100) / 100).length * 7 + 8) / 2 : -4} y={-12} width={String(Math.round(d.value * 100) / 100).length * 7 + 8} height={16} rx={3} fill="var(--color-panel)" />
        <text fontSize="11" fill="var(--color-accent-soft)" className="tabular-nums" textAnchor={d.w ? "middle" : "start"}>{Math.round(d.value * 100) / 100}</text>
      </g>
    </g>)}
  </svg>;
}

export function PrecisionOverlay({ viewport, spacing }: { viewport: RefObject<HTMLDivElement | null>; spacing: Distance[] }) {
  const camera = useEditor((s) => s.camera), pixelSnap = useEditor((s) => s.pixelSnap), showColumns = useEditor((s) => s.showColumns);
  const tool = useEditor((s) => s.tool);
  const [alt, setAlt] = useState(false), [moving, setMoving] = useState(false);
  const [measured, setMeasured] = useState<{ lines: Distance[]; columns: { id: string; box: OrientedRect; grid: ColumnGrid; width: number; clip: string }[] }>({ lines: [], columns: [] });
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Alt") setAlt(e.type === "keydown"); };
    const down = () => setMoving(true), up = () => setMoving(false), blur = () => { setAlt(false); setMoving(false); };
    window.addEventListener("keydown", key); window.addEventListener("keyup", key); window.addEventListener("pointerdown", down, true); window.addEventListener("pointerup", up, true); window.addEventListener("pointercancel", up, true); window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("keyup", key); window.removeEventListener("pointerdown", down, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", up, true); window.removeEventListener("blur", blur); };
  }, []);
  useEffect(() => {
    const vp = viewport.current; if (!vp) return;
    let previous = "";
    return observeCanvas(vp, () => {
      const s = useEditor.getState(), bounds = vp.getBoundingClientRect(), z = s.camera.zoom;
      if (!s.doc) { if (previous !== "empty") { previous = "empty"; setMeasured({ lines: [], columns: [] }); } return; }
      const rect = (id: string) => { const r = nodeEl(id)?.getBoundingClientRect(); return r ? { x: r.left - bounds.left, y: r.top - bounds.top, w: r.width, h: r.height } : null; };
      const columns: typeof measured.columns = [];
      // Los frames sin rejilla no requieren resolver su árbol durante cada pan o hover.
      if (showColumns) for (const el of vp.querySelectorAll<HTMLElement>('[data-jav-world] [data-jav-column-grid]')) {
        const result = ColumnsSchema.safeParse({ count: Number(el.dataset.javColumnCount), margin: Number(el.dataset.javColumnMargin), gap: Number(el.dataset.javColumnGap) });
        if (!result.success) continue;
        const width = columnWidth(el.offsetWidth, result.data);
        if (width === null) continue;
        let polygon = [{ x: 0, y: 0 }, { x: bounds.width, y: 0 }, { x: bounds.width, y: bounds.height }, { x: 0, y: bounds.height }];
        for (let parent = el.parentElement; parent && parent !== vp && !parent.hasAttribute("data-jav-world"); parent = parent.parentElement) {
          const css = getComputedStyle(parent);
          const clipX = css.overflowX !== "visible", clipY = css.overflowY !== "visible";
          if (!clipX && !clipY) continue;
          const box = orientedRect(parent, bounds, z);
          const offset = apply(box.m, { x: (parent.clientLeft + (parent.clientWidth - parent.offsetWidth) / 2) * z, y: (parent.clientTop + (parent.clientHeight - parent.offsetHeight) / 2) * z });
          polygon = clipColumns(polygon, { ...box, cx: box.cx + offset.x, cy: box.cy + offset.y, w: parent.clientWidth * z, h: parent.clientHeight * z }, clipX, clipY);
        }
        if (polygon.length >= 3) columns.push({ id: el.dataset.javId!, box: orientedRect(el, bounds, z), grid: result.data, width, clip: `polygon(${polygon.map((p) => `${p.x}px ${p.y}px`).join(",")})` });
      }
      let lines: Distance[] = [];
      if (alt && !moving && (s.tool === "select" || s.tool === "scale") && !s.editingText) {
        const a = unionRect(s.selection.map(rect).filter((r) => r !== null));
        const target = s.hover && !s.selection.includes(s.hover) ? s.hover : s.selection.length ? locate(s.doc, s.selection[0])?.parent?.id : null;
        const b = target ? rect(target) : null;
        if (a && b) lines = distances(a, b).map((d) => ({ ...d, value: d.value / z }));
      }
      const value = { lines, columns }, serialized = JSON.stringify(value);
      if (serialized !== previous) { previous = serialized; setMeasured(value); }
    });
  }, [viewport, alt, moving, showColumns]);
  return <div data-jav-precision-overlay="" className="pointer-events-none absolute inset-0 overflow-hidden">
    {pixelSnap && camera.zoom >= 4 && <div data-jav-pixel-grid="" className="absolute inset-0 opacity-15" style={{ backgroundImage: "linear-gradient(to right, var(--color-pixel-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--color-pixel-grid) 1px, transparent 1px)", backgroundSize: `${camera.zoom}px ${camera.zoom}px`, backgroundPosition: `${camera.x}px ${camera.y}px` }} />}
    {measured.columns.map(({ id, box, grid, width, clip }) => <div key={id} data-jav-column-clip={id} className="absolute inset-0" style={{ clipPath: clip }}><div data-jav-columns={id} className="absolute flex opacity-15" style={{ left: box.cx - box.w / 2, top: box.cy - box.h / 2, width: box.w, height: box.h, transform: `matrix(${box.m.join(",")},0,0)`, paddingInline: grid.margin * camera.zoom, gap: grid.gap * camera.zoom }}>
      {Array.from({ length: grid.count }, (_, i) => <div key={i} className="h-full shrink-0 bg-accent" style={{ width: width * camera.zoom }} />)}
    </div></div>)}
    <DistanceLines lines={spacing} />
    {tool !== "zoom" && <DistanceLines lines={measured.lines} />}
    {measured.lines.length > 0 && <span className="absolute top-6 right-2 rounded bg-panel px-2 py-1 text-[11px] text-muted">Distancias entre cajas visuales</span>}
  </div>;
}
