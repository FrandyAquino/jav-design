import { Search } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { getAssets, subscribeAssets } from "../../state/assets.ts";
import { isImportingDocuments, onImportingDocuments } from "../../state/importDocuments.ts";
import { useEditor } from "../../state/store.ts";
import { getWebImport, subscribeWebImport } from "../../state/webImport.ts";
import { formatShortcut, isMac } from "../../ui/tooltipModel.ts";
import { hideTooltip } from "../../ui/Tooltip.tsx";
import { visibleResults } from "./commandModel.ts";
import { matchesCommand } from "../../state/appHotkeys.ts";
import { keyPlatform } from "../../lib/keyboardScope.ts";
import { currentCommands, executeCommand, refreshCommandSources } from "./commandRun.ts";

/** Paleta de comandos (⌘K / Ctrl+K o el botón de la barra superior). Montada siempre; solo pinta abierta. */
export function CommandPalette() {
  const open = useEditor((s) => s.commandsOpen);
  return open ? <Palette /> : null;
}

function Palette() {
  // Re-render con lo que cambia la disponibilidad; el catálogo se recalcula en cada render (es barato).
  useEditor((s) => s.doc);
  useEditor((s) => s.selection);
  useEditor((s) => s.connected);
  useEditor((s) => s.pageId);
  useEditor((s) => s.documents);
  useEditor((s) => s.tool);
  useEditor((s) => s.tab);
  useEditor((s) => s.panels);
  useEditor((s) => s.rightPanel);
  useEditor((s) => s.threads);
  useSyncExternalStore(subscribeAssets, getAssets);
  useSyncExternalStore(subscribeWebImport, getWebImport);
  useSyncExternalStore(onImportingDocuments, isImportingDocuments);

  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const uid = useId();
  const mac = isMac();

  const commands = currentCommands();
  // Un único orden, el que se ve (por grupos): hover, resaltado, aria, flechas y Enter salen de `results`.
  const { groups, list: results } = visibleResults(commands, query);
  const activeIndex = Math.max(0, results.findIndex((c) => c.id === activeId));
  const active = results[activeIndex] ?? null;
  const optionId = (i: number) => `${uid}-opt-${i}`;

  const close = (restore = true) => {
    useEditor.setState({ commandsOpen: false });
    if (restore && opener?.isConnected) opener.focus({ preventScroll: true });
  };

  useEffect(() => {
    hideTooltip();
    refreshCommandSources();
    input.current?.focus();
    // Esc y ⌘K en captura: cierran sin llegar al canvas, a los popovers ni a los avisos.
    const onKey = (e: globalThis.KeyboardEvent) => {
      // La misma combinación que la abre (registro `editor.palette`) la cierra.
      const toggle = matchesCommand("editor.palette", e, keyPlatform());
      if (e.key !== "Escape" && !toggle) return;
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useLayoutEffect(() => {
    list.current?.querySelector(`#${CSS.escape(optionId(activeIndex))}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, query]);

  const activate = (id: string) => {
    if (done.current) return;
    const reason = executeCommand(id, () => {
      done.current = true;
      close();
    });
    // Desactivada (o ya no aplica con la selección de ahora): se dice por qué y la paleta sigue abierta.
    if (reason) setNotice(reason);
  };

  const move = (delta: number) => {
    if (!results.length) return;
    const next = (activeIndex + delta + results.length) % results.length;
    setActiveId(results[next]!.id);
    setNotice("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Nada de lo que se teclea aquí llega a los atajos del canvas.
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat && active) activate(active.id);
    } else if (e.key === "Tab") {
      // El único control es el buscador: Tab no sale del diálogo.
      e.preventDefault();
    }
  };

  const count = results.length === 1 ? "1 acción" : `${results.length} acciones`;
  let index = -1;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[12vh] animate-fade-in motion-reduce:animate-none"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos"
        data-jav-commands=""
        className="jav-dialog flex max-h-[min(520px,calc(100dvh-24vh))] w-[min(600px,100%)] flex-col overflow-hidden animate-pop-in motion-reduce:animate-none"
      >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-4">
          <Search size={15} className="shrink-0 text-muted" aria-hidden />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${uid}-list`}
            aria-activedescendant={active ? optionId(activeIndex) : undefined}
            aria-autocomplete="list"
            aria-label="Buscar acciones"
            aria-describedby={`${uid}-help`}
            placeholder="Busca una acción: borrar, zoom, exportar…"
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveId(null);
              setNotice("");
            }}
            onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-muted"
          />
          <kbd className="shrink-0 rounded border border-line bg-field px-1.5 py-0.5 font-sans text-[11px] text-muted">{formatShortcut("Escape", mac)}</kbd>
        </div>
        <div ref={list} id={`${uid}-list`} role="listbox" aria-label="Acciones" className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {results.length === 0 && (
            <div className="flex flex-col items-center gap-1 px-4 py-10 text-center">
              <p className="text-[12px] font-medium text-fg">Ninguna acción coincide con «{query.trim()}»</p>
              <p className="text-[11px] text-muted">Prueba con otra palabra (p. ej. «capa», «página» o «imagen») o abre los atajos de teclado con «?».</p>
            </div>
          )}
          {groups.map((g, groupIndex) => (
            <div key={g.group} role="group" aria-labelledby={`${uid}-g-${groupIndex}`} className="mb-1 last:mb-0">
              <p id={`${uid}-g-${groupIndex}`} className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted">
                {g.group}
              </p>
              {g.items.map((c) => {
                index++;
                const i = index;
                const selected = i === activeIndex;
                const detail = c.disabled ?? c.hint;
                return (
                  <div
                    key={c.id}
                    id={optionId(i)}
                    role="option"
                    aria-selected={selected}
                    aria-disabled={c.disabled ? "true" : undefined}
                    aria-keyshortcuts={c.keys}
                    data-command={c.id}
                    onMouseMove={() => c.id !== activeId && setActiveId(c.id)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => activate(c.id)}
                    className={`flex min-h-8 cursor-default items-center gap-3 rounded-lg px-2.5 py-1 ${selected ? "bg-field" : ""} ${c.disabled ? "text-muted" : c.danger ? "text-danger" : "text-fg"}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[12px] ${c.disabled ? "opacity-60" : ""}`}>{c.label}</span>
                      {detail && <span className="block truncate text-[11px] text-muted">{detail}</span>}
                    </span>
                    {c.keys && (
                      <kbd className={`shrink-0 rounded border border-line bg-field px-1.5 py-0.5 font-sans text-[11px] whitespace-nowrap text-muted-hi tabular-nums ${c.disabled ? "opacity-60" : ""}`}>
                        {formatShortcut(c.keys, mac)}
                      </kbd>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div id={`${uid}-help`} className="flex h-8 shrink-0 items-center gap-3 border-t border-line px-4 text-[11px] text-muted">
          {notice ? (
            <span className="min-w-0 truncate text-fg" data-jav-commands-notice="">
              No disponible: {notice}
            </span>
          ) : (
            <>
              <span>↑↓ para moverte</span>
              <span>↵ para ejecutar</span>
            </>
          )}
          <span className="ml-auto shrink-0" aria-hidden>
            {count}
          </span>
        </div>
        <p role="status" aria-live="polite" className="sr-only">
          {notice ? `No disponible: ${notice}` : (query.trim() ? (results.length ? count : "Sin resultados") : "")}
        </p>
      </div>
    </div>
  );
}
