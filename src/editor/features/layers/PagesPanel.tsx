import { ArrowDown, ArrowUp, ChevronDown, Copy, MoreHorizontal, PencilLine, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { copyPageName, MAX_PAGES, nextPageName, PAGE_NAME_MAX, pageNameError } from "../../../core/model/pages.ts";
import type { JavDocument, JavPage } from "../../../core/model/types.ts";
import { activePage } from "../../lib/doc.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { pageMoveIndex, visiblePages } from "../libraries/sharedLibrariesModel.ts";

/** Igual que en AgentPresence: una presencia deja de contar a los 9 s sin noticias del agente. */
const PRESENCE_MS = 9000;
const OPEN_KEY = "jav.pages.open";

const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

type Anchor = { left: number; top: number; bottom: number; right: number };
/** `anchor: null` = aún sin medir (la paleta de comandos lo pide antes de que la fila sea visible): el panel lo resuelve al pintarla. */
type Floating = { kind: "menu" | "delete"; pageId: string; anchor: Anchor | null; keyboard: boolean };
type PlacedFloating = Floating & { anchor: Anchor };
/** Página que se acaba de pedir (crear o duplicar): al llegar el documento con ella, se activa. */
type Pending = { docId: string; name: string; before: Set<string>; rename: boolean; at: number };

// Estado de la sección que no es del documento: renombrado en curso, última fila enfocada, menú abierto…
const usePagesUi = create<{
  /** Sección desplegada (se recuerda en localStorage). Vive aquí para que la paleta de comandos pueda abrirla. */
  open: boolean;
  renaming: string | null;
  focusId: string | null;
  floating: Floating | null;
  pending: Pending | null;
  /** Fila a la que devolver el foco cuando llegue el siguiente documento (tras mover o borrar con teclado). */
  refocus: string | null;
  dnd: { dragging: string | null; over: { id: string; pos: "before" | "after" } | null };
}>(() => ({ open: loadOpen(), renaming: null, focusId: null, floating: null, pending: null, refocus: null, dnd: { dragging: null, over: null } }));

function loadOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Mensajes del núcleo (`pageNameError`) → copy de la UI (A1). `null` = vale. */
export function uiNameError(name: string, doc: JavDocument, exceptId: string): string | null {
  const err = pageNameError(name, doc, exceptId);
  if (!err) return null;
  if (err.startsWith("ya existe")) return "Ya hay una página con ese nombre";
  if (err.includes("@")) return "No puede empezar por @ ni ser *";
  if (err.includes("saltos de línea")) return "Sin saltos de línea ni los caracteres < > { } ` \\";
  if (err.includes("como máximo")) return `Como máximo ${PAGE_NAME_MAX} caracteres`;
  return "Nombre no válido";
}

function setPagesOpen(open: boolean) {
  usePagesUi.setState({ open });
  try {
    localStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    // Sin almacenamiento: el plegado no se recuerda.
  }
}

/** Muestra los paneles y despliega «Páginas» (en este orden: la fila nace ya visible y puede recibir el foco). */
function revealPages() {
  useEditor.getState().setPanels(true);
  if (!usePagesUi.getState().open) setPagesOpen(true);
}

const rowEl = (id: string) => document.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(id)}"]`);

// ——— Acciones ———

export function createPage() {
  const { doc, docId, pageId } = useEditor.getState();
  if (!doc || doc.pages.length >= MAX_PAGES) return;
  const name = nextPageName(doc);
  const at = doc.pages.findIndex((p) => p.id === pageId);
  usePagesUi.setState({ pending: { docId, name, before: new Set(doc.pages.map((p) => p.id)), rename: true, at: Date.now() } });
  sendOps([{ op: "addPage", name, index: at < 0 ? doc.pages.length : at + 1 }], "Nueva página");
}

export function duplicatePage(page: JavPage) {
  const { doc, docId } = useEditor.getState();
  if (!doc || doc.pages.length >= MAX_PAGES) return;
  const name = copyPageName(doc, page.name);
  usePagesUi.setState({ pending: { docId, name, before: new Set(doc.pages.map((p) => p.id)), rename: false, at: Date.now() } });
  sendOps([{ op: "duplicatePage", page: page.id, name }], "Duplicar página");
}

/**
 * Mueve la página a la posición final `index` entre las visibles (0 = la primera); las páginas ocultas de
 * librería (spec 032) no cuentan y el índice real de `movePage` sale de `pageMoveIndex`.
 */
