/**
 * Menú `/` de skills del compositor (spec 020 · D4 y Experiencia 3). Puro (sin React ni store): `SlashMenu`
 * pinta la vista y `Composer` conecta el teclado. El servidor vuelve a leer la skill al enviar; aquí solo se
 * decide qué se ve, qué está activo y cómo queda el texto al elegir.
 */
import { isSkillName, type SkillError, type SkillInfo, type SkillSource } from "../../../core/agents/skills.ts";

/** Lista de skills tal como la recibe el editor (`agent:skills`). */
export interface SkillCatalog {
  skills: readonly SkillInfo[];
  /** Carpeta de las skills del usuario (la decide el servidor). */
  dir: string;
  errors: readonly SkillError[];
}

/** Lo que se está escribiendo tras `/` y dónde está, para poder quitarlo al elegir. */
export interface SlashToken {
  /** Texto tras `/` (sin la barra). */
  query: string;
  /** Índice de la `/` en el texto. */
  start: number;
  /** Índice justo después del token. */
  end: number;
}

export interface SlashOption {
  /** Id estable para `aria-activedescendant` («slash-jav-estados»). */
  id: string;
  name: string;
  /** «/estados». */
  label: string;
  description: string;
  source: SkillSource;
  /** Motivo por el que no se puede elegir (skill del usuario con error). */
  disabled?: string;
}

export interface SlashGroup {
  source: SkillSource;
  title: string;
  options: SlashOption[];
}

export interface SlashView {
  /** Solo grupos con filas, en orden «De Jav» → «Tuyas». */
  groups: SlashGroup[];
  /** Todas las filas en orden de pantalla (las deshabilitadas también: se recorren, no se eligen). */
  options: SlashOption[];
  /** Sin coincidencias: «Ninguna skill coincide con «/xyz». Enter lo envía como texto.» */
  empty: string | null;
  footer: SlashFooter;
}

export interface SlashFooter {
  text: string;
  /** Ruta que copia «Copiar ruta» (la carpeta completa); null si no hay carpeta conocida. */
  copyPath: string | null;
}

export const SLASH_TEXT = {
  title: "Skills",
  jav: "De Jav",
  user: "Tuyas",
  copy: "Copiar ruta",
  copied: "Ruta copiada",
  loading: "Cargando skills…",
  offline: "Sin conexión con Jav",
} as const;

/** «Cargando skills…» solo si la respuesta tarda más que esto (evita un parpadeo). */
export const SLASH_LOADING_DELAY = 300;

/** Sin acentos ni mayúsculas: «Móvil» y «movil» filtran igual. */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Token `/algo` si la `/` es el primer carácter no blanco y el cursor sigue dentro del token (sin espacios
 * entre la barra y el cursor). En mitad del texto, o en modo grupo, la `/` es un carácter normal: null.
 * `caret` por defecto = final del texto.
 */
export function slashToken(text: string, caret: number = text.length, opts: { group?: boolean } = {}): SlashToken | null {
  if (opts.group) return null;
  const at = Math.max(0, Math.min(caret, text.length));
  const lead = /^\s*/.exec(text)![0].length;
  if (text[lead] !== "/") return null;
  const token = /^\/\S*/.exec(text.slice(lead))![0];
  const end = lead + token.length;
  if (at <= lead || at > end) return null;
  return { query: token.slice(1), start: lead, end };
}

/** Coincide si el nombre o la descripción contienen la búsqueda (sin acentos ni mayúsculas). */
function matches(query: string, name: string, description: string): boolean {
  if (!query) return true;
  const q = foldText(query);
  return foldText(name).includes(q) || foldText(description).includes(q);
}

/** Ruta con `~` en vez de la carpeta personal (solo para leer; «Copiar ruta» copia la completa). */
export function displayDir(dir: string): string {
  const clean = dir.replace(/\/+$/, "");
  return clean.replace(/^(?:\/Users|\/home)\/[^/]+(?=\/|$)/, "~") || clean;
}

export function slashFooter(dir: string, hasUserSkills: boolean): SlashFooter {
  const shown = `${displayDir(dir || "~/.jav-design/skills")}/<nombre>/SKILL.md`;
  return {
    text: hasUserSkills ? `Tus skills: ${shown}` : `Aún no tienes skills propias. Crea una en ${shown}`,
    copyPath: dir || null,
  };
}

/**
 * Vista del menú para la búsqueda `query`. Las skills del usuario con error salen como filas deshabilitadas con
 * su motivo (solo se filtran por nombre: no tienen descripción), también la que choca con una de Jav («“estados”
 * es una skill de Jav; usa otro nombre»). Un nombre de Jav repetido como skill válida del usuario no debería
 * llegar (el servidor lo marca como error), pero si llega se ignora: gana la de Jav.
 */
