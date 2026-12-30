/**
 * Prueba de punta a punta del servidor MCP: se comporta como un agente.
 *
 *   npx tsx scripts/smoke-mcp.ts [carpeta-de-salida] [--port 4592] [--no-build]
 *
 * Los temporales (documentos, perfil de Chrome, proyecto Vite) van en $JAV_SMOKE_TMP (o el temporal del
 * sistema) y se borran al salir.
 *
 * Es autónoma y aislada: compila el editor (salvo --no-build), levanta su propio servidor Jav en
 * otro puerto con documentos en un directorio temporal, abre el editor en Chrome headless (para
 * jav_screenshot) y habla con src/server/mcp.ts por stdio. Nunca toca documents/ ni el servidor
 * que tengas abierto en :4573.
 *
 * Además compila de verdad el React exportado (Vite + Tailwind v4, proyecto temporal) y lo captura
 * para compararlo con la captura del canvas. Sale con 1 si falla alguna comprobación.
 */
import { assertSafePorts, unsafePort } from "./safePorts.ts";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { READ_TOOLS, SPAWN_TOOLS } from "../src/core/agents/tools.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const argv = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
};
const positional = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1] === "--port"));
// Por defecto fuera del repo: jav_export_html rechaza carpetas ocultas como `.factory/`.
const OUT = resolve(positional[0] ?? join(tmpdir(), "jav-smoke-out"));
const PORT = Number(flag("port", "4592"));
const DEBUG_PORT = PORT + 1000;
const STATIC_PORT = PORT + 2000;
assertSafePorts({ "--port": PORT, "el puerto de depuración de Chrome": DEBUG_PORT, "el servidor estático": STATIC_PORT });
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
mkdirSync(OUT, { recursive: true });

const failures: string[] = [];
function check(ok: unknown, what: string, detail?: unknown) {
  if (ok) console.log(`  ✓ ${what}`);
  else {
    failures.push(what);
    console.log(`  ✗ ${what}${detail === undefined ? "" : `\n    ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
}

const children: ChildProcess[] = [];
let staticServer: Server | undefined;
const tmp = mkdtempSync(join(process.env.JAV_SMOKE_TMP ?? tmpdir(), "jav-smoke-"));
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  staticServer?.close();
  for (const c of children) {
    try {
      // Grupo propio (detached): tsx lanza a node como hijo y hay que matar a los dos.
      if (c.pid) process.kill(-c.pid, "SIGKILL");
    } catch {
      c.kill("SIGKILL");
    }
  }
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Directorio temporal: el sistema lo limpiará.
  }
}
process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));
process.on("uncaughtException", (err) => {
  console.error(err);
  process.exit(1);
});
process.on("unhandledRejection", (err) => {
  console.error(err);
  process.exit(1);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => Promise<boolean>, ms: number, what: string) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn().catch(() => false)) return;
    await sleep(200);
  }
  throw new Error(`tiempo agotado esperando ${what}`);
}

// ---------- 1. Editor compilado, servidor aislado y Chrome headless ----------
const busy = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(1500) }).then(
  () => true,
  (e: Error) => e.name === "TimeoutError",
);
if (busy) {
  console.error(`El puerto ${PORT} ya está en uso. Elige otro con --port.`);
  process.exit(2);
}
if (!argv.includes("--no-build") || !existsSync(join(ROOT, "dist", "index.html"))) {
  console.log("compilando el editor…");
  const build = spawnSync("npx", ["vite", "build"], { cwd: ROOT, stdio: "ignore" });
  if (build.status !== 0) throw new Error("vite build falló");
}
const DOCS = join(tmp, "documents");
mkdirSync(DOCS);
// Sin JAV_DEV ni sandbox: el servidor aislado sirve dist/ y el MCP exporta a rutas absolutas.
const { JAV_DEV: _dev, JAV_EXPORT_SANDBOX: _sb, JAV_ALLOWED_TOOLS: _tools, JAV_ALLOW_REMOTE: _remote, ...baseEnv } = process.env;
// Una expectativa obsoleta puede aceptar un lanzamiento: los binarios del harness nunca usan cuentas reales.
const blockedAgents = join(tmp, "blocked-agents");
mkdirSync(blockedAgents);
const blockedScript = 'process.stderr.write("Este smoke no permite ejecutar modelos reales\\n"); process.exit(71);\n';
writeFileSync(join(blockedAgents, "blocked-agent.cjs"), blockedScript);
for (const name of ["claude", "codex"]) {
  writeFileSync(join(blockedAgents, name), "#!/usr/bin/env node\n" + blockedScript, { mode: 0o755 });
  writeFileSync(join(blockedAgents, `${name}.cmd`), '@"%dp0%\\node.exe" "%dp0%\\blocked-agent.cjs" %*\r\n');
}
const providerPath = `${blockedAgents}${delimiter}${baseEnv.Path ?? baseEnv.PATH ?? ""}`;
const ENV = { ...baseEnv, PATH: providerPath, ...(process.platform === "win32" ? { Path: providerPath } : {}), JAV_PORT: String(PORT), JAV_DOCS_DIR: DOCS, JAV_PRIVATE_DIR: join(tmp, "private") } as Record<string, string>;
children.push(spawn(join(ROOT, "node_modules/.bin/tsx"), ["src/server/main.ts"], { cwd: ROOT, env: ENV, stdio: "ignore", detached: true }));
await until(async () => (await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok, 15_000, "el servidor aislado");

// RPC directo, como lo haría un cliente local sin navegador (spec 021: los métodos de agentes solo van por aquí).
async function rawRpc(port: number, method: string, params: Record<string, unknown>) {
  const res = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-jav-client": "smoke" },
    body: JSON.stringify({ method, params }),
  });
  return (await res.json()) as { ok: boolean; result?: unknown; error?: string };
}
const SPAWN_PROBE = { task: "Landing", mode: "compare", agents: [{}], agent: "Jav Smoke" };
// Antes de abrir Chrome: sin editor conectado no se lanza a nadie (D9 · 2).
console.log("\n· Agentes en paralelo sin editor");
const noEditor = await rawRpc(PORT, "spawnAgents", SPAWN_PROBE);
check(!noEditor.ok && noEditor.error?.startsWith("Abre Jav Design para lanzar agentes"), "spawnAgents sin editor abierto se rechaza", noEditor);

