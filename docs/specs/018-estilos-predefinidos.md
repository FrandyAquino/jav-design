# 018 · Estilos predefinidos

TASKS.md · Sprint 2 · 2.4 «Estilos predefinidos» (`server` `core`). Es el equivalente en Jav de las «style guides» de pen.dev (`get_style_guide_tags` / `get_style_guide`).

Cómo está hoy (código leído en `sprint2`):
- Variables con temas y alias: `doc.variables` + `doc.themes`, siempre a través de `applyVariablesPatch` (`core/model/themes.ts`). Entran por el RPC `setVariables` (MCP `jav_set_variables`), por `batch` con `variables`/`themes` y por `importKit`. `DocStore.setVariables` hace un commit con el resumen automático del parche.
- Los documentos nuevos (`blankDocument`) ya traen el eje `modo` (Claro/Oscuro, `MODE_THEMES` en `core/library/starter.ts`) y las variables `$jav.*`.
- `fontFamily` acepta `"$variable"` (`isSafeFont` admite `VAR_REF`; `safeFont`, `usedFonts` y los avisos de `batch` la resuelven). Una variable de texto puede llevar la familia.
- Kits en `core/library/kits.ts`: `importKit` añade solo las variables que faltan (`Object.hasOwn(doc.variables, name)`) y encaja los ejes con `mergeKitThemes` + `fitVariable` (privadas).
- Catálogo de Google Fonts en `core/render/googleFonts.gen.ts` (≈70 KB; `googleFonts.ts` avisa de que `style.ts` y el editor no deben importarlo de forma directa).
- Guías en `server/api/guidelines.ts` (`GUIDELINES`, `GUIDELINE_TOPICS`, `jav_get_guidelines`). Herramientas por permiso en `core/agents/settings.ts` (`READ_TOOLS`, `DESIGN_TOOLS`).
- MCP en `server/mcp.ts`: cada herramienta llama a un método del RPC (`call("listKits")`…). Las pruebas del RPC (`tests/server/api/rpc.test.ts`) montan un `DocStore` en un directorio temporal y llaman a `createRpc(...)` directamente.
- Ningún flujo da al agente una dirección visual cuando el pedido no la tiene: hoy improvisa sobre `$jav.*` o inventa colores.

## Objetivo
Que un agente que empieza un diseño sin dirección visual pueda elegir un arquetipo de calidad (editorial, técnico, bento, dashboard…), leer sus reglas y aplicarlo al documento en un solo cambio como variables `$style.*` con Claro y Oscuro, para que el resultado tenga una identidad coherente (tipografías reales del catálogo, paleta con contraste verificado, escala, radios, espaciado, sombras, composición e imágenes).

Entra:
- Catálogo de 11 estilos en `core/` (datos puros tipados y validados con zod y con pruebas de fuentes, contraste y referencias).
- Tres herramientas MCP: `jav_list_styles` (lectura, filtro por etiqueta o texto), `jav_get_style` (lectura) y `jav_apply_style` (escritura, atómica, no pisa salvo `overwrite`).
- Guía `styles`, una línea en `workflow`, skill pública y AGENTS.md.

Fuera de alcance:
- UI en el editor (pestaña «Estilos» en Librerías, vista previa de paletas). Queda para otra spec; el servidor y el core no lo bloquean.
- Estilos propios del usuario o guardar el estilo de un documento como estilo nuevo.
- Generar imágenes: el estilo solo da dirección, prompts y un relleno de marcador; no hay URLs remotas ni generación.
- Componentes por estilo (kits estilizados). Los estilos dan tokens y `recipes` (props), no nodos.
- Cambiar `prompts.ts` del chat: el agente llega al estilo por la guía `workflow` (la spec 017 trabaja en paralelo sobre agentes).
- Borrar variables `style.*` sobrantes al cambiar de estilo (ver D5).

## Experiencia

La «persona usuaria» de esta función es el agente (chat de Jav, Claude Code o Codex por MCP). La persona humana ve el resultado en el canvas, en el feed y en el panel Variables.

### Flujo del agente
1. `jav_get_state` + `jav_get_guidelines("workflow")`. La guía dice: si el pedido no trae marca, colores ni referencias y el documento no tiene estilo (`jav_list_styles` → `applied: null`), elige un estilo.
2. `jav_list_styles({ tag: "landing" })` → lista corta con `id`, `name`, `description`, `whenToUse`, `tags`, `defaultMode`, `fonts` y `swatch` (4 colores en Claro). Sin filtros devuelve los 11.
3. `jav_get_style({ style: "editorial" })` → el estilo completo: tokens, reglas de `composition` y `avoid`, `imagery` y `recipes`, más `variables` (lo que escribiría `jav_apply_style`). No cambia el documento.
4. `jav_apply_style({ style: "editorial" })` → un commit, un deshacer. El feed muestra `Estilo «Editorial»` firmado por el agente. Respuesta:
   ```json
   { "ok": true, "style": "editorial", "added": ["style.bg", "…"], "replaced": [], "skipped": [], "addedThemes": [], "warnings": [],
     "next": "Usa $style.* en los nodos (fontFamily \"$style.font.display\", fill \"$style.bg\"…) y las recipes de jav_get_style. Pon theme {\"modo\":\"oscuro\"} en las pantallas si defaultMode es oscuro." }
   ```
5. Construye con `jav_batch_design` usando `$style.*` y las `recipes`. Si `defaultMode` es `oscuro` (Noir), pone `theme: { "modo": "oscuro" }` en las pantallas.
6. Cambiar de estilo: `jav_apply_style({ style: "bento", overwrite: true })` reescribe todas las `style.*` del estilo nuevo; las pantallas cambian solas porque usan las variables.

### Reglas de `jav_apply_style`
- Solo escribe variables con prefijo `style.` y, si falta, el eje `modo`. Nunca toca `$jav.*`, `$arc.*`, shadcn ni variables del usuario.
- Sin `overwrite`: añade las `style.*` que faltan; las que existen van a `skipped`. Si ya hay un estilo aplicado distinto (`style.id` ≠ el pedido) falla sin cambiar nada.
- Con `overwrite: true`: escribe todas las del estilo (las existentes van a `replaced`). Las `style.*` del estilo anterior que el nuevo no tiene (p. ej. `style.chart.1` de Dashboard) se quedan, con un aviso.
- Nada que cambiar (mismo estilo ya completo, sin `overwrite`) → no hay commit ni paso de deshacer; responde con `added: []` y `unchanged: true`.

### Copy exacto (errores y avisos; en español, en `Error: …` del MCP)
| Caso | Texto |
|---|---|
| Estilo desconocido | `estilo desconocido "<id>"; disponibles: editorial, tecnico, bento, dashboard, corporativo, minimal, brutalista, noir, lujo, ludico, organico` |
| Etiqueta desconocida (RPC; el MCP ya la limita con un enum) | `etiqueta desconocida "<tag>"; disponibles: <lista de STYLE_TAGS separada por ", ">` |
| Falta el parámetro | `falta el parámetro "style"` (el `str()` existente del RPC) |
| Otro estilo ya aplicado | `el documento ya usa el estilo «<nombre actual>» (variable style.id); pasa overwrite: true para cambiarlo por «<nombre nuevo>» (se reescriben las variables style.*)` |
| `style.id` con un id que no está en el catálogo | Se trata como «otro estilo»: `el documento ya usa el estilo «<valor>» (variable style.id); pasa overwrite: true …` |
| Aviso: variable sobrante | `«style.chart.1» es del estilo anterior y «Bento» no la usa: se deja como está` (una línea por variable, máx. 8 y luego `… y N más`) |
| Aviso: eje `modo` que no cabe | El que ya genera `mergeKitThemes` (`El eje «Modo» del kit no cabe en el documento (…): sus variables usan solo el modo «Claro»`), más: `«<nombre>» prefiere el modo Oscuro, pero el documento no tiene el eje «Modo»: las variables usan los valores de Claro` solo si `defaultMode` es `oscuro`. |
| Resumen del feed | `Estilo «<nombre>»` (con `overwrite` y alguna `replaced`: `Estilo «<nombre>» (reemplaza «<anterior>»)`) |

## Estados
No hay UI nueva. Estados del servidor y de las herramientas:
- **Vacío**: documento sin `style.*` → `jav_list_styles` da `applied: null`; `jav_apply_style` añade todo.
- **Filtro sin resultados**: `jav_list_styles({ query: "zzz" })` → `{ styles: [], total: 0, tags, applied }` (no es error).
- **Lleno**: estilo aplicado → `applied: "editorial"`; volver a aplicarlo sin `overwrite` no hace nada (`unchanged: true`).
- **Parcial**: la persona borró `style.ink` en el panel Variables → aplicar de nuevo el mismo estilo la vuelve a añadir (y solo esa).
- **Conflicto**: otro estilo aplicado sin `overwrite` → error de la tabla, documento intacto.
- **Documento sin eje `modo` y con 4 ejes**: variables sin `axis` con los valores de Claro + aviso.
- **Documento con eje `modo` y modos propios** (p. ej. `claro`, `oscuro`, `sepia`): `fitVariable` encaja `value`/`values`; `sepia` hereda `value`.
- **Concurrencia**: `applyStyle` va dentro de `exclusive(id, …)`, igual que `importKit`: un `batch` simultáneo no se pisa.
- **Permisos**: Crítico, turnos de plan y nivel «read» reciben `jav_list_styles` y `jav_get_style`, nunca `jav_apply_style`.
- **Editor abierto**: el commit emite `change` → `doc:delta` como cualquier `setVariables`; el panel Variables muestra el grupo `style` sin cambios de código.
- **Reduced motion / anchos mínimos**: no aplica (sin UI).

