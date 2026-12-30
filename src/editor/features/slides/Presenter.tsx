import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { slidesOf } from "../../lib/slides.ts";
import { getPresentSession, runPresenterCommand, usePresentSession } from "../../state/presentationSession.ts";
import { useEditor } from "../../state/store.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { PresentStage } from "./PresentStage.tsx";
import { PresentTools } from "./PresentTools.tsx";
import { PresenterView } from "./PresenterView.tsx";
import { COUNTER_IDLE_MS, clampIndex, counterText } from "./presenterModel.ts";
import { helpRows, nextFocusIndex, presenterKeyCommand, type KeyTarget } from "./presenterViewModel.ts";

const FOCUSABLE = 'button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])';

function keyTarget(t: EventTarget | null): KeyTarget | null {
  if (!t || typeof (t as Element).tagName !== "string") return null;
  const el = t as HTMLElement;
  return { tagName: el.tagName, role: el.getAttribute("role"), isContentEditable: el.isContentEditable === true, hasHref: el.hasAttribute("href") };
}

/** Lo enfocable de verdad dentro del diálogo, en orden de Tab (sin lo oculto). */
function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute("disabled") && el.getClientRects().length > 0);
}

/** «Ir a 12 ↵»: el número tecleado, hasta que se confirma, caduca o Esc lo borra. */
function GotoChip({ className }: { className: string }) {
  const goto = usePresentSession((s) => s.goto);
  if (!goto) return null;
  return (
    <p
      aria-hidden="true"
      data-jav-present-goto=""
      className={`pointer-events-none absolute z-10 flex items-center gap-1.5 rounded-md bg-black/70 px-2.5 py-1 text-[12px] text-white ring-1 ring-white/15 backdrop-blur animate-fade-in motion-reduce:animate-none ${className}`}
    >
      Ir a <span className="font-mono tabular-nums">{goto}</span>
      <kbd className="rounded border border-white/25 px-1 font-mono text-[11px] text-white/80">↵</kbd>
    </p>
  );
}

