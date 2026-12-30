import { X } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { openDocument } from "../../services/net.ts";
import { closeCurrentDocument, closeDocumentTab, getDocumentTabs, previousDocument, subscribeDocumentTabs } from "../../state/documentTabs.ts";
import { useEditor } from "../../state/store.ts";
import styles from "./DocumentTabs.module.css";

/** Los otros documentos abiertos en esta ventana: un clic para volver. Sin ninguno no ocupa sitio. */
export function DocumentTabs({ active = true }: { active?: boolean }) {
  useEffect(() => {
    // ⌘W de la app de escritorio (menú Archivo). Sin atender, el proceso principal cierra la ventana.
    const onClose = (event: Event) => {
      const s = useEditor.getState();
      if (!active) return;
      const others = s.documents.filter((d) => d.id !== s.docId && getDocumentTabs().includes(d.id));
      if (!others.length) return;
      event.preventDefault();
      // Sin conexión no se puede ir a otra pestaña, pero tampoco se cierra la ventana con lo que haya dentro.
      if (!s.connected) return;
      // Con un diálogo o la presentación encima no se cambia de documento a sus espaldas.
      if (document.querySelector('[aria-modal="true"]')) return;
      // Lo que se esté escribiendo se confirma antes de irse, como al pulsar otra pestaña.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      // Primero se abre (olvida cualquier cierre anterior) y después se apunta este, ligado a esa apertura.
      const next = previousDocument(others);
      if (next && openDocument(next)) closeCurrentDocument(s.documents);
    };
    window.addEventListener("jav:close-tab", onClose);
    return () => window.removeEventListener("jav:close-tab", onClose);
  }, [active]);
  const tabs = useSyncExternalStore(subscribeDocumentTabs, getDocumentTabs);
  const documents = useEditor((s) => s.documents);
  const docId = useEditor((s) => s.docId);
  const connected = useEditor((s) => s.connected);
  // Un documento borrado o renombrado se resuelve contra la lista vigente.
  const open = tabs.flatMap((id) => (id === docId ? [] : documents.find((d) => d.id === id) ?? []));
  if (!open.length) return null;
  const back = previousDocument(open);
  return (
    <div role="group" aria-label="Otros documentos abiertos" className={styles.tabs}>
      {open.map((d) => (
        <div key={d.id} className={styles.tab}>
          <button type="button" aria-label={`Ir a ${d.name}`} aria-disabled={!connected || undefined} data-tip={d.name} data-tip-key={d.id === back ? "⌃Tab" : undefined}
            onClick={() => connected && openDocument(d.id)} onAuxClick={(e) => e.button === 1 && closeDocumentTab(d.id)} className={styles.name}>{d.name}</button>
          <button type="button" aria-label={`Quitar ${d.name} de las pestañas`} data-tip="Quitar de las pestañas" onClick={() => closeDocumentTab(d.id)} className={styles.close}><X size={12} aria-hidden /></button>
        </div>
      ))}
    </div>
  );
}
