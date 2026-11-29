/**
 * Extrae la respuesta estructurada de un participante del equipo. Los modelos a veces
 * escriben prosa antes o después del JSON, o lo envuelven en un bloque ```json, y a veces
 * dejan un borrador antes de la respuesta final. Por eso gana el candidato que TERMINA más
 * tarde (bloque cercado json o sin etiqueta, u objeto `{…}` equilibrado de primer nivel) que
 * parsea y, si se pasa `accept`, que además lo acepta. La validación de forma completa (zod)
 * la hace quien llama.
 */
const MAX_RESTARTS = 64;
/** Mismo tope que aplica quien llama; aquí evita trabajo superlineal si alguien lo olvida. */
export const MAX_TEAM_JSON_CHARS = 200_000;

function tryParse(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

type Candidate = { text: string; end: number; fenced: boolean };

function fencedCandidates(raw: string): Candidate[] {
  const out: Candidate[] = [];
  for (const m of raw.matchAll(/```([A-Za-z0-9_-]*)[^\S\n]*\n?([\s\S]*?)```/g)) {
    const lang = (m[1] ?? "").toLowerCase();
    if (lang !== "json" && lang !== "") continue;
    out.push({ text: (m[2] ?? "").trim(), end: m.index + m[0].length, fenced: true });
  }
  return out;
}

/** Objetos `{…}` de primer nivel con su posición final, conscientes de cadenas. */
function objectCandidates(raw: string): Candidate[] {
  const found: Candidate[] = [];
  let i = 0;
  let restarts = 0;
  while (i < raw.length) {
    const start = raw.indexOf("{", i);
    if (start < 0) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let j = start; j < raw.length; j++) {
      const c = raw[j];
      if (inString) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        end = j;
        break;
      }
    }
    if (end < 0) {
      // Una llave suelta en la prosa no debe ocultar el JSON que viene después.
      if (++restarts > MAX_RESTARTS) break;
      i = start + 1;
      continue;
    }
    found.push({ text: raw.slice(start, end + 1), end: end + 1, fenced: false });
    i = end + 1;
  }
  return found;
}

/** Objetos `{…}` de primer nivel, conscientes de cadenas; las comillas de la prosa no cuentan. */
export function balancedObjects(raw: string): string[] {
  return objectCandidates(raw).map((c) => c.text);
}

export function extractTeamJson(raw: string, accept?: (value: unknown) => boolean): unknown {
  if (raw.length > MAX_TEAM_JSON_CHARS) throw new Error("Respuesta estructurada demasiado grande.");
  const text = raw.trim();
  const ok = (value: unknown) => !accept || accept(value);
  const whole = tryParse(text);
  if (whole.ok && ok(whole.value)) return whole.value;
  // Del final hacia el principio; a igual final, el bloque cercado antes que el objeto que contiene.
  const candidates = [...fencedCandidates(text), ...objectCandidates(text)].sort(
    (a, b) => b.end - a.end || Number(b.fenced) - Number(a.fenced),
  );
  for (const c of candidates) {
    const parsed = tryParse(c.text);
    if (parsed.ok && ok(parsed.value)) return parsed.value;
  }
  throw new Error("La respuesta no contiene un objeto JSON válido; responde solo con el JSON pedido.");
}
