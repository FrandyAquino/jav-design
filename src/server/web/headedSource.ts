// Sesión del navegador de captura (spec 066 · D10, D11, C7; F2-T7): `HeadedChromeSource`.
//
// **Un** Chrome con ventana por servidor y **un** socket dueño (`owner`, un `symbol` por socket que pone
// `captureMessages.ts`). Al abrir: perfil persistente con candado (`profileLocked` si es de otra instancia viva) o
// temporal según «Recordar sesiones»; ventana 1440 × 900; descargas denegadas; la red decidida por `liveNet` (una
// vez, a nivel de navegador) y, en cada pestaña que se adjunta (también las que abre la persona), la recogida de
// recursos (`liveResources`), el aviso de foco del mundo aislado y `Emulation.setFocusEmulationEnabled` **al
// adjuntarla y mantenido**: al hacer clic en el editor, la página no recibe `blur` y no cierra sus menús.
//
// Estados (`CaptureBrowserState`): `closed` = sin pestañas de página (en macOS cerrar la ventana no termina el
// proceso: al llegar a cero se mata el grupo) o salida con código 0; `crashed` = salida con código ≠ 0 o por señal
// que nadie pidió, o pipe roto. Sin dueño nunca se relanza.
//
// Lo que llega de Chrome es dato hostil: el registro (`log`) solo recibe códigos, nunca URLs, snapshot ni ayudante.
// `capture-last.json` guarda solo `origen + ruta` (0600, ≤ 4 KiB) y solo con «Recordar sesiones».
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { type CaptureBlockKind, type CaptureBrowserState, LIVE_CAPTURE_LIMITS } from "../../core/editorProtocol.ts";
import type { CaptureWarningCode } from "../../core/web/captureCopy.ts";
import { historyVisitOf } from "../../core/web/captureSearch.ts";
import { clearProfile, ensureProfile, lockProfile, type ProfileLock, tempProfile } from "./captureProfile.ts";
import { type CaptureView, CaptureError, type LiveCaptureHooks, type LiveCaptureRequest, type LiveCaptureResult, type LiveCaptureSession } from "./captureSource.ts";
import type { CaptureSettings } from "./captureSettings.ts";
import {
  CAPTURE_FOCUS_BINDING,
  CAPTURE_FOCUS_WORLD,
  createTabRegistry,
  FOCUS_SCRIPT,
  hostOf,
  lastUrlOf,
  schemeOf,
  viewUrlOf,
} from "./captureTabs.ts";
import { type CdpParams, CdpClosedError, createRawCdp, type RawCdpClient } from "./cdp.ts";
import type { DecoderPool, SnapshotDecoderJob } from "./decoderPool.ts";
import { type HeadedChromeProcess, type HeadedExit, type HeadedLaunchOptions, launchHeadedChrome } from "./headedChrome.ts";
import { captureLive } from "./liveExtract.ts";
import { trackHeadedNavigation } from "./headedNavigation.ts";
import { attachLiveNet, type LiveNet } from "./liveNet.ts";
import { collectLiveResources, createResourceCollector, type ResourceCollector } from "./liveResources.ts";

export const CAPTURE_LAST_FILE = "capture-last.json";
/** Ventana del navegador de captura (se fija en F2-T7). */
export const CAPTURE_WINDOW = Object.freeze({ width: 1440, height: 900 });
/** Arranque: Chrome debe responder a `Browser.getVersion` antes de esto. */
export const HEADED_LAUNCH_MS = 10_000;
/** Pipe cerrado: lo que se espera a la salida del proceso para saber si fue limpia. */
const EXIT_GRACE_MS = 1000;
/**
 * Cierre ordenado: tras `Browser.close`, lo que se espera a que Chrome salga solo antes del `kill` de respaldo. Sin
 * él, el SIGKILL se lleva las cookies que Chrome aún no había escrito en el perfil («Recordar sesiones»).
 */
export const BROWSER_CLOSE_MS = 2000;
/** Mundo aislado de la extracción. */
const CAPTURE_WORLD = "jav-capture";


