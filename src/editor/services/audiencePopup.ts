// Lo único de la ventana del público que tiene que ocurrir dentro del gesto de la persona: `window.open`. Va aparte
// (y en el bundle inicial) para que el resto del servicio, `audienceWindow.ts`, se cargue diferido con la sesión.

export const AUDIENCE_NAME = "jav-audience";
const FEATURES = "popup,width=1280,height=720";

/**
 * Abre (o recupera por su nombre) la ventana del público. `null` = bloqueada: sin DOM, dentro de un iframe (extensión
 * del IDE: el portal cruzaría ventanas que no controlamos), si el navegador la rechaza o vuelve cerrada.
 */
export function openPopup(host: Window): Window | null {
  if (!isTopLevel(host)) return null;
  let win: Window | null;
  try {
    win = host.open("", AUDIENCE_NAME, FEATURES);
  } catch {
    return null;
  }
  if (!win || win.closed) return null;
  try {
    // Negro desde el primer fotograma, antes de que llegue el resto del servicio. Solo si sigue en blanco.
    if (win.location.href === "about:blank") win.document.documentElement.style.backgroundColor = "black";
  } catch {
    /* de otro origen: `adoptAudienceWindow` la rechazará */
  }
  return win;
}

/** Llamar dentro del gesto, sin `await` antes. */
export function openAudiencePopup(): Window | null {
  return typeof window === "undefined" ? null : openPopup(window);
}

function isTopLevel(w: Window): boolean {
  try {
    return w.top === w.self;
  } catch {
    return false;
  }
}
