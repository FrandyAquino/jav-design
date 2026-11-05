import { AlertTriangle, ChevronRight, Eye, EyeOff, Link2, Lock, Unlock } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { layerLabel } from "../../lib/doc.ts";
import { updateNode } from "../../services/net.ts";
import { openContextMenuAtSelection } from "../../state/actions.ts";
import { useEditor } from "../../state/store.ts";
import type { LayerFilterResult } from "./layerFilter.ts";
import { dropLayer, dropPosition, useDnd, useTreeFocus } from "./layerTreeState.ts";
import { isOpen, shownChildren } from "./layerTreeModel.ts";
import { LayerTypeIcon } from "./LayerTypeIcon.tsx";
import { slotRowMeta, slotRowSuffix, type SlotRowMeta } from "./slotLayers.ts";
import { bindMark, childPropNames, isSetRow, variantChips, type VariantChip } from "./variantLayers.ts";

/** Motivo visible de que no se pueda arrastrar ni plegar mientras se filtra: el árbol filtrado no es el real. */
export const FILTERED_DND_TIP = "Limpia la búsqueda para reordenar o plegar capas";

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

export function LayerRow({
  node,
  depth,
  pos,
  size,
  tabbableId,
  filter,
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
  /** Búsqueda o filtros activos: solo se pintan coincidencias y sus ancestros, desplegados. */
  filter: LayerFilterResult | null;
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
  const manualOpen = useTreeFocus((t) => isOpen(t.open, node.id, depth));
  const kids = shownChildren(node, filter);
  const hasChildren = kids.length > 0;
  // Con filtro, una rama con coincidencias se ve desplegada sin tocar el plegado manual (vuelve al limpiar).
  const open = filter ? hasChildren : manualOpen;
  const setOpen = (v: boolean) => {
    if (!filter) useTreeFocus.setState((t) => ({ open: { ...t.open, [node.id]: v } }));
  };
  const context = !!filter && !filter.matches.has(node.id);
  const name = layerLabel(node);
  const hidden = node.visible === false;
  const tabbable = tabbableId === node.id;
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
    // Variantes y propiedades (spec 031): lo calcula el padre sobre todos sus hijos reales, también al filtrar.
    const chips = variantChips(node);
    const names = childPropNames(node, inSet, propNames);
    children = kids.map((c, i, all) => (
      <LayerRow key={c.id} node={c} depth={depth + 1} pos={i + 1} size={all.length} tabbableId={tabbableId} filter={filter} slot={metas?.get(c.id)} variant={chips?.get(c.id)} propNames={names} inSet={!!chips} />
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
    // Solo filas pintadas: con filtro, coincidencias y su contexto.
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
        // Con filtro no se pliega: ← va al padre.
        if (hasChildren && open && !filter) setOpen(false);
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
        data-layer-context={context ? "" : undefined}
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
        // Con filtro no se arrastra: el índice entre filas filtradas no es el del árbol real.
        draggable={!editing && !filter}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/x-jav-layer", node.id);
          useDnd.setState({ dragging: node.id });
        }}
        onDragOver={(e) => {
          const dragging = useDnd.getState().dragging;
          if (filter || !dragging || dragging === node.id) return;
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
          if (filter) return;
          if (dragging && over) dropLayer(dragging, over.id, over.pos);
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
          aria-disabled={filter ? true : undefined}
          data-tip={filter && hasChildren ? FILTERED_DND_TIP : undefined}
          className={`grid size-4 shrink-0 place-items-center ${hasChildren ? "" : "invisible"} ${filter ? "cursor-default opacity-60" : ""}`}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          <ChevronRight size={11} className={`transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        </button>
        <span className="shrink-0">
          <LayerTypeIcon node={node} />
        </span>
        {editing ? (
          <RenameInput initial={name} onDone={finish} />
        ) : (
          // Con chip de slot el nombre parte de su ancho (flex-auto) y el chip, que encoge 4×, se recorta antes.
          // Con chip de variante el nombre solo toma el sobrante (flex-1) pero no baja de 40 px; el chip (≤ 96 px)
          // se recorta después: sus valores dicen más que el nombre, que suele repetirlos.
          <span
            data-tip={name}
            className={`${variant ? "min-w-10" : "min-w-0"} ${slot?.chip ? "flex-auto" : bound ? "shrink" : "flex-1"} truncate ${node.reusable || isSet || node.type === "instance" ? "text-component" : ""} ${context ? "opacity-60" : ""}`}
          >
            {name}
            {slot && <span className="sr-only">{slotRowSuffix(slot)}</span>}
            {variant && <span className="sr-only">{variant.suffix}</span>}
            {bound && <span className="sr-only">{bound.suffix}</span>}
            {context && <span className="sr-only">, contiene coincidencias</span>}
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
