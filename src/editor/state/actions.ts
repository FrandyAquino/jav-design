import { inUndoGesture, repeatedGesture } from "./undoGesture.ts";
import { setDraft, useTray } from "../services/attachments.ts";
import { notesText } from "../../core/model/note.ts";
import { zoomAt } from "../lib/camera.ts";
import { CLIPBOARD_MARK, arrangeOps, detachOps, flowStepOps, groupOps, nodeIdsText, parseClipboard, parseNodeIdsText, ungroupOps, type ArrangeMode, type ClipboardPayload, type GroupKind } from "../../core/operations/edit.ts";
import { codeSelection } from "../lib/codeTarget.ts";
import { getComponentReturn, resolveReturn, setComponentReturn } from "./componentReturn.ts";
import { similarIds } from "../../core/operations/similar.ts";
import type { AttachmentType } from "../../core/agents/chat.ts";
import { MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import { newId } from "../../core/model/id.ts";
import { sniffImage, type ImageInfo } from "../../core/model/imageInfo.ts";
import type { Op } from "../../core/operations/ops.ts";
import { componentUses } from "../../core/model/componentProps.ts";
import { collectIds, locate } from "../../core/model/tree.ts";
import { slotHostId } from "../../core/model/slots.ts";
import { activePage, isAbsolute, isLocked, topLayers, pageRoots } from "../lib/doc.ts";
import { chunkOps, confirmHint, confirmMessage, deletedMessage, deleteOps, needsConfirm, planDeletion, trimName, type DeletionPlan } from "../lib/deletion.ts";
import { dismissToast, pushToast } from "./toasts.ts";
import { boundsOf, nodeEl, parentIdOf } from "../lib/dom.ts";
import { afterTravel, guardResponsiveOps, sendConfirmedOps, sendOps, sendOpsPatch, showError } from "../services/net.ts";
import { clipboardExtras, planPaste, type PastePlan } from "../../core/operations/pastePlan.ts";
import type { JavDocument, JavNode, VariableConflictMode } from "../../core/model/types.ts";
import { askPasteConflict } from "./pasteConflicts.ts";
import { pasteStyleOps } from "../lib/pasteStyle.ts";
import { expandInstance, INSTANCE_LOOK, instanceChanged } from "../../core/render/resolve.ts";
import { targetsOf } from "../../core/operations/flip.ts";
import { MAX_OPS_EDITOR } from "../../core/operations/limits.ts";
import { anchorsHold, planPasteReplace, replaceAnchors, type ReplaceAnchor } from "../lib/pasteReplace.ts";
import { exportIconResolver } from "../lib/canvasIcons.ts";
import { duplicateOps } from "../lib/smartDuplicate.ts";
import { rootBoxes } from "../lib/canvasMount.ts";
import { copiesOf, currentTarget, duplicateAndSelect, reselectWhenUndone, sendAndSelect } from "./selectCopies.ts";
import { useEditor } from "./store.ts";
import { confirmCut, forgetCut, notePaste, pasteTarget, placePasted, rememberCut, type PasteSpot } from "./pasteTarget.ts";

/** Selección editable: sin nodos internos de instancias. */
const editableSelection = () => useEditor.getState().selection.filter((id) => !id.includes("/"));

function attempt(fn: () => void) {
  try {
    fn();
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

/** Lo último copiado en el editor: el menú contextual pega desde aquí si el sistema no deja leer el portapapeles. */
let lastCopy: ClipboardPayload | null = null;

export function copyPayload(): ClipboardPayload | null {
  const { doc, docId, camera } = useEditor.getState();
  // Con un padre y su hija elegidos, la hija ya va dentro del padre.
  const ids = doc ? topLayers(doc, editableSelection()) : [];
  if (!doc || ids.length === 0) return null;
  const nodes = ids.map((id) => locate(doc, id)?.node).filter((n) => !!n);
  // Spec 032 · D10: origen, variables, ejes y componentes para pegar en otro documento (opcionales).
  lastCopy = { kind: CLIPBOARD_MARK, nodes, bounds: boundsOf(ids, camera.zoom), ...clipboardExtras(doc, docId, nodes) };
  return lastCopy;
}

/**
 * Qué pegar a partir del portapapeles: el JSON de Jav (tipo propio o, en copias antiguas, el texto), o lo último
 * copiado aquí si el texto son justo sus ids (`Node ID: …`, lo único que va como texto plano).
 */
export function clipboardPayload(text: string, json = ""): ClipboardPayload | null {
  const full = parseClipboard(json) ?? parseClipboard(text);
  if (full) return full;
  const ids = parseNodeIdsText(text);
  const copied = lastCopy?.nodes.map((n) => n.id);
  return ids && copied && ids.length === copied.length && ids.every((id, i) => id === copied[i]) ? lastCopy : null;
}

/** Copiar/cortar desde el menú: no hay evento `copy`, se escribe con la API del portapapeles (solo los ids). */
export async function copySelection(cut: boolean) {
  const payload = copyPayload();
  if (!payload) return;
  try {
    await navigator.clipboard.writeText(nodeIdsText(payload.nodes.map((n) => n.id)));
  } catch {
    // Sin permiso: queda en lastCopy y se puede pegar dentro del editor.
  }
  if (cut) deleteSelection({ cut: true });
}

/** Pegar desde el menú: el portapapeles del sistema si deja leerlo, si no lo último copiado aquí. */
async function readClipboardPayload(): Promise<ClipboardPayload | null> {
  try {
    // Si el sistema deja leer y hay otra cosa (texto de otra app), no se pega una copia vieja de Jav.
    return clipboardPayload(await navigator.clipboard.readText());
  } catch {
    // Lectura bloqueada (permiso o app de escritorio): lo último copiado en el editor.
    return lastCopy;
  }
}

export async function pasteFromMenu() {
  const payload = await readClipboardPayload();
  if (payload) paste(payload);
  else showError("No hay nada que pegar: copia capas de Jav primero");
}

const withComponents = (doc: JavDocument, components: JavNode[]): JavDocument =>
  components.length ? { ...doc, pages: [{ id: "portapapeles", name: "", children: components }, ...doc.pages] } : doc;

/** ⌥⌘V: el aspecto de la primera capa copiada en las elegidas, en un solo lote. El destino se fija antes de leer el portapapeles. */
export async function pasteStyle() {
  const { docId, pageId, selection } = useEditor.getState();
  if (!selection.length) return;
  const payload = await readClipboardPayload();
  const s = useEditor.getState();
  if (!s.doc || s.docId !== docId || s.pageId !== pageId || s.selection !== selection) return;
  const copied = payload?.nodes[0];
  if (!copied) return showError("No hay ningún estilo que pegar: copia antes una capa con ⌘C");
  attempt(() => {
    // Una instancia guarda solo sus cambios: su aspecto es el del componente ya aplicado.
    // Con las definiciones que viajan en la copia: el mismo id puede ser otro componente en este documento.
    const source = copied.type === "instance" ? expandInstance(withComponents(s.doc!, [...(payload.components ?? []), ...payload.nodes]), copied) : copied;
    if (!source) return showError("El componente de la capa copiada no está en este documento");
    const ops = pasteStyleOps(s.doc!, source, targetsOf(s.doc!, selection).filter((t) => !isLocked(s.doc!, t.id)));
    if (ops.length > MAX_OPS_EDITOR) return showError(`Se puede pegar el estilo en ${MAX_OPS_EDITOR} capas a la vez como mucho.`);
    if (ops.length) sendOps(ops, "Pegar estilo");
  });
}

/** Aviso de un plan de pegado (varios avisos: el primero y cuántos más). Lo comparten «Pegar» y «Pegar para reemplazar». */
function pushPasteWarnings(warnings: readonly string[]) {
  if (!warnings.length) return;
  const [first, ...rest] = warnings;
  pushToast({ message: first!, hint: rest.length ? (rest.length === 1 ? rest[0] : `y ${rest.length} avisos más`) : undefined, tone: "info", actions: [], duration: 6000, group: "paste" });
}

const replaceInfo = (message: string) => void pushToast({ message, tone: "info", actions: [], duration: 5000, group: "paste-replace" });

/**
 * ⇧⌘R / «Pegar para reemplazar»: las capas elegidas se sustituyen por las copiadas, en un solo lote (un ⌘Z).
 * El destino (documento, página y capas) se fija ANTES de leer el portapapeles: si cambia mientras se espera, no se
 * reemplaza nada. Las capas nuevas solo se eligen si el servidor confirmó el lote y la persona sigue donde estaba.
 */
export async function pasteReplace() {
  const origin = { docId: useEditor.getState().docId, pageId: useEditor.getState().pageId, selection: [...useEditor.getState().selection] };
  // Página y padre reales de cada capa elegida: la selección y la página visible pueden seguir iguales aunque otro
  // editor haya movido la capa a otra página o contenedor.
  const doc0 = useEditor.getState().doc;
  const anchors = doc0 ? replaceAnchors(doc0, origin.selection) : new Map<string, ReplaceAnchor | null>();
  const payload = await readClipboardPayload();
  const now = () => useEditor.getState();
  const sameDestination = () => now().docId === origin.docId && now().pageId === origin.pageId && now().selection.length === origin.selection.length && now().selection.every((id, i) => id === origin.selection[i]);
  if (!now().doc) return;
  if (!sameDestination()) return replaceInfo("La selección cambió mientras se leía el portapapeles: no se reemplazó nada. Vuelve a intentarlo.");
  // El plan y el envío siguen en el mismo tick que esta comprobación: no queda hueco para otro cambio.
  if (!anchorsHold(now().doc!, anchors)) return replaceInfo("Una capa elegida cambió de página o de contenedor mientras se leía el portapapeles: no se reemplazó nada. Vuelve a intentarlo.");
  if (!payload) return void showError("No hay nada que pegar: copia capas de Jav primero");
  const result = planPasteReplace(now().doc!, origin.docId, payload, origin.selection);
  if ("problem" in result) return replaceInfo(result.problem);
  const { plan } = result;
  // La misma guarda de estructura que el resto de lotes (vista previa responsive).
  const ops = guardResponsiveOps(plan.ops);
  if (!ops) return;
  const variables = plan.variables && Object.keys(plan.variables).length ? plan.variables : undefined;
  const themes = plan.themes && Object.keys(plan.themes).length ? plan.themes : undefined;
  try {
    await sendConfirmedOps({ docId: origin.docId, page: origin.pageId, ops, intent: "Pegar para reemplazar", ...(variables ? { variables } : {}), ...(themes ? { themes } : {}) });
  } catch (err) {
    return void showError(err instanceof Error ? err.message : String(err));
  }
  pushPasteWarnings(plan.warnings);
  if (sameDestination()) now().setSelection(plan.ids);
}

/** ⌘D pulsados mientras se confirma el anterior: cada uno parte de las copias ya elegidas. */
let duplicating: { selection: readonly string[]; docId: string; queued: number } | null = null;
const MAX_QUEUED = 8;

export function duplicateSelection() {
  const { doc, docId, pageId, selection } = useEditor.getState();
  if (duplicating && duplicating.selection === selection && duplicating.docId === docId) {
    duplicating.queued = Math.min(duplicating.queued + 1, MAX_QUEUED);
    return;
  }
  const ids = doc ? topLayers(doc, editableSelection()) : [];
  if (!doc || !ids.length) return;
  // Otra selección es otro encargo: lo pendiente del anterior se olvida.
  const run = { selection, docId, queued: 0 };
  duplicating = run;
  const { ops, repeat } = duplicateOps(doc, ids, copiesOf(ids), () => rootBoxes(doc, pageId));
  void duplicateAndSelect(ops, "Duplicar", { reveal: true, repeat, onSettled: (selected) => {
    if (duplicating !== run) return;
    duplicating = null;
    if (!selected || run.queued === 0) return;
    duplicateSelection();
    if (duplicating) (duplicating as { queued: number }).queued = run.queued - 1;
  } });
}

/** Mostrar u ocultar: si alguna está visible se ocultan todas; si todas están ocultas se muestran. */
export function toggleVisibility() {
  const { doc } = useEditor.getState();
  const ids = editableSelection();
  if (!doc || !ids.length) return;
  const show = ids.every((id) => locate(doc, id)?.node.visible === false);
  sendOps(ids.map((id) => ({ op: "update", id, props: { visible: show ? null : false } })), show ? "Mostrar" : "Ocultar");
}

/** Bloquear o desbloquear, con la misma regla que mostrar/ocultar. */
export function toggleLock() {
  const { doc } = useEditor.getState();
  const ids = editableSelection();
  if (!doc || !ids.length) return;
  const unlock = ids.every((id) => locate(doc, id)?.node.locked === true);
  sendOps(ids.map((id) => ({ op: "update", id, props: { locked: unlock ? null : true } })), unlock ? "Desbloquear" : "Bloquear");
}

export function arrange(mode: ArrangeMode) {
  const { doc } = useEditor.getState();
  if (!doc) return;
  const ops = arrangeOps(doc, editableSelection(), mode);
  if (ops.length) sendOps(ops, "Ordenar");
}

/** ⌥⌘K: cada frame elegido pasa a ser componente; lo que no es un frame se envuelve en uno. */
export function makeComponent() {
  const { doc } = useEditor.getState();
  if (!doc) return;
  const nodes = editableSelection().flatMap((id) => locate(doc, id)?.node ?? []);
  const frames: Op[] = nodes.filter((n) => n.type === "frame" && !n.reusable).map((n) => ({ op: "update", id: n.id, props: { reusable: true } }));
  const loose = nodes.filter((n) => n.type !== "frame" && !n.reusable);
  // Los frames y lo suelto, en un solo lote: un ⌘Z lo deshace entero.
  if (loose.length) return group("component", loose.length === 1 ? loose[0]!.name : undefined, { ids: loose.map((n) => n.id), also: frames });
  if (frames.length) sendOps(frames, "Crear componente");
}

/** «Reutilizable» del Inspector. Un componente con instancias no deja de serlo: se quedarían vacías. */
export function setReusable(id: string, on: boolean): void {
  const { doc } = useEditor.getState();
  if (!doc) return;
  const uses = on ? 0 : componentUses(doc, id);
  if (uses) return void pushToast({ message: `${uses === 1 ? "Una capa usa" : `${uses} capas usan`} este componente: desvincúlalas o elige otro en ellas antes`, tone: "info", actions: [], duration: 5000, group: "component" });
  sendOps([{ op: "update", id, props: { reusable: on || null }, ...(on ? {} : { expectedUnused: true as const }) }], on ? "Crear componente" : "Quitar componente");
}

function selectedInstance() {
  const { doc, selection } = useEditor.getState();
  const node = doc && selection.length === 1 ? locate(doc, selection[0]!)?.node : null;
  return node?.type === "instance" ? node : null;
}

export function detachInstance() {
  const inst = selectedInstance();
  if (inst) attempt(() => sendOps(detachOps(useEditor.getState().doc!, inst.id), "Desvincular instancia"));
}

/** «Restablecer cambios»: quita overrides, valores de propiedades (spec 031 · D13) y el aspecto propio, en un lote. Conserva sitio y tamaño. */
export function resetInstance() {
  const inst = selectedInstance();
  if (inst && instanceChanged(inst)) sendOps([{ op: "update", id: inst.id, props: { overrides: null, propValues: null, ...Object.fromEntries(INSTANCE_LOOK.filter((key) => inst[key] !== undefined).map((key) => [key, null])) } }], "Restablecer instancia");
}

export function goToMainComponent() {
  const inst = selectedInstance();
  const { doc } = useEditor.getState();
  const found = inst?.ref && doc ? locate(doc, inst.ref) : null;
  if (!found) {
    showError("El componente de esta instancia ya no existe");
    return;
  }
  const from = useEditor.getState();
  if (inst && from.docId && from.pageId) setComponentReturn({ docId: from.docId, pageId: from.pageId, instanceId: inst.id, mainId: found.node.id });
  // Puede vivir en otra página: se entra en ella (enterPage vacía la selección) y luego se elige y encuadra.
  useEditor.getState().setPage(found.page.id);
  useEditor.getState().setSelection([found.node.id]);
  useEditor.getState().requestFit([found.node.id]);
}

/**
 * Vuelve a la instancia desde la que se abrió el principal. Revalida documento, página e instancia: si algo
 * ya no existe, avisa y olvida la vuelta en lugar de llevar a otro sitio.
 */
export function returnToInstance(): boolean {
  const back = getComponentReturn();
  const { doc, docId } = useEditor.getState();
  setComponentReturn(null);
  if (!back) return false;
  const r = resolveReturn(doc, docId, back);
  if (!r.ok) {
    if (r.reason !== "document") showError(r.reason === "detached" ? "La instancia de origen se desvinculó del componente" : "La instancia de origen ya no existe");
    return false;
  }
  useEditor.getState().setPage(r.pageId);
  useEditor.getState().setSelection([r.id]);
  useEditor.getState().requestFit([r.id]);
  return true;
}

/** Esc: de un hijo a su contenedor; sin contenedor (o con varias capas), vacía la selección. */
export function selectParent() {
  const { doc, selection, setSelection } = useEditor.getState();
  const only = selection.length === 1 ? selection[0]! : null;
  // Contenido de un slot (spec 030): sube a la instancia, no al frame slot interno que lo pinta.
  const slotInst = doc && only && !only.includes("/") && slotHostId(doc, only) ? (locate(doc, only)?.parent?.id ?? null) : null;
  const parent = slotInst ?? (only ? parentIdOf(only) : null);
  setSelection(parent ? [parent] : []);
}

export function selectChildren() {
  const { doc, selection, setSelection } = useEditor.getState();
  const node = doc && selection.length === 1 ? locate(doc, selection[0]!)?.node : null;
  if (node?.children?.length) setSelection(node.children.map((c) => c.id));
}

export function zoomToSelection() {
  const { selection, requestFit } = useEditor.getState();
  if (selection.length) requestFit(selection);
}

/** ⌘+ / ⌘−: zoom ×1,25 alrededor del centro del lienzo visible (la barra de la derecha mide 240 px de media). */
export function zoomStep(out: boolean) {
  const s = useEditor.getState();
  const c = s.camera;
  s.setCamera(zoomAt(c, { x: window.innerWidth / 2 - 240, y: window.innerHeight / 2 }, out ? 1 / 1.25 : 1.25));
}

/**
 * Zoom al 100 % centrado en el lienzo (#50): una sola acción para el número del control, ⌘0/⇧0 y la paleta.
 * `center` en píxeles del viewport; sin él, el mismo centro que ⌘+/⌘−.
 */
export function zoomTo100(center?: { x: number; y: number }) {
  const s = useEditor.getState();
  const c = s.camera;
  s.setCamera(zoomAt(c, center ?? { x: window.innerWidth / 2 - 240, y: window.innerHeight / 2 }, 1 / c.zoom));
}

/** RePág/AvPág: página anterior o siguiente, sin dar la vuelta. */
export function stepPage(dir: -1 | 1) {
  const s = useEditor.getState();
  if (!s.doc) return;
  const pages = s.doc.pages;
  const next = pages[pages.findIndex((p) => p.id === activePage(s)?.id) + dir];
  if (next) s.setPage(next.id);
}

/** ⌘A: todas las capas raíz de la página activa. */
export function selectAll() {
  const s = useEditor.getState();
  s.setSelection(pageRoots(s.doc, s.pageId).map((n) => n.id));
}

/** Abre el renombrado en Capas, mostrando solo ese panel si estaba oculto. */
export function renameSelection() {
  const { selection, setPanel } = useEditor.getState();
  if (selection.length !== 1 || selection[0]!.includes("/")) return;
  setPanel("left", true);
  useEditor.setState({ renaming: selection[0]! });
}

export async function copyAsReact() {
  const ids = editableSelection();
  if (ids.length !== 1) return;
  try {
    const res = await fetch(`/api/export?format=react&node=${encodeURIComponent(ids[0]!)}`);
    if (!res.ok) throw new Error(`el servidor respondió ${res.status}`);
    await navigator.clipboard.writeText(await res.text());
  } catch (err) {
    showError(`No se pudo copiar como React: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Copiar como HTML (⌘⌥C, spec 028 · D6): el fragmento `html-css` de la selección como `text/html` y `text/plain`;
 * si el navegador no acepta `ClipboardItem`, solo el texto. Hijos de instancia: se copia su instancia raíz.
 * El exportador se carga al usarlo: no va en el chunk principal.
 */
export async function copyAsHtml() {
  const { doc, selection } = useEditor.getState();
  if (!doc) return;
  const { ids } = codeSelection(doc, selection);
  if (!ids.length) {
    showError("Selecciona una capa para copiarla como HTML");
    return;
  }
  // El HTML se genera tras cargar el exportador (import diferido). `clipboard.write` se llama ya, dentro del gesto,
  // con promesas de Blob: Safari exige la activación del usuario y un `await` previo la perdería.
  // Spec 033 · D9: los trazados de Material y Phosphor se precargan antes de exportar (sin ellos, `undefined`).
  const roots = ids.map((id) => locate(doc, id)?.node).filter((n): n is NonNullable<typeof n> => !!n);
  const html = Promise.all([import("../../core/export/code.ts"), exportIconResolver(doc, roots)]).then(([{ exportCode }, icons]) =>
    exportCode(doc, { ids }, "html-css", { fullDocument: false, assets: true }, icons).code,
  );
  const blob = (type: string) => html.then((text) => new Blob([text], { type }));
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/html": blob("text/html"), "text/plain": blob("text/plain") })]);
  } catch {
    let text: string;
    try {
      text = await html;
    } catch (err) {
      showError(`No se pudo generar el HTML: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      showError(`No se pudo copiar como HTML: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** Abre el chat con la selección como contexto y el foco en el mensaje. */
/** Abre el chat. Con notas adhesivas elegidas, su texto pasa al mensaje (detrás de lo que hubiera escrito). */
export function askAgent() {
  const { doc, selection, setTab } = useEditor.getState();
  const note = doc ? notesText(doc, selection) : null;
  if (note) {
    const draft = useTray.getState().draft.trimEnd();
    setDraft(draft ? `${draft}\n\n${note}` : note);
  }
  setTab("agent");
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensaje para el agente"]')?.focus());
}

/** Flechas: mueve lo que se puede mover libremente y no está bloqueado; en un auto layout, cambia el orden. */
export function nudgeSelection(dx: number, dy: number): boolean {
  const { doc } = useEditor.getState();
  if (!doc) return false;
  const movable = topLayers(doc, editableSelection()).filter((id) => isAbsolute(doc, id) && !isLocked(doc, id));
  if (!movable.length) {
    const flowing = topLayers(doc, editableSelection()).filter((id) => !isLocked(doc, id));
    const ops = flowing.length ? flowStepOps(doc, flowing, Math.sign(dx), Math.sign(dy)) : null;
    if (ops?.length) inUndoGesture(repeatedGesture(`reorder:${flowing.join()}`), () => sendOps(ops, "Reordenar"));
    return ops !== null;
  }
  inUndoGesture(repeatedGesture(`nudge:${movable.join()}`), () => sendOps(
    movable.map((id) => {
      const n = locate(doc, id)!.node;
      return { op: "update", id, props: { x: (n.x ?? 0) + dx, y: (n.y ?? 0) + dy } };
    }),
    "Mover",
  ));
  return true;
}

/** Abre el menú contextual junto a la selección (⇧F10 o la tecla de menú). */
export function openContextMenuAtSelection(source: "canvas" | "layers", anchor?: Element | null) {
  const { selection } = useEditor.getState();
  const el = anchor ?? (selection.length ? nodeEl(selection[0]!) : null);
  const r = el?.getBoundingClientRect();
  const x = r ? Math.round(r.left + Math.min(r.width / 2, 120)) : Math.round(window.innerWidth / 2);
  const y = r ? Math.round(r.top + Math.min(r.height / 2, 24)) : Math.round(window.innerHeight / 2);
  useEditor.setState({ contextMenu: { x, y, source, keyboard: true } });
}

/** Misma regla que `isMac` de ui/tooltipModel.ts (state no puede importar ui). */
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Confirmación de borrado abierta: clave de la selección que la pidió y su aviso. */
let pendingDelete: { key: string; toastId: string } | null = null;
const selectionKey = (ids: readonly string[]) => [...ids].sort().join("\n");
/** Cuánto se espera a que el documento confirme el borrado antes de renunciar al aviso. */
const DELETE_ECHO_MS = 5000;

/**
 * Supr/⌫, «Borrar» (menú e Inspector) y ⌘X. Borrados grandes (2+ pantallas o 300+ nodos) piden confirmación en un
 * aviso; repetir con la misma selección la confirma. Al confirmar el documento, aviso «Borraste…» con Deshacer.
 */
export function deleteSelection(opts: { cut?: boolean } = {}) {
  const { doc, pageId } = useEditor.getState();
  const ids = editableSelection();
  if (!doc || !ids.length) return;
  const plan = planDeletion(doc, ids, pageId);
  if (!plan) return;
  const cut = !!opts.cut;
  const key = selectionKey(ids);
  if (!cut && needsConfirm(plan) && pendingDelete?.key !== key) {
    askDeleteConfirm(plan, key);
    return;
  }
  if (pendingDelete) dismissToast(pendingDelete.toastId);
  runDeletion(plan, cut);
}

function askDeleteConfirm(plan: DeletionPlan, key: string) {
  // Cambiar la selección descarta la confirmación (cerrarla la limpia en onClose).
  let unsubscribe = () => {};
  const toastId = pushToast({
    tone: "confirm",
    group: "delete",
    message: confirmMessage(plan),
    hint: confirmHint(isMac()),
    // La pista visual usa glifos de teclas; al lector le llega en palabras.
    announce: `${confirmMessage(plan)} Pulsa ${isMac() ? "Retroceso" : "Supr"} otra vez para confirmar, o Escape para cancelar.`,
    tip: plan.names.length > 1 || plan.names[0] !== trimName(plan.names[0]!) ? plan.names.join(", ") : undefined,
    duration: 8000,
    actions: [
      { label: "Borrar", tone: "danger", run: () => deleteSelection() },
      { label: "Cancelar", run: () => {} },
    ],
    onClose: () => {
      unsubscribe();
      if (pendingDelete?.toastId === toastId) pendingDelete = null;
    },
  });
  pendingDelete = { key, toastId };
  unsubscribe = useEditor.subscribe((s, prev) => {
    if (s.selection !== prev.selection && selectionKey(s.selection.filter((id) => !id.includes("/"))) !== key) dismissToast(toastId);
  });
}

const anyPresent = (ids: readonly string[]) => {
  const doc = useEditor.getState().doc;
  return !!doc && ids.some((id) => locate(doc, id));
};

function runDeletion(plan: DeletionPlan, cut: boolean) {
  if (cut) rememberCut(plan.ids);
  // Dónde se borró: el aviso y la selección que vuelve solo valen ahí.
  const { docId, pageId } = useEditor.getState();
  // El servidor rechaza lotes de más de 40 ops: borrados grandes van en varios.
  for (const batch of chunkOps(deleteOps(plan))) sendOps(batch, cut ? "Cortar" : "Borrar");
  useEditor.getState().setSelection([]);

  // El aviso sale solo cuando el documento confirma que ya no están; un error del servidor lo cancela.
  let done = false;
  const stop = () => {
    done = true;
    clearTimeout(timer);
    unsubscribe();
  };
  const timer = setTimeout(stop, DELETE_ECHO_MS);
  const unsubscribe = useEditor.subscribe((s, prev) => {
    if (done) return;
    if (s.docId !== docId || s.pageId !== pageId) return stop();
    if (s.error && s.error !== prev.error) { if (cut) forgetCut(); return stop(); }
    if (s.doc !== prev.doc && !anyPresent(plan.ids)) {
      stop();
      if (cut) confirmCut();
      showDeleted(plan, cut, docId, pageId);
      reselectWhenBack(plan.ids);
    }
  });
}

let stopReselect = () => {};
/** ⌘Z tras borrar devuelve también la selección, si al volver no hay nada elegido ni se cambió de sitio. Vale también tras pegar lo cortado y deshacer las dos cosas. */
function reselectWhenBack(ids: readonly string[]) {
  stopReselect();
  const { docId, pageId } = useEditor.getState();
  stopReselect = useEditor.subscribe((s, prev) => {
    if (s.docId !== docId || s.pageId !== pageId) return stopReselect();
    if (s.doc === prev.doc || !s.doc || !anyPresent(ids)) return;
    const doc = s.doc;
    stopReselect();
    if (s.selection.length) return;
    s.setSelection(ids.filter((id) => locate(doc, id)?.page.id === pageId));
  });
}

function showDeleted(plan: DeletionPlan, cut: boolean, docId: string, pageId: string | null) {
  const message = deletedMessage(plan, cut);
  const full = `${cut ? "Cortaste" : "Borraste"} ${plan.names.map((n) => `«${n}»`).join(" y ")}`;
  const trimmed = plan.names.some((n) => n !== trimName(n));
  // Si alguna capa vuelve a existir (⌘Z, otro editor, un agente) el aviso ya no tiene sentido.
  let unsubscribe = () => {};
  const toastId = pushToast({
    tone: "info",
    group: "delete",
    message,
    announce: plan.ids.length <= 2 ? full : undefined,
    tip: trimmed || plan.ids.length > 2 ? plan.names.join(", ") : undefined,
    duration: 6000,
    actions: [{ label: "Deshacer", keyshortcuts: "Meta+Z", run: () => restoreDeleted(plan) }],
    onClose: () => unsubscribe(),
  });
  unsubscribe = useEditor.subscribe((s, prev) => {
    // En otro documento, «Deshacer» escribiría en el equivocado; en otra página, sacaría a la persona de ella.
    if (s.docId !== docId || s.pageId !== pageId || (s.doc !== prev.doc && anyPresent(plan.ids))) dismissToast(toastId);
  });
}

/** Deshacer del aviso: reinserta (no usa undo(): su pila es global y desharía antes un cambio de un agente). */
function restoreDeleted(plan: DeletionPlan) {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  // Lo que ya volvió por otro camino no se reinserta (el lote fallaría entero por id repetido).
  const ops = plan.restore.filter((op) => op.op !== "insert" || !locate(doc, (op.node as { id: string }).id));
  if (!ops.length) return;
  const page = ops[0]!.op === "insert" ? ops[0].page : undefined;
  if (page && page !== useEditor.getState().pageId && doc.pages.some((p) => p.id === page)) useEditor.getState().setPage(page);
  for (const batch of chunkOps(ops)) sendOps(batch, "Restaurar");
  useEditor.getState().setSelection(plan.ids);
}

interface CurrentPaste { plan: PastePlan; ids: string[]; spot: PasteSpot; payload: ClipboardPayload }

/** Plan de pegar sobre el documento actual (ids nuevos en las raíces insertadas). */
function planCurrentPaste(payload: ClipboardPayload, mode: VariableConflictMode): CurrentPaste | null {
  const { doc, docId } = useEditor.getState();
  const where = pasteTarget(payload);
  if (!doc || !where) return null;
  const plan = planPaste(doc, docId, payload, where.parent, where.offset, mode);
  const taken = collectIds(doc);
  const ids: string[] = [];
  for (const op of plan.ops) {
    if (op.op !== "insert") continue;
    const id = newId(taken);
    (op.node as Record<string, unknown>).id = id;
    ids.push(id);
  }
  return { plan, ids, spot: placePasted(plan.ops, where, payload), payload };
}

/** Un solo lote «Pegar» (ops + variables + ejes: un commit, un ⌘Z) y selección de lo pegado. */
function sendPaste({ plan, ids, spot, payload }: CurrentPaste) {
  const sent = plan.variables || plan.themes ? sendOpsPatch(plan.ops, "Pegar", { variables: plan.variables, themes: plan.themes }) : sendOps(plan.ops, "Pegar");
  // Un lote rechazado por la guarda de responsive no deja elegidos ids que no existen.
  if (!sent) return;
  const before = useEditor.getState().selection;
  useEditor.getState().setSelection(ids);
  notePaste(payload, spot);
  if (ids.length) reselectWhenUndone(ids[0]!, before);
  pushPasteWarnings(plan.warnings);
}

/**
 * Pegar (spec 032 · D10). Mismo documento o portapapeles antiguo: como siempre (`planPaste` = `pasteOps`). De
 * otro documento con variables que chocan: pregunta con el diálogo «Variables con el mismo nombre» y, con la
 * elección, vuelve a planear sobre el documento de ese momento. Cancelar no envía nada.
 */
export function paste(payload: ClipboardPayload) {
  afterTravel(() => attempt(() => {
    const first = planCurrentPaste(payload, "keep");
    if (!first) return;
    if (!first.plan.conflicts.length) {
      sendPaste(first);
      return;
    }
    const docId = useEditor.getState().docId;
    void askPasteConflict({ source: typeof payload.source?.name === "string" ? payload.source.name : "otro documento", conflicts: first.plan.conflicts }).then((mode) => {
      if (!mode || useEditor.getState().docId !== docId) return;
      // El documento pudo cambiar con el diálogo abierto: se planea otra vez (ids libres, conflictos al día).
      attempt(() => {
        const next = planCurrentPaste(payload, mode);
        if (next) sendPaste(next);
      });
    });
  }));
}

/** Nombre del lote de cada forma de agrupar (spec 016 · D9). */
const GROUP_LABEL: Record<GroupKind | "component", string> = { group: "Agrupar", frame: "Envolver en frame", autoLayout: "Auto layout", component: "Crear componente" };

/** ⌘G crea un `group`; ⌥⌘G envuelve en un frame «Frame»; Mayús+A, en un frame con auto layout. Selecciona el contenedor nuevo. */
export function group(kind: GroupKind | "component", name = "Componente", part?: { ids: string[]; also: Op[] }) {
  attempt(() => {
    const { doc, camera } = useEditor.getState();
    const ids = part?.ids ?? editableSelection();
    if (!doc || ids.length === 0) return;
    const ops = groupOps(doc, ids, boundsOf(ids, camera.zoom), kind === "component" ? "frame" : kind);
    const id = newId(collectIds(doc));
    Object.assign((ops[0] as { node: Record<string, unknown> }).node, { id, ...(kind === "component" ? { name, reusable: true } : {}) });
    const also = part?.also ?? [], before = editableSelection();
    if (!sendOps([...ops, ...also], GROUP_LABEL[kind])) return;
    useEditor.getState().setSelection([...also.flatMap((op) => ("id" in op ? [op.id] : [])), id]);
    reselectWhenUndone(id, before);
  });
}

/** Shift+A: añade auto-layout al frame seleccionado o envuelve la selección en uno. */
export function addAutoLayout() {
  const { doc, camera } = useEditor.getState();
  const ids = editableSelection();
  if (!doc || ids.length === 0) return;
  const only = ids.length === 1 ? locate(doc, ids[0])?.node : null;
  if (only?.type === "frame" && (only.layout ?? "none") === "none" && only.children?.length) {
    const kids = only.children.map((c) => c.id);
    attempt(() => {
      // Reutiliza la deducción de dirección y gap agrupando dentro del propio frame.
      const ops = groupOps(doc, kids, boundsOf(kids, camera.zoom), "autoLayout");
      const insert = ops[0] as { node: Record<string, unknown> };
      sendOps(
        [
          { op: "update", id: only.id, props: { layout: insert.node.layout, gap: insert.node.gap ?? null, width: "hug", height: "hug" } },
          ...kids.map((id) => ({ op: "update" as const, id, props: { x: null, y: null } })),
        ],
        "Auto layout",
      );
    });
    return;
  }
  group("autoLayout");
}

export function ungroup() {
  attempt(() => {
    const { doc, camera, selection } = useEditor.getState();
    if (!doc || selection.length !== 1) return;
    const node = locate(doc, selection[0])?.node;
    if (!node) return;
    const kids = node.children?.map((c) => c.id) ?? [];
    // Grupo o frame. El propio contenedor también se mide: si gira sin tamaño numérico (grupo, hug/fill), ungroupOps necesita su caja.
    sendOps(ungroupOps(doc, node.id, boundsOf([...kids, node.id], camera.zoom)), "Desagrupar");
    useEditor.getState().setSelection(kids);
  });
}

const SIMILAR_TOAST = "similar";

/** Aviso informativo de «Seleccionar similares» (uno a la vez). */
function similarToast(message: string) {
  pushToast({ message, tone: "info", actions: [], duration: 4000, group: SIMILAR_TOAST });
}

/**
 * ⌥⌘A: selecciona en la página activa todo lo que se parece a la selección (spec 016 · D8). Las capas internas
 * de instancia no cuentan como semilla. Sin selección no hace nada (como el resto de acciones de selección).
 */
export function selectSimilar() {
  const state = useEditor.getState();
  const { doc, selection, setSelection } = state;
  const page = activePage(state);
  if (!doc || !page || selection.length === 0) return;
  const ids = similarIds(doc, page.id, selection.filter((id) => !id.includes("/")));
  if (ids.length === 0) {
    similarToast("Elige capas que no estén dentro de una instancia.");
    return;
  }
  const current = new Set(selection);
  if (ids.length === current.size && ids.every((id) => current.has(id))) {
    similarToast("No hay más capas parecidas en esta página.");
    return;
  }
  setSelection(ids);
  similarToast(ids.length === 1 ? "1 capa seleccionada" : `${ids.length} capas parecidas seleccionadas`);
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Bytes de cabecera que basta leer para detectar el tipo y las medidas (JPEG puede tener el SOF tras EXIF). */
const SNIFF_BYTES = 64 * 1024;

const MIME: Record<AttachmentType, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

/**
 * Inserta imágenes como nodos `image` (data URI) en la raíz de la página activa, en la posición del canvas indicada.
 * El tipo se decide por magic bytes (`sniffImage`), nunca por la extensión ni por `File.type`.
 */
export async function insertImages(files: File[], at: { x: number; y: number }, target = currentTarget()) {
  if (!useEditor.getState().doc || files.length === 0) return;
  const ops: Op[] = [];
  let x = at.x;
  for (const file of files) {
    let info: ImageInfo | null = null;
    try {
      info = sniffImage(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
    } catch {
      info = null;
    }
    if (!info) {
      showError(`«${file.name}» no es una imagen compatible; usa PNG, JPG, WebP o GIF`);
      continue;
    }
    if (file.size > MAX_CANVAS_IMAGE_BYTES) {
      showError(`"${file.name}" pesa más de ${MAX_CANVAS_IMAGE_BYTES / (1024 * 1024)} MB; usa una imagen más ligera o una URL`);
      continue;
    }
    const src = await readAsDataUrl(new Blob([file], { type: MIME[info.type] }));
    const width = info.width || 240;
    const height = info.height || 160;
    const scale = Math.min(1, 800 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    ops.push({
      op: "insert",
      parent: null,
      node: { type: "image", name: file.name.replace(/\.[^.]+$/, "") || "Imagen", src, x: Math.round(x), y: Math.round(at.y), width: w, height: h },
    });
    x += w + 24;
  }
  // Los ids se reservan al final: el documento pudo cambiar mientras se leían los archivos.
  const doc = useEditor.getState().doc;
  if (!doc || ops.length === 0) return;
  const taken = collectIds(doc);
  ops.forEach((op, i) => {
    if (op.op !== "insert") return;
    (op.node as Record<string, unknown>).id = newId(taken);
    op.as = `imagen-${i}`;
  });
  await sendAndSelect(ops, "Imagen", target);
}

const LAYER_SEARCH = '#editor-panel-left input[aria-label="Buscar capas"]';

/** ⌘F: abre Capas y enfoca su buscador (nombre, texto e id de la página). */
export function focusLayerSearch(): void {
  useEditor.getState().setPanel("left", true);
  const focus = () => {
    const input = document.querySelector<HTMLInputElement>(LAYER_SEARCH);
    input?.focus();
    input?.select();
    return !!input;
  };
  requestAnimationFrame(() => {
    if (focus()) return;
    document.getElementById("left-tab-layers")?.click();
    requestAnimationFrame(focus);
  });
}

/** Lleva la capa a la vista sin cambiar el zoom: no mueve nada si ya se ve entera y la centra si no. */
export function revealLayer(id: string): void {
  useEditor.getState().setSelection([id]);
  if (nodeEl(id)) return centerLayer(id);
  // Lejos de la cámara no está montada: al elegirla se monta, y se mide en el fotograma siguiente.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const s = useEditor.getState();
    if (s.selection.length !== 1 || s.selection[0] !== id) return;
    if (nodeEl(id)) centerLayer(id);
    else s.requestFit([id]);
  }));
}

function centerLayer(id: string) {
  const s = useEditor.getState();
  const box = nodeEl(id)?.getBoundingClientRect();
  const view = document.querySelector("[data-jav-viewport]")?.getBoundingClientRect();
  if (!view || !box) return;
  if (box.left >= view.left && box.top >= view.top && box.right <= view.right && box.bottom <= view.bottom) return;
  s.setCamera({ ...s.camera, x: s.camera.x + (view.left + view.right - box.left - box.right) / 2, y: s.camera.y + (view.top + view.bottom - box.top - box.bottom) / 2 });
}
