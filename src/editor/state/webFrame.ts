// Frame web en el lienzo: crear, cambiar dirección y dispositivo, volverlo vivo y sus acciones. El documento solo
// guarda datos inertes (`web: { url, device }`); que la web cargue siempre exige un gesto de la persona aquí. El modo
// vivo es estado efímero de esta ventana: nunca va al documento, al WebSocket como dato del documento ni a disco.
import { hasPendingDrawing } from "./pendingDrawing.ts";
import { create } from "zustand";
import { collectIds, locate, type Located } from "../../core/model/tree.ts";
import { newId } from "../../core/model/id.ts";
import { WEB_FRAME_PLACEHOLDER_FILL, webFrameAddress, webFrameName, webFrameOf, webFrameSize, webFrameUrl, type WebFrame } from "../../core/model/webFrame.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { addressIntent } from "../../core/web/captureSearch.ts";
import { isWebDevice, type WebDevice } from "../../core/web/devices.ts";
import { WebUrlError, browserTabProblem, normalizeUrlInput, parseWebUrl } from "../../core/web/urlPolicy.ts";
import { importWeb, sendConfirmedOps, sendOps, WebImportCanceled } from "../services/net.ts";
import { captureSourceBlocked, getCapture, subscribeCapture, takeCapture, type CaptureState } from "./capture.ts";
import { presentFrame } from "./presentation.ts";
import { rootBoxes } from "../lib/canvasMount.ts";
import { pageRoots } from "../lib/doc.ts";
import { currentTarget } from "./selectCopies.ts";
import { useEditor } from "./store.ts";
import { viewCenter } from "./viewArea.ts";
import { pushToast } from "./toasts.ts";
import { editorJavPorts, webErrorText } from "./webImport.ts";

export const WEB_FRAME_TOAST_GROUP = "web-frame";
export const WEB_FRAME_SEARCH_LIVE = "Para buscar, interactúa con la web (doble clic) y escribe en la barra";
export const WEB_FRAME_OFFLINE = "Sin conexión con el servidor Jav";
export const WEB_FRAME_REDACTED = "Se guardó solo el sitio: la ruta parecía un enlace privado";

export interface WebLive {
  docId: string;
  pageId: string;
  rootId: string;
  /** Dirección guardada en el documento con la que se abrió este turno: al guardar algo, el frame tiene que conservarla. */
  url: string;
  /** Turno de este modo vivo: lo que llegue de un turno anterior (dirección, captura) no se aplica. */
  generation: number;
  /** Saliendo: se guarda la imagen de lo visible como relleno antes de cerrar la vista. */
  exiting?: boolean;
  /** Pantalla completa interactiva (escritorio con vista integrada). */
  presenting?: boolean;
  /**
   * Orden de la primera navegación de esta apertura ya acusada por el servidor. Hasta entonces (y mientras la página
   * informada sea de una orden anterior, p. ej. la del frame que usó antes la pestaña) no hay dirección confirmada,
   * la vista no se enseña y no se captura.
   */
  navigation?: number;
  /** El servidor dijo que esta ventana no tiene vista integrada: «Pantalla completa» presenta la captura guardada. */
  unavailable?: boolean;
}

interface WebFrameStore {
  live: WebLive | null;
  /** «Nuevo frame web»: el cuadro para escribir la dirección (herramienta Web, paleta). */
  prompt: boolean;
  /** Reproducir en el lienzo en curso (por frame). */
  importing: string | null;
}

export const useWebFrame = create<WebFrameStore>(() => ({ live: null, prompt: false, importing: null }));

export function openWebFramePrompt(): void {
  useWebFrame.setState({ prompt: true });
}

export function closeWebFramePrompt(): void {
  if (useWebFrame.getState().prompt) useWebFrame.setState({ prompt: false });
}

const capitalize = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const javPorts = () => editorJavPorts(typeof location === "undefined" ? undefined : location);

/** Problema local de lo escrito como dirección, o null. Texto que no es una dirección se trata como búsqueda. */
export function webFrameAddressProblem(raw: string): string | null {
  const intent = addressIntent(raw);
  if (intent.kind === "empty") return capitalize(new WebUrlError("empty").message);
  if (intent.kind === "search") return WEB_FRAME_SEARCH_LIVE;
  try {
    parseWebUrl(normalizeUrlInput(intent.url), javPorts());
  } catch (err) {
    if (err instanceof WebUrlError) return capitalize(err.message);
    throw err;
  }
  return webFrameUrl(intent.url) ? null : capitalize(new WebUrlError("invalid").message);
}

