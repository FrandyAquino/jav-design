import { cropFromWindow, initialCrop, type Box } from "../../core/model/crop.ts";
import { isFreeChild } from "../../core/model/layout.ts";
import { apply, type Mat2 } from "../../core/model/transform.ts";
import { locate } from "../../core/model/tree.ts";
import type { ImageCrop, JavDocument, NodeProps } from "../../core/model/types.ts";
import type { Op } from "../../core/operations/ops.ts";
import { safeSrc } from "../../core/render/style.ts";
import { modesAt } from "../../core/render/theme.ts";
import { isLocked } from "../lib/doc.ts";
import { linearOfTransform, localBounds, nodeEl } from "../lib/dom.ts";
import { sendOps } from "../services/net.ts";
import { useEditor, type CropState } from "./store.ts";

/**
 * Modo recorte de imágenes (spec 023 · D7): entrar, aplicar, cancelar y restablecer. El estado vive en
 * `store.crop` y no viaja al servidor hasta aplicar (un solo lote «Recortar»).
 */

export const CROP_LABEL = "Recortar";
export const REMOVE_CROP_LABEL = "Quitar recorte";

export const CROP_NOTICE = {
  enter: "Recortando imagen. Enter aplica, Esc cancela.",
  applied: "Recorte aplicado",
  cancelled: "Recorte cancelado",
  unchanged: "Sin cambios en el recorte",
} as const;

type NoticeListener = (message: string) => void;
const listeners = new Set<NoticeListener>();

/** Anuncios del modo (para la región `status` que no se desmonta con la barra). */
export function onCropNotice(fn: NoticeListener): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const notice = (message: string) => listeners.forEach((fn) => fn(message));

