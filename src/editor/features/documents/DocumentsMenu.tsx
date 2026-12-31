import { AppWindow, Check, ChevronDown, Copy, Download, FileUp, Globe, Loader2, PencilLine, Trash2 } from "lucide-react";
import { useMemo, useRef, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { openDocument } from "../../services/net.ts";
import { duplicateDocument, getDocumentsUi, openDeleteDocument, openRenameDocument, subscribeDocumentsUi } from "../../state/documents.ts";
import { downloadDocument } from "../../state/downloadDocument.ts";
import { importDocumentFiles, isImportingDocuments, onImportingDocuments } from "../../state/importDocuments.ts";
import { useEditor } from "../../state/store.ts";
import { getCapture, openCapture, subscribeCapture } from "../../state/capture.ts";
import { BUSY_REASON, OFFLINE_REASON, getWebImport, openWebImport, subscribeWebImport } from "../../state/webImport.ts";
import { Popover, popoverTriggerOf } from "../../ui/Popover.tsx";
import { CAPTURE_MENU_LABEL, CAPTURE_MENU_TIP, captureBlockedReason } from "../capture/captureSettingsModel.ts";
import { DocumentDialog } from "./DocumentDialog.tsx";

const ITEM = "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] focus-visible:outline-offset-[-2px]";
const ENABLED = "transition-colors duration-150 hover:bg-field motion-reduce:transition-none";
const DISABLED = "cursor-not-allowed opacity-50";

/** Disparador «Documento: …» (el foco vuelve aquí al cerrar diálogos abiertos desde el menú). */
const triggerOf = (e: MouseEvent<HTMLElement>) => {
  return popoverTriggerOf(e.currentTarget);
};

function Action({ icon, label, tip, blocked, danger, onRun }: { icon: ReactNode; label: string; tip: string; blocked: string | null; danger?: boolean; onRun: (e: MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      role="menuitem"
      aria-disabled={blocked ? "true" : undefined}
      data-tip={blocked ?? tip}
      onClick={(e) => {
        if (blocked) {
          e.preventDefault();
          return;
        }
        onRun(e);
      }}
      className={`${ITEM} ${danger && !blocked ? "text-danger" : "text-fg"} ${blocked ? DISABLED : ENABLED}`}
    >
      <span className={`shrink-0 ${danger && !blocked ? "text-danger" : "text-muted-hi"}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

/**
 * Menú «Documentos» de la barra superior: cambiar de documento; renombrar, duplicar o borrar el abierto
 * (Sprint 6); importar `.jav`/`.fig` y webs. El input de archivos y el diálogo viven fuera del Popover (su contenido
 * se desmonta al cerrar). Selectores que usan la paleta y las capturas: `input[data-jav-import="jav"]` y
 * `button[aria-label^="Documento: "]`.
 */
export function DocumentsMenu() {
  const docId = useEditor((s) => s.docId);
  const documents = useEditor((s) => s.documents);
  const repeated = useMemo(() => {
    const seen = new Set<string>(), duplicates = new Set<string>();
    for (const { name } of documents) {
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    return duplicates;
  }, [documents]);
  const connected = useEditor((s) => s.connected);
  const currentName = documents.find((d) => d.id === docId)?.name ?? "Sin documento";
  const hasCurrent = documents.some((d) => d.id === docId);
  const importing = useSyncExternalStore(onImportingDocuments, isImportingDocuments);
  const importInput = useRef<HTMLInputElement>(null);
  const importBlocked = !connected ? "Sin conexión con el servidor Jav" : importing ? "Ya se está importando un documento" : null;
  const webRunning = useSyncExternalStore(subscribeWebImport, getWebImport).phase === "running";
  const webBlocked = !connected ? OFFLINE_REASON : webRunning ? BUSY_REASON : null;
  const capturePhase = useSyncExternalStore(subscribeCapture, getCapture).phase;
  const captureBlocked = captureBlockedReason(connected, capturePhase);
  const docsUi = useSyncExternalStore(subscribeDocumentsUi, getDocumentsUi);
  const manageBlocked = !connected ? OFFLINE_REASON : !hasCurrent ? "No hay ningún documento abierto" : null;
  const duplicateBlocked = manageBlocked ?? (docsUi.duplicating ? "Ya se está duplicando un documento" : null);

  return (
    <>
      <Popover
        align="left"
        role="menu"
        label="Documentos"
        className="jav-documents-popover w-[260px] max-w-[calc(100vw-16px)]"
        trigger={() => (
          <button
            data-tip={hasCurrent ? `${currentName} · ${docId}.jav` : currentName}
            aria-label={`Documento: ${currentName}`}
            className="jav-inset flex h-8 max-w-full items-center gap-1.5 rounded-[9px] bg-[var(--shell-ground)] px-2.5 text-[13px] font-semibold text-[var(--shell-ink)] outline-offset-2"
          >
            <span className="min-w-0 truncate">{currentName}</span>
            <ChevronDown size={14} aria-hidden className="shrink-0 text-[var(--shell-muted)]" />
          </button>
        )}
      >
        {(close) => (
          <div className="flex min-h-0 flex-col">
            {/* Solo se desplaza la lista: las acciones quedan siempre a la vista. */}
            <div className="flex max-h-[min(360px,60vh)] flex-col overflow-y-auto" style={{ minHeight: Math.min(documents.length, 3) * 32 }}>
              {documents.map((d) => (
                <button
                  key={d.id}
                  role="menuitemradio"
                  aria-checked={d.id === docId}
                  data-tip={`${d.name} · ${d.id}.jav`}
                  onClick={() => {
                    if (d.id !== docId) openDocument(d.id);
                    close();
                  }}
                  className={`${ITEM} ${d.id === docId ? "bg-panel-hi text-fg" : "text-fg hover:bg-field"}`}
                >
                  <span className="min-w-0 flex-1 truncate">{d.name}</span>
                  {repeated.has(d.name) && <span className="max-w-1/2 truncate text-muted-hi" dir="rtl">{d.id}.jav</span>}
                  {d.id === docId && <Check size={14} className="shrink-0 text-accent-soft" />}
                </button>
              ))}
            </div>
            <div role="separator" className="my-1 h-px bg-line" />
            <Action
              icon={<PencilLine size={14} />}
              label="Renombrar…"
              tip={`Cambia el nombre de «${currentName}»`}
              blocked={manageBlocked}
              onRun={(e) => {
                const trigger = triggerOf(e);
                close();
                openRenameDocument(docId, trigger);
              }}
            />
            <Action
              icon={docsUi.duplicating ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" /> : <Copy size={14} />}
              label={docsUi.duplicating ? "Duplicando…" : "Duplicar"}
              tip={`Crea una copia de «${currentName}» y la abre`}
              blocked={duplicateBlocked}
              onRun={() => {
                close();
                void duplicateDocument(docId);
              }}
            />
            <Action
              icon={<Download size={14} />}
              label="Descargar .jav"
              tip={`Guarda «${currentName}» como archivo para abrirlo en otro equipo`}
              blocked={manageBlocked}
              onRun={() => {
                close();
                void downloadDocument(docId);
              }}
            />
            <Action
              icon={<Trash2 size={14} />}
              label="Borrar…"
              tip={`Borra «${currentName}» (pide confirmación)`}
              blocked={manageBlocked}
              danger
              onRun={(e) => {
                const trigger = triggerOf(e);
                close();
                openDeleteDocument(docId, trigger);
              }}
            />
            <div role="separator" className="my-1 h-px bg-line" />
            <button
              role="menuitem"
              aria-disabled={importBlocked ? "true" : undefined}
              data-tip={importBlocked ?? "Abre archivos .jav o .fig como documentos nuevos"}
              onClick={(e) => {
                if (importBlocked) {
                  e.preventDefault();
                  return;
                }
                close();
                // En el mismo manejador: el selector necesita la activación de usuario del clic.
                importInput.current?.click();
              }}
              className={`${ITEM} text-fg ${importBlocked ? DISABLED : ENABLED}`}
            >
              <FileUp size={14} className="shrink-0 text-muted-hi" />
              <span className="min-w-0 flex-1 truncate">Importar…</span>
            </button>
            <button
              role="menuitem"
              aria-disabled={webBlocked ? "true" : undefined}
              data-tip={webBlocked ?? "Convierte una página web en capas de este documento"}
              onClick={(e) => {
                if (webBlocked) {
                  e.preventDefault();
                  return;
                }
                // El ítem se desmonta al cerrar: el foco volverá al disparador «Documento: …» del menú.
                const trigger = triggerOf(e);
                close();
                openWebImport(trigger);
              }}
              className={`${ITEM} text-fg ${webBlocked ? DISABLED : ENABLED}`}
            >
              <Globe size={14} className="shrink-0 text-muted-hi" />
              <span className="min-w-0 flex-1 truncate">Importar web…</span>
            </button>
            <button
              role="menuitem"
              aria-disabled={captureBlocked ? "true" : undefined}
              data-tip={captureBlocked ?? CAPTURE_MENU_TIP}
              // A la derecha: arriba taparía «Importar…» e «Importar web…», justo encima.
              data-tip-side="right"
              onClick={(e) => {
                if (captureBlocked) {
                  e.preventDefault();
                  return;
                }
                close();
                openCapture();
              }}
              className={`${ITEM} text-fg ${captureBlocked ? DISABLED : ENABLED}`}
            >
              <AppWindow size={14} className="shrink-0 text-muted-hi" />
              <span className="min-w-0 flex-1 truncate">{CAPTURE_MENU_LABEL}</span>
            </button>
          </div>
        )}
      </Popover>
      {/* Fuera del Popover: su contenido se desmonta al cerrar y el selector seguiría abierto sin destino. */}
      <input
        ref={importInput}
        type="file"
        accept=".jav,.fig,application/json"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-jav-import="jav"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          // Vaciar permite volver a elegir el mismo archivo.
          e.currentTarget.value = "";
          if (files.length) void importDocumentFiles(files, "menu");
        }}
      />
      <DocumentDialog />
    </>
  );
}
