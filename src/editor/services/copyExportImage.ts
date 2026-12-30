import type { FileTarget } from "../../core/export/batch.ts";
import { locateInEditor } from "../lib/documentLookup.ts";
import { useEditor } from "../state/store.ts";
import { pushToast } from "../state/toasts.ts";
import { writeExportText } from "./copyExportText.ts";
import { liveExportTarget, watchExportDocument, withExportDeadline } from "./exportDocument.ts";
import { showError } from "./net.ts";

function renderSelectedImage<T>(render: (target: FileTarget, signal: AbortSignal) => Promise<T>): Promise<T> | undefined {
  const { doc, docId, selection: [id, ...rest] } = useEditor.getState();
  if (!doc || !id || rest.length) return;
  const found = locateInEditor(doc, id.split("/")[0]!);
  if (!found) return;
  const target = { id, page: found.page.id, name: found.node.name ?? id };
  const document = watchExportDocument(docId);
  return withExportDeadline(document.signal, async deadline => {
    const result = await render(target, deadline);
    liveExportTarget(target, deadline);
    return result;
  }).finally(document.stop);
}

export async function copyAsSvg() {
  const result = renderSelectedImage(async (target, signal) => {
    const { exportSvg } = await import("./exportSvg.ts");
    return exportSvg(liveExportTarget(target, signal), { kind: "scale", value: 1 }, signal);
  });
  if (!result) return;
  try {
    const types = ["text/plain"];
    if (typeof ClipboardItem !== "undefined" && ClipboardItem.supports?.("image/svg+xml")) types.push("image/svg+xml");
    await writeExportText(result.then(svg => svg.text), types);
    const { warnings } = await result;
    pushToast({ message: warnings.length ? `SVG copiado. ${warnings.join(" ")}` : "SVG copiado", tone: "info", actions: [], duration: 4500, group: "export-image" });
  } catch (error) {
    showError(`No se pudo copiar como SVG: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function copyAsPng() {
  const image = renderSelectedImage(async (target, signal) => {
    const { screenshot } = await import("./screenshot.ts");
    const { id, page } = liveExportTarget(target, signal);
    const shot = await screenshot({ id, page, scale: 2 }, signal);
    return new Blob([Uint8Array.from(atob(shot.data), c => c.charCodeAt(0))], { type: "image/png" });
  });
  if (!image) return;
  void image.catch(() => {});
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
  } catch (error) {
    showError(`No se pudo copiar como PNG: ${error instanceof Error ? error.message : String(error)}`);
  }
}
