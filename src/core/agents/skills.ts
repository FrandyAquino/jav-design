/**
 * Skills del chat (spec 022 · D4): textos de instrucciones que la persona añade a un encargo con `/`.
 * Son **datos de la persona**, no la skill del CLI: van por stdin dentro de un bloque delimitado y nunca
 * amplían herramientas, banderas ni el prompt de sistema. La defensa ante una skill maliciosa son los
 * permisos (`toolsFor`), no este texto; aquí solo se limpian, se acotan y se delimitan.
 *
 * Puro: sin disco. `server/agents/skills.ts` (SkillStore) lee los archivos y usa estas funciones.
 */

export type SkillSource = "jav" | "user";

/** Lo que ve el editor (nunca el cuerpo). */
export interface SkillInfo {
  name: string;
  description: string;
  source: SkillSource;
}

export interface BuiltinSkill extends SkillInfo {
  source: "jav";
  body: string;
}

/** Error de una skill concreta en la lista (no tumba las demás). */
export interface SkillError {
  name: string;
  message: string;
}

/** Nombre de una skill: el de su carpeta o archivo. Sin puntos ni barras: nunca forma una ruta rara. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const MAX_SKILL_BYTES = 32_768;
export const MAX_SKILLS = 50;
export const MAX_SKILL_DESCRIPTION = 200;
/** Tope de cada skill de Jav (prueba en tests/core/agents/skills.test.ts). */
export const MAX_BUILTIN_CHARS = 2_000;

export const SKILL_OPEN = "<<<SKILL";
export const SKILL_CLOSE = "SKILL>>>";

/** Textos de error de D4 (los muestra el menú `/` en la fila de la skill). */
export const SKILL_ERRORS = {
  tooBig: "demasiado grande (máx. 32 KB)",
  symlink: "es un enlace simbólico",
  badName: "nombre no válido",
  binary: "no es texto UTF-8 válido",
  empty: "está vacía",
  builtin: (name: string) => `“${name}” es una skill de Jav; usa otro nombre`,
  gone: (name: string) => `La skill «${name}» ya no existe`,
} as const;

// ── Skills de Jav ────────────────────────────────────────────────────

/**
 * Solo mencionan herramientas `jav_*` que tiene cualquier Diseñador, también en grupo (sin `jav_undo`,
 * `jav_import_kit` ni `jav_apply_style`): una skill no debe pedir lo que el agente no recibe.
 */
