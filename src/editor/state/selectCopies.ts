import { locate } from "../../core/model/tree.ts";
import type { Op } from "../../core/operations/ops.ts";
import { guardResponsiveOps, sendConfirmedOps, showError } from "../services/net.ts";
import { rootBoxes } from "../lib/canvasMount.ts";
import { findResolvedInEditor } from "../lib/documentLookup.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { hundredths, type LastCopies, type Step } from "../lib/smartDuplicate.ts";
import { useEditor } from "./store.ts";
import { shiftIntoView, visibleWorld } from "./viewArea.ts";

/** Un lote de `duplicate` con un alias por copia: al confirmarse, el servidor dice qué id recibió cada uno. */
export const withCopyAliases = (ops: readonly Op[]): Op[] => ops.map((op, i) => (op.op === "duplicate" ? { ...op, as: `copia-${i}` } : op));

/**
 * Duplica y elige las copias propias por el id que confirma el servidor: buscarlas por su aspecto podría elegir la que
 * otra persona acaba de hacer de la misma capa. Se rinde si la persona elige otra cosa antes o si el documento no llega.
 */
export const duplicateAndSelect = (ops: readonly Op[], intent: string, options?: SelectOptions): Promise<boolean> => sendAndSelect(withCopyAliases(ops), intent, currentTarget(), options);

/** Original de cada copia del último duplicado, para que ⌘D repita lo que se movió. */
let copies: (LastCopies & { docId: string }) | null = null;
export function copiesOf(ids: readonly string[]): LastCopies | null {
  return copies && ids.length > 0 && copies.docId === useEditor.getState().docId && ids.every((id) => copies!.pairs.has(id)) ? copies : null;
}

export interface SelectOptions {
  /** Encuadra lo creado si queda fuera de la vista. */
  reveal?: boolean;
  /** Paso que repetía este duplicado (⌘D en serie). Sin él, el que separa copia y original (⌥arrastrar). */
  repeat?: Step | null;
  /** Se llama una vez: true cuando lo creado ya está elegido; false si no va a estarlo. */
  onSettled?: (selected: boolean) => void;
}
/** Separación de las copias con su original, si es la misma en todas. */
function stepOf(doc: JavDocument | null, pairs: ReadonlyMap<string, string>, at: LastCopies["at"]): Step | null {
  const steps = [...pairs].map(([copy, source]) => { const node = doc && locate(doc, source)?.node; return { dx: hundredths(at.get(copy)!.x - (node?.x ?? 0)), dy: hundredths(at.get(copy)!.y - (node?.y ?? 0)) }; });
  const [first] = steps;
  return first && (first.dx || first.dy) && steps.every((s) => s.dx === first.dx && s.dy === first.dy) ? first : null;
}
const SELECT_WAIT_MS = 10_000;

/** Documento y página donde empezó algo que tarda (leer archivos): el lote va ahí o no va. */
export interface OpsTarget { docId: string; page: string }
export const currentTarget = (): OpsTarget => { const s = useEditor.getState(); return { docId: s.docId, page: s.pageId }; };
export const DOCUMENT_CHANGED = "Cambiaste de documento antes de terminar. Vuelve a soltarlo o pegarlo donde lo quieras.";

/**
 * Envía un lote y, ya confirmado, elige lo que crean sus ops con alias (`as`) si la persona sigue donde estaba. Sin
 * conexión o si se rechaza, avisa, no toca la selección y devuelve false.
 */
