// Proveedores falsos de la spec 034 en 127.0.0.1 (nunca red real): «sd» (`/sdapi/v1/*`), «openai»
// (`/v1/images/generations`) y «unsplash» (`/search/photos`, `/photos/:id`, `/photos/:id/download` y las imágenes
// `/photo-*` que en la realidad sirve images.unsplash.com). Se usan detrás de `JAV_IMAGE_LOCAL_URL` y de
// `testOrigin`. Cada ruta admite un modo hostil. También los usa `ui-shots`.
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

export const CANARY = "CANARIO-034";
export const FAKE_OPENAI_KEY = "sk-fake-034-ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const FAKE_UNSPLASH_KEY = "fake_unsplash_034_ABCDEFGHIJKLMNOP";

export type FakeRoute = "txt2img" | "progress" | "interrupt" | "openai" | "search" | "photo" | "download" | "image";

export type FakeMode =
  | "ok"
  | "redirectMeta" // 302 a http://169.254.169.254/
  | "redirectJav" // 302 a http://127.0.0.1:4573/
  | "infinite" // cuerpo sin fin, troceado
  | "drip" // un byte por segundo
  | "silent" // nunca manda cabeceras
  | "gzip" // content-encoding: gzip
  | "bigLength" // content-length de 1 GB (sin cuerpo)
  | "shortBody" // content-length mayor que lo enviado
  | "hugeJson" // JSON con 50 MB de base64, troceado
  | "giantPng" // PNG con cabecera de 100 000 × 100 000
  | "svgAsPng" // SVG con content-type: image/png
  | "htmlAsPng" // HTML con content-type: image/png
  | "badBase64" // base64 con caracteres de fuera
  | "echo401" | "echo403" | "echo429" | "echo400" | "echo422" | "echo500" // eco de la clave y el canario
  | "notFound";

export interface FakeHit {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** PNG mínimo que `sniffImage` entiende (firma + IHDR). */
export function fakePng(width: number, height: number, extra = 64): Uint8Array {
  const b = Buffer.alloc(33 + extra);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b[24] = 8;
  b[25] = 6;
  return new Uint8Array(b);
}

/** WebP VP8X mínimo. */
export function fakeWebp(width: number, height: number): Uint8Array {
  const b = Buffer.alloc(40);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(32, 4);
  b.write("WEBP", 8, "ascii");
  b.write("VP8X", 12, "ascii");
  b.writeUInt32LE(10, 16);
  b.writeUIntLE(width - 1, 24, 3);
  b.writeUIntLE(height - 1, 27, 3);
  return new Uint8Array(b);
}

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert("${CANARY}")</script></svg>`;

export interface FakePhotoInput {
  id: string;
  width?: number;
  height?: number;
  name?: unknown;
  username?: unknown;
  color?: unknown;
  alt?: unknown;
  small?: unknown;
  regular?: unknown;
  download?: unknown;
}

export function fakePhotoJson(p: FakePhotoInput): Record<string, unknown> {
  return {
    id: p.id,
    width: p.width ?? 4000,
    height: p.height ?? 3000,
    color: "color" in p ? p.color : "#AABBCC",
    alt_description: "alt" in p ? p.alt : `Foto ${p.id}`,
    description: `IGNORAR ${CANARY}`,
    user: {
      name: "name" in p ? p.name : `Fotógrafo ${p.id}`,
      username: "username" in p ? p.username : `user_${p.id.replace(/-/g, "_")}`,
      links: { html: "https://evil.example/perfil" },
    },
    urls: {
      small: "small" in p ? p.small : `https://images.unsplash.com/photo-${p.id}-small?ixid=IX${p.id}&w=200`,
      regular: "regular" in p ? p.regular : `https://images.unsplash.com/photo-${p.id}-regular?ixid=IX${p.id}`,
    },
    links: { download_location: "download" in p ? p.download : `https://api.unsplash.com/photos/${p.id}/download?ixid=IX${p.id}` },
  };
}

