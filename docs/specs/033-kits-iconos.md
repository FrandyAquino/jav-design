# 033 · Kits propios (Folio, Pulso, Brote) y familias de iconos (Material Symbols, Phosphor)

TASKS.md · Sprint 5 · 5.4 «Kits más grandes» · `core` (lo que queda): «Nuevos kits propios (2–3) con identidades distintas» y «Más familias de iconos (Material Symbols, Phosphor)».
Modo de construcción: **rápido** (typecheck + pruebas espejo, 1 ronda, `ui-shots` solo de los estados nuevos al final). 6 tareas, archivos disjuntos por fase.

## Objetivo
Hoy el diseñador solo tiene una familia de iconos (Lucide) y los kits propios se reducen a «Jav Kit». Esta spec añade **tres kits propios con identidad distinta** (editorial, técnico, amable), todos con Claro/Oscuro y construidos con **conjuntos de variantes y propiedades de la spec 031** para lucir la función nueva, y **dos familias de iconos más** (Material Symbols Outlined y Phosphor Regular) utilizables desde el canvas, el selector de iconos, el inspector, la exportación HTML/React y el MCP.
De paso se corrige un problema medido: **Lucide entero (1903 módulos de icono, ~727 KB) va hoy en el chunk de entrada del editor**. Las tres familias pasan a datos de trazado compactos, en chunks diferidos, con un tope en KB que una prueba y un script hacen cumplir.

Fuera de alcance: otros estilos o pesos de las familias (Rounded/Sharp, relleno de Material; Bold/Fill/Duotone de Phosphor), búsqueda por etiquetas o sinónimos, iconos de marca, editar el grosor del trazo, convertir iconos entre familias por equivalencia semántica, iconos propios subidos por la persona, una herramienta MCP para importar iconos. Lucide en la exportación (`lucide-react` y `<i data-lucide>`) **no cambia**.

## Decisiones tomadas

### D1 · Base de trabajo y archivos compartidos con la 032
El árbol de `~/jav-design` está en `sprint5/librerias` con la 032 sin fusionar, que toca `types.ts`, `schema.ts`, `ops.ts`, `settings.ts`, `rpc.ts`, `mcp.ts`, `guidelines.ts`, `LibrariesPanel.tsx`, `state/actions.ts`, `AGENTS.md` y `skills/jav-design/SKILL.md`. Esta spec se construye en un worktree desde `master` (o desde `master` con la 032 ya fusionada, si lo está cuando empiece). Todas las ediciones en esos archivos son **aditivas** (bloques nuevos, sin reordenar ni reformatear) para que el rebase sea mecánico.
- **Por qué:** dos ramas grandes sobre los mismos archivos. Lo que no se mueve no choca.

### D2 · Familia del nodo `icon`: campo nuevo aditivo `iconSet` (no un prefijo en el nombre)
`iconSet?: "lucide" | "material" | "phosphor"` en `NodeProps`. Ausente = `"lucide"`: todos los documentos actuales valen igual, sin migración. El editor nunca escribe `"lucide"`: elegir Lucide envía `iconSet: null` (quita la clave). Se valida en `schema.ts` con `z.enum`. Al estar en `propsShape`, `iconSet` también vale en `overrides` de instancias: una instancia puede cambiar familia y nombre de un icono (`{"inst/glyph": {"icon": "house", "iconSet": "phosphor"}}`).
- **Por qué:** un prefijo (`"ph:house"`) obligaría a parsear el nombre en el render, la validación, la exportación y el editor, y rompería `isSafeIdent` (los dos puntos). Un enum se valida solo, se sobrescribe en instancias como cualquier prop y deja `icon` como hoy.
- Nombres canónicos: Lucide en kebab (`arrow-right`); **Material en snake_case**, el nombre oficial de Google (`arrow_forward`); **Phosphor en kebab** (`arrow-right`). Se aceptan también PascalCase y separadores mezclados (`ArrowForward`, `arrow-forward` → `arrow_forward`; en Phosphor `ArrowRightIcon` → `arrow-right`). `isSafeIdent` (`/^[A-Za-z0-9 _-]{1,64}$/`) ya cubre los tres: **`safe.ts` no cambia**.
- Icono de reserva por familia (siempre existe; el generador lo comprueba): Lucide `circle-question-mark` (el actual), Material `help`, Phosphor `question`.

### D3 · Un estilo por familia, con versión y licencia verificadas
| Familia | Paquete (devDependency, exacta) | Estilo | Licencia (verificada con `npm view`, 2026-11-03) | Iconos |
|---|---|---|---|---|
| Lucide | `lucide-react@1.62.0` (ya instalada; el lock manda) | trazo 2, 24×24 | **ISC** | 1 908 canónicos + alias de `lucideIcons.gen.ts` |
| Material Symbols | `@material-symbols/svg-400@0.48.0` (2026-10-09, 13,1 MB, 23 577 archivos) | Outlined, peso 400, sin relleno (FILL 0, GRAD 0, opsz 24), `viewBox="0 -960 960 960"`, relleno | **Apache-2.0** (repo marella/material-symbols; diseños © Google LLC) | ≈ 3 930 (23 577 ≈ 3 estilos × 2 rellenos) |
| Phosphor | `@phosphor-icons/core@2.1.1` (2024-03-29, 6,5 MB, 9 081 archivos) para los trazados; `@phosphor-icons/react@2.1.10` (2025-05-22, MIT, `sideEffects: false`) solo para compilar la exportación | Regular, `viewBox="0 0 256 256"`, relleno | **MIT** (ambos) | ≈ 1 512 (9 081 ≈ 6 pesos) |
- Se fija `0.48.0` y no la última `0.48.2` (2026-10-27): esa tiene menos de dos semanas.
- **Por qué un estilo:** cada estilo o peso extra duplica los datos; un diseño coherente usa uno. Outlined/Regular son los que se parecen a Lucide.
- Cumplimiento: el generador copia los textos de licencia a `src/core/render/iconsets/LICENSE-lucide.txt`, `LICENSE-material-symbols.txt` y `LICENSE-phosphor.txt`, y cada archivo generado lleva en la cabecera paquete, versión, autor y licencia. La exportación con Material o Phosphor en línea añade una línea de atribución (D9).

### D4 · Datos de trazado propios, compactos y en fragmentos diferidos (las tres familias)
Un generador común, `scripts/gen-icon-sets.ts` (solo en desarrollo; lee `node_modules`, **sin red**), escribe en `src/core/render/iconsets/`:
- `index.gen.ts`: por familia, `version`, el primer nombre de cada fragmento (`SHARD_FIRST: readonly string[]`, ordenado con `<` de JS) y un cargador por fragmento: `() => import("./material.07.gen.ts")`. Es lo único que importan los demás módulos, y lo importan con `import()` dinámico.
- `<familia>.names.gen.ts` (solo Material y Phosphor; Lucide sigue en `lucideIcons.gen.ts`): `export const NAMES = "a\nb\n…"`, un único literal ordenado.
- `<familia>.NN.gen.ts`: fragmentos contiguos en orden alfabético, ≤ 48 KB cada uno: `export const DATA = "nombre\td1\td2\nnombre2\td…"`. Una línea por icono, campos separados por tabulador, un `d` por subtrayecto. Un solo literal: barato para `tsc` y para el parser.
- Lucide: el generador importa `lucide-react/dist/esm/icons/<archivo>.mjs` por cada nombre de `LUCIDE_ICONS`, lee `__iconData.node` y pasa `path`/`circle`/`ellipse`/`rect` (con `rx`/`ry`)/`line`/`polyline`/`polygon` a `d` (`lucideNodeToPaths`). Material: el único `<path d>` de `outlined/<nombre>.svg` (descarta `*-fill.svg`). Phosphor: los `<path d>` de `assets/regular/<nombre>.svg` (ignora el `<rect … fill="none"/>` de caja). **Cualquier otro elemento o atributo de pintura hace fallar el generador** con la lista de iconos: nada se descarta en silencio.
- Compactación: números a ≤ 2 decimales sin ceros sobrantes (`0.50` → `.5`), separadores mínimos, sin tocar las banderas de arco. Cada `d` debe casar `ICON_PATH_PATTERN` (`/^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\- ]{1,20000}$/`) y no puede contener tabulador ni salto de línea.
- **Por qué:** pintar desde datos (un `<svg>` con `<path>`) es igual para las tres familias, no necesita `lucide-react` ni `@phosphor-icons/react` en el editor y permite partir los datos en trozos que solo se piden cuando se usan. Fragmentos alfabéticos porque el selector pagina en orden alfabético: la primera página pide uno o dos.

### D5 · Peso del bundle: medido hoy y tope que se hace cumplir
**Medido en `master` el 2026-11-03** (`vite build` con sourcemaps en un directorio temporal, bytes atribuidos por fuente):
| Qué | Raw | gzip |
|---|---|---|
| JS inicial (entrada `index-*.js` + 12 chunks importados estáticamente, los `modulepreload` de `index.html`) | 2 975 579 B (2 906 KB) | 814 521 B (795 KB, nivel por defecto) |
| Solo el chunk de entrada | 2 692 261 B (2 629 KB) | 718 970 B (702 KB) |
| **Lucide dentro de la entrada** (1 903 módulos de icono + barril + `dynamicIconImports`) | **≈ 744 835 B (727 KB)** | ≈ 166 600 B (163 KB, nivel 9) |
| `lucideIcons.gen` (nombres, chunk aparte pero importado estáticamente vía `ops.ts`) | 32 660 B | ≈ 10 KB |

