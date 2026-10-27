/**
 * Prueba de punta a punta del servidor MCP: se comporta como un agente.
 * Uso: npx tsx scripts/smoke-mcp.ts [carpeta-de-salida]
 * Requiere el editor abierto para jav_screenshot.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const out = process.argv[2] ?? join(process.cwd(), "smoke-out");
await mkdir(out, { recursive: true });

const root = fileURLToPath(new URL("..", import.meta.url));
const client = new Client({ name: "jav-smoke", version: "0.1.0" });
await client.connect(
  new StdioClientTransport({
    command: join(root, "node_modules/.bin/tsx"),
    args: [join(root, "src/server/mcp.ts")],
    env: { ...process.env, JAV_AGENT_NAME: "Jav Smoke" } as Record<string, string>,
  }),
);

type Content = { type: string; text?: string; data?: string };
async function tool(name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as { content: Content[]; isError?: boolean };
  const text = res.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (res.isError) throw new Error(`${name}: ${text}`);
  return { text, content: res.content };
}

const { tools } = await client.listTools();
console.log(`herramientas (${tools.length}):`, tools.map((t) => t.name).join(", "));

const state = JSON.parse((await tool("jav_get_state")).text);
console.log("documento:", state.document.name, "· editor:", state.editorConnected, "· componentes:", state.components.map((c: { name: string }) => c.name).join(", "));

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

// Override en un hijo de instancia con la sintaxis instancia/hijo.
await tool("jav_batch_design", {
  intent: "Texto del botón",
  ops: [
    { op: "update", id: `${batch.bindings.cta}/btn-label`, props: { text: "Entrar a Jav" } },
    { op: "update", id: `${batch.bindings.cta}/btn-icon`, props: { icon: "log-in" } },
  ],
});

// Un error de validación debe volver claro y no aplicar nada.
const bad = await client.callTool({ name: "jav_batch_design", arguments: { ops: [{ op: "insert", node: { type: "text", colour: "red" } }] } });
console.log("error esperado:", (bad.content as Content[])[0].text);

const found = JSON.parse((await tool("jav_search_nodes", { query: "login" })).text);
console.log("búsqueda 'login':", found.results.map((r: { id: string; name: string }) => `${r.name} (${r.id})`).join(", "));

for (const [id, file] of [[batch.bindings.screen, "login.png"], ["jav-dashboard", "dashboard.png"]] as const) {
  const shot = await tool("jav_screenshot", { id, scale: 1 });
  const img = shot.content.find((c) => c.type === "image");
  if (img?.data) {
    await writeFile(join(out, file), Buffer.from(img.data, "base64"));
    console.log("captura:", join(out, file), shot.text);
  }
}

console.log((await tool("jav_export_html", { id: batch.bindings.screen, path: join(out, "login.html") })).text);
console.log((await tool("jav_get_guidelines", { topic: "workflow" })).text.split("\n")[0]);
await client.close();
