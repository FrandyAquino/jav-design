import { Copy, FolderOpen, Pencil } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useEditor } from "../../state/store.ts";
import { manageDocument } from "../../services/net.ts";
import { downloadDocument, TOO_LARGE_HINT } from "../../state/downloadDocument.ts";
import type { CreatorProps } from "./HomePanels.tsx";
import type { HomeDocument } from "./homeModel.ts";
import type { Summary } from "./useHomeSummary.ts";
import { ProjectItem } from "./projects/ProjectItem.tsx";
import { EmptyLibrary, ProjectControls, ProjectSkeleton } from "./projects/ProjectControls.tsx";
import { ProjectDialog, type ProjectDialogState } from "./projects/ProjectDialog.tsx";
import { ProjectInspector, type ProjectActions } from "./projects/ProjectInspector.tsx";
import { filterProjects, projectIndex, type Filter, type ProjectSort } from "./projects/projectModel.ts";
import css from "./projects/Projects.module.css";

interface Props {
  documents: HomeDocument[];
  query: string;
  today: number;
  summary: Summary | null;
  loading: boolean;
  error: boolean;
  retry: () => void;
  creator: CreatorProps;
  importFiles: () => void;
  order: ProjectSort;
  setOrder: (value: ProjectSort) => void;
  open: (id: string, pageId?: string) => void;
  duplicate: (id: string) => void;
  pinned: readonly string[];
  togglePin: (id: string) => void;
}

const MODE = "jav.home.projectView.v1";
function listPreferred() {
  try { return localStorage.getItem(MODE) === "list"; } catch { return false; }
}

export default function ProjectLibrary({ documents, query, today, summary, loading, error, retry, creator, importFiles,
  order, setOrder, open, duplicate, pinned, togglePin }: Props) {
  const native = useEditor(s => s.nativeDocumentFiles);
  const [list, setList] = useState(listPreferred);
  const [filter, setFilter] = useState<Filter>("all");
  const [selection, setSelection] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ProjectDialogState | null>(null);
  const [warning, setWarning] = useState("");
  const [revealing, setRevealing] = useState(false);
  const [page, setPage] = useState({ query, filter, limit: 24 });
  const listRoot = useRef<HTMLUListElement>(null);
  const { rows, groups } = useMemo(() => projectIndex(documents, summary?.projects, order), [documents, summary, order]);
  const { counts, visible } = useMemo(() => filterProjects(rows, query, filter), [rows, query, filter]);
  const limit = page.query === query && page.filter === filter ? page.limit : 24;
  const shown = visible.slice(0, limit);
  const selected = shown.find(item => item.id === selection) ?? shown[0];
  const repeated = visible.find(item => groups.get(item.nameKey)!.length > 1);
  const batch = repeated && groups.get(repeated.nameKey);
  const folder = summary?.folder ?? "Este equipo";
  const busy = creator.disabled || revealing;
  const actions = useMemo<ProjectActions>(() => ({
    busy, native,
    open: (doc, pageId) => open(doc.id, pageId),
    duplicate,
    rename: batch => setDialog({ kind: "rename", batch: batch.slice(0, 24) }),
    trash: (doc, info) => setDialog({ kind: "trash", doc, info }),
    reveal: async doc => {
      setRevealing(true);
      setWarning("");
      try { await manageDocument("reveal", { id: doc.id }); }
      catch (error) { setWarning(error instanceof Error ? error.message : "No se pudo mostrar el archivo."); }
      finally { setRevealing(false); }
    },
    download: async doc => {
      setWarning("");
      const result = await downloadDocument(doc.id, { toast: false });
      if (!result.ok && result.error) setWarning(result.error);
      else if (result.ok && result.tooLarge) setWarning(`«${result.name}» descargado. ${TOO_LARGE_HINT}`);
    },
  }), [busy, native, open, duplicate]);
  const mode = (value: boolean) => {
    setList(value);
    try { localStorage.setItem(MODE, value ? "list" : "grid"); } catch { /* Preferencia de sesión. */ }
  };
  function navigate(event: KeyboardEvent<HTMLUListElement>) {
    const button = event.target as HTMLElement;
    if (!listRoot.current || busy || !button.matches("[data-home-document]") || !event.key.startsWith("Arrow")) return;
    const columns = list ? 1 : getComputedStyle(listRoot.current).gridTemplateColumns.split(" ").length;
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (!offset) return;
    event.preventDefault();
    const index = shown.findIndex(row => row.id === button.dataset.homeDocument) + offset;
    const next = shown[index];
    if (!next) return;
    setSelection(next.id);
    listRoot.current.querySelectorAll<HTMLButtonElement>("[data-home-document]")[index]?.focus();
  }
  return <>
    <ProjectControls counts={counts} filter={filter} sort={order} list={list} loading={loading}
      disabled={loading || !documents.length || busy} choose={setFilter} order={setOrder} mode={mode} />
    {error && <div className={css.message} role="alert">No se pudo consultar el índice de kits. <button onClick={retry}>Reintentar</button></div>}
    {warning && <div className={css.message} role="alert">{warning} <button onClick={() => setWarning("")}>Cerrar</button></div>}
    {loading ? <ProjectSkeleton /> : !documents.length ? <EmptyLibrary creator={creator} systems={summary?.systems} importFiles={importFiles} />
      : !selected ? <div role="status" className={css.empty}><FolderOpen size={26} /><div><h2>No encontramos ese proyecto</h2>
        <p>Prueba otro nombre o cambia el filtro de kit.</p></div>
        {filter !== "all" && <button onClick={() => setFilter("all")}>Mostrar todos los kits</button>}</div>
      : <div className={css.body}>
        <div className={css.collection}>
          {batch && <div className={css.duplicates}>
            <Copy size={14} aria-hidden />
            <div><strong title={batch[0]!.name}>{batch.length} proyectos se llaman «{batch[0]!.name}»</strong>
              <span> · ponles nombre para distinguirlos en Recientes y en la búsqueda</span></div>
            <button onClick={() => actions.rename(batch)} disabled={busy} data-rename-duplicates=""><Pencil size={14} />{batch.length > 24 ? "Renombrar los primeros 24" : "Renombrar"}</button>
          </div>}
          <div className={list ? css.table : undefined}>
            {list && <div className={css.tableHead} aria-hidden><span>Nombre</span><span>Kit</span><span>Modificado</span></div>}
            <ul ref={listRoot} onKeyDown={navigate} className={list ? css.list : css.grid} aria-label="Documentos disponibles">
              {shown.map(row => <ProjectItem key={row.id} doc={row} selected={row === selected} list={list} actions={actions}
                pinned={pinned.includes(row.id)} toggle={togglePin} group={groups.get(row.nameKey)!} folder={folder} today={today} select={setSelection} />)}
            </ul>
          </div>
          {visible.length > limit && <button className={css.moreProjects} onClick={() => setPage({ query, filter, limit: limit + 24 })}>Mostrar más proyectos</button>}
        </div>
        <ProjectInspector key={selected.id + ":" + selected.updatedAt} doc={selected} folder={folder} kitSize={summary?.systems.find(item => item.id === selected.kit)?.components} actions={actions} today={today} />
      </div>}
    {dialog && <ProjectDialog dialog={dialog} rows={rows} folder={folder} today={today} close={() => setDialog(null)} />}
  </>;
}
