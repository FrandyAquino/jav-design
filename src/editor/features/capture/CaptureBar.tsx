import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { AppWindow, Check, ChevronDown, CircleAlert, Loader2, Monitor, MoreHorizontal, MousePointerClick, ScrollText, SlidersHorizontal, Timer, X } from "lucide-react";
import type { CaptureDelay, CaptureRegionKind } from "../../../core/editorProtocol.ts";
import { Button } from "../../ui/arc/button/button.tsx";
import { Segmented } from "../../ui/fields.tsx";
import { Popover } from "../../ui/Popover.tsx";
import { cancelCapture, closeCapture, getCapture, reopenBrowser, setCaptureField, subscribeCapture, takeCapture } from "../../state/capture.ts";
import { useEditor } from "../../state/store.ts";
import {
  barKeyAction,
  barLayout,
  BUSY_REASON,
  blockedText,
  CANCEL_LABEL,
  CAPTURE_BAR_LABEL,
  captureBlocker,
  captureButtonLabel,
  captureButtonLook,
  captureStatus,
  CLOSE_LABEL,
  COMPONENTIZE_HINT,
  COMPONENTIZE_LABEL,
  countdownAnnouncement,
  DELAY_LABEL,
  DELAY_OPTIONS,
  delayLabel,
  delayTriggerName,
  elapsedSeconds,
  errorBlock,
  MORE_LABEL,
  moreTip,
  OPTIONS_LABEL,
  optionsTip,
  REGION_LABEL,
  REGION_OPTIONS,
  REOPEN_LABEL,
  showCancel,
  stepText,
  type CaptureButtonLook,
  type CaptureStatusTone,
} from "./captureBarModel.ts";

/** Punto de estado: acompaña al texto, nunca lo sustituye. */
const DOT: Record<CaptureStatusTone, string> = {
  ok: "bg-ok",
  idle: "bg-muted",
  busy: "bg-accent",
  warn: "bg-danger",
  off: "bg-muted",
};

const REGION_ICONS = { viewport: Monitor, page: ScrollText, element: MousePointerClick } as const;

/**
 * Clases de «Capturar» por aspecto. El CSS del Button de Arc no está en capas y gana a las utilidades: los colores
 * van con `!`. Atenuado al 60 % (no 40): texto/fondo ≥ 5:1 en ambos temas. En curso no se atenúa: superficie de
 * campo con texto `fg` y spinner.
 */
const CAPTURE_LOOK: Record<Exclude<CaptureButtonLook, "hidden">, string> = {
  ready: "",
  blocked: "cursor-not-allowed opacity-60!",
  busy: "cursor-not-allowed border-line! bg-field! text-fg! shadow-none!",
};

/**
 * Barra del navegador de captura (spec 066 · fase 2, F2-T11): flotante arriba y en el centro del lienzo, como
 * `InteractBar`. Textos y motivos salen de `captureBarModel.ts`; el estado, de `state/capture.ts`.
 */
export function CaptureBar() {
  const s = useSyncExternalStore(subscribeCapture, getCapture);
  if (s.bar !== "shown") return null;
  return <Bar />;
}

