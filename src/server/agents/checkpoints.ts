import { readRecoveryFile, writeRecoveryFile } from "./chatRecoveryStorage.ts";
import { checkpointHash, decodeCheckpoint, encodeCheckpoint, savedCheckpointsSchema } from "./checkpointRecovery.ts";
import { MAX_REVIEW_ROOTS, type CheckpointInfo, type CheckpointReview } from "../../core/agents/chat.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { walk } from "../../core/model/tree.ts";
import { JavValidationError } from "../../core/model/schema.ts";
import {
  changedUnits,
  createRevertRecord,
  planRevert,
  recordCommit,
  type ConflictReason,
  type RevertKind,
  type RevertRecord,
} from "../../core/operations/revert.ts";
import { summarizeRecord, type TaskChangeSummary } from "../../core/operations/revertSummary.ts";
import { COMMITTED_EVENT, type CommittedEvent, type DocStore } from "../storage/documents.ts";

/**
 * Puntos de control del chat (spec 022 · D7): «Deshacer lo que hizo Nova».
 *
 * Un **encargo** va de `open` (la persona envía) a `close` (el hilo vuelve a idle/error). Mientras está
 * abierto, cada `committed` firmado con una de sus firmas se registra con `recordCommit` en el punto de
 * ese documento (uno por documento tocado). Los commits de otras firmas no se registran como del
 * agente, pero se anota **quién** tocó después cada unidad ya registrada: así el conflicto `changed`
 * dice «la cambiaste después» (persona), «la cambió otro agente» o «la cambió Nova en otro encargo».
 *
 * Persistidos en archivo privado si se configura recoveryFile, y solo los 3 últimos
 * encargos con cambios de cada hilo. El editor recibe resúmenes (`CheckpointInfo`), nunca valores.
 */

export const MAX_CHECKPOINT_TASKS = 3;
/** Firma con la que se aplica el deshacer: lo ejecuta la persona, sin zona. */
export const REVERT_SIGNATURE = "Tú";
const MAX_NODE_IDS = 500;
const RESERVED = new Set(["tú", "jav agent"]);

export const CHECKPOINT_ERRORS = {
  missing: "Ese punto de control ya no existe",
  already: "Ya deshiciste este encargo; ⌘Z vuelve a traerlo",
  running: (name: string) => `Detén a ${name} para deshacer su trabajo`,
  notActive: (docName: string) => `Abre «${docName}» para deshacer este encargo`,
  tooBig: "Este encargo cambió demasiadas capas para deshacerlo de golpe; usa ⌘Z",
  empty: "Este encargo no cambió nada que deshacer",
  race: "El documento cambió mientras se deshacía; inténtalo otra vez",
} as const;

/** Conflicto listo para el editor: `reason` es el texto que se muestra; `code`, el motivo de `planRevert`. */
export interface CheckpointConflict {
  kind: RevertKind;
  id: string;
  name: string;
  reason: string;
  code: ConflictReason;
}

export interface RevertOutcome {
  threadId: string;
  checkpointId: string;
  docId: string;
  /** Unidades deshechas (nodos, variables, ejes y páginas). */
  reverted: number;
  /** Nodos deshechos (para «capas»); el resto son variables, ejes o páginas. */
  revertedNodes: number;
  conflicts: CheckpointConflict[];
  info: CheckpointInfo;
}

export interface OpenOptions {
  /** Nombre propio del agente para los textos («Nova»). Por defecto, lo que va antes de « · » en la primera firma. */
  agentName?: string;
}

