import { useEffect, useId, useMemo, useRef } from "react";
import { locate } from "../../../core/model/tree.ts";
import { pageRoots } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { filterLayers } from "./layerFilter.ts";
import { LayerRow } from "./LayerRow.tsx";
import { LayerSearch } from "./LayerSearch.tsx";
import { isOpen, neighborFocus, pathTo, tabbableRowId, visibleRows } from "./layerTreeModel.ts";
import { resetLayerQuery, syncLayerDocument, useLayerQuery, useTreeFocus } from "./layerTreeState.ts";

const rowIn = (tree: HTMLElement | null, id: string) => tree?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(id)}"]`) ?? null;

/** Pestaña «Capas»: buscador y árbol de la página activa. */
export function LayersTree() {
  const doc = useEditor((s) => s.doc);
  const treeRef = useRef<HTMLDivElement>(null);
  const treeId = useId();
  const focusId = useTreeFocus((t) => t.focusId);
  const open = useTreeFocus((t) => t.open);
  const query = useLayerQuery((s) => s.query);
  const selection = useEditor((s) => s.selection);
  const prevVisible = useRef<string[]>([]);
  const hadFocus = useRef(false);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  // Raíces de la página activa: el array del documento (estable entre renders si no cambia).
  const roots = useEditor((s) => pageRoots(s.doc, s.pageId || s.doc?.pages[0]?.id || ""));
  const lastPageId = useRef(pageId);
  // Se deriva del documento en cada cambio: renombrar, ocultar o bloquear actualiza los resultados sin más.
  const filter = useMemo(() => filterLayers(roots, query), [roots, query]);

  // Plegado, última fila enfocada y búsqueda son de cada documento: al cambiar de documento se reinician.
  useEffect(() => {
    hadFocus.current = false;
    syncLayerDocument(docId);
  }, [docId]);

  // Lo que se selecciona en el canvas se revela aquí: se despliegan sus ancestros y la fila entra en vista.
  // Con filtro no se toca el plegado manual (al limpiar vuelve tal cual); solo se lleva a la vista si se ve.
  useEffect(() => {
    if (!doc || selection.length === 0) return;
    const target = selection[selection.length - 1]!.split("/")[0]!;
    const ancestors = pathTo(roots, target);
    if (!ancestors) return;
    const { open } = useTreeFocus.getState();
    if (!filter && ancestors.some((id, d) => !isOpen(open, id, d))) {
      useTreeFocus.setState({ open: { ...open, ...Object.fromEntries(ancestors.map((id) => [id, true])) } });
    }
    requestAnimationFrame(() => rowIn(treeRef.current, target)?.scrollIntoView({ block: "nearest" }));
    // `filter` cambia con cada tecla: revelar solo responde a la selección y al documento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, doc, roots]);

  // Al cambiar de página, la última fila enfocada era de la otra página: no se intenta recolocar el foco.
  useEffect(() => {
    if (lastPageId.current === pageId) return;
    lastPageId.current = pageId;
    hadFocus.current = false;
    useTreeFocus.setState({ focusId: null });
  }, [pageId]);

  const rows = visibleRows(roots, open, filter);
  const visible = rows.map((r) => r.node.id);
  const tabbableId = tabbableRowId(visible, focusId, selection);

  // Si la fila enfocada desaparece (borrada, o fuera del filtro tras renombrar u ocultar), el foco pasa a la vecina.
  useEffect(() => {
    const tree = treeRef.current;
    if (doc && tree && focusId && !visible.includes(focusId)) {
      if (locate(doc, focusId) && !filter) {
        hadFocus.current = false; // plegada, no borrada: el Tab ya cae en la fila de reserva
      } else if (hadFocus.current && (!document.activeElement || document.activeElement === document.body)) {
        const next = neighborFocus(prevVisible.current, visible, focusId);
        hadFocus.current = false;
        useTreeFocus.setState({ focusId: next });
        (rowIn(tree, next ?? "") ?? tree).focus();
      }
    }
    prevVisible.current = visible;
  });

  const empty = !!doc && roots.length === 0;
  const noMatches = !empty && filter?.matchCount === 0;
  return (
    <>
      {!empty && <LayerSearch treeId={treeId} result={filter} onLeaveDown={() => tabbableId && rowIn(treeRef.current, tabbableId)?.focus()} />}
      <div
        ref={treeRef}
        id={treeId}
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
        hidden={empty || noMatches}
        className="@container min-h-0 flex-1 overflow-y-auto py-1.5 outline-none"
      >
        {rows
          .filter((r) => r.depth === 0)
          .map((r) => (
            <LayerRow key={r.node.id} node={r.node} depth={0} pos={r.pos} size={r.size} tabbableId={tabbableId} filter={filter} />
          ))}
      </div>
      {empty && (
        <p className="px-4 py-6 text-[12px] leading-relaxed text-muted">
          Aún no hay capas. Crea un frame <span className="whitespace-nowrap">con <kbd className="rounded border border-line px-1 font-mono text-[11px] text-muted-hi">F</kbd>.</span>
        </p>
      )}
      {noMatches && (
        <div className="px-4 py-6 text-[12px] leading-relaxed text-muted">
          <p>Ninguna capa de esta página coincide.</p>
          <button
            type="button"
            onClick={() => {
              resetLayerQuery();
              // El botón desaparece al limpiar: el foco vuelve al buscador, no al cuerpo de la página.
              queueMicrotask(() => document.querySelector<HTMLElement>(`input[aria-controls="${CSS.escape(treeId)}"]`)?.focus());
            }}
            className="mt-2 h-7 rounded-md bg-field px-2.5 text-[12px] font-medium text-fg hover:bg-panel-hi">
            Limpiar búsqueda y filtros
          </button>
        </div>
      )}
    </>
  );
}