/** «Atajos de la presentación» (?): tarjeta dentro del diálogo; Esc o ? la cierran (D10), también «Cerrar» y el fondo. */
function HelpCard() {
  const open = usePresentSession((s) => s.help);
  const close = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => helpRows(isMac()), []);

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    close.current?.focus({ preventScroll: true });
    return () => {
      // Vuelve a quien la abrió (el botón «Atajos») si sigue ahí; si no, al diálogo.
      if (before?.isConnected) before.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>("[data-jav-presenter]")?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  const hide = () => runPresenterCommand({ kind: "help" });
  return (
    <div
      className="absolute inset-0 z-20 grid place-items-center bg-black/50 p-4 animate-fade-in motion-reduce:animate-none"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) hide();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        role="dialog"
        aria-labelledby="present-help-title"
        data-jav-present-help=""
        className="flex max-h-[min(640px,calc(100%-32px))] w-[min(440px,100%)] flex-col overflow-hidden rounded-xl border border-line bg-panel text-fg shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 id="present-help-title" className="text-[13px] font-semibold">
            Atajos de la presentación
          </h2>
          <button
            ref={close}
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            onClick={hide}
            className="grid size-7 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        <dl tabIndex={0} aria-label="Lista de atajos" className="min-h-0 overflow-y-auto px-4 py-2 outline-none focus-visible:-outline-offset-2 focus-visible:outline-focus">
          {rows.map((r) => (
            <div key={r.label} className="flex min-h-7 items-center justify-between gap-3 border-b border-line/60 py-1 last:border-b-0">
              <dt className="min-w-0 text-[12px]">{r.label}</dt>
              <dd className="flex shrink-0 flex-wrap justify-end gap-1">
                {r.keys.map((k) => (
                  <kbd key={k} className="rounded border border-line bg-field px-1.5 py-0.5 font-sans text-[11px] whitespace-nowrap text-muted-hi">
                    {k}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/** Presentar en esta ventana: el escenario a toda la ventana, contador y barra flotante que se ocultan tras 2 s quietos. */
function SingleView() {
  const count = useEditor((s) => (s.doc && s.presenting ? slidesOf(s.doc, s.presenting.pageId).length : 0));
  const rawIndex = useEditor((s) => s.presenting?.index ?? 0);
  const [idle, setIdle] = useState(false);
  const [held, setHeld] = useState(false);

  // Un único `setTimeout` reprogramado en cada movimiento: nada de `setInterval`.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), COUNTER_IDLE_MS);
    };
    wake();
    window.addEventListener("pointermove", wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
    };
  }, []);

  const hidden = idle && !held;
  const fade = `transition-opacity duration-150 motion-reduce:transition-none ${hidden ? "opacity-0" : "opacity-100"}`;
  return (
    <div className={`relative size-full ${hidden ? "cursor-none" : ""}`}>
      <PresentStage interactive />
      {/* Barra a la izquierda y contador a la derecha, en la misma fila: no se pisan aunque la ventana sea estrecha. */}
      <div className="pointer-events-none absolute inset-x-4 bottom-4 flex items-center gap-3">
        <div
          data-jav-present-floating=""
          // Visible mientras tenga el puntero encima o el foco dentro: no se esconde bajo el dedo ni al recorrerla con Tab.
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false);
          }}
          className={`min-w-0 ${fade} ${hidden ? "" : "pointer-events-auto"}`}
        >
          <PresentTools variant="overlay" />
        </div>
        <p aria-hidden="true" className={`ml-auto shrink-0 rounded-md border border-white/10 bg-black/60 px-2.5 py-1 font-mono text-[12px] tabular-nums text-white/90 backdrop-blur ${fade}`}>
          {counterText(clampIndex(rawIndex, count), count)}
        </p>
      </div>
    </div>
  );
}

/**
 * Presentar (spec 029 · D3, spec 036): capa modal a toda la ventana que decide entre la vista del presentador
 * (`session.view === "presenter"`) y la diapositiva en esta ventana. Aquí viven lo común a las dos: el diálogo con el
 * foco atrapado, la escucha de teclas (una, en captura), los anuncios, el chip «Ir a N ↵» y la ayuda «?».
 * D9: salir de pantalla completa ya no termina; F la alterna (lo hace la sesión sobre `documentElement`).
 * Lo carga `app/App.tsx` (diferido) mientras `presenting` no es null.
 */
export function Presenter() {
  const view = usePresentSession((s) => s.view);
  const announce = usePresentSession((s) => s.announce);
  const ref = useRef<HTMLDivElement>(null);

  // Una ventana: como en la 029, se pide pantalla completa al entrar (aún dentro del gesto). Con la vista del
  // presentador no: esa ventana no se proyecta. Si el navegador la niega, se sigue a tamaño de ventana, sin aviso.
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    if (getPresentSession().view === "audience" && !document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      // El foco se fue con esta vista: vuelve al lienzo (ya sin `inert`), no se queda perdido en el `body`.
      setTimeout(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>("[data-jav-viewport]")?.focus({ preventScroll: true });
      });
    };
  }, []);

  // Teclas en captura sobre la ventana: van antes que avisos, tooltips o cualquier otro oyente del editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const root = ref.current;
      if (!root) return;
      if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        // Foco atrapado en el diálogo (y, con la ayuda abierta, en la ayuda).
        e.preventDefault();
        const scope = root.querySelector<HTMLElement>("[data-jav-present-help]") ?? root;
        const list = focusables(scope);
        const at = list.indexOf(document.activeElement as HTMLElement);
        const i = nextFocusIndex(list.length, at, e.shiftKey);
        (i >= 0 ? list[i]! : root).focus({ preventScroll: true });
        return;
      }
      const cmd = presenterKeyCommand(e, keyTarget(e.target), getPresentSession().goto !== "");
      if (!cmd) return;
      e.preventDefault();
      e.stopPropagation();
      runPresenterCommand(cmd);
    };
    // Si el foco se escapa (un aviso que se enfoca, volver de otra ventana…), vuelve a la capa.
    const onFocusIn = (e: FocusEvent) => {
      const el = ref.current;
      if (el && e.target instanceof Node && !el.contains(e.target)) el.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  // Cambiar de vista desmonta el botón enfocado: el foco vuelve al diálogo y no se queda en `body`.
  useEffect(() => {
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
  }, [view]);

  const presenter = view === "presenter";
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={presenter ? "Vista del presentador" : "Presentación"}
      tabIndex={-1}
      data-jav-presenter={view}
      className={`fixed inset-0 z-[100] overflow-hidden outline-none select-none ${presenter ? "bg-canvas" : "bg-black"}`}
      onContextMenu={(e) => e.preventDefault()}
    >
      {presenter ? (
        <PresenterView stageOverlay={<GotoChip className="top-3 left-1/2 -translate-x-1/2" />} />
      ) : (
        <>
          <SingleView />
          <GotoChip className="bottom-[72px] left-1/2 -translate-x-1/2" />
        </>
      )}
      <HelpCard />
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
    </div>
  );
}

export default Presenter;
