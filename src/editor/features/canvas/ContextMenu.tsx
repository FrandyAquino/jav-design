import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import {
  addAutoLayout,
  arrange,
  askAgent,
  copyAsHtml,
  copyAsPng,
  copyAsReact,
  copySelection,
  deleteSelection,
  detachInstance,
  duplicateSelection,
  goToMainComponent,
  group,
  makeComponent,
  pasteFromMenu,
  renameSelection,
  resetInstance,
  selectChildren,
  selectParent,
  selectSimilar,
  toggleLock,
  toggleVisibility,
  ungroup,
  zoomToSelection,
} from "../../state/actions.ts";
import { buildMenu, type AssetMenuInput, type MenuAction } from "./contextMenuModel.ts";
import {
  busySlots,
  ensureAssetStatus,
  getAssets,
  openGenerateImage,
  openIconDialog,
  openStockPhotos,
  openVectorize,
  startRemoveBackground,
  subscribeAssets,
} from "../../state/assets.ts";
import { insertMenuOptions, processReasons } from "../assets/assetsModel.ts";
import { requestVariants } from "../agent/variantsIntent.ts";
import { pickCurrentVariant } from "./pickVariantAction.ts";
import { convertToSlot, removeSlot } from "../../state/slotActions.ts";
import { addVariant, combineAsVariants, createPropFromLayer } from "../../state/variantActions.ts";
import { flipSelection } from "../../state/transformActions.ts";
import { booleanSelection, enterPathEdit, flattenSelection } from "../../state/vectorActions.ts";
import { enterCrop } from "../../state/cropActions.ts";
import { toggleMask } from "../../state/maskActions.ts";
import { downloadSelectionImages } from "../../state/exportImage.ts";
import { pageRoots } from "../../lib/doc.ts";
import { parentIdOf } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { openLibrarySourceOfSelection } from "../../state/libraries.ts";
import { formatShortcut, isMac } from "../../ui/tooltipModel.ts";
import { hideTooltip } from "../../ui/Tooltip.tsx";

/** Dónde se abrió el menú (coordenadas de ventana): «Vectorizar…» ancla ahí su popover. */
let menuAt: { x: number; y: number } | null = null;
const selectedOne = () => {
  const sel = useEditor.getState().selection;
  return sel.length === 1 ? sel[0]! : null;
};

const RUN: Record<MenuAction, () => void> = {
  copy: () => void copySelection(false),
  cut: () => void copySelection(true),
  paste: () => void pasteFromMenu(),
  duplicate: duplicateSelection,
  delete: () => deleteSelection(),
  rename: renameSelection,
  selectParent,
  selectChildren,
  selectAll: () => {
    const s = useEditor.getState();
    s.setSelection(pageRoots(s.doc, s.pageId).map((n) => n.id));
  },
  selectSimilar,
  group: () => group("group"),
  wrapFrame: () => group("frame"),
  ungroup,
  autoLayout: addAutoLayout,
  flipH: () => flipSelection("x"),
  flipV: () => flipSelection("y"),
  editPoints: () => void enterPathEdit(),
  crop: () => void enterCrop(),
  mask: toggleMask,
  flatten: flattenSelection,
  union: () => booleanSelection("union"),
  subtract: () => booleanSelection("subtract"),
  intersect: () => booleanSelection("intersect"),
  exclude: () => booleanSelection("exclude"),
  front: () => arrange("front"),
  forward: () => arrange("forward"),
  backward: () => arrange("backward"),
  back: () => arrange("back"),
  makeComponent,
  makeSlot: () => convertToSlot(),
  removeSlot: () => removeSlot(),
  combineVariants: () => combineAsVariants(),
  addVariant: () => addVariant(),
  propVisible: () => createPropFromLayer("visible"),
  propText: () => createPropFromLayer("text"),
  propSwap: () => createPropFromLayer("ref"),
  goToComponent: goToMainComponent,
  openLibrarySource: openLibrarySourceOfSelection,
  resetInstance,
  detach: detachInstance,
  toggleVisible: toggleVisibility,
  toggleLock,
  zoomSelection: zoomToSelection,
  fit: () => useEditor.getState().requestFit(),
  togglePanels: () => useEditor.getState().togglePanels(),
  copyPng: () => void copyAsPng(),
  exportImage: () => void downloadSelectionImages(),
  copyReact: () => void copyAsReact(),
  copyHtml: () => void copyAsHtml(),
  askAgent,
  requestVariants: () => {
    useEditor.getState().setTab("agent");
    requestVariants();
  },
  pickVariant: () => void pickCurrentVariant(),
  // Spec 034: abren los diálogos de `state/assets.ts` (T5); el foco vuelve a lo que estaba activo.
  generateImage: () => openGenerateImage(null),
  stockPhotos: () => openStockPhotos(null),
  generateIcon: () => openIconDialog(null),
  removeBackground: () => {
    const id = selectedOne();
    if (id) startRemoveBackground(id);
  },
  vectorize: () => {
    const id = selectedOne();
    if (id) openVectorize(id, menuAt, null);
  },
};

