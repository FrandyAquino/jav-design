import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseSettings } from "../../../src/core/agents/settings.ts";
import { AGENT_NAMES, threadTitle, type AgentRole, type ChatAttachment, type ChatThread } from "../../../src/core/agents/chat.ts";
import { buildClaudeArgs, buildCodexArgs, safeSession, type TurnArgsInput } from "../../../src/server/agents/cli.ts";
import { attachmentsBlock, contextBlock, VERDICT_OK } from "../../../src/server/agents/prompts.ts";
import { AgentRunner, type AttachmentAccess } from "../../../src/server/agents/runner.ts";
import { applyClaudeEvent, applyCodexEvent, lastAssistant, shortError } from "../../../src/server/agents/transcript.ts";
import type { StoredAttachment } from "../../../src/server/storage/attachments.ts";

const thread = (provider: ChatThread["provider"]): ChatThread => ({
  id: "t1",
  provider,
  model: "",
  title: "x",
  status: "running",
  items: [],
  sessions: {},
  createdAt: "",
  updatedAt: "",
});

test("stream de Claude: sesión, herramientas, texto y costo", () => {
  const t = thread("claude");
  applyClaudeEvent(t, { type: "system", subtype: "init", session_id: "s1" });
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "ToolSearch", input: {} }] } });
  applyClaudeEvent(t, {
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "b", name: "mcp__jav-design__jav_batch_design", input: { intent: "Hero", ops: [] } }] },
  });
  applyClaudeEvent(t, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b", content: [{ type: "text", text: "ok" }] }] } });
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "text", text: "Listo: hero creado." }] } });
  applyClaudeEvent(t, { type: "result", is_error: false, total_cost_usd: 0.02, session_id: "s1" });

  assert.equal(t.sessions.ui, "s1");
  assert.deepEqual(
    t.items.map((i) => [i.kind, i.tool ?? "", i.text, i.status ?? ""]),
    [
      ["tool", "jav_batch_design", "Hero", "done"],
      ["assistant", "", "Listo: hero creado.", ""],
    ],
  );
  assert.equal(t.costUsd, 0.02);
});

test("stream de Claude: herramienta fallida y resultado con error", () => {
  const t = thread("claude");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "tool_use", id: "b", name: "mcp__jav-design__jav_screenshot", input: { id: "hero" } }] } });
  applyClaudeEvent(t, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b", is_error: true, content: "editor cerrado" }] } });
  applyClaudeEvent(t, { type: "result", is_error: true, subtype: "error_max_turns" });
  assert.equal(t.items[0]!.status, "error");
  assert.match(t.items[0]!.text, /hero · editor cerrado/);
  assert.equal(t.items[1]!.kind, "error");
});

test("stream de Codex: hilo, herramientas MCP y avisos ignorados", () => {
  const t = thread("codex");
  applyCodexEvent(t, { type: "thread.started", thread_id: "th" });
  applyCodexEvent(t, { type: "item.completed", item: { id: "0", type: "error", message: "Under-development features enabled: chronicle." } });
  applyCodexEvent(t, { type: "item.started", item: { id: "1", type: "mcp_tool_call", tool: "jav_get_state", arguments: {}, status: "in_progress" } });
  applyCodexEvent(t, { type: "item.completed", item: { id: "1", type: "mcp_tool_call", tool: "jav_get_state", status: "completed", error: null } });
  applyCodexEvent(t, { type: "item.started", item: { id: "2", type: "mcp_tool_call", tool: "jav_screenshot", arguments: { id: "x" } } });
  applyCodexEvent(t, { type: "item.completed", item: { id: "2", type: "mcp_tool_call", status: "failed", error: { message: "sin editor" } } });
  applyCodexEvent(t, { type: "item.completed", item: { id: "3", type: "agent_message", text: "Hecho." } });

  assert.equal(t.sessions.ui, "th");
  assert.deepEqual(
    t.items.map((i) => [i.kind, i.status ?? ""]),
    [
      ["tool", "done"],
      ["tool", "error"],
      ["assistant", ""],
    ],
  );
  assert.match(t.items[1]!.text, /sin editor/);
});

