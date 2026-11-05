import { ArrowDown, ArrowUp, Copy, PencilLine, Trash2 } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MAX_PAGES } from "../../../core/model/pages.ts";
import type { JavPage } from "../../../core/model/types.ts";
import { useEditor } from "../../state/store.ts";
import { visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { deletePage, duplicatePage, movePage, requestDelete } from "./pageActions.ts";
import { rowEl, usePagesUi, type Anchor, type PlacedFloating } from "./pagesUi.ts";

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

export function PageMenu({ page, floating }: { page: JavPage; floating: PlacedFloating }) {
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

export function DeleteDialog({ page, floating }: { page: JavPage; floating: PlacedFloating }) {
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
