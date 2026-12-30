import type { MissingCategory, ReactPackageAssets, ReactPackagePreflight } from "../../../core/export/reactPackage.ts";
import type { ReactPackageTarget } from "../../state/reactPackageUi.ts";

/** URL de la revisión previa del paquete (solo lectura, sin contenidos). */
export const preflightUrl = (t: ReactPackageTarget) =>
  `/api/export?format=react-package&preflight=1&docId=${encodeURIComponent(t.docId)}&node=${encodeURIComponent(t.nodeId)}`;

/** URL de la descarga: lleva la revisión revisada; el servidor la rechaza (409) si el documento cambió. */
export const downloadUrl = (t: ReactPackageTarget, revision: string) =>
  `/api/export?format=react-package&docId=${encodeURIComponent(t.docId)}&node=${encodeURIComponent(t.nodeId)}&revision=${encodeURIComponent(revision)}`;

/**
 * Motivo para no descargar con la identidad del editor actual, o `null`. Comprueba en el cliente lo que puede
 * (documento activo, snapshot recibido después de revisar); el servidor vuelve a comprobar la revisión al construir.
 */
export function staleReason(pre: ReactPackagePreflight, live: { docId: string | null; changed: boolean; hasNode: boolean }): string | null {
  if (live.docId !== pre.docId) return "Cambiaste de documento. Cierra y vuelve a exportar desde el documento correcto.";
  if (!live.hasNode) return "La capa ya no existe en el documento.";
  if (live.changed) return "El documento cambió después de revisar el paquete. Revisa de nuevo antes de descargar.";
  return null;
}

export const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Lectura defensiva del JSON del servidor: solo lo que el diálogo pinta, con tipos comprobados. */
export function parsePreflight(raw: unknown): ReactPackagePreflight | null {
  const body = raw as { ok?: unknown; preflight?: Partial<ReactPackagePreflight> } | null;
  const p = body?.ok === true ? body.preflight : null;
  if (!p || typeof p.docId !== "string" || typeof p.revision !== "string" || typeof p.fileName !== "string" || typeof p.bytes !== "number") return null;
  if (!Array.isArray(p.files) || !Array.isArray(p.limits) || !Array.isArray(p.warnings) || !p.fonts || !p.dependencies || !p.root) return null;
  if (!p.assets || !Array.isArray(p.assets.included) || !Array.isArray(p.assets.missing) || typeof p.assets.missingTruncated !== "boolean") return null;
  return p as ReactPackagePreflight;
}

const MISSING_SHORT: Record<MissingCategory, string> = { remote: "remota", attachment: "adjunto", local: "ruta local", other: "otra dirección", variable: "variable" };

/** Resumen de lo no incluido: categoría y capa, nunca la dirección. */
export function missingSummary(missing: ReactPackageAssets["missing"], truncated: boolean): string {
  const head = missing.length === 1 ? "1 imagen no incluida" : `${missing.length}${truncated ? "+" : ""} imágenes o referencias no incluidas`;
  return `${head}, ${missing.length === 1 ? "sustituida" : "sustituidas"} por un marcador transparente: ${missing.map((m) => `${m.layer} (${MISSING_SHORT[m.category]})`).join(", ")}${truncated ? "…" : ""}`;
}
