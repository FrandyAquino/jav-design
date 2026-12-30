import { createHash } from 'node:crypto';
import type { ChatThread } from '../../core/agents/chat.ts';
import type { DeliveryVerification } from '../../core/agents/deliveryVerification.ts';
import type { JavDocument, JavNode } from '../../core/model/types.ts';
import { walk } from '../../core/model/tree.ts';

export interface DeliverySnapshot { docId: string; revision: string; roots: Record<string, string> }
export interface DeliveryMutation { agent: string; before: Pick<DeliverySnapshot, 'docId' | 'roots'>; after: DeliverySnapshot }
export interface DeliveryRead {
  agent: string;
  kind: 'screenshot' | 'audit';
  rootIds: string[];
  before: DeliverySnapshot;
  after: DeliverySnapshot;
  ok: boolean;
  preview?: boolean;
  objectiveDefects?: number;
  truncated?: boolean;
}

const hashes = new WeakMap<object, string>();
const snapshots = new WeakMap<JavDocument, Record<string, string>>();
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value) ?? 'null').digest('hex');
const largeStrings = new Map<string, string>();
const MAX_CACHED_CHARACTERS = 64 * 1024 * 1024;
let cachedCharacters = 0;
function stringHash(value: string): string {
  const cached = largeStrings.get(value);
  if (cached) { largeStrings.delete(value); largeStrings.set(value, cached); return cached; }
  const result = digest(value);
  if (value.length > MAX_CACHED_CHARACTERS) return result;
  while (largeStrings.size >= 256 || cachedCharacters + value.length > MAX_CACHED_CHARACTERS) {
    const oldest = largeStrings.keys().next().value;
    if (oldest === undefined) break;
    largeStrings.delete(oldest); cachedCharacters -= oldest.length;
  }
  largeStrings.set(value, result); cachedCharacters += value.length;
  return result;
}
function hash(value: object): string {
  let result = hashes.get(value);
  if (!result) {
    const part = (entry: unknown): unknown => entry !== null && typeof entry === 'object'
      ? ['reference', hash(entry)] : typeof entry === 'string' && entry.length > 65_536
        ? ['large-string', stringHash(entry)] : ['value', typeof entry, entry];
    result = digest(Array.isArray(value)
      ? ['array', value.map(part)]
      : ['object', Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, entry]) => [key, part(entry)])]);
    hashes.set(value, result);
  }
  return result;
}

/** Componentes de una raíz en orden de recorrido, por identidad: `components(doc)` es su concatenación. */
const rootComponents = new WeakMap<JavNode, JavNode[]>();
function componentsIn(root: JavNode): JavNode[] {
  let out = rootComponents.get(root);
  if (!out) {
    const found: JavNode[] = [];
    walk([root], (n) => { if (n.reusable) found.push(n); });
    rootComponents.set(root, (out = found));
  }
  return out;
}
/** Huella de una raíz para un contexto (`shared` + página): una raíz intacta en el mismo contexto no se vuelve a firmar. */
const rootDigests = new WeakMap<JavNode, { context: string; value: string }>();

/**
 * Solo documentos inmutables del store: COW permite reutilizar huellas sin guardar contenido adicional. Se calcula
 * en cada commit (oyente de `committed`), así que lo que no cambió sale de cachés por identidad: componentes por raíz
 * y huella por raíz y contexto (docs/perf/HISTORY.md). Mismo resultado que recorrer y firmar todo.
 */
export function deliverySnapshot(docId: string, doc: JavDocument, revision: string): DeliverySnapshot {
  let roots = snapshots.get(doc);
  if (!roots) {
    // Los componentes y tokens pueden alterar una raíz sin cambiar su objeto. No basta su hash local.
    const all = doc.pages.flatMap((page) => page.children.flatMap(componentsIn));
    const shared = digest([hash(doc.variables), doc.themes && hash(doc.themes), doc.fonts && hash(doc.fonts), all.map(hash)]);
    roots = Object.create(null) as Record<string, string>;
    for (const page of doc.pages) {
      const { children, ...meta } = page;
      const pageHash = digest(meta);
      const context = `${shared}:${pageHash}`;
      for (const root of children) {
        const known = rootDigests.get(root);
        if (known?.context === context) roots[root.id] = known.value;
        else {
          const value = digest([shared, pageHash, hash(root)]);
          rootDigests.set(root, { context, value });
          roots[root.id] = value;
        }
      }
    }
    snapshots.set(doc, roots);
  }
  return { docId, revision, roots };
}

const MAX_ROOTS = 256;
interface RootEvidence {
  docId: string; rootId: string; hash?: string; revision: string;
  captured: boolean; audited: boolean; objectiveDefects?: number;
  stale: boolean; truncated?: boolean;
  removedByActor?: boolean;
}
interface State { roots: Map<string, RootEvidence>; enabled: boolean; exempt: boolean; rootsOverLimit: boolean }
const keyOf = (docId: string, rootId: string) => JSON.stringify([docId, rootId]);

/** Estado privado por encargo; solo publica contadores/ids. No confía en el texto del modelo. */
export class DeliveryRecorder {
  private states = new WeakMap<ChatThread, State>();

