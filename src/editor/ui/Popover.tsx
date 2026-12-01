import { cloneElement, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { Popover as ArcPopover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./arc/popover/popover.tsx";
import { hideTooltip } from "./Tooltip.tsx";

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), textarea, select, [tabindex="0"]';

/** Los menús portaled conservan una asociación estable con su disparador. */
export function popoverTriggerOf(element: HTMLElement): HTMLElement | null {
  const id = element.closest<HTMLElement>("[data-jav-popover-trigger]")?.dataset.javPopoverTrigger;
  return id ? document.getElementById(id) : null;
}

/** Fachada Jav sobre Arc: conserva callbacks, motivos de disabled y menús anidados. */
export function Popover({ trigger, children, align = "right", side = "bottom", anchored = false, className = "min-w-[260px]", label, role = "menu", dismissible = true, onEscape }: {
  trigger: (open: boolean) => ReactElement<Record<string, unknown>>;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  side?: "top" | "bottom" | "right";
  anchored?: boolean;
  className?: string;
  label?: string;
  role?: "menu" | "dialog";
  dismissible?: boolean;
  /** Un campo puede cancelar primero su borrador; true consume Escape sin cerrar el panel. */
  onEscape?: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLElement>(null);
  const keyboard = useRef(false);
  const id = useId();
  const element = trigger(open);
  const triggerId = typeof element.props.id === "string" ? element.props.id : `${id}-trigger`;
  const virtualAnchor = useRef({ getBoundingClientRect: () => {
    const parent = root.current?.offsetParent;
    return (parent instanceof HTMLElement ? parent : button.current)?.getBoundingClientRect() ?? new DOMRect();
  } });

  const close = () => {
    setOpen(false);
    // Explicit option selection returns to its trigger, including pointer input.
    // A caller that already focused another surface keeps that destination.
    // Outside dismissal uses onOpenChange, so it never steals the clicked focus.
    if (keyboard.current || menu.current?.contains(document.activeElement)) {
      hideTooltip(button.current);
      button.current?.focus();
    }
  };
  useEffect(() => { if (open) hideTooltip(); }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    keyboard.current = true;
    const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement;
    if (role === "dialog" || typing || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const options = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    const items = options.length ? options : [...(menu.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return <ArcPopover open={open} onOpenChange={(next) => {
    if (!next && !dismissible) return;
    if (next) setContainer(root.current?.closest<HTMLElement>('[aria-modal="true"]') ?? null);
    setOpen(next);
  }}>
    <div ref={root} className={anchored ? "min-w-0" : "relative min-w-0"}>
      {anchored && <PopoverAnchor virtualRef={virtualAnchor} />}
      <PopoverTrigger asChild onPointerDown={() => { keyboard.current = false; }} onKeyDown={() => { keyboard.current = true; }}>
        {cloneElement(element, { ref: button, id: triggerId, "aria-haspopup": role, "aria-controls": open ? id : undefined })}
      </PopoverTrigger>
    </div>
    <PopoverContent ref={menu} id={id} data-jav-popover-trigger={triggerId} portalContainer={container}
      role={open ? role : undefined} aria-label={label} aria-hidden={open ? undefined : true} inert={!open}
      side={side} align={align === "left" ? "start" : "end"} sideOffset={side === "right" ? 12 : 6} collisionPadding={8}
      className={`jav-popover ${className}`} onKeyDown={onKeyDown}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        if (!keyboard.current) return;
        const checked = menu.current?.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled):not([aria-disabled="true"])');
        const list = [...(menu.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
        (checked ?? list.find(node => node.getAttribute("aria-disabled") !== "true") ?? list[0])?.focus();
      }}
      onCloseAutoFocus={(event) => { event.preventDefault(); hideTooltip(button.current); }}
      onInteractOutside={(event) => { if (!dismissible) event.preventDefault(); }}
      onEscapeKeyDown={(event) => { event.preventDefault(); event.stopImmediatePropagation(); if (onEscape?.()) return; if (dismissible) { keyboard.current = true; close(); } }}
    >{children(close)}</PopoverContent>
  </ArcPopover>;
}