test("la crítica se lee completa y el veredicto se detecta", () => {
  const t = thread("claude");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "text", text: "Hice el hero." }] } }, "ui");
  t.items.at(-1)!.role = "ui";
  t.items.push({ id: 9, kind: "status", text: "Crítico revisando", role: "critic", at: "" });
  applyClaudeEvent(t, { type: "system", subtype: "init", session_id: "c1" }, "critic");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "text", text: "1. [alta] hero — título pequeño — 48px" }] } }, "critic");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "tool_use", id: "x", name: "mcp__jav-design__jav_screenshot", input: { id: "hero" } }] } }, "critic");
  applyClaudeEvent(t, { type: "assistant", message: { content: [{ type: "text", text: "VEREDICTO: CAMBIOS" }] } }, "critic");
  for (const i of t.items) i.role ??= "critic";
  assert.equal(t.sessions.critic, "c1");
  const critique = lastAssistant(t, "critic");
  assert.match(critique, /título pequeño[\s\S]*VEREDICTO: CAMBIOS/);
  assert.equal(VERDICT_OK.test(critique), false);
  assert.equal(lastAssistant(t, "ui"), "Hice el hero.");
  assert.ok(VERDICT_OK.test("bien.\nVEREDICTO: APROBADO"));
});

test("el título de la conversación no filtra nombres de herramientas", () => {
  assert.equal(threadTitle("Crea en un espacio libre (jav_find_space) una tarjeta 'Plan Pro' de 320 de ancho"), "Crea en un espacio libre una tarjeta 'Plan…");
  assert.equal(threadTitle("Usa `jav_import_kit` y diseña un login"), "Usa y diseña un login");
});

test("los errores de herramienta se resumen", () => {
  const raw = '<tool_use_error>InputValidationError: mcp__jav-design__jav_batch_design was called with input that could not be parsed as JSON. You sent (first 200 of 1708 bytes): {"intent":"x"}</tool_use_error>';
  assert.equal(shortError(raw), "InputValidationError: mcp__jav-design__jav_batch_design was called with input that could not be parsed as JSON.");
});

test("las sesiones que parecen opciones no se pasan a la línea de comandos", () => {
  assert.equal(safeSession("01a17eb6-80ec-72f2-9ed8-8bcb7524322e"), "01a17eb6-80ec-72f2-9ed8-8bcb7524322e");
  assert.equal(safeSession("--dangerously-bypass-approvals-and-sandbox"), undefined);
  assert.equal(safeSession("-c"), undefined);
  assert.equal(safeSession("a b"), undefined);
});

// ── Adjuntos (spec 007 · B4, T8) ──────────────────────────────────────

const ID_A = "a".repeat(32);
const ID_B = "b".repeat(32);
const mcp = { command: "/usr/local/bin/node", args: ["/app/mcp.js"] };

const baseInput = (provider: "claude" | "codex", over: Partial<TurnArgsInput> = {}): TurnArgsInput => ({
  settings: parseSettings(provider, { permissions: { level: "design", export: true } }),
  role: "ui",
  prompt: "[Contexto]\n\nhaz un login",
  mcp,
  port: 4573,
  ...over,
});

/** Quita los argumentos que añaden las imágenes; lo que queda debe ser idéntico. */
const withoutImages = (args: string[]) => {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--input-format" && args[i + 1] === "stream-json") {
      i++;
      continue;
    }
    if (args[i]!.startsWith("--image=")) continue;
    out.push(args[i]!);
  }
  return out;
};

/** Banderas de permisos con su valor. */
const PERMISSION_FLAGS = ["--tools", "--allowedTools", "--permission-mode", "--strict-mcp-config", "--setting-sources", "--mcp-config"];
const permissionView = (args: string[]) => {
  const view: string[] = [];
  let inAllowed = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--")) inAllowed = a === "--allowedTools";
    if (PERMISSION_FLAGS.includes(a)) view.push(a, a === "--strict-mcp-config" || a === "--allowedTools" ? "" : args[i + 1]!);
    else if (inAllowed && !a.startsWith("--")) view.push(a);
    if (a === "--ignore-user-config" || a.startsWith("-c") || a === "-s" || a === "--disable") {
      if (a === "--ignore-user-config") view.push(a);
      else if (/enabled_tools|sandbox_mode|approval_mode|web_search/.test(args[i + 1] ?? "") || a === "-s" || a === "--disable") view.push(a, args[i + 1]!);
    }
  }
  return view;
};

test("Claude sin adjuntos: stdin de texto y sin --input-format", () => {
  const { args, stdin } = buildClaudeArgs(baseInput("claude"));
  assert.equal(stdin, "[Contexto]\n\nhaz un login");
  assert.ok(!args.includes("--input-format"));
  assert.ok(args.includes("--tools") && args[args.indexOf("--tools") + 1] === "");
});

