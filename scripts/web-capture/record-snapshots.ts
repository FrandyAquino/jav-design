/**
 * Grabador de snapshots (spec 066 · F1-T1). Graba, por fixture de `tests/fixtures/web-capture/manifest.json`, la
 * respuesta cruda de `DOMSnapshot.captureSnapshot` con `SNAPSHOT_CAPTURE_PARAMS` (la misma petición que hará el
 * extractor v2) en `tests/fixtures/web-capture/snapshots/<fixture>.json`. Las pruebas de F1-T8/F1-T9 decodifican
 * esos JSON sin navegador ni red.
 *
 * Mismo recorrido que el importador headless de la fase 1 (§ Fase 1): Chrome aislado (`launchChrome`: headless,
 * CDP por pipe, perfil temporal 0700 borrado siempre, todo el tráfico al sumidero), el binario de
 * `scripts/benchmark/chrome.ts` (nunca el perfil de la persona), el viewport y UA del dispositivo, red solo al
 * servidor de fixtures de F0-T3 (`Fetch.requestPaused` → GET/HEAD a su origen exacto; lo demás se bloquea y se
 * cuenta), espera a `data-capture-ready="1"`, `document.fonts.ready` y el reposo, y `eagerExpression` en el mundo
 * aislado como hace `importer.ts`. **Sin** `scrollTo`: v2 captura la página tal como está.
 *
 * Decisiones grabadas en cada JSON (`meta`):
 * - `tabla` se graba con `filas=80` (no las 2000 del manifiesto). La tarea pedía 100, pero con 100 filas el JSON
 *   pesa 534 764 B (Chrome 158), por encima de los 512 KB por archivo; con 80 cabe con margen. Ver `meta.reductions`.
 * - `estado-vivo` se graba dos veces en la misma pestaña: con el scroll que deja el fixture (500 px) y, tras
 *   `scrollTo(0, 0)` desde el mundo aislado, como `estado-vivo.origen` (para probar que v2 no depende del scroll).
 * - `helper` es `null`: el ayudante (`snapshotHelper.ts`, F1-T6) aún no existe. Cuando exista, este grabador debe
 *   llamarlo con los objetivos del `plan` de F1-T8 y guardar su JSON en `helper` (mismo tope que `RawCapture.helper`).
 * - Contraseñas: los fixtures de prueba no deben contener secretos. Cualquier cadena de `strings` que contenga un
 *   secreto del manifiesto (`secrets`) se sustituye **antes de escribir** por un marcador de la misma longitud
 *   (`RETIRADO` + `#`, ver `redactSecret`) para no mover los `textBoxes`. `meta.redactions` dice dónde aparecía.
 *   El enmascarado real (C2) es del decodificador (F1-T4), que nunca debe depender de este marcador.
 * - Si un archivo pasa de `RECORDING_LIMITS.maxFileBytes`, el grabador falla: la reducción se decide aquí y se
 *   anota en `meta.reductions` (hoy solo `tabla` → 100 filas).
 *
 * Uso: `npx tsx scripts/web-capture/record-snapshots.ts [--fixture dialogo,tabla] [--port 4880] [--out <carpeta>]`.
 * Solo herramienta de desarrollo; nada de aquí entra en el producto.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { WEB_DEVICES, webUserAgent } from "../../src/core/web/devices.ts";
import { SNAPSHOT_CAPTURE_PARAMS, SNAPSHOT_STYLES } from "../../src/core/web/snapshot/snapshotTypes.ts";
import { type CdpClient, type CdpParams, CdpError, createCdp } from "../../src/server/web/cdp.ts";
import { type ChromeProcess, launchChrome } from "../../src/server/web/chrome.ts";
import { eagerExpression } from "../../src/server/web/extract.ts";
import { findChrome } from "../benchmark/chrome.ts";
import { FIXTURE_HOST, FIXTURE_ROOT, type FixtureServer, startFixtureServer } from "./fixtureServer.ts";
import { type ManifestFixture, parseFixtureManifest } from "./runner.ts";

export const SNAPSHOT_RECORDING_DIR = join(FIXTURE_ROOT, "snapshots");
export const SNAPSHOT_RECORDING_FORMAT = "jav-snapshot-recording/1";

export const RECORDING_LIMITS = {
  /** Tope por JSON grabado. */
  maxFileBytes: 512 * 1024,
  /** Tope de todos los JSON juntos. */
  maxTotalBytes: 3 * 1024 * 1024,
  /** Filas de `tabla` al grabar (el manifiesto pide 2000 para los bancos; 100 pasaban de `maxFileBytes`). */
  tableRows: 80,
  /** Mensajes CDP del grabador (un snapshot de fixture pesa < 1 MB; holgado). */
  maxMessage: 32 * 1024 * 1024,
  launchMs: 10_000,
  navMs: 20_000,
  settleMs: 800,
  readyMs: 5000,
  evalMs: 5000,
  snapshotMs: 20_000,
} as const;