export interface HeadedSessionOptions {
  /** `null` = no hay Chrome (`chromeMissing`). */
  chromePath: string | null;
  /** `JAV_PRIVATE_DIR` (o `~/.jav-design/private`): perfil, candado y `capture-last.json`. */
  privateDir: string;
  /** Ajustes vigentes; `remember` se lee al abrir (un cambio vale en la próxima apertura). */
  settings: { get(): CaptureSettings };
  javPorts: ReadonlySet<number>;
  /** Se relee en cada decisión de red (VPN, wifi). */
  ownIps: () => ReadonlySet<string>;
  /** DNS inyectado (en pruebas, falso). */
  lookup: (host: string) => Promise<string[]>;
  decoderPool: DecoderPool;
  /** Por defecto `launchHeadedChrome`. */
  launch?: (options: HeadedLaunchOptions) => Promise<HeadedChromeProcess>;
  /** Solo scripts de medida en el mismo proceso (F2-T14): parámetro de función, nunca entorno ni mensaje. */
  headlessForTests?: boolean;
  /** `JAV_INSTANCE_ID` (informativo en el candado). */
  instanceId?: string | null;
  /** Solo códigos fijos. */
  log: (code: string) => void;
}

/** Lo que F2-T14 lee por el mismo CDP (scroll y foco de la pestaña objetivo). */
export interface HeadedTestHandle {
  client: RawCdpClient;
  sessionId: string;
}

export interface HeadedCaptureSession extends LiveCaptureSession {
  /** Solo con `headlessForTests`; sin él, la propiedad no existe. */
  testClient?: () => HeadedTestHandle | null;
}

interface Browser {
  proc: HeadedChromeProcess;
  client: RawCdpClient;
  persistent: boolean;
  lock: ProfileLock | null;
  net: LiveNet | null;
  off: Array<() => void>;
  /** Pestaña adjuntada antes de que el navegador esté listo (`open`). */
  firstTab: Promise<void>;
  /** Se pidió cerrarlo (Jav o la persona): su salida no es `crashed`. */
  ending: boolean;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});
/**
 * `Browser.close` y espera la salida del proceso (≤ `BROWSER_CLOSE_MS`). Nunca lanza: si el canal ya está cerrado o
 * Chrome no responde, quien llama mata el grupo igual.
 */
