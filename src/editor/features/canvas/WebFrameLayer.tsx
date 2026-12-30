import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Camera, Check, MoreHorizontal, ExternalLink, Globe, Layers, Loader2, Maximize, Monitor, MousePointerClick, RotateCw, Scaling, ScanSearch, Smartphone, Tablet, TriangleAlert, WifiOff, X } from "lucide-react";
import { webFrameOf, type WebFrame } from "../../../core/model/webFrame.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { WEB_DEVICES, type WebDevice } from "../../../core/web/devices.ts";
import { pageRoots } from "../../lib/doc.ts";
import { sendOps } from "../../services/net.ts";
import {
  closeCaptureFor,
  getCapture,
  navigateCapture,
  navigateCaptureTo,
  openCaptureOnCanvas,
  ownsCaptureCanvas,
  publishCaptureViewRect,
  setCaptureDevice,
  setCaptureZoom,
  submitCaptureText,
  subscribeCapture,
  type CaptureState,
} from "../../state/capture.ts";
import { presentFrame } from "../../state/presentation.ts";
import { useEditor } from "../../state/store.ts";
import { pushToast } from "../../state/toasts.ts";
import {
  confirmedFrameUrl,
  confirmWebLiveNavigation,
  exitWebLive,
  markWebLiveUnavailable,
  reproduceWebFrame,
  webLayersBusy,
  resetWebFrameSize,
  setWebFrameDevice,
  setWebFrameUrl,
  setWebPresenting,
  snapshotWebFrame,
  startWebLive,
  stopWebLive,
  syncWebFrameUrl,
  useWebFrame,
  webFrameResized,
  webLivePageReady,
  openWebFrameTab,
  webFrameTabProblem,
  WEB_FRAME_OFFLINE,
  WEB_FRAME_TOAST_GROUP,
  type WebLive,
} from "../../state/webFrame.ts";
import { HIDDEN_VIEW_RECT, isNativeShell, VIEW_OVERLAY_SELECTOR } from "../capture/captureBarModel.ts";
import { HistoryMenu } from "../capture/CaptureHistory.tsx";
import { CapturePageProposal } from "../capture/CaptureFullPage.tsx";
import { Popover } from "../../ui/Popover.tsx";
import { RULER_SIZE } from "./rulerModel.ts";
import { MAX_ZOOM, MIN_ZOOM } from "../../lib/camera.ts";
import { canShowLive, enterWebFrameCamera, fitWebFrameCamera, frameOnScreen, isTransformed, liveViewRect, visualBox, type Box } from "./webFrameModel.ts";

const native = isNativeShell(typeof navigator === "undefined" ? undefined : navigator.userAgent);
const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const boxOf = (node: JavNode, web: WebFrame): Box => ({
  x: num(node.x, 0), y: num(node.y, 0), w: num(node.width, WEB_DEVICES[web.device].width), h: num(node.height, WEB_DEVICES[web.device].height),
});
const toBox = (r: DOMRect): Box => ({ x: r.left, y: r.top, w: r.width, h: r.height });

const DEVICE_ICONS: Record<WebDevice, typeof Monitor> = { desktop: Monitor, tablet: Tablet, mobile: Smartphone };
/** Alto de la franja superior de la pantalla completa (título y «Salir»): la vista nativa queda debajo. */
const PRESENT_BAR = 40;
/** Pantalla completa: la franja con «Salir» y el hueco de la web, medidos de verdad (nunca una cuenta fija). */
const PRESENT_BAR_SELECTOR = "[data-web-present-bar]";

/**
 * Frame web elegido o vivo: su barra (dirección, dispositivo, acciones) y, vivo, la web real en su sitio. Se carga
 * aparte (lazy) solo con un frame web en juego. Nada de aquí escribe en el documento salvo lo que la persona pulsa.
 */
