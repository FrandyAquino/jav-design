import { useEffect, useMemo, useRef, useState } from "react";
import { pageOf } from "../../../core/model/pages.ts";
import { compareModes, COMPARE_LIMITS, defaultCompareModes, modeKey, planComparison, PROFILE_LABELS, type CompareCell, type CompareMode } from "../../../core/model/responsiveCompare.ts";
import { useEditor } from "../../state/store.ts";
import { EditorDialog } from "../../ui/EditorDialog.tsx";
import { Button } from "../../ui/arc/button/button.tsx";
import { captureCell, type CellResult } from "./compareCapture.ts";
import { runComparison, type CellState, type RunEnd } from "./compareRun.ts";

/** Alto máximo de la miniatura en la tarjeta (px CSS). */
const THUMB_MAX_HEIGHT = 320;

const END_TEXT: Record<RunEnd, string> = {
  done: "Comparación lista.",
  partial: "Comparación parcial: alguna vista falló.",
  cancelled: "Comparación cancelada.",
  stale: "El documento o la raíz cambiaron: los resultados ya no corresponden. Vuelve a comparar.",
  timeout: "Se agotó el tiempo total; las vistas restantes no se capturaron.",
};

/**
 * Hoja de comparación de solo lectura: tres anchos de perfil × hasta dos modos de la raíz elegida. Estado efímero:
 * ni ops, ni cambio de tema, selección o perfil de edición. Cerrar, cambiar de documento o de raíz cancela.
 */
