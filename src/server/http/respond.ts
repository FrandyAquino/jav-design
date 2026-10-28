import type { IncomingMessage, ServerResponse } from "node:http";

export function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export function notFound(res: ServerResponse) {
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end("no encontrado");
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Ruta tal como llegó (sin query): `new URL` normaliza `..` y `%2e%2e`, y aquí no se quiere eso. */
export const rawPath = (req: IncomingMessage) => (req.url ?? "/").split("?")[0];

export async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 20 * 1024 * 1024) throw new Error("cuerpo demasiado grande");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** `cut`: el cuerpo es tan grande que no se drena; hay que cerrar la conexión tras responder. */
export class TooLarge extends Error {
  constructor(readonly cut = false) {
    super("cuerpo demasiado grande");
  }
}

/** Lo que se descarta tras pasar el tope para poder contestar 413 limpio (el navegador ve la respuesta, no un reset). */
const DRAIN_MAX = 16 * 1024 * 1024;

/**
 * Cuerpo binario con tope: en cuanto pasa de `max` deja de guardarlo. Sigue descartando hasta `DRAIN_MAX`
 * para que el cliente reciba el 413; más allá (o si `content-length` ya lo pasa) corta la conexión.
 */
export async function readBinary(req: IncomingMessage, max: number): Promise<Buffer> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > DRAIN_MAX) throw new TooLarge(true);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > DRAIN_MAX) throw new TooLarge(true);
    if (size <= max) chunks.push(chunk as Buffer);
  }
  if (size > max) throw new TooLarge();
  return Buffer.concat(chunks, size);
}