/**
 * Dirección que se guarda de lo escrito (origen + ruta). Una ruta privada (invitación, recuperación, token…) se reduce
 * al origen y se dice: el `.jav` se comparte y no puede llevar el secreto de un enlace.
 */
function storedAddress(raw: string): string | null {
  const intent = addressIntent(raw);
  const address = intent.kind === "url" ? webFrameAddress(intent.url) : null;
  if (address?.redacted) pushToast({ message: WEB_FRAME_REDACTED, hint: "Navega hasta esa página con la web viva.", tone: "info", actions: [], duration: 5000, group: WEB_FRAME_TOAST_GROUP });
  return address?.url ?? null;
}

/**
 * «Abrir en una pestaña»: lo mismo que `webFrameAddressProblem` más las clases de dirección (`browserTabProblem`):
 * un literal link-local, reservado, de red privada o 0.0.0.0 nunca se abre, aunque el puerto sea uno normal.
 */
export function webFrameTabProblem(url: string): string | null {
  const local = webFrameAddressProblem(url);
  if (local) return local;
  const problem = browserTabProblem(url, javPorts());
  return problem ? capitalize(new WebUrlError(problem).message) : null;
}

/** Abre la dirección en una pestaña nueva sin referencia ni `opener`, solo si `webFrameTabProblem` no dice nada. */
export function openWebFrameTab(url: string, open: (url: string, target: string, features: string) => unknown = (u, t, f) => window.open(u, t, f)): boolean {
  if (webFrameTabProblem(url)) return false;
  open(url, "_blank", "noopener,noreferrer");
  return true;
}

/** Frame web elegido (exactamente uno) en la página actual. */
export function selectedWebFrame(): { node: JavNode; web: WebFrame } | null {
  const s = useEditor.getState();
  if (!s.doc || s.selection.length !== 1) return null;
  const node = pageRoots(s.doc, s.pageId).find((n) => n.id === s.selection[0]);
  const web = webFrameOf(node);
  return node && web ? { node, web } : null;
}

const WEB_SPOT_GAP = 80;

/**
 * Sitio para un frame nuevo sin tapar lo que hay: centrado en la vista si ese hueco está libre; si no, a la derecha de
 * todo, a la altura de la raíz más cercana al borde. `moved`: quedó fuera de la vista y hay que ir hasta él.
 */
export function freeWebSpot(doc: JavDocument, pageId: string, size: { width: number; height: number }, center: { x: number; y: number }): { x: number; y: number; moved: boolean } {
  const boxes = [...rootBoxes(doc, pageId).values()];
  const x = center.x - size.width / 2, y = center.y - size.height / 2;
  const g = WEB_SPOT_GAP / 2;
  if (!boxes.some((b) => b.x < x + size.width + g && b.x + b.w > x - g && b.y < y + size.height + g && b.y + b.h > y - g)) return { x, y, moved: false };
  const last = boxes.reduce((a, b) => (b.x + b.w > a.x + a.w ? b : a));
  return { x: last.x + last.w + WEB_SPOT_GAP, y: last.y, moved: true };
}

/**
 * Crea un frame web (herramienta Web, paleta, pegar una dirección). Devuelve el problema si lo escrito no vale; el
 * servidor vuelve a validar la dirección y la firma. No carga nada: el frame enseña su hueco hasta que se active.
 */
export function createWebFrame(raw: string, device: WebDevice = "desktop", at?: { x: number; y: number }): string | null {
  const s = useEditor.getState();
  if (!s.doc) return "No hay documento abierto";
  if (!s.connected) return WEB_FRAME_OFFLINE;
  const problem = webFrameAddressProblem(raw);
  if (problem) return problem;
  const url = storedAddress(raw);
  if (!url) return capitalize(new WebUrlError("invalid").message);
  const size = webFrameSize(device);
  const free = at ? null : freeWebSpot(s.doc, s.pageId, size, viewCenter());
  const spot = at ?? free!;
  const id = newId(collectIds(s.doc));
  sendOps([{
    op: "insert",
    node: {
      id,
      type: "frame",
      name: webFrameName(url),
      x: Math.round(spot.x),
      y: Math.round(spot.y),
      width: size.width,
      height: size.height,
      clip: true,
      fill: WEB_FRAME_PLACEHOLDER_FILL,
      web: { url, device },
      children: [],
    },
  } as never], "Frame web");
  s.setTool("select");
  s.setSelection([id]);
  revealWhenPresent(id, !!free?.moved);
  return null;
}

