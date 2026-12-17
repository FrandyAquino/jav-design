import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SITE_SCOPE, siteFrame } from "../../../core/export/site.ts";
import { confirmSiteRevision } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";

export function SiteExport() {
  const doc = useEditor(s => s.doc);
  const docId = useEditor(s => s.docId);
  const selection = useEditor(s => s.selection);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  const id = selection.length === 1 ? selection[0] : undefined;
  let eligible = false;
  try { if (doc && id) { siteFrame(doc, id); eligible = true; } } catch {}
  useEffect(() => {
    setMessage("");
    setBusy(false);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [docId, id]);

  const download = async () => {
    if (!eligible || !id || !docId || pending.current) return;
    const controller = new AbortController();
    const isCurrent = () => {
      const current = useEditor.getState();
      return !controller.signal.aborted && current.docId === docId && current.selection.length === 1 && current.selection[0] === id;
    };
    // Observa también salir y regresar a la misma selección entre dos renders.
    const unsubscribe = useEditor.subscribe(() => { if (!isCurrent()) controller.abort(); });
    pending.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const { revision, assertCurrent } = await confirmSiteRevision(docId);
      if (!isCurrent()) return;
      const params = new URLSearchParams({ format: "site", node: id, docId, revision });
      const response = await fetch(`/api/export?${params}`, { signal: controller.signal });
      if (!response.ok) {
        const error = await response.json() as { error?: string };
        throw new Error(error.error || "No se pudo preparar el sitio.");
      }
      const blob = await response.blob();
      if (!isCurrent()) return;
      assertCurrent();
      if (response.headers.get("X-Jav-Revision") !== revision) throw new Error("La revisión descargada no coincide con la del editor.");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "index.html";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setMessage("Sitio descargado. Guarda index.html en una carpeta y ábrelo para verlo sin Jav ni conexión.");
    } catch (err) {
      if (isCurrent()) setMessage(err instanceof Error ? err.message : "No se pudo preparar el sitio.");
    } finally {
      unsubscribe();
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  };

  // Pen · «Static Export»: botón de 32 px a todo el ancho y nota de 11 px.
  return <div className="flex shrink-0 flex-col gap-1.5 pt-1">
    <button type="button" disabled={!eligible || busy} onClick={() => void download()} className="jav-btn h-8 w-full">
      {!busy && <Download size={13} aria-hidden />}
      {busy ? "Preparando sitio…" : "Descargar sitio estático"}
    </button>
    <p className="text-[11px] leading-[13px] text-[var(--shell-faint)]">{eligible ? SITE_SCOPE : "Selecciona un frame raíz visible para descargar su sitio."}</p>
    {message && <p role="status" className="text-[11px] leading-snug text-[var(--shell-muted)]">{message}</p>}
  </div>;
}
