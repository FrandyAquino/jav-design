# Sprint 7 · requisito 8: virtualización de Capas y del lienzo

Unidad de rendimiento. Archivos propios tocados: `src/editor/features/layers/*`, `src/editor/features/canvas/*`,
`src/editor/lib/canvasMount.ts` (nuevo: contrato de materialización), `src/editor/services/screenshot.ts`,
`scripts/benchmark-renderer.ts`, `scripts/benchmark/*` (nuevos), `scripts/qa-virtualization.ts` (nuevo) y sus
pruebas. `src/editor/lib/dom.ts` no necesitó cambios. No se tocaron `app/*`, `net.ts`, `main.ts`, `core/*`,
manifiestos, lockfile ni `scripts/ui-shots.ts`. Sin commits. Este documento no declara cerrado el Sprint 7.

## Qué cambió

### Capas en ventana

- `layerWindow.ts` (puro): `flattenLayers` aplana el árbol una vez en filas de 28 px con lo que antes pasaba cada
  padre a sus hijos (metadatos de slot, chips de variante, nombres de propiedades, `inSet`) y el índice del padre.
  `windowRange` (vista + 10 filas de margen), `revealScrollTop`, `treeHeight` y `navAction` (↑ ↓ Inicio Fin → ←
  sobre el modelo; con filtro ← va al padre y no pliega).
- `LayerRow.tsx` ya no es recursiva: pinta una fila en `top = 6 + i·28` (posición absoluta) y delega las teclas
  de navegación en el árbol. ARIA intacto: `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded`,
  `aria-selected`; el arrastre sigue desactivado con filtro.
- `LayersTree.tsx`: monta la ventana más las filas que no pueden desaparecer (la tabbable para que Tab entre, la
  enfocada, la que se renombra, la que se arrastra —si se desmonta no llega `dragend`— y el foco pendiente), en
  orden del árbol. Enfocar una fila sin montar la revela con el modelo, la monta y la enfoca tras pintar. Revelar
  la selección usa el índice, no `scrollIntoView` del DOM; también al limpiar el filtro (con miles de filas la
  fila elegida mientras se filtraba quedaba lejos).
- `layerTreeState.dropLayer` es asíncrona: soltar «dentro» de un grupo mide origen y grupo en el lienzo, que
  pueden estar desmontados; se montan con `withMaterialized` solo para medir y se recalcula si el documento cambió
  mientras tanto (máx. 3 reintentos).

### Culling del lienzo

- `cullModel.ts` (puro): una raíz solo se desmonta si su **caja de pintura conservadora** es conocida y queda
  fuera de la vista ampliada (se monta dentro de vista + 50 % por lado; ya montada, se conserva hasta + 100 %).
  - Caja del modelo solo cuando es exacta: `frame/rect/ellipse/image` con x/y/ancho/alto numéricos, sin
    min/max, sin hijos o recortándolos (sin scroll), con sombras/bordes/desenfoque numéricos y rotación (AABB).
    Hug/fill, auto layout, textos, vectores, grupos, instancias, máscaras, variables: se miden.
  - Validez de una caja medida: misma identidad del nodo raíz, mismos nodos de los componentes de los que
    depende (también anidados y por intercambio), mismas `doc.fonts`, y mismas `variables`/`themes` solo si el
    subárbol usa variables en valores geométricos (las de color no invalidan). Una fuente que termina de cargar
    invalida las cajas cuyos textos la usan.
- `cullMeasure.ts`: unión de `getBoundingClientRect` de cada elemento (ya con giros/volteos) ampliada por lo que
  pinta fuera, leído del estilo en línea: `box-shadow` (|x|+|y|+blur+spread), `outline`, `filter`
  (blur·3, drop-shadow), tinta de texto (un cuerpo de letra) y grosor de trazo SVG. No baja por debajo de un
  elemento que recorta. Algo que no sabe acotar (p. ej. `filter: url()`) deja la raíz siempre montada; los frames
  con scroll también (su desplazamiento vive en el DOM). Una lectura por elemento y por cambio de la raíz, nunca
  por frame de pan.