/** Prefijo del marcador que sustituye a un secreto (se rellena con `#` hasta su longitud). */
export const REDACTION_PREFIX = "RETIRADO";

/** Forma de cada JSON grabado. `snapshot` es el `result` crudo de `captureSnapshot`, sin tocar salvo secretos. */
export interface SnapshotRecording {
  format: typeof SNAPSHOT_RECORDING_FORMAT;
  meta: {
    /** Nombre de la grabación (`dialogo`, `estado-vivo.origen`…). */
    name: string;
    fixture: string;
    file: string;
    query: string;
    device: string;
    viewport: { w: number; h: number; dpr: number };
    /** Scroll de página en el momento del snapshot. */
    pageScroll: { x: number; y: number };
    chromeVersion: string;
    recordedOn: string;
    params: typeof SNAPSHOT_CAPTURE_PARAMS;
    /** Reducciones respecto al fixture del manifiesto (vacío = ninguna). */
    reductions: string[];
    /** Dónde aparecía cada secreto sustituido (columna → veces); vacío = ninguno. */
    redactions: Record<string, number>;
    /** Peticiones de la página que no iban al servidor de fixtures (bloqueadas). */
    blocked: number;
  };
  snapshot: { documents: unknown[]; strings: string[] };
  /** Respuesta del ayudante (F1-T6/F1-T8); `null` mientras no exista. */
  helper: string | null;
}

/** Marcador de la misma longitud que el secreto (los secretos del manifiesto tienen ≥ 8 caracteres). */
export function redactSecret(secret: string): string {
  if (secret.length < REDACTION_PREFIX.length) throw new Error("secreto demasiado corto para enmascararlo sin mover texto");
  return REDACTION_PREFIX + "#".repeat(secret.length - REDACTION_PREFIX.length);
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as CdpParams) : {});
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const ints = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : []);
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`grabador: ${what} tardó más de ${ms} ms`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

/** Carga una ruta del servidor de fixtures desde este proceso (127.0.0.1, sin proxy ni redirecciones). */
function loadFixture(port: number, path: string, method: "GET" | "HEAD"): Promise<{ status: number; headers: { name: string; value: string }[]; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: FIXTURE_HOST, port, path, method, headers: { host: `${FIXTURE_HOST}:${port}` }, timeout: 10_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const headers: { name: string; value: string }[] = [];
        const type = res.headers["content-type"];
        if (typeof type === "string") headers.push({ name: "content-type", value: type });
        resolve({ status: res.statusCode ?? 502, headers, body: Buffer.concat(chunks) });
      });
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("tiempo agotado")));
    req.on("error", reject);
    req.end();
  });
}

