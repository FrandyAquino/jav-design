import { z } from "zod";
import type { JavDocument } from "../model/types.ts";
import { RESERVED_KEYS } from "../model/safe.ts";

export class PluginError extends Error {}

export const PLUGIN_LIMITS = { source: 128 * 1024, package: 192 * 1024, data: 2 * 1024 * 1024, count: 32, ops: 200, launchMs: 20_000, runMs: 5_000 } as const;
export const PluginPermissionSchema = z.enum(["document:read", "design:write"]);
export type PluginPermission = z.infer<typeof PluginPermissionSchema>;
export const PluginSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  name: z.string().trim().min(1).max(80),
  apiVersion: z.literal(1),
  permissions: z.array(PluginPermissionSchema).max(2).refine(p => new Set(p).size === p.length),
  source: z.string().min(1).max(PLUGIN_LIMITS.source),
}).strict();
export type PluginPackage = z.infer<typeof PluginSchema>;
export interface PluginInfo extends Omit<PluginPackage, "source"> { hash: string }
export const PluginInfoSchema = PluginSchema.omit({ source: true }).extend({ hash: z.string().regex(/^[a-f0-9]{64}$/) });

const privateKeys = new Set(["meta", "fonts", "comments", "code", "codeConnect", "speakerNotes", "devAnnotation", "devReady", "devRequirements", "library", "libraries", "libraryRef"]);
/** JSON copy for the isolated process; no hidden metadata or repository source leaves the host. */
export function pluginDocument(doc: JavDocument): unknown {
  return JSON.parse(JSON.stringify(doc, (key, value: unknown) => privateKeys.has(key) || key.startsWith("brand.guide.") ? undefined : value));
}
export function pluginGrants(requested: readonly PluginPermission[], raw: unknown): PluginPermission[] {
  const grants = z.array(PluginPermissionSchema).max(2).parse(raw);
  if (new Set(grants).size !== grants.length || grants.some(p => !requested.includes(p))) throw new PluginError("Permisos del plugin inválidos.");
  return grants;
}
export function pluginOutput(raw: unknown, grants: readonly PluginPermission[]): { message: string; ops: Record<string, unknown>[] } {
  const result = z.object({ message: z.string().max(2000).optional(), ops: z.array(z.record(z.string(), z.unknown())).max(PLUGIN_LIMITS.ops).optional() }).strict().parse(raw);
  const ops = result.ops ?? [];
  if (ops.length && !grants.includes("design:write")) throw new PluginError("El plugin no tiene permiso para modificar el diseño.");
  const inspect = (value: unknown, depth: number) => {
    if (depth > 64) throw new PluginError("Salida del plugin demasiado profunda.");
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (RESERVED_KEYS.has(key) || privateKeys.has(key) || key.startsWith("brand.guide.")) throw new PluginError("El plugin intentó modificar datos privados o ejecutables.");
      inspect(item, depth + 1);
    }
  };
  inspect(ops, 0);
  return { message: result.message ?? "Plugin completado.", ops };
}
