import { textStyleKey } from "../../state/transformActions.ts";
import { commitCanvasText } from "../../state/textEditing.ts";
import { WebFrameFace } from "./WebFrameFace.tsx";
import { fixedOverviewFrame, overviewOf, type TextRows, type RectBatch } from "./overviewModel.ts";
import { registerPreview, openedPreview } from "./overviewHit.ts";
import { canContainSubtree } from './subtreeContainment.ts';
import type { RenderResources } from "../../../core/render/resources.ts";
import { createNodeResourcesSelector } from "../../lib/renderResources.ts";
import { createInstanceExpansionSelector } from "./instanceExpansion.ts";
import { lazy, memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useCodeSession } from "../../state/codeSession.ts";
import { nodeLayers, nodeStyle, parentLayoutOf, textClampStyle } from "../../../core/render/style.ts";
import { applyTheme } from "../../../core/render/theme.ts";
import { scrollAxisOf } from "../../../core/model/overflow.ts";
import type { JavNode, ParentLayout, ThemeModes } from "../../../core/model/types.ts";
import { isVector } from "../../../core/model/vector.ts";
import { isSlotFrame } from "../../../core/model/slots.ts";
import { slotIdOf } from "./slotOverlayModel.ts";
import { VECTOR_SVG_BASE, vectorRender } from "../../../core/render/vector.ts";
import { iconSetOf, type IconSetId } from "../../../core/render/iconSets.ts";
import { ICON_PENDING_ATTR, useCanvasIcon } from "../../lib/canvasIcons.ts";
import { IconGlyph } from "../../ui/IconGlyph.tsx";
import { useEditor } from "../../state/store.ts";
import { useRenderDocumentState, useRenderNodeState } from "../../state/renderStore.ts";
import { ThemeModesContext, useInheritedModes } from "./themeModes.tsx";

const DataNodeView = lazy(() => import("../data/DataNodeView.tsx"));
const CodeLayerSurface = lazy(() => import("../codeLayers/CodeLayerSurface.tsx"));

