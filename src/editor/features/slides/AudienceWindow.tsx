import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { currentAudience, type AudienceHandle } from "../../services/audienceWindow.ts";
import { getPresentSession, runPresenterCommand, usePresentSession } from "../../state/presentationSession.ts";
import { AUDIENCE_HINT_MS, AUDIENCE_IDLE_MS, dblClickTogglesFullscreen } from "./audienceModel.ts";
import { presenterKeyCommand, type KeyTarget } from "./presenterViewModel.ts";
import { PresentStage } from "./PresentStage.tsx";

/** Pantalla completa de la ventana del público, desde su propio gesto (doble clic). */
function toggleAudienceFullscreen(doc: Document): void {
  if (doc.fullscreenElement) void doc.exitFullscreen().catch(() => {});
  // Sin permiso: se sigue a tamaño de ventana, sin aviso (029).
  else void doc.documentElement.requestFullscreen?.().catch(() => {});
}

/** Escenario del público: solo la diapositiva, tinta, láser y foco. Teclas, doble clic, pista y cursor ocioso. */
function AudienceStage({ handle }: { handle: AudienceHandle }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState(true);
  const [idle, setIdle] = useState(false);

  // Mismo camino de teclado que la ventana principal: la sesión decide qué hace cada comando.
  useEffect(() => {
    const { win } = handle;
    const onKey = (e: KeyboardEvent) => {
      // `instanceof Element` fallaría: el destino es de otra ventana (otro realm).
      const t = e.target as HTMLElement | null;
      const target: KeyTarget | null = t && typeof t.getAttribute === "function" && typeof t.tagName === "string"
        ? {
            tagName: t.tagName.toUpperCase(),
            role: t.getAttribute("role"),
            isContentEditable: t.isContentEditable === true,
            hasHref: t.getAttribute("href") !== null,
          }
        : null;
      const cmd = presenterKeyCommand(e, target, getPresentSession().goto !== "");
      if (!cmd) return;
      e.preventDefault();
      e.stopPropagation();
      runPresenterCommand(cmd);
    };
    win.addEventListener("keydown", onKey, true);
    return () => win.removeEventListener("keydown", onKey, true);
  }, [handle]);

  // La pista se ve 3 s; entrar a pantalla completa (por F o doble clic) la quita antes.
  useEffect(() => {
    const doc = handle.win.document;
    setHint(true);
    const timer = handle.win.setTimeout(() => setHint(false), AUDIENCE_HINT_MS);
    const onFullscreen = () => {
      if (doc.fullscreenElement) setHint(false);
    };
    doc.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      handle.win.clearTimeout(timer);
      doc.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, [handle]);

  // Sin cursor tras 2 s quieto: un único setTimeout reprogramado.
  useEffect(() => {
    const { win } = handle;
    let timer = 0;
    const wake = () => {
      setIdle(false);
      win.clearTimeout(timer);
      timer = win.setTimeout(() => setIdle(true), AUDIENCE_IDLE_MS);
    };
    wake();
    win.addEventListener("pointermove", wake);
    win.addEventListener("pointerdown", wake);
    return () => {
      win.clearTimeout(timer);
      win.removeEventListener("pointermove", wake);
      win.removeEventListener("pointerdown", wake);
    };
  }, [handle]);

  // Escucha nativa: el portal vive en otro documento y el gesto debe ser el de esta ventana.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onDbl = (e: MouseEvent) => {
      if (!dblClickTogglesFullscreen(getPresentSession().tool)) return;
      e.preventDefault();
      toggleAudienceFullscreen(el.ownerDocument);
    };
    el.addEventListener("dblclick", onDbl);
    return () => el.removeEventListener("dblclick", onDbl);
  }, [handle]);

  return (
    <div
      ref={ref}
      data-jav-audience=""
      className={`fixed inset-0 overflow-hidden bg-black text-white select-none ${idle ? "cursor-none [&_*]:cursor-none!" : ""}`}
    >
      {/* Sin avanzar al clic: aquí el doble clic es pantalla completa y dos clics avanzarían dos diapositivas. */}
      <PresentStage interactive advanceOnClick={false} />
      <p
        role="status"
        aria-hidden={hint ? undefined : true}
        data-jav-audience-hint=""
        className={`pointer-events-none absolute top-4 left-1/2 max-w-[calc(100%-32px)] -translate-x-1/2 truncate rounded-md border border-white/10 bg-black/70 px-3 py-1.5 text-[12px] text-white/85 shadow-lg shadow-black/40 transition-opacity duration-150 motion-reduce:transition-none ${hint ? "animate-fade-in opacity-100 motion-reduce:animate-none" : "opacity-0"}`}
      >
        Pulsa <kbd className="rounded border border-white/25 px-1 font-mono text-[11px] text-white/85">F</kbd> o haz
        doble clic para pantalla completa
      </p>
    </div>
  );
}

/**
 * Ventana del público (spec 036 · D1): el mismo árbol de React pintado con un portal en el `body` de la ventana que
 * abre la sesión. Sin ventana no pinta nada. Todo entra por React: nunca `innerHTML` ni `document.write` (S1).
 */
export function AudienceWindow() {
  const status = usePresentSession((s) => s.audience);
  const [handle, setHandle] = useState<AudienceHandle | null>(null);

  // Fuera del render: `currentAudience()` puede detectar el cierre y avisar a la sesión.
  useEffect(() => {
    setHandle(status === "open" ? currentAudience() : null);
  }, [status]);

  if (!handle || status !== "open") return null;
  return createPortal(<AudienceStage handle={handle} />, handle.root);
}

export default AudienceWindow;