export interface CheckpointRecorder {
  /** Abre un encargo del hilo (cierra antes el anterior si seguía abierto). `signatures`: `agentLabel` de sus roles de diseño. */
  open(threadId: string, itemId: number, signatures: readonly string[], opts?: OpenOptions): void;
  /** Cierra el encargo abierto: sus puntos pasan a `ready` (los que no cambiaron nada se descartan). Devuelve `infos`. */
  close(threadId: string): CheckpointInfo[];
  /** Resúmenes de los puntos visibles del hilo, del más antiguo al más nuevo. */
  infos(threadId: string): CheckpointInfo[];
  /**
   * U5 · Qué cambió un encargo: ids, nombres y nombres de propiedades, sin valores. Exige el punto visible del hilo y
   * su documento exacto (`docId`); solo lo pide el WebSocket del editor.
   */
  changes(threadId: string, checkpointId: string, docId: string): TaskChangeSummary;
  /** Deshace un punto en un solo commit firmado «Tú». Lanza `Error` con el texto para la persona. */
  revert(threadId: string, checkpointId: string): Promise<RevertOutcome>;
  /** Olvida todo lo del hilo (hilo borrado). */
  forget(threadId: string): void;
  /** Deja de escuchar al `DocStore`. */
  dispose(): void;
}

export type CheckpointStore = Pick<DocStore, "get" | "commitIf" | "on" | "off"> & { readonly active: string };

export interface CheckpointRecorderOptions {
  store: CheckpointStore;
  /** Archivo privado versionado; se carga sin reabrir encargos ni reproducir escrituras. */
  recoveryFile?: string;
  /** Si el hilo está trabajando (además de tener un encargo abierto). */
  isRunning?: (threadId: string) => boolean;
  /** Algo cambió en los resúmenes del hilo (punto nuevo, cerrado, deshecho): el runner difunde el hilo. */
  onChange?: (threadId: string) => void;
  /** Ids de punto (pruebas). */
  newId?: () => string;
}

interface Point {
  id: string;
  threadId: string;
  /** Orden del encargo dentro del recorder (para quedarse con los 3 últimos). */
  task: number;
  itemId: number;
  docId: string;
  docName: string;
  agentName: string;
  signatures: ReadonlySet<string>;
  rec: RevertRecord;
  state: CheckpointInfo["state"];
  /** Última firma ajena que tocó cada unidad registrada (`node:id`, `var:nombre`, `theme:id`, `page:id`). */
  writers: Map<string, string>;
  changed: number | null;
  intent?: { before: string; after: string };
  /** U5 · solo en memoria (no se persiste): raíz → eliminada tras el último commit propio. */
  roots?: Map<string, boolean>;
  /** Componentes reutilizables tocados (raíz o anidados): sus instancias en otras raíces también cambian. */
  componentRoots?: Set<string>;
  rootsTruncated?: true;
  laterCommits?: number;
  restored?: true;
}

/** Padre y si es reutilizable, por nodo, de un documento inmutable (COW): una vez por objeto. */
interface ParentEntry { id: string; parent: string | null; reusable: boolean }
const parentIndexes = new WeakMap<JavDocument, Map<string, ParentEntry>>();
function parentIndex(doc: JavDocument): Map<string, ParentEntry> {
  let index = parentIndexes.get(doc);
  if (index) return index;
  index = new Map();
  for (const page of doc.pages) walk(page.children, (node, parent) => { index!.set(node.id, { id: node.id, parent: parent?.id ?? null, reusable: node.reusable === true }); });
  parentIndexes.set(doc, index);
  return index;
}

/** Raíz de cada nodo de un documento inmutable (COW): se calcula una vez por objeto. */
const rootIndexes = new WeakMap<JavDocument, Map<string, string>>();
function rootIndex(doc: JavDocument): Map<string, string> {
  let index = rootIndexes.get(doc);
  if (index) return index;
  index = new Map();
  for (const page of doc.pages) for (const root of page.children) walk([root], (node) => { index!.set(node.id, root.id); });
  rootIndexes.set(doc, index);
  return index;
}

interface Session {
  threadId: string;
  itemId: number;
  task: number;
  agentName: string;
  signatures: ReadonlySet<string>;
  points: Map<string, Point>;
}

const unitKey = (kind: RevertKind, id: string) => `${kind}:${id}`;

function keysOf(rec: RevertRecord): string[] {
  return [
    ...[...rec.nodes.keys()].map((id) => unitKey("node", id)),
    ...[...rec.variables.keys()].map((id) => unitKey("variable", id)),
    ...[...rec.themes.keys()].map((id) => unitKey("theme", id)),
    ...[...rec.pages.keys()].map((id) => unitKey("page", id)),
    ...[...rec.comments.keys()].map((id) => unitKey("comment", id)),
  ];
}

