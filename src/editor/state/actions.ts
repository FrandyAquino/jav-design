import { CLIPBOARD_MARK, groupOps, pasteOps, ungroupOps, type ClipboardPayload } from "../../core/operations/edit.ts";
import type { AttachmentType } from "../../core/agents/chat.ts";
import { MAX_CANVAS_IMAGE_BYTES } from "../../core/agents/chat.ts";
import { newId } from "../../core/model/id.ts";
import { sniffImage, type ImageInfo } from "../../core/model/imageInfo.ts";
import type { Op } from "../../core/operations/ops.ts";
import { collectIds, locate } from "../../core/model/tree.ts";
import { boundsOf } from "../lib/dom.ts";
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

export function copyPayload(): ClipboardPayload | null {
  const { doc, camera } = useEditor.getState();
  const ids = editableSelection();
  if (!doc || ids.length === 0) return null;
  const nodes = ids.map((id) => locate(doc, id)?.node).filter((n) => !!n);
  return { kind: CLIPBOARD_MARK, nodes, bounds: boundsOf(ids, camera.zoom) };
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
