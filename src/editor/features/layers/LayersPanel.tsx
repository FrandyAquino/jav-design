import { AlertTriangle, Boxes, ChevronRight, Circle, Component, Diamond, Eye, EyeOff, Frame, Group, Image, Link2, Lock, Pentagon, Smile, Spline, Square, SquareDashed, Star, Type, Unlock } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { create } from "zustand";
import type { Op } from "../../../core/operations/ops.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { openContextMenuAtSelection } from "../../state/actions.ts";
import { nodeEl } from "../../lib/dom.ts";
import { layerLabel, pageRoots, positionWithin } from "../../lib/doc.ts";
import { sendOps, updateNode } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { PagesPanel } from "./PagesPanel.tsx";
import { ResizeHandle, usePanelWidth } from "../../ui/ResizeHandle.tsx";
import { LibrariesPanel } from "../libraries/LibrariesPanel.tsx";
import { SlidesPanel } from "../slides/SlidesPanel.tsx";
import { acceptsInside, layerDropMove, slotRowMeta, slotRowSuffix, type SlotRowMeta } from "./slotLayers.ts";
import { bindMark, childPropNames, isSetRow, variantChips, type VariantChip } from "./variantLayers.ts";

type LeftTab = "layers" | "libraries" | "slides";
const LEFT_TABS: { id: LeftTab; label: string }[] = [
  { id: "layers", label: "Capas" },
  { id: "libraries", label: "Librerías" },
  { id: "slides", label: "Diapositivas" },
];

function readLeftTab(): LeftTab {
  try {
    const saved = localStorage.getItem("jav.leftTab");
    return saved === "libraries" || saved === "slides" ? saved : "layers";
  } catch {
    return "layers";
  }
}

type DropPos = "before" | "after" | "inside";
// focusId: última fila enfocada. open: plegado manual por id (por defecto solo el nivel 0 está desplegado).
// El estado de plegado vive aquí para que el panel pueda derivar qué filas son visibles.
const useTreeFocus = create<{ focusId: string | null; open: Record<string, boolean> }>(() => ({ focusId: null, open: {} }));
const isOpen = (open: Record<string, boolean>, id: string, depth: number) => open[id] ?? depth < 1;

function visibleIds(nodes: JavNode[], depth: number, open: Record<string, boolean>, out: string[] = []): string[] {
  for (const n of nodes) {
    out.push(n.id);
    if (n.children?.length && isOpen(open, n.id, depth)) visibleIds(n.children, depth + 1, open, out);
  }
  return out;
}
/** Ids de los ancestros de `id` (de la raíz hacia abajo), o null si no está en el árbol. */
function pathTo(nodes: JavNode[], id: string): string[] | null {
  for (const n of nodes) {
    if (n.id === id) return [];
    const sub = n.children ? pathTo(n.children, id) : null;
    if (sub) return [n.id, ...sub];
  }
  return null;
}

const useDnd = create<{ dragging: string | null; over: { id: string; pos: DropPos } | null }>(() => ({ dragging: null, over: null }));

function dropPosition(e: DragEvent<HTMLElement>, node: JavNode): DropPos {
  const r = e.currentTarget.getBoundingClientRect();
  const t = (e.clientY - r.top) / r.height;
  // «Dentro»: frames, grupos e instancias de un componente con un solo slot (spec 030 · D10).
  if (acceptsInside(useEditor.getState().doc, node)) return t < 0.25 ? "before" : t > 0.75 ? "after" : "inside";
  return t < 0.5 ? "before" : "after";
}