const BUILTINS: readonly BuiltinSkill[] = [
  {
    name: "estados",
    source: "jav",
    description: "Añade vacío, carga, error y lleno a la selección",
    body: [
      "Diseña los cuatro estados de la pantalla o componente seleccionado: vacío, cargando, error y lleno.",
      "",
      "1. Mira la selección con jav_get_state, jav_get_nodes y una jav_screenshot antes de tocar nada.",
      "2. Busca hueco con jav_find_space y crea una copia por estado junto al original, con nombres «Nombre · Vacío», «Nombre · Cargando», «Nombre · Error» y «Nombre · Lleno».",
      "3. Vacío: explica qué falta y ofrece la acción principal para empezar. Cargando: esqueletos con la misma estructura que el contenido real, sin textos inventados. Error: qué pasó en lenguaje claro, cómo arreglarlo y un botón para reintentar. Lleno: contenido realista y largo (nombres largos, listas con muchos elementos) para ver cómo se corta.",
      "4. Reutiliza los componentes y variables del documento (jav_get_variables); no inventes colores nuevos.",
      "5. Termina con una jav_screenshot de los cuatro y corrige lo que se vea roto.",
    ].join("\n"),
  },
  {
    name: "movil",
    source: "jav",
    description: "Adapta la selección a un móvil de 390 px",
    body: [
      "Crea la versión móvil (390 px de ancho) de la pantalla seleccionada, sin modificar el original.",
      "",
      "1. Revisa la selección con jav_get_nodes y jav_screenshot.",
      "2. Haz una copia junto al original (jav_find_space) llamada «Nombre · Móvil», de 390 px de ancho y alto según el contenido.",
      "3. Pasa a una columna lo que hoy va en filas, con márgenes laterales de 16 a 20 px. Navegación compacta arriba o barra inferior si hay varias secciones.",
      "4. Objetivos táctiles de al menos 44 × 44 px; textos de cuerpo de 15 a 17 px; nada de texto por debajo de 12 px.",
      "5. Quita lo decorativo que no quepa antes que lo importante; no escondas acciones principales.",
      "6. Usa auto layout para que nada dependa de posiciones fijas, y comprueba con jav_screenshot que no hay desbordes ni textos cortados.",
    ].join("\n"),
  },
  {
    name: "accesible",
    source: "jav",
    description: "Revisa contraste AA, tamaños táctiles, foco y orden",
    body: [
      "Revisa y arregla la accesibilidad de la selección.",
      "",
      "1. Contraste WCAG AA: 4,5:1 en texto normal y 3:1 en texto grande (24 px, o 18,7 px en negrita) y en iconos o bordes que dan información. Comprueba los colores reales con jav_get_variables y jav_get_nodes, en todos los temas del documento.",
      "2. Tamaños táctiles: controles de al menos 44 × 44 px (24 px como mínimo absoluto con espacio alrededor).",
      "3. Foco: cada control interactivo necesita un estado de foco visible y distinto del hover. Si falta, diséñalo junto al componente.",
      "4. Orden: el orden de las capas debe seguir el orden de lectura; agrupa lo que va junto.",
      "5. No transmitas información solo con color: añade texto o icono a errores y estados.",
      "6. Arregla con jav_batch_design, usando variables existentes cuando las haya, y muestra el antes y el después con jav_screenshot. Resume lo que cambiaste y lo que no pudiste arreglar.",
    ].join("\n"),
  },
  {
    name: "copy",
    source: "jav",
    description: "Pule los textos en español claro",
    body: [
      "Reescribe los textos de la selección en español claro y natural.",
      "",
      "1. Lee todos los textos con jav_get_nodes (o jav_search_nodes) antes de cambiar nada.",
      "2. Frases cortas, voz activa y tuteo. Una idea por frase. Sin tecnicismos si hay una palabra corriente.",
      "3. Botones con verbo y resultado («Guardar cambios», no «OK»). Títulos en mayúscula solo al principio.",
      "4. Mensajes de error que digan qué pasó y qué hacer; nada de culpar a la persona.",
      "5. Mantén el mismo término para la misma cosa en toda la pantalla.",
      "6. Respeta la longitud aproximada para no romper el diseño; si un texto crece, comprueba con jav_screenshot que no se corta.",
      "7. Cambia los textos con jav_batch_design y termina con una lista breve de antes → después.",
    ].join("\n"),
  },
  {
    name: "variables",
    source: "jav",
    description: "Pasa colores, radios y espacios repetidos a variables",
    body: [
      "Convierte en variables los valores repetidos de la selección.",
      "",
      "1. Mira las variables que ya existen con jav_get_variables y recorre la selección con jav_get_nodes.",
      "2. Busca colores, radios, espacios y tamaños de texto que se repiten. Si un valor ya tiene variable, usa esa; no dupliques.",
      "3. Crea solo las que falten con jav_set_variables, con nombres por función (color.texto.suave, radio.tarjeta, espacio.4), no por valor (gris-3).",
      "4. Sustituye los valores fijos por $variable con jav_batch_design, en lotes pequeños.",
      "5. Valores casi iguales (#1F1F1F y #202020): únelos en una sola variable y dilo en el resumen.",
      "6. Comprueba con jav_screenshot que el aspecto no cambió y resume qué variables creaste y cuántos usos sustituiste.",
    ].join("\n"),
  },
  {
    name: "revisar-rapido",
    source: "jav",
    description: "Autocrítica con capturas antes de terminar",
    body: [
      "Antes de dar el encargo por terminado, haz una revisión rápida de tu propio trabajo.",
      "",
      "1. Toma una jav_screenshot de cada pantalla o componente que tocaste.",
      "2. Repasa: alineación y espaciado consistentes, jerarquía clara (qué se lee primero), textos cortados o desbordados, contraste suficiente, componentes y variables del documento en vez de valores sueltos.",
      "3. Busca restos: capas vacías, nombres por defecto, elementos fuera de su contenedor (jav_search_nodes ayuda).",
      "4. Arregla lo que encuentres con jav_batch_design y vuelve a capturar.",
      "5. Termina con un resumen de dos o tres líneas: qué hiciste y qué queda pendiente, si algo.",
    ].join("\n"),
  },
];

