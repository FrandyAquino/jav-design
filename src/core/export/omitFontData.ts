// Las exportaciones incrustan las fuentes propias como `@font-face` en `data:` (hasta 24 MB). Hacia los agentes
// nunca viajan datos de fuentes (spec 011): la respuesta directa del MCP las cambia por un comentario y solo
// la escritura a disco (path/dir) las lleva completas.

/** MIME de fuentes en `data:` (los de `FONT_MIME` y los heredados `application/font-*`, `application/x-font-*`). */
const FONT_DATA = String.raw`data:(?:font\/[a-z0-9.+-]+|application\/(?:x-)?font-[a-z0-9.+-]+|application\/vnd\.ms-(?:opentype|fontobject))`;

/** Un bloque `@font-face { … }` cuyo `src` incrusta una fuente. */
const FACE_RE = new RegExp(String.raw`@font-face\s*\{[^{}]*?url\(\s*["']?${FONT_DATA}[^)]*\)[^{}]*\}`, "gi");
/** Cualquier `data:` de fuente suelto que no esté en un `@font-face` reconocible (por si acaso). */
const LOOSE_RE = new RegExp(String.raw`${FONT_DATA}[^)"'\s]*`, "gi");

/** Texto seguro dentro de un comentario CSS/JS y de un `<style>`. */
const commentSafe = (s: string) => s.replace(/\*\//g, "* /").replace(/[<>\r\n]/g, " ").slice(0, 80);

export const OMITTED_FONT_NOTE = "exporta con dir/path para incluirla";

export interface OmitResult {
  text: string;
  /** Familias omitidas (sin repetir, en orden de aparición). */
  omitted: string[];
}

/** Quita los `data:` de fuentes de un HTML o CSS exportado, dejando un marcador por cada `@font-face`. */
export function omitFontData(text: string): OmitResult {
  const omitted: string[] = [];
  const add = (family: string) => {
    if (!omitted.includes(family)) omitted.push(family);
  };
  let out = text.replace(FACE_RE, (block) => {
    const family = commentSafe(/font-family\s*:\s*["']?([^"';}]*)/i.exec(block)?.[1]?.trim() || "sin nombre");
    const weight = /font-weight\s*:\s*([0-9]{1,4}(?:\.[0-9]+)?(?: [0-9]{1,4}(?:\.[0-9]+)?)?)\s*;/i.exec(block)?.[1];
    const style = /font-style\s*:\s*(italic|normal)/i.exec(block)?.[1];
    add(family);
    const variant = [weight, style === "italic" ? "italic" : ""].filter(Boolean).join(" ");
    return `/* fuente propia «${family}»${variant ? ` ${variant}` : ""} omitida: ${OMITTED_FONT_NOTE} */`;
  });
  out = out.replace(LOOSE_RE, () => {
    add("sin nombre");
    return "data:font/omitida";
  });
  return { text: out, omitted };
}
