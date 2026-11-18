import { ShareAnalyticsStats } from "./ShareAnalyticsStats.tsx";
import { Check, Copy, Download, ExternalLink, Loader2, Unlink } from "lucide-react";
import { useEffect, useRef } from "react";
import { SHARE_REVOKE_NOTE, type ShareInfo } from "../../../core/export/share.ts";
import { askRevoke, cancelRevoke, confirmRevoke, copyShareLink, formatShareBytes, formatShareWhen, type ShareUi } from "../../state/share.ts";

const ACTION =
  "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium text-fg transition-colors duration-150 hover:bg-field focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 motion-reduce:transition-none";

/**
 * Un snapshot: título congelado, fecha, páginas y tamaño; el enlace local exacto (campo de solo lectura, se puede
 * seleccionar y copiar), «Abrir», «Descargar HTML» (archivo autocontenido) y «Revocar» con confirmación en la propia
 * fila (el foco va a «Cancelar» y vuelve a «Revocar» al cerrar).
 */
export function ShareRow({ info, state, disabled }: { info: ShareInfo; state: ShareUi; disabled: boolean }) {
  const confirming = state.confirm === info.id;
  const fresh = state.createdId === info.id;
  const cancel = useRef<HTMLButtonElement>(null);
  const revoke = useRef<HTMLButtonElement>(null);
  const link = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!confirming) return;
    cancel.current?.focus();
    const back = revoke.current;
    return () => {
      if (back?.isConnected) back.focus();
    };
  }, [confirming]);

  // Recién creado: el enlace queda enfocado y seleccionado (listo para ⌘C).
  useEffect(() => {
    if (!fresh) return;
    link.current?.focus();
    link.current?.select();
  }, [fresh]);

  const titleId = `share-${info.id.slice(0, 16)}-title`;
  const descId = `share-${info.id.slice(0, 16)}-confirm`;
  const pages = info.pages === 1 ? "1 página" : `${info.pages} páginas`;
  return (
    <li
      aria-labelledby={titleId}
      data-jav-share={info.id}
      className={`flex min-w-0 flex-col gap-2 rounded-lg border px-3 py-2 ${fresh ? "border-accent/60 bg-accent/5" : "border-line bg-field/40"}`}
    >
      <div className="min-w-0">
        <p id={titleId} className="truncate text-[12px] font-medium text-fg" data-tip={info.title}>
          {info.title}
        </p>
        <p className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted">
          <span>{formatShareWhen(info.createdAt)}</span>
          <span aria-hidden>·</span>
          <span>{pages}</span>
          <span aria-hidden>·</span>
          <span>{formatShareBytes(info.bytes)}</span>
        </p>
      </div>
      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-[10.5px] text-muted-hi">Enlace local (solo este equipo)</span>
        <input
          ref={link}
          readOnly
          value={info.url}
          onFocus={(e) => e.currentTarget.select()}
          className="h-7 w-full min-w-0 rounded-md border border-line bg-field px-2 font-mono text-[11px] text-fg outline-none focus:border-accent"
        />
      </label>
      <div className="flex flex-wrap items-center gap-0.5">
        <button type="button" disabled={disabled} onClick={() => void copyShareLink(info)} className={ACTION} aria-label={`Copiar el enlace de «${info.title}»`}>
          {state.copiedId === info.id ? <Check size={12} aria-hidden className="text-accent" /> : <Copy size={12} aria-hidden />}
          {state.copiedId === info.id ? "Copiado" : "Copiar"}
        </button>
        <a href={info.url} target="_blank" rel="noopener noreferrer" className={ACTION} aria-label={`Abrir «${info.title}» en una pestaña nueva`}>
          <ExternalLink size={12} aria-hidden />
          Abrir
        </a>
        <a href={info.downloadUrl} download={info.fileName} className={ACTION} aria-label={`Descargar «${info.title}» como HTML`} data-tip={info.fileName}>
          <Download size={12} aria-hidden />
          Descargar HTML
        </a>
        <span className="flex-1" />
        <button
          ref={revoke}
          type="button"
          disabled={disabled}
          onClick={() => askRevoke(info.id)}
          className={`${ACTION} text-danger hover:bg-danger/10`}
          aria-label={`Revocar el enlace de «${info.title}»`}
        >
          <Unlink size={12} aria-hidden />
          Revocar
        </button>
      </div>
      {info.analytics && <ShareAnalyticsStats shareId={info.id} disabled={disabled} />}
      {confirming && (
        <div role="group" aria-labelledby={titleId} aria-describedby={descId} className="flex flex-col gap-2 border-t border-line pt-2">
          <p id={descId} className="text-[11.5px] break-words text-muted-hi">
            {SHARE_REVOKE_NOTE}
          </p>
          <div className="flex justify-end gap-1.5">
            <button
              ref={cancel}
              type="button"
              disabled={state.pending !== null}
              onClick={cancelRevoke}
              className="h-7 rounded-md bg-field px-2.5 text-[12px] font-medium text-fg hover:bg-panel-hi disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              aria-disabled={state.pending !== null || undefined}
              onClick={() => {
                if (state.pending === null) void confirmRevoke();
              }}
              className={`flex h-7 items-center gap-1.5 rounded-md bg-danger/15 px-2.5 text-[12px] font-medium text-danger hover:bg-danger/25 ${state.pending !== null ? "cursor-not-allowed opacity-60" : ""}`}
            >
              {state.pending === "revoke" && <Loader2 size={12} aria-hidden className="animate-spin motion-reduce:animate-none" />}
              {state.pending === "revoke" ? "Revocando…" : "Revocar enlace"}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
