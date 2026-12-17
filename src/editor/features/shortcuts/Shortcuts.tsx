import { Keyboard, Search, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { EditorDialog } from "../../ui/EditorDialog.tsx";
import { isMac } from "../../ui/tooltipModel.ts";
import workspace from "../../ui/workspace/workspace.module.css";
import { KeyMap } from "./KeyMap.tsx";
import { ShortcutList } from "./ShortcutList.tsx";
import { findShortcuts, highlightedKeys, indexShortcuts, isZoomShortcut, shortcutHint, suggestionsFor, type Shortcut } from "./shortcutModel.ts";
import css from "./Shortcuts.module.css";

function cycle(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
  const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled")];
  const position = options.indexOf(event.target as HTMLButtonElement);
  if (position < 0) return;
  event.preventDefault();
  const next = options[(position + (event.key === "ArrowRight" ? 1 : -1) + options.length) % options.length]!;
  next.focus();
  next.click();
}

export default function Shortcuts({ onExitComplete }: { onExitComplete: () => void }) {
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);
  const search = useRef<HTMLInputElement>(null);
  const [mac, setMac] = useState(isMac);
  const [complete, setComplete] = useState(false);
  const [category, setCategory] = useState("Herramientas");
  const [selected, setSelected] = useState("");
  const [input, setInput] = useState("");
  const [interacted, setInteracted] = useState(false);
  const query = input.trim();
  const catalog = useMemo(() => indexShortcuts(mac), [mac]);
  const expanded = complete || isZoomShortcut(query);
  const index = expanded ? catalog.full : catalog.main;
  const results = useMemo(() => findShortcuts(index, query), [index, query]);
  const { groups, count } = results;
  const group = groups.find(g => g.title === category && g.items.length) ?? groups.find(g => g.items.length) ?? groups[0]!;
  const active = group.items.find(item => item.label === selected) ?? (query && group.items.length === 1 ? group.items[0] : undefined);
  const keys = highlightedKeys(active ? [active] : group.items, results);
  const status = !count ? "Sin coincidencias" : count === 1 ? "1 atajo" : count + " atajos";
  const toggleLabel = expanded ? "Ver atajos principales" : "Ver todos los atajos";
  const related = query && active?.label === "Duplicar" && count === 1
    ? index.groups.find(g => g.title === group.title)!.items.filter(item => item.label.startsWith("Copiar")) : [];
  const hint = !count ? `Ninguna tecla hace «${query}»` : active ? shortcutHint(active)
    : !query && group.title === "Herramientas" ? "Las teclas naranjas cambian de herramienta sin modificadores"
    : "Elige una acción para ver su combinación de teclas";

  const filter = useCallback((value: string) => {
    setInput(value);
    setSelected("");
  }, []);
  const press = useCallback((key: string) => {
    filter(key);
    search.current?.focus();
    search.current?.select();
  }, [filter]);
  function show(item: Shortcut) {
    if (!group.items.includes(item)) {
      setInput("");
      setCategory(item.title);
      setSelected(item.label);
      search.current?.focus();
    } else {
      setSelected(selected === item.label ? "" : item.label);
    }
  }
  function toggleCatalog() {
    if (isZoomShortcut(query)) setInput("");
    setComplete(!expanded);
    setCategory("Herramientas");
    setSelected("");
  }
  function keyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.key === "Tab") setInteracted(true);
    if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey && !input) {
      event.preventDefault();
      if (!event.repeat) close();
    } else if (event.target !== search.current && /^[a-zñ]$/i.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      press(event.key.toUpperCase());
    }
  }

  return <EditorDialog open={open} title="Atajos de teclado" aria-labelledby="shortcuts-title" aria-describedby="shortcuts-info"
    className={`${workspace.theme} ${css.dialog}`} data-shortcuts="" data-searching={!!query}
    style={{ width: "min(1080px, 100vw - var(--rail) - 32px)", maxHeight: "calc(100dvh - var(--bar) - 32px)" }}
    onDismiss={close} initialFocus={() => search.current} onExitComplete={onExitComplete} onKeyDown={keyDown}
    onEscape={() => { if (input) press(""); else if (selected) setSelected(""); else close(); }}
    onCopy={event => event.stopPropagation()} onPaste={event => event.stopPropagation()} onCut={event => event.stopPropagation()}>
    <header className={css.header}>
      <button type="button" className={css.icon} aria-label={toggleLabel} title={toggleLabel} data-complete={expanded} onClick={toggleCatalog}>
        <Keyboard size={18} aria-hidden />
      </button>
      <div className={css.text}>
        <h2 id="shortcuts-title">Atajos de teclado</h2>
        <p id="shortcuts-info">{query ? `Buscando en las ${index.total} acciones`
          : `${index.total} atajos en ${groups.length} grupos · elige un grupo o pulsa una tecla`}</p>
      </div>
      <label className={css.search} data-focus={!!query || interacted} onPointerDown={() => setInteracted(true)}>
        <Search size={16} aria-hidden />
        <input ref={search} aria-label="Busca una acción o una tecla" placeholder="Busca una acción o una tecla"
          maxLength={80} spellCheck={false} autoComplete="off" value={input} onChange={event => filter(event.target.value)} />
        <span role="status" data-match={!!count}>{query ? status : ""}</span>
      </label>
      <button className={css.close} type="button" aria-label="Cerrar" aria-keyshortcuts="Escape" onClick={close}>
        <X size={16} aria-hidden />
      </button>
    </header>
    <div className={css.options}>
      <div className={css.switcher} role="group" aria-label="Categoría" data-complete={expanded} onKeyDown={cycle}>
        {groups.map(g => <button type="button" key={g.title} disabled={!g.items.length}
          onClick={() => { setCategory(g.title); setSelected(""); }} aria-pressed={!!count && g === group}>
          {g.title}<small>{g.items.length}</small>
        </button>)}
      </div>
      <div className={css.switcher} role="group" aria-label="Sistema operativo" onKeyDown={cycle}>
        <button type="button" aria-pressed={mac} onClick={() => setMac(true)}>Mac<small>⌘</small></button>
        <button type="button" aria-pressed={!mac} onClick={() => setMac(false)}>Windows<small>Ctrl</small></button>
      </div>
    </div>
    <div className={css.body}>
      <KeyMap keys={keys} mac={mac} hint={hint} dim={!!query || !!active} press={press} />
      <ShortcutList key={group.title} group={group.title} items={group.items} query={query} active={active}
        total={group.total} select={show} clear={() => press("")} related={related}
        suggestions={count ? [] : suggestionsFor(index, query)}
        expand={!count && !complete && findShortcuts(catalog.full, query).count
          ? () => { toggleCatalog(); search.current?.focus(); } : undefined} />
    </div>
  </EditorDialog>;
}
