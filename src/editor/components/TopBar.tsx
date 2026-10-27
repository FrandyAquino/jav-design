import { ChevronDown, Code2, Download, FileCode2, FilePlus2, Palette, Redo2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { locate } from "../../core/tree.ts";
import { createDocument, openDocument, redo, undo } from "../lib/net.ts";
import { useEditor } from "../lib/store.ts";

export function JavLogo({ size = 22 }: { size?: number }) {
  return <img src="/jav.svg" alt="" width={size} height={size} className="rounded-[6px]" />;
}

/** Menú desplegable mínimo que se cierra al hacer clic fuera o con Esc. */
function Popover({ trigger, children, align = "right" }: { trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <div onClick={() => setOpen(!open)}>{trigger(open)}</div>
      {open && (
        <div className={`absolute top-full z-50 mt-1.5 min-w-[260px] rounded-lg border border-line bg-panel p-1.5 shadow-2xl shadow-black/50 ${align === "right" ? "right-0" : "left-0"}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon, title, detail, href, onClick, disabled }: { icon: ReactNode; title: string; detail: string; href?: string; onClick?: () => void; disabled?: boolean }) {
  const cls = `flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left ${disabled ? "cursor-not-allowed opacity-40" : "hover:bg-field"}`;
  const body = (
    <>
      <span className="mt-0.5 text-muted">{icon}</span>
      <span>
        <span className="block text-[12px] font-medium text-fg">{title}</span>
        <span className="block text-[11px] text-muted">{detail}</span>
      </span>
    </>
  );
  if (href && !disabled) {
    return (
      <a className={cls} href={href} onClick={onClick}>
        {body}
      </a>
    );
  }
  return (
    <button className={cls} disabled={disabled} onClick={onClick}>
      {body}
    </button>
  );
}

const TEMPLATES = [
  { id: "starter", name: "Jav Kit", detail: "Estilo Jav + dashboard de ejemplo" },
  { id: "shadcn", name: "shadcn/ui", detail: "Kit neutral de shadcn + login de ejemplo" },
  { id: "blank", name: "En blanco", detail: "Solo las variables Jav" },
];

function NewDocument({ close }: { close: () => void }) {
  const [name, setName] = useState("Proyecto Jav");
  const [template, setTemplate] = useState("starter");
  const submit = () => {
    if (!name.trim()) return;
    createDocument(name.trim(), template);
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
        className="h-8 rounded-md border border-line bg-field px-2.5 text-[12px] text-fg outline-none focus:border-accent"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="flex flex-col gap-1">
        {TEMPLATES.map((t) => (
          <label key={t.id} className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 ${template === t.id ? "bg-accent/15" : "hover:bg-field"}`}>
            <input type="radio" name="template" className="mt-0.5 accent-[var(--color-accent)]" checked={template === t.id} onChange={() => setTemplate(t.id)} />
            <span>
              <span className="block text-[12px] text-fg">{t.name}</span>
              <span className="block text-[11px] text-muted">{t.detail}</span>
            </span>
          </label>
        ))}
      </div>
      <button className="h-8 rounded-md bg-accent text-[12px] font-medium text-white hover:brightness-110">Crear</button>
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
  const q = (format: string) => `/api/export?format=${format}${selected ? `&node=${encodeURIComponent(selected)}` : ""}`;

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
      <Popover
        align="left"
        trigger={() => (
          <button title="Nuevo documento" className="grid size-7 place-items-center rounded-md text-muted hover:bg-field hover:text-fg">
            <FilePlus2 size={14} />
          </button>
        )}
      >
        {(close) => <NewDocument close={close} />}
      </Popover>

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
      <Popover
        trigger={(open) => (
          <button className={`flex h-7 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white hover:brightness-110 ${open ? "brightness-110" : ""}`}>
            <Download size={13} /> Exportar <ChevronDown size={12} />
          </button>
        )}
      >
        {(close) => (
          <div className="flex flex-col">
            <p className="px-2.5 pt-1 pb-1.5 text-[11px] text-muted">{selectedName ? `Selección: ${selectedName}` : "Selecciona un frame para exportar código"}</p>
            <MenuItem icon={<Code2 size={14} />} title="React + Tailwind (.tsx)" detail="Componente con los componentes Jav como funciones" href={q("react")} onClick={close} disabled={!selected} />
            <MenuItem icon={<Palette size={14} />} title="Tema Tailwind (.css)" detail="@theme con los tokens que usa la selección" href={q("theme")} onClick={close} disabled={!selected} />
            <MenuItem icon={<FileCode2 size={14} />} title="HTML" detail={selected ? "Página con la selección" : "Página con todo el documento"} href={q("html")} onClick={close} />
          </div>
        )}
      </Popover>
      <span
        className={`size-2 rounded-full ${connected ? "bg-ok" : "animate-pulse bg-danger"}`}
        title={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
      />
    </header>
  );
}