- `useRootCulling.ts` (hook del Canvas): nunca desmonta raíces fijadas por selección, hover, edición de texto,
  recorte, edición de puntos, patches en curso, presencia viva de agentes (`LIVE_MS`), contenedores de grupos de
  agentes, trabajos de assets ni peticiones de `canvasMount`. Lo desconocido se monta y se mide tras pintar;
  mientras `document.fonts` no está cargado no se desmonta nada medido. Sin culling si
  `localStorage["jav.virtualize"] = "off"` (interruptor de comparación y depuración).
- No hay marcadores en lugar de las raíces desmontadas: no se pinta nada que finja una geometría.
- `Overlay.tsx`: las etiquetas de frame leen una caja por raíz montada recorriendo `world.children` (antes
  `nodeEl(id)` por raíz = `querySelector` sobre todo el mundo: O(raíces × nodos) en cada frame) y solo guardan las
  que caen en el viewport.
- `useCanvasView.ts` («Ajustar»): materializa lo que encuadra (todo o el `fitTarget`) antes de medir.
- `canvasController.snapContext`: hermanas raíz desmontadas imantan con su caja exacta del modelo (`modelBox`)
  si la hay; si no (hug, texto, instancia, grupo), no imantan mientras estén desmontadas.

### Capturas y exportaciones

`src/editor/lib/canvasMount.ts` es el contrato: `materialize({ full } | { ids } | { region })` devuelve una función
para soltar; `withMaterialized` la llama en `finally`. El Canvas confirma cada versión de la petición en su layout
effect (DOM ya montado); sin Canvas no se espera. `screenshot.ts`:

- Nodo de la página visible: monta su raíz; con `context > 0`, mide el nodo y monta lo que corta la región.
- Página visible entera (PNG/JPEG/WebP/PDF de página, panel Página): materializa todo.
- `captureViewport` y `captureSelectionContext`: región del viewport / de la selección.
- Otras páginas: `CaptureStage` sin cambios (las pinta enteras). Exportaciones de código: sin cambios.
- Siempre se suelta en `finally`: al terminar, fallar o caducar (`exportImage` sigue con su `Promise.race`; la
  captura de fondo suelta al acabar). El tema del editor no interviene: las copias siguen heredando el color del
  mundo como en el Sprint 6.

## Pruebas

| Comando | Resultado |
| --- | --- |
| `npx tsx --test tests/editor/features/layers/layerWindow.test.ts` | 7/7: paridad con `visibleRows` (sin y con filtro), metadatos de variantes/propiedades/slots, ventana, revelar, `navAction`, aplanar 50 000 filas < 1 s. |
| `npx tsx --test tests/editor/features/canvas/cullModel.test.ts` | 10/10: vista, sombras/filtros/contorno, caja exacta solo cuando procede, `modelBox`, decisión con histéresis/fijadas/regiones/keep, caducidad por nodo/componente/variables, índice de raíces (`inst/…`). |
| `npx tsx --test tests/editor/lib/canvasMount.test.ts` | 4/4: espera la confirmación, combina peticiones, suelta en error y al desmontar el Canvas. |
| `npx tsx --test "tests/editor/**/*.test.ts" tests/architecture.test.ts` | 959/959. |
| `npm run typecheck` (`tsc --noEmit -p .`) | 0 errores en el árbol de trabajo en el momento de la medida (incluye trabajo concurrente de otras unidades). |

`npm test` completo y `ui-shots` completos quedan para el coordinador (piden servidor y otras unidades a la vez).

### QA headless (`scripts/qa-virtualization.ts`)

```
npx vite build --outDir "$PWD/.factory/bench/after-dist" --emptyOutDir
npx tsx scripts/qa-virtualization.ts --dist .factory/bench/after-dist --out .factory/bench/qa-4.json --shots .factory/bench/shots
```

Servidor, documentos, `JAV_PRIVATE_DIR` y perfil de Chrome temporales (`scripts/benchmark/harness.ts`), eventos
de teclado y ratón de confianza por CDP. Resultado final: **46/46** (`.factory/bench/qa-4.json`). Cubre:

