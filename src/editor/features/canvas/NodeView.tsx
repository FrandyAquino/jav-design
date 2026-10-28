import { memo, useEffect, useMemo, useRef, type CSSProperties } from "react";
import { expandInstance } from "../../../core/render/resolve.ts";
import { nodeStyle } from "../../../core/render/style.ts";
import type { JavNode, ParentLayout } from "../../../core/model/types.ts";
import { ICON_PENDING_ATTR, useCanvasIcon } from "../../lib/canvasIcons.ts";
import { updateNode } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";

export const NodeView = memo(function CanvasNode({ node, parentLayout, instance }: { node: JavNode; parentLayout: ParentLayout; instance?: boolean }) {
  const doc = useEditor((s) => s.doc)!;
  const patch = useEditor((s) => s.patches[node.id]);
  const editing = useEditor((s) => s.editingText === node.id);
  const n = patch ? { ...node, ...patch } : node;

  if (n.type === "instance") return <InstanceView node={n} parentLayout={parentLayout} />;

  const style = nodeStyle(doc, n, parentLayout) as CSSProperties;
  const attrs = {
    "data-jav-id": n.id,
    "data-jav-type": n.type,
    ...(instance ? { "data-jav-instance": "" } : {}),
    ...(n.reusable ? { "data-jav-component": "" } : {}),
    style,
  };

  if (n.type === "text") {
    if (editing) return <EditableText id={n.id} text={n.text ?? ""} style={style} />;
    return <div {...attrs}>{n.text}</div>;
  }
  if (n.type === "icon") return <IconView attrs={attrs} name={n.icon} />;
  return (
    <div {...attrs}>
      {n.children?.map((c) => <NodeView key={c.id} node={c} parentLayout={n.layout ?? "none"} />)}
    </div>
  );
});

function InstanceView({ node, parentLayout }: { node: JavNode; parentLayout: ParentLayout }) {
  const doc = useEditor((s) => s.doc)!;
  const expanded = useMemo(() => expandInstance(doc, node), [doc, node]);
  if (!expanded) {
    const style = nodeStyle(doc, { ...node, type: "rect", width: node.width ?? 120, height: node.height ?? 48 }, parentLayout);
    return (
      <div
        data-jav-id={node.id}
        data-jav-type="instance"
        style={{ ...(style as CSSProperties), outline: "1px dashed #ff2fd6", color: "#ff2fd6", fontSize: 11, padding: 6 }}
      >
        Componente "{node.ref}" no encontrado
      </div>
    );
  }
  return <NodeView node={expanded} parentLayout={parentLayout} instance />;
}

function EditableText({ id, text, style }: { id: string; text: string; style: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const setEditing = useEditor((s) => s.setEditingText);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, []);

  const commit = () => {
    const value = ref.current?.innerText.replace(/\n$/, "") ?? text;
    if (value !== text) updateNode(id, { text: value });
    setEditing(null);
  };

  return (
    <div
      ref={ref}
      data-jav-id={id}
      data-jav-type="text"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      style={{ ...style, outline: "none", cursor: "text", minWidth: 4 }}
      onBlur={commit}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          ref.current?.blur();
        }
      }}
    >
      {text}
    </div>
  );
}

/** Nodo icono: el contenedor ya tiene su tamaño, así que mientras el chunk carga queda vacío sin mover nada. */
function IconView({ attrs, name }: { attrs: Record<string, unknown>; name: string | undefined }) {
  const Icon = useCanvasIcon(name);
  if (!Icon) return <div {...attrs} {...{ [ICON_PENDING_ATTR]: "" }} />;
  return (
    <div {...attrs}>
      <Icon width="100%" height="100%" />
    </div>
  );
}
