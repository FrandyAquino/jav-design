import { panelField } from "../../ui/panelControls.ts";
import { useEffect, useMemo, useState } from "react";
import { compareLines, compareVersions, type ComparedLine, type VersionSnapshot } from "../../../core/model/versionCompare.ts";
import type { VersionInfo } from "../../../core/model/history.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { iconRefsIn } from "../../../core/render/iconRefs.ts";
import { preloadIconGlyphs, type IconResolver } from "../../../core/render/iconSets.ts";
import { readHistorySnapshot } from "../../state/history.ts";
import { useEditor } from "../../state/store.ts";
import { versionCode, versionPreview } from "./versionPreview.ts";

interface Pair { before: VersionSnapshot; after: VersionSnapshot; icons: IconResolver }
interface LoadedPair extends Pair { docId: string; beforeId: string; afterId: string; liveDoc: JavDocument | null }
const KIND = { added: "Añadida", removed: "Eliminada", changed: "Modificada" } as const;
const FIELD: Record<string, string> = { position: "posición/orden", name: "nombre", variables: "variables", themes: "temas", fonts: "fuentes" };
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const fieldText = (value: string) => FIELD[value] ?? value;

export default function VersionCompare({ versions }: { versions: VersionInfo[] }) {
  const docId = useEditor(s => s.docId);
  const liveDoc = useEditor(s => s.doc);
  const currentPage = useEditor(s => s.pageId);
  const [beforeId, setBeforeId] = useState(versions[0]?.id ?? "");
  const [afterId, setAfterId] = useState("");
  const [pageId, setPageId] = useState(currentPage);
  const [loadedPair, setPair] = useState<LoadedPair | null>(null);
  const pair = loadedPair?.docId === docId && loadedPair.beforeId === beforeId && loadedPair.afterId === afterId && loadedPair.liveDoc === liveDoc ? loadedPair : null;
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"visual" | "code">("visual");
  const [zoom, setZoom] = useState(0.5);
  const [attempt, setAttempt] = useState(0);
  const ids = versions.map(v => v.id).join("\n");

  useEffect(() => {
    let active = true;
    setPair(null); setError("");
    if (!beforeId || !versions.some(v => v.id === beforeId) || (afterId && !versions.some(v => v.id === afterId))) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void (async () => {
      try {
        const before = await readHistorySnapshot(docId, beforeId);
        if (!active) return;
        const after = await readHistorySnapshot(docId, afterId || undefined);
        if (!active) return;
        const icons = await preloadIconGlyphs([before, after].flatMap(s => iconRefsIn(s.doc, s.doc.pages.flatMap(p => p.children))));
        if (active) { setPair({ before, after, icons, docId, beforeId, afterId, liveDoc }); setLoading(false); }
      } catch (err) {
        if (active) { setError(err instanceof Error ? err.message : "No se pudieron comparar las versiones."); setLoading(false); }
      }
    })();
    return () => { active = false; };
    // La identidad del documento invalida lecturas pendientes de «actual» y respuestas de otro documento.
  }, [docId, beforeId, afterId, liveDoc, ids, attempt]);

  const diff = useMemo(() => pair ? compareVersions(pair.before.doc, pair.after.doc) : null, [pair]);
  const pages = useMemo(() => [...new Map([...(pair?.before.doc.pages ?? []), ...(pair?.after.doc.pages ?? [])].map(p => [p.id, p])).values()], [pair]);
  const selectedPage = pages.some(p => p.id === pageId) ? pageId : pages[0]?.id ?? "";
  const output = useMemo(() => {
    if (!pair || !selectedPage) return null;
    try {
      if (mode === "visual") return { visual: [versionPreview(pair.before.doc, selectedPage, pair.icons, zoom), versionPreview(pair.after.doc, selectedPage, pair.icons, zoom)] };
      return { code: compareLines(versionCode(pair.before.doc, selectedPage, pair.icons), versionCode(pair.after.doc, selectedPage, pair.icons)) };
    } catch (err) { return { error: err instanceof Error ? err.message : "No se pudo representar esta página." }; }
  }, [pair, selectedPage, mode, zoom]);

  return <section aria-labelledby="version-compare-title" data-jav-version-compare="" className="flex min-w-0 flex-col gap-3 border-t border-line pt-4">
    <h3 id="version-compare-title" className="text-[13px] font-semibold text-fg">Comparar versiones</h3>
    <p className="text-[12px] text-muted-hi">Guarda una versión antes y otra después de un encargo para revisar sus cambios. Comparar no restaura ni modifica el documento.</p>
    <div className="grid grid-cols-2 gap-3">
      <VersionSelect label="Antes" value={beforeId} set={setBeforeId} versions={versions} />
      <VersionSelect label="Después" value={afterId} set={setAfterId} versions={versions} current />
    </div>
    {loading && <p role="status" className="text-[12px] text-muted">Leyendo versiones…</p>}
    {error && <div role="alert" className="text-[12px] text-danger">{error} <button className="underline" onClick={() => setAttempt(v => v + 1)}>Reintentar</button></div>}
    {pair && diff && <>
      <p role="status" className="text-[12px] text-fg">{count(diff.nodes.length, "capa", "capas")}, {count(diff.pages.length, "página", "páginas")} y {count(diff.document.length, "propiedad", "propiedades")} del documento con cambios.</p>
      <details className="text-[12px] text-muted-hi">
        <summary className="cursor-pointer">Ver lista de cambios</summary>
        <ul className="max-h-40 overflow-auto py-2 pl-4">
          {diff.document.map(f => <li key={f}>Documento: {fieldText(f)}</li>)}
          {diff.pages.map(p => <li key={`p:${p.id}`}>{KIND[p.kind]} página «{p.name}» {p.fields.map(fieldText).join(", ")}</li>)}
          {diff.nodes.slice(0, 500).map(n => <li key={n.id}>{KIND[n.kind]} «{n.name}» ({n.id}) {n.fields.map(fieldText).join(", ")}</li>)}
          {diff.nodes.length > 500 && <li>Se muestran las primeras 500 capas de {diff.nodes.length}.</li>}
        </ul>
      </details>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-muted">Página<select aria-label="Página a comparar" value={selectedPage} onChange={e => setPageId(e.target.value)} className={panelField}>{pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <div role="group" aria-label="Vista de comparación" className="flex gap-1">{(["visual", "code"] as const).map(v => <button type="button" key={v} aria-pressed={mode === v} onClick={() => setMode(v)} className={`h-8 rounded px-3 text-[12px] ${mode === v ? "bg-accent text-white" : "bg-field text-fg"}`}>{v === "visual" ? "Visual" : "Código"}</button>)}</div>
        {mode === "visual" && <label className="flex flex-col gap-1 text-[11px] text-muted">Zoom<select aria-label="Zoom de comparación" value={zoom} onChange={e => setZoom(Number(e.target.value))} className={panelField}>{[0.25, 0.5, 1].map(v => <option key={v} value={v}>{v * 100}%</option>)}</select></label>}
      </div>
      {output?.error && <p role="alert" className="text-[12px] text-danger">{output.error}</p>}
      <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
        {[pair.before, pair.after].map((snapshot, index) => <div key={index} className="min-w-0 overflow-hidden rounded border border-line">
          <p className="truncate bg-panel-hi px-3 py-2 text-[12px] text-fg">{index === 0 ? "Antes" : "Después"} · {snapshot.name}</p>
          {output?.visual && <iframe title={`${index === 0 ? "Antes" : "Después"}: ${snapshot.name}`} tabIndex={-1} sandbox="" referrerPolicy="no-referrer" srcDoc={output.visual[index]} className="h-80 w-full border-0 bg-white" />}
          {output?.code && <CodeLines lines={index === 0 ? output.code.before : output.code.after} removed={index === 0} />}
        </div>)}
      </div>
      <p className="text-[11px] text-muted">{mode === "visual" ? "Vista estática aislada. Las imágenes y fuentes remotas no se cargan; se muestran los recursos incorporados al documento." : "React + Tailwind. El color resalta el intervalo cambiado; se muestran como máximo 1000 líneas por versión."}</p>
    </>}
  </section>;
}

function VersionSelect({ label, value, set, versions, current = false }: { label: string; value: string; set: (value: string) => void; versions: VersionInfo[]; current?: boolean }) {
  return <label className="flex min-w-0 flex-col gap-1 text-[11px] text-muted">{label}<select aria-label={`Versión ${label.toLowerCase()}`} value={value} onChange={e => set(e.target.value)} className={panelField}>
    {current ? <option value="">Documento actual</option> : <option value="" disabled>Elige una versión</option>}
    {versions.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
  </select></label>;
}

function CodeLines({ lines, removed }: { lines: ComparedLine[]; removed: boolean }) {
  return <pre className="h-80 overflow-auto bg-field p-2 text-[10px] leading-4 text-fg">{lines.slice(0, 1000).map((line, i) => <div key={i} className={line.changed ? removed ? "bg-danger/15" : "bg-accent/15" : ""}><span className="mr-3 inline-block w-7 select-none text-right text-muted">{i + 1}</span>{line.text || " "}</div>)}{lines.length > 1000 && <div>… {lines.length - 1000} líneas más</div>}</pre>;
}
