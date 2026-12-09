// Sesión del navegador de captura (spec 066 · F2-T7) con el Chrome falso «con ventana»: dueño único, candado del
// perfil, grupo de procesos, estados (`closed`, `crashed`), pestaña objetivo, emulación de foco al adjuntar,
// `capture-last.json` y canarios fuera de la vista y del registro. Sin Chrome real ni red.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runInNewContext } from "node:vm";
import type { CaptureBrowserState } from "../../../src/core/editorProtocol.ts";
import { CAPTURE_PROFILE_DIR, CAPTURE_PROFILE_LOCK } from "../../../src/server/web/captureProfile.ts";
import { CaptureError, type LiveCaptureHooks } from "../../../src/server/web/captureSource.ts";
import { CAPTURE_FOCUS_BINDING, createTabRegistry, FOCUS_SCRIPT, lastUrlOf, NAV_TRUST_MS, schemeOf, viewUrlOf } from "../../../src/server/web/captureTabs.ts";
import { type HeadedExit, type HeadedLaunchOptions, launchHeadedChrome } from "../../../src/server/web/headedChrome.ts";
import { createDecoderPool } from "../../../src/server/web/decoderPool.ts";
import { BROWSER_CLOSE_MS, CAPTURE_LAST_FILE, createHeadedCaptureSession, type HeadedSessionOptions, readLastUrl } from "../../../src/server/web/headedSource.ts";
import { type FakeHeaded, type FakeScenario, alive, readFakeLog, sendControl, writeFakeChrome } from "./fakeChrome.ts";

const CANARY = "CANARIO-066-T7";
const FORMULARIO = join(import.meta.dirname, "../../fixtures/web-capture/snapshots/formulario.json");
const dir = mkdtempSync(join(tmpdir(), "jav-headed-source-"));
/** Sesiones abiertas: se cierran siempre, aunque una prueba falle antes de su `dispose()` (no deja Chrome vivo). */
const sessions: { dispose(): Promise<void> }[] = [];
after(async () => {
  for (const s of sessions) await s.dispose().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
});
let n = 0;

interface Ctx {
  session: ReturnType<typeof createHeadedCaptureSession>;
  privateDir: string;
  headed: FakeHeaded;
  logs: string[];
  views: CaptureBrowserState[];
  started(): { argv: string[]; env: Record<string, string>; pid: number } | undefined;
  commands(): Array<{ method?: string; params?: Record<string, unknown>; sessionId?: string }>;
}

function setup(scenario: Omit<FakeScenario, "log" | "headed"> & { headed?: Omit<FakeHeaded, "control"> } = {}, extra: Partial<HeadedSessionOptions> & { remember?: boolean } = {}): Ctx {
  n += 1;
  const log = join(dir, `fake-${n}.log`);
  const privateDir = join(dir, `private-${n}`);
  // Como Chrome real, `Browser.close` termina el proceso con 0 (cierre ordenado); `exitOnMethod: ""` lo desactiva.
  const headed: FakeHeaded = {
    control: join(dir, `control-${n}.jsonl`),
    tabs: [{ targetId: "T1", sessionId: "S1", url: `https://example.com/inicio?token=${CANARY}#x` }],
    exitOnMethod: "Browser.close",
    exitCode: 0,
    ...scenario.headed,
  };
  writeFileSync(headed.control, "");
  const path = writeFakeChrome(dir, { elements: 40, snapshotFile: FORMULARIO, ...scenario, log, headed }, `fake-${n}.mjs`);
  const logs: string[] = [];
  const views: CaptureBrowserState[] = [];
  const remember = extra.remember ?? true;
  const session = createHeadedCaptureSession({
    chromePath: path,
    privateDir,
    settings: { get: () => ({ remember, engine: "duckduckgo" as const }) },
    javPorts: new Set([4573]),
    ownIps: () => new Set<string>(),
    lookup: async () => ["93.184.216.34"],
    decoderPool: createDecoderPool(),
    log: (code) => logs.push(code),
    ...extra,
  });
  sessions.push(session);
  session.onView((v) => views.push(v.state));
  return {
    session,
    privateDir,
    headed,
    logs,
    views,
    started: () => readFakeLog(log).find((e) => e.start)?.start,
    commands: () => readFakeLog(log).filter((e) => e.method),
  };
}

