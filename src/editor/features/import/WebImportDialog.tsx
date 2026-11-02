import { Loader2, Monitor, Smartphone, Tablet, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { WEB_DEVICES, WEB_DEVICE_IDS, type WebDevice } from "../../../core/web/devices.ts";
import { useEditor } from "../../state/store.ts";
import {
  cancelWebImport,
  closeWebImport,
  deviceLabel,
  editorJavPorts,
  getWebImport,
  normalizeWebImportUrl,
  setWebImportField,
  stepLabel,
  submitBlocker,
  submitWebImport,
  subscribeWebImport,
  webImportOpener,
  webImportProblem,
  type WebImportMode,
} from "../../state/webImport.ts";
import { Segmented } from "../../ui/fields.tsx";

const DEVICE_ICONS: Record<WebDevice, ReactNode> = {
  desktop: <Monitor size={13} aria-hidden />,
  tablet: <Tablet size={13} aria-hidden />,
  mobile: <Smartphone size={13} aria-hidden />,
};

// A 400 px de ancho del diálogo el ancho del dispositivo deja de caber: queda solo el nombre (y el ancho en `data-tip`).
const DEVICE_OPTIONS = WEB_DEVICE_IDS.map((d) => ({
  value: d,
  title: deviceLabel(d),
  label: (
    <>
      {DEVICE_ICONS[d]}
      <span className="truncate">
        {WEB_DEVICES[d].label}
        <span className="hidden @[400px]:inline"> · {WEB_DEVICES[d].width}</span>
      </span>
    </>
  ),
}));

const MODE_OPTIONS: { value: WebImportMode; label: string }[] = [
  { value: "page", label: "Página entera" },
  { value: "element", label: "Un elemento" },
];

const FIELD = "h-8 w-full min-w-0 rounded-md border bg-field px-2.5 font-mono text-[12px] text-fg outline-none placeholder:font-sans placeholder:text-muted focus:border-accent";

/** Enfocables del diálogo en orden de Tab (los `Segmented` tienen un solo botón con `tabIndex` 0). */
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("button, input")).filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement | HTMLInputElement).disabled && el.offsetParent !== null,
  );
}

