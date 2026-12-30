import { AlertTriangle, ChevronRight, Eye, EyeOff, Link2, Lock, Unlock } from "lucide-react";
import { memo, useEffect, useId, useRef, type KeyboardEvent } from "react";
import { layerLabel } from "../../lib/doc.ts";
import { updateNode } from "../../services/net.ts";
import { keyPlatform } from "../../lib/keyboardScope.ts";
import { openContextMenuAtSelection } from "../../state/actions.ts";
import { commandKeyHandler } from "../../state/appHotkeys.ts";
import { claimPress } from "../../state/modeHotkeys.ts";
import { useEditor } from "../../state/store.ts";
import type { LayerFilterResult } from "./layerFilter.ts";
import { dropLayer, dropPosition, endLayerDrag, selectionAfterClick, startLayerDrag, useDnd, useTreeFocus } from "./layerTreeState.ts";
import { NAV_KEYS, type LayerRowModel, type NavKey } from "./layerWindow.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { layerRowStateSuffix } from "./layerRowLabel.ts";
import { LayerTypeIcon } from "./LayerTypeIcon.tsx";
import { slotRowSuffix } from "./slotLayers.ts";
import { bindMark, isSetRow } from "./variantLayers.ts";

/** Bloquear y Ocultar solo ocupan sitio cuando se ven: el resto del tiempo ese ancho es del nombre. Siguen siendo enfocables. */
const actionClass = (on: boolean) =>
  `grid h-5 shrink-0 place-items-center overflow-hidden rounded hover:bg-panel-hi ${on ? "w-5" : "-ml-1.5 w-0 opacity-0 group-focus-within:ml-0 group-focus-within:w-5 group-focus-within:opacity-100 group-hover:ml-0 group-hover:w-5 group-hover:opacity-100"}`;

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
      className="h-6 min-w-0 flex-1 rounded-md border border-focus bg-field px-1.5 text-[12px] text-fg outline-none"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => end(e.currentTarget.value, false)}
      onKeyDown={(e) => {
        // Nada de lo que se teclea aquí llega a los atajos globales ni a la navegación de la fila.
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          claimPress(e.nativeEvent);
          end(e.currentTarget.value, true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          // Mantener Esc cancela el nombre y nada más: sus repeticiones no suben al lienzo desde la fila.
          claimPress(e.nativeEvent);
          end(null, true);
        }
      }}
    />
  );
}

/** F2 renombra; ⌘⇧H oculta y ⌘⇧L bloquea la selección (sustituyen a los botones, fuera del nombre de la fila). */
const MOD = isMac() ? "Meta" : "Control";
const ROW_SHORTCUTS = `F2 ${MOD}+Shift+H ${MOD}+Shift+L`;

const platform = keyPlatform();

/** Teclas de navegación que resuelve el árbol sobre el modelo de filas (también hacia filas sin montar). */
export type RowNav = (index: number, key: NavKey) => void;

/**
 * Una fila del árbol (Sprint 7 · requisito 8): ya no pinta a sus hijos. `LayersTree` aplana el árbol con
 * `flattenLayers` y monta solo las filas de la ventana, colocadas en `top` (px dentro del árbol).
 */