Causa: `features/libraries/IconGrid.tsx` hace `import * as Lucide from "lucide-react"` (importado estáticamente por `LibrariesPanel`) y retiene los 1 903 iconos; además, `lib/canvasIcons.ts` usa `lucide-react/dynamicIconImports`, cuyos `import()` se vuelven ineficaces (`Promise.resolve()`) porque esos módulos ya están en el grafo estático. El «un chunk por icono» que dice el comentario de `canvasIcons.ts` no ocurre en el build.
**Cómo no multiplicarlo:** canvas y selector pintan las tres familias desde los fragmentos de D4; el chrome del editor sigue con imports nombrados de `lucide-react` (122 iconos distintos hoy, ≈ 38 KB); los catálogos de nombres de Material y Phosphor y todos los fragmentos solo se cargan con `import()`; `@phosphor-icons/*` y `@material-symbols/*` **nunca** entran en el build del editor.
**Topes** (los comprueba `scripts/check-bundle.ts`, que hace un `vite build` real; los de datos generados también una prueba de `npm test`):
| Medida | Tope |
|---|---|
| JS inicial (entrada + grafo estático) | **≤ 2 300 KB raw y ≤ 660 KB gzip** (hoy 2 906 / 795; se espera ≈ 2 230 / 640) |
| Módulos `lucide-react/dist/esm/icons/*` en el grafo inicial | ≤ 160 |
| Módulos de `src/core/render/iconsets/` en el grafo inicial | solo `index.gen.ts` |
| Módulos `@phosphor-icons/*` o `@material-symbols/*` en cualquier chunk del editor | 0 |
| Cada fragmento `*.NN.gen` | ≤ 48 KB raw |
| Cada catálogo `*.names.gen` | ≤ 96 KB raw |
| Total diferido por familia | Lucide ≤ 700 KB · Material ≤ 2 200 KB · Phosphor ≤ 1 200 KB raw |
- **Por qué dos comprobaciones:** un build cuesta ~40 s (no cabe en `npm test`), pero el tamaño de los datos generados y la regla «nadie importa un fragmento estáticamente» sí se comprueban en milisegundos.

### D6 · API de iconos en `core/render/iconSets.ts` (pura, carga diferida, caché)
Información de cada familia, catálogos de nombres (Lucide estático; Material y Phosphor por `import()`), glifos por fragmento con caché en memoria y un resolutor síncrono para los exportadores tras precargar (contrato exacto en Técnico). Sin DOM, sin Node, sin React: la usan el editor, el servidor y los scripts.
- El servidor, los scripts y las pruebas cargan los catálogos antes de validar (`ensureIconCatalogs()`, idempotente). `icons.ts` **no** importa estáticamente los catálogos de Material ni Phosphor: `ops.ts` (y con él `icons.ts`) está en el grafo inicial del editor.
- Un `d` que no casa `ICON_PATH_PATTERN` al leer un fragmento se descarta (defensa en profundidad: los fragmentos son código del repo, pero el render los mete en el DOM).

### D7 · Validación y avisos de iconos para agentes
Igual que hoy (un icono inexistente **no** hace fallar el lote), con la familia efectiva: la del parche; si no trae, la del nodo resultante; en `overrides`, la de la capa del componente. Se calcula sobre el documento resultante del lote. Textos exactos (en `warnings`, con el prefijo `op[n] · ` de siempre):
- Inexistente: `icono "<n>" no existe en <Nombre> <versión>; se verá como <reserva>.` + ` Parecidos: "<a>", "<b>".` (si los hay) + ` Existe en <OtraFamilia>: añade "iconSet": "<id>".` (si el nombre canonicaliza en otra familia; si en varias, la primera por orden lucide, material, phosphor). En Lucide sin parecidos se mantiene el final actual: ` Lucide ya no incluye logotipos de marcas: usa una imagen o un texto.`
- Vacío: `icono vacío; se verá como <reserva>. Usa un nombre de <Nombre> como "<ejemplo>".` (ejemplos: `arrow-right`, `arrow_forward`, `arrow-right`).
- `iconSet` inválido es error de esquema: `iconSet inválido: usa "lucide", "material" o "phosphor"`.
- `<Nombre>`: «Lucide», «Material Symbols», «Phosphor». `<versión>`: la del paquete.

### D8 · Render en el canvas
`NodeView` pinta `<IconGlyph>` (componente nuevo de `editor/ui`) con el glifo de `useCanvasIcon(set, name)`: `<svg viewBox=… width="100%" height="100%" aria-hidden="true">` con un `<path>` por subtrayecto. Lucide: `fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"` (lo mismo que `lucide-react`); Material y Phosphor: `fill="currentColor"`. El color sigue siendo `color` del contenedor (`nodeStyle`, sin cambios). Mientras carga, el contenedor lleva `data-jav-icon-pending` (como hoy: `waitForIcons` y las capturas no cambian). Nombre inexistente → glifo de reserva de su familia. Si falla la carga tras 2 reintentos → `FALLBACK_GLYPH` (los trazados de `circle-question-mark`, incrustados en `canvasIcons.ts`: siempre disponibles).

### D9 · Exportación
| Familia | React + Tailwind | HTML (+ CSS o + Tailwind) |
|---|---|---|
| Lucide | **igual que hoy**: `import { ArrowRight } from "lucide-react"` | **igual que hoy**: `<i data-lucide="…">` + script de unpkg |
| Phosphor | `import { HouseIcon, ArrowRightIcon } from "@phosphor-icons/react";` (exportaciones con sufijo `Icon` de la 2.1.x, peso regular por defecto; si choca con otro nombre del archivo, `HouseIcon as PhHouseIcon`) | `<svg>` en línea desde los datos |
| Material | componente local en línea, sin dependencia (los `.svg` de `@material-symbols/svg-*` necesitarían un cargador SVGR en el proyecto de la persona) | `<svg>` en línea desde los datos |
Material en React, al final del `.tsx`, uno por icono usado y una sola línea de atribución:
```tsx
// Material Symbols Outlined (Google, Apache-2.0): trazados en línea, sin dependencia.
function MaterialArrowForward(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M647-440H160v-80h487L423-744l57-56 320 320-320 320-57-56 224-224Z" />
    </svg>
  );
}
```
(el `d` sale de los datos; el del ejemplo es ilustrativo). Nombre = `Material` + PascalCase del canónico (`10k` → `Material10k`); si choca con otra función del archivo, `…2`. `SVGProps` se suma al `import type { … } from "react"` que ya compone `exportReact`. El uso es el de hoy con otro nombre: `<MaterialArrowForward className="size-5 text-[#…]" aria-hidden />`.
HTML: dentro del `div` del icono, `<svg viewBox="…" fill="currentColor" aria-hidden="true" style="width:100%;height:100%"><path d="…"/></svg>`, y en el `<head>` `<!-- Iconos: Material Symbols (Google, Apache-2.0) · Phosphor (MIT) -->` con solo las familias usadas.
- Los exportadores siguen siendo síncronos: reciben un `IconResolver` opcional (último parámetro). Sin Material ni Phosphor no hace falta y la salida es **byte a byte la de hoy** (prueba con `tests/fixtures/export/legacy-exports.json`). Si falta un glifo necesario, lanzan `faltan los trazados de los iconos <set>:<nombre>, …; precárgalos con preloadIconGlyphs`. RPC (servidor) y editor (panel Código, «Copiar como HTML») precargan antes de exportar.
- Mensaje de `jav_export_react` (`mcp.ts`): «Requiere lucide-react si hay iconos.» pasa a «Requiere lucide-react si hay iconos Lucide y @phosphor-icons/react si hay iconos Phosphor; los de Material van en línea.»
- **Compilar de verdad** (AGENTS.md): `scripts/check-react-export.ts` añade una pantalla con iconos de las tres familias y compila además la demo de cada kit nuevo (`folio`, `pulso`, `brote`) con `tsc` + Vite + Tailwind v4, con `@phosphor-icons/react` desde el `node_modules` del repo. Una prueba comprueba que **todo** nombre de Phosphor del catálogo tiene su `<Pascal>Icon` en `node_modules/@phosphor-icons/react/dist/index.d.ts` (que `core` 2.1.1 y `react` 2.1.10 no se desalineen).

### D10 · Selector de iconos del editor (Librerías › Iconos)
Un `Segmented` «Familia de iconos» encima de la rejilla («Lucide» · «Material» · «Phosphor»), recordado en `localStorage` (`jav.icons.set`, con try/catch). La búsqueda filtra la familia activa; el contador de la sección es el de esa familia. Si la activa no tiene coincidencias y otra sí, se ofrece cambiar. La rejilla pinta con `<IconGlyph>`, precargando los fragmentos de la página visible (96 iconos). Insertar o arrastrar crea `{ type: "icon", icon, iconSet?, name: icon }` (sin `iconSet` si es Lucide).

