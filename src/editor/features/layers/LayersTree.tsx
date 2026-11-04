import { useEffect, useRef } from "react";
import { locate } from "../../../core/model/tree.ts";
import { pageRoots } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";

import { useTreeFocus, isOpen, visibleIds, pathTo } from "./layerTreeState.ts";
import { Row } from "./LayerRow.tsx";
export function LayersTree() {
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
