import { useEffect, useMemo, useRef, useState } from "react";
import { exportTokens, parseTokens, planTokenImport, TOKEN_TEXT_LIMIT, tokenSourceFingerprint, type TokenFormat, type TokenPlan } from "../../../core/handoff/tokenSync.ts";
import { sendConfirmedOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";

export type TokenApplyRequest = Parameters<typeof sendConfirmedOps>[0];
interface Preview { plan: TokenPlan; request: TokenApplyRequest; before: NonNullable<ReturnType<typeof useEditor.getState>["doc"]>["variables"] }
const FORMATS: { value: TokenFormat; label: string; file: string }[] = [
  { value: "css", label: "globals.css", file: "globals.css" },
  { value: "style-dictionary", label: "Style Dictionary", file: "tokens.json" },
  { value: "w3c", label: "Tokens W3C / DTCG", file: "tokens.tokens.json" },
];

/** El host puede sustituir el transporte; la aplicación siempre espera el commit confirmado del servidor. */
export default function TokenSyncPanel({ onApply = sendConfirmedOps }: { onApply?: (request: TokenApplyRequest) => Promise<void> }) {
  const doc = useEditor(s => s.doc);
  const docId = useEditor(s => s.docId);
  const connected = useEditor(s => s.connected);
  const [format, setFormat] = useState<TokenFormat>("css");
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [replace, setReplace] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const generation = useRef(0);
  const busy = useRef(false);
  const fingerprint = useMemo(() => doc ? tokenSourceFingerprint(doc) : "", [doc?.variables, doc?.themes]);
  const stale = !!preview && (preview.request.docId !== docId || preview.plan.expected !== fingerprint);
  const conflicts = !!preview && (preview.plan.changed.length > 0 || preview.plan.changedThemes.length > 0);

  useEffect(() => {
    generation.current++;
    setText(""); setPreview(null); setReplace(false); setMessage(""); setError("");
    return () => { generation.current++; };
  }, [docId]);

  const edit = (value: string) => {
    generation.current++;
    setText(value); setPreview(null); setReplace(false); setMessage(""); setError("");
  };
  const readFile = async (file: File) => {
    const seq = ++generation.current;
    try {
      if (file.size > TOKEN_TEXT_LIMIT) throw new Error("El archivo supera el límite de 1 MiB");
      const value = await file.text();
      if (seq !== generation.current) return;
      edit(value);
    } catch (e) { if (seq === generation.current) setError(e instanceof Error ? e.message : "No se pudo leer el archivo"); }
  };
  const inspect = () => {
    const current = useEditor.getState();
    if (!current.doc) return;
    try {
      const plan = planTokenImport(current.doc, parseTokens(text, format));
      setPreview({ plan, before: current.doc.variables, request: { docId: current.docId, page: current.pageId, ops: [], intent: "Sincronizar tokens", ...plan.patch,
        expectedVariables: JSON.stringify(current.doc.variables), expectedThemes: JSON.stringify(current.doc.themes ?? {}),
      } });
      setReplace(false); setError(""); setMessage("");
    } catch (e) { setPreview(null); setError(e instanceof Error ? e.message : "No se pudieron interpretar los tokens"); }
  };
  const apply = async () => {
    if (!preview || busy.current || !connected || (conflicts && !replace)) return;
    const current = useEditor.getState();
    if (!current.doc || current.docId !== preview.request.docId || tokenSourceFingerprint(current.doc) !== preview.plan.expected) { setError("Las variables cambiaron. Revisa de nuevo antes de aplicar."); return; }
    const seq = generation.current;
    busy.current = true; setPending(true); setError("");
    try {
      await onApply(preview.request);
      if (seq === generation.current) { setMessage("Tokens sincronizados. Puedes deshacer el lote."); setPreview(null); }
    } catch (e) { if (seq === generation.current) setError(e instanceof Error ? e.message : "No se pudieron guardar los tokens"); }
    finally { busy.current = false; setPending(false); }
  };
  const download = () => {
    if (!doc) return;
    try {
      const data = exportTokens(doc, format);
      const url = URL.createObjectURL(new Blob([data], { type: format === "css" ? "text/css" : "application/json" }));
      const a = document.createElement("a"); a.href = url; a.download = FORMATS.find(f => f.value === format)!.file;
      a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudieron exportar los tokens"); }
  };
  if (!doc) return null;
  const btn = "rounded-md border border-line bg-field px-2 py-1.5 text-xs text-fg disabled:opacity-40";
  return <section aria-label="Sincronización de tokens" data-jav-token-sync="" className="flex min-w-0 flex-col gap-3 border-t border-line p-3 text-xs text-fg">
    <h3 className="font-semibold">Tokens del repositorio</h3>
    <p className="text-muted">Importa y exporta archivos. Revisa los cambios antes de aplicar; las variables ausentes se conservan.</p>
    <label className="flex flex-col gap-1">Formato
      <select aria-label="Formato de tokens" disabled={pending} value={format} onChange={e => { setFormat(e.target.value as TokenFormat); edit(text); }} className="rounded border border-line bg-field p-2">
        {FORMATS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
      </select>
    </label>
    <div className="flex flex-wrap gap-2">
      <label className={btn}>Importar archivo<input aria-label="Importar archivo de tokens" type="file" accept=".css,.json" disabled={pending} className="mt-1 block max-w-full text-[11px]" onChange={e => { const file = e.target.files?.[0]; if (file) void readFile(file); e.target.value = ""; }} /></label>
      <button type="button" className={btn} onClick={download}>Exportar tokens</button>
    </div>
    <textarea aria-label="Contenido de tokens" spellCheck={false} disabled={pending} value={text} maxLength={TOKEN_TEXT_LIMIT} onChange={e => edit(e.target.value)} rows={6} className="min-w-0 resize-y rounded-md border border-line bg-field p-2 font-mono text-[11px]" placeholder="Pega aquí CSS o JSON…" />
    <button type="button" disabled={pending || !text.trim()} onClick={inspect} className={btn}>Revisar cambios</button>
    {preview && <div className="flex min-w-0 flex-col gap-2 rounded border border-line p-2">
      <p>{preview.plan.added.length} nuevas · {preview.plan.changed.length} a reemplazar · {preview.plan.unchanged.length} sin cambios · {preview.plan.changedThemes.length} ejes modificados</p>
      <ul className="max-h-48 space-y-2 overflow-auto break-all font-mono text-[11px]">
        {[...preview.plan.added, ...preview.plan.changed].map(name => <li key={name}><strong>{name}</strong><div className="text-muted">Antes: {JSON.stringify(preview.before[name]) ?? "No existe"}</div><div>Después: {JSON.stringify(preview.plan.patch.variables[name])}</div></li>)}
        {preview.plan.changedThemes.map(name => <li key={`axis-${name}`}>Eje {name}: {JSON.stringify(preview.plan.patch.themes[name])}</li>)}
      </ul>
      {preview.plan.warnings.map(w => <p key={w} className="text-muted">{w}</p>)}
      {conflicts && <label className="flex items-start gap-2"><input type="checkbox" checked={replace} disabled={pending} onChange={e => setReplace(e.target.checked)} />Reemplazar las variables y los ejes indicados</label>}
      {stale && <p role="status" className="text-danger">Las variables cambiaron. Pulsa Revisar cambios de nuevo.</p>}
      <button type="button" className={btn} disabled={pending || stale || !connected || (conflicts && !replace) || !(preview.plan.added.length + preview.plan.changed.length + preview.plan.changedThemes.length)} onClick={() => void apply()}>{pending ? "Aplicando…" : "Aplicar tokens"}</button>
    </div>}
    {error && <p role="alert" className="break-words text-danger">{error}</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