function drop(movingId: string, targetId: string, pos: DropPos) {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  // El destino (también `inst/slot` con índice del slot) sale de slotLayers.ts; aquí solo lo que mide el DOM.
  const move = layerDropMove(doc, movingId, targetId, pos);
  if (!move) return;
  const ops: Op[] = [move];
  if (pos === "inside" && locate(doc, targetId)?.node.type === "group") {
    // Un hijo de grupo lleva x/y relativos al grupo: se mide antes de mover para que no salte.
    const from = nodeEl(movingId);
    const to = nodeEl(targetId);
    if (from && to) ops.push({ op: "update", id: movingId, props: positionWithin(from.getBoundingClientRect(), to.getBoundingClientRect(), useEditor.getState().camera.zoom) });
  }
  sendOps(ops, "Mover capa");
}

function TypeIcon({ node }: { node: JavNode }) {
  const size = 12;
  if (node.reusable) return <Component size={size} className="text-component" />;
  // Spec 031 · D13: un conjunto de variantes es un frame, pero se distingue como componente.
  if (isSetRow(node)) return <Boxes size={size} className="text-component" />;
  // Spec 023 · D11: la máscara lleva su propio icono en vez del de su tipo.
  if (node.mask) return <SquareDashed size={size} />;
  switch (node.type) {
    case "frame":
      return <Frame size={size} />;
    case "group":
      return <Group size={size} />;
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
    case "path":
      return <Spline size={size} />;
    case "polygon":
      return <Pentagon size={size} />;
    case "star":
      return <Star size={size} />;
  }
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (value: string | null, byKeyboard: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const end = (value: string | null, byKeyboard: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(value, byKeyboard);
  };
  return (
    <input
      ref={ref}
      defaultValue={initial}
      aria-label="Renombrar capa"
      spellCheck={false}
      className="h-6 min-w-0 flex-1 rounded-md border border-accent bg-field px-1.5 text-[12px] text-fg outline-none"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => end(e.currentTarget.value, false)}
      onKeyDown={(e) => {
        // Nada de lo que se teclea aquí llega a los atajos globales ni a la navegación de la fila.
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          end(e.currentTarget.value, true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          end(null, true);
        }
      }}
    />
  );
}