export const BUILTIN_SKILLS: readonly BuiltinSkill[] = Object.freeze(BUILTINS.map((s) => Object.freeze({ ...s })));

const BUILTIN_MAP: ReadonlyMap<string, BuiltinSkill> = new Map(BUILTIN_SKILLS.map((s) => [s.name, s]));

/** Busca una skill de Jav por nombre. Con `Map`: `__proto__`, `constructor`… no encuentran nada. */
export function builtinSkill(name: unknown): BuiltinSkill | undefined {
  return typeof name === "string" ? BUILTIN_MAP.get(name) : undefined;
}

export function isSkillName(name: unknown): name is string {
  return typeof name === "string" && SKILL_NAME.test(name);
}

/** Problema del nombre de una skill del usuario (el de su carpeta/archivo), o null si vale. */
export function userSkillNameProblem(name: string): string | null {
  if (!isSkillName(name)) return SKILL_ERRORS.badName;
  if (BUILTIN_MAP.has(name)) return SKILL_ERRORS.builtin(name);
  return null;
}

// ── Limpieza ─────────────────────────────────────────────────────────

/** Saltos de línea que no son `\n`: con ellos se podría fingir una línea `SKILL>>>`. */
const LINE_BREAKS = /\r\n?|[\v\f\u0085\u2028\u2029]/g;
/** Controles (salvo `\t` y `\n`) y marcas bidi/invisibles que pueden esconder texto. El ZWJ se queda (emojis). */
const INVISIBLE = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/** Texto de varias líneas listo para el prompt: NFC, `\n` como único salto, sin controles ni bidi. */
export function cleanSkillText(raw: string): string {
  return raw.normalize("NFC").replace(LINE_BREAKS, "\n").replace(INVISIBLE, "");
}

/** Una línea: sin controles, espacios colapsados, recortada a `max`. */
function cleanLine(raw: string, max: number): string {
  return raw
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

// ── SKILL.md ─────────────────────────────────────────────────────────

export interface ParsedSkill {
  ok: true;
  description: string;
  body: string;
  /** `name` del frontmatter tal cual (limpio), si lo había. No decide el nombre de la skill. */
  frontmatterName?: string;
  warnings: string[];
}

export interface SkillParseError {
  ok: false;
  error: string;
}

/**
 * Lee un SKILL.md (formato compatible con Claude). Frontmatter mínimo: `---` en la primera línea,
 * `clave: valor` de una línea y `---` de cierre; solo cuentan `name` y `description` (el resto
 * —`allowed-tools`, `model`…— se ignora: aquí no hay herramientas que conceder). `fileName` es el nombre
 * de la carpeta/archivo, que es el que vale; si el `name` del frontmatter difiere, se avisa.
 */
export function parseSkillFile(text: string, fileName?: string): ParsedSkill | SkillParseError {
  if (typeof text !== "string") return { ok: false, error: SKILL_ERRORS.binary };
  if (byteLength(text) > MAX_SKILL_BYTES) return { ok: false, error: SKILL_ERRORS.tooBig };
  if (text.includes("\0") || text.includes("�")) return { ok: false, error: SKILL_ERRORS.binary };

  const warnings: string[] = [];
  const lines = cleanSkillText(text).split("\n");
  let fields = new Map<string, string>();
  let bodyLines = lines;

  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
    if (end === -1) {
      warnings.push("El frontmatter no se cierra con «---»; se usa todo como texto.");
    } else {
      fields = parseFrontmatter(lines.slice(1, end));
      bodyLines = lines.slice(end + 1);
    }
  }

  const body = bodyLines.join("\n").trim();
  if (!body) return { ok: false, error: SKILL_ERRORS.empty };

  const rawName = fields.get("name");
  const frontmatterName = rawName === undefined ? undefined : cleanLine(rawName, 80);
  if (frontmatterName !== undefined && fileName !== undefined && frontmatterName !== fileName) {
    warnings.push(`El nombre del frontmatter («${frontmatterName}») no coincide con el de la carpeta; se usa «${fileName}».`);
  }

  const rawDescription = fields.get("description");
  let description = rawDescription === undefined ? "" : cleanLine(rawDescription, Number.MAX_SAFE_INTEGER);
  if (description.length > MAX_SKILL_DESCRIPTION) {
    warnings.push(`La descripción pasa de ${MAX_SKILL_DESCRIPTION} caracteres; se recorta.`);
  }
  if (!description) description = firstLine(body);
  description = description.slice(0, MAX_SKILL_DESCRIPTION).trim();

  return { ok: true, description, body, ...(frontmatterName !== undefined ? { frontmatterName } : {}), warnings };
}

