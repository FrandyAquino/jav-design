/**
 * Descargas del editor por `fetch` + `blob:`. La app de escritorio (`desktop/navigation.ts · isAllowedDownload`) solo
 * deja salir descargas `blob:` del origen del editor, `data:` y las de snapshots: un `<a href="/api/…">` se cancela en
 * silencio. Web y escritorio usan este mismo camino.
 */

/** Nombre del archivo de `Content-Disposition` (`filename*` primero); sin él, `fallback`. */
export function fileNameFromDisposition(header: string | null, fallback: string): string {
  const encoded = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch { /* cae al respaldo ASCII */ }
  }
  return header?.match(/filename="([^"]+)"/i)?.[1] ?? fallback;
}

/** Guarda un `Blob` con el diálogo/carpeta de descargas del navegador o de Electron. */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // El navegador lee la URL después del clic: se revoca más tarde, no en el acto.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Mensaje de error de una respuesta JSON `{ error }` del servidor, o `fallback`. */
async function responseError(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: unknown } | null;
  return typeof body?.error === "string" && body.error ? body.error : fallback;
}

/**
 * Pide `url` al servidor del editor y guarda la respuesta con el nombre de su `Content-Disposition`. Lanza un `Error`
 * con el mensaje del servidor si responde con error. Devuelve el nombre y el tamaño. Termina al entregar el archivo al
 * navegador: si la persona cancela el diálogo de guardar, no hay forma de saberlo desde aquí.
 */
export async function fetchDownload(url: string, { fallbackName, headers, signal, errorMessage = "No se pudo preparar la descarga." }: {
  fallbackName: string; headers?: Record<string, string>; signal?: AbortSignal; errorMessage?: string;
}): Promise<{ name: string; bytes: number }> {
  const response = await fetch(url, { headers, signal, cache: "no-store" });
  if (!response.ok) throw new Error(await responseError(response, errorMessage));
  const name = fileNameFromDisposition(response.headers.get("content-disposition"), fallbackName);
  const blob = await response.blob();
  signal?.throwIfAborted();
  saveBlob(blob, name);
  return { name, bytes: blob.size };
}
