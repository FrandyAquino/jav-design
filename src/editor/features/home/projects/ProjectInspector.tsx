import { ArrowUpRight, Copy, Download, File, FolderOpen, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { DocumentPreview } from "../DocumentPreview.tsx";
import type { PreviewInfo } from "../previewClient.ts";
import { savedLabel } from "../timelineModel.ts";
import type { Project } from "./projectModel.ts";
import css from "./Projects.module.css";

export interface ProjectActions {
  open: (doc: Project, pageId?: string) => void;
  duplicate: (id: string) => void;
  rename: (batch: Project[]) => void;
  trash: (doc: Project, details?: PreviewInfo) => void;
  reveal: (doc: Project) => void;
  /** Descarga el `.jav` para pasarlo a otra persona (web y escritorio). */
  download: (doc: Project) => void;
  busy: boolean;
  native: boolean;
}

export function ProjectInspector({ doc, folder, actions, today, kitSize }: {
  doc: Project; folder: string; actions: ProjectActions; today: number; kitSize?: number;
}) {
  const [info, setInfo] = useState<PreviewInfo>();
  const [chosen, setChosen] = useState<string>();
  const pages = info?.pages ?? [];
  const selected = pages.find(page => page.id === chosen)?.id ?? info?.activePage;
  const stats = [
    ["páginas", info?.pageCount ?? doc.info?.pages],
    ["frames raíz", doc.info?.screens],
    ["capas", info?.layers],
    ["componentes", info?.componentCount],
  ] as const;
  const size = doc.info?.width && doc.info.height ? doc.info.width + " × " + doc.info.height
    : doc.info?.screens === 0 ? "Lienzo libre" : "—";
  const { busy } = actions;
  return <aside className={css.inspector} aria-label="Inspector del proyecto" data-project-inspector={doc.id}>
    <div className={css.inspectorScroll}>
      <div className={css.cover}><DocumentPreview docId={doc.id} updatedAt={doc.updatedAt} onInfo={setInfo} /></div>
      <div className={css.identity}>
        <div><h2 title={doc.name}>{doc.name}</h2><p>Modificado {savedLabel(doc.updatedAt, today).toLowerCase()} · {doc.label}</p></div>
        <button onClick={() => actions.rename([doc])} disabled={busy} aria-label="Renombrar proyecto" title="Renombrar"><Pencil size={14} /></button>
      </div>
      <dl className={css.stats}>{stats.map(([name, value]) => <div key={name}>
        <dt>{name}</dt><dd>{value ?? "—"}</dd>
      </div>)}</dl>
      <div className={css.properties}>
        <h3>Páginas</h3>
        <div className={css.pages}>
          {pages.map(page => <button key={page.id} onClick={() => setChosen(page.id)} aria-pressed={selected === page.id} disabled={busy}>
            <File size={14} /><span>{page.name}</span>{selected === page.id && <small>Se abre aquí</small>}
          </button>)}
          {info && pages.length < info.pageCount && <p>Hay más páginas en el editor.</p>}
          {!pages.length && <p>{info ? "Sin páginas disponibles" : "Sin datos de páginas"}</p>}
        </div>
        <dl>{[["Ubicación", folder], ["Lienzo", size], ["Kit", kitSize == null ? doc.label : `${doc.label} · ${kitSize} componentes`]].map(([name, value]) =>
          <div key={name}><dt>{name}</dt><dd title={value}>{value}</dd></div>)}</dl>
      </div>
    </div>
    <div className={css.inspectorActions}>
      <button className={css.primary} data-project-open={doc.id} onClick={() => actions.open(doc, chosen)} disabled={busy}>
        <ArrowUpRight size={16} />Abrir en el editor<kbd aria-hidden>↵</kbd>
      </button>
      <button disabled={busy} onClick={() => actions.duplicate(doc.id)}><Copy size={14} />Duplicar</button>
      <button disabled={busy} title="Descargar .jav" aria-label="Descargar .jav" onClick={() => actions.download(doc)}><Download size={15} /></button>
      <button disabled={busy || !actions.native} title={actions.native ? "Mostrar en la carpeta" : "Disponible en la app de escritorio"} aria-label="Mostrar en la carpeta" onClick={() => actions.reveal(doc)}><FolderOpen size={15} /></button>
      <button disabled={busy || !actions.native} title={actions.native ? "Mover a la Papelera" : "Disponible en la app de escritorio"} aria-label="Mover a la Papelera" onClick={() => actions.trash(doc, info)}><Trash2 size={14} /></button>
    </div>
  </aside>;
}
