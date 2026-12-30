import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { buildMenu, isOutsideMenu, layerItems, type AssetMenuInput, type MenuItem } from "./contextMenuModel.ts";
import { groupMenu, type MenuSubmenu } from "./contextMenuGroups.ts";
import { busySlots, ensureAssetStatus, getAssets, subscribeAssets } from "../../state/assets.ts";
import { insertMenuOptions, processReasons } from "../assets/assetsModel.ts";
import { runMenuAction } from "./menuActions.ts";
import { parentIdOf } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { formatShortcut, isMac } from "../../ui/tooltipModel.ts";
import { hideTooltip } from "../../ui/Tooltip.tsx";
import { claimPress } from "../../state/modeHotkeys.ts";

const MARGIN = 8;
const SUB_WIDTH = 232;
const NO_SELECTION: string[] = [];
/** Opciones de un nivel: las del menú principal o las de un submenú, nunca mezcladas. */
const LEVEL_ITEMS = ':scope > [role="group"] > [role^="menuitem"]';

/**
 * Menú de clic derecho del canvas y de Capas. Se abre en el puntero (o junto a la selección con ⇧F10),
 * se recoloca para no salirse de la ventana y se maneja con flechas, Inicio/Fin, Enter y Esc. Las familias de
 * acciones (seleccionar, ordenar, voltear, exportar…) van en submenús (`groupMenu`): hover, clic o → los abre;
 * ← o Esc vuelven a su opción. Los submenús están siempre montados (ocultos) para que sus opciones existan.
 */