/** Cambia la dirección guardada (una dirección: la búsqueda solo vale con la web viva). */
export function setWebFrameUrl(id: string, raw: string, target?: { docId: string; page: string }, compare = false): string | null {
  const s = useEditor.getState();
  const node = s.doc ? (target ? pageRoots(s.doc, target.page).find((n) => n.id === id) : locate(s.doc, id)?.node) : undefined;
  const web = webFrameOf(node);
  if (!node || !web) return "El frame ya no existe";
  const problem = webFrameAddressProblem(raw);
  if (problem) return problem;
  const url = storedAddress(raw);
  if (!url) return capitalize(new WebUrlError("invalid").message);
  if (url === web.url) return null;
  // El nombre sigue al host solo si era el automático.
  const rename = node.name === undefined || node.name === webFrameName(web.url);
  sendOps([{ op: "update", id, props: { web: { ...web, url }, ...(rename ? { name: webFrameName(url) } : {}) }, ...(compare ? { expectedWeb: JSON.stringify(node.web) } : {}) } as never], "Dirección del frame web", undefined, target);
  return null;
}

/**
 * Al salir: guarda la dirección a la que llegó la persona en el frame dueño del turno. `url` es la confirmada por la
 * navegación en forma canónica (`frameUrl` del estado de captura: origen + ruta), nunca la etiqueta de la barra. Solo
 * si la ventana sigue en el mismo documento y el frame sigue siendo un frame web raíz de esa página: una copia con
 * los mismos ids en otro documento nunca se toca.
 */
export function syncWebFrameUrl(owner: Pick<WebLive, "docId" | "pageId" | "rootId" | "url">, url: string | null): boolean {
  if (!url || webFrameUrl(url) !== url) return false;
  const s = useEditor.getState();
  if (!s.doc || s.docId !== owner.docId || !s.connected) return false;
  const web = webFrameOf(pageRoots(s.doc, owner.pageId).find((n) => n.id === owner.rootId));
  // Si alguien cambió la dirección guardada mientras la web estaba viva, gana su edición (el servidor lo vuelve a comprobar: `expectedWeb`).
  if (!web || web.url !== owner.url || web.url === url) return false;
  return setWebFrameUrl(owner.rootId, url, { docId: owner.docId, page: owner.pageId }, true) === null;
}

/** Dispositivo: cambia el ancho y el alto del frame al del dispositivo (un solo lote, un ⌘Z). */
export function setWebFrameDevice(id: string, device: WebDevice): void {
  if (!isWebDevice(device)) return;
  const s = useEditor.getState();
  const web = webFrameOf(s.doc ? locate(s.doc, id)?.node : undefined);
  if (!web || web.device === device) return;
  sendOps([{ op: "update", id, props: { web: { ...web, device }, ...webFrameSize(device) } } as never], "Dispositivo del frame web");
}

/** ¿El frame tiene otro tamaño que el de su dispositivo? (la persona lo redimensionó y la captura se ve estirada) */
export function webFrameResized(node: Pick<JavNode, "type" | "width" | "height"> & { web?: unknown } | undefined | null): boolean {
  const web = webFrameOf(node);
  if (!web || !node) return false;
  const size = webFrameSize(web.device);
  return node.width !== size.width || node.height !== size.height;
}

/** Tamaño real: devuelve el frame al ancho y alto de su dispositivo (un solo lote, un ⌘Z). */
export function resetWebFrameSize(id: string): void {
  const s = useEditor.getState();
  const node = s.doc ? locate(s.doc, id)?.node : undefined;
  const web = webFrameOf(node);
  if (!web || !webFrameResized(node)) return;
  sendOps([{ op: "update", id, props: webFrameSize(web.device) } as never], "Tamaño real del frame web");
}