## Diseño visual y movimiento
Sin componentes del editor ni animaciones nuevas. El «diseño» de esta spec son los estilos. Reglas de calidad que el catálogo cumple (y prueba):
- Identidad clara: cada estilo tiene una pareja tipográfica propia, un acento reconocible y reglas de composición que lo distinguen (no son 11 variaciones de «SaaS azul»).
- Máximo dos familias visibles (display + body); `mono` solo para código, datos o etiquetas técnicas.
- Contraste (WCAG 2.x, sobre colores opacos de 6 dígitos), en Claro y en Oscuro:
  - `ink` sobre `bg`, `surface` y `surface.alt` ≥ 7.
  - `muted` sobre `bg` y `surface` ≥ 4.5.
  - `accent.ink` sobre `accent` ≥ 4.5; `accent.2.ink` sobre `accent.2` ≥ 4.5; `ink` sobre `accent.soft` ≥ 4.5.
  - `accent` sobre `bg` ≥ 3 (elemento de UI).
  - Si un color no pasa, se ajusta su luminosidad conservando el tono; no se relaja el umbral.
- Imágenes: dirección por texto y prompts; marcador con un degradado de variables `$style.*` (recipe `image`). Nada de URLs.

## Técnico

### D1 · Dónde vive
```
src/core/library/styles/
  types.ts        Tipos, constantes y StyleSchema (zod). Sin datos.
  variables.ts    styleVariables(style) y planStyleApply(doc, style, opts): lógica pura.
  index.ts        STYLES, STYLE_IDS, styleById, listStyles, styleSummary, styleDetail, appliedStyle.
  data/<id>.ts    Un archivo por estilo: export const <ID_EN_MAYÚSCULAS>: JavStyle (EDITORIAL, TECNICO, BENTO…).
src/core/render/contrast.ts   relativeLuminance, contrastRatio (hex #RGB/#RRGGBB).
src/server/api/styles.ts      createStyleRpc(deps): { listStyles, getStyle, applyStyle }.
```
- `core/library/styles/**` no importa `googleFonts.ts` (pesa ~70 KB y el editor podría importar el catálogo más adelante). La existencia de las familias se comprueba en las pruebas.
- `rpc.ts` solo gana un import y una línea `...createStyleRpc({ store, docId, exclusive })` en el objeto que devuelve `createRpc`. Así el cambio es mínimo y aditivo (017 toca `rpc.ts` después).
- `mcp.ts` gana tres `server.registerTool` seguidos, justo después de `jav_import_kit`, y un import de `STYLE_TAGS`. No se toca nada más.

### D2 · Contrato de tipos (`styles/types.ts`)
```ts
import { z } from "zod";
import type { Shadow } from "../../model/types.ts";

export const STYLE_PREFIX = "style.";
export const STYLE_MODES = ["claro", "oscuro"] as const;           // ids de MODE_THEMES
export type StyleMode = (typeof STYLE_MODES)[number];

/** Vocabulario cerrado de etiquetas (el MCP lo usa como enum). */
export const STYLE_TAGS = [
  "editorial", "tecnico", "docs", "landing", "marketing", "app", "dashboard", "datos", "b2b", "consumo",
  "portfolio", "ecommerce", "premium", "minimal", "atrevido", "ludico", "calido", "oscuro", "serif", "sans", "mono",
] as const;
export type StyleTag = (typeof STYLE_TAGS)[number];

export const STYLE_COLORS = ["bg", "surface", "surface.alt", "ink", "muted", "line", "accent", "accent.ink", "accent.soft", "accent.2", "accent.2.ink", "shadow"] as const;
export type StyleColor = (typeof STYLE_COLORS)[number];
export const TYPE_SIZES = ["display", "h1", "h2", "h3", "h4", "lg", "body", "sm", "eyebrow"] as const;
export const TYPE_WEIGHTS = ["display", "heading", "body", "strong"] as const;
export const SPACES = ["xs", "sm", "md", "lg", "xl", "section"] as const;
export const RECIPES = ["button", "buttonLabel", "card", "heading", "eyebrow", "image"] as const;

export interface JavStyle {
  id: string;                 // ^[a-z][a-z0-9-]{1,23}$
  name: string;               // 1–32
  description: string;        // 1–200: qué es, en una frase
  whenToUse: string;          // 1–200
  avoidWhen: string;          // 1–200
  tags: StyleTag[];           // 3–6, sin repetir
  defaultMode: StyleMode;
  fonts: { display: string; body: string; mono: string };   // nombres exactos de Google Fonts
  palette: Record<StyleMode, Record<StyleColor, string>>;    // hex; shadow puede llevar alfa (#RRGGBBAA)
  extraColors?: Record<string, Record<StyleMode, string>>;   // máx. 8; nombre ^[a-z][a-z0-9]*(\.[a-z0-9]+)?$, sin chocar con STYLE_COLORS
  type: {
    size: Record<(typeof TYPE_SIZES)[number], number>;       // px 8–160, display > h1 > h2 > h3 > h4 ≥ lg ≥ body > sm ≥ eyebrow
    weight: Record<(typeof TYPE_WEIGHTS)[number], number>;   // display/heading: pesos de fonts.display; body/strong: de fonts.body
    leading: { tight: number; normal: number; relaxed: number };   // 0.8–2.2, tight < normal < relaxed
    tracking: { display: number; eyebrow: number };                // px, −6…6
    eyebrowUppercase: boolean;
  };
  radius: { sm: number; md: number; lg: number };            // 0–64, sm ≤ md ≤ lg
  space: Record<(typeof SPACES)[number], number>;            // 0–240, estrictamente crecientes
  contentWidth: number;                                      // 640–1600
  borderWidth: number;                                       // 0–4
  shadows: { sm: Shadow[]; md: Shadow[]; lg: Shadow[] };     // 1–3 capas cada una; color = "$style.shadow" u otra $style.*
  composition: string[];      // 4–8 reglas, cada una ≤ 160
  avoid: string[];            // 2–6, ≤ 160
  imagery: { direction: string; treatment: string; ratios: string[]; prompts: string[] };  // ≤ 240; ratios "3:2"; prompts 2–4
  recipes: Record<(typeof RECIPES)[number], Record<string, unknown>>;  // props válidas para UpdatePropsSchema
}

export const StyleSchema: z.ZodType<JavStyle>;  // .strict() en todos los objetos; textos con isSafeText; colores con isSafeColor;
                                                // recipes con UpdatePropsSchema; shadows con el esquema de sombra de schema.ts
```
Las restricciones de orden (tamaños, espacios, radios, leading) van en `superRefine` del esquema, con mensajes `"<id>.type.size: h2 debe ser menor que h1"`.

### D3 · Variables que escribe un estilo (`styleVariables`)
Nombres fijos, iguales en todos los estilos (cambiar de estilo no obliga a tocar nodos):

| Variable | Tipo | Eje | `description` |
|---|---|---|---|
| `style.id` | string | — | `Estilo aplicado (jav_apply_style)` |
| `style.bg` | color | modo | `Fondo de página` |
| `style.surface` | color | modo | `Tarjetas y paneles` |
| `style.surface.alt` | color | modo | `Bloques alternos y zonas hundidas` |
| `style.ink` | color | modo | `Texto principal` |
| `style.muted` | color | modo | `Texto secundario` |
| `style.line` | color | modo | `Bordes y divisores` |
| `style.accent` | color | modo | `Acento principal (botones, enlaces)` |
| `style.accent.ink` | color | modo | `Texto sobre el acento` |
| `style.accent.soft` | color | modo | `Fondo suave del acento` |
| `style.accent.2` | color | modo | `Acento secundario (bloques, insignias)` |
| `style.accent.2.ink` | color | modo | `Texto sobre el acento secundario` |
| `style.shadow` | color | modo | `Color de sombra` |
| `style.<extra>` | color | modo | `Color extra del estilo` |
| `style.font.display` / `.body` / `.mono` | string | — | `Familia de títulos` / `Familia de texto` / `Familia monoespaciada (código, datos)` |
| `style.text.size.{display,h1,h2,h3,h4,lg,body,sm,eyebrow}` | number | — | `Título de hero`, `Título de página`, `Título de sección`, `Subsección`, `Título de tarjeta`, `Cuerpo destacado`, `Cuerpo`, `Texto secundario`, `Antetítulos y etiquetas` |
| `style.text.weight.{display,heading,body,strong}` | number | — | `Peso de display`, `Peso de títulos`, `Peso de texto`, `Peso de énfasis` |
| `style.text.leading.{tight,normal,relaxed}` | number | — | `Interlineado de títulos`, `Interlineado de texto`, `Interlineado de lectura larga` |
| `style.text.tracking.{display,eyebrow}` | number | — | `Espaciado de letras de títulos (px)`, `Espaciado de letras de antetítulos (px)` |
| `style.radius.{sm,md,lg}` | number | — | `Radio pequeño (botones, campos)`, `Radio medio (tarjetas)`, `Radio grande (bloques, imágenes)` |
| `style.space.{xs,sm,md,lg,xl,section}` | number | — | `Espacio mínimo`, `Espacio pequeño`, `Espacio medio`, `Espacio grande`, `Espacio muy grande`, `Separación entre secciones` |
| `style.width.content` | number | — | `Ancho máximo del contenido` |
| `style.border.width` | number | — | `Grosor de borde` |

- 45 variables + `extraColors` (máx. 53). Colores: `{ type: "color", axis: "modo", value: palette.claro[k], values: { oscuro: palette.oscuro[k] } }`.
- Los nombres `style.text.size.*`/`weight.*`/`leading.*`/`tracking.*` siguen el patrón de `jav.text.*`, así la exportación React los convierte en `--text-*`, `--font-weight-*`… sin cambios.
- Las sombras y las `recipes` no son variables (una sombra no cabe en una variable): van en `jav_get_style` y referencian `$style.*`.

