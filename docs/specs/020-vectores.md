# 020 · Vectores: trazados, Pluma, formas y booleanas

Pedido: TASKS.md · Sprint 3 · 3.1 (`core` `editor` `export`): tipo `path` con puntos (suave o esquina) y regla de relleno; herramienta Pluma (P) con edición de puntos y manejadores, insertar y cortar segmentos; polígono y estrella; línea y flecha; operaciones booleanas (unir, restar, intersecar, excluir); exportación a SVG en línea en HTML y React; vectores editables por agentes (MCP/batch) con validación y límites.

Numeración: 017–019 están reservadas por otra rama; esta spec es la 020. Rama `sprint3`, worktree `~/.jav-design/factory/sprint3`.

Estado de partida (código leído el 2026-10-31 sobre `8f9dfdb`; capturas `design` e `inspector-frame` con `ui-shots --port 4821`):
- Modelo: `NodeType = frame|group|rect|ellipse|text|image|icon|instance` (`types.ts`); `NODE_TYPES` y `propsShape` en `schema.ts:209-266`; `parseNodeInput` solo deja `children` a frame/group; los grupos limitan sus claves con `GROUP_KEYS` (`group.ts`) y `applyOps` las comprueba en `update` (`assertGroupProps`) y normaliza al final del lote (`normalizeGroups`, `ops.ts:115`). La lista de tipos se repite en `documentDelta.ts:68`, `batchReport.ts:54`, `mcp.ts:184` (`jav_search_nodes`), `guidelines.ts:32`, `editor/lib/doc.ts` (`NODE_TYPE_LABEL`) y `LayersPanel.tsx` (`TypeIcon`).
- Render: `nodeStyle` (`core/render/style.ts`) pinta rect/elipse con CSS (fondo, `border-radius`, `box-shadow`); `nodeLayers` para rellenos en capas. Rotación y volteo con `transform` desde el centro (`transform.ts`); el tamaño (W/H) lo escriben redimensionar, Escala (`scale.ts`), restricciones (`constraints.ts`) y grupos sin conocer el tipo.
- Canvas: `Canvas.tsx` (685 l.) crea frame/rect/elipse/texto arrastrando (`newNode`, `kind: "create"`); el hit-test es por DOM (`idPath(document.elementFromPoint)` → `closest("[data-jav-id]")`); los previews de arrastre van por `store.patches`. Herramientas en `Toolbar.tsx` (8 botones, `aria-label` = nombre) y `TOOL_KEYS` de `App.tsx` (`v f r o t k i h`). P, L, ⌘E y ⌥⇧U/S/I/X están libres.
- Agentes: `jav_batch_design` enumera las ops en `mcp.ts:216`; `OPS_REFERENCE` y temas en `guidelines.ts`; `getNodes` devuelve los nodos enteros (`rpc.ts:375`).
- Dependencias: ninguna de geometría. `tests/architecture.test.ts` solo prohíbe en `core` `node:`, `react`, `ws` y `lucide-react`: un paquete npm puro es válido.

## Objetivo
Dibujar y editar formas libres como en Figma: trazar con la Pluma, ajustar puntos y curvas, crear polígonos, estrellas, líneas y flechas, y combinar formas con booleanas, con el mismo resultado en el canvas, la exportación HTML y la React + Tailwind v4, y con los agentes pudiendo crear y editar vectores por el MCP.

Fuera de alcance (con motivo):
- **Red de vectores** de Figma (un punto con más de dos segmentos). Usamos subtrayectos (como SVG): cubre Pluma, booleanas e iconos y es lo que la importación de SVG (3.2) necesitará.
- **Booleanas vivas** (nodo que recalcula). Son destructivas: resultado = un `path` nuevo, ⌘Z lo deshace (ver D6 y Preguntas abiertas 1).
- Lápiz a mano alzada, «Contorno a trazado» (stroke → fill), radio de esquina en trazados libres, borde interior/exterior en vectores (van centrados), degradados en el borde de un vector (usa su primer color), sombras interiores en vectores, imanes al editar puntos, pegar o importar SVG (3.2), máscaras (3.2).
- Tamaño «Ajustar»/«Llenar» en vectores: W/H siempre son números.

## Decisiones (tomadas; las reversibles están en Preguntas abiertas)

### D1 · Modelo de datos (`types.ts`, `schema.ts`, `core/model/vector.ts`)
Tres tipos nuevos: `path` (trazado libre, también líneas y flechas), `polygon` y `star` (paramétricos, como en Figma). Rect y elipse no cambian.

```ts
// types.ts (T1)
export type NodeType = "frame" | "group" | "rect" | "ellipse" | "text" | "image" | "icon" | "instance" | "path" | "polygon" | "star";

/** Punto de un subtrayecto, en las coordenadas de `viewBox`. Manejadores relativos al punto. */
export interface PathPoint {
  x: number;
  y: number;
  /** Manejador de entrada (hacia el punto anterior), relativo. Ausente o [0,0] = sin manejador. */
  in?: [number, number];
  /** Manejador de salida (hacia el siguiente), relativo. */
  out?: [number, number];
  /** "smooth": los dos manejadores son colineales (al mover uno, el otro gira). Ausente = "corner". */
  type?: "corner" | "smooth";
}
export interface SubPath {
  /** ≥ 2 puntos (1 se acepta al entrar y se descarta al normalizar). */
  points: PathPoint[];
  /** Cerrado: segmento del último al primero. Ausente = abierto. */
  closed?: boolean;
}
export type FillRule = "nonzero" | "evenodd";
export type StrokeCap = "butt" | "round" | "square";
export type StrokeJoin = "miter" | "round" | "bevel";
/** Remate de los extremos de un subtrayecto abierto. */
export type ArrowHead = "none" | "line" | "triangle" | "circle" | "diamond" | "bar";

// en NodeProps:
  /** Solo path. Geometría en coordenadas de `viewBox`. */
  paths?: SubPath[];
  /** Solo path. Ausente = "nonzero". */
  fillRule?: FillRule;
  /** Solo path: [minX, minY, ancho, alto] del sistema de `paths`; se estira a width × height. */
  viewBox?: [number, number, number, number];
  /** polygon: lados (3–60, ausente = 3) · star: puntas (3–60, ausente = 5). */
  pointCount?: number;
  /** Solo star: radio interior como fracción del exterior (0.01–1). Ausente = 0.382. */
  innerRadius?: number;
  /** path, polygon, star. Ausente = "butt". */
  strokeCap?: StrokeCap;
  /** path, polygon, star. Ausente = "miter". */
  strokeJoin?: StrokeJoin;
  /** Solo path: remates del primer y del último punto de cada subtrayecto abierto. Ausente = "none". */
  startArrow?: ArrowHead;
  endArrow?: ArrowHead;
```

**Por qué `viewBox`:** redimensionar, Escala, restricciones, grupos y voltear solo tocan `width`/`height`/`x`/`y` o el `transform`; con `viewBox` los puntos no se reescriben al estirar, así que todo el código de las specs 013–016 funciona sin cambios. El render mapea `viewBox` → caja en `core` (D3); el borde no se deforma (se calcula el `d` ya escalado, no se usa `preserveAspectRatio="none"`). Eje de tamaño 0 en `viewBox` (línea horizontal): ese eje solo se desplaza, no se escala (`scale = 1`).

**Forma canónica** (tras cada edición del editor y `normalizeVectors` al final de cada lote, D5): `viewBox` presente, `width`/`height` números. El editor, al editar puntos, «hornea» la geometría: puntos en px de la caja, `viewBox = [0, 0, w, h]` ajustado a los límites exactos de las curvas.

**Esquema (zod, T1)** — límites en `core/model/vector.ts`:
| Constante | Valor | Uso |
|---|---|---|
| `MAX_SUBPATHS` | 100 | subtrayectos por nodo |
| `MAX_PATH_POINTS` | 5000 | puntos por nodo (suma) |
| `MAX_COORD` | 100 000 | \|x\|, \|y\|, manejadores y `viewBox` |
| `MAX_PATH_DATA` | 200 000 | caracteres de un `d` de SVG (D5) |
| `MAX_POINT_COUNT` / `MIN_POINT_COUNT` | 60 / 3 | `pointCount` |
| `MAX_BOOLEAN_OPERANDS` | 32 | booleanas |
| `MAX_FLATTEN_VERTICES` | 50 000 | vértices aplanados en una booleana |

