import { flipOps, targetsOf, type FlipAxis } from "../../core/operations/flip.ts";
import { rotateOps } from "../../core/operations/rotate.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { findResolvedInEditor, isLockedInEditor } from "../lib/documentLookup.ts";
import { boundsOf } from "../lib/dom.ts";
import { responsiveProps, responsiveRoot } from "../../core/model/responsive.ts";
import { MAX_OPS_EDITOR } from "../../core/operations/limits.ts";
import { useResponsive } from "./responsive.ts";
import { resolveNumber } from "../../core/render/resolve.ts";
import { modesAt } from "../../core/render/theme.ts";
import { sendOps, showError } from "../services/net.ts";
import { inUndoGesture, repeatedGesture } from "./undoGesture.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/** Nombre del lote (historial/actividad) de cada volteo. */
export const FLIP_LABEL: Record<FlipAxis, string> = { x: "Voltear en horizontal", y: "Voltear en vertical" };

/** Texto del aviso tras voltear: «Volteada en horizontal» o «3 capas volteadas en horizontal». */
export function flipMessage(axis: FlipAxis, count: number): string {
  const where = axis === "x" ? "en horizontal" : "en vertical";
  return count === 1 ? `Volteada ${where}` : `${count} capas volteadas ${where}`;
}

/**
 * ⇧H / ⇧V, menú contextual y botones del Inspector (spec 013 · D8): voltea la selección en un solo lote.
 * `announce: false` (Inspector) no muestra el aviso: el botón ya lo dice con `aria-pressed`.
 */
export function flipSelection(axis: FlipAxis, opts?: { announce?: boolean }): void {
  const { doc, camera, selection } = useEditor.getState();
  if (!doc || selection.length === 0) return;
  try {
    const ops = flipOps(doc, selection, boundsOf(selection, camera.zoom), axis);
    if (!ops.length) return;
    sendOps(ops, FLIP_LABEL[axis]);
    if (opts?.announce !== false) {
      pushToast({ message: flipMessage(axis, ops.length), tone: "info", actions: [], duration: 2400, group: "flip" });
    }
  } catch (err) {
    showError((err as Error).message);
  }
}

/** Capa de dentro de una instancia bloqueada en su componente, ella o alguno de sus contenedores. */
function innerLocked(doc: JavDocument, id: string): boolean {
  const slash = id.indexOf("/");
  if (slash < 0) return false;
  const root = findResolvedInEditor(doc, id.slice(0, slash));
  const locked = (node: JavNode, up: boolean): boolean | null => {
    const now = up || node.locked === true;
    if (node.id === id) return now;
    for (const child of node.children ?? []) { const r = locked(child, now); if (r !== null) return r; }
    return null;
  };
  return !root || locked(root, false) !== false;
}

/** La capa como se ve: con la vista móvil o tablet que se esté editando. */
function viewedNode(doc: JavDocument): (id: string, node: JavNode) => JavNode {
  const { docId } = useEditor.getState();
  const preview = useResponsive.getState().preview;
  return (id, node) => preview?.docId === docId && responsiveRoot(doc, id)?.id === preview.rootId ? responsiveProps(node, preview.profile) : node;
}

/** Gira la selección 90° (menú contextual y paleta) en un solo lote. */
export function rotateSelection(turn: 90 | -90): void {
  const { doc, camera, selection: chosen } = useEditor.getState();
  if (!doc) return;
  // Antes de medir y calcular nada: las bloqueadas no cuentan y una selección enorme no congela el editor.
  const selection = chosen.filter((id) => !isLockedInEditor(doc, id) && !innerLocked(doc, id));
  if (!selection.length) return;
  if (selection.length > MAX_OPS_EDITOR) return showError(`Se pueden girar como mucho ${MAX_OPS_EDITOR} capas a la vez.`);
  try {
    const ops = rotateOps(doc, selection, boundsOf(selection, camera.zoom), turn, viewedNode(doc));
    if (ops.length) sendOps(ops, turn === 90 ? "Girar 90° a la derecha" : "Girar 90° a la izquierda");
  } catch (err) {
    showError((err as Error).message);
  }
}

export type TextAlign = "left" | "center" | "right" | "justify";

/** ⌥⌘L / ⌥⌘T / ⌥⌘R: alineación de los textos elegidos, también dentro de instancias. Las otras capas se ignoran. */
export function alignSelectedText(textAlign: TextAlign): void {
  const { doc, selection } = useEditor.getState();
  if (!doc) return;
  const texts = targetsOf(doc, selection).filter((t) => t.node.type === "text").map((t) => t.id);
  if (texts.length) sendOps(texts.map((id) => ({ op: "update", id, props: { textAlign } })), "Alinear texto");
}