export default function ResponsiveCompareDialog({ rootId, onClose, returnFocus }: { rootId: string; onClose: () => void; returnFocus?: () => void }) {
  const doc = useEditor((s) => s.doc)!;
  const docId = useEditor((s) => s.docId);
  const allModes = useMemo(() => compareModes(doc), [doc]);
  const [chosen, setChosen] = useState<string[]>(() => defaultCompareModes(doc).map(modeKey));
  const [cells, setCells] = useState<CompareCell[]>([]);
  const [states, setStates] = useState<Record<string, CellState<CellResult>>>({});
  const [end, setEnd] = useState<RunEnd | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useRef<{ abort: AbortController; doc: unknown } | null>(null);
  const urls = useRef<string[]>([]);
  const first = useRef<HTMLInputElement | HTMLButtonElement | null>(null);
  const running = Object.values(states).some((s) => s.status === "running" || s.status === "pending") && !end;
  const startDoc = run.current?.doc;
  const stale = !!startDoc && startDoc !== doc && !running;

  const release = () => { for (const url of urls.current) URL.revokeObjectURL(url); urls.current = []; };
  const cancel = () => run.current?.abort.abort(new DOMException("cancelado", "AbortError"));
  // Cerrar o desmontar (otro documento, otra raíz) cancela la cola y suelta las miniaturas.
  useEffect(() => () => { cancel(); release(); }, []);
  useEffect(() => { if (running && run.current && run.current.doc !== doc) cancel(); }, [doc, running]);
  useEffect(() => { cancel(); }, [docId, rootId]);

  const toggle = (key: string) => setChosen((list) => list.includes(key) ? list.filter((k) => k !== key) : list.length >= COMPARE_LIMITS.maxModes ? list : [...list, key]);

  const start = async () => {
    cancel();
    release();
    setError(null);
    setEnd(null);
    const startedDoc = useEditor.getState().doc;
    const source = startedDoc?.pages.flatMap((p) => p.children).find((n) => n.id === rootId);
    const page = startedDoc ? pageOf(startedDoc, rootId) : undefined;
    if (!startedDoc || !source || !page) { setError("La raíz ya no existe en el documento."); return; }
    let plan: CompareCell[];
    try {
      const modes = chosen.map((key) => allModes.find((m) => modeKey(m) === key)).filter((m): m is CompareMode => !!m);
      plan = planComparison(startedDoc, modes);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); return; }
    const abort = new AbortController();
    run.current = { abort, doc: startedDoc };
    setCells(plan);
    setStates(Object.fromEntries(plan.map((c) => [c.key, { status: "pending" } as const])));
    const result = await runComparison<CellResult>({
      cells: plan,
      signal: abort.signal,
      isStale: () => { const s = useEditor.getState(); return s.doc !== startedDoc || s.docId !== docId; },
      capture: (cell, signal) => captureCell(startedDoc, page.id, page.name, source, cell, signal),
      dispose: (result) => URL.revokeObjectURL(result.url),
      onCell: (key, state) => {
        if (state.status === "done") urls.current.push(state.result.url);
        setStates((prev) => ({ ...prev, [key]: state }));
      },
    });
    if (run.current?.abort === abort) setEnd(result);
  };

  const done = cells.filter((c) => states[c.key]?.status === "done").length;
  const columns = Math.max(1, cells.length / 3);
  return (
    <EditorDialog open title="Comparar anchos y temas" onDismiss={onClose} returnFocus={returnFocus} width={1040} initialFocus={() => first.current} data-jav-responsive-compare="">
      <div className="flex min-h-0 flex-col gap-3 p-5 text-sm text-fg">
        <header className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">Comparar anchos y temas</h2>
          <p className="text-xs text-muted-hi">Vistas de solo lectura de «{doc.pages.flatMap((p) => p.children).find((n) => n.id === rootId)?.name ?? rootId}» a 1440, 768 y 390 px. No cambia el documento, el tema del lienzo ni la selección.</p>
        </header>
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2" disabled={running}>
          <legend className="mb-1 text-xs text-muted-hi">Modos (hasta {COMPARE_LIMITS.maxModes})</legend>
          {allModes.length === 0 && <span className="text-xs text-muted">El documento no define modos de tema: se comparan los modos actuales.</span>}
          {allModes.map((mode, i) => {
            const key = modeKey(mode), on = chosen.includes(key);
            return <label key={key} className="flex items-center gap-1.5 text-xs">
              <input ref={i === 0 ? (el) => { first.current = el; } : undefined} type="checkbox" checked={on} disabled={!on && chosen.length >= COMPARE_LIMITS.maxModes} onChange={() => toggle(key)} />
              {mode.label}
            </label>;
          })}
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <Button ref={allModes.length ? undefined : (el: HTMLButtonElement | null) => { first.current = el; }} onClick={start} disabled={running}>{cells.length ? "Volver a comparar" : "Comparar"}</Button>
          {running && <Button variant="secondary" onClick={cancel}>Cancelar</Button>}
          <p role="status" aria-live="polite" className="text-xs text-muted-hi">
            {running ? `Capturando vista ${Math.min(done + 1, cells.length)} de ${cells.length}…` : stale ? END_TEXT.stale : end ? END_TEXT[end] : ""}
          </p>
        </div>
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        {cells.length > 0 && (
          <div className="grid min-h-0 gap-3 overflow-auto" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, maxHeight: "min(70dvh, 760px)" }}>
            {cells.map((cell) => <CompareCard key={cell.key} cell={cell} state={states[cell.key] ?? { status: "pending" }} stale={stale} />)}
          </div>
        )}
        <p className="text-[11px] text-muted">Desbordamiento y contraste se miden en el DOM del escenario de captura (WCAG AA sobre fondos sólidos). Imágenes, degradados, opacidad y fusión no se evalúan y se indican como tales. Las raíces fijas conservan su geometría: la zona sombreada queda fuera del viewport.</p>
      </div>
    </EditorDialog>
  );
}

function CompareCard({ cell, state, stale }: { cell: CompareCell; state: CellState<CellResult>; stale: boolean }) {
  const title = `${PROFILE_LABELS[cell.profile]} · ${cell.width} px${cell.mode ? ` · ${cell.mode.label}` : ""}`;
  return (
    <section aria-label={title} className={`flex min-w-0 flex-col gap-2 rounded-md border border-line p-2 ${stale ? "opacity-60" : ""}`}>
      <h3 className="text-xs font-semibold">{title}</h3>
      {state.status === "pending" && <p className="text-xs text-muted">En cola</p>}
      {state.status === "running" && <p className="text-xs text-muted">Capturando…</p>}
      {state.status === "cancelled" && <p className="text-xs text-muted">No capturada</p>}
      {state.status === "error" && <p role="alert" className="text-xs text-danger">No se pudo capturar: {state.message}</p>}
      {state.status === "done" && <CellBody cell={cell} result={state.result} title={title} />}
    </section>
  );
}