if (!existsSync(CHROME)) throw new Error(`no encontré Chrome en ${CHROME}; usa CHROME_PATH`);
children.push(
  spawn(
    CHROME,
    ["--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${join(tmp, "chrome")}`, "--window-size=1600,1000", `http://localhost:${PORT}/`],
    { stdio: "ignore", detached: true },
  ),
);
let target: { webSocketDebuggerUrl: string } | undefined;
await until(
  async () => {
    const list = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
    target = list.find((t) => t.type === "page" && t.url.includes(`:${PORT}`));
    return !!target;
  },
  15_000,
  "Chrome",
);
const cdp = new WebSocket(target!.webSocketDebuggerUrl);
await new Promise((r) => (cdp.onopen = r));
let seq = 0;
const waiting = new Map<number, (v: { result?: Record<string, any> }) => void>();
const pageErrors: string[] = [];
cdp.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)!(m);
    waiting.delete(m.id);
  }
  if (m.method === "Runtime.exceptionThrown") pageErrors.push(String(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).split("\n")[0]);
};
const send = (method: string, params: object = {}) =>
  new Promise<{ result?: Record<string, any> }>((r) => {
    const id = ++seq;
    waiting.set(id, r);
    cdp.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async <T>(expression: string) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value as T;
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await until(
  async () => ((await (await fetch(`http://127.0.0.1:${PORT}/api/health`)).json()) as { editorConnected?: boolean }).editorConnected === true,
  20_000,
  "que el editor se conecte",
).catch(async (err: Error) => {
  // La página dice por qué no se conectó; sin esto el fallo no se puede diagnosticar desde la CI.
  const page = await Promise.race([
    evaluate<string>("JSON.stringify({ url: location.href, estado: document.readyState, texto: document.body?.innerText.slice(0, 300) })"),
    sleep(3000).then(() => "la página no responde"),
  ]);
  throw new Error(`${err.message} · ${page} · errores: ${pageErrors.join(" | ") || "ninguno"}`, { cause: err });
});
console.log(`servidor aislado en :${PORT} · documentos en ${DOCS} · editor conectado`);

// ---------- 2. Cliente MCP por stdio ----------
const client = new Client({ name: "jav-smoke", version: "0.1.0" });
await client.connect(
  new StdioClientTransport({
    command: join(ROOT, "node_modules/.bin/tsx"),
    args: [join(ROOT, "src/server/mcp.ts")],
    env: { ...ENV, JAV_AGENT_NAME: "Jav Smoke" },
  }),
);

type Content = { type: string; text?: string; data?: string };
async function tool(name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as { content: Content[]; isError?: boolean };
  const text = res.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (res.isError) throw new Error(`${name}: ${text}`);
  return { text, content: res.content };
}
async function screenshot(id: string, file: string, extra: Record<string, unknown> = {}) {
  const shot = await tool("jav_screenshot", { id, scale: 1, ...extra });
  const img = shot.content.find((c) => c.type === "image");
  if (!img?.data) throw new Error(`jav_screenshot ${id}: sin imagen`);
  writeFileSync(join(OUT, file), Buffer.from(img.data, "base64"));
  console.log("captura:", join(OUT, file), "·", shot.text);
  return shot.text;
}

const { tools } = await client.listTools();
console.log(`herramientas (${tools.length}):`, tools.map((t) => t.name).join(", "));

const state = JSON.parse((await tool("jav_get_state")).text);
console.log("documento:", state.document.name, "· editor:", state.editorConnected, "· componentes:", state.components.map((c: { name: string }) => c.name).join(", "));

// ---------- 3. Login móvil (flujo clásico) ----------
console.log("\n· Login móvil");
const space = JSON.parse((await tool("jav_find_space", { width: 390, height: 844 })).text);
const batch = JSON.parse(
  (
    await tool("jav_batch_design", {
      intent: "Login móvil Jav",
      ops: [
        {
          op: "insert",
          as: "screen",
          node: {
            type: "frame", name: "Jav Mobile · Login", x: space.x, y: space.y, width: 390, height: 844,
            layout: "vertical", gap: 28, padding: [72, 24, 32, 24], fill: "$jav.paper", radius: 28, clip: true,
          },
        },
        {
          op: "insert",
          parent: "@screen",
          node: {
            type: "frame", name: "Encabezado", width: "fill", layout: "vertical", gap: 10,
            children: [
              { type: "frame", width: 52, height: 52, radius: 16, fill: "linear-gradient(135deg,#5B4BFF,#FF7A45)", layout: "horizontal", align: "center", justify: "center",
                children: [{ type: "text", text: "J", color: "#FFFFFF", fontSize: 26, fontWeight: 800 }] },
              { type: "text", text: "Bienvenido a Jav", fontSize: 30, fontWeight: 700, letterSpacing: -0.8, color: "$jav.ink" },
              { type: "text", text: "Entra para seguir diseñando con tus agentes.", width: "fill", fontSize: 15, color: "$jav.muted" },
            ],
          },
        },
        {
          op: "insert",
          parent: "@screen",
          as: "form",
          node: { type: "frame", name: "Formulario", width: "fill", layout: "vertical", gap: 14 },
        },
        ...["Correo", "Contraseña"].map((label, i) => ({
          op: "insert",
          parent: "@form",
          node: {
            type: "frame", name: `Campo · ${label}`, width: "fill", layout: "vertical", gap: 6,
            children: [
              { type: "text", text: label, fontSize: 13, fontWeight: 600, color: "$jav.ink" },
              { type: "frame", width: "fill", height: 48, layout: "horizontal", align: "center", gap: 10, padding: [0, 14], radius: "$jav.radius.sm",
                fill: "$jav.surface", stroke: { color: "$jav.line", width: 1 },
                children: [
                  { type: "icon", icon: i === 0 ? "mail" : "lock", width: 18, height: 18, color: "$jav.muted" },
                  { type: "text", text: i === 0 ? "jav@jav.studio" : "••••••••", color: i === 0 ? "$jav.ink" : "$jav.muted", fontSize: 15 },
                ] },
            ],
          },
        })),
        { op: "insert", parent: "@form", as: "cta", node: { type: "instance", ref: "jav-button", width: "fill", justify: "center", padding: [15, 20] } },
        { op: "update", id: "@cta", props: { name: "Botón · Entrar" } },
        { op: "insert", parent: "@screen", node: { type: "frame", height: "fill", width: "fill" } },
        {
          op: "insert",
          parent: "@screen",
          node: { type: "text", text: "¿Nuevo en Jav? Crea tu cuenta", width: "fill", textAlign: "center", fontSize: 14, color: "$jav.violet", fontWeight: 600 },
        },
      ],
    })
  ).text,
);
console.log("lote aplicado · alias:", batch.bindings);
check(Array.isArray(batch.summary) && batch.summary.length === 9, "summary con una frase por op (9)", batch.summary);
check(typeof batch.created === "string" && batch.created.includes("@screen") && batch.created.includes("@form"), "created lista los alias del login");

// Override en un hijo de instancia con la sintaxis instancia/hijo.
const cta = JSON.parse(
  (
    await tool("jav_batch_design", {
      intent: "Texto del botón",
      ops: [
        { op: "update", id: `${batch.bindings.cta}/btn-label`, props: { text: "Entrar a Jav" } },
        { op: "update", id: `${batch.bindings.cta}/btn-icon`, props: { icon: "log-in" } },
      ],
    })
  ).text,
);
check(cta.summary?.[0]?.includes("en la instancia"), "summary de update sobre instancia/hijo", cta.summary);

// Un error de validación debe volver claro y no aplicar nada.
const bad = await client.callTool({ name: "jav_batch_design", arguments: { ops: [{ op: "insert", node: { type: "cuadrado", name: "No válido" } }] } });
console.log("error esperado:", (bad.content as Content[])[0].text);
check(bad.isError === true, "un lote inválido devuelve error");
// Una propiedad inventada no tira el lote: se descarta y el agente recibe el aviso.
const lenient = JSON.parse((await tool("jav_batch_design", { ops: [{ op: "insert", as: "aviso", node: { type: "text", text: "Aviso", colour: "red" } }] })).text);
check(lenient.warnings?.some((w: string) => w.includes("colour")), "una propiedad desconocida se descarta con aviso", lenient);
await tool("jav_batch_design", { ops: [{ op: "delete", id: lenient.bindings.aviso }] });

const found = JSON.parse((await tool("jav_search_nodes", { query: "login" })).text);
console.log("búsqueda 'login':", found.results.map((r: { id: string; name: string }) => `${r.name} (${r.id})`).join(", "));

const loginText = await screenshot(batch.bindings.screen, "login.png");
// La primera línea conserva el formato de siempre; debajo van las capas medidas.
const firstLine = (text: string) => text.split("\n", 1)[0] ?? "";
check(firstLine(loginText) === `${batch.bindings.screen}: 390×844px`, "captura sin context: mismo texto y tamaño que antes", loginText);
check(/\nCapas medidas/.test(loginText), "captura: lista las capas medidas", loginText);
await screenshot("jav-dashboard", "dashboard.png");
console.log((await tool("jav_export_html", { id: batch.bindings.screen, path: join(OUT, "login.html"), overwrite: true })).text);

// ---------- 4. Sección de testimonios: Encabezado de sección + repeat + borde por lado + icono inexistente ----------
console.log("\n· Testimonios (spec 006)");
const secSpace = JSON.parse((await tool("jav_find_space", { width: 1200, height: 640 })).text);
const card = {
  type: "frame", name: "Tarjeta testimonio", width: "fill", layout: "vertical", gap: 16, padding: 24,
  fill: "$jav.surface", radius: "$jav.radius.md", stroke: { color: "$jav.line", width: 1 },
  children: [
    {
      type: "frame", name: "Cabecera", width: "fill", layout: "horizontal", align: "center", gap: 10, padding: [0, 0, 14, 0],
      stroke: { color: "$jav.line", width: 1, sides: ["bottom"] },
      children: [
        { type: "icon", name: "Marca", icon: "chrome", width: 20, height: 20, color: "$jav.violet" },
        { type: "text", name: "Empresa", text: "Estudio Norte", fontSize: "$jav.text.size.sm", fontWeight: "$jav.text.weight.semibold", color: "$jav.muted" },
      ],
    },
    { type: "text", name: "Cita", text: "Jav nos ahorró una semana de ida y vuelta.", width: "fill", fontSize: "$jav.text.size.lg", lineHeight: 1.5, color: "$jav.ink" },
    { type: "text", name: "Autor", text: "Marta Gil", fontSize: "$jav.text.size.body", fontWeight: "$jav.text.weight.bold", color: "$jav.ink" },
  ],
};
const sec = JSON.parse(
  (
    await tool("jav_batch_design", {
      intent: "Sección de testimonios",
      ops: [
        {
          op: "insert", as: "sec",
          node: { type: "frame", name: "Testimonios", x: secSpace.x, y: secSpace.y, width: 1200, layout: "vertical", gap: 40, padding: 64, fill: "$jav.paper", radius: 28 },
        },
        {
          op: "insert", parent: "@sec", as: "head",
          node: {
            type: "instance", ref: "jav-section-heading",
            overrides: {
              "jav-sechead-eyebrow": { text: "TESTIMONIOS" },
              "jav-sechead-title": { text: "Equipos que ya diseñan con agentes" },
              "jav-sechead-description": { text: "Tres equipos cuentan qué cambió al llevar el canvas y el código a la misma mesa." },
            },
          },
        },
        { op: "insert", parent: "@sec", as: "row", node: { type: "frame", name: "Tarjetas", width: "fill", layout: "horizontal", gap: 24 } },
        { op: "insert", parent: "@row", as: "t1", node: card },
        {
          op: "repeat", id: "@t1",
          items: [
            { as: "t2", overrides: { Cita: { text: "Lo montamos en una tarde." }, Autor: { text: "Ana Ruiz" }, Empresa: { text: "Lumen" } } },
            { as: "t3", props: { fill: "$jav.violet.soft" }, overrides: { Cita: { text: "Por fin el diseño y el código coinciden." }, Autor: { text: "Leo Prieto" }, Empresa: { text: "Faro Labs" } } },
          ],
        },
        { op: "update", id: "@t2.Cita", props: { color: "$jav.violet" } },
      ],
    })
  ).text,
);
console.log("summary:\n  " + sec.summary.join("\n  "));
console.log("created:\n" + sec.created.split("\n").slice(0, 12).map((l: string) => "  " + l).join("\n") + "\n  …");
console.log("warnings:", sec.warnings);
console.log("bindings:", sec.bindings);
check(Array.isArray(sec.summary) && sec.summary.length === 6, "summary con 6 frases", sec.summary);
check(sec.summary.some((s: string) => /^repitió frame «Tarjeta testimonio» \(\w+\) 2 veces \(\d+ nodos\)$/.test(s)), "summary de repeat: «repitió … 2 veces (n nodos)»", sec.summary);
check(sec.summary.some((s: string) => s === `cambió el color de texto «Cita» (${sec.bindings["t2.Cita"]})`), "summary del update sobre @t2.Cita", sec.summary);
check(typeof sec.created === "string" && ["@sec", "@head", "@row", "@t1", "@t2", "@t3"].every((a) => sec.created.includes(a)), "created incluye todos los alias", sec.created);
check(sec.created.includes("instancia «Encabezado de sección»"), "created nombra la instancia del Encabezado de sección");
const count = (needle: string) => sec.created.split("\n").filter((l: string) => l.includes(needle)).length;
check(count("icono «Marca»") === 3 && count("texto «Cita»") === 3 && count("frame «Cabecera»") === 3, "created lista los descendientes sin alias de las 3 tarjetas", sec.created);
check(typeof sec.bindings["t2.Cita"] === "string" && sec.bindings["t2.Cita"] !== sec.bindings.t2, "bindings con alias @t2.Cita", sec.bindings);
check(typeof sec.bindings["t3.Autor"] === "string", "bindings con alias @t3.Autor");
check(Array.isArray(sec.changed) && sec.changed.includes(sec.bindings.sec), "changed conserva su forma (array de ids)");
const chromeWarn: string[] = sec.warnings.filter((w: string) => w.includes('icono "chrome" no existe en Lucide'));
check(
  chromeWarn.length === 1 && /^op\[3\] · /.test(chromeWarn[0]!) && /se verá como circle-question-mark\. (Parecidos: "|Lucide ya no incluye logotipos)/.test(chromeWarn[0]!),
  "un warning por el icono «chrome» con sugerencia o nota de marcas",
  sec.warnings,
);

// Lo que quedó guardado: textos distintos en las 3 tarjetas, borde inferior en la cabecera.
const nodes = JSON.parse((await tool("jav_get_nodes", { ids: [sec.bindings.row], depth: 4 })).text);
const flat: Record<string, any>[] = [];
(function walk(list: Record<string, any>[]) {
  for (const n of list ?? []) {
    flat.push(n);
    walk(n.children);
  }
})(nodes.nodes ?? nodes);
const citas = flat.filter((n) => n.name === "Cita").map((n) => n.text);
check(citas.length === 3 && new Set(citas).size === 3, "tres tarjetas con citas distintas", citas);
check(flat.filter((n) => n.name === "Cabecera").every((n) => JSON.stringify(n.stroke?.sides) === '["bottom"]'), 'las tres cabeceras guardan stroke.sides ["bottom"]');
check(flat.find((n) => n.id === sec.bindings["t2.Cita"])?.color === "$jav.violet", "el update sobre @t2.Cita se aplicó");

// Captura con contexto: la tarjeta del medio con sus vecinas.
await sleep(2900); // deja pasar el resaltado de agente (.jav-flash)
const secText = await screenshot(sec.bindings.sec, "testimonios.png");
const ctxText = await screenshot(sec.bindings.t2, "testimonio-contexto.png", { context: 120 });
const m = /^(\S+): (\d+)×(\d+)px con 120 px de contexto; el nodo ocupa x (\d+), y (\d+), (\d+)×(\d+) px dentro de la imagen$/.exec(firstLine(ctxText));
check(m, "captura con context 120: texto con la posición del nodo", ctxText);
if (m) {
  const [W, H, x, y, w, h] = m.slice(2).map(Number) as [number, number, number, number, number, number];
  check(x === 120 && y === 120 && W === w + 240 && H === h + 240, "imagen = nodo + 2×120 px y el nodo en (120, 120)", { W, H, x, y, w, h });
}

// ---------- 5. Export React compilado de verdad (Vite + Tailwind v4) ----------
console.log("\n· Export React compilado");
const reactDir = join(OUT, "react");
const reactProj = join(tmp, "react-app");
mkdirSync(join(reactProj, "src"), { recursive: true });
console.log((await tool("jav_export_react", { id: sec.bindings.sec, dir: join(reactProj, "src"), overwrite: true })).text);
const tsxFile = readdirSync(join(reactProj, "src")).find((f) => f.endsWith(".tsx"))!;
const themeFile = readdirSync(join(reactProj, "src")).find((f) => f.endsWith(".theme.css"))!;
const tsx = readFileSync(join(reactProj, "src", tsxFile), "utf8");
const compName = tsxFile.replace(/\.tsx$/, "");
const lucideImport = /import \{([^}]*)\} from "lucide-react";/.exec(tsx)?.[1] ?? "";
check(/\bCircleQuestionMark\b/.test(lucideImport) && !/\bChrome\b/.test(lucideImport), "el TSX importa CircleQuestionMark (y no Chrome) de lucide-react", lucideImport);
check(/<JavEncabezadoDeSeccion\b[^>]*\btitle="Equipos que ya diseñan con agentes"/.test(tsx), "el TSX usa <JavEncabezadoDeSeccion title=…>");
check(tsx.includes("inset-shadow-[0_-1px_0_0_var(--color-jav-line)]"), "el TSX lleva inset-shadow-[0_-1px_0_0_var(--color-jav-line)]");
check(tsx.includes("text-jav-h2") || readFileSync(join(reactProj, "src", themeFile), "utf8").includes("--text-jav-h2: 32px"), "tokens tipográficos en el export (text-jav-h2 / --text-jav-h2)");

writeFileSync(join(reactProj, "index.html"), `<!doctype html><html lang="es"><head><meta charset="utf-8" /><title>smoke</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`);
writeFileSync(
  join(reactProj, "src", "main.tsx"),
  `import "@fontsource-variable/inter";\nimport "./index.css";\nimport { createRoot } from "react-dom/client";\nimport { ${compName} } from "./${compName}";\ncreateRoot(document.getElementById("root")!).render(<div id="shot" style={{ width: "fit-content" }}><${compName} /></div>);\n`,
);
writeFileSync(join(reactProj, "src", "index.css"), `@import "tailwindcss";\n@import "./${themeFile}";\nbody { margin: 0; font-family: "Inter Variable", system-ui, sans-serif; background: #101014; }\n`);
// El proyecto temporal usa las dependencias del repo (react, lucide-react, tailwindcss, vite).
symlinkSync(join(ROOT, "node_modules"), join(reactProj, "node_modules"), "dir");
const { build } = await import("vite");
const react = (await import("@vitejs/plugin-react")).default;
const tailwind = (await import("@tailwindcss/vite")).default;
await build({ root: reactProj, configFile: false, logLevel: "warn", plugins: [react(), tailwind()], build: { outDir: join(reactProj, "dist"), emptyOutDir: true } });
const assets = join(reactProj, "dist", "assets");
const css = readdirSync(assets).filter((f) => f.endsWith(".css")).map((f) => readFileSync(join(assets, f), "utf8")).join("\n");
const js = readdirSync(assets).filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(assets, f), "utf8")).join("\n");
check(css.includes(".inset-shadow-\\[0_-1px_0_0_var\\(--color-jav-line\\)\\]") && css.includes("--tw-inset-shadow"), "el CSS compilado tiene la clase inset-shadow-[…] y --tw-inset-shadow");
check(/\.text-jav-h2\{/.test(css.replace(/\s/g, "")) && css.includes("--text-jav-h2"), "el CSS compilado tiene text-jav-h2");
check(js.includes("circle-question-mark"), "el JS compilado incluye el icono CircleQuestionMark");
mkdirSync(reactDir, { recursive: true });
for (const f of [tsxFile, themeFile]) writeFileSync(join(reactDir, f), readFileSync(join(reactProj, "src", f)));
writeFileSync(join(reactDir, "compiled.css"), css);

// Captura del React compilado, para compararla con testimonios.png.
const dist = join(reactProj, "dist");
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
staticServer = createServer((req, res) => {
  const path = resolve(dist, "." + decodeURIComponent((req.url ?? "/").split("?")[0]!).replace(/\/$/, "/index.html"));
  if (!path.startsWith(dist + sep) || !existsSync(path)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": MIME[extname(path)] ?? "application/octet-stream" }).end(readFileSync(path));
});
await new Promise<void>((r) => staticServer!.listen(STATIC_PORT, "127.0.0.1", r));
await send("Page.enable");
await send("Page.navigate", { url: `http://127.0.0.1:${STATIC_PORT}/` });
await until(async () => (await evaluate<boolean>(`!!document.querySelector("#shot > *") && document.fonts.status === "loaded"`)) === true, 15_000, "el React compilado");
await sleep(300);
const box = await evaluate<{ x: number; y: number; width: number; height: number }>(
  `(() => { const r = document.querySelector("#shot > *").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
);
const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...box, scale: 1 } });
writeFileSync(join(OUT, "testimonios-react.png"), Buffer.from(String(shot.result?.data), "base64"));
const canvasSize = /: (\d+)×(\d+)px$/.exec(firstLine(secText));
console.log("captura:", join(OUT, "testimonios-react.png"), `· ${Math.round(box.width)}×${Math.round(box.height)}px (canvas: ${canvasSize?.[1]}×${canvasSize?.[2]}px)`);
check(canvasSize && Math.abs(Number(canvasSize[1]) - box.width) <= 2 && Math.abs(Number(canvasSize[2]) - box.height) <= 4, "el React compilado mide lo mismo que la captura del canvas (±2/±4 px)", { box, secText });
console.log((await tool("jav_export_html", { id: sec.bindings.sec, path: join(OUT, "testimonios.html"), overwrite: true })).text);

// ---------- 6. Kits: tipografía y Encabezado de sección ----------
console.log("\n· Kits");
const created = JSON.parse((await tool("jav_create_document", { name: "Smoke kits", template: "blank" })).text);
const docId = created.id ?? created.document?.id;
const jav = JSON.parse((await tool("jav_import_kit", { docId, kit: "jav", includeDemo: false })).text);
check(jav.components.some((c: { id: string; name: string }) => c.id === "jav-section-heading" && c.name === "Jav/Encabezado de sección"), "kit Jav trae Jav/Encabezado de sección");
const shadcn = JSON.parse((await tool("jav_import_kit", { docId, kit: "shadcn" })).text);
check(shadcn.components.some((c: { id: string }) => c.id === "sh-section-heading"), "kit shadcn trae sh-section-heading");
check(["text.size.h2", "text.weight.semibold"].every((v) => shadcn.addedVariables.includes(v)), "kit shadcn añade text.size.h2 y text.weight.semibold", shadcn.addedVariables);
const vars = JSON.parse((await tool("jav_get_variables", { docId })).text);
const v = vars.variables ?? vars;
check(v["jav.text.size.h2"]?.value === 32 && v["jav.text.weight.semibold"]?.value === 600 && v["text.size.h2"]?.value === 30, "variables tipográficas en el documento (jav.text.size.h2 = 32, text.size.h2 = 30)");

// ---------- 7. Páginas e imágenes del chat (spec 007) ----------
console.log("\n· Páginas e imágenes (spec 007)");
// La raíz abre Inicio y solo monta el escenario de captura. Para comprobar la página visible
// después de exportar, vuelve al editor con el panel Páginas y desactiva «Seguir al agente».
await send("Page.navigate", { url: `http://localhost:${PORT}/?view=editor` });
await sleep(1500);
await evaluate(`(localStorage.setItem("jav.follow", "0"), true)`);
await send("Page.reload", { ignoreCache: true });
await sleep(1500);
await until(
  async () => ((await (await fetch(`http://127.0.0.1:${PORT}/api/health`)).json()) as { editorConnected?: boolean }).editorConnected === true,
  20_000,
  "que el editor se reconecte",
);

// Documento v1 (children en la raíz), escrito a mano como lo tendría alguien con una versión anterior.
const V1_ID = "smoke-v1";
const v1File = join(DOCS, `${V1_ID}.jav`);
const v1Now = new Date().toISOString();
writeFileSync(
  v1File,
  JSON.stringify({
    format: "jav", version: 1, name: "Smoke v1", variables: {},
    children: [{ id: "v1-box", type: "frame", name: "Caja v1", x: 0, y: 0, width: 240, height: 140, fill: "#ffffff" }],
    meta: { createdWith: "Jav Design", createdAt: v1Now, updatedAt: v1Now },
  }),
);
await tool("jav_open_document", { id: V1_ID });
const v1State = JSON.parse((await tool("jav_get_state")).text);
check(v1State.document.id === V1_ID, "jav_open_document activa el documento v1", v1State.document);
check(v1State.pages?.length === 1 && v1State.pages[0].name === "Página 1" && v1State.pages[0].id === "page-1", "el v1 abre con una sola página «Página 1» (page-1)", v1State.pages);
check(v1State.activePage?.name === "Página 1" && v1State.topLevel?.some((n: { id: string }) => n.id === "v1-box"), "activePage «Página 1» con la caja del v1 en topLevel", { activePage: v1State.activePage, topLevel: v1State.topLevel });
check(JSON.parse(readFileSync(v1File, "utf8")).version === 1, "abrir el v1 no reescribe el archivo (sigue version 1)");

const editorPage = () =>
  evaluate<string | null>(`document.querySelector('[role="listbox"][aria-label="Páginas"] [aria-selected="true"]')?.getAttribute("data-tip") ?? null`);
await until(async () => (await editorPage()) === "Página 1", 5000, "que el editor muestre «Página 1»").catch(() => undefined);
check((await editorPage()) === "Página 1", "el editor muestra «Página 1»", await editorPage());

// Un solo lote: dos páginas, componente en una e instancia en la otra.
const pagesBatch = JSON.parse(
  (
    await tool("jav_batch_design", {
      intent: "Sistema y pantallas",
      ops: [
        { op: "addPage", name: "Componentes", as: "comp" },
        { op: "addPage", name: "Pantallas", as: "scr" },
        {
          op: "insert", page: "@comp", as: "card",
          node: {
            id: "sm-card", type: "frame", name: "Tarjeta de pago", reusable: true, x: 0, y: 0, width: 320, layout: "vertical", gap: 8, padding: 24,
            fill: "#ffffff", radius: 16, stroke: { color: "#e4e4e7", width: 1 },
            children: [
              { id: "sm-card-title", type: "text", text: "Plan Pro", fontSize: 20, fontWeight: 700, color: "#18181b" },
              { id: "sm-card-body", type: "text", text: "Pago mensual con agentes ilimitados.", width: "fill", fontSize: 14, color: "#71717a" },
            ],
          },
        },
        {
          op: "insert", page: "@scr", as: "screen",
          node: {
            id: "sm-screen", type: "frame", name: "Pantalla de pago", x: 0, y: 0, width: 480, height: 360, layout: "vertical", gap: 16, padding: 40, fill: "#f4f4f5",
            children: [
              { id: "sm-screen-title", type: "text", text: "Confirma tu plan", fontSize: 24, fontWeight: 700, color: "#18181b" },
              { id: "sm-inst", type: "instance", ref: "sm-card" },
            ],
          },
        },
      ],
    })
  ).text,
);
console.log("summary:\n  " + pagesBatch.summary.join("\n  "));
check(pagesBatch.summary.some((x: string) => /^creó la página «Componentes» \(/.test(x)) && pagesBatch.summary.some((x: string) => /^creó la página «Pantallas» \(/.test(x)), "summary «creó la página «…» (id)» para las dos páginas", pagesBatch.summary);
check(!pagesBatch.warnings?.length, "el lote de páginas no da avisos", pagesBatch.warnings);
check(typeof pagesBatch.bindings?.comp === "string" && typeof pagesBatch.bindings?.scr === "string", "bindings con los ids de @comp y @scr", pagesBatch.bindings);
// El servidor guarda con un retardo de 250 ms tras cada cambio.
await until(async () => JSON.parse(readFileSync(v1File, "utf8")).version === 2, 5000, "que se guarde el documento").catch(() => undefined);
const saved = JSON.parse(readFileSync(v1File, "utf8"));
check(saved.version === 2 && Array.isArray(saved.pages) && saved.pages.length === 3 && saved.children === undefined, "al editarlo se guarda como version 2 con pages (sin children)", { version: saved.version, pages: saved.pages?.length });

const pagesState = JSON.parse((await tool("jav_get_state")).text);
check(
  ["Página 1", "Componentes", "Pantallas"].every((n) => pagesState.pages?.some((pg: { name: string }) => pg.name === n)),
  "jav_get_state.pages lista «Página 1», «Componentes» y «Pantallas»",
  pagesState.pages,
);
check(pagesState.activePage?.name === "Página 1", "activePage sigue siendo «Página 1» (el agente no cambia la vista)", pagesState.activePage);
const compEntry = pagesState.components?.find((c: { id: string }) => c.id === "sm-card");
check(compEntry?.page === pagesBatch.bindings.comp, "components[].page del componente apunta a «Componentes»", compEntry);
const scrState = JSON.parse((await tool("jav_get_state", { page: "Pantallas" })).text);
check(scrState.page?.name === "Pantallas" && scrState.topLevel?.some((n: { id: string }) => n.id === "sm-screen"), "jav_get_state({ page: \"Pantallas\" }) da sus raíces", { page: scrState.page, topLevel: scrState.topLevel });

// Captura de una página que no es la visible.
await sleep(2900); // deja pasar el resaltado de agente (.jav-flash)
async function pageShot(pageRef: string, file: string) {
  const res = await tool("jav_screenshot", { page: pageRef, scale: 1 });
  const img = res.content.find((c) => c.type === "image");
  if (!img?.data) throw new Error(`jav_screenshot page ${pageRef}: sin imagen`);
  writeFileSync(join(OUT, file), Buffer.from(img.data, "base64"));
  console.log("captura:", join(OUT, file), "·", res.text);
  return { text: res.text, bytes: Buffer.from(img.data, "base64") };
}
const scrShot = await pageShot("Pantallas", "pagina-pantallas.png");
check(scrShot.text.includes("Pantallas") && scrShot.bytes.length > 1000, "jav_screenshot({ page: \"Pantallas\" }) devuelve la página entera", scrShot.text);
check(/: 480×360px/.test(scrShot.text), "la captura de la página mide lo que su raíz (480×360)", scrShot.text);
check((await editorPage()) === "Página 1", "la captura de otra página no cambia la vista del editor", await editorPage());

const htmlFile = join(OUT, "pagina-pantallas.html");
console.log((await tool("jav_export_html", { page: "Pantallas", path: htmlFile, overwrite: true })).text);
const pageHtml = readFileSync(htmlFile, "utf8");
check(pageHtml.includes("Confirma tu plan") && pageHtml.includes("Plan Pro"), "jav_export_html({ page }) incluye la pantalla y la instancia resuelta");
check(!pageHtml.includes("Caja v1"), "jav_export_html({ page }) no incluye nodos de otras páginas");

// Adjunto del chat: se sube como el editor (Origin + x-jav-client) y se coloca con src "attachment:<id>".
function makePng(W: number, H: number): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = ((x * 255) / W) | 0;
      raw[o + 1] = 120;
      raw[o + 2] = ((y * 255) / H) | 0;
    }
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(W, 0);
  ih.writeUInt32BE(H, 4);
  ih[8] = 8;
  ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ih), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const png = makePng(320, 180);
const upload = async (headers: Record<string, string>) => {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/attachments?name=referencia.png`, { method: "POST", headers: { "content-type": "image/png", ...headers }, body: new Uint8Array(png) });
  return { status: res.status, body: (await res.json()) as { ok: boolean; error?: string; attachment?: { id: string; type: string; width: number; height: number } } };
};
const noOrigin = await upload({ "x-jav-client": "editor" });
check(noOrigin.status === 403, "subir un adjunto sin Origin da 403", noOrigin);
const up = await upload({ origin: `http://localhost:${PORT}`, "x-jav-client": "editor" });
const att = up.body.attachment;
check(up.status === 200 && att?.type === "png" && att.width === 320 && att.height === 180, "subir un PNG con Origin + x-jav-client: editor", up);
check(att?.id === createHash("sha256").update(png).digest("hex").slice(0, 32), "el id del adjunto es el SHA-256 (32 hex) del contenido", att?.id);

const missing = await client.callTool({ name: "jav_batch_design", arguments: { ops: [{ op: "insert", node: { type: "image", src: "attachment:ffffffffffffffffffffffffffffffff", width: 10, height: 10 } }] } });
const missingText = (missing.content as Content[])[0]?.text ?? "";
check(missing.isError === true && missingText.includes("no existe"), "un attachment: inexistente se rechaza", missingText);

const imgBatch = JSON.parse(
  (
    await tool("jav_batch_design", {
      intent: "Referencia del chat",
      page: "Pantallas",
      ops: [{ op: "insert", as: "ref", node: { type: "image", name: "Referencia", src: `attachment:${att?.id}`, x: 560, y: 0, width: 320, height: 180, fit: "contain" } }],
    })
  ).text,
);
const refNode = JSON.parse((await tool("jav_get_nodes", { ids: [imgBatch.bindings.ref], depth: 0 })).text).nodes?.[0];
check(typeof refNode?.src === "string" && refNode.src.startsWith("data:image/png"), "insert con src attachment:<id> guarda src data:image/png", refNode?.src?.slice(0, 40));
check(refNode?.page === pagesBatch.bindings.scr, "la imagen cae en «Pantallas» (page del lote)", refNode?.page);
await sleep(2900);
await pageShot("Pantallas", "pagina-pantallas-imagen.png");
const imgHtml = (await tool("jav_export_html", { id: imgBatch.bindings.ref })).text;
check(imgHtml.includes("data:image/png"), "el HTML exportado de la imagen lleva el data:image/png");
check((await editorPage()) === "Página 1", "tras todo el flujo la vista del editor sigue en «Página 1»", await editorPage());

// ---------- 8. Estilos predefinidos (spec 018) ----------
console.log("\n· Estilos (spec 018)");
const styleNames = ["jav_list_styles", "jav_get_style", "jav_apply_style"];
check(styleNames.every((n) => tools.some((t) => t.name === n)), "listTools ofrece jav_list_styles, jav_get_style y jav_apply_style");
const styleDoc = JSON.parse((await tool("jav_create_document", { name: "Smoke estilos", template: "blank" })).text);
const styleDocId: string = styleDoc.id ?? styleDoc.document?.id;
const styleList = JSON.parse((await tool("jav_list_styles", { docId: styleDocId })).text);
check(styleList.total >= 8 && styleList.styles.length === styleList.total && styleList.applied === null, "jav_list_styles da ≥ 8 estilos y applied null en un documento nuevo", { total: styleList.total, applied: styleList.applied });
check(styleList.styles.every((st: { swatch?: string[]; fonts?: object }) => st.swatch?.length === 4 && st.fonts), "cada estilo trae swatch de 4 colores y fuentes");
const dashList = JSON.parse((await tool("jav_list_styles", { tag: "dashboard" })).text);
check(dashList.styles.some((st: { id: string }) => st.id === "dashboard"), "jav_list_styles({ tag: \"dashboard\" }) incluye Dashboard", dashList.styles.map((st: { id: string }) => st.id));
const noirStyle = JSON.parse((await tool("jav_get_style", { style: "noir" })).text);
check(noirStyle.defaultMode === "oscuro" && noirStyle.variables?.["style.glow"] && noirStyle.recipes?.image, "jav_get_style(\"noir\"): defaultMode oscuro, style.glow y recipes", { defaultMode: noirStyle.defaultMode });
const editorialStyle = JSON.parse((await tool("jav_get_style", { style: "editorial" })).text);
const applied = JSON.parse((await tool("jav_apply_style", { docId: styleDocId, style: "editorial" })).text);
check(applied.ok === true && applied.added.includes("style.bg") && applied.skipped.length === 0, "jav_apply_style(\"editorial\") añade las style.*", { added: applied.added?.length, warnings: applied.warnings });
const r = editorialStyle.recipes as Record<string, Record<string, unknown>>;
const heroBatch = JSON.parse(
  (
    await tool("jav_batch_design", {
      docId: styleDocId,
      intent: "Hero con estilo",
      ops: [
        {
          op: "insert",
          as: "hero",
          node: {
            type: "frame", name: "Hero · Estilo", x: 0, y: 0, width: 1200, layout: "vertical", gap: "$style.space.md", padding: "$style.space.xl", fill: "$style.bg",
            children: [
              { type: "text", name: "Antetítulo", text: editorialStyle.type.eyebrowUppercase ? "NÚMERO 12 · OTOÑO" : "Número 12 · Otoño", ...r.eyebrow },
              { type: "text", name: "Título", text: "Ideas que se leen despacio", width: "fill", ...r.heading, fontSize: "$style.text.size.display" },
              { type: "text", name: "Entradilla", text: "Ensayos, entrevistas y fotografía de autor, cada mes.", width: "fill", fontFamily: "$style.font.body", fontSize: "$style.text.size.lg", lineHeight: "$style.text.leading.normal", color: "$style.muted" },
              { type: "frame", name: "Botón · Suscribirse", ...r.button, children: [{ type: "text", text: "Suscribirse", ...r.buttonLabel }] },
              { type: "frame", name: "Imagen: lector junto a una ventana", width: "fill", height: 360, ...r.image },
            ],
          },
        },
      ],
    })
  ).text,
);
check(!heroBatch.warnings?.some((w: string) => /fuente/.test(w)), "el hero con $style.font.* no da avisos de fuente", heroBatch.warnings);
const heroId: string = heroBatch.bindings.hero;
await sleep(2900);
const heroShot = async (file: string) => {
  await screenshot(heroId, file);
  return readFileSync(join(OUT, file));
};
const claroShot = await heroShot("estilo-editorial-claro.png");
await tool("jav_batch_design", { docId: styleDocId, ops: [{ op: "update", id: heroId, props: { theme: { modo: "oscuro" } } }] });
await sleep(2900);
const oscuroShot = await heroShot("estilo-editorial-oscuro.png");
check(!claroShot.equals(oscuroShot), "el hero con theme modo oscuro pinta otros colores");
const conflict = await client.callTool({ name: "jav_apply_style", arguments: { docId: styleDocId, style: "bento" } });
const conflictText = (conflict.content as Content[])[0]?.text ?? "";
check(conflict.isError === true && conflictText.includes("ya usa el estilo «Editorial»"), "jav_apply_style(\"bento\") sin overwrite falla", conflictText);
const bento = JSON.parse((await tool("jav_apply_style", { docId: styleDocId, style: "bento", overwrite: true })).text);
check(bento.replaced.includes("style.bg"), "jav_apply_style(\"bento\", overwrite) reemplaza las style.*", { replaced: bento.replaced?.length });
await sleep(2900);
const bentoShot = await heroShot("estilo-bento-oscuro.png");
check(!bentoShot.equals(oscuroShot), "con Bento la captura del hero cambia");
await tool("jav_undo", { docId: styleDocId });
const afterUndo = JSON.parse((await tool("jav_get_variables", { docId: styleDocId })).text);
check((afterUndo.variables ?? afterUndo)["style.id"]?.value === "editorial", "jav_undo vuelve a Editorial", (afterUndo.variables ?? afterUndo)["style.id"]);

// Un MCP con solo herramientas de lectura (Crítico, plan) ve list/get pero no apply.
const readClient = new Client({ name: "jav-smoke-read", version: "0.1.0" });
await readClient.connect(
  new StdioClientTransport({
    command: join(ROOT, "node_modules/.bin/tsx"),
    args: [join(ROOT, "src/server/mcp.ts")],
    env: { ...ENV, JAV_AGENT_NAME: "Jav Smoke", JAV_ALLOWED_TOOLS: READ_TOOLS.join(",") },
  }),
);
const readNames = (await readClient.listTools()).tools.map((t) => t.name);
check(readNames.includes("jav_list_styles") && readNames.includes("jav_get_style") && !readNames.includes("jav_apply_style"), "JAV_ALLOWED_TOOLS de lectura ofrece list/get y no jav_apply_style", readNames);
await readClient.close();

// ---------- 9. Agentes en paralelo (spec 021 · D9) ----------
// No lanza agentes reales (costaría dinero y depende de tener claude/codex): comprueba registro, rechazos y
// que ningún rechazo deja contenedores. El lanzamiento real lo cubren las pruebas del lanzador y del runner.
console.log("\n· Agentes en paralelo");
check(SPAWN_TOOLS.every((n) => tools.some((t) => t.name === n)), `listTools (agente externo) ofrece ${SPAWN_TOOLS.join(", ")}`);
check(!SPAWN_TOOLS.some((n) => readNames.includes(n)), "un MCP del chat (READ_TOOLS) no ve las herramientas de agentes", readNames);

// MCP del chat con una sola herramienta: ni aparecen y sus llamadas van con chat: true sin romper nada.
const chatClient = new Client({ name: "jav-smoke-chat", version: "0.1.0" });
await chatClient.connect(
  new StdioClientTransport({
    command: join(ROOT, "node_modules/.bin/tsx"),
    args: [join(ROOT, "src/server/mcp.ts")],
    env: { ...ENV, JAV_AGENT_NAME: "Jav Smoke", JAV_ALLOWED_TOOLS: "jav_get_state" },
  }),
);
const chatNames = (await chatClient.listTools()).tools.map((t) => t.name);
check(chatNames.length === 1 && chatNames[0] === "jav_get_state", "con JAV_ALLOWED_TOOLS=jav_get_state solo aparece jav_get_state", chatNames);
const chatState = await chatClient.callTool({ name: "jav_get_state", arguments: {} });
check(chatState.isError !== true, "jav_get_state funciona desde un MCP del chat (con chat: true)", (chatState.content as Content[])[0]?.text?.slice(0, 200));
const chatSpawn = await chatClient.callTool({ name: "jav_spawn_agents", arguments: { task: "x", mode: "compare", agents: [{}] } }).then(
  (r) => r,
  (e: Error) => ({ isError: true, content: [{ type: "text", text: e.message }] }),
);
check(chatSpawn.isError === true, "un MCP del chat no puede llamar a jav_spawn_agents", chatSpawn);
await chatClient.close();

const recursion = await rawRpc(PORT, "spawnAgents", { ...SPAWN_PROBE, chat: true });
check(!recursion.ok && recursion.error === "Un agente lanzado por Jav no puede lanzar más agentes.", "spawnAgents con chat: true se rechaza (sin recursión)", recursion);
for (const method of ["agentsStatus", "stopAgents"]) {
  const r = await rawRpc(PORT, method, { groupId: "gsmoke", chat: true });
  check(!r.ok && r.error === "Un agente lanzado por Jav no puede lanzar más agentes.", `${method} con chat: true se rechaza`, r);
}

// Páginas con su cuenta de nodos y la fecha del documento: un lote de contenedores cambiaría ambas.
const rootsOf = async () => {
  const st = JSON.parse((await tool("jav_get_state")).text) as { document: { updatedAt: string }; pages: unknown[] };
  return { updatedAt: st.document.updatedAt, pages: st.pages };
};
const before = JSON.stringify(await rootsOf());
const badModel = await client.callTool({ name: "jav_spawn_agents", arguments: { task: "Compara una tarjeta", mode: "compare", agents: [{ model: "modelo-inventado" }] } });
check(badModel.isError === true, "jav_spawn_agents con un modelo desconocido falla", (badModel.content as Content[])[0]?.text);
const noPart = await client.callTool({ name: "jav_spawn_agents", arguments: { task: "Landing", mode: "split", agents: [{ part: "Cabecera" }, {}] } });
check(noPart.isError === true, "jav_spawn_agents en split sin parte falla", (noPart.content as Content[])[0]?.text);
check(JSON.stringify(await rootsOf()) === before, "los lanzamientos rechazados no dejan contenedores en la página");
const tooMany = await client.callTool({ name: "jav_spawn_agents", arguments: { task: "x", mode: "compare", agents: Array.from({ length: 7 }, () => ({})) } }).then(
  (r) => r,
  (e: Error) => ({ isError: true, content: [{ type: "text", text: e.message }] }),
);
check(tooMany.isError === true, "jav_spawn_agents con 7 agentes falla");
const status = await client.callTool({ name: "jav_agents_status", arguments: { groupId: "gnoexiste", waitSeconds: 0 } });
check(status.isError === true && ((status.content as Content[])[0]?.text ?? "").includes("Ese grupo no existe"), "jav_agents_status de un grupo inexistente falla", status.content);
const stop = await client.callTool({ name: "jav_stop_agents", arguments: { groupId: "gnoexiste" } });
check(stop.isError === true && ((stop.content as Content[])[0]?.text ?? "").includes("Ese grupo no existe"), "jav_stop_agents de un grupo inexistente falla", stop.content);
// El WebSocket no expone los métodos del MCP: spawnAgents no está en el RPC del editor (lo comprueban las pruebas de messages.ts).

// ---------- 9b. Variantes (spec 019 · V9) ----------
// Igual que arriba: solo registro y rechazos. Cada rechazo llega antes de crear copias o lanzar a nadie.
console.log("\n· Variantes");
check(tools.some((t) => t.name === "jav_pick_variant"), "listTools (agente externo) ofrece jav_pick_variant");
check(!readNames.includes("jav_pick_variant") && !chatNames.includes("jav_pick_variant"), "un MCP del chat (JAV_ALLOWED_TOOLS) no ve jav_pick_variant", { readNames, chatNames });
type Schema = { properties?: Record<string, { enum?: string[]; items?: { properties?: Record<string, unknown> } }>; required?: string[] };
const spawnSchema = tools.find((t) => t.name === "jav_spawn_agents")?.inputSchema as Schema | undefined;
const spawnProps = spawnSchema?.properties ?? {};
check(
  ["split", "compare", "variants"].every((m) => spawnProps.mode?.enum?.includes(m)),
  "el esquema de jav_spawn_agents tiene mode con variants",
  spawnProps.mode,
);
check(
  ["sourceId", "axis", "judge"].every((k) => k in spawnProps) && ["direction", "style"].every((k) => k in (spawnProps.agents?.items?.properties ?? {})),
  "el esquema de jav_spawn_agents tiene sourceId, axis, judge y agents[].direction/style",
  Object.keys(spawnProps),
);
check(!spawnSchema?.required?.includes("task"), "task es opcional en el esquema (variants la admite vacía)", spawnSchema?.required);
const statusTool = tools.find((t) => t.name === "jav_agents_status");
check(statusTool?.description?.includes("variants"), "la descripción de jav_agents_status menciona variants", statusTool?.description);
const pickSchema = tools.find((t) => t.name === "jav_pick_variant")?.inputSchema as Schema | undefined;
check(
  JSON.stringify(pickSchema?.properties?.action?.enum ?? []) === '["archive","delete"]' && ["groupId", "zoneId"].every((k) => pickSchema?.required?.includes(k)),
  "jav_pick_variant pide groupId y zoneId, con action archive|delete",
  pickSchema,
);

const errText = (r: { content?: unknown }) => ((r.content as Content[] | undefined)?.[0]?.text ?? "");
const callSafe = (name: string, args: Record<string, unknown>) =>
  client.callTool({ name, arguments: args }).then(
    (r) => r as { isError?: boolean; content?: unknown },
    (e: Error) => ({ isError: true, content: [{ type: "text", text: e.message }] }),
  );
// Sin Claude ni Codex instalados el rechazo es otro, pero sigue siendo un rechazo sin efectos.
const NO_PROVIDER = /No hay ningún agente instalado/;
const anyFrame = JSON.parse((await tool("jav_get_state")).text).topLevel?.find((n: { type?: string }) => n.type === "frame")?.id as string | undefined;
const beforeVariants = JSON.stringify(await rootsOf());
const variantRejects: [string, Record<string, unknown>, RegExp][] = [
  ["sin agentes", { mode: "variants", sourceId: anyFrame ?? "h1", agents: [] }, /agents|agentes/],
  ["sin sourceId", { mode: "variants", agents: [{}, {}] }, /Selecciona un frame para pedir variantes/],
  ["con target", { mode: "variants", sourceId: anyFrame ?? "h1", agents: [{}, {}], target: { kind: "screens" } }, /junto al original/],
  ["style con axis layout", { mode: "variants", sourceId: anyFrame ?? "h1", agents: [{ style: "editorial" }, {}] }, /./],
  ["style desconocido", { mode: "variants", sourceId: anyFrame ?? "h1", axis: "style", agents: [{ style: "no-existe" }, {}] }, /estilo desconocido/],
  ["origen inexistente", { mode: "variants", sourceId: "nadaaqui", agents: [{}, {}] }, /La selección ya no existe/],
];
for (const [what, args, expected] of variantRejects) {
  const r = await callSafe("jav_spawn_agents", args);
  const text = errText(r);
  check(r.isError === true && (expected.test(text) || NO_PROVIDER.test(text)), `jav_spawn_agents variants ${what} se rechaza`, text);
}
const sevenVariants = await callSafe("jav_spawn_agents", { mode: "variants", sourceId: anyFrame ?? "h1", agents: Array.from({ length: 7 }, () => ({})) });
check(sevenVariants.isError === true, "jav_spawn_agents variants con 7 agentes se rechaza", errText(sevenVariants));
const longDirection = await callSafe("jav_spawn_agents", { mode: "variants", sourceId: anyFrame ?? "h1", agents: [{ direction: "x".repeat(81) }, {}] });
check(longDirection.isError === true, "jav_spawn_agents variants con direction > 80 se rechaza", errText(longDirection));
check(JSON.stringify(await rootsOf()) === beforeVariants, "los lanzamientos de variantes rechazados no dejan copias en el documento");

const pickMissing = await callSafe("jav_pick_variant", { groupId: "gnoexiste", zoneId: "z1" });
check(pickMissing.isError === true && errText(pickMissing).includes("Ese grupo no existe"), "jav_pick_variant de un grupo inexistente falla", errText(pickMissing));
const pickBadAction = await callSafe("jav_pick_variant", { groupId: "gnoexiste", zoneId: "z1", action: "explode" });
check(pickBadAction.isError === true, "jav_pick_variant con action desconocida falla", errText(pickBadAction));
const pickRecursion = await rawRpc(PORT, "pickVariant", { groupId: "gsmoke", zoneId: "z1", chat: true });
check(!pickRecursion.ok && pickRecursion.error === "Un agente lanzado por Jav no puede lanzar más agentes.", "pickVariant con chat: true se rechaza (sin recursión)", pickRecursion);
const variantsRecursion = await rawRpc(PORT, "spawnAgents", { mode: "variants", sourceId: anyFrame ?? "h1", agents: [{}, {}], agent: "Jav Smoke", chat: true });
check(!variantsRecursion.ok && variantsRecursion.error === "Un agente lanzado por Jav no puede lanzar más agentes.", "spawnAgents variants con chat: true se rechaza", variantsRecursion);
check(JSON.stringify(await rootsOf()) === beforeVariants, "ningún rechazo de variantes ni de pickVariant cambia el documento");

// Servidor con JAV_SPAWN=0: los métodos existen pero se niegan (otro puerto y otros documentos).
const OFF_PORT = [PORT + 3, PORT + 4].find((p) => unsafePort({ p }) === null)!;
const OFF_DOCS = join(tmp, "documents-spawn-off");
mkdirSync(OFF_DOCS);
children.push(
  spawn(join(ROOT, "node_modules/.bin/tsx"), ["src/server/main.ts"], {
    cwd: ROOT,
    env: { ...ENV, JAV_PORT: String(OFF_PORT), JAV_DOCS_DIR: OFF_DOCS, JAV_SPAWN: "0" },
    stdio: "ignore",
    detached: true,
  }),
);
await until(async () => (await fetch(`http://127.0.0.1:${OFF_PORT}/api/health`)).ok, 15_000, "el servidor con JAV_SPAWN=0");
const off = await rawRpc(OFF_PORT, "spawnAgents", SPAWN_PROBE);
check(!off.ok && off.error === "El lanzamiento de agentes por MCP está desactivado (JAV_SPAWN=0).", "con JAV_SPAWN=0 spawnAgents se rechaza", off);
const offChat = await rawRpc(OFF_PORT, "spawnAgents", { ...SPAWN_PROBE, chat: true });
check(!offChat.ok && offChat.error === "Un agente lanzado por Jav no puede lanzar más agentes.", "con JAV_SPAWN=0, chat: true sigue dando el error de recursión primero", offChat);
const offPick = await rawRpc(OFF_PORT, "pickVariant", { groupId: "gsmoke", zoneId: "z1", agent: "Jav Smoke" });
check(!offPick.ok && offPick.error === "El lanzamiento de agentes por MCP está desactivado (JAV_SPAWN=0).", "con JAV_SPAWN=0 pickVariant se rechaza", offPick);
// Política de siempre en /api/rpc: sin x-jav-client, 403; con Origin ajeno, 403; Host ajeno, 421.
const noHeader = await fetch(`http://127.0.0.1:${PORT}/api/rpc`, { method: "POST", body: JSON.stringify({ method: "spawnAgents", params: SPAWN_PROBE }) });
check(noHeader.status === 403, "POST /api/rpc spawnAgents sin x-jav-client → 403", noHeader.status);
const noHeaderPick = await fetch(`http://127.0.0.1:${PORT}/api/rpc`, { method: "POST", body: JSON.stringify({ method: "pickVariant", params: { groupId: "gsmoke", zoneId: "z1" } }) });
check(noHeaderPick.status === 403, "POST /api/rpc pickVariant sin x-jav-client → 403", noHeaderPick.status);
const evil = await fetch(`http://127.0.0.1:${PORT}/api/rpc`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-jav-client": "x", origin: "https://evil.example" },
  body: JSON.stringify({ method: "spawnAgents", params: SPAWN_PROBE }),
});
check(evil.status === 403, "POST /api/rpc spawnAgents con Origin ajeno → 403", evil.status);

console.log((await tool("jav_get_guidelines", { topic: "workflow" })).text.split("\n")[0]);
await client.close();
cdp.close();

check(pageErrors.length === 0, "el editor no lanzó errores de JavaScript", pageErrors);
console.log(`\nSalida en ${OUT}`);
if (failures.length) {
  console.error(`\n${failures.length} comprobación(es) fallida(s):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("Todas las comprobaciones pasaron.");
process.exit(0);
