import { FilePlus2 } from "lucide-react";
import { useState } from "react";
import { KITS } from "../../../core/library/kits.ts";
import { createDocument } from "../../services/net.ts";
import { Popover } from "../../ui/Popover.tsx";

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

/** Botón «Nuevo documento» de la barra superior (`data-jav-new-document`: lo pulsa la paleta de comandos). */
export function NewDocumentButton() {
  return (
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
  );
}
