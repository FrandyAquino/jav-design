import { FRAME_SCALE_MAX, FRAME_SCALE_MIN, WEB_DEVICES, type PreviewSettings, type PreviewZoom, type WebDevice } from "../../core/web/devices.ts";
import { DESKTOP_MAIN_SESSION, type DesktopConnection } from "./desktopBridge.ts";
import { CaptureError } from "./captureSource.ts";

type Size = { width: number; height: number };

/**
 * Chromium escala solo la presentación. El snapshot y las capturas CDP siguen en el viewport lógico.
 *
 * Con un dispositivo elegido, el ancho lógico es el del dispositivo y el alto llena el panel (`alto del panel ÷
 * escala`): «Escritorio» en un panel estrecho se ve entero a lo ancho y sin franja vacía debajo. «Ajustar» encaja
 * solo el ancho. Sin dispositivo (viewport natural) se conserva el encaje por ancho y alto de siempre.
 */
export function createPreviewZoom() {
  let slot: Size | null = null;
  let viewport: Size | null = null;
  let mode: PreviewZoom = 100;
  let scale = 1;
  let appliedHeight = 0;
  let appliedWidth = 0;
  let serial = 0;
  let changing = false;
  const fit = (size: Size, device: WebDevice | null) =>
    slot ? Math.min(1, slot.width / size.width, device ? Infinity : slot.height / size.height) : 1;
  const logicalSize = (device: WebDevice | null) => device ? WEB_DEVICES[device] : viewport ?? slot;
  /** Frame web vivo: el ancho lógico es el del dispositivo y la escala, la del frame en pantalla (también > 1). */
  const frameScale = (logical: Size) =>
    slot ? Math.max(FRAME_SCALE_MIN, Math.min(FRAME_SCALE_MAX, Math.round((slot.width / logical.width) * 1000) / 1000)) : 1;
  const scaleFor = (next: PreviewZoom, device: WebDevice | null, logical: Size) =>
    next === "fit" ? fit(logical, device) : next === "frame" ? frameScale(logical) : next / 100;
  /** Alto lógico emulado: con dispositivo, el que llena el panel a esta escala. */
  const heightFor = (device: WebDevice | null, logical: Size, s: number) =>
    device && slot ? Math.max(200, Math.min(10_000, Math.round(slot.height / s))) : logical.height;
  /** Ancho emulado: con «Ajustar» y un panel más ancho que el dispositivo, el del panel (sin franja vacía). */
  const widthFor = (device: WebDevice | null, logical: Size, next: PreviewZoom) =>
    device && next === "fit" && slot && slot.width > logical.width ? Math.min(10_000, Math.round(slot.width)) : logical.width;
  return {
    get changing() { return changing; },
    /** Modo vigente: un reajuste por tamaño lo conserva (100 % sigue en 100 %, solo cambia el alto emulado). */
    get mode() { return mode; },
    state(device: WebDevice | null): PreviewSettings | undefined {
      const size = logicalSize(device);
      return size && slot ? { mode, scale, width: appliedWidth || size.width } : undefined;
    },
    point: (x: number, y: number) => ({ x: x / scale, y: y / scale }),
    bounds(size: Size) { slot = { width: size.width, height: size.height }; },
    /** La escala o el alto emulado ya no corresponden al panel medido. */
    needsFit(device: WebDevice | null) {
      const logical = logicalSize(device);
      if (!logical || !slot) return false;
      const next = scaleFor(mode, device, logical);
      if ((mode === "fit" || mode === "frame") && next !== scale) return true;
      if (device && widthFor(device, logical, mode) !== appliedWidth) return true;
      return !!device && heightFor(device, logical, scale) !== appliedHeight;
    },
    reset(initial: PreviewZoom = 100) { serial++; changing = false; slot = null; viewport = null; mode = initial; scale = 1; appliedHeight = 0; appliedWidth = 0; },
    async apply(c: DesktopConnection, device: WebDevice | null, nextMode: PreviewZoom) {
      if (changing) throw new CaptureError("busy");
      const logical = logicalSize(device);
      if (!logical) throw new CaptureError("noPage");
      const token = ++serial;
      const nextScale = scaleFor(nextMode, device, logical);
      const height = heightFor(device, logical, nextScale);
      const width = widthFor(device, logical, nextMode);
      changing = true;
      try {
        const natural = device === null && nextMode === 100;
        if (natural) await c.cdp.send("Emulation.clearDeviceMetricsOverride", {}, DESKTOP_MAIN_SESSION);
        else await c.cdp.send("Emulation.setDeviceMetricsOverride", {
          width, height, deviceScaleFactor: 0, mobile: device ? WEB_DEVICES[device].mobile : false, scale: nextScale,
        }, DESKTOP_MAIN_SESSION);
        if (token !== serial || c.closed()) throw new CaptureError("canceled");
        viewport = natural ? null : device ? null : logical;
        mode = nextMode;
        scale = nextScale;
        appliedHeight = height;
        appliedWidth = natural ? 0 : width;
      } finally { if (token === serial) changing = false; }
    },
  };
}
