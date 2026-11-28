# Plan de rendimiento · 2026-11-28

Plan por fases para corregir la lentitud del editor. Parte de cinco investigaciones hechas el 2026-11-28
(perfil del lienzo, tubería de datos, shell de escritorio, motores de render y Pencil). Continúa los informes
`interactive-performance-report.md`, `node-fanout-report.md` y `large-document-report.md` de esta carpeta.

## 1. Decisión

Se optimiza dentro de la arquitectura actual: TypeScript, React + DOM, Electron y `.jav` en JSON.

| Propuesta | Decisión | Motivo |
|---|---|---|
| Reescribir en Rust / WASM | No ahora | El JS es el 4–8 % del frame en pan y zoom; el resto es estilo, paint y layerize de Blink. En el servidor el coste es algorítmico (O(documento) por edición) y cruzar a WASM obligaría a serializar el documento en cada llamada. Queda como fase 7, opcional y acotada. |
| Dejar Electron (Tauri, etc.) | No | Mismo Chromium en Windows; WebKit en macOS limita `requestAnimationFrame` a ~60 fps y `html-to-image` falla en su primer render. Solo bajaría el tamaño (296 MB hoy). |
| Cambiar el formato JSON | No | `JSON.parse`/`stringify` cuestan 17–19 ms en el documento de 8,7 MB y solo ocurren al abrir y al guardar. Los documentos grandes tienen 0 % de base64. |
| Motor de render propio (Skia, Vello), como Pencil | No ahora | 1–2 años para 1–2 personas (estimación) y se pierde la paridad lienzo = HTML exportado. Penpot lleva más de dos años en esa migración y sigue en beta por el texto. |
| Híbrido HTML-in-Canvas | Spike en fase 6 | Pinta DOM real a textura; conserva la fidelidad. Depende de la versión de Chromium de Electron. |

Pencil (`Pen.app` 1.2.27, inspeccionado sin ejecutar) es Electron 44 con un `.pen` en JSON plano de modelo casi
igual al `.jav`. Su única diferencia de fondo es el motor: Skia en WASM sobre WebGL, con layout flex y texto
propios. «Hacer los frames como Pencil» es un cambio de motor, no de formato ni de shell.

## 2. Causas medidas

Medido en Apple M5, Chrome 158 headless con GPU, build de producción. Los documentos reales no se abrieron en el
editor: se usó un fixture sintético «pages» con su forma (7 raíces de auto layout con alto hug, 13.335 nodos).

| # | Causa | Evidencia | Dónde |
|---|---|---|---|
| C1 | Se usa el build de desarrollo | Las únicas conexiones vivas van a Vite `:5173` (Safari y webview de T3 Code); `:4573` tiene 0. Dev multiplica el JS por 2–4 y carga en 3,1–3,3 s frente a 0,55 s. `release/` es del 20-nov, anterior a HEAD. | Entorno |
| C2 | El culling no desmonta raíces hug / auto layout | Con la cámara 36.000 px lejos siguen montados 13.335 nodos. Pan: 11,5 ms/frame (Paint 960 ms y Layerize 709 ms de 2.102 ms; JS 92 ms). Con culling efectivo: 3 ms/frame. | `useRootCulling.ts:146` (`modelBox(r) === null` → `keep`) |
| C3 | `--jav-zoom` es una propiedad heredada en el mundo | Cada paso de zoom recalcula el estilo de todos los nodos: 7,4 ms por paso, 48 de 123 frames > 33 ms. No heredada (fixture «mixed»): 738 → 26 ms. | `Canvas.tsx:152`, `NodeView.tsx:186` |
| C4 | Cada lote es O(documento) en el servidor | Documento de 14.771 nodos, un `update`: `applyOps` 28 ms (clon completo + `collectIds` + ~15 validadores de árbol entero), `isDeepStrictEqual` del documento, `createDocumentDelta` 40 ms comparando dos árboles. El mensaje resultante pesa ~160 bytes. | `ops.ts:124-205`, `rpc.ts:793`, `hub.ts:240`, `revert.ts:247` |
| C5 | Cada commit es O(documento) en el cliente | 54–79 ms de hilo principal; ~33 ms de JS con 2.394 `getBoundingClientRect`. `applyDocumentDelta` reindexa y reconstruye todo. | `documentDelta.ts:97`, `useRootCulling.ts:175-204`, `cullMeasure.ts:15` |
| C6 | `nodeEl` recorre el DOM en cada llamada | Reordenar en auto layout: 4,5 ms de JS por movimiento, 3,3 ms en `querySelector`. | `lib/dom.ts:15` |
| C7 | `backdrop-filter` rompe el layerize | 18 nodos: Layerize 457 → 153 ms en pan al quitarlos. Afecta a `proyecto-jav-2`. | Render de `backdropBlur` |
| C8 | Persistencia síncrona | `stringify` indentado 19 ms + sha256 17 ms en el hilo del servidor por guardado; historial de instantáneas completas (16 MB para un documento de 4 MB). | `documents.ts:824-879`, `historyFiles.ts:206` |

