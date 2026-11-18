import { z } from "zod";
import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import { PluginError, PLUGIN_LIMITS, pluginDocument, pluginGrants, pluginOutput } from "../../core/plugins/plugin.ts";
import { isDocumentId } from "../../core/model/documentName.ts";
import { createPluginRuntime, type PluginRuntime } from "../plugins/runtime.ts";
import { PluginStore } from "../plugins/store.ts";
import type { DocStore } from "../storage/documents.ts";
import type { Exclusive } from "./docLocks.ts";
import type { Rpc } from "./rpc.ts";
import { BATCH_GUARD } from "./batchGuard.ts";

export async function createPluginsRpc(deps: { store: DocStore; exclusive: Exclusive; batch: Rpc[string]; directory: string; runtime?: PluginRuntime }) {
  const { store, exclusive, batch } = deps;
  const plugins = new PluginStore(deps.directory); await plugins.init();
  const runtime = deps.runtime ?? createPluginRuntime();
  let active: { owner: object; controller: AbortController; docId: string; pluginId: string } | undefined;
  let modifying = false;
  const cancel = (owner: object) => { if (active?.owner === owner) active.controller.abort(); };
  return {
    disconnect: cancel,
    async dispose() { active?.controller.abort(); await runtime.dispose(); },
    async request(owner: object, msg: Record<string, unknown>): Promise<Record<string, unknown>> {
      try {
        if (msg.action === "cancel") { cancel(owner); return { ok: true }; }
        if (msg.action === "list") return { ok: true, plugins: await plugins.list() };
        if (msg.action === "install" || msg.action === "remove") {
          if (modifying || active) throw new PluginError("Espera a que termine la operación del plugin.");
          modifying = true;
          try {
            if (msg.action === "install") await plugins.install(msg.plugin);
            else await plugins.remove(z.string().parse(msg.pluginId));
            return { ok: true, plugins: await plugins.list() };
          } finally { modifying = false; }
        }
        if (msg.action !== "run") throw new PluginError("Acción de plugin desconocida.");
        if (active || modifying) throw new PluginError("Ya hay una operación de plugin activa.");
        const pluginId = z.string().parse(msg.pluginId);
        const hash = z.string().regex(/^[a-f0-9]{64}$/).parse(msg.hash);
        if (!isDocumentId(msg.docId) || store.active !== msg.docId) throw new PluginError("El documento cambió.");
        const docId = msg.docId;
        const controller = new AbortController();
        const run = { owner, controller, docId, pluginId }; active = run;
        let revision = "", applying = false;
        const changed = () => { if (!applying && (store.active !== docId || (revision && store.headRevision(docId) !== revision))) controller.abort(); };
        store.on("change", changed); store.on("active", changed);
        try {
          const { plugin, hash: currentHash } = await plugins.get(pluginId);
          if (currentHash !== hash) throw new PluginError("El plugin cambió: revisa de nuevo sus permisos.");
          const grants = pluginGrants(plugin.permissions, msg.grants);
          const input = await exclusive(docId, async () => {
            controller.signal.throwIfAborted();
            const snapshot = await store.getVersioned(docId); revision = snapshot.revision;
            if (store.active !== docId) throw new PluginError("El documento cambió.");
            return { apiVersion: 1, permissions: grants, ...(grants.includes("document:read") ? { document: pluginDocument(snapshot.doc) } : {}) };
          });
          if (Buffer.byteLength(JSON.stringify(input)) > PLUGIN_LIMITS.data) throw new PluginError("El documento supera el límite del plugin.");
          const raw = await runtime.run(plugin.source, input, controller.signal);
          controller.signal.throwIfAborted();
          const result = pluginOutput(raw, grants);
          if ((await plugins.get(pluginId)).hash !== hash) throw new PluginError("El plugin cambió durante la ejecución.");
          const verify = () => {
            controller.signal.throwIfAborted();
            if (store.active !== docId || store.headRevision(docId) !== revision) throw new PluginError("El documento cambió: vuelve a ejecutar el plugin.");
          };
          verify();
          if (result.ops.length) {
            await batch({ docId, ops: result.ops, agent: EDITOR_SIGNATURE, intent: `Plugin: ${plugin.name}`, noRemote: true,
              [BATCH_GUARD]: () => { verify(); applying = true; },
            });
          }
          return { ok: true, message: result.message, applied: result.ops.length, docId };
        } finally {
          store.off("change", changed); store.off("active", changed);
          controller.abort();
          if (active === run) active = undefined;
        }
      } catch (error) {
        return { ok: false, error: error instanceof z.ZodError ? "Datos del plugin inválidos." : error instanceof PluginError ? error.message : "No se pudo completar la operación del plugin." };
      }
    },
  };
}
export type PluginsRpc = Awaited<ReturnType<typeof createPluginsRpc>>;