### D4 · `planStyleApply` (`styles/variables.ts`)
```ts
export interface StyleApplyPlan {
  patch: VariablesPatch;        // { variables, themes? } para applyVariablesPatch
  added: string[]; replaced: string[]; skipped: string[];
  addedThemes: string[];        // ids de eje añadidos o ampliados ("modo")
  previous: string | null;      // valor de style.id antes de aplicar
  warnings: string[];
  unchanged: boolean;           // true = no hay nada que escribir
}
export function styleVariables(style: JavStyle): Record<string, Variable>;
export function appliedStyleId(doc: JavDocument): string | null;   // style.id si es string, si no null
export function planStyleApply(doc: JavDocument, style: JavStyle, opts?: { overwrite?: boolean; previousName?: (id: string) => string | undefined }): StyleApplyPlan;
```
- Ejes: `mergeKitThemes(doc.themes ?? [], MODE_THEMES)` y cada color con `fitVariable(v, MODE_THEMES, axes)`. Para eso `kits.ts` **exporta** esas dos funciones tal cual (solo se añade `export`; sin renombrar ni cambiar su lógica).
- Conflicto: `previous !== null && previous !== style.id && !overwrite` → `throw new Error(<copy de la tabla>)` (nombre por `previousName`, o el valor crudo si no está en el catálogo).
- Sin `overwrite`: `variables` = las de `styleVariables` cuyo nombre no está en `doc.variables` (`Object.hasOwn`). Con `overwrite`: todas.
- Avisos de sobrantes: con `overwrite`, las `style.*` del documento que no están en `styleVariables(style)`.
- Puro: no muta `doc`. `index.ts` no importa `variables.ts` y viceversa (el servidor los une).

### D5 · Decisiones de semántica
- No se borra nada al cambiar de estilo: borrar una variable que usan nodos los dejaría con color de falta. Se avisa y la persona decide.
- Un estilo a la vez (`style.id`). Mezclar dos estilos sin querer da un documento incoherente; por eso el conflicto es un error y no un aviso.
- `overwrite` no toca variables fuera de `style.*`, aunque se llamen igual que un token del estilo en otro espacio.

### D6 · RPC (`server/api/styles.ts`)
```ts
export interface StyleRpcDeps {
  store: DocStore;
  docId: (p: Record<string, unknown>) => string;
  exclusive: <T>(id: string, fn: () => Promise<T> | T) => Promise<T>;
}
export function createStyleRpc(deps: StyleRpcDeps): {
  listStyles(p): Promise<{ styles: StyleSummary[]; total: number; tags: { tag: StyleTag; count: number }[]; applied: string | null }>;
  getStyle(p): Promise<StyleDetail & { variables: Record<string, Variable> }>;
  applyStyle(p): Promise<{ ok: true; style: string; added: string[]; replaced: string[]; skipped: string[]; addedThemes: string[]; warnings: string[]; unchanged?: true; next: string }>;
};
```
- `listStyles({ tag?, query?, docId? })`: `tag` validado contra `STYLE_TAGS` (copy de la tabla); `query` recortado a 64, sin distinguir mayúsculas ni acentos, sobre `name`, `description`, `whenToUse` y `tags`. `applied` = `appliedStyleId(doc)` del documento (activo por defecto). Orden fijo del catálogo.
- `StyleSummary` (en `index.ts`): `{ id, name, description, whenToUse, tags, defaultMode, fonts, swatch: [bg, ink, accent, accent.2] }` (Claro).
- `StyleDetail` (en `index.ts`): el `JavStyle` entero salvo nada (es dato del repo), con `tokens` = `{ "$style.bg": "Fondo de página", … }` para que el agente sepa qué usar. `getStyle` añade `variables: styleVariables(style)`.
- `applyStyle({ style, overwrite?, docId?, agent })`: `styleById(str(p.style, "style"))` (con `Object.hasOwn`, nunca del prototipo) o error; dentro de `exclusive(id)`: `store.get` → `planStyleApply` → si `unchanged` devuelve sin commit → `applyVariablesPatch(doc, plan.patch)` → `store.commit(id, result.doc, { agent, summary, nodeIds: result.changedNodes })`. `overwrite` solo cuenta si es exactamente `true`.
- `next`: texto fijo de la sección Experiencia.

### D7 · MCP (`server/mcp.ts`), descripciones exactas
```ts
server.registerTool(
  "jav_list_styles",
  {
    description:
      "Estilos visuales predefinidos (solo lectura): arquetipos como editorial, técnico, bento o dashboard, cada uno con description, whenToUse, tags, " +
      "fuentes y una muestra de colores (swatch: fondo, texto, acento, acento 2). Filtra con tag o query. applied es el estilo que ya usa el documento (variable style.id) o null. " +
      "Úsalo al empezar un diseño sin dirección visual; después jav_get_style y jav_apply_style. Guía: jav_get_guidelines(\"styles\").",
    inputSchema: {
      tag: z.enum(STYLE_TAGS as unknown as [string, ...string[]]).optional(),
      query: z.string().max(64).optional().describe("Texto a buscar en nombre, descripción y uso, sin distinguir mayúsculas ni acentos"),
      docId,
    },
  },
  (args) => run(() => call("listStyles", args)),
);

server.registerTool(
  "jav_get_style",
  {
    description:
      "Un estilo completo (solo lectura; no cambia el documento): fuentes, paleta Claro/Oscuro, escala tipográfica, radios, espaciado, sombras, " +
      "reglas de composición (composition, avoid), dirección de imágenes (imagery: descripción, tratamiento, proporciones y prompts; sin URLs) y recipes " +
      "(props listas para button, buttonLabel, card, heading, eyebrow e image con $style.*). variables es exactamente lo que escribe jav_apply_style.",
    inputSchema: { style: z.string().max(32).describe("Id del estilo (jav_list_styles)") },
  },
  (args) => run(() => call("getStyle", args)),
);

server.registerTool(
  "jav_apply_style",
  {
    description:
      "Aplica un estilo al documento como variables $style.* (colores con Claro/Oscuro en el eje «Modo», fuentes, tamaños, pesos, interlineados, radios, espaciado) " +
      "en un solo cambio (un deshacer). No pisa: añade solo las style.* que faltan. overwrite: true reescribe todas las style.* con las del estilo (no toca otras variables ni borra nada). " +
      "Si el documento ya usa otro estilo, falla salvo overwrite. Responde { style, added, replaced, skipped, addedThemes, warnings }. " +
      "Después usa $style.* en los nodos y las recipes de jav_get_style.",
    inputSchema: { docId, style: z.string().max(32), overwrite: z.boolean().optional() },
  },
  (args) => run(() => call("applyStyle", { ...args, agent: AGENT })),
);
```
`blockRemote()` no hace falta (el catálogo no tiene URLs y la prueba lo garantiza).

### D8 · Permisos (`core/agents/settings.ts`)
- `READ_TOOLS` += `"jav_list_styles"`, `"jav_get_style"`.
- `DESIGN_TOOLS` += `"jav_apply_style"`.
- Así se aplican las tres capas existentes (`--allowedTools`, `enabled_tools`, `JAV_ALLOWED_TOOLS`) sin código nuevo.

### D9 · Guías y skill (texto exacto)
`guidelines.ts`, tema nuevo `styles` (va a `GUIDELINE_TOPICS` solo):
```
# Estilos predefinidos

Cuándo: el pedido no da marca, colores, tipografías ni referencias y jav_list_styles dice applied: null.
Si la persona da dirección visual (marca, captura, «como X»), síguela y no apliques un estilo.

1. jav_list_styles (con tag si el tipo de pieza es claro: landing, dashboard, docs, ecommerce, portfolio…).
   Elige por whenToUse y avoidWhen; si dudas entre dos, elige el más sobrio y dilo en tu resumen.
2. jav_get_style(id): lee composition, avoid, imagery y recipes antes de construir.
3. jav_apply_style(id): crea las variables $style.* en un cambio. No pisa variables existentes; para cambiar de estilo, overwrite: true.
4. Construye solo con $style.*:
   - Fondos y texto: fill "$style.bg" / "$style.surface", color "$style.ink" / "$style.muted", bordes "$style.line" con width "$style.border.width".
   - Texto: fontFamily "$style.font.display" en display y h1–h3 (fontWeight "$style.text.weight.display" o ".heading"),
     "$style.font.body" en h4 y cuerpo ("$style.text.weight.body" / ".strong"), "$style.font.mono" solo en código y datos.
     fontSize "$style.text.size.<display|h1|h2|h3|h4|lg|body|sm|eyebrow>", lineHeight "$style.text.leading.<tight|normal|relaxed>",
     letterSpacing "$style.text.tracking.display" en títulos grandes y ".eyebrow" en antetítulos (en mayúsculas si eyebrowUppercase).
   - Medidas: gap y padding con "$style.space.*", radius "$style.radius.*", maxWidth "$style.width.content".
   - Sombras: copia shadows.sm|md|lg de jav_get_style en shadow.
   - Botones, tarjetas, títulos, antetítulos e imágenes: parte de recipes y cambia solo lo necesario.
5. Imágenes: no hay URLs remotas. Usa un frame con la recipe image (degradado de marcador) y la proporción de imagery.ratios,
   nómbralo «Imagen: <qué muestra>» y pon en tu resumen uno de imagery.prompts para que la persona la genere o la adjunte.
   Si la persona adjunta imágenes, úsalas con attachment:<id>.
6. defaultMode "oscuro": pon theme {"modo":"oscuro"} en las pantallas. Comprueba siempre los dos modos con jav_screenshot.
7. No mezcles $style.* con $jav.* en la misma pantalla. Un componente de kit (shadcn, Arc) sigue con sus variables: pon el estilo
   en lo que construyas tú y no repintes los kits.
```
`workflow`, paso 2, añade al final (línea nueva): `   Sin dirección visual (el pedido no trae marca, colores ni referencias): jav_list_styles → jav_get_style → jav_apply_style y construye con $style.* (tema "styles").`
`workflow`, regla «Usa las variables $jav.*…»: cambia el inicio a `- Usa las variables del documento: $style.* si aplicaste un estilo (tema "styles"); si no, $jav.* para color, radio, espaciado y tipografía (…` y deja el resto igual.