Sin medir todavía: Safari/WebKit, el webview de T3 Code, Electron empaquetado actual y los documentos reales
abiertos en el editor. La fase 0 lo cierra.

## 3. Presupuestos

Objetivos sobre el fixture «pages» (13.335 nodos) y el documento real de 14.771 nodos, en producción.
Las líneas base son medidas; los objetivos son estimaciones a confirmar fase a fase.

| Interacción | Hoy | Objetivo | Fase |
|---|---|---|---|
| Pan, hilo principal por frame | 11,5 ms | ≤ 4 ms | 2 |
| Zoom, frames > 33 ms | 48 de 123 | ≤ 5 | 1 |
| Reordenar en auto layout, JS por movimiento | 4,5 ms | ≤ 1,5 ms | 1 |
| Commit, hilo principal del cliente | 54–79 ms | ≤ 16 ms | 3 |
| Lote de una propiedad, hilo del servidor | ~70 ms | ≤ 5 ms | 3 y 4 |
| Guardado, bloqueo del hilo del servidor | ~36 ms | ≤ 2 ms | 5 |
| Carga inicial (prod) | 0,55 s | no empeorar | todas |
| Bundle inicial gzip | bajo el tope de 675.840 bytes | sin elevar el tope | todas |

## 4. Fases

Cada fase termina con `npm run typecheck && npm test`, los benchmarks indicados antes y después, y capturas
`ui-shots` si toca el editor. Ningún cambio relaja `tests/architecture.test.ts` ni las guardas del RPC.

### Fase 0 · Línea base y entorno (1–2 días)

Objetivo: saber cuánto de la lentitud es el entorno y fijar la referencia contra la que se mide todo lo demás.

1. Usar producción: `npm start`, o `npm run desktop:build` e instalar la app resultante. Comprobar la sensación.
2. Medir en los navegadores realmente usados: Safari/WebKit y el webview de T3 Code. Si WebKit es mucho más lento,
   documentarlo y recomendar Chromium o la app de escritorio como entorno de trabajo.
3. Añadir el fixture «pages» (raíces de auto layout con alto hug y flex anidado) a `benchmark-canvas-perf-pan.ts`,
   `benchmark-render-edit.ts` y `benchmark-document-sync.ts`. Los benchmarks actuales usan hijos absolutos en
   raíces fijas y por eso no veían C2.
4. Modo de traza en escritorio tras `JAV_ALLOW_DEBUG=1` (`contentTracing`: `cc`, `gpu`, `viz`, `input`,
   `toplevel`) en `desktop/main.ts`.
5. Repetir las mediciones con una copia aislada de los dos documentos reales (`JAV_DOCS_DIR` temporal).
6. Registrar la línea base en `docs/optimize/` y los presupuestos de la sección 3 como comprobación de un script.

Salida: tabla de línea base por navegador y por documento; decisión sobre el entorno de trabajo.

### Fase 1 · Ganancias rápidas de render (3–5 días)

Cambios pequeños e independientes entre sí.

1. **C3 · zoom.** Evitar que el zoom invalide el estilo de todo el mundo. Opciones a evaluar, en este orden:
   `vector-effect: non-scaling-stroke` en los trazos de hit-test (hay que verificar que el grosor en pantalla
   se mantiene con el `viewBox` de `VectorView`); o fijar la variable solo en los `<svg>` de vectores montados.
   `PresenterView.tsx:60` y `PresentStage.tsx:281` usan la misma variable y deben seguir funcionando.
   Verificación: hit-test de vectores a zoom 0,1 / 1 / 8, estados `ui-shots` de vectores.
2. **C6 · `nodeEl`.** Índice `id → elemento` mantenido por registro de refs en `NodeView` (o un `Map` invalidado
   por revisión), usado por `nodeEl`, `pick` y `parentIdOf`. Debe devolver `null` para nodos desmontados, como hoy.
