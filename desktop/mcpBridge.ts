import type { ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DesktopMcpRequestSchema, type McpConnectionState } from "../src/core/agents/mcpConnections.ts";
import { privateDirOf } from "../src/server/assets/settings.ts";
import { mcpDirectory, ownsMcpProfile, packagedMcpLaunch } from "../src/server/mcpInstance.ts";
import { createDesktopRegistration, registrationTools } from "./mcpRegistration.ts";
import type { ChannelIdentity } from "./channel.ts";

/** Ruta del MCP empaquetado; `main.ts` pasa la misma al servidor como `JAV_MCP_BUNDLE`. */
export const packagedMcpBundle = (resourcesPath: string) => join(resourcesPath, "server", "mcp.mjs");

/** El ejecutable y la ruta de entrada se calculan en el padre. El renderer no puede elegirlos. */
export function attachMcpBridge(
  child: ChildProcess,
  repo: string | undefined,
  identity: Pick<ChannelIdentity, "channel" | "defaultPort" | "mcpServerName">,
  confirm: Parameters<typeof createDesktopRegistration>[0]["confirm"],
) {
  const home = homedir();
  const env = process.env;
  const privateDir = mcpDirectory(privateDirOf(env), repo ? "source" : "desktop", env.JAV_PRIVATE_DIR);
  const command = repo ? registrationTools(home, env).executable("node") : process.execPath;
  const run = command && createDesktopRegistration({
    home, env, privateDir, name: identity.mcpServerName,
    async confirm(client, action) {
      const deadline = Date.now() + 55_000;
      return await confirm(client, action) && Date.now() < deadline && child.connected && !!child.pid &&
        (action === "claim" || ownsMcpProfile(privateDir, child.pid));
    },
    launch: repo
      ? { command, args: ["--import", pathToFileURL(createRequire(join(repo, "package.json")).resolve("tsx")).href, join(repo, "src/server/mcp.ts")] }
      // La misma definición que verifica el servidor (`main.ts · registeredMcp`, con `JAV_MCP_BUNDLE`).
      : packagedMcpLaunch(command, packagedMcpBundle(process.resourcesPath)),
  });
  child.on("message", (message: unknown) => {
    const parsed = DesktopMcpRequestSchema.safeParse(message);
    if (!parsed.success || !child.connected) return;
    const { ref, client, action } = parsed.data;
    const send = (state?: McpConnectionState) => {
      if (child.connected) child.send({ type: "jav:mcp-result", ref, state }, () => {});
    };
    if (!run) return send({ client, scope: "user", registration: "unknown", availability: "missing", note: "No se encontró el ejecutable de Node del servidor." });
    void run(client, action).then(send, () => send());
  });
}