### D11 · Inspector (sección «Icono»)
`Segmented` «Familia» + `TextInput` (marcador con el ejemplo de la familia) + `ColorInput` + enlace al catálogo de la familia. Cambiar de familia envía **un** lote «Cambiar familia de icono» con `iconSet` y, si el nombre actual existe en la nueva familia (comparación sin separadores ni mayúsculas), su canónico. Si no existe, se conserva el nombre y aparece la pista de D12. Multiselección: sin cambios (la sección «Icono» no está en `MultiInspector`).

### D12 · Agentes: `jav_list_icons` (solo lectura) y guías
RPC nuevo `listIcons({ query?, set?, limit? })` y herramienta MCP `jav_list_icons` en `READ_TOOLS` (como `jav_list_fonts`: la tienen el Crítico, los turnos de plan y los agentes de grupo). Busca solo por nombre (`matchesQuery` sobre el nombre con separadores como espacios): primero exacto, luego prefijo, luego contiene, y alfabético dentro de cada grupo. Sin `set` devuelve hasta `limit` por familia. Salida:
```json
{ "sets": [{ "id": "material", "name": "Material Symbols", "style": "Outlined 400", "version": "0.48.0", "license": "Apache-2.0", "naming": "snake_case", "example": "arrow_forward", "fallback": "help", "total": 3930 }],
  "icons": [{ "set": "material", "name": "arrow_forward" }], "matches": { "lucide": 12, "material": 31, "phosphor": 9 } }
```
`query` ≤ 64 caracteres; `limit` 1–100 (por defecto 30); `set` inválido → `familia inválida; usa una de: lucide, material, phosphor`. Presencia: «Buscando iconos».
- **Por qué una herramienta:** con 3 930 + 1 512 nombres nuevos, un agente adivina mal en snake_case/kebab; los avisos de D7 corrigen después, pero buscar antes ahorra lotes.

### D13 · Tres kits propios con identidades distintas, usando variantes y propiedades (031)
Cada kit: `Kit` normal (`id`, `name`, `description`, `variables`, `themes = MODE_THEMES` — Claro/Oscuro —, `kit`, `demo`), **sin `requires`**, ids con su prefijo, variables con su prefijo (nada pisa a Jav, shadcn ni Arc), tipografía como variables de cadena (`$fo.font.display`), escala tipográfica como variables numéricas, ≥ 3 conjuntos de variantes (frame con `variantSet` cuyos hijos son componentes con `variant`) y propiedades `componentProps` de los tres tipos (booleana, texto, intercambio con `preferred`), con `bind` en sus capas. Topes: kit + demo < 1 500 nodos (el lote admite 2 000), ≤ 64 variantes por conjunto (031). Fuentes del catálogo de Google con su nombre exacto (verificadas en `googleFonts.gen.ts`). Contraste comprobado (tabla en cada kit; todos los pares ya calculados ≥ 4,5:1).
- **Folio** (editorial) con **Phosphor**, **Pulso** (técnico) con **Material Symbols**, **Brote** (amable) con **Lucide**: cada kit luce una familia.
- Registro: `src/core/library/own/index.ts` exporta `OWN_KITS: Kit[] = [FOLIO_KIT, PULSO_KIT, BROTE_KIT]`; `kits.ts` los añade **justo después de `shadcn`** con `...Object.fromEntries(OWN_KITS.map((k) => [k.id, k]))` (orden del panel: Jav, shadcn, Folio, Pulso, Brote, Arc…). `scripts/doc-to-kit.ts` añade `folio`, `pulso` y `brote` a `BUILT_IN`.
- **Por qué escritos a mano y no con `doc-to-kit`:** necesitan conjuntos de variantes y vínculos exactos, y pruebas que los fijen; `doc-to-kit` sigue sirviendo para kits nuevos que lleguen como documento.
- **Por qué stubs:** T6 (fase A) crea el registro con `folio` y `pulso` mínimos y válidos; T4 y T5 (fase B) reescriben sus carpetas enteras. Así nadie comparte `kits.ts` ni `own/index.ts` en la misma fase.

### D14 · Seguridad
Ver «Técnico · Seguridad». Resumen: red solo en desarrollo (`npm install` de las devDependencies); los generadores leen solo `node_modules` y escriben solo en `src/core/render/iconsets/`; en runtime nada pide iconos a la red (todo va en el bundle o en chunks locales); el código generado solo usa nombres del catálogo y trazados que casan `ICON_PATH_PATTERN`.

## Experiencia

### Persona · insertar un icono de otra familia
1. Librerías › sección «Iconos». Encima de la rejilla, el segmentado **«Lucide» · «Material» · «Phosphor»** (`aria-label="Familia de iconos"`; `data-tip`: «Lucide 1.62.0 · ISC», «Material Symbols Outlined 0.48.0 · Apache-2.0», «Phosphor Regular 2.1.1 · MIT»). La primera vez, Lucide.
2. Elige «Material»: la rejilla cambia a Material (carga diferida: «Cargando iconos…» si tarda) y el contador de la sección pasa al de Material.
3. Escribe «arrow» en el buscador de Librerías: la rejilla muestra los de Material que casan. Pasar o enfocar una celda muestra en la línea de pista `arrow_forward · Material`.
4. Clic, Intro/Espacio o arrastrar al canvas: inserta el icono (lote «Insertar icono», como hoy). Celda: `aria-label="Insertar icono arrow_forward de Material Symbols"`.
5. Sin coincidencias en la familia activa pero sí en otra: «Sin coincidencias en Lucide.» y debajo, en 11 px, «En Material: 1 · En Phosphor: 1», donde cada familia con resultados es un botón de texto («Ver en Material», «Ver en Phosphor») que cambia la familia. Sin coincidencias en ninguna: «Sin coincidencias» (como hoy) y la sección cuenta como vacía para el «nada» del panel.

