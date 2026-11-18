import { useEffect, useRef, useState } from "react";
import type { ShareAnalyticsView } from "../../../core/export/shareAnalytics.ts";
import { readShareAnalytics } from "../../state/share.ts";

export function ShareAnalyticsStats({ shareId, disabled }: { shareId: string; disabled: boolean }) {
  const [view, setView] = useState<ShareAnalyticsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(() => { generation.current++; return () => { generation.current++; }; }, [shareId]);
  const refresh = async () => {
    if (loading || disabled) return;
    const gen = generation.current;
    setLoading(true); setError(null);
    try { const data = await readShareAnalytics(shareId); if (gen === generation.current) setView(data); }
    catch (e) { if (gen === generation.current) setError(e instanceof Error ? e.message : "No se pudieron leer las estadísticas."); }
    finally { if (gen === generation.current) setLoading(false); }
  };
  return <section className="border-t border-line pt-2 text-[11px] text-muted-hi" aria-label="Estadísticas del enlace">
    <button type="button" onClick={() => void refresh()} disabled={disabled || loading} className="rounded px-1 py-1 text-accent hover:bg-field disabled:opacity-50">{loading ? "Cargando estadísticas…" : view ? "Actualizar estadísticas" : "Ver estadísticas"}</button>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {view && <><p>{view.views} {view.views === 1 ? "apertura consentida" : "aperturas consentidas"}. No son personas únicas.</p>
      {view.views === 0 && <p>Aún no hay aperturas con estadísticas.</p>}
      <table className="mt-1 w-full text-left"><caption className="text-left text-muted">Tiempo visible aproximado; puede faltar el último pulso al cerrar.</caption><thead><tr><th scope="col">Frame</th><th scope="col" className="text-right">Tiempo</th></tr></thead><tbody>{view.frames.map((frame, i) => <tr key={i}><td className="max-w-60 break-words py-1">{frame.name}</td><td className="whitespace-nowrap pl-2 text-right">{Math.floor(frame.milliseconds / 60_000)} min {Math.floor(frame.milliseconds % 60_000 / 1000)} s</td></tr>)}</tbody></table></>}
  </section>;
}
