/**
 * node --import tsx scripts/check-design-handoff.ts (requiere el editor en dist/).
 * Cliente MCP de prueba por stdio, editor y proyecto React en dos perfiles temporales de Chrome.
 * No registra clientes ni ejecuta proveedores. Guarda solo recibos sintéticos y mapas de diferencias.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { compareDesign, type DesignReference } from "../src/server/cli/compareDesign.ts";
import { current } from "../src/server/cli/handoffAssets.ts";
import { receiptOf } from "../src/server/cli/handoff.ts";
import { sha256 } from "../src/server/cli/files.ts";
import { createMcpClient, managedLaunch, mcpProfile } from "../src/server/mcpInstance.ts";
import { fileURLToPath } from "node:url";
import { findChrome } from "./benchmark/chrome.ts";
import { ROOT, startSession, until, type Session } from "./benchmark/harness.ts";
import { fixture } from "./design-handoff/fixture.ts";
import { openProjectBrowser, prepareProject, type Context } from "./design-handoff/project.ts";
import { assertSafePorts } from "./safePorts.ts";

// Esta prueba actúa como una sola ejecución de la utilidad local: misma correlación para referencias y recibos.
const HARNESS_RUN = "33333333-3333-4333-8333-333333333333";
const ports = { jav: 4940, editor: 4941, chrome: 4942, project: 4943 };
assertSafePorts(ports);
for (const port of Object.values(ports)) {
  const probe = createServer();
  probe.listen(port, "127.0.0.1");
  await once(probe, "listening");
  await new Promise<void>(resolve => probe.close(() => resolve()));
}

const parent = join(ROOT, ".factory/design-handoff/e2e");
await mkdir(parent, { recursive: true });
const out = await mkdtemp(join(parent, "run-"));
const tmp = await mkdtemp(join(tmpdir(), "jav-handoff-"));
const version = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8")).version;
const results: { name: string; status: string; ms: number; width: number; score?: number; buildId?: string }[] = [];
const report = {
  version, node: process.version, platform: process.platform, arch: process.arch, chrome: "",
  client: "Cliente de prueba MCP stdio", registration: "Perfil temporal sin alta personal",
  docId: "handoff", pageId: "screens", revision: "", results, stages: {} as Record<string, number>,
  receipts: [] as { name: string; status: string; result: unknown }[],
  owners: [] as string[],
  signals: [] as { delay: number; code: number | null; outcome: string; added: number }[],
  consumer: "",
  panel: [] as { step: string; tones: Record<string, string | null>; shot: string }[],
  component: undefined as Awaited<ReturnType<typeof prepareProject>>["component"],
  assets: [] as string[], ok: false, failure: "",
};

const mcp = new Client({ name: "jav-handoff-test", version });
let session: Session | undefined;
let browser: Awaited<ReturnType<typeof openProjectBrowser>> | undefined;
let project: Awaited<ReturnType<typeof prepareProject>> | undefined;
let stage = "inicio";
async function timed<T>(name: string, operation: () => Promise<T>) {
  stage = name;
  const start = performance.now();
  try { return await operation(); }
  finally { report.stages[name] = Math.round(performance.now() - start); }
}

async function tool<T>(name: string, args: Record<string, unknown> = {}, image = false) {
  const result = await mcp.callTool({ name, arguments: args });
  assert.ok(Array.isArray(result.content));
  const text = result.content.find(block => block.type === "text")?.text;
  assert.equal(typeof text, "string");
  if (result.isError) throw Error(text);
  const payload = JSON.parse(text) as T;
  if (image) {
    const capture = result.content.find(block => block.type === "image");
    assert.equal(capture?.mimeType, "image/png", JSON.stringify((payload as Context).capture));
    assert.match(capture.data, /^iVBORw0KGgo/);
    assert.doesNotMatch(text, /data:(image|font)\/|iVBORw0KGgo/);
  }
  return payload;
}

async function click(editor: Session, selector: string) {
  const point = await until(() => editor.page.evaluate<{ x: number; y: number } | null>(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)});
    if (!row) return null;
    const r = row.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    return row.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  })()`), 10_000);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await editor.page.send("Input.dispatchMouseEvent", { ...point, type, button: "left", clickCount: 1 });
  }
}

async function run(editor: Session, app: NonNullable<typeof browser>) {
  const profile = mcpProfile(join(editor.docsDir, "../private"));
  const reader = createMcpClient(profile);
  const state = () => tool<{ document: { id: string }; activePage: { id: string }; selection: string[] }>("jav_get_state", { detail: "concise" });
  const context = (args: Record<string, unknown> = {}) => tool<Context>("jav_get_design_context", args, true);
  await timed("stdio", async () => {
    // Cliente administrado real con ruta «codex»: la misma descripción de lanzador que registra el servidor de fuentes
    // (main.ts · registeredMcp) y `managedLaunch` de producción. La firma la valida el servidor; aquí no se simula nada.
    const registered = { command: process.execPath, args: ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("../src/server/mcp.ts", import.meta.url))] };
    const codex = managedLaunch({ privateDir: join(editor.docsDir, "../private"), launch: registered } as Parameters<typeof managedLaunch>[0], "codex");
    void profile;
    await mcp.connect(new StdioClientTransport({
      command: codex.command, args: codex.args, cwd: ROOT,
      env: { HOME: tmp, JAV_PORT: String(ports.jav), JAV_MCP_AUTOSTART: "0", JAV_FONTS_OFFLINE: "1", ...codex.env },
    }));
    assert.deepEqual((await mcp.listTools()).tools.map(t => t.name).sort(), ["jav_get_design_context", "jav_get_state"]);
    const initial = await state();
    assert.equal(initial.document.id, report.docId);
    assert.equal(initial.activePage.id, "library");
    assert.equal((await tool<Context>("jav_get_design_context")).status, "selection_required");
  });
  const card = await timed("selección y contexto", async () => {
    await click(editor, '[data-page-id="screens"]');
    await click(editor, '[data-layer-id="card"]');
    await until(async () => (await state()).selection[0] === "card", 10_000);
    const selected = await state();
    assert.equal(selected.activePage.id, report.pageId);
    assert.deepEqual(selected.selection, ["card"]);
    const result = await context();
    assert.equal(result.status, "ok");
    assert.equal(result.docId, report.docId);
    assert.equal(result.pageId, report.pageId);
    assert.equal(result.frameId, "card");
    assert.ok(result.revision);
    report.revision = result.revision;
    await assert.rejects(context({ id: "card", page: "library" }), /página/);
    return result;
  });
  const reference = async ({ contextId, frameId }: Context, viewportWidth: number) => {
    const result = await reader.call("getDesignContext", { contextId, viewportWidth, reference: true, run: HARNESS_RUN }) as {
      image: string; reference: DesignReference;
    };
    const ref = result.reference;
    assert.equal(ref.frameId, frameId);
    assert.equal(ref.contextId, contextId);
    assert.equal(ref.revision, report.revision);
    assert.equal(ref.scale, 1);
    assert.equal(ref.width, viewportWidth);
    assert.equal(ref.viewportWidth, viewportWidth);
    assert.deepEqual(ref.warnings, []);
    return { image: Buffer.from(result.image, "base64"), ref };
  };
  const check = async (name: string, expected: "match" | "different" | "stale",
    ref: Awaited<ReturnType<typeof reference>>, actual: Awaited<ReturnType<typeof app.capture>>) => {
    const start = performance.now();
    const dir = join(out, name);
    const verdict = await compareDesign(ref.image, actual.image, ref.ref, actual.manifest, dir, {
      revalidate: async () => {
        try { return await current(reader, ref.ref.contextId); }
        catch (error) {
          if (error instanceof Error && /contexto cambió o caducó/i.test(error.message)) return false;
          throw error;
        }
      },
    });
    const { status, score, buildId, viewportWidth: width } = verdict;
    results.push({ name, status, ms: Math.round(performance.now() - start), width, score, buildId });
    console.log(name, status, score ?? verdict.reason);
    assert.equal(status, expected, JSON.stringify(verdict));
    assert.equal(existsSync(join(dir, "report.json")), status !== "stale");
    return verdict;
  };

  // U3: el recibo sale del veredicto real de `compareDesign` con el mismo resumen y canal firmado que usa la CLI.
  const submit = async (name: string, ref: Awaited<ReturnType<typeof reference>>, verdict: Awaited<ReturnType<typeof check>>) => {
    const result = await reader.call("getDesignContext", { contextId: ref.ref.contextId, run: HARNESS_RUN, receipt: receiptOf(verdict, sha256(ref.image)) });
    report.receipts.push({ name, status: verdict.status, result });
    return result as { status: string; receiptId: string };
  };
  const tones = () => editor.page.evaluate<Record<string, string | null>>(`Object.fromEntries([...document.querySelectorAll('[data-jav-handoff-step]')].map(e => [e.dataset.javHandoffStep, e.dataset.tone]))`);
  const panel = async (step: string, expected: Record<string, string>) => {
    const seen = await until(async () => {
      const t = await tones();
      return Object.entries(expected).every(([k, v]) => t[k] === v) ? t : null;
    }, 15_000).catch(async () => { throw Error(`${step}: panel ${JSON.stringify(await tones())}`); });
    const { data } = await editor.page.send("Page.captureScreenshot", { format: "png" });
    const shot = join(out, `panel-${step}.png`);
    await writeFile(shot, Buffer.from(data, "base64"));
    report.panel.push({ step, tones: seen, shot });
  };

  const owners: string[] = [];
  const decide = async <T>(work:Promise<T>, allow=true) => {
    // El diálogo de consentimiento nombra al dueño autenticado del contexto.
    void until(() => editor.page.evaluate<string | null>(`document.querySelector('[data-handoff-owner]')?.textContent ?? null`), 10_000)
      .then((text) => owners.push(text), () => owners.push("sin diálogo"));
    const [result] = await Promise.all([work, click(editor, allow ? "[data-handoff-allow]" : "[data-handoff-deny]")]);
    return result;
  };
  await assert.rejects(decide(reference(card,384),false),/autorizó/);
  const base = await timed("referencia fija", () => decide(reference(card, 384)));
  const view = () => editor.page.evaluate<string>('document.querySelector("[data-jav-world]").style.transform');
  const transform = await view();
  assert.ok(base.ref.regions.some(r => r.name === "save"));
  assert.ok(base.ref.regions.some(r => r.name === "title" && r.text === "Paleta de color"));
  await assert.rejects(reference(card, 390), /fijo/);
  project = await timed("inventario, recursos y tipos", () => decide(prepareProject(reader, card)));
  await timed("adaptación desde CLI",async ()=>{
    const {stdout}=await promisify(execFile)(process.execPath,[join(ROOT,"bin/jav.mjs"),"handoff","adapt",card.contextId,"src/"+card.code.filename],{
      cwd:project!.dir, env:{HOME:tmp,PATH:process.env.PATH,JAV_PRIVATE_DIR:join(editor.docsDir,"../private")},timeout:30_000,
    });
    const response=JSON.parse(stdout);
    assert.equal(response.inventory.matches[0].status,"explicit");
    assert.equal(response.adapted.code.code,card.code.code);
    assert.equal(response.adapted.code.css,card.code.css);
  });
  report.component = project.component;
  report.assets = card.assets.map(a => a.mime);
  const dist = await timed("compilar control", () => project!.compile());
  const control = await check("control", "match", base, await app.capture(dist, card, 384));
  await timed("recorrido de entrega", async () => {
    await editor.page.evaluate(`(() => { const tabs = () => [...document.querySelectorAll('[role="tab"]')]; tabs().find(t => t.textContent.trim() === 'Código')?.click(); return new Promise(r => requestAnimationFrame(() => { tabs().find(t => t.textContent.trim() === 'Dev')?.click(); r(!!document.getElementById('inspector-tab-dev')); })); })()`);
    // El destino lo confirma la persona: sin pulsar «Entregar», Dev no muestra recorrido.
    assert.equal(await editor.page.evaluate<boolean>(`!!document.querySelector('[data-jav-handoff-flow]')`), false);
    await click(editor, "[data-jav-handoff-pick]");
    await panel("referencia-autorizada", { context: "done", implementation: "waiting", visual: "waiting", behavior: "unchecked", acceptance: "waiting" });
  });
  await timed("repetir control", async () => {
    const repeat = await check("repetido", "match", await reference(card, 384), await app.capture(dist, card, 384));
    assert.equal(repeat.buildId, control.buildId);
  });
  for (const [name, region, css] of [
    ["icono-ausente", "symbol", '[data-jav-id="symbol"] { visibility: hidden; }'],
    ["texto-truncado", "title", '[data-jav-id="title"] { width: 72px; overflow: hidden; white-space: nowrap; }'],
    ["patron-invertido", "pattern", '[data-jav-id="pattern"] { transform: scaleX(-1); }'],
    ["desplazado", "save", 'button[data-component="project"] { transform: translateX(4px); }'],
  ]) {
    const defect = await timed(name, async () => {
      await project!.compile(css);
      return check(name, "different", base, await app.capture(dist, card, 384));
    });
    assert.notEqual(defect.buildId, control.buildId);
    const failed = defect.regions?.find(r => r.name === region);
    assert.ok(failed?.failed && failed.different > 0);
    if (name === "icono-ausente") {
      assert.equal((await submit(name, base, defect)).status, "recorded");
      await panel("diferencias", { implementation: "unchecked", visual: "warning", behavior: "unchecked", acceptance: "waiting" });
      const cited = await editor.page.evaluate<string>(`document.querySelector('[data-jav-handoff-flow]').innerText`);
      assert.match(cited, /Capas con diferencias/);
    }
    if (region === "save") assert.equal(failed.actualBox.x - failed.referenceBox.x, 4);
  }
  await timed("tamaño fraccional", async () => {
    // Solo cambia el tamaño CSS medido (384,4 px): el PNG a 1× redondea a 384. El comparador lo marca diferente y el
    // recibo debe conservar esa medida hasta el panel.
    await project!.compile('#shot > [data-jav-id="card"] { width: 384.4px !important; min-width: 384.4px !important; }');
    const fractional = await check("tamano-fraccional", "different", base, await app.capture(dist, card, 384));
    assert.notEqual(fractional.actualSize?.width, fractional.referenceSize.width);
    assert.equal((await submit("tamano-fraccional", base, fractional)).status, "recorded");
    await panel("tamano-fraccional", { implementation: "unchecked", visual: "warning", acceptance: "waiting" });
    const text = await editor.page.evaluate<string>(`document.querySelector('[data-jav-handoff-flow]').innerText`);
    assert.match(text, /tamaño 384[.,]\d+×228 frente a 384×228/, text.slice(-400));
  });
  await timed("compilar corrección", () => project!.compile());
  const fixed = await timed("capturar corrección", () => app.capture(dist, card, 384));
  const correction = await check("corregido", "match", base, fixed);
  assert.ok(!results.some(r => r.status === "different" && r.buildId === correction.buildId));
  assert.equal(correction.revision, control.revision);
  await timed("recibo y aceptación", async () => {
    // Consumidor equivocado: la herramienta MCP del modelo descarta `receipt` (no está en su esquema) y no registra nada.
    const viaModel = await tool<Record<string, unknown>>("jav_get_design_context", { contextId: card.contextId, check: true, receipt: { status: "match" } });
    assert.equal(viaModel.status, "current");
    assert.equal("receiptId" in viaModel, false);
    report.receipts.push({ name: "modelo-mcp", status: "ignorado", result: viaModel });
    // El comando real de la CLI compara y envía el recibo por su canal firmado.
    const files = join(tmp, "cli-compare");
    await mkdir(files);
    await writeFile(join(files, "pantalla.png"), fixed.image);
    await writeFile(join(files, "medidas.json"), JSON.stringify(fixed.manifest));
    const run = (args: string[], signal?: AbortSignal) => promisify(execFile)(process.execPath, [join(ROOT, "bin/jav.mjs"), "handoff", ...args], {
      cwd: files, env: { HOME: tmp, PATH: process.env.PATH, JAV_PRIVATE_DIR: join(editor.docsDir, "../private") }, timeout: 60_000, signal,
    });
    // Cancelar antes de empezar no deja recibo.
    const before = report.receipts.length;
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(run(["compare", card.contextId, "384", "pantalla.png", "medidas.json", join(files, "cancelado")], aborted.signal));
    assert.equal(report.receipts.length, before);
    // Señal real a ese proceso exacto en distintos momentos: el resultado debe ser veraz frente a lo registrado.
    const stored = async () => {
      const dir = join(editor.docsDir, "../private/handoff-receipts");
      const names = await readdir(dir).catch(() => [] as string[]);
      let n = 0;
      for (const f of names.filter(f => f.endsWith(".json"))) n += (JSON.parse(await readFile(join(dir, f), "utf8")) as { receipts: unknown[] }).receipts.length;
      return n;
    };
    for (const delay of [150, 200, 240, 280, 320, 360, 400, 800]) {
      const before = await stored();
      const child = spawn(process.execPath, [join(ROOT, "bin/jav.mjs"), "handoff", "compare", card.contextId, "384", "pantalla.png", "medidas.json", join(files, `senal-${delay}`)], {
        cwd: files, env: { HOME: tmp, PATH: process.env.PATH, JAV_PRIVATE_DIR: join(editor.docsDir, "../private") }, stdio: ["ignore", "pipe", "ignore"],
      });
      let out = "";
      child.stdout!.on("data", (d: Buffer) => { out += d; });
      const exit = new Promise<number | null>(r => child.once("exit", code => r(code)));
      setTimeout(() => { if (child.exitCode === null && child.pid) process.kill(child.pid, "SIGTERM"); }, delay);
      const code = await exit;
      const json = JSON.parse(out.trim().split("\n").pop() || "{}") as { exitCode?: number; receipt?: { status: string } };
      const added = (await stored()) - before;
      const outcome = json.receipt?.status ?? "sin-recibo";
      report.signals.push({ delay, code, outcome, added });
      // Veraz: «registrado» implica uno nuevo; sin envío o rechazado, ninguno; incierto admite ambos.
      if (outcome === "recorded") assert.equal(added, 1);
      else if (outcome === "uncertain") assert.ok(added === 0 || added === 1);
      else assert.equal(added, 0, JSON.stringify(json));
    }
    const { stdout } = await run(["compare", card.contextId, "384", "pantalla.png", "medidas.json", join(files, "resultado-384")]);
    const cli = JSON.parse(stdout) as { status: string; exitCode: number; receipt: { status: string; id?: string } };
    report.receipts.push({ name: "cli-compare", status: cli.status, result: cli.receipt });
    assert.equal(cli.status, "match");
    assert.equal(cli.exitCode, 0);
    assert.equal(cli.receipt.status, "recorded", JSON.stringify(cli.receipt));
    await panel("coincide", { implementation: "unchecked", visual: "done", acceptance: "waiting" });
    // Aceptación humana con teclado en el editor; ni el MCP ni la CLI pueden aceptar.
    await editor.page.evaluate(`document.querySelector('[data-jav-handoff-flow] .jav-btn-primary').focus()`);
    for (const type of ["keyDown", "keyUp"])
      await editor.page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
    await panel("aceptada", { implementation: "unchecked", visual: "done", acceptance: "done" });
    report.consumer = await editor.page.evaluate<string>(`document.querySelector('[data-jav-handoff-step="context"]')?.textContent ?? ''`);
    assert.match(report.consumer, /codex:user/);
    await assert.rejects(reader.call("getDesignContext", { contextId: base.ref.contextId, accept: true }), /inválidos/);
  });
  project.close();
  project = undefined;

  const responsive = await timed("contexto por id", () => context({ id: "responsive", page: "screens" }));
  assert.equal(responsive.revision, card.revision);
  project = await timed("proyecto adaptable", () => prepareProject(reader, responsive));
  const web = await timed("compilar adaptable", () => project!.compile());
  for (const width of [390, 767, 768, 820, 1023, 1024, 1280]) {
    await timed("ancho " + width, async () => {
      const ref = width===390 ? await decide(reference(responsive,width)) : await reference(responsive, width);
      const inset = width < 768 ? 16 : width < 1024 ? 24 : 32;
      assert.deepEqual(ref.ref.regions.find(r => r.name === "stripe")?.box,
        { x: inset, y: inset, width: width - 2 * inset, height: width < 1024 ? 40 : 48 });
      await check("ancho-" + width, "match", ref, await app.capture(web, responsive, width));
    });
  }
  await timed("caducidad", async () => {
    const after = await state();
    assert.equal(after.activePage.id, "screens");
    assert.deepEqual(after.selection, ["card"]);
    assert.equal(await view(), transform);
    assert.equal(await editor.page.evaluate('!!document.querySelector("[data-jav-stage]")'), false);
    await editor.rpc("batch", { docId: report.docId, ops: [{ op: "update", id: "title", props: { text: "Paleta nueva" } }] });
    await assert.rejects(reference(card, 384), /contexto cambió o caducó/i);
    const obsolete = await check("obsoleto", "stale", base, fixed);
    await panel("historico", { visual: "historical", acceptance: "waiting" });
    await assert.rejects(submit("obsoleto", base, obsolete), /cambió o caducó/);
    const changed = await context();
    assert.equal(changed.frameId, "card");
    assert.notEqual(changed.revision, card.revision);
    assert.match(changed.code.code, /Paleta nueva/);
  });
  report.owners = owners;
  assert.ok(owners.length > 0 && owners.every(o => o.includes("codex:user")), JSON.stringify(owners));
  assert.deepEqual(editor.page.errors, []);
}

try {
  console.log("Evidencia", out);
  await mkdir(join(tmp, "tmp"));
  // startSession crea documentos, caché de fuentes y perfil privado independientes. Evitar que herede
  // configuración de escritorio, credenciales o un perfil de agentes del proceso que ejecuta la prueba.
  const env = process.env;
  try {
    const chrome = findChrome();
    const launcher = join(tmp, "editor-chrome");
    if (process.platform === "darwin") {
      await writeFile(launcher, '#!/bin/sh\nexec "$JAV_TEST_CHROME" --disable-background-networking --use-mock-keychain --password-store=basic "$@"\n', { mode: 0o700 });
    }
    process.env = { HOME: tmp, PATH: "/usr/bin:/bin", JAV_TEST_CHROME: chrome, CHROME_PATH: process.platform === "darwin" ? launcher : chrome,
      SystemRoot: env.SystemRoot, JAV_SKILLS_DIR: join(tmp, "skills"), JAV_MODELS_DIR: join(tmp, "models") };
    session = await timed("servidor y Chrome", () => startSession({ docs: { handoff: fixture() }, port: ports.jav }));
  } finally { process.env = env; }
  report.chrome = session.runtime.version;
  await timed("abrir editor", () => session!.open());
  browser = await timed("navegador del proyecto", () => openProjectBrowser(tmp, ports.chrome, ports.project));
  await run(session, browser);
  report.ok = true;
} catch (error) {
  report.failure = stage + " · " + (error instanceof Error ? error.message : String(error)).slice(0, 600);
  throw error;
} finally {
  try {
    project?.close();
    await Promise.all([mcp.close(), browser?.close(), session?.close()]);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
    await writeFile(join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
  }
}
