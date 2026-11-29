import { AGENT_CAPTURE_LIMITS } from "../../core/agents/toolLimits.ts";

/** Capa medida por el editor y validada por el servidor (`captureLayoutOf`). Módulo ligero: lo importa el MCP. */
export interface CaptureLayer { id: string; name?: string; type: string; x: number; y: number; width: number; height: number; flags?: string[] }

/** Texto compacto de las capas medidas, para el MCP (≤ `layoutChars`). */
export function captureLayoutText(layers: readonly CaptureLayer[]): string {
  if (!layers.length) return "";
  const lines = ["Capas medidas (px de imagen; outside = fuera del nodo, clipped = recortada, overflow = su contenido no cabe, scrollable = desplazable a propósito):"];
  let used = lines[0].length;
  let shown = 0;
  for (const l of layers) {
    const line = `- ${l.id}${l.name ? ` «${l.name}»` : ""} ${l.type} ${l.x},${l.y} ${l.width}×${l.height}${l.flags?.length ? ` [${l.flags.join(", ")}]` : ""}`;
    if (used + line.length + 1 > AGENT_CAPTURE_LIMITS.layoutChars - 40) break;
    lines.push(line); used += line.length + 1; shown++;
  }
  if (shown < layers.length) lines.push(`… y ${layers.length - shown} más (usa jav_get_nodes)`);
  return lines.join("\n");
}
