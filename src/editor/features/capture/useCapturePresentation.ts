import { useSyncExternalStore } from "react";
import { getCapture, subscribeCapture } from "../../state/capture.ts";
import { capturePresentation, isNativeShell, type CapturePresentation } from "./captureBarModel.ts";

const native = isNativeShell(typeof navigator === "undefined" ? undefined : navigator.userAgent);

/** Una sola lectura de «qué se pinta» para la barra flotante y el lateral: ninguna de las dos decide por su cuenta. */
export function useCapturePresentation(): CapturePresentation {
  return useSyncExternalStore(subscribeCapture, () => capturePresentation(getCapture(), native));
}
