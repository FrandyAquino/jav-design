import { eyedropperBlocker, eyedropperOps, sameScope, type PickScope } from "../lib/eyedropperModel.ts";
import { sendOps } from "../services/net.ts";
import { pushToast } from "./toasts.ts";
import { useResponsive } from "./responsive.ts";
import { useEditor } from "./store.ts";

/**
 * Cuentagotas: la API `EyeDropper` del navegador (Chrome, Edge y la app de escritorio) elige un píxel de cualquier
 * parte de la pantalla. Esc cancela dentro del propio selector. Sin la API (Firefox, Safari) se dice con claridad.
 */
interface EyeDropperApi {
  open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }>;
}
type EyeDropperCtor = new () => EyeDropperApi;

export const EYEDROPPER_UNSUPPORTED = "Este navegador no incluye el cuentagotas. Usa Chrome, Edge o la app de escritorio.";
const TOAST_GROUP = "eyedropper";

export const eyedropperSupported = (): boolean => typeof window !== "undefined" && "EyeDropper" in window;

const info = (message: string) => void pushToast({ message, tone: "info", actions: [], duration: 4500, group: TOAST_GROUP });
/** Aviso del cuentagotas para quien lo abre desde un campo (`ColorInput`). */
export const eyedropperNotice = info;

let active: AbortController | null = null;

/** Documento, página, selección y perfil responsive de ahora mismo. */
export function currentScope(): PickScope {
  const { docId, pageId, selection } = useEditor.getState();
  const preview = useResponsive.getState().preview;
  return { docId, pageId, selection: [...selection], responsive: preview?.docId === docId ? { rootId: preview.rootId, profile: preview.profile } : null };
}

/**
 * Hex `#rrggbb` elegido, o `null` si se canceló (Esc), no hay API o falló. Un segundo gesto mientras se elige no abre otro.
 * Con `scope`, el selector se cierra solo si el documento, la página o la selección cambian mientras está abierto.
 */
export async function pickScreenColor(scope?: PickScope): Promise<string | null> {
  if (!eyedropperSupported()) {
    info(EYEDROPPER_UNSUPPORTED);
    return null;
  }
  if (active) return null;
  const control = new AbortController();
  active = control;
  const check = () => { if (scope && !sameScope(scope, currentScope())) control.abort(); };
  // El perfil responsive vive en su propio store: cambiarlo y volver también invalida la toma.
  const unwatch = scope ? [useEditor.subscribe(check), useResponsive.subscribe(check)] : [];
  try {
    const Ctor = (window as unknown as { EyeDropper: EyeDropperCtor }).EyeDropper;
    const { sRGBHex } = await new Ctor().open({ signal: control.signal });
    return /^#[0-9a-f]{6}$/i.test(sRGBHex) ? sRGBHex.toLowerCase() : null;
  } catch (err) {
    // Esc o clic fuera del selector rechazan con AbortError: es cancelar, no un fallo.
    if (!(err instanceof DOMException && err.name === "AbortError")) info("No se pudo leer el color. Prueba otra vez.");
    return null;
  } finally {
    for (const stop of unwatch) stop();
    if (active === control) active = null;
  }
}

/** Cancela el selector abierto (cambio de documento, desmontar). */
export function cancelEyedropper() {
  active?.abort();
}

/**
 * Tecla C: elige un color de la pantalla y lo aplica al relleno (o al color del texto) de la selección, en un solo ⌘Z.
 * Sin selección copia el hexadecimal. El color solo vale para la selección con la que se pidió; las ops se calculan al terminar, con el documento de entonces.
 */
export async function pickColorForSelection() {
  const scope = currentScope();
  const { doc } = useEditor.getState();
  const ids = scope.selection.filter((id) => !id.includes("/"));
  if (!doc) return;
  if (scope.selection.length === 0) return copyPickedColor(scope);
  if (ids.length === 0) return info("El cuentagotas no pinta capas de dentro de una instancia.");
  const blocker = eyedropperBlocker(ids);
  if (blocker) return info(blocker);
  if (!eyedropperSupported()) return info(EYEDROPPER_UNSUPPORTED);
  const hex = await pickScreenColor(scope);
  if (!hex) return;
  // El documento, la página o la selección pudieron cambiar mientras se elegía el color.
  if (!sameScope(scope, currentScope())) return;
  const latest = useEditor.getState().doc;
  if (!latest) return;
  const ops = eyedropperOps(latest, ids, hex, scope.responsive);
  if (ops.length === 0) return info("Esa selección no tiene un relleno que cambiar: está bloqueada o es un grupo, una imagen o una instancia.");
  sendOps(ops, "Cuentagotas");
}

/** Sin nada elegido, C sirve para saber qué color hay ahí: lo copia. */
async function copyPickedColor(scope: PickScope) {
  const hex = await pickScreenColor(scope);
  if (!hex) return;
  try {
    await navigator.clipboard.writeText(hex);
    info(`Color ${hex} copiado`);
  } catch {
    info(`Color ${hex}. No se pudo copiar al portapapeles.`);
  }
}