- `coord = z.number().finite().min(-MAX_COORD).max(MAX_COORD)`; `point = z.object({ x: coord, y: coord, in: z.tuple([coord, coord]).optional(), out: …, type: z.enum(["corner","smooth"]).optional() }).strict()`; `subpath = z.object({ points: z.array(point).min(1), closed: z.boolean().optional() }).strict()`; `paths = z.array(subpath).min(1).max(MAX_SUBPATHS)` + `refine` de la suma (mensaje «paths: máximo 5000 puntos por trazado (hay 6210)»). Nada de `$variables` en la geometría (números puros: no hay ruta a CSS).
- `viewBox`: tupla de 4 `coord`, ancho y alto ≥ 0. `pointCount`: entero 3–60. `innerRadius`: 0.01–1. Enums para `fillRule`, `strokeCap`, `strokeJoin`, `startArrow`, `endArrow`.
- **Claves por tipo** (`vectorPropProblem(type, props): string | null` en `vector.ts`, como `groupPropProblem`; la usan `parseNodeInput`, `update`, overrides y `repairDocument`):
  - Comunes a los tres: `name x y width height absolute constraintX constraintY minWidth maxWidth minHeight maxHeight visible locked opacity fill stroke shadow blur backdropBlur blendMode rotation flipX flipY strokeCap strokeJoin`.
  - `path` además: `paths fillRule viewBox startArrow endArrow`. `polygon`: `pointCount radius`. `star`: `pointCount innerRadius radius`.
  - `radius` en polygon/star: un solo valor (número o `$var`); una tupla → «un polygon admite un solo radio».
  - `width`/`height` en vectores: solo números → «width: un path necesita un número (no "fill" ni "hug")».
  - Claves de vector en otros tipos → «"paths" solo vale en nodos path» (y equivalentes).
  - `insert`/`replace` de un `path` sin `paths` → «un path necesita "paths"».
  - Mensaje de clave no admitida: «`<where>`: un star no admite "layout": los vectores no tienen auto layout ni hijos».
- `repairDocument`: borra las claves no admitidas y las anota en `dropped` (`p1.layout`); un `paths` inválido se borra (el nodo se pinta vacío).

### D2 · Geometría pura (`core/model/path.ts`, `core/model/shapes.ts`)
`path.ts` (T2), sin dependencias fuera de `types.ts`:
- `type Vec = { x: number; y: number }`; `interface Segment { p0: Vec; c1: Vec; c2: Vec; p1: Vec; sub: number; index: number }` (todo segmento es cúbico; una recta tiene `c1 = p0`, `c2 = p1`).
- `segmentsOf(sub: SubPath, subIndex: number): Segment[]` (incluye el de cierre si `closed`), `cubicAt(s, t)`, `tangentAt(s, t)`, `splitCubic(s, t): [Segment, Segment]` (de Casteljau), `subCubic(s, t0, t1)`, `cubicBounds(s)` (extremos exactos por raíces de la derivada), `pathBounds(paths): { x; y; w; h } | null`.
- `nearestOnPath(paths, p, maxDist): { sub; index; t; point; dist } | null` (muestreo + refinamiento Newton).
- `flattenCubic(s, tolerance): { p: Vec; t: number }[]` (subdivisión adaptativa por planitud; recta = sus dos extremos).
- `viewBoxMap(node): (p: Vec) => Vec` y su inversa: `viewBox` → px de la caja (`(p − min) · size / vbSize`, eje 0 → escala 1).
- `pathD(paths, map?): string`: `M`, `L` (si los dos manejadores son nulos), `C` y `Z`; números con `fmt` (≤ 2 decimales, sin exponente, sin `-0`). **Contrato de seguridad:** la salida cumple `/^[MLCZ0-9 .\-]*$/` (prueba); es lo único que llega a `path(...)` de CSS y al atributo `d`.
- `parsePathData(d: string): SubPath[]`: SVG completo (`M m L l H h V v C c S s Q q T t A a Z z`, números pegados `1-2`, `.5.5`, exponentes). `Q`/`T` → cúbica exacta; `A` → cúbicas de ≤ 90°. Infiere `type: "smooth"` si los manejadores son colineales (±0.5°). Errores en español con posición: «SVG inválido en la posición 34: se esperaba un número». Límite de longitud lo aplica quien llama.
- `roundTo2(paths)`: redondea a 2 decimales.

`shapes.ts` (T3), funciones puras en px de la caja:
- `polygonPaths(w, h, pointCount, radius)` y `starPaths(w, h, pointCount, innerRadius, radius)`: polígono regular en el círculo unidad con el primer vértice arriba y sentido horario, y luego **ajustado a la caja** (su AABB = `[0,0,w,h]`, como Figma: un triángulo llena el alto). Estrella: vértices alternos exterior/interior (`innerRadius · R`).
- `roundCorners(points, r)`: en cada vértice, corte `d = min(r / tan(θ/2), lado_anterior/2, lado_siguiente/2)` y arco cúbico (κ = 4/3·tan(φ/4)). `r = 0` → esquinas vivas.
- `rectPaths(w, h, radius: [n,n,n,n])` (radios recortados como CSS) y `ellipsePaths(w, h)` (4 cúbicas, κ = 0.5523).
- `arrowHead(kind, tip, dir, strokeWidth): { paths: SubPath[]; filled: boolean } | null`: tamaños proporcionales al grosor del borde (`line`: chevron de 4·sw de largo y 60°; `triangle`: 4·sw × 3.5·sw relleno; `circle`: Ø 3·sw; `diamond`: 3.5·sw; `bar`: 4·sw perpendicular). Con flecha, el trazo se acorta lo justo para que la punta no asome (`triangle`, `circle`, `diamond`).
- `vectorPaths(node, w, h, radius): SubPath[]` para path/polygon/star (path: `viewBoxMap`; los demás: generados) y `shapeOutline(node, w, h, radius)` que además acepta rect y elipse (lo usan las booleanas y «Convertir en trazado»).
- `toPathProps(node, w, h, radius): { type: "path"; paths; viewBox; fillRule }` (la conversión conserva el resto de claves que admite un path).

### D3 · Render (canvas y HTML: `core/render/vector.ts`, `style.ts`)
Relleno con `clip-path: path()` y borde con SVG:
- **Relleno**: un `div` hijo `position:absolute; inset:0` con el fondo de siempre (`fillCss`/capas de `paint.ts`: sólido, degradados lineal/radial/angular, imagen, fusión por capa) y `clip-path: path(<regla>, "<d>")`. Así los vectores heredan **toda** la pintura de la spec 012 sin traducirla a `<linearGradient>` (SVG no tiene degradado angular). Con modo capas (`nodeLayers`), cada capa lleva el mismo `clipPath`.
- **Borde**: un `<svg>` `position:absolute; inset:0; overflow:visible` con un `<path fill="none">` por borde visible, de abajo arriba, `stroke-width`, `stroke-linecap`, `stroke-linejoin`, `stroke-dasharray` (discontinuo `3w 2w`, punteado `0 2w` con `round`). Siempre centrado: `align` y `sides` se ignoran en vectores.
- **Remates**: `<path>` extra por remate (rellenos con el color del primer borde visible o con su trazo para `line`/`bar`). Sin borde visible, no hay remates.
- **Nodo** (`nodeStyle` con un vector): la caja de siempre (posición, tamaño, `transform`, opacidad, fusión, `isolation`) sin `background`, `border-radius`, `border` ni `box-shadow`; `overflow: visible`. Sombras exteriores visibles → `filter: drop-shadow(x y blur color)` (la extensión se ignora), seguidas del `blur(...)` de capa. `backdropBlur` → `backdrop-filter` en el `div` del relleno (recortado a la forma). Sombras interiores: no se pintan.
- `vectorRender(doc, node, modes): VectorRender` (`core/render/vector.ts`, T6):
  ```ts
  interface VectorRender {
    width: number; height: number;
    fill: Css | null;          // div del relleno con clipPath; null sin relleno visible
    layers: Css[] | null;      // modo capas, cada una con clipPath
    strokes: { d: string; color: string; width: number; cap: StrokeCap; join: StrokeJoin; dash?: string }[];
    arrows: { d: string; fill: string | null; stroke: string | null; width: number }[];
    hitWidth: number;          // ancho mayor de los bordes visibles (0 sin borde)
  }
  ```
  `d` y `clipPath` se construyen solo con `pathD` (D2). Colores con el formateador de siempre (`resolveColor`/variables por modos).
- `defaultSize(path|polygon|star)` = número (100 si faltara); `parentLayoutOf` sin cambios (los vectores no tienen hijos).
- **Exportación HTML** (`exportHtml.ts`): misma estructura: `<div style="caja"><div style="relleno;clip-path:path(evenodd,&quot;M…&quot;)"></div><svg width height viewBox="0 0 w h" style="position:absolute;inset:0;overflow:visible" fill="none" aria-hidden="true"><path d="…" stroke="…" …/></svg></div>` (atributos con `escapeHtml`).