`skills/jav-design/SKILL.md`:
- Flujo, paso 3 (**Reutilizar**), frase nueva al final: `Si el pedido no trae dirección visual y el documento no tiene estilo, elige uno con jav_list_styles (filtra por tag), léelo con jav_get_style y aplícalo con jav_apply_style; luego construye con $style.* y sus recipes (ver jav_get_guidelines("styles")).`
- Paso 2 (**Leer reglas**): añadir `styles` a la lista de temas.
- Reglas de oro, viñeta nueva tras la de colores: `- Estilos: jav_apply_style crea $style.* (style.bg, style.surface, style.ink, style.muted, style.line, style.accent, style.accent.ink, style.accent.soft, style.accent.2, style.font.display|body|mono, style.text.size.*, style.text.weight.display|heading|body|strong, style.radius.sm|md|lg, style.space.xs…section, style.width.content). No pisa variables existentes; overwrite: true cambia de estilo. Sombras y recipes salen de jav_get_style. Sin URLs de imagen: marcador con la recipe image y un prompt de imagery en tu resumen.`

`AGENTS.md`:
- Árbol, línea de `library/`: añadir `estilos predefinidos en styles/ (datos en data/, un archivo por estilo)`.
- Convenciones, viñeta nueva: `- Estilos (core/library/styles/): datos puros validados por StyleSchema; aplicarlos solo escribe variables style.* con applyVariablesPatch (RPC applyStyle, jav_apply_style) sin pisar salvo overwrite. Familias exactas del catálogo de Google, contraste probado en Claro y Oscuro, sin URLs. Spec 018.`

### D10 · Catálogo (11 estilos)
Tablas por estilo. Los textos de `composition`, `avoid` e `imagery` son el borrador a usar (se pueden pulir sin cambiar el sentido). Las `recipes` se derivan de los tokens con las reglas comunes de abajo. Pesos y familias comprobados contra `googleFonts.gen.ts` (máscaras de la fila).

**Reglas comunes de `recipes`**
- `button`: `{ layout: "horizontal", gap: "$style.space.sm", padding: ["$style.space.sm", "$style.space.md"], align: "center", justify: "center", radius: "$style.radius.sm", fill: "$style.accent" }` + `stroke` y `shadow` si el estilo los usa (Brutalista, Lúdico).
- `buttonLabel`: `{ fontFamily: "$style.font.body", fontSize: "$style.text.size.sm", fontWeight: "$style.text.weight.strong", color: "$style.accent.ink" }`.
- `card`: `{ layout: "vertical", gap: "$style.space.sm", padding: "$style.space.lg", radius: "$style.radius.md", fill: "$style.surface", stroke: { color: "$style.line", width: "$style.border.width" } }` + `shadow` = `shadows.sm` si el estilo usa sombra.
- `heading`: `{ fontFamily: "$style.font.display", fontSize: "$style.text.size.h2", fontWeight: "$style.text.weight.heading", lineHeight: "$style.text.leading.tight", letterSpacing: "$style.text.tracking.display", color: "$style.ink" }`.
- `eyebrow`: `{ fontFamily: <body o mono según el estilo>, fontSize: "$style.text.size.eyebrow", fontWeight: "$style.text.weight.strong", letterSpacing: "$style.text.tracking.eyebrow", color: "$style.muted" }` + `textTransform: "uppercase"` si `eyebrowUppercase`.
- `image`: `{ radius: "$style.radius.lg", clip: true, fill: { type: "linear", angle: 135, stops: ["$style.accent.soft", "$style.surface.alt"] } }` (Noir: radial de `$style.glow` a `$style.bg`; Brutalista: `radius: 0` y `stroke` de ink).
- Antes de cerrar la recipe, comprueba en `schema.ts` que cada prop acepta `$variable` (p. ej. `stroke.width`); si una no lo acepta, usa el número literal del token.

Paletas: `bg, surface, surface.alt, ink, muted, line, accent, accent.ink, accent.soft, accent.2, accent.2.ink, shadow`.

#### 1 · `editorial` — Editorial · data/editorial.ts (EDITORIAL)
- description: `Revista impresa en pantalla: serif de titular, columnas de lectura, filetes finos y mucho papel.` · whenToUse: `Blogs, revistas, ensayos, informes largos, marcas culturales y editoriales.` · avoidWhen: `Apps con mucha interacción o paneles de datos densos.`
- tags: `editorial, serif, marketing, premium, calido` · defaultMode `claro` · fonts: `Instrument Serif` (400) / `Schibsted Grotesk` (400–900) / `IBM Plex Mono`.
- Claro: `#F6F2EA #FFFDF8 #EDE6D8 #1A1714 #5E574E #D9D0C1 #B23A1E #FFFFFF #F4DCD2 #1F3A5F #FFFFFF #1A171414` · Oscuro: `#14120F #1C1915 #24201B #F2EDE4 #A79F92 #3A342C #E4673F #14120F #3A1F16 #8FB0D9 #14120F #00000066`.
- size `88 56 40 28 22 20 17 14 12` · weight display 400, heading 400, body 400, strong 600 · leading 1.05/1.5/1.7 · tracking −1.5/1.5 · eyebrowUppercase true · radius 0/2/4 · space 4/8/16/32/64/128 · contentWidth 1120 · borderWidth 1.
- shadows: sm `[{x:0,y:1,blur:2,color:"$style.shadow"}]`, md `[{x:0,y:4,blur:12,color:"$style.shadow"}]`, lg `[{x:0,y:12,blur:32,color:"$style.shadow"}]` (casi no se usan).
- composition: `Columna de lectura de 600–680 px; titulares a todo el ancho de contentWidth.` · `Rejilla asimétrica 8/4: texto a la izquierda, notas y pies a la derecha.` · `Filetes de 1 px ($style.line, stroke.sides) en lugar de tarjetas con fondo.` · `Antetítulo en mayúsculas con tracking amplio, número de sección y fecha.` · `Citas destacadas en display a tamaño h2, en itálica.` · `Mucho blanco vertical: space.section entre bloques.`
- avoid: `Sombras, degradados y radios grandes.` · `Iconos decorativos y tarjetas de colores.` · `Más de un acento por pantalla.`
- imagery: direction `Fotografía documental o de autor, luz natural, color sobrio o blanco y negro con grano.` · treatment `A sangre o en la columna, esquinas rectas, pie de foto en sm muted debajo.` · ratios `3:2, 4:5, 16:9` · prompts: `Retrato documental en blanco y negro de una persona leyendo junto a una ventana, luz lateral suave, grano de película, encuadre 4:5` · `Bodegón editorial de libros y café sobre mesa de madera, luz de mañana, colores apagados, vista cenital, 3:2`.

#### 2 · `tecnico` — Técnico · data/tecnico.ts (TECNICO)
- description: `Documentación y herramientas para desarrolladores: rejilla precisa, monoespaciada para detalles y bordes de 1 px.` · whenToUse: `Docs, APIs, changelogs, CLIs, herramientas de desarrollo y páginas de producto técnico.` · avoidWhen: `Marcas emocionales, moda o productos de consumo.`
- tags: `tecnico, docs, app, sans, mono` · `claro` · fonts: `Geist` (100–900) / `Geist` / `Geist Mono`.
- Claro: `#FFFFFF #FAFAFA #F2F2F2 #0A0A0A #5C5C5C #E4E4E4 #0057D9 #FFFFFF #E6EFFC #1A7F37 #FFFFFF #0000000F` · Oscuro: `#0A0A0A #111111 #1A1A1A #EDEDED #A1A1A1 #262626 #3B8BFF #0A0A0A #0D2547 #3FB950 #0A0A0A #00000080`.
- size `56 40 28 20 16 16 14 13 11` · weight 600/600/400/500 · leading 1.15/1.55/1.7 · tracking −1.2/0.8 · eyebrowUppercase true · radius 4/6/10 · space 4/8/12/24/48/96 · contentWidth 1200 · borderWidth 1.
- shadows: sm `[{x:0,y:1,blur:0,color:"$style.line"}]`, md `[{x:0,y:2,blur:8,color:"$style.shadow"}]`, lg `[{x:0,y:8,blur:24,color:"$style.shadow"}]`.
- composition: `Tres columnas en docs: navegación 240, contenido 720, índice 200.` · `Bloques de código en mono sobre surface.alt con borde line y radio sm.` · `Etiquetas y antetítulos en mono mayúsculas (eyebrow con font.mono).` · `Bordes de 1 px en lugar de sombras; jerarquía por peso, no por color.` · `Iconos Lucide de 16 px, trazo fino, alineados al texto.` · `Densidad media: space.md entre elementos, space.xl entre secciones.`
- avoid: `Ilustraciones decorativas y fotos de stock.` · `Degradados llamativos.` · `Más de dos tamaños de título por pantalla.`
- imagery: direction `Capturas de interfaz, terminal y diagramas de líneas; nada de fotografía de stock.` · treatment `Dentro de un marco con borde line, radio md y barra de ventana mínima.` · ratios `16:10, 16:9` · prompts: `Diagrama isométrico de líneas finas de una arquitectura de servicios conectados, monocromo con un acento azul, fondo blanco` · `Captura limpia de una terminal oscura con un comando y su salida coloreada, tipografía monoespaciada`.
- recipe `eyebrow` con `fontFamily: "$style.font.mono"`.

