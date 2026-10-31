import { memo, useEffect, useMemo, useRef, type CSSProperties } from "react";
import { expandInstance } from "../../../core/render/resolve.ts";
import { nodeLayers, nodeStyle, parentLayoutOf, textClampStyle } from "../../../core/render/style.ts";
import { applyTheme } from "../../../core/render/theme.ts";
import { scrollAxisOf } from "../../../core/model/overflow.ts";
import type { JavNode, ParentLayout } from "../../../core/model/types.ts";
import { ICON_PENDING_ATTR, useCanvasIcon } from "../../lib/canvasIcons.ts";
import { updateNode } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { ThemeModesContext, useInheritedModes } from "./themeModes.tsx";

export const NodeView = memo(function CanvasNode({ node, parentLayout, instance }: { node: JavNode; parentLayout: ParentLayout; instance?: boolean }) {
  const doc = useEditor((s) => s.doc)!;
  const patch = useEditor((s) => s.patches[node.id]);
  const editing = useEditor((s) => s.editingText === node.id);
  const n = patch ? { ...node, ...patch } : node;
  const inherited = useInheritedModes();
  // Modos de este nodo y su subárbol: `applyTheme` devuelve el mismo objeto si `theme` no cambia nada.
  const theme = n.theme;
  const own = useMemo(() => applyTheme(doc, inherited, theme), [doc, inherited, theme]);

  if (n.type === "instance") return <InstanceView node={n} parentLayout={parentLayout} />;

  // `nodeStyle` recibe los heredados y aplica `n.theme` dentro.
  const base = nodeStyle(doc, n, parentLayout, inherited) as CSSProperties;
  // Grupos (spec 016 · D2, solo canvas): el grupo no capta el puntero y sus hijos directos sí (se hereda), así un
  // clic en el hueco entre hijos atraviesa el grupo, como en Figma.
  const style: CSSProperties =
    n.type === "group" ? { ...base, pointerEvents: "none" } : parentLayout === "group" ? { ...base, pointerEvents: "auto" } : base;
  // Eje de scroll (spec 017 · D3): lo leen la rueda, las teclas y las capturas. Las instancias, por su raíz expandida.
  const scroll = scrollAxisOf(n);
  const attrs = {
    "data-jav-id": n.id,
    "data-jav-type": n.type,
    ...(instance ? { "data-jav-instance": "" } : {}),
    ...(n.reusable ? { "data-jav-component": "" } : {}),
    ...(scroll ? { "data-jav-scroll": scroll } : {}),
    // El enlace solo se usa al exportar: en el canvas nunca hay `<a>` ni se navega (spec 011 · D6).
    ...(n.href && (n.type === "text" || n.type === "frame") ? { "data-jav-href": n.href } : {}),
    style,
  };

  if (n.type === "text") {
    // Con `maxLines` el texto va en un span con line-clamp; al editar se ve entero (sin span ni recorte).
    const clamp = textClampStyle(n);
    if (editing) return <EditableText id={n.id} text={n.text ?? ""} style={clamp ? { ...style, overflow: "visible" } : style} />;
    if (clamp) {
      return (
        <div {...attrs}>
          <span style={clamp as CSSProperties}>{n.text}</span>
        </div>
      );
    }
    return <div {...attrs}>{n.text}</div>;
  }
  if (n.type === "icon") return <IconView attrs={attrs} name={n.icon} />;
  const children = n.children?.map((c) => <NodeView key={c.id} node={c} parentLayout={parentLayoutOf(n)} />);
  // Modo capas (spec 012 · D3): divs de pintura antes que los hijos, así quedan debajo. Sin `data-jav-id`
  // ni puntero: la selección, el hover y el hit-test no los ven. El nodo ya lleva `isolation: isolate`.
  const layers = nodeLayers(doc, n, parentLayout, inherited);
  return (
    <div {...attrs}>
      {layers?.map((css, i) => <div key={i} aria-hidden="true" data-jav-paint="" style={css as CSSProperties} />)}
      {own === inherited ? children : <ThemeModesContext.Provider value={own}>{children}</ThemeModesContext.Provider>}
    </div>
  );
});

function InstanceView({ node, parentLayout }: { node: JavNode; parentLayout: ParentLayout }) {
  const doc = useEditor((s) => s.doc)!;
  const inherited = useInheritedModes();
  // La raíz expandida ya trae el `theme` combinado (componente ⊕ instancia): NodeView lo aplica.
  const expanded = useMemo(() => expandInstance(doc, node), [doc, node]);
  if (!expanded) {
    const style = nodeStyle(doc, { ...node, type: "rect", width: node.width ?? 120, height: node.height ?? 48 }, parentLayout, inherited);
    return (
      <div
        data-jav-id={node.id}
        data-jav-type="instance"
        style={{ ...(style as CSSProperties), outline: "1px dashed #ff2fd6", color: "#ff2fd6", fontSize: 11, padding: 6, ...(parentLayout === "group" ? { pointerEvents: "auto" } : {}) }}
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