function Row({
  node,
  depth,
  pos,
  size,
  tabbableId,
  slot,
  variant,
  propNames = null,
  inSet = false,
}: {
  node: JavNode;
  depth: number;
  pos: number;
  size: number;
  tabbableId: string | null;
  slot?: SlotRowMeta;
  /** Spec 031: chip de valores si la fila es una variante de un conjunto. */
  variant?: VariantChip;
  /** Spec 031: nombres de las propiedades que puede vincular esta capa (del componente o conjunto que la contiene). */
  propNames?: ReadonlyMap<string, string> | null;
  /** La fila es hija directa de un conjunto. */
  inSet?: boolean;
}) {
  const selected = useEditor((s) => s.selection.includes(node.id));
  const hovered = useEditor((s) => s.hover === node.id);
  const flashing = useEditor((s) => (s.flash[node.id]?.until ?? 0) > Date.now());
  const open = useTreeFocus((t) => isOpen(t.open, node.id, depth));
  const setOpen = (v: boolean) => useTreeFocus.setState((t) => ({ open: { ...t.open, [node.id]: v } }));
  const name = layerLabel(node);
  const hidden = node.visible === false;
  const tabbable = tabbableId === node.id;
  const hasChildren = !!node.children?.length;
  const over = useDnd((d) => (d.over?.id === node.id ? d.over.pos : null));

  // El renombrado vive en el store para que el menú contextual (y F2 en el canvas) lo abra.
  const editing = useEditor((s) => s.renaming === node.id);
  const setEditing = (v: boolean) => useEditor.setState({ renaming: v ? node.id : null });
  const locked = node.locked === true;
  const rowRef = useRef<HTMLDivElement>(null);
  const finish = (value: string | null, byKeyboard: boolean) => {
    setEditing(false);
    const next = value?.trim();
    if (next && next !== name && next !== node.name) updateNode(node.id, { name: next });
    // Con Enter/Esc el foco vuelve a la fila; si se cerró por blur, el foco ya está donde el usuario hizo clic.
    if (byKeyboard) queueMicrotask(() => rowRef.current?.focus());
  };

  let children: ReactNode = null;
  if (open && hasChildren) {
    // Contenido de slots (spec 030): el árbol se repinta con cada cambio del documento, así que basta leerlo aquí.
    const metas = node.type === "instance" ? slotRowMeta(useEditor.getState().doc, node) : null;
    // Variantes y propiedades (spec 031): lo calcula el padre para que cada fila no tenga que buscar a sus ancestros.
    const chips = variantChips(node);
    const names = childPropNames(node, inSet, propNames);
    children = node.children!.map((c, i, all) => (
      <Row key={c.id} node={c} depth={depth + 1} pos={i + 1} size={all.length} tabbableId={tabbableId} slot={metas?.get(c.id)} variant={chips?.get(c.id)} propNames={names} inSet={!!chips} />
    ));
  }
  const orphan = slot?.orphan === true;
  const bound = bindMark(node, propNames);
  const isSet = isSetRow(node);

  const select = (additive: boolean) => {
    const s = useEditor.getState();
    s.setSelection(additive ? (selected ? s.selection.filter((x) => x !== node.id) : [...s.selection, node.id]) : [node.id]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      e.stopPropagation();
      if (!selected) select(false);
      openContextMenuAtSelection("layers", e.currentTarget);
      return;
    }
    const rows = Array.from(e.currentTarget.closest('[role="tree"]')?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []);
    const i = rows.indexOf(e.currentTarget);
    let target: HTMLElement | undefined;
    switch (e.key) {
      case "ArrowDown":
        target = rows[i + 1] ?? rows[i];
        break;
      case "ArrowUp":
        target = rows[i - 1] ?? rows[i];
        break;
      case "Home":
        target = rows[0];
        break;
      case "End":
        target = rows[rows.length - 1];
        break;
      case "ArrowRight":
        if (hasChildren && !open) setOpen(true);
        else if (hasChildren) target = rows[i + 1];
        break;
      case "ArrowLeft":
        if (hasChildren && open) setOpen(false);
        else
          for (let j = i - 1; j >= 0; j--) {
            if (Number(rows[j]!.getAttribute("aria-level")) === depth) {
              target = rows[j];
              break;
            }
          }
        break;
      case "Enter":
      case " ":
        select(e.shiftKey);
        break;
      case "F2":
        select(false);
        setEditing(true);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    target?.focus();
  };

  return (
    <>
      <div
        ref={rowRef}
        role="treeitem"
        aria-keyshortcuts="F2"
        data-layer-id={node.id}
        aria-level={depth + 1}
        aria-selected={selected}
        aria-expanded={hasChildren ? open : undefined}
        aria-setsize={size}
        aria-posinset={pos}
        tabIndex={tabbable ? 0 : -1}
        onFocus={(e) => {
          if (e.target === e.currentTarget) useTreeFocus.setState({ focusId: node.id });
        }}
        onKeyDown={onKeyDown}
        draggable={!editing}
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
        className={`group relative flex h-7 cursor-default items-center gap-1.5 pr-2 text-[12px] focus-visible:outline-offset-[-2px] ${
          selected ? "bg-accent/15 text-fg" : hovered ? "bg-field text-fg" : "text-muted hover:bg-field hover:text-fg"
        } ${hidden ? "opacity-50" : orphan ? "opacity-60" : ""}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onPointerEnter={() => useEditor.getState().setHover(node.id)}
        onPointerLeave={() => useEditor.getState().setHover(null)}
        onClick={(e) => select(e.shiftKey)}
        onContextMenu={(e) => {
          e.preventDefault();
          // Clic derecho fuera de la selección: primero se elige esa capa (como en Figma).
          if (!selected) select(false);
          useEditor.setState({ contextMenu: { x: e.clientX, y: e.clientY, source: "layers" } });
        }}
        onDoubleClick={() => {
          select(false);
          setEditing(true);
        }}
      >
        {over === "before" && <span className="pointer-events-none absolute inset-x-2 top-0 h-0.5 rounded bg-accent" />}
        {over === "after" && <span className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded bg-accent" />}
        {over === "inside" && <span className="pointer-events-none absolute inset-0.5 rounded border border-accent" />}
        <button
          tabIndex={-1}
          aria-label={`${open ? "Plegar" : "Desplegar"} «${name}»`}
          className={`grid size-4 shrink-0 place-items-center ${hasChildren ? "" : "invisible"}`}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          <ChevronRight size={11} className={`transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        </button>
        <span className="shrink-0">
          <TypeIcon node={node} />
        </span>
        {editing ? (
          <RenameInput initial={name} onDone={finish} />
        ) : (
          // Con chip de slot el nombre parte de su ancho (flex-auto) y el chip, que encoge 4×, se recorta antes.
          // Con chip de variante el nombre solo toma el sobrante (flex-1) pero no baja de 40 px; el chip (≤ 96 px)
          // se recorta después: sus valores dicen más que el nombre, que suele repetirlos.
          <span data-tip={name} className={`${variant ? "min-w-10" : "min-w-0"} ${slot?.chip ? "flex-auto" : bound ? "shrink" : "flex-1"} truncate ${node.reusable || isSet || node.type === "instance" ? "text-component" : ""}`}>
            {name}
            {slot && <span className="sr-only">{slotRowSuffix(slot)}</span>}
            {variant && <span className="sr-only">{variant.suffix}</span>}
            {bound && <span className="sr-only">{bound.suffix}</span>}
          </span>
        )}
        {bound && !editing && (
          <span aria-hidden="true" data-tip={bound.tip} data-jav-bind-mark="" className="grid shrink-0 place-items-center text-component/80">
            <Link2 size={11} />
          </span>
        )}
        {/* Con marca de vínculo el nombre ya no llena la fila: este hueco empuja los botones a la derecha. */}
        {bound && !editing && <span aria-hidden="true" className="flex-1" />}
        {variant && !editing && (
          <span aria-hidden="true" data-tip={variant.tip} data-jav-variant-chip="" className="hidden max-w-[96px] min-w-0 truncate text-[11px] text-muted @[220px]:block">
            {variant.chip}
          </span>
        )}
        {orphan && (
          <span aria-hidden="true" data-tip="Su slot ya no existe: no se ve. Muévela o bórrala" className="grid shrink-0 place-items-center text-danger">
            <AlertTriangle size={12} />
          </span>
        )}
        {slot?.chip && !editing && (
          <span aria-hidden="true" data-tip={`En el slot «${slot.chip}»`} className="hidden max-w-[72px] min-w-0 shrink-[4] truncate text-[11px] text-muted @[220px]:block">
            {slot.chip}
          </span>
        )}
        {node.mask && !editing && <span className="shrink-0 text-[11px] text-muted">Máscara</span>}
        {flashing && <span className="size-1.5 shrink-0 rounded-full bg-agent" data-tip="Editado por un agente" />}
        <button
          tabIndex={tabbable ? 0 : -1}
          aria-label={`Bloquear «${name}»`}
          aria-pressed={locked}
          data-tip={locked ? "Desbloquear" : "Bloquear"}
          className={`grid size-5 shrink-0 place-items-center rounded hover:bg-panel-hi focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 ${locked ? "opacity-100" : "opacity-0"}`}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            updateNode(node.id, { locked: locked ? null : true });
          }}
        >
          {locked ? <Lock size={12} /> : <Unlock size={12} />}
        </button>
        <button
          tabIndex={tabbable ? 0 : -1}
          aria-label={`Ocultar «${name}»`}
          aria-pressed={hidden}
          data-tip={hidden ? "Mostrar" : "Ocultar"}
          className={`grid size-5 shrink-0 place-items-center rounded hover:bg-panel-hi focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 ${hidden ? "opacity-100" : "opacity-0"}`}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            updateNode(node.id, { visible: hidden ? null : false });
          }}
        >
          {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
        </button>
      </div>
      {children}
    </>
  );
}

