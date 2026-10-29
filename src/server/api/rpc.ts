import { exportHtml } from "../../core/export/exportHtml.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { exportReact } from "../../core/export/exportReact.ts";
import { importKit, kitById, KITS } from "../../core/library/kits.ts";
import { countNodes, describeBatch } from "../../core/operations/batchReport.ts";
import { applyOps, pageNotFoundMessage, type Op } from "../../core/operations/ops.ts";
import { pageById, pageOf, resolvePage } from "../../core/model/pages.ts";
import { parseVariable, reservedKeyMessage, reservedSegment, THEME_ID_MESSAGE, ThemeAxisInputSchema } from "../../core/model/schema.ts";
import { isSafeThemeId } from "../../core/model/safe.ts";
import { applyVariablesPatch, type ThemeAxisInput, type VariablesPatch } from "../../core/model/themes.ts";
import { findResolved } from "../../core/render/resolve.ts";
import { components, locate, truncate, walk } from "../../core/model/tree.ts";
import type { JavDocument, JavNode, JavPage, Variable } from "../../core/model/types.ts";
import { resolveAttachmentSources, type AttachmentSource } from "../storage/attachments.ts";
import { guidelines } from "./guidelines.ts";
import type { DocStore } from "../storage/documents.ts";

/**
 * Canal con el editor abierto. `request("screenshot", payload)` recibe `ScreenshotRequest`:
 * - con `id`: captura ese nodo; `page` es la página donde vive (puede no ser la visible).
 * - sin `id`: captura la página `page` entera (unión de sus raíces; `context` no aplica).
 */
export interface EditorBridge {
  connected(): boolean;
  request(type: string, payload: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
}

/** Carga de `bridge.request("screenshot", …)`. */
export interface ScreenshotRequest {
  [key: string]: unknown;
  id?: string;
  /** Id de página (siempre presente). */
  page: string;
  scale: number;
  context: number;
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

/**
 * Página de una entrada del feed: la del primer nodo cambiado que siga existiendo; si no, la última página
 * creada o tocada que exista; si no, la de destino del lote.
 */
function feedPage(doc: JavDocument, changed: string[], pages: string[], fallback: string): string {
  for (const id of changed) {
    const page = pageOf(doc, id);
    if (page) return page.id;
  }
  for (const id of [...pages].reverse()) if (pageById(doc, id)) return id;
  return pageById(doc, fallback) ? fallback : (doc.pages[0]?.id ?? fallback);
}

/** Raíces que dejó el kit en la página (`changed` incluye también los descendientes). */
function kitRoots(doc: JavDocument, pageId: string, changed: string[]): string[] {
  const roots = new Set(pageById(doc, pageId)?.children.map((n) => n.id));
  return changed.filter((id) => roots.has(id));
}

/**
 * Página del parámetro `page` (id, nombre sin distinguir mayúsculas o `@alias`); sin él, la activa del
 * documento (o la primera). Lanza el error de A2 si no existe.
 */
export function pageParam(doc: JavDocument, p: Params, active?: string): JavPage {
  const ref = p.page;
  if (ref === undefined || ref === null || ref === "") {
    return (active ? pageById(doc, active) : undefined) ?? doc.pages[0];
  }
  const page = typeof ref === "string" ? resolvePage(doc, ref) : undefined;
  if (!page) throw new Error(pageNotFoundMessage(ref));
  return page;
}

const pageRef = (page: JavPage) => ({ id: page.id, name: page.name });

/** Parche de variables validado (nombre no reservado, valor con su esquema; null = borrar). */
function cleanVariables(raw: unknown): Record<string, Variable | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error('falta "variables"');
  const clean: Record<string, Variable | null> = {};
  for (const [name, v] of Object.entries(raw)) {
    if (reservedSegment(name)) throw new Error(reservedKeyMessage(name));
    clean[name] = v === null ? null : parseVariable(v, name);
  }
  return clean;
}

/** Parche de ejes validado (id seguro y no reservado, eje con su esquema; null = borrar el eje). */
function cleanThemes(raw: unknown): Record<string, ThemeAxisInput | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error('"themes" debe ser un objeto { idEje: { name, modes } | null }');
  const clean: Record<string, ThemeAxisInput | null> = {};
  for (const [id, axis] of Object.entries(raw)) {
    if (reservedSegment(id)) throw new Error(`themes: ${reservedKeyMessage(id)}`);
    if (!isSafeThemeId(id)) throw new Error(`themes.${id}: id de eje inválido: ${THEME_ID_MESSAGE}`);
    if (axis === null) {
      clean[id] = null;
      continue;
    }
    const parsed = ThemeAxisInputSchema.safeParse(axis);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`themes.${id}${issue?.path.length ? "." + issue.path.join(".") : ""}: ${issue?.message ?? "eje inválido"}`);
    }
    clean[id] = parsed.data;
  }
  return clean;
}

