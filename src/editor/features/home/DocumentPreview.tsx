import { memo, useEffect, useMemo, useRef, useState } from "react";
import interUrl from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import { loadHomePreview, type HomePreview, type PreviewInfo } from "./previewClient.ts";
import { useEditor } from "../../state/store.ts";
import styles from "./DocumentPreview.module.css";

export interface DocumentPreviewProps { docId?: string; kitId?: string; updatedAt?: string; featured?: boolean; cover?: boolean; className?: string; onSettled?: (docId: string) => void; onInfo?: (info: PreviewInfo) => void }
let font: Promise<string> | undefined;
function embeddedFont() {
  return font ??= fetch(interUrl, { signal: AbortSignal.timeout(5000) }).then(response => { if (!response.ok) throw new Error("Fuente no disponible"); return response.blob(); }).then(blob => new Promise<string>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob);
  })).then(data => `@font-face{font-family:Inter;src:url("${data}");font-style:normal;font-weight:100 900;font-display:swap}`).catch(() => "");
}

/** Read-only, network-isolated rendering of a real source frame; never enters the canvas/store. */
export const DocumentPreview = memo(function DocumentPreview({ docId, kitId, updatedAt = "", featured = false, cover = false, className = "", onSettled, onInfo }: DocumentPreviewProps) {
  const host = useRef<HTMLDivElement>(null);
  const connected = useEditor(state => state.connected);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [result, setResult] = useState<{ key: string; preview?: HomePreview; font?: string; error?: boolean } | null>(null);
  const key = `${docId ? "doc:" + docId : "kit:" + kitId}:${updatedAt}`;
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const resize = new ResizeObserver(entries => {
      const box = entries[0]?.contentRect;
      if (box) setSize(previous => previous.width === box.width && previous.height === box.height ? previous : { width: box.width, height: box.height });
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let request: AbortController | null = null;
    const observer = new IntersectionObserver(entries => {
      const visible = entries.some(entry => entry.isIntersecting);
      if (!visible || !connected) {
        request?.abort(); request = null;
        setResult(null); setLoadedKey(null);
        return;
      }
      if (request) return;
      const abort = new AbortController(); request = abort;
      void Promise.all([loadHomePreview(docId ? { docId } : { kitId: kitId ?? "" }, key, abort.signal), embeddedFont()]).then(([preview, css]) => {
        if (!abort.signal.aborted) setResult({ key, preview, font: css });
      }).catch(() => { if (!abort.signal.aborted) setResult({ key, error: true }); });
    }, { rootMargin: "120px" });
    observer.observe(element);
    return () => { observer.disconnect(); request?.abort(); };
  }, [docId, kitId, key, connected]);
  const current = result?.key === key ? result : null;
  const preview = current?.preview;
  useEffect(() => {
    if (!preview || !onInfo) return;
    const { pages, activePage, pageCount, layers, componentCount } = preview;
    onInfo({ pages, activePage, pageCount, layers, componentCount });
  }, [preview, onInfo]);
  const status = current?.error || !connected && !preview ? "error" : preview?.empty ? "empty" : preview?.html ? "ready" : preview ? "limited" : "loading";
  useEffect(() => {
    if (!docId || status === "loading" || (status === "ready" && loadedKey !== key)) return;
    onSettled?.(docId);
  }, [docId, status, loadedKey, key, onSettled]);
  // Las tarjetas casi cuadradas recortan el extremo derecho de un lienzo apaisado. Una
  // barra o un componente muy bajo conserva su proporción en lugar de ampliarse en exceso.
  const fitWidth = preview ? size.width / preview.width : 1;
  const scale = cover && preview && preview.width <= preview.height * 2
    ? Math.max(fitWidth, size.height / preview.height) : fitWidth;
  const source = useMemo(() => preview?.html?.replace("<style>/*JAV_PREVIEW_FONT*/", `<style>${current?.font ?? ""}`), [preview?.html, current?.font]);
  return <div ref={host} className={`${styles.root} ${featured ? styles.featured : ""} ${className}`} data-home-preview={docId ?? kitId} data-preview-status={status} aria-hidden="true">
    {source && size.width > 0 ? <>
      <iframe key={key} title={`Vista previa de ${preview!.frameName || preview!.name}`} sandbox="" referrerPolicy="no-referrer" tabIndex={-1} inert aria-hidden="true" srcDoc={source} onLoad={() => setLoadedKey(key)} data-preview-loaded={loadedKey === key ? "true" : "false"}
        className={styles.frame} style={{ width: Math.max(1, size.width / scale), height: Math.max(1, size.height / scale), transform: `scale(${scale})` }} />
      {preview!.limited && <span className={styles.note}>Vista parcial</span>}
    </> : <div className={`${styles.fallback} ${status === "loading" ? styles.loading : ""}`}>
      <span className={styles.artboard} />
      <span>{status === "loading" ? "Preparando vista…" : status === "empty" ? "Lienzo vacío" : "Vista previa no disponible"}</span>
    </div>}
  </div>;
});
export default DocumentPreview;
