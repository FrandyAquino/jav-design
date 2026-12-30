/**
 * Trazado de la Pluma sin terminar. El borrador vive en su capa del lienzo; aquí solo se sabe que existe y cómo
 * terminarlo, para confirmarlo en su documento antes de abrir otro y para no mover la vista a mitad de un trazo.
 */
let current: { pending: () => boolean; finish: () => void } | null = null;

export function registerDrawing(drawing: NonNullable<typeof current>): () => void {
  current = drawing;
  return () => { if (current === drawing) current = null; };
}

export const hasPendingDrawing = (): boolean => current?.pending() ?? false;

export function finishPendingDrawing(): void {
  if (hasPendingDrawing()) current!.finish();
}
