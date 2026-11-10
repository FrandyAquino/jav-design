import { anyForm, firstForm, signatureOf } from "../../core/agents/signature.ts";
import { historyMessage, type Zone } from "../../core/agents/zones.ts";
import { clip } from "../../core/operations/batchReport.ts";
import type { DocStore } from "../storage/documents.ts";

/**
 * Guardas por firma que comparten los métodos del RPC que mutan (spec 021 · D4, spec 019 · V6). Son defensa en
 * profundidad tras los permisos de herramientas (`toolsFor`): las respuestas salen del runner (`zoneOf`,
 * `groupDocOf`, `readOnlyOf`), preguntadas por cada forma de la firma (`signatureForms`), como en assets, webs e
 * importar documentos; sin una fuente, ninguna firma tiene esa restricción (como antes de cada spec).
 * Cada método las llama al principio, antes de cualquier E/S, en el orden que fijan sus pruebas.
 */

/** Rechazo de cualquier mutación firmada por un Crítico de variantes (spec 019 · V6). */
export const READ_ONLY_MESSAGE = "El Crítico de variantes solo puede mirar: no cambia el documento.";

/** Nombre del agente para los mensajes: «Nova · Diseñador» → «Nova». */
export const shortName = (agent: string): string => agent.split(" · ")[0] ?? "";

/** Rechazo de una escritura de un agente de grupo en otro documento (D4): la zona solo existe en el suyo. */
function otherDocumentMessage(agent: string, docName: string): string {
  return `${clip(shortName(agent)) || "El agente"} solo puede trabajar en «${clip(docName)}»: es el documento de su trabajo en paralelo.`;
}

/** Rechazo de abrir, crear o importar documentos (o subir fuentes) a un agente de grupo: el documento activo es de todos. */
function documentsMessage(agent: string): string {
  return `Mientras trabaja en paralelo, ${clip(shortName(agent)) || "el agente"} no puede abrir, crear ni importar documentos ni subir fuentes: el documento activo es de todos.`;
}

export interface GuardSources {
  /** `AgentRunner.zoneOf`: contenedor reservado de un agente de grupo en un documento. */
  zoneOf?: (agent: string, docId: string) => Zone | null;
  /** `AgentRunner.groupDocOf`: documento del grupo de una firma. */
  groupDocOf?: (agent: string) => string | null;
  /** `AgentRunner.readOnlyOf`: la firma es de un Crítico de variantes. */
  readOnlyOf?: (agent: string) => boolean;
}

export interface Guards {
  /** Zona de la firma en ese documento. Preguntar dentro de `exclusive`, justo antes de leer el documento. */
  zoneFor(agent: string, docId: string): Zone | null;
  groupDocFor(agent: string): string | null;
  isReadOnly(agent: string): boolean;
  /** Primera línea de cada método que muta o escribe fuera del RPC, antes de validar parámetros. */
  refuseReadOnly(params: object): void;
  /** Un agente de grupo solo escribe en el documento de su grupo (D4): en otro no tiene zona. */
  assertGroupDoc(agent: string, docId: string): Promise<void>;
  /** Abrir, crear o importar documentos cambia el activo de todos: ninguna firma de grupo puede. */
  refuseDocuments(agent: string): void;
  /** `importKit`, `undo` y `redo` tocan el historial de todos: con zona, rechazo (D4). */
  refuseHistory(agent: string, docId: string): void;
}

export function createGuards(store: Pick<DocStore, "get">, sources: GuardSources = {}): Guards {
  const guards: Guards = {
    zoneFor: (agent, docId) => firstForm(agent, (form) => sources.zoneOf?.(form, docId)),
    groupDocFor: (agent) => firstForm(agent, (form) => sources.groupDocOf?.(form)),
    isReadOnly: (agent) => anyForm(agent, (form) => sources.readOnlyOf?.(form) === true),
    refuseReadOnly(params) {
      if (guards.isReadOnly(signatureOf(params))) throw new Error(READ_ONLY_MESSAGE);
    },
    async assertGroupDoc(agent, docId) {
      const groupDoc = guards.groupDocFor(agent);
      if (groupDoc === null || groupDoc === docId) return;
      let name = groupDoc;
      try {
        name = (await store.get(groupDoc)).name || groupDoc;
      } catch {
        // El documento del grupo ya no existe: se nombra por su id y el rechazo sigue en pie.
      }
      throw new Error(otherDocumentMessage(agent, name));
    },
    refuseDocuments(agent) {
      if (guards.groupDocFor(agent) !== null) throw new Error(documentsMessage(agent));
    },
    refuseHistory(agent, docId) {
      if (guards.zoneFor(agent, docId)) throw new Error(historyMessage(shortName(agent)));
    },
  };
  return guards;
}