export function startWebLive(id: string): boolean {
  const s = useEditor.getState();
  const node = s.doc ? pageRoots(s.doc, s.pageId).find((n) => n.id === id) : undefined;
  const web = webFrameOf(node);
  if (!web) return false;
  if (s.tool !== "select") s.setTool("select");
  if (!(s.selection.length === 1 && s.selection[0] === id)) s.setSelection([id]);
  s.setHover(null);
  useWebFrame.setState({ live: { docId: s.docId, pageId: s.pageId, rootId: id, url: web.url, generation: ++liveGeneration } });
  return true;
}

let liveGeneration = 0;

/** Sale del modo vivo al momento (cambio de documento, sin conexión, frame borrado): sin guardar imagen. */
export function stopWebLive(): void {
  if (useWebFrame.getState().live) useWebFrame.setState({ live: null });
}

/** Fija la primera navegación acusada de la apertura `generation` (una vez; un turno anterior no cuenta). */
export function confirmWebLiveNavigation(generation: number, navigationId: number): void {
  const live = useWebFrame.getState().live;
  if (!live || live.generation !== generation || live.navigation !== undefined || !Number.isSafeInteger(navigationId)) return;
  useWebFrame.setState({ live: { ...live, navigation: navigationId } });
}

/** Esta apertura no tiene vista integrada (lo dijo el servidor): sin web viva; la pantalla completa usa la captura. */
export function markWebLiveUnavailable(generation: number): void {
  const live = useWebFrame.getState().live;
  if (!live || live.generation !== generation || live.unavailable) return;
  useWebFrame.setState({ live: { ...live, unavailable: true } });
}

/**
 * ¿Es la página que informa la vista de esta apertura (su última navegación acusada o una posterior)? Cada navegación
 * nueva desde la barra sube el mínimo con su acuse: entre el acuse y su estado, la página informada es la anterior.
 */
export function webLivePageReady(live: Pick<WebLive, "navigation"> | null | undefined, c: Pick<CaptureState, "navigationId" | "navAck">): boolean {
  return live?.navigation !== undefined && c.navigationId !== null && c.navigationId >= Math.max(live.navigation, c.navAck ?? 0);
}

/** Dirección confirmada que se guardaría al salir: solo de una página cargada de esta apertura, nunca la anterior. */
export function confirmedFrameUrl(live: Pick<WebLive, "navigation"> | null | undefined, c: Pick<CaptureState, "navigationId" | "navAck" | "navigating" | "loading" | "loadError" | "blocked" | "frameUrl">): string | null {
  if (!webLivePageReady(live, c) || c.navigating || c.loading || c.loadError || c.blocked) return null;
  return c.frameUrl;
}

/** Plazo para guardar la imagen al salir: pasado, se sale igual (y se dice). */
export const WEB_FRAME_EXIT_MS = 8000;
export const WEB_FRAME_SNAPSHOT_FAILED = "No se pudo guardar la imagen de la web en el frame";
export const WEB_FRAME_SNAPSHOT_UNCERTAIN = "Todavía no se sabe si la imagen se guardó en el frame";
/** Espera máxima a que la página termine de asentarse tras navegar antes de sacar la imagen. */
export const WEB_FRAME_SETTLE_MS = 5000;
export const WEB_FRAME_SNAPSHOT_UNSETTLED = "La página seguía cargando: el frame conserva la imagen anterior";

/** ¿Enseña la vista integrada la página de esta apertura, sin error ni DevTools? (puede estar aún asentándose) */
function liveViewOf(live: WebLive, c: CaptureState): boolean {
  return c.host === "canvas" && c.embedded && c.browser === "open" && !!c.url && !c.loadError && !c.devtools && webLivePageReady(live, c);
}

/**
 * ¿Puede sacar ahora una imagen de lo visible? Las mismas condiciones de `takeCapture`: tras navegar (un enlace, una
 * ruta de la app) la página pasa un momento por `loading`/`settling` y la toma se rechazaría.
 */
export function webFrameSnapshotReady(live: WebLive, c: CaptureState = getCapture()): boolean {
  return liveViewOf(live, c) && c.phase === "idle" && !c.uncertain && !c.picking && !c.parenting && !captureSourceBlocked(c);
}