const hasKey = (rec: RevertRecord, key: string): boolean => {
  const at = key.indexOf(":");
  const kind = key.slice(0, at) as RevertKind;
  const id = key.slice(at + 1);
  const map = kind === "node" ? rec.nodes : kind === "variable" ? rec.variables : kind === "theme" ? rec.themes : kind === "comment" ? rec.comments : rec.pages;
  return map.has(id);
};

/**
 * Texto del motivo de un conflicto. `writer` es la última firma ajena que tocó la unidad después:
 * «Tú» (o desconocida) → la persona; una de las firmas del propio agente → otro encargo suyo.
 */
export function conflictReasonText(code: ConflictReason, agentName: string, writer: string | undefined, ownSignatures: ReadonlySet<string>): string {
  switch (code) {
    case "changed":
      if (writer === undefined || writer === REVERT_SIGNATURE) return "la cambiaste después";
      if (ownSignatures.has(writer)) return `la cambió ${agentName} en otro encargo`;
      return "la cambió otro agente";
    case "foreign":
      return `tiene dentro capas que no son de ${agentName}`;
    case "missing-parent":
      return "su contenedor ya no existe";
    case "in-use":
      return "la usa una instancia que se queda";
  }
}

let seq = 0;
const defaultId = () => `c${Date.now().toString(36)}${(++seq).toString(36)}`;

