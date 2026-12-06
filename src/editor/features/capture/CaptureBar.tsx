import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { AppWindow, ArrowUpToLine, CircleAlert, FolderOpen, Loader2, MousePointerClick, X } from "lucide-react";
import { Button } from "../../ui/arc/button/button.tsx";
import {
  cancelCapture,
  cancelCapturePick,
  closeCapture,
  escapeCapture,
  getCapture,
  openCaptureFolder,
  pickCaptureElement,
  pickCaptureParent,
  reopenBrowser,
  submitCaptureAddress,
  subscribeCapture,
  takeCapture,
  type CaptureState,
} from "../../state/capture.ts";
import { useEditor } from "../../state/store.ts";
import {
  barKeyAction,
  barLayout,
  blockedText,
  CANCEL_LABEL,
  CAPTURE_BAR_LABEL,
  captureBlocker,
  captureButtonLabel,
  captureButtonLook,
  captureStatus,
  CLOSE_LABEL,
  countdownAnnouncement,
  elapsedSeconds,
  elementTip,
  embeddedBarLayout,
  embeddedBlocker,
  embeddedControls,
  embeddedOptionsTip,
  errorBlock,
  folderTip,
  loadErrorText,
  OPEN_FOLDER_LABEL,
  PARENT_LABEL,
  PARENT_TIP,
  parentBlocker,
  optionsTip,
  PICK_LABEL,
  pickTip,
  REGION_OPTIONS,
  regionOptions,
  REOPEN_LABEL,
  showCancel,
  stepText,
  type CaptureButtonLook,
  type CaptureStatusTone,
} from "./captureBarModel.ts";
import { DelayMenu, DeviceMenu, MoreMenu, OptionsMenu, RegionControl } from "./CaptureMenus.tsx";
import { ADDRESS_PROBLEM_ID, CaptureNav } from "./CaptureNav.tsx";

/** Punto de estado: acompaña al texto, nunca lo sustituye. */
const DOT: Record<CaptureStatusTone, string> = {
  ok: "bg-ok",
  idle: "bg-muted",
  busy: "bg-accent",
  warn: "bg-danger",
  off: "bg-muted",
};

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

/** Botón de solo icono de la barra (34 px) con estado pulsado y motivo de bloqueo. */
const ICON_BUTTON =
  "flex h-[var(--control-height-md)] min-w-[var(--control-height-md)] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-control)] text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-pressed:bg-accent/15 aria-pressed:text-accent-soft motion-reduce:transition-none";