- Capas (10 000 nodos, ~8 600 filas): se montan decenas; Fin enfoca la última fila sin montar con su ARIA; ← va
  a la raíz (nivel 1, posición = nº de raíces) y otra ← la pliega; ↑, Inicio, 60 × ↓ sin perder el foco visible;
  filtro con arrastre desactivado; elegir con filtro y limpiarlo deja la fila revelada y seleccionada; scroll a
  la mitad; la raíz elegida, lejana en el lienzo, queda montada.
- Lienzo (documento `scripts/benchmark/qaFixtures.ts`): montadas con caja fuera pero pintura en la vista —
  hijo que sobresale, sombra desplazada 2 900 px, frame girado 90°, grupo con hijo lejano, auto layout hug con
  texto largo, instancia—; raíces lejanas desmontadas; pan lejos y vuelta; un lote RPC trae a la vista una raíz
  desmontada y la monta (devuelta, se desmonta); presencia de agente sobre una raíz lejana la monta; clic
  selecciona y Capas lo revela; arrastrar mueve la capa ≈ +60 px; tras exportar se restaura el culling.
- Exportaciones con culling y sin él (`jav.virtualize=off`), mismo documento y cámara: PNG de cada caso, con
  contexto de 400 px, de una raíz lejana con contexto, de página, JPEG y WebP → **0 píxeles distintos**
  decodificando en Chrome (`drawImage` + `getImageData`; no se comparan bytes por los metadatos). PDF: mismo
  tamaño. «Ajustar»: misma transformación de cámara con y sin culling.
- Sin errores de JS en ninguna sesión.
- Capturas de las interacciones: `.factory/bench/shots/{layers-window-top,layers-window-end,layers-window-middle,
  layers-reveal-after-filter,culling-cases}.png`.

No cubierto de forma automática: arrastrar y soltar nativo en Capas (DnD HTML5 dentro de un grupo; el camino de
medida se probó por código y `withMaterialized`), girar con el tirador, guías/reglas, notas y pizarra, recorte y
edición de puntos (todos usan la selección, que queda fijada), y lector de pantalla real.

## Benchmark antes/después

### Método

- Línea base compilada **antes** de tocar Capas/lienzo: `npm run build` con el árbol en `1dd0174` + cambios ajenos
  sin editor (estado en `.factory/bench/baseline-git-status.txt`), copiada a `.factory/bench/baseline-dist`
  (hash de `dist` `6364c91d2ae5…`). Después: `npx vite build --outDir "$PWD/.factory/bench/after-dist"` (hash
  `421e69ba3201…`). Ambas se sirven con `JAV_DIST_DIR`; no se hizo otro checkout. El **servidor** corre desde el
  árbol vivo en los dos casos (`src/server/main.ts`, con el trabajo concurrente de historial/proveedores): el
  editor es lo único que cambia entre «base» y «después».
- `scripts/benchmark-renderer.ts`: cada ejecución arranca servidor y Chrome nuevos (`CHROME_PATH` o rutas de
  macOS/Linux/Windows en `scripts/benchmark/chrome.ts`), documentos, perfil y `JAV_PRIVATE_DIR` temporales,
  `JAV_FONTS_OFFLINE=1`, `JAV_SPAWN=0`, `JAV_WEB_IMPORT=0`. Mata el grupo de procesos al acabar (un Chrome
  huérfano invalidó una de las primeras pruebas de 10k; se descartó).
- Cargas deterministas (`scripts/benchmark/fixtures.ts`, mulberry32, semilla `0x5eed7` = 388823): raíces de
  200×200 en rejilla con 9–10 descendientes de 6 tipos (fijo, auto layout hug, grupo, girado/volteado con
  sombra y borde, sobresale/recorta, instancias) y un componente.

  | Carga | Nodos | sha256 del documento |
  | --- | --- | --- |
  | 1k | 1 024 | `a2cca2f777fd…` |
  | 10k | 10 173 | `4f21466891dc…` |
  | 50k | 50 865 | `08894ad3af2c…` |

