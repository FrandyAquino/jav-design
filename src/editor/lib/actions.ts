import { CLIPBOARD_MARK, groupOps, pasteOps, ungroupOps, type ClipboardPayload } from "../../core/edit.ts";
import { newId } from "../../core/id.ts";
import { collectIds, locate } from "../../core/tree.ts";
import { boundsOf } from "./dom.ts";
import { sendOps, showError } from "./net.ts";
import { useEditor } from "./store.ts";

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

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
    const { doc, selection } = useEditor.getState();
    if (!doc) return;
    const copied = new Set(payload.nodes.map((n) => n.id));
    const target = selection.length === 1 && !selection[0].includes("/") ? locate(doc, selection[0]) : null;
    let parent: string | null;
    let offset = 24;
    if (target?.node.type === "frame" && !copied.has(target.node.id)) {
      parent = target.node.id;
      offset = 0;
    } else {
      const original = locate(doc, payload.nodes[0].id);
      parent = original ? (original.parent?.id ?? null) : null;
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

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function imageSize(src: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 240, h: 160 });
    img.src = src;
  });
}

/** Inserta imágenes como nodos `image` (data URI) en la raíz, en la posición del canvas indicada. */
export async function insertImages(files: File[], at: { x: number; y: number }) {
  const { doc } = useEditor.getState();
  if (!doc) return;
  const images = files.filter((f) => f.type.startsWith("image/"));
  if (images.length === 0) return;
  const taken = collectIds(doc);
  const ids: string[] = [];
  const ops = [];
  let x = at.x;
  for (const file of images) {
    if (file.size > MAX_IMAGE_BYTES) {
      showError(`"${file.name}" pesa más de 3 MB; usa una imagen más ligera o una URL`);
      continue;
    }
    const src = await readAsDataUrl(file);
    const size = await imageSize(src);
    const scale = Math.min(1, 800 / Math.max(size.w, size.h));
    const id = newId(taken);
    ids.push(id);
    const w = Math.round(size.w * scale);
    ops.push({
      op: "insert" as const,
      node: { id, type: "image", name: file.name.replace(/\.[^.]+$/, ""), src, x: Math.round(x), y: Math.round(at.y), width: w, height: Math.round(size.h * scale) },
    });
    x += w + 24;
  }
  if (ops.length) {
    sendOps(ops, "Imagen");
    useEditor.getState().setSelection(ids);
  }
}
