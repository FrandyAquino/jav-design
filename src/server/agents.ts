import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { PROVIDERS, type AgentProvider, type ChatItem, type ChatThread, type ProviderInfo } from "../core/chat.ts";

const MCP_PREFIX = "mcp__jav-design__";
const MAX_THREADS = 30;
const MAX_ITEMS = 400;

const SYSTEM_PROMPT = [
  "Trabajas dentro de Jav Design, el canvas de diseño local del usuario, que te habla desde el chat del propio editor.",
  "Diseña solo con las herramientas jav_* (MCP jav-design); el usuario ve cada cambio en vivo.",
  "La primera vez llama jav_get_state y jav_get_guidelines('workflow'). Construye por secciones con jav_batch_design (intent corto) y verifica cada sección con jav_screenshot.",
  "Si el usuario seleccionó nodos, trabaja sobre ellos salvo que pida otra cosa.",
  "Responde en español, breve: qué hiciste y los ids principales. No pegues JSON ni el árbol de nodos.",
].join("\n");

export interface AgentContext {
  docId: string;
  docName: string;
  selection: { id: string; name: string }[];
}

export interface SendInput {
  threadId?: string;
  provider: AgentProvider;
  model: string;
  prompt: string;
}

// ── Interpretación de los streams ─────────────────────────────────────

function push(thread: ChatThread, item: Omit<ChatItem, "id" | "at">): ChatItem {
  const full: ChatItem = { id: (thread.items.at(-1)?.id ?? 0) + 1, at: new Date().toISOString(), ...item };
  thread.items.push(full);
  return full;
}

function closeTool(thread: ChatThread, ref: string, ok: boolean, detail?: string) {
  const item = thread.items.findLast((i) => i.ref === ref);
  if (!item) return;
  item.status = ok ? "done" : "error";
  if (!ok && detail) item.text = `${item.text ? `${item.text} · ` : ""}${detail.slice(0, 300)}`;
}

/** Resumen corto de los argumentos de una herramienta para el chat. */
export function toolSummary(tool: string, input: unknown): string {
  const args = (input ?? {}) as Record<string, unknown>;
  if (typeof args.intent === "string") return args.intent;
  if (typeof args.query === "string") return args.query;
  if (typeof args.topic === "string") return args.topic;
  if (typeof args.command === "string") return args.command.slice(0, 120);
  if (typeof args.id === "string") return args.id;
  if (Array.isArray(args.ids)) return args.ids.slice(0, 4).join(", ");
  if (typeof args.kit === "string") return args.kit;
  void tool;
  return "";
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === "object" && "text" in c && typeof c.text === "string" ? c.text : ""))
      .join(" ")
      .trim();
  }
  return "";
}

type Json = Record<string, any>;

/** Aplica una línea de `claude -p --output-format stream-json` a la conversación. */
export function applyClaudeEvent(thread: ChatThread, ev: Json) {
  switch (ev.type) {
    case "system":
      if (ev.subtype === "init" && ev.session_id) thread.sessionId = ev.session_id;
      return;
    case "assistant":
      for (const block of ev.message?.content ?? []) {
        if (block.type === "text" && block.text?.trim()) push(thread, { kind: "assistant", text: block.text.trim() });
        if (block.type === "tool_use" && block.name !== "ToolSearch") {
          const tool = String(block.name).replace(MCP_PREFIX, "");
          push(thread, { kind: "tool", tool, text: toolSummary(tool, block.input), status: "running", ref: block.id });
        }
      }
      return;
    case "user":
      for (const block of ev.message?.content ?? []) {
        if (block.type === "tool_result") closeTool(thread, block.tool_use_id, !block.is_error, resultText(block.content));
      }
      return;
    case "result":
      if (ev.session_id) thread.sessionId = ev.session_id;
      if (typeof ev.total_cost_usd === "number") thread.costUsd = (thread.costUsd ?? 0) + ev.total_cost_usd;
      if (ev.is_error) push(thread, { kind: "error", text: String(ev.result || ev.subtype || "el agente terminó con error") });
      return;
  }
}