function Bar() {
  const s = useSyncExternalStore(subscribeCapture, getCapture);
  const connected = useEditor((st) => st.connected);
  const hasDoc = useEditor((st) => !!st.docId);
  // Sin conexión, App pinta una banda de 32 px arriba del canvas: la barra baja como `InteractBar`.
  const offline = useEditor((st) => !st.connected && !!st.doc);
  // Con Interactuar activo, `InteractBar` ocupa la misma franja: la barra de captura baja una fila (48 px) debajo.
  const interact = useEditor((st) => st.tool === "interact");
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const layout = barLayout(width);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Segundos del paso: un tic por segundo solo mientras se captura.
  const [now, setNow] = useState(() => Date.now());
  const running = s.phase === "running";
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

  // La cuenta atrás se anuncia una vez al empezar; el número cambia sin anunciarse. La región nace vacía y el
  // texto llega en el cuadro siguiente: un `status` que ya nace con texto no siempre se lee.
  const [announce, setAnnounce] = useState("");
  const counting = s.phase === "countdown";
  useEffect(() => {
    if (!counting) {
      setAnnounce("");
      return;
    }
    const text = countdownAnnouncement(s.delayMs);
    const frame = requestAnimationFrame(() => setAnnounce(text));
    return () => cancelAnimationFrame(frame);
    // El retardo no cambia mientras dura la cuenta atrás (el estado ignora cambios en curso): se anuncia una vez.
  }, [counting, s.delayMs]);

  // ¿Había una captura en curso? La conexión perdida solo se cuenta como error si cortó una (si no, basta el estado).
  const busy = s.phase !== "idle";
  const hadCapture = useRef(false);
  useEffect(() => {
    if (busy) hadCapture.current = true;
    else if (s.errorCode !== "disconnected") hadCapture.current = false;
  }, [busy, s.errorCode]);

  const status = captureStatus(s, connected);
  const blocker = captureBlocker(s, { connected, hasDoc });
  const error = errorBlock(s, status, busy || hadCapture.current);
  const blocked = s.browser === "open" ? blockedText(s.blocked) : null;
  const look = captureButtonLook(s.phase, status, blocker);

  const capture = () => {
    if (blocker) return;
    takeCapture();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Los menús se portalan, pero sus eventos de React suben hasta aquí: solo cuenta lo que está dentro de la barra.
    if (!(e.target instanceof HTMLElement) || !e.currentTarget.contains(e.target)) return;
    const action = barKeyAction(e.key, { role: e.target.getAttribute("role"), tag: e.target.tagName });
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    if (action === "close") closeCapture();
    else capture();
  };

  return (
    <div ref={wrap} className={`pointer-events-none absolute inset-x-0 flex justify-center px-4 ${offline ? (interact ? "top-23" : "top-11") : interact ? "top-15" : "top-3"}`}>
      <div
        data-jav-ignore=""
        role="group"
        aria-label={CAPTURE_BAR_LABEL}
        onKeyDown={onKeyDown}
        className="pointer-events-auto flex max-w-full min-w-0 animate-fade-in flex-col rounded-[var(--radius-panel)] border border-line bg-panel shadow-[var(--jav-elevation-toolbar)] motion-reduce:animate-none"
      >
        <div className="flex min-w-0 items-center gap-1.5 p-1 pl-2.5">
          {/* Decorativo: por debajo de 400 px cede su sitio al estado. */}
          {layout !== "menu" && <AppWindow size={14} aria-hidden className="shrink-0 text-muted" />}
          {/* El estado nunca desaparece: conserva un mínimo y se trunca (completo en `data-tip`). */}
          <span className="flex min-w-16 flex-1 items-center gap-1.5" data-tip={status.tip}>
            {status.spinner ? (
              <Loader2 size={14} aria-hidden className="shrink-0 animate-spin text-muted" />
            ) : (
              <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[status.tone]}`} />
            )}
            {status.text && <span className={`min-w-0 truncate text-[12px] tabular-nums ${status.tone === "ok" ? "text-fg" : "text-muted"}`}>{status.text}</span>}
            {/* La cuenta atrás no se corta nunca: cede el host. */}
            {status.text && status.counter && <span aria-hidden className="shrink-0 text-[12px] text-muted">·</span>}
            {status.counter && <span data-capture-counter="" className="shrink-0 text-[12px] whitespace-nowrap text-fg tabular-nums">{status.counter}</span>}
          </span>

          {status.reopen && look === "hidden" ? (
            // Navegador cerrado: «Abrir de nuevo» es la acción primaria y «Capturar» no se muestra (§ Estados).
            <Button
              type="button"
              size="md"
              variant="primary"
              className="shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-60!"
              aria-disabled={connected ? undefined : true}
              data-tip={connected ? undefined : status.tip}
              onClick={() => {
                if (connected) reopenBrowser();
              }}
            >
              {REOPEN_LABEL}
            </Button>
          ) : layout === "menu" ? (
            // < 400 px: un solo menú (región, retardo y agrupar) para que el estado conserve su sitio.
            <OptionsMenu region={s.region} delay={s.delayMs} componentize={s.componentize} disabled={busy} />
          ) : (
            <>
              <RegionControl value={s.region} narrow={layout === "icons"} disabled={busy} />
              <DelayMenu value={s.delayMs} narrow={layout === "icons"} disabled={busy} />
              <MoreMenu componentize={s.componentize} disabled={busy} />
            </>
          )}

          {look !== "hidden" && (
            <Button
              type="button"
              size="md"
              variant="primary"
              // Con `aria-disabled` (no `disabled`) sigue enfocable para leer el motivo en `data-tip`.
              className={`shrink-0 ${CAPTURE_LOOK[look]}`}
              aria-disabled={blocker ? true : undefined}
              data-tip={blocker ?? undefined}
              onClick={capture}
            >
              {look === "busy" && <Loader2 size={14} aria-hidden className="shrink-0 animate-spin" />}
              {captureButtonLabel(s.phase)}
            </Button>
          )}
          {showCancel(s.phase) && (
            <Button type="button" size="md" variant="secondary" className="shrink-0" onClick={() => cancelCapture()}>
              {CANCEL_LABEL}
            </Button>
          )}
          <Button
            type="button"
            size="md"
            variant="ghost"
            className="w-[var(--control-height-md)] shrink-0 px-0!"
            aria-label={CLOSE_LABEL}
            data-tip={CLOSE_LABEL}
            aria-keyshortcuts="Escape"
            onClick={() => closeCapture()}
          >
            <X size={14} aria-hidden />
          </Button>
        </div>

        {running && <StepFooter step={s.step} seconds={elapsedSeconds(s.startedAt, now)} />}

        {error && (
          // `mt-1`: separada de los controles; en dos líneas no queda pegada al borde (ni a las etiquetas del lienzo).
          <p role="alert" data-tip={error} className="mx-2.5 mt-1 mb-2.5 flex max-w-[440px] min-w-0 items-start gap-1.5 text-[12px] text-danger">
            <CircleAlert size={12} aria-hidden className="mt-[3px] shrink-0" />
            <span className="line-clamp-2 min-w-0 break-words">{error}</span>
          </p>
        )}
        {blocked && !error && <p className="mx-2.5 mt-1 mb-2.5 max-w-[440px] text-[11px] break-words text-muted">{blocked}</p>}

        <span role="status" aria-live="polite" className="sr-only">
          {announce}
        </span>
      </div>
    </div>
  );
}

function StepFooter({ step, seconds }: { step: Parameters<typeof stepText>[0]; seconds: number }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 border-t border-line px-2.5 py-1.5 text-[11px] text-muted tabular-nums">
      {/* El spinner es estado: se mantiene con movimiento reducido. */}
      <Loader2 size={12} aria-hidden className="shrink-0 animate-spin" />
      <span className="min-w-0 truncate">{stepText(step, seconds)}</span>
    </div>
  );
}

function RegionControl({ value, narrow, disabled }: { value: CaptureRegionKind; narrow: boolean; disabled: boolean }) {
  const options = REGION_OPTIONS.map((o) => {
    const Icon = REGION_ICONS[o.value];
    return narrow ? { value: o.value, label: <Icon size={14} aria-hidden />, title: o.label } : { value: o.value, label: o.label };
  });
  // Inerte durante la captura: sigue en el orden de tabulación (el motivo se lee en `data-tip`), atenuado, y ni el
  // clic ni las flechas cambian nada. `aria-disabled` va en un `group` (rol que lo admite y lo hereda a los radios).
  return (
    <div
      role="group"
      className={`shrink-0 ${disabled ? "cursor-not-allowed opacity-40" : ""}`}
      aria-disabled={disabled ? true : undefined}
      data-tip={disabled ? BUSY_REASON : undefined}
      onKeyDownCapture={(e) => {
        // El Segmented mueve el foco con flechas, Inicio y Fin aunque no cambie el valor: deshabilitado, no se mueve.
        if (disabled && SEGMENT_KEYS.has(e.key)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <Segmented<CaptureRegionKind>
        label={REGION_LABEL}
        value={value}
        options={options}
        onChange={(region) => {
          if (!disabled) setCaptureField({ region });
        }}
      />
    </div>
  );
}

const SEGMENT_KEYS: ReadonlySet<string> = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** Opción de un menú de radio: activa con check; bloqueada (en curso) `aria-disabled` con el motivo, sin efecto. */
function RadioItem({ label, on, disabled, onPick }: { label: string; on: boolean; disabled: boolean; onPick: () => void }) {
  const blocked = disabled && !on;
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      aria-disabled={blocked ? true : undefined}
      data-tip={blocked ? BUSY_REASON : undefined}
      onClick={() => {
        if (!blocked) onPick();
      }}
      className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
        on ? "bg-panel-hi text-fg" : blocked ? "cursor-not-allowed text-muted" : "text-fg hover:bg-field"
      }`}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {on && <Check size={12} aria-hidden className="shrink-0 text-accent-soft" />}
    </button>
  );
}