#### 3 · `bento` — Bento · data/bento.ts (BENTO)
- description: `Rejilla de celdas de distintos tamaños, cada una con una idea y un visual; radios grandes y titulares rotundos.` · whenToUse: `Landings de producto, páginas de funciones, resúmenes de lanzamiento y portfolios.` · avoidWhen: `Lectura larga o formularios extensos.`
- tags: `landing, marketing, app, sans, atrevido` · `claro` · fonts: `Manrope` (200–800) / `Manrope` / `JetBrains Mono`.
- Claro: `#F3F4F6 #FFFFFF #E9EBF0 #111318 #5A6070 #E1E4EA #5B3DF5 #FFFFFF #ECE8FF #FF6B3D #111318 #1113181A` · Oscuro: `#0B0C10 #15171D #1D2028 #F1F2F5 #A3A9B8 #272A33 #8B7BFF #0B0C10 #231E4A #FF8A61 #0B0C10 #00000080`.
- size `72 48 36 24 18 18 15 13 12` · weight 800/700/400/600 · leading 1.05/1.45/1.6 · tracking −2/0.4 · eyebrowUppercase false · radius 12/20/28 · space 4/8/16/24/40/96 · contentWidth 1200 · borderWidth 1.
- shadows: sm `[{x:0,y:1,blur:2,color:"$style.shadow"}]`, md `[{x:0,y:8,blur:24,spread:-8,color:"$style.shadow"}]`, lg `[{x:0,y:24,blur:48,spread:-12,color:"$style.shadow"}]`.
- composition: `Rejilla de 4 columnas con celdas 1×1, 2×1 y 2×2; gap uniforme space.md.` · `Una celda protagonista 2×2 con el mensaje principal.` · `Cada celda: titular corto (h4) + una línea muted + un visual que ocupa la mitad.` · `Alterna fondos de celda: surface, accent.soft y una sola celda en ink con texto bg.` · `Mismo radio lg en todas las celdas; padding space.lg.` · `Titular de sección centrado encima de la rejilla.`
- avoid: `Celdas con más de dos frases.` · `Radios distintos entre celdas.` · `Bordes gruesos.`
- imagery: direction `Recortes de interfaz del producto, ilustraciones 3D suaves y degradados del acento.` · treatment `Dentro de la celda, sangrando por un borde, con radio md.` · ratios `1:1, 4:3, 2:1` · prompts: `Ilustración 3D suave de formas geométricas violetas y naranjas flotando, luz de estudio, fondo gris claro, estilo clay` · `Recorte de una interfaz de app con una tarjeta de gráfico y un botón, perspectiva frontal, sombras suaves`.

#### 4 · `dashboard` — Dashboard · data/dashboard.ts (DASHBOARD)
- description: `Panel de datos sobrio: densidad alta, números protagonistas y color reservado para estado y series.` · whenToUse: `Paneles analíticos, administración, SaaS de datos y herramientas internas.` · avoidWhen: `Páginas de marketing o contenido editorial.`
- tags: `dashboard, datos, app, b2b, sans` · `claro` · fonts: `Inter` (100–900) / `Inter` / `IBM Plex Mono`.
- Claro: `#F7F8FA #FFFFFF #F0F2F5 #101828 #5D6B82 #E4E7EC #2563EB #FFFFFF #E8EFFD #0E9F6E #101828 #1018280F` · Oscuro: `#0B0F17 #121826 #1A2233 #E6EAF2 #94A0B8 #263042 #5B8DEF #0B0F17 #16264A #34C38F #0B0F17 #00000066`.
- extraColors: `chart.1` #2563EB/#5B8DEF · `chart.2` #0E9F6E/#34C38F · `chart.3` #F59E0B/#FBBF24 · `chart.4` #DB2777/#F472B6 · `chart.5` #7C3AED/#A78BFA · `danger` #D92D20/#F97066 · `warning` #B54708/#FDB022.
- size `40 28 20 16 14 15 13 12 11` · weight 600/600/400/500 · leading 1.2/1.45/1.6 · tracking −0.6/0.6 · eyebrowUppercase true · radius 6/8/12 · space 4/8/12/16/24/48 · contentWidth 1440 · borderWidth 1.
- shadows: sm `[{x:0,y:1,blur:2,color:"$style.shadow"}]`, md `[{x:0,y:4,blur:12,spread:-2,color:"$style.shadow"}]`, lg `[{x:0,y:12,blur:32,spread:-4,color:"$style.shadow"}]`.
- composition: `Shell: barra lateral de 240 y barra superior de 56; contenido con padding space.lg.` · `Fila de 4 KPIs arriba: etiqueta sm muted, valor h2, variación con accent.2 o danger.` · `Gráficos en tarjetas 2/3 + 1/3; tablas densas con filas de 40 px y divisores line.` · `Números en mono o con alineación a la derecha en tablas.` · `Color solo para estado (accent.2 positivo, danger, warning) y series chart.1–5.` · `Títulos de tarjeta en h4; nada mayor que h2 dentro del panel.`
- avoid: `Ilustraciones, fotos y degradados.` · `Más de 5 series en un gráfico.` · `Colores de serie para decorar.`
- imagery: direction `Sin fotografía: avatares con iniciales, iconos de 16 px y gráficos.` · treatment `Avatares redondos de 24–32 px sobre accent.soft.` · ratios `1:1` · prompts: `Conjunto de iconos lineales de 16 px para analítica (gráfico, usuarios, filtro, exportar), trazo 1.5, monocromo` · `Avatar ilustrado neutro de una persona, estilo plano, fondo azul suave, recorte circular`.

#### 5 · `corporativo` — Corporativo · data/corporativo.ts (CORPORATIVO)
- description: `SaaS B2B confiable: estructura predecible, azul seguro, prueba social y beneficios claros.` · whenToUse: `B2B, fintech, seguros, consultoras, sitios de empresa y páginas de precios.` · avoidWhen: `Marcas que quieren destacar por personalidad o atrevimiento.`
- tags: `b2b, marketing, landing, sans, app` · `claro` · fonts: `Plus Jakarta Sans` (200–800) / `Plus Jakarta Sans` / `IBM Plex Mono`.
- Claro: `#FFFFFF #FFFFFF #F4F7FB #0B1F33 #4F6275 #DFE6EE #0A58CA #FFFFFF #E7F0FF #00A884 #0B1F33 #0B1F3314` · Oscuro: `#07111D #0D1A2A #132438 #EAF1F8 #9AAEC2 #1F3349 #4D8DFF #07111D #0F2848 #2BD4A4 #07111D #00000066`.
- size `64 44 32 24 18 18 16 14 12` · weight 700/700/400/600 · leading 1.1/1.55/1.7 · tracking −1.2/0.8 · eyebrowUppercase true · radius 8/12/16 · space 4/8/16/24/48/96 · contentWidth 1200 · borderWidth 1.
- shadows: sm `[{x:0,y:1,blur:3,color:"$style.shadow"}]`, md `[{x:0,y:6,blur:16,spread:-4,color:"$style.shadow"}]`, lg `[{x:0,y:16,blur:40,spread:-8,color:"$style.shadow"}]`.
- composition: `Orden clásico: hero con prueba social, logos, 3 beneficios, producto, testimonios, precios, CTA.` · `Rejilla de 12 columnas; textos de hero en 6, visual en 6.` · `Iconos en cuadrados de 40 px con accent.soft y radio sm.` · `Secciones alternas bg y surface.alt.` · `Un CTA principal (accent) y uno secundario con borde line por sección.` · `Cifras de confianza en h2 con texto sm muted debajo.`
- avoid: `Tipografías display o itálicas.` · `Más de dos CTAs por sección.` · `Imágenes de stock genéricas de apretones de manos.`
- imagery: direction `Personas trabajando de forma natural y capturas del producto en marco de navegador.` · treatment `Radio lg, sombra md, marco de navegador con barra surface.alt.` · ratios `16:10, 4:3, 1:1` · prompts: `Equipo diverso revisando un panel en un portátil en una oficina luminosa, luz natural, colores neutros con toques azules, 4:3` · `Captura de un panel financiero limpio dentro de un marco de navegador, tonos azules y blancos, perspectiva frontal`.

#### 6 · `minimal` — Minimal suizo · data/minimal.ts (MINIMAL)
- description: `Estilo tipográfico internacional: rejilla estricta, bandera a la izquierda, mucho vacío y un único rojo.` · whenToUse: `Portfolios, estudios de diseño, arquitectura, productos premium sobrios y CVs.` · avoidWhen: `Interfaces densas o públicos que esperan calidez y color.`
- tags: `minimal, portfolio, premium, sans, editorial` · `claro` · fonts: `Inter Tight` (100–900) / `Inter Tight` / `DM Mono` (300–500).
- Claro: `#FFFFFF #FFFFFF #F5F5F4 #111111 #6B6B6B #E7E7E5 #E30613 #FFFFFF #FDE7E8 #111111 #FFFFFF #11111110` · Oscuro: `#0E0E0E #0E0E0E #1A1A1A #F5F5F4 #9A9A98 #2A2A2A #FF3B3B #0E0E0E #3A1012 #F5F5F4 #0E0E0E #0000004D`.
- size `80 52 36 24 18 18 15 13 11` · weight 500/500/400/600 · leading 1.0/1.5/1.65 · tracking −2.5/1.2 · eyebrowUppercase true · radius 0/2/4 · space 4/8/16/32/64/160 · contentWidth 1200 · borderWidth 1.
- shadows: sm/md/lg `[{x:0,y:1,blur:0,color:"$style.line"}]` (equivale a un filete; el estilo no usa sombras).
- composition: `Rejilla de 12 columnas visible en la alineación: todo empieza en una columna.` · `Texto en bandera a la izquierda; nada centrado salvo excepciones.` · `Jerarquía por tamaño y peso, nunca por color.` · `El rojo ocupa menos del 5% de la pantalla: un enlace, un número, un punto.` · `space.section entre bloques; deja columnas vacías.` · `Números de índice (01, 02…) en mono junto a los títulos.`
- avoid: `Sombras, radios y degradados.` · `Iconos decorativos.` · `Más de un color de acento.`
- imagery: direction `Objeto aislado o arquitectura sobre fondo neutro, mucho aire, luz difusa.` · treatment `Esquinas rectas, alineada a la rejilla, sin marco.` · ratios `4:5, 1:1, 3:2` · prompts: `Silla de diseño aislada sobre fondo gris muy claro, luz difusa de estudio, sombra suave, mucho espacio negativo, 4:5` · `Fachada de hormigón minimalista con una sola ventana, cielo blanco, composición geométrica, 3:2`.
- recipe `eyebrow` con `fontFamily: "$style.font.mono"`; `card` sin `fill` (solo `stroke.sides: ["top"]`).

