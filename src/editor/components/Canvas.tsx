import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { newId } from "../../core/id.ts";
import type { Op } from "../../core/ops.ts";
import { collectIds, locate } from "../../core/tree.ts";
import type { JavDocument, JavNode, NodeProps } from "../../core/types.ts";
import { isAbsolute } from "../lib/doc.ts";
import { idPath, nodeEl, parentIdOf, type ScreenRect } from "../lib/dom.ts";
import { sendOps } from "../lib/net.ts";
import { useEditor, type Camera, type Tool } from "../lib/store.ts";
import { NodeView } from "./NodeView.tsx";
import { Overlay } from "./Overlay.tsx";

type Point = { x: number; y: number };
type Handle = "nw" | "ne" | "sw" | "se";

type Drag =
  | { kind: "pan"; start: Point; camera: Camera }
  | { kind: "move"; start: Point; items: { id: string; x: number; y: number }[]; moved: boolean }
  | { kind: "resize"; handle: Handle; start: Point; id: string; x: number; y: number; w: number; h: number; absolute: boolean }
  | { kind: "create"; tool: Tool; start: Point; current: Point; parent: string | null; origin: Point; flow: boolean };

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

function pick(path: string[], selection: string[], deep: boolean): string {
  if (deep) return path[path.length - 1];
  for (const sel of selection) if (path.includes(sel)) return sel;
  for (const sel of selection) {
    const selParent = parentIdOf(sel);
    const j = path.findIndex((_, k) => (k === 0 ? null : path[k - 1]) === selParent);
    if (j >= 0) return path[j];
  }
  return path[0];
}

function newNode(tool: Tool, doc: JavDocument, size: { w: number; h: number } | null): Omit<JavNode, "id"> {
  const v = (name: string, fallback: string) => (doc.variables[name] ? `$${name}` : fallback);
  switch (tool) {
    case "frame":
      return { type: "frame", name: "Frame", width: size?.w ?? 390, height: size?.h ?? 844, fill: v("jav.surface", "#FFFFFF"), children: [] };
    case "rect":
      return { type: "rect", name: "Rectángulo", width: size?.w ?? 120, height: size?.h ?? 80, fill: v("jav.violet.soft", "#ECE9FF"), radius: 8 };
    case "ellipse":
      return { type: "ellipse", name: "Elipse", width: size?.w ?? 96, height: size?.h ?? 96, fill: v("jav.coral", "#FF7A45") };
    default:
      return { type: "text", name: "Texto", text: "Texto Jav", fontSize: 16, color: v("jav.ink", "#14131A"), ...(size ? { width: size.w } : {}) };
  }
}