async function waitFor(fn: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
}

function hooks(signal = new AbortController().signal): LiveCaptureHooks & { ghosts: number; steps: string[] } {
  const h = { signal, ghosts: 0, steps: [] as string[], onStep: (s: string) => void h.steps.push(s), onGhost: () => void (h.ghosts += 1) };
  return h as LiveCaptureHooks & { ghosts: number; steps: string[] };
}

const isCode = (code: string) => (e: unknown) => e instanceof CaptureError && e.code === code;

test("captureTabs: URL de la barra sin query, esquemas y pestaña objetivo = la última activada", () => {
  assert.equal(viewUrlOf(`https://u:p@ejemplo.es:8443/a/b?q=${CANARY}#f`), "ejemplo.es:8443/a/b");
  assert.equal(viewUrlOf("file:///etc/passwd"), null);
  assert.equal(viewUrlOf("about:blank"), null);
  assert.equal(viewUrlOf(`https://x.es/${"a".repeat(900)}`)!.length, 512);
  assert.equal(lastUrlOf(`https://x.es/p?t=${CANARY}`), "https://x.es/p");
  assert.equal(lastUrlOf("https://u:p@x.es/p"), null);
  assert.equal(schemeOf("about:blank"), "blank");
  assert.equal(schemeOf("chrome://settings"), "other");
  assert.equal(schemeOf("http://x.es/"), "http");
  // Reloj quieto: aquí solo cuenta que B nunca tuvo interacción de confianza (la ventana se prueba en la siguiente).
  const reg = createTabRegistry<null>(() => 0);
  reg.add({ targetId: "A", sessionId: "SA", url: "https://a.es/", collector: Promise.resolve(null) });
  reg.add({ targetId: "B", sessionId: "SB", url: "https://b.es/", collector: Promise.resolve(null) });
  assert.equal(reg.target()!.targetId, "B");
  reg.activate("A");
  assert.equal(reg.target()!.targetId, "A");
  assert.equal(reg.navigated("B", "https://b.es/"), false, "misma URL: no activa");
  assert.equal(reg.navigated("B", "https://b.es/otra"), true, "la URL cambió");
  assert.equal(reg.target()!.targetId, "A", "B navegó sola (sin interacción de confianza): no roba el objetivo");
  reg.remove("A");
  assert.equal(reg.target()!.targetId, "B");
});

test("captureTabs: navegar solo activa si ya es la objetivo o hubo interacción de confianza reciente", () => {
  let clock = 1000;
  const reg = createTabRegistry<null>(() => clock);
  reg.add({ targetId: "A", sessionId: "SA", url: "https://a.es/", collector: Promise.resolve(null) });
  reg.add({ targetId: "B", sessionId: "SB", url: "https://b.es/", collector: Promise.resolve(null) });
  reg.activate("A"); // la persona hace clic en A…
  clock += 10;
  reg.activate("B"); // …y enseguida en B
  clock += 10;
  assert.equal(reg.navigated("A", "https://a.es/destino"), true);
  assert.equal(reg.target()!.targetId, "A", "A navega por el clic de hace un momento: se activa");
  reg.activate("B");
  clock += NAV_TRUST_MS + 1;
  assert.equal(reg.navigated("A", "https://a.es/redireccion"), true);
  assert.equal(reg.target()!.targetId, "B", "interacción vieja: la redirección de A no roba el objetivo");
  assert.equal(reg.navigated("B", "https://b.es/2"), true);
  assert.equal(reg.target()!.targetId, "B", "la objetivo sigue siéndolo al navegar");
});

