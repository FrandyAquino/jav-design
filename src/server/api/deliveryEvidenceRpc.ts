import { signatureOf } from "../../core/agents/signature.ts";
import { auditEvidence } from "../../core/agents/designEvidence.ts";
import type { DesignAudit } from "../../core/agents/designAudit.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { DeliveryResultAccess } from "../agents/deliveryResults.ts";
import { deliverySnapshot, type DeliveryRead } from "../agents/deliveryVerification.ts";
import type { EditorContextScope, EditorView } from "../collaboration/context.ts";
import type { DocStore } from "../storage/documents.ts";
import { DELIVERY_CALL, DELIVERY_REPLAY, type DeliveryCall, type DeliveryMethod } from "./deliveryCall.ts";
import type { Rpc } from "./rpc.ts";

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Solo una lectura de la raíz completa acredita su estado; una captura de un hijo no basta. */
function rootsOf(doc: JavDocument, kind: "screenshot" | "audit", params: Record<string, unknown>, result?: unknown): string[] {
  if (kind === "screenshot") {
    if (typeof params.id === "string" && params.id) return doc.pages.flatMap(page => page.children.filter(root => root.id === params.id).map(root => root.id));
    const page = object(object(result).page).id;
    return doc.pages.find(candidate => candidate.id === page)?.children.filter(root => root.visible !== false).map(root => root.id) ?? [];
  }
  const scope = object(object(result).scope);
  const ids = Array.isArray(scope.ids) ? new Set(scope.ids) : Array.isArray(params.ids) ? new Set(params.ids) : null;
  return doc.pages.filter(page => scope.page ? page.id === scope.page : !page.library)
    .flatMap(page => page.children.filter(root => root.visible !== false && (!ids || ids.has(root.id))).map(root => root.id));
}

type EvidenceParams = Record<string, unknown> & { [DELIVERY_CALL]?: DeliveryCall };
type EvidenceAccess = DeliveryResultAccess & { observe(event: DeliveryRead): void };

/** Si aparecen opciones nuevas, la petición vuelve al RPC hasta que su identidad se pueda comprobar aquí. */
function requestOptions(method: DeliveryMethod, params: EvidenceParams): string | undefined {
  const { agent: _agent, chat: _chat, docId: _docId, page, ...rest } = params;
  if (page !== undefined && (typeof page !== "string" || !page.length || page.length > 200)) return;
  if (method === "auditDesign") {
    const { ids, ...extra } = rest;
    if (Object.keys(extra).length || (ids !== undefined &&
      (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 200)))) return;
    return JSON.stringify([page, ids]);
  }
  const { id, scale, context, expand, ...extra } = rest;
  if (Object.keys(extra).length || (id !== undefined && (typeof id !== "string" || !id.length || id.length > 200)) ||
    (scale !== undefined && !Number.isFinite(scale)) || (context !== undefined && !Number.isFinite(context)) ||
    (expand !== undefined && typeof expand !== "boolean")) return;
  return JSON.stringify([page, id, scale, context ?? 0, expand ?? false]);
}

/** Observa cada lectura del turno. Solo la llamada autenticada puede reutilizar una respuesta. */
export function withDeliveryEvidence(rpc: Rpc, deps: {
  store: Pick<DocStore, "active" | "getVersioned" | "headRevision">;
  contextOf: (agent: string) => EditorContextScope | undefined;
  viewOf?: (windowId: string) => EditorView | undefined;
  authorize?: (agent: string, token: string, method: DeliveryMethod) => EvidenceAccess | undefined;
  observe?: (event: DeliveryRead) => void;
}): Rpc {
  const wrap = (method: DeliveryMethod) => async (params: EvidenceParams) => {
    const agent = signatureOf(params);
    const call = params[DELIVERY_CALL];
    const access = call?.token && params.chat === true ? deps.authorize?.(agent, call.token, method) : undefined;
    const observe = deps.authorize ? access?.observe : deps.observe;
    if (!observe || call?.signal.aborted) return rpc[method]!(params);
    const context = deps.contextOf(agent);
    const docId = typeof params.docId === "string" && params.docId ? params.docId : context?.docId ?? deps.store.active;
    const source = await deps.store.getVersioned(docId);
    const before = deliverySnapshot(docId, source.doc, source.revision);
    const kind = method === "screenshot" ? "screenshot" : "audit";
    const options = access?.mode && context?.docId === docId && context.windowId ? requestOptions(method, params) : undefined;
    const reuseKey = () => {
      if (options === undefined || !context?.windowId || deps.store.active !== docId ||
        deps.store.headRevision(docId) !== source.revision || deps.contextOf(agent) !== context) return;
      const view = deps.viewOf?.(context.windowId);
      if (!view || view.home || view.docId !== docId) return;
      return JSON.stringify([docId, context.pageId, view.windowId, view.generation, options]);
    };
    const key = reuseKey();
    const reportable = () => !call?.signal.aborted && (!access || access.current());
    const eventOf = (result: unknown, ok: boolean, after: typeof before): DeliveryRead => {
      const value = object(result);
      const image = typeof value.data === "string" && value.data.length > 0 &&
        typeof value.width === "number" && Number.isFinite(value.width) && value.width > 0 &&
        typeof value.height === "number" && Number.isFinite(value.height) && value.height > 0;
      const audit = kind === "audit" && ok ? auditEvidence(result as DesignAudit) : undefined;
      return { agent, kind, rootIds: rootsOf(source.doc, kind, params, result), before, after,
        ok: ok && (kind === "audit" || image && value.renderedRevision === source.revision),
        ...(value.preview === true ? { preview: true } : {}),
        ...(audit ? { objectiveDefects: audit.objective, truncated: audit.truncated } : {}),
      };
    };
    const report = async (result: unknown, ok: boolean) => {
      if (!reportable()) return;
      try {
        const current = await deps.store.getVersioned(docId);
        if (!reportable()) return;
        const after = deliverySnapshot(docId, current.doc, current.revision);
        const event = eventOf(result, ok, after);
        observe(event);
        if (key !== undefined && key === reuseKey() && reportable()) access?.remember(key, event, object(result));
      } catch (error) {
        // Un observador no convierte una herramienta completada en fallo reintentable.
        if (reportable()) observe(eventOf(result, false, before));
        console.error("[jav] no se pudo confirmar la evidencia de entrega:", error);
      }
    };
    const replay = () => key !== undefined && reportable() && key === reuseKey() ? access?.reuse(key, before) : undefined;
    let result: unknown;
    try {
      const input = { ...params, docId, ...(access?.mode === "consumer" && { [DELIVERY_REPLAY]: replay }) };
      result = await rpc[method]!(input);
    }
    catch (error) { await report(undefined, false); throw error; }
    await report(result, true);
    return result;
  };
  return { ...rpc, screenshot: wrap("screenshot"), auditDesign: wrap("auditDesign") };
}