const READY = `document.documentElement.getAttribute("data-capture-ready") === "1"`;
const SETTLE = `document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))`;
const SCROLL = `JSON.stringify({ x: window.scrollX, y: window.scrollY })`;
const TO_ORIGIN = `new Promise((r) => {
  window.scrollTo({ left: 0, top: 0, behavior: "instant" });
  requestAnimationFrame(() => requestAnimationFrame(() => r(window.scrollX === 0 && window.scrollY === 0)));
})`;

interface Shot {
  name: string;
  pageScroll: { x: number; y: number };
  snapshot: { documents: unknown[]; strings: string[] };
}

interface Session {
  chromeVersion: string;
  blocked: number;
  shots: Shot[];
}

/**
 * Comprueba que el motor acepta toda `SNAPSHOT_STYLES` y, si no, cuáles rechaza (una petición por propiedad).
 * Lanza con la lista: la corrección es quitarlas de `snapshotTypes.ts` y anotarlo allí.
 */
async function assertStylesAccepted(send: (m: string, p?: CdpParams) => Promise<CdpParams>, err: unknown): Promise<never> {
  if (!(err instanceof CdpError)) throw err;
  const rejected: string[] = [];
  for (const prop of SNAPSHOT_STYLES) {
    try {
      await send("DOMSnapshot.captureSnapshot", { computedStyles: [prop] });
    } catch (e) {
      if (e instanceof CdpError) rejected.push(prop);
      else throw e;
    }
  }
  throw new Error(`grabador: Chrome rechaza captureSnapshot (${err.message.slice(0, 120)}); propiedades rechazadas: ${rejected.join(", ") || "ninguna por separado"}`);
}

/** Columnas de forma fija que el grabador exige antes de escribir (la validación completa es de F1-T2). */
function checkShape(snapshot: CdpParams, name: string): { documents: unknown[]; strings: string[] } {
  const documents = Array.isArray(snapshot.documents) ? snapshot.documents : null;
  const strings = Array.isArray(snapshot.strings) && snapshot.strings.every((s) => typeof s === "string") ? (snapshot.strings as string[]) : null;
  if (!documents || !documents.length || !strings) throw new Error(`grabador: ${name}: respuesta sin documents/strings`);
  const layout = rec(rec(documents[0]).layout);
  const styles = Array.isArray(layout.styles) ? layout.styles : [];
  if (!styles.length) throw new Error(`grabador: ${name}: documento sin layout`);
  for (const row of styles) {
    // Chrome manda `[]` en los layouts sin estilo propio (p. ej. el del documento): vale `[]` o la fila entera.
    if (!Array.isArray(row) || (row.length !== 0 && row.length !== SNAPSHOT_STYLES.length)) throw new Error(`grabador: ${name}: una fila de estilos no tiene 0 ni ${SNAPSHOT_STYLES.length} columnas`);
  }
  if (!Array.isArray(rec(rec(documents[0]).textBoxes).layoutIndex)) throw new Error(`grabador: ${name}: sin textBoxes`);
  return { documents, strings };
}

