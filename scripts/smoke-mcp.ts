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
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const argv = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
};
const positional = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1] === "--port"));
const OUT = resolve(positional[0] ?? join(process.cwd(), ".factory", "smoke"));
const PORT = Number(flag("port", "4592"));
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 64535 || PORT === 4573 || PORT === 5173) {
  console.error(`Puerto no válido: ${PORT}. Usa uno libre entre 1024 y 64535 (nunca 4573 ni 5173, los reales de Jav/Vite).`);
  process.exit(2);
}
const DEBUG_PORT = PORT + 1000;
const STATIC_PORT = PORT + 2000;
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
mkdirSync(OUT, { recursive: true });

// ---------- Comprobaciones ----------
const failures: string[] = [];
function check(ok: unknown, what: string, detail?: unknown) {
  if (ok) console.log(`  ✓ ${what}`);
  else {
    failures.push(what);
    console.log(`  ✗ ${what}${detail === undefined ? "" : `\n    ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
}

// ---------- Procesos y limpieza ----------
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
const ENV = { ...baseEnv, JAV_PORT: String(PORT), JAV_DOCS_DIR: DOCS } as Record<string, string>;
children.push(spawn(join(ROOT, "node_modules/.bin/tsx"), ["src/server/main.ts"], { cwd: ROOT, env: ENV, stdio: "ignore", detached: true }));
await until(async () => (await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok, 15_000, "el servidor aislado");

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
);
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
const bad = await client.callTool({ name: "jav_batch_design", arguments: { ops: [{ op: "insert", node: { type: "text", colour: "red" } }] } });
console.log("error esperado:", (bad.content as Content[])[0].text);
check(bad.isError === true, "un lote inválido devuelve error");

const found = JSON.parse((await tool("jav_search_nodes", { query: "login" })).text);
console.log("búsqueda 'login':", found.results.map((r: { id: string; name: string }) => `${r.name} (${r.id})`).join(", "));

const loginText = await screenshot(batch.bindings.screen, "login.png");
check(loginText === `${batch.bindings.screen}: 390×844px`, "captura sin context: mismo texto y tamaño que antes", loginText);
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
check(sec.summary.some((s: string) => s === `cambió color de texto «Cita» (${sec.bindings["t2.Cita"]})`), "summary del update sobre @t2.Cita", sec.summary);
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
const m = /^(\S+): (\d+)×(\d+)px con 120 px de contexto; el nodo ocupa x (\d+), y (\d+), (\d+)×(\d+) px dentro de la imagen$/.exec(ctxText);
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
const canvasSize = /: (\d+)×(\d+)px$/.exec(secText);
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
