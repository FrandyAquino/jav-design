import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { pageOf, resolvePage } from "../../core/model/pages.ts";
import type { DocStore } from "../storage/documents.ts";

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
/** Una lectura escanea unos segundos; una edición deja su marca más tiempo. */
const READ_MS = 8000;
const WRITE_MS = 15000;
/** Frames marcados como máximo por llamada (una captura de página puede tener muchas raíces). */
export const MAX_PRESENCE_FRAMES = 12;

export interface PresenceEntry {
  agent: string;
  action: string;
  detail?: string;
  nodeIds: string[];
  docId: string;
  pageId?: string;
  /** Primer frame de `frameIds` (compatibilidad con clientes que solo leen uno). */
  frameId?: string;
  /** Frame exterior de cada nodo tocado o mirado, sin repetir. */
  frameIds?: string[];
  /** `true` si el agente está leyendo (mirar, capturar, buscar), no editando. */
  reading?: boolean;
  expiresAt?: number;
}

/**
 * Frame más exterior que contiene cada id (el que el usuario reconoce como «la pantalla»). Sin ids y
 * capturando, las raíces frame visibles de la página: una captura de página las mira todas.
 */
export function presenceFrames(doc: JavDocument, nodeIds: readonly string[], capturePageId?: string): string[] {
  const wanted = new Set(nodeIds);
  const out: string[] = [];
  const add = (id: string) => {
    if (out.length < MAX_PRESENCE_FRAMES && !out.includes(id)) out.push(id);
  };
  if (wanted.size) {
    for (const page of doc.pages) {
      for (const root of page.children) {
        // Frame exterior en el camino a cada id buscado: el primero que se encuentra al bajar desde la raíz.
        const visit = (node: typeof root, outer: string | undefined) => {
          const frame = outer ?? (node.type === "frame" ? node.id : undefined);
          if (wanted.has(node.id) && frame) add(frame);
          node.children?.forEach((c) => visit(c, frame));
        };
        visit(root, undefined);
      }
    }
    return out;
  }
  const page = capturePageId ? doc.pages.find((p) => p.id === capturePageId) : undefined;
  for (const root of page?.children ?? []) if (root.type === "frame" && root.visible !== false && !root.note) add(root.id);
  return out;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);

/** Traduce cada llamada RPC de un agente en una entrada de presencia y la publica con `emit`. */
export function createPresenceReporter(store: DocStore, emit: (entry: PresenceEntry) => void) {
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

  return async function report(method: string, params: Record<string, unknown>, result: unknown) {
    const agent = typeof params.agent === "string" ? params.agent.slice(0, 60) : null;
    const action = ACTIONS[method];
    // "Tú" es el propio editor: no se pinta un cursor para el usuario.
    if (!agent || agent === EDITOR_SIGNATURE || !action) return;
    if (result && typeof result === "object" && "unchanged" in result && result.unchanged === true) return;
    const changed = result && typeof result === "object"
      ? "effectiveChanged" in result ? strings(result.effectiveChanged)
        : "changed" in result ? strings(result.changed) : []
      : [];
    const nodeIds = [...new Set([...strings(params.ids), ...strings(params.id), ...changed])].slice(0, 40);
    const detail = typeof params.intent === "string" ? params.intent : typeof params.query === "string" ? params.query : undefined;
    const docId = typeof params.docId === "string" && params.docId ? params.docId : store.active;
    const reading = READ_ACTIONS.has(action);
    const pageId = await pageFor(docId, params, nodeIds);
    let frameIds: string[] = [];
    try {
      frameIds = presenceFrames(await store.get(docId), nodeIds, method === "screenshot" ? pageId : undefined);
    } catch {
      /* El documento puede haberse cerrado. */
    }
    emit({
      agent, action, frameId: frameIds[0], frameIds, reading,
      expiresAt: Date.now() + (reading ? READ_MS : WRITE_MS),
      detail: detail?.slice(0, 80), nodeIds, docId, pageId,
    });
  };
}
