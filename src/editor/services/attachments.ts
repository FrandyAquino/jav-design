/**
 * Adjuntos del chat (spec 007, B1–B3): bandeja de pendientes, validación en el cliente, subida y captura.
 * La bandeja vive fuera de React (zustand) para que sobreviva a cambiar de pestaña o de vista del panel.
 */
import { create } from "zustand";
import {
  ATTACHMENT_EXT,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_SIDE,
  MAX_CANVAS_IMAGE_BYTES,
  attachmentUrl,
  cleanAttachmentName,
  type AttachmentSource,
  type AttachmentType,
  type ChatAttachment,
} from "../../core/agents/chat.ts";
import { newId } from "../../core/model/id.ts";
import { sniffImage, type ImageInfo } from "../../core/model/imageInfo.ts";
import { pageById, pageOf } from "../../core/model/pages.ts";
import { findResolved } from "../../core/render/resolve.ts";
import { collectIds } from "../../core/model/tree.ts";
import { layerName } from "../lib/doc.ts";
import { worldEl } from "../lib/dom.ts";
import { sendOps, showError, uploadAttachment } from "./net.ts";
import { pushToast } from "../state/toasts.ts";
import type { CaptureBlob, SelectionCaptureTarget } from "./screenshot.ts";
import { selectionCaptureTask } from "./selectionCaptureTask.ts";
import { sendDiagnostics } from './sendDiagnostics.ts';
import { useEditor } from "../state/store.ts";

export const ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
export const MAX_MESSAGE = `Máximo ${MAX_ATTACHMENTS} imágenes por mensaje`;

/** Miniatura de la bandeja. Sin `attachment` está subiendo (o capturándose, si además no hay `preview`). */
export interface TrayItem {
  key: string;
  name: string;
  /** Object URL local para la miniatura (se revoca al quitar o al confirmarse el envío). */
  preview?: string;
  /** Medidas de la validación local o de la captura: la ficha las muestra mientras sube. */
  width?: number;
  height?: number;
  /** Origen desde que se añade (una captura manual aún sin subir ya cuenta como captura para D6). */
  source?: AttachmentSource;
  attachment?: ChatAttachment;
}

/**
 * Origen de la miniatura: en cuanto el servidor confirma el adjunto, su URL (cacheada `immutable`);
 * mientras sube, el object URL local. Así una miniatura devuelta con `restoreTray` después de que el
 * compositor liberase su `blob:` (temporizador de 20 s o desmontaje) no sale rota.
 */
export const trayThumbSrc = (item: Pick<TrayItem, "preview" | "attachment">): string | undefined => (item.attachment ? attachmentUrl(item.attachment) : item.preview);

/** Ficha de una miniatura de la bandeja: la del adjunto si ya subió o «nombre · 1280 × 720 · Subiendo…». */
export function trayItemInfo(item: TrayItem): string {
  if (item.attachment) return describeAttachment(item.attachment);
  const size = item.width && item.height ? ` · ${item.width} × ${item.height}` : "";
  return `${item.name}${size} · Subiendo…`;
}

/** Clave de bandeja: el id del hilo o `"new"` para una conversación nueva. */
export const NEW_TRAY = "new";
export const trayKeyOf = (threadId: string | null | undefined) => threadId ?? NEW_TRAY;

interface TrayState {
  /** Bandeja del hilo activo (espejo de `trays[current]`, para leerla con un selector simple). */
  items: TrayItem[];
  /** Borrador del hilo activo (espejo de `drafts[current]`). */
  draft: string;
  current: string;
  /** Adjuntos pendientes por hilo: no viajan a otra conversación al cambiar de hilo. */
  trays: Record<string, TrayItem[]>;
  drafts: Record<string, string>;
}

const EMPTY: TrayItem[] = [];

export const useTray = create<TrayState>(() => ({ items: EMPTY, draft: "", current: NEW_TRAY, trays: {}, drafts: {} }));

const trayOf = (key: string) => useTray.getState().trays[key] ?? EMPTY;

function commit(trays: Record<string, TrayItem[]>, drafts = useTray.getState().drafts) {
  const { current } = useTray.getState();
  useTray.setState({ trays, drafts, items: trays[current] ?? EMPTY, draft: drafts[current] ?? "" });
}

const setTray = (key: string, fn: (prev: TrayItem[]) => TrayItem[]) => {
  const next = fn(trayOf(key));
  const trays = { ...useTray.getState().trays };
  if (next.length) trays[key] = next;
  else delete trays[key];
  commit(trays);
};

