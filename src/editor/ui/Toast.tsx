import { X } from "lucide-react";
import { useEffect, useRef, useState, type FocusEvent } from "react";
import { dismissToast, useToasts, type Toast, type ToastAction } from "../state/toasts.ts";

/**
 * Capa de avisos (toasts): abajo al centro de `<main>`, encima de la barra de herramientas. Genérica: pinta lo que
 * haya en `state/toasts.ts`. Nunca roba el foco; el texto se anuncia por una región `role="status"` que existe
 * siempre (montada vacía). Esc solo se consume si hay una confirmación abierta.
 */
export function ToastLayer() {
  const toasts = useToasts((s) => s.toasts);
  const last = toasts[toasts.length - 1];
  const hasConfirm = toasts.some((t) => t.tone === "confirm");

  useEffect(() => {
    if (!hasConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Un diálogo modal (galería…) es la capa más reciente: Esc es suyo, una sola cosa cada vez.
      if (document.querySelector('[aria-modal="true"]')) return;
      const confirm = useToasts.getState().toasts.findLast((t) => t.tone === "confirm");
      if (!confirm) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      dismissToast(confirm.id);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [hasConfirm]);

  return (
    <div
      role="region"
      aria-label="Avisos"
      className="pointer-events-none absolute bottom-16 left-1/2 z-30 flex w-full -translate-x-1/2 flex-col items-center gap-2"
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} />
      ))}
      <p role="status" aria-live="polite" className="sr-only">
        {last ? (last.announce ?? last.message) : ""}
      </p>
    </div>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  // Patrón «Estados que caducan»: un setTimeout con lo que queda; la pausa guarda el resto, nunca setInterval.
  // El resto es de un aviso concreto: con el mismo id y contenido nuevo, el plazo vuelve a empezar.
  const remaining = useRef({ toast, ms: toast.duration });

  useEffect(() => {
    if (remaining.current.toast !== toast) remaining.current = { toast, ms: toast.duration };
    if (paused || toast.duration <= 0) return;
    const start = Date.now();
    const timer = setTimeout(() => dismissToast(toast.id), Math.max(0, remaining.current.ms));
    return () => {
      clearTimeout(timer);
      // Solo descuenta del aviso al que pertenecía este temporizador (pausa), no del que lo sustituye.
      if (remaining.current.toast === toast) remaining.current.ms -= Date.now() - start;
    };
  }, [paused, toast]);

  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
  };
  const run = (action: ToastAction) => {
    action.run();
    dismissToast(toast.id);
  };
  const confirm = toast.tone === "confirm";

  return (
    <div
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
      className={`pointer-events-auto flex max-w-[min(480px,calc(100%-24px))] origin-bottom animate-pop-in items-center gap-2 rounded-lg border bg-panel py-1.5 pr-1.5 pl-3 text-[12px] text-fg shadow-xl motion-reduce:animate-none ${
        confirm ? "border-danger/40" : "border-line"
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Hasta 3 líneas: un aviso con nombres largos («… archivadas en «Variantes»») no pierde el final. */}
        <p className="line-clamp-3 min-w-0 break-words text-pretty" data-tip={toast.tip}>
          {toast.message}
        </p>
        {toast.hint && <p className="min-w-0 truncate text-[11px] text-muted">{renderHint(toast.hint)}</p>}
      </div>
      {toast.actions.map((action) => (
        <button
          key={action.label}
          type="button"
          onClick={() => run(action)}
          aria-keyshortcuts={action.keyshortcuts}
          data-tip={action.keyshortcuts ? action.label : undefined}
          className={`h-7 shrink-0 rounded-md px-2.5 text-[12px] font-medium transition-[background-color,filter] duration-150 motion-reduce:transition-none ${
            action.tone === "danger"
              ? "bg-danger text-canvas hover:brightness-110 active:brightness-95"
              : `${confirm ? "text-fg" : "text-accent-soft"} hover:bg-panel-hi active:bg-panel-hi/70`
          }`}
        >
          {action.label}
        </button>
      ))}
      {!confirm && (
        <button
          type="button"
          aria-label="Cerrar aviso"
          data-tip="Cerrar"
          onClick={() => dismissToast(toast.id)}
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg motion-reduce:transition-none"
        >
          <X size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Las teclas entre acentos graves (`⌫`) se pintan como `<kbd>`. */
function renderHint(hint: string) {
  return hint.split("`").map((part, i) =>
    i % 2 ? (
      <kbd key={i} className="rounded border border-line px-1 font-sans text-[11px] text-muted-hi">
        {part}
      </kbd>
    ) : (
      part
    ),
  );
}
