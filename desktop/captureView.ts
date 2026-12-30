// Vista de captura integrada en la ventana del editor (spec 066 · D13, C9; F4-T3).
//
// Un `WebContentsView` hijo del contenido de la ventana del editor, con su propia sesión (`persist:jav-capture` con
// «Recordar sesiones», en memoria y nueva si no), en sandbox, aislado y **sin preload**: la página no tiene ningún
// canal hacia el proceso principal ni hacia el servidor. Todo permiso se deniega, toda descarga se cancela y
// `window.open` nunca crea ventana: se carga en la misma vista si la comprobación previa lo deja. La red la decide
// `captureNet.ts` (único oyente de la sesión); la carpeta local va por `jav-local://<token>/` (`localFolder.ts`).
//
// Quién la controla: solo el proceso principal (F4-T5), que obedece al puente autenticado del servidor; el servidor
// solo acepta órdenes del renderer nativo (`hub.isNativeEditor`). Aquí no hay IPC ni nada que una página pueda llamar.
// CDP: `debugger.attach("1.3")` desde el proceso principal. Abrir DevTools sobre la vista suelta el depurador: el estado
// pasa a `devtools: true` y, al cerrarlas, se vuelve a adjuntar.
//
// Sin `electron` en tiempo de ejecución: las clases (`WebContentsView`, `session`) llegan inyectadas y los tipos son
// estructurales (subconjunto de los de Electron; `tests/desktop/captureView.test.ts` comprueba que los reales encajan).
import type { CaptureBlockKind, CaptureBrowserState, CaptureLoadError } from "../src/core/editorProtocol.ts";
import type { DesktopNavigation } from "../src/server/web/desktopBridge.ts";
import type { LiveContext } from "../src/core/web/livePolicy.ts";
import { type CaptureNet, type CaptureNetSession, installCaptureNet, stripHash } from "./captureNet.ts";
import { type LocalFolder, type LocalFolderSession, registerLocalFolder } from "./localFolder.ts";
import {
  boundsFrom,
  CAPTURE_BLANK,
  CAPTURE_CDP_VERSION,
  type CaptureNavContext,
  capturePartition,
  capturePreferences,
  detachedByDevtools,
  isEscapeDown,
  loadErrorOf,
  navigationDecision,
  openDecision,
  openerOrigins,
  stateUrl,
  type ViewRect,
} from "./captureViewPolicy.ts";

// ── Formas estructurales de Electron ─────────────────────────────────────────────────────────────────────────

interface PreventableEvent {
  preventDefault(): void;
}
interface NavigateEvent extends PreventableEvent {
  readonly url: string;
  readonly isMainFrame: boolean;
}