async function recordFixture(server: FixtureServer, fixture: ManifestFixture, query: string, chromePath: string, alsoAtOrigin: boolean): Promise<Session> {
  const spec = WEB_DEVICES[fixture.device];
  const url = server.url(fixture.file, query);
  if (!url.startsWith(`${server.origin}/`)) throw new Error("grabador: la URL no es del servidor de fixtures");
  const viewport = { width: spec.width, height: spec.height };
  let chrome: ChromeProcess | null = null;
  let cdp: CdpClient | null = null;
  try {
    chrome = await within(launchChrome({ chromePath, size: viewport }), RECORDING_LIMITS.launchMs, "el arranque");
    const client = createCdp(chrome.input, chrome.output, { maxMessage: RECORDING_LIMITS.maxMessage });
    cdp = client;
    const version = await within(client.send("Browser.getVersion"), RECORDING_LIMITS.launchMs, "Browser.getVersion");
    const chromeVersion = /\/([\d.]+)/.exec(str(version.product))?.[1] ?? "";
    await client.send("Browser.setDownloadBehavior", { behavior: "deny" });
    let targetId = "";
    const deadline = Date.now() + RECORDING_LIMITS.launchMs;
    while (!targetId) {
      const infos = (await client.send("Target.getTargets")).targetInfos;
      targetId = str(rec((Array.isArray(infos) ? infos : []).find((t) => rec(t).type === "page")).targetId);
      if (targetId) break;
      if (Date.now() > deadline) throw new Error("grabador: Chrome no abrió ninguna pestaña");
      await delay(50);
    }
    const sessionId = str((await client.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    if (!sessionId) throw new Error("grabador: no se pudo adjuntar la pestaña");
    const send = (method: string, params: CdpParams = {}) => client.send(method, params, sessionId);

    const jsErrors: string[] = [];
    client.on("Runtime.exceptionThrown", (p, sid) => {
      if (sid === sessionId) jsErrors.push(str(rec(rec(p.exceptionDetails).exception).description).slice(0, 200) || "excepción");
    });
    client.on("Page.javascriptDialogOpening", (_p, sid) => {
      if (sid === sessionId) client.send("Page.handleJavaScriptDialog", { accept: false }, sessionId).catch(() => {});
    });
    let blocked = 0;
    client.on("Fetch.requestPaused", (p, sid) => {
      if (sid !== sessionId) return;
      const requestId = str(p.requestId);
      if (!requestId) return;
      const r = rec(p.request);
      const method = str(r.method).toUpperCase();
      let target: URL | null = null;
      try {
        target = new URL(str(r.url));
      } catch {
        target = null;
      }
      const fail = () => client.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sessionId).catch(() => {});
      if (!target || target.origin !== server.origin || (method !== "GET" && method !== "HEAD")) {
        blocked += 1;
        return void fail();
      }
      void loadFixture(server.port, `${target.pathname}${target.search}`, method)
        .then((res) => client.send("Fetch.fulfillRequest", { requestId, responseCode: res.status, responseHeaders: res.headers, body: res.body.toString("base64") }, sessionId))
        .catch(fail);
    });
    let loaded!: () => void;
    const loadFired = new Promise<void>((r) => (loaded = r));
    client.on("Page.loadEventFired", (_p, sid) => {
      if (sid === sessionId) loaded();
    });

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    const frameId = str(rec(rec((await send("Page.getFrameTree")).frameTree).frame).id);
    await send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: spec.mobile });
    await send("Emulation.setUserAgentOverride", { userAgent: webUserAgent(spec.userAgent, chromeVersion), acceptLanguage: "es-ES,es;q=0.9,en;q=0.8" });
    const nav = await within(send("Page.navigate", { url }), RECORDING_LIMITS.navMs, "la navegación");
    if (str(nav.errorText)) throw new Error(`grabador: no cargó ${fixture.file}`);
    await within(loadFired, RECORDING_LIMITS.navMs, "el evento load");

    const world = await send("Page.createIsolatedWorld", { frameId, worldName: "jav-record", grantUniveralAccess: false });
    const contextId = num(world.executionContextId);
    if (!contextId) throw new Error("grabador: sin mundo aislado");
    const evaluate = async (expression: string, awaitPromise: boolean): Promise<unknown> => {
      const out = await within(
        send("Runtime.evaluate", { expression, contextId, returnByValue: true, awaitPromise, timeout: RECORDING_LIMITS.evalMs, silent: true }),
        RECORDING_LIMITS.evalMs + 1000,
        "la evaluación",
      );
      if (out.exceptionDetails) throw new Error("grabador: la evaluación lanzó una excepción");
      return rec(out.result).value;
    };
    const readyDeadline = Date.now() + RECORDING_LIMITS.readyMs;
    while ((await evaluate(READY, false)) !== true) {
      if (Date.now() > readyDeadline) throw new Error(`grabador: ${fixture.file} no marcó data-capture-ready`);
      await delay(50);
    }
    await evaluate(SETTLE, true);
    await delay(RECORDING_LIMITS.settleMs);
    // Como `importer.ts` en headless (fase 1): imágenes perezosas a `eager` antes de medir.
    await evaluate(eagerExpression(), false);
    await evaluate(SETTLE, true);
    if (jsErrors.length) throw new Error(`grabador: ${fixture.file} tuvo errores de JS (${jsErrors.length})`);

    const capture = async (name: string): Promise<Shot> => {
      const scroll = rec(JSON.parse(str(await evaluate(SCROLL, false)) || "{}"));
      let result: CdpParams;
      try {
        result = await within(send("DOMSnapshot.captureSnapshot", { ...SNAPSHOT_CAPTURE_PARAMS, computedStyles: [...SNAPSHOT_CAPTURE_PARAMS.computedStyles] }), RECORDING_LIMITS.snapshotMs, "captureSnapshot");
      } catch (e) {
        return assertStylesAccepted(send, e);
      }
      return { name, pageScroll: { x: num(scroll.x), y: num(scroll.y) }, snapshot: checkShape(result, name) };
    };
    const shots = [await capture(fixture.name)];
    if (alsoAtOrigin) {
      if ((await evaluate(TO_ORIGIN, true)) !== true) throw new Error(`grabador: ${fixture.file} no volvió al scroll (0, 0)`);
      shots.push(await capture(`${fixture.name}.origen`));
    }
    return { chromeVersion, blocked, shots };
  } finally {
    cdp?.close();
    await chrome?.kill().catch(() => {});
  }
}

