/**
 * Chrome real para las pruebas que lo lanzan. `npm test` es unitario: sin navegador estas pruebas se saltan con su
 * motivo (CI instala una versión fija y rechaza esas omisiones). Dentro del sandbox de la fábrica Chrome existe pero no puede ARRANCAR
 * (aborta con LaunchServices vetado, `scripts/factory/sandbox.ts`): el sandbox lo declara con
 * `JAV_FACTORY_SANDBOX=1` y se saltan también, con ese motivo. Un fallo de Chrome fuera de esos dos casos sigue
 * siendo un fallo: aquí no se sondea el arranque ni se traga ningún error.
 */
import { findChrome } from "../../src/server/web/chrome.ts";

export const FACTORY_SANDBOX_SKIP = "Chrome no arranca dentro del sandbox de la fábrica (JAV_FACTORY_SANDBOX=1); se acredita en CI";

export function realChrome(env: NodeJS.ProcessEnv = process.env): { path: string | null; skip: string | false } {
  const path = findChrome(env, process.platform);
  if (!path) return { path: null, skip: "sin Chrome" };
  if (env.JAV_FACTORY_SANDBOX === "1") return { path: null, skip: FACTORY_SANDBOX_SKIP };
  return { path, skip: false };
}