/** ⌘B: negrita (700) en los textos elegidos; si todos lo son ya, peso normal. Las otras capas se ignoran. */
export function toggleBold(): void {
  const { doc, selection } = useEditor.getState();
  if (!doc) return;
  const texts = targetsOf(doc, selection).filter((t) => t.node.type === "text");
  if (!texts.length || texts.length > MAX_OPS_EDITOR) return;
  // El peso que se ve: el de la vista activa y, si es una variable, su valor en los modos de la capa.
  const viewed = viewedNode(doc);
  const bold = texts.every((t) => resolveNumber(doc, viewed(t.id, t.node).fontWeight, 400, modesAt(doc, t.id)) >= 700);
  sendOps(texts.map((t) => ({ op: "update", id: t.id, props: { fontWeight: bold ? 400 : 700 } })), bold ? "Quitar negrita" : "Negrita");
}

/** ⌘I y ⌘U: cursiva o subrayado en los textos elegidos; si todos lo tienen ya, se quita. */
export function toggleTextStyle(style: "italic" | "underline"): void {
  const { doc, selection } = useEditor.getState();
  if (!doc) return;
  const texts = targetsOf(doc, selection).filter((t) => t.node.type === "text");
  if (!texts.length || texts.length > MAX_OPS_EDITOR) return;
  const viewed = viewedNode(doc);
  const [key, off] = style === "italic" ? (["fontStyle", "normal"] as const) : (["textDecoration", "none"] as const);
  const on = texts.every((t) => viewed(t.id, t.node)[key] === style);
  sendOps(texts.map((t) => ({ op: "update", id: t.id, props: { [key]: on ? off : style } })), style === "italic" ? "Cursiva" : "Subrayado");
}

/** Tamaños enviados que el documento a la vista quizá aún no refleja: otra pulsación parte del último. */
const sentSizes = new Map<string, { through: Set<number>; to: number; at: number }>();
const SIZE_ECHO_MS = 1000;
/** Con pulsaciones en cola se espera más: descartarlas a la primera tardanza las perdería. */
const QUEUE_WAIT_MS = 10_000;
let queuedSteps: { place: string; steps: number } | null = null;
let stopSizes: (() => void) | null = null;
let sizesTimer: ReturnType<typeof setTimeout> | undefined;
const sizeProfile = (docId: string) => { const p = useResponsive.getState().preview; return p?.docId === docId ? p.profile : ""; };
/** En cuanto el documento muestra el tamaño enviado, u otro que no salió de aquí, deja de estar pendiente: un ⌘Z o el cambio de otra persona mandan. */
function watchSizes(): void {
  const end = (echoed = false) => {
    clearTimeout(sizesTimer); sentSizes.clear(); stopSizes?.(); stopSizes = null;
    const queued = queuedSteps;
    queuedSteps = null;
    const { docId, selection } = useEditor.getState();
    if (echoed && queued?.steps && queued.place === `${docId}\n${sizeProfile(docId)}\n${selection.join()}`) stepFontSize(queued.steps);
  };
  clearTimeout(sizesTimer);
  const since = Date.now();
  const expire = () => {
    if (queuedSteps && useEditor.getState().connected && Date.now() - since < QUEUE_WAIT_MS) sizesTimer = setTimeout(expire, SIZE_ECHO_MS);
    else end();
  };
  sizesTimer = setTimeout(expire, SIZE_ECHO_MS);
  if (stopSizes) return;
  stopSizes = useEditor.subscribe((s, prev) => {
    if (s.doc === prev.doc || !s.doc) return;
    const viewed = viewedNode(s.doc);
    for (const [key, sent] of sentSizes) {
      const [docId, id, profile] = key.split("\n") as [string, string, string];
      const target = docId === s.docId ? targetsOf(s.doc, [id])[0] : undefined;
      if (target && profile !== sizeProfile(docId)) continue;
      const shown = target && (viewed(id, target.node).fontSize ?? 16);
      if (typeof shown !== "number" || shown === sent.to || !sent.through.has(shown)) sentSizes.delete(key);
    }
    if (!sentSizes.size) end(true);
  });
}

