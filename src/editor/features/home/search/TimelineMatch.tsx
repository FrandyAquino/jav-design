import { CalendarDays, Component, File, Folder, Monitor } from "lucide-react";
import type { SearchHit } from "./searchModel.ts";
import { matchParts } from "./searchModel.ts";
import css from "./TimelineMatch.module.css";

const TYPES = {
  page: ["Página", File], screen: ["Pantalla", Monitor], component: ["Componente", Component],
  project: ["Proyecto", Folder], date: ["Fecha", CalendarDays],
} as const;

export function TimelineMatch({ hit, query }: { hit: SearchHit; query: string }) {
  const [type, Icon] = TYPES[hit.match.kind];
  const text = hit.match.name;
  return <span className={css.tag} title={type + " · " + text}>
    <b>{hit.rank}</b><Icon size={12} aria-hidden />{type}
    <span>{matchParts(text, query).map((part, i) => part.hit ? <mark key={i}>{part.text}</mark> : part.text)}</span>
  </span>;
}