export const NodeView = memo(function CanvasNode({ node, parentLayout, instance, codeSurface, overview }: { node: JavNode; parentLayout: ParentLayout; instance?: boolean; codeSurface?: boolean; overview?: boolean }) {
  const patch = useRenderNodeState(node.id, (s) => s.patches[node.id]);
  const editing = useRenderNodeState(node.id, (s) => s.editingText === node.id);
  // Grupo de máscara (spec 023): su recorte sale del primer hijo, así que los cambios temporales de ese hijo
  // (arrastrar, redimensionar) tienen que llegar aquí para que el recorte siga a la máscara en vivo.
  const maskId = node.type === "group" && node.children?.[0]?.mask ? node.children[0].id : undefined;
  const maskPatch = useRenderNodeState(maskId, (s) => (maskId ? s.patches[maskId] : undefined));
  const n = patch ? { ...node, ...patch } : node;
  // Solo para el estilo: el modelo del nodo y sus hijos no cambian.
  const styled = maskPatch && n.children ? { ...n, children: [{ ...n.children[0]!, ...maskPatch }, ...n.children.slice(1)] } : n;
  const resources = useMemo(() => createNodeResourcesSelector(styled), [node, patch, maskPatch]);
  const doc = useRenderDocumentState(s => resources(s.doc));
  const inherited = useInheritedModes();
  // Modos de este nodo y su subárbol: `applyTheme` devuelve el mismo objeto si `theme` no cambia nada.
  const theme = n.theme;
  const own = useMemo(() => applyTheme(doc, inherited, theme), [doc, inherited, theme]);
  const childLayout = parentLayoutOf(n);
  // Mover/redimensionar un frame no cambia los hijos: tampoco hace falta reconciliar sus miles de elementos.
  const compact = overview && !patch && fixedOverviewFrame(node);
  const plan = compact ? overviewOf(node) : null;
  const children = useMemo(() => {
    if (plan && n.children) {
      if (Array.isArray(plan)) return plan.map(batch =>
        <OverviewBatch key={batch.nodes[0].id} batch={batch} nodes={batch.nodes} />);
      return <OverviewBatch batch={plan} nodes={n.children} doc={doc} modes={own} />;
    }
    return n.children?.map(c => <NodeView key={c.id} node={c} parentLayout={childLayout} overview={compact || undefined} />);
  }, [n.children, childLayout, compact, plan, doc, own]);

  if (n.type === "table" || n.chart) return <Suspense fallback={null}><DataNodeView node={n} doc={doc} parentLayout={parentLayout} modes={inherited} /></Suspense>;
  if (n.type === "instance") return <InstanceView node={n} parentLayout={parentLayout} />;

  // `nodeStyle` recibe los heredados y aplica `n.theme` dentro.
  const base = nodeStyle(doc, styled, parentLayout, inherited) as CSSProperties;
  // Grupos (spec 016 · D2, solo canvas): el grupo no capta el puntero y sus hijos directos sí (se hereda), así un
  // clic en el hueco entre hijos atraviesa el grupo, como en Figma.
  // Vectores (spec 020 · D12): la caja tampoco capta el puntero (ni como hijo de un grupo); lo captan el relleno
  // recortado y los trazos invisibles de `VectorView`, así un clic en la caja fuera de la forma la atraviesa.
  const style: CSSProperties =
    n.type === "group" || isVector(n) ? { ...base, pointerEvents: "none" } : parentLayout === "group" ? { ...base, pointerEvents: "auto" } : base;
  // Eje de scroll (spec 017 · D3): lo leen la rueda, las teclas y las capturas. Las instancias, por su raíz expandida.
  const scroll = scrollAxisOf(n);
  const attrs = {
    "data-jav-id": n.id,
    "data-jav-type": n.type,
    ...(canContainSubtree(n, parentLayout) ? { "data-jav-contain": "" } : {}),
    ...(instance ? { "data-jav-instance": "" } : {}),
    ...(n.reusable ? { "data-jav-component": "" } : {}),
    ...(scroll ? { "data-jav-scroll": scroll } : {}),
    // Slot (spec 030 · D7): solo marcas para `SlotOverlay`; ni estilo ni tamaño cambian. En una instancia el id es
    // `inst/slot` y la marca lleva el del slot en su componente.
    ...(isSlotFrame(n) ? { "data-jav-slot": slotIdOf(n.id), ...(n.children?.length ? {} : { "data-jav-slot-empty": "" }) } : {}),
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
  if (n.type === "icon") return <IconView attrs={attrs} set={iconSetOf(n)} name={n.icon} />;
  if (isVector(n)) return <VectorView attrs={attrs} doc={doc} node={n} modes={inherited} />;
  // Modo capas (spec 012 · D3): divs de pintura antes que los hijos, así quedan debajo. Sin `data-jav-id`
  // ni puntero: la selección, el hover y el hit-test no los ven. El nodo ya lleva `isolation: isolate`.
  const layers = nodeLayers(doc, n, parentLayout, inherited);
  return (
    <div {...attrs}>
      {layers?.map((css, i) => <div key={i} aria-hidden="true" data-jav-paint="" style={css as CSSProperties} />)}
      {n.type === "frame" && n.web && <WebFrameFace node={n} />}
      {own === inherited ? children : <ThemeModesContext.Provider value={own}>{children}</ThemeModesContext.Provider>}
      {codeSurface && <ActiveCodeSurface nodeId={n.id} />}
    </div>
  );
});

/** Solo hojas simples y sin estado. El padre real conserva caja, fondo y recorte. */
function OverviewBatch({ batch, nodes, doc, modes }: {
  batch: TextRows | RectBatch; nodes: JavNode[]; doc?: RenderResources; modes?: ThemeModes;
}) {
  const [open, setOpen] = useState(false);
  const ref = useCallback((el: Element | null) => {
    if (!el) return;
    const remove = registerPreview(el, setOpen);
    return () => { remove(); };
  }, []);
  const ids = useMemo(() => new Set(nodes.map(n => n.id)), [nodes]);
  // El árbol de capas también puede resaltar una hoja sin que el puntero entre en el lienzo.
  const hovered = useEditor(s => !!s.hover && ids.has(s.hover));
  useLayoutEffect(() => open ? openedPreview(setOpen, nodes) : undefined, [open, nodes]);
  if (open || hovered) return nodes.map(n => <NodeView key={n.id} node={n} parentLayout="none" />);
  if (batch.kind === "rect") {
    return <svg aria-hidden="true" data-jav-overview="rect" width={batch.width} height={batch.height}
      style={{ position: "absolute", left: batch.x, top: batch.y, pointerEvents: "none" }}>
      <path ref={ref} d={batch.path} fill={batch.fill} pointerEvents="fill" />
    </svg>;
  }
  const first = batch.first;
  const style = nodeStyle(doc!, first, "none", modes) as CSSProperties;
  // El interlineado distribuye el espacio encima y debajo de cada línea. Conservar el centro original.
  const leading = Number.parseFloat(String(style.fontSize)) * Number(style.lineHeight);
  return <div ref={ref} data-jav-overview="text" data-jav-type="text" style={{
    ...style, top: (first.y ?? 0) + (leading - batch.step) / 2, lineHeight: batch.step + "px",
  }}>{batch.text}</div>;
}

/** Solo las raíces del canvas pueden alojar código: sus descendientes no necesitan observar la sesión. */
function ActiveCodeSurface({ nodeId }: { nodeId: string }) {
  const docId = useRenderDocumentState(s => s.docId);
  const active = useCodeSession(s => s.session?.docId === docId && s.session.id === nodeId);
  return active ? <Suspense fallback={null}><CodeLayerSurface /></Suspense> : null;
}

function InstanceView({ node, parentLayout }: { node: JavNode; parentLayout: ParentLayout }) {
  const resources = useMemo(() => createNodeResourcesSelector(node), [node]);
  const doc = useRenderDocumentState(s => resources(s.doc));
  const inherited = useInheritedModes();
  // La raíz expandida ya trae el `theme` combinado (componente ⊕ instancia): NodeView lo aplica.
  const expanded = useRenderDocumentState(useMemo(() => createInstanceExpansionSelector(node), [node]));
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
  // Lo que se edita es el texto de cuando se entró: si un agente u otra ventana lo cambia mientras tanto, React no
  // reescribe lo que se está tecleando; y sin haber tecleado no se guarda nada encima de lo suyo.
  const [before] = useState(text);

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
    const value = ref.current?.innerText.replace(/\n$/, "") ?? before;
    commitCanvasText(id, before, value);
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
        if (e.nativeEvent.isComposing) return;
        if (textStyleKey(e)) e.preventDefault();
        else if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          ref.current?.blur();
        }
      }}
    >
      {before}
    </div>
  );
}