test("FOCUS_SCRIPT: ignora eventos sintéticos (dispatchEvent de la página) y avisa con los de confianza", () => {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const calls: string[] = [];
  let now = 0;
  const sandbox = {
    [CAPTURE_FOCUS_BINDING]: (p: string) => void calls.push(p),
    addEventListener: (type: string, fn: (e: unknown) => void) => void listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    Date: { now: () => now },
  };
  runInNewContext(FOCUS_SCRIPT, sandbox);
  const fire = (type: string, isTrusted: boolean) => {
    now += 1000;
    for (const fn of listeners.get(type) ?? []) fn({ type, isTrusted });
  };
  for (const type of ["focus", "pointerdown", "keydown"]) fire(type, false);
  assert.equal(calls.length, 0, "un evento sintético activó la pestaña");
  for (const type of ["focus", "pointerdown", "keydown"]) fire(type, true);
  assert.equal(calls.length, 3);
});

test("open: con ventana (sin --headless), 1440 × 900, descargas denegadas y vista sin query", async () => {
  const c = setup();
  const me = Symbol("dueño");
  await c.session.open(me);
  const start = c.started()!;
  assert.equal(start.argv.some((a) => a.startsWith("--headless")), false);
  assert.ok(start.argv.includes("--window-size=1440,900"));
  assert.ok(start.argv.includes(`--user-data-dir=${join(c.privateDir, CAPTURE_PROFILE_DIR)}`));
  const download = c.commands().find((x) => x.method === "Browser.setDownloadBehavior");
  assert.deepEqual(download?.params, { behavior: "deny" });
  const v = c.session.view();
  assert.equal(v.state, "open");
  assert.equal(v.url, "example.com/inicio");
  assert.ok(!JSON.stringify(v).includes(CANARY));
  assert.equal(c.session.owner(), me);
  assert.equal("testClient" in c.session, false, "sin headlessForTests no existe testClient");
  await c.session.close(me);
  assert.equal(c.session.view().state, "closed");
  assert.equal(c.session.owner(), null);
  assert.equal(alive(start.pid), false);
});

test("segundo open desde otro dueño → otherOwner; close desde otro → notOwner", async () => {
  const c = setup();
  const a = Symbol("a");
  const b = Symbol("b");
  await c.session.open(a);
  await assert.rejects(c.session.open(b), isCode("otherOwner"));
  await assert.rejects(c.session.close(b), isCode("notOwner"));
  await assert.rejects(c.session.take(b, { region: "viewport" }, hooks()), isCode("notOwner"));
  await c.session.release(b); // no hace nada
  assert.equal(c.session.view().state, "open");
  await c.session.open(a); // el mismo dueño: no relanza
  assert.equal(c.commands().filter((x) => x.method === "Browser.getVersion").length, 1);
  await c.session.dispose();
});

test("candado del perfil de otra instancia viva → profileLocked sin lanzar Chrome", async () => {
  const c = setup();
  const { mkdirSync } = await import("node:fs");
  mkdirSync(c.privateDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(c.privateDir, CAPTURE_PROFILE_LOCK), JSON.stringify({ pid: process.ppid, instance: "otra", token: "t" }));
  await assert.rejects(c.session.open(Symbol("a")), isCode("profileLocked"));
  assert.equal(c.started(), undefined, "no se lanzó Chrome");
  assert.equal(c.session.view().state, "closed");
  assert.equal(c.session.owner(), null, "el arranque falló: el socket no queda dueño sin navegador");
  await assert.rejects(c.session.open(Symbol("b")), isCode("profileLocked"), "otro socket puede intentarlo (no otherOwner)");
  await c.session.dispose();
});