3. **Eventos.** Coalescer `pointermove` y `wheel` a un único `set` por frame (`canvasPointerMove.ts:65,84`,
   `useCanvasWheel.ts:53`), sin perder el último evento al soltar.
4. **C7 · `backdrop-filter`.** Simplificación por zoom: por debajo de un umbral de escala, o durante pan/zoom
   activo, no aplicar `backdrop-filter` en el canvas. Solo el canvas; exportaciones y capturas intactas
   (las capturas ya piden materialización completa).
5. **Compositor.** Evaluar `will-change: transform` en el mundo (Layerize 468 → 155 ms en la prueba). Falta
   comprobar la nitidez del texto al hacer zoom; si se degrada, aplicarlo solo durante el gesto.

Salida: presupuestos de zoom y reordenar cumplidos; `qa-frame-labels.ts` y `qa-canvas-perf-labels.ts` en verde.

### Fase 2 · Culling de raíces hug y de auto layout (1–2 semanas)

Objetivo: que el coste por frame dependa de lo visible, no de lo montado. En los documentos reales la raíz mayor
tiene 1.931 nodos y la página mayor 12.730: desmontar raíces completas basta.

1. Permitir desmontar una raíz con `modelBox(r) === null` cuando existe una caja medida válida en la caché
   (`depsValid`) y las fuentes están asentadas (`settled`). Hoy `geometry.keep` las retiene siempre.
2. Sustituir la raíz desmontada por un marcador con su caja medida, para que la geometría del mundo no cambie.
3. Imanes, reglas, `FrameLabels`, minimapa y `CommentsOverlay` deben leer la caja de la caché para raíces
   desmontadas; quien mida DOM usa `editor/lib/canvasMount.ts` y libera en `finally` (contrato existente).
4. Invalidación: cualquier cambio en las dependencias de la raíz (contenido, fuentes, variables, tema, preview
   responsive) la remonta y la vuelve a medir antes de poder desmontarla otra vez. Scroll interno (`keep`) sigue
   reteniendo la raíz.
5. Segundo paso, solo si hace falta: `content-visibility` no aplica a hijos de auto layout; para una raíz única
   muy grande, culling de secciones de primer nivel con caja medida. No ampliar `subtreeContainment` sin paridad
   geométrica y de capturas.

Riesgos: saltos de layout al remontar, selección o presencia sobre una raíz desmontada (ya cubierto por
`pinned`), capturas (ya piden `request.full`).
Verificación: `benchmark-canvas-perf-pan.ts` con «pages», `benchmark-renderer.ts`, pruebas de `cullModel`,
estados `ui-shots` de canvas, minimapa y comentarios.
Salida: pan ≤ 4 ms/frame en «pages»; ninguna diferencia de píxeles en capturas.

### Fase 3 · Commit O(tocado), sin cambiar el modelo (1–2 semanas)

Objetivo: dejar de redescubrir lo que `applyOps` ya sabe (`ctx.changed`). Compatible con `.jav` y con el
protocolo `doc:delta` actual.

Servidor:
1. `applyOps` devuelve, junto a `changed`, lo necesario para construir el delta: ids tocados, eliminados y padres
   cuyo orden de hijos cambió. `createDocumentDelta(before, after, hint)` compara solo esos registros y la raíz.
   Sin `hint` (undo/redo, restaurar, librerías, ramas) sigue el camino completo.
2. `hub.ts:240` y `revert.ts:247` reutilizan ese delta en vez de calcular cada uno el suyo.
3. `rpc.ts:793`: sustituir `isDeepStrictEqual` del documento por la comparación de lo tocado más raíz
   (variables, temas, páginas, metadatos). Se conserva el contrato de no-op: todas las guardas y el CAS, sin undo
   ni persistencia, y `acknowledgeIf` sigue publicando. `changed` y `effectiveChanged` no cambian de significado.
4. Prueba diferencial obligatoria: para lotes aleatorios, delta con `hint` ≡ delta completo.

Cliente:
5. `applyDocumentDelta` mantiene su índice entre revisiones (por identidad del documento base) y reconstruye
   solo la ruta de los nodos tocados. Conserva la validación del grafo y la identidad de los subárboles intactos.
6. `useRootCulling`: tras un commit, remedir solo las raíces cuyas dependencias cambiaron y diferir la medida a
   `requestAnimationFrame` o `ResizeObserver`, no en el mismo `useLayoutEffect`.
