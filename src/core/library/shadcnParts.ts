import type { JavNode, Shadow } from "../model/types.ts";

/** Piezas compartidas por los archivos del kit shadcn/ui (sombras de Tailwind y constructores de nodos). */

export const SHADOW_XS: Shadow = { x: 0, y: 1, blur: 2, color: "rgba(0,0,0,0.05)" };
export const SHADOW_SM: Shadow = { x: 0, y: 1, blur: 3, color: "rgba(0,0,0,0.1)" };
// `NodeProps.shadow` aún tiene el tipo heredado de una sola sombra; en ejecución acepta la lista (spec 012).
const layers = (list: Shadow[]): Shadow => list as unknown as Shadow;

// `shadow-md` y `shadow-lg` de Tailwind: dos capas con spread negativo.
export const SHADOW_MD = layers([
  { x: 0, y: 4, blur: 6, spread: -1, color: "rgba(0,0,0,0.1)" },
  { x: 0, y: 2, blur: 4, spread: -2, color: "rgba(0,0,0,0.1)" },
]);
export const SHADOW_LG = layers([
  { x: 0, y: 10, blur: 15, spread: -3, color: "rgba(0,0,0,0.1)" },
  { x: 0, y: 4, blur: 6, spread: -4, color: "rgba(0,0,0,0.1)" },
]);

export const t = (id: string, text: string, extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "text",
  name: text.slice(0, 24),
  text,
  fontSize: "$text.size.sm",
  color: "$foreground",
  lineHeight: 1.43,
  ...extra,
});

export const section = (id: string, title: string, children: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name: title,
  width: "fill",
  layout: "vertical",
  gap: 12,
  children: [t(`${id}-t`, title, { fontSize: "$text.size.xs", fontWeight: "$text.weight.medium", color: "$muted-foreground" }), ...children],
});

export const row = (id: string, children: JavNode[]): JavNode => ({ id, type: "frame", layout: "horizontal", align: "center", gap: 12, wrap: true, width: "fill", children });