/** Aplica una línea de `codex exec --json` a la conversación. */
export function applyCodexEvent(thread: ChatThread, ev: Json) {
  const item = ev.item as Json | undefined;
  switch (ev.type) {
    case "thread.started":
      thread.sessionId = ev.thread_id;
      return;
    case "item.started":
      if (item?.type === "mcp_tool_call") {
        push(thread, { kind: "tool", tool: item.tool, text: toolSummary(item.tool, item.arguments), status: "running", ref: item.id });
      } else if (item?.type === "command_execution") {
        push(thread, { kind: "tool", tool: "comando", text: String(item.command ?? "").slice(0, 120), status: "running", ref: item.id });
      }
      return;
    case "item.completed":
      if (!item) return;
      if (item.type === "agent_message" && item.text?.trim()) push(thread, { kind: "assistant", text: item.text.trim() });
      else if (item.type === "mcp_tool_call" || item.type === "command_execution") {
        const failed = item.status === "failed" || !!item.error || (typeof item.exit_code === "number" && item.exit_code !== 0);
        closeTool(thread, item.id, !failed, item.error?.message);
      } else if (item.type === "error" && !/under-development features/i.test(item.message ?? "")) {
        push(thread, { kind: "error", text: String(item.message) });
      }
      return;
    case "turn.failed":
      push(thread, { kind: "error", text: String(ev.error?.message ?? "el turno falló") });
      return;
    case "error":
      push(thread, { kind: "error", text: String(ev.message ?? "error de Codex") });
      return;
  }
}

// ── Lanzamiento ───────────────────────────────────────────────────────

