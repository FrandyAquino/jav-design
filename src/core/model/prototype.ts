import { z } from "zod";
import { isNodeIdParam } from "./safe.ts";
import { walk } from "./tree.ts";
import type { JavDocument, JavNode } from "./types.ts";

export const PrototypeLinkSchema = z.object({
  trigger: z.enum(["click", "hover", "afterDelay"]),
  action: z.enum(["navigate", "overlay", "back"]),
  targetId: z.string().refine(isNodeIdParam, "prototype: id inválido").optional(),
  delayMs: z.number().int().min(100).max(60000).optional(),
}).strict().refine((v) => (v.action === "back" ? v.targetId === undefined : v.targetId !== undefined)
  && (v.trigger === "afterDelay" ? v.delayMs !== undefined : v.delayMs === undefined), "prototype: combinación inválida");
export const PrototypeLinksSchema = z.array(PrototypeLinkSchema).max(3).refine(
  (v) => new Set(v.map((l) => l.trigger)).size === v.length, "prototype: solo un enlace por evento");
export type PrototypeLink = z.infer<typeof PrototypeLinkSchema>;

export function prototypeFrames(doc: JavDocument): JavNode[] {
  return (Array.isArray(doc.pages) ? doc.pages : []).flatMap((p) => (Array.isArray(p?.children) ? p.children : []).filter((n) => n && n.type === "frame" && n.visible !== false && !n.note));
}
export function prototypeSources(doc: JavDocument): Set<string> {
  const ids = new Set<string>();
  for (const root of prototypeFrames(doc)) walk([root], (n) => { ids.add(n.id); });
  return ids;
}
export const prototypeSource = (doc: JavDocument, id: string): boolean => prototypeSources(doc).has(id);
/** Check newly written references against the final batch; old broken links remain repairable. */
export function prototypeBatchProblem(before: JavDocument, after: JavDocument): string | null {
  const linked: JavNode[] = [];
  for (const page of after.pages) walk(page.children, (n) => { if (n.prototype?.length) linked.push(n); });
  // Most editing batches have no prototype links. Do not allocate two full
  // document indexes until a reference actually needs validation.
  if (!linked.length) return null;
  const targets = new Set(prototypeFrames(after).map((n) => n.id));
  const sources = prototypeSources(after), previous = new Map<string, JavNode>();
  for (const page of before.pages) walk(page.children, (n) => { previous.set(n.id, n); });
  let problem: string | null = null;
  for (const n of linked) {
    if (!sources.has(n.id)) problem ??= `prototype: origen ${n.id} fuera de un frame raíz visible`;
    const old = previous.get(n.id)?.prototype ?? [];
    for (const link of n.prototype!) {
      if (old.some((l) => JSON.stringify(l) === JSON.stringify(link))) continue;
      if (link.targetId && !targets.has(link.targetId)) problem ??= `prototype: destino ${link.targetId} no es un frame raíz visible`;
    }
  }
  return problem;
}
/** Copy only the closed graph; external links are removed even within the same document. */
export function remapPrototype(nodes: JavNode[], ids: ReadonlyMap<string, string>): void {
  walk(nodes, (n) => {
    if (!n.prototype) return;
    n.prototype = n.prototype.flatMap((l) => l.action === "back" ? [{ ...l }] : ids.has(l.targetId!) ? [{ ...l, targetId: ids.get(l.targetId!)! }] : []);
    if (!n.prototype.length) delete n.prototype;
  });
}
export interface PrototypeState { base: string; overlays: string[]; history: { base: string; overlays: string[] }[] }
export const prototypeStart = (_doc: JavDocument, id: string): PrototypeState => ({ base: id, overlays: [], history: [] });
export const activePrototypeFrame = (s: PrototypeState): string => s.overlays.at(-1) ?? s.base;
export function prototypeStep(doc: JavDocument, state: PrototypeState, link: PrototypeLink): PrototypeState {
  if (link.action === "back") {
    const prev = state.history.at(-1);
    return prev ? { ...prev, history: state.history.slice(0, -1) } : state;
  }
  if (!prototypeFrames(doc).some((n) => n.id === link.targetId)) return state;
  if (link.action === "overlay" && state.overlays.length >= 16) return state;
  const history = [...state.history, { base: state.base, overlays: state.overlays }].slice(-100);
  return link.action === "navigate" ? { base: link.targetId!, overlays: [], history }
    : { base: state.base, overlays: [...state.overlays, link.targetId!], history };
}
/** In tree order; hidden subtrees and virtual component descendants are never hotspots. */
export function prototypeHotspots(doc: JavDocument, frame: string): JavNode[] {
  const root = prototypeFrames(doc).find((n) => n.id === frame), out: JavNode[] = [];
  const visit = (n: JavNode) => {
    if (n.visible === false) return;
    if (n.prototype?.length) out.push(n);
    for (const c of n.children ?? []) visit(c);
  };
  if (root) visit(root);
  return out;
}

/** Frame de inicio como Jugar y la descarga: el frame raíz seleccionado o el primero visible de la página. */
export function prototypeStartFrame(doc: JavDocument, selection: readonly string[], pageId: string | null): JavNode | null {
  const frames = prototypeFrames(doc), page = doc.pages.find((p) => p.id === pageId);
  return frames.find((n) => n.id === selection[0]) ?? frames.find((n) => page?.children.includes(n)) ?? null;
}