export function movePage(pageId: string, index: number, keepFocus: boolean) {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  const real = pageMoveIndex(doc, pageId, index);
  if (real === null) return;
  if (keepFocus) usePagesUi.setState({ refocus: pageId });
  sendOps([{ op: "movePage", page: pageId, index: real }], "Mover página");
}

/** Borra sin preguntar. Si era la activa, antes activa la siguiente (o la anterior si era la última). */
function deletePage(pageId: string, keepFocus: boolean) {
  const s = useEditor.getState();
  const doc = s.doc;
  const shown = doc ? visiblePages(doc) : [];
  if (!doc || shown.length <= 1) return;
  const i = shown.findIndex((p) => p.id === pageId);
  if (i < 0) return;
  const neighbor = (shown[i + 1] ?? shown[i - 1])!;
  if (s.pageId === pageId) s.setPage(neighbor.id);
  // El foco pasa a la fila vecina (la que ocupa su sitio), como al borrar una capa.
  if (keepFocus) usePagesUi.setState({ refocus: neighbor.id });
  sendOps([{ op: "deletePage", page: pageId }], "Borrar página");
}

/** Borrar desde el menú o el teclado: vacía, directo; con capas, diálogo de confirmación. */
function requestDelete(page: JavPage, anchor: Anchor | null, keyboard: boolean) {
  const doc = useEditor.getState().doc;
  if (!doc || visiblePages(doc).length <= 1) return;
  if (page.children.length === 0) {
    usePagesUi.setState({ floating: null });
    deletePage(page.id, keyboard);
  } else {
    usePagesUi.setState({ floating: { kind: "delete", pageId: page.id, anchor, keyboard } });
  }
}

/** Paleta de comandos: nueva página (muestra la lista; la fila nueva entra en renombrado con foco al llegar el documento). */
export function newPageFromCommand() {
  revealPages();
  createPage();
}

/** Paleta de comandos: duplicar (la copia recibe el foco al llegar). */
export function duplicatePageFromCommand(pageId: string) {
  const page = useEditor.getState().doc?.pages.find((p) => p.id === pageId);
  if (!page) return;
  revealPages();
  duplicatePage(page);
}

/** Paleta de comandos: renombrar con el campo de la fila (valida y confirma igual que el panel). */
export function renamePageFromCommand(pageId: string) {
  const doc = useEditor.getState().doc;
  if (!doc || !visiblePages(doc).some((p) => p.id === pageId)) return;
  revealPages();
  usePagesUi.setState({ floating: null, renaming: pageId });
}

/** Paleta de comandos: borrar con la misma confirmación del menú de la fila (vacía = directo; con capas, diálogo). */
export function deletePageFromCommand(pageId: string) {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  const page = visiblePages(doc).find((p) => p.id === pageId);
  if (!page) return;
  if (page.children.length > 0) revealPages();
  // Sin ancla: el panel la mide cuando la fila ya se ve.
  requestDelete(page, null, true);
}

const rectOf = (el: Element): Anchor => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, bottom: r.bottom, right: r.right };
};

// ——— Capa flotante (menú y diálogo) ———
// No usa Popover porque la lista hace scroll: un menú absoluto dentro de ella quedaría recortado.
// Reproduce su comportamiento: foco dentro con teclado, flechas en menús, Esc en captura, clic fuera cierra.