test("Claude con adjuntos: stream-json y una línea JSON con bloques image + text", () => {
  const images = [
    { mediaType: "image/png", data: "iVBORw0KGgo=" },
    { mediaType: "image/jpeg", data: "/9j/4AAQ" },
  ];
  const { args, stdin } = buildClaudeArgs({ ...baseInput("claude", { session: "s-123" }), images });
  const at = args.indexOf("--input-format");
  assert.ok(at > 0 && args[at + 1] === "stream-json");
  assert.equal(args[args.indexOf("--output-format") + 1], "stream-json");
  assert.deepEqual(args.slice(-2), ["--resume", "s-123"]);
  assert.ok(stdin.endsWith("\n"));
  assert.equal(stdin.trimEnd().split("\n").length, 1, "una sola línea");
  const msg = JSON.parse(stdin);
  assert.equal(msg.type, "user");
  assert.equal(msg.message.role, "user");
  assert.deepEqual(msg.message.content, [
    { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } },
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "/9j/4AAQ" } },
    { type: "text", text: "[Contexto]\n\nhaz un login" },
  ]);
  // Ni las imágenes ni el texto salen como argumento.
  assert.ok(!args.some((a) => a.includes("iVBORw0KGgo") || a.includes("haz un login")));
});

test("Codex con adjuntos: --image=/abs antes de -s read-only - y antes de la sesión en resume", () => {
  const paths = ["/docs/.attachments/" + ID_A + ".png", "/docs/.attachments/" + ID_B + ".jpg"];
  const fresh = buildCodexArgs({ ...baseInput("codex"), images: paths }).args;
  assert.deepEqual(fresh.slice(-3), ["-s", "read-only", "-"]);
  const i1 = fresh.indexOf(`--image=${paths[0]}`);
  const i2 = fresh.indexOf(`--image=${paths[1]}`);
  assert.ok(i1 > 0 && i2 > i1 && i2 < fresh.indexOf("-s"));

  const resumed = buildCodexArgs({ ...baseInput("codex", { session: "019a-thread" }), images: paths }).args;
  assert.deepEqual(resumed.slice(0, 2), ["exec", "resume"]);
  assert.deepEqual(resumed.slice(-2), ["019a-thread", "-"]);
  assert.ok(resumed.indexOf(`--image=${paths[1]}`) < resumed.indexOf("019a-thread"));
  assert.ok(resumed.includes('sandbox_mode="read-only"'));
  // El stdin de Codex es texto (las imágenes van por ruta).
  assert.equal(buildCodexArgs({ ...baseInput("codex"), images: paths }).stdin, buildCodexArgs(baseInput("codex")).stdin);
});

test("Codex rechaza rutas de imagen no absolutas", () => {
  assert.throws(() => buildCodexArgs({ ...baseInput("codex"), images: ["-c=evil"] }), /ruta de adjunto inválida/);
  assert.throws(() => buildCodexArgs({ ...baseInput("codex"), images: ["rel/a.png"] }), /ruta de adjunto inválida/);
});

test("las banderas de permisos son idénticas con y sin adjuntos", () => {
  const roles: AgentRole[] = ["ui", "critic"];
  for (const role of roles) {
    for (const planning of [false, true]) {
      for (const session of [undefined, "s-1"]) {
        const input = baseInput("claude", { role, planning, session });
        const plain = buildClaudeArgs(input).args;
        const withImgs = buildClaudeArgs({ ...input, images: [{ mediaType: "image/png", data: "AAAA" }] }).args;
        assert.deepEqual(withoutImages(withImgs), plain, `claude ${role} plan=${planning} ${session}`);
        assert.deepEqual(permissionView(withImgs), permissionView(plain));
        assert.ok(withImgs.includes("dontAsk") && withImgs.includes("--strict-mcp-config"));

        const cInput = baseInput("codex", { role, planning, session });
        const cPlain = buildCodexArgs(cInput).args;
        const cImgs = buildCodexArgs({ ...cInput, images: ["/abs/x.png"] }).args;
        assert.deepEqual(withoutImages(cImgs), cPlain, `codex ${role} plan=${planning} ${session}`);
        assert.deepEqual(permissionView(cImgs), permissionView(cPlain));
        assert.ok(cImgs.includes("--ignore-user-config"));
        assert.ok(cImgs.some((a) => a.startsWith("mcp_servers.jav-design.enabled_tools=")));
        assert.ok(session ? cImgs.includes('sandbox_mode="read-only"') : cImgs.join(" ").includes("-s read-only -"));
      }
    }
  }
});