### D4 · Exportación React (`exportReact.ts`)
- Caja: `box()` + `intrinsic()` de un vector: opacidad, fusión, `transformClasses`, `overflow-visible`, `drop-shadow-[…]` y `blur-[…]`; sin `bg-`, `rounded-`, `border` ni `shadow-`.
- Relleno: `<div className="absolute inset-0 {clases de relleno de siempre}" style={{ clipPath: "path(evenodd, \"M…\")" }} />` (el `style` en línea ya existe para valores de datos, `exportReact.ts:386`).
- Borde: `<svg className="absolute inset-0 overflow-visible" width={W} height={H} viewBox="0 0 W H" fill="none" aria-hidden="true"><path d="…" className="{this.color('stroke', c)}" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray="6 4" /></svg>`; remates con `this.color("fill", c)`. Los tokens salen como `var(--color-…)` igual que el resto.
- Sin vectores, salida byte a byte igual (`tests/fixtures/export/legacy-exports.json` sin regenerar). Hay que compilarlo de verdad (Vite + Tailwind v4) y compararlo con el canvas (`vector-export`).

### D5 · Lotes y agentes (`applyOps`, MCP, guías)
- **`paths` como `d`:** en `insert`, `replace`, `update` y overrides, `paths` acepta también una cadena SVG (≤ `MAX_PATH_DATA`), que se convierte con `parsePathData` antes de validar; se guarda siempre la forma estructurada. Es lo natural para un agente («dibuja este icono»).
- **`normalizeVectors(doc, changed, warnings)`** (`vector.ts`, al final del lote, **antes** de `normalizeGroups`), solo en los nodos tocados: subtrayectos de 1 punto fuera (aviso «path "x": se quitó un subtrayecto de un solo punto»; sin subtrayectos → error «un path necesita al menos un subtrayecto con 2 puntos»); `path` sin `viewBox` → `[0,0,width,height]` si los dos son números, si no `pathBounds`; `width`/`height` ausentes ← tamaño del `viewBox`; polygon/star sin tamaño → 100 × 100. Documentos sin vectores: no cambia nada.
- **Op nueva `boolean`** (contrato exacto):
  ```ts
  | { op: "boolean"; operation: "union" | "subtract" | "intersect" | "exclude"; ids: string[]; name?: string; as?: string }
  ```
  `ids` (2–32, admiten `@alias`) en orden indiferente (se usa el orden de apilado). Llama a `booleanNode` (D6) y, en la misma op, borra los operandos e inserta el resultado. Resumen del lote: «Unión de 3 capas → «Unión»». Errores = los de `booleanProblem` (D6) con el prefijo de la op.
- **Lectura para agentes** (`rpc.ts`, aditivo): `getNodes` sustituye `paths` por su `d` (`pathD`) cuando el nodo tiene más de 200 puntos y añade `"pathsFormat": "d"` en ese nodo, para no inundar el contexto; un agente puede devolverlo tal cual en `update`. `getState`/`searchNodes` no cambian.
- MCP (`mcp.ts`, aditivo): `"path" | "polygon" | "star"` en `jav_search_nodes.type`; `"boolean"` en el enum de ops de `jav_batch_design` y una línea en su descripción: «- Vectores: type "path" con paths (subtrayectos de puntos con manejadores, o un d de SVG), viewBox, fillRule, startArrow/endArrow; "polygon" (pointCount) y "star" (pointCount, innerRadius); op boolean {"op":"boolean","operation":"union","ids":["a","b"]}. Guía: jav_get_guidelines("vectors").».
- Guías (`guidelines.ts`, aditivo): «Tipos de nodo» con los tres nuevos; una entrada en `OPS_REFERENCE` para `boolean`; tema nuevo `vectors` (modelo, `viewBox`, `d` aceptado, línea/flecha = path abierto con borde, booleanas destructivas y sus restricciones, límites, «no inventes miles de puntos: usa curvas»). No se toca el bloque de agentes del chat.

### D6 · Booleanas (`core/operations/boolean.ts`, `core/operations/clip.ts`)
**Destructivas**: el resultado es un `path` nuevo; los operandos se borran en el mismo lote (⌘Z los devuelve).

**Librería: `polygon-clipping@0.15.7`** (MIT, JS puro ESM, deps `robust-predicates` y `splaytree`, ~350 KB desempaquetado), versión exacta en `package.json`, detrás de un adaptador `clip.ts` (`clip(op, a, b): MultiPolygon`) para poder cambiarla tocando un archivo. Evaluadas:
| Opción | Por qué no / por qué sí |
|---|---|
| paper.js 0.16 | Booleanas sobre béziers (conserva curvas), pero 8,5 MB, estado global (`PaperScope`) y supone `window`/canvas: no encaja en `core` puro. |
| Bézier propio | Intersecciones curva-curva y casos degenerados: frágil y caro de mantener. |
| martinez-polygon-clipping 0.9 | Retomado en 2026, pero el fork `polygon-clipping` nació para corregir sus fallos en casos degenerados. |
| clipper2-js 1.2 | Muy robusto (enteros), pero licencia Boost, 1,8 MB y sin mantenimiento desde 2024; alternativa si `polygon-clipping` falla en pruebas. |
| **polygon-clipping** | Pequeño, sin nativos, predicados robustos, suite de pruebas amplia; estable aunque sin publicaciones desde 2023. |

Algoritmo (`booleanNode(doc, ids, operation): { parentId: string | null; page: string; index: number; node: NodeInput }`):
1. `booleanProblem(doc, ids): string | null` (lo usan el menú, la barra del Inspector y la op), en este orden: menos de 2 → «Elige al menos dos formas»; más de 32 → «Como mucho 32 formas a la vez»; dentro de una instancia (`a/b`) → «Es parte de una instancia: desvincúlala para combinar formas»; un tipo que no sea rect/ellipse/polygon/star/path → «Solo formas: rectángulos, elipses, polígonos, estrellas y trazados»; padres distintos → «Elige capas del mismo contenedor»; alguna no libre (`isFreeChild`) → «En un auto layout, las formas deben tener posición absoluta»; alguna bloqueada → «Hay capas bloqueadas».
2. Contorno de cada operando con `shapeOutline` (subtrayectos abiertos se cierran), transformado al espacio del padre (`x`, `y`, `nodeMatrix` desde el centro: afín, exacto en béziers). El borde no cuenta (como Figma).
3. Aplanado con `flattenCubic` (tolerancia 0.25 px) guardando por vértice `(operando, segmento, t)`; tope `MAX_FLATTEN_VERTICES` → «Formas demasiado complejas para combinarlas (más de 50 000 vértices)». Región de cada operando: unión de sus anillos (`nonzero`) o XOR (`evenodd`).
4. Operación por orden de apilado (índice menor = abajo): unir = `union(todas)`; intersecar = `intersection(todas)`; excluir = `xor(todas)`; restar = `difference(la de abajo, resto)`.
5. **Reconstrucción de curvas:** cada vértice del resultado se busca (clave redondeada a 1e-4) en la tabla del paso 3; una racha de vértices del mismo segmento original se sustituye por `subCubic(t0, t1)`; los demás tramos son rectas; las intersecciones son esquinas; se quitan puntos colineales. Así un círculo unido conserva sus curvas y sus puntos editables, no 100 vértices.
6. Resultado: anillos cerrados, `fillRule: "evenodd"`, `rebasePath` a sus límites (sin rotación), redondeado a 2 decimales. Más de `MAX_PATH_POINTS` → «El resultado tiene demasiados puntos (6210; máximo 5000)». Vacío → «La intersección está vacía: las formas no se tocan» / «La resta lo borra todo» / «El resultado está vacío».
7. Estilo del operando **de abajo** (la base en «Restar»): `fill`, `stroke`, `shadow`, `blur`, `backdropBlur`, `blendMode`, `opacity`, `strokeCap`, `strokeJoin`; `constraintX/Y` y `absolute` también. Nombre «Unión», «Resta», «Intersección», «Exclusión» (o `name`). Se inserta en el índice del operando de arriba (ya sin los operandos).

### D7 · Edición de puntos pura (`core/operations/pathEdit.ts`)
Funciones puras sobre `SubPath[]` en px de la caja (T8); `PointRef = { sub: number; point: number }`:
- `movePoints(paths, refs, dx, dy)` (con sus manejadores), `moveHandle(paths, ref, which: "in" | "out", to, breakSmooth)`: si el punto es `smooth` y no se rompe, el opuesto gira para seguir colineal y conserva su longitud; `breakSmooth` (⌥) lo pasa a `corner` y mueve solo ese.
- `toggleSmooth(paths, ref)`: esquina → suave con manejadores tangentes (dirección vecino anterior → siguiente, longitud 1/3 de la distancia a cada vecino); suave → esquina sin manejadores.
- `insertPoint(paths, sub, index, t)`: parte el segmento con de Casteljau (la forma no cambia); el punto nuevo es `smooth` si el segmento era curvo.
- `cutSegment(paths, sub, index)`: subtrayecto cerrado → abierto empezando tras el corte; abierto → dos subtrayectos (los de 1 punto se descartan).
- `deletePoints(paths, refs)`: une los vecinos conservando sus manejadores; subtrayecto con < 2 puntos fuera; devuelve `[]` si no queda nada (el editor borra el nodo).
- `appendPoint(paths, sub, atStart, point)`, `closeSubpath(paths, sub)`, `addSubpath(paths, point)` (Pluma dentro de edición).
- **`rebasePath(node, paths): Partial<NodeProps>`**: recalcula límites (`pathBounds`) y devuelve `{ paths (desplazados), viewBox: [0,0,w,h], width, height, x?, y? }` sin que nada salte en pantalla, también girado o volteado: con `b` = esquina de los límites nuevos en la caja vieja, `c`/`c′` centros viejo/nuevo y `M = nodeMatrix(node)`: `pos′ = pos + c − c′ + M·(b + c′ − c)` (sin giro: `pos + b`). `x`/`y` solo si el nodo es libre; en el flujo de un auto layout solo cambia el tamaño. Valores a 2 decimales.