export async function sendAndSelect(ops: Op[], intent: string, target: OpsTarget = currentTarget(), { reveal = false, repeat, onSettled }: SelectOptions = {}): Promise<boolean> {
  const { docId, page } = target;
  const { selection, docId: shown, doc: before } = useEditor.getState();
  const settled = (selected: boolean) => onSettled?.(selected);
  if (docId !== shown) { showError(DOCUMENT_CHANGED); settled(false); return false; }
  const guarded = guardResponsiveOps(ops, target);
  if (!guarded || !docId || !page) { settled(false); return false; }
  let ids: string[];
  try {
    const bound = await sendConfirmedOps({ docId, page, ops: guarded, intent });
    ids = guarded.flatMap((op) => ((op.op === "duplicate" || op.op === "insert") && op.as && bound[op.as] ? [bound[op.as]!] : []));
    const pairs = new Map(guarded.flatMap((op): [string, string][] => (op.op === "duplicate" && op.as && bound[op.as] ? [[bound[op.as]!, op.id]] : [])));
    const at = new Map([...pairs].map(([copy, source]) => {
      const props = guarded.find((op) => op.op === "duplicate" && op.as && bound[op.as] === copy) as { props?: { x?: number; y?: number } } | undefined;
      const node = before ? locate(before, source)?.node : undefined;
      return [copy, { x: props?.props?.x ?? node?.x ?? 0, y: props?.props?.y ?? node?.y ?? 0 }] as const;
    }));
    if (pairs.size) copies = { docId, pairs, at, repeat: repeat === undefined ? stepOf(before, pairs, at) : repeat };
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    settled(false);
    return false;
  }
  const untouched = () => { const s = useEditor.getState(); return s.docId === docId && s.pageId === page && s.selection === selection; };
  const select = () => {
    const { doc, setSelection } = useEditor.getState();
    if (!doc || !ids.every((id) => locate(doc, id)?.page.id === page)) return false;
    setSelection(ids);
    // ⌘Z quita las copias: vuelve a quedar elegido lo de antes.
    reselectWhenUndone(ids[0]!, selection);
    // Las copias que quedan enteras fuera de la vista no se notarían.
    if (reveal && outOfView(doc, ids)) useEditor.getState().requestFit(ids);
    return true;
  };
  if (!ids.length || !untouched()) { settled(false); return true; }
  if (select()) { settled(true); return true; }
  let selecting = false;
  const done = (selected: boolean) => { clearTimeout(timer); stop(); settled(selected); };
  const timer = setTimeout(() => done(false), SELECT_WAIT_MS);
  const stop = useEditor.subscribe((s, prev) => {
    // Elegir las copias también avisa aquí: no es la persona cambiando de selección.
    if (selecting) return;
    if (!untouched()) return done(false);
    if (s.doc === prev.doc) return;
    selecting = true;
    const selected = select();
    selecting = false;
    if (selected) done(true);
  });
  return true;
}

/** ¿Todas son raíces y ninguna asoma en la vista? */
function outOfView(doc: JavDocument, ids: readonly string[]): boolean {
  const { pageId } = useEditor.getState();
  if (!ids.every((id) => { const l = locate(doc, id); return !!l && !l.parent; })) return false;
  const all = rootBoxes(doc, pageId);
  const boxes = ids.flatMap((id) => all.get(id) ?? []);
  const { dx, dy } = shiftIntoView(boxes, visibleWorld());
  return dx !== 0 || dy !== 0;
}

/** Documento, página y capa creada → lo que estaba elegido antes. Vale para varios ⌘Z seguidos y tras rehacer. */
const previous = new Map<string, readonly string[]>();
const MAX_PREVIOUS = 100;
let watching = false;
const previousKey = (s: { docId: string; pageId: string }, id: string) => `${s.docId}\n${s.pageId}\n${id}`;

/**
 * Deshacer una agrupación, un duplicado o un pegado borra lo elegido: vuelve a elegir lo que había antes. Vale mientras
 * lo creado siga siendo la selección; elegir otra cosa lo deja como está.
 */
export function reselectWhenUndone(created: string, before: readonly string[]) {
  const key = previousKey(useEditor.getState(), created);
  previous.delete(key);
  previous.set(key, before);
  if (previous.size > MAX_PREVIOUS) previous.delete(previous.keys().next().value!);
  if (watching) return;
  watching = true;
  useEditor.subscribe((s, prev) => {
    if (s.doc === prev.doc || !s.doc || !prev.doc || s.docId !== prev.docId || s.pageId !== prev.pageId) return;
    const gone = prev.selection[0];
    const members = gone === undefined ? undefined : previous.get(previousKey(s, gone));
    if (!members || (s.selection !== prev.selection && s.selection.length) || !locate(prev.doc, gone!) || locate(s.doc, gone!)) return;
    const doc = s.doc;
    s.setSelection(members.filter((id) => !!findResolvedInEditor(doc, id) && locate(doc, id.split("/")[0]!)?.page.id === s.pageId));
  });
}
