import { useEffect, useRef, useState } from "react";
import { CodeLayerSchema, codeLayerExpected, codeLayerRoots, type CodeLayer } from "../../../core/model/codeLayer.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { runCode, saveCodeView, stopCode } from "../../services/codeClient.ts";
import { requestCode } from "../../services/net.ts";
import { useCodeSession } from "../../state/codeSession.ts";
import { useEditor } from "../../state/store.ts";
import { Section } from "../../ui/fields.tsx";
import { GENERATOR_EXAMPLE, REACT_EXAMPLE } from "./examples.ts";

const field = "w-full min-w-0 rounded-md bg-field p-2 text-xs text-fg focus-visible:outline-2 focus-visible:outline-accent";
const button = "rounded-md bg-field px-2.5 py-1.5 text-xs text-fg hover:bg-panel-hi disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent";
type Draft = { kind: CodeLayer["kind"]; source: string; props: string; expected: string };

export default function CodeLayerSection({ id }: { id: string }) {
  const doc = useEditor(s => s.doc), docId = useEditor(s => s.docId);
  const node = doc && codeLayerRoots(doc).find(n => n.id === id);
  return node ? <CodeEditor key={`${docId}:${id}`} node={node} docId={docId} /> : null;
}

function CodeEditor({ node, docId }: { node: JavNode; docId: string }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const state = useCodeSession.getState(), owner = state.session ?? state.pending;
      if (owner?.docId === docId && owner.id === node.id) void stopCode();
    };
  }, [docId, node.id]);
  const pending = useCodeSession(s => s.pending !== null);
  const busy = useCodeSession(s => s.busy);
  const active = useCodeSession(s => s.session?.docId === docId && s.session.id === node.id);
  const runtimeError = useCodeSession(s => s.error?.docId === docId && s.error.id === node.id ? s.error.message : null);
  const current: Draft = draft ?? { kind: node.code?.kind ?? "react", source: node.code?.source ?? REACT_EXAMPLE, props: JSON.stringify(node.code?.props ?? {}, null, 2), expected: codeLayerExpected(node) };
  const conflict = !!draft && draft.expected !== codeLayerExpected(node);
  const edit = (patch: Partial<Draft>) => { setError(null); setDraft({ ...current, ...patch }); };
  const example = (kind: CodeLayer["kind"]) => edit({ kind, source: kind === "react" ? REACT_EXAMPLE : GENERATOR_EXAMPLE, props: "{}" });
  const save = async (remove = false) => {
    if (saving || conflict) return;
    setSaving(true); setError(null);
    try {
      const code = remove ? null : CodeLayerSchema.parse({ kind: current.kind, source: current.source, props: JSON.parse(current.props) });
      await stopCode();
      await requestCode("configure", { docId, id: node.id, code, expected: current.expected });
      if (alive.current) setDraft(null);
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : "No se pudo guardar el código.");
    } finally { if (alive.current) setSaving(false); }
  };
  return <Section title="Código en el canvas">
    {!node.code && !draft ? <>
      <p className="text-xs leading-snug text-muted">Añade un componente React o un generador de capas. Solo se ejecuta al indicarlo.</p>
      <div className="flex gap-2"><button className={button} onClick={() => example("react")}>Componente React</button><button className={button} onClick={() => example("generator")}>Generador de nodos</button></div>
    </> : <>
      <label className="text-xs">Modo<select aria-label="Modo de código" disabled={saving} className={field} value={current.kind} onChange={e => edit({ kind: e.target.value as CodeLayer["kind"] })}><option value="react">React · TSX</option><option value="generator">Generador · nodos</option></select></label>
      <label className="text-xs">Código<textarea aria-label="Código del frame" disabled={saving} className={`${field} min-h-48 font-mono`} spellCheck={false} maxLength={65536} value={current.source} onChange={e => edit({ source: e.target.value })} /></label>
      <label className="text-xs">Propiedades JSON<textarea aria-label="Propiedades del código" disabled={saving} className={`${field} min-h-16 font-mono`} spellCheck={false} maxLength={65536} value={current.props} onChange={e => edit({ props: e.target.value })} /></label>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={!draft || saving || conflict} onClick={() => void save()}>Guardar código</button><button className={button} disabled={saving} onClick={() => { setDraft(null); setError(null); }}>Cancelar borrador</button><button className={button} disabled={saving} onClick={() => example(current.kind)}>Cargar ejemplo</button></div>
      {conflict && <p role="alert" className="text-xs text-danger">El código cambió. Tu borrador se conserva; cancela para cargar la revisión actual.</p>}
      <p className="text-[11px] leading-snug text-muted">Ejecutar y reemplazar o Guardar vista sustituyen los hijos en un paso deshacible. Previsualizar es temporal. Chrome aislado, sin red ni archivos; hasta 1920 px por lado.</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={!node.code || !!draft || pending || saving || active} onClick={() => void runCode(node.id, false)}>Ejecutar y reemplazar</button>
        {node.code?.kind === "react" && <button className={button} disabled={!!draft || pending || saving || active} onClick={() => void runCode(node.id, true)}>Previsualizar e interactuar</button>}
        {active && <button className={button} disabled={busy} onClick={() => void saveCodeView()}>Guardar vista</button>}
        {(active || pending) && <button className={button} onClick={() => void stopCode()}>Detener código</button>}
      </div>
      {pending && <p role="status" className="text-xs text-muted">Preparando ejecución aislada…</p>}
      {active && <p role="status" className="text-xs text-muted">Interactúa en el frame. Esc para salir. La vista en vivo no se guarda hasta pulsar Guardar vista. Sesión de hasta 2 minutos.</p>}
      {node.code?.kind === "react" && <p className="text-[11px] leading-snug text-muted">Las exportaciones usan la última imagen guardada. No incluyen el código ni su comportamiento.</p>}
      {node.code && <button className="text-left text-xs text-muted" disabled={saving || pending || conflict} onClick={() => void save(true)}>Quitar código y conservar resultado</button>}
    </>}
    {(error || runtimeError) && <p role="alert" className="break-words text-xs text-danger">{error || runtimeError}</p>}
  </Section>;
}