/** Cambia algo de una miniatura esté en la bandeja que esté (las claves son únicas en todas). */
function mapAll(fn: (prev: TrayItem[]) => TrayItem[]) {
  const trays: Record<string, TrayItem[]> = {};
  for (const [k, list] of Object.entries(useTray.getState().trays)) {
    const next = fn(list);
    if (next.length) trays[k] = next;
  }
  commit(trays);
}

const findItem = (key: string) => Object.values(useTray.getState().trays).some((list) => list.some((i) => i.key === key));
const free = (tray: string) => MAX_ATTACHMENTS - trayOf(tray).length;

let seq = 0;
const nextKey = () => `t${++seq}`;

function revoke(list: TrayItem[]) {
  for (const i of list) if (i.preview) URL.revokeObjectURL(i.preview);
}

/** Muestra la bandeja y el borrador del hilo `key` (las demás quedan guardadas). */
export function switchTray(key: string) {
  const s = useTray.getState();
  if (s.current === key) return;
  useTray.setState({ current: key, items: s.trays[key] ?? EMPTY, draft: s.drafts[key] ?? "" });
}

export function setDraft(text: string | ((prev: string) => string), key = useTray.getState().current) {
  const drafts = { ...useTray.getState().drafts };
  const next = typeof text === "function" ? text(drafts[key] ?? "") : text;
  if (next) drafts[key] = next;
  else delete drafts[key];
  commit(useTray.getState().trays, drafts);
}

/** Bandeja y texto en el momento de enviar: lo que una confirmación diferida puede consumir (#32). */
export interface DraftSnapshot { tray: string; text: string }
export const draftSnapshot = (): DraftSnapshot => {
  const { current, drafts } = useTray.getState();
  return { tray: current, text: drafts[current] ?? "" };
};

/**
 * Vacía el borrador de la bandeja de origen solo si aún contiene el texto enviado: cambiar de conversación
 * o seguir escribiendo mientras llega la confirmación no debe borrar nada ajeno.
 */
export function consumeDraft(snap: DraftSnapshot) {
  if ((useTray.getState().drafts[snap.tray] ?? "") === snap.text) setDraft("", snap.tray);
}

/** Lleva texto e imágenes de una bandeja a otra vacía. false (sin tocar nada) si el destino ya tiene algo. */
export function moveTray(from: string, to: string): boolean {
  const { trays, drafts } = useTray.getState();
  if (from === to || trays[to]?.length || drafts[to]?.trim()) return false;
  const nextTrays = { ...trays };
  const nextDrafts = { ...drafts };
  delete nextTrays[from];
  delete nextDrafts[from];
  delete nextDrafts[to];
  if (trays[from]?.length) nextTrays[to] = trays[from];
  if (drafts[from]) nextDrafts[to] = drafts[from];
  commit(nextTrays, nextDrafts);
  return true;
}

/** Descarta bandeja y borrador de hilos que ya no existen (p. ej. al borrarlos), liberando sus miniaturas. */
export function pruneTrays(alive: (key: string) => boolean) {
  const { trays, drafts } = useTray.getState();
  const dead = [...new Set([...Object.keys(trays), ...Object.keys(drafts)])].filter((k) => k !== NEW_TRAY && !alive(k));
  if (!dead.length) return;
  const nextTrays = { ...trays };
  const nextDrafts = { ...drafts };
  for (const k of dead) {
    revoke(nextTrays[k] ?? EMPTY);
    delete nextTrays[k];
    delete nextDrafts[k];
  }
  commit(nextTrays, nextDrafts);
}

/** Quita una miniatura (también si aún sube: su resultado se ignora). */
export function removeFromTray(key: string) {
  for (const list of Object.values(useTray.getState().trays)) revoke(list.filter((i) => i.key === key));
  mapAll((prev) => prev.filter((i) => i.key !== key));
}

export const isUploading = (list: TrayItem[]) => list.some((i) => !i.attachment);

/** Vacía la bandeja del hilo activo al enviar sin revocar las miniaturas: si el envío falla se devuelven con `restoreTray`. */
export function detachTray(tray = useTray.getState().current): { tray: string; items: TrayItem[] } {
  const out = trayOf(tray);
  setTray(tray, () => EMPTY);
  return { tray, items: out };
}