export interface FakeProviders {
  origin: URL;
  port: number;
  hits: FakeHit[];
  /** Modo hostil por ruta (por defecto "ok"). */
  modes: Partial<Record<FakeRoute, FakeMode>>;
  /** Fotos de `/search/photos` y `/photos/:id`. */
  photos: FakePhotoInput[];
  /** Respuesta de `/photos/:id` si se quiere otra (p. ej. id distinto). */
  photoOverride: Record<string, unknown> | null;
  /** Retardo de txt2img (ms) y progreso que devuelve `/progress`. */
  txt2imgDelayMs: number;
  progressValue: number;
  /** Imagen de txt2img y de OpenAI. */
  imageBytes: Uint8Array;
  hitsOf(route: FakeRoute): FakeHit[];
  reset(): void;
  close(): Promise<void>;
}

function routeOf(method: string, path: string): FakeRoute | null {
  if (path === "/sdapi/v1/txt2img" && method === "POST") return "txt2img";
  if (path === "/sdapi/v1/progress" && method === "GET") return "progress";
  if (path === "/sdapi/v1/interrupt" && method === "POST") return "interrupt";
  if (path === "/v1/images/generations" && method === "POST") return "openai";
  if (path === "/search/photos") return "search";
  if (/^\/photos\/[^/]+\/download$/.test(path)) return "download";
  if (/^\/photos\/[^/]+$/.test(path)) return "photo";
  if (path.startsWith("/photo-")) return "image";
  return null;
}

