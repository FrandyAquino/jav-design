import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PluginError, PLUGIN_LIMITS, PluginSchema, type PluginPackage, type PluginInfo } from "../../core/plugins/plugin.ts";
import { readCapped } from "../storage/regularFile.ts";

export const pluginHash = (plugin: PluginPackage) => createHash("sha256").update(JSON.stringify(plugin)).digest("hex");
export const pluginInfo = ({ source: _source, ...plugin }: PluginPackage, hash: string): PluginInfo => ({ ...plugin, hash });
export class PluginStore {
  constructor(readonly directory: string) {}
  async init() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.directory)).isDirectory() || (await lstat(this.directory)).isSymbolicLink()) throw new PluginError("Carpeta de plugins inválida.");
  }
  private file(id: string) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new PluginError("Plugin inválido.");
    return join(this.directory, `${id}.json`);
  }
  async get(id: string): Promise<{ plugin: PluginPackage; hash: string }> {
    const bytes = await readCapped(this.file(id), PLUGIN_LIMITS.package);
    if (!bytes) throw new PluginError("Ese plugin no está disponible.");
    const plugin = PluginSchema.parse(JSON.parse(bytes.toString("utf8")));
    if (plugin.id !== id) throw new PluginError("Identidad de plugin inválida.");
    return { plugin, hash: pluginHash(plugin) };
  }
  async list(): Promise<PluginInfo[]> {
    const files = await readdir(this.directory);
    const items: PluginInfo[] = [];
    for (const file of files.filter(f => /^[a-z][a-z0-9-]{0,63}\.json$/.test(f)).slice(0, PLUGIN_LIMITS.count)) {
      try { const { plugin, hash } = await this.get(file.slice(0, -5)); items.push(pluginInfo(plugin, hash)); } catch { /* Invalid local files are not executable. */ }
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }
  async install(raw: unknown) {
    const plugin = PluginSchema.parse(raw);
    const data = JSON.stringify(plugin);
    if (Buffer.byteLength(data) > PLUGIN_LIMITS.package || Buffer.byteLength(plugin.source) > PLUGIN_LIMITS.source) throw new PluginError("Plugin demasiado grande.");
    const installed = (await readdir(this.directory)).filter(f => /^[a-z][a-z0-9-]{0,63}\.json$/.test(f));
    if (installed.length >= PLUGIN_LIMITS.count && !installed.includes(`${plugin.id}.json`)) throw new PluginError("Hay demasiados plugins instalados.");
    const file = this.file(plugin.id), tmp = join(this.directory, `.install-${randomUUID()}`);
    try { await writeFile(tmp, data, { mode: 0o600, flag: "wx" }); await rename(tmp, file); }
    finally { await unlink(tmp).catch(() => {}); }
    return pluginInfo(plugin, pluginHash(plugin));
  }
  async remove(id: string) { await unlink(this.file(id)); }
}