/** ¿La vista es de esta apertura pero todavía no se puede capturar (cargando, asentándose u otra toma en curso)? */
export function webFrameSnapshotPending(live: WebLive, c: CaptureState = getCapture()): boolean {
  return liveViewOf(live, c) && !webFrameSnapshotReady(live, c);
}

const canSnapshot = (live: WebLive) => webFrameSnapshotReady(live) || webFrameSnapshotPending(live);

/** Espera (como mucho `ms`) a que la vista se pueda capturar. false si deja de ser de esta apertura o se agota. */
function waitSnapshotReady(live: WebLive, ms: number): Promise<boolean> {
  if (webFrameSnapshotReady(live)) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(ok);
    };
    const check = () => {
      const current = useWebFrame.getState().live;
      if (current?.generation !== live.generation) return finish(false);
      if (webFrameSnapshotReady(live)) return finish(true);
      if (!webFrameSnapshotPending(live)) finish(false);
    };
    const timer = setTimeout(() => finish(false), ms);
    const unsubscribe = subscribeCapture(check);
  });
}

/**
 * «Captura» (barra) y salir del modo vivo: la imagen de lo visible pasa a ser el relleno del frame (un lote, un ⌘Z),
 * así el frame enseña la web sin cargar nada. Resuelve true si se guardó; un fallo se dice con un aviso.
 */
export async function snapshotWebFrame(owner: WebLive): Promise<boolean> {
  const same = () => {
    const s = useEditor.getState();
    return s.docId === owner.docId && s.pageId === owner.pageId;
  };
  if (!same() || !canSnapshot(owner)) return false;
  if (!(await waitSnapshotReady(owner, WEB_FRAME_SETTLE_MS))) {
    if (same() && useWebFrame.getState().live?.generation === owner.generation) pushToast({ message: WEB_FRAME_SNAPSHOT_UNSETTLED, tone: "info", actions: [], duration: 5000, group: WEB_FRAME_TOAST_GROUP });
    return false;
  }
  if (!same()) return false;
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean, late = false) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!ok) {
        const c = getCapture();
        // Plazo agotado o respuesta perdida: el servidor pudo guardarla; el recibo lo confirma después (y lo dice) sin
        // repetir la toma. Solo un rechazo recibido es un fallo.
        if (late || c.uncertain) pushToast({ message: WEB_FRAME_SNAPSHOT_UNCERTAIN, hint: "Se comprobará con el servidor sin repetir la captura.", tone: "info", actions: [], duration: 5000, group: WEB_FRAME_TOAST_GROUP });
        else pushToast({ message: WEB_FRAME_SNAPSHOT_FAILED, ...(c.error ? { hint: c.error } : {}), tone: "info", actions: [], duration: 5000, group: WEB_FRAME_TOAST_GROUP });
      }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false, true), WEB_FRAME_EXIT_MS);
    if (!takeCapture("viewport", undefined, { fillFrame: owner.rootId, fillFrameUrl: owner.url, settled: finish })) finish(false);
  });
}

/**
 * Volver a editar (Esc, clic fuera, botón): con la vista integrada, primero guarda la imagen de lo visible en el
 * frame y después cierra. Sin vista (navegador, Chrome externo, cargando) sale al momento.
 */
export function exitWebLive(): void {
  const live = useWebFrame.getState().live;
  if (!live || live.exiting) return;
  if (live.presenting) return setWebPresenting(false);
  if (!canSnapshot(live)) return stopWebLive();
  useWebFrame.setState({ live: { ...live, exiting: true } });
  void snapshotWebFrame(live).finally(() => {
    if (useWebFrame.getState().live?.generation === live.generation) stopWebLive();
  });
}

/**
 * Pantalla completa interactiva del frame vivo (escritorio). Sin vista integrada no hay web que presentar: se sale
 * del modo vivo y se presenta el frame con su captura guardada (su relleno), como en el navegador.
 */
export function setWebPresenting(on: boolean): void {
  const live = useWebFrame.getState().live;
  if (!live || live.exiting || !!live.presenting === on) return;
  if (on && live.unavailable) {
    stopWebLive();
    presentFrame(live.rootId);
    return;
  }
  useWebFrame.setState({ live: { ...live, presenting: on } });
}

