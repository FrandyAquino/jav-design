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
