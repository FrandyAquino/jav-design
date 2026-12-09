import { WEB_DEVICES, type PreviewSettings, type PreviewZoom, type WebDevice } from "../../core/web/devices.ts";
import { DESKTOP_MAIN_SESSION, type DesktopConnection } from "./desktopBridge.ts";
import { CaptureError } from "./captureSource.ts";

type Size = { width: number; height: number };

/** Chromium escala solo la presentación. El snapshot y las capturas CDP siguen en el viewport lógico. */
export function createPreviewZoom() {
  let slot: Size | null = null;
  let viewport: Size | null = null;
  let mode: PreviewZoom = 100;
  let scale = 1;
  let serial = 0;
  let changing = false;
  const fit = (size: Size) => slot ? Math.min(1, slot.width / size.width, slot.height / size.height) : 1;
  const logicalSize = (device: WebDevice | null) => device ? WEB_DEVICES[device] : viewport ?? slot;
  return {
    get changing() { return changing; },
    state(device: WebDevice | null): PreviewSettings | undefined {
      const size = logicalSize(device);
      return size && slot ? { mode, scale, width: size.width } : undefined;
    },
    point: (x: number, y: number) => ({ x: x / scale, y: y / scale }),
    bounds(size: Size) { slot = { width: size.width, height: size.height }; },
    needsFit(device: WebDevice | null) {
      const logical = logicalSize(device);
      return !!logical && mode === "fit" && fit(logical) !== scale;
    },
    reset() { serial++; changing = false; slot = null; viewport = null; mode = 100; scale = 1; },
    async apply(c: DesktopConnection, device: WebDevice | null, nextMode: PreviewZoom) {
      if (changing) throw new CaptureError("busy");
      const logical = logicalSize(device);
      if (!logical) throw new CaptureError("noPage");
      const token = ++serial;
      const nextScale = nextMode === "fit" ? fit(logical) : nextMode / 100;
      changing = true;
      try {
        const natural = device === null && nextMode === 100;
        if (natural) await c.cdp.send("Emulation.clearDeviceMetricsOverride", {}, DESKTOP_MAIN_SESSION);
        else await c.cdp.send("Emulation.setDeviceMetricsOverride", {
          width: logical.width, height: logical.height, deviceScaleFactor: 0, mobile: device ? WEB_DEVICES[device].mobile : false, scale: nextScale,
        }, DESKTOP_MAIN_SESSION);
        if (token !== serial || c.closed()) throw new CaptureError("canceled");
        viewport = natural ? null : logical;
        mode = nextMode;
        scale = nextScale;
      } finally { if (token === serial) changing = false; }
    },
  };
}