export function Canvas() {
  const doc = useEditor((s) => s.doc);
  const camera = useEditor((s) => s.camera);
  const tool = useEditor((s) => s.tool);
  const fitRequest = useEditor((s) => s.fitRequest);
  const viewportRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const [createRect, setCreateRect] = useState<ScreenRect | null>(null);

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const r = viewportRef.current!.getBoundingClientRect();
    const c = useEditor.getState().camera;
    return { x: (clientX - r.left - c.x) / c.zoom, y: (clientY - r.top - c.y) / c.zoom };
  }, []);

  const fit = useCallback(() => {
    const vp = viewportRef.current;
    const d = useEditor.getState().doc;
    if (!vp || !d || d.children.length === 0) return;
    const r = vp.getBoundingClientRect();
    const c = useEditor.getState().camera;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of d.children) {
      const el = nodeEl(n.id);
      if (!el) continue;
      const b = el.getBoundingClientRect();
      const x = (b.left - r.left - c.x) / c.zoom;
      const y = (b.top - r.top - c.y) / c.zoom;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + b.width / c.zoom);
      maxY = Math.max(maxY, y + b.height / c.zoom);
    }
    if (!Number.isFinite(minX)) return;
    const pad = 80;
    const zoom = clampZoom(Math.min((r.width - pad * 2) / (maxX - minX), (r.height - pad * 2) / (maxY - minY), 1));
    useEditor.getState().setCamera({
      zoom,
      x: (r.width - (maxX - minX) * zoom) / 2 - minX * zoom,
      y: (r.height - (maxY - minY) * zoom) / 2 - minY * zoom,
    });
  }, []);

  useEffect(() => {
    if (!fitRequest) return;
    const raf = requestAnimationFrame(() => requestAnimationFrame(fit));
    return () => cancelAnimationFrame(raf);
  }, [fitRequest, fit]);

  // Rueda: pan; pellizco o ⌘/Ctrl + rueda: zoom hacia el cursor.
  useEffect(() => {
    const vp = viewportRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = useEditor.getState().camera;
      if (e.ctrlKey || e.metaKey) {
        const r = vp.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        const zoom = clampZoom(c.zoom * Math.exp(-e.deltaY * 0.01));
        const k = zoom / c.zoom;
        useEditor.getState().setCamera({ zoom, x: px - (px - c.x) * k, y: py - (py - c.y) * k });
      } else {
        useEditor.getState().setCamera({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY });
      }
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const isTyping = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTyping(e.target)) {
        e.preventDefault();
        setSpace(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpace(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = useEditor.getState();
    if (!state.doc) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-jav-ignore]")) return;
    if (state.editingText) state.setEditingText(null);
    viewportRef.current!.setPointerCapture(e.pointerId);
    const world = toWorld(e.clientX, e.clientY);

    if (e.button === 1 || space || state.tool === "hand") {
      drag.current = { kind: "pan", start: { x: e.clientX, y: e.clientY }, camera: state.camera };
      setPanning(true);
      return;
    }
    if (e.button !== 0) return;

    const handle = target.closest<HTMLElement>("[data-jav-handle]");
    if (handle && state.selection.length === 1) {
      const id = state.selection[0];
      const found = locate(state.doc, id);
      const el = nodeEl(id);
      if (!found || !el) return;
      drag.current = {
        kind: "resize",
        handle: handle.dataset.javHandle as Handle,
        start: world,
        id,
        x: found.node.x ?? 0,
        y: found.node.y ?? 0,
        w: el.offsetWidth,
        h: el.offsetHeight,
        absolute: isAbsolute(state.doc, id),
      };
      return;
    }

    if (state.tool !== "select") {
      const path = idPath(document.elementFromPoint(e.clientX, e.clientY));
      const parent = [...path].reverse().find((id) => !id.includes("/") && locate(state.doc!, id)?.node.type === "frame") ?? null;
      let origin = { x: 0, y: 0 };
      let flow = false;
      if (parent) {
        const pNode = locate(state.doc, parent)!.node;
        flow = (pNode.layout ?? "none") !== "none";
        const r = nodeEl(parent)!.getBoundingClientRect();
        origin = toWorld(r.left, r.top);
      }
      drag.current = { kind: "create", tool: state.tool, start: world, current: world, parent, origin, flow };
      return;
    }

    const label = target.closest<HTMLElement>("[data-jav-label]");
    const path = label ? [label.dataset.javLabel!] : idPath(target);
    if (path.length === 0) {
      if (!e.shiftKey) state.setSelection([]);
      return;
    }
    const picked = pick(path, state.selection, e.metaKey || e.ctrlKey);
    let selection: string[];
    if (e.shiftKey) {
      selection = state.selection.includes(picked) ? state.selection.filter((s) => s !== picked) : [...state.selection, picked];
    } else {
      selection = state.selection.includes(picked) ? state.selection : [picked];
    }
    state.setSelection(selection);

    const items = selection
      .filter((id) => isAbsolute(state.doc!, id))
      .map((id) => {
        const n = locate(state.doc!, id)!.node;
        return { id, x: n.x ?? 0, y: n.y ?? 0 };
      });
    if (items.length && selection.includes(picked)) drag.current = { kind: "move", start: world, items, moved: false };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = useEditor.getState();
    const d = drag.current;
    if (!d) {
      if (state.tool !== "select" || !state.doc) return;
      const label = (e.target as HTMLElement).closest<HTMLElement>("[data-jav-label]");
      const path = label ? [label.dataset.javLabel!] : idPath(e.target as HTMLElement);
      const hover = path.length ? pick(path, state.selection, e.metaKey || e.ctrlKey) : null;
      if (hover !== state.hover) state.setHover(hover);
      return;
    }
    const world = toWorld(e.clientX, e.clientY);
    if (d.kind === "pan") {
      state.setCamera({ ...d.camera, x: d.camera.x + e.clientX - d.start.x, y: d.camera.y + e.clientY - d.start.y });
    } else if (d.kind === "move") {
      const dx = Math.round(world.x - d.start.x);
      const dy = Math.round(world.y - d.start.y);
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      d.moved = true;
      const patches: Record<string, Partial<NodeProps>> = {};
      for (const it of d.items) patches[it.id] = { x: it.x + dx, y: it.y + dy };
      state.setPatches(patches);
    } else if (d.kind === "resize") {
      const dx = world.x - d.start.x;
      const dy = world.y - d.start.y;
      const west = d.handle.includes("w");
      const north = d.handle.includes("n");
      const w = Math.max(1, Math.round(west ? d.w - dx : d.w + dx));
      const h = Math.max(1, Math.round(north ? d.h - dy : d.h + dy));
      const patch: Partial<NodeProps> = { width: w, height: h };
      if (d.absolute) {
        if (west) patch.x = Math.round(d.x + d.w - w);
        if (north) patch.y = Math.round(d.y + d.h - h);
      }
      state.setPatches({ [d.id]: patch });
    } else if (d.kind === "create") {
      d.current = world;
      const r = viewportRef.current!.getBoundingClientRect();
      const a = { x: d.start.x * state.camera.zoom + state.camera.x, y: d.start.y * state.camera.zoom + state.camera.y };
      const b = { x: e.clientX - r.left, y: e.clientY - r.top };
      setCreateRect({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
    }
  };

  const onPointerUp = () => {
    const state = useEditor.getState();
    const d = drag.current;
    drag.current = null;
    setPanning(false);
    if (!d || !state.doc) return;

    if (d.kind === "move" && d.moved) {
      const ops: Op[] = Object.entries(state.patches).map(([id, props]) => ({ op: "update", id, props }));
      if (ops.length) sendOps(ops, "Mover");
    } else if (d.kind === "resize") {
      const props = state.patches[d.id];
      if (props) sendOps([{ op: "update", id: d.id, props }], "Redimensionar");
    } else if (d.kind === "create") {
      setCreateRect(null);
      const w = Math.round(Math.abs(d.current.x - d.start.x));
      const h = Math.round(Math.abs(d.current.y - d.start.y));
      const size = w > 4 && h > 4 ? { w, h } : null;
      const id = newId(collectIds(state.doc));
      const node = { ...newNode(d.tool, state.doc, size), id } as Record<string, unknown>;
      if (!d.flow) {
        const x = size ? Math.min(d.start.x, d.current.x) : d.start.x;
        const y = size ? Math.min(d.start.y, d.current.y) : d.start.y;
        node.x = Math.round(x - d.origin.x);
        node.y = Math.round(y - d.origin.y);
      }
      sendOps([{ op: "insert", parent: d.parent, node }], "Crear");
      state.setTool("select");
      state.setSelection([id]);
      if (d.tool === "text") setTimeout(() => useEditor.getState().setEditingText(id), 60);
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const state = useEditor.getState();
    if (!state.doc || state.tool !== "select") return;
    // El pointer capture hace que e.target sea el viewport; se busca el nodo bajo el cursor.
    const path = idPath(document.elementFromPoint(e.clientX, e.clientY));
    if (!path.length) return;
    const current = state.selection[0];
    const i = current ? path.indexOf(current) : -1;
    const deepest = path[path.length - 1];
    if (current && current === deepest && nodeEl(current)?.dataset.javType === "text") {
      state.setEditingText(current);
      return;
    }
    const next = i >= 0 && i + 1 < path.length ? path[i + 1] : path[0];
    state.setSelection([next]);
    if (next === deepest && nodeEl(next)?.dataset.javType === "text" && i >= 0) state.setEditingText(next);
  };

  const cursor = panning ? "grabbing" : space || tool === "hand" ? "grab" : tool === "select" ? "default" : "crosshair";
  const grid = 24 * camera.zoom;

  return (
    <div
      ref={viewportRef}
      className="relative h-full w-full overflow-hidden select-none"
      style={{
        cursor,
        backgroundColor: "var(--color-canvas)",
        backgroundImage: "radial-gradient(var(--color-canvas-dot) 1px, transparent 1px)",
        backgroundSize: `${grid}px ${grid}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => !drag.current && useEditor.getState().setHover(null)}
      onDoubleClick={onDoubleClick}
    >
      <div
        data-jav-world=""
        className="absolute top-0 left-0"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`, transformOrigin: "0 0" }}
      >
        {doc?.children.map((n) => <NodeView key={n.id} node={n} parentLayout="root" />)}
      </div>
      <Overlay viewportRef={viewportRef} createRect={createRect} />
      {doc && doc.children.length === 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="text-center text-sm text-muted">
            <p className="text-base font-medium text-fg">Lienzo vacío</p>
            <p className="mt-1">Dibuja un frame con F o pídele a tu agente que diseñe algo en Jav Design.</p>
          </div>
        </div>
      )}
    </div>
  );
}
