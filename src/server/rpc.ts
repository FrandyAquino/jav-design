import { exportHtml } from "../core/exportHtml.ts";
import { cloneDocumentData } from "../core/clone.ts";
import { exportReact } from "../core/exportReact.ts";
import { importKit, kitById, KITS } from "../core/kits/index.ts";
import { describeBatch } from "../core/batchReport.ts";
import { applyOps, type Op } from "../core/ops.ts";
import { parseVariable, reservedKeyMessage, reservedSegment } from "../core/schema.ts";
import { findResolved } from "../core/resolve.ts";
import { components, locate, truncate, walk } from "../core/tree.ts";
import type { JavNode, Variable } from "../core/types.ts";
import { guidelines } from "./guidelines.ts";
import type { DocStore } from "./store.ts";

export interface EditorBridge {
  connected(): boolean;
  request(type: string, payload: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
}

type Params = Record<string, unknown>;
type Handler = (params: Params) => Promise<unknown>;

const str = (v: unknown, name: string): string => {
  if (typeof v !== "string" || !v) throw new Error(`falta el parámetro "${name}"`);
  return v;
};

/** Línea del feed de actividad: la primera frase del lote, sin ids, y cuántos cambios más hubo. */
function feedSummary(...args: Parameters<typeof describeBatch>): string {
  const [first, ...rest] = describeBatch(args[0], args[1], args[2], { ids: false }).summary;
  if (!first) return "sin cambios";
  return rest.length ? `${first} y ${rest.length === 1 ? "1 cambio más" : `${rest.length} cambios más`}` : first;
}

const sizeOf = (n: JavNode) => ({ width: n.width, height: n.height });

export function createRpc(store: DocStore, bridge: EditorBridge): Record<string, Handler> {
  const docId = (p: Params) => (typeof p.docId === "string" && p.docId ? p.docId : store.active);

  return {
    async health() {
      // instance: id que pone la app de escritorio al lanzar su servidor, para comprobar que responde el suyo.
      return { ok: true, app: "Jav Design", instance: process.env.JAV_INSTANCE_ID ?? null, active: store.active, editorConnected: bridge.connected() };
    },

    async listDocuments() {
      return { active: store.active, documents: await store.list() };
    },

    async openDocument(p) {
      await store.activate(str(p.id, "id"));
      return { active: store.active };
    },

    async createDocument(p) {
      const id = await store.create(str(p.name, "name"), typeof p.template === "string" ? p.template : "blank");
      await store.activate(id);
      return { id, active: id };
    },

    async importDocument(p) {
      const { id, dropped } = await store.importDocument(str(p.content, "content"), str(p.name, "name"));
      await store.activate(id);
      return { id, active: id, dropped };
    },

    async getState(p) {
      const id = docId(p);
      const doc = await store.get(id);
      return {
        document: { id, name: doc.name, updatedAt: doc.meta.updatedAt },
        editorConnected: bridge.connected(),
        selection: id === store.active ? store.selection : [],
        topLevel: doc.children.map((n) => ({
          id: n.id,
          name: n.name,
          type: n.type,
          x: n.x ?? 0,
          y: n.y ?? 0,
          ...sizeOf(n),
          childCount: n.children?.length ?? 0,
        })),
        components: components(doc).map((c) => ({ id: c.id, name: c.name, children: c.children?.map((k) => k.id) })),
        variableCount: Object.keys(doc.variables).length,
      };
    },

    async getNodes(p) {
      const doc = await store.get(docId(p));
      const depth = typeof p.depth === "number" ? p.depth : 2;
      const ids = Array.isArray(p.ids) ? (p.ids as string[]) : null;
      if (!ids?.length) return { nodes: doc.children.map((n) => truncate(n, depth)) };
      return {
        nodes: ids.map((id) => {
          const node = p.resolveInstances ? findResolved(doc, id) : (locate(doc, id)?.node ?? findResolved(doc, id));
          if (!node) return { id, error: "no existe" };
          const located = locate(doc, id);
          return { ...truncate(node, depth), parent: located?.parent?.id ?? null };
        }),
      };
    },

    async searchNodes(p) {
      const doc = await store.get(docId(p));
      const q = str(p.query, "query").toLowerCase();
      const type = typeof p.type === "string" ? p.type : null;
      const hits: { id: string; type: string; name?: string; text?: string; parent: string | null }[] = [];
      walk(doc.children, (n, parent) => {
        if (type && n.type !== type) return;
        const hay = `${n.name ?? ""} ${n.text ?? ""} ${n.id}`.toLowerCase();
        if (hay.includes(q)) hits.push({ id: n.id, type: n.type, name: n.name, text: n.text, parent: parent?.id ?? null });
      });
      return { results: hits.slice(0, 50), total: hits.length };
    },

    async batch(p) {
      const id = docId(p);
      const ops = p.ops as Op[];
      const result = applyOps(await store.get(id), ops);
      const agent = typeof p.agent === "string" ? p.agent : "Jav Agent";
      const intent = typeof p.intent === "string" && p.intent ? `${p.intent} · ` : "";
      const { summary, created } = describeBatch(result.doc, result.entries, result.bindings);
      await store.commit(id, result.doc, { agent, summary: intent + feedSummary(result.doc, result.entries, result.bindings), nodeIds: result.changed });
      return { summary, created, bindings: result.bindings, changed: result.changed, warnings: result.warnings };
    },

    async getVariables(p) {
      return { variables: (await store.get(docId(p))).variables };
    },

    async setVariables(p) {
      const patch = p.variables as Record<string, Variable | null>;
      if (!patch || typeof patch !== "object") throw new Error('falta "variables"');
      const clean: Record<string, Variable | null> = {};
      for (const [name, v] of Object.entries(patch)) {
        if (reservedSegment(name)) throw new Error(reservedKeyMessage(name));
        clean[name] = v === null ? null : parseVariable(v, name);
      }
      await store.setVariables(docId(p), clean, typeof p.agent === "string" ? p.agent : "Jav Agent");
      return { ok: true };
    },

    async screenshot(p) {
      const id = str(p.id, "id");
      const doc = await store.get(store.active);
      if (!findResolved(doc, id)) throw new Error(`nodo "${id}" no existe en el documento activo "${store.active}"`);
      if (!bridge.connected()) {
        throw new Error("el editor no está abierto; abre http://localhost:4573 (o npm run dev) para poder hacer capturas");
      }
      const scale = typeof p.scale === "number" && Number.isFinite(p.scale) ? Math.min(Math.max(p.scale, 0.25), 3) : 1;
      // Px de canvas alrededor del nodo; se acota también en el MCP (zod) y en el editor.
      const context = typeof p.context === "number" && Number.isFinite(p.context) ? Math.min(Math.max(Math.round(p.context), 0), 800) : 0;
      return bridge.request("screenshot", { id, scale, context }, 20_000);
    },

    async findSpace(p) {
      const doc = await store.get(docId(p));
      const gap = typeof p.gap === "number" ? p.gap : 120;
      let right = 0;
      for (const n of doc.children) {
        const w = typeof n.width === "number" ? n.width : 400;
        right = Math.max(right, (n.x ?? 0) + w);
      }
      return { x: doc.children.length ? right + gap : 0, y: 0, width: p.width, height: p.height };
    },

    async exportHtml(p) {
      const doc = await store.get(docId(p));
      return { html: exportHtml(doc, typeof p.id === "string" ? p.id : undefined) };
    },

    async exportReact(p) {
      const doc = await store.get(docId(p));
      return exportReact(doc, str(p.id, "id"));
    },

    async listKits() {
      return { kits: Object.values(KITS).map((k) => ({ id: k.id, name: k.name, description: k.description })) };
    },

    async importKit(p) {
      const id = docId(p);
      const doc = await store.get(id);
      const kit = importKit(doc, str(p.kit, "kit"), p.includeDemo !== false);
      // Variables y nodos en un solo cambio, para que deshacer lo revierta entero.
      const withVars = cloneDocumentData(doc);
      Object.assign(withVars.variables, kit.variables);
      const result = applyOps(withVars, kit.ops);
      const agent = typeof p.agent === "string" ? p.agent : "Jav Agent";
      await store.commit(id, result.doc, { agent, summary: `Kit ${kitById(str(p.kit, "kit"))?.name}`, nodeIds: result.changed });
      return { components: kit.components, addedVariables: Object.keys(kit.variables), topLevel: result.changed };
    },

    async undo(p) {
      return { undone: store.undo(docId(p), typeof p.agent === "string" ? p.agent : "Jav Agent") };
    },

    async redo(p) {
      return { redone: store.redo(docId(p), typeof p.agent === "string" ? p.agent : "Jav Agent") };
    },

    async guidelines(p) {
      return { text: guidelines(str(p.topic, "topic")) };
    },
  };
}
