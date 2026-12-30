import { Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DOCUMENT_NAME_MAX } from "../../../../core/model/documentName.ts";
import { manageDocument } from "../../../services/net.ts";
import { useEditor } from "../../../state/store.ts";
import { DocumentPreview } from "../DocumentPreview.tsx";
import { cachedCoverName, type PreviewInfo } from "../previewClient.ts";
import { savedLabel } from "../timelineModel.ts";
import { renameProblem, suggestNames, type Project } from "./projectModel.ts";
import css from "./ProjectDialog.module.css";

export type ProjectDialogState = { kind: "rename"; batch: Project[] } | { kind: "trash"; doc: Project; info?: PreviewInfo };

interface Props {
  dialog: ProjectDialogState;
  rows: Project[];
  folder: string;
  today: number;
  close: () => void;
}

export function ProjectDialog({ dialog, rows, folder, today, close }: Props) {
  const connected = useEditor(state => state.connected);
  const native = useEditor(state => state.nativeDocumentFiles);
  const root = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const removing = dialog.kind === "trash";
  const batch = removing ? [dialog.doc] : dialog.batch;
  const first = batch[0]!;
  const multiple = batch.length > 1;
  const [names, setNames] = useState(() => multiple ? suggestNames(batch, rows, cachedCoverName) : [first.name]);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const changed = batch.filter((row, i) => row.name !== names[i]!.trim());
  const warning = !connected ? "Sin conexión. Vuelve a comprobar los proyectos al reconectar."
    : removing && !native ? "La Papelera requiere la conexión con la app de escritorio."
    : removing ? rows.some(row => row.id === first.id && row.name === first.name) ? null : "El proyecto cambió. Cierra y vuelve a revisar."
    : renameProblem(batch, rows, names);
  useEffect(() => {
    const modal = root.current!;
    const opener = document.activeElement;
    modal.showModal();
    const input = modal.querySelector("input");
    if (input) { input.focus(); input.select(); }
    else modal.querySelector<HTMLButtonElement>("button[type=button]")?.focus();
    return () => {
      modal.close();
      if (opener instanceof HTMLElement && opener.isConnected && !opener.closest("[inert]")) opener.focus();
      else document.querySelector<HTMLElement>("[data-project-open]")?.focus();
    };
  }, []);

  async function confirm() {
    if (inFlight.current || warning || failure || (!removing && !changed.length)) return;
    inFlight.current = true;
    setPending(true);
    let confirmed = 0;
    try {
      if (removing) {
        await manageDocument("trash", { id: first.id, name: first.name });
      } else {
        // Cada confirmación pertenece a un archivo. Un fallo nunca repite los cambios anteriores.
        for (const [i, row] of batch.entries()) {
          const name = names[i]!.trim();
          if (name === row.name) continue;
          if (!root.current) return;
          await manageDocument("rename", { id: row.id, name, expectedName: row.name });
          confirmed++;
        }
      }
      close();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "No se confirmó la operación.";
      setFailure((confirmed ? `Se confirmaron ${confirmed} de ${changed.length} cambios. ` : "") + reason);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return <dialog ref={root} className={css.modal} data-project-dialog={dialog.kind} aria-labelledby="project-dialog-title"
    aria-describedby="project-dialog-description" onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); if (!inFlight.current) close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget || inFlight.current) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    }}>
    <form aria-busy={pending} onSubmit={event => { event.preventDefault(); void confirm(); }}>
      <div className={css.heading}>
        {removing && <Trash2 size={18} aria-hidden />}
        <div>
          <h2 id="project-dialog-title">{removing ? `¿Mover «${first.name}» a la Papelera?` : multiple ? `Renombra los ${batch.length} «${first.name}»` : "Renombrar proyecto"}</h2>
          <p id="project-dialog-description">{removing ? "Desaparece de Recientes y de esta biblioteca. Puedes recuperar el archivo de la Papelera, sin su historial."
            : multiple ? "Propuse un nombre según lo que tiene dentro cada uno. Cámbialo antes de guardar." : "El nombre se actualizará en Recientes y en la búsqueda."}</p>
        </div>
      </div>
      {removing ? <div className={css.removal}>
        <div className={css.preview}><DocumentPreview docId={first.id} updatedAt={first.updatedAt} /></div>
        <div><strong>{first.name}</strong><p>{[first.info?.pages != null && first.info.pages + " páginas", dialog.info?.layers != null && dialog.info.layers + " capas", first.label].filter(Boolean).join(" · ")}</p>
          <p>Modificado {savedLabel(first.updatedAt, today).toLowerCase()}</p></div>
      </div> : <div className={css.fields}>{batch.map((row, i) => <label key={row.id}>
        <span className={css.preview}><DocumentPreview docId={row.id} updatedAt={row.updatedAt} /></span>
        <span className={css.field}>
          <input aria-label={multiple ? `Nombre del proyecto ${i + 1}` : "Nombre del proyecto"} readOnly={pending || !!failure}
            maxLength={DOCUMENT_NAME_MAX} value={names[i]} onChange={event => {
              const value = event.currentTarget.value;
              setNames(previous => previous.map((old, j) => i === j ? value : old));
            }} />
          <span title={row.name}>antes «{row.name}»</span>
        </span>
        <time>{savedLabel(row.updatedAt, today, false) === "Ayer" ? savedLabel(row.updatedAt, today) : savedLabel(row.updatedAt, today, false)}</time>
      </label>)}</div>}
      {!pending && (warning || failure) && <p role="alert">{failure || warning}</p>}
      <div className={css.footer}>
        {!removing && <span title={folder}>{multiple ? "Cambia el nombre de los proyectos" : "Cambia el nombre del proyecto"}; el archivo no se mueve de {folder}</span>}
        <button type="button" disabled={pending} onClick={close}>{failure ? "Cerrar" : "Cancelar"}<kbd>Esc</kbd></button>
        <button type="submit" disabled={pending || !!warning || !!failure || (!removing && !changed.length)}>
          {removing && <Trash2 size={14} />}{pending ? "Guardando…" : removing ? "Mover a la Papelera" : multiple ? `Renombrar ${changed.length}` : "Renombrar"}
          {!removing && <kbd>↵</kbd>}
        </button>
      </div>
    </form>
  </dialog>;
}