#### 7 · `brutalista` — Brutalista · data/brutalista.ts (BRUTALISTA)
- description: `Bordes negros gruesos, sombras duras sin desenfoque, bloques planos y tipografía enorme.` · whenToUse: `Marcas jóvenes, eventos, agencias creativas, lanzamientos y productos con actitud.` · avoidWhen: `Banca, salud o públicos conservadores.`
- tags: `atrevido, marketing, landing, portfolio, sans, mono` (6) · `claro` · fonts: `Space Grotesk` (300–700) / `Space Grotesk` / `Space Mono` (400, 700).
- Claro: `#F2F0E6 #FFFFFF #E6E2D3 #000000 #3D3D3D #000000 #F04A00 #000000 #FFE14D #2F5BFF #FFFFFF #000000` · Oscuro: `#0D0D0D #161616 #222222 #F2F0E6 #C4C1B6 #F2F0E6 #FF5A1F #000000 #3A3200 #6B8BFF #000000 #F2F0E6`.
- size `96 64 44 28 20 18 16 14 13` · weight 700/700/400/700 · leading 0.95/1.4/1.55 · tracking −3/1 · eyebrowUppercase true · radius 0/0/0 · space 4/8/16/24/48/96 · contentWidth 1280 · borderWidth 3.
- shadows: sm `[{x:3,y:3,blur:0,color:"$style.shadow"}]`, md `[{x:6,y:6,blur:0,color:"$style.shadow"}]`, lg `[{x:10,y:10,blur:0,color:"$style.shadow"}]`.
- composition: `Todo con borde de border.width en line; nada flota sin contorno.` · `Sombras duras desplazadas (shadows.md) en botones y tarjetas.` · `Titulares en mayúsculas a tamaño display que rozan los bordes.` · `Bloques de color planos (accent, accent.soft, accent.2) apilados como pegatinas.` · `Rejilla visible con divisores gruesos entre secciones.` · `Etiquetas y datos en mono.`
- avoid: `Degradados, desenfoques y sombras suaves.` · `Radios.` · `Grises medios sin propósito.`
- imagery: direction `Fotos en alto contraste o duotono, recortes y collage.` · treatment `Con borde de 3 px y sombra dura, esquinas rectas, ligeramente giradas (rotation −2…2).` · ratios `1:1, 4:3` · prompts: `Collage en duotono naranja y negro de una persona saltando, alto contraste, grano de fotocopia, 1:1` · `Póster tipográfico brutalista con letras negras enormes sobre fondo amarillo, textura de papel, 4:3`.
- recipes: `button` y `card` con `stroke: { color: "$style.line", width: "$style.border.width" }` y `shadow` = `shadows.md`; `image` con `radius: 0` y borde de ink.

#### 8 · `noir` — Noir · data/noir.ts (NOIR)
- description: `Cinematográfico y oscuro: casi negro, un foco de luz del acento, titulares enormes y poco texto.` · whenToUse: `Lanzamientos, productos de IA, gaming, eventos y tecnología premium.` · avoidWhen: `Contenido largo para leer o públicos que necesitan mucha claridad.`
- tags: `oscuro, landing, marketing, premium, atrevido, sans` · `oscuro` · fonts: `Syne` (400–800) / `Instrument Sans` (400–700) / `JetBrains Mono`.
- Claro: `#F4F4F6 #FFFFFF #E8E8EE #09090B #565663 #DCDCE3 #6D28D9 #FFFFFF #EDE5FB #0E7490 #FFFFFF #09090B1F` · Oscuro: `#050507 #0E0E13 #16161D #F5F5F7 #9C9CAB #23232D #A78BFA #050507 #1F1838 #22D3EE #050507 #000000B3`.
- extraColors: `glow` #6D28D933 / #A78BFA40.
- size `96 64 44 28 20 18 16 14 12` · weight 700/700/400/600 · leading 0.95/1.5/1.65 · tracking −3/2 · eyebrowUppercase true · radius 8/14/24 · space 4/8/16/32/64/140 · contentWidth 1280 · borderWidth 1.
- shadows: sm `[{x:0,y:1,blur:0,color:"$style.line"}]`, md `[{x:0,y:0,blur:40,spread:-8,color:"$style.glow"}]`, lg `[{x:0,y:0,blur:80,spread:-10,color:"$style.glow"}, {x:0,y:24,blur:48,color:"$style.shadow"}]`.
- composition: `Pantallas en modo oscuro (theme modo: oscuro).` · `Detrás del hero, un degradado radial de glow a bg: el único foco de luz.` · `Titular display de dos o tres palabras, centrado; subtítulo lg muted de una línea.` · `Tarjetas surface con borde line de 1 px y sombra md (resplandor) solo en la destacada.` · `Un CTA brillante (accent) por pantalla.` · `Secciones separadas por space.section, sin fondos alternos.`
- avoid: `Fondos claros en Oscuro y blancos puros grandes.` · `Más de un foco de luz.` · `Párrafos de más de tres líneas.`
- imagery: direction `Renders 3D oscuros con luz de borde, fotografía nocturna y degradados radiales.` · treatment `A sangre con fundido a bg en los bordes o dentro de tarjetas con radio lg.` · ratios `16:9, 21:9, 1:1` · prompts: `Esfera de cristal oscuro con luz de borde violeta y cian sobre fondo negro, render 3D, mucho espacio negativo, 16:9` · `Ciudad de noche desenfocada con luces violetas, grano cinematográfico, 21:9`.
- recipe `image`: `fill: { type: "radial", stops: ["$style.glow", "$style.bg"] }`.

#### 9 · `lujo` — Lujo · data/lujo.ts (LUJO)
- description: `Elegancia sosegada: serif ligera de gran tamaño, simetría, márgenes amplios y un bronce discreto.` · whenToUse: `Moda, joyería, hoteles, restaurantes de alta cocina, inmobiliaria premium y bodas.` · avoidWhen: `Productos técnicos, apps densas o precios bajos.`
- tags: `premium, ecommerce, serif, editorial, calido` · `claro` · fonts: `Cormorant Garamond` (300–700) / `Jost` (100–900) / `DM Mono`.
- Claro: `#F8F5F0 #FFFFFF #EFE9DF #1C1A17 #6A635A #DDD5C8 #8C6A3F #FFFFFF #EFE4D3 #2E3B33 #FFFFFF #1C1A1714` · Oscuro: `#0F0E0C #171512 #201D19 #F1EBE1 #A89F92 #332E27 #C9A46A #0F0E0C #2E2518 #9DB3A4 #0F0E0C #00000080`.
- size `84 60 42 28 20 18 16 13 11` · weight display 300, heading 400, body 400, strong 500 · leading 1.05/1.6/1.8 · tracking −1/3 · eyebrowUppercase true · radius 0/0/2 · space 4/8/16/32/72/144 · contentWidth 1200 · borderWidth 1.
- shadows: sm `[{x:0,y:1,blur:2,color:"$style.shadow"}]`, md `[{x:0,y:10,blur:30,spread:-10,color:"$style.shadow"}]`, lg `[{x:0,y:30,blur:60,spread:-20,color:"$style.shadow"}]`.
- composition: `Composición centrada y simétrica; márgenes de space.xl a los lados.` · `Antetítulo en mayúsculas con tracking 3 sobre títulos serif ligeros.` · `Divisores finos de 1 px en accent de 48 px de ancho bajo los títulos.` · `Botones con borde fino y texto en mayúsculas, o enlaces subrayados; nada de botones rellenos grandes.` · `Pocas palabras: un título, una frase, una acción.` · `Imágenes grandes alternadas con bloques de texto centrado.`
- avoid: `Colores saturados y sombras marcadas.` · `Iconos.` · `Textos en negrita larga.`
- imagery: direction `Fotografía de moda, arquitectura o producto a sangre con luz cálida y tonos crema.` · treatment `Esquinas rectas, vertical 4:5 en galerías y panorámica en el hero.` · ratios `4:5, 21:9, 3:4` · prompts: `Detalle de un anillo de oro sobre lino crema, luz cálida lateral, profundidad de campo reducida, 4:5` · `Vestíbulo de hotel con mármol y luz dorada de atardecer, composición simétrica, tonos cálidos, 21:9`.
- recipe `button`: `fill` ausente, `stroke: { color: "$style.ink", width: 1 }`, `radius: 0`; `buttonLabel` con `color: "$style.ink"`, `textTransform: "uppercase"`, `letterSpacing: "$style.text.tracking.eyebrow"`.

#### 10 · `ludico` — Lúdico · data/ludico.ts (LUDICO)
- description: `Alegre y cercano: formas muy redondeadas, colores pop, sombras sólidas tipo pegatina y titulares gordos.` · whenToUse: `Apps de consumo, educación, comunidades, productos para niños y marcas desenfadadas.` · avoidWhen: `Finanzas, salud, legal o tono corporativo.`
- tags: `ludico, consumo, app, landing, sans` · `claro` · fonts: `Bricolage Grotesque` (200–800) / `Nunito` (200–900) / `Space Mono`.
- Claro: `#FFF8EE #FFFFFF #FFEFD6 #2B1B3D #6A5A7A #F1DFC4 #7B3FF2 #FFFFFF #EEE4FF #FF8A3D #2B1B3D #2B1B3D26` · Oscuro: `#1A1226 #241933 #2F2242 #FFF3E6 #C2B3D1 #3D2E52 #A77BFF #1A1226 #35255A #FFA366 #1A1226 #00000080`.
- extraColors: `pop.1` #FFD23F/#FFD23F · `pop.2` #3DDC97/#3DDC97 · `pop.3` #FF6FB5/#FF6FB5.
- size `72 48 36 26 20 18 16 14 13` · weight 800/700/400/700 · leading 1.05/1.5/1.65 · tracking −1.5/0.5 · eyebrowUppercase false · radius 14/22/32 · space 4/8/16/24/48/96 · contentWidth 1200 · borderWidth 2.
- shadows: sm `[{x:0,y:3,blur:0,color:"$style.shadow"}]`, md `[{x:0,y:6,blur:0,color:"$style.shadow"}]`, lg `[{x:0,y:10,blur:0,color:"$style.shadow"}, {x:0,y:20,blur:40,color:"$style.shadow"}]`.
- composition: `Radios grandes en todo; botones de 52 px de alto con radio lg.` · `Etiquetas tipo pegatina en pop.1–3, giradas entre −4 y 4 grados.` · `Bloques de color plano con borde de 2 px en ink y sombra sólida md.` · `Titulares cortos y cercanos (tú), con una palabra resaltada en accent.` · `Iconos Lucide de 24 px dentro de círculos de color.` · `Ritmo alegre: alterna bg y surface.alt cada sección.`
- avoid: `Grises fríos y textos largos.` · `Emojis como iconos.` · `Sombras difusas realistas.`
- imagery: direction `Ilustraciones planas con contorno, personajes simpáticos y formas orgánicas.` · treatment `Recortes con radio lg o en forma de píldora, sobre fondos pop.` · ratios `1:1, 4:3` · prompts: `Ilustración plana con contorno grueso de un grupo de personajes sonrientes aprendiendo juntos, colores violeta, naranja y amarillo, 1:1` · `Mascota redonda y simpática saludando, estilo plano con sombra sólida, fondo crema, 4:3`.
- recipes: `button` y `card` con `stroke: { color: "$style.ink", width: "$style.border.width" }` y `shadow` = `shadows.md`; `buttonLabel` con `fontFamily: "$style.font.display"`.

