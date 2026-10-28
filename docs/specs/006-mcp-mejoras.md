# 006 · Mejoras del MCP: iconos validados, repetir sin copiar, respuesta legible, borde por lado, tokens de tipografía y captura con contexto

Origen: un agente construyó una sección de testimonios en una landing usando solo `jav_*` y encontró seis fricciones. Esta spec las resuelve todas. Número 006 porque 004 (app de escritorio) y 005 (ajustes de agentes) ya existen.

## Objetivo
Que un agente construya y verifique secciones repetitivas con menos llamadas, sin romper el canvas ni el código exportado, y entendiendo qué creó cada lote:
1. Avisar de iconos que no existen en Lucide (con sugerencia) y que los exportadores nunca generen un icono inexistente.
2. Repetir un nodo N veces cambiando textos o props de sus descendientes en una sola op.
3. Respuesta de `jav_batch_design` legible: resumen por op, árbol de lo creado y todos los alias.
4. Borde solo en algunos lados (`stroke.sides`), igual en canvas, HTML y React.
5. Tokens de tipografía y un componente «Encabezado de sección» en los kits Jav y shadcn.
6. `jav_screenshot` con margen de contexto alrededor del nodo.

Fuera de alcance:
- Controles de UI nuevos en el editor (el Inspector no gana un selector de lados; conserva `sides` porque ya hace `{ ...node.stroke }`).
- Tokens para `lineHeight` y `letterSpacing` (siguen siendo números literales en el schema).
- Migrar documentos existentes: las variables nuevas llegan al crear un documento o importar el kit; un agente puede crearlas con `jav_set_variables`.
- Cambiar el texto del feed de actividad (`summarizeOps` en `rpc.ts` solo aprende a contar `repeat`).
- Cambiar el fallback de `NodeView.tsx` (ya resuelto: `CircleQuestionMark` y búsqueda en el namespace completo).

Comprobado al escribir la spec:
- Los `as` dentro de `node` anidado **sí** llegan a `bindings` hoy (`materialize` los registra). Lo que falta es ver los nodos creados **sin** alias, que reciben ids aleatorios: por eso el árbol `created`.
- `lucide-react/dynamicIconImports` (1.62.0) lista 2176 nombres kebab, alias incluidos (`circle-help`, `alert-circle`), y cada uno apunta al archivo del icono canónico (`circle-help` → `./icons/circle-question-mark.mjs`). `iconKey(nombre)` de los 2176 coincide siempre con un export de `lucide-react`. `chrome` no está.
- Tailwind 4.3.3 (compilado con `tailwindcss.compile`): `inset-shadow-[0_-1px_0_0_var(--color-border)]` genera `--tw-inset-shadow: inset 0 -1px 0 0 …` y se combina con `shadow-[…]` e `inset-ring`; con varias sombras separadas por coma pone `inset` en cada una. `--text-jav-h2` en `@theme` genera `text-jav-h2` (font-size) y `--font-weight-jav-semibold` genera `font-jav-semibold`.
- Bug latente que esta spec arregla: una variable numérica con «size» en el nombre usada en `fontSize` se exporta como `--spacing-…` en el tema, pero el TSX pide `var(--text-…)`, que no existe.

## Experiencia
El «usuario» aquí es el agente que usa el MCP; la persona lo ve en el canvas y en el feed. Copy exacto (español, como el resto de mensajes de error).

### 1 · Iconos
- `insert`, `replace`, `update`, `duplicate` y `repeat` con `icon` inexistente (también dentro de `overrides`) **no fallan**: el lote se aplica y `warnings` trae una línea por icono distinto:
  - Con parecidos: `op[3] · icono "chrome" no existe en Lucide 1.62.0; se verá como circle-question-mark. Parecidos: "crown", "chevron-up", "church".`
  - Sin parecidos: `op[3] · icono "github" no existe en Lucide 1.62.0; se verá como circle-question-mark. Lucide ya no incluye logotipos de marcas: usa una imagen o un texto.`
- Se aceptan kebab-case (`arrow-right`), PascalCase (`ArrowRight`) y alias de Lucide (`circle-help`). No se reescribe el valor guardado.
- Export React: un icono desconocido o vacío sale como `CircleQuestionMark` (import válido); un alias sale con su nombre canónico (`circle-help` → `CircleQuestionMark`). Export HTML: `data-lucide` con el nombre canónico en kebab o `circle-question-mark`.