/** Parche de variables y temas de los parámetros (`variables` y/o `themes`); `null` si no trae ninguno. */
function variablesPatchOf(p: Params): VariablesPatch | null {
  if (p.variables === undefined && p.themes === undefined) return null;
  return {
    ...(p.variables !== undefined ? { variables: cleanVariables(p.variables) } : {}),
    ...(p.themes !== undefined ? { themes: cleanThemes(p.themes) } : {}),
  };
}

/** Ejes de tema tal como los ven los agentes. */
const themesOf = (doc: JavDocument) =>
  (doc.themes ?? []).map((a) => ({ id: a.id, name: a.name, modes: a.modes.map((m) => ({ id: m.id, name: m.name })) }));

/** Métodos RPC por nombre: los comparten el MCP (`POST /api/rpc`), el editor (WebSocket) y la exportación HTTP. */
export type Rpc = Record<string, Handler>;

export function createRpc(store: DocStore, bridge: EditorBridge, attachments: AttachmentSource): Rpc {
  const docId = (p: Params) => (typeof p.docId === "string" && p.docId ? p.docId : store.active);
  const pageFor = (doc: JavDocument, id: string, p: Params) => pageParam(doc, p, store.activePage(id));
  // Las mutaciones de un documento (leer → aplicar → commit) van en cola: dos lotes concurrentes
  // (editor por WS, otro agente) no pueden partir del mismo documento y pisarse. La E/S previa
  // (adjuntos) se hace fuera de la cola, para no bloquear al resto mientras tanto.
  const queues = new Map<string, Promise<unknown>>();
  const exclusive = <T>(id: string, fn: () => Promise<T> | T): Promise<T> => {
    const run = (queues.get(id) ?? Promise.resolve()).then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    queues.set(id, tail);
    void tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
    return run;
  };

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
      const page = pageFor(doc, id, p);
      const active = pageById(doc, store.activePage(id)) ?? doc.pages[0];
      return {
        document: { id, name: doc.name, updatedAt: doc.meta.updatedAt },
        editorConnected: bridge.connected(),
        selection: id === store.active ? store.selection : [],
        pages: doc.pages.map((pg) => ({
          id: pg.id,
          name: pg.name,
          topLevel: pg.children.length,
          nodes: pg.children.reduce((sum, n) => sum + countNodes(n), 0),
        })),
        activePage: pageRef(active),
        page: pageRef(page),
        topLevel: page.children.map((n) => ({
          id: n.id,
          name: n.name,
          type: n.type,
          x: n.x ?? 0,
          y: n.y ?? 0,
          ...sizeOf(n),
          childCount: n.children?.length ?? 0,
        })),
        components: components(doc).map((c) => ({ id: c.id, name: c.name, page: pageOf(doc, c.id)?.id ?? null, children: c.children?.map((k) => k.id) })),
        variableCount: Object.keys(doc.variables).length,
        themes: themesOf(doc),
      };
    },

    async getNodes(p) {
      const id = docId(p);
      const doc = await store.get(id);
      const depth = typeof p.depth === "number" ? p.depth : 2;
      const ids = Array.isArray(p.ids) ? (p.ids as string[]) : null;
      // Sin ids: raíces de la página. Con ids (globales), `page` no filtra pero se valida igual.
      const page = pageFor(doc, id, p);
      if (!ids?.length) return { page: pageRef(page), nodes: page.children.map((n) => truncate(n, depth)) };
      return {
        nodes: ids.map((nodeId) => {
          const node = p.resolveInstances ? findResolved(doc, nodeId) : (locate(doc, nodeId)?.node ?? findResolved(doc, nodeId));
          if (!node) return { id: nodeId, error: "no existe" };
          const located = locate(doc, nodeId);
          return { ...truncate(node, depth), parent: located?.parent?.id ?? null, page: pageOf(doc, nodeId)?.id ?? null };
        }),
      };
    },

    async searchNodes(p) {
      const id = docId(p);
      const doc = await store.get(id);
      const q = str(p.query, "query").toLowerCase();
      const type = typeof p.type === "string" ? p.type : null;
      const pages = p.page === "*" ? doc.pages : [pageFor(doc, id, p)];
      const hits: { id: string; type: string; name?: string; text?: string; parent: string | null; page: string }[] = [];
      for (const page of pages) {
        walk(page.children, (n, parent) => {
          if (type && n.type !== type) return;
          const hay = `${n.name ?? ""} ${n.text ?? ""} ${n.id}`.toLowerCase();
          if (hay.includes(q)) hits.push({ id: n.id, type: n.type, name: n.name, text: n.text, parent: parent?.id ?? null, page: page.id });
        });
      }
      return { results: hits.slice(0, 50), total: hits.length };
    },

    async batch(p) {
      const id = docId(p);
      // Adjuntos antes de leer el documento: un error descarta el lote entero y la E/S
      // no queda entre la lectura y el commit.
      const ops = await resolveAttachmentSources(p.ops as Op[], attachments);
      return exclusive(id, async () => {
        let doc = await store.get(id);
        // Variables y temas del mismo lote (crear una variable y usarla, un eje y ponerlo en un frame):
        // un solo commit, un solo paso de deshacer. Mismas reglas que setVariables (alias, ciclos, ejes).
        const patch = variablesPatchOf(p);
        const varWarnings: string[] = [];
        if (patch) {
          const patched = applyVariablesPatch(doc, patch);
          doc = patched.doc;
          varWarnings.push(...patched.warnings);
        }
        const page = pageFor(doc, id, p);
        const result = applyOps(doc, ops, { page: page.id });
        const agent = typeof p.agent === "string" ? p.agent : "Jav Agent";
        const intent = typeof p.intent === "string" && p.intent ? `${p.intent} · ` : "";
        const { summary, created } = describeBatch(result.doc, result.entries, result.bindings);
        await store.commit(id, result.doc, {
          agent,
          summary: intent + feedSummary(result.doc, result.entries, result.bindings),
          nodeIds: result.changed,
          pageId: feedPage(result.doc, result.changed, result.pages, page.id),
        });
        return { summary, created, bindings: result.bindings, changed: result.changed, warnings: [...varWarnings, ...result.warnings], pages: result.pages };
      });
    },

    async getVariables(p) {
      const doc = await store.get(docId(p));
      return { variables: doc.variables, themes: themesOf(doc) };
    },

    /** `{ variables?, themes? }` (al menos uno) → un solo commit. Devuelve los avisos (alias que quedan rotos…). */
    async setVariables(p) {
      const patch = variablesPatchOf(p);
      if (!patch) throw new Error('falta "variables" o "themes"');
      const id = docId(p);
      const agent = typeof p.agent === "string" ? p.agent : "Jav Agent";
      const { warnings } = await exclusive(id, () => store.setVariables(id, patch.variables ?? {}, agent, patch.themes));
      return { ok: true, warnings };
    },

    async screenshot(p) {
      const doc = await store.get(store.active);
      const id = typeof p.id === "string" && p.id ? p.id : undefined;
      let page: JavPage;
      if (id) {
        if (!findResolved(doc, id)) throw new Error(`nodo "${id}" no existe en el documento activo "${store.active}"`);
        // El nodo manda: se captura en su página aunque no sea la visible (`page` del parámetro no filtra).
        page = pageOf(doc, id) ?? pageFor(doc, store.active, p);
      } else {
        page = pageFor(doc, store.active, p);
        if (!page.children.length) throw new Error(`la página «${page.name}» está vacía; no hay nada que capturar`);
      }
      if (!bridge.connected()) {
        throw new Error("el editor no está abierto; abre http://localhost:4573 (o npm run dev) para poder hacer capturas");
      }
      const scale = typeof p.scale === "number" && Number.isFinite(p.scale) ? Math.min(Math.max(p.scale, 0.25), 3) : 1;
      // Px de canvas alrededor del nodo; se acota también en el MCP (zod) y en el editor.
      const context = typeof p.context === "number" && Number.isFinite(p.context) ? Math.min(Math.max(Math.round(p.context), 0), 800) : 0;
      const payload: ScreenshotRequest = id ? { id, page: page.id, scale, context } : { page: page.id, scale, context: 0 };
      const shot = await bridge.request("screenshot", payload, 20_000);
      // `page` de la página capturada, para el texto del MCP («página «X»: {w}×{h}px»).
      return shot && typeof shot === "object" && !Array.isArray(shot) ? { ...shot, page: pageRef(page) } : shot;
    },

    async findSpace(p) {
      const id = docId(p);
      const doc = await store.get(id);
      const page = pageFor(doc, id, p);
      const gap = typeof p.gap === "number" ? p.gap : 120;
      let right = 0;
      for (const n of page.children) {
        const w = typeof n.width === "number" ? n.width : 400;
        right = Math.max(right, (n.x ?? 0) + w);
      }
      return { x: page.children.length ? right + gap : 0, y: 0, width: p.width, height: p.height, page: page.id };
    },

    async exportHtml(p) {
      const id = docId(p);
      const doc = await store.get(id);
      if (typeof p.id === "string" && p.id) return { html: exportHtml(doc, { id: p.id }) };
      return { html: exportHtml(doc, { page: pageFor(doc, id, p).id }) };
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
      return exclusive(id, async () => {
        const doc = await store.get(id);
        const page = pageFor(doc, id, p);
        const kit = importKit(doc, str(p.kit, "kit"), p.includeDemo !== false, 120, page.id);
        // Ejes, variables y nodos en un solo cambio, para que deshacer lo revierta entero.
        const hasThemes = Object.keys(kit.themes).length > 0;
        const patched = hasThemes || Object.keys(kit.variables).length
          ? applyVariablesPatch(doc, { variables: kit.variables, ...(hasThemes ? { themes: kit.themes } : {}) })
          : { doc: cloneDocumentData(doc), warnings: [] };
        const result = applyOps(patched.doc, kit.ops, { page: page.id });
        const agent = typeof p.agent === "string" ? p.agent : "Jav Agent";
        await store.commit(id, result.doc, { agent, summary: `Kit ${kitById(str(p.kit, "kit"))?.name}`, nodeIds: result.changed, pageId: page.id });
        return {
          components: kit.components,
          addedVariables: Object.keys(kit.variables),
          addedThemes: Object.keys(kit.themes),
          warnings: [...kit.warnings, ...patched.warnings],
          topLevel: kitRoots(result.doc, page.id, result.changed),
          page: page.id,
        };
      });
    },

    async undo(p) {
      const id = docId(p);
      return { undone: await exclusive(id, () => store.undo(id, typeof p.agent === "string" ? p.agent : "Jav Agent")) };
    },

    async redo(p) {
      const id = docId(p);
      return { redone: await exclusive(id, () => store.redo(id, typeof p.agent === "string" ? p.agent : "Jav Agent")) };
    },

    async guidelines(p) {
      return { text: guidelines(str(p.topic, "topic")) };
    },
  };
}