/** ⇧⌘. y ⇧⌘,: un punto más o menos en cada texto elegido. Un tamaño que sale de una variable no se toca. */
export function stepFontSize(step: number): void {
  const { doc, docId, selection } = useEditor.getState();
  if (!doc) return;
  // En una vista responsive cada lote va contra la revisión que se ve: lo pulsado antes del eco se junta y sale después.
  const place = `${docId}\n${sizeProfile(docId)}\n${selection.join()}`;
  if (sizeProfile(docId) && sentSizes.size) {
    queuedSteps = { place, steps: (queuedSteps?.place === place ? queuedSteps.steps : 0) + step };
    return;
  }
  const next = new Map<string, { through: Set<number>; to: number; at: number }>();
  if (sentSizes.size > 1000) sentSizes.clear();
  const viewed = viewedNode(doc);
  const ops = targetsOf(doc, selection).flatMap((t) => {
    const size = viewed(t.id, t.node).fontSize ?? 16;
    if (t.node.type !== "text" || typeof size !== "number") return [];
    const key = `${docId}\n${t.id}\n${sizeProfile(docId)}`, sent = sentSizes.get(key);
    const pending = sent && Date.now() - sent.at < SIZE_ECHO_MS && sent.through.has(size) ? sent : null;
    const from = pending ? pending.to : size, to = Math.max(1, from + step);
    const through = new Set([...(pending?.through ?? []), from]);
    through.delete(to);
    next.set(key, { through, to, at: Date.now() });
    return [{ op: "update" as const, id: t.id, props: { fontSize: to } }];
  });
  if (!ops.length || ops.length > MAX_OPS_EDITOR) return;
  inUndoGesture(repeatedGesture(`font-size:${selection.join()}`), () => {
    // Sin conexión o rechazado no hay nada pendiente: la siguiente pulsación parte de lo que se ve.
    if (!sendOps(ops, "Tamaño del texto") || !useEditor.getState().connected) return;
    for (const [key, sent] of next) sentSizes.set(key, sent);
    watchSizes();
  });
}

/** Atajos de aspecto mientras se escribe en un texto del lienzo: valen para la capa entera (no hay texto con varios estilos). */
export function textStyleKey(e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;
  const key = e.key.toLowerCase();
  if (e.shiftKey) {
    if (e.code !== "Period" && e.code !== "Comma") return false;
    stepFontSize(e.code === "Period" ? 1 : -1);
    return true;
  }
  if (key !== "b" && key !== "i" && key !== "u") return false;
  if (!e.repeat) key === "b" ? toggleBold() : toggleTextStyle(key === "i" ? "italic" : "underline");
  return true;
}

/** Tiempo para que dos dígitos seguidos formen un número (4 y 5 → 45 %). */
export const OPACITY_PAIR_MS = 600;

/** Porcentaje tras pulsar un dígito: 5 → 50, 0 → 100; con uno anterior reciente, 4 y 5 → 45 y 0 y 0 → 0. */
export function opacityFromDigit(digit: number, previous: number | null): number {
  if (previous !== null) return previous * 10 + digit;
  return digit === 0 ? 100 : digit * 10;
}

let lastDigit: { digit: number; at: number; selection: string } | null = null;

/** En una instancia, quitar la opacidad devolvería la de su componente: 100 % se escribe. */
const inherits = (t: { id: string; node: JavNode }) => t.id.includes("/") || t.node.type === "instance";

/** 0–9 con capas elegidas: su opacidad, en un solo lote. Las bloqueadas no cambian. Devuelve si había algo que cambiar. */
export function typeOpacity(digit: number, now = Date.now()): boolean {
  const { doc, selection } = useEditor.getState();
  if (!doc || !selection.length) return false;
  const chosen = selection.join("\n");
  const paired = lastDigit && lastDigit.selection === chosen && now - lastDigit.at <= OPACITY_PAIR_MS ? lastDigit.digit : null;
  // Tras una pareja se empieza de cero: el tercer dígito no se une al segundo.
  lastDigit = paired === null ? { digit, at: now, selection: chosen } : null;
  const percent = opacityFromDigit(digit, paired);
  // Se manda siempre: el documento a la vista puede ir un dígito por detrás del servidor, que ya ignora lo que no cambia.
  const targets = targetsOf(doc, selection);
  // En una vista móvil o tablet, quitar el valor volvería al de escritorio.
  const adapted = useResponsive.getState().preview !== null;
  if (targets.length > MAX_OPS_EDITOR) {
    showError(`Se puede cambiar la opacidad de ${MAX_OPS_EDITOR} capas a la vez como mucho.`);
    return true;
  }
  if (targets.length) sendOps(targets.map((t) => ({ op: "update", id: t.id, props: { opacity: percent < 100 ? percent / 100 : inherits(t) || adapted ? 1 : null } })), `Opacidad ${percent} %`);
  return true;
}