7. Agrupar por frame los commits de agentes que llegan en ráfaga: un único `set` del store por frame, sin
   reordenar revisiones ni saltarse el `doc:resync` ante un desajuste.

Verificación: `benchmark-document-sync.ts`, `benchmark-render-edit.ts`, `benchmark-server-agent-perf.ts`,
`benchmark-chat-streaming.ts`; pruebas de `documentDelta`, `revert` y `sprints13And14`.
Salida: commit ≤ 16 ms en cliente; delta ≤ 2 ms en servidor para un `update`.

### Fase 4 · Núcleo incremental (3–5 semanas)

Objetivo: quitar el clon completo y los recorridos de árbol entero de `applyOps`. Es el cambio más invasivo en
`core`; va después de la fase 3 para medir cuánto queda por ganar (28 ms de 70 ms hoy).

1. **Índice por documento.** `id → { nodo, padre, página }` asociado al documento inmutable (`WeakMap`),
   construido una vez y derivado de forma incremental. `locate`, `collectIds` y `findResolved` lo usan.
2. **Copia por ruta.** `applyOps` deja de llamar a `cloneDocumentData` sobre todo el documento: copia solo la
   ruta raíz → nodo tocado (structural sharing). Exige auditar que ninguna op ni normalizador muta un subárbol
   compartido. `cloneDocumentData` se mantiene para historial y quien necesite objetos independientes.
3. **Validadores incrementales**, uno por uno y cada uno con prueba diferencial contra su versión completa:
   `componentCycles`, `dataDocumentProblem`, `checkCodeConnect`, `checkSlots`, `checkVariantSets`,
   `checkComponentProps`, `normalizeVectors`, `normalizeMasks`, `normalizeGroups`, `responsiveProblem`,
   `codeLayerProblem`. Patrón ya usado por prototipos y motion: detectar uso antes de indexar, sin cachear
   ausencia entre lotes. Un validador que dependa de relaciones globales (ciclos de componentes, librerías)
   solo se acota si lo tocado no puede afectarlas; si hay duda, recorre todo.
4. Opción de respaldo: un modo de comprobación (pruebas y `JAV_DEV`) que ejecuta además la validación completa
   y falla si difiere.

Riesgo principal: aceptar un documento inválido. Por eso cada validador se migra por separado, con pruebas
diferenciales y de propiedades, y revisión de `jav-security-reviewer`.
Verificación: `benchmark-core-perf.ts`, `benchmark-document-clone.ts`, `benchmark-mutation-fanout.ts`, suite
completa.
Salida: `applyOps` de un `update` ≤ 3 ms a 15k nodos y ≤ 8 ms a 50k.

### Fase 5 · Persistencia, apertura y arranque (1 semana)

1. `stringify` + sha256 + gzip en `worker_threads`. El documento es inmutable tras el commit, pero pasarlo al
   worker implica copia estructurada: medir; alternativa, serializar por páginas y reutilizar el texto de las
   páginas sin cambios.
2. Instantáneas del historial en JSON compacto (2,5× menos bytes). El `.jav` del usuario sigue indentado para
   que siga siendo legible en git.
3. Historial como deltas inversos con instantánea completa periódica. Cambia el formato privado de
   `.jav-history`, no el `.jav`; necesita lectura de ambos formatos y la misma garantía de respaldo duradero
   antes de restaurar.
4. Apertura: validación zod compilada (`z.compile`, el repo ya está en zod 4.6) o en worker; hoy 248 ms en el
   documento de 8,7 MB.
5. Escritorio (`desktop/main.ts`, `scripts/build-desktop.ts`): `v8CacheOptions: "bypassHeatCheck"`, arrancar el
   servidor en paralelo con `loadShellPath()`, `module.enableCompileCache()` en `src/server/main.ts` si el Node
   de Electron lo trae, `minify` de `server.mjs` y `mcp.mjs`. No forzar flags de GPU.
6. Imágenes: mantener `attachment:` en el documento y resolver al pintar o exportar sería una migración de
   formato. No es un coste actual (0 % de `data:`); se deja anotado, fuera de este plan.

Verificación: `benchmark-documents.ts`, `check-loading-perf.ts`, pruebas de `historyFiles`/`historyIndex`,
aceptación de escritorio acotada.

### Fase 6 · Spike híbrido HTML-in-Canvas (2 semanas de spike; después se decide)

