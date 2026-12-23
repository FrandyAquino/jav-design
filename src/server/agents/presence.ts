import { randomUUID } from "node:crypto";
import { treeIndex, PAGE_OWNER } from "../../core/model/treeIndex.ts";
import { expandInstance } from "../../core/render/resolve.ts";
import type { BeginRead } from "../api/readPresence.ts";
import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import { SCAN_TIMEOUT_MS, SCAN_RESULT_MS, MAX_PRESENCE_ENTRIES, PRESENCE_READ_MS, PRESENCE_WRITE_MS, presenceKey, presenceSessionId, type PresenceEntry } from "../../core/editorProtocol.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { pageOf, resolvePage } from "../../core/model/pages.ts";
import type { DocStore } from "../storage/documents.ts";
export type { PresenceEntry } from "../../core/editorProtocol.ts";

// ── Presencia de agentes: qué hace cada uno y sobre qué nodos (para verlos trabajar en vivo) ──

/** Método RPC → acción que ve el usuario. Los que no están aquí no generan presencia. */
const ACTIONS: Record<string, string> = {
  getState: "Orientándose",
  guidelines: "Leyendo guías",
  getNodes: "Mirando",
  searchNodes: "Buscando",
  getVariables: "Revisando variables",
  setVariables: "Ajustando variables",
  screenshot: "Capturando",
  findSpace: "Buscando sitio",
  batch: "Diseñando",
  importKit: "Importando kit",
  exportReact: "Exportando",
  exportHtml: "Exportando",
  exportImage: "Exportando",
  exportCode: "Exportando",
  exportPresentation: "Exportando presentación",
  undo: "Deshaciendo",
  redo: "Rehaciendo",
  importDocument: "Importando documento",
  listIcons: "Buscando iconos",
};

/** Acciones de lectura: el editor las muestra escaneando los frames que mira el agente. */
const READ_ACTIONS = new Set(["Mirando", "Capturando", "Buscando"]);
/** Frames marcados como máximo por llamada (una captura de página puede tener muchas raíces). */
export const MAX_PRESENCE_FRAMES = 12;

export const hasPresenceAction = (method: string): boolean => Object.hasOwn(ACTIONS, method);

/** El índice pertenece al snapshot autorizado. Nunca consultar de nuevo el documento activo al terminar. */
export function scanTargets(doc: JavDocument, ids: readonly string[]) {
  const targets = new Map<string, { frameId: string; pageId: string }>();
  const nodeIds = new Set<string>();
  let pageId: string | undefined;
  if (!ids.length) return { nodeIds: [], frameTargets: [], frameIds: [], frameId: undefined, pageId };
  const index = treeIndex(doc);
  const instances = new Map<string, Set<string>>();
  for (const id of ids.slice(0, 40)) {
    if (typeof id !== "string" || !id || nodeIds.has(id)) continue;
    const base = id.split("/")[0]!;
    let node = index.node(base);
    if (!node) continue;
    if (base !== id) {
      if (node.type !== "instance") continue;
      let visible = instances.get(base);
      if (!visible) {
        visible = new Set();
        const expanded = expandInstance(doc, node, 0, { component: id => index.node(id) });
        if (expanded) visibleInside(expanded, visible);
        instances.set(base, visible);
      }
      if (!visible.has(id)) continue;
    }
    let frameId: string | undefined;
    while (node && node.visible !== false && !node.note) {
      if (node.type === "frame" || node.type === "instance") frameId = node.id;
      const owner = index.owner(node.id);
      if (!owner) break;
      if (owner.startsWith(PAGE_OWNER)) {
        const page = owner.slice(PAGE_OWNER.length);
        pageId ??= page;
        nodeIds.add(id);
        if (frameId && targets.size < MAX_PRESENCE_FRAMES) targets.set(frameId, { frameId, pageId: page });
        break;
      }
      node = index.node(owner);
    }
  }
  const frameTargets = [...targets.values()];
  const frameIds = [...targets.keys()];
  return { nodeIds: [...nodeIds], frameTargets, frameIds, frameId: frameIds[0], pageId: frameTargets[0]?.pageId ?? pageId };
}