test("open sin Chrome (chromeMissing) libera al dueño; tras una caída el dueño se conserva aunque reabrir falle", async () => {
  const missing = setup({}, { chromePath: null });
  await assert.rejects(missing.session.open(Symbol("a")), isCode("chromeMissing"));
  assert.equal(missing.session.owner(), null);
  await missing.session.dispose();

  // Perfil inválido (la carpeta privada es un archivo): falla antes de lanzar Chrome y también libera al dueño.
  const invalid = setup();
  writeFileSync(invalid.privateDir, "no soy una carpeta");
  await assert.rejects(invalid.session.open(Symbol("a")), isCode("closedDuring"));
  assert.equal(invalid.started(), undefined, "no se lanzó Chrome");
  assert.equal(invalid.session.owner(), null, "perfil inválido: el socket no queda dueño sin navegador");
  await invalid.session.dispose();

  const c = setup();
  const me = Symbol("a");
  await c.session.open(me);
  sendControl(c.headed, { do: "exit", code: 5 });
  await waitFor(() => c.views.at(-1) === "crashed");
  assert.equal(c.session.view().state, "crashed");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(c.privateDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(c.privateDir, CAPTURE_PROFILE_LOCK), JSON.stringify({ pid: process.ppid, instance: "otra", token: "t" }));
  await assert.rejects(c.session.open(me), isCode("profileLocked"));
  assert.equal(c.session.owner(), me, "quien ya era dueño (navegador previo caído) lo sigue siendo");
  await c.session.dispose();
});

test("Chrome muere justo al terminar el arranque → open lanza closedDuring y nunca queda «open» sin navegador", async () => {
  const c = setup(
    {},
    {
      // Adelanta la salida al instante en que se envía la navegación a la última página (lo último del arranque).
      launch: async (o) => {
        const proc = await launchHeadedChrome(o);
        let fire!: (e: HeadedExit) => void;
        const exited = new Promise<HeadedExit>((r) => (fire = r));
        void proc.exited.then((e) => fire(e));
        const input = proc.input as unknown as { write: (...a: unknown[]) => boolean };
        const write = input.write.bind(proc.input);
        input.write = (...a: unknown[]) => {
          if (String(a[0]).includes('"Page.navigate"')) fire({ code: 9, signal: null });
          return write(...a);
        };
        return { ...proc, exited };
      },
    },
  );
  const { mkdirSync } = await import("node:fs");
  mkdirSync(c.privateDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(c.privateDir, CAPTURE_LAST_FILE), JSON.stringify({ v: 1, url: "https://example.com/ultima" }), { mode: 0o600 });
  const me = Symbol("a");
  await assert.rejects(c.session.open(me), isCode("closedDuring"));
  assert.equal(c.session.view().state, "crashed");
  assert.equal(c.views.includes("open"), false, "se anunció «open» con el navegador muerto");
  assert.equal(c.session.owner(), me, "el navegador llegó a existir: el dueño se conserva");
  await c.session.dispose();
});

test("release mata el grupo de procesos (nieto incluido) y es idempotente", async () => {
  const c = setup({ grandchild: true });
  const me = Symbol("a");
  await c.session.open(me);
  const log = () => readFakeLog(join(dir, `fake-${n}.log`));
  await waitFor(() => log().some((e) => e.grandchild));
  const start = c.started()!;
  const grandchild = log().find((e) => e.grandchild)!.grandchild!;
  assert.ok(alive(grandchild));
  await c.session.release(me);
  await c.session.release(me);
  assert.equal(alive(start.pid), false);
  await waitFor(() => !alive(grandchild), 2000);
  assert.equal(alive(grandchild), false, "el nieto sigue vivo: no se mató el grupo");
  assert.equal(c.session.owner(), null);
});

