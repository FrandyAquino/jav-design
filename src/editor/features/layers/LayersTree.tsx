import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { locate } from "../../../core/model/tree.ts";
import { pageRoots } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { Hash, Type } from "lucide-react";
import { countLayers } from "./layerWindow.ts";
import styles from "./LayersTree.module.css";
import { useDeferredSelection } from "../../state/deferredSelection.ts";
import { revealLayer } from "../../state/actions.ts";
import { filterLayers, nextMatch } from "./layerFilter.ts";
import { LayerRow, type RowNav } from "./LayerRow.tsx";
import { LayerSearch } from "./LayerSearch.tsx";
import { firstMatchRowId, isOpen, neighborFocus, pathTo, tabbableRowId } from "./layerTreeModel.ts";
import { layerRange, resetLayerQuery, syncLayerDocument, useDnd, useLayerQuery, useTreeFocus } from "./layerTreeState.ts";
import { flattenLayers, indentStep, navAction, revealScrollTop, ROW_HEIGHT, TREE_PAD, treeHeight, windowRange } from "./layerWindow.ts";

const rowIn = (tree: HTMLElement | null, id: string) => tree?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(id)}"]`) ?? null;

export function LayersTree() {
  const doc = useEditor((s) => s.doc);
  const treeRef = useRef<HTMLDivElement>(null);
  const treeId = useId();
  const focusId = useTreeFocus((t) => t.focusId);
  const open = useTreeFocus((t) => t.open);
  const query = useLayerQuery((s) => s.query);
  // Revelar la fila y la fila tabulable siguen a la selección un frame después del contorno (F6); el resaltado de
  // cada fila (`LayerRow`) sigue siendo inmediato.
  const selection = useDeferredSelection();
  const prevVisible = useRef<string[]>([]);
  const hadFocus = useRef(false);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  // Raíces de la página activa: el array del documento (estable entre renders si no cambia).
  const roots = useEditor((s) => pageRoots(s.doc, s.pageId || s.doc?.pages[0]?.id || ""));
  const lastPageId = useRef(pageId);
  // Se deriva del documento en cada cambio: renombrar, ocultar o bloquear actualiza los resultados sin más.
  const filter = useMemo(() => filterLayers(roots, query), [roots, query]);
  // Vista del árbol (scroll y alto) en px: solo se pintan las filas que caen dentro, más un margen.
  const [view, setView] = useState({ top: 0, height: 0 });
  // Fila a enfocar en cuanto esté montada (teclado hacia una fila fuera de la ventana, o volver del buscador).
  const pendingFocus = useRef<string | null>(null);
  const renaming = useEditor((s) => s.renaming);
  const dragging = useDnd((d) => d.dragging);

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
    requestAnimationFrame(() => revealRow(target));
    // `filter` cambia con cada tecla: revelar solo responde a la selección, al documento y a limpiar el filtro
    // (con miles de filas, la elegida al filtrar queda lejos del scroll del árbol completo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, doc, roots, !filter]);

  // Al cambiar de página, la última fila enfocada era de la otra página: no se intenta recolocar el foco.
  useEffect(() => {
    if (lastPageId.current === pageId) return;
    lastPageId.current = pageId;
    hadFocus.current = false;
    useTreeFocus.setState({ focusId: null });
  }, [pageId]);

  const rows = useMemo(() => flattenLayers(doc, roots, open, filter), [doc, roots, open, filter]);
  const step = useMemo(() => indentStep(rows), [rows]);
  const visible = useMemo(() => rows.map((r) => r.node.id), [rows]);
  const indexOf = useMemo(() => new Map(visible.map((id, i) => [id, i])), [visible]);
  const tabbableId = tabbableRowId(visible, focusId, selection);
  layerRange.visible = visible;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const indexRef = useRef(indexOf);
  indexRef.current = indexOf;

  /** Enter / ⇧Enter en el buscador: elige la coincidencia siguiente o anterior y la lleva a la vista en el lienzo. */
  const stepMatch = (dir: 1 | -1) => {
    const next = nextMatch(visible, filter?.matches, useEditor.getState().selection[0], dir);
    if (next) revealLayer(next);
  };

  /** Lleva la fila `id` a la vista con el modelo (también si no está montada) y la monta en este render. */
  const revealRow = useCallback((id: string) => {
    const tree = treeRef.current;
    const i = indexRef.current.get(id);
    if (!tree || i === undefined) return false;
    const next = revealScrollTop(i, tree.scrollTop, tree.clientHeight);
    if (next !== tree.scrollTop) tree.scrollTop = next;
    setView((v) => (v.top === tree.scrollTop && v.height === tree.clientHeight ? v : { top: tree.scrollTop, height: tree.clientHeight }));
    return true;
  }, []);

  /** Enfoca la fila `id`: si no está montada, la revela y la enfoca tras pintarla. */
  const focusRow = useCallback((id: string | null) => {
    const tree = treeRef.current;
    if (!id || !tree) return;
    if (!revealRow(id)) return;
    const el = rowIn(tree, id);
    if (el) el.focus({ preventScroll: true });
    else pendingFocus.current = id;
  }, [revealRow]);

  const onNav: RowNav = useCallback((index, key) => {
    const action = navAction(rowsRef.current, index, key, !!filter);
    if (!action) return;
    if ("toggle" in action) {
      useTreeFocus.setState((t) => ({ open: { ...t.open, [action.toggle]: action.open } }));
      return;
    }
    const target = rowsRef.current[action.focus];
    if (target) focusRow(target.node.id);
  }, [filter, focusRow]);

  // Scroll y alto del árbol: se redondea a filas para no repintar en cada píxel.
  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    const read = () => {
      const top = Math.floor(tree.scrollTop / ROW_HEIGHT) * ROW_HEIGHT;
      const height = tree.clientHeight;
      setView((v) => (v.top === top && v.height === height ? v : { top, height }));
    };
    read();
    tree.addEventListener("scroll", read, { passive: true });
    const resize = new ResizeObserver(read);
    resize.observe(tree);
    return () => {
      tree.removeEventListener("scroll", read);
      resize.disconnect();
    };
  }, []);

  // Foco pendiente: la fila ya está montada tras este render.
  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    const el = rowIn(treeRef.current, id);
    if (el) {
      pendingFocus.current = null;
      el.focus({ preventScroll: true });
    } else if (!indexOf.has(id)) pendingFocus.current = null;
  });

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
        if (next) focusRow(next);
        else tree.focus();
      }
    }
    prevVisible.current = visible;
  });

  // Ventana + filas que no pueden desmontarse: la tabbable (Tab entra al árbol), la enfocada, la que se renombra
  // y la que se arrastra (si se desmonta, `dragend` no llega). En orden del árbol para el lector de pantalla.
  const { start, end } = windowRange(rows.length, view.top, view.height || 600);
  const mounted: number[] = [];
  for (let i = start; i < end; i++) mounted.push(i);
  for (const id of [tabbableId, focusId, renaming, dragging, pendingFocus.current]) {
    const i = id ? indexOf.get(id) : undefined;
    if (i !== undefined && (i < start || i >= end) && !mounted.includes(i)) mounted.push(i);
  }
  mounted.sort((a, b) => a - b);

  const empty = !!doc && roots.length === 0;
  const total = useMemo(() => countLayers(roots), [roots]);
  const noMatches = !empty && filter?.matchCount === 0;
  return (
    <>
      {!empty && <LayerSearch treeId={treeId} result={filter} onStep={stepMatch} onLeaveDown={() => focusRow(filter ? firstMatchRowId(rows) : tabbableId)} />}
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
        className="@container min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none"
      >
        <div role="none" className="relative" style={{ height: treeHeight(rows.length), "--layer-step": step } as CSSProperties}>
          {mounted.map((i) => {
            const r = rows[i]!;
            return <LayerRow key={r.node.id} row={r} index={i} top={TREE_PAD + i * ROW_HEIGHT} tabbable={r.node.id === tabbableId} filter={filter} onNav={onNav} />;
          })}
        </div>
      </div>
      {empty && <LayersEmpty />}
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
      {!empty && <LayersFooter count={total} />}
    </>
  );
}

