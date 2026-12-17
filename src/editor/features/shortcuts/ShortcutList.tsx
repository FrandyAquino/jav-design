import { CornerDownRight } from "lucide-react";
import type { Shortcut } from "./shortcutModel.ts";
import css from "./Shortcuts.module.css";

function Row({ item, select, selected, suggestion }: {
  item: Shortcut; select: (item: Shortcut) => void; selected?: boolean; suggestion?: boolean;
}) {
  return <button type="button" className={css.row} data-suggestion={suggestion} aria-pressed={selected}
    onClick={() => select(item)} title={item.detail}>
    {suggestion && <CornerDownRight size={14} aria-hidden />}
    <span>{item.label}</span>
    <span>{item.chips.map(chip => <kbd key={chip.text}>{chip.text}</kbd>)}</span>
  </button>;
}

export function ShortcutList({ items, group, total, query, active, select, clear, suggestions, related, expand }: {
  items: Shortcut[]; group: string; total: number; query: string; active?: Shortcut;
  select: (item: Shortcut) => void; clear: () => void;
  suggestions: Shortcut[]; related: Shortcut[]; expand?: () => void;
}) {
  if (!items.length) return <section className={css.list} aria-label="Sin coincidencias">
    <div className={css.empty}>
      <h3>Nada para «{query}»</h3>
      <p>{/^zoom\s*\d/i.test(query) ? "No hay un atajo para un zoom exacto. Lo más parecido:" : "Prueba con otra acción o con una tecla."}</p>
    </div>
    {expand && <button type="button" className={css.clear} onClick={expand}>Buscar en todos los atajos</button>}
    {suggestions.map(item => <Row key={item.title + item.label} item={item} select={select} suggestion />)}
    <button type="button" className={css.clear} onClick={clear}>Borrar búsqueda <kbd>Esc</kbd></button>
  </section>;

  return <section className={css.list} aria-label="Lista de atajos">
    <div className={css.listTitle}><h3>{group}</h3><span>{query ? `${items.length} de ${total}` : `${total} atajos`}</span></div>
    {items.map(item => <Row key={item.label} item={item} selected={item === active} select={select} />)}
    {related.length > 0 && <div className={css.related}>
      <h4>También mueven copias</h4>
      {related.map(item => <Row key={item.label} item={item} select={select} />)}
    </div>}
  </section>;
}