test("Emulation.setFocusEmulationEnabled al adjuntar cada pestaña (también las nuevas), antes de reanudarla y nunca en take", async () => {
  const c = setup();
  const me = Symbol("a");
  await c.session.open(me);
  sendControl(c.headed, { do: "newTab", targetId: "T2", sessionId: "S2", url: "https://example.com/dos" });
  sendControl(c.headed, { do: "worker", parent: "S2", targetId: "W1", sessionId: "SW1" });
  await waitFor(() => c.commands().some((x) => x.method === "Runtime.runIfWaitingForDebugger" && x.sessionId === "S2"));
  const cmds = c.commands();
  for (const sid of ["S1", "S2"]) {
    const focus = cmds.findIndex((x) => x.method === "Emulation.setFocusEmulationEnabled" && x.sessionId === sid);
    const resume = cmds.findIndex((x) => x.method === "Runtime.runIfWaitingForDebugger" && x.sessionId === sid);
    assert.ok(focus >= 0, `sin emulación de foco en ${sid}`);
    assert.deepEqual(cmds[focus]!.params, { enabled: true });
    assert.ok(focus < resume, `la emulación de foco de ${sid} llega después de reanudarla`);
    assert.ok(cmds.some((x) => x.method === "Network.enable" && x.sessionId === sid), `sin recogida de recursos en ${sid}`);
  }
  assert.equal(cmds.some((x) => x.method === "Emulation.setFocusEmulationEnabled" && x.sessionId === "SW1"), false, "un worker no es una pestaña");
  const before = cmds.filter((x) => x.method === "Emulation.setFocusEmulationEnabled").length;
  await waitFor(() => c.session.view().readiness?.phase === "ready");
  await c.session.take(me, { region: "viewport" }, hooks());
  assert.equal(c.commands().filter((x) => x.method === "Emulation.setFocusEmulationEnabled").length, before, "take no toca el foco");
  await c.session.dispose();
});

test("pestaña objetivo = la última activada (foco del mundo aislado), sin mirar visibilityState", async () => {
  const c = setup();
  const me = Symbol("a");
  await c.session.open(me);
  sendControl(c.headed, { do: "newTab", targetId: "T2", sessionId: "S2", url: "https://otra.example/dos" });
  await waitFor(() => c.session.view().url === "otra.example/dos");
  // La persona vuelve a la primera pestaña: aviso de foco desde el mundo aislado de S1.
  sendControl(c.headed, { do: "focus", sessionId: "S1" });
  await waitFor(() => c.session.view().url === "example.com/inicio");
  // Un aviso con otro nombre (la página no puede llamar al binding, pero por si acaso) no cuenta.
  sendControl(c.headed, { do: "focus", sessionId: "S2", name: "otraCosa" });
  await new Promise((r) => setTimeout(r, 60));
  await waitFor(() => c.session.view().readiness?.phase === "ready");
  const result = await c.session.take(me, { region: "viewport" }, hooks());
  assert.equal(result.host, "example.com");
  const snap = c.commands().find((x) => x.method === "DOMSnapshot.captureSnapshot");
  assert.equal(snap?.sessionId, "S1");
  const all = JSON.stringify(c.commands());
  assert.ok(!all.includes("visibilityState"), "se consultó visibilityState");
  await c.session.dispose();
});

test("pestaña de fondo que navega sola (redirección) con todas «hidden»: no roba el objetivo ni la última página", async () => {
  const c = setup();
  const me = Symbol("a");
  await c.session.open(me);
  sendControl(c.headed, { do: "newTab", targetId: "T2", sessionId: "S2", url: "https://otra.example/dos" });
  await waitFor(() => c.session.view().url === "otra.example/dos");
  // T1 (de fondo, sin foco ni interacción) se redirige sola; nada mira visibilityState (en macOS todas son «hidden»).
  sendControl(c.headed, { do: "navigate", targetId: "T1", url: `https://example.com/redirigida?t=${CANARY}` });
  // Una navegación posterior de T2 garantiza que el evento de T1 ya se procesó.
  sendControl(c.headed, { do: "navigate", targetId: "T2", url: "https://otra.example/tres" });
  await waitFor(() => c.session.view().url === "otra.example/tres");
  assert.equal(c.session.view().url, "otra.example/tres");
  await waitFor(() => c.session.view().readiness?.phase === "ready");
  const result = await c.session.take(me, { region: "viewport" }, hooks());
  assert.equal(result.host, "otra.example");
  assert.equal(c.commands().find((x) => x.method === "DOMSnapshot.captureSnapshot")?.sessionId, "S2");
  // La pestaña de fondo vuelve a redirigirse justo antes de cerrar: tampoco va a capture-last.json.
  sendControl(c.headed, { do: "navigate", targetId: "T1", url: "https://example.com/otra-vez" });
  await waitFor(() => readFakeLog(join(dir, `fake-${n}.log`)).filter((e) => e.control === "navigate").length >= 3);
  await new Promise((r) => setTimeout(r, 60));
  await c.session.close(me);
  assert.equal(await readLastUrl(c.privateDir), "https://otra.example/tres");
  assert.ok(!JSON.stringify(c.commands()).includes("visibilityState"));
});

