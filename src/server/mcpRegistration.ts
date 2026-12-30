import { randomBytes } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { EXTERNAL_SIGNATURE } from "../core/agents/signature.ts";
import { McpConnectionRequestSchema, T3_ENVIRONMENT_SCOPE, type McpClient, type McpConnectionState } from "../core/agents/mcpConnections.ts";
import { createDesktopMcpChannel } from "./desktopIpc.ts";
import { createMcpInstance, managedLaunch } from "./mcpInstance.ts";

type Options = Parameters<typeof createMcpInstance>[0];
type Attempt = Pick<McpConnectionState, "challenge" | "verifiedAt" | "capture" | "scope" | "instructions"> & {
  native: boolean;
  registration: McpConnectionState["registration"];
};

/** Entrada MCP: la app Nightly fija `jav-design-nightly` al lanzar su servidor; cualquier otro valor, la de siempre. */
const mcpName = () => process.env.JAV_MCP_SERVER_NAME === "jav-design-nightly" ? "jav-design-nightly" : "jav-design";

function instructions(config: Options, client: McpClient, scope: string) {
  const name = mcpName();
  const server = managedLaunch(config, client, scope);
  if (client === "t3") {
    const global = scope === T3_ENVIRONMENT_SCOPE;
    return [
      global ? "Solicito conectar Jav Design a todos los proyectos de este entorno de T3."
        : "Solicito conectar Jav Design solo al proyecto indicado.",
      "Comprueba el alcance y pide autorización si aún no la tienes. Consulta primero el entorno y las entradas del proyecto con t3_mcp_servers_read. Conserva las configuraciones ajenas.",
      "Si el nombre está libre, usa t3_mcp_server_update con estos datos y vuelve a leer el registro para comprobar el alta.",
      JSON.stringify({ ...(!global ? { projectId: scope } : {}), name, server }, null, 2),
    ].join("\n");
  }
  const program = client === "codex" ? "Codex CLI" : "Claude Code";
  return [
    `Conecta Jav Design con ${program} por stdio para mi usuario. Conserva cualquier entrada existente.`,
    `Comprueba la configuración sin ejecutar servidores desconocidos. Solo si ${name} está libre, pide mi autorización, añade esta entrada con la CLI y compruébala.`,
    JSON.stringify({ name, ...server }, null, 2),
  ].join("\n");
}

/** Las altas pasan exclusivamente por el editor nativo. El RPC recibe una prueba de lectura, nunca una orden de gestión. */
export function createMcpRegistration(options: Options) {
  const instance = createMcpInstance(options);
  const desktop = createDesktopMcpChannel();
  const attempts = new Map<McpClient, Attempt>();
  let port = 0;
  let disposed = false;

  async function start(actualPort: number) {
    if (disposed) return;
    port = actualPort;
    attempts.clear();
    instance.start(port);
  }

  async function request(raw: unknown, native: boolean): Promise<McpConnectionState> {
    const parsed = McpConnectionRequestSchema.safeParse(raw);
    if (!parsed.success || disposed || !port) throw new Error("Solicitud MCP no válida o servidor no disponible.");
    const { client, action, project, allProjects } = parsed.data;
    const direct = native && client !== "t3" && process.platform === "darwin" && !!process.send && process.connected;
    const target = allProjects ? T3_ENVIRONMENT_SCOPE : project;
    const scope = client === "t3" ? target ?? attempts.get(client)?.scope ?? "" : "user";
    const assisted = { client, scope, availability: "assisted", registration: "unknown" } as const;
    if (!direct && (action === "connect" || action === "disconnect" || action === "claim")) {
      throw new Error("Usa la ventana de escritorio para gestionar conexiones.");
    }
    if (!instance.current()) {
      attempts.clear();
      if (action === "claim" && direct) {
        const state = await desktop.request(client, "claim");
        if (state.availability === "busy") return { ...state, canClaim: true };
        if (disposed) throw new Error("La instancia ya no está disponible.");
        instance.start(port, true);
      } else return { ...assisted, availability: "busy", canClaim: direct, note: direct
        ? "Otra instancia está usando este perfil. Elige cuál quieres conectar."
        : "Otra instancia está usando este perfil. Abre sus Ajustes o ciérrala y reinicia Jav Design." };
    }
    let state: McpConnectionState = assisted;
    if (direct) {
      if (action === "prepare") throw new Error("Usa Conectar para confirmar el alta.");
      state = await desktop.request(client, action === "connect" || action === "disconnect" ? action : "status");
      if (!instance.current()) throw new Error("Cambió la instancia de Jav Design. Actualiza el estado.");
    }
    let attempt = attempts.get(client);
    if (attempt && (attempt.scope !== scope || attempt.native !== direct)) attempt = undefined;
    if (attempt && attempt.registration !== state.registration) {
      attempts.delete(client);
      attempt = undefined;
    }
    if (action === "prepare" || action === "verify") {
      if (direct && state.registration !== "managed" && state.registration !== "existing") {
        throw new Error("Comprueba primero el registro en el cliente.");
      }
      attempt = {
        scope, native: direct, registration: state.registration,
        challenge: { code: randomBytes(16).toString("base64url"), expires: Date.now() + 120_000 },
        ...(!direct ? { instructions: instructions(options, client, scope) } : {}),
      };
      attempts.set(client, attempt);
    }
    if (attempt?.challenge && attempt.challenge.expires <= Date.now()) {
      attempts.delete(client);
      return { ...state, note: "La prueba caducó. Solicita otra para la sesión actual." };
    }
    if (!attempt) return state;
    const { challenge, verifiedAt, capture, instructions: text } = attempt;
    return { ...state, challenge, verifiedAt, capture, instructions: text };
  }

  async function authorize(headers: IncomingHttpHeaders, method: string, params: Record<string, unknown>) {
    const proof = instance.authorize(headers, method, params);
    const { client, scope } = proof.route;
    const { agent: _agent, chat: _chat, verificationCode, ...rest } = params;
    const candidate = client === "cli" ? undefined : attempts.get(client);
    const attempt = candidate?.scope === scope ? candidate : undefined;
    const challenge = attempt?.challenge;
    if (verificationCode !== undefined) {
      if (method !== "getState" || !attempt || !challenge || challenge.code !== verificationCode || challenge.expires <= Date.now()) {
        throw new Error("La prueba no corresponde a esta sesión o caducó. Solicita otra desde Ajustes.");
      }
      delete attempt.challenge;
    }
    return {
      localCli: client === "cli",
      /** Ruta verificada por la firma de la prueba (U3): identidad del consumidor, nunca un parámetro. */
      route: proof.route,
      params: { ...rest, agent: EXTERNAL_SIGNATURE },
      receipt: "",
      async complete(result: unknown) {
        this.receipt = proof.receipt(result);
        if (!attempt || client === "cli" || attempts.get(client) !== attempt || !result || typeof result !== "object") return;
        if (verificationCode !== undefined && challenge && challenge.expires > Date.now() && "document" in result) {
          attempt.verifiedAt = Date.now();
          delete attempt.instructions;
        }
        if (attempt.verifiedAt && method === "getDesignContext" && "capture" in result && result.capture &&
            typeof result.capture === "object" && "status" in result.capture) {
          const { status } = result.capture;
          if (status === "ready" || status === "unavailable") attempt.capture = status;
        }
      },
    };
  }

  return {
    start, receive: desktop.receive, request, authorize,
    async dispose() {
      disposed = true;
      desktop.dispose();
      attempts.clear();
      instance.dispose();
    },
  };
}

export type McpRegistration = ReturnType<typeof createMcpRegistration>;
