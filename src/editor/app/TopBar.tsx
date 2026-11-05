import { Check, ChevronDown, Code2, Download, FileCode2, FileDown, FilePlus2, FileUp, Globe, ImageDown, Keyboard, Palette, ImagePlus, PanelLeftClose, PanelLeftOpen, Redo2, Scan, Settings, Undo2 } from "lucide-react";
import { activePage } from "../lib/doc.ts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { KITS } from "../../core/library/kits.ts";
import { locate } from "../../core/model/tree.ts";
import { createDocument, openDocument, redo, undo } from "../services/net.ts";
import { BUSY_REASON, OFFLINE_REASON, getWebImport, openWebImport, subscribeWebImport } from "../state/webImport.ts";
import { WebImportDialog } from "../features/import/WebImportDialog.tsx";
import { importDocumentFiles, isImportingDocuments, onImportingDocuments } from "../state/importDocuments.ts";
import { slidesOf } from "../lib/slides.ts";
import { downloadPresentationPdf, downloadSelectionImages } from "../state/exportImage.ts";
import { presentationBlocked, presentationDetail, selectionExportDetail } from "../state/exportImageModel.ts";
import { useEditor } from "../state/store.ts";
import { openProviderSettings } from "../state/assets.ts";
import { SETTINGS_MENU_LABEL } from "../features/assets/providerSettingsModel.ts";
import { Popover } from "../ui/Popover.tsx";
import { CommandsButton } from "../features/commands/CommandsButton.tsx";

export function JavLogo({ size = 32 }: { size?: number }) {
  return <img src="/brand/icon-dark-32.png" srcSet="/brand/icon-dark-32.png 1x, /brand/icon-dark-64.png 2x" alt="" width={size} height={size} draggable={false} />;
}

function MenuItem({ icon, title, detail, href, onClick, disabled, disabledTip = "Selecciona un frame para exportar" }: { icon: ReactNode; title: string; detail: string; href?: string; onClick?: () => void; disabled?: boolean; disabledTip?: string }) {
  const cls = `flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left focus-visible:outline-offset-[-2px] ${disabled ? "cursor-not-allowed opacity-50" : "hover:bg-field"}`;
  const body = (
    <>
      <span className="mt-0.5 text-muted">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[12px] font-medium text-fg">{title}</span>
        {!disabled && <span className="block text-[11px] text-muted">{detail}</span>}
      </span>
    </>
  );
  if (disabled) {
    return (
      <button role="menuitem" aria-disabled="true" data-tip={disabledTip} className={cls} onClick={(e) => e.preventDefault()}>
        {body}
      </button>
    );
  }
  if (href) {
    return (
      <a role="menuitem" className={cls} href={href} onClick={onClick}>
        {body}
      </a>
    );
  }
  return (
    <button role="menuitem" className={cls} onClick={onClick}>
      {body}
    </button>
  );
}

