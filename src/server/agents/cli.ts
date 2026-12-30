import { isAbsolute } from "node:path";
import { effectiveEffort, toolsFor, type AgentSettings } from "../../core/agents/settings.ts";
import { agentLabel, type AgentRole } from "../../core/agents/chat.ts";
import { PLAN_PROMPT, systemPrompt } from "./prompts.ts";
import { findExecutable, systemLookup } from "./process.ts";
import { DELIVERY_TURN_ENV } from "../api/deliveryCall.ts";

// Cómo se lanza cada CLI de agente (Claude Code, Codex): binario, argumentos y stdin. Funciones puras salvo findBinary.

/** Capacidades de Codex que un agente de diseño no necesita (navegador, ordenador, apps, subagentes…). */
const CODEX_DISABLED = ["browser_use", "computer_use", "in_app_browser", "apps", "multi_agent", "image_generation"];

/** Sesiones y modelos van como argumentos: nunca pueden parecer una opción (`-…`). */
export const SAFE_ARG = /^[\w][\w.:/-]{0,99}$/;

/** Cómo lanzar el servidor MCP de Jav para los agentes del chat (tsx en desarrollo, bundle en la app). */
export interface McpLaunch {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** Binario de un CLI de agente en el PATH (en Windows, con `PATHEXT`: `claude.exe`, `codex.cmd`…). */
export function findBinary(name: string): string | null {
  return findExecutable(name, systemLookup());
}

export interface TurnArgsInput {
  settings: AgentSettings;
  role: AgentRole;
  /** Nombre de la conversación (`Nova`): con el rol, firma la presencia y la actividad del agente. */
  agentName?: string;
  /** Texto del turno (contexto + adjuntos + mensaje). Va por stdin, nunca como argumento. */
  prompt: string;
  /** Turno de plan: solo lectura. */
  planning?: boolean;
  /** Agente en paralelo (spec 021 · D5): `toolsFor` le quita deshacer, kits, estilos y documentos. Solo quita. */
  grouped?: boolean;
  /** Protocolo estructurado del coordinador (y su canal `TEAM_TOOLS`); nunca lo elige el cliente del chat. */
  team?: boolean;
  /** Sesión a reanudar; se descarta si no pasa `safeSession`. */
  session?: string;
  mcp: McpLaunch;
  port: number;
  /** El proceso recibe el valor en su entorno; el argumento de configuración lleva solo la referencia. */
  deliveryTurnEnv?: boolean;
  diagnosticTurnEnv?: boolean;
}

/** Los identificadores se heredan del proceso, nunca aparecen como valores en argv. */
function turnVariables(input: TurnArgsInput): string[] {
  const keys: string[] = [];
  if (input.deliveryTurnEnv) keys.push(DELIVERY_TURN_ENV);
  if (input.diagnosticTurnEnv) keys.push("JAV_DIAGNOSTIC_TURN");
  return keys;
}

/** Imagen para Claude: bloque `image` con base64 en la línea JSON de stdin. */
export interface ClaudeImage {
  mediaType: string;
  data: string;
}

export function mcpEnv(input: TurnArgsInput, tools: string[], remote: boolean): Record<string, string> {
  // JAV_EXPORT_SANDBOX: exportaciones solo en ~/.jav-design/exports. JAV_ALLOWED_TOOLS: el MCP solo ofrece estas.
  return {
    ...input.mcp.env,
    JAV_AGENT_NAME: agentLabel(input.agentName, input.role),
    JAV_PORT: String(input.port),
    JAV_EXPORT_SANDBOX: "1",
    JAV_ALLOWED_TOOLS: tools.join(","),
    ...(remote ? { JAV_ALLOW_REMOTE: "1" } : {}),
  };
}

/**
 * Argumentos y stdin de `claude -p`. Con imágenes se añade `--input-format stream-json` y stdin es **una** línea
 * JSON con bloques `image` (base64) + `text`; sin imágenes, stdin es el texto como siempre.
 * Las banderas de permisos (`--tools ""`, `--allowedTools`, `dontAsk`, `--strict-mcp-config`, `--setting-sources`)
 * no dependen de las imágenes.
 */
export function buildClaudeArgs(input: TurnArgsInput & { images?: readonly ClaudeImage[] }): { args: string[]; stdin: string } {
  const { settings, role, planning = false, grouped = false } = input;
  const tools = toolsFor(settings.permissions, role, planning, grouped, input.team === true);
  const remote = settings.permissions.remoteImages && !planning;
  const images = input.images ?? [];
  const env = mcpEnv(input, tools, remote);
  for (const key of turnVariables(input)) env[key] = "${" + key + "}";
  const config = {
    mcpServers: {
      "jav-design": { command: input.mcp.command, args: input.mcp.args, env },
    },
  };
  const args = [
    "-p",
    ...(images.length ? ["--input-format", "stream-json"] : []),
    "--output-format", "stream-json",
    "--verbose",
    // Texto y lotes según se escriben: la persona ve avanzar el turno desde el primer segundo.
    "--include-partial-messages",
    "--mcp-config", JSON.stringify(config),
    "--strict-mcp-config",
    // Sin herramientas integradas (ni shell ni archivos) y sin tu configuración global (allowlists, hooks).
    "--tools", "",
    "--setting-sources", "project",
    // Solo las herramientas que conceden los permisos de la conversación.
    "--allowedTools", ...tools.map((t) => `mcp__jav-design__${t}`),
    "--permission-mode", "dontAsk",
    // Sustituye al de Claude Code: sin herramientas de código, sus instrucciones solo restan foco y tiempo.
    "--system-prompt", planning ? `${systemPrompt(role, input.team)}\n\n${PLAN_PROMPT}` : systemPrompt(role, input.team),
  ];
  if (settings.model) args.push("--model", settings.model);
  // Los turnos de equipo llevan el esfuerzo que fija el coordinador; sin él, el del modelo. Los de grupo, el elegido
  // o el del modelo (el `high` por defecto es solo para un chat individual).
  const effort = input.team ? settings.effort : effectiveEffort("claude", settings, role, planning);
  if (effort) args.push("--effort", effort);
  if (settings.budgetUsd) args.push("--max-budget-usd", String(settings.budgetUsd));
  const session = safeSession(input.session);
  if (session) args.push("--resume", session);
  // El prompt va por stdin: --allowedTools es variádico y se tragaría un argumento posicional.
  if (!images.length) return { args, stdin: input.prompt };
  const content = [
    ...images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } })),
    { type: "text", text: input.prompt },
  ];
  return { args, stdin: `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n` };
}

