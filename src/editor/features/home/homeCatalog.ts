import { withRequestDeadline } from "../../services/requestDeadline.ts";

export interface HomeKit { id: string; name: string; description: string; requires?: string[] }

/** Read only metadata, not the multi-megabyte canvas kit definitions. */
export async function loadHomeKits(signal: AbortSignal): Promise<HomeKit[]> {
  const reply = await homeRpc<unknown>("listKits", {}, signal);
  if (!reply || typeof reply !== "object" || !("kits" in reply) || !Array.isArray(reply.kits)) throw new Error("El catálogo no tiene un formato válido.");
  return reply.kits.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const kit = item as Record<string, unknown>;
    if (typeof kit.id !== "string" || typeof kit.name !== "string" || typeof kit.description !== "string") return [];
    return [{ id: kit.id, name: kit.name, description: kit.description,
      ...(Array.isArray(kit.requires) && kit.requires.every(value => typeof value === "string") ? { requires: kit.requires as string[] } : {}) }];
  });
}

async function homeRpc<T>(method: "listKits", params: Record<string, unknown>, signal: AbortSignal): Promise<T> {
  return withRequestDeadline(async requestSignal => {
    const response = await fetch("/api/rpc", {
      method: "POST", headers: { "Content-Type": "application/json", "x-jav-client": "editor" },
      body: JSON.stringify({ method, params: { ...params, agent: "Tú" } }), signal: requestSignal,
    });
    const payload = await response.json() as { ok?: boolean; result?: T; error?: string };
    if (!response.ok || payload.ok !== true) throw new Error(payload.error || "No se pudo completar la petición.");
    return payload.result as T;
  }, signal);
}