export default function WebFrameLayer({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const live = useWebFrame((s) => s.live);
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const connected = useEditor((s) => s.connected);
  const id = live?.rootId ?? (selection.length === 1 ? selection[0]! : null);
  // El frame vivo se busca en SU página (la del turno), no por id en cualquier sitio.
  const saved = useMemo(() => (doc && id ? pageRoots(doc, live?.pageId ?? pageId).find((n) => n.id === id) : undefined), [doc, id, live?.pageId, pageId]);
  // Mientras se arrastra o redimensiona, la posición va en la vista previa del gesto (`patches`), no en el documento:
  // la barra de navegador y la web viva la siguen en el mismo fotograma, como parte del frame.
  const patch = useEditor((s) => (id ? s.patches[id] : undefined));
  const node = useMemo(() => (saved && patch ? ({ ...saved, ...patch } as JavNode) : saved), [saved, patch]);
  const web = webFrameOf(node);
  const liveValid = !!live && !!web && live.docId === docId && live.pageId === pageId;

  // Girado o volteado se decide al abrir cada turno: girar con la web ya viva la cierra guardando lo visible (como
  // Esc) y enderezar desde el aviso abre un turno nuevo con la dirección vigente del frame; nunca se reutiliza un turno.
  const transformed = !!node && isTransformed(node.rotation, node.flipX, node.flipY);
  const gen = liveValid ? live!.generation : null;
  const [entry, setEntry] = useState<{ gen: number; transformed: boolean } | null>(null);
  if (gen !== null && entry?.gen !== gen) setEntry({ gen, transformed });
  const transformedLive = gen !== null && (entry?.gen === gen ? entry.transformed : transformed);
  useEffect(() => {
    if (gen !== null && !transformedLive && transformed) exitWebLive();
    // `presenting` en las dependencias: salir de la pantalla completa es el primer paso de `exitWebLive`.
  }, [gen, transformedLive, transformed, live?.presenting]);

  useEffect(() => {
    if (live && !liveValid) stopWebLive();
  }, [live, liveValid]);
  // Sin conexión, la web viva (que depende del servidor) se cierra.
  useEffect(() => {
    if (live && !connected) stopWebLive();
  }, [live, connected]);

  if (!node || !web) return null;
  return (
    <>
      {liveValid && (transformedLive
        ? <TransformedLive node={node} web={web} transformed={transformed} />
        : native
        ? <NativeLive key={live!.generation} node={node} web={web} live={live!} viewportRef={viewportRef} />
        : <BrowserLive key={live!.generation} node={node} web={web} />)}
      {!live?.presenting && <WebFrameBar node={node} web={web} live={liveValid ? live : null} />}
    </>
  );
}

/** Caja del frame en el sistema del lienzo (px desde su esquina), para pintar encima. */
function useFrameBox(node: JavNode, web: WebFrame): Box {
  const camera = useEditor((s) => s.camera);
  return frameOnScreen(boxOf(node, web), camera, { x: 0, y: 0, w: 0, h: 0 });
}

/** Caja visual en el lienzo: la de un frame girado es la que lo envuelve, para que la barra no flote sobre la caja sin girar. */
function useVisualBox(node: JavNode, web: WebFrame): Box {
  const camera = useEditor((s) => s.camera);
  const r = typeof node.rotation === "number" && Number.isFinite(node.rotation) ? node.rotation : 0;
  return frameOnScreen(visualBox(boxOf(node, web), r), camera, { x: 0, y: 0, w: 0, h: 0 });
}

/** «Presentar»: en escritorio, la web viva a pantalla completa; si no hay vista integrada, la captura del frame. */
function presentWebFrame(node: JavNode, live: WebLive | null): void {
  // Sin vista integrada, o con el frame girado/volteado (la vista nativa es recta), se presenta la captura guardada.
  if (!native || isTransformed(node.rotation, node.flipX, node.flipY)) {
    if (live) stopWebLive();
    return presentFrame(node.id);
  }
  // Sin vista integrada (`unavailable`), `setWebPresenting` presenta la captura guardada del frame.
  if (live) return setWebPresenting(true);
  if (startWebLive(node.id)) setWebPresenting(true);
}

// ── Barra ─────────────────────────────────────────────────────────────────────────────────────────────

/** Alto de la barra de navegador pegada al borde superior del frame. */
const BAR_H = 40;

function WebFrameBar({ node, web, live }: { node: JavNode; web: WebFrame; live: WebLive | null }) {
  const box = useVisualBox(node, web);
  const capture = useSyncExternalStore(subscribeCapture, getCapture);
  const importing = useWebFrame((s) => s.importing === node.id);
  const connected = useEditor((s) => s.connected);
  const exiting = !!live?.exiting;
  const nativeLive = !!live && native && capture.host === "canvas" && capture.embedded && capture.browser === "open";
  const loading = nativeLive && (capture.navigating || capture.loading);
  const shown = nativeLive && capture.url ? capture.url : web.url.replace(/^https?:\/\//, "");
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { setDraft(null); setProblem(null); }, [node.id, web.url]);

  const submit = () => {
    const text = (draft ?? "").trim();
    if (!text) { setDraft(null); return; }
    const err = nativeLive ? (submitCaptureText(text) ? null : "No se pudo abrir esa dirección") : setWebFrameUrl(node.id, text);
    setProblem(err);
    if (!err) setDraft(null);
  };

  // Parte del frame: la barra va siempre pegada a su borde superior (sin pinzarla a los bordes del lienzo), así se
  // mueve con él al arrastrar, hacer zoom o desplazar, y sale de la vista con él.
  const bar = useRef<HTMLDivElement>(null);
  // Ventana de navegador: la barra mide exactamente lo que el frame (también uno móvil o muy alejado). Lo que no cabe
  // pasa al menú «Más» por consultas de contenedor: estrecha, solo dirección, «Interactuar» y «Más».
  const barWidth = Math.max(box.w, BAR_MIN_W);
  const navDisabled = !nativeLive || exiting;
  // Con la web viva, «Capas» espera a que la vista pueda tomar la página (nunca cae a la importación sin sesión).
  const layersBusy = live?.rootId === node.id ? webLayersBusy(node.id) : null;

  return (
    <div
      ref={bar}
      data-jav-ignore=""
      data-web-frame-bar=""
      role="group"
      aria-label="Navegador del frame web"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`absolute top-0 left-0 z-20 rounded-t-[10px] border border-b-0 shadow-[0_-6px_20px_-8px_rgb(0_0_0/0.45)] will-change-transform ${live ? "border-accent/70 bg-panel" : "border-line bg-panel"}`}
      // Colocada con `transform` (no `left`/`top`) y en su propia capa: en Electron con GPU una caja absoluta que solo
      // cambia `left`/`top`/`width` con el zoom del lienzo podía quedarse pintada con la cámara anterior. El contenedor
      // de las consultas va dentro, para que la capa que se mueve no sea también contenedor.
      style={{ width: barWidth, height: BAR_H, transform: `translate3d(${box.x}px, ${box.y - BAR_H}px, 0)` }}
    >
      <div className="@container flex h-full w-full min-w-0 items-center gap-1 px-2">
      <span aria-hidden className="mr-1 hidden shrink-0 items-center gap-1.5 @[560px]:flex">
        <span className="size-2.5 rounded-full bg-[#ff5f57]" /><span className="size-2.5 rounded-full bg-[#febc2e]" /><span className="size-2.5 rounded-full bg-[#28c840]" />
      </span>
      <span data-bar-wide="" className="hidden @[480px]:contents">
        <BarButton label="Atrás" disabled={navDisabled || !capture.canBack} onClick={() => navigateCapture("back")}><ArrowLeft size={14} aria-hidden /></BarButton>
        <BarButton label="Adelante" disabled={navDisabled || !capture.canForward} onClick={() => navigateCapture("forward")}><ArrowRight size={14} aria-hidden /></BarButton>
      </span>
      <span className="hidden @[180px]:contents">
      <BarButton label={nativeLive ? "Recargar" : "Abrir la web"} disabled={exiting || (!nativeLive && !connected)} onClick={() => (nativeLive ? navigateCapture("reload") : startWebLive(node.id))}>
        {loading ? <Loader2 size={14} aria-hidden className="animate-spin motion-reduce:animate-none" /> : <RotateCw size={14} aria-hidden />}
      </BarButton>
      </span>
      <label className="relative hidden h-7 min-w-0 flex-1 @[160px]:flex items-center gap-1.5 rounded-full bg-canvas/70 px-3 ring-1 ring-line/60 focus-within:ring-accent/70">
        <Globe size={13} aria-hidden className="shrink-0 text-muted" />
        <span className="sr-only">{nativeLive ? "Dirección o búsqueda" : "Dirección"}</span>
        <input
          value={draft ?? shown}
          onChange={(e) => { setDraft(e.target.value); setProblem(null); }}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); submit(); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDraft(null); setProblem(null); e.currentTarget.blur(); }
            e.stopPropagation();
          }}
          onBlur={() => { if (draft !== null && !problem) setDraft(null); }}
          disabled={exiting}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `web-problem-${node.id}` : undefined}
          className="w-full min-w-0 bg-transparent text-[12px] text-fg outline-none placeholder:text-muted"
          placeholder={nativeLive ? "Dirección o búsqueda" : "Dirección"}
        />
      </label>
      {/* Historial siempre a mano con la web viva (también en móvil): es un panel propio, no cabe dentro de «Más». */}
      {nativeLive && <HistoryMenu s={capture} />}
      <span data-bar-wide="" className="hidden @[480px]:contents">
      <div role="radiogroup" aria-label="Dispositivo" className="flex shrink-0 items-center">
        {(Object.keys(DEVICE_ICONS) as WebDevice[]).map((d) => {
          const Icon = DEVICE_ICONS[d];
          return (
            <BarButton key={d} label={`${WEB_DEVICES[d].label} · ${WEB_DEVICES[d].width}`} role="radio" checked={web.device === d} disabled={exiting}
              onClick={() => { setWebFrameDevice(node.id, d); if (nativeLive) void setCaptureDevice(d).then(() => setCaptureZoom("frame")); }}>
              <Icon size={14} aria-hidden />
            </BarButton>
          );
        })}
      </div>
      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-line" />
      </span>
      <span aria-hidden className="flex-1 @[160px]:hidden" />
      <TextButton
        label={exiting ? "Guardando la imagen…" : live ? "Volver a editar (Esc)" : "Interactuar con la web (doble clic)"}
        text={exiting ? "Guardando…" : live ? "Editar" : "Interactuar"}
        primary={!live}
        pressed={!!live}
        disabled={exiting || (!live && !connected)}
        onClick={() => (live ? exitWebLive() : startWebLive(node.id))}
      >
        {exiting ? <Loader2 size={14} aria-hidden className="animate-spin motion-reduce:animate-none" /> : <MousePointerClick size={14} aria-hidden />}
      </TextButton>
      <span data-bar-wide="" className="hidden @[480px]:contents">
      <TextButton label="Convertir en capas editables (se crea un frame nuevo a la derecha)" text={importing ? "Convirtiendo…" : "Capas"} disabled={importing || !connected || !!layersBusy} onClick={() => reproduceWebFrame(node.id)}>
        {importing ? <Loader2 size={14} aria-hidden className="animate-spin motion-reduce:animate-none" /> : <Layers size={14} aria-hidden />}
      </TextButton>
      {nativeLive && live && (
        <BarButton label="Captura (guarda lo visible como imagen del frame)" disabled={exiting || capture.phase !== "idle" || !webLivePageReady(live, capture)} onClick={() => void snapshotWebFrame(live)}>
          <Camera size={14} aria-hidden />
        </BarButton>
      )}
      {webFrameResized(node) && (
        <BarButton label={`Tamaño real (${sizeLabel(web)})`} disabled={exiting} onClick={() => resetWebFrameToDevice(node.id, nativeLive)}><Scaling size={14} aria-hidden /></BarButton>
      )}
      <BarButton label="Ajustar a la vista" onClick={() => fitFrame(node, web)}><ScanSearch size={14} aria-hidden /></BarButton>
      <BarButton label="Pantalla completa" disabled={exiting} onClick={() => presentWebFrame(node, live)}><Maximize size={14} aria-hidden /></BarButton>
      </span>
      <span className="contents @[480px]:hidden">
        <BarMoreMenu node={node} web={web} live={live} nativeLive={nativeLive} navDisabled={navDisabled} exiting={exiting} importing={importing} connected={connected} capture={capture} layersBusy={!!layersBusy} />
      </span>
      {importing && capture.pageProposal && <WebFrameProposal proposal={capture.pageProposal} />}
      {problem && (
        <p id={`web-problem-${node.id}`} role="alert" data-jav-chrome="" className="absolute top-full left-0 mt-1 max-w-[360px] rounded-md border border-line bg-panel px-2 py-1 text-[11px] text-fg shadow-lg">
          {problem}
        </p>
      )}
      </div>
    </div>
  );
}

