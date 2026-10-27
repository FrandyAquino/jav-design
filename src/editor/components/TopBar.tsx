import { ChevronDown, Download, FilePlus2, Redo2, Undo2 } from "lucide-react";
import { createDocument, openDocument, redo, undo } from "../lib/net.ts";
import { useEditor } from "../lib/store.ts";

export function JavLogo({ size = 22 }: { size?: number }) {
  return <img src="/jav.svg" alt="" width={size} height={size} className="rounded-[6px]" />;
}

export function TopBar() {
  const docId = useEditor((s) => s.docId);
  const documents = useEditor((s) => s.documents);
  const connected = useEditor((s) => s.connected);
  const zoom = useEditor((s) => s.camera.zoom);
  const selection = useEditor((s) => s.selection);
  const exportNode = selection.length === 1 && !selection[0].includes("/") ? selection[0] : null;

  const newDoc = () => {
    const name = prompt("Nombre del nuevo documento Jav", "Proyecto Jav");
    if (!name?.trim()) return;
    const starter = confirm("¿Incluir el Jav Kit y el dashboard de ejemplo?\nAceptar = sí · Cancelar = documento en blanco");
    createDocument(name.trim(), starter ? "starter" : "blank");
  };

  return (
    <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
      <div className="flex items-center gap-2">
        <JavLogo />
        <span className="text-[13px] font-semibold tracking-tight text-fg">Jav Design</span>
      </div>
      <div className="mx-1 h-5 w-px bg-line" />
      <div className="relative">
        <select
          className="h-7 appearance-none rounded-md bg-field pr-7 pl-2.5 text-[12px] font-medium text-fg outline-none hover:bg-panel-hi"
          value={docId}
          onChange={(e) => openDocument(e.target.value)}
        >
          {documents.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <ChevronDown size={12} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted" />
      </div>
      <button title="Nuevo documento" onClick={newDoc} className="grid size-7 place-items-center rounded-md text-muted hover:bg-field hover:text-fg">
        <FilePlus2 size={14} />
      </button>

      <div className="flex-1" />

      <button title="Deshacer (⌘Z)" onClick={undo} className="grid size-7 place-items-center rounded-md text-muted hover:bg-field hover:text-fg">
        <Undo2 size={14} />
      </button>
      <button title="Rehacer (⇧⌘Z)" onClick={redo} className="grid size-7 place-items-center rounded-md text-muted hover:bg-field hover:text-fg">
        <Redo2 size={14} />
      </button>
      <button
        title="Ajustar a pantalla (⇧1)"
        onClick={() => useEditor.getState().requestFit()}
        className="h-7 w-14 rounded-md text-[12px] text-muted tabular-nums hover:bg-field hover:text-fg"
      >
        {Math.round(zoom * 100)}%
      </button>
      <a
        href={`/api/export${exportNode ? `?node=${encodeURIComponent(exportNode)}` : ""}`}
        className="flex h-7 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white hover:brightness-110"
        title={exportNode ? "Exportar la selección como HTML" : "Exportar el documento como HTML"}
      >
        <Download size={13} /> Exportar HTML
      </a>
      <span
        className={`size-2 rounded-full ${connected ? "bg-ok" : "animate-pulse bg-danger"}`}
        title={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
      />
    </header>
  );
}
