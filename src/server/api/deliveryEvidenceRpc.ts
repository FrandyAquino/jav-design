import { signatureOf } from "../../core/agents/signature.ts";
import { auditEvidence } from "../../core/agents/designEvidence.ts";
import type { DesignAudit } from "../../core/agents/designAudit.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { deliverySnapshot, type DeliveryRead } from "../agents/deliveryVerification.ts";
import type { DocStore } from "../storage/documents.ts";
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

/** Observa resultados reales del RPC; no añade permisos ni acepta recibos enviados por el modelo. */
export function withDeliveryEvidence(rpc: Rpc, deps: {
  store: Pick<DocStore, "active" | "getVersioned">;
  contextOf: (agent: string) => { docId: string } | undefined;
  observe: (event: DeliveryRead) => void;
}): Rpc {
  const wrap = (method: "screenshot" | "auditDesign") => async (params: Record<string, unknown>) => {
    const agent = signatureOf(params);
    const docId = typeof params.docId === "string" && params.docId ? params.docId : deps.contextOf(agent)?.docId ?? deps.store.active;
    const source = await deps.store.getVersioned(docId);
    const before = deliverySnapshot(docId, source.doc, source.revision);
    const kind = method === "screenshot" ? "screenshot" : "audit";
    const report = async (result: unknown, ok: boolean) => {
      try {
        const current = await deps.store.getVersioned(docId);
        const after = deliverySnapshot(docId, current.doc, current.revision);
        const value = object(result);
        const image = typeof value.data === "string" && value.data.length > 0 && typeof value.width === "number" && value.width > 0 && typeof value.height === "number" && value.height > 0;
        const audit = kind === "audit" && ok ? auditEvidence(result as DesignAudit) : undefined;
        deps.observe({ agent, kind, rootIds: rootsOf(source.doc, kind, params, result), before, after,
          ok: ok && (kind === "audit" || image && value.renderedRevision === source.revision),
          ...(audit ? { objectiveDefects: audit.objective, truncated: audit.truncated } : {}),
        });
      } catch (error) {
        // Un observador no convierte una herramienta completada en fallo reintentable.
        deps.observe({ agent, kind, rootIds: rootsOf(source.doc, kind, params, result), before, after: before, ok: false });
        console.error("[jav] no se pudo confirmar la evidencia de entrega:", error);
      }
    };
    let result: unknown;
    try { result = await rpc[method]!({ ...params, docId }); }
    catch (error) { await report(undefined, false); throw error; }
    await report(result, true);
    return result;
  };
  return { ...rpc, screenshot: wrap("screenshot"), auditDesign: wrap("auditDesign") };
}
