import { ArrowDownWideNarrow, ChevronDown, Component, FolderPlus, Layers, LayoutGrid, List, LoaderCircle, Palette, SquareDashed, Upload } from "lucide-react";
import { NewDocumentButton } from "../../documents/NewDocument.tsx";
import type { CreatorProps } from "../HomePanels.tsx";
import type { SystemSummary } from "../useHomeSummary.ts";
import { KITS, SORTS, type Filter, type ProjectSort } from "./projectModel.ts";
import css from "./Projects.module.css";

interface Props {
  counts: Map<Filter, number>; loading: boolean; disabled: boolean; filter: Filter; sort: ProjectSort; list: boolean;
  choose: (id: Filter) => void; order: (value: ProjectSort) => void; mode: (list: boolean) => void;
}
export function ProjectControls({ counts, loading, disabled, filter, sort, list, choose, order, mode }: Props) {
  return <div className={css.toolbar}>
    <div className={css.filters} role="group" aria-label="Filtrar por kit">
      {KITS.filter(kit => kit.id !== "other" || counts.has("other") || filter === "other").map(kit =>
        <button key={kit.id} data-kit-filter={kit.id} aria-pressed={kit.id === filter} disabled={disabled} onClick={() => choose(kit.id)}>
          {kit.label}<small>{loading ? "–" : counts.get(kit.id) ?? 0}</small>
        </button>)}
    </div>
    <div className={css.controls}>
      <label className={css.sort}><ArrowDownWideNarrow size={14} /><span>{SORTS[sort][0]}</span><ChevronDown size={14} />
        <select aria-label="Ordenar proyectos" value={sort} onChange={event => order(event.target.value as ProjectSort)} disabled={disabled}>
          {Object.entries(SORTS).map(([id, [name]]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <div className={css.toggle} role="group" aria-label="Vista">
        <button aria-pressed={!list} aria-label="Vista de cuadrícula" onClick={() => mode(false)} disabled={disabled}><LayoutGrid size={14} /></button>
        <button aria-pressed={list} aria-label="Vista de lista" onClick={() => mode(true)} disabled={disabled}><List size={14} /></button>
      </div>
    </div>
  </div>;
}

export function EmptyLibrary({ creator, systems, importFiles }: { creator: CreatorProps; systems?: SystemSummary[]; importFiles: () => void }) {
  const total = (id: string) => systems?.find(item => item.id === id)?.components;
  return <div className={css.empty}>
    <FolderPlus size={26} aria-hidden />
    <div><h2>Tu biblioteca está vacía</h2><p>Suelta aquí archivos .jav o empieza un proyecto con uno de tus kits.</p></div>
    <div className={css.templates}>
      {([
        ["blank", SquareDashed, "En blanco", "Lienzo vacío"],
        ["starter", Palette, "Jav Kit", total("jav") ? total("jav") + " componentes base" : "Kit base"],
        ["arc", Component, "Arc UI", "Recomendado"],
        ["shadcn", Layers, "shadcn/ui", total("shadcn") ? total("shadcn") + " componentes" : "Kit base"],
      ] as const).map(([id, Icon, title, detail]) =>
        <NewDocumentButton key={id} {...creator} initialTemplate={id} trigger={<button disabled={creator.disabled} data-recommended={id === "arc"}>
          <Icon size={16} /><strong>{title}</strong>{detail}</button>} />)}
    </div>
    <button className={css.upload} onClick={importFiles} disabled={creator.disabled}><Upload size={16} />Importar archivo .jav <kbd>⌘O</kbd></button>
  </div>;
}

export function ProjectSkeleton() {
  return <div className={css.body} aria-busy="true">
    <div className={css.grid} aria-hidden>{Array.from({ length: 6 }, (_, i) =>
      <div key={i} className={css.placeholder}><div /><i /><i /></div>)}</div>
    <div className={css.inspector}><div className={css.cover} /><div className={css.lines} />
      <div className={css.stats}>{[1,2,3,4].map(key => <div key={key} />)}</div>
      <p role="status" className={css.preparing}><LoaderCircle size={14} />Leyendo proyectos…</p>
    </div>
  </div>;
}