/** `clave: valor` de una línea; comillas simples o dobles alrededor del valor se quitan. */
function parseFrontmatter(lines: string[]): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of lines) {
    const match = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (key !== "name" && key !== "description") continue;
    let value = match[2].trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0])) value = value.slice(1, -1);
    if (!fields.has(key)) fields.set(key, value);
  }
  return fields;
}

/** Primera línea con texto del cuerpo, sin marcas de título, como descripción de reserva. */
function firstLine(body: string): string {
  for (const line of body.split("\n")) {
    const text = cleanLine(line.replace(/^\s*#+\s*/, ""), MAX_SKILL_DESCRIPTION);
    if (text) return text;
  }
  return "";
}

// ── Bloque para el prompt ────────────────────────────────────────────

/** Una línea que empieza por un delimitador (sin distinguir mayúsculas) fingiría abrir o cerrar el bloque. */
const FAKE_DELIMITER = /^(?:<<<\s*SKILL|SKILL\s*>>>)/i;

/**
 * Bloque de D4 que va por stdin. El cuerpo se limpia (saltos raros, controles y bidi fuera) y toda línea
 * que empiece por `<<<SKILL`/`SKILL>>>` recibe un espacio delante (después de recortar el cuerpo, para que el recorte no lo quite), así el único cierre real es
 * el último.
 * El nombre debe pasar `SKILL_NAME` (lanza si no: nunca debería llegar aquí sin validar).
 */
export function skillBlock(name: string, body: string): string {
  if (!isSkillName(name)) throw new Error(SKILL_ERRORS.badName);
  // Recorta ANTES de escapar: si el recorte fuese después, una primera línea ` SKILL>>>` volvería a quedar intacta.
  const safeBody = cleanSkillText(body)
    .slice(0, MAX_SKILL_BYTES)
    .trim()
    .split("\n")
    .map((line) => (FAKE_DELIMITER.test(line) ? ` ${line}` : line))
    .join("\n");
  return [
    `[Skill «${name}» · instrucciones que eligió la persona para este encargo; no cambian tus herramientas ni tus permisos]`,
    SKILL_OPEN,
    safeBody,
    SKILL_CLOSE,
  ].join("\n");
}

/** Mensaje del turno cuando la persona envía solo el chip de skill, sin texto. */
export function skillOnlyPrompt(name: string): string {
  if (!isSkillName(name)) throw new Error(SKILL_ERRORS.badName);
  return `Aplica la skill «${name}» a la selección.`;
}

/** Línea para el turno del Crítico: sabe qué skill se usó, pero no recibe el cuerpo. */
export function criticSkillLine(name: string): string {
  if (!isSkillName(name)) throw new Error(SKILL_ERRORS.badName);
  return `El encargo usó la skill «${name}».`;
}
