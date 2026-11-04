import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { Anchor } from "./pageActions.ts";
export function FloatingLayer({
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
    // Diálogo: el foco entra siempre (a «Cancelar»). Menú: solo si se abrió con teclado, como Popover.
    if (role === "dialog" || keyboard) {
      const first =
        ref.current?.querySelector<HTMLElement>("[data-autofocus]") ??
        [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"], button') ?? [])].find((n) => n.getAttribute("aria-disabled") !== "true");
      first?.focus();
    }
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onEsc, true);
      window.removeEventListener("resize", onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

