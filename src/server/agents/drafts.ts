import { draftBatch, DRAFT_MAX_CHARS, withoutResources, type DraftBatch } from "../../core/agents/draftOps.ts";
import { createDocumentDelta, type DocumentDelta } from "../../core/operations/documentDelta.ts";
import { expandInstance } from "../../core/render/resolve.ts";
import { treeIndex } from "../../core/model/treeIndex.ts";
import type { JavDocument } from "../../core/model/types.ts";

/** Lo que recibe el editor: `delta` sobre el documento vigente, o null para quitar el borrador del hilo. */
export interface DraftMessage {
  type: "agent:draft";
  threadId: string;
  docId: string;
  delta: DocumentDelta | null;
  /** Su lote acaba de confirmarse: el borrador se retira junto con el próximo `doc:delta`, sin parpadeo. */
  settled?: true;
}

export interface DraftDeps {
  activeDoc(): string | null;
  document(id: string): Promise<JavDocument>;
  /** Aplica el lote en memoria con las reglas del RPC (zona incluida). Nunca confirma. */
  prepare(before: JavDocument, batch: DraftBatch, docId: string, agent: string): JavDocument;
  connected(): boolean;
  broadcast(message: DraftMessage): void;
}

/** Dónde se confirmará el lote si el modelo no lo dice. */
export interface DraftOrigin { docId: string; page?: string }

/** Una instancia pinta los recursos de su componente: con uno remoto se espera al lote confirmado. */
function remoteInstance(doc: JavDocument, delta: DocumentDelta): boolean {
  const index = treeIndex(doc);
  return delta.nodes.some(({ id }) => {
    const node = index.node(id);
    return node?.type === "instance" && /"src":"\s*(?:https?:)?\/\//i.test(JSON.stringify(expandInstance(doc, node)));
  });
}

const plain = (s: string) => s.replace(/[^\w]/g, "");

const MIN_EVERY_MS = 140;
/** El borrador ocupa como mucho ~1/8 del hilo del servidor: si calcularlo cuesta, se espacia. */
const COST_FACTOR = 8;

/** Un documento donde preparar la vista previa costó más que esto solo se previsualiza cada `HEAVY_EVERY_MS`. */
const HEAVY_MS = 24;
const HEAVY_EVERY_MS = 2_000;

interface Draft {
  ref: string;
  /** Documento activo cuando empezó a escribirse: si la persona abre otro, el borrador no lo sigue. */
  docId: string | null;
  page?: string;
  agent: string;
  json: string;
  shown: string | null;
  running: boolean;
  timer?: NodeJS.Timeout;
  every: number;
  closed: boolean;
}

/**
 * Publica lo que cada agente está escribiendo como una vista previa sobre el documento abierto. Es efímero: no se
 * guarda, no cuenta como evidencia de entrega y no toca historial ni selección.
 */
export function createDraftPublisher(deps: DraftDeps) {
  const drafts = new Map<string, Draft>();
  /** Lo que costó la última vista previa de cada documento: el primer borrador de otra llamada ya sale espaciado. */
  const costs = new Map<string, number>();
  const spacing = (docId: string | null) => {
    const cost = (docId && costs.get(docId)) || 0;
    return cost > HEAVY_MS ? Math.max(HEAVY_EVERY_MS, cost * COST_FACTOR * 4) : Math.max(MIN_EVERY_MS, cost * COST_FACTOR);
  };

  const drop = (threadId: string, settled = false) => {
    const draft = drafts.get(threadId);
    if (!draft) return;
    draft.closed = true;
    clearTimeout(draft.timer);
    drafts.delete(threadId);
    if (draft.shown) deps.broadcast({ type: "agent:draft", threadId, docId: draft.shown, delta: null, ...(settled ? { settled: true as const } : {}) });
  };

  /** Quita lo enseñado sin cerrar la llamada (la persona cambió de documento). */
  const hide = (threadId: string, draft: Draft) => {
    if (draft.shown) deps.broadcast({ type: "agent:draft", threadId, docId: draft.shown, delta: null });
    draft.shown = null;
  };

  const publish = async (threadId: string, draft: Draft) => {
    draft.timer = undefined;
    const { docId } = draft;
    if (!docId || !deps.connected()) return;
    if (deps.activeDoc() !== docId) return hide(threadId, draft);
    draft.running = true;
    const source = draft.json;
    try {
      // El hilo va en el id: las llamadas de dos conversaciones por API se numeran igual (`api0~0`).
      const batch = draftBatch(source, `jdraft-${plain(threadId).slice(-10)}-${plain(draft.ref).slice(-10)}`);
      if (!batch) return;
      // Resultó ser para otro documento: lo que ya se hubiera pintado en este no le corresponde.
      if (batch.docId !== undefined && batch.docId !== docId) return hide(threadId, draft);
      const before = await deps.document(docId);
      if (draft.closed) return;
      if (deps.activeDoc() !== docId) return hide(threadId, draft);
      const started = performance.now();
      let after: JavDocument | null = null;
      // La última op puede no valer aún (un color a medias, una referencia sin cerrar): sin ella, el resto se ve.
      for (const ops of [batch.ops, batch.ops.slice(0, -1)]) {
        if (!ops.length) break;
        try {
          after = deps.prepare(before, { ...(draft.page ? { page: draft.page } : {}), ...batch, ops }, docId, draft.agent);
          break;
        } catch { /* Se conserva el borrador anterior. */ }
      }
      if (after) {
        const known = treeIndex(before);
        const raw = createDocumentDelta(before, after);
        if (remoteInstance(after, raw)) return;
        const delta = withoutResources(raw, (id) => !known.node(id));
        draft.shown = docId;
        deps.broadcast({ type: "agent:draft", threadId, docId, delta });
      }
      costs.set(docId, performance.now() - started);
      draft.every = spacing(docId);
    } catch { /* El borrador es prescindible: el lote de verdad sigue su camino. */ } finally {
      draft.running = false;
      if (!draft.closed && draft.json !== source) schedule(threadId, draft);
    }
  };

  const schedule = (threadId: string, draft: Draft) => {
    if (draft.timer || draft.running || draft.closed) return;
    draft.timer = setTimeout(() => void publish(threadId, draft), draft.every);
    draft.timer.unref?.();
  };

  return {
    /** Argumentos acumulados de la llamada `ref` del hilo. */
    update(threadId: string, agent: string, ref: string, json: string, origin?: DraftOrigin) {
      let draft = drafts.get(threadId);
      if (draft && draft.ref !== ref) {
        drop(threadId);
        draft = undefined;
      }
      // Demasiado grande para seguirlo: lo pintado se quedaría a medias (y quizá en otro documento).
      if (json.length > DRAFT_MAX_CHARS) return drop(threadId);
      if (!draft) {
        const docId = origin?.docId ?? deps.activeDoc();
        drafts.set(threadId, (draft = { ref, docId, ...(origin?.page ? { page: origin.page } : {}), agent, json, shown: null, running: false, every: spacing(docId), closed: false }));
      }
      draft.json = json;
      schedule(threadId, draft);
    },
    /** El lote de `agent` se confirmó en `docId` (antes de que salga su `doc:delta`). */
    committed(agent: string, docId: string) {
      for (const [threadId, draft] of drafts) if (draft.agent === agent && (draft.shown ?? docId) === docId) drop(threadId, true);
    },
    /** La llamada terminó (bien, mal o porque el turno acabó). */
    end: (threadId: string) => drop(threadId),
    clear() { for (const id of [...drafts.keys()]) drop(id); },
  };
}

export type DraftPublisher = ReturnType<typeof createDraftPublisher>;