/**
 * Propuesta de página parcial de «Capas» con la web viva: en el lienzo no hay barra de captura que la enseñe. Es un
 * diálogo (oculta la web viva mientras se decide) con los paneles, «Importar contenido disponible» y «Cancelar».
 */
function WebFrameProposal({ proposal }: { proposal: NonNullable<CaptureState["pageProposal"]> }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [proposal.id]);
  return (
    <div role="dialog" aria-label="Página disponible en parte" data-jav-chrome="" className="absolute top-full left-0 mt-1 w-[min(420px,90vw)] rounded-md border border-line bg-panel text-fg shadow-lg">
      <CapturePageProposal proposal={proposal} now={now} />
    </div>
  );
}

const sizeLabel = (web: WebFrame) => `${WEB_DEVICES[web.device].width} × ${WEB_DEVICES[web.device].height}`;

/** Vuelve el frame al tamaño de su dispositivo; con la web viva, la vista se reajusta al ancho nuevo. */
function resetWebFrameToDevice(id: string, nativeLive: boolean): void {
  resetWebFrameSize(id);
  if (nativeLive) void setCaptureZoom("frame");
}

/** Ancho mínimo de la barra: con el frame muy alejado siguen cabiendo «Interactuar», Historial (vivo) y «Más». */
const BAR_MIN_W = 112;
const MENU_ITEM = "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:text-muted/50 aria-disabled:hover:bg-transparent motion-reduce:transition-none";