/** Sustituye los secretos en `strings` y cuenta en qué columnas aparecían (para `meta.redactions`). */
export function redactSnapshot(snapshot: { documents: unknown[]; strings: string[] }, secrets: readonly string[]): Record<string, number> {
  const hit = new Set<number>();
  snapshot.strings = snapshot.strings.map((s, i) => {
    let out = s;
    for (const secret of secrets) if (out.includes(secret)) out = out.split(secret).join(redactSecret(secret));
    if (out !== s) hit.add(i);
    return out;
  });
  const where: Record<string, number> = {};
  if (!hit.size) return where;
  const count = (key: string, indices: number[]) => {
    const n = indices.filter((i) => hit.has(i)).length;
    if (n) where[key] = (where[key] ?? 0) + n;
  };
  for (const d of snapshot.documents) {
    const nodes = rec(rec(d).nodes);
    const layout = rec(rec(d).layout);
    count("nodes.nodeValue", ints(nodes.nodeValue));
    count("nodes.attributes", (Array.isArray(nodes.attributes) ? nodes.attributes : []).flatMap(ints));
    for (const rare of ["inputValue", "textValue", "currentSourceURL", "originURL"]) count(`nodes.${rare}`, ints(rec(nodes[rare]).value));
    count("layout.text", ints(layout.text));
  }
  return where;
}

export interface RecordOptions {
  fixtures?: string[];
  port?: number;
  outDir?: string;
  chromePath?: string;
}

/**
 * Puro: los fixtures que graba el grabador headless. Los `liveOnly` (spec 066 · F2-T14) necesitan las cookies de la
 * sesión en vivo y nunca se graban, aunque se pidan por nombre.
 */
export function chooseRecordFixtures(all: readonly ManifestFixture[], wanted?: readonly string[]): ManifestFixture[] {
  const recordable = all.filter((f) => !f.liveOnly);
  return wanted?.length ? recordable.filter((f) => wanted.includes(f.name)) : recordable;
}

