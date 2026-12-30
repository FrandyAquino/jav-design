import { DialogClose } from "../../ui/DialogClose.tsx";
import { Disclosure } from "../../ui/Disclosure.tsx";
import { AuditFindings, type AuditFinding } from "./AuditFindings.tsx";
import { FileField } from "../../ui/FileField.tsx";
import { useEffect, useRef, useState } from "react";
import { locate } from "../../../core/model/tree.ts";
import type { ChatAttachment } from "../../../core/agents/chat.ts";
import type { JavStyle } from "../../../core/library/styles/types.ts";
import { importWeb, uploadAttachment } from "../../services/net.ts";
import { withRequestDeadline } from "../../services/requestDeadline.ts";
import { useEditor } from "../../state/store.ts";
import { CommentsPanel } from "../comments/CommentsPanel.tsx";
import { creativeRpc, startCreativeAgent } from "./client.ts";
import { creativeBrief, type CreativeTask } from "./brief.ts";
import { SketchInput } from "./SketchInput.tsx";

const field = "w-full min-w-0 rounded-md border border-line bg-field px-3 py-2 text-sm text-fg";
const button = "rounded-md bg-accent px-3 py-2 text-sm font-medium text-white disabled:opacity-40";
const tabs = [["comments", "Comentarios"], ["sketch", "Boceto"], ["audit", "Auditoría"], ["brand", "Marca"], ["content", "Contenido"], ["formats", "Formatos e idiomas"]] as const;
type Tab = typeof tabs[number][0];
interface AuditReport { findings: AuditFinding[]; limitations: string[]; truncated: boolean }
interface Copies { copies: { id: string; name: string; language?: string; format?: string }[]; warnings: string[] }

