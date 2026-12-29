import { ArrowUpRight, Copy, Download, Ellipsis, FolderOpen, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { memo, type KeyboardEvent } from "react";
import { Popover } from "../../../ui/Popover.tsx";
import { DocumentPreview } from "../DocumentPreview.tsx";
import { savedLabel } from "../timelineModel.ts";
import type { ProjectActions } from "./ProjectInspector.tsx";
import type { Project } from "./projectModel.ts";
import css from "./Projects.module.css";

function ProjectMenu({ doc, actions, pinned, toggle }: {
  doc: Project; actions: ProjectActions; pinned: boolean; toggle: (id: string) => void;
}) {
  return <Popover label="Opciones del proyecto" className="min-w-48"
    trigger={() => <button disabled={actions.busy} className={css.more} aria-label={`Opciones de ${doc.name}`}><Ellipsis size={16} /></button>}>
    {close => <div className={css.menu}>{([
      [ArrowUpRight, "Abrir en el editor", () => actions.open(doc)],
      [Pencil, "Renombrar", () => actions.rename([doc])],
      [Copy, "Duplicar", () => actions.duplicate(doc.id)],
      [Download, "Descargar .jav", () => actions.download(doc)],
      [pinned ? PinOff : Pin, pinned ? "Desfijar" : "Fijar proyecto", () => toggle(doc.id)],
      [FolderOpen, "Mostrar en la carpeta", () => actions.reveal(doc)],
      [Trash2, "Mover a la Papelera", () => actions.trash(doc)],
    ] as const).map(([Icon, label, perform]) => <button key={label} role="menuitem" disabled={actions.busy || (!actions.native && (Icon === FolderOpen || Icon === Trash2))}
      onClick={() => { close(); perform(); }}><Icon size={14} />{label}</button>)}</div>}
  </Popover>;
}

interface Props {
  doc: Project; selected: boolean; list: boolean; pinned: boolean; toggle: (id: string) => void;
  actions: ProjectActions; group: Project[]; folder: string; today: number; select: (id: string) => void;
}

export const ProjectItem = memo(function ProjectItem({ doc, selected, list, pinned, toggle, actions, group, folder, today, select }: Props) {
  const repeated = group.length > 1;
  const short = savedLabel(doc.updatedAt, today, false);
  const date = savedLabel(doc.updatedAt, today);
  const modified = short === "Hoy" || short === "Ayer" ? date : "Modificado " + short;
  const secondary = list ? repeated ? `Nombre repetido · ${group.indexOf(doc) + 1} de ${group.length}` : folder
    : modified + (repeated ? " · nombre repetido" : "");
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat) actions.open(doc);
  };
  return <li className={css.item} data-selected={selected}>
    <div className={css.thumb}>
      <DocumentPreview cover={!list} docId={doc.id} updatedAt={doc.updatedAt} />
      {!list && <span className={css.badge}>{doc.label}</span>}
    </div>
    <button type="button" className={css.link} data-home-document={doc.id} aria-label={`Seleccionar ${doc.name}, ${date}`}
      aria-pressed={selected} disabled={actions.busy} onClick={() => select(doc.id)} onDoubleClick={() => actions.open(doc)} onKeyDown={keyDown}>
      <strong title={doc.name}>{doc.name}</strong><span data-duplicate={repeated}>{secondary}</span>
    </button>
    {list && <><span className={css.badge}>{doc.label}</span><span className={css.date}>{date}</span></>}
    <ProjectMenu doc={doc} actions={actions} pinned={pinned} toggle={toggle} />
  </li>;
});