/** Barra estrecha (frame móvil o alejado): lo que no cabe, en un menú. Al abrirse oculta la web viva (`role="menu"`). */
function BarMoreMenu({ node, web, live, nativeLive, navDisabled, exiting, importing, connected, capture, layersBusy }: {
  node: JavNode; web: WebFrame; live: WebLive | null; nativeLive: boolean; navDisabled: boolean; exiting: boolean; importing: boolean; connected: boolean; capture: CaptureState; layersBusy: boolean;
}) {
  const item = (label: string, icon: ReactNode, disabled: boolean, run: () => void, close: () => void) => (
    <button type="button" role="menuitem" aria-disabled={disabled || undefined} className={MENU_ITEM} onClick={() => { if (disabled) return; close(); run(); }}>
      {icon}{label}
    </button>
  );
  return (
    <Popover
      align="right"
      label="Más acciones del navegador"
      className="min-w-[220px] p-1"
      trigger={(open) => (
        <button type="button" aria-label="Más acciones del navegador" data-tip="Más" className={`grid size-7 shrink-0 place-items-center rounded-md transition-colors duration-150 motion-reduce:transition-none ${open ? "bg-panel-hi text-fg" : "text-muted hover:bg-panel-hi hover:text-fg"}`}>
          <MoreHorizontal size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <>
          {item("Atrás", <ArrowLeft size={14} aria-hidden />, navDisabled || !capture.canBack, () => navigateCapture("back"), close)}
          {item("Adelante", <ArrowRight size={14} aria-hidden />, navDisabled || !capture.canForward, () => navigateCapture("forward"), close)}
          {item(nativeLive ? "Recargar" : "Abrir la web", <RotateCw size={14} aria-hidden />, exiting || (!nativeLive && !connected), () => (nativeLive ? navigateCapture("reload") : startWebLive(node.id)), close)}
          <div role="separator" className="my-1 h-px bg-line" />
          {(Object.keys(DEVICE_ICONS) as WebDevice[]).map((d) => {
            const Icon = DEVICE_ICONS[d];
            return (
              <button key={d} type="button" role="menuitemradio" aria-checked={web.device === d} aria-disabled={exiting || undefined} className={MENU_ITEM}
                onClick={() => { if (exiting) return; close(); setWebFrameDevice(node.id, d); if (nativeLive) void setCaptureDevice(d).then(() => setCaptureZoom("frame")); }}>
                <Icon size={14} aria-hidden />{WEB_DEVICES[d].label} · {WEB_DEVICES[d].width}
                {web.device === d && <Check size={13} aria-hidden className="ml-auto text-accent" />}
              </button>
            );
          })}
          <div role="separator" className="my-1 h-px bg-line" />
          {item(importing ? "Convirtiendo…" : "Convertir en capas", <Layers size={14} aria-hidden />, importing || !connected || layersBusy, () => reproduceWebFrame(node.id), close)}
          {nativeLive && live && item("Captura", <Camera size={14} aria-hidden />, exiting || capture.phase !== "idle" || !webLivePageReady(live, capture), () => void snapshotWebFrame(live), close)}
          {webFrameResized(node) && item(`Tamaño real (${sizeLabel(web)})`, <Scaling size={14} aria-hidden />, exiting, () => resetWebFrameToDevice(node.id, nativeLive), close)}
          {item("Ajustar a la vista", <ScanSearch size={14} aria-hidden />, false, () => fitFrame(node, web), close)}
          {item("Pantalla completa", <Maximize size={14} aria-hidden />, exiting, () => presentWebFrame(node, live), close)}
        </>
      )}
    </Popover>
  );
}

function BarButton({ label, onClick, disabled, pressed, role, checked, children }: { label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; role?: "radio"; checked?: boolean; children: ReactNode }) {
  const on = pressed ?? checked;
  return (
    <button
      type="button"
      role={role}
      aria-label={label}
      data-tip={label}
      aria-pressed={role ? undefined : pressed}
      aria-checked={role ? checked : undefined}
      aria-disabled={disabled || undefined}
      onClick={() => { if (!disabled) onClick(); }}
      className={`grid size-7 shrink-0 place-items-center rounded-md transition-colors duration-150 motion-reduce:transition-none ${disabled ? "text-muted/50" : on ? "bg-panel-hi text-fg" : "text-muted hover:bg-panel-hi hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

/** Botón con icono y texto (el texto solo si la barra tiene sitio). */
function TextButton({ label, text, onClick, disabled, primary, pressed, children }: { label: string; text: string; onClick: () => void; disabled?: boolean; primary?: boolean; pressed?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      onClick={() => { if (!disabled) onClick(); }}
      className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[12px] font-medium transition-colors duration-150 @[780px]:px-2.5 motion-reduce:transition-none ${
        disabled ? "text-muted/50" : primary ? "bg-accent text-white hover:bg-accent-hi" : "text-fg hover:bg-panel-hi"
      }`}
    >
      {children}
      <span className="hidden @[780px]:inline">{text}</span>
    </button>
  );
}