export async function recordSnapshots(options: RecordOptions = {}): Promise<{ file: string; bytes: number }[]> {
  const manifestRaw: unknown = JSON.parse(await readFile(join(FIXTURE_ROOT, "manifest.json"), "utf8"));
  const all = parseFixtureManifest(manifestRaw);
  const secrets = Object.values(rec(manifestRaw)).flatMap((e) => (Array.isArray(rec(e).secrets) ? (rec(e).secrets as unknown[]).filter((s): s is string => typeof s === "string" && s.length > 0) : []));
  const chosen = chooseRecordFixtures(all, options.fixtures);
  if (!chosen.length) throw new Error("grabador: ningún fixture coincide");
  const outDir = options.outDir ?? SNAPSHOT_RECORDING_DIR;
  const chromePath = options.chromePath ?? findChrome();
  const server = await startFixtureServer({ port: options.port ?? 0 });
  const mark = server.mark();
  const written: { file: string; bytes: number }[] = [];
  const recordedOn = new Date().toISOString().slice(0, 10);
  try {
    await mkdir(outDir, { recursive: true });
    for (const fixture of chosen) {
      const isTable = fixture.name === "tabla";
      const query = isTable ? `filas=${RECORDING_LIMITS.tableRows}` : (fixture.query ?? "");
      const reductions = isTable ? [`tabla con ${RECORDING_LIMITS.tableRows} filas en vez de «${fixture.query ?? ""}» del manifiesto: con 100 filas la grabación pasaba de ${RECORDING_LIMITS.maxFileBytes / 1024} KB`] : [];
      const session = await recordFixture(server, fixture, query, chromePath, fixture.name === "estado-vivo");
      for (const shot of session.shots) {
        const redactions = redactSnapshot(shot.snapshot, secrets);
        const spec = WEB_DEVICES[fixture.device];
        const recording: SnapshotRecording = {
          format: SNAPSHOT_RECORDING_FORMAT,
          meta: {
            name: shot.name,
            fixture: fixture.name,
            file: fixture.file,
            query,
            device: fixture.device,
            viewport: { w: spec.width, h: spec.height, dpr: 1 },
            pageScroll: shot.pageScroll,
            chromeVersion: session.chromeVersion,
            recordedOn,
            params: SNAPSHOT_CAPTURE_PARAMS,
            reductions,
            redactions,
            blocked: session.blocked,
          },
          snapshot: shot.snapshot,
          helper: null,
        };
        const text = `${JSON.stringify(recording)}\n`;
        for (const secret of secrets) if (text.includes(secret)) throw new Error(`grabador: ${shot.name} aún contiene un secreto`);
        const bytes = Buffer.byteLength(text);
        if (bytes > RECORDING_LIMITS.maxFileBytes) throw new Error(`grabador: ${shot.name} pesa ${bytes} B (> ${RECORDING_LIMITS.maxFileBytes}); reduce el fixture y anótalo en meta.reductions`);
        const file = join(outDir, `${shot.name}.json`);
        await writeFile(`${file}.tmp`, text);
        await rename(`${file}.tmp`, file);
        written.push({ file, bytes });
      }
    }
    if (!server.onlyLoopback(mark)) throw new Error("grabador: hubo peticiones fuera de loopback");
  } finally {
    await server.close();
  }
  const total = written.reduce((s, w) => s + w.bytes, 0);
  if (total > RECORDING_LIMITS.maxTotalBytes) throw new Error(`grabador: las grabaciones suman ${total} B (> ${RECORDING_LIMITS.maxTotalBytes})`);
  return written;
}

if (process.argv[1] && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name: string): string | undefined => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const port = arg("--port");
  const fixtures = arg("--fixture")?.split(",").map((s) => s.trim()).filter(Boolean);
  const out = arg("--out");
  try {
    const written = await recordSnapshots({ ...(fixtures ? { fixtures } : {}), ...(port ? { port: Number(port) } : {}), ...(out ? { outDir: resolvePath(out) } : {}) });
    let total = 0;
    for (const w of written) {
      total += w.bytes;
      console.log(`${(w.bytes / 1024).toFixed(1).padStart(7)} KB  ${w.file}`);
    }
    console.log(`${(total / 1024).toFixed(1).padStart(7)} KB  total (${written.length} archivos)`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
