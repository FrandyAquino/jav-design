import { ChevronRight, FilePlus, LoaderCircle } from "lucide-react";
import { memo, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { DOCUMENT_NAME_MAX, documentNameProblem } from "../../../core/model/documentName.ts";
import { createDocumentConfirmed, DocumentCreationError } from "../../services/createDocument.ts";
import { useEditor } from "../../state/store.ts";
import { ARC_OPTIONS, TEMPLATES, templateSize, type CreatedProject, type Template } from "./documentTemplates.ts";
import workspace from "../../ui/workspace/workspace.module.css";
import css from "./NewDocument.module.css";

interface Props {
  close: () => void;
  initialTemplate?: Template;
  initialName?: string;
  onCreated?: (project: CreatedProject) => void;
  onPendingChange?: (pending: boolean) => void;
}

interface OptionsProps {
  selected: Template;
  select: (value: Template) => void;
  arcKit: string;
  setArcKit: (value: string) => void;
  locked: boolean;
}

const TemplateOptions = memo(function TemplateOptions({ selected, select, arcKit, setArcKit, locked }: OptionsProps) {
  return <fieldset className={css.options} disabled={locked}>
    <legend>Empieza con</legend>
    {TEMPLATES.map(({ id, name, detail }) => <div key={id} className={css.option}>
      <label className={css.row} data-selected={selected === id}>
        <span className={css.thumbnail} data-template={id} aria-hidden />
        <span className={css.description}><span>{name}</span><span>{detail}</span></span>
        <input type="radio" name="template" value={id} checked={selected === id} onChange={() => select(id)} />
        {id === "arc" && selected !== id && <ChevronRight className={css.chevron} size={16} aria-hidden />}
      </label>
      {id === "arc" && selected === id && !locked && <select aria-label="Kit de Arc" value={arcKit}
        onChange={event => setArcKit(event.currentTarget.value)}>
        {ARC_OPTIONS.map(kit => <option key={kit.id} value={kit.id}>{kit.name}</option>)}
      </select>}
    </div>)}
  </fieldset>;
});

export default function NewDocumentForm({ close, initialName = "Proyecto Jav", initialTemplate = "starter", onCreated, onPendingChange }: Props) {
  const [name, setName] = useState(initialName);
  const [template, setTemplate] = useState<Template>(initialTemplate);
  const [arcKit, setArcKit] = useState("arc");
  const connected = useEditor(s => s.connected);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const issueId = useId();
  const problem = documentNameProblem(name);
  const message = error ?? problem ?? (!connected ? "Se perdió la conexión con Jav." : null);
  const kit = template === "arc" ? ARC_OPTIONS.find(option => option.id === arcKit)!.name
    : TEMPLATES.find(option => option.id === template)!.name;
  const size = templateSize(template, arcKit);
  const locked = pending || uncertain;
  const clearPending = useEffectEvent(() => onPendingChange?.(false));
  useEffect(() => () => {
    if (!request.current) return;
    request.current.abort();
    clearPending();
  }, []);

  async function submit() {
    if (request.current || locked || problem || !useEditor.getState().connected) return;
    const controller = new AbortController();
    request.current = controller;
    const startedAt = performance.now();
    setPending(true);
    setError(null);
    onPendingChange?.(true);
    let id: string;
    try {
      ({ id } = await createDocumentConfirmed(name.trim(), template === "arc" ? arcKit : template, controller.signal));
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "No se pudo crear el proyecto.");
      setUncertain(cause instanceof DocumentCreationError && cause.uncertain);
      request.current = null;
      setPending(false);
      onPendingChange?.(false);
      return;
    }
    if (controller.signal.aborted) return;
    // Bloquear también durante la salida animada. El éxito no se puede reenviar.
    request.current = null;
    onPendingChange?.(false);
    close();
    if (onCreated) onCreated({ id, name: name.trim(), template, kit, size, startedAt, confirmedAt: performance.now() });
    else window.dispatchEvent(new CustomEvent("jav:open-editor", { detail: { docId: id } }));
  }

  return <form className={`${css.form} ${workspace.theme}`} aria-busy={pending} onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className={css.fields}>
      <div className={css.heading}><h2>Nuevo documento</h2>
        <p>{pending ? "No cierres Jav Design mientras se crea" : "Se guarda en Mi espacio de diseño"}</p>
      </div>
      <div className={css.name}>
        <FilePlus size={16} aria-hidden />
        <input autoFocus aria-label="Nombre del documento" autoComplete="off" maxLength={DOCUMENT_NAME_MAX}
          value={name} readOnly={locked} aria-invalid={!!problem} aria-describedby={message ? issueId : undefined}
          onChange={event => { setName(event.currentTarget.value); setError(null); }}
          onKeyDown={event => {
            if (locked || event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const index = TEMPLATES.findIndex(item => item.id === template);
            const step = event.key === "ArrowDown" ? 1 : -1;
            setTemplate(TEMPLATES[(index + step + TEMPLATES.length) % TEMPLATES.length]!.id);
          }} />
        <span>{size}</span>
      </div>
      {pending && <div role="status" className={css.progress}>
        <div className={css.track}><i /></div>
        <span>{template === "blank" ? "Creando el lienzo…" : `Copiando ${kit}…`}</span><span>1 de 3</span>
      </div>}
      {message && <p id={issueId} role="alert" className={css.error}>{message}</p>}
      <TemplateOptions selected={template} select={setTemplate} arcKit={arcKit} setArcKit={setArcKit} locked={locked} />
    </div>
    <div className={css.footer}>
      {!pending && <span>↑ ↓ para elegir kit</span>}
      <button type="button" className={css.cancel} onClick={close} disabled={pending}>Cancelar<kbd aria-hidden /></button>
      <button type="submit" className={css.create} disabled={locked || !connected || !!problem}>
        {pending ? <><LoaderCircle size={14} className={css.spinner} aria-hidden />Creando…</> : <>Crear<kbd aria-hidden /></>}
      </button>
    </div>
  </form>;
}