function CellBody({ cell, result, title }: { cell: CompareCell; result: CellResult; title: string }) {
  const viewportPct = result.viewportClip > 0 || result.width > cell.width ? Math.min(100, (cell.width / result.width) * 100) : 100;
  const outside = result.overflowFindings.filter((f) => f.kind !== "viewport");
  const viewport = result.overflowFindings.find((f) => f.kind === "viewport");
  const fails = result.contrast.filter((f) => f.kind === "fail");
  const unknown = result.contrast.filter((f) => f.kind === "unknown");
  return (
    <>
      {/* La caja interior tiene exactamente la proporción de la imagen (alto máximo 320 px): el sombreado del viewport
          se calcula sobre la imagen pintada, no sobre el hueco que deja una raíz alta. */}
      <div className="flex justify-center rounded bg-field">
        <div data-jav-compare-thumb="" className="relative max-w-full overflow-hidden"
          style={{ aspectRatio: `${result.width} / ${Math.max(1, result.height)}`, width: `min(100%, ${(THUMB_MAX_HEIGHT * result.width) / Math.max(1, result.height)}px)` }}>
          <img src={result.url} alt={`Vista previa ${title}`} className="block h-full w-full" draggable={false} />
          {viewportPct < 100 && (
            <div aria-hidden="true" data-jav-compare-viewport="" className="absolute inset-y-0 right-0 border-l-2 border-dashed border-danger bg-black/45" style={{ left: `${viewportPct}%` }} />
          )}
        </div>
      </div>
      <ul className="flex flex-col gap-1 text-[11px]">
        <li>{result.responsive ? "Responsive: resuelta con los breakpoints del documento." : "Fija: geometría diseñada, sin redimensionar."}</li>
        {viewport && viewport.kind === "viewport" && <li className="text-danger">Recorte del viewport: {viewport.px} px fuera ({viewport.source === "diseño" ? "geometría diseñada" : "medido"}).</li>}
        {outside.length === 0 ? <li>Sin desbordamiento horizontal medido.</li> : (
          <li className="text-danger">Desbordamiento medido ({outside.length > COMPARE_LIMITS.maxFindings ? `más de ${COMPARE_LIMITS.maxFindings}` : outside.length}):
            <ul className="ml-3 list-disc">{outside.slice(0, 5).map((f, i) => <li key={i}>{"name" in f ? f.name : ""}{f.kind === "outside" ? ` sale ${f.px} px de la raíz` : " no cabe en su caja"}</li>)}</ul>
          </li>
        )}
        {fails.length === 0 ? <li>Contraste AA: {result.contrastChecked} {result.contrastChecked === 1 ? "texto evaluado" : "textos evaluados"} sin fallos.</li> : (
          <li className="text-danger">Contraste insuficiente ({fails.length}):
            <ul className="ml-3 list-disc">{fails.slice(0, 5).map((f) => f.kind === "fail" && <li key={f.id}>{f.name}: {f.ratio.toLocaleString("es")}:1 (mín. {f.required.toLocaleString("es")}:1)</li>)}</ul>
          </li>
        )}
        {unknown.length > 0 && <li className="text-muted">No evaluable: {unknown.length} {unknown.length === 1 ? "texto" : "textos"} ({[...new Set(unknown.map((f) => (f.kind === "unknown" ? f.reason : "")))].join("; ")}).</li>}
        {result.unevaluatedOmitted > 0 && <li className="text-muted">Contraste no medido en {result.unevaluatedOmitted} {result.unevaluatedOmitted === 1 ? "superficie más" : "superficies más"} (tablas, gráficos o texto en trazado) que no caben en la lista.</li>}
        {result.contrastSkipped > 0 && <li className="text-muted">Contraste no evaluado en {result.contrastSkipped} textos más (tope de {COMPARE_LIMITS.maxContrastSamples}).</li>}
        {result.imagesOmitted > 0 && <li className="text-muted">{result.imagesOmitted} {result.imagesOmitted === 1 ? "imagen omitida" : "imágenes omitidas"} para no hacer peticiones nuevas.</li>}
        {result.pinnedTheme.length > 0 && <li className="text-muted">Con tema propio (no cambian): {result.pinnedTheme.join(", ")}.</li>}
        {result.heightCapped && <li className="text-muted">Miniatura recortada a {COMPARE_LIMITS.maxRasterHeight} px de alto de {result.rootHeight}.</li>}
        {result.measuredTruncated && <li className="text-muted">Medición parcial: solo las primeras {COMPARE_LIMITS.maxMeasured} capas.</li>}
        {result.warnings.map((w) => <li key={w} className="text-muted">{w}</li>)}
        <li className="text-muted tabular-nums">Captura en {result.ms} ms.</li>
      </ul>
    </>
  );
}