/** «Documentos» › «Importar web…» (y Archivo › «Importar web…» en el escritorio). Montado una vez en `TopBar`. */
export function WebImportDialog() {
  const s = useSyncExternalStore(subscribeWebImport, getWebImport);
  const connected = useEditor((st) => st.connected);
  const dialog = useRef<HTMLDivElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const selectorInput = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const running = s.phase === "running";
  const ports = editorJavPorts(typeof location === "undefined" ? undefined : location);
  const problem = s.url.trim() ? webImportProblem(s, ports) : null;
  const blocker = submitBlocker(s, connected, ports);
  const urlProblem = s.showProblem && problem?.field === "url" ? problem.message : null;
  const selectorProblem = s.showProblem && problem?.field === "selector" ? problem.message : null;

  // Cada apertura: foco en «Dirección» con lo escrito seleccionado.
  useEffect(() => {
    if (!s.open) return;
    const el = urlInput.current;
    el?.focus();
    el?.select();
  }, [s.open, s.openSeq]);

  // Al cerrar, el foco vuelve a quien abrió (o al disparador del menú de documentos).
  const wasOpen = useRef(false);
  useEffect(() => {
    if (s.open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const back = webImportOpener();
    const target = back?.isConnected ? back : document.querySelector<HTMLElement>('button[aria-label^="Documento: "]');
    target?.focus();
  }, [s.open]);

  // Empieza: el foco pasa a «Cancelar» (los campos quedan deshabilitados). Error: vuelve a «Dirección».
  useEffect(() => {
    if (!s.open) return;
    if (running) cancelButton.current?.focus();
    else if (s.error) urlInput.current?.focus();
  }, [running, s.error, s.open]);

  // Los segundos van en su propio reloj (no se anuncian: solo el cambio de paso).
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  // Esc sube un nivel: importando, cancela; si no, cierra. En captura, para que el canvas no la vea.
  useEffect(() => {
    if (!s.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (getWebImport().phase === "running") cancelWebImport();
      else closeWebImport();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [s.open]);

  if (!s.open) return null;

  const submit = () => {
    if (running) return;
    if (submitWebImport()) return;
    const p = webImportProblem(getWebImport(), ports);
    (p?.field === "selector" ? selectorInput : urlInput).current?.focus();
  };
  const seconds = s.startedAt ? Math.max(0, Math.floor((now - s.startedAt) / 1000)) : 0;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 animate-fade-in motion-reduce:animate-none"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !running) closeWebImport();
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="web-import-title"
        aria-describedby="web-import-help"
        className="@container flex max-h-[calc(100dvh-32px)] w-[min(440px,100%)] flex-col overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none"
        onKeyDown={(e) => {
          if (e.key !== "Tab" || !dialog.current) return;
          const list = focusables(dialog.current);
          if (!list.length) return;
          const i = list.indexOf(document.activeElement as HTMLElement);
          const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : i < 0 || i === list.length - 1 ? 0 : i + 1;
          e.preventDefault();
          list[next]!.focus();
        }}
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 id="web-import-title" className="text-[13px] font-semibold text-fg">
            Importar web
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            onClick={closeWebImport}
            className="grid size-7 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        <form
          noValidate
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset disabled={running} className={`m-0 flex min-w-0 flex-col gap-3 border-0 p-4 ${running ? "opacity-60" : ""}`}>
            <div className="flex flex-col gap-1">
              <label htmlFor="web-import-url" className="text-[11px] text-muted">
                Dirección
              </label>
              <input
                ref={urlInput}
                id="web-import-url"
                type="text"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="https://ejemplo.com o localhost:3000"
                value={s.url}
                aria-invalid={urlProblem ? true : undefined}
                aria-describedby={urlProblem ? "web-import-url-problem" : undefined}
                onChange={(e) => setWebImportField({ url: e.target.value })}
                onBlur={normalizeWebImportUrl}
                className={`${FIELD} ${urlProblem ? "border-danger" : "border-line"}`}
              />
              {urlProblem && (
                <p id="web-import-url-problem" role="alert" className="text-[11px] break-words text-danger">
                  {urlProblem}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-muted">Dispositivo</span>
              <Segmented label="Dispositivo" value={s.device} options={DEVICE_OPTIONS} onChange={(device) => setWebImportField({ device })} />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-muted">Qué importar</span>
              <Segmented label="Qué importar" value={s.mode} options={MODE_OPTIONS} onChange={(mode) => setWebImportField({ mode })} />
            </div>
            {s.mode === "element" && (
              <div className="flex flex-col gap-1 animate-fade-in motion-reduce:animate-none">
                <label htmlFor="web-import-selector" className="text-[11px] text-muted">
                  Selector CSS
                </label>
                <input
                  ref={selectorInput}
                  id="web-import-selector"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="#precios, main, .hero"
                  value={s.selector}
                  maxLength={400}
                  aria-invalid={selectorProblem ? true : undefined}
                  aria-describedby={selectorProblem ? "web-import-selector-problem" : "web-import-selector-help"}
                  onChange={(e) => setWebImportField({ selector: e.target.value })}
                  className={`${FIELD} ${selectorProblem ? "border-danger" : "border-line"}`}
                />
                {selectorProblem ? (
                  <p id="web-import-selector-problem" role="alert" className="text-[11px] break-words text-danger">
                    {selectorProblem}
                  </p>
                ) : (
                  <p id="web-import-selector-help" className="text-[11px] text-muted">
                    El primer elemento que coincida.
                  </p>
                )}
              </div>
            )}
            <p id="web-import-help" className="text-[11px] text-muted">
              Se abre en un navegador aparte, sin tus cookies ni tu sesión. Las imágenes se guardan en el documento; los scripts no se importan.
            </p>
          </fieldset>
          <footer className="flex items-center gap-2 border-t border-line p-3">
            <div className="min-w-0 flex-1">
              {running && s.step ? (
                <p aria-hidden className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-hi">
                  <Loader2 size={14} className="shrink-0 animate-spin" />
                  <span className="min-w-0 truncate">
                    {stepLabel(s.step)}
                  </span>
                  <span aria-hidden className="shrink-0 text-muted tabular-nums">
                    · {seconds} s
                  </span>
                </p>
              ) : s.error ? (
                <p role="alert" className="line-clamp-3 text-[12px] break-words text-danger">
                  {s.error}
                </p>
              ) : null}
            </div>
            <button
              ref={cancelButton}
              type="button"
              onClick={() => (running ? cancelWebImport() : closeWebImport())}
              className="h-8 shrink-0 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
            >
              Cancelar
            </button>
            <button
              type="submit"
              aria-disabled={blocker ? "true" : undefined}
              data-tip={blocker ?? undefined}
              onClick={(e) => {
                // Deshabilitado con `aria-disabled` (sigue en el orden de Tab con su motivo): Enter/clic solo
                // enseñan el problema, nunca envían.
                if (!blocker) return;
                e.preventDefault();
                submit();
              }}
              className={`h-8 shrink-0 rounded-md bg-accent px-3 text-[12px] font-medium text-white ${
                blocker
                  ? "cursor-not-allowed opacity-40"
                  : "transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              }`}
            >
              {running ? "Importando…" : "Importar"}
            </button>
            {/* Región viva montada mientras el diálogo está abierto: los lectores anuncian cada paso (una que se
                monta con su primer texto no se anuncia). La línea visible del pie va `aria-hidden`. */}
            <span role="status" aria-live="polite" className="sr-only">
              {running && s.step ? stepLabel(s.step) : ""}
            </span>
          </footer>
        </form>
      </div>
    </div>
  );
}
