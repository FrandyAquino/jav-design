/**
 * ¿Pintar este texto con esta cadena de familias pediría algún archivo de fuente? Reproduce la reserva por glifo del
 * navegador: para cada carácter se recorre la cadena; una familia web con caras declaradas que cubren el carácter decide
 * (sin cargar = petición; cargadas y con el glifo = sin petición); una familia local o una cara cargada sin el glifo
 * pasan a la siguiente; una genérica cierra la cadena sin red. Sin DOM: las sondas se inyectan.
 */
export interface CoverageProbes {
  /** Rangos `unicode-range` de las caras declaradas de la familia, o `null` si no hay ninguna (fuente local). */
  declaredRanges: (family: string) => readonly (readonly [number, number])[] | null;
  /** Las caras de la familia que cubren el carácter, para ese peso y estilo, ya están cargadas. */
  loaded: (family: string, char: string) => boolean;
  /** La familia (local, o web ya cargada) tiene el glifo; nunca se llama con caras sin cargar. */
  localHas: (family: string, char: string) => boolean;
}

export const GENERIC_FAMILIES = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "math", "emoji"]);
/** Caracteres distintos que se comprueban por superficie; más, y no se puede asegurar. */
export const MAX_COVERAGE_CHARS = 512;

/** `"Roboto", "Inter Variable", system-ui, sans-serif` → familias sin comillas, en orden. */
export function familiesOf(chain: string): string[] {
  return chain.split(",").map((part) => part.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
}

/** `U+0000-00FF, U+0131, U+4??` → intervalos. Vacío o ilegible = todo el rango Unicode. */
export function parseUnicodeRange(value: string): [number, number][] {
  const out: [number, number][] = [];
  for (const part of value.split(",")) {
    const m = /^\s*U\+([0-9A-F?]{1,6})(?:-([0-9A-F]{1,6}))?\s*$/i.exec(part);
    if (!m) continue;
    const start = m[1]!;
    if (start.includes("?")) out.push([parseInt(start.replace(/\?/g, "0"), 16), parseInt(start.replace(/\?/g, "F"), 16)]);
    else out.push([parseInt(start, 16), parseInt(m[2] ?? start, 16)]);
  }
  return out.length ? out : [[0, 0x10ffff]];
}

/** `true` si ningún carácter del texto obligaría a cargar una cara; `false` también si no se puede asegurar. */
export function chainIsLocal(chain: string, text: string, probes: CoverageProbes): boolean {
  const families = familiesOf(chain);
  const chars = [...new Set([...text].filter((c) => c.trim()))];
  if (chars.length > MAX_COVERAGE_CHARS) return false;
  return chars.every((char) => {
    const code = char.codePointAt(0)!;
    for (const family of families) {
      if (GENERIC_FAMILIES.has(family.toLowerCase())) return true;
      const ranges = probes.declaredRanges(family);
      if (ranges === null) {
        if (probes.localHas(family, char)) return true;
        continue;
      }
      if (!ranges.some(([a, b]) => code >= a && code <= b)) continue;
      // Una cara que cubre el rango y no está cargada se pediría. Cargada, puede no tener el glifo: se sondea y, si
      // falta, el navegador pasaría a la siguiente familia.
      if (!probes.loaded(family, char)) return false;
      if (probes.localHas(family, char)) return true;
    }
    return true;
  });
}
