import { useEffect, useRef, useState } from "react";
import { AppWindow, Globe, Monitor, Smartphone, Tablet } from "lucide-react";
import { WEB_DEVICES, type WebDevice } from "../../../core/web/devices.ts";
import { openCapture } from "../../state/capture.ts";
import { useEditor } from "../../state/store.ts";
import { closeWebFramePrompt, createWebFrame, WEB_FRAME_OFFLINE } from "../../state/webFrame.ts";

const DEVICES: { id: WebDevice; Icon: typeof Monitor }[] = [
  { id: "desktop", Icon: Monitor },
  { id: "tablet", Icon: Tablet },
  { id: "mobile", Icon: Smartphone },
];

/**
 * «Nuevo frame web»: un solo campo (dirección) y el dispositivo. Enter crea el frame en el centro del lienzo; no se
 * carga nada hasta que la persona lo active con doble clic. El navegador lateral de siempre sigue a un clic.
 */
export default function WebFramePrompt() {
  const connected = useEditor((s) => s.connected);
  const [url, setUrl] = useState("");
  const [device, setDevice] = useState<WebDevice>("desktop");
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  useEffect(() => {
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const close = () => {
    closeWebFramePrompt();
    if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
  };
  const submit = () => {
    const err = createWebFrame(url, device);
    setProblem(err);
    if (!err) closeWebFramePrompt();
    else input.current?.focus();
  };
  return (
    <div className="pointer-events-none absolute inset-x-0 top-14 z-30 flex justify-center px-4">
      <form
        role="dialog"
        aria-label="Nuevo frame web"
        data-jav-ignore=""
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        className="pointer-events-auto flex w-[min(460px,100%)] animate-fade-in flex-col gap-2 rounded-xl border border-line bg-panel p-3 shadow-2xl shadow-black/40 motion-reduce:animate-none"
      >
        <p className="flex items-center gap-1.5 text-[12px] font-medium text-fg"><Globe size={13} aria-hidden className="text-muted" />Nuevo frame web</p>
        <label className="sr-only" htmlFor="web-frame-url">Dirección</label>
        <input
          id="web-frame-url"
          ref={input}
          value={url}
          onChange={(e) => { setUrl(e.target.value); setProblem(null); }}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder="ejemplo.com"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? "web-frame-problem" : "web-frame-help"}
          className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[13px] text-fg outline-none placeholder:text-muted focus-visible:border-accent"
        />
        {problem ? <p id="web-frame-problem" role="alert" className="text-[11px] text-danger">{problem}</p>
          : <p id="web-frame-help" className="text-[11px] text-muted">Doble clic en el frame para usarla. Nada se carga hasta entonces.</p>}
        <div className="flex items-center justify-between gap-2">
          <div role="radiogroup" aria-label="Dispositivo" className="flex items-center gap-0.5">
            {DEVICES.map(({ id, Icon }) => (
              <button key={id} type="button" role="radio" aria-checked={device === id} aria-label={`${WEB_DEVICES[id].label} · ${WEB_DEVICES[id].width}`} data-tip={`${WEB_DEVICES[id].label} · ${WEB_DEVICES[id].width}`}
                onClick={() => setDevice(id)}
                className={`grid size-7 place-items-center rounded-md transition-colors duration-150 motion-reduce:transition-none ${device === id ? "bg-panel-hi text-fg" : "text-muted hover:bg-panel-hi hover:text-fg"}`}>
                <Icon size={14} aria-hidden />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => { closeWebFramePrompt(); openCapture(); }} data-tip="Navegar y capturar en un panel junto al lienzo"
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg motion-reduce:transition-none">
              <AppWindow size={13} aria-hidden />Navegador lateral
            </button>
            <button type="button" onClick={close} className="h-7 rounded-md px-2.5 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none">Cancelar</button>
            <button type="submit" aria-disabled={!connected || undefined} data-tip={connected ? undefined : WEB_FRAME_OFFLINE}
              className="h-7 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-opacity duration-150 aria-disabled:opacity-50 motion-reduce:transition-none">Crear</button>
          </div>
        </div>
      </form>
    </div>
  );
}
