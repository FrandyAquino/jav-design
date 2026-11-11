import { useEffect, useRef, useState } from "react";
import { useEditor } from "../../state/store.ts";

/** Ya dentro de SlidesPanelBody diferido. El archivo solo existe después de finalizar y validar la captura. */
export function PptxDownload({ pageId, disabled }: { pageId: string; disabled: boolean }) {
  const docId = useEditor((s) => s.docId);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), [docId, pageId]);
  const download = async () => {
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true); setMessage("Midiendo diapositivas y preparando PowerPoint…");
    try {
      const response = await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "editor" }, signal: abort.signal, body: JSON.stringify({ method: "exportPresentation", params: { docId, page: pageId, format: "pptx", includeNotes } }) });
      const out = await response.json() as { ok: boolean; error?: string; result?: { pptx: string; warnings: string[] } };
      if (!out.ok || !out.result) throw new Error(out.error ?? "No se pudo exportar PPTX");
      if (abort.signal.aborted || useEditor.getState().docId !== docId || useEditor.getState().pageId !== pageId) return;
      const bytes = Uint8Array.from(atob(out.result.pptx), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }));
      const a = document.createElement("a"); a.href = url; a.download = "presentacion.pptx"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(out.result.warnings.join("\n") || "PPTX descargado");
    } catch (error) { setMessage(abort.signal.aborted ? "Exportación cancelada" : error instanceof Error ? error.message : "No se pudo exportar PPTX"); }
    finally { if (controller.current === abort) { controller.current = null; setBusy(false); } }
  };
  return <div className="shrink-0 border-b border-line p-2 text-[12px]">
    <label className="flex gap-2"><input type="checkbox" checked={includeNotes} disabled={busy} onChange={(e) => setIncludeNotes(e.target.checked)} />Incluir notas del orador</label>
    <button className="mt-2 w-full rounded bg-field p-1.5 disabled:opacity-50" disabled={disabled || busy} onClick={() => void download()}>Descargar PPTX editable</button>
    {busy && <><progress aria-label="Exportando PPTX" className="mt-2 w-full" /><button className="mt-1 p-1" onClick={() => controller.current?.abort()}>Cancelar descarga</button></>}
    <p role="status" className="max-h-32 overflow-y-auto whitespace-pre-line pt-1 text-muted">{message}</p>
  </div>;
}
