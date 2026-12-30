import { newExportNames, renderExportItems, type CodeFileFormat, type ExportProgress, type FileTarget, type FileVariant } from "../../core/export/batch.ts";
import { imagesToPdf, jpegSize, MAX_PDF_PAGES } from "../../core/export/pdf.ts";
import { pageById } from "../../core/model/pages.ts";
import { EXPORT_MIME } from "../../core/model/types.ts";
import { locateInEditor } from "../lib/documentLookup.ts";
import { useEditor } from "../state/store.ts";
import { exportUrl } from "../state/downloadExport.ts";
import { liveExportTarget, watchExportDocument, withExportDeadline } from "./exportDocument.ts";
import { fileNameFromDisposition, saveBlob } from "./fileDownload.ts";
import type { screenshot, ScreenshotResult } from "./screenshot.ts";

const MAX_BYTES = 160 * 1024 * 1024;
export const MAX_EXPORT_ITEMS = 2000;

export type DialogVariant = FileVariant | { format: CodeFileFormat };
type Output = { bytes: Uint8Array<ArrayBuffer>; name: string; mime: string; pdf?: { group: number; width: number; height: number } };

export function exportCounts(targetCount: number, variants: readonly DialogVariant[]) {
  if (!targetCount) return { items: 0, files: 0 };
  const individual = variants.filter(v => v.format !== "theme");
  const theme = individual.length < variants.length ? 1 : 0;
  return {
    items: targetCount * individual.length + theme,
    files: individual.reduce((count, variant) => count + (variant.format === "pdf" ? 1 : targetCount), theme),
  };
}

