import { checkAgentImport } from "../../core/model/docImport.ts";
import type { DocStore } from "../storage/documents.ts";
import { READ_ONLY_MESSAGE } from "./guards.ts";
import { anyForm, isChatCaller, signatureOf } from "../../core/agents/signature.ts";

// Sprint 7 · R7: `importDocument` para agentes (MCP `jav_import_document`). El camino de la persona (editor por WS
// `doc:import`, CLI) sigue igual en `rpc.ts`; este es el estricto: contrato en `core/model/docImport.ts`.

type Params = Record<string, unknown>;

export const DOCUMENTS_PERMISSION_MESSAGE =
  "Importar documentos requiere el permiso «Acceso completo» (crear y abrir documentos) en un turno de Diseñador, no en plan, Crítico ni Solo lectura.";
export const IMPORT_GROUP_MESSAGE =
  "Un agente que trabaja en paralelo no puede importar documentos: el documento activo es de todos.";

export interface AgentImportDeps {
  store: Pick<DocStore, "importDocument" | "activate" | "active">;
  readOnlyOf: (agent: string) => boolean;
  groupDocOf: (agent: string) => string | null;
  /** `runner.isChatAgent`. Sin él, solo cuenta `chat: true` (lo pone el MCP del chat desde su entorno). */
  isChatAgent?: (agent: string) => boolean;
  /** `runner.documentsAllowedOf` (`agents/documentAccess.ts`). Sin él no hay tercera capa (pruebas). */
  documentsAllowedOf?: (agent: string) => boolean;
  /** C12: quitar `web` de los frames del documento importado (un agente nunca trae direcciones de frames web). */
  dropWeb?: boolean;
}

/**
 * ¿Va por el camino estricto? `strict: true` (lo manda siempre `jav_import_document`), `chat: true` (MCP del chat)
 * o una firma de un hilo del chat en cualquiera de sus formas. El editor firma «Tú» (nombre reservado) sin `chat`
 * ni `strict`, y el CLI firma el suyo: los dos siguen por el camino de siempre.
 */
export function isAgentImport(p: Params, isChatAgent?: (agent: string) => boolean): boolean {
  return p.strict === true || isChatCaller(p, isChatAgent);
}

export interface AgentImportResult {
  id: string;
  name: string;
  /** Documento activo después de importar (el nuevo si `opened`). */
  active: string;
  opened: boolean;
  pages: number;
  nodes: number;
  /** Lo que cambió respecto al texto recibido; vacío = idéntico salvo `meta` y el id. */
  changes: string[];
}

/**
 * Guardas antes de leer nada (solo lectura → grupo → permiso «Documentos» del chat), contrato estricto sin efectos
 * y, solo entonces, un único `DocStore.importDocument` (documento nuevo, nunca pisa) y, salvo `open: false`, activarlo.
 */
export async function importDocumentForAgent(d: AgentImportDeps, p: Params): Promise<AgentImportResult> {
  const agent = signatureOf(p);
  if (anyForm(agent, d.readOnlyOf)) throw new Error(READ_ONLY_MESSAGE);
  if (anyForm(agent, (a) => d.groupDocOf(a) !== null)) throw new Error(IMPORT_GROUP_MESSAGE);
  const allowed = d.documentsAllowedOf;
  if (allowed && isChatCaller(p, d.isChatAgent) && !anyForm(agent, allowed)) throw new Error(DOCUMENTS_PERMISSION_MESSAGE);
  if (p.open !== undefined && typeof p.open !== "boolean") throw new Error("open debe ser true o false");
  if (p.name === null) throw new Error("name debe ser un texto no vacío");
  const plan = checkAgentImport(p.content, { noRemote: p.noRemote === true, name: p.name as string | undefined });
  const { id, dropped } = await d.store.importDocument(JSON.stringify(plan.doc), plan.name, { dropWeb: d.dropWeb === true });
  // Ya validado: `DocStore` no debería reparar nada. Si lo hiciera, se dice (nunca se calla una pérdida).
  const changes = dropped.length ? [...plan.changes, `Se descartaron ${dropped.length} valores al guardar: ${dropped.slice(0, 5).join(", ")}`] : plan.changes;
  const opened = p.open !== false;
  if (opened) await d.store.activate(id);
  return { id, name: plan.name, active: d.store.active, opened, pages: plan.pages, nodes: plan.nodes, changes };
}
