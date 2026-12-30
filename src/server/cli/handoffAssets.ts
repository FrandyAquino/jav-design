import { link, mkdir, mkdtemp, realpath, lstat, writeFile, unlink, rmdir, rm } from "node:fs/promises";
import { join, dirname, isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { DESIGN_LIMITS } from "../../core/agents/toolLimits.ts";
import { parseSvgXml } from "../../core/model/svgXml.ts";
import { exportTarget, sandboxed } from "../storage/exports.ts";
import { CliError } from "./errors.ts";
import { sha256 } from "./files.ts";

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const asset = z.strictObject({
  name: z.string().regex(/^[a-z0-9-]{1,96}\.(?:png|jpg|gif|webp|avif|bmp|ico|tiff|heic|heif|svg|woff2?|otf|ttf)$/),
  id: hex,
  sha256: hex,
  mime: z.string().regex(/^(image|font)\/[a-z0-9.+-]+$/),
  bytes: z.int().positive().max(DESIGN_LIMITS.assetBytes),
});
const response = z.object({ meta: asset, data: z.string().max(2 * DESIGN_LIMITS.assetBytes) });
export interface LocalReader {
  call(method: string, params: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal): Promise<unknown>;
}
export async function current(reader: LocalReader, contextId: string) {
  const receipt = await reader.call("getDesignContext", { contextId, check: true });
  return !!receipt && typeof receipt === "object" && "status" in receipt && receipt.status === "current";
}

/** El proceso local escribe una carpeta nueva. El agente solo recibe el manifiesto. */
export async function materializeAssets(
  reader: LocalReader,
  contextId: string,
  input: unknown,
  root: string,
  folder: string,
  signal?: AbortSignal,
) {
  const parsed = z.array(asset).max(1024).safeParse(input);
  if (
    !parsed.success ||
    parsed.data.reduce((sum, f) => sum + f.bytes, 0) > DESIGN_LIMITS.assetBytes ||
    new Set(parsed.data.map((f) => f.name)).size !== parsed.data.length
  )
    throw new CliError("input", "Manifiesto de recursos inválido.");
  if (sandboxed() || !folder || isAbsolute(folder) || folder.split(/[\\/]/).some((s) => !s || s.startsWith(".") || s.includes(":"))) {
    throw new CliError("output", "Elige una carpeta nueva dentro del proyecto.");
  }
  const project = await realpath(root);
  const target = exportTarget(folder, { sandbox: true, root: project });
  const parent = dirname(target);
  const safe = async () => {
    signal?.throwIfAborted();
    if ((await realpath(parent)) !== parent || resolve(target) === project)
      throw new CliError("output", "El destino contiene enlaces.");
    if (!(await current(reader, contextId))) throw new CliError("input", "La revisión cambió.");
  };
  await safe();
  const prepared = new Map<string, Buffer>();
  for (const expected of parsed.data) {
    signal?.throwIfAborted();
    const file = response.safeParse(await reader.call("getDesignContext", { contextId, assetId: expected.id, destination: target }));
    if (!file.success || JSON.stringify(file.data.meta) !== JSON.stringify(expected))
      throw new CliError("input", "El recurso no coincide con el manifiesto.");
    const bytes = Buffer.from(file.data.data, "base64");
    if (expected.name.endsWith(".svg")) {
      if (expected.mime !== "image/svg+xml") throw new CliError("input", "Formato de recurso SVG incompatible.");
      parseSvgXml(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    }
    if (bytes.length !== expected.bytes || sha256(bytes) !== expected.sha256)
      throw new CliError("input", "La huella del recurso cambió.");
    prepared.set(expected.name, bytes);
  }
  await safe();
  const staging = await mkdtemp(join(parent, ".jav-assets-"));
  const original = await lstat(staging);
  let owner: typeof original | undefined;
  const owned = async () => {
    const stat = await lstat(target).catch(() => null);
    return owner && stat?.isDirectory() && stat.ino === owner.ino && stat.dev === owner.dev && (await realpath(target)) === target;
  };
  const created: string[] = [];
  try {
    for (const [name, data] of prepared) {
      signal?.throwIfAborted();
      await writeFile(join(staging, name), data, { mode: 0o600, flag: "wx" });
    }
    await safe();
    // Reservar la carpeta sin reemplazar ni siquiera un directorio vacío. Solo publicar archivos completos.
    await mkdir(target, { mode: 0o700 }).catch(() => {
      throw new CliError("output", "La carpeta de recursos ya existe o no se puede crear.");
    });
    owner = await lstat(target);
    for (const name of prepared.keys()) {
      signal?.throwIfAborted();
      if (!(await owned())) throw new CliError("output", "El destino cambió.");
      const path = join(target, name);
      await link(join(staging, name), path);
      created.push(path);
    }
    await safe();
    if (!(await owned())) throw new CliError("output", "El destino cambió.");
    return { files: parsed.data };
  } catch (error) {
    if (await owned()) {
      for (const path of created) await unlink(path).catch(() => {});
      await rmdir(target).catch(() => {});
    }
    throw error;
  } finally {
    const temp = await lstat(staging).catch(() => null);
    if (temp?.isDirectory() && temp.ino === original.ino && temp.dev === original.dev && (await realpath(staging)) === staging) {
      await rm(staging, { recursive: true, force: true });
    }
  }
}
