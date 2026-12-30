import { AlertTriangle, Loader2, Package, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { EXPORT_CAPABILITIES } from "../../../core/export/capabilities.ts";
import type { ReactPackagePreflight } from "../../../core/export/reactPackage.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { fetchDownload } from "../../services/fileDownload.ts";
import { closeReactPackage, getReactPackageUi, subscribeReactPackageUi } from "../../state/reactPackageUi.ts";
import { useEditor } from "../../state/store.ts";
import { EditorDialog } from "../../ui/EditorDialog.tsx";
import { downloadUrl, formatBytes, missingSummary, parsePreflight, preflightUrl, staleReason } from "./reactPackageModel.ts";

/** El elemento que abrió el diálogo (el menú) ya no existe: el foco vuelve al botón Exportar de la cabecera. */
const focusExportTrigger = () => document.querySelector<HTMLElement>("[data-jav-export-trigger]")?.focus();

type Phase = { kind: "loading" } | { kind: "ready"; pre: ReactPackagePreflight; doc: JavDocument | null } | { kind: "error"; message: string } | { kind: "downloading"; pre: ReactPackagePreflight; doc: JavDocument | null } | { kind: "done"; pre: ReactPackagePreflight; name: string; doc: JavDocument | null };

const section = "flex flex-col gap-1.5";
const heading = "text-[11px] font-semibold uppercase tracking-wide text-muted";

/** U1 · Exportar › Paquete React: revisión previa (archivos, dependencias, límites) y descarga ligada a la revisión. */
export function ReactPackageDialog() {
  const ui = useSyncExternalStore(subscribeReactPackageUi, getReactPackageUi);
  const target = ui.target;
  const liveDoc = useEditor((s) => s.doc);
  const liveDocId = useEditor((s) => s.docId);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const primary = useRef<HTMLButtonElement>(null);
  const abort = useRef<AbortController | null>(null);

  const review = useCallback(async () => {
    if (!target) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    const docAtStart = useEditor.getState().doc;
    setPhase({ kind: "loading" });
    try {
      const res = await fetch(preflightUrl(target), { cache: "no-store", signal: ctrl.signal });
      const body: unknown = await res.json().catch(() => null);
      const pre = parsePreflight(body);
      if (!pre) throw new Error(typeof (body as { error?: unknown })?.error === "string" ? (body as { error: string }).error : "No se pudo revisar el paquete.");
      if (!ctrl.signal.aborted) setPhase({ kind: "ready", pre, doc: docAtStart });
    } catch (err) {
      if (!ctrl.signal.aborted) setPhase({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }, [target]);

  useEffect(() => {
    if (ui.open) void review();
    return () => abort.current?.abort();
  }, [ui.open, review]);

  const pre = phase.kind === "ready" || phase.kind === "downloading" || phase.kind === "done" ? phase.pre : null;
  const stale = pre && phase.kind !== "done" ? staleReason(pre, { docId: liveDocId, changed: "doc" in phase && phase.doc !== liveDoc, hasNode: !!(liveDoc && target && locate(liveDoc, target.nodeId)) }) : null;

  const download = async () => {
    if (phase.kind !== "ready" || !target || stale) return;
    // Última comprobación con el estado vivo justo antes de pedir el archivo.
    const now = useEditor.getState();
    if (staleReason(phase.pre, { docId: now.docId, changed: now.doc !== phase.doc, hasNode: !!(now.doc && locate(now.doc, target.nodeId)) })) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase({ kind: "downloading", pre: phase.pre, doc: phase.doc });
    try {
      const { name } = await fetchDownload(downloadUrl(target, phase.pre.revision), { fallbackName: phase.pre.fileName, signal: ctrl.signal, errorMessage: "No se pudo descargar el paquete." });
      setPhase({ kind: "done", pre: phase.pre, name, doc: phase.doc });
    } catch (err) {
      if (!ctrl.signal.aborted) setPhase({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const busy = phase.kind === "loading" || phase.kind === "downloading";
  const canDownload = phase.kind === "ready" && !stale;
  const caps = EXPORT_CAPABILITIES["react-package"];

  return (
    <EditorDialog open={ui.open} title="Paquete React" width={520} maxHeight={720} aria-labelledby="rpkg-title" aria-describedby="rpkg-desc" data-jav-react-package="" aria-busy={busy || undefined}
      onDismiss={closeReactPackage} initialFocus={() => primary.current} returnFocus={focusExportTrigger}>
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <h2 id="rpkg-title" className="flex min-w-0 items-center gap-2 truncate text-[13px] font-semibold text-fg">
          <Package size={14} aria-hidden className="shrink-0 text-muted" />
          <span className="truncate">Paquete React · {target?.nodeName ?? ""}</span>
        </h2>
        <button type="button" aria-label="Cerrar" aria-keyshortcuts="Escape" onClick={closeReactPackage}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
          <X size={14} aria-hidden />
        </button>
      </header>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4 text-[12px] text-fg">
        <p id="rpkg-desc" className="break-words text-muted-hi">{caps.summary} A diferencia del .tsx suelto, no usa Code Connect ni imports de tu repositorio.</p>

        {phase.kind === "loading" && <p role="status" className="flex items-center gap-2 text-muted"><Loader2 size={12} aria-hidden className="animate-spin motion-reduce:animate-none" />Revisando el paquete…</p>}

        {phase.kind === "error" && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-line bg-field/60 px-3 py-2 text-danger">
            <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" />
            <span className="break-words">{phase.message}</span>
          </div>
        )}

        {pre && (
          <>
            {stale && (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-line bg-field/60 px-3 py-2 text-danger">
                <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" />
                <span className="break-words">{stale}</span>
              </div>
            )}
            <section aria-labelledby="rpkg-limits" className={section}>
              <h3 id="rpkg-limits" className={heading}>Lo que no se conserva</h3>
              {pre.limits.length ? (
                <ul className="flex flex-col gap-1">
                  {pre.limits.map((l) => <li key={l.feature} className="break-words"><span className="font-medium">{l.label}:</span> <span className="text-muted-hi">{l.note}</span></li>)}
                </ul>
              ) : <p className="text-muted-hi">Nada de lo que usa esta capa queda fuera, salvo el comportamiento: es un componente visual.</p>}
              {pre.limitsTruncated && <p className="text-muted">La revisión se cortó por tamaño: puede haber más.</p>}
            </section>
            <section aria-labelledby="rpkg-res" className={section}>
              <h3 id="rpkg-res" className={heading}>Fuentes y recursos</h3>
              <ul className="flex flex-col gap-1 break-words text-muted-hi">
                {pre.fonts.google.length > 0 && <li>Google, necesitan red al abrir: {pre.fonts.google.join(", ")}</li>}
                {pre.fonts.embedded.length > 0 && <li>Propias, incrustadas en el tema: {pre.fonts.embedded.join(", ")}</li>}
                {pre.fonts.missing.length > 0 && <li>No incluidas, cárgalas en tu proyecto: {pre.fonts.missing.join(", ")}</li>}
                <li>{pre.assets.included.length} {pre.assets.included.length === 1 ? "imagen local incluida" : "imágenes locales incluidas"}</li>
                {pre.assets.missing.length > 0 && <li className="text-danger">{missingSummary(pre.assets.missing, pre.assets.missingTruncated)}</li>}
              </ul>
            </section>
            <section aria-labelledby="rpkg-deps" className={section}>
              <h3 id="rpkg-deps" className={heading}>Dependencias (no se instalan)</h3>
              <p className="break-words font-mono text-[11px] text-muted-hi">{Object.entries(pre.dependencies).map(([k, v]) => `${k} ${v}`).join(" · ")}</p>
            </section>
            <details className="rounded-md border border-line px-3 py-2">
              <summary className="cursor-pointer text-[12px] font-medium">{pre.files.length} archivos · {formatBytes(pre.bytes)} sin comprimir</summary>
              <ul className="mt-2 flex flex-col gap-0.5 font-mono text-[11px] text-muted-hi">
                {pre.files.map((f) => <li key={f.path} className="flex justify-between gap-2"><span className="truncate">{f.path}</span><span className="shrink-0">{formatBytes(f.bytes)}</span></li>)}
              </ul>
            </details>
            {pre.warnings.length > 0 && (
              <section aria-labelledby="rpkg-warn" className={section}>
                <h3 id="rpkg-warn" className={heading}>Avisos</h3>
                <ul className="flex flex-col gap-1 break-words text-muted-hi">{pre.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </section>
            )}
          </>
        )}
        <p role="status" aria-live="polite" className="min-h-[16px] text-[11.5px] text-muted">
          {phase.kind === "downloading" ? "Preparando el ZIP…" : phase.kind === "done" ? `Descargado: ${phase.name}` : ""}
        </p>
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-line px-4 py-3">
        {(phase.kind === "error" || stale) && (
          <button type="button" onClick={() => void review()} className="h-8 rounded-md px-3 text-[12px] font-medium text-fg hover:bg-field">Revisar de nuevo</button>
        )}
        <button ref={primary} type="button" aria-disabled={!canDownload || undefined} onClick={() => void download()}
          className={`flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hi ${canDownload ? "" : "cursor-not-allowed opacity-50"}`}>
          {phase.kind === "downloading" && <Loader2 size={13} aria-hidden className="animate-spin motion-reduce:animate-none" />}
          {phase.kind === "done" ? "Descargado" : "Descargar ZIP"}
        </button>
      </footer>
    </EditorDialog>
  );
}
