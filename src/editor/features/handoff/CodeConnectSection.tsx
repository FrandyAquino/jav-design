import { useEffect, useRef, useState } from "react";
import { codeConnectOwner, codeConnectProblem, type CodeConnectDef } from "../../../core/model/codeConnect.ts";
import { locate } from "../../../core/model/tree.ts";
import { sendConfirmedOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { Section } from "../../ui/fields.tsx";

const control = "w-full min-w-0 rounded-md border border-line bg-field px-2 py-1.5 text-xs text-fg outline-none focus-visible:border-focus";
interface Draft { module: string; exported: string; props: string; slots: string; expected: string }

export default function CodeConnectSection({ id }: { id: string }) {
  const doc = useEditor(s => s.doc);
  const docId = useEditor(s => s.docId);
  if (!doc) return null;
  const node = locate(doc, id)?.node;
  const owner = codeConnectOwner(doc, node?.type === "instance" ? node.ref ?? "" : id);
  if (!owner) return null;
  if (owner.id !== id) return <Section title="Code Connect">
    <p className="text-xs text-muted">La conexión se configura en {owner.name ?? owner.id}.</p>
    <button className={control} onClick={() => useEditor.getState().setSelection([owner.id])}>Seleccionar componente</button>
  </Section>;
  return <ConnectionEditor key={`${docId}:${id}`} id={id} />;
}

function ConnectionEditor({ id }: { id: string }) {
  const doc = useEditor(s => s.doc)!;
  const docId = useEditor(s => s.docId);
  const connected = useEditor(s => s.connected);
  const saved = locate(doc, id)?.node.codeConnect;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const alive = useRef(true);
  const saving = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const edit = () => {
    setMessage("");
    setDraft({ module: saved?.module ?? "", exported: saved?.export ?? "default", props: JSON.stringify(saved?.props ?? {}, null, 2), slots: JSON.stringify(saved?.slots ?? {}, null, 2), expected: JSON.stringify(saved ?? null) });
  };
  const save = async (remove = false) => {
    if (!draft || saving.current) return;
    setMessage("");
    let value: CodeConnectDef | null = null;
    try {
      if (!remove) {
        if (draft.props.length + draft.slots.length > 20000) throw new Error("Los mapeos son demasiado largos.");
        value = { module: draft.module.trim(), export: draft.exported.trim(), props: JSON.parse(draft.props), slots: JSON.parse(draft.slots) };
        const problem = codeConnectProblem(value);
        if (problem) throw new Error(problem);
      }
      const latest = useEditor.getState();
      if (latest.docId !== docId || JSON.stringify(locate(latest.doc!, id)?.node.codeConnect ?? null) !== draft.expected) throw new Error("La conexión cambió mientras editabas. Cancela el borrador y vuelve a abrirlo.");
      saving.current = true;
      setPending(true);
      await sendConfirmedOps({ docId, page: latest.pageId, intent: remove ? "Quitar Code Connect" : "Configurar Code Connect", ops: [{ op: "update", id, expectedCodeConnect: draft.expected, props: { codeConnect: value } }] });
      if (alive.current) { setDraft(null); setMessage(remove ? "Conexión eliminada." : "Conexión guardada."); }
    } catch (error) {
      if (alive.current) setMessage(error instanceof SyntaxError ? "Los mapeos deben ser objetos JSON válidos." : error instanceof Error ? error.message : "No se pudo guardar la conexión.");
    } finally {
      saving.current = false;
      if (alive.current) setPending(false);
    }
  };

  return <Section title="Code Connect">
    <p className="text-xs text-muted">Usa tu componente de React en la exportación. Jav conserva el diseño del canvas y no ejecuta el código del repositorio.</p>
    {!draft ? <>
      {saved && <p className="break-all font-mono text-xs text-fg">{saved.module} · {saved.export}</p>}
      <button className={control} disabled={!connected} onClick={edit}>{saved ? "Editar conexión" : "Conectar componente"}</button>
    </> : <fieldset disabled={pending} className="flex min-w-0 flex-col gap-2 disabled:opacity-60">
      <label className="text-xs text-muted-hi">Módulo<input aria-label="Módulo del componente" className={control} maxLength={256} placeholder="@/components/button" value={draft.module} onChange={e => setDraft({ ...draft, module: e.target.value })} /></label>
      <label className="text-xs text-muted-hi">Export<input aria-label="Export del componente" className={control} maxLength={64} placeholder="Button o default" value={draft.exported} onChange={e => setDraft({ ...draft, exported: e.target.value })} /></label>
      <label className="text-xs text-muted-hi">Propiedades y ejes<textarea aria-label="Mapeo de propiedades Code Connect" className={`${control} min-h-20 font-mono`} maxLength={10000} spellCheck={false} value={draft.props} onChange={e => setDraft({ ...draft, props: e.target.value })} /></label>
      <p className="text-[11px] text-muted">Objeto JSON: id Jav → prop del repo. Ej.: {`{"label":"title"}`}. Sin mapeo, conserva el nombre.</p>
      <label className="text-xs text-muted-hi">Slots<textarea aria-label="Mapeo de slots Code Connect" className={`${control} min-h-16 font-mono`} maxLength={10000} spellCheck={false} value={draft.slots} onChange={e => setDraft({ ...draft, slots: e.target.value })} /></label>
      <p className="text-[11px] text-muted">Nombre del slot → prop React. Ej.: {`{"Acciones":"footer"}`}. Un slot sin mapeo usa children.</p>
      <div className="flex flex-wrap gap-3 text-xs">
        <button disabled={!connected} className="text-accent-soft disabled:opacity-50" onClick={() => void save()}>{pending ? "Guardando…" : "Guardar conexión"}</button>
        <button onClick={() => { setDraft(null); setMessage(""); }}>Cancelar conexión</button>
        {saved && <button disabled={!connected} className="text-danger disabled:opacity-50" onClick={() => void save(true)}>Quitar conexión</button>}
      </div>
    </fieldset>}
    {message && <p role="status" className="break-words text-xs text-muted-hi">{message}</p>}
  </Section>;
}
