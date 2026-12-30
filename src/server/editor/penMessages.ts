import { MAX_IMPORT_MESSAGE_BYTES } from "../../core/editorProtocol.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { pageById } from "../../core/model/pages.ts";
import { parseUpdateProps } from "../../core/model/schema.ts";
import { walk } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { MAX_OPS_PER_BATCH } from "../../core/operations/limits.ts";
import type { Op } from "../../core/operations/ops.ts";
import { checkPenTree, PEN_CONVERT_LIMITS } from "../../core/pen/penLimits.ts";
import { BATCH_GUARD, BATCH_RESULT_GUARD, PEN_COMMIT } from "../api/batchGuard.ts";
import { EDITOR_ORIGIN } from "../api/editorOrigin.ts";
import type { Rpc } from "../api/rpc.ts";
import { docText } from "../storage/docSerializer.ts";
import type { DocStore } from "../storage/documents.ts";

export type PenEditMessage = { ref: string; docId: string; page: string } & (
  | { type: "pen:paste"; node: unknown }
  | { type: "pen:images"; rootId: string; revision: number; updates: Op[] }
);

const types = new Set(["frame", "group", "rect", "image", "ellipse", "icon", "path", "polygon", "text"]);
const imageKeys = new Set(["fill", "src", "fit", "crop"]);
const moved = "Cambió el destino del pegado de Pen. Revisa la página y vuelve a intentarlo.";

function checkSources(props: Record<string, unknown>) {
  for (const paint of [props, ...(Array.isArray(props.fill) ? props.fill : [props.fill])]) {
    if (paint && typeof paint === "object" && "src" in paint &&
        (typeof paint.src !== "string" || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(paint.src))) {
      throw new Error("Pen solo admite imágenes locales preparadas por el editor.");
    }
  }
}

/** Una carpeta puede llenar cientos de capas. Solo el servidor reconstruye la raíz actual para un único Deshacer. */
function imageOps(doc: JavDocument, msg: Extract<PenEditMessage, { type: "pen:images" }>): Op[] {
  const { updates, rootId } = msg;
  const root = pageById(doc, msg.page)?.children.find(n => n.id === rootId);
  if (!root || !Array.isArray(updates) || !updates.length || updates.length > PEN_CONVERT_LIMITS.maxNodes) throw new Error(moved);
  checkPenTree([root]);
  const patches = new Map<string, Record<string, unknown>>();
  for (const update of updates) {
    if (update?.op !== "update" || typeof update.id !== "string" || patches.has(update.id)) throw new Error("Actualización de imagen de Pen inválida.");
    const props = parseUpdateProps(update.props);
    if (Object.keys(props).some(k => !imageKeys.has(k))) throw new Error("Solo se pueden actualizar imágenes de Pen.");
    checkSources(props);
    patches.set(update.id, props);
  }
  const replace = updates.length > MAX_OPS_PER_BATCH;
  const target = replace ? cloneDocumentData(root) : root;
  let matched = 0;
  walk([target], node => {
    const patch = patches.get(node.id);
    if (!patch) return;
    matched++;
    if (replace) for (const [key, value] of Object.entries(patch)) {
      if (value === null) Reflect.deleteProperty(node, key);
      else Reflect.set(node, key, value);
    }
  });
  if (matched !== patches.size) throw new Error(moved);
  return replace ? [{ op: "replace", id: rootId, node: target }] :
    [...patches].map(([id, props]) => ({ op: "update", id, props }));
}

/** La solicitud externa nunca elige la operación de inserción ni el presupuesto de applyOps. */
export async function commitPenEdit(msg: PenEditMessage, agent: string, store: DocStore, rpc: Rpc, current: () => boolean) {
  const { docId, page } = msg;
  const assertCurrent = () => {
    if (typeof docId !== "string" || docId !== store.active || typeof page !== "string" || !page || !current()) throw new Error(moved);
  };
  assertCurrent();
  if (msg.type === "pen:paste") {
    checkPenTree([msg.node], node => {
      if (typeof node.id !== "string" || !node.id || typeof node.type !== "string" || !types.has(node.type) ||
          node.as !== undefined || node.code !== undefined || node.ref !== undefined || node.overrides !== undefined ||
          (node.reusable !== undefined && node.type !== "frame") || node.libraryRef !== undefined) throw new Error("Capa de Pen inválida.");
      checkSources(node);
    });
  } else if (!Number.isSafeInteger(msg.revision)) throw new Error(moved);
  if (Buffer.byteLength(JSON.stringify(msg)) > MAX_IMPORT_MESSAGE_BYTES) throw new Error("El mensaje de Pen supera los 24 MiB.");
  const original = msg.type === "pen:images" ? await store.get(docId) : undefined;
  const ops: Op[] = msg.type === "pen:paste" ? [{ op: "insert", parent: null, node: msg.node }] : imageOps(original!, msg);
  const result = await rpc.batch({
    agent, docId, page, ops, intent: msg.type === "pen:paste" ? "Pegar de Pen" : "Imágenes de Pen",
    [PEN_COMMIT]: assertCurrent,
    // Solo se llega aquí por el WebSocket del editor: una web copiada en Pen es un gesto de la persona (C12).
    [EDITOR_ORIGIN]: true,
    [BATCH_GUARD]: before => {
      assertCurrent();
      const target = pageById(before, page);
      if (!target || target.library || (original && original !== before)) throw new Error(moved);
    },
    [BATCH_RESULT_GUARD]: (_, after) => {
      if (Buffer.byteLength(docText(after)) > store.maxFileBytes) {
        throw new Error("El proyecto superaría el tamaño máximo de apertura. Pega el frame en un proyecto nuevo.");
      }
    },
  }) as { warnings: string[] };
  return result.warnings.slice(0, 20);
}
