import type { ChatItem, ChatThread, CheckpointInfo } from "../../../core/agents/chat.ts";

/**
 * Lógica pura de la barra del punto de control (spec 022 · D7): dónde va cada barra, si se puede deshacer y por
 * qué no, y los textos del resultado. `CheckpointBar.tsx` solo pinta y conecta.
 */

/** Solo los últimos encargos de cada conversación tienen barra (el servidor ya guarda como mucho 3). */
export const MAX_CHECKPOINT_BARS = 3;
/** Nombres que lista el `data-tip` de conflictos antes de «y N más». */
export const MAX_CONFLICT_NAMES = 5;

/** Conflicto de un deshacer: capa que se quedó como estaba (`reason` ya viene en español del servidor). */
export interface ConflictInfo {
  id: string;
  name: string;
  reason: string;
}

/** Unidades tocadas; si el servidor algún día desglosa `nodes`/`variables`, se usa el desglose. */
type Counted = Pick<CheckpointInfo, "changed"> & { nodes?: number; variables?: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** «12 capas», «1 capa», «3 variables», «12 capas y 3 variables». «capas» cuenta nodos. */
export function changedText(cp: Counted): string {
  const nodes = typeof cp.nodes === "number" ? cp.nodes : null;
  const vars = typeof cp.variables === "number" ? cp.variables : null;
  if (nodes !== null || vars !== null) {
    const parts = [nodes ? plural(nodes, "capa", "capas") : "", vars ? plural(vars, "variable", "variables") : ""].filter(Boolean);
    if (parts.length) return parts.join(" y ");
  }
  return plural(cp.changed, "capa", "capas");
}

const nameOf = (thread: Pick<ChatThread, "agentName">) => thread.agentName || "el agente";
/** Con mayúscula para empezar frase: «Nova», «El agente». */
const NameOf = (thread: Pick<ChatThread, "agentName">) => thread.agentName || "El agente";

/** «Deshacer lo que hizo Nova». */
export const revertLabel = (thread: Pick<ChatThread, "agentName">) => `Deshacer lo que hizo ${nameOf(thread)}`;

/** «Nova cambió 12 capas en este encargo». */
export const changedLine = (thread: Pick<ChatThread, "agentName">, cp: Counted) => `${NameOf(thread)} cambió ${changedText(cp)} en este encargo`;

/**
 * Barras que se pintan y el `ChatItem` tras el que va cada una: el último mensaje del encargo (desde el mensaje que
 * lo abrió hasta el siguiente de la persona). Sin cambios y sin `tooBig` no hay barra (nada que mostrar); solo los
 * `MAX_CHECKPOINT_BARS` más recientes. Un encargo que tocó dos documentos tiene dos barras seguidas.
 */
export function checkpointAnchors(items: ChatItem[], checkpoints: CheckpointInfo[] | undefined): Map<number, CheckpointInfo[]> {
  const out = new Map<number, CheckpointInfo[]>();
  if (!checkpoints?.length) return out;
  const present = new Set(items.map((i) => i.id));
  const shown = checkpoints.filter((cp) => cp.state !== "open" && (cp.changed > 0 || cp.tooBig) && present.has(cp.itemId));
  const recentItems = [...new Set(shown.map((cp) => cp.itemId))].sort((a, b) => a - b).slice(-MAX_CHECKPOINT_BARS);
  const keep = new Set(recentItems);
  for (const cp of shown) {
    if (!keep.has(cp.itemId)) continue;
    const start = items.findIndex((i) => i.id === cp.itemId);
    if (start < 0) continue;
    let anchor = items[start]!.id;
    for (let k = start + 1; k < items.length; k++) {
      const it = items[k]!;
      if (it.kind === "user") break;
      anchor = it.id;
    }
    const list = out.get(anchor);
    if (list) list.push(cp);
    else out.set(anchor, [cp]);
  }
  return out;
}

export interface BlockContext {
  /** El hilo está trabajando (o su encargo sigue abierto). */
  running: boolean;
  /** Documento abierto en el editor. */
  activeDocId: string;
  connected: boolean;
  /** Ya hay un `agent:revert` en vuelo para este punto. */
  pending: boolean;
}

/**
 * Motivo por el que «Deshacer lo que hizo Nova» no se puede usar ahora, o null si se puede. El orden importa: lo
 * definitivo (ya deshecho, demasiado grande, nada) antes que lo pasajero (trabajando, otro documento, conexión).
 */
export function revertBlock(thread: Pick<ChatThread, "agentName">, cp: CheckpointInfo, ctx: BlockContext): string | null {
  if (cp.state === "reverted") return "Ya deshiciste este encargo";
  if (cp.tooBig) return "Este encargo cambió demasiadas capas para deshacerlo de golpe; usa ⌘Z";
  if (cp.changed <= 0) return "Este encargo no cambió nada que deshacer";
  if (ctx.pending) return "Deshaciendo…";
  if (ctx.running || cp.state === "open") return `Detén a ${nameOf(thread)} para deshacer su trabajo`;
  if (!ctx.connected) return "Sin conexión";
  if (cp.docId !== ctx.activeDocId) return `Abre «${cp.docName || "el documento"}» para deshacer este encargo`;
  return null;
}

/** Nombres y motivos de los conflictos, uno por línea, hasta `MAX_CONFLICT_NAMES` y «y N más». */
export function conflictTip(conflicts: ConflictInfo[]): string | null {
  if (!conflicts.length) return null;
  const lines = conflicts.slice(0, MAX_CONFLICT_NAMES).map((c) => `${c.name || c.id}: ${c.reason}`);
  const more = conflicts.length - MAX_CONFLICT_NAMES;
  if (more > 0) lines.push(`y ${more} más`);
  return lines.join("\n");
}

/** Texto de la barra ya deshecha: «Deshecho · 12 capas» o «Deshecho · 2 capas se quedaron como estaban». */
export function revertedLine(cp: Counted, conflicts: ConflictInfo[] | null): string {
  const n = conflicts?.length ?? 0;
  if (n > 0) return `Deshecho · ${plural(n, "capa", "capas")} ${n === 1 ? "se quedó como estaba" : "se quedaron como estaban"}`;
  return `Deshecho · ${changedText(cp)}`;
}

/** Aviso tras deshacer: «Deshiciste lo que hizo Nova (12 capas)» o «… salvo 2 capas que cambiaron después». */
export function revertToast(thread: Pick<ChatThread, "agentName">, cp: Counted, result: { conflicts: ConflictInfo[] }): string {
  const n = result.conflicts.length;
  const base = `Deshiciste lo que hizo ${nameOf(thread)}`;
  if (n > 0) return `${base} salvo ${plural(n, "capa", "capas")} que ${n === 1 ? "cambió" : "cambiaron"} después`;
  return `${base} (${changedText(cp)})`;
}
