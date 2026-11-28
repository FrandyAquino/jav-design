import { useEffect, useRef, useState } from "react";
import { KITS } from "../../../core/library/kits.ts";
import { createDocumentConfirmed, DocumentCreationError } from "../../services/createDocument.ts";
import { documentNameProblem } from "../../../core/model/documentName.ts";
import { useEditor } from "../../state/store.ts";

const TEMPLATES = [
  { id: "starter", name: "Jav Kit", detail: "Estilo Jav + dashboard de ejemplo" },
  { id: "shadcn", name: "shadcn/ui", detail: "Kit neutral de shadcn + login de ejemplo" },
  { id: "arc", name: "Arc", detail: "uiarc.dev: elige cuál de sus kits" },
  { id: "blank", name: "En blanco", detail: "Solo las variables Jav" },
];

/** Los kits de Arc caben en una sola opción con un selector: nueve radios harían crecer el diálogo hasta el scroll. */
const ARC_KITS = Object.values(KITS).filter((k) => k.id === "arc" || k.id.startsWith("arc-"));

export default function NewDocumentForm({ close, onCreated, onPendingChange }: { close: () => void; onCreated?: (id: string) => void; onPendingChange?: (pending: boolean) => void }) {
  const [name, setName] = useState("Proyecto Jav");
  const [template, setTemplate] = useState("starter");
  const [arcKit, setArcKit] = useState("arc");
  const connected = useEditor(s => s.connected);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const submit = async () => {
    if (submitting.current || uncertain || !connected || documentNameProblem(name)) return;
    submitting.current = true;
    setPending(true); setError(null); onPendingChange?.(true);
    try {
      const { id } = await createDocumentConfirmed(name.trim(), template === "arc" ? arcKit : template);
      if (!mounted.current) return;
      onPendingChange?.(false);
      close();
      if (onCreated) onCreated(id);
      else window.dispatchEvent(new CustomEvent("jav:open-editor", { detail: { docId: id } }));
    } catch (cause) {
      if (!mounted.current) return;
      setError(cause instanceof Error ? cause.message : "No se pudo crear el proyecto.");
      setUncertain(cause instanceof DocumentCreationError && cause.uncertain);
    } finally {
      submitting.current = false;
      if (mounted.current) { setPending(false); onPendingChange?.(false); }
    }
  };
  return (
    <form
      className="flex w-[280px] flex-col gap-2.5 p-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="text-[12px] font-semibold text-fg">Nuevo documento</p>
      <fieldset disabled={pending || uncertain} className="flex min-w-0 flex-col gap-2.5 disabled:opacity-60">
      <input
        autoFocus
        aria-label="Nombre del documento"
        className="h-8 rounded-md border border-line bg-field px-2.5 text-[12px] text-fg outline-none focus:border-accent"
        value={name}
        maxLength={120}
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
      </fieldset>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <button disabled={pending || uncertain || !connected || !!documentNameProblem(name)} className="h-8 rounded-md bg-accent text-[12px] font-medium text-white hover:bg-accent-hi disabled:cursor-not-allowed disabled:opacity-50">{pending ? "Creando…" : "Crear"}</button>
    </form>
  );
}
