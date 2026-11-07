/**
 * Lector de Server-Sent Events (WHATWG «event stream»), puro e incremental: recibe texto en trozos arbitrarios (un
 * evento puede llegar partido en cualquier byte) y devuelve los eventos completos. Ignora comentarios (`: …`, como el
 * `: OPENROUTER PROCESSING` de OpenRouter), acepta `\n`, `\r\n` y `\r`, y acota el tamaño de un evento y de la línea
 * pendiente para que un servidor hostil no haga crecer la memoria sin fin.
 */

export interface SseEvent {
  /** Campo `event:` ("" si no vino: el evento por defecto, «message»). */
  event: string;
  /** Líneas `data:` unidas con `\n`. */
  data: string;
}

export class SseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SseError";
  }
}

/** Tope por evento (los deltas son pequeños; un evento final de Responses puede traer la respuesta entera). */
export const MAX_SSE_EVENT = 8 * 1024 * 1024;

export interface SseParser {
  /** Añade texto ya decodificado (UTF-8 con `TextDecoder` en modo stream) y devuelve los eventos completos. */
  push(chunk: string): SseEvent[];
  /** Fin del stream: entrega el evento pendiente si lo hay (algunos servidores no cierran con línea en blanco). */
  end(): SseEvent[];
}

export function createSseParser(maxEvent: number = MAX_SSE_EVENT): SseParser {
  let buffer = "";
  let event = "";
  let data: string[] = [];
  let size = 0;
  let pendingCr = false;

  const dispatch = (out: SseEvent[]) => {
    if (data.length) out.push({ event, data: data.join("\n") });
    event = "";
    data = [];
    size = 0;
  };

  const line = (raw: string, out: SseEvent[]) => {
    if (raw === "") return dispatch(out);
    if (raw.startsWith(":")) return;
    const colon = raw.indexOf(":");
    const field = colon === -1 ? raw : raw.slice(0, colon);
    let value = colon === -1 ? "" : raw.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") {
      size += value.length + 1;
      if (size > maxEvent) throw new SseError("evento del stream demasiado grande");
      data.push(value);
    } else if (field === "event") event = value.slice(0, 128);
    // `id` y `retry` no se usan: no se reconecta (una reconexión repetiría una llamada con coste).
  };

  return {
    push(chunk) {
      const out: SseEvent[] = [];
      let text = chunk;
      // Un `\r` al final del trozo anterior seguido de `\n` al principio de este es un solo salto.
      if (pendingCr && text.startsWith("\n")) text = text.slice(1);
      pendingCr = false;
      buffer += text;
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const c = buffer.charCodeAt(i);
        if (c !== 10 && c !== 13) continue;
        line(buffer.slice(start, i), out);
        if (c === 13) {
          if (i + 1 < buffer.length) {
            if (buffer.charCodeAt(i + 1) === 10) i++;
          } else pendingCr = true;
        }
        start = i + 1;
      }
      buffer = buffer.slice(start);
      if (buffer.length > maxEvent) throw new SseError("línea del stream demasiado larga");
      return out;
    },
    end() {
      const out: SseEvent[] = [];
      if (buffer) line(buffer, out);
      buffer = "";
      dispatch(out);
      return out;
    },
  };
}
