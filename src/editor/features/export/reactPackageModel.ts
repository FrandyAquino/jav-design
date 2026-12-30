import type { ReactPackagePreflight } from "../../../core/export/reactPackage.ts";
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
  if (!Array.isArray(p.files) || !Array.isArray(p.limits) || !Array.isArray(p.warnings) || !p.fonts || !p.assets || !p.dependencies || !p.root) return null;
  return p as ReactPackagePreflight;
}