function PanelsToggle() {
  const open = useEditor((s) => s.panels);
  const togglePanels = useEditor((s) => s.togglePanels);
  const label = open ? "Ocultar paneles" : "Mostrar paneles";
  return (
    <button
      data-tip={label}
      aria-label={label}
      aria-pressed={!open}
      aria-keyshortcuts="Meta+\\"
      onClick={togglePanels}
      // Márgenes negativos: el icono queda a la misma distancia del nombre y del separador.
      className="-mr-2 -ml-1 grid size-8 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
    >
      {open ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
    </button>
  );
}

const TEMPLATES = [
  { id: "starter", name: "Jav Kit", detail: "Estilo Jav + dashboard de ejemplo" },
  { id: "shadcn", name: "shadcn/ui", detail: "Kit neutral de shadcn + login de ejemplo" },
  { id: "arc", name: "Arc", detail: "uiarc.dev: elige cuál de sus kits" },
  { id: "blank", name: "En blanco", detail: "Solo las variables Jav" },
];

/** Los kits de Arc caben en una sola opción con un selector: nueve radios harían crecer el diálogo hasta el scroll. */
const ARC_KITS = Object.values(KITS).filter((k) => k.id === "arc" || k.id.startsWith("arc-"));

function NewDocument({ close }: { close: () => void }) {
  const [name, setName] = useState("Proyecto Jav");
  const [template, setTemplate] = useState("starter");
  const [arcKit, setArcKit] = useState("arc");
  const submit = () => {
    if (!name.trim()) return;
    createDocument(name.trim(), template === "arc" ? arcKit : template);
    close();
  };
  return (
    <form
      className="flex w-[280px] flex-col gap-2.5 p-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="text-[12px] font-semibold text-fg">Nuevo documento</p>
      <input
        autoFocus
        aria-label="Nombre del documento"
        className="h-8 rounded-md border border-line bg-field px-2.5 text-[12px] text-fg outline-none focus:border-accent"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="flex flex-col gap-1">
        {TEMPLATES.map((t) => (
          <label key={t.id} className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 ${template === t.id ? "bg-accent/15" : "hover:bg-field"}`}>
            <input type="radio" name="template" className="mt-0.5 accent-[var(--color-accent)]" checked={template === t.id} onChange={() => setTemplate(t.id)} />
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] text-fg">{t.name}</span>
              <span className="block text-[11px] text-muted">{t.detail}</span>
              {t.id === "arc" && template === "arc" && (
                <select
                  aria-label="Kit de Arc"
                  className="mt-1.5 h-7 w-full rounded-md border border-line bg-field px-1.5 text-[12px] text-fg outline-none focus:border-accent"
                  value={arcKit}
                  onChange={(e) => setArcKit(e.target.value)}
                >
                  {ARC_KITS.map((k) => (
                    <option key={k.id} value={k.id}>{k.name}</option>
                  ))}
                </select>
              )}
            </span>
          </label>
        ))}
      </div>
      <button className="h-8 rounded-md bg-accent text-[12px] font-medium text-white hover:bg-accent-hi">Crear</button>
    </form>
  );
}

export function TopBar() {
  const docId = useEditor((s) => s.docId);
  const documents = useEditor((s) => s.documents);
  const connected = useEditor((s) => s.connected);
  const zoom = useEditor((s) => s.camera.zoom);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const selected = selection.length === 1 && !selection[0].includes("/") ? selection[0] : null;
  const selectedName = selected && doc ? (locate(doc, selected)?.node.name ?? selected) : null;
  const currentName = documents.find((d) => d.id === docId)?.name ?? "Sin documento";
  const pageId = useEditor((s) => s.pageId);
  const slidePage = useEditor((s) => activePage(s));
  const pageName = doc?.pages.find((p) => p.id === pageId)?.name;
  const imageDetail = selectionExportDetail(doc, selection);
  // La página activa cae a la primera mientras `pageId` está vacío (documento recién abierto).
  const slideCount = useMemo(() => (doc && slidePage ? slidesOf(doc, slidePage.id).length : 0), [doc, slidePage]);
  const slidesBlocked = presentationBlocked(slideCount);
  const scope = selected ? `&node=${encodeURIComponent(selected)}` : pageId ? `&page=${encodeURIComponent(pageId)}` : "";
  const q = (format: string) => `/api/export?format=${format}${scope}`;
  const emptyHint = pageName ? `Exporta la página «${pageName}» como HTML` : "Exporta la página activa como HTML";
  const importing = useSyncExternalStore(onImportingDocuments, isImportingDocuments);
  const importInput = useRef<HTMLInputElement>(null);
  const importBlocked = !connected ? "Sin conexión con el servidor Jav" : importing ? "Ya se está importando un documento" : null;
  const webRunning = useSyncExternalStore(subscribeWebImport, getWebImport).phase === "running";
  const webBlocked = !connected ? OFFLINE_REASON : webRunning ? BUSY_REASON : null;

  return (
    <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
      <div className="flex items-center gap-2">
        <JavLogo />
        <span className="text-[13px] font-semibold tracking-tight text-fg">Jav Design</span>
      </div>
      <PanelsToggle />
      <div className="mx-1 h-5 w-px bg-line" />
      <Popover
        align="left"
        role="menu"
        label="Documentos"
        className="w-[260px] max-w-[calc(100vw-16px)]"
        trigger={() => (
          <button
            data-tip={currentName}
            aria-label={`Documento: ${currentName}`}
            className="flex h-8 max-w-[200px] items-center gap-2 rounded-md bg-field pr-2 pl-2.5 text-[12px] font-medium text-fg hover:bg-panel-hi transition-colors duration-150 motion-reduce:transition-none"
          >
            <span className="min-w-0 truncate">{currentName}</span>
            <ChevronDown size={12} className="shrink-0 text-muted" />
          </button>
        )}
      >
        {(close) => (
          <div className="flex flex-col">
            <div className="flex max-h-[min(360px,60vh)] flex-col overflow-y-auto">
              {documents.map((d) => (
                <button
                  key={d.id}
                  role="menuitemradio"
                  aria-checked={d.id === docId}
                  data-tip={d.name}
                  onClick={() => {
                    if (d.id !== docId) openDocument(d.id);
                    close();
                  }}
                  className={`flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] focus-visible:outline-offset-[-2px] ${d.id === docId ? "bg-panel-hi text-fg" : "text-fg hover:bg-field"}`}
                >
                  <span className="min-w-0 flex-1 truncate">{d.name}</span>
                  {d.id === docId && <Check size={14} className="shrink-0 text-accent-soft" />}
                </button>
              ))}
            </div>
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
              className={`flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg focus-visible:outline-offset-[-2px] ${importBlocked ? "cursor-not-allowed opacity-50" : "transition-colors duration-150 hover:bg-field motion-reduce:transition-none"}`}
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
                const trigger = e.currentTarget.closest('[role="menu"]')?.previousElementSibling;
                close();
                openWebImport(trigger instanceof HTMLElement ? trigger : null);
              }}
              className={`flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg focus-visible:outline-offset-[-2px] ${webBlocked ? "cursor-not-allowed opacity-50" : "transition-colors duration-150 hover:bg-field motion-reduce:transition-none"}`}
            >
              <Globe size={14} className="shrink-0 text-muted-hi" />
              <span className="min-w-0 flex-1 truncate">Importar web…</span>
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
      <WebImportDialog />
      <Popover
        align="left"
        role="dialog"
        label="Nuevo documento"
        trigger={() => (
          <button data-tip="Nuevo documento" aria-label="Nuevo documento" data-jav-new-document="" className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
            <FilePlus2 size={14} />
          </button>
        )}
      >
        {(close) => <NewDocument close={close} />}
      </Popover>

      <div className="flex-1" />

      <CommandsButton />
      <button data-tip="Deshacer" aria-label="Deshacer" aria-keyshortcuts="Meta+Z" onClick={undo} className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
        <Undo2 size={14} />
      </button>
      <button data-tip="Rehacer" aria-label="Rehacer" aria-keyshortcuts="Shift+Meta+Z" onClick={redo} className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
        <Redo2 size={14} />
      </button>
      <button
        data-tip="Ajustar a pantalla"
        aria-keyshortcuts="Shift+1"
        aria-label={`Zoom ${Math.round(zoom * 100)} %. Ajustar a pantalla`}
        onClick={() => useEditor.getState().requestFit()}
        className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted tabular-nums transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
      >
        <Scan size={13} />
        {Math.round(zoom * 100)}%
      </button>
      <Popover
        trigger={(open) => (
          <button className={`flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium text-white transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 ${open ? "bg-accent-hi" : "bg-accent"}`}>
            <Download size={13} /> Exportar <ChevronDown size={12} />
          </button>
        )}
        role="menu"
        label="Exportar"
        className="w-[280px]"
      >
        {(close) => (
          <div className="flex flex-col">
            <p className="truncate px-2.5 pt-1 pb-1.5 text-[11px] text-muted" data-tip={selectedName ? `Exportar selección: ${selectedName}` : emptyHint}>
              {selectedName ? `Exportar selección: ${selectedName}` : emptyHint}
            </p>
            <MenuItem icon={<Code2 size={14} />} title="React + Tailwind (.tsx)" detail="Componente con los componentes Jav como funciones" href={q("react")} onClick={close} disabled={!selected} />
            <MenuItem icon={<Palette size={14} />} title="Tema Tailwind (.css)" detail="@theme con los tokens que usa la selección" href={q("theme")} onClick={close} disabled={!selected} />
            <MenuItem
              icon={<FileCode2 size={14} />}
              title={selected ? "HTML" : "Exportar HTML de la página"}
              detail={selected ? "Página con la selección" : `Todo lo que hay en ${pageName ? `«${pageName}»` : "la página activa"}`}
              href={q("html")}
              onClick={close}
            />
            <MenuItem
              icon={<ImageDown size={14} />}
              title="Imagen"
              detail={imageDetail ?? ""}
              onClick={() => {
                close();
                void downloadSelectionImages();
              }}
              disabled={!imageDetail}
              disabledTip="Selecciona una capa para exportarla como imagen"
            />
            <MenuItem
              icon={<FileDown size={14} />}
              title="Presentación (PDF)"
              detail={presentationDetail(slideCount) ?? ""}
              onClick={() => {
                close();
                void downloadPresentationPdf(slidePage?.id);
              }}
              disabled={slidesBlocked !== null}
              disabledTip={slidesBlocked ?? undefined}
            />
          </div>
        )}
      </Popover>
      <Popover
        align="right"
        role="menu"
        label="Ajustes"
        className="w-[240px] max-w-[calc(100vw-16px)]"
        trigger={(open) => (
          <button
            data-tip="Ajustes"
            aria-label="Ajustes"
            data-jav-settings-trigger=""
            className={`grid size-8 place-items-center rounded-md transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none ${open ? "bg-field text-fg" : "text-muted"}`}
          >
            <Settings size={14} />
          </button>
        )}
      >
        {(close) => (
          <button
            role="menuitem"
            aria-disabled={!connected ? "true" : undefined}
            data-tip={connected ? "Claves de OpenAI y Unsplash y URL del generador local" : OFFLINE_REASON}
            onClick={(e) => {
              if (!connected) {
                e.preventDefault();
                return;
              }
              close();
              openProviderSettings(document.querySelector<HTMLElement>("[data-jav-settings-trigger]"));
            }}
            className={`flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg focus-visible:outline-offset-[-2px] ${!connected ? "cursor-not-allowed opacity-50" : "transition-colors duration-150 hover:bg-field motion-reduce:transition-none"}`}
          >
            <ImagePlus size={14} className="shrink-0 text-muted-hi" />
            <span className="min-w-0 flex-1 truncate">{SETTINGS_MENU_LABEL}</span>
          </button>
        )}
      </Popover>
      <button
        data-tip="Atajos de teclado"
        aria-label="Atajos de teclado"
        aria-keyshortcuts="?"
        onClick={() => useEditor.setState({ shortcutsOpen: true })}
        className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
      >
        <Keyboard size={14} />
      </button>
      <span
        role="img"
        aria-label={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
        data-tip={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
        className={`size-2 rounded-full ${connected ? "bg-ok" : "bg-danger"}`}
      />
    </header>
  );
}
