/**
 * Resumen humano de un grupo de herramientas («Dibujó 42 capas · 3 capturas · 18 s») y del paso en curso
 * («Dibujando la cabecera…»). Puro: lo pinta `ToolGroup` y la línea de trabajo de la conversación.
 */
import { toolLabel, type ChatItem } from "../../../core/agents/chat.ts";
import { formatElapsed } from "./elapsed.ts";

const WRITE = new Set(["jav_batch_design", "jav_set_variables", "jav_import_kit", "jav_apply_style", "jav_copy_nodes", "jav_library"]);
const SHOT = new Set(["jav_screenshot", "jav_export_image", "jav_preview_design"]);
const READ = new Set(["jav_get_state", "jav_get_nodes", "jav_search_nodes", "jav_get_variables", "jav_get_guidelines", "jav_get_reference", "jav_find_space", "jav_list_kits", "jav_list_fonts", "jav_list_documents", "jav_list_libraries", "jav_audit"]);

/** Capas u ops que dice el texto de una herramienta de diseño («Cabecera · 12 ops», «Dibujando… 12 capas»). */
function sizeOf(text: string): { layers: number; ops: number } {
  const layers = /(\d+)\s+capas?\b/i.exec(text);
  if (layers) return { layers: Number(layers[1]), ops: 0 };
  const ops = /(\d+)\s+ops?\b/i.exec(text);
  return { layers: 0, ops: ops ? Number(ops[1]) : 0 };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Segundos entre el primer y el último paso (o ahora si sigue alguno en marcha). null sin fechas legibles. */
export function toolSeconds(items: readonly ChatItem[], now: number = Date.now()): number | null {
  const first = Date.parse(items[0]?.at ?? "");
  if (!Number.isFinite(first)) return null;
  const running = items.some((i) => i.status === "running");
  const end = running ? now : Date.parse(items.at(-1)?.at ?? "");
  if (!Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - first) / 1000));
}

export interface ToolGroupSummary {
  /** «Dibujó 42 capas · 3 capturas»: sin tiempo (va en su propia columna de ancho fijo). */
  line: string;
  running: boolean;
  failed: number;
  unconfirmed: number;
  /** Todos los pasos fallaron: la línea ya lo dice. */
  allFailed: boolean;
}

export function toolGroupSummary(items: readonly ChatItem[]): ToolGroupSummary {
  let layers = 0, ops = 0, writes = 0, shots = 0, reads = 0, other = 0, failed = 0, unconfirmed = 0;
  for (const item of items) {
    const tool = item.tool ?? "";
    if (item.status === "error") failed++;
    if (item.status === "unconfirmed") unconfirmed++;
    if (WRITE.has(tool)) {
      writes++;
      const size = sizeOf(item.text ?? "");
      layers += size.layers;
      ops += size.ops;
    } else if (SHOT.has(tool)) shots++;
    else if (READ.has(tool) || tool.startsWith("jav_get") || tool.startsWith("jav_list")) reads++;
    else other++;
  }
  const parts: string[] = [];
  if (layers) parts.push(`Dibujó ${plural(layers, "capa", "capas")}`);
  else if (ops) parts.push(`Hizo ${plural(ops, "cambio", "cambios")}`);
  else if (writes) parts.push(`Editó ${plural(writes, "vez", "veces")}`);
  if (shots) parts.push(plural(shots, "captura", "capturas"));
  // Las consultas solo se cuentan cuando no hay nada más que contar: la línea cabe a 320 px.
  if (reads && !parts.length) parts.push(`Revisó el documento${reads > 1 ? ` (${reads} consultas)` : ""}`);
  if (other && parts.length < 2) parts.push(plural(other, "paso", "pasos"));
  if (!parts.length) parts.push(plural(items.length, "paso", "pasos"));
  const running = items.some((i) => i.status === "running");
  // Si fallaron todos, eso es lo que hay que leer («2 pasos fallaron»), no «Editó 2 veces · 2 fallaron».
  if (failed === items.length && !running) return { line: failed === 1 ? "Un paso falló" : `${failed} pasos fallaron`, running, failed, unconfirmed, allFailed: true };
  return { line: parts.join(" · "), running, failed, unconfirmed, allFailed: false };
}

const lowerFirst = (s: string) => (s ? s[0]!.toLocaleLowerCase("es") + s.slice(1) : s);
/** Gerundio al principio («Dibujando… 12 capas»): el servidor ya lo escribió en humano. */
const GERUND = /^\p{Lu}\p{Ll}+(?:ando|iendo|yendo)\b/u;

/** Texto del paso en curso: «Dibujando la cabecera…», «Haciendo una captura…». */
export function liveStep(item: Pick<ChatItem, "tool" | "text">): string {
  const text = (item.text ?? "").trim();
  if (GERUND.test(text)) return text;
  const intent = text.split(" · ")[0]!.trim();
  const useful = intent && !/^\d+\s+ops?$/i.test(intent) && !/^[\w/-]{4,}$/.test(intent);
  switch (item.tool) {
    case "jav_batch_design":
      return useful ? `Dibujando ${lowerFirst(intent)}…` : "Dibujando…";
    case "jav_screenshot":
      return "Haciendo una captura…";
    case "jav_set_variables":
      return "Ajustando variables…";
    case "jav_get_state":
    case "jav_get_nodes":
    case "jav_search_nodes":
      return "Mirando el documento…";
    default:
      return `${toolLabel(item.tool)}…`;
  }
}

/** Tiempo para la columna fija: «18s», «1m 5s». */
export const elapsedText = (seconds: number | null) => (seconds === null ? "" : formatElapsed(seconds));
