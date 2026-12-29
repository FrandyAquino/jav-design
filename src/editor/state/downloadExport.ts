import { fetchDownload } from "../services/fileDownload.ts";
import { showError } from "../services/net.ts";

export type ExportFormat = "html" | "react" | "theme";

const FALLBACK: Record<ExportFormat, string> = { html: "export.html", react: "Export.tsx", theme: "theme.css" };
const pending = new Set<string>();

/** URL de `/api/export` para un formato: el nodo elegido o, sin él, la página. */
export function exportUrl(format: ExportFormat, target: { node?: string | null; page?: string | null }): string {
  const scope = target.node ? `&node=${encodeURIComponent(target.node)}` : target.page ? `&page=${encodeURIComponent(target.page)}` : "";
  return `/api/export?format=${format}${scope}`;
}

/**
 * Descarga de `/api/export` (menú Exportar, panel de página, paleta) por `fetch` + `blob:`: un `<a href>` directo lo
 * cancela la app de escritorio. Una misma URL no se pide dos veces a la vez.
 */
export async function downloadExport(url: string): Promise<boolean> {
  if (pending.has(url)) return false;
  pending.add(url);
  const format = (new URL(url, "http://jav.local").searchParams.get("format") ?? "html") as ExportFormat;
  try {
    await fetchDownload(url, { fallbackName: FALLBACK[format] ?? "export", errorMessage: "No se pudo exportar." });
    return true;
  } catch (err) {
    showError(`No se pudo exportar: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    pending.delete(url);
  }
}