// ── Estados sobre el frame ───────────────────────────────────────────────────────────────────────────────

function FrameMessage({ box, icon, title, detail, children, busy }: { box: Box; icon: ReactNode; title: string; detail?: string; children?: ReactNode; busy?: boolean }) {
  return (
    <div
      data-jav-ignore=""
      data-web-frame-state=""
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute z-10 flex flex-col items-center justify-center gap-2 overflow-hidden bg-canvas px-6 text-center outline outline-2 outline-accent"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      {icon}
      <p role={busy ? "status" : "alert"} className="max-w-[360px] text-[13px] font-medium text-fg">{title}</p>
      {detail && <p className="max-w-[360px] text-[12px] text-muted">{detail}</p>}
      {children && <div className="mt-1 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

function ActionButton({ onClick, children, disabled, tip }: { onClick: () => void; children: ReactNode; disabled?: boolean; tip?: string }) {
  return (
    <button
      type="button"
      aria-disabled={disabled || undefined}
      data-tip={tip}
      onClick={() => { if (!disabled) onClick(); }}
      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:opacity-50 motion-reduce:transition-none"
    >
      {children}
    </button>
  );
}

/**
 * «Abrir en una pestaña»: la dirección se vuelve a comprobar con el puerto de este Jav y las clases de dirección
 * (`webFrameTabProblem`) al pintar y al pulsar; un documento ajeno no abre así la propia app ni la red local.
 */
function OpenTabButton({ url }: { url: string }) {
  const problem = webFrameTabProblem(url);
  return (
    <ActionButton disabled={!!problem} tip={problem ?? undefined} onClick={() => void openWebFrameTab(url)}>
      <ExternalLink size={13} aria-hidden />Abrir en una pestaña
    </ActionButton>
  );
}

/** Menús, diálogos y listas abiertos (no cuentan la pantalla completa propia ni las listas fijas de los paneles). */
const OPEN_OVERLAY = "[role='menu'], [role='listbox']:not([data-jav-inline-list]), [role='dialog']:not([data-web-present]), [role='alertdialog']";

/** Esc (fuera de un campo) o un clic en el lienzo fuera del frame y su barra vuelven a editar. */
function useLiveExit(viewportRef: RefObject<HTMLDivElement | null> | null) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("input, textarea, [contenteditable='true'], [role='dialog'], [role='menu']")) return;
      // Esc cierra primero lo que esté abierto (menú, diálogo, lista): este oyente va en captura y llegaría antes.
      if (document.querySelector(OPEN_OVERLAY)) return;
      e.preventDefault();
      e.stopPropagation();
      exitWebLive();
    };
    const vp = viewportRef?.current ?? document.querySelector<HTMLElement>("[data-jav-viewport]");
    const onDown = (e: PointerEvent) => {
      // Solo el clic principal: el derecho abre el menú contextual sin salir de la web viva.
      if (e.button !== 0) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("[data-web-frame-bar], [data-web-frame-state]")) return;
      exitWebLive();
    };
    window.addEventListener("keydown", onKey, true);
    vp?.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      vp?.removeEventListener("pointerdown", onDown, true);
    };
  }, [viewportRef]);
}

/** Al volver vivo: el mismo zoom si el frame cabe y se puede usar, con el mínimo desplazamiento (nunca «pantalla completa»). */
function enterFrame(node: JavNode, web: WebFrame, rulers: boolean) {
  const vp = document.querySelector<HTMLElement>("[data-jav-viewport]");
  if (!vp) return;
  const s = useEditor.getState();
  const next = enterWebFrameCamera(boxOf(node, web), s.camera, { w: vp.clientWidth, h: vp.clientHeight }, { top: rulers ? RULER_SIZE : 0, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM });
  const c = s.camera;
  if (Math.abs(next.x - c.x) > 0.5 || Math.abs(next.y - c.y) > 0.5 || Math.abs(next.zoom - c.zoom) > 1e-4) s.setCamera(next);
}

/** «Ajustar a la vista»: el frame (su caja visual, con la barra encima) tan grande como quepa y centrado en el lienzo. */
function fitFrame(node: JavNode, web: WebFrame) {
  const vp = document.querySelector<HTMLElement>("[data-jav-viewport]");
  if (!vp) return;
  const s = useEditor.getState();
  const r = typeof node.rotation === "number" && Number.isFinite(node.rotation) ? node.rotation : 0;
  s.setCamera(fitWebFrameCamera(visualBox(boxOf(node, web), r), { w: vp.clientWidth, h: vp.clientHeight }, { top: s.showRulers ? RULER_SIZE : 0, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM }));
}

// ── Frame girado o volteado ─────────────────────────────────────────────────────────────────────────

/** La web viva es un rectángulo recto: con el frame girado o volteado no se abre, se dice y se ofrece enderezarlo. */
function TransformedLive({ node, web, transformed }: { node: JavNode; web: WebFrame; transformed: boolean }) {
  const box = useFrameBox(node, web);
  useLiveExit(null);
  // Ya recto (Enderezar, el inspector o deshacer): turno nuevo, que navega a la dirección vigente del frame.
  useEffect(() => {
    if (transformed) return;
    stopWebLive();
    startWebLive(node.id);
  }, [transformed, node.id]);
  const straighten = () => sendOps([{ op: "update", id: node.id, props: { rotation: 0, flipX: false, flipY: false } }], "Enderezar frame web");
  return (
    <FrameMessage box={box} icon={<Globe size={18} aria-hidden className="text-muted" />} title="La web viva necesita el frame recto" detail="Un frame girado o volteado no puede mostrar la web real.">
      <ActionButton onClick={straighten}>Enderezar</ActionButton>
      <ActionButton onClick={stopWebLive}>Volver a editar</ActionButton>
    </FrameMessage>
  );
}

