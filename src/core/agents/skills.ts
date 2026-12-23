import { DECK_GUIDE } from "./deckGuide.ts";
/**
 * Skills del chat (spec 022 · D4): textos de instrucciones que la persona añade a un encargo con `/`.
 * Son **datos de la persona**, no la skill del CLI: van por stdin dentro de un bloque delimitado y nunca
 * amplían herramientas, banderas ni el prompt de sistema. La defensa ante una skill maliciosa son los
 * permisos (`toolsFor`), no este texto; aquí solo se limpian, se acotan y se delimitan.
 *
 * Puro: sin disco. `server/agents/skills.ts` (SkillStore) lee los archivos y usa estas funciones.
 */

export type SkillSource = "jav" | "user";
/** Versión del texto de las siete skills integradas; no versiona archivos de la persona. */
export const BUILTIN_SKILLS_VERSION = "3";
export type BuiltinSkillName = "estados" | "movil" | "accesible" | "copy" | "variables" | "revisar-rapido" | "deck";

/** Lo que ve el editor (nunca el cuerpo). */
export interface SkillInfo {
  name: string;
  description: string;
  source: SkillSource;
}

export interface BuiltinSkill extends SkillInfo {
  name: BuiltinSkillName;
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
      "Aplica: explorar vacío, carga, error y lleno de la pantalla o componente seleccionado.",
      "No aplica: si el encargo pide un único estado o corregir un texto, limita el trabajo a eso; no generes cuatro pantallas por defecto.",
      "",
      "1. Mira la selección con jav_get_state, jav_get_nodes y una jav_screenshot antes de tocar nada.",
      "2. Conserva el original y los vecinos. Busca hueco con jav_find_space y crea solo las copias pedidas, con nombres «Nombre · Vacío», «Nombre · Cargando», «Nombre · Error» y «Nombre · Lleno».",
      "3. Vacío: explica qué falta y ofrece la acción principal para empezar. Cargando: esqueletos con la misma estructura que el contenido real, sin textos inventados. Error: qué pasó en lenguaje claro, cómo arreglarlo y un botón para reintentar. Lleno: contenido realista y largo (nombres largos, listas con muchos elementos) para ver cómo se corta.",
      "4. Reutiliza los componentes y variables del documento (jav_get_variables); no inventes colores nuevos.",
      "5. Termina con jav_screenshot de los estados creados y corrige lo que se vea roto dentro del encargo.",
      "Ejemplo: «Estados de Pedidos» crea cuatro copias; «solo error de Pedidos» crea una copia de error con «No pudimos cargar los pedidos» y «Reintentar», sin cambiar la navegación ni el original. No presentes datos de muestra como hechos reales.",
    ].join("\n"),
  },
  {
    name: "movil",
    source: "jav",
    description: "Adapta la selección a un móvil de 390 px",
    body: [
      "Aplica: crear una versión móvil de la selección; usa el ancho del encargo o 390 px si no lo fija, sin modificar el original.",
      "No aplica: no conviertas en móvil una tabla de escritorio ni rediseñes una pantalla ya móvil cuando solo se pide corregir un dato.",
      "",
      "1. Revisa la selección con jav_get_nodes y jav_screenshot.",
      "2. Haz una copia junto al original (jav_find_space) llamada «Nombre · Móvil», con el ancho acordado y alto según el contenido. Conserva textos, datos, identidad y vecinos.",
      "3. Reorganiza solo donde el ancho lo exija. Una columna y márgenes de 16 a 20 px son un punto de partida; conserva navegación y patrones existentes cuando funcionen.",
      "4. Para uso táctil procura objetivos de 44 × 44 px y cuerpo de 15 a 17 px; comprueba legibilidad real y el sistema existente. No impongas esas medidas al original de escritorio.",
      "5. Quita lo decorativo que no quepa antes que lo importante; no escondas acciones principales.",
      "6. Prefiere auto layout cuando el contenido deba fluir; conserva posiciones justificadas por el diseño. Comprueba con jav_screenshot que no hay desbordes ni textos cortados.",
      "Ejemplo: «Perfil a 390 px» conserva Perfil a 1280 px y crea «Perfil · Móvil» a 390 px con los mismos campos y acción Guardar; no inventa una barra inferior.",
    ].join("\n"),
  },
  {
    name: "accesible",
    source: "jav",
    description: "Revisa contraste AA, tamaños táctiles, foco y orden",
    body: [
      "Aplica: revisar y corregir accesibilidad visual de la selección dentro del alcance pedido.",
      "No aplica: una captura no certifica teclado, lector de pantalla ni WCAG completo. No rediseñes marca, densidad o geometría ajenas al defecto encargado.",
      "",
      "1. Contraste WCAG AA: 4,5:1 en texto normal y 3:1 en texto grande (24 px, o 18,7 px en negrita) y en iconos o bordes que dan información. Comprueba los colores reales con jav_get_variables y jav_get_nodes, en todos los temas del documento.",
      "2. Distingue móvil táctil de escritorio con ratón/teclado. 44 × 44 px es una recomendación táctil; WCAG 2.2 AA admite 24 × 24 px y excepciones. No agrandes automáticamente una tabla densa de escritorio.",
      "3. Revisa foco visible y orden de lectura. Si falta un estado, propónlo; créalo solo si está dentro del encargo. Las capas no prueban el orden de foco en ejecución.",
      "5. No transmitas información solo con color: añade texto o icono a errores y estados.",
      "6. Arregla con jav_batch_design, usando variables existentes cuando las haya, y muestra el antes y el después con jav_screenshot. Resume lo que cambiaste y lo que no pudiste arreglar.",
      "Ejemplo: «Corrige solo el contraste de Aviso sobre blanco» cambia #aaaaaa a #595959 si cumple el sistema; conserva texto, posición y tamaño de 13 px. No cambia una variable global con usos fuera de la selección.",
    ].join("\n"),
  },
  {
    name: "copy",
    source: "jav",
    description: "Pule los textos en español claro",
    body: [
      "Aplica: pulir el texto solicitado en español claro, conservando significado, datos y tono del producto.",
      "No aplica: no traduzcas marcas, cambies cifras, fechas o términos legales ni reescribas textos vecinos cuando se pide un único botón.",
      "",
      "1. Lee todos los textos con jav_get_nodes (o jav_search_nodes) antes de cambiar nada.",
      "2. Frases cortas y voz activa; conserva el trato existente (tú/usted) y el vocabulario del público. Una idea por frase, sin tecnicismos innecesarios.",
      "3. Botones con verbo y resultado («Guardar cambios», no «OK»). Títulos en mayúscula solo al principio.",
      "4. Mensajes de error que digan qué pasó y qué hacer; nada de culpar a la persona.",
      "5. Mantén el mismo término para la misma cosa en toda la pantalla.",
      "6. Conserva ids, orden, fuentes, color, geometría e interacciones. Si el texto crece, comprueba con jav_screenshot; prueba una redacción más corta antes de proponer cambios de layout fuera del encargo.",
      "7. Cambia los textos con jav_batch_design y termina con una lista breve de antes → después.",
      "Ejemplo: «Solo aclara el botón OK para guardar el perfil» → «Guardar perfil». Cambia únicamente su text; conserva el título «Mi perfil», el email y los estilos.",
    ].join("\n"),
  },
  {
    name: "variables",
    source: "jav",
    description: "Pasa colores, radios y espacios repetidos a variables",
    body: [
      "Aplica: extraer valores repetidos de la selección a variables sin cambiar su aspecto ni otros diseños.",
      "No aplica: no crees tokens por cada valor aislado ni normalices valores parecidos sin un encargo explícito. No cambies definiciones compartidas para arreglar una sola selección.",
      "",
      "1. Mira las variables que ya existen con jav_get_variables y recorre la selección con jav_get_nodes.",
      "2. Busca colores, radios, espacios y tamaños de texto repetidos. Reutiliza una variable solo si tipo, función y valores coinciden en todos los modos usados; revisa alias y herencia, no solo el tema visible.",
      "3. Crea solo las que falten con jav_set_variables, con nombres por función (color.texto.suave, radio.tarjeta, espacio.4), no por valor (gris-3).",
      "4. Sustituye los valores fijos por $variable con jav_batch_design, en lotes pequeños.",
      "5. Conserva valores exactos: #1F1F1F y #202020 siguen distintos. Cambia solo referencias dentro de la selección; conserva temas, variables existentes y nodos ajenos.",
      "6. Comprueba con jav_screenshot que el aspecto no cambió y resume qué variables creaste y cuántos usos sustituiste.",
      "Ejemplo: dos tarjetas con radius: 8 pasan a radius: $radio.tarjeta, variable number de valor 8. Una tarjeta vecina con radius: 10 y los modos existentes quedan intactos.",
    ].join("\n"),
  },
  {
    name: "revisar-rapido",
    source: "jav",
    description: "Autocrítica con capturas antes de terminar",
    body: [
      "Aplica: revisar lo trabajado antes de entregar y corregir defectos verificables dentro del encargo.",
      "No aplica: no es una autorización para rediseñar el documento. Si el turno es de solo lectura, informa hallazgos sin escribir; preferencias estéticas y problemas ajenos se proponen, no se corrigen automáticamente.",
      "",
      "1. Toma una jav_screenshot y ejecuta jav_audit_design de cada frame raíz que tocaste. Añade capturas por sección si falta detalle o contenido, la pantalla es larga o compleja, o tienes una duda o un defecto que comprobar.",
      "2. Repasa: alineación y espaciado consistentes, jerarquía clara (qué se lee primero), textos cortados o desbordados, contraste suficiente, componentes y variables del documento en vez de valores sueltos.",
      "3. Busca restos: capas vacías, nombres por defecto, elementos fuera de su contenedor (jav_search_nodes ayuda).",
      "4. Contrasta cada hallazgo con el encargo y el contexto (móvil táctil o escritorio denso). Arregla solo lo autorizado con jav_batch_design, conserva ids, contenido y vecinos y vuelve a capturar y auditar las raíces afectadas en la revisión vigente.",
      "5. Termina con un resumen de dos o tres líneas: qué hiciste y qué queda pendiente, incluida cualquier evidencia vigente que falte.",
      "Ejemplo: «Revisa y corrige solo el ancho de Fecha a 240 px» permite width: 240 en Fecha. Conserva el resto del cartel, sus dos acentos y sus fuentes; no conviertas una preferencia por un solo color en un defecto.",
    ].join("\n"),
  },
  { name: "deck", source: "jav", description: "Arma diapositivas editables desde un brief", body: DECK_GUIDE },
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