export function slashView(catalog: SkillCatalog, query: string): SlashView {
  const seen = new Set<string>();
  const jav: SlashOption[] = [];
  const user: SlashOption[] = [];
  for (const s of catalog.skills) {
    if (!isSkillName(s.name) || seen.has(s.name)) continue;
    seen.add(s.name);
    if (!matches(query, s.name, s.description)) continue;
    const option: SlashOption = { id: `slash-${s.source}-${s.name}`, name: s.name, label: `/${s.name}`, description: s.description, source: s.source };
    (s.source === "jav" ? jav : user).push(option);
  }
  // Los errores van aparte de `seen`: «estados» del usuario choca con la de Jav y debe salir en «Tuyas» con su
  // motivo; solo se omite si ya hay una skill válida del usuario con ese nombre o el mismo error repetido.
  const userValid = new Set(catalog.skills.filter((s) => s.source === "user" && isSkillName(s.name)).map((s) => s.name));
  const errorSeen = new Set<string>();
  for (const e of catalog.errors) {
    const name = String(e.name);
    if (userValid.has(name) || errorSeen.has(name) || !matches(query, name, "")) continue;
    errorSeen.add(name);
    // Un nombre no válido puede traer cualquier cosa: el id solo lleva caracteres seguros.
    const safe = name.replace(/[^a-z0-9-]/gi, "_").slice(0, 40);
    user.push({ id: `slash-error-${safe}-${user.length}`, name, label: `/${name}`, description: "", source: "user", disabled: e.message });
  }
  const groups: SlashGroup[] = [];
  if (jav.length) groups.push({ source: "jav", title: SLASH_TEXT.jav, options: jav });
  if (user.length) groups.push({ source: "user", title: SLASH_TEXT.user, options: user });
  const options = groups.flatMap((g) => g.options);
  const hasUserSkills = catalog.skills.some((s) => s.source === "user") || catalog.errors.length > 0;
  return {
    groups,
    options,
    empty: options.length ? null : `Ninguna skill coincide con «/${query}». Enter lo envía como texto.`,
    footer: slashFooter(catalog.dir, hasUserSkills),
  };
}

/** Fila activa al abrir o al cambiar la búsqueda: la primera que se puede elegir (o la primera, si ninguna). */
export function firstActive(options: readonly SlashOption[]): number {
  if (!options.length) return -1;
  const i = options.findIndex((o) => !o.disabled);
  return i === -1 ? 0 : i;
}

/** ↑/↓ con vuelta: recorre también las deshabilitadas (se leen, no se eligen). */
export function moveActive(options: readonly SlashOption[], active: number, delta: 1 | -1): number {
  const n = options.length;
  if (!n) return -1;
  if (active < 0 || active >= n) return delta > 0 ? 0 : n - 1;
  return (active + delta + n) % n;
}

/** Skill que se elige con Enter/Tab/clic sobre `active`; null si no hay fila o está deshabilitada. */
export function pickable(options: readonly SlashOption[], active: number): SlashOption | null {
  const option = options[active];
  return option && !option.disabled ? option : null;
}

export type SlashKeyAction = "next" | "prev" | "pick" | "close" | null;

/**
 * Tecla con el menú abierto. Enter/Tab eligen solo si la fila activa se puede elegir; si no (sin coincidencias o
 * deshabilitada), Enter sigue su camino normal (enviar como texto) y Tab no hace nada especial. Mayús+Enter y
 * la composición de un IME nunca se capturan.
 */
export function slashKeyAction(
  key: { key: string; shiftKey?: boolean; isComposing?: boolean; metaKey?: boolean; ctrlKey?: boolean },
  options: readonly SlashOption[],
  active: number,
): SlashKeyAction {
  if (key.isComposing) return null;
  switch (key.key) {
    case "ArrowDown":
      return options.length ? "next" : null;
    case "ArrowUp":
      return options.length ? "prev" : null;
    case "Escape":
      return "close";
    case "Enter":
      if (key.shiftKey || key.metaKey || key.ctrlKey) return null;
      return pickable(options, active) ? "pick" : null;
    case "Tab":
      if (key.shiftKey) return null;
      return pickable(options, active) ? "pick" : null;
    default:
      return null;
  }
}

/**
 * Texto tras elegir: se quita `/esta` (y el espacio que lo siga) y queda el resto como encargo. `caret` es
 * dónde debe quedar el cursor (donde estaba el token).
 */
export function applyPick(text: string, token: SlashToken): { text: string; caret: number } {
  const before = text.slice(0, token.start);
  const after = text.slice(token.end).replace(/^[ \t]+/, "");
  const next = before.trim() ? before + after : after;
  return { text: next, caret: before.trim() ? before.length : 0 };
}

/** Chip de la skill elegida sobre el área de texto y en el mensaje enviado. */
export const skillChipLabel = (name: string) => `/${name}`;
export const removeSkillLabel = (name: string) => `Quitar la skill ${name}`;

/** Con chip se puede enviar sin texto (el servidor pone «Aplica la skill «x» a la selección.»). */
export function hasSendableContent(text: string, skill: string | null | undefined): boolean {
  return !!text.trim() || isSkillName(skill);
}

/**
 * Qué enseña el menú mientras no hay lista: «Cargando skills…» a partir de 300 ms, «Sin conexión con Jav» si
 * no hay conexión ni lista conocida. Con una lista conocida (aunque se esté pidiendo otra) se enseña esa.
 */
export function slashStatus(catalog: SkillCatalog | null, connected: boolean, waitedMs: number): "ready" | "loading" | "wait" | "offline" {
  if (catalog) return "ready";
  if (!connected) return "offline";
  return waitedMs >= SLASH_LOADING_DELAY ? "loading" : "wait";
}
