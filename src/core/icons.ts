// Validación de nombres de iconos contra la lista generada de Lucide.
// Solo lo importan ops.ts y los exportadores (nunca style.ts ni el editor): la lista pesa ~40 KB.
import { LUCIDE_ALIASES, LUCIDE_ICONS, LUCIDE_VERSION } from "./lucideIcons.gen.ts";

export const FALLBACK_ICON = "circle-question-mark";

const ICON_SET = new Set(LUCIDE_ICONS);

/** "arrow-right", "arrowRight", "Arrow_Right" → "ArrowRight" (misma regla que iconKey en style.ts). */
function toPascal(name: string): string {
  return name
    .replace(/[^A-Za-z0-9\s_-]/g, "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join("");
}

/** PascalCase de cada nombre (canónico o alias) → canónico. */
const BY_PASCAL = new Map<string, string>();
for (const name of LUCIDE_ICONS) BY_PASCAL.set(toPascal(name), name);
for (const [alias, target] of Object.entries(LUCIDE_ALIASES)) {
  const key = toPascal(alias);
  if (!BY_PASCAL.has(key)) BY_PASCAL.set(key, target);
}

/** Nombre canónico kebab; acepta kebab, PascalCase y alias. null si no existe. */
export function canonicalIcon(name: string | undefined): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (ICON_SET.has(trimmed)) return trimmed;
  const alias = LUCIDE_ALIASES[trimmed];
  if (alias) return alias;
  return BY_PASCAL.get(toPascal(trimmed)) ?? null;
}

/** Nombre del componente de lucide-react (PascalCase canónico) o "CircleQuestionMark". */
export function iconComponent(name: string | undefined): string {
  return toPascal(canonicalIcon(name) ?? FALLBACK_ICON);
}

/** Pasa un nombre a kebab-case en minúsculas para compararlo ("ArrowRight" → "arrow-right"). */
function toKebab(name: string): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[\s_]+/g, "-")
    .toLowerCase();
}

function levenshtein(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Iconos parecidos (Levenshtein sobre canónicos y alias, distancia ≤ max(2, ⌊len/3⌋)).
 * Devuelve hasta `max` nombres, del más cercano al más lejano, sin repetir icono canónico.
 */
export function suggestIcons(name: string, max = 3): string[] {
  const query = toKebab(name);
  if (!query || max <= 0) return [];
  const limit = Math.max(2, Math.floor(query.length / 3));
  const best = new Map<string, { name: string; dist: number }>(); // canónico → mejor candidato
  const consider = (candidate: string, canonical: string) => {
    const dist = levenshtein(query, candidate, limit);
    if (dist > limit) return;
    const prev = best.get(canonical);
    if (!prev || dist < prev.dist || (dist === prev.dist && candidate === canonical)) best.set(canonical, { name: candidate, dist });
  };
  for (const icon of LUCIDE_ICONS) consider(icon, icon);
  for (const [alias, target] of Object.entries(LUCIDE_ALIASES)) consider(alias, target);
  return [...best.values()]
    .sort((a, b) => a.dist - b.dist || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((s) => s.name);
}

/** Aviso para un icono inexistente (sin el prefijo "op[n] · "); null si existe. */
export function iconWarning(name: string): string | null {
  if (canonicalIcon(name)) return null;
  const head = `icono ${JSON.stringify(name)} no existe en Lucide ${LUCIDE_VERSION}; se verá como ${FALLBACK_ICON}.`;
  const similar = suggestIcons(name);
  if (similar.length > 0) return `${head} Parecidos: ${similar.map((s) => JSON.stringify(s)).join(", ")}.`;
  return `${head} Lucide ya no incluye logotipos de marcas: usa una imagen o un texto.`;
}
