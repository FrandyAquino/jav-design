import { Check, ChevronDown, Component, FileText, FlaskConical, Folder, FolderOpen, HardDrive, House, Inbox, Layers, MessageSquareText, Route, Settings, SquareDashed } from "lucide-react";
import { useState } from "react";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import type { CreatedProject } from "../documents/documentTemplates.ts";
import { NewDocumentButton } from "../documents/NewDocument.tsx";
import { calendarDay, savedLabel } from "./timelineModel.ts";
import type { HomeDocument, HomeView } from "./homeModel.ts";
import type { SystemSummary } from "./useHomeSummary.ts";
import styles from "./Home.module.css";

export function HomeSidebar({ view, loading, projects, count, today, change, open, shortcuts, settings, connected, busy, folder, importFiles }: {
  view: HomeView; loading: boolean; projects: HomeDocument[]; count: number; today: number; change: (view: HomeView) => void;
  open: (id: string) => void; shortcuts: () => void; settings: (from: HTMLElement) => void; connected: boolean; busy: boolean; folder?: string; importFiles: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const pieces = Math.min(12, count);
  const saveFailed = useEditor(s => s.saveStatus === "failed");
  return <aside className={styles.sidebar} aria-label="Espacio de trabajo">
    <div className={styles.brand}><img src="/brand/jav-design-64.png" alt="" width="32" height="32" draggable={false} /><div><strong>Jav Design</strong>Mi espacio de diseño</div></div>
    <nav aria-label="Navegación de Inicio">
      <button aria-label="Recientes" aria-current={view === "recent" ? "page" : undefined} onClick={() => change("recent")} disabled={busy}><House />Recientes</button>
      <button aria-label="Proyectos" aria-current={view === "projects" ? "page" : undefined} onClick={() => change("projects")} disabled={busy}><Inbox />Todos los proyectos<small>{loading ? "…" : count}</small></button>
      <h2>Fijados</h2>
      <button aria-expanded={expanded} onClick={() => setExpanded(value => !value)}><Folder />Proyectos<ChevronDown /></button>
      {expanded && <div className={styles.pins}>
        {projects.map(project => <button key={project.id} onClick={() => open(project.id)} disabled={busy || !connected}><span title={project.name}>{project.name}</span><small>{savedLabel(project.updatedAt, today, false)}</small></button>)}
        {!projects.length && <p>{loading ? "Leyendo proyectos…" : count ? "Sin proyectos fijados" : "Aún no hay proyectos"}</p>}
      </div>}
      <button aria-label="Sistemas de diseño" aria-current={view === "systems" ? "page" : undefined} disabled={busy} onClick={() => change("systems")}><Route />Sistemas de diseño</button>
      <button onClick={importFiles} disabled={!connected || busy}><FlaskConical />Archivos locales</button>
      <h2>Ayuda</h2>
      <button onClick={shortcuts} disabled={busy}><FileText />Atajos de teclado</button>
      <Popover side="right" role="dialog" label="Novedades" trigger={() => <button><MessageSquareText />Novedades</button>}>
        {close => <div className="grid w-64 gap-3 p-3 text-xs"><strong>Nuevo en Inicio</strong><p>Explora tus proyectos por fecha de guardado. Muévete con las flechas y pulsa Intro para abrir la selección.</p><p>Usa el menú de la vista previa para fijar proyectos en la barra lateral.</p><button className="jav-action rounded-md p-2" onClick={close}>Entendido</button></div>}
      </Popover>
    </nav>
    <button className={styles.settings} data-jav-home-settings="" disabled={busy} onClick={event => settings(event.currentTarget)}><Settings />Ajustes</button>
    <div className={styles.storage}>
      <div><HardDrive size={16} /><div><strong>Espacio local</strong>{folder || "En este equipo"}</div>
        <button title="Ver proyectos locales" aria-label="Ver proyectos locales" onClick={() => change("projects")} disabled={busy}><FolderOpen size={14} /></button>
      </div>
      <div aria-hidden>{Array.from({ length: pieces }, (_, index) => <i key={index} />)}</div>
      <div data-online={connected && !saveFailed}>{!connected ? "Sin conexión" : saveFailed ? "Sin guardar" : "Autoguardado activo"}<small>{loading ? "…" : count + (count === 1 ? " proyecto" : " proyectos")}</small></div>
    </div>
  </aside>;
}

const choices = [
  { id: "blank", title: "En blanco", subtitle: "Lienzo vacío", Icon: SquareDashed },
  { id: "arc", title: "Arc UI", subtitle: "Kit completo", Icon: Component },
  { id: "shadcn", title: "shadcn/ui", subtitle: "Kit base", Icon: Layers },
] as const;
const commands = [
  ["Nuevo proyecto","⌘","N"], ["Importar archivo .jav","⌘","O"], ["Buscar proyectos","⌘","K"],
  ["Mover en la línea de tiempo","←","→"], ["Abrir el seleccionado","↵"],
] as const;
export interface CreatorProps {
  disabled: boolean;
  onCreated: (project: CreatedProject) => void;
  onPendingChange: (pending: boolean) => void;
}

export function HomePanels({ creator, lastKit, systems, showSystem, error, retry }: {
  creator: CreatorProps; lastKit: string | null; systems?: SystemSummary[]; showSystem: (name: string) => void; error: boolean; retry: () => void;
}) {
  return <div className={styles.panels}>
    <section><h2>Empieza un proyecto</h2><p>En blanco o con un kit de componentes editables.</p>
      <div className={styles.choices}>{choices.map(({ id, title, subtitle, Icon }) => {
        const selected = (lastKit ?? "arc") === id;
        return <NewDocumentButton key={id} {...creator} initialTemplate={id} trigger={<button className={styles.choice} disabled={creator.disabled} data-selected={selected} aria-label={"Nuevo proyecto · " + title}>
          <span><Icon size={16} />{selected && <Check size={12} />}</span><strong>{title}</strong>{selected ? lastKit ? "Último kit usado" : "Recomendado" : subtitle}
        </button>} />;
      })}</div>
    </section>
    <section><h2>Sistemas de diseño</h2><p>Compartidos entre todos tus proyectos locales.</p>
      {error ? <div className={styles.retry} role="status">No se pudo consultar el índice. <button onClick={retry}>Reintentar</button></div>
        : <div className={styles.summary}>{["arc", "shadcn", "jav"].map((id, i) => {
          const system = systems?.find(entry => entry.id === id);
          const name = ["Arc UI", "shadcn/ui", "Jav"][i]!;
          return <button key={id} onClick={() => showSystem(system?.name || name)} data-system={id}>
            <span>{name[0]}</span><div><strong>{name}</strong>
              {system ? [system.components + " componentes", system.usedBy == null ? "" : system.usedBy ? "usado en " + system.usedBy + (system.usedBy === 1 ? " proyecto" : " proyectos") : "sin usar todavía"].filter(Boolean).join(" · ") : <i />}
            </div>
            {system?.updatedAt && <small>{savedLabel(system.updatedAt, calendarDay(new Date()), false)}</small>}
          </button>;
        })}</div>}
    </section>
    <section><h2>Atajos</h2><p>Todo el inicio se maneja con el teclado.</p>
      <dl className={styles.commands}>{commands.map(([label,...keys]) => <div key={label}><dt>{label}</dt><dd>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dd></div>)}</dl>
    </section>
  </div>;
}