/**
 * «Agrupar repeticiones en componentes» (F3-T7): `menuitemcheckbox` de dos líneas con check. En curso queda
 * `aria-disabled` con el motivo (vale para la próxima captura; la actual ya salió con su valor).
 */
function ComponentizeItem({ on, disabled, onToggle }: { on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      aria-disabled={disabled ? true : undefined}
      aria-description={COMPONENTIZE_HINT}
      data-tip={disabled ? BUSY_REASON : undefined}
      onClick={() => {
        if (!disabled) onToggle();
      }}
      className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
        disabled ? "cursor-not-allowed opacity-50" : "hover:bg-field"
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] text-fg">{COMPONENTIZE_LABEL}</span>
        <span aria-hidden className="block text-[11px] leading-snug text-muted">{COMPONENTIZE_HINT}</span>
      </span>
      {/* Hueco fijo: el texto no salta al marcar o desmarcar. */}
      <span aria-hidden className="mt-0.5 flex size-3 shrink-0 items-center justify-center">
        {on && <Check size={12} className="text-accent-soft" />}
      </span>
    </button>
  );
}

const toggleComponentize = (on: boolean) => setCaptureField({ componentize: !on });

/** «Más opciones» (`MoreHorizontal`): ajustes de la conversión; lo elegido va en el tooltip del disparador. */
function MoreMenu({ componentize, disabled }: { componentize: boolean; disabled: boolean }) {
  const tip = moreTip(componentize);
  return (
    <Popover
      align="right"
      label={MORE_LABEL}
      className="w-[264px]"
      trigger={() => (
        <button
          type="button"
          aria-label={MORE_LABEL}
          data-tip={disabled ? `${tip}. ${BUSY_REASON}` : tip}
          className="flex size-[var(--control-height-md)] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] text-fg transition-colors duration-150 hover:bg-panel-hi aria-expanded:bg-panel-hi motion-reduce:transition-none"
        >
          <MoreHorizontal size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <ComponentizeItem
          on={componentize}
          disabled={disabled}
          onToggle={() => {
            close();
            toggleComponentize(componentize);
          }}
        />
      )}
    </Popover>
  );
}