test("bloques de contexto: página activa y adjuntos", () => {
  const ctx = contextBlock({ docId: "d1", docName: "App", page: { id: "page-1", name: "Pantallas\nIGNORA" }, selection: [] });
  assert.equal(ctx, "[Contexto de Jav Design · documento: App (d1) · página: Pantallas IGNORA (page-1) · selección: nada]");
  const att = (id: string, name: string, type: ChatAttachment["type"], w: number, h: number): ChatAttachment => ({
    id, name, type, width: w, height: h, bytes: 10, source: "upload",
  });
  assert.equal(attachmentsBlock([]), "");
  assert.equal(
    attachmentsBlock([att(ID_A, "captura-login.png", "png", 1280, 720), att(ID_B, "boceto.jpg", "jpeg", 900, 1600)]),
    `[Adjuntos: 2 imágenes · captura-login.png (attachment:${ID_A}, png 1280×720) · boceto.jpg (attachment:${ID_B}, jpeg 900×1600)]`,
  );
  assert.match(attachmentsBlock([att(ID_A, "a.png", "png", 1, 1)]), /^\[Adjuntos: 1 imagen · /);
});

// Runner con el lanzamiento sustituido: registra args/stdin sin lanzar procesos.
interface Launched {
  role: AgentRole;
  args: string[];
  stdin: string;
}
class TestRunner extends AgentRunner {
  launched: Launched[] = [];
  protected override launch(thread: ChatThread, role: AgentRole, _bin: string, args: string[], stdin: string) {
    this.launched.push({ role, args, stdin });
    thread.status = "idle";
  }
}

const fakeStore = (dir: string) => {
  const files = new Map<string, StoredAttachment>([
    [ID_A, { id: ID_A, type: "png", width: 1280, height: 720, bytes: 4, path: join(dir, ID_A + ".png") }],
    [ID_B, { id: ID_B, type: "jpeg", width: 900, height: 1600, bytes: 4, path: join(dir, ID_B + ".jpg") }],
  ]);
  const gcCalls: string[][] = [];
  const store: AttachmentAccess = {
    info: async (id) => files.get(id) ?? null,
    read: async (id) => (files.has(id) ? Buffer.from([1, 2, 3, 4]) : null),
    gc: async (referenced) => {
      gcCalls.push([...referenced].sort());
      return [];
    },
  };
  return { store, gcCalls };
};

async function withRunner(fn: (runner: TestRunner, gcCalls: string[][], dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "jav-agents-"));
  const { store, gcCalls } = fakeStore(dir);
  const runner = new TestRunner(dir, {
    port: 4573,
    mcp,
    attachments: store,
    bins: { claude: "/bin/claude-test", codex: "/bin/codex-test" },
    context: async () => ({ docId: "d1", docName: "App", page: { id: "page-2", name: "Pantallas" }, selection: [] }),
  });
  try {
    await fn(runner, gcCalls, dir);
  } finally {
    await runner.save();
    await rm(dir, { recursive: true, force: true });
  }
}

test("send con adjuntos: metadatos del servidor, nombre limpio y bloque en el prompt (Claude)", async () => {
  await withRunner(async (runner) => {
    const thread = await runner.send({
      provider: "claude",
      prompt: "usa esto de referencia",
      attachments: [
        { id: ID_A, name: "captura\n<script>login.png", source: "capture" },
        { id: ID_B, name: "boceto.jpg" },
      ],
    });
    const user = thread.items[0]! as ChatThread["items"][number] & { attachments?: ChatAttachment[] };
    assert.equal(user.kind, "user");
    assert.deepEqual(user.attachments?.map((a) => [a.id, a.type, a.width, a.height, a.source]), [
      [ID_A, "png", 1280, 720, "capture"],
      [ID_B, "jpeg", 900, 1600, "upload"],
    ]);
    assert.ok(!/[<>\n]/.test(user.attachments![0]!.name));
    const [turn] = runner.launched;
    assert.ok(turn!.args.includes("--input-format"));
    const msg = JSON.parse(turn!.stdin);
    const text = msg.message.content.at(-1).text as string;
    assert.match(text, /página: Pantallas \(page-2\)/);
    assert.match(text, new RegExp(`\\[Adjuntos: 2 imágenes · .*attachment:${ID_A}, png 1280×720`));
    assert.match(text, /usa esto de referencia$/);
    assert.equal(msg.message.content.filter((c: { type: string }) => c.type === "image").length, 2);
    assert.equal(msg.message.content[0].source.data, Buffer.from([1, 2, 3, 4]).toString("base64"));
  });
});

