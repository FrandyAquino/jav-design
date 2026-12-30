/**
 * Lee un JSON que todavía se está escribiendo (los argumentos de una herramienta según los genera el modelo) y
 * devuelve lo que ya se puede usar. Un valor a medias no se inventa: un número o una palabra cortados se descartan
 * («14» puede acabar siendo «1440») y una cadena cortada solo se conserva en las claves de `openText`.
 */
const END = Symbol("fin");
type Held = { value: unknown } | typeof END;

const WS = /[\s]/;
const LITERALS: [string, unknown][] = [["true", true], ["false", false], ["null", null]];
export const PARTIAL_MAX_DEPTH = 80;

export function parsePartialJson(source: string, openText: ReadonlySet<string> = new Set()): { value: unknown; complete: boolean } {
  let at = 0;
  let cut = false;
  const skip = () => { while (at < source.length && WS.test(source[at]!)) at++; };

  /** Cadena desde la comilla. `open` = llegó el final sin cerrar. */
  const string = (): { text: string; open: boolean } => {
    const start = ++at;
    // Final del último trozo entero: un escape cortado (`\`, `\u00`) no se puede leer y se quita.
    let whole = start;
    while (at < source.length) {
      const c = source[at]!;
      if (c === "\\") {
        const size = source[at + 1] === "u" ? 6 : 2;
        if (at + size > source.length) break;
        whole = at += size;
        continue;
      }
      if (c === '"') {
        const raw = source.slice(start, at++);
        return { text: raw.includes("\\") ? (JSON.parse(`"${raw}"`) as string) : raw, open: false };
      }
      whole = ++at;
    }
    const raw = source.slice(start, whole);
    at = source.length;
    cut = true;
    return { text: raw.includes("\\") ? (JSON.parse(`"${raw}"`) as string) : raw, open: true };
  };

  const value = (key: string | undefined, depth: number): Held => {
    skip();
    if (at >= source.length) { cut = true; return END; }
    if (depth > PARTIAL_MAX_DEPTH) throw new Error("JSON demasiado profundo");
    const c = source[at]!;
    if (c === '"') {
      const { text, open } = string();
      return open && !(key !== undefined && openText.has(key)) ? END : { value: text };
    }
    if (c === "{") {
      at++;
      const out: Record<string, unknown> = {};
      for (;;) {
        skip();
        if (at >= source.length) { cut = true; return { value: out }; }
        if (source[at] === "}") { at++; return { value: out }; }
        if (source[at] === ",") { at++; continue; }
        if (source[at] !== '"') throw new Error("JSON no válido");
        const name = string();
        if (name.open) return { value: out };
        skip();
        if (at >= source.length) { cut = true; return { value: out }; }
        if (source[at] !== ":") throw new Error("JSON no válido");
        at++;
        const held = value(name.text, depth + 1);
        if (held === END) return { value: out };
        // Clave de un modelo: `defineProperty` deja `__proto__` como una propiedad más.
        Object.defineProperty(out, name.text, { value: held.value, enumerable: true, writable: true, configurable: true });
        if (cut) return { value: out };
      }
    }
    if (c === "[") {
      at++;
      const out: unknown[] = [];
      for (;;) {
        skip();
        if (at >= source.length) { cut = true; return { value: out }; }
        if (source[at] === "]") { at++; return { value: out }; }
        if (source[at] === ",") { at++; continue; }
        const held = value(undefined, depth + 1);
        if (held === END) return { value: out };
        out.push(held.value);
        if (cut) return { value: out };
      }
    }
    for (const [word, literal] of LITERALS) {
      if (source.startsWith(word, at)) { at += word.length; return { value: literal }; }
      if (word.startsWith(source.slice(at))) { at = source.length; cut = true; return END; }
    }
    const number = /^-?\d*(?:\.\d*)?(?:[eE][+-]?\d*)?/.exec(source.slice(at, at + 40))![0];
    if (!number) throw new Error("JSON no válido");
    at += number.length;
    if (at >= source.length) { cut = true; return END; }
    const n = Number(number);
    if (!Number.isFinite(n)) throw new Error("JSON no válido");
    return { value: n };
  };

  const held = value(undefined, 0);
  return { value: held === END ? undefined : held.value, complete: !cut };
}
