/** Evidencia de arranque: cargar HTTP no acredita que el renderer haya terminado. */
export interface DesktopStartup {
  buildId: string;
  instance: string;
  desktopPid: number;
  serverPid: number | null;
  port: number;
  executable: string;
  rendererLoaded: boolean;
  rendererId: string;
  phase: "starting" | "server-ready" | "renderer-loaded" | "failed" | "second-instance";
  error?: string;
  /** Últimas líneas del registro del servidor cuando el arranque falla (acotadas por `logTail`). */
  serverLog?: string;
}

/** Plazo para que el servidor hijo responda en `/api/health`. Con el equipo muy cargado, `tsx` o un disco lento pasan de 12 s. */
export const SERVER_START_TIMEOUT_MS = 30_000;

/** Lo que se vio del puerto al agotarse el plazo (`health` de `desktop/main.ts`). */
export type PortState = "ours" | "jav" | "other" | "none";

/** Motivo concreto de un arranque fallido del servidor, para el diálogo y `desktop-startup.json`. */
export function serverStartFailure(f: {
  productName: string; port: number; timeoutMs: number;
  exit?: { code: number | null; signal: string | null } | null;
  portState: PortState; logHint?: string;
}): string {
  const head = `no se pudo iniciar el servidor de ${f.productName} en el puerto ${f.port}`;
  const hint = f.logHint ? ` Registro: ${f.logHint}.` : "";
  if (f.exit) {
    const how = f.exit.signal ? `por la señal ${f.exit.signal}` : `con código ${f.exit.code ?? "desconocido"}`;
    return `${head}: el proceso terminó ${how} antes de responder.${hint}`;
  }
  const secs = Math.round(f.timeoutMs / 1000);
  const why = f.portState === "other" ? "el puerto lo ocupa otro programa"
    : f.portState === "jav" ? "en el puerto responde otra instancia de Jav Design"
    : f.portState === "ours" ? "respondió justo al agotarse el plazo"
    : "el proceso sigue vivo pero no responde (arranque lento o bloqueado; ¿equipo muy cargado?)";
  return `${head}: sin respuesta tras ${secs} s; ${why}.${hint}`;
}

/** Cola de un registro: últimas `maxLines` líneas no vacías, como mucho `maxChars` caracteres (se corta por el principio). */
export function logTail(text: string, maxLines = 20, maxChars = 4000): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "").slice(-maxLines).join("\n");
  return lines.length > maxChars ? lines.slice(lines.length - maxChars) : lines;
}

export type StartupStatus = "ready" | "launch-timeout" | "server-ready-editor-not-connected" | "identity-mismatch" | "launch-failed";

export function startupStatus(report: DesktopStartup | null, health: unknown, expected: { buildId: string; desktopPid: number; executable: string }): StartupStatus {
  if (!report) return "launch-timeout";
  if (report.buildId !== expected.buildId || report.desktopPid !== expected.desktopPid || report.executable !== expected.executable) return "identity-mismatch";
  if (report.phase === "second-instance") return "identity-mismatch";
  if (report.phase === "failed") return "launch-failed";
  // En «starting» el puerto todavía puede pertenecer a otra instancia.
  if (report.phase === "starting" || report.serverPid === null) return "launch-timeout";
  if (!health || typeof health !== "object") return "launch-timeout";
  const h = health as Record<string, unknown>;
  if (h.app !== "Jav Design" || h.buildId !== expected.buildId || h.instance !== report.instance || h.desktopPid !== expected.desktopPid) return "identity-mismatch";
  if (h.pid !== report.serverPid) return "identity-mismatch";
  if (h.ok !== true) return "launch-timeout";
  return h.editorConnected === true && h.nativeRendererConnected === true && report.rendererLoaded && report.phase === "renderer-loaded" ? "ready" : "server-ready-editor-not-connected";
}

export const STARTUP_MESSAGES: Record<StartupStatus, string> = {
  ready: "Servidor identificado y renderer cargado/conectado.",
  "launch-timeout": "Tiempo agotado sin servidor identificado. Revisa el recibo y server.log del perfil; la app no se cierra automáticamente.",
  "server-ready-editor-not-connected": "Servidor listo; renderer aún no cargado o no conectado. Revisa la ventana y cualquier diálogo nativo pendiente (incluido el llavero). Esto no demuestra un fallo del frontend; no se modifican seguridad ni preferencias.",
  "identity-mismatch": "La identidad del proceso/build no coincide. Cierra manualmente la otra instancia y vuelve a ejecutar el comando; no se acepta como éxito una app ya abierta.",
  "launch-failed": "La app informó un fallo de arranque. Consulta el error del recibo y server.log del perfil.",
};