export function LayersPanel() {
  const panel = usePanelWidth("layers", 240, 200, 440);
  const shown = useEditor((s) => s.panels);
  const count = useEditor((s) => pageRoots(s.doc, s.pageId || s.doc?.pages[0]?.id || "").length);
  const [tab, setTabState] = useState<LeftTab>(readLeftTab);
  // Renombrar desde el menú contextual con otra pestaña abierta: vuelve a Capas para mostrar el campo.
  const renaming = useEditor((s) => s.renaming);
  if (renaming && tab !== "layers") setTabState("layers");
  const tabRefs = useRef<Record<LeftTab, HTMLButtonElement | null>>({ layers: null, libraries: null, slides: null });
  const setTab = (next: LeftTab) => {
    setTabState(next);
    try {
      localStorage.setItem("jav.leftTab", next);
    } catch {
      // Sin almacenamiento disponible.
    }
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    e.stopPropagation();
    const i = LEFT_TABS.findIndex((t) => t.id === tab);
    const n = LEFT_TABS.length;
    const j = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + n) % n;
    const next = LEFT_TABS[j]!.id;
    setTab(next);
    tabRefs.current[next]?.focus();
  };
  return (
    // Cerrado se oculta sin desmontar: conserva plegado, foco y scroll del árbol.
    <aside hidden={!shown} aria-label="Capas, librerías y diapositivas" style={{ width: panel.width }} className="relative flex shrink-0 flex-col border-r border-line bg-panel">
      <ResizeHandle panel={panel} edge="right" label="Ancho del panel de capas" />
      <PagesPanel />
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line pl-1.5 pr-3">
        {/* Tres pestañas a 200 px de panel no caben siempre: la lista se desplaza en horizontal antes que recortar nombres. */}
        <div role="tablist" aria-label="Panel izquierdo" className="flex min-w-0 items-center gap-0.5 overflow-x-auto p-px [scrollbar-width:none]">
          {LEFT_TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={`left-tab-${t.id}`}
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`left-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={onTabKey}
              className={`flex h-7 shrink-0 items-center rounded-md px-2 text-[12px] font-medium transition-colors duration-150 ${tab === t.id ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === "layers" && (
          <span className="ml-auto text-[11px] text-muted tabular-nums" title={`${count} capas en la raíz de la página`}>
            {count}
          </span>
        )}
      </div>
      {/* Solo la pestaña activa monta contenido y suscripciones al documento. */}
      {LEFT_TABS.map((t) => (
        <div
          key={t.id}
          id={`left-panel-${t.id}`}
          role="tabpanel"
          aria-labelledby={`left-tab-${t.id}`}
          hidden={tab !== t.id}
          className={`min-h-0 flex-1 flex-col ${tab === t.id ? "flex animate-fade-in motion-reduce:animate-none" : "hidden"}`}
        >
          {tab === t.id && (t.id === "layers" ? <LayersTree /> : t.id === "libraries" ? <LibrariesPanel /> : <SlidesPanel />)}
        </div>
      ))}
    </aside>
  );
}

