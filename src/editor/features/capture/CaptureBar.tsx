import { CaptureFullPage } from "./CaptureFullPage.tsx";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { AppWindow, CircleAlert, Loader2, Maximize2, Minimize2, MousePointerClick, X } from "lucide-react";
import { Button } from "../../ui/arc/button/button.tsx";
import {
  cancelCapture,
  cancelCapturePick,
  closeCapture,
  confirmCaptureReviewed,
  availableCaptureReview,
  captureSourceBlocked,
  escapeCapture,
  getCapture,
  openCaptureFolder,
  leaveCaptureInspection,
  selectCaptureSegment,
  setCaptureField,
  pickCaptureElement,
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
  embeddedBlocker,
  embeddedOptionsTip,
  elementTip,
  importLabel,
  MAXIMIZE_LABEL,
  OUTPUT_LABEL,
  OUTPUT_OPTIONS,
  readinessVisible,
  RESTORE_LABEL,
  errorBlock,
  loadErrorText,
  optionsTip,
  PICK_LABEL,
  pickTip,
  REGION_OPTIONS,
  regionOptions,
  readinessText,
  regionLabel,
  REOPEN_LABEL,
  showCancel,
  stepText,
  type CaptureButtonLook,
  type CaptureStatusTone,
} from "./captureBarModel.ts";
import { DelayMenu, MoreMenu, OptionsMenu, RegionControl } from "./CaptureMenus.tsx";
import { Segmented } from "../../ui/fields.tsx";
import { ADDRESS_PROBLEM_ID, CaptureNav } from "./CaptureNav.tsx";
import { CaptureBreadcrumb } from "./CaptureBreadcrumb.tsx";
import { isCaptureMaximized, subscribeCaptureLayout, toggleCaptureMaximized } from "./captureLayout.ts";
import { useCapturePresentation } from "./useCapturePresentation.ts";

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
  // Con la vista integrada, o mientras el escritorio la prepara, los controles viven en el panel lateral
  // (`CaptureDockedBar`): la flotante solo se pinta con Chrome externo confirmado, navegador cerrado o error.
  return useCapturePresentation() === "floating" ? <Bar docked={false} /> : null;
}

/**
 * Controles del navegador dentro del panel lateral de la vista integrada: dirección y navegación arriba; «Elegir
 * elemento», la ruta de jerarquía, opciones y «Capturar» debajo. Mismo estado y mismo teclado que la barra flotante.
 */
export function CaptureDockedBar() {
  return <Bar docked />;
}