export function createCheckpointRecorder(opts: CheckpointRecorderOptions): CheckpointRecorder {
  const { store } = opts;
  const newId = opts.newId ?? defaultId;
  const sessions = new Map<string, Session>();
  const bySignature = new Map<string, Session>();
  const points = new Map<string, Point[]>();
  let tasks = 0;
  const stored = opts.recoveryFile ? readRecoveryFile(opts.recoveryFile) : undefined;
  if (stored !== undefined) {
    const data = savedCheckpointsSchema.parse(stored);
    const ids = new Set<string>();
    for (const raw of data.points) {
      if (ids.has(raw.id)) throw new Error("Puntos de control duplicados");
      ids.add(raw.id);
      const p: Point = { ...raw, rec: decodeCheckpoint(raw.rec), signatures: new Set(raw.signatures), writers: new Map(raw.writers), state: raw.state === "open" ? "ready" : raw.state, changed: null, restored: true };
      points.set(p.threadId, [...(points.get(p.threadId) ?? []), p]);
      tasks = Math.max(tasks, p.task);
    }
  }
  const persist = () => {
    if (opts.recoveryFile) writeRecoveryFile(opts.recoveryFile, { version: 1, points: [...points.values()].flat().map(({ roots: _roots, componentRoots: _cr, rootsTruncated: _t, laterCommits: _c, restored: _r, ...p }) => ({ ...p, rec: encodeCheckpoint(p.rec), signatures: [...p.signatures], writers: [...p.writers] })) });
  };
  // Un fallo posterior a committed nunca convierte un batch confirmado en uno fallido/reintentable.
  const persistConfirmed = () => {
    try { persist(); } catch (err) { console.error("[jav] no se pudo guardar el punto de control confirmado:", err); }
  };

  const changedOf = (p: Point) => (p.changed ??= changedUnits(p.rec));
  const visible = (p: Point) => p.rec.tooBig || p.state === "reverted" || changedOf(p) > 0;
  const info = (p: Point): CheckpointInfo => ({
    id: p.id,
    itemId: p.itemId,
    docId: p.docId,
    docName: p.docName,
    changed: changedOf(p),
    state: p.state,
    ...(p.rec.tooBig ? { tooBig: true as const } : {}),
    review: reviewOf(p),
  });

  const reviewOf = (p: Point): CheckpointReview => {
    const later = { you: 0, sameAgent: 0, other: 0 };
    for (const writer of p.writers.values()) {
      if (writer === REVERT_SIGNATURE) later.you++;
      else if (p.signatures.has(writer)) later.sameAgent++;
      else later.other++;
    }
    const global = globalOf(p);
    if (p.restored) return { roots: [], laterCommits: 0, laterEdits: later, restored: true, ...(global ? { global } : {}) };
    const all = [...(p.roots ?? new Map<string, boolean>())];
    return {
      roots: all.slice(0, MAX_REVIEW_ROOTS).map(([id, removed]) => (removed ? { id, removed: true as const } : { id })),
      ...(p.rootsTruncated || p.rec.tooBig || all.length > MAX_REVIEW_ROOTS ? { rootsTruncated: true as const } : {}),
      laterCommits: p.laterCommits ?? 0,
      laterEdits: later,
      ...(global ? { global } : {}),
    };
  };

  const globalOf = (p: Point): CheckpointReview["global"] => {
    const g = {
      variables: p.rec.variables.size + (p.rec.brand ? 1 : 0),
      themes: p.rec.themes.size,
      pages: p.rec.pages.size,
      components: p.componentRoots?.size ?? 0,
    };
    return g.variables || g.themes || g.pages || g.components ? g : undefined;
  };

  /** Anota las raíces que toca un commit propio (ids acotados; sin valores). */
  const noteRoots = (p: Point, e: CommittedEvent) => {
    const scratch = recordCommit(createRevertRecord(), e.prev, e.next);
    if (scratch.tooBig) { p.rootsTruncated = true; return; }
    const roots = (p.roots ??= new Map());
    const next = rootIndex(e.next);
    const prev = rootIndex(e.prev);
    for (const id of scratch.nodes.keys()) {
      // Mover una capa entre raíces toca las dos: la de origen y la de destino.
      for (const root of new Set([prev.get(id), next.get(id)])) {
        if (root === undefined) continue;
        const added = !roots.has(root);
        if (added && roots.size >= MAX_REVIEW_ROOTS * 4) { p.rootsTruncated = true; continue; }
        roots.set(root, !next.has(root));

      }
    }
    // Componentes reutilizables tocados en cada commit, también anidados o dentro de una raíz ya registrada: sus
    // instancias en otras raíces cambian (cambio global).
    const nextParents = parentIndex(e.next);
    const prevParents = parentIndex(e.prev);
    for (const id of scratch.nodes.keys()) {
      for (const index of [prevParents, nextParents]) {
        for (let at = index.get(id), guard = 0; at && guard < 256; at = at.parent ? index.get(at.parent) : undefined, guard++) {
          if (!at.reusable) continue;
          const set = (p.componentRoots ??= new Set());
          if (set.has(at.id) || set.size < MAX_REVIEW_ROOTS * 4) set.add(at.id);
        }
      }
    }
    // Una raíz que vuelve a existir (o desaparece) en un commit posterior del encargo actualiza su estado.
    for (const root of roots.keys()) roots.set(root, !next.has(root));
  };

  /** Puntos visibles de los `MAX_CHECKPOINT_TASKS` encargos más recientes (con algo que mostrar). */
  const recentVisible = (list: readonly Point[]): Point[] => {
    const shown = list.filter(visible);
    const keep = new Set([...new Set(shown.map((p) => p.task))].sort((a, b) => a - b).slice(-MAX_CHECKPOINT_TASKS));
    return shown.filter((p) => keep.has(p.task));
  };

  /**
   * Borra lo que ya no se muestra. Solo al cerrar: mientras un encargo sigue abierto, un punto puede
   * quedarse vacío (el agente deshace lo suyo) y no debe haber echado ya al encargo más antiguo.
   */
  const trim = (threadId: string) => {
    const list = points.get(threadId);
    if (!list) return;
    const open = sessions.get(threadId);
    const keep = new Set(recentVisible(list));
    const kept = list.filter((p) => keep.has(p) || (open !== undefined && p.task === open.task));
    if (kept.length) points.set(threadId, kept);
    else points.delete(threadId);
  };

  const pointFor = (session: Session, e: CommittedEvent): Point => {
    let point = session.points.get(e.docId);
    if (!point) {
      point = {
        id: newId(),
        threadId: session.threadId,
        task: session.task,
        itemId: session.itemId,
        docId: e.docId,
        docName: e.next.name,
        agentName: session.agentName,
        signatures: session.signatures,
        rec: createRevertRecord(),
        state: "open",
        writers: new Map(),
        changed: null,
      };
      session.points.set(e.docId, point);
      const list = points.get(session.threadId) ?? [];
      list.push(point);
      points.set(session.threadId, list);
      opts.onChange?.(session.threadId);
    }
    return point;
  };

  /** Anota la firma ajena en las unidades que ya registraron otros puntos de este documento. */
  const noteForeign = (e: CommittedEvent, own: Point | undefined) => {
    const others: Point[] = [];
    for (const list of points.values()) {
      for (const p of list) {
        if (p === own || p.docId !== e.docId || p.state === "reverted" || p.rec.tooBig) continue;
        others.push(p);
      }
    }
    if (!others.length) return;
    const scratch = recordCommit(createRevertRecord(), e.prev, e.next);
    if (scratch.tooBig) {
      // Cambio enorme: sin detalle, se atribuye todo lo registrado a esta firma.
      for (const p of others) for (const key of keysOf(p.rec)) p.writers.set(key, e.agent);
      return;
    }
    const touched = keysOf(scratch);
    for (const p of others) for (const key of touched) if (hasKey(p.rec, key)) p.writers.set(key, e.agent);
  };

  const onCommitted = (e: CommittedEvent) => {
    if (!e || e.prev === e.next) return;
    const session = bySignature.get(e.agent);
    if (!session && ![...points.values()].some(list => list.some(p => p.docId === e.docId && p.state !== "reverted"))) return;
    let own: Point | undefined;
    if (session) {
      own = pointFor(session, e);
      own.docName = e.next.name;
      if (!own.rec.tooBig) {
        recordCommit(own.rec, e.prev, e.next);
        own.changed = null;
      }
      noteRoots(own, e);
    }
    // Se difunde cuando cambia el resumen visible (paso a histórico o recuento de interferencia), no en cada commit.
    const summaryOf = (p: Point) => `${p.laterCommits ? 1 : 0}:${JSON.stringify(reviewOf(p).laterEdits)}`;
    const watched: { p: Point; before: string }[] = [];
    for (const list of points.values()) for (const p of list) {
      if (p === own || p.docId !== e.docId || p.state === "open") continue;
      watched.push({ p, before: summaryOf(p) });
      p.laterCommits = (p.laterCommits ?? 0) + 1;
    }
    noteForeign(e, own);
    persistConfirmed();
    const changed = new Set(watched.filter(({ p, before }) => summaryOf(p) !== before).map(({ p }) => p.threadId));
    for (const threadId of changed) opts.onChange?.(threadId);
  };
  store.on(COMMITTED_EVENT, onCommitted);

  const endSession = (threadId: string): Session | undefined => {
    const session = sessions.get(threadId);
    if (!session) return undefined;
    sessions.delete(threadId);
    for (const sig of session.signatures) if (bySignature.get(sig) === session) bySignature.delete(sig);
    return session;
  };

  const close = (threadId: string): CheckpointInfo[] => {
    const session = endSession(threadId);
    if (session) {
      for (const p of session.points.values()) if (p.state === "open") p.state = "ready";
      trim(threadId);
      persistConfirmed();
      if (session.points.size) opts.onChange?.(threadId);
    }
    return infos(threadId);
  };

  const infos = (threadId: string): CheckpointInfo[] => recentVisible(points.get(threadId) ?? []).map(info);

  return {
    open(threadId, itemId, signatures, o) {
      if (sessions.has(threadId)) close(threadId);
      const sigs = new Set(
        signatures.filter((s) => typeof s === "string" && s.trim() && !RESERVED.has(s.trim().toLowerCase()) && !RESERVED.has(s.split(" · ")[0]!.trim().toLowerCase())),
      );
      if (!sigs.size) return;
      const first = [...sigs][0]!;
      const agentName = o?.agentName?.trim() || first.split(" · ")[0]!.trim() || first;
      const session: Session = { threadId, itemId, task: ++tasks, agentName, signatures: sigs, points: new Map() };
      sessions.set(threadId, session);
      // Una firma es de un solo hilo (los nombres se reservan); si otro la tenía abierta, se le quita.
      for (const sig of sigs) {
        const prev = bySignature.get(sig);
        if (prev && prev !== session) close(prev.threadId);
        bySignature.set(sig, session);
      }
    },
    close,
    infos,
    changes(threadId, checkpointId, docId) {
      const point = recentVisible(points.get(threadId) ?? []).find((p) => p.id === checkpointId);
      if (!point) throw new Error(CHECKPOINT_ERRORS.missing);
      if (point.docId !== docId) throw new Error("Ese encargo es de otro documento");
      return summarizeRecord(point.rec, point.writers, point.signatures);
    },
    async revert(threadId, checkpointId) {
      const point = recentVisible(points.get(threadId) ?? []).find((p) => p.id === checkpointId);
      if (!point) throw new Error(CHECKPOINT_ERRORS.missing);
      if (point.state === "reverted") throw new Error(CHECKPOINT_ERRORS.already);
      if (sessions.has(threadId) || opts.isRunning?.(threadId)) throw new Error(CHECKPOINT_ERRORS.running(point.agentName));
      if (point.docId !== store.active) throw new Error(CHECKPOINT_ERRORS.notActive(point.docName));
      if (point.rec.tooBig) throw new Error(CHECKPOINT_ERRORS.tooBig);
      if (changedOf(point) === 0) throw new Error(CHECKPOINT_ERRORS.empty);

      // Dos intentos: si otro commit se cuela entre leer y aplicar, se recalcula una vez.
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = await store.get(point.docId);
        if (point.intent) {
          const hash = checkpointHash(current);
          if (hash === point.intent.after) {
            point.state = "reverted";
            delete point.intent;
            persistConfirmed();
            throw new Error(CHECKPOINT_ERRORS.already);
          }
          // No inferimos que una huella distinta significa fallo: pudo confirmarse y editarse después.
          throw new Error("Resultado de deshacer desconocido; conserva el documento y revisa su historial. No se repetirá el lote.");
        }
        // Mientras se leía el documento pudo arrancar un encargo de este hilo: no se deshace bajo sus pies.
        if (sessions.has(threadId) || opts.isRunning?.(threadId)) throw new Error(CHECKPOINT_ERRORS.running(point.agentName));
        let plan;
        try {
          plan = planRevert(point.rec, current);
        } catch (err) {
          if (err instanceof JavValidationError) throw new Error(err.message);
          throw err;
        }
        const conflicts: CheckpointConflict[] = plan.conflicts.map((c) => ({
          kind: c.kind,
          id: c.id,
          name: c.name,
          code: c.reason,
          reason: conflictReasonText(c.reason, point.agentName, point.writers.get(unitKey(c.kind, c.id)), point.signatures),
        }));
        const nodeIds = plan.reverted.filter((k) => !k.startsWith("$") && !k.includes(":"));
        const outcome = (): RevertOutcome => ({
          threadId,
          checkpointId,
          docId: point.docId,
          reverted: plan.reverted.length,
          revertedNodes: nodeIds.length,
          conflicts,
          info: info(point),
        });
        // Todo en conflicto: nada que aplicar; el punto sigue disponible.
        if (!plan.reverted.length) return outcome();
        point.intent = { before: checkpointHash(current), after: checkpointHash(plan.doc) };
        try { persist(); } catch (err) { delete point.intent; throw err; }
        const ok = await store.commitIf(point.docId, current, plan.doc, {
          agent: REVERT_SIGNATURE,
          summary: `Deshacer lo que hizo ${point.agentName}`,
          nodeIds: nodeIds.slice(0, MAX_NODE_IDS),
        });
        if (!ok) { delete point.intent; persist(); continue; }
        point.state = "reverted";
        delete point.intent;
        persistConfirmed();
        opts.onChange?.(threadId);
        return outcome();
      }
      throw new Error(CHECKPOINT_ERRORS.race);
    },
    forget(threadId) {
      endSession(threadId);
      points.delete(threadId);
      persist();
    },
    dispose() {
      store.off(COMMITTED_EVENT, onCommitted);
      persistConfirmed();
    },
  };
}