- Escenarios, idénticos en base y después: carga (navegación → mundo y árbol pintados), asentado (el hilo responde
  a dos rAF), recuentos de DOM, reposo 2 s, pan de 120 eventos de rueda (20 a 50k, porque la base tarda segundos
  por frame) a la vista de «Ajustar», «Ajustar» + ⌘= hasta ≥ 100 % y el mismo pan (vista de trabajo), scroll del
  árbol de Capas en 40 pasos, escribir y borrar un filtro, y exportaciones por `POST /api/rpc` (las mismas del MCP):
  PNG de `frame-0`, de la última raíz (fuera de la vista), con 200 px de contexto, JPEG/WebP/PDF y PNG de página a
  0,25× (solo ≤ 10k). Métricas de `Performance.getMetrics` (TaskDuration, heap), contador de
  `getBoundingClientRect` y tareas largas (`PerformanceObserver`).
- Entorno: macOS ARM (`darwin-arm64`), Google Chrome 156.0.8078.48 headless, Node v24.22.2, Git `1dd0174`
  (cambios sin commit de varias unidades; `gitStatus` y `diffHash` en cada JSON). La máquina no estaba aislada:
  otras unidades trabajaban a la vez, y un QA corrió en paralelo con la medida de carga 50k de la base.
- Repeticiones: 1k × 5, 10k × 3, 50k × 2 (después). Se dan mediana [mín–máx]; con 2–3 muestras la dispersión es
  orientativa.

Comandos (en este orden, `.factory/bench/series.log`):

```
B=.factory/bench
npx tsx scripts/benchmark-renderer.ts --sizes 1000  --runs 5 --dist $B/baseline-dist --label baseline --out $B/baseline-1k.json
npx tsx scripts/benchmark-renderer.ts --sizes 10000 --runs 3 --dist $B/baseline-dist --label baseline --out $B/baseline-10k.json
npx tsx scripts/benchmark-renderer.ts --sizes 50000 --runs 2 --dist $B/baseline-dist --label baseline --out $B/baseline-50k.json
npx tsx scripts/benchmark-renderer.ts --sizes 50000 --runs 1 --dist $B/baseline-dist --label baseline-loadonly --load-only --settle-timeout 1800000 --out $B/baseline-50k-load.json
npx tsx scripts/benchmark-renderer.ts --sizes 1000  --runs 5 --dist $B/after-dist --label after --out $B/after-1k.json
npx tsx scripts/benchmark-renderer.ts --sizes 10000 --runs 3 --dist $B/after-dist --label after --out $B/after-10k.json
npx tsx scripts/benchmark-renderer.ts --sizes 50000 --runs 2 --dist $B/after-dist --label after --settle-timeout 900000 --out $B/after-50k.json
npx tsx scripts/benchmark-renderer.ts --sizes 1000,10000 --runs 2 --dist $B/after-dist --label after-culling-off --virtualize off --out $B/after-off.json
npx tsx scripts/benchmark-renderer.ts --sizes 50000 --runs 1 --dist $B/after-dist --label after-50k-page-export --page-export-max 50000 --out $B/after-50k-pageexport.json
node $B/summarize.mjs $B/baseline-1k.json $B/after-1k.json   # resumen legible
```

Artefactos (ignorados por git, en `.factory/bench/`): los JSON de arriba con todas las muestras, `summary-1k-10k.txt`,
`baseline-dist/`, `after-dist/`, `qa-4.json` y `shots/`. Si hacen falta en el repositorio, el coordinador decide
dónde.

### Resultados (mediana [mín–máx])

**10k (10 173 nodos)**

