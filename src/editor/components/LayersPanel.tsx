import { ChevronRight, Circle, Component, Diamond, Eye, EyeOff, Frame, Image, Smile, Square, Type } from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";
import { create } from "zustand";
import { reorderIndex } from "../../core/edit.ts";
import { locate } from "../../core/tree.ts";
import type { JavNode } from "../../core/types.ts";
import { sendOps, updateNode } from "../lib/net.ts";
import { useEditor } from "../lib/store.ts";
import { ResizeHandle, usePanelWidth } from "./ResizeHandle.tsx";

type DropPos = "before" | "after" | "inside";
const useDnd = create<{ dragging: string | null; over: { id: string; pos: DropPos } | null }>(() => ({ dragging: null, over: null }));

function dropPosition(e: DragEvent<HTMLElement>, node: JavNode): DropPos {
  const r = e.currentTarget.getBoundingClientRect();
  const t = (e.clientY - r.top) / r.height;
  if (node.type === "frame") return t < 0.25 ? "before" : t > 0.75 ? "after" : "inside";
  return t < 0.5 ? "before" : "after";
}

function drop(movingId: string, targetId: string, pos: DropPos) {
  const doc = useEditor.getState().doc;
  if (!doc || movingId === targetId) return;
  if (pos === "inside") {
    sendOps([{ op: "move", id: movingId, parent: targetId }], "Mover capa");
    return;
  }
  const target = locate(doc, targetId);
  if (!target) return;
  const index = reorderIndex(target.siblings, movingId, target.index + (pos === "after" ? 1 : 0));
  const current = locate(doc, movingId);
  if (current?.parent?.id === target.parent?.id && current?.index === index) return;
  sendOps([{ op: "move", id: movingId, parent: target.parent?.id ?? null, index }], "Mover capa");
}

function TypeIcon({ node }: { node: JavNode }) {
  const size = 12;
  if (node.reusable) return <Component size={size} className="text-component" />;
  switch (node.type) {
    case "frame":
      return <Frame size={size} />;
    case "rect":
      return <Square size={size} />;
    case "ellipse":
      return <Circle size={size} />;
    case "text":
      return <Type size={size} />;
    case "image":
      return <Image size={size} />;
    case "icon":
      return <Smile size={size} />;
    case "instance":
      return <Diamond size={size} className="text-component" />;
  }
}

function label(node: JavNode): string {
  if (node.name) return node.name;
  if (node.type === "text") return node.text?.slice(0, 32) || "Texto";
  if (node.type === "icon") return node.icon ?? "Icono";
  return node.type;
}

function Row({ node, depth }: { node: JavNode; depth: number }) {
  const selected = useEditor((s) => s.selection.includes(node.id));
  const hovered = useEditor((s) => s.hover === node.id);
  const flashing = useEditor((s) => (s.flash[node.id]?.until ?? 0) > Date.now());
  const [open, setOpen] = useState(depth < 1);
  const hasChildren = !!node.children?.length;
  const over = useDnd((d) => (d.over?.id === node.id ? d.over.pos : null));

  let children: ReactNode = null;
  if (open && hasChildren) children = node.children!.map((c) => <Row key={c.id} node={c} depth={depth + 1} />);

  return (
    <>
      <div
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/x-jav-layer", node.id);
          useDnd.setState({ dragging: node.id });
        }}
        onDragOver={(e) => {
          const dragging = useDnd.getState().dragging;
          if (!dragging || dragging === node.id) return;
          e.preventDefault();
          const pos = dropPosition(e, node);
          const cur = useDnd.getState().over;
          if (cur?.id !== node.id || cur.pos !== pos) useDnd.setState({ over: { id: node.id, pos } });
        }}
        onDragLeave={() => useDnd.getState().over?.id === node.id && useDnd.setState({ over: null })}
        onDrop={(e) => {
          e.preventDefault();
          const { dragging, over } = useDnd.getState();
          useDnd.setState({ dragging: null, over: null });
          if (dragging && over) drop(dragging, over.id, over.pos);
          if (over?.pos === "inside") setOpen(true);
        }}
        onDragEnd={() => useDnd.setState({ dragging: null, over: null })}
        className={`group relative flex h-7 cursor-default items-center gap-1.5 pr-2 text-[12px] ${
          selected ? "bg-accent/18 text-fg" : hovered ? "bg-field text-fg" : "text-muted hover:bg-field hover:text-fg"
        } ${node.visible === false ? "opacity-50" : ""}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onPointerEnter={() => useEditor.getState().setHover(node.id)}
        onPointerLeave={() => useEditor.getState().setHover(null)}
        onClick={(e) => {
          const s = useEditor.getState();
          s.setSelection(e.shiftKey ? (selected ? s.selection.filter((x) => x !== node.id) : [...s.selection, node.id]) : [node.id]);
        }}
        onDoubleClick={() => useEditor.getState().requestFit()}
      >
        {over === "before" && <span className="pointer-events-none absolute inset-x-2 top-0 h-0.5 rounded bg-accent" />}
        {over === "after" && <span className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded bg-accent" />}
        {over === "inside" && <span className="pointer-events-none absolute inset-0.5 rounded border border-accent" />}
        <button
          className={`grid size-4 shrink-0 place-items-center ${hasChildren ? "" : "invisible"}`}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          <ChevronRight size={11} className={`transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
        <span className="shrink-0">
          <TypeIcon node={node} />
        </span>
        <span className={`min-w-0 flex-1 truncate ${node.reusable || node.type === "instance" ? "text-component" : ""}`}>{label(node)}</span>
        {flashing && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-agent" title="Editado por un agente" />}
        <button
          className={`shrink-0 ${node.visible === false ? "" : "invisible group-hover:visible"}`}
          title={node.visible === false ? "Mostrar" : "Ocultar"}
          onClick={(e) => {
            e.stopPropagation();
            updateNode(node.id, { visible: node.visible === false ? null : false });
          }}
        >
          {node.visible === false ? <EyeOff size={12} /> : <Eye size={12} />}
        </button>
      </div>
      {children}
    </>
  );
}

export function LayersPanel() {
  const doc = useEditor((s) => s.doc);
  const panel = usePanelWidth("layers", 240, 200, 440);
  return (
    <aside style={{ width: panel.width }} className="relative flex shrink-0 flex-col border-r border-line bg-panel">
      <ResizeHandle panel={panel} edge="right" label="Ancho del panel de capas" />
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-4">
        <h2 className="text-[12px] font-semibold text-fg">Capas</h2>
        <span className="text-[11px] text-muted tabular-nums">{doc?.children.length ?? 0}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {doc?.children.map((n) => <Row key={n.id} node={n} depth={0} />)}
      </div>
    </aside>
  );
}