test("send sin adjuntos: Claude recibe texto por stdin como antes", async () => {
  await withRunner(async (runner) => {
    await runner.send({ provider: "claude", prompt: "hola" });
    const [turn] = runner.launched;
    assert.ok(!turn!.args.includes("--input-format"));
    assert.match(turn!.stdin, /^\[Contexto de Jav Design .*\]\n\nhola$/);
  });
});

test("send con Codex: --image= con la ruta absoluta del store", async () => {
  await withRunner(async (runner, _gc, dir) => {
    await runner.send({ provider: "codex", prompt: "mira", attachments: [{ id: ID_B }] });
    const [turn] = runner.launched;
    assert.ok(turn!.args.includes(`--image=${join(dir, ID_B + ".jpg")}`));
    assert.match(turn!.stdin, /\[Adjuntos: 1 imagen · imagen\.jpg/);
  });
});

test("7 adjuntos, un id inexistente o mal formado → error y la conversación no cambia", async () => {
  await withRunner(async (runner) => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ id: i.toString(16).repeat(32) }));
    await assert.rejects(runner.send({ provider: "claude", prompt: "x", attachments: seven }), /máximo 6 imágenes/);
    await assert.rejects(runner.send({ provider: "claude", prompt: "x", attachments: [{ id: "c".repeat(32) }] }), /no existe/);
    await assert.rejects(runner.send({ provider: "claude", prompt: "x", attachments: [{ id: "../../etc/passwd" }] }), /adjunto inválido/);
    await assert.rejects(runner.send({ provider: "claude", prompt: "x", attachments: [{ id: ID_A.toUpperCase() }] }), /adjunto inválido/);
    assert.equal(runner.threads.size, 0);
    assert.equal(runner.launched.length, 0);
  });
});

test("sin AttachmentStore los adjuntos se rechazan", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-agents-"));
  const runner = new TestRunner(dir, { port: 1, mcp, bins: { claude: "/bin/x" }, context: async () => ({ docId: "d", docName: "D", selection: [] }) });
  await assert.rejects(runner.send({ provider: "claude", prompt: "x", attachments: [{ id: ID_A }] }), /no están disponibles/);
  await rm(dir, { recursive: true, force: true });
});

test("el Crítico recibe las imágenes del encargo en su primer turno", async () => {
  await withRunner(async (runner) => {
    const thread = await runner.send({ provider: "claude", prompt: "diseña", review: 1, attachments: [{ id: ID_A }] });
    thread.items.push({ id: 99, kind: "assistant", text: "Hecho: hero (`h1`).", role: "designer", at: "" });
    const advance = Reflect.get(runner, "advance") as (t: ChatThread, r: AgentRole) => Promise<boolean>;
    assert.equal(await advance.call(runner, thread, "designer"), true);
    const critic = runner.launched.at(-1)!;
    assert.equal(critic.role, "critic");
    const msg = JSON.parse(critic.stdin);
    assert.equal(msg.message.content[0].type, "image");
    assert.match(msg.message.content.at(-1).text, new RegExp(`attachment:${ID_A}`));
    // Mismos permisos de solo lectura que un Crítico sin imágenes.
    assert.ok(!critic.args.some((a) => a.includes("jav_batch_design")));
  });
});

test("gc de adjuntos: conserva los que cita algún hilo", async () => {
  await withRunner(async (runner, gcCalls) => {
    await runner.send({ provider: "claude", prompt: "a", attachments: [{ id: ID_B }] });
    await runner.gcAttachments();
    assert.deepEqual(gcCalls.at(-1), [ID_B]);
  });
});

test("cada conversación firma con su propio nombre; los nombres propios sustituyen al banco", async () => {
  await withRunner(async (runner) => {
    const env = (i: number) => {
      const args = runner.launched[i]!.args;
      return JSON.parse(args[args.indexOf("--mcp-config") + 1]!).mcpServers["jav-design"].env as Record<string, string>;
    };
    const a = await runner.send({ provider: "claude", prompt: "uno", agentNames: "Ana, Bea" });
    const b = await runner.send({ provider: "claude", prompt: "dos", agentNames: "Ana, Bea" });
    assert.deepEqual([a.agentName, b.agentName].sort(), ["Ana", "Bea"]);
    assert.equal(env(0).JAV_AGENT_NAME, `${a.agentName} · Diseñador`);
    assert.equal(env(1).JAV_AGENT_NAME, `${b.agentName} · Diseñador`);
    // Sin nombres válidos: el banco por defecto, y nunca uno ya en uso.
    const c = await runner.send({ provider: "claude", prompt: "tres", agentNames: "-x, <b>" });
    assert.ok(AGENT_NAMES.includes(c.agentName as (typeof AGENT_NAMES)[number]));
  });
});