### D8 · Herramientas y barra (editor)
- `Tool` gana `"pen" | "line" | "arrow" | "polygon" | "star"`. `store.lastShape: ShapeTool` (`"rect" | "line" | "arrow" | "ellipse" | "polygon" | "star"`, por defecto `"rect"`, guardada en `localStorage` `jav.lastShape`).
- Barra (de izquierda a derecha): Seleccionar · Frame · **Formas** · **Pluma** · Texto · Escala · Interactuar · Mano.
  - **Formas** = botón dividido: el principal es la última forma usada (`aria-label` = su nombre, «Rectángulo» por defecto, así los selectores de `ui-shots` siguen valiendo; `aria-keyshortcuts` de esa forma; `aria-pressed` si la herramienta activa es cualquier forma) + chevron `aria-label="Más formas"` `aria-haspopup="menu"` que abre un `Popover` `role="menu"` `side="top"` con `menuitemradio`: Rectángulo `R` · Línea `L` · Flecha `⇧L` · Elipse `O` · Polígono · Estrella (iconos `Square`, `Slash`, `MoveUpRight`, `Circle`, `Pentagon`, `Star`). Elegir activa la herramienta y la recuerda como última.
  - **Pluma** `PenTool`, `aria-keyshortcuts="P"`.
- Atajos: `P` Pluma, `L` Línea, `⇧L` Flecha (por `e.code === "KeyL"`), `R`/`O` siguen. Elegir una forma por atajo también la recuerda.

### D9 · Dibujar formas (Canvas)
- Polígono y estrella: arrastrar como un rectángulo (Mayús = proporción 1:1, ⌥ desde el centro como hoy); clic sin arrastrar = 100 × 100 centrado en el clic. Nodos: `{ type: "polygon", name: "Polígono", pointCount: 3, fill: v("jav.violet.soft", "#ECE9FF") }`, `{ type: "star", name: "Estrella", pointCount: 5, innerRadius: 0.382, fill: … }`.
- Línea y flecha: arrastrar del inicio al fin (Mayús = múltiplos de 45°); clic sin arrastrar = 100 px horizontal. Durante el arrastre la vista previa es una línea `stroke-accent` de 1 px (no la caja). Nodo: `{ type: "path", name: "Línea" | "Flecha", paths: [{ points: [inicio, fin] }], stroke: { color: v("jav.ink", "#14131A"), width: 2 }, strokeCap: "round", endArrow?: "line" }` con `viewBox`/tamaño por `rebasePath` (un eje puede medir 0).
- Padre y posición como el resto de herramientas de dibujo (frame bajo el puntero, coordenadas de contenido de la spec 017). Dentro de un auto layout, el vector entra con `absolute: true` donde se dibujó. Tras crear: seleccionado y herramienta Seleccionar. Lote «Crear».

### D10 · Pluma (P)
Borrador **local** hasta terminar (un solo lote «Trazado», un solo ⌘Z):
- Clic = punto esquina. Pulsar y arrastrar (≥ 3 px de pantalla) = punto suave con `out` = arrastre e `in` = −arrastre; con ⌥ durante el arrastre solo cambia `out` (esquina con un manejador). Mayús restringe a 45° el punto respecto al anterior (o el manejador).
- Vista previa: tramo elástico del último punto al puntero (1 px `accent` al 60 %), lo ya trazado a 1.5 px `accent`, puntos y manejadores como en edición (D11).
- Clic sobre el primer punto (radio 8 px de pantalla) con ≥ 2 puntos: cierra y termina (con arrastre, ajusta su manejador de entrada).
- Enter o «Terminar»: termina abierto (≥ 2 puntos). Esc: con borrador ≥ 2 puntos termina abierto; con < 2 lo descarta y sigue en Pluma; sin borrador vuelve a Seleccionar. ⌘Z o ⌫ durante el borrador quitan el último punto (no tocan el historial); sin borrador, ⌘Z es el deshacer de siempre.
- Cambiar de herramienta, de página o perder la conexión con un borrador de ≥ 2 puntos lo termina; con < 2 lo descarta.
- Al terminar: `insert` de `{ type: "path", name: "Trazado", paths, stroke: { color: v("jav.ink","#14131A"), width: 2 }, strokeJoin: "round", strokeCap: "round" }` + `rebasePath`, en el padre del primer clic (`absolute: true` si es un auto layout); queda seleccionado y la herramienta pasa a Seleccionar.
- **`PenBar`** arriba centrada (como `InteractBar`): `PenTool` 13 `text-accent-soft` + «Pluma» + pista 11 px `text-muted` «Clic añade un punto; arrastra para curvar.» (oculta bajo 420 px) + «Terminar» `h-7` (`aria-keyshortcuts="Enter"`, deshabilitado con `data-tip` «Añade al menos dos puntos») + «Cancelar» (`aria-keyshortcuts="Escape"`, descarta el borrador y vuelve a Seleccionar).

### D11 · Modo edición de puntos
- **Entrar**: Enter o doble clic sobre un path/polígono/estrella/rect/elipse (uno, no bloqueado, no dentro de una instancia), «Editar puntos» del menú contextual o del Inspector. Un rect/elipse/polígono/estrella **no se convierte al entrar**: la capa muestra sus puntos (`shapeOutline`) y la primera edición envía en el mismo lote `replace` → path (mismo id y estilo) + la geometría. Entrar y salir sin editar no cambia nada.
- **Ver**: la caja y los tiradores normales desaparecen; contorno de todos los tramos 1 px `accent`; puntos círculos de 7 px `bg-white border-[1.5px] border-accent` (seleccionado: `bg-accent`); manejadores del punto seleccionado y de sus vecinos: línea 1 px `accent` + círculo 5 px. Todo en un `svg` de pantalla, sin transiciones.
- **Mover** (sub-modo por defecto, V):
  - Clic en punto: lo selecciona (Mayús alterna). Arrastrar: mueve los seleccionados con sus manejadores (Mayús: solo un eje). Flechas: 1 px (Mayús 10). ⌘A: todos los puntos.
  - Arrastrar un manejador: D7 (`smooth` mantiene colineal; ⌥ lo rompe).
  - Doble clic en un punto: esquina ↔ suave.
  - Puntero sobre un tramo (≤ 6 px de pantalla): punto fantasma en el lugar más cercano; **clic inserta un punto** ahí (seleccionado; si se arrastra sin soltar, se mueve en el mismo lote). **⌥ + clic corta el tramo** (al pasar con ⌥ el tramo se pinta en `danger` 2 px y el cursor es `crosshair`).
  - Supr/⌫: borra los puntos seleccionados (D7); si no queda nada, borra la capa y sale del modo.
- **Pluma dentro del modo** (P): con un extremo de un subtrayecto abierto seleccionado, clic añade un punto a continuación (clic/arrastre como D10); clic en el otro extremo lo cierra; sin extremo seleccionado, el clic empieza un subtrayecto nuevo en la misma capa. Cada punto añadido es un lote.
- **Salir**: Esc con puntos seleccionados → deselecciona; Esc sin selección (o en Pluma → vuelve a Mover primero) → sale. Enter o «Hecho» salen. Clic en el lienzo fuera del contorno sale y vuelve a la selección normal (la capa sigue seleccionada). Cambiar de herramienta, de selección o de página sale. Si un agente borra la capa o cambia su tipo, sale; si cambia sus `paths`, los índices seleccionados se recortan.
- **Un gesto = un lote «Editar trazado»** con `update` (`rebasePath`), vista previa por `store.patches` mientras se arrastra; un clic sin mover no envía nada.
- Rotados y volteados: la capa mapea pantalla ↔ caja con su matriz (`orientedRect`) y `rebasePath` compensa: nada salta.
- **`PathEditBar`** arriba centrada: `PenTool` 13 `text-accent-soft` + «Editar trazado» 12 px 500 + `Segmented` de iconos `label="Herramienta de edición"` (Mover `MousePointer2` V · Pluma `PenTool` P) + pista 11 px `text-muted` «Doble clic en un punto: curva o esquina. ⌥ clic en un tramo: cortar.» (`Alt` fuera de Mac; oculta bajo 560 px) + «Hecho» `h-7` (`aria-keyshortcuts="Enter"`, `data-tip` «Salir de la edición»). `role="status"` `sr-only` que anuncia «Editando trazado. Esc para salir.», «Punto insertado», «Tramo cortado», «3 puntos borrados».
- **Teclado y capas**: `PathEditLayer` y `PenLayer` escuchan `keydown` en `window` en **captura** y hacen `preventDefault` + `stopPropagation` de lo que usan (Enter, Esc, Supr, ⌫, flechas, ⌘A, ⌘Z en el borrador, V, P), así `App.tsx` (que ya respeta `defaultPrevented`) no las ve. Las capas son `div` a toda la superficie del canvas que reciben el puntero (sin `data-jav-ignore`; hacen `stopPropagation` solo de lo que manejan): la rueda, el botón central y Espacio + arrastrar siguen llegando al lienzo (mientras Espacio está pulsado la capa pasa a `pointer-events: none`).