### Persona · cambiar la familia de un icono
1. Con un icono seleccionado, Inspector › «Icono»: `Segmented` «Familia» (mismas tres opciones), campo de nombre, color y enlace.
2. Elige «Phosphor» con `arrow-right`: un solo lote «Cambiar familia de icono» (`iconSet: "phosphor"`, `icon: "arrow-right"`). El canvas lo repinta al cargar el fragmento.
3. Elige «Material» con `arrow-right` (no existe): se conserva el nombre y aparece la pista «No está en Material Symbols: se verá como «help».» (11 px, `text-muted`, `role="status"`). Escribir `arrow_forward` la quita.
4. Marcadores: Lucide `arrow-right` · Material `arrow_forward` · Phosphor `arrow-right`. Enlaces: «Ver iconos Lucide» (https://lucide.dev/icons) · «Ver Material Symbols» (https://fonts.google.com/icons) · «Ver iconos Phosphor» (https://phosphoricons.com).

### Persona · usar un kit nuevo
Librerías › «Kits»: aparecen «Folio», «Pulso» y «Brote» tras shadcn/ui, con su descripción (D13). Importar = lo de hoy (variables, ejes y componentes; demo opcional). En el canvas, las instancias de los botones muestran en el inspector «Variante» (Variante, Tamaño) y «Propiedades» (Etiqueta, Con icono, Icono), de la 031.

### Agente
- `jav_list_icons({query: "arrow", set: "material"})` → nombres; `jav_batch_design` con `{"type":"icon","icon":"arrow_forward","iconSet":"material","color":"$pu.fg"}`.
- Si se equivoca: aviso de D7 con parecidos y «Existe en Phosphor: añade "iconSet": "phosphor".».
- `jav_list_kits` lista `folio`, `pulso` y `brote`; `jav_import_kit({kit: "pulso"})` como cualquier kit.

### Atajos
Ninguno nuevo. En la rejilla, flechas/Inicio/Fin como hoy; el segmentado es un `radiogroup` (flechas cambian de familia).

## Estados
- **Documentos actuales (solo Lucide):** canvas, capturas y exportación idénticos; el inspector muestra «Lucide» marcado.
- **Selector · cargando:** «Cargando iconos…» (`role="status"`) mientras llega el catálogo de la familia; celdas cuyo fragmento aún no llegó: misma caja `size-8` vacía, `aria-busy="true"` (sin esqueleto animado; no salta nada al llegar).
- **Selector · error:** «No se pudieron cargar los iconos.» + «Reintentar» (como hoy), por familia.
- **Selector · lleno:** 96 por página y «Mostrar más» como hoy.
- **Selector · sin coincidencias:** D10 / Experiencia 5.
- **Selector · estrecho (200 px de columna):** el segmentado ocupa todo el ancho con las tres etiquetas cortas («Lucide», «Material», «Phosphor», 11 px); sin scroll horizontal.
- **Canvas · cargando:** contenedor vacío con su tamaño (`data-jav-icon-pending`); **inexistente:** reserva de su familia; **falla de carga:** `FALLBACK_GLYPH`.
- **Inspector · nombre que no existe en la familia:** pista de Experiencia; **catálogo aún sin cargar:** sin pista (no se avisa de lo que no se sabe).
- **Kits · Claro / Oscuro:** cada demo en los dos modos (capturas).
- **Reduced motion:** nada nuevo se anima; los existentes ya respetan `motion-reduce`.

## Diseño visual y movimiento
- Primitivas: `Segmented` de `ui/fields.tsx` (11 px, ancho completo en la rejilla; en el inspector, la fila estándar `Field`), `Section`, `TextInput`, `ColorInput`. Enlace del inspector como hoy: `text-[11px] text-accent-soft hover:underline`. Botones de texto de «Ver en Material»: `text-[11px] text-accent-soft hover:underline`, `focus-visible:outline-accent`.
- Celdas: las de hoy (`size-8 rounded-md`, `text-muted hover:bg-field hover:text-fg`), glifo de 16 px; en Lucide el trazo se queda en 2 (igual que el canvas: lo que se ve es lo que se inserta; hoy la rejilla usa 1,75 y desde ahora no).
- Línea de pista: `font-mono 11px text-muted` con `<nombre> · <Familia corta>`.
- Sin tokens nuevos. Movimiento: ninguno nuevo. Cambiar de familia reemplaza la rejilla sin transición (contenido que cambia por una acción directa del usuario, no se anima); hover `transition-colors duration-150 motion-reduce:transition-none` (lo de siempre). En el canvas, nada se anima al cargar un glifo (regla de jav-motion: el canvas no anima).

## Kits: identidades e inventario

Común: ancho del marco del kit 720 (Pulso 760), demo a la derecha (`importKit` la coloca). Encabezado de sección en los tres (antetítulo, título, descripción), como Jav y shadcn. Componentes de icono para los intercambios: frame `reusable` de 20×20 (Folio 18, Pulso 18) con un nodo `icon` a tamaño completo y `color` de la variable de texto.

### Folio · `folio` · prefijo `fo-` · variables `fo.*` · iconos Phosphor
Editorial, papel y tinta, sereno. Para revistas, blogs, newsletters y documentación de producto.
- **Tipografía:** `fo.font.display` = "Fraunces" (600; títulos), `fo.font.body` = "Instrument Sans" (400/500/600; texto y UI). Tamaños `fo.text.size.{display 56, h1 40, h2 30, h3 22, lg 18, body 16, sm 14, xs 12}`; interlineado `fo.text.leading.{display 1.05, tight 1.2, normal 1.45, relaxed 1.65}`; tracking `fo.text.tracking.{display -1.2, title -0.4, normal 0, caps 1.2}` (antetítulos en mayúsculas, `xs`, `caps`).
- **Paleta (Claro / Oscuro):** `fo.paper` #F7F2E8 / #16130F · `fo.surface` #FFFDF8 / #1F1B16 · `fo.ink` #1E1A15 / #F3ECE0 · `fo.muted` #6B6157 / #B3A898 · `fo.line` #E4DACA / #3A332B · `fo.accent` (terracota) #A63D1C / #F0875C · `fo.on-accent` #FFFFFF / #1E1A15 · `fo.accent-soft` #F6E2D6 / #3B2419 · `fo.olive` #4F5E2E / #B5C47E · `fo.danger` #A3242F / #FF8A8F.
- **Contraste (calculado):** ink/paper 15,5 · 15,8; muted/paper 5,4 · 7,9; muted/surface 6,0 · 7,3; on-accent/accent 6,4 · 6,9; accent/surface 6,3 · 6,8; accent/accent-soft 5,1 · 5,7; danger/surface 7,3 · 7,6; olive/surface 7,0 · 9,1.
- **Forma y densidad:** radios `fo.radius.{sm 3, md 6, lg 10}` (casi rectos); bordes 1 px `fo.line`; **sin sombras** salvo «Aviso» (ninguna) y la demo; espaciado `fo.space.{1 4, 2 8, 3 12, 4 16, 5 24, 6 32, 7 48}`; holgado: control md 40 px de alto, padding horizontal 18.
- **Tono:** sereno, frases completas, mayúscula inicial («Leer más», «Suscribirme»).
- **Inventario:**
  1. Conjunto **«Folio/Botón»** (`fo-button-set`): ejes `variante` «Variante» (primario, secundario, enlace) × `tamano` «Tamaño» (sm, md) = 6 variantes (`fo-button-<variante>-<tamano>`; predeterminada `primario-md`). Propiedades del conjunto: `etiqueta` texto «Leer más», `conIcono` booleana `true`, `icono` intercambio `fo-icon-arrow` con `preferred` [`fo-icon-arrow`, `fo-icon-bookmark`, `fo-icon-share`]. Capas vinculadas: texto `bind.text: "etiqueta"`, instancia de icono `bind: { ref: "icono", visible: "conIcono" }`.
  2. Iconos (componentes): `fo-icon-arrow` (`arrow-right`), `fo-icon-bookmark` (`bookmark-simple`), `fo-icon-share` (`share-network`), `fo-icon-search` (`magnifying-glass`), `fo-icon-user` (`user`), `fo-icon-quote` (`quotes`). Todos `iconSet: "phosphor"`.
  3. Conjunto **«Folio/Etiqueta»** (`fo-tag-set`): eje `tono` (neutro, acento, oliva); propiedad `texto` «Ensayo».
  4. Conjunto **«Folio/Campo»** (`fo-field-set`): eje `estado` (normal, foco, error, desactivado); propiedades `etiqueta` «Correo», `ayuda` «Te escribimos una vez al mes.», `mostrarAyuda` booleana `true`. Error: borde y ayuda en `fo.danger`; desactivado al 50 %.
  5. Conjunto **«Folio/Aviso»** (`fo-notice-set`): eje `tono` (info, exito, error) con iconos `info`, `check-circle`, `warning-circle`; propiedad `mensaje`.
  6. **«Folio/Tarjeta de artículo»** (componente suelto): propiedades `categoria` «Ensayo», `titulo`, `extracto`, `mostrarImagen` booleana `true` (la imagen es un `rect` `fo.accent-soft` con proporción 3:2, sin URLs).
  7. **«Folio/Cita destacada»**: `cita`, `autor`; Fraunces cursiva 28.
  8. **«Folio/Firma»**: avatar (elipse 32 `fo.olive`, iniciales) + `nombre` + `fecha`.
  9. **«Folio/Encabezado de sección»**: `fo-section-heading` con `fo-sechead-eyebrow`, `fo-sechead-title`, `fo-sechead-description`.
  10. **«Folio/Navegación»**: marca «Folio» (Fraunces 22), 4 enlaces, botón de búsqueda con `fo-icon-search`.
  11. **«Folio/Suscripción»**: título, instancia de Campo (normal) e instancia de Botón (primario-md, `etiqueta` «Suscribirme», `conIcono` false).
  12. **«Folio/Paginación»** y **«Folio/Pie»**.
- **Demo `fo-demo` «Folio · Número 12»** (1200 de ancho): navegación; artículo principal (Etiqueta acento, título display, extracto, Firma, Botón «Leer más»); fila de 3 Tarjetas de artículo; Cita destacada; Suscripción; Pie.
- Descripción del kit: «Folio: editorial, papel y tinta. Fraunces e Instrument Sans, terracota y oliva, radios pequeños y sin sombras. Botón, Etiqueta, Campo y Aviso con variantes y propiedades; Tarjeta de artículo, Cita, Firma, Navegación, Suscripción, Paginación y Pie. Iconos Phosphor. Con la portada de un número de ejemplo.»

### Pulso · `pulso` · prefijo `pu-` · variables `pu.*` · iconos Material Symbols
Técnico, denso, preciso. Para paneles de operaciones, herramientas de desarrollo y observabilidad.
- **Tipografía:** `pu.font.ui` = "Space Grotesk" (500/600; títulos y controles), `pu.font.mono` = "JetBrains Mono" (400/500; datos, ids, métricas, etiquetas). Tamaños `pu.text.size.{h1 28, h2 20, h3 16, body 13, sm 12, xs 11, metric 24}`; interlineado `pu.text.leading.{tight 1.15, normal 1.4}`; tracking `pu.text.tracking.{title -0.3, normal 0, caps 0.6}`.
- **Paleta:** `pu.bg` #F4F6F8 / #0B0D10 · `pu.surface` #FFFFFF / #13161B · `pu.surface-2` #EEF1F4 / #1A1E24 · `pu.fg` #0F1419 / #E6EAF0 · `pu.muted` #5A6573 / #8B96A5 · `pu.line` #DCE1E7 / #262B33 · `pu.accent` (lima) #3F6212 / #A3E635 · `pu.on-accent` #FFFFFF / #0B0D10 · `pu.ok` #15803D / #4ADE80 · `pu.warn` #A16207 / #FACC15 · `pu.err` #B91C1C / #F87171 · `pu.info` #1D4ED8 / #60A5FA.
- **Contraste:** fg/bg 17,1 · 16,1; muted/bg 5,5 · 6,5; muted/surface 5,9 · 6,1; on-accent/accent 7,1 · 12,9; accent/surface 7,1 · 12,0; ok/surface 5,0 · 10,4; warn/surface 4,9 · 11,8; err/surface 6,5 · 6,6; info/surface 6,7 · 7,1.
- **Forma y densidad:** radios `pu.radius.{xs 2, sm 4, md 6}`; bordes 1 px; sin sombras salvo Toast (`0 8 24` `rgba(0,0,0,0.12)` / `rgba(0,0,0,0.5)` por variable `pu.shadow`); espaciado `pu.space.{1 2, 2 4, 3 8, 4 12, 5 16, 6 24}`; **compacto**: controles 24 (sm) / 28 (md), filas de tabla 32, padding de tarjeta 12.
- **Tono:** imperativo corto («Desplegar», «Revertir», «Ver registro»); datos en mono.
- **Inventario:**
  1. Conjunto **«Pulso/Botón»** (`pu-button-set`): ejes `variante` (solido, contorno, fantasma) × `tamano` (sm, md) = 6; propiedades `etiqueta` «Desplegar», `conIcono` `true`, `icono` intercambio `pu-icon-rocket` con `preferred` [`pu-icon-rocket`, `pu-icon-play`, `pu-icon-undo`].
  2. Iconos: `pu-icon-rocket` (`rocket_launch`), `pu-icon-play` (`play_arrow`), `pu-icon-undo` (`undo`), `pu-icon-search` (`search`), `pu-icon-more` (`more_horiz`), `pu-icon-terminal` (`terminal`), `pu-icon-chart` (`monitoring`), `pu-icon-server` (`dns`), `pu-icon-check` (`check_circle`). Todos `iconSet: "material"`.
  3. Conjunto **«Pulso/Estado»** (`pu-status-set`): eje `estado` (ok, aviso, error, inactivo): punto de 6 + texto mono; propiedad `texto` «Operativo».
  4. Conjunto **«Pulso/Interruptor»** (`pu-switch-set`): eje `activo` (si, no).
  5. Conjunto **«Pulso/Pestaña»** (`pu-tab-set`): eje `seleccionada` (si, no); propiedad `etiqueta` «Resumen».
  6. Conjunto **«Pulso/Elemento lateral»** (`pu-nav-item-set`): eje `activo` (si, no); propiedades `etiqueta` «Despliegues», `icono` intercambio `pu-icon-rocket` (`preferred` [`pu-icon-rocket`, `pu-icon-chart`, `pu-icon-server`, `pu-icon-terminal`]).
  7. **«Pulso/Métrica»** (suelto): `etiqueta` «Latencia p95», `valor` «182 ms», `mostrarTendencia` `true`, `tendencia` «−12 %».
  8. **«Pulso/Campo de búsqueda»** (icono `search` + texto mono de marcador «Filtrar servicios…»).
  9. **«Pulso/Cabecera de tabla»** y **«Pulso/Fila de servicio»** (servicio, instancia de Estado, región mono, latencia mono, botón `more_horiz`).
  10. **«Pulso/Línea de registro»** (hora mono, nivel, mensaje), **«Pulso/Tecla»** (kbd), **«Pulso/Toast»** (`check_circle`), **«Pulso/Encabezado de sección»** (`pu-section-heading`, `pu-sechead-eyebrow`, `pu-sechead-title`, `pu-sechead-description`).
- **Demo `pu-demo` «Pulso · Despliegues»** (1280): barra lateral (5 Elementos laterales, uno activo), cabecera con Campo de búsqueda y Botones (contorno «Ver registro», sólido «Desplegar»), Pestañas, 4 Métricas, tabla de 6 servicios con Estados variados, panel de registro de 6 líneas, Toast.
- Descripción: «Pulso: técnico y denso. Space Grotesk y JetBrains Mono, grafito y lima, radios de 2–6 px y controles de 28 px. Botón, Estado, Interruptor, Pestaña y Elemento lateral con variantes y propiedades; Métrica, búsqueda, tabla, registro, tecla y toast. Iconos Material Symbols. Con un panel de despliegues de ejemplo.»

### Brote · `brote` · prefijo `br-` · variables `br.*` · iconos Lucide
Amable, redondeado, cercano. Para apps de consumo, onboarding y bienestar (móvil primero).
- **Tipografía:** `br.font.display` = "Bricolage Grotesque" (700/800; títulos), `br.font.body` = "Figtree" (400/500/600). Tamaños `br.text.size.{display 40, h1 32, h2 24, h3 20, body 16, sm 14, xs 12}`; interlineado `br.text.leading.{tight 1.1, snug 1.3, normal 1.5}`; tracking `br.text.tracking.{display -0.8, normal 0}`.
- **Paleta:** `br.bg` #FFF8EF / #101613 · `br.surface` #FFFFFF / #18201C · `br.fg` #1F2A24 / #EEF5EF · `br.muted` #5C6B62 / #A3B3A8 · `br.line` #EFE4D3 / #2A3630 · `br.primary` #1E6B4F / #6FD3A8 · `br.on-primary` #FFFFFF / #0D1A14 · `br.primary-soft` #DDF1E7 / #1D3A2E · `br.peach` #FFB38A / #E8956B · `br.on-peach` #3A1A08 / #1F0E04 · `br.sun` #FFD66B / #E8B94A · `br.danger` #B42318 / #FF8C80.
- **Contraste:** fg/bg 14,1 · 16,5; muted/bg 5,3 · 8,4; muted/surface 5,6 · 7,6; on-primary/primary 6,4 · 9,8; primary/surface 6,4 · 9,2; primary/primary-soft 5,4 · 6,8; on-peach/peach 9,1 · 8,0; danger/surface 6,6 · 7,4.
- **Forma y densidad:** radios `br.radius.{md 12, lg 20, pill 999}`; sombras suaves `br.shadow` `rgba(31,42,36,0.08)` / `rgba(0,0,0,0.4)` (0 8 24); espaciado `br.space.{1 4, 2 8, 3 12, 4 16, 5 24, 6 32}`; **generoso**: objetivos táctiles 44–52 px, padding de tarjeta 20.
- **Tono:** de tú, corto y positivo («Empezar», «¡Llevas 5 días!»).
- **Inventario:**
  1. Conjunto **«Brote/Botón»** (`br-button-set`): ejes `variante` (primario, suave, contorno) × `tamano` (md, lg) = 6 (md 44 px, lg 52 px, pastilla); propiedades `etiqueta` «Empezar», `conIcono` `true`, `icono` intercambio `br-icon-arrow` con `preferred` [`br-icon-arrow`, `br-icon-heart`, `br-icon-sparkles`].
  2. Iconos (Lucide, sin `iconSet`): `br-icon-arrow` (`arrow-right`), `br-icon-heart` (`heart`), `br-icon-sparkles` (`sparkles`), `br-icon-home` (`house`), `br-icon-calendar` (`calendar`), `br-icon-user` (`user-round`), `br-icon-check` (`check`), `br-icon-leaf` (`sprout`).
  3. Conjunto **«Brote/Chip»** (`br-chip-set`): eje `seleccionado` (si, no); propiedad `texto` «Mañana».
  4. Conjunto **«Brote/Casilla»** (`br-check-set`): eje `marcada` (si, no); propiedad `etiqueta` «Beber agua».
  5. Conjunto **«Brote/Paso»** (`br-step-set`): eje `estado` (hecho, actual, pendiente).
  6. **«Brote/Tarjeta de hábito»** (suelto): `titulo` «Caminar 20 min», `racha` «5 días», `mostrarInsignia` `true` (insignia `br.peach`), icono `br-icon-leaf`.
  7. **«Brote/Progreso»** (pista pastilla 8 px + relleno al 60 %, `etiqueta` «3 de 5»), **«Brote/Campo»** (pastilla 48), **«Brote/Saludo»** (avatar 40 + «Hola, Ana» + subtítulo), **«Brote/Insignia»**, **«Brote/Estado vacío»** (icono 32 en círculo `br.primary-soft`, título, texto, Botón suave), **«Brote/Barra inferior»** (4 destinos con icono 24 y etiqueta 12; uno activo), **«Brote/Encabezado de sección»** (`br-section-heading`, `br-sechead-eyebrow`, `br-sechead-title`, `br-sechead-description`).
- **Demo `br-demo` «Brote · Tu día»** (390×844, móvil): Saludo, Progreso, Chips de filtro (uno seleccionado), 3 Tarjetas de hábito, Casillas, Botón primario-lg «Añadir hábito», Barra inferior.
- Descripción: «Brote: amable y redondeado, para móvil. Bricolage Grotesque y Figtree, verde bosque y melocotón sobre crema, radios grandes y objetivos de 44 px. Botón, Chip, Casilla y Paso con variantes y propiedades; Tarjeta de hábito, Progreso, Campo, Saludo, Insignia, Estado vacío y Barra inferior. Iconos Lucide. Con una pantalla de ejemplo.»

## Técnico

### Contrato de tipos y funciones (firmas exactas; las tareas paralelas programan contra esto)
```ts
// core/model/types.ts · en NodeProps (T1)
/** Spec 033 · familia del icono. Ausente = "lucide". */
iconSet?: IconSetId;
export type IconSetId = "lucide" | "material" | "phosphor";

// core/model/schema.ts (T1): en propsShape
iconSet: z.enum(["lucide", "material", "phosphor"], { message: 'iconSet inválido: usa "lucide", "material" o "phosphor"' }),

// core/render/iconSets.ts (T1)
export const ICON_SETS: readonly IconSetId[];               // ["lucide", "material", "phosphor"]
export interface IconSetInfo {
  id: IconSetId; name: string; short: string;             // "Material Symbols" / "Material"
  style: string;                                           // "Trazo 2", "Outlined 400", "Regular"
  package: string; version: string; license: "ISC" | "Apache-2.0" | "MIT";
  viewBox: string; mode: "stroke" | "fill";
  naming: "kebab-case" | "snake_case"; example: string; fallback: string; url: string;
}
export const ICON_SET_INFO: Readonly<Record<IconSetId, IconSetInfo>>;
export function isIconSet(value: unknown): value is IconSetId;
export function iconSetOf(node: { iconSet?: IconSetId | null }): IconSetId;
export const ICON_PATH_PATTERN: RegExp;
export interface IconGlyph { viewBox: string; mode: "stroke" | "fill"; paths: readonly string[] }
export interface IconCatalog {
  set: IconSetId; version: string; names: readonly string[];          // canónicos, ordenados
  canonical(name: string): string | null;                             // alias, PascalCase, separadores
  suggest(name: string, max?: number): string[];                      // Levenshtein como hoy
  search(query: string, limit: number): { names: string[]; total: number };   // exacto > prefijo > contiene
}
export function loadIconCatalog(set: IconSetId): Promise<IconCatalog>;        // Lucide: inmediato
export function iconCatalogIfLoaded(set: IconSetId): IconCatalog | null;     // Lucide: siempre
export function ensureIconCatalogs(): Promise<void>;                          // las tres, idempotente
export function loadIconGlyph(set: IconSetId, name: string): Promise<IconGlyph | null>; // null = no existe
export function cachedIconGlyph(set: IconSetId, name: string): IconGlyph | null | undefined; // undefined = sin cargar
export interface IconRef { set: IconSetId; name: string }
export type IconResolver = (set: IconSetId, name: string) => IconGlyph | null; // canónico o reserva; null = no precargado
export function preloadIconGlyphs(refs: readonly IconRef[]): Promise<IconResolver>; // añade la reserva de cada familia usada

// core/render/iconRefs.ts (T1)
/** Iconos que pinta `roots` (instancias expandidas, overrides y propValues incluidos), sin repetir. */
export function iconRefsIn(doc: JavDocument, roots: readonly JavNode[]): IconRef[];

// core/render/icons.ts (T1; firmas actuales con `set` opcional al final, por defecto "lucide")
export function canonicalIcon(name: string | undefined, set?: IconSetId): string | null;
export function iconComponent(name: string | undefined, set?: IconSetId): string; // Lucide igual · "ArrowRightIcon" · "MaterialArrowForward"
export function suggestIcons(name: string, max?: number, set?: IconSetId): string[];
export function iconWarning(name: string, set?: IconSetId): string | null;         // D7; sin catálogo cargado → null

// core/render/iconsets/index.gen.ts (T1, generado)
export const ICON_SHARDS: Readonly<Record<IconSetId, { version: string; first: readonly string[]; load: readonly (() => Promise<{ DATA: string }>)[] }>>;
export const ICON_NAMES: Readonly<Record<"material" | "phosphor", () => Promise<{ NAMES: string }>>>;

// core/export (T2): parámetro opcional al final, sin tocar los existentes
export function exportReact(doc, nodeId, options?, icons?: IconResolver): ReactExport;
export function exportReactMany(doc, target, options?, icons?: IconResolver): ReactExport;
export function exportHtmlTailwind(doc, target, options?, icons?: IconResolver): { html: string; css: string };
export function exportCode(doc, target, format, options?, icons?: IconResolver): CodeResult;
export function exportHtml(doc, target?, layers?, icons?: IconResolver): string;

// editor/ui/IconGlyph.tsx (T3)
export function IconGlyph(props: { glyph: IconGlyph; size?: number | string; className?: string }): JSX.Element;
// editor/lib/canvasIcons.ts (T3): se mantienen ICON_PENDING_ATTR y waitForIcons
export const FALLBACK_GLYPH: IconGlyph;
export function useCanvasIcon(set: IconSetId, name: string | undefined): IconGlyph | null;  // null = cargando
// editor/features/libraries/insert.ts (T3)
export type LibraryItem = { kind: "component"; ref: string; name: string } | { kind: "icon"; icon: string; iconSet?: IconSetId };

// core/library/own/parts.ts (T6) · ayudas de los tres kits (T4 y T5 las importan, no las cambian)
export const txt: (id: string, text: string, props?: Partial<JavNode>) => JavNode;
export const row: (id: string, children: JavNode[], gap?: number | string, props?: Partial<JavNode>) => JavNode;
export const col: (id: string, children: JavNode[], gap?: number | string, props?: Partial<JavNode>) => JavNode;
export const section: (id: string, title: string, children: JavNode[], vars: KitVars) => JavNode;
export const kitFrame: (id: string, name: string, width: number, children: JavNode[], vars: KitVars) => JavNode;
export const iconComponent: (id: string, name: string, icon: string, set: IconSetId | undefined, size: number, color: string) => JavNode;
export const variantSet: (id: string, name: string, axes: VariantSetAxis[], variants: JavNode[], props?: ComponentPropDef[]) => JavNode;
export const variant: (id: string, name: string, values: Record<string, string>, node: Omit<JavNode, "id" | "name" | "reusable" | "variant">) => JavNode;
export interface KitVars { bg: string; fg: string; muted: string; line: string; radius: string; space: string; titleFont: string; bodyFont: string; titleSize: string }
// core/library/own/{folio,pulso,brote}/index.ts: export const FOLIO_KIT / PULSO_KIT / BROTE_KIT: Kit
// core/library/own/index.ts: export const OWN_KITS: Kit[] = [FOLIO_KIT, PULSO_KIT, BROTE_KIT];
```

### Núcleo de iconos · T1
- `scripts/gen-icon-sets.ts` exporta funciones puras (`parseMaterialSvg`, `parsePhosphorSvg`, `lucideNodeToPaths`, `compactPath`, `splitShards(entries, maxBytes)`, `renderIndex`, `renderNames`, `renderShard`) y, al ejecutarse directamente, escribe `src/core/render/iconsets/*` y los `LICENSE-*.txt`, y falla si se supera algún tope de D5 o falta un icono de reserva. Comando nuevo en AGENTS.md (T2): `npx tsx scripts/gen-icon-sets.ts`.
- `package.json`: devDependencies exactas `@material-symbols/svg-400` `0.48.0`, `@phosphor-icons/core` `2.1.1`, `@phosphor-icons/react` `2.1.10`; `package-lock.json`. Ninguna en `dependencies` (no viajan al bundle ni al servidor empaquetado). `tsconfig.json`: añade `scripts/gen-icon-sets.ts`.
- `ops.ts`: los avisos de iconos (D7) se calculan con la familia efectiva sobre el documento resultante.

### Exportación y agentes · T2
- `exportReact.ts`: rama `icon` por familia (D9), registro de imports de Phosphor, componentes Material al final y `SVGProps` en los tipos; modo HTML con `<svg>` en línea para Material y Phosphor. `exportHtml.ts`: lo mismo para HTML + CSS y el comentario de atribución. `code.ts`: pasa el resolutor.
- `rpc.ts`: `await ensureIconCatalogs()` antes de `batch` (idempotente: solo cuesta la primera vez) y `preloadIconGlyphs(iconRefsIn(doc, raíces del objetivo))` antes de `exportHtml`/`exportReact`/`exportCode`; método `listIcons` (D12). `mcp.ts`: herramienta `jav_list_icons`, descripción del nodo icon en `jav_batch_design` y mensaje de `jav_export_react`. `core/agents/settings.ts`: `jav_list_icons` en `READ_TOOLS`. `server/agents/presence.ts`: `listIcons: "Buscando iconos"`.
- Textos para agentes (exactos):
  - `mcp.ts` · `jav_list_icons`: «Iconos disponibles (solo lectura) de las tres familias: lucide (Lucide, kebab-case, "arrow-right"; la de por defecto), material (Material Symbols Outlined, snake_case, "arrow_forward") y phosphor (Phosphor Regular, kebab-case, "arrow-right"). Busca por nombre en inglés (query); sin set devuelve hasta limit por familia; matches cuenta todas las coincidencias. Usa el nombre tal cual en icon y la familia en iconSet (omítelo para Lucide).»
  - `guidelines.ts`, sustituye «Icon: icon (nombre Lucide en kebab-case, p. ej. "arrow-right"), color.» por «Icon: icon (nombre de su familia) e iconSet: "lucide" (por defecto; kebab-case, "arrow-right"), "material" (Material Symbols Outlined; snake_case, "arrow_forward") o "phosphor" (Phosphor Regular; kebab-case, "arrow-right"); color. Búscalos con jav_list_icons.»; la línea de avisos de iconos pasa a «Un icono que no existe en su familia no hace fallar el lote: se ve como el de reserva (circle-question-mark, help o question) y warnings trae parecidos o la familia donde sí existe.»; «Iconos Lucide de 16–20 px, …» pasa a «Iconos de una sola familia por diseño, de 16–20 px, del mismo color que el texto que acompañan.»; y, tras el bloque de Arc, un bloque por kit nuevo con su id, prefijos, variables principales (colores, radios, fuentes) y los ids de sus conjuntos y componentes (de las descripciones de D13).
  - `skills/jav-design/SKILL.md`: dos líneas (familias + `jav_list_icons`; kits Folio, Pulso, Brote).
- `scripts/check-react-export.ts`: pantalla con iconos de las tres familias + demos de los tres kits; comprueba en el JS compilado un trazado de Material y que se usa `@phosphor-icons/react`.

### Editor · T3
`lib/canvasIcons.ts` (reescrito sobre `iconSets.ts`, sin `lucide-react/dynamicIconImports`), `ui/IconGlyph.tsx`, `features/canvas/NodeView.tsx` (`IconView` con familia), `features/libraries/iconPicker.ts` (puro: familia guardada, contadores de otras familias, copy), `IconGrid.tsx` (sin `import * as Lucide`), `LibrariesPanel.tsx` (contador y «nada» con todas las familias), `insert.ts`, `inspector/Inspector.tsx` (sección Icono), `features/code/CodePanel.tsx` y `state/actions.ts` (precargar antes de exportar). `scripts/check-bundle.ts` (D5; exporta `bundleReport(chunks, caps)` puro; `--json`), `tsconfig.json` (añade `scripts/check-bundle.ts`), `tests/architecture.test.ts` (reglas de D5) y los estados de `ui-shots`.

### Kits · T4, T5, T6
T6: `own/parts.ts`, `own/index.ts`, `own/brote/**`, stubs válidos de `own/folio/index.ts` y `own/pulso/index.ts` (un componente «Encabezado de sección», una demo con su instancia y las variables usadas), `kits.ts` (spread tras shadcn) y `scripts/doc-to-kit.ts` (`BUILT_IN`). T4 y T5 reescriben sus carpetas enteras.

### Seguridad (jav-security)
- **Cadena de suministro, solo en desarrollo:** los tres paquetes nuevos son devDependencies fijas; los generadores no usan red, leen solo `node_modules` y escriben solo en `src/core/render/iconsets/`. Los datos generados se revisan en el diff (son datos, no código: un literal por archivo). `@phosphor-icons/react` solo lo carga `check-react-export` (y la prueba de nombres), nunca el editor ni el servidor.
- **Sin red en runtime:** canvas, selector, inspector y exportaciones usan datos locales. Nada de `fonts.googleapis.com/icon`, unpkg de Phosphor ni CDNs nuevos (Lucide HTML conserva su script de unpkg de siempre).
- **Inyección:** `iconSet` es enum; `icon` sigue con `isSafeIdent`; los identificadores de la exportación salen del **catálogo** (nunca del texto del documento): un nombre que no está en el catálogo exporta la reserva. Los `d` casan `ICON_PATH_PATTERN` en el generador y al leerse; se escriben con `escapeHtml` en HTML y como literal JSX con `JSON.stringify` en React. El generador rechaza SVG con otros elementos, `style`, `href` o `on*`.
- **Agentes:** `jav_list_icons` es de solo lectura y acotado (`query` ≤ 64, `limit` ≤ 100); va en `READ_TOOLS` porque no escribe ni lee nada del usuario. Kits: los nuevos no usan `attachment:` ni URLs ni fuentes propias (las pruebas de kits ya lo comprueban vía `docToKit`/validación).
- **Licencias:** Apache-2.0 (Material: aviso y licencia copiados, atribución en lo exportado en línea), MIT (Phosphor: aviso y licencia copiados; en React lo trae el paquete de la persona), ISC (Lucide, sin cambios).

### Rendimiento
- JS inicial −600 KB raw / −150 KB gzip previstos (D5). Cada fragmento ≤ 48 KB; un canvas con iconos de una familia pide pocos fragmentos (alfabéticos, en caché). El catálogo de Material (≤ 96 KB) solo se pide al abrir esa familia o pintar un icono suyo.
- Parsear un fragmento: un `split` de ≤ 48 KB (< 1 ms); se parsea una vez y se guarda por nombre.
- Servidor: `ensureIconCatalogs()` la primera vez (~5 ms); la exportación precarga solo los fragmentos de los iconos usados.
- `tsc`: ~3,5 MB de literales en ~90 archivos: una cadena por archivo (barato). `typecheck` no debe subir más de un 10 % (medir antes y después en T1).
- Escritorio: `build-desktop.ts` (esbuild sin `splitting`) mete los fragmentos en el servidor empaquetado (+≈ 3,5 MB); aceptable, se comprueba con `smoke-desktop`.

### Riesgos
- **Conflictos con la 032** (D1): mitigado con ediciones aditivas; el orquestador rebasa.
- **Formato de los paquetes** (`outlined/<n>.svg` en Material, `assets/regular/<n>.svg` en Phosphor, `__iconData` en Lucide): el generador falla con un mensaje claro si cambia; versiones fijas.
- **Peso real distinto del estimado** (Material ≈ 1,8 MB de trazados estimado por `unpackedSize`): los topes de D5 tienen margen; si se pasan, el generador falla y se sube el tope en la spec solo si el inicial sigue dentro.
- **Desajuste Phosphor core 2.1.1 ↔ react 2.1.10:** la prueba de nombres lo detecta; si falta alguno, ese icono se quita del catálogo en el generador (lista explícita `PHOSPHOR_SKIP`, vacía si todo encaja).
- **Paridad de Lucide en canvas:** pasa de `lucide-react` a nuestros trazados; `lucideNodeToPaths` se prueba con círculos, rectángulos con radio, líneas y polilíneas; `icons-canvas` lo enseña junto a las otras familias.
- **Repo más grande** (~3,5 MB de generados): asumido; los generadores son reproducibles.

## Tareas

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Prohibidos | Depende de | Terminado |
|---|---|---|---|---|---|---|
| T1 | ux (core) | Datos y API de iconos, modelo y avisos (D2–D7) | `scripts/gen-icon-sets.ts` · `src/core/render/iconsets/**` (generados y LICENSE) · `src/core/render/iconSets.ts` · `src/core/render/iconRefs.ts` · `src/core/render/icons.ts` · `src/core/model/types.ts` · `src/core/model/schema.ts` · `src/core/operations/ops.ts` · `package.json` · `package-lock.json` · `tsconfig.json` · `tests/scripts/genIconSets.test.ts` · `tests/core/render/iconSets.test.ts` · `tests/core/render/iconSets.size.test.ts` · `tests/core/render/iconRefs.test.ts` · `tests/core/render/icons.test.ts` · `tests/core/model/schema.iconSet.test.ts` | `src/editor/**`, `src/server/**`, `src/core/export/**`, `src/core/library/**` | — | generador ejecutado y datos dentro de los topes; contrato exacto; typecheck + sus pruebas |
| T6 | ui (core) | Registro de kits propios, ayudas, kit **Brote** completo y stubs de Folio/Pulso (D13) | `src/core/library/own/parts.ts` · `src/core/library/own/index.ts` · `src/core/library/own/brote/**` · `src/core/library/own/folio/index.ts` (stub) · `src/core/library/own/pulso/index.ts` (stub) · `src/core/library/kits.ts` · `scripts/doc-to-kit.ts` · `tests/core/library/own/index.test.ts` · `tests/core/library/own/brote.test.ts` | lo de T1 | — | Brote con su inventario y demo; los tres ids en `KIT_IDS`; `tests/core/library/kits.test.ts` verde sin tocarlo |
| T2 | ux | Exportación por familia, RPC/MCP/guías y compilación real (D9, D12) | `src/core/export/exportReact.ts` · `src/core/export/exportHtml.ts` · `src/core/export/code.ts` · `src/server/api/rpc.ts` · `src/server/mcp.ts` · `src/server/api/guidelines.ts` · `src/server/agents/presence.ts` · `src/core/agents/settings.ts` · `skills/jav-design/SKILL.md` · `AGENTS.md` · `scripts/check-react-export.ts` · `tests/core/export/export.iconSets.test.ts` · `tests/core/export/phosphorNames.test.ts` · `tests/server/api/listIcons.test.ts` · `tests/core/agents/settings.test.ts` | `src/editor/**`, `src/core/library/**`, archivos de T1 | T1 | legacy byte a byte; `check-react-export` verde con las 3 familias y los 3 kits; `jav_list_icons` probado |
| T3 | ui | Canvas, selector, inspector, precarga al exportar, chequeo de bundle y capturas (D5, D8, D10, D11) | `src/editor/lib/canvasIcons.ts` · `src/editor/ui/IconGlyph.tsx` · `src/editor/features/canvas/NodeView.tsx` · `src/editor/features/libraries/iconPicker.ts` · `src/editor/features/libraries/IconGrid.tsx` · `src/editor/features/libraries/LibrariesPanel.tsx` · `src/editor/features/libraries/insert.ts` · `src/editor/features/inspector/Inspector.tsx` · `src/editor/features/code/CodePanel.tsx` · `src/editor/state/actions.ts` · `scripts/check-bundle.ts` · `scripts/ui-shots.ts` · `tsconfig.json` · `tests/architecture.test.ts` · `tests/editor/features/libraries/iconPicker.test.ts` · `tests/editor/lib/canvasIcons.test.ts` · `tests/scripts/checkBundle.test.ts` | `src/core/**`, `src/server/**` | T1 | `check-bundle` dentro de los topes; estados de `ui-shots` sin errores de JS |
| T4 | ui (core) | Kit **Folio** con Phosphor (D13) | `src/core/library/own/folio/**` · `tests/core/library/own/folio.test.ts` | todo lo demás | T1, T6 | inventario y demo de la spec; pruebas espejo |
| T5 | ui (core) | Kit **Pulso** con Material Symbols (D13) | `src/core/library/own/pulso/**` · `tests/core/library/own/pulso.test.ts` | todo lo demás | T1, T6 | inventario y demo de la spec; pruebas espejo |

`tsconfig.json` es de T1 en la fase A y de T3 en la B. Sin tareas `motion` (no hay movimiento nuevo) ni `security` (lo cubre D14 dentro de T1/T2).
**Fase A en paralelo: T1, T6 · Fase B en paralelo: T2, T3, T4, T5** (tras fusionar A). Al final, una sola pasada de `ui-shots` con los estados nuevos.

### Pruebas espejo (`node:test`)
- **T1** `tests/scripts/genIconSets.test.ts`: SVG sintéticos de Material y Phosphor → `d`; rechazo de `<circle>`, `style`, `href`, `on*` y de `d` con caracteres fuera del patrón; `lucideNodeToPaths` (círculo, elipse, rect con `rx`, línea, polilínea, polígono); `compactPath` (redondeo, `0.50` → `.5`, arcos intactos); `splitShards` respeta 48 KB y el orden. `iconSets.test.ts`: info de las tres familias; búsqueda de fragmento por `first`; `loadIconGlyph` real de `arrow-right` (Lucide, trazo), `arrow_forward` (Material) y `house` (Phosphor); canonicalización (`ArrowForward`, `arrow-forward`, `ArrowRightIcon`); inexistente → `null`; caché (dos llamadas, una carga); `preloadIconGlyphs` + resolutor con reserva; los nombres de los fragmentos de Lucide son exactamente `LUCIDE_ICONS`. `iconSets.size.test.ts`: topes de D5 sobre los archivos generados; ningún archivo fuera de `index.gen.ts` importa un fragmento o un catálogo. `iconRefs.test.ts`: instancias, overrides con `iconSet`, swaps; sin repetir. `icons.test.ts`: avisos de D7 (exactos) por familia, «Existe en …», vacío, Lucide igual que hoy. `schema.iconSet.test.ts`: enum, mensaje, override con `iconSet`, documento sin `iconSet` intacto.
- **T6** `own/index.test.ts`: `OWN_KITS` en orden, tras shadcn en `KIT_IDS`, prefijos de ids y de variables, `BUILT_IN` de `doc-to-kit` los incluye. `brote.test.ts`: fuentes exactas en el catálogo de Google con sus pesos, contraste de D13 en Claro y Oscuro (`contrastRatio`), `checkVariantSets`/`checkComponentProps` sin errores, 4 conjuntos con sus ejes y valores, propiedades de los tres tipos con `bind`, iconos existentes en Lucide, kit + demo < 1 500 nodos, `exportReact` de la demo con `export function BroteBoton({ variante = "primario", tamano = "md", etiqueta = "Empezar"` (nombre exacto que dé `pascal`).
- **T2** `export.iconSets.test.ts`: React con import de Phosphor ordenado y alias si choca, componente Material con su `d`, `SVGProps`, comentario de atribución; HTML con `<svg>` en línea y comentario en `<head>`; sin resolutor y con Material → error exacto; `legacy-exports.json` byte a byte; swap de un componente de icono Material. `phosphorNames.test.ts`: cada nombre de Phosphor tiene `<Pascal>Icon` en `@phosphor-icons/react`. `listIcons.test.ts`: orden exacto > prefijo > contiene, `limit` por familia, `matches`, `set` inválido, `query` de 65; `batch` con un Material inexistente devuelve el aviso de D7. `settings.test.ts`: `jav_list_icons` en `READ_TOOLS` y en lo que recibe el Crítico.
- **T3** `iconPicker.test.ts`: familia guardada (localStorage que lanza → Lucide), contadores y copy de «Sin coincidencias en Lucide.» / «En Material: 1 · En Phosphor: 1». `canvasIcons.test.ts`: `FALLBACK_GLYPH` válido con `ICON_PATH_PATTERN`; clave de caché por familia. `checkBundle.test.ts`: `bundleReport` con chunks sintéticos (grafo estático, gzip, módulos prohibidos, topes) → aprobado y suspensos con su motivo. `architecture.test.ts`: el editor no usa `import * as … from "lucide-react"` ni `lucide-react/dynamicIconImports`; nadie importa `@phosphor-icons/*` ni `@material-symbols/*` desde `src/`; solo `index.gen.ts` referencia fragmentos y catálogos, y solo con `import()`.
- **T4 / T5** `folio.test.ts` / `pulso.test.ts`: lo mismo que Brote con sus datos (fuentes, contraste de D13, conjuntos y propiedades del inventario, iconos existentes en Phosphor / Material con `ensureIconCatalogs()`, nodos < 1 500, export React de la demo con su función de botón).

### Estados de `scripts/ui-shots.ts` (T3; siembran por RPC en y = 46 000 con prefijo `shot-ico`, limpian al salir; `--port 4933`)
- `icons-picker`: Librerías › Iconos, familia Material, búsqueda «arrow».
- `icons-picker-phosphor`: familia Phosphor, sin búsqueda (primera página).
- `icons-picker-other`: familia Lucide, búsqueda «rocket launch» → «Sin coincidencias en Lucide.» con los botones de las otras familias.
- `icons-picker-narrow`: columna a 200 px, familia Material.
- `icons-canvas`: frame con tres filas (Lucide, Material, Phosphor) de 8 conceptos (casa, buscar, ajustes, usuario, corazón, estrella, campana, papelera) a 24 px, en Claro.
- `icons-inspector`: icono Phosphor `house` seleccionado (Familia en Phosphor).
- `icons-inspector-missing`: familia Material con nombre `arrow-right` → pista.
- `icons-export`: la pantalla de `icons-canvas` exportada a React y compilada con `buildReactProject`, junto a su `jav_screenshot`.
- `kit-list`: Librerías › Kits con Folio, Pulso y Brote.
- `kit-folio`, `kit-folio-dark`, `kit-pulso`, `kit-pulso-dark`, `kit-brote`, `kit-brote-dark`: documento desde el kit, demo encuadrada, en Claro y en Oscuro (`theme: {modo: "oscuro"}` en la demo).
- `kit-variants`: instancia de «Folio/Botón» seleccionada en la demo: secciones Variante y Propiedades del inspector.

## Criterios de aceptación
- [ ] `npm run typecheck && npm test` limpios (incluidas las pruebas espejo y `tests/architecture.test.ts`).
- [ ] `npx tsx scripts/gen-icon-sets.ts` es reproducible (dos ejecuciones = mismo diff vacío) y sin red.
- [ ] `npx tsx scripts/check-bundle.ts` aprueba los topes de D5 e imprime las cifras; **JS inicial ≤ 2 300 KB raw y ≤ 660 KB gzip** (hoy 2 906 / 795); 0 módulos de Phosphor/Material en el editor; fragmentos ≤ 48 KB.
- [ ] `npx tsx scripts/check-react-export.ts` compila de verdad la pantalla con las tres familias y las demos de Folio, Pulso y Brote.
- [ ] Documentos solo con Lucide: exportación byte a byte igual (`legacy-exports.json`) y canvas sin cambios visibles (`icons-canvas`, `libraries-icons`).
- [ ] Insertar, arrastrar y cambiar de familia desde el editor funciona (un lote cada gesto, ⌘Z lo deshace).
- [ ] `jav_list_icons` encuentra iconos de cada familia y un agente los usa con `iconSet`; los avisos de D7 salen exactos.
- [ ] Folio, Pulso y Brote aparecen tras shadcn/ui, se importan sin dependencias, cada uno < 1 500 nodos, sus conjuntos y propiedades pasan `checkVariantSets`/`checkComponentProps`, contraste ≥ 4,5:1 en los pares de D13 en Claro y Oscuro.
- [ ] Licencias copiadas en `src/core/render/iconsets/LICENSE-*.txt` y cabeceras con paquete, versión y licencia en cada generado.
- [ ] Capturas de los estados `icons-*` y `kit-*` sin errores de JS y revisadas.
- [ ] TASKS.md 5.4: las dos casillas marcadas con su commit; AGENTS.md con los comandos `gen-icon-sets` y `check-bundle`.

## Preguntas abiertas
(Ninguna bloquea: las decisiones están tomadas arriba.)
