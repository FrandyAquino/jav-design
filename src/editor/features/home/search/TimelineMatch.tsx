import { CalendarDays, Component, File, Folder, Monitor } from "lucide-react";
import type { SearchHit } from "./searchModel.ts";
import { fold } from "./searchModel.ts";
import css from "./TimelineMatch.module.css";

const TYPES = {
  page: ["Página", File], screen: ["Pantalla", Monitor], component: ["Componente", Component],
  project: ["Proyecto", Folder], date: ["Fecha", CalendarDays],
} as const;

export function TimelineMatch({ hit, query }: { hit: SearchHit; query: string }) {
  const [type, Icon] = TYPES[hit.match.kind];
  const text = hit.match.name;
  const term = fold(query);
  const index = fold(text).indexOf(term);
  return <span className={css.tag} title={type + " · " + text}>
    <b>{hit.rank}</b><Icon size={12} aria-hidden />{type}
    <span>{index < 0 ? text : <>{text.slice(0, index)}<mark>{text.slice(index, index + term.length)}</mark>{text.slice(index + term.length)}</>}</span>
  </span>;
}