export const LayerRow = memo(function LayerRow({
  row,
  index,
  top,
  tabbable,
  filter,
  onNav,
}: {
  row: LayerRowModel;
  index: number;
  top: number;
  tabbable: boolean;
  /** Búsqueda o filtros activos: solo se pintan coincidencias y sus ancestros, desplegados. */
  filter: LayerFilterResult | null;
  onNav: RowNav;
}) {
  const { node, depth, pos, size, slot, variant, propNames, hasChildren } = row;
  const selected = useEditor((s) => s.selection.includes(node.id));
  const hovered = useEditor((s) => s.hover === node.id);
  const flashing = useEditor((s) => (s.flash[node.id]?.until ?? 0) > Date.now());
  // Con filtro, una rama con coincidencias se ve desplegada sin tocar el plegado manual (vuelve al limpiar).
  const open = row.expanded;
  const setOpen = (v: boolean) => {
    if (!filter) useTreeFocus.setState((t) => ({ open: { ...t.open, [node.id]: v } }));
  };
  const context = !!filter && !filter.matches.has(node.id);
  const name = layerLabel(node);
  const hidden = node.visible === false;
  const over = useDnd((d) => (d.over?.id === node.id ? d.over.pos : null));

  // El renombrado vive en el store para que el menú contextual (y F2 en el canvas) lo abra.
  const editing = useEditor((s) => s.renaming === node.id);
  const setEditing = (v: boolean) => useEditor.setState({ renaming: v ? node.id : null });
  const locked = node.locked === true;
  const rowRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const finish = (value: string | null, byKeyboard: boolean) => {
    setEditing(false);
    const next = value?.trim();
    if (next && next !== name && next !== node.name) updateNode(node.id, { name: next });
    // Con Enter/Esc el foco vuelve a la fila; si se cerró por blur, el foco ya está donde el usuario hizo clic.
    if (byKeyboard) queueMicrotask(() => rowRef.current?.focus());
  };

  const orphan = slot?.orphan === true;
  const bound = bindMark(node, propNames);
  const isSet = isSetRow(node);

  const select = (how: "only" | "toggle" | "range") => {
    const s = useEditor.getState();
    s.setSelection(selectionAfterClick(node.id, s.selection, how));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    // Comandos de la fila enfocada (registro `layerRow`): eligen antes la fila, que puede no estar seleccionada.
    const row = e.currentTarget;
    const used = commandKeyHandler({
      "layerRow.contextMenu": () => {
        if (!selected) select("only");
        openContextMenuAtSelection("layers", row);
      },
      "layerRow.rename": () => {
        select("only");
        setEditing(true);
      },
    }, platform)(e.nativeEvent);
    if (used) {
      // También la repetición de la tecla: no llega al lienzo (que renombraría o abriría su propio menú).
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Navegación del árbol (ARIA): sigue siendo local.
    if (NAV_KEYS.has(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      onNav(index, e.key as NavKey);
      return;
    }
    switch (e.key) {
      case "Enter":
      case " ":
        select(e.shiftKey ? "toggle" : "only");
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
      <div
        ref={rowRef}
        role="treeitem"
        aria-keyshortcuts={ROW_SHORTCUTS}
        // El nombre sale solo del nombre con sus sufijos: plegar, bloquear y ocultar no entran en él.
        aria-labelledby={editing ? undefined : labelId}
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
          startLayerDrag(node.id);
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
          const { from, over } = useDnd.getState();
          endLayerDrag();
          if (filter) return;
          if (from && over) void dropLayer(from, over.id, over.pos);
          if (over?.pos === "inside") setOpen(true);
        }}
        onDragEnd={endLayerDrag}
        data-selected={selected || undefined}
        className={`group absolute inset-x-0 flex h-[30px] cursor-default items-center gap-1.5 rounded-lg pr-2 text-[13px] text-[var(--shell-ink)] focus-visible:outline-offset-[-2px] ${
          selected ? "bg-[color-mix(in_srgb,var(--shell-accent)_12%,transparent)] font-semibold shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--shell-accent)_35%,transparent)]" : hovered ? "bg-[var(--shell-active)]" : "hover:bg-[var(--shell-active)]"
        } ${hidden ? "opacity-50" : orphan ? "opacity-60" : ""}`}
        style={{ top, paddingLeft: `calc(6px + var(--layer-step) * ${depth})` }}
        onPointerEnter={() => useEditor.getState().setHover(node.id)}
        onPointerLeave={() => useEditor.getState().setHover(null)}
        onClick={(e) => select(e.shiftKey ? "range" : e.metaKey || e.ctrlKey ? "toggle" : "only")}
        onContextMenu={(e) => {
          e.preventDefault();
          // Clic derecho fuera de la selección: primero se elige esa capa (como en Figma).
          if (!selected) select("only");
          useEditor.setState({ contextMenu: { x: e.clientX, y: e.clientY, source: "layers" } });
        }}
        onDoubleClick={() => {
          select("only");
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
          className={`grid size-3 shrink-0 place-items-center text-[var(--shell-faint)] ${hasChildren ? "" : "invisible"} ${filter ? "cursor-default opacity-60" : ""}`}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          <ChevronRight size={12} className={`transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        </button>
        <span className={`shrink-0 ${selected ? "text-[var(--shell-accent)]" : "text-[var(--shell-muted)]"}`}>
          <LayerTypeIcon node={node} />
        </span>
        {editing ? (
          <RenameInput initial={name} onDone={finish} />
        ) : (
          // Con chip de slot el nombre parte de su ancho (flex-auto) y el chip, que encoge 4×, se recorta antes.
          // Con chip de variante el nombre solo toma el sobrante (flex-1) pero no baja de 40 px; el chip (≤ 96 px)
          // se recorta después: sus valores dicen más que el nombre, que suele repetirlos.
          // `relative`: los textos `sr-only` van detrás de un nombre largo y, sin él, ensanchaban el árbol con scroll horizontal.
          <span
            id={labelId}
            data-tip={name}
            className={`${variant ? "min-w-10 group-focus-within:min-w-0 group-hover:min-w-0" : "min-w-0"} ${slot?.chip ? "flex-auto" : bound ? "shrink" : "flex-1"} relative truncate ${node.reusable || isSet || node.type === "instance" ? "text-component" : ""} ${context ? "opacity-60" : ""}`}
          >
            {name}
            {slot && <span className="sr-only">{slotRowSuffix(slot)}</span>}
            {variant && <span className="sr-only">{variant.suffix}</span>}
            {bound && <span className="sr-only">{bound.suffix}</span>}
            <span className="sr-only">{layerRowStateSuffix(node, { agent: flashing })}</span>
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
        {node.mask && !editing && <span className="min-w-0 truncate text-[11px] text-muted">Máscara</span>}
        {flashing && <span className="size-1.5 shrink-0 rounded-full bg-agent" data-tip="Editado por un agente" />}
        {/* Al renombrar, todo el ancho es del campo. */}
        {!editing && <>
          <button
            tabIndex={tabbable ? 0 : -1}
            aria-label={`Bloquear «${name}»`}
            aria-pressed={locked}
            data-tip={locked ? "Desbloquear" : "Bloquear"}
            className={actionClass(locked)}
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
            className={actionClass(hidden)}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              updateNode(node.id, { visible: hidden ? null : false });
            }}
          >
            {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
          </button>
        </>}
      </div>
  );
});