#### 11 · `organico` — Orgánico · data/organico.ts (ORGANICO)
- description: `Cálido y natural: serif suave con itálicas, tonos tierra, formas redondeadas y fotografía con luz de día.` · whenToUse: `Bienestar, alimentación, sostenibilidad, artesanía, cafeterías y turismo rural.` · avoidWhen: `Herramientas técnicas, paneles de datos o tecnología fría.`
- tags: `calido, serif, consumo, ecommerce, landing` · `claro` · fonts: `Fraunces` (100–900) / `DM Sans` (100–900) / `DM Mono`.
- Claro: `#F4EFE6 #FBF8F2 #E8E0D0 #2A2620 #645C50 #D8CDBA #3F6B4A #FFFFFF #DCE7D6 #A84F2A #FFFFFF #2A262014` · Oscuro: `#161511 #1F1D18 #2A2720 #EFE9DD #ABA290 #383429 #8DBA8F #161511 #233326 #E08A5E #161511 #00000066`.
- size `76 52 38 26 20 19 16 14 12` · weight 500/500/400/600 · leading 1.05/1.55/1.75 · tracking −1.2/1 · eyebrowUppercase true · radius 10/18/28 · space 4/8/16/28/56/112 · contentWidth 1160 · borderWidth 1.
- shadows: sm `[{x:0,y:1,blur:3,color:"$style.shadow"}]`, md `[{x:0,y:8,blur:24,spread:-6,color:"$style.shadow"}]`, lg `[{x:0,y:20,blur:48,spread:-12,color:"$style.shadow"}]`.
- composition: `Titulares serif con una palabra en itálica para el énfasis.` · `Secciones con fondos tierra alternos (bg, surface.alt, accent.soft).` · `Imágenes grandes con radio lg junto al texto, en rejilla 6/6 o 7/5.` · `Tarjetas sin borde sobre surface, sombra sm.` · `Botones en accent con radio md; secundarios con borde line.` · `Ritmo pausado: space.section entre secciones, párrafos en relaxed.`
- avoid: `Negros puros y azules fríos.` · `Neones y degradados saturados.` · `Rejillas densas.`
- imagery: direction `Fotografía natural con luz diurna, texturas (lino, papel, madera) y producto en contexto.` · treatment `Radio lg, a veces con forma de arco (radio grande solo arriba).` · ratios `4:5, 3:2, 1:1` · prompts: `Manos amasando pan sobre una mesa de madera enharinada, luz de ventana suave, tonos tierra, 4:5` · `Taza de cerámica artesanal con té y hojas frescas sobre lino, luz de mañana, vista cenital, 3:2`.

### Riesgos (jav-security)
- **Entrada**: `style` y `tag` se validan contra el catálogo con `Object.hasOwn` (`"constructor"` no es un estilo) y `STYLE_TAGS`; `query` recortado a 64 y usado solo en `includes`. `overwrite` solo `true` literal.
- **Mutación**: `applyStyle` solo escribe por `applyVariablesPatch` (zod de variables, alias, ejes), dentro de `exclusive`, un commit. No crea nodos ni toca disco fuera de `DocStore`.
- **Permisos**: `jav_apply_style` en `DESIGN_TOOLS`; el Crítico y los turnos de plan no lo reciben. Prueba en `settings.test.ts`.
- **Contenido remoto**: el catálogo no tiene URLs (`http`, `url(`, `data:`, `//`); prueba que recorre todas las cadenas. Las `recipes` pasan `UpdatePropsSchema` (que ya aplica `isSafeSrc`/`isSafeColor`).
- **Prompt injection**: el catálogo es código del repo, no contenido del documento; el valor de `style.id` del documento sí es dato del usuario: solo se compara y se interpola en el error tras pasar por `commentSafe`-like recorte (máx. 64 caracteres, una línea).
- **Rendimiento**: 11 estilos × ~4 KB; `listStyles` sin E/S salvo `store.get` para `applied`. `googleFonts.gen.ts` no entra en `core/library/styles/**`.
- **Tamaño de respuesta**: `jav_get_style` ≈ 5–7 KB JSON; aceptable (similar a `jav_get_guidelines`).

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ui | Contrato: `styles/types.ts` (constantes, `JavStyle`, `StyleSchema` con `superRefine` de órdenes y límites, mensajes con el id del estilo) y `render/contrast.ts` (`relativeLuminance`, `contrastRatio` para `#RGB`/`#RRGGBB`; lanza con alfa o formato no hex). Pruebas: esquema acepta un estilo de fixture mínimo válido y rechaza tags fuera de `STYLE_TAGS`, tamaños desordenados, `extraColors` que chocan, recipe con prop desconocida, sombra sin `blur`; contraste negro/blanco = 21, mismo color = 1, `#FFF` = `#FFFFFF`. | `src/core/library/styles/types.ts` (nuevo), `src/core/render/contrast.ts` (nuevo), `tests/core/library/styles/types.test.ts` (nuevo), `tests/core/render/contrast.test.ts` (nuevo) | — |
| T2 | ui | Datos: Editorial, Técnico, Dashboard y Corporativo según D10 (identidad, paletas, tokens, sombras, textos, recipes con las reglas comunes). | `src/core/library/styles/data/editorial.ts`, `data/tecnico.ts`, `data/dashboard.ts`, `data/corporativo.ts` (nuevos) | T1 |
| T3 | ui | Datos: Bento, Minimal suizo, Brutalista y Noir según D10. | `src/core/library/styles/data/bento.ts`, `data/minimal.ts`, `data/brutalista.ts`, `data/noir.ts` (nuevos) | T1 |
| T4 | ui | Datos: Lujo, Lúdico y Orgánico según D10. | `src/core/library/styles/data/lujo.ts`, `data/ludico.ts`, `data/organico.ts` (nuevos) | T1 |
| T5 | ux | Lógica pura D3–D5: `styleVariables`, `appliedStyleId`, `planStyleApply` (copy exacto de conflicto y avisos); en `kits.ts` solo `export` en `mergeKitThemes` y `fitVariable`. Pruebas con un estilo de fixture en la prueba (no depende de `data/`): 45 variables con nombres y descripciones de D3; colores con `axis: "modo"` y `values.oscuro`; doc en blanco → todo en `added`; doc con `style.ink` → `skipped`; otro `style.id` sin overwrite → error exacto; con overwrite → `replaced` + aviso de sobrante; mismo estilo completo → `unchanged`; doc sin eje y 4 ejes → sin `axis` + aviso; doc con modo extra `sepia` → `fitVariable`; nunca toca `jav.*`; `applyVariablesPatch(doc, plan.patch)` no lanza; `tests/core/library/kits.test.ts` sigue pasando sin tocarlo. | `src/core/library/styles/variables.ts` (nuevo), `src/core/library/kits.ts`, `tests/core/library/styles/variables.test.ts` (nuevo) | T1 |
| T6 | ui | Índice: `styles/index.ts` (`STYLES` en el orden de la tabla de copy, `STYLE_IDS`, `styleById` con `Object.hasOwn`, `listStyles(tag?, query?)` sin acentos, `tagCounts`, `styleSummary`, `styleDetail` con `tokens`). Prueba del catálogo completo: 11 estilos, ids únicos y = nombre de archivo, `StyleSchema.parse` de cada uno; familias existen en `googleFont()` y la categoría de `mono` es `monospace`; pesos `display/heading` ∈ pesos normales de `fonts.display` y `body/strong` ∈ los de `fonts.body`; contrastes de «Diseño visual» en los dos modos; cada `$style.x` de `recipes`/`shadows` existe en `styleVariables`; ninguna cadena con `http`, `//`, `url(` o `data:`; cada tag de `STYLE_TAGS` aparece en ≥ 1 estilo; `listStyles("dashboard")`, `listStyles(undefined, "EDITORIÁL")`; `styleById("constructor")` → `undefined`. | `src/core/library/styles/index.ts` (nuevo), `tests/core/library/styles/index.test.ts` (nuevo) | T2, T3, T4 (y T5 para la prueba de referencias) |
| T7 | ux | Servidor D6: `server/api/styles.ts` (`createStyleRpc`) y en `rpc.ts` solo el import y la línea `...createStyleRpc({ store, docId, exclusive })`. Pruebas con el arnés de `rpc.test.ts` (DocStore temporal, `fakeBridge`) en archivo propio: `listStyles` (todos, por tag, query sin resultados, tag inválido con copy, `applied`); `getStyle` (detalle + `variables`, desconocido con copy); `applyStyle` un commit (un `undo` lo revierte entero), feed `Estilo «Editorial»`, no pisa `style.ink` cambiado a mano, conflicto sin tocar el documento, `overwrite` cambia de estilo, `unchanged` sin commit (el historial no crece), `getVariables` devuelve `style.bg` con `values.oscuro`; un `batch` con `fontFamily: "$style.font.display"` no da aviso de fuente; `applyStyle` y `batch` concurrentes no se pisan. | `src/server/api/styles.ts` (nuevo), `src/server/api/rpc.ts`, `tests/server/api/styles.test.ts` (nuevo) | T5, T6 |
| T8 | ux | Superficie para agentes D7–D9: tres herramientas en `mcp.ts` (tras `jav_import_kit`, import de `STYLE_TAGS`), permisos en `settings.ts` (+ prueba: Crítico/plan/«read» tienen list/get y no apply; diseño tiene los tres), guía `styles` + línea de `workflow` + cambio de la regla de variables en `guidelines.ts`, skill pública y AGENTS.md con el texto exacto de D9. | `src/server/mcp.ts`, `src/core/agents/settings.ts`, `tests/core/agents/settings.test.ts`, `src/server/api/guidelines.ts`, `skills/jav-design/SKILL.md`, `AGENTS.md` | T1 (contrato de `STYLE_TAGS`); nombres de RPC de D6 |
| T9 | ux | Punta a punta: ampliar `scripts/smoke-mcp.ts` (en un documento de prueba: `jav_list_styles` ≥ 8 y con `tag: "dashboard"`; `jav_get_style("noir")`; `jav_apply_style("editorial")`; una pantalla de hero con recipes `heading`, `eyebrow`, `button`, `image`; `jav_screenshot` en Claro y en Oscuro guardadas en la carpeta de salida; `jav_apply_style("bento")` sin overwrite → error; con `overwrite: true` → la captura cambia; `jav_undo` vuelve a Editorial). Comprobar que la herramienta aparece en `listTools` y que `JAV_ALLOWED_TOOLS` con solo lectura no ofrece `jav_apply_style`. Marcar 2.4 en `TASKS.md` con el commit. | `scripts/smoke-mcp.ts`, `TASKS.md` | T7, T8 |
| T10 | security | Revisión con el checklist de jav-security sobre el diff completo (validación de `style`/`tag`/`query`/`overwrite`, `Object.hasOwn`, permisos de las tres capas, ausencia de URLs, `exclusive`, interpolación de `style.id` en errores). Solo informe; los arreglos vuelven a la tarea dueña del archivo. | — (sin archivos) | T7, T8 |