/** Por qué no se puede recortar `id`, o null (textos de «Experiencia · Motivos»). */
export function cropProblem(doc: JavDocument, id: string): string | null {
  if (id.includes("/")) return "Recorta la imagen en su componente";
  const found = locate(doc, id);
  if (!found || found.node.type !== "image") return "Solo se pueden recortar imágenes";
  if (!safeSrc(doc, found.node.src, modesAt(doc, id))) return "Añade una imagen primero";
  if (isLocked(doc, id)) return "La capa está bloqueada";
  return null;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Lo que escribe «Recortar»: `crop` siempre y, de la caja, solo lo que cambió (en auto layout, sin posición). */
export interface CropPlan {
  props: Partial<NodeProps>;
}

/**
 * Plan de «Recortar» a partir del estado del modo. La ventana pasa a ser la caja nueva: con la capa girada o
 * volteada el centro se desplaza por la matriz propia, así lo que se ve no salta.
 */
export function planCrop(c: Pick<CropState, "image" | "window" | "box" | "m" | "free">): CropPlan {
  const crop: ImageCrop = cropFromWindow(c.image, c.window);
  const props: Record<string, unknown> = { crop };
  const win = c.window;
  // Un eje que no cambió no se escribe: así «Ajustar» y «Llenar» no pasan a fijos sin motivo.
  if (Math.abs(win.w - c.box.w) > 0.005) props.width = r2(win.w);
  if (Math.abs(win.h - c.box.h) > 0.005) props.height = r2(win.h);
  if (c.free) {
    const delta = { x: win.x + win.w / 2 - c.box.w / 2, y: win.y + win.h / 2 - c.box.h / 2 };
    const moved = apply(c.m, delta);
    const cx = c.box.x + c.box.w / 2 + moved.x;
    const cy = c.box.y + c.box.h / 2 + moved.y;
    const x = r2(cx - win.w / 2);
    const y = r2(cy - win.h / 2);
    if (Math.abs(x - c.box.x) > 0.005) props.x = x;
    if (Math.abs(y - c.box.y) > 0.005) props.y = y;
  }
  return { props: props as Partial<NodeProps> };
}

/** Un vistazo de la caja medida: el recorte parte de lo que se ve ahora. */
function measureBox(id: string): { box: Box; m: Mat2 } | null {
  const el = nodeEl(id);
  if (!el) return null;
  const zoom = useEditor.getState().camera.zoom || 1;
  const b = localBounds(id, zoom);
  if (!b) return null;
  const inner = b.inner ?? b;
  const m = linearOfTransform(getComputedStyle(el).transform);
  return { box: { x: inner.x, y: inner.y, w: el.offsetWidth, h: el.offsetHeight }, m };
}

const fullBox = (box: Box): Box => ({ x: 0, y: 0, w: box.w, h: box.h });

/**
 * Entra en el modo recorte de `id` (o de la única capa seleccionada). Devuelve false, sin avisar, si no se puede:
 * Enter sobre otra cosa tiene otro significado y quien llama (menú, Inspector) enseña el motivo con `cropProblem`.
 */
export function enterCrop(id?: string): boolean {
  const s = useEditor.getState();
  const target = id ?? (s.selection.length === 1 ? s.selection[0] : undefined);
  const doc = s.doc;
  if (!doc || !target || cropProblem(doc, target)) return false;
  if (s.crop?.id === target) return true;
  const found = locate(doc, target);
  const measured = measureBox(target);
  const src = found ? safeSrc(doc, found.node.src, modesAt(doc, target)) : undefined;
  if (!found || !measured || !src) return false;

  // Primero herramienta y selección (aplican un recorte anterior si lo hay); después el modo.
  s.setTool("select");
  s.setSelection([target]);
  const full = fullBox(measured.box);
  const pending: CropState = {
    id: target,
    docId: s.docId,
    pageId: s.pageId,
    status: "loading",
    src,
    natural: null,
    image: full,
    window: { ...full },
    initial: { image: full, window: { ...full } },
    box: measured.box,
    m: measured.m,
    free: isFreeChild(found.node, found.parent),
  };
  useEditor.getState().setCrop(pending);
  notice(CROP_NOTICE.enter);

  const img = new Image();
  // Una carga anterior sobre la misma capa puede terminar después de cancelar y volver a entrar.
  const still = () => useEditor.getState().crop === pending;
  img.onload = () => {
    if (!still()) return;
    const st = useEditor.getState();
    const natural = { w: img.naturalWidth, h: img.naturalHeight };
    if (!(natural.w > 0 && natural.h > 0)) return fail();
    const node = st.doc ? locate(st.doc, target)?.node : null;
    const initial = initialCrop(node?.fit, node?.crop, { w: measured.box.w, h: measured.box.h }, natural);
    st.setCrop({ ...st.crop!, status: "ready", natural, image: initial.image, window: initial.window, initial: { image: { ...initial.image }, window: { ...initial.window } } });
    // La capa real se esconde mientras se recorta: se ve la imagen completa atenuada y la ventana, no dos copias.
    st.setPatches({ [target]: { opacity: 0 } });
  };
  const fail = () => {
    if (!still()) return;
    const st = useEditor.getState();
    st.setCrop({ ...st.crop!, status: "error" });
  };
  img.onerror = fail;
  img.src = src;
  return true;
}

function leave(message: string): void {
  const s = useEditor.getState();
  if (!s.crop) return;
  s.setPatches({});
  s.setCrop(null);
  notice(message);
}

/** Por qué «Aplicar» no puede ahora (barra y atajo), o null. */
export function applyBlocker(crop: CropState, connected: boolean): string | null {
  if (crop.status === "loading") return "Cargando la imagen…";
  if (crop.status === "error") return "No se pudo cargar la imagen para recortarla";
  if (!connected) return "Sin conexión: espera a que vuelva para aplicar";
  return null;
}

/**
 * Aplica el recorte: un lote «Recortar». Sin cambios no envía nada. Devuelve true si salió el lote.
 * Si no puede aplicar (cargando, error, sin conexión) no hace nada y el modo sigue abierto.
 */
export function applyCrop(): boolean {
  const s = useEditor.getState();
  const c = s.crop;
  if (!c) return false;
  if (c.status !== "ready") {
    // Cargando o con error no hay nada que aplicar: se sale sin tocar el documento.
    leave(CROP_NOTICE.cancelled);
    return false;
  }
  if (!s.connected) return false;
  const changed = !boxesEqual(c.window, c.initial.window) || !boxesEqual(c.image, c.initial.image);
  const exists = !!s.doc && !!locate(s.doc, c.id);
  if (!changed || !exists) {
    leave(changed ? CROP_NOTICE.cancelled : CROP_NOTICE.unchanged);
    return false;
  }
  const { props } = planCrop(c);
  sendOps([{ op: "update", id: c.id, props } satisfies Op], CROP_LABEL);
  // Vista previa hasta que llegue el documento (net.ts vacía los parches con él): sin salto ni parpadeo.
  s.setPatches({ [c.id]: props });
  s.setCrop(null);
  notice(CROP_NOTICE.applied);
  return true;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
const boxesEqual = (a: Box, b: Box) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

export function cancelCrop(): void {
  leave(CROP_NOTICE.cancelled);
}

/**
 * Antes de enviar al chat: el modo recorte esconde la capa real (`opacity: 0` en los parches), así que la captura
 * de la selección saldría vacía y `jav_screenshot` se negaría por los parches. Se cierra con la regla de cambiar de
 * selección: sin cambios sale y con cambios aplica. Sin conexión no se puede aplicar y el modo sigue abierto.
 * Vale para todo envío, también sin captura automática: el agente puede pedir `jav_screenshot` durante el turno.
 * Devuelve true si salió un lote «Recortar» (quien envía espera a que el servidor lo confirme antes de capturar).
 */
export function closeCropForSend(): boolean {
  return !!useEditor.getState().crop && applyCrop();
}

/** Mensaje del bloqueo de una captura por una edición en curso: nombra el modo recorte si es él. */
export function pendingEditMessage(action: string): string {
  return useEditor.getState().crop
    ? `La imagen está en modo recorte: pulsa Enter para aplicar o Esc para salir antes de ${action}`
    : `Termina la edición actual antes de ${action}`;
}

/** «Restablecer»: la ventana pasa a ser la imagen completa con su proporción natural. */
export function resetCropBoxes(next: { image: Box; window: Box }): void {
  const s = useEditor.getState();
  if (s.crop?.status === "ready") s.setCrop({ ...s.crop, image: next.image, window: next.window });
}

/** «Quitar recorte» del Inspector: un lote que borra `crop` y deja la caja como está. */
export function removeCrop(id: string): void {
  sendOps([{ op: "update", id, props: { crop: null } } satisfies Op], REMOVE_CROP_LABEL);
}

/**
 * Cambiar de selección, herramienta, página o documento con el modo abierto aplica el recorte (como Figma);
 * si un agente borra la capa se sale sin más. Con el modo listo, la capa real se mantiene escondida aunque
 * llegue un documento nuevo (net.ts vacía los parches con cada uno).
 */
export function watchCrop(): () => void {
  return useEditor.subscribe((s, prev) => {
    const c = s.crop;
    if (!c) return;
    if (s.docId !== c.docId || s.pageId !== c.pageId || s.tool !== "select" || s.selection.length !== 1 || s.selection[0] !== c.id) {
      // Otro documento: la capa no es de este y no hay nada que enviar. Sin conexión no se puede aplicar: se descarta.
      if (s.docId !== c.docId || !s.connected) return void leave(CROP_NOTICE.cancelled);
      applyCrop();
      return;
    }
    if (s.doc && !locate(s.doc, c.id)) return void leave(CROP_NOTICE.cancelled);
    if (c.status === "ready" && s.doc !== prev.doc && !s.patches[c.id]) s.setPatches({ [c.id]: { opacity: 0 } });
  });
}