/** Nodo icono: el contenedor ya tiene su tamaño, así que mientras el fragmento carga queda vacío sin mover nada. */
function IconView({ attrs, set, name }: { attrs: Record<string, unknown>; set: IconSetId; name: string | undefined }) {
  const glyph = useCanvasIcon(set, name);
  if (!glyph) return <div {...attrs} {...{ [ICON_PENDING_ATTR]: "" }} />;
  return (
    <div {...attrs}>
      <IconGlyph glyph={glyph} />
    </div>
  );
}

/** Ancho del trazo invisible del hit-test: el del borde o al menos 8 px de pantalla, lo que sea mayor (`--jav-zoom` lo pone `hitZoom.ts` en el lienzo, por escalones: 8–11,3 px; el contenedor en Presentar, exacto). */
const hitStroke = (width: number) => `max(${width}px, calc(8px / var(--jav-zoom, 1)))`;

/**
 * Vector (spec 020 · D3, D12): `div` del relleno recortado con `clip-path` (o uno por capa) y un `<svg>` con bordes,
 * remates y un trazo invisible por subtrayecto para el hit-test. La caja (`attrs`) va sin puntero: el `clip-path`
 * recorta el hit-test del relleno en Chromium, y el `<svg>` solo capta en los trazos invisibles y en los remates.
 * Geometría y colores salen de `vectorRender` (core); aquí solo se pinta y se decide el puntero.
 */
function VectorView({ attrs, doc, node, modes }: { attrs: Record<string, unknown>; doc: RenderResources; node: JavNode; modes: ThemeModes | undefined }) {
  const textPathId = useId();
  const v = useMemo(() => vectorRender(doc, node, modes), [doc, node, modes]);
  if (!v) return <div {...attrs} />;
  const fills = v.layers ?? (v.fill ? [v.fill] : []);
  return (
    <div {...attrs}>
      {fills.map((css, i) => (
        <div key={i} aria-hidden="true" data-jav-paint="" style={{ ...(css as CSSProperties), pointerEvents: "auto" }} />
      ))}
      {v.d && (
        <svg
          aria-hidden="true"
          width={v.svgWidth}
          height={v.svgHeight}
          viewBox={`0 0 ${v.svgWidth} ${v.svgHeight}`}
          fill="none"
          style={{ ...(VECTOR_SVG_BASE as CSSProperties), pointerEvents: "none" }}
        >
          {v.text && <><defs><path id={textPathId} d={v.d} /></defs><text fill={v.text.color} fontFamily={v.text.font} fontSize={v.text.size} style={{ pointerEvents: "auto" }}><textPath href={`#${textPathId}`} startOffset={v.text.offset}>{v.text.text}</textPath></text></>}
          {v.strokes.map((s, i) => (
            <path
              key={`s${i}`}
              d={s.d}
              stroke={s.color}
              strokeWidth={s.width}
              strokeLinecap={s.cap}
              strokeLinejoin={s.join}
              strokeDasharray={s.dash}
            />
          ))}
          {v.arrows.map((a, i) =>
            a.fill ? (
              <path key={`a${i}`} d={a.d} fill={a.fill} style={{ pointerEvents: "visiblePainted" }} />
            ) : (
              <path
                key={`a${i}`}
                d={a.d}
                stroke={a.stroke ?? "none"}
                strokeWidth={a.width}
                strokeLinecap={a.cap}
                strokeLinejoin={a.join}
                style={{ pointerEvents: "visibleStroke" }}
              />
            ),
          )}
          {v.hitPaths.map((d, i) => (
            <path
              key={`h${i}`}
              d={d}
              stroke="transparent"
              strokeLinecap="round"
              strokeLinejoin="round"
              data-jav-hit=""
              // Oculto: es transparente y `pointer-events: stroke` capta igual (SVG 2 ignora `visibility` con ese
              // valor). Visible, Chromium lo pinta y su ancho (8 px de pantalla, cientos de unidades a zoom alejado)
              // agranda el área de pintura de cada vector.
              style={{ pointerEvents: "stroke", visibility: "hidden", strokeWidth: hitStroke(v.hitWidth) }}
            />
          ))}
        </svg>
      )}
    </div>
  );
}
