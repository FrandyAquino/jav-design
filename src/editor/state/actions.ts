import { zoomAt } from "../lib/camera.ts";
import { CLIPBOARD_MARK, arrangeOps, detachOps, groupOps, nodeIdsText, parseClipboard, parseNodeIdsText, pasteOps, ungroupOps, type ArrangeMode, type ClipboardPayload, type GroupKind } from "../../core/operations/edit.ts";
import { codeSelection } from "../lib/codeTarget.ts";
import { getComponentReturn, resolveReturn, setComponentReturn } from "./componentReturn.ts";
import { similarIds } from "../../core/operations/similar.ts";
import type { AttachmentType } from "../../core/agents/chat.ts";
import { MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import { newId } from "../../core/model/id.ts";
import { sniffImage, type ImageInfo } from "../../core/model/imageInfo.ts";
import type { Op } from "../../core/operations/ops.ts";
import { collectIds, locate } from "../../core/model/tree.ts";
import { slotHostId } from "../../core/model/slots.ts";
import { activePage, isAbsolute, isLocked, pageRoots } from "../lib/doc.ts";
import { chunkOps, confirmHint, confirmMessage, deletedMessage, deleteOps, needsConfirm, planDeletion, trimName, type DeletionPlan } from "../lib/deletion.ts";
import { dismissToast, pushToast } from "./toasts.ts";
import { boundsOf, nodeEl, parentIdOf } from "../lib/dom.ts";
import { sendOps, sendOpsPatch, showError } from "../services/net.ts";
import { clipboardExtras, planPaste, type PastePlan } from "../../core/operations/pastePlan.ts";
import type { VariableConflictMode } from "../../core/model/types.ts";
import { askPasteConflict } from "./pasteConflicts.ts";
import { exportIconResolver } from "../lib/canvasIcons.ts";
import { useEditor } from "./store.ts";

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
  const ids = editableSelection();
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
export async function pasteFromMenu() {
  let payload: ClipboardPayload | null;
  try {
    // Si el sistema deja leer y hay otra cosa (texto de otra app), no se pega una copia vieja de Jav.
    payload = clipboardPayload(await navigator.clipboard.readText());
  } catch {
    // Lectura bloqueada (permiso o app de escritorio): lo último copiado en el editor.
    payload = lastCopy;
  }
  if (payload) paste(payload);
  else showError("No hay nada que pegar: copia capas de Jav primero");
}

export function duplicateSelection() {
  const ids = editableSelection();
  if (ids.length) sendOps(ids.map((id) => ({ op: "duplicate", id })), "Duplicar");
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

export function makeComponent() {
  const { doc } = useEditor.getState();
  const frames = editableSelection().filter((id) => doc && locate(doc, id)?.node.type === "frame" && !locate(doc, id)?.node.reusable);
  if (frames.length) sendOps(frames.map((id) => ({ op: "update", id, props: { reusable: true } })), "Crear componente");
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

/** «Restablecer cambios»: quita overrides y valores de propiedades (spec 031 · D13) en un lote. */
export function resetInstance() {
  const inst = selectedInstance();
  if (inst && (inst.overrides || inst.propValues)) sendOps([{ op: "update", id: inst.id, props: { overrides: null, propValues: null } }], "Restablecer instancia");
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

export async function copyAsPng() {
  const { selection, docId } = useEditor.getState();
  if (selection.length !== 1) return;
  try {
    const { screenshot } = await import("../services/screenshot.ts");
    if (useEditor.getState().docId !== docId) throw new Error("El documento cambió antes de la captura.");
    const shot = await screenshot({ id: selection[0]!, scale: 2 });
    const blob = await (await fetch(`data:image/png;base64,${shot.data}`)).blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  } catch (err) {
    showError(`No se pudo copiar como PNG: ${err instanceof Error ? err.message : String(err)}`);
  }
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
export function askAgent() {
  useEditor.getState().setTab("agent");
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensaje para el agente"]')?.focus());
}

/** Flechas: mueve lo que se puede mover libremente y no está bloqueado. */
export function nudgeSelection(dx: number, dy: number): boolean {
  const { doc } = useEditor.getState();
  if (!doc) return false;
  const movable = editableSelection().filter((id) => isAbsolute(doc, id) && !isLocked(doc, id));
  if (!movable.length) return false;
  sendOps(
    movable.map((id) => {
      const n = locate(doc, id)!.node;
      return { op: "update", id, props: { x: (n.x ?? 0) + dx, y: (n.y ?? 0) + dy } };
    }),
    "Mover",
  );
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
    if (s.error && s.error !== prev.error) return stop();
    if (s.doc !== prev.doc && !anyPresent(plan.ids)) {
      stop();
      showDeleted(plan, cut);
    }
  });
}

function showDeleted(plan: DeletionPlan, cut: boolean) {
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
    if (s.doc !== prev.doc && anyPresent(plan.ids)) dismissToast(toastId);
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

/** Dónde pegar: dentro del frame seleccionado, o junto al original si sigue en la página activa (mismo documento). */
function pasteTarget(payload: ClipboardPayload): { parent: string | null; offset: number } | null {
  const { doc, docId, selection, pageId } = useEditor.getState();
  if (!doc) return null;
  const copied = new Set(payload.nodes.map((n) => n.id));
  const target = selection.length === 1 && !selection[0].includes("/") ? locate(doc, selection[0]) : null;
  if (target?.node.type === "frame" && !copied.has(target.node.id)) return { parent: target.node.id, offset: 0 };
  // De otro documento, un id igual aquí es casualidad: en la raíz.
  if (typeof payload.source?.docId === "string" && payload.source.docId !== docId) return { parent: null, offset: 24 };
  // Junto al original solo si sigue en la página activa; si no (cortar/copiar de otra página), en la raíz.
  const original = locate(doc, payload.nodes[0].id);
  return { parent: original && original.page.id === pageId ? (original.parent?.id ?? null) : null, offset: 24 };
}

/** Plan de pegar sobre el documento actual (ids nuevos en las raíces insertadas). */
function planCurrentPaste(payload: ClipboardPayload, mode: VariableConflictMode): { plan: PastePlan; ids: string[] } | null {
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
  return { plan, ids };
}

/** Un solo lote «Pegar» (ops + variables + ejes: un commit, un ⌘Z) y selección de lo pegado. */
function sendPaste({ plan, ids }: { plan: PastePlan; ids: string[] }) {
  if (plan.variables || plan.themes) sendOpsPatch(plan.ops, "Pegar", { variables: plan.variables, themes: plan.themes });
  else sendOps(plan.ops, "Pegar");
  useEditor.getState().setSelection(ids);
  if (plan.warnings.length) {
    const [first, ...rest] = plan.warnings;
    pushToast({ message: first!, hint: rest.length ? (rest.length === 1 ? rest[0] : `y ${rest.length} avisos más`) : undefined, tone: "info", actions: [], duration: 6000, group: "paste" });
  }
}

/**
 * Pegar (spec 032 · D10). Mismo documento o portapapeles antiguo: como siempre (`planPaste` = `pasteOps`). De
 * otro documento con variables que chocan: pregunta con el diálogo «Variables con el mismo nombre» y, con la
 * elección, vuelve a planear sobre el documento de ese momento. Cancelar no envía nada.
 */
export function paste(payload: ClipboardPayload) {
  attempt(() => {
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
  });
}

/** Nombre del lote de cada forma de agrupar (spec 016 · D9). */
const GROUP_LABEL: Record<GroupKind, string> = { group: "Agrupar", frame: "Envolver en frame", autoLayout: "Auto layout" };

/** ⌘G crea un `group`; ⌥⌘G envuelve en un frame «Frame»; Mayús+A, en un frame con auto layout. Selecciona el contenedor nuevo. */
export function group(kind: GroupKind) {
  attempt(() => {
    const { doc, camera } = useEditor.getState();
    const ids = editableSelection();
    if (!doc || ids.length === 0) return;
    const ops = groupOps(doc, ids, boundsOf(ids, camera.zoom), kind);
    const id = newId(collectIds(doc));
    (ops[0] as { node: Record<string, unknown> }).node.id = id;
    sendOps(ops, GROUP_LABEL[kind]);
    useEditor.getState().setSelection([id]);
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
  similarToast(`${ids.length} capas parecidas seleccionadas`);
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
export async function insertImages(files: File[], at: { x: number; y: number }) {
  if (!useEditor.getState().doc || files.length === 0) return;
  const ids: string[] = [];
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
  for (const op of ops) {
    if (op.op !== "insert") continue;
    const id = newId(taken);
    (op.node as Record<string, unknown>).id = id;
    ids.push(id);
  }
  sendOps(ops, "Imagen");
  useEditor.getState().setSelection(ids);
}