export interface CaptureDebugger {
  attach(protocolVersion?: string): void;
  detach(): void;
  isAttached(): boolean;
  sendCommand(method: string, commandParams?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  on(event: "detach", listener: (event: unknown, reason: string) => void): unknown;
  on(event: "message", listener: (event: unknown, method: string, params: unknown, sessionId: string) => void): unknown;
}

export interface CaptureFrame {
  readonly origin: string;
  readonly framesInSubtree: readonly { readonly origin: string }[];
}

export interface CaptureContents {
  readonly debugger: CaptureDebugger;
  readonly mainFrame: CaptureFrame;
  readonly navigationHistory: {
    canGoBack(): boolean;
    canGoForward(): boolean;
    goBack(): void;
    goForward(): void;
    getActiveIndex(): number;
    getEntryAtIndex(index: number): { url: string };
  };
  loadURL(url: string): Promise<void>;
  reload(): void;
  setAudioMuted?(muted: boolean): void;
  stop?(): void;
  getURL(): string;
  isDestroyed(): boolean;
  isDevToolsOpened(): boolean;
  close(): void;
  setWindowOpenHandler(handler: (details: { url: string; postBody?: unknown }) => { action: "deny" }): void;
  on(event: "will-navigate", listener: (event: NavigateEvent) => void): unknown;
  on(event: "will-redirect", listener: (event: NavigateEvent) => void): unknown;
  on(event: "did-start-navigation", listener: (event: NavigateEvent) => void): unknown;
  on(event: "did-navigate", listener: (event: unknown, url: string, status: number) => void): unknown;
  on(event: "did-navigate-in-page", listener: (event: unknown, url: string, main: boolean) => void): unknown;
  on(event: "did-finish-load", listener: () => void): unknown;
  on(event: "render-process-gone", listener: () => void): unknown;
  on(event: "devtools-opened", listener: () => void): unknown;
  on(event: "devtools-closed", listener: () => void): unknown;
  on(event: "destroyed", listener: () => void): unknown;
  // Navegador integrado: carga, fallo de carga y Esc durante «Elegir elemento».
  on(event: "did-start-loading", listener: () => void): unknown;
  on(event: "did-stop-loading", listener: () => void): unknown;
  on(event: "did-fail-load", listener: (event: unknown, errorCode: number, errorDescription: string, validatedURL: string, isMainFrame: boolean) => void): unknown;
  on(event: "before-mouse-event", listener: (event: PreventableEvent, mouse: { type: string; x: number; y: number; button?: string }) => void): unknown;
  on(event: "before-input-event", listener: (event: PreventableEvent, input: { type: string; key: string; isAutoRepeat?: boolean }) => void): unknown;
}

export interface CaptureViewInstance {
  readonly webContents: CaptureContents;
  setBounds(bounds: { x: number; y: number; width: number; height: number }): void;
  setVisible(visible: boolean): void;
  /** Activa el recorte de la capa nativa (macOS no recorta por defecto). Opcional en dobles de prueba. */
  setBorderRadius?(radius: number): void;
}

type DownloadListener = (event: PreventableEvent, item: { cancel(): void }) => void;

/** Lo que se usa de `Session`: permisos, descargas, red (`captureNet`), protocolo (`localFolder`) y borrar datos. */
export interface CaptureSession extends CaptureNetSession, LocalFolderSession {
  setPermissionRequestHandler(handler: ((webContents: unknown, permission: string, callback: (granted: boolean) => void) => void) | null): void;
  setPermissionCheckHandler(handler: ((webContents: unknown, permission: string) => boolean) | null): void;
  on(event: "will-download", listener: DownloadListener): unknown;
  removeListener(event: "will-download", listener: DownloadListener): unknown;
  clearStorageData(): Promise<void>;
  clearCache(): Promise<void>;
}

export type CaptureWebPreferences<S> = ReturnType<typeof capturePreferences> & { session: S };

/** Clases de Electron inyectadas (`WebContentsView` y el módulo `session`). */
export interface CaptureViewElectron<V extends CaptureViewInstance, S extends CaptureSession> {
  WebContentsView: new (options: { webPreferences: CaptureWebPreferences<S> }) => V;
  session: { fromPartition(partition: string): S };
}

export interface CaptureWindow<V> {
  readonly webContents?: { focus(): void };
  readonly contentView: { addChildView(view: V): void; removeChildView(view: V): void };
  getContentBounds(): { width: number; height: number };
  isDestroyed(): boolean;
}

// ── Vista ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface CaptureViewState {
  navigation?: DesktopNavigation;
  state: CaptureBrowserState;
  /** URL de la página (sin fragmento; `jav-local://<token>/…` tal cual: el servidor la enseña como `local/…`). */
  url: string | null;
  canBack: boolean;
  canForward: boolean;
  devtools: boolean;
  /** La página está cargando (navegador integrado). */
  loading: boolean;
  /** El marco principal no cargó (`did-fail-load`): sin conexión u otro fallo. Se borra al empezar otra carga. */
  loadError: CaptureLoadError | null;
}

export interface CaptureViewOptions<V> {
  window: CaptureWindow<V>;
  /** D10: «Recordar sesiones» → partición persistente. */
  remember: boolean;
  /** Carpeta que abrir nada más crearla (ya pasada por `checkFolder`). */
  folder?: string;
  onState(state: CaptureViewState): void;
  /** Red: puertos de Jav e IPs propias (como el servidor), origen del editor y DNS inyectado. */
  live: LiveContext;
  editorOrigin: string;
  lookup(host: string): Promise<string[]>;
  onBlock?(kind: CaptureBlockKind): void;
  /** Solo códigos fijos (`captureView:…`, `captureNet:…`), nunca URLs ni texto de la página. */
  log?(code: string): void;
  /** Factor de zoom del editor (px CSS del rectángulo → DIP). */
  zoomFactor?(): number;
  /** Partición aleatoria en pruebas. */
  random?(): string;
  /** Esc pulsado en la página mientras la trampa está puesta (`setEscapeTrap`): no llega a la página. */
  onEscape?(): void;
  onPointer?(phase: "hover" | "lock" | "leave", x: number, y: number): void;
}

