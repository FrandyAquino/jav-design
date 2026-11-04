import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { ProviderStatus } from "../../core/assets/assets.ts";
import { U2NETP } from "../../core/assets/matte.ts";
import { rawPath } from "./respond.ts";

/**
 * Modelo de «Quitar fondo» (spec 034 · D9, S12): `GET|HEAD /api/models/u2netp.onnx`, la única ruta. El archivo lo
 * descarga la persona con `npm run models:bg` a `JAV_MODELS_DIR` (o `~/.jav-design/models`); el servidor solo lo
 * sirve si la carpeta es real (sin enlace simbólico ni escritura de grupo/otros), el archivo es regular (`lstat`,
 * `O_NOFOLLOW`), ≤ 8 MB y su SHA-256 es el fijado. El hash se cachea por `size`+`mtime`+`ino`. Cualquier otro caso:
 * 404 sin rutas en el mensaje. La comprobación de Host la hace el router antes.
 */

export const MODEL_ROUTE = `/api/models/${U2NETP.file}`;
export const MAX_MODEL_BYTES = 8 * 1024 * 1024;
export const MODEL_MISSING_REASON = "Instala el modelo con `npm run models:bg` y recarga";

export const defaultModelsDir = (env: Record<string, string | undefined> = process.env) => {
  const dir = env.JAV_MODELS_DIR;
  return dir && isAbsolute(dir) ? dir : join(homedir(), ".jav-design", "models");
};

export const isModelRoute = (req: IncomingMessage, url: URL) => url.pathname.startsWith("/api/models/") || rawPath(req).startsWith("/api/models/");

export function createModelStore(dir: string) {
  let cache: { key: string; ok: boolean } | null = null;

  /** Bytes del modelo si todo encaja; si no, null (sin decir por qué: no se filtran rutas). */
  async function read(): Promise<Buffer | null> {
    try {
      const d = await lstat(dir);
      if (!d.isDirectory() || d.isSymbolicLink() || (d.mode & 0o022) !== 0) return null;
      const path = join(dir, U2NETP.file);
      const info = await lstat(path);
      if (!info.isFile() || info.size !== U2NETP.bytes || info.size > MAX_MODEL_BYTES) return null;
      const fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const st = await fh.stat();
        if (!st.isFile() || st.size !== info.size || st.ino !== info.ino) return null;
        const bytes = Buffer.alloc(st.size);
        let off = 0;
        while (off < st.size) {
          const { bytesRead } = await fh.read(bytes, off, st.size - off, off);
          if (bytesRead === 0) return null;
          off += bytesRead;
        }
        const key = `${st.size}:${st.mtimeMs}:${st.ino}`;
        if (cache?.key !== key) cache = { key, ok: createHash("sha256").update(bytes).digest("hex") === U2NETP.sha256 };
        return cache.ok ? bytes : null;
      } finally {
        await fh.close();
      }
    } catch {
      return null;
    }
  }

  return {
    read,
    /** Estado para `assets:status` (sin rutas). */
    async status(): Promise<ProviderStatus> {
      return (await read()) ? { available: true, label: "Modelo de fondo" } : { available: false, label: "Modelo de fondo", reason: MODEL_MISSING_REASON };
    },
  };
}

export type ModelStore = ReturnType<typeof createModelStore>;

export function createModelsHandler(models: Pick<ModelStore, "read">) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const notFound = () => {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("No encontrado");
    };
    // Ruta cruda: `..`, `%2e%2e`, mayúsculas o una query no casan.
    if ((req.method !== "GET" && req.method !== "HEAD") || rawPath(req) !== MODEL_ROUTE) return notFound();
    const bytes = await models.read();
    if (!bytes) return notFound();
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": String(bytes.byteLength),
      "cache-control": "no-cache",
      etag: `"${U2NETP.sha256.slice(0, 32)}"`,
      "cross-origin-resource-policy": "same-origin",
      "x-content-type-options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : bytes);
  };
}