// ── Navegador (sin vista nativa) ─────────────────────────────────────────────────────────────────────────

/**
 * En un navegador normal el editor no incrusta webs: su CSP no admite marcos de otros orígenes y la mayoría de los
 * sitios lo prohíben igualmente. Se dice tal cual y se ofrecen las salidas que sí funcionan.
 */
function BrowserLive({ node, web }: { node: JavNode; web: WebFrame }) {
  const box = useFrameBox(node, web);
  useLiveExit(null);
  return (
    <FrameMessage
      box={box}
      icon={<Globe size={18} aria-hidden className="text-muted" />}
      title="Este navegador no puede mostrar la web dentro del lienzo"
      detail="La web viva funciona en la app de escritorio."
    >
      <OpenTabButton url={web.url} />
      <ActionButton onClick={() => reproduceWebFrame(node.id)}><Layers size={13} aria-hidden />Reproducir en el lienzo</ActionButton>
      <ActionButton onClick={stopWebLive}>Volver a editar</ActionButton>
    </FrameMessage>
  );
}

// ── Escritorio: la vista integrada encima del frame ──────────────────────────────────────────────────────

type Hidden = "outside" | "covered" | "small" | "invisible" | null;
type LiveMessage = { kind: "loading" | "blocked" | "error" | "closed" | "unavailable"; title: string; detail?: string };

/** Sin vista integrada (Chrome externo, escritorio sin puente): el servidor ya lo dijo, no se espera más. */
export const WEB_FRAME_UNAVAILABLE = "Esta ventana no puede mostrar la web dentro del lienzo";

function liveMessage(s: CaptureState, unavailable: boolean, ready: boolean): LiveMessage | null {
  if (unavailable) return { kind: "unavailable", title: WEB_FRAME_UNAVAILABLE, detail: "Falta la vista integrada de la app de escritorio. Puedes reproducirla como capas editables." };
  if (s.browser === "opening" || (s.browser === "open" && !s.embedded)) return { kind: "loading", title: "Abriendo la web…" };
  if (s.browser === "closed" || s.browser === "crashed") {
    return s.error ? { kind: "error", title: s.error } : { kind: "closed", title: s.browser === "crashed" ? "La vista web se cerró de forma inesperada" : "La vista web está cerrada" };
  }
  const r = s.readiness;
  if (r?.reason === "policy" || r?.reason === "jav" || s.blocked) return { kind: "blocked", title: "Jav bloqueó esta dirección", detail: "Por seguridad no se abren direcciones locales de Jav ni redes reservadas." };
  // La primera navegación falló sin llegar a la vista (sin acuse): el error en vez de «Cargando» para siempre.
  if (!ready && s.error && !s.navigating && s.browser === "open") return { kind: "error", title: s.error };
  if (s.loadError && ready) return { kind: "error", title: s.loadError === "offline" ? "Sin conexión a internet" : "No se pudo cargar la página" };
  // Hasta que la vista informa una página de la navegación de esta apertura, lo que se ve es de otro turno.
  if (!ready || s.navigating || s.loading || r?.phase === "loading" || !s.url) return { kind: "loading", title: "Cargando la página…" };
  if (r?.phase === "failed") return { kind: "error", title: "No se pudo cargar la página" };
  return null;
}

/** ¿Dijo el servidor que esta apertura no tiene vista integrada? */
const noEmbed = (s: CaptureState) => s.errorCode === "noEmbed" || !!s.notice || (s.sourceKnown && s.browser === "open" && !s.embedded);