export interface CaptureView {
  readonly partition: string;
  state(): CaptureViewState;
  /** Navegación de la persona (ya decidida por `decideLive` en el servidor): http(s). `false` si no se carga. */
  navigate(url: string): boolean;
  back(): void;
  forward(): void;
  reload(): void;
  stop?(): void;
  /** Rectángulo del editor; vacío o fuera de la ventana → vista oculta. */
  setRect(rect: ViewRect): void;
  previewSize?(): { width: number; height: number } | null;
  /** Sirve `root` por `jav-local://<token>/` y abre su `index.html`. Sustituye a la carpeta anterior. */
  openFolder(root: string): Promise<LocalFolder>;
  /** CDP por el depurador de la vista (la lista blanca y el mundo aislado los aplica el puente, F4-T5). */
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  onCdpEvent(listener: (method: string, params: unknown, sessionId?: string) => void): () => void;
  /**
   * «Elegir elemento» en curso: Esc en la página (que tiene el foco del teclado) cancela la elección en vez de
   * llegarle a la página (`onEscape`).
   */
  setEscapeTrap(on: boolean, pointer?: boolean): void;
  /** Cierra la vista (idempotente). Con partición en memoria, borra además lo que guardó. */
  close(): void;
}

export function createCaptureView<V extends CaptureViewInstance, S extends CaptureSession>(
  options: CaptureViewOptions<V>,
  electron: CaptureViewElectron<V, S>,
): CaptureView {
  const log = (code: string) => {
    try {
      options.log?.(code);
    } catch {
      // El registro nunca para la vista.
    }
  };
  const partition = capturePartition(options.remember, options.random);
  const ses = electron.session.fromPartition(partition);

  // Permisos: todo denegado (cámara, micro, notificaciones, portapapeles, ubicación, pantalla completa, MIDI…).
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  // Sin descargas (como 025 y el Chrome con ventana).
  const onDownload: DownloadListener = (event, item) => {
    event.preventDefault();
    try {
      item.cancel();
    } catch {
      // Ya cancelada.
    }
    log("captureView:download");
  };
  ses.on("will-download", onDownload);

  let folderToken: string | null = null;
  let folder: LocalFolder | null = null;
  const navCtx = (): CaptureNavContext => ({ live: options.live, editorOrigin: options.editorOrigin, folderToken });

  let net: CaptureNet;
  try {
    net = installCaptureNet(ses, { live: options.live, editorOrigin: options.editorOrigin }, {
      lookup: options.lookup,
      onBlock: (k) => options.onBlock?.(k),
      log,
    });
  } catch (e) {
    ses.removeListener("will-download", onDownload);
    throw e;
  }

  const view = new electron.WebContentsView({ webPreferences: { ...capturePreferences(), session: ses } });
  // Con emulación de dispositivo la página se pinta a su tamaño emulado y, en macOS, la capa de la vista no recorta:
  // al encoger el panel (volver de «Ampliar», arrastrar el borde) la página anterior quedaba pintada encima del
  // inspector. Un radio activa el recorte de la capa (`masksToBounds`).
  try {
    view.setBorderRadius?.(1);
  } catch {
    log("captureView:recorte");
  }
  const contents = view.webContents;

  let state: CaptureBrowserState = "opening";
  let devtools = false;
  let loading = false;
  let loadError: CaptureLoadError | null = null;
  let previewSize: { width: number; height: number } | null = null;
  let mutedWhileParked = false;
  let navigation: DesktopNavigation | undefined = { generation: 0, phase: "committed" };
  let attemptUrl: string | null = null;
  let pendingStart = false;
  let escapeTrap = false;
  let pointerTrap = false;
  /** La vista la pinta un frame web vivo del lienzo (`rect.canvas`): Esc siempre sale de ese modo. */
  let canvasMode = false;
  let closed = false;
  let lastKey = "";
  const cdpListeners = new Set<(method: string, params: unknown, sessionId?: string) => void>();

  const alive = () => !closed && !contents.isDestroyed();
  const snapshot = (): CaptureViewState => {
    let url: string | null = null;
    let canBack = false;
    let canForward = false;
    if (state === "open" && alive()) {
      try {
        url = stateUrl(attemptUrl ?? contents.getURL());
        canBack = contents.navigationHistory.canGoBack();
        canForward = contents.navigationHistory.canGoForward();
      } catch {
        // `webContents` a medio destruir: sin URL ni historial.
      }
    }
    const open = state === "open";
    return { ...(open && navigation ? { navigation } : {}), state, url, canBack, canForward, devtools: open && devtools, loading: open && loading, loadError: open ? loadError : null };
  };
  const emit = () => {
    const s = snapshot();
    const key = JSON.stringify(s);
    if (key === lastKey) return;
    lastKey = key;
    try {
      options.onState(s);
    } catch {
      log("captureView:onState");
    }
  };

  // ── Navegación ─────────────────────────────────────────────────────────────────────────────────────
  const block = (reason: CaptureBlockKind) => {
    try {
      options.onBlock?.(reason);
    } catch {
      // El aviso no cambia la decisión.
    }
  };
  const begin = (url: string) => {
    attemptUrl = url;
    escapeTrap = false;
    navigation = { generation: (navigation?.generation ?? 0) + 1, phase: "loading" };
    loading = true;
    loadError = null;
    emit();
  };
  const guard = (event: NavigateEvent) => {
    const d = navigationDecision(event.url, navCtx());
    if (d.allow) return;
    event.preventDefault();
    if (event.isMainFrame) {
      if (!navigation || navigation.phase !== "loading") begin(event.url);
      navigation = { generation: navigation!.generation, phase: "failed", reason: d.reason === "jav" ? "jav" : "policy" };
      attemptUrl = event.url;
      loading = false;
      emit();
    }
    block(d.reason);
    log("captureView:navBlocked");
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", (event) => {
    guard(event);
    if (event.isMainFrame && navigation?.phase === "loading") attemptUrl = event.url;
  });

  const load = (url: string) => {
    contents.loadURL(url).catch(() => log("captureView:loadFail"));
  };
  /** Navegación del navegador anunciada como de la persona (barra, atrás/adelante, recargar, carpeta). */
  const userLoad = (url: string, go: () => void) => {
    begin(url);
    pendingStart = true;
    net.userNavigation(url);
    go();
  };

  contents.setWindowOpenHandler((details) => {
    const openers = openerOrigins(() => contents.mainFrame.framesInSubtree.map((f) => f.origin));
    const d = openDecision({ url: details.url, hasPostBody: details.postBody != null, openers }, navCtx());
    if (d.action === "block") {
      block(d.reason);
      log("captureView:openBlocked");
    } else if (d.action === "load") {
      // Fuera del manejador: `loadURL` dentro de él compite con la respuesta `deny`.
      const url = d.url;
      setImmediate(() => {
        if (!alive()) return;
        net.openedNavigation(url, openers);
        load(url);
      });
    }
    return { action: "deny" };
  });

  contents.on("did-start-navigation", event => {
    if (!event.isMainFrame || state !== "open") return;
    if (!pendingStart || attemptUrl !== event.url) begin(event.url);
    pendingStart = false;
  });
  const committed = (url: string, status: number, sameDocument = false) => {
    if (!url || state !== "open") return;
    if (!sameDocument && (navigation?.phase === "stopped" || navigation?.phase === "failed")) return;
    if (navigation?.phase === "loading" && attemptUrl !== url) return;
    if (!navigation || navigation.phase !== "loading") begin(url);
    attemptUrl = url;
    const generation = navigation!.generation;
    navigation = status >= 400 && status <= 599 ? { generation, phase: "failed", reason: "http", status } : { generation, phase: "committed" };
    emit();
  };
  contents.on("did-navigate", (_event, url, status) => committed(url, status));
  contents.on("did-navigate-in-page", (_event, url, main) => { if (main) committed(url, 0, true); });
  contents.on("did-finish-load", emit);
  contents.on("did-start-loading", () => {
    loading = true;
    loadError = null;
    emit();
  });
  contents.on("did-stop-loading", () => {
    loading = false;
    emit();
  });
  contents.on("did-fail-load", (_event, errorCode, _description, _url, isMainFrame) => {
    // Nunca la descripción ni la URL: solo la clase del fallo (y un código fijo en el registro).
    const kind = loadErrorOf(errorCode, isMainFrame);
    if (isMainFrame && navigation?.phase === "loading" && (!_url || _url === attemptUrl) && errorCode !== -3) {
      const reason = errorCode === -20 ? "policy" : [-105,-106,-137].includes(errorCode) ? "offline"
        : errorCode === -7 || errorCode === -118 ? "timeout" : (errorCode <= -200 && errorCode >= -219 || errorCode === -107) ? "tls" : "network";
      navigation = { generation: navigation.generation, phase: "failed", reason };
      loading = false;
      emit();
    }
    if (!kind || navigation?.phase === "stopped" || (attemptUrl && _url && attemptUrl !== _url)) return;
    loadError = kind;
    log(`captureView:loadError:${kind}`);
    emit();
  });
  let pendingHover: { x: number; y: number } | null = null;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  const clearHover = () => {
    clearTimeout(hoverTimer);
    hoverTimer = undefined;
    pendingHover = null;
  };
  contents.on("before-mouse-event", (event, mouse) => {
    if (!escapeTrap || !pointerTrap || closed || !options.onPointer) return;
    // La rueda llega a la página. El siguiente muestreo, agrupado con los movimientos, usa el punto
    // tras el desplazamiento del contenido, incluso cuando el puntero no se mueve.
    if (mouse.type !== "mouseWheel") event.preventDefault();
    if (mouse.type === "mouseLeave") {
      clearHover();
      options.onPointer("leave", 0, 0);
    } else if (mouse.type === "mouseUp" && mouse.button === "left") {
      clearHover();
      options.onPointer("lock", mouse.x, mouse.y);
    } else if (mouse.type === "mouseMove" || mouse.type === "mouseWheel") {
      pendingHover = { x: mouse.x, y: mouse.y };
      hoverTimer ??= setTimeout(() => {
        const point = pendingHover;
        clearHover();
        if (escapeTrap && !closed && point) options.onPointer?.("hover", point.x, point.y);
      }, 16);
    }
  });
  contents.on("before-input-event", (event, input) => {
    // Frame web vivo: Esc nunca llega a la página. Devuelve el foco al editor y avisa al dueño, que sale del modo vivo.
    if (canvasMode && !escapeTrap && !closed && isEscapeDown(input)) {
      event.preventDefault();
      try {
        options.window.webContents?.focus();
        options.onEscape?.();
      } catch {
        log("captureView:onEscape");
      }
      return;
    }
    if (!escapeTrap || closed) return;
    if (pointerTrap && input.key !== "Escape") {
      event.preventDefault();
      if (input.key === "Tab" && input.type === "keyDown") options.window.webContents?.focus();
    }
    if (!isEscapeDown(input)) return;
    event.preventDefault();
    if (!pointerTrap) escapeTrap = false;
    try {
      options.onEscape?.();
    } catch {
      log("captureView:onEscape");
    }
  });
  contents.on("render-process-gone", () => {
    if (closed) return;
    log("captureView:crashed");
    state = "crashed";
    emit();
  });
  contents.on("destroyed", () => {
    if (closed) return;
    teardown();
  });

  // ── Depurador ───────────────────────────────────────────────────────────────────────────────────────
  const dbg = contents.debugger;
  const attach = (): boolean => {
    try {
      if (!dbg.isAttached()) dbg.attach(CAPTURE_CDP_VERSION);
    } catch {
      log("captureView:attachFail");
      return false;
    }
    // Como en el Chrome con ventana: al hacer clic en el editor la página no recibe `blur` y no cierra sus menús.
    dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => log("captureView:focusEmulation"));
    return true;
  };
  dbg.on("message", (_event, method, params, sessionId) => {
    if (closed) return;
    for (const fn of [...cdpListeners]) {
      try {
        fn(method, params, sessionId || undefined);
      } catch {
        log("captureView:cdpListener");
      }
    }
  });
  dbg.on("detach", (_event, reason) => {
    if (!alive()) return;
    let open = false;
    try {
      open = contents.isDevToolsOpened();
    } catch {
      // Sin respuesta: se decide por el motivo.
    }
    if (detachedByDevtools(reason, open)) {
      log("captureView:devtools");
      devtools = true;
      emit();
      return;
    }
    // Otro motivo con la vista viva: se intenta una vez; si no, la vista cuenta como caída.
    if (!attach()) {
      state = "crashed";
      emit();
    }
  });
  // En Electron 44 abrir DevTools no suelta el depurador (sprint-07 › acreditación): se avisa igual, para que lo que
  // esté en curso (elegir, «Elemento padre») se invalide y no se capture con DevTools abiertas (D13).
  contents.on("devtools-opened", () => {
    if (!alive() || devtools) return;
    log("captureView:devtools");
    devtools = true;
    emit();
  });
  contents.on("devtools-closed", () => {
    if (!alive() || !devtools) return;
    if (attach()) devtools = false;
    else state = "crashed";
    emit();
  });

  // ── Montaje ─────────────────────────────────────────────────────────────────────────────────────────
  view.setVisible(false);
  try {
    options.window.contentView.addChildView(view);
  } catch (e) {
    teardown();
    throw e;
  }
  if (!attach()) {
    state = "crashed";
    emit();
  } else {
    emit();
    contents
      .loadURL(CAPTURE_BLANK)
      .catch(() => log("captureView:loadFail"))
      .finally(() => {
        if (!alive() || state !== "opening") return;
        state = "open";
        emit();
        if (options.folder) void api.openFolder(options.folder).catch(() => log("captureView:folderFail"));
      });
  }

  function teardown() {
    if (closed) return;
    closed = true;
    state = "closed";
    devtools = false;
    loading = false;
    loadError = null;
    escapeTrap = false;
    clearHover();
    cdpListeners.clear();
    try {
      net.dispose();
    } catch {
      log("captureView:netDispose");
    }
    folder?.close();
    folder = null;
    folderToken = null;
    ses.removeListener("will-download", onDownload);
    // Los manejadores de permiso se quedan denegando: quitar uno devolvería el «sí» por defecto de Electron.
    try {
      if (!contents.isDestroyed() && dbg.isAttached()) dbg.detach();
    } catch {
      // Ya suelto.
    }
    try {
      if (!options.window.isDestroyed()) options.window.contentView.removeChildView(view);
    } catch {
      // Ventana cerrándose.
    }
    try {
      if (!contents.isDestroyed()) contents.close();
    } catch {
      log("captureView:closeFail");
    }
    // Sin «Recordar sesiones» no queda nada de esta apertura (cookies, caché, almacenamiento).
    if (!options.remember) {
      void ses.clearStorageData().catch(() => log("captureView:clearFail"));
      void ses.clearCache().catch(() => log("captureView:clearFail"));
    }
    lastKey = "";
    emit();
  }

  const requireOpen = () => alive() && state === "open";

  const api: CaptureView = {
    partition,
    state: snapshot,
    setEscapeTrap(on, pointer = false) {
      pointerTrap = pointer;
      escapeTrap = on === true && !closed;
      if (!escapeTrap) clearHover();
    },
    navigate(url) {
      if (!requireOpen() || typeof url !== "string") return false;
      let href: string;
      try {
        href = new URL(url).href;
      } catch {
        return false;
      }
      if (!/^https?:$/.test(new URL(href).protocol)) return false;
      const d = navigationDecision(href, navCtx(), null);
      if (!d.allow) {
        block(d.reason);
        return false;
      }
      userLoad(href, () => load(href));
      return true;
    },
    back() {
      if (!requireOpen()) return;
      const h = contents.navigationHistory;
      if (!h.canGoBack()) return;
      const target = h.getEntryAtIndex(h.getActiveIndex() - 1)?.url;
      if (target) userLoad(target, () => h.goBack());
    },
    forward() {
      if (!requireOpen()) return;
      const h = contents.navigationHistory;
      if (!h.canGoForward()) return;
      const target = h.getEntryAtIndex(h.getActiveIndex() + 1)?.url;
      if (target) userLoad(target, () => h.goForward());
    },
    reload() {
      if (!requireOpen()) return;
      const actual = contents.getURL();
      const current = attemptUrl && stripHash(attemptUrl) !== stripHash(actual) ? attemptUrl : actual;
      if (current) userLoad(current, () => current === actual ? contents.reload() : load(current));
    },
    stop() {
      if (!requireOpen() || !navigation) return;
      navigation = { generation: navigation.generation, phase: "stopped" };
      loading = false;
      pendingStart = false;
      contents.stop?.();
      emit();
    },
    previewSize: () => previewSize,
    setRect(rect) {
      if (closed || options.window.isDestroyed()) return;
      canvasMode = rect.canvas === true;
      let zoom = 1;
      try {
        zoom = options.zoomFactor?.() ?? 1;
      } catch {
        // Sin zoom legible: 1.
      }
      const b = boundsFrom(rect, options.window.getContentBounds(), zoom);
      previewSize = b ? { width: b.width, height: b.height } : null;
      if (!b) {
        view.setVisible(false);
        if (rect.parked && alive()) {
          contents.setAudioMuted?.(true);
          mutedWhileParked = true;
        }
        return;
      }
      view.setBounds(b);
      view.setVisible(true);
      if (mutedWhileParked && alive()) {
        contents.setAudioMuted?.(false);
        mutedWhileParked = false;
      }
    },
    async openFolder(root) {
      if (!requireOpen()) throw new Error("vista cerrada");
      const next = await registerLocalFolder(ses, root);
      if (!requireOpen()) {
        next.close();
        throw new Error("vista cerrada");
      }
      // `registerLocalFolder` ya sustituyó el manejador: la anterior solo se suelta (no quita el nuevo).
      folder?.close();
      folder = next;
      folderToken = next.token;
      net.setFolderToken(next.token);
      const start = `${next.baseUrl}index.html`;
      userLoad(start, () => load(start));
      return next;
    },
    async send(method, params, sessionId) {
      if (!alive() || state !== "open") throw new Error("vista cerrada");
      if (devtools || !dbg.isAttached()) throw new Error("depurador desconectado");
      return dbg.sendCommand(method, params ?? {}, sessionId);
    },
    onCdpEvent(listener) {
      cdpListeners.add(listener);
      return () => cdpListeners.delete(listener);
    },
    close: teardown,
  };
  return api;
}