/** ¿Es `id` un frame web raíz de la página actual? (doble clic, menú contextual). */
export function isWebFrameRoot(id: string): boolean {
  const s = useEditor.getState();
  return !!s.doc && !!webFrameOf(pageRoots(s.doc, s.pageId).find((n) => n.id === id));
}

export const WEB_FRAME_LAYERS_NO_SESSION = "Importada desde la dirección del frame, sin tu sesión";
export const WEB_FRAME_LAYERS_BUSY = "Espera a que la web termine de cargar para convertirla en capas";

/**
 * Con este frame vivo, ¿por qué no se puede convertir ahora (cargando, navegando, capturando, DevTools, saliendo, en
 * otra página)? null si se puede o si el frame no está vivo (entonces va por la importación aislada).
 */
export function webLayersBusy(id: string): string | null {
  const live = useWebFrame.getState().live;
  if (!live || live.rootId !== id) return null;
  const s = useEditor.getState();
  if (live.exiting || s.docId !== live.docId || s.pageId !== live.pageId || !canSnapshot(live)) return WEB_FRAME_LAYERS_BUSY;
  return null;
}

/** Plazo máximo con «Convirtiendo…» en la toma desde la web viva. */
export const WEB_FRAME_LAYERS_MS = 30_000;
export const WEB_FRAME_LAYERS_HINT = "Para convertir justo lo que ves (con sesión iniciada), abre la web con «Interactuar» y pulsa «Capas».";

/**
 * «Convertir en capas». Con la web viva en la vista integrada se toma lo visible de esa misma página (la sesión, la
 * navegación y el estado de la persona) como capas editables, la página entera como «Importar página entera» del lateral, y se coloca a la derecha del frame. Sin web viva, la
 * importación de siempre (Chrome aislado sin sesión) con la dirección y el dispositivo del frame; el resultado se
 * coloca a su derecha. Dos pasos de deshacer: importar y colocar.
 */
export function reproduceWebFrame(id: string): boolean {
  const s = useEditor.getState();
  const node = s.doc ? locate(s.doc, id)?.node : undefined;
  const web = webFrameOf(node);
  if (!node || !web || useWebFrame.getState().importing) return false;
  if (!s.connected) {
    pushToast({ message: WEB_FRAME_OFFLINE, tone: "info", actions: [], duration: 4000, group: WEB_FRAME_TOAST_GROUP });
    return false;
  }
  const live = useWebFrame.getState().live;
  // Con este frame vivo nunca se cae a la importación aislada: daría la página sin sesión o una ruta anterior.
  const busy = webLayersBusy(id);
  if (busy) {
    pushToast({ message: busy, tone: "info", actions: [], duration: 4000, group: WEB_FRAME_TOAST_GROUP });
    return false;
  }
  if (live && live.rootId === id) {
    useWebFrame.setState({ importing: id });
    // Una toma incierta se reconcilia en el lateral sin cerrar su espera: el botón no queda bloqueado más del plazo.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => { clearTimeout(timer); if (useWebFrame.getState().importing === id) useWebFrame.setState({ importing: null }); };
    timer = setTimeout(done, WEB_FRAME_LAYERS_MS);
    const from = { docId: s.docId, page: s.pageId };
    const chosen = s.selection.join();
    const place = besideFrame(node);
    const settled = (ok: boolean, rootId?: string) => {
      done();
      if (ok && rootId) placeBeside(id, rootId, place, from, chosen);
    };
    if (!takeCapture("page", undefined, undefined, { layers: true, settled })) done();
    return useWebFrame.getState().importing === id;
  }
  useWebFrame.setState({ importing: id });
  // El resultado se coloca en la página donde se pidió, aunque la persona ya mire otra; allí ni se elige ni se encuadra nada.
  const from = { docId: s.docId, page: s.pageId };
  const chosen = s.selection.join();
  const handle = importWeb({ url: web.url, device: web.device }, () => {});
  const place = besideFrame(node);
  handle.promise.then(
    (result) => {
      useWebFrame.setState({ importing: null });
      const count = result.nodes === 1 ? "1 capa" : `${result.nodes} capas`;
      pushToast({ message: `${WEB_FRAME_LAYERS_NO_SESSION} · ${count}`, hint: WEB_FRAME_LAYERS_HINT, tone: "info", actions: [], duration: 7000, group: WEB_FRAME_TOAST_GROUP });
      placeBeside(id, result.id, place, from, chosen);
    },
    (err: unknown) => {
      useWebFrame.setState({ importing: null });
      if (err instanceof WebImportCanceled) return;
      const reason = err instanceof Error && err.message ? err.message : String(err);
      pushToast({ message: webErrorText(reason), tone: "info", actions: [], duration: 8000, group: WEB_FRAME_TOAST_GROUP });
    },
  );
  return true;
}