function NativeLive({ node, web, live, viewportRef }: { node: JavNode; web: WebFrame; live: WebLive; viewportRef: RefObject<HTMLDivElement | null> }) {
  const capture = useSyncExternalStore(subscribeCapture, getCapture);
  const box = useFrameBox(node, web);
  const rulers = useEditor((s) => s.showRulers);
  const [hidden, setHidden] = useState<Hidden>(null);
  const unavailable = !!live.unavailable;
  const ready = webLivePageReady(live, capture);
  /** Turno de la vista integrada que abrió este frame (`openCaptureOnCanvas`). */
  const token = useRef(0);
  const started = useRef<"none" | "navigated" | "ready">("none");
  /** Última dirección confirmada por una navegación de ESTE turno (nunca la del lateral ni la etiqueta). */
  const confirmed = useRef<string | null>(null);
  const zoomPending = useRef(false);
  const devicePending = useRef(false);
  const escape = useRef<{ armed: boolean; value: number }>({ armed: false, value: 0 });
  const owner = useRef(live);
  const last = useRef(live);
  last.current = live;
  useLiveExit(viewportRef);

  // Entrar: encuadrar y abrir la vista integrada en modo lienzo (sin lateral). Salir: ocultarla, guardar en el frame
  // dueño la dirección confirmada y cerrar la vista, solo si siguen siendo de este turno.
  useEffect(() => {
    // Entrar a la web no debe cambiar el zoom ni parecer pantalla completa: solo se desplaza lo justo para que quepa.
    if (!live.presenting) enterFrame(node, web, rulers);
    const t = openCaptureOnCanvas();
    token.current = t;
    if (!t) {
      pushToast({ message: WEB_FRAME_OFFLINE, tone: "info", actions: [], duration: 4000, group: WEB_FRAME_TOAST_GROUP });
      stopWebLive();
      return;
    }
    return () => {
      if (!ownsCaptureCanvas(t)) return;
      publishCaptureViewRect(HIDDEN_VIEW_RECT);
      // Con otra navegación ya acusada y sin su estado, lo confirmado es de la página anterior: no se guarda.
      const latest = useWebFrame.getState().live;
      const turn = latest?.generation === owner.current.generation ? latest : last.current;
      if (webLivePageReady(turn, getCapture())) syncWebFrameUrl(owner.current, confirmed.current);
      closeCaptureFor(t);
    };
    // Solo al montar: el turno (`key`) remonta si cambia de frame o vuelve a entrar.
  }, []);

  // Al abrirse: la dirección del frame; al cargar, su dispositivo y la escala que sigue al zoom del lienzo.
  useEffect(() => {
    if (unavailable) return;
    const own = ownsCaptureCanvas(token.current);
    if (!own) return;
    if (noEmbed(capture)) {
      // Escritorio sin puente: el servidor ya se negó a abrir nada (`embedded`); con un aviso de Chrome externo de un
      // servidor anterior se cierra lo abierto. Nunca una ventana aparte.
      markWebLiveUnavailable(live.generation);
      closeCaptureFor(token.current);
      if (live.presenting) { stopWebLive(); presentFrame(node.id); }
      return;
    }
    if (capture.browser !== "open" || !capture.embedded) return;
    if (started.current === "none") {
      if (navigateCaptureTo(live.url)) started.current = "navigated";
      return;
    }
    // El acuse (con su orden) liga la apertura a su primera navegación: un estado anterior o agrupado no cuenta.
    if (started.current === "navigated" && !capture.navigating && capture.navAck !== null) {
      confirmWebLiveNavigation(live.generation, capture.navAck);
      started.current = "ready";
    }
    if (started.current !== "ready" || capture.navigating || !ready) return;
    const url = confirmedFrameUrl(live, capture);
    if (url) confirmed.current = url;
    if (!capture.preview || capture.phase !== "idle") return;
    // Primero la escala que sigue al lienzo; con ella el ancho informado es el lógico del dispositivo. Si no es el del
    // frame (la sesión estaba ocupada o venía del panel), se vuelve a pedir el dispositivo hasta que coincida.
    if (capture.preview.mode !== "frame") {
      if (!zoomPending.current) {
        zoomPending.current = true;
        void setCaptureZoom("frame").finally(() => { zoomPending.current = false; });
      }
      return;
    }
    if (capture.preview.width !== WEB_DEVICES[web.device].width && !devicePending.current) {
      devicePending.current = true;
      void setCaptureDevice(web.device, true).finally(() => { devicePending.current = false; });
    }
  }, [capture, node.id, web.url, web.device, live, ready, unavailable]);

  // Esc en la página (la vista tiene el teclado): el escritorio sube el contador y devuelve el foco al editor.
  useEffect(() => {
    if (!(capture.embedded && capture.browser === "open")) { escape.current.armed = false; return; }
    if (!escape.current.armed) { escape.current = { armed: true, value: capture.canvasEscape }; return; }
    if (capture.canvasEscape === escape.current.value) return;
    escape.current.value = capture.canvasEscape;
    exitWebLive();
  }, [capture.canvasEscape, capture.embedded, capture.browser]);

  // Pantalla completa del sistema mientras se presenta (la ventana del editor; el permiso es solo de su origen).
  useEffect(() => {
    if (!live.presenting) return;
    document.documentElement.requestFullscreen?.().catch(() => {});
    return () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); };
  }, [live.presenting]);

  const message = liveMessage(capture, unavailable, ready);
  const presentArea = useRef<HTMLDivElement | null>(null);

  // Rectángulo de la vista: cada fotograma mientras está viva (el publicador descarta los repetidos). El bucle no se
  // reinicia con cada estado de la captura ni con cada delta del documento (eso ocultaba y volvía a enseñar la vista
  // nativa, con parpadeos y clics perdidos): lee el frame por referencia.
  const frameRef = useRef({ node, web });
  frameRef.current = { node, web };
  const blocked = !!message;
  useEffect(() => {
    let frame = 0;
    // Lo que puede tapar la vista (menús, diálogos, chrome, pines de comentario) se vuelve a buscar solo cuando cambia
    // el DOM o cada 250 ms: recorrer el documento 60 veces por segundo hacía lento el paneo. Sus cajas sí se miden en
    // cada fotograma, porque algunos (pines) se mueven con la cámara sin cambiar el DOM observado.
    let coverEls: HTMLElement[] = [];
    let dirty = true;
    let measuredAt = 0;
    const observer = new MutationObserver(() => { dirty = true; });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role", "class", "hidden", "aria-modal", "open", "data-state"] });
    const markDirty = () => { dirty = true; };
    window.addEventListener("resize", markDirty);
    const measure = (now: number) => {
      const vp = viewportRef.current;
      if (!vp || blocked || !ownsCaptureCanvas(token.current)) { publishCaptureViewRect(HIDDEN_VIEW_RECT); return; }
      const presenting = !!last.current.presenting;
      if (dirty || now - measuredAt > 250) {
        // Solo menús, diálogos, paleta y avisos ocultan la web: el chrome del lienzo (herramientas, zoom) no la apaga.
        coverEls = [...document.querySelectorAll<HTMLElement>(presenting ? `${VIEW_OVERLAY_SELECTOR}, ${PRESENT_BAR_SELECTOR}` : VIEW_OVERLAY_SELECTOR)];
        dirty = false;
        measuredAt = now;
      }
      const covers: Box[] = [];
      for (const el of coverEls) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) covers.push(toBox(r));
      }
      const { node: n, web: w } = frameRef.current;
      let rect: Box;
      let why: Hidden;
      if (presenting) {
        // El hueco real bajo la franja (portal a `body`: ningún contenedor con `transform` lo desplaza) y la franja
        // misma entre lo que tapa: «Salir» nunca queda debajo de la página.
        const area = presentArea.current;
        const screen = area ? toBox(area.getBoundingClientRect()) : HIDDEN_VIEW_RECT;
        ({ rect, hidden: why } = liveViewRect(screen, screen, covers));
      } else if (n.visible === false) {
        // Capa oculta: la web tampoco se ve (la vista nativa no sabe de la visibilidad del documento).
        rect = HIDDEN_VIEW_RECT;
        why = "invisible";
      } else {
        const r = toBox(vp.getBoundingClientRect());
        // Las reglas ocupan el borde superior e izquierdo del lienzo: el frame tiene que caber sin ellas.
        const viewport = rulers ? { x: r.x + RULER_SIZE, y: r.y + RULER_SIZE, w: Math.max(0, r.w - RULER_SIZE), h: Math.max(0, r.h - RULER_SIZE) } : r;
        const onScreen = frameOnScreen(boxOf(n, w), useEditor.getState().camera, r);
        ({ rect, hidden: why } = liveViewRect(onScreen, viewport, covers));
      }
      setHidden((h) => (h === why ? h : why));
      publishCaptureViewRect(rect);
    };
    // Con la vista nativa encima, Electron puede frenar los fotogramas del editor: la cámara y un temporizador
    // también vuelven a medir, o la vista se quedaría con el tamaño de antes tras un zoom.
    const tick = (now: number) => { frame = requestAnimationFrame(tick); measure(now); };
    const offCamera = useEditor.subscribe((st, prev) => { if (st.camera !== prev.camera) measure(performance.now()); });
    const timer = setInterval(() => measure(performance.now()), 100);
    tick(performance.now());
    return () => {
      cancelAnimationFrame(frame);
      offCamera();
      clearInterval(timer);
      observer.disconnect();
      window.removeEventListener("resize", markDirty);
      publishCaptureViewRect(HIDDEN_VIEW_RECT);
    };
  }, [blocked, viewportRef, live.presenting, rulers]);

  if (live.presenting) {
    // Pantalla completa: franja con el sitio y «Salir»; la vista nativa ocupa el resto de la ventana.
    return createPortal(
      <div data-jav-ignore="" data-web-present="" role="group" aria-label="Web a pantalla completa" className="fixed inset-0 z-[60] flex flex-col bg-black">
        <div data-web-present-bar="" className="flex h-10 shrink-0 items-center justify-between gap-3 px-3 text-[12px] text-white/80" style={{ height: PRESENT_BAR }}>
          <span className="flex min-w-0 items-center gap-1.5 truncate"><Globe size={13} aria-hidden />{capture.url ?? web.url.replace(/^https?:\/\//, "")}</span>
          <button type="button" onClick={() => setWebPresenting(false)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-white/80 transition-colors duration-150 hover:bg-white/10 hover:text-white motion-reduce:transition-none">
            <X size={13} aria-hidden />Salir (Esc)
          </button>
        </div>
        <div ref={presentArea} data-web-present-area="" className="grid min-h-0 flex-1 place-items-center text-center">
          {message && <p role={message.kind === "loading" ? "status" : "alert"} className="text-[13px] text-white/80">{message.title}</p>}
        </div>
      </div>,
      document.body,
    );
  }

  // Debajo de la vista nativa: solo se ve cuando está oculta (cargando, bloqueada, fuera del lienzo…).
  if (message) {
    const icon = message.kind === "loading" ? <Loader2 size={18} aria-hidden className="animate-spin text-muted motion-reduce:animate-none" />
      : message.kind === "blocked" ? <TriangleAlert size={18} aria-hidden className="text-danger" />
      : message.kind === "unavailable" ? <Globe size={18} aria-hidden className="text-muted" />
      : capture.loadError === "offline" ? <WifiOff size={18} aria-hidden className="text-muted" />
      : <TriangleAlert size={18} aria-hidden className="text-danger" />;
    const reopen = message.kind === "closed" || (message.kind === "error" && capture.browser !== "open");
    return (
      <FrameMessage box={box} icon={icon} title={message.title} detail={message.detail} busy={message.kind === "loading"}>
        {message.kind === "error" && capture.browser === "open" && <ActionButton onClick={() => navigateCapture("reload")}><RotateCw size={13} aria-hidden />Reintentar</ActionButton>}
        {reopen && <ActionButton onClick={() => { stopWebLive(); startWebLive(node.id); }}>Abrir de nuevo</ActionButton>}
        {message.kind !== "loading" && <ActionButton onClick={() => reproduceWebFrame(node.id)}><Layers size={13} aria-hidden />Reproducir en el lienzo</ActionButton>}
        <ActionButton onClick={stopWebLive}>Volver a editar</ActionButton>
      </FrameMessage>
    );
  }
  if (hidden === "invisible") return null;
  if (hidden === "small" && !canShowLive(boxOf(node, web), MAX_ZOOM)) {
    return (
      <FrameMessage box={box} icon={<Globe size={18} aria-hidden className="text-muted" />} title="Frame demasiado pequeño para la web" detail="Hazlo más grande o ábrela a pantalla completa.">
        <ActionButton onClick={() => setWebPresenting(true)}><Maximize size={13} aria-hidden />Pantalla completa</ActionButton>
        <ActionButton onClick={exitWebLive}>Volver a editar</ActionButton>
      </FrameMessage>
    );
  }
  if (hidden === "outside" || hidden === "small") {
    return (
      <FrameMessage box={box} icon={<Globe size={18} aria-hidden className="text-muted" />} title="La web sigue viva" detail="Encuádrala entera en el lienzo para verla y usarla.">
        <ActionButton onClick={() => enterFrame(node, web, rulers)}>Encuadrar</ActionButton>
        <ActionButton onClick={exitWebLive}>Volver a editar</ActionButton>
      </FrameMessage>
    );
  }
  // Un menú o diálogo encima oculta la vista nativa un momento: el frame enseña su última imagen, sin mensajes.
  // Marco de la vista viva (se ve en el borde: la vista nativa ocupa el interior).
  return <div aria-hidden data-jav-ignore="" className="pointer-events-none absolute outline outline-2 outline-accent" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />;
}
