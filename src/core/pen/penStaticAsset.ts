import { isObj, type PenObj } from "./penShared.ts";

/** PNG opcional aportado por la persona. Nunca se abre una ruta ni se ejecuta código de Pen. */
export function penStaticAsset(raw: PenObj): string | undefined {
  if (typeof raw.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(raw.id)) return;
  if (raw.type === "script" && raw.width !== undefined && raw.height !== undefined) return `${raw.id}.png`;
  if (isObj(raw.fill) && raw.fill.type === "shader" && raw.fill.enabled !== false &&
    (raw.type === "frame" || raw.type === "variants" || raw.type === "rectangle")) return `${raw.id}.background.png`;
}