function LayersTree() {
  const doc = useEditor((s) => s.doc);
  const treeRef = useRef<HTMLDivElement>(null);
  const focusId = useTreeFocus((t) => t.focusId);
  const open = useTreeFocus((t) => t.open);
  const selection = useEditor((s) => s.selection);
  const prevVisible = useRef<string[]>([]);
  const hadFocus = useRef(false);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  // Raíces de la página activa: el array del documento (estable entre renders si no cambia).
  const roots = useEditor((s) => pageRoots(s.doc, s.pageId || s.doc?.pages[0]?.id || ""));
  const lastDocId = useRef(docId);
  const lastPageId = useRef(pageId);

  // El plegado y la última fila enfocada son de cada documento: al cambiar de documento se reinician.
  useEffect(() => {
    if (lastDocId.current === docId) return;
    lastDocId.current = docId;
    hadFocus.current = false;
    useTreeFocus.setState({ focusId: null, open: {} });
  }, [docId]);

  // Lo que se selecciona en el canvas se revela aquí: se despliegan sus ancestros y la fila entra en vista.
  useEffect(() => {
    if (!doc || selection.length === 0) return;
    const target = selection[selection.length - 1]!.split("/")[0]!;
    const ancestors = pathTo(roots, target);
    if (!ancestors) return;
    const { open } = useTreeFocus.getState();
    if (ancestors.some((id, d) => !isOpen(open, id, d))) {
      useTreeFocus.setState({ open: { ...open, ...Object.fromEntries(ancestors.map((id) => [id, true])) } });
    }
    requestAnimationFrame(() => {
      treeRef.current?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(target)}"]`)?.scrollIntoView({ block: "nearest" });
    });
  }, [selection, doc, roots]);

  // Al cambiar de página, la última fila enfocada era de la otra página: no se intenta recolocar el foco.
  useEffect(() => {
    if (lastPageId.current === pageId) return;
    lastPageId.current = pageId;
    hadFocus.current = false;
    useTreeFocus.setState({ focusId: null });
  }, [pageId]);

  // Exactamente una fila tabbable, derivada en render: la última enfocada si sigue visible,
  // si no la primera seleccionada visible, si no la primera.
  const visible = visibleIds(roots, 0, open);
  const tabbableId = (focusId && visible.includes(focusId) ? focusId : visible.find((id) => selection.includes(id))) ?? visible[0] ?? null;

  // Si la fila enfocada se borró del documento, el foco pasa a la vecina (siguiente visible, si no la anterior, si no el árbol).
  useEffect(() => {
    const tree = treeRef.current;
    if (doc && tree && focusId && !visible.includes(focusId)) {
      if (locate(doc, focusId)) {
        hadFocus.current = false; // plegada, no borrada: el Tab ya cae en la fila de reserva
      } else if (hadFocus.current && (!document.activeElement || document.activeElement === document.body)) {
        const prev = prevVisible.current;
        const i = prev.indexOf(focusId);
        const candidates = i < 0 ? [] : [...prev.slice(i + 1), ...prev.slice(0, i).reverse()];
        const next = candidates.find((id) => visible.includes(id));
        hadFocus.current = false;
        useTreeFocus.setState({ focusId: next ?? null });
        const el = next ? tree.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(next)}"]`) : null;
        (el ?? tree).focus();
      }
    }
    prevVisible.current = visible;
  });
  const empty = !!doc && roots.length === 0;
  return (
    <>
      <div
        ref={treeRef}
        role="tree"
        aria-label="Capas"
        aria-multiselectable
        tabIndex={-1}
        onFocus={() => (hadFocus.current = true)}
        onBlur={(e) => {
          // Mover el foco entre filas (↑/↓) dispara blur→focus síncronos: no es abandonar el árbol.
          if (treeRef.current?.contains(e.relatedTarget as Node | null)) return;
          const el = e.target as Element;
          // Si la fila ya no está en el DOM fue borrada, no abandonada: se conserva para devolver el foco.
          queueMicrotask(() => {
            if (el.isConnected) hadFocus.current = false;
          });
        }}
        hidden={empty}
        className="@container min-h-0 flex-1 overflow-y-auto py-1.5 outline-none"
      >
        {roots.map((n, i, all) => <Row key={n.id} node={n} depth={0} pos={i + 1} size={all.length} tabbableId={tabbableId} />)}
      </div>
      {empty && (
        <p className="px-4 py-6 text-[12px] leading-relaxed text-muted">
          Aún no hay capas. Crea un frame <span className="whitespace-nowrap">con <kbd className="rounded border border-line px-1 font-mono text-[11px] text-muted-hi">F</kbd>.</span>
        </p>
      )}
    </>
  );
}