Solo si tras las fases 1–3 la vista general de un documento con miles de nodos visibles sigue por encima del
presupuesto. La fase 2 no ayuda cuando todo está en pantalla con el zoom alejado.

1. Confirmar con la documentación oficial vigente el estado de la API (`canvas` con contenido dibujable,
   `drawElementImage`, variantes WebGL/WebGPU) y en qué versión de Electron está activa sin flag. Lo investigado
   apunta a Chromium 157; hay que verificarlo antes de planificar.
2. Prototipo aislado: raíces inactivas capturadas a textura y compuestas en un canvas; la raíz seleccionada o en
   edición sigue siendo DOM vivo. Medir pan/zoom y memoria de GPU con «pages» ×4.
3. Alternativa sin API nueva: LOD por bitmap de raíces lejanas o pequeñas con el exportador actual.
4. Criterios para seguir: ≥ 3× en vista general, sin diferencia visible de píxeles a zoom 1, y camino DOM
   intacto como respaldo para Safari/Firefox.

Salida: informe con decisión. No se integra nada en el editor durante el spike.

### Fase 7 · Rust/WASM puntual (opcional)

Solo donde un perfil muestre cómputo puro dominante y los datos puedan quedarse en la memoria del módulo:
booleanas de trayectos (`operations/boolean.ts`, hoy `polygon-clipping`), vectorización (`assets/trace.ts`),
recompresión de imágenes, parseo de `.fig`. Cada módulo: benchmark previo, carga diferida fuera del bundle
inicial, misma salida que la versión TS en pruebas diferenciales, y empaquetado comprobado en escritorio, CLI y
VSIX. No se toca el render ni `applyOps`.

## 5. Orden y dependencias

```
Fase 0 ──► Fase 1 ──► Fase 2 ─────────────► Fase 6 (condicional)
       └─► Fase 3 ──► Fase 4
                 └──► Fase 5              Fase 7 (independiente, opcional)
```

- Las fases 1–2 (editor) y 3 (servidor + sync) no comparten archivos salvo `useRootCulling.ts`
  (fase 2 y punto 6 de la fase 3): pueden ir en paralelo si ese punto se hace después de la fase 2.
- Fases 0–3: unas 4–6 semanas de una persona (estimación). Cubren las causas C1–C7.
- La fase 4 se decide con los números que deje la fase 3.

## 6. Reglas del plan

- Medir antes y después con el mismo fixture, en producción; CPU sin `--renders`.
- No equiparar Chrome, Electron empaquetado y WebKit: cada uno se acredita por separado.
- Contratos a conservar, de `AGENTS.md`: lotes atómicos y sus guardas, `changed` frente a `effectiveChanged`,
  ack de no-op, identidad de subárboles en `applyDocumentDelta`, invalidación de `renderStore`, materialización
  temporal con liberación, tope del bundle inicial.
- Cada optimización incremental lleva una prueba diferencial contra el camino completo.
- Si un cambio mueve una capa o un contrato, se actualizan `AGENTS.md`, `tests/architecture.test.ts` y la skill
  `jav-ui-performance` en el mismo cambio.

## 7. Fuentes

- Figma: [render con WebGPU](https://www.figma.com/blog/figma-rendering-powered-by-webgpu/),
  [multijugador](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/),
  [Rust en producción](https://www.figma.com/blog/rust-in-production-at-figma/).
- Penpot: [salida del DOM](https://community.penpot.app/t/its-time-for-penpot-to-almost-move-away-from-the-dom/6437),
  [estado del render WebGL](https://community.penpot.app/t/whats-next-for-the-penpot-webgl-renderer/10627).
- tldraw: [rendimiento](https://tldraw.dev/sdk-features/performance), [señales incrementales](https://signia.tldraw.dev/docs/incremental).
- HTML-in-Canvas: [propuesta WICG](https://github.com/WICG/html-in-canvas).
- DOM: [`content-visibility`](https://web.dev/articles/content-visibility).
- Pencil: [formato `.pen`](https://docs.pen.dev/for-developers/the-pen-format), [archivos](https://docs.pen.dev/core-concepts/pen-files),
  [código en canvas](https://docs.pen.dev/core-concepts/code-on-canvas).
- Tauri: [sidecar de Node](https://v2.tauri.app/learn/sidecar-nodejs/), [60 fps en macOS](https://github.com/tauri-apps/tauri/issues/13978).
- Zod: [4.5, esquemas compilados](https://zod.dev/blog/zod-4-5).
