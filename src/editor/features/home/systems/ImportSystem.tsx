import { Braces, Check, Component, Download, File, FileDown, FileText, FileUp, Folder, Hourglass, LayoutGrid, Link2, MousePointerClick, PanelLeft, PanelTop, Table2, TextCursorInput, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { HomeSystemReply, HomeSystemSource } from "../../../../core/library/homeSystem.ts";
import { DOCUMENT_NAME_MAX, documentNameProblem } from "../../../../core/model/documentName.ts";
import { isSafeText } from "../../../../core/model/safe.ts";
import { requestHomeSystem, UnconfirmedSystemRequest } from "../../../services/net.ts";
import { isFigFile, MAX_FIG_FILE_BYTES } from "../../../state/importFig.ts";
import { readJavFile } from "../../../state/importJav.ts";
import { useEditor } from "../../../state/store.ts";
import type { Imported, SystemImport } from "../HomeSystems.tsx";
import { quantity } from "./catalog.ts";
import { SystemModal } from "./SystemModal.tsx";
import modal from "./Modal.module.css";
import css from "./ImportSystem.module.css";

type Preview = Extract<HomeSystemReply,{kind:"preview"}>;
type Missing = Extract<HomeSystemReply,{kind:"missing"}>;
type Resolution = "arc" | "file" | "skip";
type Source = { file: File } | { docId: string; name: string } | { kitId: string; name: string };
const tabs = ["Archivo .jav","Librería de Figma","Otro proyecto"];
function FigmaMark() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden>
    <path d="M12 2v16.67A3.33 3.33 0 1 1 8.67 15.33H12M12 2H8.67a3.33 3.33 0 1 0 0 6.67h6.66a3.33 3.33 0 1 0 0-6.67H12M8.67 8.67a3.33 3.33 0 0 0 0 6.66" />
    <circle cx="15.33" cy="12" r="3.33" />
  </svg>;
}
const icons = [File,FigmaMark,Braces];
function GroupIcon({ name }: { name:string }) {
  const Icon = /pantalla/i.test(name) ? FileText : /bot[oó]n|acci[oó]n|button/i.test(name) ? MousePointerClick
    : /campo|formulario|input/i.test(name) ? TextCursorInput : /navegaci/i.test(name) ? PanelLeft
    : /datos|tabla/i.test(name) ? Table2 : /overlay|men[uú]/i.test(name) ? PanelTop : LayoutGrid;
  return <Icon size={14} />;
}
function fileSize(bytes:number) {
  if (bytes < 1024) return bytes + " B";
  const mb = bytes >= 1048576;
  return (bytes / (mb ? 1048576 : 1024)).toLocaleString("es",{maximumFractionDigits:1}) + (mb ? " MB" : " KB");
}
const failure = (err: unknown) => err instanceof Error ? err.message : "No se pudo importar el sistema.";

async function readJav(file: File) {
  const result = await readJavFile(file,true);
  if ("reason" in result) throw new Error("El archivo " + result.reason + ".");
  return result.text;
}
async function readSource(input: Source) {
  let source: HomeSystemSource;
  let warnings: string[] = [];
  let type = 2;
  if ("file" in input) {
    const { file } = input;
    type = await isFigFile(file) ? 1 : 0;
    if (type === 1) {
      if (file.size > MAX_FIG_FILE_BYTES) throw new Error("El archivo de Figma supera el tamaño permitido.");
      const { convertFigFile } = await import("../../../services/figClient.ts");
      const result = await convertFigFile(await file.arrayBuffer(), file.name);
      source = { json: result.json };
      warnings = result.warnings;
    } else source = { json: await readJav(file) };
  } else source = "kitId" in input ? { kitId: input.kitId } : { docId: input.docId };
  return { source, warnings, type };
}