export function ContextMenu() {
  const menu = useEditor((s) => s.contextMenu);
  const doc = useEditor((s) => s.doc);
  // Cerrado no pinta nada: seleccionar no lo vuelve a renderizar (F6). Abierto lee la selección viva.
  const selection = useEditor((s) => (s.contextMenu ? s.selection : NO_SELECTION));
  const panels = useEditor((s) => s.panels);
  const threads = useEditor((s) => s.threads);
  const docId = useEditor((s) => s.docId);
  const connected = useEditor((s) => s.connected);
  const agentsInstalled = useEditor((s) => s.providers.some((p) => p.available));
  const assetsState = useSyncExternalStore(subscribeAssets, getAssets);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<{ id: string; left: number; top: number } | null>(null);
  const subRef = useRef(sub);
  subRef.current = sub;
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const close = (restore: boolean) => {
    useEditor.setState({ contextMenu: null });
    if (restore) returnFocus.current?.focus();
    returnFocus.current = null;
  };

  // Recolocar dentro de la ventana antes de pintar: a la izquierda/arriba del puntero si no cabe.
  useLayoutEffect(() => {
    if (!menu || !ref.current) {
      setPos(null);
      return;
    }
    const r = ref.current.getBoundingClientRect();
    const x = menu.x + r.width + MARGIN > window.innerWidth ? Math.max(MARGIN, menu.x - r.width) : menu.x;
    const y = menu.y + r.height + MARGIN > window.innerHeight ? Math.max(MARGIN, window.innerHeight - r.height - MARGIN) : menu.y;
    setPos({ x, y });
  }, [menu]);

  useEffect(() => setSub(null), [menu]);

  useEffect(() => {
    if (!menu) return;
    hideTooltip();
    ensureAssetStatus();
    returnFocus.current = menu.keyboard && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const items = () => [...(listRef.current?.querySelectorAll<HTMLElement>(LEVEL_ITEMS) ?? [])];
    // Con teclado el foco va a la primera opción; con ratón al menú, así las flechas funcionan sin resaltar nada.
    // Al siguiente frame: hasta recolocarse el menú está con `visibility: hidden` y no admite foco.
    const focusFrame = requestAnimationFrame(() => {
      if (menu.keyboard) items().find((n) => n.getAttribute("aria-disabled") !== "true")?.focus();
      else ref.current?.focus();
    });
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close(false);
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      // Mantener Esc cierra el menú y nada más: sus repeticiones no bajan al lienzo.
      claimPress(e);
      // Con un submenú abierto, Esc solo lo cierra y devuelve el foco a su opción.
      const open = subRef.current;
      if (open) {
        setSub(null);
        triggerOf(open.id)?.focus();
        return;
      }
      close(true);
    };
    const onAway = () => close(false);
    // La rueda sobre el menú o un submenú (montados dentro de `ref`) desplaza su lista; fuera de él lo cierra.
    const onWheel = (e: WheelEvent) => isOutsideMenu(e.target instanceof Node ? e.target : null, [ref.current]) && close(false);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onEsc, true);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("resize", onAway);
    window.addEventListener("blur", onAway);
    return () => {
      cancelAnimationFrame(focusFrame);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onEsc, true);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", onAway);
      window.removeEventListener("blur", onAway);
    };
  }, [menu]);

  const triggerOf = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-submenu="${id}"]`) ?? null;
  const subItems = (id: string) => [...(ref.current?.querySelectorAll<HTMLElement>(`[data-submenu-panel="${id}"] [role^="menuitem"]:not([aria-disabled="true"])`) ?? [])];

  /** Abre un submenú junto a su opción: a la derecha o, si no cabe, a la izquierda; dentro de la ventana. */
  const openSub = (entry: MenuSubmenu, focusFirst: boolean) => {
    const root = ref.current, trigger = triggerOf(entry.id);
    if (!root || !trigger || entry.disabled) return;
    const box = root.getBoundingClientRect(), t = trigger.getBoundingClientRect();
    // Más alto que la ventana: se queda dentro (desde el margen superior) y desplaza su lista.
    const height = Math.min(entry.items.length * 28 + 10, window.innerHeight - 2 * MARGIN);
    const left = box.right + SUB_WIDTH - 4 + MARGIN > window.innerWidth ? -SUB_WIDTH + 4 : box.width - 4;
    const top = Math.max(MARGIN, Math.min(t.top - 5, window.innerHeight - MARGIN - height)) - box.top;
    setSub({ id: entry.id, left, top });
    if (focusFirst) requestAnimationFrame(() => subItems(entry.id)[0]?.focus());
  };

  if (!menu || !doc) return null;
  const mac = isMac();
  const busy = busySlots(assetsState.jobs, assetsState.pending);
  const assets: AssetMenuInput = {
    insert: insertMenuOptions({ status: assetsState.status, connected, busy, agentsInstalled }),
    process: (nodeId) => processReasons({ doc, nodeId, status: assetsState.status, busy, connected }),
  };
  const base = buildMenu(doc, selection, parentIdOf, panels, threads, docId, undefined, assets);
  // «Seleccionar capa» va tras la primera sección (portapapeles), antes de las acciones de la selección.
  const sections = groupMenu(menu.layers ? [...base.slice(0, 1), layerItems(menu.layers, selection, menu.layersMore), ...base.slice(1)] : base);
  const submenus = sections.flat().filter((e): e is MenuSubmenu => e.kind === "submenu");

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Tab saca el foco del menú: se cierra en vez de dejarlo abierto bloqueando los atajos.
    if (e.key === "Tab") {
      e.preventDefault();
      close(true);
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const trigger = active?.dataset.submenu ? submenus.find((m) => m.id === active.dataset.submenu) : undefined;
    if (trigger && (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      e.stopPropagation();
      openSub(trigger, true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    setSub(null);
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>(LEVEL_ITEMS) ?? [])].filter((n) => n.getAttribute("aria-disabled") !== "true");
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : i <= 0 ? items.length - 1 : i - 1;
    items[next]!.focus();
  };

  const onSubKeyDown = (id: string) => (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === "Tab") {
      e.preventDefault();
      close(true);
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setSub(null);
      triggerOf(id)?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = subItems(id);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : i <= 0 ? items.length - 1 : i - 1;
    items[next]!.focus();
  };

  const itemButton = (item: MenuItem, onEnter?: () => void) => {
    const disabled = !!item.disabled;
    return (
      <button
        key={item.target ?? item.action}
        type="button"
        role={item.target ? "menuitemradio" : "menuitem"}
        aria-checked={item.target ? !!item.checked : undefined}
        aria-disabled={disabled || undefined}
        aria-keyshortcuts={item.keys}
        data-tip={item.disabled ?? item.tip}
        onPointerEnter={onEnter}
        onClick={() => {
          if (disabled) return;
          close(!!menu.keyboard);
          runMenuAction(item.action, { x: menu.x, y: menu.y }, item.target ?? null);
        }}
        className={`flex h-7 w-full items-center gap-3 rounded px-2.5 text-left text-[12px] outline-none focus-visible:outline-none ${
          disabled
            ? "cursor-not-allowed text-muted opacity-50"
            : `${item.danger ? "text-danger" : "text-fg"} hover:bg-field focus-visible:bg-field`
        }`}
      >
        <span className="min-w-0 flex-1 truncate" style={item.indent ? { paddingLeft: Math.min(item.indent, 8) * 10 } : undefined}>{item.label}</span>
        {item.checked && <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" className="shrink-0 text-accent"><path d="m2.5 6.2 2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
        {item.keys && <span className="shrink-0 text-[11px] text-muted tabular-nums">{formatShortcut(item.keys, mac)}</span>}
      </button>
    );
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={selection.length ? "Acciones de la selección" : "Acciones del lienzo"}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? "visible" : "hidden" }}
      className="jav-popover fixed z-50 w-[248px] origin-top-left animate-pop-in outline-none motion-reduce:animate-none"
    >
      <div ref={listRef} className="max-h-[calc(100dvh-16px)] overflow-y-auto">
        {sections.map((entries, i) => (
          <div key={i} role="group">
            {i > 0 && <div role="separator" className="mx-1.5 my-1 h-px bg-line" />}
            {entries.map((entry) => {
              if (entry.kind === "item") return itemButton(entry, () => setSub(null));
              const open = sub?.id === entry.id;
              const disabled = !!entry.disabled;
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={open}
                  aria-controls={`jav-submenu-${entry.id}`}
                  aria-disabled={disabled || undefined}
                  data-submenu={entry.id}
                  data-tip={entry.disabled}
                  onPointerEnter={() => (disabled ? setSub(null) : openSub(entry, false))}
                  onClick={() => (open ? setSub(null) : openSub(entry, false))}
                  className={`flex h-7 w-full items-center gap-3 rounded px-2.5 text-left text-[12px] outline-none focus-visible:outline-none ${
                    disabled ? "cursor-not-allowed text-muted opacity-50" : `text-fg hover:bg-field focus-visible:bg-field ${open ? "bg-field" : ""}`
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                  <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" className="shrink-0 text-muted"><path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {submenus.map((entry) => (
        <div
          key={entry.id}
          id={`jav-submenu-${entry.id}`}
          role="menu"
          aria-label={entry.label}
          data-submenu-panel={entry.id}
          hidden={sub?.id !== entry.id}
          onKeyDown={onSubKeyDown(entry.id)}
          style={sub?.id === entry.id ? { left: sub.left, top: sub.top, width: SUB_WIDTH } : { width: SUB_WIDTH }}
          className="jav-popover absolute z-10 max-h-[calc(100dvh-16px)] overflow-y-auto outline-none"
        >
          <div role="group">{entry.items.map((item) => itemButton(item))}</div>
        </div>
      ))}
    </div>
  );
}