async function closeBrowser(b: Pick<Browser, "client" | "proc">): Promise<void> {
  if (b.client.closed()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((r) => {
    timer = setTimeout(r, BROWSER_CLOSE_MS);
    timer.unref?.();
  });
  b.client.send("Browser.close").catch(() => {});
  try {
    await Promise.race([b.proc.exited.then(() => {}), cap]);
  } finally {
    clearTimeout(timer);
  }
}

const errCode = (e: unknown) => (typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "");

// ── capture-last.json ─────────────────────────────────────────────────────────────────────────────────────────

/** Última página (`origen + ruta`) o `null`. No sigue enlaces, ≤ `settingsBytes`, nunca lanza. */
export async function readLastUrl(privateDir: string): Promise<string | null> {
  let handle;
  try {
    handle = await open(join(privateDir, CAPTURE_LAST_FILE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = await handle.stat();
    const max = LIVE_CAPTURE_LIMITS.settingsBytes;
    if (!st.isFile() || st.size > max) return null;
    const buf = Buffer.alloc(max + 1);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    if (bytesRead > max) return null;
    const raw = rec(JSON.parse(buf.subarray(0, bytesRead).toString("utf8")));
    return raw.v === 1 ? lastUrlOf(raw.url) : null;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

/** Escribe `{v: 1, url}` (0600, temporal + `rename`, sin seguir enlaces). Un fallo solo se registra. */
async function writeLastUrl(privateDir: string, url: string): Promise<void> {
  const tmp = join(privateDir, `.${CAPTURE_LAST_FILE}.${randomBytes(6).toString("hex")}.tmp`);
  let created = false;
  try {
    const st = await lstat(privateDir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw Object.assign(new Error("carpeta"), { code: "ENOTDIR" });
    const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    created = true;
    try {
      await handle.writeFile(`${JSON.stringify({ v: 1, url })}\n`, "utf8");
    } finally {
      await handle.close();
    }
    await rename(tmp, join(privateDir, CAPTURE_LAST_FILE));
    created = false;
  } finally {
    if (created) await unlink(tmp).catch(() => {});
  }
}

export async function removeLastUrl(privateDir: string): Promise<void> {
  await unlink(join(privateDir, CAPTURE_LAST_FILE)).catch((e: unknown) => {
    if (errCode(e) !== "ENOENT") throw e;
  });
}

// ── Sesión ────────────────────────────────────────────────────────────────────────────────────────────────────

export function createHeadedCaptureSession(options: HeadedSessionOptions): HeadedCaptureSession {
  const { privateDir, decoderPool } = options;
  const launch = options.launch ?? launchHeadedChrome;
  const log = (code: string) => {
    try {
      options.log(code);
    } catch {
      // El registro nunca para la sesión.
    }
  };

  let owner: symbol | null = null;
  let state: CaptureBrowserState = "closed";
  let blocked: CaptureBlockKind | undefined;
  let browser: Browser | null = null;
  let opening: Promise<void> | null = null;
  /** Cierre en curso: lo esperan `open`, `clearData` y `dispose`. */
  let closing: Promise<void> | null = null;
  let disposed = false;
  /** Última página http(s) visitada (`origen + ruta`), para `capture-last.json`. */
  let lastUrl: string | null = null;
  const tabs = createTabRegistry<ResourceCollector | null>();
  const navigation = new Map<string, ReturnType<typeof trackHeadedNavigation>>();
  let sourceGeneration = 0;
  let activeSession: string | undefined;
  const invalidate = () => {
    sourceGeneration++;
    running?.ctrl.abort(new CaptureError("canceled"));
  };
  const viewers = new Set<(v: CaptureView) => void>();
  let lastView = "";
  /** Captura en curso: su controlador (para cortarla si Chrome muere) y cuántos bloqueos vio. */
  let running: { ctrl: AbortController; died: boolean; blocks: number } | null = null;

  const view = (): CaptureView => {
    const tab = state === "open" ? tabs.target() : null;
    // `href` (origen + ruta) solo para el historial del servidor: nunca sale hacia el editor.
    const readiness = tab && navigation.get(tab.sessionId)?.state();
    return { state, ...(readiness ? { readiness: { ...readiness, generation: sourceGeneration } } : {}), url: tab ? viewUrlOf(tab.url) : null, ...(blocked ? { blocked } : {}), href: tab ? historyVisitOf(tab.url) : null };
  };
  const emit = () => {
    const next = tabs.target()?.sessionId;
    if (activeSession !== next) {
      if (activeSession) navigation.get(activeSession)?.setActive(false);
      activeSession = next;
      invalidate();
      if (next) navigation.get(next)?.setActive(true);
    }
    const v = view();
    const key = JSON.stringify(v);
    if (key === lastView) return;
    lastView = key;
    for (const fn of [...viewers]) {
      try {
        fn({ ...v });
      } catch {
        // Un oyente que falla no para la sesión.
      }
    }
  };
  const setState = (s: CaptureBrowserState) => {
    state = s;
    if (s !== "open") blocked = undefined;
    emit();
  };

  /** Pestaña nueva (pausada por el auto-attach de `liveNet`): se prepara antes de que `liveNet` la reanude. */
  const onAttached = (b: Browser, p: CdpParams, parentSid: string | undefined) => {
    const info = rec(p.targetInfo);
    const sessionId = str(p.sessionId);
    const targetId = str(info.targetId);
    // Solo pestañas de primer nivel; nada de prerender (subtipo) ni de iframes o workers (esos son de `liveNet`).
    if (parentSid || str(info.type) !== "page" || str(info.subtype) !== "" || !sessionId || !targetId) return;
    if (tabs.byTarget(targetId)) return;
    const { client } = b;
    // Todo se envía **ya**, sin esperas entre medias: queda delante del `runIfWaitingForDebugger` de `liveNet`.
    client.send("Runtime.addBinding", { name: CAPTURE_FOCUS_BINDING, executionContextName: CAPTURE_FOCUS_WORLD }, sessionId).catch(() => log("captura:binding"));
    client
      .send("Page.addScriptToEvaluateOnNewDocument", { source: FOCUS_SCRIPT, worldName: CAPTURE_FOCUS_WORLD, runImmediately: true }, sessionId)
      .catch(() => log("captura:focusScript"));
    client.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId).catch(() => log("captura:focusEmulation"));
    const collector = createResourceCollector(client, sessionId).catch(() => {
      log("captura:network");
      return null;
    });
    navigation.set(sessionId, trackHeadedNavigation(client, sessionId, str(info.url), emit, () => {
      if (activeSession === sessionId) invalidate();
    }));
    tabs.add({ targetId, sessionId, url: str(info.url), collector });
    emit();
  };

  const dropTab = (targetId: string) => {
    const tab = tabs.remove(targetId);
    if (!tab) return;
    navigation.get(tab.sessionId)?.dispose();
    navigation.delete(tab.sessionId);
    void tab.collector.then((c) => c?.dispose());
    emit();
    // Cero pestañas: el proceso sigue vivo en macOS, así que se mata el grupo.
    if (tabs.size() === 0 && browser && !browser.ending) void teardown("closed");
  };

  /** `lastUrl` = la de la pestaña objetivo, si es http(s). */
  const noteLastUrl = () => {
    const tab = tabs.target();
    const last = tab ? lastUrlOf(tab.url) : null;
    if (last) lastUrl = last;
  };

  const onInfoChanged = (p: CdpParams) => {
    const info = rec(p.targetInfo);
    const targetId = str(info.targetId);
    if (!tabs.byTarget(targetId)) return;
    const url = str(info.url);
    // Solo la pestaña objetivo (la que ve la barra) cuenta: una de fondo que se redirige sola no cambia ni el aviso
    // de bloqueo ni la última página.
    if (tabs.navigated(targetId, url) && tabs.target()?.targetId === targetId) {
      blocked = undefined;
      noteLastUrl();
    }
    emit();
  };

  /** Cierra el navegador (idempotente). `next` = estado al terminar. */
  function teardown(next: "closed" | "crashed"): Promise<void> {
    if (closing) return closing;
    const b = browser;
    if (!b) {
      if (state !== next && state !== "closed") setState(next);
      return Promise.resolve();
    }
    b.ending = true;
    if (running) {
      running.died = true;
      running.ctrl.abort(new CaptureError("closedDuring"));
    }
    closing = (async () => {
      const remember = b.persistent && options.settings.get().remember;
      for (const off of b.off) off();
      b.net?.dispose();
      for (const t of tabs.all()) void t.collector.then((c) => c?.dispose());
      for (const monitor of navigation.values()) monitor.dispose();
      navigation.clear();
      tabs.clear();
      // Primero el cierre ordenado (Chrome guarda cookies y estado del perfil); el `kill` queda de respaldo.
      await closeBrowser(b);
      b.client.close();
      await b.proc.kill().catch(() => log("captura:kill"));
      await b.lock?.release().catch(() => {});
      try {
        if (remember && lastUrl) await writeLastUrl(privateDir, lastUrl);
        else await removeLastUrl(privateDir);
      } catch {
        log("captura:lastUrl");
      }
      lastUrl = null;
      browser = null;
      setState(next);
    })().finally(() => {
      closing = null;
    });
    return closing;
  }

  async function start(): Promise<void> {
    if (!options.chromePath) throw new CaptureError("chromeMissing");
    const remember = options.settings.get().remember === true;
    let lock: ProfileLock | null = null;
    let profile: string;
    try {
      if (remember) {
        lock = await lockProfile(privateDir, { instanceId: options.instanceId ?? null });
        profile = await ensureProfile(privateDir);
      } else {
        profile = await tempProfile();
      }
    } catch (e) {
      await lock?.release().catch(() => {});
      if (e instanceof CaptureError) throw e;
      log("captura:perfil");
      throw new CaptureError("closedDuring");
    }
    const initial = remember ? await readLastUrl(privateDir) : null;
    lastUrl = initial;

    let proc: HeadedChromeProcess;
    try {
      proc = await launch({
        chromePath: options.chromePath,
        size: CAPTURE_WINDOW,
        profile,
        persistent: remember,
        ...(options.headlessForTests ? { headlessForTests: true } : {}),
      });
    } catch {
      await lock?.release().catch(() => {});
      log("captura:launch");
      throw new CaptureError("chromeMissing");
    }

    let b!: Browser;
    const client = createRawCdp(proc.input, proc.output, {
      onFatal: (e: CdpClosedError) => {
        log(`captura:cdp:${e.reason}`);
        if (!b || b.ending) return;
        if (e.reason !== "closed") return void teardown("crashed");
        // Pipe cerrado: suele ser que el proceso sale. Su código decide `closed` (0) o `crashed`.
        void Promise.race([proc.exited, new Promise<null>((r) => setTimeout(() => r(null), EXIT_GRACE_MS).unref?.())]).then((exit) => {
          if (browser !== b || b.ending) return;
          void teardown(exit && exit.code === 0 && exit.signal === null ? "closed" : "crashed");
        });
      },
    });
    let firstTabSeen!: () => void;
    b = {
      proc,
      client,
      persistent: remember,
      lock,
      net: null,
      off: [],
      firstTab: new Promise<void>((r) => (firstTabSeen = r)),
      ending: false,
    };
    browser = b;
    void proc.exited.then((exit: HeadedExit) => {
      if (browser !== b || b.ending) return;
      const clean = exit.code === 0 && exit.signal === null;
      log(clean ? "captura:salida" : "captura:crashed");
      void teardown(clean ? "closed" : "crashed");
    });

    b.off.push(
      client.on("Target.attachedToTarget", (p, sid) => {
        onAttached(b, p, sid);
        if (tabs.size() > 0) firstTabSeen();
      }),
      client.on("Target.detachedFromTarget", (p, sid) => {
        if (sid) return;
        const tab = tabs.bySession(str(p.sessionId));
        if (tab) dropTab(tab.targetId);
      }),
      client.on("Target.targetDestroyed", (p) => dropTab(str(p.targetId))),
      client.on("Target.targetInfoChanged", onInfoChanged),
      client.on("Runtime.bindingCalled", (p, sid) => {
        if (str(p.name) !== CAPTURE_FOCUS_BINDING || !sid) return;
        const tab = tabs.bySession(sid);
        if (!tab) return;
        tabs.activate(tab.targetId);
        noteLastUrl();
        emit();
      }),
    );

    const deadline = new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new CaptureError("closedDuring")), HEADED_LAUNCH_MS);
      t.unref?.();
      void proc.exited.then(() => {
        clearTimeout(t);
        reject(new CaptureError("closedDuring"));
      });
    });
    deadline.catch(() => {});
    const step = <T>(p: Promise<T>) => Promise.race([p, deadline]);
    try {
      await step(client.send("Browser.getVersion"));
      // Sin descargas (como 025 y D13).
      await step(client.send("Browser.setDownloadBehavior", { behavior: "deny" }));
      await step(client.send("Target.setDiscoverTargets", { discover: true }));
      b.net = await step(
        attachLiveNet(
          client,
          { javPorts: options.javPorts, ownIps: options.ownIps },
          {
            lookup: options.lookup,
            onBlock: (kind) => {
              if (running) running.blocks += 1;
              if (state !== "open") return;
              blocked = kind;
              emit();
            },
            log,
          },
        ),
      );
      if (tabs.size() === 0) {
        await step(client.send("Target.createTarget", { url: "about:blank" }));
        await step(Promise.race([b.firstTab, new Promise<void>((r) => setTimeout(r, 2000).unref?.())]));
      }
      const first = tabs.target();
      if (!first) throw new CaptureError("closedDuring");
      if (initial) {
        // La navegación la inicia la persona (su última página): `liveNet` la decide como tal.
        client.send("Page.navigate", { url: initial }, first.sessionId).catch(() => log("captura:lastUrlNav"));
      }
    } catch (e) {
      log("captura:arranque");
      b.ending = true;
      for (const off of b.off) off();
      b.net?.dispose();
      for (const t of tabs.all()) void t.collector.then((c) => c?.dispose());
      for (const monitor of navigation.values()) monitor.dispose();
      navigation.clear();
      tabs.clear();
      client.close();
      await proc.kill().catch(() => {});
      await lock?.release().catch(() => {});
      if (browser === b) browser = null;
      throw e instanceof CaptureError ? e : new CaptureError("closedDuring");
    }
  }

  async function open(who: symbol): Promise<void> {
    if (disposed) throw new CaptureError("closedDuring");
    if (owner !== null && owner !== who) throw new CaptureError("otherOwner");
    // Dueño nuevo (no reabre tras un cierre o un fallo): si el arranque falla, se libera para que otro socket pueda
    // abrir. Quien ya era dueño (su navegador se cayó) lo sigue siendo: su barra ofrece «Abrir de nuevo».
    const fresh = owner === null;
    owner = who;
    if (closing) await closing;
    if (opening) return opening;
    if (browser && state === "open") return;
    setState("opening");
    opening = (async () => {
      let started = false;
      try {
        await start();
        started = true;
        if (owner !== who || disposed) {
          // El dueño se fue mientras arrancaba: no se deja un navegador sin dueño.
          await teardown("closed");
          throw new CaptureError("closedDuring");
        }
        const b = browser;
        if (!b || b.ending) {
          // Chrome murió (o se está cerrando) justo al terminar el arranque: nunca `open` sin navegador.
          if (closing) await closing;
          throw new CaptureError("closedDuring");
        }
        setState("open");
      } catch (e) {
        if (!started && fresh && owner === who) owner = null;
        if (state === "opening") setState(e instanceof CaptureError && e.code === "closedDuring" ? "crashed" : "closed");
        throw e;
      }
    })().finally(() => {
      opening = null;
    });
    return opening;
  }

  async function stop(): Promise<void> {
    if (opening) await opening.catch(() => {});
    await teardown("closed");
  }

  function captureGuard(who: symbol) {
    const generation = sourceGeneration;
    const b = browser;
    const tab = tabs.target();
    const verify = () => {
      if (owner !== who) throw new CaptureError("notOwner");
      if (state !== "open" || !b || b !== browser || b.ending || !tab) throw new CaptureError("noPage");
      if (generation !== sourceGeneration || tab !== tabs.target()) throw new CaptureError("canceled");
      if (schemeOf(tab.url) !== "http") throw new CaptureError(schemeOf(tab.url) === "blank" ? "noPage" : "notHttp");
      const ready = navigation.get(tab.sessionId)?.state();
      if (!ready || ready.phase === "failed" || ready.phase === "loading") throw new CaptureError("noPage");
    };
    verify();
    const ready = navigation.get(tab!.sessionId)!.state();
    if (!ready.usable || !["ready", "partial", "stopped"].includes(ready.phase)) throw new CaptureError("noPage");
    return verify;
  }

  async function take(who: symbol, req: LiveCaptureRequest, hooks: LiveCaptureHooks): Promise<LiveCaptureResult> {
    if (owner === null || owner !== who) throw new CaptureError("notOwner");
    if (running) throw new CaptureError("busy");
    const b = browser;
    if (!b || state !== "open" || b.ending) throw new CaptureError("noPage");
    const tab = tabs.target();
    if (!tab) throw new CaptureError("noPage");
    const verify = captureGuard(who);
    hooks.signal.throwIfAborted();

    const ctrl = new AbortController();
    const run = { ctrl, died: false, blocks: 0 };
    running = run;
    const onAbort = () => ctrl.abort(hooks.signal.reason ?? new CaptureError("canceled"));
    hooks.signal.addEventListener("abort", onAbort, { once: true });
    let job: SnapshotDecoderJob | null = null;
    try {
      // El hilo del decodificador arranca en paralelo con la preparación de la pestaña.
      try {
        job = decoderPool.start(ctrl.signal);
      } catch {
        job = null;
      }
      const { client } = b;
      const sid = tab.sessionId;
      const guard = <T>(p: Promise<T>): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          p.catch(() => {});
          if (ctrl.signal.aborted) return reject(ctrl.signal.reason);
          const stopIt = () => reject(ctrl.signal.reason);
          ctrl.signal.addEventListener("abort", stopIt, { once: true });
          p.then(
            (v) => (ctrl.signal.removeEventListener("abort", stopIt), resolve(v)),
            (e: unknown) => (ctrl.signal.removeEventListener("abort", stopIt), reject(e)),
          );
        });
      if (!(await guard(navigation.get(sid)!.currentSample()))) throw new CaptureError("noPage");
      verify();
      const frames = await guard(client.send("Page.getFrameTree", {}, sid));
      const frameId = str(rec(rec(frames.frameTree).frame).id);
      if (!frameId) throw new CaptureError("convert");
      const world = await guard(client.send("Page.createIsolatedWorld", { frameId, worldName: CAPTURE_WORLD, grantUniveralAccess: false }, sid));
      const contextId = typeof world.executionContextId === "number" ? world.executionContextId : 0;
      if (!contextId) throw new CaptureError("convert");

      const live = await captureLive(client, { sessionId: sid, contextId }, job, req, {
        signal: ctrl.signal,
        onGhost: hooks.onGhost,
        onStep: hooks.onStep,
        onPageProgress: hooks.onPageProgress,
        log,
      });
      hooks.onStep("convert");
      const collector = await guard(tab.collector);
      const res = collector
        ? await collectLiveResources(collector, live.v2.extras, { signal: ctrl.signal, frameId, tree: live.v2.tree })
        : { images: new Map(), fonts: [], notes: [] as CaptureWarningCode[], warnings: [] };
      ctrl.signal.throwIfAborted();
      verify();
      return {
        tree: live.v2.tree,
        extras: live.v2.extras,
        images: res.images,
        fonts: res.fonts,
        host: hostOf(tab.url),
        viewport: live.viewport,
        blocked: run.blocks,
        notes: [...new Set([...live.notes, ...res.notes])],
        ...(res.warnings.length ? { resourceWarnings: res.warnings } : {}),
        ...(live.page ? { page: live.page } : {}),
      };
    } catch (e) {
      if (run.died || (e instanceof CdpClosedError && e.reason !== "tooBig")) throw new CaptureError("closedDuring");
      if (hooks.signal.aborted) throw hooks.signal.reason ?? new CaptureError("canceled");
      if (e instanceof CaptureError) throw e;
      if (e instanceof CdpClosedError) throw new CaptureError("tooComplex");
      log("captura:take");
      throw new CaptureError("convert");
    } finally {
      hooks.signal.removeEventListener("abort", onAbort);
      if (running === run) running = null;
      await job?.close().catch(() => {});
    }
  }

  const session: HeadedCaptureSession = {
    kind: "headed",
    captureGuard,
    view,
    owner: () => owner,
    open,
    async close(who) {
      if (owner === null || owner !== who) throw new CaptureError("notOwner");
      owner = null;
      await stop();
    },
    async release(who) {
      if (owner === null || owner !== who) return;
      owner = null;
      await stop();
    },
    take,
    async clearData(who) {
      if (owner !== null && owner !== who) throw new CaptureError("otherOwner");
      // Primero se cierra el navegador (el perfil no se borra con Chrome escribiendo en él).
      await stop();
      if (closing) await closing;
      await clearProfile(privateDir, { instanceId: options.instanceId ?? null }).catch((e: unknown) => {
        if (e instanceof CaptureError) throw e;
        log("captura:clearProfile");
        throw new CaptureError("convert");
      });
      await removeLastUrl(privateDir).catch(() => log("captura:lastUrl"));
      if (who !== null && owner === who) owner = null;
    },
    onView(fn) {
      viewers.add(fn);
      return () => viewers.delete(fn);
    },
    async dispose() {
      disposed = true;
      owner = null;
      await stop();
      viewers.clear();
    },
  };
  if (options.headlessForTests) {
    session.testClient = () => {
      const tab = state === "open" ? tabs.target() : null;
      return browser && tab ? { client: browser.client, sessionId: tab.sessionId } : null;
    };
  }
  return session;
}