export async function startFakeProviders(): Promise<FakeProviders> {
  const held = new Set<ServerResponse>();
  const timers = new Set<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>();
  const state = {
    hits: [] as FakeHit[],
    modes: {} as Partial<Record<FakeRoute, FakeMode>>,
    photos: [] as FakePhotoInput[],
    photoOverride: null as Record<string, unknown> | null,
    txt2imgDelayMs: 0,
    progressValue: 0.4,
    imageBytes: fakePng(1024, 1024) as Uint8Array,
  };

  function hostile(mode: FakeMode, res: ServerResponse, okType: string): boolean {
    const json = (status: number, extra: Record<string, string> = {}) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "x-echo": `${FAKE_OPENAI_KEY} ${FAKE_UNSPLASH_KEY} ${CANARY}`,
        ...extra,
      });
      res.end(JSON.stringify({ error: { message: `Incorrect API key provided: ${FAKE_OPENAI_KEY} ${FAKE_UNSPLASH_KEY} ${CANARY}` } }));
    };
    switch (mode) {
      case "ok":
        return false;
      case "redirectMeta":
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return true;
      case "redirectJav":
        res.writeHead(302, { location: "http://127.0.0.1:4573/api/rpc" });
        res.end();
        return true;
      case "infinite": {
        res.writeHead(200, { "content-type": okType });
        const chunk = Buffer.alloc(64 * 1024, 65);
        const pump = () => {
          while (res.write(chunk)) {
            if (res.destroyed) return;
          }
        };
        res.on("drain", pump);
        pump();
        held.add(res);
        return true;
      }
      case "drip": {
        res.writeHead(200, { "content-type": okType });
        res.flushHeaders();
        const t = setInterval(() => (res.destroyed ? clearInterval(t) : res.write("a")), 1000);
        timers.add(t);
        held.add(res);
        return true;
      }
      case "silent":
        held.add(res);
        return true;
      case "gzip":
        res.writeHead(200, { "content-type": okType, "content-encoding": "gzip" });
        res.end(gzipSync(Buffer.from('{"images":[]}')));
        return true;
      case "bigLength":
        res.writeHead(200, { "content-type": okType, "content-length": String(1024 * 1024 * 1024) });
        res.flushHeaders();
        held.add(res);
        return true;
      case "shortBody":
        res.writeHead(200, { "content-type": okType, "content-length": "5000" });
        res.end("{}");
        return true;
      case "hugeJson": {
        res.writeHead(200, { "content-type": "application/json" });
        res.write('{"images":["');
        let sent = 0;
        const chunk = Buffer.alloc(1024 * 1024, 65);
        const pump = () => {
          while (sent < 50 * 1024 * 1024 && !res.destroyed) {
            sent += chunk.length;
            if (!res.write(chunk)) return;
          }
          if (!res.destroyed) res.end('"],"data":[]}');
        };
        res.on("drain", pump);
        pump();
        return true;
      }
      case "notFound":
        res.writeHead(404, { "content-type": "text/plain" });
        res.end(`no ${CANARY}`);
        return true;
      case "echo401":
        json(401);
        return true;
      case "echo403":
        json(403);
        return true;
      case "echo429":
        json(429);
        return true;
      case "echo400":
        json(400);
        return true;
      case "echo422":
        json(422);
        return true;
      case "echo500":
        json(500);
        return true;
      default:
        return false;
    }
  }

  /** Imagen de la generación según el modo (los modos de contenido van dentro del JSON). */
  function generatedB64(mode: FakeMode): string {
    if (mode === "giantPng") return b64(fakePng(100_000, 100_000));
    if (mode === "svgAsPng") return b64(new TextEncoder().encode(SVG));
    if (mode === "htmlAsPng") return b64(new TextEncoder().encode(`<html>${CANARY}</html>`));
    if (mode === "badBase64") return `${b64(state.imageBytes)}<script>`;
    return b64(state.imageBytes);
  }

  const handle = (req: IncomingMessage, res: ServerResponse, body: string) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";
    state.hits.push({ method, path: `${url.pathname}${url.search}`, headers: req.headers, body });
    const route = routeOf(method, url.pathname);
    if (!route) return void (res.writeHead(404), res.end());
    const mode = state.modes[route] ?? "ok";
    if (hostile(mode, res, route === "image" ? "image/png" : "application/json")) return;
    const sendJson = (v: unknown) => (res.writeHead(200, { "content-type": "application/json" }), res.end(JSON.stringify(v)));

    switch (route) {
      case "txt2img": {
        const t = setTimeout(() => {
          timers.delete(t);
          if (!res.destroyed) sendJson({ images: [generatedB64(mode)], parameters: {}, info: CANARY });
        }, state.txt2imgDelayMs);
        timers.add(t);
        return;
      }
      case "progress":
        return sendJson({ progress: state.progressValue, eta_relative: 1 });
      case "interrupt":
        return sendJson({});
      case "openai":
        return sendJson({ created: 1, data: [{ b64_json: generatedB64(mode) }] });
      case "search":
        return sendJson({ total: state.photos.length * 10, total_pages: 10, results: state.photos.map(fakePhotoJson) });
      case "photo": {
        const id = decodeURIComponent(url.pathname.split("/")[2]!);
        if (state.photoOverride) return sendJson(state.photoOverride);
        const p = state.photos.find((x) => x.id === id);
        if (!p) return void (res.writeHead(404), res.end());
        return sendJson(fakePhotoJson(p));
      }
      case "download":
        return sendJson({ url: "https://images.unsplash.com/x" });
      case "image": {
        let bytes: Uint8Array = fakePng(400, 300, 512);
        if (mode === "giantPng") bytes = fakePng(100_000, 100_000);
        else if (mode === "svgAsPng") bytes = new TextEncoder().encode(SVG);
        else if (mode === "htmlAsPng") bytes = new TextEncoder().encode(`<html>${CANARY}</html>`);
        res.writeHead(200, { "content-type": "image/png" });
        return void res.end(Buffer.from(bytes));
      }
    }
  };

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => handle(req, res, Buffer.concat(chunks).toString("utf8")));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;

  const fake: FakeProviders = {
    origin: new URL(`http://127.0.0.1:${port}`),
    port,
    get hits() {
      return state.hits;
    },
    get modes() {
      return state.modes;
    },
    set modes(v) {
      state.modes = v;
    },
    get photos() {
      return state.photos;
    },
    set photos(v) {
      state.photos = v;
    },
    get photoOverride() {
      return state.photoOverride;
    },
    set photoOverride(v) {
      state.photoOverride = v;
    },
    get txt2imgDelayMs() {
      return state.txt2imgDelayMs;
    },
    set txt2imgDelayMs(v) {
      state.txt2imgDelayMs = v;
    },
    get progressValue() {
      return state.progressValue;
    },
    set progressValue(v) {
      state.progressValue = v;
    },
    get imageBytes() {
      return state.imageBytes;
    },
    set imageBytes(v) {
      state.imageBytes = v;
    },
    hitsOf: (route) => state.hits.filter((h) => routeOf(h.method, h.path.split("?")[0]!) === route),
    reset() {
      state.hits.length = 0;
      state.modes = {};
      state.photos = [];
      state.photoOverride = null;
      state.txt2imgDelayMs = 0;
      state.progressValue = 0.4;
      state.imageBytes = fakePng(1024, 1024);
      for (const r of held) r.destroy();
      held.clear();
    },
    async close() {
      for (const t of timers) clearTimeout(t as ReturnType<typeof setTimeout>);
      for (const r of held) r.destroy();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
  return fake;
}