export default function ImportSystem({ source, close, done, uncertain }: {
  source: SystemImport; close: () => void; done: (result: Imported) => void; uncertain: (text: string) => void;
}) {
  const documents = useEditor(s => s.documents);
  const connected = useEditor(s => s.connected);
  const [tab,setTab] = useState(0);
  const [preview,setPreview] = useState<Preview>();
  const [name,setName] = useState("");
  const [label,setLabel] = useState("");
  const [info,setInfo] = useState("");
  const [warnings,setWarnings] = useState<string[]>([]);
  const [selected,setSelected] = useState<string[]>([]);
  const [missing,setMissing] = useState<Missing>();
  const [resolution,setResolution] = useState<Resolution>("arc");
  const [error,setError] = useState("");
  const [pending,setPending] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const locked = useRef(false);
  const started = useRef(false);
  const selectedGroups = preview?.groups.filter(group => selected.includes(group.id)) ?? [];
  const count = selectedGroups.reduce((sum,g) => sum + g.count,0);
  const problem = preview && (documentNameProblem(name) ?? (!isSafeText(name) ? "El nombre contiene caracteres no permitidos." : ""));
  const busy = !!pending;
  const disabled = busy || !connected;
  const blocked = !preview || !count || !!problem || disabled;
  const affected = selectedGroups.findIndex(group => group.id === missing?.groupId);
  const waiting = missing ? selectedGroups.slice(affected+1) : [];
  const progressRows = selectedGroups.slice(0,affected+1);
  if (waiting.length) progressRows.push({id:"waiting", examples:[], name:waiting.map(g => g.name).join(" y "), count:waiting.reduce((n,g) => n+g.count,0)});

  function reset(next: number) {
    setTab(next); setPreview(undefined); setMissing(undefined); setError(""); setWarnings([]);
  }
  async function prepare(input: Source) {
    if (locked.current || !connected) return;
    locked.current = true;
    reset(tab);
    setPending("Leyendo componentes…");
    try {
      const data = await readSource(input);
      if (!mounted.current) return;
      setTab(data.type);
      const result = await requestHomeSystem({ action:"prepare", source:data.source });
      if (result.kind !== "preview" || !mounted.current) return;
      setLabel("file" in input ? input.file.name : input.name);
      setInfo("file" in input ? fileSize(input.file.size) + " · " + new Date(input.file.lastModified).toLocaleDateString("es") : "kitId" in input ? "Sistema integrado" : "Proyecto local");
      setWarnings(data.warnings);
      setName(result.name);
      setSelected(result.groups.filter(g => !g.disabled).map(g => g.id));
      setPreview(result);
    } catch (err) { setError(failure(err)); }
    finally { locked.current = false; setPending(""); }
  }
  function pick(files: File[]) {
    if (files.length !== 1) { setError("Elige un solo archivo por importación."); return; }
    if (!missing) void prepare({file:files[0]!});
    else if (resolution === "file") void confirm(files[0]);
  }
  const initialLoad = useEffectEvent(() => {
    if (!started.current) {
      started.current = true;
      if (source.files) pick(source.files);
      else if (source.kit) void prepare({ kitId:source.kit.id, name:source.kit.name });
    }
  });
  useEffect(() => {
    mounted.current = true;
    initialLoad();
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { if (preview) { field.current?.focus({preventScroll:true}); field.current?.select(); } }, [preview]);
  useEffect(() => {
    if (!connected) { setPreview(undefined); setMissing(undefined); setError("Se perdió la conexión. Vuelve a elegir el origen al reconectar."); }
  }, [connected]);

  async function confirm(dependency?: File) {
    if (!preview || blocked || locked.current) return;
    if (missing && resolution === "file" && !dependency) { file.current?.click(); return; }
    locked.current = true;
    setPending("Importando…");
    setError("");
    try {
      const dependencyJson = dependency && await readJav(dependency);
      const result = await requestHomeSystem({ action:"import", token:preview.token, name:name.trim(), groups:selected,
        resolution:missing ? resolution : undefined, dependencyJson });
      if (!mounted.current) return;
      if (result.kind === "imported") done(result);
      if (result.kind === "missing") {
        setMissing(result);
        setResolution(result.canUseArc ? "arc" : "file");
        if (dependency) setError("La librería elegida no resuelve todas las dependencias. Prueba otro archivo.");
      }
    } catch (err) {
      if (err instanceof UnconfirmedSystemRequest) uncertain(err.message);
      else setError(failure(err));
    } finally { locked.current = false; setPending(""); }
  }
  const title = missing ? "Importando «" + name + "»" : source.kit ? "Duplicar sistema" : "Importar sistema";
  return <SystemModal kind="import" close={close} busy={busy} drop={pick}>
    <form className={css.form} onSubmit={event => { event.preventDefault(); void confirm(); }}>
      <header className={modal.header}><FileDown size={16} /><div><h2 id="system-title">{title}</h2>
        <p>{missing ? "Se detuvo en " + selectedGroups[affected]?.name + " · aún no se guardó nada." : "Trae los componentes de otro archivo a Tus sistemas."}</p></div>
        <button type="button" className={modal.close} aria-label="Cerrar" disabled={busy} onClick={close}><X size={16} /></button>
      </header>
      <input hidden type="file" ref={file} aria-label={missing ? "Archivo de dependencias" : "Archivo del sistema"} accept={missing || tab === 0 ? ".jav" : ".fig"}
        onChange={event => { const files = [...(event.target.files ?? [])]; event.target.value = ""; if (files.length) pick(files); }} />
      <div className={css.body} key={missing ? "missing" : "prepare"}>
        {!missing && !source.kit && <div className={modal.tabs} role="group" aria-label="Origen del sistema">{tabs.map((text,i) => {
          const Icon = icons[i]!;
          return <button key={text} type="button" disabled={disabled} aria-pressed={tab === i} onClick={() => { if (i !== tab) reset(i); }}><Icon size={14} />{text}</button>;
        })}</div>}
        {!preview ? busy ? <p role="status">{pending}</p> : source.kit ? <button type="button" className={modal.button} disabled={disabled} onClick={() => void prepare({kitId:source.kit!.id,name:source.kit!.name})}>Reintentar</button>
          : tab === 2 ? <div className={css.projects}>{documents.map(doc => <button key={doc.id} data-system-project={doc.id} type="button" disabled={disabled} onClick={() => void prepare({docId:doc.id,name:doc.name})}><Folder size={16} />{doc.name}</button>)}
            {!documents.length && <p>No hay proyectos locales.</p>}</div>
          : <button type="button" className={css.drop} disabled={disabled} onClick={() => file.current?.click()}><FileUp size={28} />Elige o arrastra un archivo {tab ? ".fig" : ".jav"}<span>Podrás revisar los componentes antes de importar.</span></button>
          : <>
            <div className={css.file}><Component size={26} /><div><strong>{label}</strong><p>{info}</p><p>{quantity(count)} en {quantity(selected.length,"grupo")}</p></div>
              {!source.kit && !missing && <button type="button" className={modal.button} disabled={disabled} onClick={() => tab === 2 ? reset(tab) : file.current?.click()}>Cambiar</button>}
            </div>
            {!!warnings.length && <details><summary>{quantity(warnings.length,"aviso")} de Figma</summary>{warnings.slice(0,12).map((text,i) => <p key={i}>{text}</p>)}</details>}
            {!missing ? <>
              <section><div className={modal.heading}><strong>Componentes que se importan</strong><span>{quantity(count)} · {selected.length} de {quantity(preview.groups.length,"grupo")}</span></div>
                <div className={css.groups}>{preview.groups.map(group => <label key={group.id} title={group.examples.join(", ")}>
                  <input type="checkbox" disabled={disabled || group.disabled} checked={selected.includes(group.id)}
                    onChange={() => setSelected(ids => ids.includes(group.id) ? ids.filter(id => id !== group.id) : [...ids,group.id])} />
                  <GroupIcon name={group.name} /><strong>{group.name}</strong><span>{group.examples.join(", ")}</span><b>{group.count}</b>
                </label>)}</div>
              </section>
              <label className={css.name}>Nombre en Tus sistemas<input ref={field} value={name} disabled={disabled} maxLength={DOCUMENT_NAME_MAX} onChange={event => setName(event.target.value)} /></label>
            </> : <>
              <div><div className={modal.heading}><strong>Importación en pausa</strong><span>{missing.affected} de {quantity(count)} con dependencias pendientes</span></div>
                <progress className={css.progress} aria-label="Componentes sin dependencias pendientes" max={count} value={count-missing.affected} /></div>
              <div className={css.groups}>{progressRows.map((group,i) => <div key={group.id} data-problem={i === affected}>
                {i < affected ? <Check size={20} /> : i === affected ? <X size={20} /> : <Hourglass size={16} />}
                <strong>{group.name}</strong><span>{i === affected ? "Faltan componentes" : i > affected ? "en espera" : ""}</span><b>{group.count}</b>
              </div>)}</div>
              <fieldset className={css.options}><legend>{missing.missing.length === 1 ? "Falta un componente" : "Faltan " + quantity(missing.missing.length)} en el origen</legend>
                <p title={missing.missing.join(", ")}>{missing.missing.join(", ")}</p>
                {(["arc","file","skip"] as const).map(key =>
                  <label key={key}><input type="radio" name="resolution" value={key} checked={resolution === key} disabled={disabled || (key === "arc" && !missing.canUseArc) || (key === "skip" && count === missing.affected)} onChange={() => { setResolution(key); setError(""); }} />
                    <span>{key === "arc" ? "Incluirlos desde Arc" : key === "file" ? "Elegir la librería que los contiene" : "Importar sin " + quantity(missing.affected)}
                      <small>{key === "arc" ? missing.canUseArc ? "Se copiarán las dependencias de Arc en tu sistema." : "Arc no puede completar este sistema sin conflictos." : key === "file" ? "Elige un archivo .jav que incluya las dependencias." : (count-missing.affected === 1 ? "Entrará " : "Entrarán ") + (count-missing.affected) + " de " + quantity(count) + "."}</small>
                    </span></label>)}
              </fieldset>
            </>}
          </>}
      </div>
      {(error || problem) && <p role="alert">{error || problem}</p>}
      <footer className={modal.footer}><span>{missing ? "Sin cambios guardados" : "Lo editas después en Librerías"}</span>
        <button type="button" className={modal.button} disabled={busy} onClick={close}>Cancelar{missing && " importación"}<kbd>Esc</kbd></button>
        <button type="submit" className={modal.primary} disabled={blocked}>{missing ? <Link2 size={14} /> : <Download size={14} />}
          {pending || (missing ? resolution === "file" ? "Elegir archivo" : resolution === "skip" ? "Continuar" : "Incluir y continuar" : "Importar " + quantity(count))}<kbd>↵</kbd></button>
      </footer>
    </form>
  </SystemModal>;
}
