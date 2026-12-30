import { Download, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FILE_FORMATS, FILE_SCALES, MAX_FILE_SIDE, outputDimensions, type ExportProgress, type ExportSize, type FileTarget } from "../../../core/export/batch.ts";
import { MAX_PDF_PAGES } from "../../../core/export/pdf.ts";
import { EXPORT_FORMATS, EXPORT_SCALES, type ExportFormat, type ExportScale, type JavNode } from "../../../core/model/types.ts";
import { activePage } from "../../lib/doc.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { slidesOf } from "../../lib/slides.ts";
import { closeExportDialog, type DialogFormat, type ExportDialogRequest, type ExportScope } from "../../services/exportDialogState.ts";
import { exportCounts, exportFiles, MAX_EXPORT_ITEMS, type DialogVariant } from "../../services/exportFiles.ts";
import { guardResponsiveOps, sendConfirmedOps } from "../../services/net.ts";
import { exportPatch, exportSettingOf } from "../../state/exportImageModel.ts";
import { useEditor } from "../../state/store.ts";
import { EditorDialog } from "../../ui/EditorDialog.tsx";

const FORMATS = { ...FILE_FORMATS, html: "HTML", react: "React + Tailwind", theme: "Tema Tailwind" };
const SCOPES: { value: ExportScope; label: string }[] = [
  { value: "selection", label: "Selección" },
  { value: "page", label: "Página actual" },
  { value: "frames", label: "Todos los frames de la página" },
  { value: "document", label: "Documento · todas las páginas" },
  { value: "document-frames", label: "Documento · todos los frames" },
];
const field = "h-9 min-w-0 rounded-md bg-field px-2 text-base text-fg sm:text-[13px]";
const control = "inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3 text-[13px] font-medium disabled:pointer-events-none disabled:opacity-50";
const button = `${control} bg-field text-fg hover:bg-panel-hi`;

interface VariantInput {
  id: number;
  format: DialogFormat;
  size: ExportSize;
}

function validSize({ kind, value }: ExportSize) {
  return kind === "scale" ? Number.isFinite(value) && value > 0 : Number.isInteger(value) && value >= 1 && value <= MAX_FILE_SIDE;
}

function makeTarget(node: JavNode, page: string, id = node.id): FileTarget {
  return { id, page, name: node.name || id, width: typeof node.width === "number" ? node.width : undefined,
    height: typeof node.height === "number" ? node.height : undefined };
}

