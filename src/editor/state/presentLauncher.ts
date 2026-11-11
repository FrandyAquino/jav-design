// Puente entre `presentation.ts` (en el bundle inicial) y la sesión de presentación (diferida, spec 036 · rendimiento).
// La sesión se registra al evaluarse su módulo; hasta entonces el arranque queda pendiente y se aplica en ese mismo
// momento, antes de que ningún componente que la importe llegue a pintar.
import type { PresentMode } from "./presentSessionTypes.ts";

export interface StartRequest {
  mode: PresentMode;
  presenterView: boolean;
  /** Ventana del público abierta en el gesto (`openAudiencePopup`); null = bloqueada. Solo con `presenterView`. */
  popup?: Window | null;
}

export interface SessionControl {
  begin(req: StartRequest): void;
  end(): void;
}

let control: SessionControl | null = null;
let pending: StartRequest | null = null;

/** Lo llama `presentationSession.ts` al cargarse. */
export function registerSession(c: SessionControl): void {
  control = c;
  const p = pending;
  pending = null;
  if (p) c.begin(p);
}

/** `true` si la sesión ya está cargada (el arranque será síncrono). */
export const sessionLoaded = (): boolean => control !== null;

export function requestBegin(req: StartRequest): void {
  if (control) control.begin(req);
  else pending = req;
}

export function requestEnd(): void {
  if (control) {
    control.end();
    return;
  }
  const p = pending;
  pending = null;
  // Un arranque que no llegó a empezar puede haber abierto ya la ventana del público.
  if (p?.popup && !p.popup.closed) p.popup.close();
}