| Métrica | Base | Después | Después, culling apagado |
| --- | --- | --- | --- |
| Carga hasta pintar | 2 370 ms [2 329–2 382] | 408 ms [406–435] | 381 ms |
| Asentado | 4 557 ms [4 457–5 140] | 587 ms [587–631] | — |
| Elementos DOM tras cargar | 168 433 | 14 337 | 14 337 |
| Filas de Capas montadas | 8 655 | 32 | 32 |
| Heap JS tras cargar | 231 MB | 97 MB | — |
| Pan a vista completa (120 ev): tarea | 121 766 ms [120 076–127 155] | 1 387 ms [1 365–1 388] | 1 383 ms |
| … tarea más larga | 2 294 ms | 0 (ninguna ≥ 50 ms) | — |
| … lecturas de rect | 120 720 | 107 883 | 120 720 |
| Pan a ≥ 100 % (120 ev): tarea | 117 419 ms [112 261–127 458] | 369 ms [350–373] | 754 ms |
| … lecturas de rect | 120 720 | 10 272 | 120 720 |
| … raíces montadas / elementos | 1 001 / 168 433 | 112 → 72 / 2 325 → 1 825 | 1 001 / 12 373 |
| Scroll de Capas (40 pasos): tarea | 852 ms [840–870] | 231 ms [211–234] | 268 ms |
| Filtrar Capas / limpiar | 78 / 759 ms | 5,4 / 8,3 ms | — / 9,8 ms |
| PNG nodo / lejano / lejano + contexto | 62 / 44 / 98 ms | 35 / 33 / 70 ms | 34 ms (nodo) |
| JPEG / WebP / PDF de nodo | 43 / 38 / 36 ms | 29 / 17 / 16 ms | — |
| PNG de página 0,25× | 8 244 ms [8 004–8 285] | 7 956 ms [7 920–8 010] | 7 708 ms |

**1k (1 024 nodos)**

| Métrica | Base | Después | Después, culling apagado |
| --- | --- | --- | --- |
| Carga / asentado | 289 / 331 ms | 187 / 211 ms | 189 ms (carga) |
| Elementos DOM / heap | 17 510 / 32,7 MB | 2 342 / 15,3 MB | 2 342 |
| Pan a vista completa: tarea | 1 256 ms [1 121–1 390] | 457 ms [385–521] | 478 ms |
| Pan a ≥ 100 %: tarea / lecturas de rect | 1 304 ms / 12 720 | 358 ms [223–392] / 9 357 | 365 ms / 12 720 |
| … raíces montadas tras el pan | 101 | 40 | 101 |
| Scroll de Capas: tarea | 165 ms [154–194] | 182 ms [114–202] | 199 ms |
| Filtrar / limpiar | 12,6 / 74,6 ms | 3,6 / 6,9 ms | — / 8,8 ms |
| Reposo 2 s: tarea | 0,4 ms [0,3–0,9] | 0,6 ms [0,6–0,7] | 0,6 ms |
| PNG nodo / lejano / + contexto | 35 / 30 / 49 ms | 35 / 33 / 44 ms | 35 ms (nodo) |
| JPEG / WebP / PDF / página | 20 / 17 / 16 / 761 ms | 22 / 17 / 16 / 780 ms | — / — / — / 765 ms |

**50k (50 865 nodos)**

| Métrica | Base | Después |
| --- | --- | --- |
| Carga hasta pintar | 71 411 y 80 247 ms (2 ejecuciones); 75 929 ms (solo carga) | 2 067 ms [1 989–2 146] |
| Asentado (el hilo responde) | 213 623 ms (1 ejecución, `--load-only`) | 3 921 ms [3 726–4 115] |
| Elementos DOM / filas de Capas / heap | 840 726 / 43 298 / 1 108 MB | 67 334 / 32 / 244 MB |
| Pan a vista completa (20 ev): tarea | no medible: las 2 ejecuciones completas caducaron (> 120 s por llamada CDP tras cargar) | 2 385 ms [2 254–2 516], tarea más larga 138 ms |
| Pan a ≥ 100 % (20 ev): tarea / lecturas de rect | no medible | 66 ms [53–79] / 1 982 |
| … raíces montadas / elementos | — | 97 → 92 / 2 132 → 2 080 |
| Scroll de Capas / filtrar / limpiar | no medible | 213 / 7,6 / 11,2 ms |
| PNG nodo / lejano / + contexto, JPEG, WebP, PDF | no medible | 36 / 33 / 72, 29, 17, 16 ms |
| PNG de página | no se intentó (> 10k) | **falla**: «el editor no respondió a "screenshot" a tiempo» (20 s del bridge) |

### Lectura honesta

- La mayor parte de la ganancia a vista completa (todo cabe tras «Ajustar», así que el culling no puede quitar
  nada) viene de dos arreglos, no del culling: las etiquetas del Overlay (`querySelector` por raíz en cada frame)
  y las ~8 600/43 000 filas de Capas montadas. La columna «culling apagado» lo muestra: 10k a vista completa
  1 383 ms con y sin culling.
