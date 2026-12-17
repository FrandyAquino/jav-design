import type { McpConnectionRequest, McpConnectionState } from "../../core/agents/mcpConnections.ts";

type Action = { action: McpConnectionRequest["action"]; label: string };

/** El registro nativo, la prueba desde el cliente y la última captura son señales independientes. */
export function connectionView(state: McpConnectionState, connected: boolean) {
  const { registration, availability, verifiedAt, challenge, client } = state;
  const refresh: Action = { action: "status", label: "Actualizar" };
  const result = (status: string, primary: Action = refresh, canDisconnect = false, capture = "Captura sin comprobar") =>
    ({ status, primary, canDisconnect, capture });
  if (!connected) return result("Editor desconectado", refresh, false, "Captura no disponible");
  if (availability === "busy") return result("Perfil en uso", state.canClaim ? { action: "claim", label: "Usar esta instancia" } : refresh);
  if (availability === "missing") return result("CLI no encontrada", { action: "status", label: "Buscar de nuevo" });
  if (registration === "conflict") return result("Nombre ocupado");
  const owned = registration === "managed";
  const assisted = availability === "assisted";
  const verify: Action = { action: "verify", label: verifiedAt ? "Volver a comprobar" : "Comprobar sesión" };
  if (verifiedAt) return result("Verificado", verify, owned, state.capture === "ready"
    ? "Última captura disponible" : state.capture === "unavailable" ? "Última lectura sin imagen" : undefined);
  if (challenge) return result(client === "t3" ? "Pendiente en T3" : "Esperando lectura", refresh, owned);
  if (assisted) return result(client === "t3" ? "Pendiente en T3" : "Conexión asistida", { action: "prepare", label: "Preparar solicitud" });
  if (owned || registration === "existing") return result(owned ? "Registrado" : "Registro preexistente", verify, owned);
  if (registration === "absent") return result("Sin registro", { action: "connect", label: "Conectar" });
  return result("Sin comprobar");
}