### 2 · Repetir sin copiar
- `duplicate` acepta `overrides`: `{"op":"duplicate","id":"@t1","overrides":{"Cita":{"text":"…"},"Autor":{"text":"Ana Ruiz"}},"as":"t2"}`.
- Nueva op `repeat`: varias copias seguidas en una sola op:
  ```json
  {"op":"repeat","id":"@t1","items":[
    {"as":"t2","overrides":{"Cita":{"text":"Lo montamos en una tarde."},"Autor":{"text":"Ana Ruiz"}}},
    {"as":"t3","props":{"fill":"$jav.violet.soft"},"overrides":{"Cita":{"text":"Por fin el diseño y el código coinciden."}}}
  ]}
  ```
- Claves de `overrides`, en este orden: `@alias` del lote que apunte a un descendiente del original → id de un descendiente → `name` de un descendiente si es único dentro del original. La raíz no se cambia con `overrides` (para eso está `props`).
- Con `as: "t2"`, además de `@t2` (raíz de la copia) se crea `@t2.<clave>` para cada clave de sus `overrides` (p. ej. `@t2.Cita`), usable en ops posteriores del mismo lote.
- Colocación: sin `parent`, las copias van justo después del original, en el orden de `items`; con `parent`, en `index` (consecutivas) o al final.
- Errores (el lote entero se descarta, como siempre):
  - `op[2]: "Cita" no es un descendiente de "card-1"; usa el id, el nombre o un @alias de un hijo`
  - `op[2]: "Texto" aparece 3 veces dentro de "card-1"; usa el id del hijo`
  - `op[2]: overrides cambia descendientes; para la raíz usa props`
  - `op[2]: repeat necesita "items" con entre 1 y 20 copias`
  - `op[2]: items[1].overrides.Cita.fontSize: …` (mismo formato de validación zod que `update`)
  - `el lote crea más de 2000 nodos; divídelo en varios` (límite nuevo para todo el lote)
- Recomendación en guías: patrón del sistema que se repite en varias pantallas → componente + instancias; repetición local de una sección → `repeat`.

### 3 · Respuesta de `jav_batch_design`
Nuevo orden de campos (los tres de siempre conservan forma y significado):
```json
{
 "summary": [
  "insertó frame «Testimonios» (k3j2h1) con 25 nodos en frame «Landing» (lp-root)",
  "repitió frame «Tarjeta testimonio» (a8f2c0) 2 veces (16 nodos)",
  "cambió text, color de texto «Título» (x9a1b2)"
 ],
 "created": "k3j2h1 · frame «Testimonios» @sec\n  h7d0aa · instancia «Encabezado de sección» @head\n  a8f2c0 · frame «Tarjeta testimonio» @t1\n    q1w2e3 · texto «Lo montamos en una tarde.»\n…",
 "bindings": { "sec": "k3j2h1", "head": "h7d0aa", "t1": "a8f2c0", "t2": "…", "t2.Cita": "…" },
 "changed": ["k3j2h1", "…"],
 "warnings": []
}
```
Frases por op (`{n}` = etiqueta de nodo; `{p}` = padre o `el canvas`):
| op | Frase |
|---|---|
| insert | `insertó {n} con {k} nodos en {p}` · si k = 1: `insertó {n} en {p}` |
| update | `cambió {claves} de {n}` · sobre `instancia/hijo`: `cambió {claves} de {hijo} en la instancia {n}` |
| replace | `reemplazó {anterior} por {n} ({k} nodos)` |
| delete | `borró {n}` · con hijos: `borró {n} y sus {k} descendientes` |
| move | `movió {n} a {p}` |
| duplicate | `duplicó {n} → {copia}` · con overrides: `duplicó {n} → {copia} cambiando {claves}` |
| repeat | `repitió {n} {k} veces ({m} nodos)` |

Etiqueta: `{tipo} «{name | texto}» ({id})`, o `{tipo} ({id})` si no hay ni nombre ni texto. Tipos: frame, rectángulo, elipse, texto, imagen, icono, instancia. Nombre/texto recortado a 40 caracteres con `…`, saltos de línea como espacio.
`created`: una línea por nodo creado (raíces de insert/replace/duplicate/repeat y sus descendientes), sangría de 2 espacios por nivel, `id · tipo «etiqueta»` y ` @alias` si tiene. Máximo 150 líneas; después: `… y {k} nodos más; léelos con jav_get_nodes`.

### 4 · Borde por lado
- `stroke: {"color":"$jav.line","width":1,"sides":["bottom"]}`. `sides` opcional: sin él, los cuatro lados (como hoy). Valores `top|right|bottom|left`, de 1 a 4, sin repetir.
- Errores: `stroke.sides: usa top, right, bottom o left sin repetir` · `stroke.sides: no puede estar vacío; para quitar el borde usa stroke: null`.
- Igual que el borde completo, es interior y **no ocupa espacio** (no cambia el layout): en canvas/HTML, sombras interiores por lado; en React, `inset-shadow-[…]`.

