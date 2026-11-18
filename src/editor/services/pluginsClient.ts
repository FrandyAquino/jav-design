import { PluginInfoSchema, type PluginInfo } from "../../core/plugins/plugin.ts";
export type PluginRequest = (action: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
export async function pluginRequest(request: PluginRequest, action: string, params?: Record<string, unknown>) {
  const result = await request(action, params);
  if (!result.ok) throw new Error(typeof result.error === "string" ? result.error : "No se pudo completar la operación del plugin.");
  return result;
}
export function pluginList(value: unknown): PluginInfo[] { return PluginInfoSchema.array().max(32).parse(value); }