### D12 · Hit-test de vectores (canvas)
- El `div` del nodo vector lleva `pointer-events: none` (también como hijo de un grupo); el `div` del relleno capta el puntero solo dentro de la forma (el `clip-path` recorta el hit-test en Chromium); el `svg` lleva `pointer-events: none` salvo un `<path>` invisible por subtrayecto (`stroke="transparent"`, `pointer-events: stroke`, `stroke-width: max(<hitWidth>px, calc(8px / var(--jav-zoom, 1)))`). Resultado: un clic en la caja fuera de la forma atraviesa la capa (como Figma) y una línea de 1 px se puede pulsar a cualquier zoom.
- `Canvas.tsx` pone `--jav-zoom` en el mundo (`[data-jav-world]`) con el zoom de la cámara.
  - Actualización (rendimiento, 2026-12-07): `--jav-zoom` lo pone `canvas/hitZoom.ts` solo en `[data-jav-hit]` y por escalones de √2 redondeados hacia abajo (`hitZoomStep`): el trazo mide entre 8 y 8√2 ≈ 11,3 px de pantalla, nunca menos de 8 (`docs/perf/LOWZOOM-PAINT.md`).
  - Decisión pendiente (2026-12-07): quitar el `<svg>` en formas cerradas rellenas sin borde ahorra ~10 % con todo encajado, pero pierde la tolerancia exterior del borde (un clic a 3 px fuera ya no selecciona). No se ha cambiado; `ui-shots --states vector-hit` lo fija (`docs/perf/VECTOR-SVG.md`).
- El recuadro de selección, los imanes, alinear y la caja de selección siguen usando la caja del nodo.

### D13 · Inspector
- Título por tipo: «Trazado», «Polígono», «Estrella» (`NODE_TYPE_LABEL`). Capas: iconos `Spline` (path), `Pentagon`, `Star`.
- «Posición y tamaño»: W/H con `NumberInput` (sin «Ajustar»/«Llenar»); rotación y voltear como siempre.
- Sección nueva (`VectorSection.tsx`, tras «Posición y tamaño»):
  - Polígono: título «Polígono», `Field` «Lados» (`NumberInput` 3–60, `title` «Entre 3 y 60»).
  - Estrella: título «Estrella», «Puntas» (3–60) y «Radio interior» (%, 1–100, guarda `innerRadius`).
  - Trazado: título «Trazado», resumen 11 px `text-muted tabular-nums` «2 subtrayectos · 14 puntos», `Segmented` `label="Regla de relleno"` «Distinto de cero» / «Par-impar» (`title` «Cómo se rellenan las zonas donde el trazado se cruza consigo mismo»), y botón «Editar puntos» (`PenTool` 13, `h-7 bg-field`, `aria-keyshortcuts="Enter"`). Polígono y estrella también llevan «Editar puntos» (nota 11 px `text-muted` «Al editar puntos se convierte en trazado.»).
  - Extremos (solo trazados con algún subtrayecto abierto): `Grid` con `SelectInput` `label="Inicio"` y `label="Fin"` (Ninguno · Línea · Triángulo · Círculo · Rombo · Barra), y `SelectInput` «Terminación» (Plana · Redonda · Cuadrada) y «Uniones» (Inglete · Redonda · Biselada; esta también en polígono y estrella). Con remate y sin borde visible, nota «Añade un borde para ver los extremos.».
- «Apariencia»: «Radio» en polígono y estrella sin «Esquinas independientes»; en trazados no aparece.
- «Borde» en vectores: «Posición del borde» con Interior/Exterior bloqueados («Los vectores llevan el borde centrado»; el valor mostrado es «Centro»), «Lados del borde» deshabilitado («Los vectores no tienen lados»).
- «Efectos» en vectores: «Sombra interior» bloqueada en el menú de tipo («Las sombras interiores no se aplican a vectores»); la sombra sin «Extensión» (campo deshabilitado con «La sombra de un vector sigue su forma: sin extensión»).
- Selección múltiple con ≥ 2 formas: fila «Combinar» (`BooleanRow.tsx`) bajo `AlignRow`, `role="group" aria-label="Combinar formas"`: cuatro botones de icono `size-7` (`SquaresUnite` «Unir selección» ⌥⇧U, `SquaresSubtract` «Restar selección» ⌥⇧S, `SquaresIntersect` «Intersecar selección» ⌥⇧I, `SquaresExclude` «Excluir selección» ⌥⇧X), deshabilitados con el motivo de `booleanProblem` en `data-tip`.
- Cada cambio es un lote con el nombre de la sección («Polígono», «Estrella», «Trazado», «Extremos»).

### D14 · Menú contextual y atajos
- Sección nueva tras «Agrupar…»: con una sola capa vectorizable, «Editar puntos» (Enter) y, si no es un path, «Convertir en trazado» (⌘E; lote «Convertir en trazado»: `replace` con `toPathProps`, mismo id y estilo). Con ≥ 2 capas: «Unir selección» ⌥⇧U, «Restar selección» ⌥⇧S, «Intersecar selección» ⌥⇧I, «Excluir selección» ⌥⇧X, deshabilitadas con el motivo de `booleanProblem`. Con 1 capa no vectorizable o 1 sola capa, no hay booleanas.
- Atajos por `e.code` (⌥ cambia `e.key` en Mac): `Alt+Shift+KeyU/S/I/X` → booleanas (con motivo en un toast si no se puede: «No se puede unir: Elige capas del mismo contenedor»), `Meta+KeyE` → convertir. Tras una booleana queda seleccionado el resultado (el `created` del lote).
- `ShortcutsDialog`: en Herramientas «Pluma» P y «Línea · flecha» L ⇧L; en Edición «Editar puntos» Enter, «Convertir en trazado» ⌘E, «Unir · restar · intersecar · excluir» ⌥⇧U ⌥⇧S ⌥⇧I ⌥⇧X; nueva sección «Editar trazado»: «Curva ↔ esquina» Doble clic, «Insertar punto» Clic en un tramo, «Cortar tramo» ⌥ clic, «Romper simetría del manejador» ⌥ al arrastrar.

## Experiencia
1. La persona pulsa **P**, aparece «Pluma» arriba. Clic, clic, arrastra para una curva, clic en el primer punto: el trazado se cierra, queda seleccionado y vuelve Seleccionar. ⌘Z lo quita entero.
2. Con el trazado seleccionado pulsa **Enter**: «Editar trazado». Arrastra un punto, doble clic en otro para suavizarlo, clic en un tramo para insertar un punto, ⌥ clic para cortar. Cada gesto se deshace por separado. Esc (dos veces) o «Hecho» vuelve.
3. Abre el chevron de **Formas**, elige «Estrella», la arrastra con Mayús. En el Inspector cambia «Puntas» a 6 y «Radio interior» a 50 %.
4. Pulsa **⇧L**, arrastra una flecha; en «Extremos» cambia «Fin» a «Triángulo».
5. Selecciona un círculo y un rectángulo, ⌥⇧S: «Resta» con la forma del rectángulo mordido por el círculo y su color. ⌘Z devuelve las dos capas.
6. Un agente escribe `{"op":"insert","node":{"type":"path","width":24,"height":24,"paths":"M12 2 L22 22 L2 22 Z","fill":"$jav.coral"}}`: el triángulo aparece en vivo; luego `{"op":"boolean","operation":"union","ids":["t1","c1"]}`.
7. «Exportar React» de un frame con vectores: el JSX lleva `<svg>` y el relleno recortado; compilado con Tailwind v4 se ve igual que el canvas.