function Bar({ docked }: { docked: boolean }) {
  const s = useSyncExternalStore(subscribeCapture, getCapture);
  const connected = useEditor((st) => st.connected);
  const docId = useEditor((st) => st.docId);
  const pageId = useEditor((st) => st.pageId);
  const hasDoc = useEditor((st) => !!st.docId);
  // Sin conexión, App pinta una banda de 32 px arriba del canvas: la barra baja como `InteractBar`.
  const offline = useEditor((st) => !st.connected && !!st.doc);
  // Con Interactuar activo, `InteractBar` ocupa la misma franja: la barra de captura baja una fila (48 px) debajo.
  const interact = useEditor((st) => st.tool === "interact");
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const layout = barLayout(width);
  const embedded = s.embedded && s.browser === "open";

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
  const proposal = s.pageProposal;
  useEffect(() => {
    if (!running && !proposal) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running, proposal]);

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

  // La conexión perdida solo se cuenta como error si cortó una captura (`interrupted`, en el estado: sobrevive al
  // cambio del panel lateral a la barra flotante); si no, basta el estado.
  const busy = s.phase !== "idle";

  const status = captureStatus(s, connected);
  const blocker = captureBlocker(s, { connected, hasDoc }) ?? embeddedBlocker(s);
  const pageState = s.region === "page" ? s : { ...s, region: "page" as const };
  const pageBlocker = captureBlocker(pageState, { connected, hasDoc }) ?? embeddedBlocker(pageState);
  const error = errorBlock(s, status, busy || s.interrupted);
  const blocked = s.browser === "open" ? blockedText(s.blocked) : null;
  const loadFailed = embedded && !s.readiness ? loadErrorText(s.loadError) : null;
  const look = captureButtonLook(s.phase, status, blocker);

  // La propuesta de página parcial sustituye al botón «Capturar»; al cerrarse con el foco dentro, vuelve a un control vivo.
  const [restoreFocus, setRestoreFocus] = useState(0);
  useEffect(() => {
    if (!restoreFocus) return;
    // Un cuadro después: decidir, cancelar o importar cambian el estado en varios pasos seguidos.
    const frame = requestAnimationFrame(() => {
      const root = wrap.current;
      const target = root?.querySelector<HTMLElement>("[data-capture-cancel]") ?? root?.querySelector<HTMLElement>("[data-capture-primary]");
      if (!document.activeElement || document.activeElement === document.body) target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [restoreFocus]);

  const capture = () => {
    if (blocker || proposal) return;
    takeCapture();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Los menús se portalan, pero sus eventos de React suben hasta aquí: solo cuenta lo que está dentro de la barra.
    if (!(e.target instanceof HTMLElement) || !e.currentTarget.contains(e.target)) return;
    const action = barKeyAction(e.key, { role: e.target.getAttribute("role"), tag: e.target.tagName, address: e.target.hasAttribute("data-capture-address"), checkbox: e.target instanceof HTMLInputElement && e.target.type === "checkbox", proposal: !!e.target.closest("[data-capture-proposal]") });
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    // Dirección conserva la elección al cerrar sugerencias o descartar lo escrito.
    if (action === "close") {
      if ((s.picking || s.picked) && e.target.closest("[data-capture-path]")) {
        e.currentTarget.querySelector<HTMLButtonElement>("[data-capture-inspect]")?.focus();
      }
      escapeCapture(e.target.hasAttribute("data-capture-address"));
    }
    else if (action === "navigate") submitCaptureAddress();
    else capture();
  };

  const retry = s.retry && !busy && s.retry.region === s.region && s.retry.generation === s.readiness?.generation &&
    (s.region !== "element" || s.retry.key === (s.activeKey ?? undefined)) && s.retry.target.docId === docId && s.retry.target.pageId === pageId;
  const review = useEditor(editor => availableCaptureReview(s, editor));
  const missing = review === "missingDocument" || review === "missingPage";
  const captureButton = !proposal && look !== "hidden" && (
    <Button
      type="button"
      size="md"
      variant="primary"
      // Con `aria-disabled` (no `disabled`) sigue enfocable para leer el motivo en `data-tip`.
      className={`shrink-0 ${CAPTURE_LOOK[look]}`}
      aria-disabled={blocker ? true : undefined}
      data-tip={blocker ?? undefined}
      data-capture-primary=""
      onClick={capture}
    >
      {look === "busy" && <Loader2 size={14} aria-hidden className="shrink-0 animate-spin" />}
      {retry ? `Reintentar · ${regionLabel(s.region)}` : !busy && embedded ? importLabel(s.region, s.output) : s.region === "page" && !busy ? "Importar página entera" : captureButtonLabel(s.phase)}
    </Button>
  );
  const actions = (
    <>
      {captureButton}
      {showCancel(s.phase) && (
        <Button type="button" size="md" variant="secondary" className="shrink-0" disabled={s.canceling} data-capture-cancel="" onClick={() => cancelCapture()}>
          {s.canceling ? "Cancelando…" : CANCEL_LABEL}
        </Button>
      )}
    </>
  );
  const closeButton = (
      <Button
        type="button"
        size="md"
        variant="ghost"
        className="w-[var(--control-height-md)] shrink-0 px-0! @max-[300px]:w-7!"
        aria-label={CLOSE_LABEL}
        data-tip={CLOSE_LABEL}
        aria-keyshortcuts="Escape"
        // La X cierra la barra entera (cancela la elección y la captura); Esc sube un nivel.
        onClick={() => closeCapture()}
      >
        <X size={14} aria-hidden />
      </Button>
  );
  const tail = (
    <>
      {actions}
      {closeButton}
    </>
  );

  return (
    <div
      ref={wrap}
      className={
        docked
          ? "shrink-0 border-b border-line"
          : `pointer-events-none absolute inset-x-0 flex justify-center px-4 ${offline ? (interact ? "top-23" : "top-11") : interact ? "top-15" : "top-3"}`
      }
    >
      <div
        data-jav-ignore=""
        role="group"
        aria-label={CAPTURE_BAR_LABEL}
        data-capture-embedded={embedded ? "docked" : undefined}
        onKeyDown={onKeyDown}
        className={
          docked
            ? "flex min-w-0 flex-col bg-panel"
            : "pointer-events-auto flex max-w-full min-w-0 animate-fade-in flex-col rounded-[var(--radius-panel)] border border-line bg-panel shadow-[var(--jav-elevation-toolbar)] motion-reduce:animate-none"
        }
      >
        {embedded ? (
          <EmbeddedRows s={s} counter={status.counter} busy={busy} actions={actions} close={closeButton} />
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

        {s.browser === "open" && s.readiness && (s.url || s.readiness.phase !== "empty") && (
          <p role="status" className={embedded && (!readinessVisible(s.readiness) || s.readiness.phase === "loading" || s.readiness.phase === "failed" || (s.readiness.phase === "stopped" && !s.readiness.usable)) ? "sr-only" : "px-2.5 py-1 text-[12px] text-muted"}>{readinessText(s.readiness)}</p>
        )}
        {s.browser === "open" && !s.uncertain && <CaptureFullPage state={s} now={now} blocker={pageBlocker} embedded={embedded} onFocusLost={() => setRestoreFocus(n => n + 1)} />}
        {s.uncertain && <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 text-[12px] text-fg">
          <span role="status">{missing ? (review === "missingPage" ? "La página de destino ya no está en el documento." : "El documento de destino ya no aparece en la lista sincronizada.") + " El resultado sigue sin confirmar." : s.recovery === "checking" ? "Comprobando si se insertó la captura…" :
            "Resultado sin confirmar. Revisa las capas en la página de destino antes de volver a importar."}</span>
          {(missing || s.recovery === "review") && <Button type="button" size="sm" variant="secondary" disabled={!review} onClick={() => { if (review) void confirmCaptureReviewed(review); }}>{missing ? "Descartar resultado sin confirmar" : "Ya revisé las capas"}</Button>}
        </div>}
        {running && s.preparation && s.preparation.steps > 0 && <p className="px-2.5 py-1 text-xs text-muted">{s.preparation.steps} pasos · {s.preparation.end} de {s.preparation.extent} px CSS</p>}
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
 * Controles de la vista integrada en el panel lateral: arriba la dirección (con Atrás, Adelante, Recargar e
 * historial) y cerrar; debajo «Elegir elemento», la ruta de jerarquía del elegido, las opciones y «Capturar».
 */
function EmbeddedRows({ s, counter, busy, actions, close }: { s: CaptureState; counter: string | null; busy: boolean; actions: ReactNode; close: ReactNode }) {
  const focusBody = useRef(false);
  const inspectButton = useRef<HTMLButtonElement>(null);
  const maximized = useSyncExternalStore(subscribeCaptureLayout, isCaptureMaximized);
  const [folderPending, setFolderPending] = useState(false);
  const openFolder = () => {
    if (folderPending || busy) return;
    setFolderPending(true);
    void openCaptureFolder().finally(() => setFolderPending(false));
  };
  const sourceBlocked = captureSourceBlocked(s);
  const pickBlocked = !s.picking && (busy || s.parenting || s.devtools || sourceBlocked);
  const sizeLabel = maximized ? RESTORE_LABEL : MAXIMIZE_LABEL;
  return (
    <>
      <div className="flex min-w-0 items-center gap-1 p-1.5">
        <CaptureNav s={s} counter={counter} grow />
        <button type="button" aria-label={sizeLabel} data-tip={sizeLabel} aria-pressed={maximized} onClick={toggleCaptureMaximized} className={`${ICON_BUTTON} aria-pressed:bg-transparent aria-pressed:text-fg @max-[300px]:size-7 @max-[300px]:min-w-7`}>
          {maximized ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
        </button>
        {close}
      </div>
      {/* Sin página (portada de «Webs recientes») no hay nada que elegir ni capturar: solo la dirección. */}
      {s.url !== null && (
      <>
      <CaptureBreadcrumb s={s} focusBody={focusBody} inspectButton={inspectButton} />
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-line px-1.5 py-1.5">
        <button
          type="button"
          ref={inspectButton}
          data-capture-inspect=""
          aria-label={s.picked && s.activeKey ? "Elegir otro elemento" : PICK_LABEL}
          aria-pressed={s.picking}
          aria-description={s.picked ? "Elegir otro elemento" : "Pulsa Enter para empezar en body con el teclado."}
          aria-disabled={pickBlocked ? true : undefined}
          data-tip={sourceBlocked && !s.picking ? captureBlocker(s, { connected: true, hasDoc: true }) ?? undefined : s.devtools && !s.picking ? `${PICK_LABEL}. ${embeddedBlocker(s)}` : pickTip(s)}
          onKeyDown={event => {
            if (event.key !== "Enter" || s.picking || pickBlocked || s.picked) return;
            event.preventDefault();
            event.stopPropagation();
            focusBody.current = selectCaptureSegment(undefined, 1, true);
          }}
          onClick={() => {
            if (s.picking) cancelCapturePick();
            else if (!pickBlocked) pickCaptureElement();
          }}
          className={`${ICON_BUTTON} px-2`}
        >
          <MousePointerClick size={14} aria-hidden />
          <span className="text-[12px] whitespace-nowrap @max-[420px]:hidden">{s.picking ? "Eligiendo…" : s.picked ? "Elegir otro" : "Elegir"}</span>
        </button>
        {(s.picking || s.picked) && <button type="button" disabled={busy || s.parenting} className="h-[var(--control-height-md)] shrink-0 rounded-[var(--radius-control)] px-2 text-[12px] text-muted hover:bg-panel-hi hover:text-fg" onClick={() => { inspectButton.current?.focus(); leaveCaptureInspection(); }}>Navegar</button>}
        <span className="min-w-0 flex-1" />
        {s.retry?.region === "element" && !s.picked && <span className="text-[12px] text-muted">Vuelve a elegir el elemento para reintentar.</span>}
        <RegionControl value={s.region} options={regionOptions(s)} narrow disabled={busy} elementTip={elementTip(s.picked)} />
        <div className={`w-[148px] shrink-0 ${busy ? "pointer-events-none opacity-60" : ""}`} data-tip={OUTPUT_OPTIONS.find(o => o.value === s.output)?.tip}>
          <Segmented
            label={OUTPUT_LABEL}
            value={s.output}
            options={OUTPUT_OPTIONS.map(o => ({ value: o.value, label: o.label, title: o.tip }))}
            onChange={output => { if (!busy) setCaptureField({ output }); }}
          />
        </div>
        <OptionsMenu
          region={s.region}
          regions={regionOptions(s)}
          delay={s.delayMs}
          componentize={s.componentize}
          disabled={busy}
          tip={embeddedOptionsTip(s.region, s.delayMs, s.device)}
          device={s.device}
          folder={{ label: s.folderLabel, onOpen: openFolder }}
          prepare={s.output === "layers" ? { on: s.prepareOffscreen } : undefined}
          inlineRegion
        />
        {actions}
      </div>
      </>
      )}
    </>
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