test("take: resultado sin canario, fantasma antes de convertir y nada del snapshot ni del ayudante en el registro", async () => {
  const helper = JSON.stringify({ v: 1, svg: [], backdrop: [], faces: [], missing: 0, x: CANARY });
  const c = setup({ helper });
  const me = Symbol("a");
  await c.session.open(me);
  const h = hooks();
  await waitFor(() => c.session.view().readiness?.phase === "ready");
  const result = await c.session.take(me, { region: "viewport" }, h);
  assert.equal(h.ghosts, 1);
  assert.deepEqual(h.steps, ["snapshot", "convert"]);
  assert.equal(result.host, "example.com");
  assert.deepEqual(result.viewport, { w: 1440, h: 900, dpr: 1 });
  assert.ok(result.tree.root);
  assert.ok(!JSON.stringify({ host: result.host, notes: result.notes, blocked: result.blocked }).includes(CANARY));
  await c.session.dispose();
  for (const line of c.logs) assert.ok(!line.includes(CANARY), `canario en el registro: ${line}`);
  for (const line of c.logs) assert.match(line, /^[\w:.-]+$/, "el registro solo lleva códigos");
});

test("take: noPage en about:blank, notHttp fuera de http(s) y dos a la vez → busy", async () => {
  const c = setup({ hangSnapshot: true, headed: { tabs: [{ targetId: "T1", sessionId: "S1", url: "about:blank" }] } });
  const me = Symbol("a");
  await c.session.open(me);
  await assert.rejects(c.session.take(me, { region: "viewport" }, hooks()), isCode("noPage"));
  sendControl(c.headed, { do: "navigate", targetId: "T1", url: "chrome://settings" });
  await waitFor(() => c.session.view().url === null && c.commands().length > 0);
  await new Promise((r) => setTimeout(r, 60));
  await assert.rejects(c.session.take(me, { region: "viewport" }, hooks()), isCode("notHttp"));
  sendControl(c.headed, { do: "navigate", targetId: "T1", url: "https://example.com/x" });
  await waitFor(() => c.session.view().url === "example.com/x");
  const ctrl = new AbortController();
  await waitFor(() => c.session.view().readiness?.phase === "ready");
  const first = c.session.take(me, { region: "viewport" }, hooks(ctrl.signal));
  first.catch(() => {});
  await waitFor(() => c.commands().some((x) => x.method === "DOMSnapshot.captureSnapshot"));
  await assert.rejects(c.session.take(me, { region: "viewport" }, hooks()), isCode("busy"));
  ctrl.abort(new CaptureError("canceled"));
  await assert.rejects(first, isCode("canceled"));
  await c.session.dispose();
});

test("salida de Chrome durante take → closedDuring y estado crashed", async () => {
  const c = setup({ headed: { exitOnMethod: "DOMSnapshot.captureSnapshot", exitCode: 9 } });
  const me = Symbol("a");
  await c.session.open(me);
  await waitFor(() => c.session.view().readiness?.phase === "ready");
  await assert.rejects(c.session.take(me, { region: "viewport" }, hooks()), isCode("closedDuring"));
  await waitFor(() => c.session.view().state === "crashed");
  assert.equal(c.session.view().state, "crashed");
  assert.equal(c.session.owner(), me, "el dueño sigue: su barra ofrece «Abrir de nuevo»");
  await c.session.dispose();
});

test("salida con código ≠ 0 → crashed; con 0 → closed; sin relanzar", async () => {
  for (const [code, expected] of [[5, "crashed"], [0, "closed"]] as const) {
    const c = setup();
    const me = Symbol("a");
    await c.session.open(me);
    const start = c.started()!;
    sendControl(c.headed, { do: "exit", code });
    await waitFor(() => c.session.view().state !== "open");
    await waitFor(() => c.views.at(-1) === expected, 3000);
    assert.equal(c.session.view().state, expected);
    assert.equal(alive(start.pid), false);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(c.commands().filter((x) => x.method === "Browser.getVersion").length, 1, "se relanzó");
    await c.session.dispose();
  }
});