export interface TraySnapshot { tray: string; text: string; items: readonly TrayItem[] }
/** Fija la bandeja antes de preparar una captura o materializar un grupo. */
export function captureTraySnapshot(tray = useTray.getState().current): TraySnapshot {
  return { tray, text: useTray.getState().drafts[tray] ?? '', items: [...trayOf(tray)] };
}
export function isTraySnapshotCurrent(snapshot: TraySnapshot): boolean {
  const items = trayOf(snapshot.tray);
  return (useTray.getState().drafts[snapshot.tray] ?? '') === snapshot.text && items.length === snapshot.items.length && items.every((item, index) => item === snapshot.items[index]);
}

/** Devuelve a la bandeja del hilo que envió lo que se intentó enviar (delante de lo añadido después), hasta el máximo. */
export function restoreTray(sent: TrayItem[], tray: string) {
  const merged = [...sent, ...trayOf(tray)];
  revoke(merged.slice(MAX_ATTACHMENTS));
  setTray(tray, () => merged.slice(0, MAX_ATTACHMENTS));
}

export const releaseTray = (sent: TrayItem[]) => revoke(sent);

const HEAD_BYTES = 64 * 1024;

/** Valida por magic bytes, peso y lado. Devuelve el tipo y medidas, o el mensaje de error exacto (B1). */
export async function checkImage(file: Blob, name: string): Promise<ImageInfo | string> {
  let info: ImageInfo | null = null;
  try {
    info = sniffImage(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()));
    // Un JPEG con mucho EXIF puede tener el SOF más allá de los primeros 64 KB.
    if (!info && file.size > HEAD_BYTES && file.size <= MAX_ATTACHMENT_BYTES) info = sniffImage(new Uint8Array(await file.arrayBuffer()));
  } catch {
    info = null;
  }
  if (!info) return `«${name}» no es una imagen compatible; usa PNG, JPG, WebP o GIF`;
  if (file.size > MAX_ATTACHMENT_BYTES) return `«${name}» pesa más de 5 MB; usa una imagen más ligera`;
  if (info.width > MAX_ATTACHMENT_SIDE || info.height > MAX_ATTACHMENT_SIDE) return `«${name}» mide más de ${MAX_ATTACHMENT_SIDE} px de lado`;
  return info;
}

async function upload(key: string, blob: Blob, name: string, source: AttachmentSource, type?: AttachmentType) {
  try {
    const attachment = await uploadAttachment(blob, name, source, type);
    // Si la quitaron mientras subía, no reaparece.
    mapAll((prev) => prev.map((i) => (i.key === key ? { ...i, attachment, name: attachment.name } : i)));
  } catch (err) {
    if (findItem(key)) {
      removeFromTray(key);
      showError(err instanceof Error ? err.message : `No se pudo adjuntar «${name}»`);
    }
  }
}

/** Archivos del clip, de ⌘V o soltados: valida cada uno, añade su miniatura y lo sube. */
export async function addFiles(files: File[]) {
  if (!files.length) return;
  // Van a la bandeja del hilo donde se adjuntaron aunque se cambie de hilo mientras se validan.
  const tray = useTray.getState().current;
  if (free(tray) <= 0) return showError(MAX_MESSAGE);
  let over = false;
  for (const file of files) {
    const original = file.name || "imagen";
    if (free(tray) <= 0) {
      over = true;
      break;
    }
    // El hueco se reserva antes de validar: si el borrador se mueve a otra conversación mientras tanto, va con él.
    const key = nextKey();
    setTray(tray, (prev) => [...prev, { key, name: original, source: "upload" }]);
    const checked = await checkImage(file, original);
    if (typeof checked === "string") {
      removeFromTray(key);
      showError(checked);
      continue;
    }
    // La quitaron (o se vació la bandeja) mientras se validaba.
    if (!findItem(key)) continue;
    const name = cleanAttachmentName(original, checked.type);
    mapAll((prev) => prev.map((i) => (i.key === key ? { ...i, name, preview: URL.createObjectURL(file), width: checked.width, height: checked.height } : i)));
    // `File.type` puede venir vacío (o mal): se sube con el tipo detectado por magic bytes.
    void upload(key, file, name, "upload", checked.type);
  }
  if (over) showError(MAX_MESSAGE);
}

