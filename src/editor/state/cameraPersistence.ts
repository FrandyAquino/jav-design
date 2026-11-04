import type { Camera } from "./store.ts";

const cameraKey = (docId: string, pageId: string) => `jav.camera.${docId}.${pageId}`;

function isCamera(value: unknown): value is Camera {
  if (!value || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  return [c.x, c.y, c.zoom].every((n) => typeof n === "number" && Number.isFinite(n)) && (c.zoom as number) > 0;
}

/** Cámara guardada de una página, o null si nunca se visitó (o no hay almacenamiento). */
export function loadCamera(docId: string, pageId: string): Camera | null {
  if (!docId || !pageId) return null;
  try {
    const raw = localStorage.getItem(cameraKey(docId, pageId));
    const value: unknown = raw ? JSON.parse(raw) : null;
    return isCamera(value) ? { x: value.x, y: value.y, zoom: value.zoom } : null;
  } catch {
    return null;
  }
}

export function saveCamera(docId: string, pageId: string, camera: Camera) {
  if (!docId || !pageId) return;
  try {
    localStorage.setItem(cameraKey(docId, pageId), JSON.stringify({ x: camera.x, y: camera.y, zoom: camera.zoom }));
  } catch {
    // Sin almacenamiento: la cámara se recuerda solo mientras la página está abierta.
  }
}