/** Pen ha4WG · «Layers Empty Block»: ilustración de capas apiladas, texto y la entrada de la herramienta Frame. */
function LayersEmpty() {
  return <div className={styles.empty}>
    <div aria-hidden className={styles.stack}>
      <span className={styles.ghost3} /><span className={styles.ghost2} />
      <span className={`jav-raised ${styles.ghost1}`}>
        <svg className={styles.ghostStroke} width="108" height="62"><rect x=".75" y=".75" width="106.5" height="60.5" rx="9.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="5 4" /></svg>
        <span className={styles.ghostRow}><Hash size={12} className="text-[var(--shell-accent)]" /><i style={{ width: 52 }} /></span>
        <span className={`${styles.ghostRow} ${styles.ghostRow2}`}><Type size={12} className="text-[var(--shell-faint)]" /><i style={{ width: 40 }} /></span>
      </span>
    </div>
    <div className={styles.emptyText}>
      <p className={styles.emptyTitle}>Aún no hay capas</p>
      <p className={styles.emptyMeta}>Lo que dibujes aparecerá aquí, apilado en el mismo orden que en el lienzo.</p>
    </div>
    <button type="button" aria-keyshortcuts="F" data-tip="Herramienta Frame: arrastra en el lienzo" onClick={() => useEditor.getState().setTool("frame")} className={`jav-raised ${styles.emptyCta}`}>
      <Hash size={15} aria-hidden className="text-[var(--shell-accent)]" /> Crear frame <kbd>F</kbd>
    </button>
    <ul aria-label="Atajos de dibujo" className={styles.hints}>
      {([["R", "Rectángulo"], ["T", "Texto"], ["P", "Pluma"]] as const).map(([key, label]) => <li key={key}><kbd>{key}</kbd>{label}</li>)}
    </ul>
  </div>;
}

/** Pie del árbol: total de capas de la página y cuántas hay seleccionadas (cifras tabulares, sin saltos). */
function LayersFooter({ count }: { count: number }) {
  const selected = useEditor(s => s.selection.length);
  return <p className={styles.footer}>{count} {count === 1 ? "capa" : "capas"}{selected > 0 && ` · ${selected} ${selected === 1 ? "seleccionada" : "seleccionadas"}`}</p>;
}
