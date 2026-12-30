import { FilePlus, LoaderCircle } from "lucide-react";
import { memo, useEffect, useEffectEvent, useId, useRef, useState, type FocusEvent } from "react";
import { DOCUMENT_NAME_MAX, documentNameProblem } from "../../../core/model/documentName.ts";
import { createDocumentConfirmed, DocumentCreationError } from "../../services/createDocument.ts";
import { useEditor } from "../../state/store.ts";
import { TEMPLATES, templateSize, type CreatedProject, type Template } from "./documentTemplates.ts";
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
  locked: boolean;
}

const TemplateOptions = memo(function TemplateOptions({ selected, select, locked }: OptionsProps) {
  return <fieldset className={css.options} disabled={locked}>
    <legend>Empieza con</legend>
    {TEMPLATES.map(({ id, name, detail }) => <div key={id} className={css.option}>
      <label className={css.row} data-selected={selected === id}>
        <span className={css.thumbnail} data-template={id} aria-hidden />
        <span className={css.description}><span>{name}</span><span>{detail}</span></span>
        <input type="radio" name="template" value={id} checked={selected === id} onChange={() => select(id)} />
      </label>
    </div>)}
  </fieldset>;
});

export default function NewDocumentForm({ close, initialName = "Proyecto Jav", initialTemplate = "starter", onCreated, onPendingChange }: Props) {
  const [name, setName] = useState(initialName);
  const [template, setTemplate] = useState<Template>(initialTemplate);
  const connected = useEditor(s => s.connected);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  // El nombre propuesto llega seleccionado: escribir lo sustituye. Solo la primera vez, para no estorbar al corregirlo.
  const selected = useRef(false);
  const selectOnce = (event: FocusEvent<HTMLInputElement>) => {
    if (selected.current) return;
    selected.current = true;
    event.currentTarget.select();
  };
  const issueId = useId();
  const problem = documentNameProblem(name);
  const message = error ?? problem ?? (!connected ? "Se perdió la conexión con Jav." : null);
  const kit = TEMPLATES.find(option => option.id === template)!.name;
  const size = templateSize(template);
  const hint = template === "blank" ? "Se guarda en Mi espacio de diseño" : "El kit queda en la página 1. Empiezas en la 2.";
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
    setPending(true);
    setError(null);
    onPendingChange?.(true);
    let id: string;
    try {
      ({ id } = await createDocumentConfirmed(name.trim(), template, controller.signal));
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
    if (onCreated) onCreated({ id, template });
    else window.dispatchEvent(new CustomEvent("jav:open-editor", { detail: { docId: id } }));
  }

  return <form className={`${css.form} ${workspace.theme}`} aria-busy={pending} onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className={css.fields}>
      <div className={css.heading}><h2>Nuevo documento</h2>
        <p role="status">{pending ? template === "blank" ? "Creando el lienzo…" : `Copiando ${kit}…` : hint}</p>
      </div>
      <div className={css.name}>
        <FilePlus size={16} aria-hidden />
        <input autoFocus onFocus={selectOnce} aria-label="Nombre del documento" autoComplete="off" maxLength={DOCUMENT_NAME_MAX}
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
        <span title={template === "blank" ? undefined : "Tamaño del ejemplo del kit"}>{size}</span>
      </div>
      {message && <p id={issueId} role="alert" className={css.error}>{message}</p>}
      <TemplateOptions selected={template} select={setTemplate} locked={locked} />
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