/**
 * Barra del navegador de captura (spec 066 · fase 2, F2-T11): flotante arriba y en el centro del lienzo, como
 * `InteractBar`. Con la vista integrada del escritorio (fase 4, F4-T7) gana navegación, «Elegir elemento»,
 * «Abrir carpeta…» y «Dispositivo». Textos y motivos salen de `captureBarModel.ts`; el estado, de `state/capture.ts`.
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
  const embedded = s.embedded && s.browser === "open";
  const embedLayout = embeddedBarLayout(width);
  const stacked = embedded && embedLayout === "stacked";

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
  const blocker = captureBlocker(s, { connected, hasDoc }) ?? embeddedBlocker(s);
  const error = errorBlock(s, status, busy || hadCapture.current);
  const blocked = s.browser === "open" ? blockedText(s.blocked) : null;
  const loadFailed = embedded ? loadErrorText(s.loadError) : null;
  const look = captureButtonLook(s.phase, status, blocker);

  const capture = () => {
    if (blocker) return;
    takeCapture();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Los menús se portalan, pero sus eventos de React suben hasta aquí: solo cuenta lo que está dentro de la barra.
    if (!(e.target instanceof HTMLElement) || !e.currentTarget.contains(e.target)) return;
    const action = barKeyAction(e.key, { role: e.target.getAttribute("role"), tag: e.target.tagName, address: e.target.hasAttribute("data-capture-address") });
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    // Esc sube un nivel: cancela «Elegir elemento», descarta el borrador de «Dirección» y solo después cierra.
    if (action === "close") escapeCapture();
    else if (action === "navigate") submitCaptureAddress();
    else capture();
  };

  const captureButton = look !== "hidden" && (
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
  );
  const tail = (
    <>
      {captureButton}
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
        // La X cierra la barra entera (cancela la elección y la captura); Esc sube un nivel.
        onClick={() => closeCapture()}
      >
        <X size={14} aria-hidden />
      </Button>
    </>
  );

  return (
    <div ref={wrap} className={`pointer-events-none absolute inset-x-0 flex justify-center px-4 ${offline ? (interact ? "top-23" : "top-11") : interact ? "top-15" : "top-3"}`}>
      <div
        data-jav-ignore=""
        role="group"
        aria-label={CAPTURE_BAR_LABEL}
        data-capture-embedded={embedded ? embedLayout : undefined}
        onKeyDown={onKeyDown}
        className={`pointer-events-auto flex max-w-full min-w-0 animate-fade-in flex-col rounded-[var(--radius-panel)] border border-line bg-panel shadow-[var(--jav-elevation-toolbar)] motion-reduce:animate-none ${stacked ? "w-full" : ""}`}
      >
        {embedded ? (
          <EmbeddedRows s={s} layout={embedLayout} counter={status.counter} busy={busy} tail={tail} />
        ) : (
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
              <OptionsMenu region={s.region} regions={REGION_OPTIONS} delay={s.delayMs} componentize={s.componentize} disabled={busy} tip={optionsTip(s.region, s.delayMs)} />
            ) : (
              <>
                <RegionControl value={s.region} options={REGION_OPTIONS} narrow={layout === "icons"} disabled={busy} />
                <DelayMenu value={s.delayMs} narrow={layout === "icons"} disabled={busy} />
                <MoreMenu componentize={s.componentize} disabled={busy} />
              </>
            )}
            {tail}
          </div>
        )}

        {running && <StepFooter step={s.step} seconds={elapsedSeconds(s.startedAt, now)} />}

        {embedded && s.addressProblem && !error && <ErrorLine id={ADDRESS_PROBLEM_ID} text={s.addressProblem} />}
        {error && <ErrorLine text={error} />}
        {blocked && !error && <Note text={blocked} />}
        {loadFailed && !error && !blocked && <ErrorLine text={loadFailed} />}
        {!embedded && s.notice && !error && !blocked && <Note text={s.notice} />}

        <span role="status" aria-live="polite" className="sr-only">
          {announce}
        </span>
      </div>
    </div>
  );
}

/**
 * Fila(s) de la barra con la vista integrada: navegación + «Elegir elemento» + opciones + «Capturar». Por debajo de
 * 500 px de lienzo, en dos filas (§ `embeddedBarLayout`).
 */
