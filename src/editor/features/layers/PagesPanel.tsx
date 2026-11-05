import { ChevronDown, Plus } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MAX_PAGES } from "../../../core/model/pages.ts";
import { activePage } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { createPage } from "./pageActions.ts";
import { DeleteDialog, PageMenu } from "./PageFloating.tsx";
import { PageRow } from "./PageRow.tsx";
import { nameKey, rectOf, rowEl, setPagesOpen, usePagesUi, type PlacedFloating } from "./pagesUi.ts";

// Fachada: la paleta de comandos (commands/commandRun.ts) y el inspector (inspector/PagePanel.tsx) importan de aquí;
// se mantiene para no tocar esas áreas al dividir el panel.
export { createPage, deletePageFromCommand, duplicatePage, duplicatePageFromCommand, movePage, newPageFromCommand, renamePageFromCommand } from "./pageActions.ts";
export { uiNameError } from "./pagesUi.ts";

/** Igual que en AgentPresence: una presencia deja de contar a los 9 s sin noticias del agente. */
const PRESENCE_MS = 9000;

// ——— Sección ———

/** Sección «Páginas» del panel izquierdo (A1). Va encima de «Capas» y ocupa como máximo un 30 % del alto. */
export function PagesPanel() {
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const presence = useEditor((s) => s.presence);
  const focusId = usePagesUi((u) => u.focusId);
  const floating = usePagesUi((u) => u.floating);
  const open = usePagesUi((u) => u.open);
  const panelsShown = useEditor((s) => s.panels);
  const section = useRef<HTMLElement>(null);
  const [tick, setTick] = useState(0);
  const listId = useId();

  // Spec 032: las páginas de librería (copias de componentes) no se ven ni se cuentan.
  const pages = useMemo(() => (doc ? visiblePages(doc) : []), [doc]);
  const active = useEditor((s) => activePage(s)?.id ?? "");

  const setOpen = setPagesOpen;

  // Al cambiar de documento se olvida todo lo que era de las filas del anterior.
  useEffect(() => {
    usePagesUi.setState({ renaming: null, focusId: null, floating: null, pending: null, refocus: null });
  }, [docId]);

  // Página recién creada o duplicada: al llegar el documento que la contiene, se activa (y se renombra si es nueva).
  useEffect(() => {
    const { pending, refocus } = usePagesUi.getState();
    if (doc && pending) {
      if (pending.docId !== docId || Date.now() - pending.at > 10_000) {
        usePagesUi.setState({ pending: null });
      } else {
        const key = nameKey(pending.name);
        const page = doc.pages.find((p) => !pending.before.has(p.id) && nameKey(p.name) === key);
        if (page) {
          usePagesUi.setState({ pending: null, renaming: pending.rename ? page.id : null, focusId: page.id });
          useEditor.getState().setPage(page.id);
          if (!pending.rename) queueMicrotask(() => rowEl(page.id)?.focus());
        }
      }
    }
    if (doc && refocus) {
      usePagesUi.setState({ refocus: null });
      queueMicrotask(() => rowEl(refocus)?.focus({ preventScroll: false }));
    }
    // Si el menú o el diálogo apuntan a una página que ya no existe (deshacer, un agente), se cierran.
    const f = usePagesUi.getState().floating;
    if (f && !doc?.pages.some((p) => p.id === f.pageId)) usePagesUi.setState({ floating: null });
  }, [doc, docId]);

  // La fila activa siempre a la vista.
  useEffect(() => {
    if (open && active) rowEl(active)?.scrollIntoView({ block: "nearest" });
  }, [active, open, pages.length]);

  // Agentes trabajando en otras páginas: punto en su fila. Las presencias caducan solas.
  const busy = useMemo(() => {
    const now = Date.now();
    const out = new Map<string, string[]>();
    let next = Infinity;
    for (const p of Object.values(presence)) {
      if (p.docId !== docId || !p.pageId || p.pageId === active) continue;
      const left = p.at + PRESENCE_MS - now;
      if (left <= 0) continue;
      next = Math.min(next, left);
      const list = out.get(p.pageId) ?? [];
      if (!list.includes(p.agent)) list.push(p.agent);
      out.set(p.pageId, list);
    }
    return { out, next };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presence, docId, active, tick]);
  useEffect(() => {
    if (busy.next === Infinity) return;
    const t = setTimeout(() => setTick((n) => n + 1), busy.next + 50);
    return () => clearTimeout(t);
  }, [busy]);

  const tabbableId = focusId && pages.some((p) => p.id === focusId) ? focusId : active;
  const activeName = pages.find((p) => p.id === active)?.name ?? "";
  const full = (doc?.pages.length ?? 0) >= MAX_PAGES;
  const floatingPage = floating ? pages.find((p) => p.id === floating.pageId) : undefined;
  const placed = floating?.anchor ? (floating as PlacedFloating) : null;

  // Diálogo pedido sin ancla (paleta de comandos): se mide en cuanto la fila existe y el panel es visible.
  useLayoutEffect(() => {
    if (!floating || floating.anchor || !panelsShown) return;
    const el = rowEl(floating.pageId) ?? section.current;
    if (el) usePagesUi.setState({ floating: { ...floating, anchor: rectOf(el) } });
  }, [floating, open, panelsShown, pages]);

  return (
    <section ref={section} aria-label="Páginas" className="flex max-h-[calc(30%+2.5rem)] min-h-0 shrink-0 flex-col border-b border-line">
      <div className="flex h-10 shrink-0 items-center gap-1 pr-2 pl-1">
        <h2 className="min-w-0 flex-1">
          <button
            aria-expanded={open}
            aria-controls={listId}
            data-tip={open ? "Plegar páginas" : `Desplegar páginas · ${activeName}`}
            onClick={() => setOpen(!open)}
            className="flex h-7 w-full min-w-0 items-center gap-0.5 rounded-md pr-1.5 pl-0 text-left text-[12px] font-semibold text-fg hover:bg-field"
          >
            <ChevronDown size={12} className={`-ml-0.5 shrink-0 text-muted transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
            <span className="min-w-0 truncate">
              Páginas
              {!open && activeName && <span className="font-normal text-muted"> · {activeName}</span>}
            </span>
          </button>
        </h2>
        <span className="shrink-0 px-1 text-[11px] text-muted tabular-nums" aria-label={`${pages.length} ${pages.length === 1 ? "página" : "páginas"}`}>
          {pages.length}
        </span>
        <button
          aria-label="Nueva página"
          data-tip={full ? `Máximo ${MAX_PAGES} páginas por documento` : "Nueva página"}
          disabled={!doc || full}
          onClick={() => {
            if (!open) setOpen(true);
            createPage();
          }}
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none"
        >
          <Plus size={14} />
        </button>
      </div>
      {open && (
        <div id={listId} role="listbox" aria-label="Páginas" aria-orientation="vertical" className="min-h-0 overflow-y-auto pb-1.5">
          {pages.map((p, i) => (
            <PageRow key={p.id} page={p} index={i} total={pages.length} active={p.id === active} tabbable={p.id === tabbableId} agents={busy.out.get(p.id) ?? []} />
          ))}
        </div>
      )}
      {placed && floatingPage && placed.kind === "menu" && <PageMenu key={`m-${placed.pageId}`} page={floatingPage} floating={placed} />}
      {placed && floatingPage && placed.kind === "delete" && <DeleteDialog key={`d-${placed.pageId}`} page={floatingPage} floating={placed} />}
    </section>
  );
}