## Estados
- **Vacío**: sin vectores, nada cambia (instantáneas legacy intactas, ninguna op al seleccionar). Pluma sin puntos: solo la `PenBar`. Trazado sin borde ni relleno: invisible, pero seleccionable desde Capas; su contorno se ve en edición.
- **Cargando / sin conexión**: Pluma y edición funcionan en local; al terminar, el lote sale con el resto (como cualquier op). Sin conexión las barras bajan a `top-11` como `InteractBar`.
- **Error**: una booleana o un `d` inválido del agente devuelven el mensaje de D5/D6 por `showError` («Error · La intersección está vacía: las formas no se tocan»); nada cambia.
- **Lleno / desbordado**: trazado de 5000 puntos editable (el contorno se pinta en un solo `path`; los círculos de puntos solo para el subtrayecto con puntos seleccionados y sus manejadores cuando hay > 500 puntos); menú de Formas a 320 px de canvas sin cortarse; `PathEditBar` y `PenBar` recortan la pista antes que los botones.
- **Anchos mínimos**: Inspector a 320 px (Extremos en dos columnas, nada se recorta); canvas de 400 px (barra de herramientas con Formas y Pluma sin desbordar).
- **Reduced motion**: las barras entran sin animación; nada se anima en el canvas.

## Diseño visual y movimiento
- Tokens existentes, sin colores nuevos: contornos, puntos y manejadores `accent` (en SVG con `var(--color-accent)`), punto seleccionado relleno `accent`, tramo a cortar `danger`, fondo de puntos `white` (como los tiradores). Barras: misma forma que `InteractBar` (`rounded-lg border border-line bg-panel/95 p-1 pl-2.5 shadow-2xl shadow-black/40 backdrop-blur`, `absolute inset-x-0 top-3`, `data-jav-ignore` solo en la barra).
- Menú de Formas: `Popover` `role="menu"` `side="top"` `animate-pop-in origin-bottom-left`, filas `h-7` con icono 14 + nombre 12 px + chip de atajo 11 px `text-muted`, activa con `Check` 12 `text-accent-soft`. Chevron `h-8 w-4` `ChevronUp` 10 `text-muted hover:text-fg`.
- Movimiento (jav-motion): `PenBar`/`PathEditBar` `animate-fade-in motion-reduce:animate-none`, salida instantánea; hover de botones `transition-colors duration-150 motion-reduce:transition-none`. **Nada** se anima en el canvas: puntos, manejadores, tramo elástico y vista previa siguen al puntero 1:1.

## Técnico

### Núcleo (`src/core`, puro)
- Nuevos: `model/path.ts` (D2), `model/shapes.ts` (D2), `model/vector.ts` (D1, D5), `render/vector.ts` (D3), `operations/boolean.ts` + `operations/clip.ts` (D6), `operations/pathEdit.ts` (D7).
- Cambian: `model/types.ts`, `model/schema.ts`, `operations/ops.ts`, `operations/batchReport.ts` (etiquetas «trazado», «polígono», «estrella» y resumen de `boolean`), `operations/documentDelta.ts` (tipos), `render/style.ts`, `export/exportHtml.ts`, `export/exportReact.ts`.
- Sin cambios: `scale.ts`, `constraints.ts`, `group.ts`, `transform.ts`, `flip.ts` (el `viewBox` lo hace innecesario; hay pruebas que lo comprueban).
- Dependencia nueva: `polygon-clipping@0.15.7` exacta en `dependencies` (corre en el servidor; el editor la arrastra solo si importa valores de `ops.ts`: usar `import type` donde baste).

### Servidor (aditivo y acotado)
- `api/rpc.ts`: solo la vista de `getNodes` (D5), ≤ 15 líneas.
- `mcp.ts`: tres valores en un enum, `"boolean"` en el de ops y una línea de descripción. `api/guidelines.ts`: línea de tipos, entrada de `OPS_REFERENCE` y tema `vectors` (al final del objeto `GUIDELINES`).
- **No se tocan**: `src/server/agents/**`, `src/editor/features/agent/**`, `src/core/agents/**`, ni el bloque de agentes del chat de `mcp.ts` y `guidelines.ts` (roles, `ux`, `critique`, permisos).

### Editor
- `state/store.ts` (herramientas, `lastShape`, `pathEdit: { id: string; points: PointRef[]; mode: "move" | "pen" } | null`, `setPathEdit`; `setTool`/`setSelection`/`setPageId` salen del modo), `state/vectorActions.ts` (nuevo: `booleanSelection(operation)`, `flattenSelection()`, `enterPathEdit(id?)`, `exitPathEdit()`).
- `features/canvas`: `Toolbar.tsx`, `Canvas.tsx` (creación de formas nuevas, `--jav-zoom`, monta `PenLayer`; ≤ 40 líneas netas), `NodeView.tsx` (render de vectores, D3/D12), `penModel.ts` + `PenLayer.tsx` + `PenBar.tsx` (nuevos), `pathEditModel.ts` + `PathEditLayer.tsx` + `PathEditBar.tsx` (nuevos), `Overlay.tsx` (oculta caja/tiradores de la capa en edición y monta `PathEditLayer`), `contextMenuModel.ts`, `ContextMenu.tsx`.
- `features/inspector`: `Inspector.tsx`, `VectorSection.tsx` + `vectorModel.ts` (nuevos), `AppearanceSection.tsx`, `StrokeSection.tsx`, `EffectsSection.tsx`, `MultiInspector.tsx`, `BooleanRow.tsx` (nuevo). `features/layers/LayersPanel.tsx`, `lib/doc.ts`.
- `app/App.tsx`, `app/ShortcutsDialog.tsx`.

### Seguridad (jav-security)
- **Inyección**: la geometría son números validados por zod; el único texto que llega a CSS (`clip-path: path("…")`), al atributo `d` y al TSX sale de `pathD`, con alfabeto `[MLCZ0-9 .-]` probado. Un `d` del agente se **parsea** y nunca se reenvía tal cual. Colores de borde/remate con `resolveColor` y, en TSX, con el `color()` de siempre.
- **DoS**: `MAX_PATH_DATA`, `MAX_PATH_POINTS`, `MAX_SUBPATHS`, `MAX_COORD`, `MAX_BOOLEAN_OPERANDS`, `MAX_FLATTEN_VERTICES` y el tope de 2000 nodos/40 ops por lote; `parsePathData` es lineal y sin regex con retroceso; booleanas solo en el servidor y dentro del lote atómico.
- **Validación**: claves por tipo en `parseNodeInput`, `update`, overrides, `repairDocument` y `validateDocument`; `boolean` con `ids` resueltos por `ref` y `booleanProblem`.
- **Dependencias**: `polygon-clipping` y sus dos dependencias fijadas; `npm audit --omit=dev` limpio.
- Sin endpoints, mensajes WS, procesos ni escritura a disco nuevos.

### Rendimiento
- `vectorRender`/`pathD` memorizados por objeto de nodo en `NodeView` (`useMemo([n, modes])`); el arrastre en edición solo re-renderiza la capa editada (vía `patches[id]`).
- `nearestOnPath` en hover con muestreo acotado (≤ 16 muestras por segmento, solo segmentos cuya AABB está a ≤ 8 px).
- Objetivo: arrastrar un punto de un trazado de 5000 puntos ≤ 16 ms por evento (`vector-perf`).

## Tareas
Roles constructores `ui`, `ux`, `motion`; revisión `security`. Cada archivo pertenece a una sola tarea por fase. Los archivos compartidos (`schema.ts`, `vector.ts`, `store.ts`, `Canvas.tsx`, `Overlay.tsx`, `App.tsx`) tienen dueño explícito por fase. Las pruebas van en la ruta espejo de `tests/`.