### 5 · Tokens de tipografía y Encabezado de sección
- Kit Jav (`starter.ts`, plantillas `blank`/`starter` y `jav_import_kit("jav")`):

  | Variable | Valor | Uso (`description`) |
  |---|---|---|
  | `jav.text.size.display` | 56 | Título de hero |
  | `jav.text.size.h1` | 40 | Título de página |
  | `jav.text.size.h2` | 32 | Título de sección |
  | `jav.text.size.h3` | 24 | Subsección |
  | `jav.text.size.h4` | 20 | Título de tarjeta |
  | `jav.text.size.lg` | 16 | Cuerpo destacado y descripciones |
  | `jav.text.size.body` | 14 | Cuerpo |
  | `jav.text.size.sm` | 13 | Texto secundario |
  | `jav.text.size.eyebrow` | 12 | Antetítulos y etiquetas |
  | `jav.text.weight.regular` · `medium` · `semibold` · `bold` · `extrabold` | 400 · 500 · 600 · 700 · 800 | Pesos |

- Kit shadcn (`kits/shadcn.ts`), escala de Tailwind para que el export coincida con lo que un proyecto shadcn ya tiene:

  | Variable | Valor |
  |---|---|
  | `text.size.h1` · `h2` · `h3` · `h4` | 36 · 30 · 24 · 20 |
  | `text.size.lg` · `base` · `sm` · `xs` | 18 · 16 · 14 · 12 |
  | `text.weight.normal` · `medium` · `semibold` · `bold` · `extrabold` | 400 · 500 · 600 · 700 · 800 |

- En ambos kits, los `fontSize`/`fontWeight` literales que coinciden **exactamente** con un token pasan a usarlo (sin cambio visual). Los que no coinciden (22, 30, 17, 15, 650 del starter) se quedan como están.
- Componente nuevo en cada kit (dentro del frame del kit, después de los existentes), `layout: "vertical"`, `gap: 12`, `width: "fill"`, `align: "start"`:
  - Jav: `jav-section-heading`, nombre `Jav/Encabezado de sección`; hijos `jav-sechead-eyebrow` («Antetítulo», eyebrow, semibold, `$jav.violet`, letterSpacing 0.6), `jav-sechead-title` («Título de la sección», h2, bold, `$jav.ink`, letterSpacing -0.8, lineHeight 1.15, width fill), `jav-sechead-description` («Una o dos frases que explican por qué importa esta sección.», lg, `$jav.muted`, lineHeight 1.5, width fill).
  - shadcn: `sh-section-heading`, nombre `shadcn/SectionHeading`; hijos `sh-section-heading-eyebrow` («Antetítulo», sm, medium, `$muted-foreground`), `sh-section-heading-title` («Título de la sección», h2, semibold, `$foreground`, letterSpacing -0.75, lineHeight 1.2, width fill), `sh-section-heading-description` («Una o dos frases que explican por qué importa esta sección.», base, `$muted-foreground`, lineHeight 1.5, width fill).
  - Export React: `<JavEncabezadoDeSeccion eyebrow="…" title="…" description="…" />` y `<ShadcnSectionHeading … />` cuando la instancia solo cambia textos.
- Export React de tokens tipográficos: `jav.text.size.h2` → `--text-jav-h2: 32px` en `@theme` y clase `text-jav-h2`; `jav.text.weight.semibold` → `--font-weight-jav-semibold: 600` (sin `px`) y `font-jav-semibold`. shadcn: `--text-h2`, `text-h2`, `--font-weight-semibold`, `font-semibold`.

