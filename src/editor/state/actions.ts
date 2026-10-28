import { CLIPBOARD_MARK, arrangeOps, detachOps, groupOps, parseClipboard, pasteOps, ungroupOps, type ArrangeMode, type ClipboardPayload } from "../../core/operations/edit.ts";
import type { AttachmentType } from "../../core/agents/chat.ts";
import { MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import { newId } from "../../core/model/id.ts";
import { sniffImage, type ImageInfo } from "../../core/model/imageInfo.ts";
import type { Op } from "../../core/operations/ops.ts";
import { collectIds, locate } from "../../core/model/tree.ts";
import { isAbsolute, isLocked } from "../lib/doc.ts";
import { boundsOf, nodeEl, parentIdOf } from "../lib/dom.ts";
import { screenshot } from "../services/screenshot.ts";
import { sendOps, showError } from "../services/net.ts";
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
  const { doc, camera } = useEditor.getState();
  const ids = editableSelection();
  if (!doc || ids.length === 0) return null;
  const nodes = ids.map((id) => locate(doc, id)?.node).filter((n) => !!n);
  lastCopy = { kind: CLIPBOARD_MARK, nodes, bounds: boundsOf(ids, camera.zoom) };
  return lastCopy;
}

/** Copiar/cortar desde el menú: no hay evento `copy`, se escribe con la API del portapapeles. */
export async function copySelection(cut: boolean) {
  const payload = copyPayload();
  if (!payload) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(payload));
  } catch {
    // Sin permiso: queda en lastCopy y se puede pegar dentro del editor.
  }
  if (cut) deleteSelection();
}

/** Pegar desde el menú: el portapapeles del sistema si deja leerlo, si no lo último copiado aquí. */
export async function pasteFromMenu() {
  let payload: ClipboardPayload | null;
  try {
    // Si el sistema deja leer y hay otra cosa (texto de otra app), no se pega una copia vieja de Jav.
    payload = parseClipboard(await navigator.clipboard.readText());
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

/** Instancia seleccionada (una sola), o null. */
function selectedInstance() {
  const { doc, selection } = useEditor.getState();
  const node = doc && selection.length === 1 ? locate(doc, selection[0]!)?.node : null;
  return node?.type === "instance" ? node : null;
}

export function detachInstance() {
  const inst = selectedInstance();
  if (inst) attempt(() => sendOps(detachOps(useEditor.getState().doc!, inst.id), "Desvincular instancia"));
}

export function resetInstance() {
  const inst = selectedInstance();
  if (inst?.overrides) sendOps([{ op: "update", id: inst.id, props: { overrides: null } }], "Restablecer instancia");
}

export function goToMainComponent() {
  const inst = selectedInstance();
  const { doc } = useEditor.getState();
  const found = inst?.ref && doc ? locate(doc, inst.ref) : null;
  if (!found) {
    showError("El componente de esta instancia ya no existe");
    return;
  }
  // Puede vivir en otra página: se entra en ella (enterPage vacía la selección) y luego se elige y encuadra.
  useEditor.getState().setPage(found.page.id);
  useEditor.getState().setSelection([found.node.id]);
  useEditor.getState().requestFit([found.node.id]);
}

/** Esc: de un hijo a su contenedor; sin contenedor (o con varias capas), vacía la selección. */
export function selectParent() {
  const { selection, setSelection } = useEditor.getState();
  const parent = selection.length === 1 ? parentIdOf(selection[0]!) : null;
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

/** Abre el renombrado en Capas (muestra los paneles si estaban ocultos). */
export function renameSelection() {
  const { selection, setPanels } = useEditor.getState();
  if (selection.length !== 1 || selection[0]!.includes("/")) return;
  setPanels(true);
  useEditor.setState({ renaming: selection[0]! });
}

export async function copyAsPng() {
  const { selection } = useEditor.getState();
  if (selection.length !== 1) return;
  try {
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

export function deleteSelection() {
  const ids = editableSelection();
  if (!ids.length) return;
  sendOps(ids.map((id) => ({ op: "delete", id })), "Borrar");
  useEditor.getState().setSelection([]);
}

export function paste(payload: ClipboardPayload) {
  attempt(() => {
    const { doc, selection, pageId } = useEditor.getState();
    if (!doc) return;
    const copied = new Set(payload.nodes.map((n) => n.id));
    const target = selection.length === 1 && !selection[0].includes("/") ? locate(doc, selection[0]) : null;
    let parent: string | null;
    let offset = 24;
    if (target?.node.type === "frame" && !copied.has(target.node.id)) {
      parent = target.node.id;
      offset = 0;
    } else {
      // Junto al original solo si sigue en la página activa; si no (cortar/copiar de otra página), en la raíz.
      const original = locate(doc, payload.nodes[0].id);
      parent = original && original.page.id === pageId ? (original.parent?.id ?? null) : null;
    }
    const taken = collectIds(doc);
    const ops = pasteOps(doc, payload, parent, offset);
    const ids: string[] = [];
    for (const op of ops) {
      if (op.op !== "insert") continue;
      const id = newId(taken);
      (op.node as Record<string, unknown>).id = id;
      ids.push(id);
    }
    sendOps(ops, "Pegar");
    useEditor.getState().setSelection(ids);
  });
}

export function group(autoLayout: boolean) {
  attempt(() => {
    const { doc, camera } = useEditor.getState();
    const ids = editableSelection();
    if (!doc || ids.length === 0) return;
    const ops = groupOps(doc, ids, boundsOf(ids, camera.zoom), autoLayout);
    const id = newId(collectIds(doc));
    (ops[0] as { node: Record<string, unknown> }).node.id = id;
    sendOps(ops, autoLayout ? "Auto layout" : "Agrupar");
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
      const ops = groupOps(doc, kids, boundsOf(kids, camera.zoom), true);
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
  group(true);
}

export function ungroup() {
  attempt(() => {
    const { doc, camera, selection } = useEditor.getState();
    if (!doc || selection.length !== 1) return;
    const node = locate(doc, selection[0])?.node;
    if (!node) return;
    const kids = node.children?.map((c) => c.id) ?? [];
    sendOps(ungroupOps(doc, node.id, boundsOf(kids, camera.zoom)), "Desagrupar");
    useEditor.getState().setSelection(kids);
  });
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
      showError(`"${file.name}" pesa más de 3 MB; usa una imagen más ligera o una URL`);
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