function visibleInside(node: JavNode, ids: Set<string>) {
  if (node.visible === false || node.note) return;
  ids.add(node.id);
  for (const child of node.children ?? []) visibleInside(child, ids);
}

function roots(doc: JavDocument, pageId: string | undefined, framesOnly: boolean) {
  const ids: string[] = [];
  for (const n of doc.pages.find(page => page.id === pageId)?.children ?? []) {
    if (n.visible === false || n.note || (framesOnly && n.type !== "frame" && n.type !== "instance")) continue;
    ids.push(n.id);
    if (ids.length >= 40) break;
  }
  return ids;
}

export function presenceFrames(doc: JavDocument, ids: readonly string[], capturePageId?: string) {
  return scanTargets(doc, ids.length ? ids : roots(doc, capturePageId, true)).frameIds;
}

function resultIds(result: unknown) {
  if (!result || typeof result !== "object") return;
  const rows = "results" in result ? result.results : "nodes" in result ? result.nodes : undefined;
  if (!Array.isArray(rows)) return;
  return rows.slice(0, 40).flatMap((row: unknown) =>
    row && typeof row === "object" && "id" in row && typeof row.id === "string" && !("error" in row) ? [row.id] : []);
}

interface ScanHooks {
  publish(entry: PresenceEntry, legacy?: PresenceEntry): void;
  team?(agent: string, method: string, docId: string, nodeIds: string[], ref?: string): ((ids?: string[]) => void) | undefined;
}

const completed = { getNodes: "Lectura completada", searchNodes: "Búsqueda completada", screenshot: "Captura completada" };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);