function findBinary(name: string): string | null {
  const dirs = [...(process.env.PATH ?? "").split(delimiter), join(homedir(), ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  for (const dir of dirs) {
    const file = join(dir, name);
    if (dir && existsSync(file)) return file;
  }
  return null;
}

function contextBlock(ctx: AgentContext): string {
  const sel = ctx.selection.length
    ? ctx.selection.map((s) => `${s.name} (${s.id})`).join(", ")
    : "nada";
  return `[Contexto de Jav Design · documento: ${ctx.docName} (${ctx.docId}) · selección: ${sel}]`;
}

export class AgentRunner extends EventEmitter {
  threads = new Map<string, ChatThread>();
  private procs = new Map<string, ChildProcess>();
  private stopped = new Set<string>();
  private saveTimer?: NodeJS.Timeout;
  private bins: Record<AgentProvider, string | null> = { claude: findBinary("claude"), codex: findBinary("codex") };
  private readonly file: string;
  private readonly workdir = join(homedir(), ".jav-design", "agent");

  constructor(
    dataDir: string,
    private opts: { port: number; mcpEntry: string; tsx: string; context: () => Promise<AgentContext> },
  ) {
    super();
    this.file = join(dataDir, ".agents.json");
  }

  async init() {
    await mkdir(this.workdir, { recursive: true });
    try {
      const saved = JSON.parse(await readFile(this.file, "utf8")) as ChatThread[];
      for (const t of saved) {
        // Un proceso que corría cuando se apagó el servidor ya no existe.
        if (t.status === "running") t.status = "idle";
        for (const i of t.items) if (i.status === "running") i.status = "error";
        this.threads.set(t.id, t);
      }
    } catch {
      // Sin historial previo.
    }
  }

  providers(): ProviderInfo[] {
    return PROVIDERS.map((p) => ({ ...p, available: !!this.bins[p.id] }));
  }

  list(): ChatThread[] {
    return [...this.threads.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async send(input: SendInput): Promise<ChatThread> {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error("escribe un mensaje");
    const provider = PROVIDERS.find((p) => p.id === input.provider);
    if (!provider) throw new Error(`proveedor desconocido "${input.provider}"`);
    const bin = this.bins[provider.id];
    if (!bin) throw new Error(`${provider.label} no está instalado (no se encontró "${provider.id}" en el PATH)`);

    let thread = input.threadId ? this.threads.get(input.threadId) : undefined;
    if (input.threadId && !thread) throw new Error("la conversación ya no existe");
    if (thread && thread.provider !== provider.id) throw new Error("esta conversación es de otro agente; abre una nueva");
    if (thread?.status === "running") throw new Error("el agente sigue trabajando; espera o detenlo");
    const now = new Date().toISOString();
    if (!thread) {
      thread = {
        id: `t${Date.now().toString(36)}`,
        provider: provider.id,
        model: input.model,
        title: prompt.replace(/\s+/g, " ").slice(0, 60),
        status: "idle",
        items: [],
        createdAt: now,
        updatedAt: now,
      };
      this.threads.set(thread.id, thread);
      this.prune();
    }
    thread.model = input.model;
    thread.status = "running";
    thread.updatedAt = now;
    push(thread, { kind: "user", text: prompt });

    const full = `${contextBlock(await this.opts.context())}\n\n${prompt}`;
    const { args, stdin } = provider.id === "claude" ? this.claudeArgs(thread, full) : this.codexArgs(thread, full);
    this.launch(thread, bin, args, stdin);
    this.touch(thread);
    return thread;
  }

  stop(threadId: string) {
    const proc = this.procs.get(threadId);
    if (!proc?.pid) return;
    this.stopped.add(threadId);
    try {
      process.kill(-proc.pid, "SIGTERM");
    } catch {
      proc.kill("SIGTERM");
    }
  }

  remove(threadId: string) {
    this.stop(threadId);
    this.threads.delete(threadId);
    this.emit("removed", threadId);
    this.scheduleSave();
  }

  stopAll() {
    for (const id of this.procs.keys()) this.stop(id);
  }

  private mcpEnv(agentName: string) {
    return { JAV_AGENT_NAME: agentName, JAV_PORT: String(this.opts.port) };
  }

  private claudeArgs(thread: ChatThread, prompt: string) {
    const config = {
      mcpServers: {
        "jav-design": { command: this.opts.tsx, args: [this.opts.mcpEntry], env: this.mcpEnv("Claude") },
      },
    };
    const args = [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      "--mcp-config", JSON.stringify(config),
      "--strict-mcp-config",
      "--allowedTools", "mcp__jav-design",
      "--permission-mode", "dontAsk",
      "--append-system-prompt", SYSTEM_PROMPT,
    ];
    if (thread.model) args.push("--model", thread.model);
    if (thread.sessionId) args.push("--resume", thread.sessionId);
    // El prompt va por stdin: --allowedTools es variádico y se tragaría un argumento posicional.
    return { args, stdin: prompt };
  }

  private codexArgs(thread: ChatThread, prompt: string) {
    const toml = (v: string) => JSON.stringify(v);
    const env = Object.entries(this.mcpEnv("Codex")).map(([k, v]) => `${k}=${toml(v)}`).join(",");
    const options = [
      "--json",
      "--skip-git-repo-check",
      "-c", `mcp_servers.jav-design.command=${toml(this.opts.tsx)}`,
      "-c", `mcp_servers.jav-design.args=[${toml(this.opts.mcpEntry)}]`,
      "-c", `mcp_servers.jav-design.env={${env}}`,
      "-c", `mcp_servers.jav-design.default_tools_approval_mode="approve"`,
      "-c", "suppress_unstable_features_warning=true",
    ];
    if (thread.model) options.push("-m", thread.model);
    const text = thread.sessionId ? prompt : `${SYSTEM_PROMPT}\n\n${prompt}`;
    // `resume` no admite -s ni -C: el sandbox de solo lectura se fija por config.
    const args = thread.sessionId
      ? ["exec", "resume", ...options, "-c", 'sandbox_mode="read-only"', thread.sessionId, "-"]
      : ["exec", ...options, "-s", "read-only", "-"];
    return { args, stdin: text };
  }

  private launch(thread: ChatThread, bin: string, args: string[], stdin: string) {
    const apply = thread.provider === "claude" ? applyClaudeEvent : applyCodexEvent;
    const proc = spawn(bin, args, { cwd: this.workdir, env: process.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    this.procs.set(thread.id, proc);
    proc.stdin.end(stdin);
    let stderr = "";
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    createInterface({ input: proc.stdout }).on("line", (line) => {
      let ev: Json;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      apply(thread, ev);
      this.touch(thread);
    });
    proc.on("error", (err) => {
      push(thread, { kind: "error", text: `no se pudo iniciar ${bin}: ${err.message}` });
      this.finish(thread, true);
    });
    proc.on("close", (code) => {
      if (this.procs.get(thread.id) !== proc) return;
      const stopped = this.stopped.delete(thread.id);
      for (const i of thread.items) if (i.status === "running") i.status = stopped ? "error" : "done";
      const lastError = thread.items.at(-1)?.kind === "error";
      if (stopped) push(thread, { kind: "status", text: "Detenido" });
      else if (code !== 0 && !lastError) {
        const tail = stderr.trim().split("\n").filter((l) => !/^\s*$/.test(l)).slice(-3).join("\n");
        push(thread, { kind: "error", text: tail || `el agente terminó con código ${code}` });
      }
      this.finish(thread, !stopped && code !== 0);
    });
  }

  private finish(thread: ChatThread, failed: boolean) {
    this.procs.delete(thread.id);
    thread.status = failed ? "error" : "idle";
    this.touch(thread);
  }

  private touch(thread: ChatThread) {
    if (thread.items.length > MAX_ITEMS) thread.items.splice(0, thread.items.length - MAX_ITEMS);
    thread.updatedAt = new Date().toISOString();
    this.emit("thread", thread);
    this.scheduleSave();
  }

  private prune() {
    const old = this.list().slice(MAX_THREADS);
    for (const t of old) if (t.status !== "running") this.threads.delete(t.id);
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), 500);
  }

  async save() {
    clearTimeout(this.saveTimer);
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.list(), null, 1));
    await rename(tmp, this.file);
  }
}