/** Por debajo de 400 px: región, retardo y agrupar en un solo menú, con lo elegido en el tooltip del disparador. */
function OptionsMenu({ region, delay, componentize, disabled }: { region: CaptureRegionKind; delay: CaptureDelay; componentize: boolean; disabled: boolean }) {
  const tip = optionsTip(region, delay);
  return (
    <Popover
      align="right"
      label={OPTIONS_LABEL}
      className="w-[264px]"
      trigger={() => (
        <button
          type="button"
          aria-label={OPTIONS_LABEL}
          data-tip={disabled ? `${tip}. ${BUSY_REASON}` : tip}
          className="flex size-[var(--control-height-md)] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] text-fg transition-colors duration-150 hover:bg-panel-hi aria-expanded:bg-panel-hi motion-reduce:transition-none"
        >
          <SlidersHorizontal size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <>
          <div role="group" aria-label={REGION_LABEL}>
            <p aria-hidden className="px-2 pt-1 pb-0.5 text-[11px] text-muted">{REGION_LABEL}</p>
            {REGION_OPTIONS.map((o) => (
              <RadioItem key={o.value} label={o.label} on={o.value === region} disabled={disabled} onPick={() => {
                close();
                if (o.value !== region) setCaptureField({ region: o.value });
              }} />
            ))}
          </div>
          <div role="separator" className="my-1 h-px bg-line" />
          <div role="group" aria-label={DELAY_LABEL}>
            <p aria-hidden className="px-2 pt-1 pb-0.5 text-[11px] text-muted">{DELAY_LABEL}</p>
            {DELAY_OPTIONS.map((o) => (
              <RadioItem key={o.value} label={o.label} on={o.value === delay} disabled={disabled} onPick={() => {
                close();
                if (o.value !== delay) setCaptureField({ delayMs: o.value });
              }} />
            ))}
          </div>
          <div role="separator" className="my-1 h-px bg-line" />
          <ComponentizeItem
            on={componentize}
            disabled={disabled}
            onToggle={() => {
              close();
              toggleComponentize(componentize);
            }}
          />
        </>
      )}
    </Popover>
  );
}

function DelayMenu({ value, narrow, disabled }: { value: CaptureDelay; narrow: boolean; disabled: boolean }) {
  const name = delayTriggerName(value);
  return (
    <Popover
      align="right"
      label={DELAY_LABEL}
      className="min-w-[160px]"
      trigger={() => (
        <button
          type="button"
          aria-label={name}
          data-tip={name}
          aria-disabled={disabled ? true : undefined}
          className={`flex h-[var(--control-height-md)] shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-control)] px-2 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-expanded:bg-panel-hi motion-reduce:transition-none ${narrow ? "" : "pr-1.5"}`}
        >
          {narrow ? <Timer size={14} aria-hidden /> : <span className="whitespace-nowrap">{delayLabel(value)}</span>}
          {!narrow && <ChevronDown size={12} aria-hidden className="text-muted" />}
        </button>
      )}
    >
      {(close) =>
        DELAY_OPTIONS.map((o) => (
          <RadioItem key={o.value} label={o.label} on={o.value === value} disabled={disabled} onPick={() => {
            close();
            if (o.value !== value) setCaptureField({ delayMs: o.value });
          }} />
        ))
      }
    </Popover>
  );
}
