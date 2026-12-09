import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ChevronRight, Ellipsis } from "lucide-react";
import type { CaptureChild } from "../../services/captureClient.ts";
import { escapeCapture, getCapture, loadCaptureChildren, pickCaptureParent, selectCaptureSegment, type CaptureState } from "../../state/capture.ts";
import { BREADCRUMB_LABEL, elementName, pickedSize, PICK_HINT_TEXT } from "./captureBarModel.ts";

type Menu = { owner: string; entries: CaptureChild[]; children: boolean; loading?: boolean; status?: string };
const itemStyle = "min-w-0 max-w-40 truncate rounded px-1.5 py-1 text-xs hover:bg-panel-hi focus-visible:outline-2 focus-visible:outline-accent";

function segment(nav: HTMLElement | null, key: string) {
  return nav?.querySelector<HTMLButtonElement>(`button[data-inspection-key="${CSS.escape(key)}"]`);
}

export function CaptureBreadcrumb({ s, focusBody, inspectButton }: { s: CaptureState; focusBody: RefObject<boolean>; inspectButton: RefObject<HTMLButtonElement | null> }) {
  const nav = useRef<HTMLElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const opener = useRef<HTMLButtonElement | null>(null);
  const pendingFocus = useRef<{ key: string; owner: HTMLElement | null } | null>(null);
  const [roving, setRoving] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const candidate = s.picking ? s.candidate : null;
  const path = candidate?.path ?? s.pickedPath;
  const keys = candidate?.keys ?? s.pickedKeys;
  const omittedAfter = candidate ? candidate.omittedAfter : s.omittedAfter;
  const active = candidate?.activeKey ?? s.activeKey;
  const activeIndex = active ? keys.indexOf(active) : path.length - 1;
  const focusKey = roving && keys.includes(roving) ? roving : active;
  const locked = !!s.picked && !s.picking;
  const blocked = s.phase !== "idle" || s.parenting || s.devtools;
  const size = pickedSize(candidate?.label ?? s.picked);

  useLayoutEffect(() => {
    if (s.parenting || (!focusBody.current && !pendingFocus.current)) return;
    const request = pendingFocus.current;
    focusBody.current = false;
    pendingFocus.current = null;
    const focused = document.activeElement;
    if (focused !== document.body && focused !== inspectButton.current && !nav.current?.contains(focused)) return;
    const selected = s.activeKey ? segment(nav.current, s.activeKey) : null;
    const previous = request?.owner;
    const destination = request && request.key !== s.activeKey && previous?.isConnected ? previous : selected;
    (destination ?? inspectButton.current)?.focus();
  }, [s.parenting, s.activeKey, focusBody, inspectButton]);
  useLayoutEffect(() => {
    menuBox.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [menu]);

  const shownMenu = menu && keys.includes(menu.owner) && (!blocked || (s.parenting && menu.loading && s.phase === "idle" && !s.devtools)) ? menu : null;
  const clearLabel = locked ? "Quitar fijación y volver a explorar" : "Descartar candidato y seguir explorando";
  const closeMenu = () => {
    seq.current++;
    if (opener.current?.isConnected) opener.current.focus();
    else if (menu) segment(nav.current, menu.owner)?.focus();
    setMenu(null);
  };
  const select = (key: string) => {
    if (blocked || !selectCaptureSegment(key)) return;
    const owner = menu ? opener.current : document.activeElement;
    pendingFocus.current = { key, owner: owner instanceof HTMLElement ? owner : null };
    seq.current++;
    setMenu(null);
    setRoving(key);
  };
  const showChildren = async (key: string) => {
    opener.current = segment(nav.current, key) ?? null;
    const token = ++seq.current;
    const before = getCapture();
    setMenu({ owner: key, entries: [], children: true, loading: true, status: "Buscando hijos…" });
    const valid = () => {
      const current = getCapture();
      return token === seq.current && current.browser === "open" && current.readiness?.generation === before.readiness?.generation &&
        (current.candidate?.keys ?? current.pickedKeys).includes(key);
    };
    try {
      const entries = await loadCaptureChildren(key);
      if (valid()) setMenu({ owner: key, entries, children: true, status: entries.length ? undefined : "Sin hijos visibles" });
    } catch {
      if (valid()) setMenu({ owner: key, entries: [], children: true, status: "No se pudieron leer los hijos." });
    }
  };
  const onSegmentKey = (e: KeyboardEvent, i: number) => {
    if (blocked || !keys[i]) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "ArrowDown") return void showChildren(keys[i]!);
    const at = e.key === "Home" ? 0 : e.key === "End" ? keys.length - 1 : Math.min(keys.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)));
    const key = keys[at]!;
    if (e.key === "ArrowUp") return select(key);
    setRoving(key);
    // La tecla puede descubrir una miga plegada durante este mismo render.
    requestAnimationFrame(() => segment(nav.current, key)?.focus());
  };
  if (!path.length && !s.picking && !s.parenting) return null;

  const labels = path.map((tag, i) => ({ key: keys[i] ?? "", label: tag }));
  const bodyIndex = path.findIndex(tag => /^body(?:[.# ]|$)/.test(tag));
  const visible = (i: number) => i === omittedAfter || path.length <= 5 || i === bodyIndex || Math.abs(i - activeIndex) <= 1 || keys[i] === focusKey;
  const crumbs = [];
  for (let i = 0; i < path.length; i++) {
    const row = labels[i]!;
    if (omittedAfter !== undefined && i === omittedAfter + 1) {
      crumbs.push(<li key="omitted" className="px-1 text-xs text-muted" title="Niveles intermedios omitidos">
        <span aria-hidden>…</span><span className="sr-only">Niveles intermedios omitidos</span>
      </li>);
    }
    if (!visible(i)) {
      const start = i;
      while (i + 1 < path.length && !visible(i + 1)) i++;
      const entries = labels.slice(start, i + 1);
      const owner = keys[activeIndex] ?? "";
      crumbs.push(<li key={`fold-${start}`}><button type="button" className={itemStyle} aria-label={`Mostrar ${entries.length} niveles desde ${entries[0]!.label}`} aria-haspopup="menu" aria-expanded={shownMenu?.entries[0]?.key === entries[0]?.key} disabled={blocked} onClick={event => { opener.current = event.currentTarget; seq.current++; setMenu({ entries, owner, children: false }); }}><Ellipsis size={14} /></button></li>);
      continue;
    }
    const at = i;
    const current = i === activeIndex;
    const name = row.key ? row.label : elementName(row.label);
    crumbs.push(<li key={row.key || i} className="flex min-w-0 items-center">
      {i > 0 && <ChevronRight size={10} className="shrink-0 text-muted" aria-hidden />}
      <button type="button" data-inspection-key={row.key || undefined} aria-label={`${name}, etiqueta ${row.label}`} aria-current={current ? "location" : undefined} aria-keyshortcuts={row.key ? "ArrowLeft ArrowRight ArrowDown ArrowUp Enter" : undefined}
        tabIndex={row.key ? (row.key === focusKey ? 0 : -1) : 0} aria-disabled={blocked || undefined}
        onKeyDown={e => onSegmentKey(e, at)} onFocus={() => row.key && setRoving(row.key)}
        onClick={() => !blocked && (row.key ? select(row.key) : !current && pickCaptureParent(path.length - 1 - at))}
        className={`${itemStyle} ${current ? `border ${locked ? "border-solid" : "border-dashed"} border-accent text-fg` : "text-muted"}`}>
        {name}{current && size && <span className="ml-1 tabular-nums">{size}</span>}
      </button>
    </li>);
  }
  return <nav ref={nav} data-capture-path="" aria-label={BREADCRUMB_LABEL} aria-busy={s.parenting} className="border-t border-line px-2 py-1">
    <div className="flex flex-wrap items-center gap-1">
      <span role="status" className="text-xs font-medium text-fg">{locked ? "Fijado" : "Explorando"}</span>
      {!path.length && <span data-inspection-key={s.hoverKey ?? undefined} className="min-w-0 flex-1 text-xs text-muted">{s.hoverLabel ?? PICK_HINT_TEXT}</span>}
      {bodyIndex < 0 && (s.picking || locked) && <button type="button" className={itemStyle} disabled={blocked} onClick={() => { focusBody.current = selectCaptureSegment(undefined, 1, true); }}>Body de la página</button>}
      {path.length > 0 && <ol className="flex min-w-0 flex-wrap items-center">{crumbs}</ol>}
      {(s.candidate || locked) && <button type="button" aria-label={clearLabel} data-tip={clearLabel} disabled={blocked} onClick={() => { inspectButton.current?.focus(); escapeCapture(); }} className={itemStyle}>{locked ? "Volver a explorar" : "Descartar candidato"}</button>}
    </div>
    {shownMenu && <div ref={menuBox} role="menu" aria-label={shownMenu.children ? "Hijos visibles" : "Niveles de la ruta"} className="mt-1 max-h-36 overflow-y-auto border-t border-line py-1" onKeyDown={e => {
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); closeMenu(); return; }
      if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      const items = Array.from(e.currentTarget.querySelectorAll("button"));
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === "End" ? items.length - 1 : e.key === "Home" ? 0 : (index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }}>
      {shownMenu.status && <span role="status" className="px-1.5 text-xs">{shownMenu.status}</span>}
      {shownMenu.entries.map(entry => <button key={entry.key} type="button" role="menuitem" onClick={() => select(entry.key)} className={`block ${itemStyle}`}>{entry.label}</button>)}
      <button type="button" role="menuitem" onClick={closeMenu} className={itemStyle}>Cerrar lista</button>
    </div>}
  </nav>;
}