function FloatingLayer({
  anchor,
  role,
  label,
  labelledBy,
  describedBy,
  keyboard,
  onClose,
  className,
  children,
}: {
  anchor: Anchor;
  role: "menu" | "dialog";
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  keyboard: boolean;
  onClose: (restoreFocus: boolean) => void;
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - w - 8));
    const below = anchor.bottom + 4;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, anchor.top - h - 4) : below;
    setPos({ left, top });
  }, [anchor]);

  useEffect(() => {
    // El disparador (⋯) gestiona su propio clic: abre, cierra o cambia de fila.
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest?.("[data-page-menu-trigger]")) onClose(false);
    };
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      onClose(true);
    };
    const onResize = () => onClose(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onEsc, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onEsc, true);
      window.removeEventListener("resize", onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Diálogo: el foco entra siempre (a «Cancelar»). Menú: solo si se abrió con teclado, como Popover. Se hace cuando la
  // capa ya está colocada: mientras `pos` es null va con `visibility: hidden` y el navegador no deja enfocarla.
  const focused = useRef(false);
  useEffect(() => {
    if (!pos || focused.current) return;
    focused.current = true;
    if (role === "dialog" || keyboard) {
      const first =
        ref.current?.querySelector<HTMLElement>("[data-autofocus]") ??
        [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"], button') ?? [])].find((n) => n.getAttribute("aria-disabled") !== "true");
      first?.focus();
    }
  }, [pos]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Nada de lo que pasa dentro llega a los atajos globales (Supr, flechas del canvas…), salvo Tab.
    if (e.key !== "Tab") e.stopPropagation();
    if (role !== "menu" || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]!.focus();
  };

  return createPortal(
    <div
      ref={ref}
      role={role}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onKeyDown={onKeyDown}
      onBlur={(e) => e.relatedTarget && !ref.current?.contains(e.relatedTarget as Node) && onClose(false)}
      style={pos ? { left: pos.left, top: pos.top } : { left: anchor.left, top: anchor.bottom + 4, visibility: "hidden" }}
      className={`fixed z-50 animate-pop-in rounded-xl border border-line bg-panel p-1.5 shadow-2xl shadow-black/50 motion-reduce:animate-none ${anchor.top > window.innerHeight / 2 && pos && pos.top < anchor.top ? "origin-bottom-left" : "origin-top-left"} ${className}`}
    >
      {children}
    </div>,
    document.body,
  );
}

const MENU_ITEM = "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] focus-visible:outline-offset-[-2px]";

function MenuItem({ icon, label, hint, disabledTitle, danger, onSelect }: { icon: ReactNode; label: string; hint?: string; disabledTitle?: string | null; danger?: boolean; onSelect: () => void }) {
  const disabled = !!disabledTitle;
  return (
    <button
      role="menuitem"
      aria-disabled={disabled || undefined}
      data-tip={disabledTitle ?? undefined}
      onClick={(e) => {
        e.preventDefault();
        if (!disabled) onSelect();
      }}
      className={`${MENU_ITEM} ${disabled ? "cursor-not-allowed opacity-50" : danger ? "text-danger hover:bg-danger/15" : "text-fg hover:bg-field"}`}
    >
      <span className={`shrink-0 ${danger ? "" : "text-muted"}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-[11px] text-muted">{hint}</span>}
    </button>
  );
}

function PageMenu({ page, floating }: { page: JavPage; floating: PlacedFloating }) {
  const doc = useEditor((s) => s.doc);
  if (!doc) return null;
  const shown = visiblePages(doc);
  const i = shown.findIndex((p) => p.id === page.id);
  const close = (restore: boolean) => {
    usePagesUi.setState({ floating: null });
    if (restore) queueMicrotask(() => rowEl(page.id)?.focus());
  };
  const full = doc.pages.length >= MAX_PAGES ? `Máximo ${MAX_PAGES} páginas por documento` : null;
  return (
    <FloatingLayer anchor={floating.anchor} role="menu" label={`Página «${page.name}»`} keyboard={floating.keyboard} onClose={close} className="w-[220px]">
      <MenuItem
        icon={<PencilLine size={14} />}
        label="Renombrar"
        hint="F2"
        onSelect={() => {
          usePagesUi.setState({ floating: null, renaming: page.id });
        }}
      />
      <MenuItem
        icon={<Copy size={14} />}
        label="Duplicar"
        disabledTitle={full}
        onSelect={() => {
          close(false);
          duplicatePage(page);
        }}
      />
      <MenuItem
        icon={<ArrowUp size={14} />}
        label="Subir"
        hint="⌥↑"
        disabledTitle={i <= 0 ? "Ya es la primera" : null}
        onSelect={() => {
          close(floating.keyboard);
          movePage(page.id, i - 1, floating.keyboard);
        }}
      />
      <MenuItem
        icon={<ArrowDown size={14} />}
        label="Bajar"
        hint="⌥↓"
        disabledTitle={i >= shown.length - 1 ? "Ya es la última" : null}
        onSelect={() => {
          close(floating.keyboard);
          movePage(page.id, i + 1, floating.keyboard);
        }}
      />
      <div role="separator" className="mx-2 my-1 h-px bg-line" />
      <MenuItem
        icon={<Trash2 size={14} />}
        label="Borrar página"
        danger
        disabledTitle={shown.length <= 1 ? "Un documento necesita al menos una página" : null}
        onSelect={() => requestDelete(page, floating.anchor, floating.keyboard)}
      />
    </FloatingLayer>
  );
}

function DeleteDialog({ page, floating }: { page: JavPage; floating: PlacedFloating }) {
  const titleId = useId();
  const bodyId = useId();
  // Mismo criterio que la cabecera de «Capas»: capas raíz de la página.
  const n = page.children.length;
  const close = (restore: boolean) => {
    usePagesUi.setState({ floating: null });
    if (restore) queueMicrotask(() => rowEl(page.id)?.focus());
  };
  return (
    <FloatingLayer anchor={floating.anchor} role="dialog" labelledBy={titleId} describedBy={bodyId} keyboard={floating.keyboard} onClose={close} className="w-[280px] p-3">
      <h3 id={titleId} className="text-[12.5px] font-semibold break-words text-fg">
        ¿Borrar la página «{page.name}»?
      </h3>
      <p id={bodyId} className="mt-1 text-[12px] leading-snug text-muted">
        Tiene {n} {n === 1 ? "capa" : "capas"}. Puedes deshacerlo <span className="whitespace-nowrap">con ⌘Z.</span>
      </p>
      <div className="mt-3 flex justify-end gap-1.5">
        <button data-autofocus onClick={() => close(true)} className="h-7 rounded-md bg-field px-2.5 text-[12px] font-medium text-fg hover:bg-panel-hi">
          Cancelar
        </button>
        <button
          onClick={() => {
            usePagesUi.setState({ floating: null });
            deletePage(page.id, true);
          }}
          className="h-7 rounded-md bg-danger/15 px-2.5 text-[12px] font-medium text-danger hover:bg-danger/25"
        >
          Borrar página
        </button>
      </div>
    </FloatingLayer>
  );
}

// ——— Filas ———

// Campo de renombrado: misma piel que los campos de fields.tsx, pero con borde de foco/error propio.
// `-ml-[9px]` compensa borde + px-2 para que el texto quede en el eje del nombre de la fila (pl-4).
const RENAME_INPUT = "-ml-[9px] h-7 w-[calc(100%+9px)] min-w-0 rounded-md border bg-field px-2 text-[12px] text-fg outline-none";

function RenameField({ page, onDone: done }: { page: JavPage; onDone: (byKeyboard: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  // Al desmontarse el campo el navegador puede disparar un blur tardío: solo se termina una vez.
  const ended = useRef(false);
  const onDone = (byKeyboard: boolean) => {
    if (ended.current) return;
    ended.current = true;
    done(byKeyboard);
  };
  const [value, setValue] = useState(page.name);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const commit = (byKeyboard: boolean) => {
    if (ended.current) return;
    const doc = useEditor.getState().doc;
    const next = value.trim();
    // Vacío o sin cambios: vuelve al nombre anterior sin error.
    if (!doc || !next || next === page.name) return onDone(byKeyboard);
    const err = uiNameError(next, doc, page.id);
    if (err) {
      setError(err);
      if (byKeyboard) ref.current?.select();
      return;
    }
    sendOps([{ op: "renamePage", page: page.id, name: next }], "Renombrar página");
    onDone(byKeyboard);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
      <input
        ref={ref}
        value={value}
        maxLength={PAGE_NAME_MAX}
        aria-label="Nombre de la página"
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        spellCheck={false}
        className={`${RENAME_INPUT} ${error ? "border-danger" : "border-accent"}`}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(null);
        }}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onBlur={() => commit(false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            commit(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onDone(true);
          }
        }}
      />
      {error && (
        <p id={errorId} role="alert" className="text-[11px] leading-snug text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function PageRow({ page, index, total, active, tabbable, agents }: { page: JavPage; index: number; total: number; active: boolean; tabbable: boolean; agents: string[] }) {
  const renaming = usePagesUi((u) => u.renaming === page.id);
  const over = usePagesUi((u) => (u.dnd.over?.id === page.id ? u.dnd.over.pos : null));
  const menuOpen = usePagesUi((u) => u.floating?.pageId === page.id);

  const activate = () => useEditor.getState().setPage(page.id);
  const openMenu = (anchor: Anchor, keyboard: boolean) => usePagesUi.setState({ floating: { kind: "menu", pageId: page.id, anchor, keyboard } });
  const endRename = (byKeyboard: boolean) => {
    usePagesUi.setState({ renaming: null });
    if (byKeyboard) queueMicrotask(() => rowEl(page.id)?.focus());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey) return;
    const rows = Array.from(e.currentTarget.closest('[role="listbox"]')?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    const i = rows.indexOf(e.currentTarget);
    let target: HTMLElement | undefined;
    if (e.altKey) {
      if (e.key === "ArrowUp") movePage(page.id, index - 1, true);
      else if (e.key === "ArrowDown") movePage(page.id, index + 1, true);
      else return;
    } else {
      switch (e.key) {
        case "ArrowDown":
          target = rows[i + 1];
          break;
        case "ArrowUp":
          target = rows[i - 1];
          break;
        case "Home":
          target = rows[0];
          break;
        case "End":
          target = rows[rows.length - 1];
          break;
        case "Enter":
        case " ":
          activate();
          break;
        case "F2":
          usePagesUi.setState({ renaming: page.id });
          break;
        case "F10":
          if (!e.shiftKey) return;
          openMenu(rectOf(e.currentTarget), true);
          break;
        case "ContextMenu":
          openMenu(rectOf(e.currentTarget), true);
          break;
        default:
          return;
      }
    }
    e.preventDefault();
    e.stopPropagation();
    target?.focus();
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    const { dragging, over: cur } = usePagesUi.getState().dnd;
    if (!dragging || dragging === page.id) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const pos = e.clientY - r.top < r.height / 2 ? "before" : "after";
    if (cur?.id !== page.id || cur.pos !== pos) usePagesUi.setState({ dnd: { dragging, over: { id: page.id, pos } } });
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const { dragging, over: target } = usePagesUi.getState().dnd;
    usePagesUi.setState({ dnd: { dragging: null, over: null } });
    const doc = useEditor.getState().doc;
    if (!doc || !dragging || !target) return;
    const shown = visiblePages(doc);
    const from = shown.findIndex((p) => p.id === dragging);
    const slot = shown.findIndex((p) => p.id === target.id) + (target.pos === "after" ? 1 : 0);
    movePage(dragging, from < slot ? slot - 1 : slot, false);
  };

  const agentTitle = agents.length ? `${agents.join(", ")} ${agents.length === 1 ? "está" : "están"} trabajando aquí` : undefined;

  return (
    <div
      role="option"
      data-page-id={page.id}
      aria-selected={active}
      aria-setsize={total}
      aria-posinset={index + 1}
      aria-keyshortcuts="F2 Alt+ArrowUp Alt+ArrowDown Shift+F10"
      tabIndex={tabbable ? 0 : -1}
      data-tip={renaming ? undefined : page.name}
      draggable={!renaming}
      onFocus={(e) => e.target === e.currentTarget && usePagesUi.setState({ focusId: page.id })}
      onKeyDown={onKeyDown}
      onClick={() => !renaming && activate()}
      onDoubleClick={() => {
        activate();
        usePagesUi.setState({ renaming: page.id });
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, false);
      }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/x-jav-page", page.id);
        usePagesUi.setState({ dnd: { dragging: page.id, over: null } });
      }}
      onDragOver={onDragOver}
      onDragLeave={() => usePagesUi.getState().dnd.over?.id === page.id && usePagesUi.setState((u) => ({ dnd: { ...u.dnd, over: null } }))}
      onDrop={onDrop}
      onDragEnd={() => usePagesUi.setState({ dnd: { dragging: null, over: null } })}
      className={`group relative flex min-h-7 cursor-default items-center gap-1.5 pr-1.5 pl-4 text-[12px] animate-fade-in transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:animate-none motion-reduce:transition-none ${
        active ? "bg-accent/15 text-fg" : menuOpen ? "bg-field text-fg" : "text-muted hover:bg-field hover:text-fg"
      }`}
    >
      {over === "before" && <span className="pointer-events-none absolute inset-x-2 top-0 h-0.5 rounded bg-accent" />}
      {over === "after" && <span className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded bg-accent" />}
      {renaming ? (
        <RenameField page={page} onDone={endRename} />
      ) : (
        <span className={`min-w-0 flex-1 truncate ${active ? "font-medium" : ""}`}>{page.name}</span>
      )}
      {agents.length > 0 && !renaming && <span role="img" aria-label={agentTitle} data-tip={agentTitle} className="size-1.5 shrink-0 rounded-full bg-agent" />}
      {!renaming && (
        <button
          tabIndex={tabbable ? 0 : -1}
          aria-label={`Opciones de «${page.name}»`}
          data-page-menu-trigger
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-tip="Opciones de la página"
          className={`-my-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-hi hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 ${menuOpen ? "opacity-100" : "opacity-0"}`}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (menuOpen) usePagesUi.setState({ floating: null });
            else openMenu(rectOf(e.currentTarget), e.detail === 0);
          }}
        >
          <MoreHorizontal size={13} />
        </button>
      )}
    </div>
  );
}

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