/**
 * Argumentos y stdin de `codex exec` / `codex exec resume`. Cada imagen va como `--image=<ruta absoluta>` dentro de
 * las opciones, antes de `-s read-only -` o de `<sesión> -`. Sandbox, `--ignore-user-config` y `enabled_tools`
 * no dependen de las imágenes.
 */
export function buildCodexArgs(input: TurnArgsInput & { images?: readonly string[] }): { args: string[]; stdin: string } {
  const { settings, role, planning = false, grouped = false } = input;
  const tools = toolsFor(settings.permissions, role, planning, grouped, input.team === true);
  const remote = settings.permissions.remoteImages && !planning;
  const toml = (v: string) => JSON.stringify(v);
  const env = Object.entries(mcpEnv(input, tools, remote)).map(([k, v]) => `${k}=${toml(v)}`).join(",");
  const variables = turnVariables(input);
  const images = (input.images ?? []).map((path) => {
    // Las construye el AttachmentStore; aun así, una ruta relativa (o que empiece por "-") nunca llega a la línea de comandos.
    if (!isAbsolute(path)) throw new Error("ruta de adjunto inválida");
    return `--image=${path}`;
  });
  const options = [
    "--json",
    "--skip-git-repo-check",
    "-c", `mcp_servers.jav-design.command=${toml(input.mcp.command)}`,
    "-c", `mcp_servers.jav-design.args=[${input.mcp.args.map(toml).join(",")}]`,
    "-c", `mcp_servers.jav-design.env={${env}}`,
    ...(variables.length ? [
      "-c", `mcp_servers.jav-design.env_vars=${JSON.stringify(variables)}`,
      "-c", `shell_environment_policy.exclude=${JSON.stringify(variables)}`,
    ] : []),
    "-c", `mcp_servers.jav-design.default_tools_approval_mode="approve"`,
    // Solo las herramientas que conceden los permisos de la conversación.
    "-c", `mcp_servers.jav-design.enabled_tools=[${tools.map(toml).join(",")}]`,
    "-c", "suppress_unstable_features_warning=true",
    // Sin tu config global ni herramientas que salgan de la máquina; la shell queda en sandbox de solo lectura.
    "--ignore-user-config",
    "-c", 'web_search="disabled"',
    ...CODEX_DISABLED.flatMap((f) => ["--disable", f]),
  ];
  if (settings.model) options.push("-m", settings.model);
  const effort = input.team ? settings.effort : effectiveEffort("codex", settings, role, planning);
  if (effort) options.push("-c", `model_reasoning_effort=${toml(effort)}`);
  // `--image=` (forma con `=`): el flag es variádico y se tragaría `-` o la sesión.
  options.push(...images);
  const session = safeSession(input.session);
  const system = planning ? `${systemPrompt(role, input.team)}\n\n${PLAN_PROMPT}` : systemPrompt(role, input.team);
  const text = session ? (planning ? `${PLAN_PROMPT}\n\n${input.prompt}` : input.prompt) : `${system}\n\n${input.prompt}`;
  // `resume` no admite -s ni -C: el sandbox de solo lectura se fija por config.
  const args = session
    ? ["exec", "resume", ...options, "-c", 'sandbox_mode="read-only"', session, "-"]
    : ["exec", ...options, "-s", "read-only", "-"];
  return { args, stdin: text };
}

/**
 * Turno por API (Sprint 7 · R3): mismas herramientas (`toolsFor`), mismo prompt de sistema (con el de plan si toca) y
 * el mismo entorno del MCP que un CLI. No hay argumentos ni stdin: el runtime habla con el MCP por el SDK.
 */
export function buildApiTurn(input: TurnArgsInput): { system: string; tools: string[]; mcpEnv: Record<string, string>; session?: string } {
  const { settings, role, planning = false, grouped = false } = input;
  const tools = toolsFor(settings.permissions, role, planning, grouped, input.team === true);
  const remote = settings.permissions.remoteImages && !planning;
  const session = safeSession(input.session);
  return {
    system: planning ? `${systemPrompt(role, input.team)}\n\n${PLAN_PROMPT}` : systemPrompt(role, input.team),
    tools,
    mcpEnv: mcpEnv(input, tools, remote),
    ...(session ? { session } : {}),
  };
}

/** Id de sesión válido para pasar como argumento (viene del stream del agente o de .agents.json). */
export function safeSession(id: string | undefined): string | undefined {
  return id && SAFE_ARG.test(id) ? id : undefined;
}