/**
 * Lo que usa «Cerrar sesión y borrar datos» de la sesión persistente (subconjunto de `Session`; los opcionales
 * siempre existen en Electron, que es lo que se pasa en `main.ts`).
 */
export interface CaptureClearSession extends Pick<CaptureSession, "clearStorageData" | "clearCache"> {
  /** Credenciales HTTP (Basic/Digest) y certificados de cliente recordados: también son «sesión». */
  clearAuthCache?(): Promise<void>;
  /** Caché de V8 de los scripts de las páginas. */
  clearCodeCaches?(options: { urls?: string[] }): Promise<void>;
  /** Caché de DNS de la sesión. */
  clearHostResolverCache?(): Promise<void>;
}

/**
 * «Cerrar sesión y borrar datos» (D10) en el escritorio: vacía la partición persistente de la vista (cookies,
 * almacenamiento, IndexedDB, service workers, Cache Storage, credenciales HTTP, caché HTTP y de código). Lo intenta
 * todo y, si algo falla, lanza al final: quien llama responde `ok: false` (F4-T5).
 */
export async function clearCaptureData(electron: { session: { fromPartition(partition: string): CaptureClearSession } }): Promise<void> {
  const ses = electron.session.fromPartition(capturePartition(true));
  const steps: (() => Promise<void>)[] = [
    () => ses.clearStorageData(),
    async () => ses.clearAuthCache?.(),
    () => ses.clearCache(),
    async () => ses.clearCodeCaches?.({}),
    async () => ses.clearHostResolverCache?.(),
  ];
  let failed = false;
  for (const step of steps) {
    try {
      await step();
    } catch {
      failed = true;
    }
  }
  if (failed) throw new Error("no se pudieron borrar los datos de la vista de captura");
}