export function CreativePanel({ docId, pageId, close }: { docId: string; pageId: string; close: () => void }) {
  const [tab, setTab] = useState<Tab>("comments"), [brief, setBrief] = useState("");
  const [source, setSource] = useState<{ blob: Blob; name: string } | null>(null);
  const [preview, setPreview] = useState(""), [url, setUrl] = useState("");
  const [overwrite, setOverwrite] = useState(false), [languages, setLanguages] = useState("en, fr");
  const [formats, setFormats] = useState<string[]>(["post", "story", "banner"]);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const [audit, setAudit] = useState<AuditReport | null>(null);
  const [brand, setBrand] = useState<{ style: JavStyle | null } | null>(null);
  const [prepared, setPrepared] = useState<Copies | null>(null);
  const locked = useRef(false), alive = useRef(true), dialog = useRef<HTMLDivElement>(null);
  const cancelWeb = useRef<(() => void) | null>(null);
  const pending = useRef<AbortController | null>(null);
  const doc = useEditor(s => s.doc), selection = useEditor(s => s.selection), connected = useEditor(s => s.connected);
  const frame = doc && selection.length === 1 ? locate(doc, selection[0])?.node : null;
  const rootFrame = frame?.type === "frame" && doc?.pages.some(p => p.children.some(n => n.id === frame.id)) ? frame : null;
  useEffect(() => {
    dialog.current?.focus();
    const off = useEditor.subscribe(s => { if (s.docId !== docId || s.pageId !== pageId) close(); });
    return () => { alive.current = false; pending.current?.abort(); cancelWeb.current?.(); off(); };
  }, [docId, pageId, close]);
  useEffect(() => { if (!source) { setPreview(""); return; } const p = URL.createObjectURL(source.blob); setPreview(p); return () => URL.revokeObjectURL(p); }, [source]);
  // Un informe o copias preparadas pertenecen a esta selección, no a la siguiente.
  const selectionKey = selection.join("\0");
  useEffect(() => { setAudit(null); setPrepared(null); }, [selectionKey]);
  const check = () => { const s = useEditor.getState(); if (!alive.current || !s.connected || s.docId !== docId || s.pageId !== pageId) throw new Error("Cambió el destino. Vuelve a abrir Herramientas IA."); };
  const run = async (action: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setNotice("");
    try { check(); await action(); } catch (e) { if (alive.current) setNotice(e instanceof Error ? e.message : "No se pudo completar."); }
    finally { locked.current = false; if (alive.current) setBusy(false); }
  };
  const rpc = <T,>(method: string, params: Record<string, unknown>) => {
    const controller = new AbortController(); pending.current = controller;
    return creativeRpc<T>(method, { docId, ...params }, controller.signal);
  };
  const send = async (task: CreativeTask, attachments: ChatAttachment[] = [], data?: unknown, ids = selection) => {
    check();
    const prompt = creativeBrief(task, { docId, page: pageId, ids, brief, source: data, overwrite });
    await startCreativeAgent(docId, pageId, prompt, attachments, task === "audit");
    if (alive.current) close();
  };
  const image = async () => {
    if (!source) throw new Error("Dibuja o adjunta una imagen primero.");
    const controller = new AbortController(); pending.current = controller;
    const a = await withRequestDeadline(signal => uploadAttachment(source.blob, source.name, "upload", undefined, signal), controller.signal);
    check(); return a;
  };
  const takeFile = (file?: File) => { if (!file || locked.current) return; if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { setNotice("Usa PNG, JPG, WebP o GIF."); return; } setSource({ blob: file, name: file.name }); };
  return <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-3" onPointerDown={e => { if (e.target === e.currentTarget && !busy) close(); }}>
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="creative-title" className="flex max-h-[92vh] w-[min(760px,100%)] min-w-0 flex-col rounded-xl border border-line bg-panel text-fg shadow-2xl" onPaste={e => { e.stopPropagation(); const file = [...e.clipboardData.files].find(f => f.type.startsWith("image/")); if (file && (tab === "sketch" || tab === "brand")) { e.preventDefault(); takeFile(file); } }} onKeyDown={e => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!busy) close(); }
      if (e.key === "Tab" && dialog.current) { const all = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(el => el.offsetParent !== null); const i = all.indexOf(document.activeElement as HTMLElement); if (all.length && (e.shiftKey && i <= 0 || !e.shiftKey && i === all.length - 1 || i < 0)) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0]?.focus(); } }
    }}>
      <header className="flex items-center justify-between border-b border-line px-5 py-4"><div><h2 id="creative-title" className="text-base font-semibold">Herramientas IA</h2><p className="text-xs text-muted">Capas editables · encargos con Codex</p></div><DialogClose label="Cerrar herramientas IA" disabled={busy} onClose={close} /></header>
      <nav aria-label="Herramienta" className="flex shrink-0 gap-1 overflow-x-auto border-b border-line p-2">{tabs.map(([id, label]) => <button type="button" key={id} disabled={busy} aria-pressed={tab === id} onClick={() => { setTab(id); setNotice(""); }} className={`shrink-0 rounded-md px-3 py-2 text-xs ${tab === id ? "bg-field font-semibold" : "text-muted hover:bg-field"}`}>{label}</button>)}</nav>
      <div className="space-y-4 overflow-y-auto p-5">
        {tab === "comments" ? <CommentsPanel onAgentRequest={prompt => run(async () => { await startCreativeAgent(docId, pageId, prompt); if (alive.current) close(); })} /> : null}
        {tab === "sketch" || tab === "brand" ? <>
          {tab === "sketch" ? <SketchInput disabled={busy} onSource={(blob, name) => setSource({ blob, name })} /> : <p className="text-sm text-muted">Extrae paleta, tipografía y dirección visual desde un logo o una web. La guía se guarda con los estilos del documento.</p>}
          <FileField label={tab === "brand" ? "Logo de referencia" : "Captura de referencia"} accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onFile={takeFile}>Elegir imagen…</FileField>
          {source ? <div className="flex items-center gap-3 rounded-lg border border-line p-2"><img src={preview} alt="Referencia elegida" className="h-20 w-28 rounded object-contain bg-white" /><span className="min-w-0 flex-1 truncate text-xs">{source.name}</span><button type="button" disabled={busy} onClick={() => setSource(null)} className="text-xs underline">Quitar</button></div> : null}
        </> : null}
        {tab === "brand" ? <>
          <label className="block text-xs">O importar una URL<input aria-label="URL de marca" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://ejemplo.com" className={`${field} mt-1`} disabled={busy} /></label>
          <p className="text-xs text-muted">La URL se importa como un frame editable en esta página mediante la importación segura de Jav.</p>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={overwrite} onChange={e => setOverwrite(e.target.checked)} disabled={busy} />Reemplazar el estilo actual con la nueva guía</label>
          <button type="button" className="text-xs underline" disabled={busy || !connected} onClick={() => void run(async () => { const saved = await rpc<{ style: JavStyle | null }>("getBrandStyle", {}); check(); setBrand(saved); })}>Leer guía guardada</button>
          {brand ? brand.style ? <div className="space-y-2 rounded-lg border border-line p-3 text-xs"><h3 className="font-semibold">{brand.style.name}</h3><p>{brand.style.description}</p><div className="flex flex-wrap gap-2">{Object.entries(brand.style.palette[brand.style.defaultMode]).map(([name, color]) => <span key={name} className="inline-flex items-center gap-1"><span className="inline-block size-4 rounded border border-line" style={{ backgroundColor: color }} />{name}: {color}</span>)}</div><p>Tipografías: {brand.style.fonts.display} · {brand.style.fonts.body}</p>{brand.style.composition.map(rule => <p key={rule}>• {rule}</p>)}</div> : <p className="text-xs text-muted">Todavía no hay una guía de marca guardada.</p> : null}
        </> : null}
        {tab === "sketch" || tab === "brand" || tab === "content" ? <label className="block text-xs">{tab === "content" ? "Contenido que necesitas" : "Brief"}<textarea aria-label="Brief creativo" value={brief} onChange={e => setBrief(e.target.value)} maxLength={8000} rows={3} disabled={busy} placeholder={tab === "content" ? "Ej.: 4 perfiles ficticios con nombre, cargo y avatar ilustrado; mismo tono y empresa." : "Describe el resultado, público y estilo que buscas."} className={`${field} mt-1 resize-y`} /></label> : null}
        {tab === "content" ? <p className="text-xs text-muted">{selection.length === 1 ? "Se editará la capa seleccionada" : `Se editarán ${selection.length} capas seleccionadas`} y sus descendientes. Los datos serán sintéticos; los avatares, ilustraciones editables.</p> : null}
        {tab === "sketch" ? <button type="button" disabled={busy || !connected || !source} className={button} onClick={() => void run(async () => send("sketch", [await image()]))}>Convertir con Codex</button> : null}
        {tab === "brand" ? <button type="button" disabled={busy || !connected || (!source && !url.trim())} className={button} onClick={() => void run(async () => {
          if (url.trim()) { const job = importWeb({ url: url.trim(), device: "desktop" }, step => { if (alive.current) setNotice(`Importando web: ${step}`); }); cancelWeb.current = job.cancel; const result = await job.promise; cancelWeb.current = null; check(); await send("brand", [], { importedFrame: result.id, origin: result.origin, warnings: result.warnings }, [result.id]); }
          else await send("brand", [await image()]);
        })}>Crear guía con Codex</button> : null}
        {tab === "content" ? <button type="button" disabled={busy || !connected || !selection.length || !brief.trim()} className={button} onClick={() => void run(() => send("content"))}>Generar contenido con Codex</button> : null}
        {tab === "audit" ? <>
          <p className="text-sm text-muted">Revisa {selection.length ? "la selección" : "el documento"} sin cambiarlo. Para buscar tokens sin usar en todo el documento, deselecciona las capas antes de abrir las herramientas.</p>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !connected} className={button} onClick={() => void run(async () => { const result = await rpc<AuditReport>("auditDesign", selection.length ? { ids: selection } : {}); check(); setAudit(result); })}>Analizar diseño</button><button type="button" disabled={busy || !connected} className="rounded border border-line px-3 py-2 text-sm" onClick={() => void run(() => send("audit"))}>Pedir revisión al Crítico</button></div>
          {audit ? <div aria-label="Resultados de auditoría" className="space-y-3"><p className="text-sm font-medium">{audit.findings.length === 0 ? "Sin hallazgos" : `${audit.findings.length} ${audit.findings.length === 1 ? "hallazgo" : "hallazgos"}`}{audit.truncated ? " mostrados; selecciona un alcance menor para ver los restantes" : ""}</p><AuditFindings findings={audit.findings} onShow={close} />{audit.limitations.length > 0 && <Disclosure label="Qué no comprueba este análisis">{<div className="space-y-2">{audit.limitations.map(l => <p key={l} className="text-xs text-muted">{l}</p>)}</div>}</Disclosure>}</div> : null}
        </> : null}
        {tab === "formats" ? <>
          <p className="text-sm">{rootFrame ? `Origen: ${rootFrame.name ?? rootFrame.id}` : "Selecciona un frame raíz antes de abrir las herramientas."}</p>
          <div className="space-y-2 rounded-lg border border-line p-4"><h3 className="text-sm font-semibold">Adaptar a formatos</h3>{[["post", "Post · 1080 × 1080"], ["story", "Story · 1080 × 1920"], ["banner", "Banner · 1200 × 628"]].map(([id, name]) => <label key={id} className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={busy} checked={formats.includes(id)} onChange={e => setFormats(prev => e.target.checked ? [...prev, id] : prev.filter(v => v !== id))} />{name}</label>)}<button type="button" disabled={busy || !connected || !rootFrame || !formats.length} className={button} onClick={() => void run(async () => { const result = await rpc<Copies>("resizeDesign", { id: rootFrame!.id, formats }); check(); setNotice(`Creadas ${result.copies.length} copias. ${result.warnings.join(" ")}`); })}>Crear formatos editables</button></div>
          <div className="space-y-2 rounded-lg border border-line p-4"><h3 className="text-sm font-semibold">Localizar por idioma</h3><label className="block text-xs">Idiomas separados por coma<input aria-label="Idiomas" value={languages} disabled={busy || !!prepared} onChange={e => setLanguages(e.target.value)} className={`${field} mt-1`} /></label><p className="text-xs text-muted">Primero se crean copias; Codex traduce sus textos y comprueba posibles desbordamientos. El original se conserva.</p><button type="button" disabled={busy || !connected || !rootFrame} className={button} onClick={() => void run(async () => {
            const result = prepared ?? await rpc<Copies>("prepareLocalization", { id: rootFrame!.id, languages: languages.split(",").map(s => s.trim()).filter(Boolean) }); check(); setPrepared(result); await send("localize", [], result, result.copies.map(c => c.id));
          })}>{prepared ? "Reintentar traducción de copias" : "Crear y traducir copias"}</button><button type="button" disabled={busy || !connected || !rootFrame} className="ml-2 text-xs underline" onClick={() => void run(async () => { const result = await rpc("getTextFit", { id: rootFrame!.id }); check(); const fit = result as { warnings: { nodeId: string; message: string }[]; limitations: string[] }; setNotice([...fit.warnings.map(w => `${w.nodeId}: ${w.message}`), ...(fit.warnings.length ? [] : ["No se detectaron posibles desbordamientos en esta estimación."]), ...fit.limitations].join("\n")); })}>Comprobar texto (estimación)</button></div>
        </> : null}
        {busy ? <p role="status" className="text-xs text-muted">Preparando…</p> : null}
        {notice ? <p role="status" className="whitespace-pre-wrap break-words rounded-lg bg-field p-3 text-xs">{notice}</p> : null}
      </div>
    </div>
  </div>;
}