const MARGIN = 8;

/**
 * Menú de clic derecho del canvas y de Capas. Se abre en el puntero (o junto a la selección con ⇧F10),
 * se recoloca para no salirse de la ventana y se maneja con flechas, Inicio/Fin, Enter y Esc.
 */
export function ContextMenu() {
  const menu = useEditor((s) => s.contextMenu);
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const panels = useEditor((s) => s.panels);
  const threads = useEditor((s) => s.threads);
  const docId = useEditor((s) => s.docId);
  const connected = useEditor((s) => s.connected);
  const agentsInstalled = useEditor((s) => s.providers.some((p) => p.available));
  const assetsState = useSyncExternalStore(subscribeAssets, getAssets);
  const ref = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    if (!menu) return;
    hideTooltip();
    ensureAssetStatus();
    returnFocus.current = menu.keyboard && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const items = () => [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    // Con teclado el foco va a la primera opción; con ratón al menú, así las flechas funcionan sin resaltar nada.
    if (menu.keyboard) items().find((n) => n.getAttribute("aria-disabled") !== "true")?.focus();
    else ref.current?.focus();
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close(false);
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      close(true);
    };
    const onAway = () => close(false);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onEsc, true);
    window.addEventListener("wheel", onAway, { passive: true });
    window.addEventListener("resize", onAway);
    window.addEventListener("blur", onAway);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onEsc, true);
      window.removeEventListener("wheel", onAway);
      window.removeEventListener("resize", onAway);
      window.removeEventListener("blur", onAway);
    };
  }, [menu]);

  if (!menu || !doc) return null;
  const mac = isMac();
  const busy = busySlots(assetsState.jobs, assetsState.pending);
  const assets: AssetMenuInput = {
    insert: insertMenuOptions({ status: assetsState.status, connected, busy, agentsInstalled }),
    process: (nodeId) => processReasons({ doc, nodeId, status: assetsState.status, busy, connected }),
  };
  const sections = buildMenu(doc, selection, parentIdOf, panels, threads, docId, undefined, assets);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Tab saca el foco del menú: se cierra en vez de dejarlo abierto bloqueando los atajos.
    if (e.key === "Tab") {
      e.preventDefault();
      close(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : i <= 0 ? items.length - 1 : i - 1;
    items[next]!.focus();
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
      className="fixed z-50 max-h-[calc(100dvh-16px)] w-[248px] origin-top-left animate-pop-in overflow-y-auto rounded-xl border border-line bg-panel p-1.5 shadow-2xl shadow-black/50 outline-none motion-reduce:animate-none"
    >
      {sections.map((items, i) => (
        <div key={i} role="group">
          {i > 0 && <div role="separator" className="mx-1.5 my-1 h-px bg-line" />}
          {items.map((item) => {
            const disabled = !!item.disabled;
            return (
              <button
                key={item.action}
                type="button"
                role="menuitem"
                aria-disabled={disabled || undefined}
                aria-keyshortcuts={item.keys}
                data-tip={item.disabled ?? item.tip}
                onClick={() => {
                  if (disabled) return;
                  menuAt = { x: menu.x, y: menu.y };
                  close(!!menu.keyboard);
                  RUN[item.action]();
                }}
                className={`flex h-7 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[12px] outline-none focus-visible:outline-none ${
                  disabled
                    ? "cursor-not-allowed text-muted opacity-50"
                    : `${item.danger ? "text-danger" : "text-fg"} hover:bg-field focus-visible:bg-field`
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.keys && <span className="shrink-0 text-[11px] text-muted tabular-nums">{formatShortcut(item.keys, mac)}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