function shotBytes(shot: ScreenshotResult) {
  const binary = atob(shot.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type ExportServices = { capture?: typeof screenshot; save?: typeof saveBlob };

export async function exportFiles(docId: string, targets: readonly FileTarget[], variants: readonly DialogVariant[], title: string,
  report: (update: ExportProgress, index: number) => void, signal: AbortSignal, { capture, save = saveBlob }: ExportServices = {}) {
  const state = useEditor.getState();
  if (state.docId !== docId || !state.doc) throw new Error("El documento ya no está abierto");
  const counts = exportCounts(targets.length, variants);
  if (variants.some(v => v.format === "pdf") && targets.length > MAX_PDF_PAGES) throw new Error(`Máximo ${MAX_PDF_PAGES} páginas por PDF`);
  if (!counts.items || counts.items > MAX_EXPORT_ITEMS) throw new Error(`Elige entre 1 y ${MAX_EXPORT_ITEMS} elementos por exportación`);

  const nextName = newExportNames();
  const pdfNames = variants.map(v => "size" in v && v.format === "pdf" ? nextName(title, v) : "");
  type Item = { target?: FileTarget; variant: DialogVariant; group: number; name: string };
  const items = targets.flatMap(target => variants.flatMap<{ name: string; value: Item }>((variant, group) => {
    if (variant.format === "theme") return [];
    const name = "size" in variant
      ? variant.format === "pdf" ? `${target.name} · PDF` : nextName(target.name, variant)
      : nextName(target.name, variant.format);
    return [{ name, value: { target, variant, group, name } }];
  }));
  if (variants.some(v => v.format === "theme")) {
    items.push({ name: "Tema Tailwind", value: { variant: { format: "theme" }, group: -1, name: "Tema Tailwind" } });
  }

  let totalBytes = 0;
  const checkSize = (bytes: number) => {
    if (totalBytes + bytes > MAX_BYTES) throw new Error("Se alcanzó el límite de 160 MB por exportación");
  };
  const encode = async ({ target, variant, name, group }: Item, deadline: AbortSignal): Promise<{ result: Output; message?: string }> => {
    if (variant.format === "theme") {
      const { exportDocumentTheme } = await import("../../core/export/exportReact.ts");
      deadline.throwIfAborted();
      const current = useEditor.getState().doc;
      if (!current) throw new Error("El documento ya no está abierto");
      const ids = new Set(targets.flatMap(({ id, page }) => {
        if (!id) return pageById(current, page)?.children.map(node => node.id) ?? [];
        const root = locateInEditor(current, id.split("/")[0]!);
        return root ? [root.node.id] : [];
      }));
      const { css, filename } = exportDocumentTheme(current, [...ids]);
      return { result: { bytes: new TextEncoder().encode(css), name: filename, mime: "text/css" } };
    }
    if (!target) throw new Error("Elige una capa o página para exportar");
    if (!("size" in variant)) {
      const live = liveExportTarget(target, deadline);
      if (live.id?.includes("/")) throw new Error("Elige una instancia completa para exportar código");
      const url = exportUrl(variant.format, { node: live.id, page: live.page });
      const fit = variant.format === "html" && live.id ? "&fitFrame=1" : "";
      const response = await fetch(`${url}&docId=${encodeURIComponent(docId)}${fit}`, {
        signal: deadline, cache: "no-store", headers: { "x-jav-client": "editor" },
      });
      if (!response.ok) {
        const detail: { error?: string } | null = await response.json().catch(() => null);
        throw new Error(detail?.error || `El servidor respondió ${response.status}`);
      }
      const declaredSize = Number(response.headers.get("content-length"));
      if (totalBytes + declaredSize > MAX_BYTES) {
        void response.body?.cancel().catch(() => {});
        checkSize(declaredSize);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (counts.files === 1) {
        const original = fileNameFromDisposition(response.headers.get("content-disposition"), "");
        const base = original.replace(/\.(?:html|tsx)$/i, "");
        if (base) name = newExportNames()(base, variant.format);
      }
      return { result: { bytes, name, mime: response.headers.get("content-type") ?? "text/plain" } };
    }
    if (variant.format === "svg") {
      const { exportSvg } = await import("./exportSvg.ts");
      const svg = await exportSvg(liveExportTarget(target, deadline), variant.size, deadline);
      return { result: { bytes: new TextEncoder().encode(svg.text), name, mime: "image/svg+xml" }, message: svg.warnings.join(" ") || undefined };
    }
    const render = capture ?? (await import("./screenshot.ts")).screenshot;
    const { id, page } = liveExportTarget(target, deadline);
    const shot = await render({ id, page, format: variant.format === "pdf" ? "jpeg" : variant.format }, deadline, variant.size);
    deadline.throwIfAborted();
    const bytes = shotBytes(shot);
    const messages = [...(shot.warnings ?? [])];
    if (variant.size.kind === "scale" && shot.scale < variant.size.value ||
      variant.size.kind !== "scale" && (variant.size.kind === "width" ? shot.width : shot.height) !== variant.size.value) {
      messages.push(`Tamaño ajustado: ${shot.width} × ${shot.height} px.`);
    }
    let pdf: Output["pdf"];
    if (variant.format === "pdf") {
      if (!jpegSize(bytes)) throw new Error("La captura no es un JPEG válido");
      const width = shot.width / shot.scale, height = shot.height / shot.scale;
      if (![width, height].every(side => Number.isFinite(side) && side > 0)) throw new Error("La captura no tiene tamaño");
      pdf = { group, width, height };
    }
    return { result: { bytes, name, mime: shot.mimeType, pdf }, message: messages.join(" ") || undefined };
  };

  const document = watchExportDocument(docId);
  const workSignal = AbortSignal.any([signal, document.signal]);
  let outputs: Output[];
  try {
    outputs = await renderExportItems(items, item => withExportDeadline(workSignal, async deadline => {
      const output = await encode(item, deadline);
      if (item.target) liveExportTarget(item.target, deadline);
      else deadline.throwIfAborted();
      checkSize(output.result.bytes.length);
      totalBytes += output.result.bytes.length;
      return output;
    }), report, signal);
  } finally {
    document.stop();
  }

  signal.throwIfAborted();
  const files: Output[] = outputs.filter(out => !out.pdf);
  for (const [group, name] of pdfNames.entries()) {
    if (!name) continue;
    const pages = outputs.flatMap(out => out.pdf?.group === group ? [{ jpeg: out.bytes, width: out.pdf.width, height: out.pdf.height }] : []);
    if (pages.length) files.push({ name, bytes: imagesToPdf(pages), mime: EXPORT_MIME.pdf });
  }
  const only = files[0];
  if (!only) return 0;
  if (counts.files === 1) save(new Blob([only.bytes], { type: only.mime }), only.name);
  else {
    const { storedZipParts } = await import("../../core/export/zip.ts");
    signal.throwIfAborted();
    save(new Blob(storedZipParts(files), { type: "application/zip" }), nextName(title));
  }
  return files.length;
}