| Id | Fase | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|---|
| T1 | A | ui | Modelo: tipos de D1, `NODE_TYPES`, `propsShape` (claves nuevas), `vectorPropProblem`, límites `MAX_*`, `parseNodeInput`/`repairDocument`/`validateDocument` con claves por tipo, tipos del delta | `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/core/model/vector.ts` (nuevo), `src/core/operations/documentDelta.ts`, `tests/core/model/vector.test.ts` (nuevo), `tests/core/model/schema.test.ts` | — |
| T2 | A | ui | Geometría de béziers, `pathD`, `parsePathData`, `viewBoxMap` (D2 · path.ts). Usa los tipos de D1 tal cual (los añade T1) | `src/core/model/path.ts` (nuevo), `tests/core/model/path.test.ts` (nuevo) | — |
| T3 | A | ui | Formas: polígono, estrella, esquinas redondeadas, rect/elipse, remates, `vectorPaths`, `shapeOutline`, `toPathProps` (D2 · shapes.ts) | `src/core/model/shapes.ts` (nuevo), `tests/core/model/shapes.test.ts` (nuevo) | — |
| T4 | A | ux | Agentes: tema `vectors`, línea de tipos, `OPS_REFERENCE` de `boolean`; MCP: enums y descripción; skill pública (D5). Solo aditivo | `src/server/api/guidelines.ts`, `src/server/mcp.ts`, `skills/jav-design/SKILL.md` | — |
| T5 | B | ui | Booleanas: `booleanProblem`, `booleanNode`, reconstrucción de curvas, adaptador `clip.ts`, dependencia fijada (D6) | `src/core/operations/boolean.ts` (nuevo), `src/core/operations/clip.ts` (nuevo), `package.json`, `package-lock.json`, `tests/core/operations/boolean.test.ts` (nuevo) | T1, T2, T3 |
| T6 | B | ui | Render y HTML: `vectorRender`, `nodeStyle` para vectores (sin pintura de caja, `drop-shadow`, `overflow`), estructura HTML (D3) | `src/core/render/vector.ts` (nuevo), `src/core/render/style.ts`, `src/core/export/exportHtml.ts`, `tests/core/render/vector.test.ts` (nuevo), `tests/core/render/style.test.ts`, `tests/core/export/export.test.ts` (solo casos de vectores) | T1, T2, T3 |
| T7 | B | ui | Export React de vectores (D4) | `src/core/export/exportReact.ts`, `tests/core/export/exportReact.vector.test.ts` (nuevo) | T1, T2, T3 |
| T8 | B | ui | Edición pura de puntos y `rebasePath` (D7) | `src/core/operations/pathEdit.ts` (nuevo), `tests/core/operations/pathEdit.test.ts` (nuevo) | T1, T2 |
| T9 | C | ui | `applyOps`: `paths` como `d` (preproceso en `schema.ts`), `update`/overrides con `vectorPropProblem`, `normalizeVectors` antes de `normalizeGroups`, op `boolean`, resúmenes y etiquetas; vista de `getNodes` (D5) | `src/core/operations/ops.ts`, `src/core/operations/batchReport.ts`, `src/core/model/vector.ts`, `src/core/model/schema.ts`, `src/server/api/rpc.ts` (solo `getNodes`), `tests/core/operations/ops.vector.test.ts` (nuevo), `tests/server/api/rpc.test.ts` (solo casos de `pathsFormat`) | T1, T5, T8 |
| T10 | C | ux | Herramientas, estado y acciones: `Tool`, `lastShape`, `pathEdit`; barra con Formas y Pluma; atajos P/L/⇧L/Enter/⌘E/⌥⇧U·S·I·X; diálogo de atajos; menú contextual; `vectorActions.ts` (D8, D14) | `src/editor/state/store.ts`, `src/editor/state/vectorActions.ts` (nuevo), `src/editor/features/canvas/Toolbar.tsx`, `src/editor/app/App.tsx`, `src/editor/app/ShortcutsDialog.tsx`, `src/editor/features/canvas/contextMenuModel.ts`, `src/editor/features/canvas/ContextMenu.tsx`, `tests/editor/features/canvas/contextMenuModel.test.ts` | T1, T3, T5 |
| T11 | C | ui | Canvas: render de vectores en `NodeView` con hit-test (D3, D12); Capas y nombres por tipo | `src/editor/features/canvas/NodeView.tsx`, `src/editor/features/layers/LayersPanel.tsx`, `src/editor/lib/doc.ts` | T6 |
| T12 | C | ux | Inspector de un vector: `VectorSection`, `vectorModel` (opciones, copy, lotes), W/H numéricos, Radio en polígono/estrella, Borde centrado (D13) | `src/editor/features/inspector/Inspector.tsx`, `src/editor/features/inspector/VectorSection.tsx` (nuevo), `src/editor/features/inspector/vectorModel.ts` (nuevo), `src/editor/features/inspector/AppearanceSection.tsx`, `src/editor/features/inspector/StrokeSection.tsx`, `tests/editor/features/inspector/vectorModel.test.ts` (nuevo) | T1, T3 |
| T13 | D | ui | Dibujar formas nuevas (D9), Pluma con borrador local, `PenLayer` y `PenBar` (D10), `--jav-zoom` (D12) | `src/editor/features/canvas/Canvas.tsx`, `src/editor/features/canvas/penModel.ts` (nuevo), `src/editor/features/canvas/PenLayer.tsx` (nuevo), `src/editor/features/canvas/PenBar.tsx` (nuevo), `tests/editor/features/canvas/penModel.test.ts` (nuevo) | T8, T10, T11 |
| T14 | D | ui | Modo edición de puntos: `pathEditModel` (pantalla ↔ caja, hit de puntos/manejadores/tramos), `PathEditLayer`, `PathEditBar`, Overlay sin caja en edición (D11) | `src/editor/features/canvas/pathEditModel.ts` (nuevo), `src/editor/features/canvas/PathEditLayer.tsx` (nuevo), `src/editor/features/canvas/PathEditBar.tsx` (nuevo), `src/editor/features/canvas/Overlay.tsx`, `tests/editor/features/canvas/pathEditModel.test.ts` (nuevo) | T8, T10, T11 |
| T15 | D | ux | Inspector: fila «Combinar» en selección múltiple, Efectos en vectores (D13) | `src/editor/features/inspector/BooleanRow.tsx` (nuevo), `src/editor/features/inspector/MultiInspector.tsx`, `src/editor/features/inspector/EffectsSection.tsx` | T5, T10, T12 |
| T16 | D | security | Revisión con el checklist de jav-security: `pathD`/`clip-path`/`d`/TSX, `parsePathData` (longitud, complejidad), límites, op `boolean`, `getNodes`, dependencia (`npm audit --omit=dev`). Informe con veredicto, sin editar | (solo lectura) | T5, T6, T7, T9 |
| T17 | E | motion | Revisión: barras con `animate-fade-in motion-reduce:animate-none` y salida instantánea; menú de Formas `animate-pop-in origin-bottom-left`; hover 150 ms con `motion-reduce:transition-none`; ninguna transición en capas de Pluma/edición ni en `NodeView` | (solo clases) `PenBar.tsx`, `PathEditBar.tsx`, `Toolbar.tsx`, `BooleanRow.tsx`, `VectorSection.tsx` | T10, T12, T13, T14, T15 |
| T18 | E | ui | Estados de `ui-shots` (abajo, aditivos); skills jav-app-ui (barras, Formas, Inspector de vectores, puntos), jav-app-ux (Pluma, edición, booleanas, atajos), jav-motion (sin animación en edición); AGENTS.md: línea en Convenciones («Vectores: `path` (subtrayectos con `viewBox`, `core/model/path.ts`), `polygon`/`star` paramétricos (`shapes.ts`); render con `clip-path` + SVG (`core/render/vector.ts`); booleanas destructivas (`operations/boolean.ts`, polygon-clipping). Spec 020.»); TASKS.md: 3.1 hecho con el commit | `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-motion/SKILL.md`, `AGENTS.md`, `TASKS.md` | T13, T14, T15 |

**Fase A en paralelo: T1, T2, T3, T4 · Fase B en paralelo: T5, T6, T7, T8 · Fase C en paralelo: T9, T10, T11, T12 · Fase D en paralelo: T13, T14, T15, T16 · Fase E en paralelo: T17, T18.**

Notas del reparto:
- Fase A: T2 y T3 importan los tipos de D1 desde `types.ts` (los escribe T1 con el texto exacto de esta spec); el typecheck se exige al cerrar la fase, no por tarea.
- `schema.ts` y `vector.ts` son de T1 en A y de T9 en C. `store.ts`, `App.tsx` y `Toolbar.tsx` solo los toca T10. `Canvas.tsx` solo T13 (≤ 40 líneas netas: lógica en `penModel.ts`/`PenLayer.tsx`). `Overlay.tsx` solo T14 (monta `PathEditLayer`; `PenLayer` lo monta `Canvas`). T10 envía `{ op: "boolean" }`, que T9 añade a `Op` en la misma fase: el typecheck se cierra al final de C.
- Contrato entre T13/T14 y T10: `useEditor` expone `tool`, `lastShape`, `pathEdit`, `setPathEdit`; `vectorActions.ts` exporta `enterPathEdit(id?: string): boolean`, `exitPathEdit(): void`, `booleanSelection(op): void`, `flattenSelection(): void`.
- T17 solo cambia clases en archivos de otras tareas ya cerradas (fase E).
- `ui-shots` con `--port 48xx` (p. ej. `--port 4820`); los estados nuevos son aditivos al final de `STATES` y no cambian los existentes.