export default function ExportDialog({ request }: { request: ExportDialogRequest }) {
  const doc = useEditor(s => s.doc);
  const docId = useEditor(s => s.docId);
  const initialDocId = useRef(docId);
  const sameDocument = docId === initialDocId.current;
  const labelId = useId();
  const selected = useEditor(s => s.selection);
  const ids = request.ids ?? selected;
  const page = useEditor(activePage);
  const only = doc && ids.length === 1 && !ids[0]!.includes("/") ? locateInEditor(doc, ids[0]!)?.node : undefined;
  const saved = exportSettingOf(only);
  const [scope, setScope] = useState<ExportScope>(() => request.scope ?? (ids.length ? "selection" : "page"));
  const [variants, setVariants] = useState<VariantInput[]>(() => [{ id: 0, format: request.format ?? saved.format,
    size: { kind: "scale", value: request.scale ?? saved.scale } }]);
  const nextVariant = useRef(1);
  const [previewState, setPreview] = useState<{ key: string; src: string; width: number; height: number; bytes: number }>();
  const [previewErrorKey, setPreviewError] = useState("");
  const [updates, setUpdates] = useState<ExportProgress[]>([]);
  const [status, setStatus] = useState("");
  const [runItems, setRunItems] = useState(0);
  const busy = runItems > 0;
  const run = useRef<AbortController | null>(null);
  const previewRun = useRef<AbortController | null>(null);

  const targets = useMemo<FileTarget[]>(() => {
    if (!sameDocument || !doc || !page) return [];
    switch (scope) {
      case "selection": return [...new Set(ids)].flatMap(id => {
        const node = findResolvedInEditor(doc, id);
        const from = locateInEditor(doc, id.split("/")[0]!)?.page;
        return node && from ? [makeTarget(node, from.id, id)] : [];
      });
      case "page": return page.children.some(n => n.visible !== false) ? [{ page: page.id, name: page.name }] : [];
      case "frames": return slidesOf(doc, page.id).map(slide => ({ id: slide.id, page: page.id, name: slide.name }));
      case "document": return doc.pages.filter(p => p.children.some(n => n.visible !== false)).map(p => ({ page: p.id, name: p.name }));
      case "document-frames": return doc.pages.flatMap(p => slidesOf(doc, p.id).map(slide => ({ id: slide.id, page: p.id, name: slide.name })));
    }
  }, [doc, ids, page, sameDocument, scope]);
  const first = targets[0];
  const previewId = first?.id;
  const previewPage = first?.page;
  const previewKey = previewPage ? JSON.stringify([docId, previewPage, previewId]) : "";
  const preview = previewState?.key === previewKey ? previewState : undefined;
  const previewError = Boolean(previewKey && previewErrorKey === previewKey);

  useEffect(() => () => { run.current?.abort(); }, []);
  useEffect(() => () => { previewRun.current?.abort(); }, [previewKey]);
  useEffect(() => {
    if (!previewPage || busy) return;
    // Se conserva la última imagen del destino mientras llegan revisiones del agente.
    const timer = setTimeout(() => {
      if (run.current || useEditor.getState().docId !== docId) return;
      previewRun.current?.abort();
      const controller = new AbortController();
      previewRun.current = controller;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
      void import("../../services/screenshot.ts").then(({ screenshot }) => screenshot({ id: previewId, page: previewPage, format: "png", maxSide: 448 }, signal))
        .then(shot => {
          signal.throwIfAborted();
          setPreviewError("");
          setPreview({ key: previewKey, src: `data:image/png;base64,${shot.data}`, width: shot.source?.width ?? shot.width / shot.scale,
            height: shot.source?.height ?? shot.height / shot.scale, bytes: Math.floor(shot.data.length * 3 / 4) });
        }).catch(() => { if (!controller.signal.aborted) setPreviewError(previewKey); });
    }, 400);
    return () => clearTimeout(timer);
  }, [doc, docId, previewKey, previewId, previewPage, busy]);

  // El resultado describe la exportación anterior: con otro alcance u otros formatos dejaría de ser cierto.
  useEffect(() => { setUpdates([]); setStatus(""); }, [scope, variants]);

  const variantChange = (id: number, update: Partial<VariantInput>) =>
    setVariants(current => current.map(v => v.id === id ? { ...v, ...update } : v));
  const valid = variants.every(v => !(v.format in FILE_FORMATS) || validSize(v.size));
  const settings = variants.map<DialogVariant>(v => v.format in FILE_FORMATS
    ? { format: v.format as keyof typeof FILE_FORMATS, size: v.size } : { format: v.format as "html" | "react" | "theme" });
  const counts = exportCounts(targets.length, settings);
  const pdf = settings.some(v => v.format === "pdf");
  const tooManyPages = pdf && targets.length > MAX_PDF_PAGES;
  const canExport = valid && counts.items > 0 && counts.items <= MAX_EXPORT_ITEMS && !tooManyPages;
  const firstSize = settings[0] && "size" in settings[0] ? settings[0].size : null;
  const measured = first && (preview ?? (first.width && first.height ? { width: first.width, height: first.height } : undefined));
  const dimensions = measured && firstSize && valid ? outputDimensions(firstSize, measured.width, measured.height) : undefined;
  const png = settings[0]?.format === "png";
  const estimate = dimensions && preview && png ? Math.max(0.1, preview.bytes * dimensions.width * dimensions.height /
    (preview.width * preview.height * Math.min(1, 448 / Math.max(preview.width, preview.height)) ** 2) / 1024) : undefined;
  const candidate = variants[0]!;
  const saveSetting = sameDocument && scope === "selection" && only && variants.length === 1 && (EXPORT_FORMATS as readonly string[]).includes(candidate.format)
    && candidate.size.kind === "scale" && (EXPORT_SCALES as readonly number[]).includes(candidate.size.value);

  async function download() {
    if (!canExport || !doc || run.current) return;
    const controller = new AbortController();
    run.current = controller;
    previewRun.current?.abort();
    setRunItems(counts.items);
    setStatus("");
    setUpdates([]);
    try {
      const result = await exportFiles(docId, targets, settings, targets.length === 1 ? first!.name : (scope === "frames" ? page?.name ?? doc.name : doc.name),
        (update, index) => setUpdates(progress => [...progress.slice(0, index), update]), controller.signal);
      setStatus(result ? `${result} de ${counts.files} ${counts.files === 1 ? "archivo preparado" : "archivos preparados"}` : "No se pudo preparar ningún archivo");
    } catch (error) {
      setStatus(controller.signal.aborted ? "Exportación cancelada" : error instanceof Error ? error.message : String(error));
    } finally {
      run.current = null;
      setRunItems(0);
    }
  }

  const dismiss = () => busy ? run.current?.abort() : closeExportDialog();
  return <EditorDialog open title="Exportar archivos" aria-labelledby={labelId} aria-describedby={undefined} width={680} onDismiss={dismiss} dismissOutside={!busy}
    returnFocus={() => (request.opener?.isConnected ? request.opener : document.querySelector<HTMLElement>("[data-jav-export-trigger]"))?.focus()}>
    <div className="flex items-center justify-between border-b border-line px-4 py-3">
      <h2 id={labelId} className="text-sm font-semibold text-fg">Exportar archivos</h2>
      <button type="button" aria-label={busy ? "Cancelar exportación" : "Cerrar"} className={button} onClick={dismiss}><X size={15} /></button>
    </div>
    <div className="overflow-y-auto p-4">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <figure className="min-w-0">
          <div className="flex h-40 items-center justify-center overflow-hidden rounded-lg bg-field p-2 sm:h-48">
            {preview ? <img className="max-h-full max-w-full object-contain" src={preview.src} alt={`Vista previa de ${first?.name}`} />
              : <span className="text-[12px] text-muted">{!sameDocument ? "Se cambió de documento" : previewError || busy ? "Vista previa no disponible" : first ? "Preparando vista previa…" : "Sin capas para exportar"}</span>}
          </div>
          {first && <figcaption className="mt-2 truncate text-[12px] text-muted" title={first.name}>{first.name}{targets.length > 1 ? ` · 1 de ${targets.length}` : ""}</figcaption>}
          {dimensions && <p className="mt-1 text-[12px] tabular-nums text-muted">{dimensions.width} × {dimensions.height} px{dimensions.reduced ? " · ajustado al límite" : ""}{estimate !== undefined ? estimate < 1 ? " · < 1 KB" : ` · ≈ ${Math.round(estimate)} KB` : ""}</p>}
        </figure>
        <div className="space-y-3">
          <label className="grid gap-1 text-[12px] text-muted">Qué exportar
            <select className={field} value={scope} disabled={busy} onChange={e => setScope(e.target.value as ExportScope)}>
              {SCOPES.map(option => <option key={option.value} value={option.value} disabled={option.value === "selection" && !ids.length}>{option.label}</option>)}
            </select>
          </label>
          <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-1 text-[12px] text-muted">Formatos y tamaños</legend>
            {variants.map((variant, index) => {
              const invalid = !validSize(variant.size);
              const errorId = `${labelId}-pixels-${variant.id}`;
              return <div key={variant.id} className="flex flex-wrap items-center gap-1.5">
                <select aria-label={`Formato ${index + 1}`} className={`${field} max-w-36 flex-1`} value={variant.format} onChange={e => variantChange(variant.id, { format: e.target.value as DialogFormat })}>
                  {Object.entries(FORMATS).map(([format, label]) => <option key={format} value={format}>{label}</option>)}
                </select>
                {variant.format in FILE_FORMATS && <>
                  <select aria-label={`Tamaño ${index + 1}`} className={field} value={variant.size.kind === "scale" ? String(variant.size.value) : variant.size.kind}
                    onChange={e => {
                      const val = e.target.value;
                      const size: ExportSize = val === "width" || val === "height"
                        ? { kind: val, value: Math.max(1, Math.min(MAX_FILE_SIDE, Math.round(measured?.[val] ?? 1024))) }
                        : { kind: "scale", value: Number(val) };
                      variantChange(variant.id, { size });
                    }}>
                    {FILE_SCALES.map(scale => <option key={scale} value={scale}>{scale.toLocaleString("es")}×</option>)}
                    <option value="width">Ancho fijo</option><option value="height">Alto fijo</option>
                  </select>
                  {variant.size.kind !== "scale" && <input className={`${field} w-[74px] tabular-nums`} type="number" aria-label={`Píxeles ${index + 1}`}
                    aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
                    min={1} max={MAX_FILE_SIDE} value={variant.size.value || ""} onChange={e => variantChange(variant.id, { size: { ...variant.size, value: Number(e.target.value) } })} />}
                </>}
                {variants.length > 1 && <button type="button" aria-label={`Quitar formato ${index + 1}`} onClick={() => setVariants(list => list.filter(v => v.id !== variant.id))} className={button}><X size={13} /></button>}
                {variant.format in FILE_FORMATS && invalid && <p id={errorId} className="basis-full text-[12px] text-danger">Introduce un número entero entre 1 y 4000 px.</p>}
              </div>;
            })}
            {variants.length < 8 && <button type="button" onClick={() => setVariants(list => [...list, {
              id: nextVariant.current++, format: "png", size: { kind: "scale", value: 2 },
            }])} className={button}>Añadir formato</button>}
            {saveSetting && <button type="button" className={button} onClick={() => {
              const ops = guardResponsiveOps([{ op: "update", id: only.id, props: { export: exportPatch(saved, { format: candidate.format as ExportFormat, scale: candidate.size.value as ExportScale }) } }]);
              if (!ops) return;
              // Solo se da por guardado cuando el servidor lo confirma.
              setStatus("Guardando ajuste…");
              sendConfirmedOps({ docId, page: targets[0]!.page, ops, intent: "Ajuste de exportación" })
                .then(() => setStatus("Ajuste guardado en la capa"), (err: unknown) => setStatus(`No se guardó el ajuste: ${err instanceof Error ? err.message : String(err)}`));
            }}>Guardar ajuste en la capa</button>}
          </fieldset>
          {pdf && <p className="text-[12px] text-muted">PDF de imagen, con una página por capa o página exportada.</p>}
          {tooManyPages && <p role="alert" className="text-[12px] text-danger">Elige hasta {MAX_PDF_PAGES} páginas por PDF.</p>}
          {counts.items > MAX_EXPORT_ITEMS && <p role="alert" className="text-[12px] text-danger">Elige hasta {MAX_EXPORT_ITEMS} elementos por exportación.</p>}
        </div>
      </div>
      {updates.length > 0 && <ul aria-label="Progreso por archivo" className="mt-4 max-h-40 space-y-1 overflow-y-auto rounded-md bg-field p-2">
        {updates.map((step, index) => <li className="text-[12px] text-fg" key={index}>
          <span className="font-medium">{step.name}</span> <span className={step.status === "failed" ? "text-danger" : "text-muted"}>{step.status === "running" ? "Preparando…" : step.status === "failed" ? "Error" : "Preparado"}{step.message && ` · ${step.message}`}</span>
        </li>)}
      </ul>}
    </div>
    <footer className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5">
      <p role="status" className="min-w-0 flex-1 text-[12px] tabular-nums text-muted">{busy ? `${Math.max(1, updates.length)} de ${runItems}` : status || `${counts.files} ${counts.files === 1 ? "archivo" : "archivos"}`}</p>
      {busy ? <button type="button" className={button} onClick={dismiss}>Cancelar</button>
        : <button type="button" className={`${control} bg-accent text-white hover:bg-accent-hi`} disabled={!canExport} onClick={() => void download()}>
          <Download size={15} aria-hidden /> Exportar
        </button>}
    </footer>
  </EditorDialog>;
}