- El culling actúa en la vista de trabajo (≥ 100 %): 10k 754 → 369 ms, lecturas de rect 120 720 → 10 272,
  elementos 12 373 → 2 325; 1k raíces 101 → 40.
- 50k: la base es inutilizable (más de 3,5 min hasta responder); después carga en ~2 s. A vista completa siguen
  montadas las 5 001 raíces (todas visibles): el pan cuesta ~119 ms por evento.
- Regresiones o sin ganancia, medidas y no ocultas:
  - Scroll de Capas con 1k: 165 → 182 ms de tarea (rangos solapados: 154–194 vs 114–202). Con pocas filas, montar
    ~22 filas por paso cuesta lo que pintar la lista entera; la ventana compensa desde 10k (852 → 231 ms).
  - Reposo: 0,4 → 0,6 ms (1k) y 0,6 → 1,1 ms (10k) de tarea en 2 s. Sub-milisegundo; no se investigó más.
  - PNG de nodo lejano con 1k: 30 → 33 ms (rangos 23–35 vs 32–34): coste de materializar y esperar la
    confirmación del Canvas. Una primera versión esperaba además dos frames por materialización (+20–60 ms en
    cada exportación de nodo); se quitó y se volvió a medir.
  - Página 1k: 761 → 780 ms (rangos 716–850 vs 752–797): materializar todo + medir.
  - Tras exportar una página (materialización completa), quedan montadas las raíces dentro del margen exterior
    por la histéresis: 10k 72 → 112 raíces. Acotado por `OUTER_MARGIN`, no es una fuga.
- Variación entre sesiones: una medida de 1k anterior a la serie dio 289 ms de pan (después); en la serie, 457 ms.
  Se reporta la serie (mismas condiciones para base y después).

## Riesgos y pendientes

- **Exportación de página con 50k nodos falla** por el timeout de 20 s del bridge (`rpc.ts`, no es mío). El
  editor sigue capturando y suelta la materialización al terminar; no hay señal de cancelación del servidor al
  editor, así que durante ese tiempo todo queda montado. No se afirma cobertura de exportación de página a 50k.
- Imanes: hermanas raíz desmontadas sin caja exacta del modelo (hug, texto, instancia, grupo) no imantan mientras
  están fuera de la vista + 100 %.
- Seleccionar todo (⌘A) fija todas las raíces: con miles, vuelve al coste de montar todo (como antes).
- Frames con scroll y estilos que no se saben acotar (`filter: url()`): siempre montados.
- Cambiar variables usadas en geometría invalida todas las raíces que las usan y obliga a montarlas para medir
  (una vez por cambio).
- La primera medición recorre cada elemento de las raíces montadas (`getBoundingClientRect` por elemento): 50k
  a vista completa ~100 120 lecturas en el pan, porque la vista completa muestra todo.

## Integración pendiente (coordinador)

- `src/editor/features/libraries/insert.ts`: `nodeEl(item.ref)` mide el componente para el tamaño de la
  instancia; si el componente está desmontado usa `FALLBACK_SIZE`. Envolver con
  `withMaterialized({ ids: [item.ref] }, …)` de `lib/canvasMount.ts` (la función pasaría a ser asíncrona).
- `src/editor/features/agent/useGroupLaunch.ts · measureSource`: mismo caso si el origen no está seleccionado.
- Otros consumidores de `nodeEl`/`boundsOf` fuera de mis carpetas trabajan sobre la selección (fijada) o el
  puntero (dentro de la vista); no necesitan cambios.
- `scripts/ui-shots.ts` no se tocó: los estados existentes deberían seguir igual porque el culling no desmonta
  nada visible; conviene pasarlo completo. Para comparar sin culling: `localStorage["jav.virtualize"] = "off"`.
- `AGENTS.md`/skills: añadir `layerWindow.ts`, `cullModel.ts`/`cullMeasure.ts`/`useRootCulling.ts` y
  `lib/canvasMount.ts` (regla: quien lea el DOM de capas que no son la selección debe materializar antes).
- Ejecutar `npm test` completo y `npm run typecheck` en el árbol integrado.