### Pruebas (`node:test`, en `tests/`)
- `core/model/vector.test.ts` + `schema.test.ts` (T1): claves por tipo (insert, update, overrides, repair), W/H no numéricos, tuplas de radio, límites (5001 puntos, 101 subtrayectos, coordenada 1e6, `pointCount` 2 y 61), path sin `paths`, documento sin vectores intacto.
- `core/model/path.test.ts` (T2): `cubicBounds` con extremos interiores; `splitCubic` conserva la curva (muestras ±1e-6); `nearestOnPath`; `flattenCubic` dentro de tolerancia; `pathD` (rectas como `L`, cierre `Z`, sin exponentes, alfabeto); `parsePathData` de todos los comandos, relativos, arcos (círculo de 4 arcos ≈ elipse ±0.1), errores con posición; ida y vuelta `pathD(parsePathData(d))` estable.
- `core/model/shapes.test.ts` (T3): triángulo y estrella ajustados a la caja (AABB = caja ±0.01); `roundCorners` con r = 0 y r enorme (recorte); remates por tipo y acortado del trazo; `toPathProps` de rect con radios por esquina.
- `core/operations/boolean.test.ts` (T5): las cuatro operaciones con dos cuadrados (áreas exactas), círculo ∪ cuadrado conserva cúbicas (≤ 12 puntos), giro y volteo de operandos, `evenodd` con agujero, vacío → error, blockers de `booleanProblem` (copy exacto), estilo del de abajo, índice de inserción, tope de puntos.
- `core/render/vector.test.ts` + `style.test.ts` (T6): `vectorRender` (relleno con `clipPath`, capas, bordes centrados ignorando `align`/`sides`, discontinuo, remates con y sin borde, `drop-shadow` sin extensión); `legacy-styles.json` sin regenerar. `export.test.ts`: HTML de un path con `clip-path:path(` y `<svg`.
- `core/export/exportReact.vector.test.ts` (T7): clases y JSX esperados; tokens como `var(--color-…)`; `legacy-exports.json` intacta.
- `core/operations/pathEdit.test.ts` (T8): cada función de D7; `rebasePath` sin giro, girado 30° y volteado (los puntos en pantalla no se mueven ±0.01).
- `core/operations/ops.vector.test.ts` (T9): `paths` como `d`; `normalizeVectors` (viewBox y tamaño por defecto, subtrayecto de 1 punto); `update` de W/H con `viewBox` estira sin tocar `paths`; op `boolean` con `@alias` y un ⌘Z (`undo` del store) que devuelve los operandos; Escala, constraints y grupos con un path no tocan `paths`. `rpc.test.ts`: `pathsFormat: "d"` por encima de 200 puntos.
- `editor/features/canvas/penModel.test.ts` (T13): clic/arrastre/⌥/Mayús, cerrar en el primer punto, deshacer local, terminar con < 2 puntos.
- `editor/features/canvas/pathEditModel.test.ts` (T14): pantalla ↔ caja con zoom, giro y volteo; prioridad de hit (manejador > punto > tramo); tolerancias en px de pantalla.
- `editor/features/inspector/vectorModel.test.ts` (T12) y `contextMenuModel.test.ts` (T10): opciones, copy y lotes; entradas y motivos del menú.

### Estados de `scripts/ui-shots.ts` (T18)
Siembran por RPC lejos del documento (y = 40000), registran las `ops` del socket y limpian (reutilizan `fxNode`, `takeOps`, `seedRot`, `zoomOf`, `canvasTransitions`). Lanzar con `--port 48xx`.
- `vector-legacy`: documento sin vectores, ninguna op al seleccionar, barra con «Rectángulo» como botón principal.
- `shapes-menu` (`-narrow` con canvas de 400 px): menú de Formas abierto, atajos visibles.
- `shapes-draw`: polígono, estrella (Mayús), línea (45°) y flecha arrastrados de verdad; un lote «Crear» cada uno con el nodo esperado.
- `pen-draw` (`-curve`, `-closed`, `-bar`): tres clics + un arrastre + clic en el primero → un solo `insert` «Trazado»; ⌫ durante el borrador; Esc con 1 punto.
- `path-edit` (`-insert`, `-cut`, `-smooth`, `-delete`, `-rotated`, `-bar`): mover punto, insertar en tramo, ⌥ clic, doble clic, Supr; con la capa girada 30° la geometría en pantalla no salta (±1 px); cada gesto un lote.
- `path-edit-convert`: Enter sobre un rect, salir sin editar → ninguna op; editar → `replace` + geometría en un lote.
- `vector-hit`: clic dentro de la caja de una estrella pero fuera de su forma no la selecciona; línea de 1 px seleccionable a zoom 0.25.
- `vector-inspector` (`-polygon`, `-star`, `-line`, `-stroke`, `-effects`) y `vector-inspector-narrow` (320 px).
- `boolean-ops` (`-menu`, `-row`, `-union`, `-subtract`, `-intersect`, `-exclude`, `-empty`): resultado, estilo de la de abajo, ⌘Z devuelve los operandos, error de intersección vacía.
- `vector-export` (`-render`): `exportHtml` y `exportReact` (Tailwind v4 compilado con `@tailwindcss/node`) en dos iframes frente al canvas: caja ±1 px y píxeles del relleno/borde equivalentes (muestras en 5 puntos).
- `vector-screenshot` (`-rpc`): `jav_screenshot` de un frame con vectores (relleno con degradado, borde discontinuo, flecha).
- `vector-agent`: `batch` con `paths` como `d`, polígono, estrella y `boolean` por RPC; `getNodes` con `pathsFormat`.
- `vector-perf`: trazado de 5000 puntos, 60 eventos de arrastre de un punto en edición; ms por evento en `report.json`.

## Criterios de aceptación
- [ ] **Compatibilidad**: `legacy-styles.json` y `legacy-exports.json` sin regenerar; documentos y kits sin vectores idénticos; seleccionar no envía ops.
- [ ] `path`, `polygon` y `star` en modelo, esquema, overrides, `repairDocument` y `validateDocument`, con claves por tipo y todos los `MAX_*` de D1 probados.
- [ ] Redimensionar, Escala (K), restricciones, grupos, rotar y voltear funcionan con vectores sin reescribir `paths` (pruebas en T9).
- [ ] Pluma: clic, arrastre, cerrar, terminar, deshacer local; un lote «Trazado».
- [ ] Edición: mover puntos y manejadores (suave/esquina, ⌥ rompe), insertar, cortar, borrar, Pluma dentro del modo; un lote por gesto; nada salta con capas giradas o volteadas; entrar y salir sin editar no envía nada.
- [ ] Polígono, estrella, línea y flecha desde la barra (Formas) y por atajo; parámetros en el Inspector.
- [ ] Booleanas por menú, atajo, fila «Combinar» y op `boolean`; curvas conservadas; motivos de bloqueo con el copy de D6; ⌘Z devuelve los operandos.
- [ ] Canvas, HTML y React se ven igual (`vector-export`, Tailwind v4 compilado); hit-test por forma (`vector-hit`).
- [ ] Agentes: `paths` como `d`, op `boolean`, tema `vectors`, `getNodes` compacto; ningún cambio fuera de lo aditivo en `mcp.ts`, `guidelines.ts`, `rpc.ts` y `ui-shots.ts`; nada en `server/agents`, `features/agent` ni `core/agents`.
- [ ] Reduced motion: barras sin animación; nada animado en el canvas.
- [ ] `npm run typecheck && npm test` limpios (incluido `architecture.test.ts`); estados de T18 sin errores de JS; `Canvas.tsx` crece ≤ 40 líneas netas.
- [ ] T16 con `VEREDICTO: APROBADO`.

## Preguntas abiertas
Ninguna bloquea el arranque; todas tienen decisión por defecto en la spec.
1. **Booleanas destructivas o nodo booleano vivo.** Recomendación: **destructivas** (D6). Un nodo vivo (`type: "boolean"` con hijos) obligaría a recalcular en cada render del canvas, en las dos exportaciones y en las capturas, a llevar polygon-clipping al editor y a definir cómo se editan, agrupan y escalan sus hijos; con ⌘Z y «Restar» sobre la base el 90 % del uso queda cubierto. Se puede añadir después sin migrar nada (el resultado ya es un `path`).
2. **Librería: polygon-clipping** con adaptador y reconstrucción de curvas. Alternativa si falla en pruebas de casos degenerados: `clipper2-js` (licencia Boost) detrás del mismo `clip.ts`.
3. **Estilo del resultado = operando de abajo** (coherente con «Restar», donde la de abajo es la base). Alternativa: el de arriba (lo que se ve encima).
4. **Polígono y estrella como tipos paramétricos** (`pointCount`, `innerRadius`, `radius`) en vez de generar un `path` al crearlos. Recomendación: paramétricos (se ajustan después, como en Figma); «Editar puntos» los convierte en la primera edición.
5. **Borde de vectores siempre centrado** (sin Interior/Exterior). Alternativa futura: interior/exterior en trazados cerrados con `clipPath`/máscara SVG.
6. **Atajos ⌥⇧U/S/I/X** (los de Figma) y **⌘E** para «Convertir en trazado» (en Figma, «Aplanar»). Alternativa: sin atajos, solo menú y fila «Combinar».
7. **Captura de un vector suelto** (`jav_screenshot` con su id): la caja no incluye la mitad exterior del borde ni las puntas de flecha que sobresalen. Recomendación: aceptarlo en esta spec (en un frame se ve entero) y, si molesta, ampliar el recorte con el desbordamiento del vector en `services/screenshot.ts` en una tarea aparte.
8. **Asas de extremo para líneas con la herramienta Seleccionar** (Figma muestra solo dos tiradores en una línea). Recomendación: fuera de esta spec: la línea usa la caja normal y sus extremos se mueven en «Editar puntos» (Enter).