/** Traduce cada llamada RPC de un agente en una entrada de presencia y la publica con `emit`. */
export function createPresenceReporter(store: DocStore, emit: (entry: PresenceEntry) => void, hooks?: ScanHooks) {
  const reservations = new Map<string, { expiry: number; active: number; deadline: number }>();
  /** Página donde trabaja el agente: la del primer nodo que toca; si no, la del parámetro `page`; si no, la activa. */
  async function pageFor(docId: string, params: Record<string, unknown>, nodeIds: string[]): Promise<string | undefined> {
    try {
      const doc = await store.get(docId);
      for (const id of nodeIds) {
        const page = pageOf(doc, id);
        if (page) return page.id;
      }
      if (typeof params.page === "string" && params.page) {
        const page = resolvePage(doc, params.page);
        if (page) return page.id;
      }
      return store.activePage(docId) || undefined;
    } catch {
      return undefined;
    }
  }

  const reserve = (key: string, expiresAt?: number) => {
    const now = Date.now();
    for (const [id, r] of reservations) {
      if (r.expiry <= now && (!r.active || r.deadline <= now)) reservations.delete(id);
    }
    if (!reservations.has(key) && reservations.size >= MAX_PRESENCE_ENTRIES) return;
    const r = reservations.get(key) ?? { expiry: 0, active: 0, deadline: 0 };
    if (expiresAt !== undefined) r.expiry = expiresAt;
    else { r.active++; r.deadline = now + SCAN_TIMEOUT_MS; }
    reservations.set(key, r);
    return r;
  };

  const beginRead: BeginRead = (method, params, { doc, docId, pageId, ids, teamRef }) => {
    const agent = typeof params.agent === "string" ? params.agent.slice(0, 60) : "";
    if (!agent || agent === EDITOR_SIGNATURE || !hooks) return;
    const sessionId = params.chat === true ? undefined : presenceSessionId(params.presenceSessionId);
    const initial = scanTargets(doc, ids.length || method === "searchNodes" ? ids : roots(doc, pageId, method === "screenshot"));
    const finishTeam = params.chat === true ? hooks.team?.(agent, method, docId, initial.nodeIds, teamRef) : undefined;
    const id = randomUUID();
    const identity = { agent, sessionId, docId };
    const key = presenceKey(identity);
    const reservation = finishTeam ? undefined : reserve(key);
    if (!finishTeam) {
      if (!reservation) return;
      hooks.publish({ ...identity, ...initial, pageId: initial.pageId ?? pageId, action: ACTIONS[method],
        reading: true, scan: { id, method, phase: "start" }, expiresAt: Date.now() + SCAN_TIMEOUT_MS });
    }
    return (phase, result) => {
      const success = phase === "done";
      if (reservation) {
        reservation.active--;
        reservation.expiry = Math.max(reservation.expiry, Date.now() + (success ? PRESENCE_READ_MS : SCAN_RESULT_MS));
      }
      // getNodes ya resolvió sus ids contra el mismo snapshot. Solo la búsqueda descubre destinos al acabar.
      const found = success && method === "searchNodes" ? resultIds(result) : undefined;
      const target = !success ? { frameIds: [], frameTargets: [], nodeIds: [], pageId, frameId: undefined }
        : found ? scanTargets(doc, found) : initial;
      if (finishTeam) return finishTeam(success ? target.nodeIds : undefined);
      const total = result && typeof result === "object" && "total" in result ? result.total : undefined;
      const action = phase === "error" ? "Lectura fallida" : phase === "cancelled" ? "Lectura cancelada"
        : method === "searchNodes" && typeof total === "number"
          ? total === 0 ? "Sin coincidencias" : total === 1 ? "1 coincidencia" : `${total} coincidencias`
          : completed[method];
      const base = { ...identity, ...target, pageId: target.pageId ?? pageId };
      hooks.publish({ ...base, action, reading: false, scan: { id, method, phase }, expiresAt: Date.now() + SCAN_RESULT_MS },
        success ? { ...base, action: ACTIONS[method], reading: true, expiresAt: Date.now() + PRESENCE_READ_MS } : undefined);
    };
  };

  async function report(method: string, params: Record<string, unknown>, result: unknown, current?: () => boolean) {
    const agent = typeof params.agent === "string" ? params.agent.slice(0, 60) : null;
    const action = ACTIONS[method];
    if (hooks && READ_ACTIONS.has(action)) return;
    // "Tú" es el propio editor: no se pinta un cursor para el usuario.
    if (!agent || agent === EDITOR_SIGNATURE || !hasPresenceAction(method)) return;
    if (result && typeof result === "object" && "unchanged" in result && result.unchanged === true) return;
    const changed = result && typeof result === "object"
      ? "effectiveChanged" in result ? strings(result.effectiveChanged)
        : "changed" in result ? strings(result.changed) : []
      : [];
    const nodeIds = [...new Set([...strings(params.ids), ...strings(params.id), ...changed, ...(resultIds(result) ?? [])])].slice(0, 40);
    const detail = typeof params.intent === "string" ? params.intent : typeof params.query === "string" ? params.query : undefined;
    const docId = typeof params.docId === "string" && params.docId ? params.docId : store.active;
    const reading = READ_ACTIONS.has(action);
    const pageId = await pageFor(docId, params, nodeIds);
    let frameIds: string[] = [];
    let checked = nodeIds;
    try {
      const doc = await store.get(docId);
      if (current) {
        const targets = scanTargets(doc, nodeIds);
        frameIds = targets.frameIds;
        checked = targets.nodeIds;
      } else frameIds = presenceFrames(doc, nodeIds, method === "screenshot" ? pageId : undefined);
    } catch {
      if (current) return;
    }
    if (current && !current()) return;
    const sessionId = params.chat === true ? undefined : presenceSessionId(params.presenceSessionId);
    const key = presenceKey({ agent, sessionId });
    const expiresAt = Date.now() + (reading ? PRESENCE_READ_MS : PRESENCE_WRITE_MS);
    if (!reserve(key, expiresAt)) return;
    emit({
      ...(sessionId ? { sessionId } : {}),
      agent, action, frameId: frameIds[0], frameIds, reading, expiresAt,
      detail: detail?.slice(0, 80), nodeIds: checked, docId, pageId,
    });
  }
  return Object.assign(report, { beginRead });
}
