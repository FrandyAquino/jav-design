/**
 * Argumentos con los que `scripts/smoke-desktop-packaged.ts` lanza el artefacto nativo (puro, probado en
 * tests/scripts/desktopSmokeArgs.test.ts).
 *
 * macOS: `--use-mock-keychain`. La app empaquetada lleva el fusible `EnableCookieEncryption`, así que Chromium pide
 * al llavero de inicio de sesión la clave «Jav Design Safe Storage» antes de la primera petición de red. Cada
 * `package-desktop.ts` firma ad hoc con otro cdhash: el elemento que creó una compilación anterior ya no confía en
 * el binario nuevo y macOS abre un diálogo modal que bloquea el hilo principal; la navegación inicial se queda sin
 * confirmar (`about:blank`) y la prueba no puede terminar sola. Con el llavero simulado la prueba ni lee ni crea
 * nada en el llavero real de la persona (mismo criterio que documentos, perfil y privados temporales); el fusible y
 * el comportamiento de la app instalada no cambian.
 */
import type { DesktopOs } from "./desktop-config.ts";

export function nativeSmokeArgs(os: DesktopOs, cdpPort: number, extra: readonly string[] = []): string[] {
  return [`--remote-debugging-port=${cdpPort}`, ...(os === "mac" ? ["--use-mock-keychain"] : []), ...extra];
}
