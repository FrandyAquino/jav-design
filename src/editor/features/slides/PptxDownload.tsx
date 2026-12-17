import { Download } from "lucide-react";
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
  // Pen ha4WG · «Export Row»: «Descargar PPTX» y el interruptor «Notas» (incluir las notas del orador en el archivo).
  return <div className="flex shrink-0 flex-col gap-1.5 text-[12px]">
    <div className="flex h-8 min-w-0 items-center gap-2">
      <button type="button" className="jav-btn h-8 min-w-0 flex-1" disabled={disabled || busy} onClick={() => void download()}>
        <Download size={13} aria-hidden="true" />Descargar PPTX<span className="sr-only"> editable</span>
      </button>
      <label className="flex shrink-0 items-center gap-1.5 text-[11px] leading-[13px] text-[var(--shell-muted)]" data-tip="Incluir notas del orador en el PPTX">
        <span aria-hidden="true">Notas</span><span className="sr-only">Incluir notas del orador</span>
        <input type="checkbox" role="switch" className="jav-check-switch" checked={includeNotes} disabled={busy} onChange={(e) => setIncludeNotes(e.target.checked)} />
      </label>
    </div>
    {busy && <><progress aria-label="Exportando PPTX" className="w-full accent-[var(--shell-accent)]" /><button type="button" className="jav-btn self-start" onClick={() => controller.current?.abort()}>Cancelar descarga</button></>}
    {message && <p role="status" className="max-h-32 overflow-y-auto whitespace-pre-line text-[11px] leading-snug text-[var(--shell-muted)]">{message}</p>}
  </div>;
}