### 6 · Captura con contexto
- `jav_screenshot({ id, scale?, context? })`. `context`: px de canvas alrededor del nodo, 0–800, por defecto 0. Con 0 (o sin el parámetro) la captura es idéntica a la de antes, salvo nodos con un lado de más de 4000 px: ahora se reducen de escala y el texto lo indica.
- Con `context > 0` la imagen incluye lo que rodea al nodo tal como se ve en el canvas (secciones vecinas dentro de la misma página, otros frames de primer nivel cercanos, recortes por `clip` de los ancestros). Fuera de cualquier frame se ve el fondo del canvas (`--color-canvas`, #101014). Sin marcas sobre el nodo: su posición va en el texto.
- Texto de la respuesta:
  - context 0: `{id}: {w}×{h}px` (sin cambios).
  - context > 0: `{id}: {W}×{H}px con {c} px de contexto; el nodo ocupa x {x}, y {y}, {w}×{h} px dentro de la imagen` (todo en píxeles de la imagen).
  - Si el lado mayor pasa de 4000 px se reduce la escala y se añade: ` (escala reducida a {s} para no pasar de 4000 px)`.
- Error nuevo (editor): `el nodo "{id}" está oculto o no tiene tamaño; muéstralo antes de capturarlo`.

## Estados
| Situación | Qué se ve |
|---|---|
| Lote sin problemas | `summary` con una línea por op, `created` (vacío `""` si no se creó nada), `warnings: []`. |
| Lote con icono inexistente | Se aplica; canvas con `CircleQuestionMark`; `warnings` con la línea del apartado 1 (una por nombre distinto). |
| Lote inválido (`repeat` mal formado, clave inexistente, > 2000 nodos) | Error `op[n]: …` y no se aplica nada (atomicidad sin cambios). |
| `created` muy largo | 150 líneas + `… y {k} nodos más; léelos con jav_get_nodes`. |
| Captura con editor cerrado | Error actual: `el editor no está abierto; abre http://localhost:4573 …`. |
| Captura de nodo oculto | Error nuevo del apartado 6. |
| Contexto en el borde del canvas | El área sin nodos sale con el fondo del canvas; tamaño de imagen siempre `(w + 2c) × (h + 2c)` × escala. |
| Contexto enorme | Escala reducida y aviso en el texto. |
| Documento sin variables tipográficas | `$jav.text.size.h2` no resuelto: canvas usa el valor por defecto de `resolveNumber` (16) como hoy; los agentes deben crear la variable (guías). |
| Reduced motion | No aplica: no hay animaciones nuevas. |

## Diseño visual y movimiento
- Sin cambios en el chrome del editor (ni tokens de `styles.css`, ni primitivas, ni animaciones). La captura con contexto no añade overlays: se clonan los nodos sin la clase `.jav-flash` ni animaciones (`animation: none`), para que el resaltado de agente no salga en la imagen.
- Valores de diseño de los kits: los de las tablas del apartado 5 (contenido de documento, no del chrome).

## Técnico

### Decisiones
| Problema | Elegido | Descartado y por qué |
|---|---|---|
| Lista de iconos en core | `scripts/gen-lucide-icons.ts` lee `node_modules/lucide-react/dist/esm/dynamicIconImports.mjs` y genera `src/core/lucideIcons.gen.ts` (≈43 KB de datos puros: nombres canónicos kebab + mapa alias → canónico + `LUCIDE_VERSION`). Una prueba compara el archivo con el paquete instalado y falla si se actualiza lucide sin regenerar. | Importar `lucide-react` en core: carga React y 2000+ componentes en el servidor. Importar `dynamicIconImports` en tiempo de ejecución: en el bundle de Vite crearía 2176 chunks si algún módulo del editor lo arrastra, y depende de un archivo interno del paquete. |
| Repetir | `duplicate` + `overrides` y op nueva `repeat` (`items` 1–20). Las claves admiten id, `name` único o `@alias`. | Plantillas con `{{campo}}`: mini-lenguaje nuevo, los placeholders tendrían que validarse después de sustituir. Solo componentes: obliga a crear un componente para cualquier repetición local. |
| Respuesta legible | Campos nuevos `summary: string[]` y `created: string`; `bindings`/`changed`/`warnings` igual. Formato en `src/core/batchReport.ts` (puro y probado), datos recogidos por `applyOps`. | Cambiar `changed` a objetos: rompe a quien lo usa (smoke, agentes). |
| Borde por lado | Sombras interiores por lado (canvas/HTML) e `inset-shadow-[…]` (React): mismo resultado, sin ocupar espacio, como el borde completo actual (`inset-ring`). | `border-b`: más idiomático, pero cambia la caja 1 px respecto al canvas (el export dejaría de coincidir con `jav_screenshot`). Ver pregunta abierta 1. |
| Tokens tipográficos en export | Tipo de token nuevo por nombre (`text.size.` → `--text-*`, `text.weight.` → `--font-weight-*` sin px), antes de la regla `size → spacing`. | Resolver a literales (`text-[32px]`): pierde el token en el código. |
| Captura con contexto | Clonar solo los nodos de primer nivel que cortan el rectángulo `(x−c, y−c, w+2c, h+2c)` en un host fuera de pantalla con el fondo del canvas y desplazarlos; con `context = 0`, el camino actual (solo cambia el tope de 4000 px por lado). | Capturar el viewport real: depende de zoom/pan y de lo que tape la UI. Clonar todo el mundo: caro en documentos grandes. |

### Contratos entre tareas (fijos; las tareas paralelas programan contra ellos)
```ts
// src/core/icons.ts (T1)
export const FALLBACK_ICON = "circle-question-mark";
export function canonicalIcon(name: string | undefined): string | null; // kebab canónico, acepta kebab/Pascal/alias; null si no existe
export function iconComponent(name: string | undefined): string;        // PascalCase canónico o "CircleQuestionMark"
export function suggestIcons(name: string, max?: number): string[];     // Levenshtein sobre canónicos + alias, distancia ≤ max(2, ⌊len/3⌋)
export function iconWarning(name: string): string | null;               // texto del apartado 1 SIN el prefijo "op[n] · "; null si existe

// src/core/types.ts / schema.ts (T2)
export type StrokeSide = "top" | "right" | "bottom" | "left";
export interface Stroke { color: string; width: NumValue; sides?: StrokeSide[] }
// src/core/style.ts (T2)
export function strokeShadows(doc: JavDocument, stroke: Stroke): string[]; // sombras "inset …" en px, una por lado (o una para los 4)

// src/core/batchReport.ts (T3)
export interface NodeLabel { id: string; type: NodeType; name?: string; text?: string }
export interface OpEntry {
  index: number;
  op: "insert" | "update" | "replace" | "delete" | "move" | "duplicate" | "repeat";
  target?: NodeLabel;          // update/delete/move/duplicate/repeat: nodo origen; replace: el anterior
  parent?: NodeLabel | null;   // destino; null = canvas; undefined = no aplica
  created?: string[];          // ids raíz creados, en orden
  keys?: string[];             // update: props cambiadas; duplicate/repeat: claves de overrides
  child?: string;              // update sobre "instancia/hijo": la parte "hijo"
  removed?: number;            // delete: nodos borrados (incluido él)
}
export function labelOf(node: JavNode): NodeLabel;
export function describeBatch(doc: JavDocument, entries: OpEntry[], bindings: Record<string, string>): { summary: string[]; created: string };

// src/core/ops.ts (T6)
export interface BatchResult { doc; bindings; changed; warnings; entries: OpEntry[] }
export const MAX_REPEAT = 20;
export const MAX_CREATED_PER_BATCH = 2000;
// Op añade: duplicate.overrides?: unknown · { op: "repeat"; id; parent?; index?; items: unknown }

// Protocolo WS servidor → editor (T5 lo lee, T8 lo envía)
{ type: "screenshot"; reqId; id; scale; context?: number }
// respuesta: { data, width, height, context, nodeRect: { x, y, width, height }, scale }  (px de imagen)
```

### Archivos
- Nuevos: `src/core/icons.ts`, `src/core/lucideIcons.gen.ts`, `scripts/gen-lucide-icons.ts`, `src/core/batchReport.ts`, `src/editor/lib/screenshot.ts` y pruebas `src/core/{icons,style,batchReport,ops,export}.test.ts`.
- Cambian: `types.ts`, `schema.ts`, `style.ts`, `ops.ts`, `exportReact.ts`, `exportHtml.ts`, `starter.ts`, `kits/shadcn.ts`, `kits/index.ts`, `kits.test.ts`, `editor/lib/net.ts`, `server/rpc.ts`, `server/mcp.ts`, `server/guidelines.ts`, `skills/jav-design/SKILL.md`, `scripts/smoke-mcp.ts`.
- `icons.ts` y `lucideIcons.gen.ts` solo los importan `ops.ts`, `exportReact.ts` y `exportHtml.ts` (nunca `style.ts` ni el editor), para no meter 43 KB en el bundle.
- `NodeView.tsx` no cambia (su `iconKey` + namespace ya resuelve alias).
- `rpc.batch` pasa `result.entries` a `describeBatch` y devuelve `{ summary, created, bindings, changed, warnings }`. `summarizeOps` cuenta `repeat` como cualquier op.
- `rpc.screenshot`: `context` = número finito acotado a 0–800 (si no, 0); se pasa al editor. El MCP compone el texto de la respuesta.
- `mcp.ts`: enum de ops con `"repeat"`; `jav_screenshot` con `context: z.number().int().min(0).max(800).optional().describe("Px de canvas alrededor del nodo para ver sus vecinos (0–800)")`; descripciones nuevas (ver T8).

### Seguridad (jav-security)
Sin endpoints ni mensajes WS nuevos; `screenshot` gana un campo. Riesgos y controles que deben implementarse:
1. **Amplificación (DoS de memoria/disco)** — `repeat` × 40 ops × árbol grande puede crear cientos de miles de nodos que se guardan en `documents/*.jav` y se difunden por WS. Control: `MAX_REPEAT = 20` y `MAX_CREATED_PER_BATCH = 2000` contados en `materialize` y en la clonación (también aplica a `jav_import_kit`, que debe seguir pasando: prueba).
2. **Validación** — los parches de `overrides` en `duplicate`/`repeat` pasan por `parseUpdateProps` (mismos `isSafe*`, sin `type`/`id`/`children`); claves de 1 a 80 caracteres con `/^[\p{L}\p{N}_ .\/@-]+$/u` (los `name` pueden tener espacios y acentos). `items` debe ser arreglo; cada item `.strict()` (`as`, `props`, `overrides`).
3. **Remotos** — `assertNoRemoteUrls(args.ops)` ya recorre objetos anidados: comprobar en prueba (T8 o T10) que `items[].overrides.*.src` remoto se bloquea en sandbox.
4. **Export React** — los nombres de iconos salen de una lista cerrada (`iconComponent`), más estricto que hoy. `inset-shadow-[…]`: lados de un enum, ancho por `resolveNumber` y forzado a finito ≥ 0 (si no, 1), color por la misma vía que `Builder.color` (token `var(--color-…)` o `arb(resolveColor(...))`), clase final por `cleanClass`. Tokens tipográficos: nombres por `slug` (ya validados por `VARIABLE_NAME`), valores numéricos (`--font-weight-*` sin unidad).
5. **Export HTML** — `data-lucide` solo con nombres canónicos de la lista o `circle-question-mark` (sigue escapado). Lucide del CDN sigue con versión fija + SRI; la prueba de T1 comprueba que `LUCIDE_VERSION` coincide con la versión del CDN en `exportHtml.ts`.
6. **Prompt injection** — `summary`/`created`/warnings incluyen nombres y textos del documento que vuelven al agente: recortados a 40 caracteres, sin saltos de línea; son datos, no amplían permisos (las herramientas siguen limitadas por `toolsFor`).
7. **Captura** — `context` acotado en MCP (zod), `rpc.ts` y editor (tres veces); lado máximo 4000 px por imagen para no rozar `maxPayload` de 25 MB.

### Rendimiento
- `suggestIcons` solo se ejecuta con iconos inexistentes (2176 × Levenshtein de cadenas cortas: < 5 ms).
- `describeBatch` recorre solo los nodos creados (≤ 2000) y corta a 150 líneas.
- Captura con contexto: clona solo los nodos de primer nivel que intersecan; con `context = 0` nada cambia salvo el tope de 4000 px por lado (se reduce la escala y se indica en el texto).

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | core | Lista de iconos generada y API de iconos (contrato arriba). Script que parsea `dynamicIconImports.mjs` (`"nombre": () => import('./icons/archivo.mjs')`) y escribe el `.gen.ts` con cabecera `// Generado por scripts/gen-lucide-icons.ts desde lucide-react X. No editar a mano.` Pruebas: archivo == paquete instalado (nombres, alias, versión); `LUCIDE_VERSION` == versión del CDN de `exportHtml.ts` (leer el archivo como texto, no importarlo); `canonicalIcon("circle-help") === "circle-question-mark"`, `("ArrowRight") === "arrow-right"`, `("chrome") === null`; `iconComponent("chrome") === "CircleQuestionMark"`; `iconWarning("chrome")` con «Parecidos»; `iconWarning("github")` con el texto de marcas. | `scripts/gen-lucide-icons.ts`, `src/core/lucideIcons.gen.ts`, `src/core/icons.ts`, `src/core/icons.test.ts` | — |
| T2 | core | `stroke.sides` en tipos y zod (enum, 1–4, sin repetir, mensajes del apartado 4); `strokeShadows` en `style.ts` y `nodeStyle` usándola (top `inset 0 W 0 0 C`, bottom `inset 0 -W 0 0 C`, left `inset W 0 0 0 C`, right `inset -W 0 0 0 C`; sin `sides` igual que hoy). Pruebas: `nodeStyle` con `["bottom"]` y con dos lados + `shadow` (orden: sombra exterior primero), `sides: []` y repetidos rechazados, `repairDocument` descarta `sides` inválido. | `src/core/types.ts`, `src/core/schema.ts`, `src/core/style.ts`, `src/core/style.test.ts` | — |
| T3 | core | `batchReport.ts`: `labelOf`, `describeBatch` con las frases y el formato de `created` del apartado 3 (tipos en español, recorte a 40, 150 líneas, alias inversos desde `bindings`). Pruebas con entradas construidas a mano para las 7 ops y el corte de 150 líneas. | `src/core/batchReport.ts`, `src/core/batchReport.test.ts` | — |
| T4 | kits | Variables tipográficas de ambos kits (tablas del apartado 5, con `description` en Jav), literales exactos → tokens, componentes Encabezado de sección con ids prefijados, descripciones de `KITS` actualizadas («…, Encabezado de sección…»). Pruebas en `kits.test.ts`: existen las variables, los componentes y sus 3 hijos de texto, ningún `fontWeight`/`fontSize` del kit coincide con un valor de token sin usarlo, la prueba de ids únicos sigue pasando, importar cada kit crea < 2000 nodos. | `src/core/starter.ts`, `src/core/kits/shadcn.ts`, `src/core/kits/index.ts`, `src/core/kits.test.ts` | — |
| T5 | editor | Captura con contexto: mover `screenshot()` de `net.ts` a `lib/screenshot.ts` (con context 0 igual que antes salvo el tope de 4000 px), añadir el camino con contexto (posición del nodo en coordenadas de mundo = (rect del nodo − rect de `[data-jav-world]`) / escala real del mundo (`getBoundingClientRect().width / offsetWidth`, no `camera.zoom`, que puede ir un frame atrasada); clonar los hijos de primer nivel que intersecan; quitar `.jav-flash` y animaciones; fondo `getComputedStyle` de `--color-canvas`; tope 4000 px reduciendo escala), error de nodo oculto, devolver `nodeRect`/`context`/`scale`. `net.ts`: tipo del mensaje con `context?` y llamada al módulo nuevo. | `src/editor/lib/screenshot.ts`, `src/editor/lib/net.ts` | — |
| T6 | core | `ops.ts`: `duplicate.overrides`, op `repeat`, resolución de claves (id → `@alias` → `name` único) con los errores del apartado 2, bindings `as` y `as.clave`, límites `MAX_REPEAT`/`MAX_CREATED_PER_BATCH`, avisos de iconos en insert/replace/update/duplicate/repeat (también en `overrides` de instancias; uno por nombre y lote, prefijo `op[n] · `), `entries: OpEntry[]` en el resultado; mensaje de op desconocida que incluya `repeat`. Pruebas en `ops.test.ts`: tres tarjetas con `repeat` y textos distintos; clave por nombre ambiguo falla; clave inexistente falla; atomicidad con error en `items[2]`; `@t2.Cita` usable en un `update` posterior; 2001 nodos fallan; icono `chrome` avisa y el lote se aplica; `entries` correctas para cada op; `core.test.ts` sigue pasando sin tocarlo. | `src/core/ops.ts`, `src/core/ops.test.ts` | T1, T3 |
| T7 | core | `exportReact.ts`: iconos con `iconComponent` (import siempre válido); lados con `inset-shadow-[…]` (una clase con todas las sombras de lado, color token o literal, combinable con `shadow-[…]`; los 4 lados o sin `sides` siguen con `inset-ring`); tipos de token `fontSize`/`fontWeight` en `tokenKind`/`tokenSlug`/`themeCss` y clases `text-<slug>`/`font-<slug>` (arregla el bug `--spacing-…`). `exportHtml.ts`: `data-lucide` con `canonicalIcon(...) ?? FALLBACK_ICON`. Pruebas en `export.test.ts`: `chrome` → `import { CircleQuestionMark }`; alias → canónico; `sides:["bottom"]` → `inset-shadow-[0_-1px_0_0_var(--color-jav-line)]`; tema con `--text-jav-h2: 32px` y `--font-weight-jav-semibold: 600;`; TSX del Encabezado de sección con props `eyebrow`/`title`/`description`; HTML con `data-lucide="circle-question-mark"`; las pruebas de `security.test.ts` siguen pasando. | `src/core/exportReact.ts`, `src/core/exportHtml.ts`, `src/core/export.test.ts` | T1, T2, T4 |
| T8 | server | `rpc.ts`: respuesta de `batch` con `summary`/`created` vía `describeBatch(result.doc, result.entries, result.bindings)`, `screenshot` con `context` acotado. `mcp.ts`: `"repeat"` en el enum; `context` en `jav_screenshot` y texto de respuesta del apartado 6; descripción de `jav_batch_design` (sigue usando `OPS_REFERENCE`) y de `jav_screenshot` (texto del apartado 6: «Captura PNG de un nodo renderizado en el editor (requiere el editor abierto). context (px de canvas, 0–800) incluye lo que lo rodea para ver cómo encaja con sus vecinos; el texto indica dónde queda el nodo en la imagen. Úsalo para verificar cada sección que construyas.»). | `src/server/rpc.ts`, `src/server/mcp.ts` | T5, T6, T3 |
| T9 | server | Documentación para agentes: `OPS_REFERENCE` (líneas de `duplicate` con overrides, `repeat`, claves y `@as.clave`, `stroke.sides`, icono con aviso, campos de la respuesta, tipografía con tokens); guías `workflow` (paso 5: `jav_screenshot` con `context: 120` para ver cómo encaja una sección), `components` (componente vs `repeat`), `jav-style` (tokens `$jav.text.*` en vez de literales), `kits` (tokens `$text.*` y `sh-section-heading`), `landing` (Encabezado de sección + divisores con `sides`). `SKILL.md`: reglas de oro y ejemplo mínimo con `repeat` y `$jav.text.size.*`. | `src/server/guidelines.ts`, `skills/jav-design/SKILL.md` | T4, T6, T7 |
| T10 | server | Verificación de punta a punta: ampliar `smoke-mcp.ts` (sección con Encabezado de sección + `repeat` de 3 tarjetas + divisor `sides:["bottom"]` + icono `chrome` → comprobar warning, `summary`, `created`, `bindings` con `t2.Cita`; `jav_screenshot` con `context: 120` guardado en la carpeta de salida; `jav_export_react` del frame). Compilar el TSX exportado de verdad (proyecto Vite + Tailwind v4 temporal en el scratchpad, no en el repo) y comparar a ojo con la captura; adjuntar las dos imágenes en el informe. | `scripts/smoke-mcp.ts` | T8, T9 |
| T11 | security | Revisión con el checklist de jav-security sobre el diff completo (límites, `parseUpdateProps` en overrides, remotos en `items`, clases e identificadores exportados, `context`). Solo informe; los arreglos vuelven a la tarea dueña del archivo. | — (sin archivos) | T8, T9 |

Fase A en paralelo: T1, T2, T3, T4, T5 · Fase B en paralelo: T6, T7 · Fase C en paralelo: T8, T9 · Fase D en paralelo: T10, T11.

Notas de reparto:
- `schema.ts`/`types.ts` solo los toca T2 (los cambios de 1 y 2 no tocan el schema: los parches se validan con `parseUpdateProps` desde `ops.ts`).
- `core.test.ts` y `security.test.ts` no tienen dueño en esta spec: nadie los edita; deben seguir pasando.
- T7 depende de T4 solo por la prueba del Encabezado de sección y los tokens reales; si T4 se retrasa, T7 puede probar con variables construidas en la prueba y añadir esa aserción al final.

## Criterios de aceptación
- [ ] `npm run typecheck` limpio y `npm test` pasa (45 pruebas actuales + nuevas en `icons`, `style`, `batchReport`, `ops`, `export` y `kits`).
- [ ] `npx tsx scripts/gen-lucide-icons.ts` regenera `lucideIcons.gen.ts` sin diferencias (`git diff --exit-code`).
- [ ] Un lote con `icon: "chrome"` se aplica, el canvas muestra `CircleQuestionMark` y `warnings` trae «Parecidos: …»; el export React importa `CircleQuestionMark` y el HTML usa `data-lucide="circle-question-mark"`.
- [ ] Tres tarjetas de testimonio con un `insert` + un `repeat` de 2 items, textos distintos, sin reescribir el árbol; `@t2.Cita` funciona en un `update` del mismo lote.
- [ ] La respuesta de `jav_batch_design` trae `summary` legible, `created` con ids, tipos, nombres y alias de **todos** los nodos creados, y `changed`/`bindings`/`warnings` con la forma de antes.
- [ ] `stroke.sides: ["bottom"]` se ve igual en el canvas (`jav_screenshot`), en el HTML exportado y en el React exportado **compilado de verdad** con Vite + Tailwind v4 (capturas lado a lado en el informe de T10).
- [ ] Documentos nuevos (`blank`, `starter`, `shadcn`) traen las variables tipográficas y el Encabezado de sección; el export React genera `text-jav-h2`/`font-jav-semibold` y `--text-jav-h2: 32px` en el tema.
- [ ] `jav_screenshot` sin `context` devuelve lo mismo que antes (mismo tamaño) salvo nodos de más de 4000 px de lado, que se reducen y lo indican en el texto; con `context: 120` muestra las secciones vecinas y el texto indica la posición del nodo.
- [ ] `npx tsx scripts/ui-shots.ts` sin errores en `report.json` (el chrome no debe cambiar).
- [ ] `npx tsx scripts/smoke-mcp.ts <carpeta>` termina sin errores con el editor abierto y deja `login.png`, `dashboard.png` y la captura con contexto.
- [ ] Informe de T11 con `VEREDICTO: APROBADO`.

## Preguntas abiertas
Ninguna bloquea; la spec ya fija una opción para cada una.
1. Borde por lado en React: elegí `inset-shadow-[…]` (coincide al píxel con el canvas y no ocupa espacio). Si prefieres `border-b`/`border-t` (más idiomático y como lo escribiría una persona), el canvas también tendría que usar `border` real para lados, y el layout cambia 1 px respecto a hoy. ¿Lo mantenemos así?
2. Número de spec: pediste `004-mcp-mejoras.md`, pero 004 y 005 ya existen; la guardé como `006-mcp-mejoras.md`.
3. ¿Añadimos más adelante un control «Lados» al borde en el Inspector y tokens para `lineHeight`/`letterSpacing`? Quedan fuera de esta spec.
4. ¿El feed de actividad debería mostrar la primera línea de `summary` en vez de «insert ×3»? Hoy es jerga visible para la persona; lo dejo fuera para no tocar `main.ts`/`store.ts`.
