import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import { locate } from "../../core/model/tree.ts";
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

export interface PresenceEntry {
  agent: string;
  action: string;
  detail?: string;
  nodeIds: string[];
  docId: string;
  pageId?: string;
  frameId?: string;
  expiresAt?: number;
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
    let frameId:string|undefined;
    try{const doc=await store.get(docId);let found=nodeIds.length?locate(doc,nodeIds[0]):null;while(found){if(found.node.type==='frame')frameId=found.node.id;found=found.parent?locate(doc,found.parent.id):null;}}catch{/* El documento puede haberse cerrado. */}
    emit({ agent, action, frameId, expiresAt:Date.now()+15000, detail: detail?.slice(0, 80), nodeIds, docId, pageId: await pageFor(docId, params, nodeIds) });
  };
}