test("última pestaña cerrada → closed y grupo muerto (sin relanzar)", async () => {
  const c = setup({ grandchild: true });
  const me = Symbol("a");
  await c.session.open(me);
  const log = () => readFakeLog(join(dir, `fake-${n}.log`));
  await waitFor(() => log().some((e) => e.grandchild));
  const start = c.started()!;
  const grandchild = log().find((e) => e.grandchild)!.grandchild!;
  sendControl(c.headed, { do: "destroy", targetId: "T1", sessionId: "S1" });
  await waitFor(() => c.session.view().state === "closed");
  assert.equal(c.session.view().state, "closed");
  await waitFor(() => !alive(start.pid) && !alive(grandchild), 3000);
  assert.equal(alive(start.pid), false);
  assert.equal(alive(grandchild), false);
  await c.session.dispose();
});

test("remember: capture-last.json con origen + ruta (0600) y se abre en la próxima apertura", async () => {
  const c = setup();
  const me = Symbol("a");
  await c.session.open(me);
  sendControl(c.headed, { do: "navigate", targetId: "T1", url: `https://example.com/panel/ventas?token=${CANARY}#tab` });
  await waitFor(() => c.session.view().url === "example.com/panel/ventas");
  await c.session.close(me);
  const file = join(c.privateDir, CAPTURE_LAST_FILE);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(file, "utf8").includes(CANARY));
  assert.equal(await readLastUrl(c.privateDir), "https://example.com/panel/ventas");
  await c.session.open(me);
  await waitFor(() => c.commands().some((x) => x.method === "Page.navigate"));
  const nav = c.commands().find((x) => x.method === "Page.navigate");
  assert.equal(nav?.params?.url, "https://example.com/panel/ventas");
  await c.session.dispose();
});

test("remember: false → perfil temporal borrado al cerrar y sin capture-last.json", async () => {
  const c = setup({}, { remember: false });
  const { mkdirSync } = await import("node:fs");
  mkdirSync(c.privateDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(c.privateDir, CAPTURE_LAST_FILE), JSON.stringify({ v: 1, url: "https://viejo.example/" }), { mode: 0o600 });
  const me = Symbol("a");
  await c.session.open(me);
  const profile = c.started()!.argv.find((a) => a.startsWith("--user-data-dir="))!.slice("--user-data-dir=".length);
  assert.notEqual(profile, join(c.privateDir, CAPTURE_PROFILE_DIR));
  assert.ok(existsSync(profile));
  assert.equal(c.commands().some((x) => x.method === "Page.navigate"), false, "sin remember no se abre la última página");
  sendControl(c.headed, { do: "navigate", targetId: "T1", url: "https://example.com/x" });
  await waitFor(() => c.session.view().url === "example.com/x");
  await c.session.close(me);
  assert.equal(existsSync(profile), false, "el perfil temporal se borra siempre");
  assert.equal(existsSync(join(c.privateDir, CAPTURE_LAST_FILE)), false);
  assert.equal(existsSync(join(c.privateDir, CAPTURE_PROFILE_LOCK)), false);
});

test("clearData con el navegador abierto: lo cierra antes de borrar el perfil y borra capture-last.json", async () => {
  const c = setup();
  const me = Symbol("a");
  await c.session.open(me);
  const start = c.started()!;
  const profile = join(c.privateDir, CAPTURE_PROFILE_DIR);
  writeFileSync(join(profile, "Cookies"), "secreto");
  sendControl(c.headed, { do: "navigate", targetId: "T1", url: "https://example.com/x" });
  await waitFor(() => c.session.view().url === "example.com/x");
  await assert.rejects(c.session.clearData(Symbol("otro")), isCode("otherOwner"));
  assert.equal(c.session.view().state, "open");
  await c.session.clearData(me);
  assert.equal(alive(start.pid), false, "Chrome seguía vivo al borrar");
  assert.equal(c.session.view().state, "closed");
  assert.deepEqual(readdirSync(profile), [], "el perfil no quedó vacío");
  assert.equal(existsSync(join(c.privateDir, CAPTURE_LAST_FILE)), false);
  await c.session.clearData(null); // sin dueño: permitido
});