  begin(thread: ChatThread, options: { enabled: boolean; exempt: boolean; chain: boolean; critic: boolean }) {
    let state = options.chain ? this.states.get(thread) : undefined;
    if (!state) state = { roots: new Map(), enabled: options.enabled, exempt: options.exempt, rootsOverLimit: false };
    // Cada Crítico debe solicitar sus lecturas. El RPC puede entregar el mismo resultado vigente.
    if (options.critic) for (const root of state.roots.values()) { root.captured = false; root.audited = false; delete root.objectiveDefects; }
    this.states.set(thread, state);
    this.publish(thread, state);
  }

  mutation(threads: Iterable<ChatThread>, actor: ChatThread | undefined, event: DeliveryMutation): ChatThread[] {
    if (event.before.docId !== event.after.docId) return [];
    const changed = new Set([...Object.keys(event.before.roots), ...Object.keys(event.after.roots)].filter(id => event.before.roots[id] !== event.after.roots[id]));
    if (!changed.size) return [];
    const updated: ChatThread[] = [];
    for (const thread of threads) {
      const state = this.states.get(thread);
      if (!state) continue;
      let touched = false;
      for (const id of changed) {
        const key = keyOf(event.after.docId, id);
        let root = state.roots.get(key);
        if (!root && actor === thread) {
          if (state.roots.size >= MAX_ROOTS) { state.rootsOverLimit = true; touched = true; continue; }
          root = { docId: event.after.docId, rootId: id, revision: event.after.revision, captured: false, audited: false, stale: false };
          state.roots.set(key, root);
        }
        if (!root) continue;
        root.stale = root.stale || root.captured || root.audited;
        root.hash = event.after.roots[id];
        root.removedByActor = !root.hash && actor === thread;
        root.revision = event.after.revision;
        root.captured = false; root.audited = false;
        delete root.objectiveDefects; delete root.truncated;
        touched = true;
      }
      if (touched) { this.publish(thread, state); updated.push(thread); }
    }
    return updated;
  }

  read(thread: ChatThread, event: DeliveryRead) {
    const state = this.states.get(thread);
    if (!state || event.preview) return;
    for (const id of event.rootIds.slice(0, MAX_ROOTS)) {
      const root = state.roots.get(keyOf(event.before.docId, id));
      if (!root) continue; // Una capa hija, otro frame o documento nunca certifica la raíz tocada.
      const current = !!root.hash && event.before.docId === event.after.docId &&
        event.before.revision === event.after.revision && event.before.roots[id] === root.hash && event.after.roots[id] === root.hash;
      const ok = event.ok && current;
      // Una edición de otra raíz puede mantener esta huella, pero la pareja de lecturas debe compartir revisión.
      if (current && root.revision !== event.after.revision) {
        root.revision = event.after.revision;
        root.captured = false; root.audited = false;
        delete root.objectiveDefects; delete root.truncated;
      }
      if (event.kind === 'screenshot') root.captured = ok;
      else {
        root.audited = ok && !event.truncated && Number.isSafeInteger(event.objectiveDefects) && event.objectiveDefects! >= 0;
        root.objectiveDefects = root.audited ? event.objectiveDefects : undefined;
        root.truncated = event.truncated;
      }
      if (!current) root.stale = true;
      if (root.captured && root.audited) { root.stale = false; root.revision = event.after.revision; }
    }
    this.publish(thread, state);
  }

  private publish(thread: ChatThread, state: State) {
    const values = [...state.roots.values()];
    const roots: DeliveryVerification['roots'] = values.map(({ docId, rootId, revision, captured, audited, hash }) =>
      ({ docId, rootId, revision, captured, audited, ...(!hash ? { removed: true as const } : {}) }));
    const surviving = values.filter(root => root.hash);
    const hasObjectiveDefects = values.some(root => (root.objectiveDefects ?? 0) > 0);
    let status: DeliveryVerification['status'] = 'unverified';
    let reason = 'Faltan capturas y auditorías actuales de las raíces modificadas';
    if (state.rootsOverLimit) reason = 'La entrega supera el límite de raíces verificables';
    else if (!values.length && state.exempt) { status = 'not-required'; reason = 'Turno de lectura o planificación sin cambios'; }
    else if (!state.enabled) reason = 'El servidor no tiene observación de entrega';
    else if (!values.length) { status = 'not-required'; reason = 'No hubo cambios confirmados en este turno'; }
    else if (values.some(root => !root.hash && !root.removedByActor)) { status = 'stale'; reason = 'Otra persona o agente eliminó una raíz de la entrega'; }
    else if (!surviving.length) { status = 'not-required'; reason = 'Eliminación confirmada; no quedan raíces modificadas que capturar'; }
    else if (surviving.some(root => root.stale)) { status = 'stale'; reason = 'El documento cambió después de la evidencia o durante la captura'; }
    else if (surviving.some(root => root.truncated)) reason = 'La auditoría está truncada';
    else if (hasObjectiveDefects) reason = 'La auditoría detectó defectos estáticos; no se atribuyen automáticamente al encargo';
    else if (surviving.every(root => root.captured && root.audited)) { status = 'verified'; reason = 'Capturas y auditorías actuales de todas las raíces modificadas que permanecen'; }
    thread.deliveryVerification = { status, reason, roots, ...(hasObjectiveDefects ? { hasObjectiveDefects: true as const } : {}), ...(state.rootsOverLimit ? { scopeIncomplete: true as const } : {}) };
  }
}