Fase A: T1 · Fase B en paralelo: T2, T3, T4, T5 · Fase C: T6 · Fase D en paralelo: T7, T8 · Fase E en paralelo: T9, T10.

Notas del reparto:
- `kits.ts` (core compartido) es solo de T5 en esta spec y el cambio es añadir `export` a dos funciones.
- `rpc.ts`, `mcp.ts` y `guidelines.ts` también los toca la spec 017 después: T7 y T8 dejan cambios acotados y aditivos (un import + una línea en `rpc.ts`; un bloque contiguo tras `jav_import_kit` en `mcp.ts`; un tema nuevo al final de `GUIDELINES` y dos líneas en `workflow`).
- T2–T4 superan algo las ~300 líneas por ser datos (≈ 90 líneas por estilo); no hay lógica.

## Criterios de aceptación
- [ ] `jav_list_styles` devuelve los 11 estilos en el orden de la tabla de copy, cada uno con `id`, `name`, `description`, `whenToUse`, `tags`, `defaultMode`, `fonts` y `swatch`; `tag: "dashboard"` devuelve al menos `dashboard`; `query: "editorial"` (sin acentos ni mayúsculas) encuentra Editorial; `applied` es `null` en un documento nuevo (`tests/server/api/styles.test.ts`).
- [ ] `jav_get_style("editorial")` incluye `composition`, `avoid`, `imagery.prompts`, `recipes` (6), `shadows` y `variables` idénticas a las que escribe `jav_apply_style`; no cambia el documento (la revisión no sube).
- [ ] `jav_apply_style` hace un solo commit y un `jav_undo` lo revierte entero; el feed dice `Estilo «Editorial»`.
- [ ] Sin `overwrite` no pisa ninguna variable existente (prueba con `style.ink` editado y con todas las `jav.*` intactas); con otro estilo aplicado falla con el copy exacto y el documento no cambia; con `overwrite: true` reescribe solo `style.*` y avisa de las sobrantes sin borrarlas.
- [ ] Aplicar dos veces el mismo estilo no crea un segundo paso de deshacer (`unchanged: true`).
- [ ] Las variables de color llevan `axis: "modo"` con `value` (Claro) y `values.oscuro`; un frame con `theme: { modo: "oscuro" }` pinta los valores de Oscuro (captura del smoke).
- [ ] `fontFamily: "$style.font.display"` no genera aviso de fuente en `batch` y `jav_export_react` incluye la familia en `fonts.googleHref`.
- [ ] Prueba de catálogo: esquema, familias y pesos reales del catálogo de Google, categoría monospace en `mono`, contrastes en Claro y Oscuro con los umbrales de «Diseño visual», referencias `$style.*` resueltas, sin URLs, todas las etiquetas usadas.
- [ ] `core/library/styles/**` no importa `googleFonts.ts` ni `googleFonts.gen.ts` (búsqueda en la prueba de índice o en la de arquitectura existente sin cambiarla).
- [ ] Crítico, turnos de plan y nivel «read» reciben `jav_list_styles` y `jav_get_style` pero no `jav_apply_style` (`tests/core/agents/settings.test.ts`).
- [ ] `jav_get_guidelines("styles")` devuelve el texto de D9; `workflow` y la skill pública mencionan el flujo `jav_list_styles → jav_get_style → jav_apply_style`; AGENTS.md documenta la convención.
- [ ] Cambios en `rpc.ts` limitados a un import y una línea; en `mcp.ts`, a un import y el bloque de tres herramientas (revisable en el diff).
- [ ] `npx tsx scripts/smoke-mcp.ts` pasa con las comprobaciones de T9 y deja dos capturas (Claro y Oscuro) del hero con Editorial y una con Bento.
- [ ] `npm run typecheck && npm test` limpios (incluida `tests/architecture.test.ts` sin relajarla).

## Decisiones tomadas
1. **Tres herramientas, no dos**: `jav_get_style` es de solo lectura y `jav_apply_style` escribe. Así el Crítico y los turnos de plan pueden consultar estilos sin poder cambiar el documento, con el reparto de permisos que ya existe (`READ_TOOLS`/`DESIGN_TOOLS`). Un `apply: true` dentro de `jav_get_style` habría obligado a sacar la herramienta de `READ_TOOLS`.
2. **Nombres** `jav_list_styles`, `jav_get_style`, `jav_apply_style`: siguen `jav_list_kits`/`jav_import_kit` y `jav_list_fonts`. RPC `listStyles`, `getStyle`, `applyStyle`.
3. **Prefijo único `style.`** con los mismos nombres en todos los estilos: cambiar de estilo con `overwrite` repinta todas las pantallas sin tocar nodos, y no choca con `jav.*`, `arc.*` ni shadcn.
4. **`style.id`** como variable de texto marca el estilo aplicado: se ve en el panel Variables, sobrevive al guardado y sirve para `applied` y para el conflicto, sin tocar el modelo del documento.
5. **Un estilo a la vez**: aplicar otro sin `overwrite` es un error, no una mezcla silenciosa.
6. **Nunca se borran variables** al cambiar de estilo (solo aviso): borrar podría dejar nodos con color de falta.
7. **Eje `modo` reutilizado** (`MODE_THEMES`, Claro/Oscuro) con la misma lógica de encaje que los kits (`mergeKitThemes`, `fitVariable` exportadas sin cambiar). Los documentos nuevos ya lo traen.
8. **Sombras y recipes fuera de las variables**: el modelo no tiene variables de sombra ni de objeto; van en `jav_get_style` y referencian `$style.*`, validadas con `UpdatePropsSchema`.
9. **Imágenes sin URLs**: dirección, tratamiento, proporciones y 2–4 prompts por estilo, más una recipe `image` con degradado de variables como marcador; la persona genera o adjunta las imágenes.
10. **Máximo dos familias visibles** por estilo (display + body, a veces la misma) y una `mono` para código y datos; todas verificadas contra `googleFonts.gen.ts` en pruebas, no en runtime (el catálogo de fuentes no entra en `core/library/styles`).
11. **11 estilos**: editorial, técnico, bento, dashboard, corporativo, minimal suizo, brutalista, noir, lujo, lúdico y orgánico; cubren docs, datos, B2B, marketing atrevido, premium, consumo y cálido sin solaparse. Noir es el único con `defaultMode: "oscuro"`.
12. **Contraste como prueba**, con umbrales fijos (ink ≥ 7, muted ≥ 4.5, textos sobre acentos ≥ 4.5, acento sobre fondo ≥ 3). Se añadió `accent.2.ink` porque en Oscuro el texto claro no funciona sobre acentos secundarios claros. Las paletas de D10 se calcularon con estos umbrales; si alguna queda por debajo, se ajusta la luminosidad, no el umbral.
13. **Sin UI** en esta spec: el pedido prioriza servidor + core y el panel Variables ya muestra las `style.*`. Una pestaña «Estilos» en Librerías queda para una spec posterior.
14. **No se toca `prompts.ts`** del chat: el flujo llega por la guía `workflow` (que el chat ya manda leer) y se evita chocar con la spec 017.
15. **RPC en módulo propio** (`server/api/styles.ts`) con dependencias explícitas (`store`, `docId`, `exclusive`), siguiendo el patrón de factorías; `rpc.ts` solo lo compone.

## Preguntas abiertas
Ninguna bloqueante. Para más adelante: pestaña «Estilos» en el panel Librerías con vista previa y botón «Aplicar»; estilos propios guardados desde un documento.