test("headlessForTests: testClient da el CDP de la pestaña objetivo (y --headless solo entonces)", async () => {
  const c = setup({}, { headlessForTests: true });
  const me = Symbol("a");
  assert.equal(c.session.testClient?.(), null);
  await c.session.open(me);
  assert.ok(c.started()!.argv.some((a) => a.startsWith("--headless")));
  const handle = c.session.testClient?.();
  assert.equal(handle?.sessionId, "S1");
  await c.session.dispose();
  assert.equal(c.session.testClient?.(), null);
});

/** `launch` real que apunta el orden: cuándo se pide el `kill` y cómo salió el proceso (código o señal). */
function tracedLaunch() {
  const events: string[] = [];
  let exit: HeadedExit | null = null;
  const launch = async (o: HeadedLaunchOptions) => {
    const proc = await launchHeadedChrome(o);
    void proc.exited.then((e) => {
      exit = e;
      events.push(`exit:${e.code}:${e.signal}`);
    });
    const kill = proc.kill;
    return { ...proc, kill: () => (events.push("kill"), kill()) };
  };
  return { launch, events, exit: () => exit };
}

for (const how of ["close", "release", "clearData", "dispose"] as const) {
  test(`${how} con «Recordar sesiones»: Browser.close llega antes del kill y Chrome sale solo (cookies a disco)`, async () => {
    const t = tracedLaunch();
    const c = setup({}, { launch: t.launch, remember: true });
    const me = Symbol("a");
    await c.session.open(me);
    const start = c.started()!;
    const t0 = Date.now();
    if (how === "dispose") await c.session.dispose();
    else await c.session[how](me);
    assert.ok(Date.now() - t0 < BROWSER_CLOSE_MS, "esperó el tope entero: no hubo cierre ordenado");
    assert.ok(c.commands().some((x) => x.method === "Browser.close"), "sin Browser.close");
    assert.equal(alive(start.pid), false);
    assert.deepEqual(t.exit(), { code: 0, signal: null }, "salió por SIGKILL, no por Browser.close");
    assert.deepEqual(t.events.slice(0, 2), ["exit:0:null", "kill"], "el kill llegó antes de la salida ordenada");
  });
}

test("Chrome que no responde a Browser.close: kill de respaldo dentro del tope", async () => {
  const t = tracedLaunch();
  const c = setup({ headed: { exitOnMethod: "" } }, { launch: t.launch });
  const me = Symbol("a");
  await c.session.open(me);
  const start = c.started()!;
  const t0 = Date.now();
  await c.session.close(me);
  const ms = Date.now() - t0;
  assert.ok(c.commands().some((x) => x.method === "Browser.close"));
  assert.ok(ms >= BROWSER_CLOSE_MS - 50, `no esperó el cierre ordenado (${ms} ms)`);
  assert.ok(ms < BROWSER_CLOSE_MS + 2500, `el kill llegó tarde (${ms} ms)`);
  assert.equal(alive(start.pid), false);
  assert.equal(t.events[0], "kill");
  assert.equal(t.exit()?.signal, "SIGKILL");
  assert.equal(c.session.view().state, "closed");
});

test("una recarga de la misma URL invalida la captura anterior en Chrome con ventana", async () => {
  const c = setup();
  const owner = Symbol("editor");
  await c.session.open(owner);
  await waitFor(() => c.session.view().readiness?.phase === "ready");
  const guard = c.session.captureGuard!(owner);
  const initial = c.session.view().readiness!.generation;
  sendControl(c.headed, { do: "navigate", targetId: "T1", url: c.headed.tabs![0]!.url });
  await waitFor(() => c.session.view().readiness!.generation !== initial);
  assert.throws(guard, isCode("canceled"));
  await c.session.dispose();
});
