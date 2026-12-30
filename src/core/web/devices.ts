// Dispositivos para importar una web (spec 025 · D8). El alto es el de la ventana, no el de la página:
// así `100vh` y los `position: fixed` se ven como en un dispositivo real.

export type WebDevice = "desktop" | "tablet" | "mobile";

export interface WebDeviceSpec {
  label: string;
  width: number;
  height: number;
  mobile: boolean;
  scale: number;
  userAgent: "desktop" | "mobile";
}

export const WEB_DEVICES: Record<WebDevice, WebDeviceSpec> = {
  desktop: { label: "Escritorio", width: 1440, height: 900, mobile: false, scale: 1, userAgent: "desktop" },
  tablet: { label: "Tablet", width: 768, height: 1024, mobile: true, scale: 1, userAgent: "mobile" },
  mobile: { label: "Móvil", width: 390, height: 844, mobile: true, scale: 1, userAgent: "mobile" },
};

export const WEB_DEVICE_IDS: readonly WebDevice[] = ["desktop", "tablet", "mobile"];

export const MIN_WEB_WIDTH = 320;
export const MAX_WEB_WIDTH = 2560;
/** Alto de la ventana cuando el MCP pide un `width` propio. */
export const CUSTOM_WEB_HEIGHT = 900;

export function isWebDevice(value: unknown): value is WebDevice {
  return typeof value === "string" && (WEB_DEVICE_IDS as readonly string[]).includes(value);
}

/**
 * Agente de usuario de Chrome estable con la versión real del navegador (`Browser.getVersion`), para que los
 * sitios que sirven HTML distinto a móvil lo hagan. La versión es dato del proceso hijo: solo dígitos y puntos.
 */
export function webUserAgent(kind: "desktop" | "mobile", chromeVersion: string): string {
  const version = /^\d{1,4}(?:\.\d{1,6}){0,3}$/.test(chromeVersion) ? chromeVersion : "131.0.0.0";
  return kind === "mobile"
    ? `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36`
    : `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
}

/** Escala de presentación de la vista integrada, independiente del viewport CSS capturado. */
export const PREVIEW_ZOOMS = [50, 75, 100, "fit"] as const;
/**
 * Modos de escala: los del menú del lateral y `frame`, el del frame web vivo del lienzo. En `frame` el ancho lógico es
 * siempre el del dispositivo y la escala la del rectángulo del frame en pantalla (sigue al zoom del lienzo en los dos
 * sentidos, entre `FRAME_SCALE_MIN` y `FRAME_SCALE_MAX`).
 */
export const PREVIEW_MODES = [...PREVIEW_ZOOMS, "frame"] as const;
export type PreviewZoom = typeof PREVIEW_MODES[number];
export const isPreviewZoom = (value: unknown): value is PreviewZoom => PREVIEW_MODES.some(mode => mode === value);
export const FRAME_SCALE_MIN = 0.05;
export const FRAME_SCALE_MAX = 4;
export interface PreviewSettings { mode: PreviewZoom; scale: number; width: number }
export function previewSettingsOf(raw: unknown): PreviewSettings | undefined {
  if (!raw || typeof raw !== "object") return;
  const { mode, scale, width } = raw as Partial<PreviewSettings>;
  if (isPreviewZoom(mode) && typeof scale === "number" && Number.isFinite(scale) && scale > 0 && scale <= (mode === "frame" ? FRAME_SCALE_MAX : 1) &&
      typeof width === "number" && Number.isInteger(width) && width > 0 && width <= 100_000) return { mode, scale, width };
}
