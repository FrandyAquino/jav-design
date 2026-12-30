/** Qué pasó cuando una parte de la interfaz no se pudo pintar. */
export interface RenderFailure {
  /** Un trozo diferido ya no está en el servidor: Jav se actualizó con la ventana abierta (o se cortó la conexión). */
  stale: boolean;
  title: string;
  hint: string;
}

const MISSING_CHUNK = /dynamically imported module|importing a module script|unable to preload css/i;

export function isMissingChunk(error: unknown): boolean {
  return error instanceof Error && MISSING_CHUNK.test(error.message);
}

/** `part` va con artículo y en minúscula («el panel derecho»). */
export function renderFailure(error: unknown, part: string): RenderFailure {
  const subject = part.charAt(0).toUpperCase() + part.slice(1);
  if (isMissingChunk(error)) return {
    stale: true,
    title: `No se pudo cargar ${part}`,
    hint: "Puede que Jav se haya actualizado con esta ventana abierta. Recarga para seguir; tus documentos están guardados en el servidor.",
  };
  return { stale: false, title: `${subject} dejó de responder`, hint: "El resto del editor sigue funcionando. Reinténtalo o recarga la ventana." };
}