/** Imágenes de un DataTransfer (portapapeles o soltar). Vacío si no hay archivos. */
export function filesOf(data: DataTransfer | null): File[] {
  return data ? [...data.files] : [];
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const captureError = (err: unknown) => showError(capitalize(err instanceof Error ? err.message : String(err)));

/** Reserva huecos con spinner mientras se captura, para que la bandeja responda al instante. */
function reserve(tray: string, names: string[]): string[] {
  const keys = names.map(() => nextKey());
  setTray(tray, (prev) => [...prev, ...names.map((name, i): TrayItem => ({ key: keys[i]!, name, source: "capture" }))]);
  return keys;
}

function fill(key: string, shot: CaptureBlob, name: string) {
  if (!findItem(key)) return;
  mapAll((prev) => prev.map((i) => (i.key === key ? { ...i, name, preview: URL.createObjectURL(shot.blob), width: shot.width, height: shot.height } : i)));
  void upload(key, shot.blob, name, "capture", "png");
}

const drop = (keys: string[]) => mapAll((prev) => prev.filter((i) => !keys.includes(i.key)));

/**
 * «Adjuntar captura de la selección» (un PNG por nodo, hasta llenar los huecos) o, sin selección,
 * «Adjuntar captura del canvas» (lo visible de la página activa, sin overlays).
 */
export async function addCapture() {
  const { doc, selection, pageId } = useEditor.getState();
  if (!doc) return;
  const tray = useTray.getState().current;
  const room = free(tray);
  if (room <= 0) return showError(MAX_MESSAGE);
  const { captureSelection, captureViewport } = await import("./screenshot.ts");
  if (selection.length) {
    const names = selection.slice(0, room).map((id) => {
      const node = findResolved(doc, id);
      return cleanAttachmentName(`captura-${node ? layerName(node) : "capa"}.png`, "png");
    });
    const keys = reserve(tray, names);
    try {
      const shots = await captureSelection();
      shots.slice(0, keys.length).forEach((s, i) => fill(keys[i]!, s, names[i]!));
      if (selection.length > room) showError(MAX_MESSAGE);
    } catch (err) {
      drop(keys);
      captureError(err);
    }
    return;
  }
  const page = pageById(doc, pageId) ?? doc.pages[0];
  const name = cleanAttachmentName(`captura-${page?.name ?? "canvas"}.png`, "png");
  const [key] = reserve(tray, [name]);
  try {
    const shot = await captureViewport();
    fill(key!, shot, name);
  } catch (err) {
    drop([key!]);
    captureError(err);
  }
}

// ── Captura de la selección al enviar (spec 022 · D6) ────────────────────

/** Tope de espera de la captura automática (capturar + subir): pasado, se envía sin imagen. */
export const SELECTION_CAPTURE_MS = 4000;
export const SELECTION_CAPTURE_FAILED = "No se pudo capturar la selección; se envió sin imagen";
export const SELECTION_CAPTURE_FULL = `Sin hueco para la captura (máx. ${MAX_ATTACHMENTS} imágenes)`;

/** Por qué no habrá captura automática: sin selección, la bandeja ya tiene una captura manual o no tiene hueco. */
export type SelectionCaptureSkip = "no-selection" | "manual" | "full";

/** Una miniatura es una captura manual (subida o aún capturándose). */
const isManualCapture = (i: TrayItem) => (i.attachment?.source ?? i.source) === "capture";

/**
 * ¿Se adjuntará la captura de la selección? (puro; la preferencia la mira quien llama). `null` = sí.
 * Una captura manual en la bandeja gana: ya es el contexto visual que eligió la persona.
 */
export function selectionCaptureSkip(items: readonly TrayItem[], selected: number): SelectionCaptureSkip | null {
  if (selected <= 0) return "no-selection";
  if (items.some(isManualCapture)) return "manual";
  if (items.length >= MAX_ATTACHMENTS) return "full";
  return null;
}

/** Nombre del adjunto: `seleccion-<capa>.png` con la primera capa seleccionada (limpio, `cleanAttachmentName`). */
export function selectionCaptureName(layer: string | undefined): string {
  return cleanAttachmentName(`seleccion-${layer?.trim() || "capa"}.png`, "png");
}

/**
 * Captura automática al enviar o encolar (D6): una imagen de la caja común de la selección de la página activa,
 * subida con `source: "selection"`. No toca la bandeja: quien envía añade el adjunto a los del mensaje.
 * Devuelve `null` sin hacer nada si `selectionCaptureSkip` lo descarta (bandeja `tray`, por defecto la activa);
 * si la captura o la subida fallan o pasan de 4 s, `null` y el aviso info «No se pudo capturar la selección…».
 */
export async function captureForSend(tray = useTray.getState().current, timeoutMs = SELECTION_CAPTURE_MS, sendRef?: string, context?: AbortSignal): Promise<ChatAttachment | null> {
  const { doc, docId, selection, pageId } = useEditor.getState();
  const onPage = doc ? selection.filter((id) => pageOf(doc, id)?.id === pageId) : [];
  if (!doc || selectionCaptureSkip(trayOf(tray), onPage.length)) return null;
  const first = findResolved(doc, onPage[0]!);
  const name = selectionCaptureName(first ? layerName(first) : undefined);
  const target: SelectionCaptureTarget = { docId, doc, pageId, selection: [...onPage] };
  try {
    const attachment = await selectionCaptureTask(
      async signal => {
        if (sendRef) sendDiagnostics.stage(sendRef, 'capture');
        const { captureSelectionContext } = await import("./screenshot.ts");
        signal.throwIfAborted();
        return captureSelectionContext(signal, target, timing => { if (sendRef) sendDiagnostics.capture(sendRef, timing); });
      },
      (shot, signal) => {
        if (sendRef) sendDiagnostics.stage(sendRef, 'upload');
        return uploadAttachment(shot.blob, name, "selection", "png", signal);
      },
      timeoutMs, context,
    );
    if (attachment) return attachment;
  } catch (err) {
    console.warn("[jav] captura de la selección:", err);
  } finally {
    if (sendRef) sendDiagnostics.stage(sendRef, 'preparation');
  }
  if (context?.aborted) return null;
  pushToast({ message: SELECTION_CAPTURE_FAILED, tone: "info", actions: [], duration: 6000, group: "selection-capture" });
  return null;
}

const TYPE_LABEL: Record<AttachmentType, string> = { png: "PNG", jpeg: "JPG", webp: "WebP", gif: "GIF" };

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString("es", { maximumFractionDigits: 1 })} MB`;
}

export function describeAttachment(a: ChatAttachment): string {
  return `${a.name} · ${a.width} × ${a.height} · ${TYPE_LABEL[a.type] ?? ATTACHMENT_EXT[a.type]?.toUpperCase() ?? ""} · ${formatBytes(a.bytes)}`;
}

export const canPlace = (a: ChatAttachment) => a.bytes <= MAX_CANVAS_IMAGE_BYTES;

/**
 * Inserta el adjunto como nodo `image` en el centro de lo visible de la página activa, escalado a 800 px.
 * El servidor resuelve `attachment:<id>` a `data:` antes de aplicar (rpc.batch, también para las ops del editor).
 */
export function placeAttachment(a: ChatAttachment): boolean {
  const { doc, camera, setSelection } = useEditor.getState();
  if (!doc || !canPlace(a)) return false;
  const scale = Math.min(1, 800 / Math.max(a.width, a.height));
  const width = Math.max(1, Math.round(a.width * scale));
  const height = Math.max(1, Math.round(a.height * scale));
  const viewport = worldEl()?.parentElement?.getBoundingClientRect();
  const vw = viewport?.width ?? window.innerWidth;
  const vh = viewport?.height ?? window.innerHeight;
  const cx = (vw / 2 - camera.x) / camera.zoom;
  const cy = (vh / 2 - camera.y) / camera.zoom;
  const id = newId(collectIds(doc));
  sendOps(
    [
      {
        op: "insert",
        node: { id, type: "image", name: a.name.replace(/\.[^.]+$/, "") || "Imagen", src: `attachment:${a.id}`, x: Math.round(cx - width / 2), y: Math.round(cy - height / 2), width, height },
      },
    ],
    "Imagen",
  );
  setSelection([id]);
  return true;
}

/** Índice tras pulsar ←, →, Inicio o Fin en la galería (sin dar la vuelta). `null` si la tecla no navega. */
export function galleryMove(index: number, length: number, key: string): number | null {
  if (length < 2) return null;
  const last = length - 1;
  switch (key) {
    case "ArrowLeft":
      return Math.max(0, index - 1);
    case "ArrowRight":
      return Math.min(last, index + 1);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

/**
 * A qué miniatura vuelve el foco al cerrar la galería: la que la abrió; si se quitó, la que ocupa ahora
 * su sitio (la siguiente) o la última; `null` si ya no queda ninguna (el foco va al compositor).
 */
export function focusAfterClose(keys: string[], opener: string, openerIndex: number): string | null {
  if (keys.includes(opener)) return opener;
  if (!keys.length) return null;
  return keys[Math.min(openerIndex, keys.length - 1)]!;
}
