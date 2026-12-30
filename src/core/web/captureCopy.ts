// Textos fijos de la captura en vivo (spec 066 · fase 2, F2-T1). Puro: lo comparten servidor y editor.
//
// Los errores llegan al editor **solo** como estos textos, nunca como el `message` de Chrome, del worker ni de la
// sesión (C8): así ningún texto de la página puede salir por un error. `chromeMissing` es la excepción de origen:
// su texto (`CHROME_MISSING_MESSAGE`) vive en `server/web/chrome.ts` y lo pone el servidor; el núcleo solo guarda
// el código. `notOwner` no se enseña: la barra de otro socket no tiene navegador.
import type { CaptureBlockKind, CaptureErrorCode } from "../editorProtocol.ts";

/** Códigos con texto propio en el núcleo (todos salvo `notOwner`, que no se enseña, y `chromeMissing`, del servidor). */
export type CaptureCopyErrorCode = Exclude<CaptureErrorCode, "notOwner" | "chromeMissing">;

export const CAPTURE_ERROR_MESSAGES: Readonly<Record<CaptureCopyErrorCode, string>> = Object.freeze({
  disabled: "La captura de webs está desactivada (JAV_WEB_IMPORT=0).",
  noPage: "No hay ninguna página que capturar.",
  notHttp: "Solo se pueden capturar páginas http o https.",
  pageTooBig: "La página es demasiado grande para capturarla entera; captura lo visible.",
  closedDuring: "El navegador de captura se cerró durante la captura.",
  busy: "Ya hay una captura en curso; espera a que termine.",
  otherOwner: "El navegador de captura está abierto en otra ventana del editor.",
  profileLocked: "El navegador de captura está abierto en otra instancia de Jav Design.",
  convert: "No se pudo convertir la página; vuelve a intentarlo.",
  tooComplex: "La página es demasiado compleja para capturarla.",
  batch: "No se pudieron crear las capas en el documento.",
  // La spec no fija texto para `canceled` (se fija aquí): la barra lo muestra como estado, no como alerta.
  canceled: "Se canceló la captura.",
  // Plazo del servidor agotado (distinto de «Cancelar»: la persona no la pidió).
  timeout: "La captura tardó demasiado y se detuvo. Vuelve a intentarlo o captura lo visible.",
  // La vista, el destino o la página cambiaron mientras se capturaba: nada se insertó (no es una cancelación de la persona).
  stale: "La captura se detuvo porque la página de origen o el destino cambió. Revisa la selección antes de importar.",
  disconnected: "Se perdió la conexión con el servidor; la captura se canceló.",
  // Frame web del lienzo sin vista integrada: el servidor no abre una ventana de Chrome aparte.
  noEmbed: "Esta ventana no puede mostrar la web dentro del lienzo.",
});

/** Propuesta de página parcial cerrada por el servidor (se fija aquí). */
export const CAPTURE_PROPOSAL_EXPIRED = "El tiempo para decidir terminó y no se importó nada. Vuelve a importar la página.";
export const CAPTURE_PROPOSAL_STALE = "La página de origen o el destino cambió y no se importó nada. Revisa la selección y vuelve a importar.";

/** Texto fijo de un código, o `null` si no se enseña (`notOwner`) o lo pone el servidor (`chromeMissing`). */
export function captureCopyOf(code: CaptureErrorCode): string | null {
  return code === "notOwner" || code === "chromeMissing" ? null : CAPTURE_ERROR_MESSAGES[code];
}

/** Estado `crashed` de la barra y su botón. */
export const CAPTURE_CRASHED_MESSAGE = "El navegador de captura se cerró de forma inesperada.";
export const CAPTURE_CLOSED_MESSAGE = "El navegador se cerró";
export const CAPTURE_REOPEN_LABEL = "Abrir de nuevo";

/** Avisos de bloqueo de red (D11). */
export const CAPTURE_BLOCK_MESSAGES: Readonly<Record<CaptureBlockKind, string>> = Object.freeze({
  jav: "Jav bloqueó una dirección: es la del propio Jav Design.",
  other: "Jav bloqueó una dirección no permitida.",
});

/** Avisos de una captura correcta (van, como texto, en `warnings` del resumen). Catálogo cerrado. */
export type CaptureWarningCode = "lazyForced" | "imageTooLarge";
export const CAPTURE_WARNING_CODES: readonly CaptureWarningCode[] = Object.freeze(["lazyForced", "imageTooLarge"]);
export const CAPTURE_WARNINGS: Readonly<Record<CaptureWarningCode, string>> = Object.freeze({
  lazyForced: "Se cargaron las imágenes diferidas de la página para capturarla entera.",
  imageTooLarge: "Algunas imágenes eran demasiado grandes y quedaron como marcadores.",
});