/** A la derecha del frame web, alineada arriba, con 80 px de aire. */
function besideFrame(node: JavNode): { x: number; y: number } {
  return { x: (typeof node.x === "number" ? node.x : 0) + (typeof node.width === "number" ? node.width : 0) + 80, y: typeof node.y === "number" ? node.y : 0 };
}

/** Coloca la raíz convertida junto a su frame web (un paso de deshacer propio). */
function placeBeside(frameId: string, rootId: string, place: { x: number; y: number }, from: { docId: string; page: string }, chosen: string): void {
  whenPresent(rootId, () => {
    // Si otra persona ya la movió de página o la metió en un frame, el servidor rechaza la colocación.
    const op = { op: "update", id: rootId, props: place, expectedPage: from.page, expectedParent: null } as never;
    // Se elige y se encuadra con la colocación confirmada, y solo si la persona sigue donde lo pidió, sin otra
    // selección ni nada a medio escribir. Rechazada o sin respuesta, la web queda donde llegó y no se toca la vista.
    sendConfirmedOps({ docId: from.docId, page: from.page, ops: [op], intent: "Colocar web reproducida" }).then(() => {
      whenPresent(rootId, () => {
        const st = useEditor.getState();
        if (st.pageId !== from.page || (st.selection.join() !== chosen && st.selection.join() !== rootId) || isBusyEditing(st)) return;
        st.setSelection([rootId]);
        st.requestFit([frameId, rootId]);
      }, from, true, (found) => !found.parent && found.node.x === place.x && found.node.y === place.y);
    }, () => {});
  }, from, true);
}

/** Texto, trazado, vista previa de un gesto o un campo con foco: cambiar la selección o la cámara lo interrumpiría. */
function isBusyEditing(s: ReturnType<typeof useEditor.getState>): boolean {
  const field = typeof document === "undefined" ? null : document.activeElement;
  return !!s.editingText || !!s.pathEdit || hasPendingDrawing() || Object.keys(s.patches).length > 0
    || !!field?.matches("input, textarea, select, [contenteditable='true']");
}

/**
 * Espera a que llegue la capa. Si la persona cambia de documento o de página antes, ya no se la lleva de vuelta.
 * `anyPage`: basta con seguir en el documento (la página de destino está fijada). `when`: condición extra sobre la capa.
 */
function whenPresent(id: string, fn: () => void, from = currentTarget(), anyPage = false, when: (found: Located) => boolean = () => true): void {
  const gone = () => { const st = useEditor.getState(); return st.docId !== from.docId || (!anyPage && st.pageId !== from.page); };
  const ready = () => { const d = useEditor.getState().doc, found = d ? locate(d, id) : null; return !!found && found.page.id === from.page && when(found); };
  if (gone()) return;
  if (ready()) return fn();
  let off = () => {};
  const timer = setTimeout(() => off(), 5000);
  off = useEditor.subscribe((st, prev) => {
    const left = gone();
    if (!left && (st.doc === prev.doc || !ready())) return;
    clearTimeout(timer);
    off();
    if (left) return;
    fn();
  });
}

function revealWhenPresent(id: string, fit: boolean): void {
  whenPresent(id, () => { if (fit) useEditor.getState().requestFit([id]); });
}

/** Primera dirección válida de un texto pegado (una sola línea, solo http(s) explícito): null si no lo es. */
export function pastedWebUrl(text: string): string | null {
  const s = text.trim();
  if (!s || s.length > 2048 || /\s/.test(s) || !/^https?:\/\//i.test(s)) return null;
  return webFrameAddressProblem(s) ? null : s;
}