function EmbeddedRows({ s, layout, counter, busy, tail }: { s: CaptureState; layout: ReturnType<typeof embeddedBarLayout>; counter: string | null; busy: boolean; tail: ReactNode }) {
  const [folderPending, setFolderPending] = useState(false);
  const openFolder = () => {
    if (folderPending || busy) return;
    setFolderPending(true);
    void openCaptureFolder().finally(() => setFolderPending(false));
  };
  const regions = regionOptions(s);
  const show = embeddedControls(layout);
  const icons = show.icons;
  const nav = <CaptureNav s={s} counter={counter} grow={layout === "stacked"} />;
  const pickBlocked = !s.picking && (busy || s.devtools);
  const pick = (
    <button
      type="button"
      aria-label={PICK_LABEL}
      aria-pressed={s.picking}
      aria-disabled={pickBlocked ? true : undefined}
      data-tip={s.devtools && !s.picking ? `${PICK_LABEL}. ${embeddedBlocker(s)}` : pickTip(s)}
      onClick={() => {
        if (s.picking) cancelCapturePick();
        else if (!pickBlocked) pickCaptureElement();
      }}
      className={`${ICON_BUTTON} px-0`}
    >
      <MousePointerClick size={14} aria-hidden />
    </button>
  );
  // «Elemento padre»: solo con algo elegido (y sin elegir otro); sube un nivel cada vez.
  const parentReason = parentBlocker(s);
  const parent = s.picked !== null && !s.picking && (
    <button
      type="button"
      aria-label={PARENT_LABEL}
      aria-disabled={parentReason ? true : undefined}
      aria-busy={s.parenting || undefined}
      data-tip={parentReason ? `${PARENT_LABEL}. ${parentReason}` : `${PARENT_LABEL}. ${PARENT_TIP}`}
      onClick={() => {
        if (!parentReason) pickCaptureParent();
      }}
      className={`${ICON_BUTTON} px-0`}
    >
      {s.parenting ? <Loader2 size={14} aria-hidden className="animate-spin" /> : <ArrowUpToLine size={14} aria-hidden />}
    </button>
  );
  const options =
    show.row.includes("region") ? (
      <>
        <button
          type="button"
          aria-label={folderTip(s.folderLabel)}
          data-tip={busy ? `${OPEN_FOLDER_LABEL} ${s.folderLabel ?? ""}`.trim() : folderTip(s.folderLabel)}
          aria-disabled={busy || folderPending ? true : undefined}
          aria-busy={folderPending || undefined}
          onClick={openFolder}
          className={`${ICON_BUTTON} ${show.folderName && s.folderLabel ? "max-w-[140px] px-2" : "px-0"}`}
        >
          <FolderOpen size={14} aria-hidden className="shrink-0" />
          {show.folderName && s.folderLabel && <span className="min-w-0 truncate text-[12px] font-medium">{s.folderLabel}</span>}
        </button>
        <RegionControl value={s.region} options={regions} narrow={icons} disabled={busy} elementTip={elementTip(s.picked)} />
        <DelayMenu value={s.delayMs} narrow={icons} disabled={busy} />
        <DeviceMenu value={s.device} narrow={icons} disabled={busy} />
        <MoreMenu componentize={s.componentize} disabled={busy} />
      </>
    ) : (
      <OptionsMenu
        region={s.region}
        regions={regions}
        delay={s.delayMs}
        componentize={s.componentize}
        disabled={busy}
        tip={embeddedOptionsTip(s.region, s.delayMs, s.device)}
        device={s.device}
        folder={{ label: s.folderLabel, onOpen: openFolder }}
      />
    );

  if (show.rows === 2) {
    return (
      <>
        <div className="flex min-w-0 items-center gap-1 p-1">{nav}</div>
        <div className="flex min-w-0 items-center gap-1.5 border-t border-line p-1">
          {pick}
          {parent}
          {options}
          <span className="flex-1" />
          {tail}
        </div>
      </>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1.5 p-1">
      {nav}
      {pick}
      {parent}
      {options}
      {tail}
    </div>
  );
}

function ErrorLine({ text, id }: { text: string; id?: string }) {
  // `mt-1`: separada de los controles; en dos líneas no queda pegada al borde (ni a las etiquetas del lienzo).
  return (
    <p id={id} role="alert" data-tip={text} className="mx-2.5 mt-1 mb-2.5 flex max-w-[440px] min-w-0 items-start gap-1.5 text-[12px] text-danger">
      <CircleAlert size={12} aria-hidden className="mt-[3px] shrink-0" />
      <span className="line-clamp-2 min-w-0 break-words">{text}</span>
    </p>
  );
}

const Note = ({ text }: { text: string }) => <p className="mx-2.5 mt-1 mb-2.5 max-w-[440px] text-[11px] break-words text-muted">{text}</p>;

function StepFooter({ step, seconds }: { step: Parameters<typeof stepText>[0]; seconds: number }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 border-t border-line px-2.5 py-1.5 text-[11px] text-muted tabular-nums">
      {/* El spinner es estado: se mantiene con movimiento reducido. */}
      <Loader2 size={12} aria-hidden className="shrink-0 animate-spin" />
      <span className="min-w-0 truncate">{stepText(step, seconds)}</span>
    </div>
  );
}
