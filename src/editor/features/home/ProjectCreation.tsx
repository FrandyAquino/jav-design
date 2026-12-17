import { ArrowUpRight, Check, LoaderCircle, X } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useEditor } from "../../state/store.ts";
import type { CreatedProject } from "../documents/documentTemplates.ts";
import { DocumentPreview } from "./DocumentPreview.tsx";
import thumb from "../documents/NewDocument.module.css";
import css from "./ProjectCreation.module.css";

interface Creation extends CreatedProject {
  synchronizedAt?: number;
  ready?: boolean;
}

// El RPC confirma el archivo. El WS confirma qué documento está activo. Ninguno por sí solo autoriza abrir.
export function useCreatedProject(onError: (message: string) => void) {
  const [project, setProject] = useState<Creation | null>(null);
  const matches = useEditor(state => !!project && !!state.doc && state.docId === project.id && state.connected);
  const connected = useEditor(state => state.connected);
  const dismiss = useCallback(() => setProject(null), []);
  const prepared = useCallback((id: string) => {
    setProject(current => current?.id === id && !current.ready ? { ...current, ready: true } : current);
  }, []);

  useEffect(() => {
    if (!project) return;
    if (!connected || (project.synchronizedAt != null && !matches)) {
      dismiss();
      onError("Se creó el archivo. Revisa Proyectos para abrirlo cuando esté disponible.");
      return;
    }
    if (!matches) {
      const timer = setTimeout(() => {
        dismiss();
        onError("Se creó el proyecto, pero no se confirmó la apertura. Puedes buscarlo en Proyectos.");
      }, 10_000);
      return () => clearTimeout(timer);
    }
    if (project.synchronizedAt == null) {
      const synchronizedAt = performance.now();
      setProject(current => current === project ? { ...current, synchronizedAt } : current);
      return;
    }
    // Una vista parcial o no disponible nunca debe bloquear un archivo ya confirmado.
    if (!project.ready) {
      const timer = setTimeout(() => prepared(project.id), 4000);
      return () => clearTimeout(timer);
    }
  }, [connected, matches, project, onError, dismiss, prepared]);

  return { project, start: setProject, dismiss, prepared };
}

const elapsed = (ms: number) => ms < 100 ? "< 0,1 s" : (ms / 1000).toFixed(1).replace(".", ",") + " s";

export function CreationBoard({ project, updatedAt, prepared, onOpen }: {
  project: Creation; updatedAt?: string; prepared: (id: string) => void; onOpen: () => void;
}) {
  const { id, name, size, kit, template, startedAt, confirmedAt, synchronizedAt, ready } = project;
  const synced = synchronizedAt != null;
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ready && document.hasFocus()) panel.current?.focus({ preventScroll: true });
  }, [ready]);
  const pages = useEditor(state => state.docId === id ? state.doc?.pages.length : undefined);
  const steps = [
    [template === "blank" ? "Lienzo creado" : `${kit} copiado`, elapsed(confirmedAt - startedAt)],
    [synced ? "Documento sincronizado" : "Sincronizando documento", synced ? elapsed(synchronizedAt - confirmedAt) : "…"],
    ["Preparando vista previa", "…"],
  ];
  return <div ref={panel} tabIndex={-1} aria-label="Creando proyecto. Escape cancela la apertura automática." className={css.board} data-ready={!!ready} data-creation-board={id}>
    {synced && <div className={css.preview}>
      <DocumentPreview docId={id} updatedAt={updatedAt} onSettled={prepared} />
    </div>}
    {ready ? <>
      <div className={css.tag}><span>{name} — {size}</span><b>Nuevo</b></div>
      <button type="button" aria-label={`Abrir ${name}`} onClick={onOpen} />
      <div className={css.handles} aria-hidden><i /><i /><i /><i /></div>
    </> : <div className={css.steps} role="status">
      {steps.map(([label, time], index) => <div key={index} data-current={index === (synced ? 2 : 1)}>
        {index < (synced ? 2 : 1) ? <Check size={14} aria-hidden /> : index === (synced ? 2 : 1) ? <LoaderCircle size={14} className={thumb.spinner} aria-hidden /> : <span />}
        <span>{label}</span><small>{time}</small>
      </div>)}
      <div className={thumb.track}><i style={{ width: synced ? "67%" : "33%" }} /></div>
    </div>}
    <div className={css.caption}><strong>{name}</strong>
      {ready ? `Ahora · ${kit}` + (pages == null ? "" : ` · ${pages} ${pages === 1 ? "página" : "páginas"}`) : `Preparando · ${synced ? 2 : 1} de 3 · ${kit}`}
    </div>
  </div>;
}

export function CreatedToast({ project, onOpen, onStay }: {
  project: CreatedProject; onOpen: () => void; onStay: () => void;
}) {
  const [seconds, setSeconds] = useState(3);
  const button = useRef<HTMLButtonElement>(null);
  const open = useEffectEvent(onOpen);
  const stay = useEffectEvent(onStay);

  useEffect(() => {
    if (document.hidden || !document.hasFocus()) { stay(); return; }
    button.current?.focus({ preventScroll: true });
    const end = performance.now() + 3000;
    let stopped = false;
    const cancel = () => {
      stopped = true;
      stay();
    };
    const visibility = () => { if (document.hidden) cancel(); };
    const tick = () => {
      const left = end - performance.now();
      if (stopped) return;
      if (left <= 0) { if (document.hidden || !document.hasFocus()) cancel(); else open(); return; }
      setSeconds(Math.ceil(left / 1000));
      timer = setTimeout(tick, Math.min(1000, left));
    };
    let timer = setTimeout(tick, 1000);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", cancel);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", cancel);
    };
  }, [project.id]);

  return <div className={css.toast} data-project-created={project.id} role="group" aria-label="Proyecto creado">
    <div className={css.thumb} aria-hidden>
      <span className={thumb.thumbnail} data-template={project.template} />
      <Check size={12} />
    </div>
    <div className={css.body}>
      <div><strong role="status">Proyecto creado<span className="sr-only">. Se abrirá en tres segundos. Pulsa Escape para quedarte aquí.</span></strong><p title={project.name}>«{project.name}» {project.template === "blank" ? "en blanco" : "con " + project.kit}<span aria-hidden> · se abre en {seconds} s</span></p></div>
      <div className={css.actions}>
        <button ref={button} onClick={onOpen} type="button">Abrir ahora<ArrowUpRight size={12} aria-hidden /></button>
        <button onClick={onStay} type="button">Quedarme aquí</button>
      </div>
    </div>
    <button type="button" className={css.close} onClick={onStay} aria-label="Cerrar y quedarme aquí"><X size={14} aria-hidden /></button>
    <div className={css.timer} aria-hidden />
  </div>;
}
