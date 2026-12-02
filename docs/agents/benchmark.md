# Benchmark de diseño con agentes reales

`scripts/bench-design.ts` mide la calidad de lo que entregan el Diseñador y la crítica automática del chat sobre conjuntos fijos de encargos, con modelos reales. Sirve para comparar cambios en prompts, guías, herramientas o en el Crítico, siempre contra el mismo conjunto de encargos.

## Qué ejecuta

`--set skills` añade los contratos `skill-copy` y `skill-review`. `--skills on|off` permite enviar el mismo brief con o sin el nombre real de la skill en `agent:send`. El catálogo de modelos del preflight sale de `capabilities` del servidor; `providers` conserva aliases de compatibilidad y no es ese catálogo canónico.

- Servidor, documentos, `JAV_PRIVATE_DIR` y Chrome aislados (`scripts/benchmark/harness.ts`). El editor solo hace de puente para las capturas.
- Un documento sembrado idéntico por repetición, con frames vacíos para creación y contenido existente para edición. El encargo nombra su frame y prohíbe tocar el resto:

| id | encargo | frame(s) |
|---|---|---|
| `pricing` | Tarjeta de precios Pro (escritorio) | `b-pricing` 1280×800 |
| `login` | Login móvil | `b-login` 390×844 |
| `dashboard` | Cabecera de dashboard con 4 KPIs | `b-dashboard` 1440×360 |
| `settings` | Formulario de ajustes con error de validación | `b-settings` 1280×900 |
| `hero` | Hero de landing | `b-hero` 1440×900 |
| `deck` | Mini deck de 3 diapositivas | `b-deck-1…3` 1280×720 |

- Diseñador: Claude `claude-sonnet-5-5`, 1 USD por turno (`--max-budget-usd`), permisos Editar, sin plan.
- Crítica automática: `--rounds` (1 por defecto). Por defecto el Crítico es **de la otra familia** (`criticProvider: "other"`, Codex con su modelo por defecto). Si Codex no está disponible, el benchmark falla antes de enviar encargos; no cambia de familia. `--critic same` fuerza el mismo proveedor.
- Encargos en paralelo de 2 en 2 (`--concurrency`, máximo 3). Si el gasto en USD supera `--max-usd` (10 por defecto), se paran los hilos vivos y los encargos que faltan quedan como `aborted`.

## Cómo ejecutarlo

```sh
npx vite build                                   # el editor compilado (dist/) hace de puente para las capturas
npx tsx scripts/bench-design.ts                  # simulacro: plan sin gastar
npx tsx scripts/bench-design.ts --live           # ejecución real (gasto real; Codex no informa USD)
npx tsx scripts/bench-design.ts --live --only pricing,login --critic same --rounds 2
```

Otras opciones: `--timeout-min 20` (por encargo), `--port 4996` (servidor y CDP en `port+1`), `--dist dist`, `--out <carpeta>`.

Requiere los CLI `claude` y, para el Crítico de la otra familia, `codex`, con sus cuentas iniciadas.

## Qué guarda

En `.factory/bench/design-<fecha>/` (o `--out`):

- `summary.json`: configuración, huellas de fuentes, runtimes, totales, agregados y un resultado por encargo y repetición.
- `run-<n>/<frame>.png`: captura de cada frame final (RPC `screenshot`, el mismo camino que `jav_screenshot`).
- `run-<n>/<encargo>.thread.json`: el hilo completo y el texto íntegro de cada mensaje del Crítico (antes de que el servidor oculte el bloque json).
- `run-<n>/bench.jav`: el documento final.

Por encargo se puntúa:

| campo | origen |
|---|---|
| `audit.errors` / `audit.warnings` | `auditDesign` sobre los frames del encargo, en el documento final |
| `scores.first` / `scores.last` (+ medias) | rúbrica json del Crítico en la primera y última ronda |
| `approved` | el servidor aprobó en alguna ronda (sin alta/media y notas ≥ 7) |
| `findings` | recuento por gravedad de la última crítica |
| `resolved` | campo opcional `"resolved"` del Crítico en rondas ≥ 2 |
| `rounds`, `durationMs` | líneas de estado y marcas de tiempo del hilo |
| `costUsd`, `tokens` | uso de los streams. Codex no informa USD: su coste no entra en `costUsd` y solo aparece en `tokens.critic` |
| `habits` | primeras herramientas, lotes, capturas, auditorías, `get_nodes`, guías y `text_fit` del Diseñador, más las herramientas del Crítico |

Al final se imprime una tabla con una fila por encargo y un total.

## Comparar ejecuciones

Para un experimento de skills, ejecutar cada caso por separado con `--only skill-copy` o `--only skill-review`, `--concurrency 1`, `--repeat 3` y parámetros idénticos; cambiar únicamente `--skills off` por `--skills on`. Comparar con `--compare antes.json después.json --compare-skills`: exige misma semilla, casos, fuentes del servidor y evaluador, modelo y demás ajustes. No se interpreta una pequeña diferencia de nota como mejora demostrada.

`summary.acceptance` separa ejecución completa, capturas, contratos incumplidos y errores del editor. El proceso devuelve código 1 ante muestras incompletas, falta de captura o edición incumplida, aunque el proveedor haya terminado sin error. Las notas subjetivas y avisos de auditoría se informan por separado. En un caso aislado se comprueba también el resto del documento; con casos compartidos solo los frames atribuibles. Las huellas incluyen skills, guía de decks y contratos de ejemplo. El esfuerzo nulo conserva la política de diseño del servidor; no significa que el CLI vaya a recibir necesariamente esfuerzo bajo o automático.

```sh
npx tsx scripts/bench-design.ts --compare .factory/bench/design-A/summary.json .factory/bench/design-B/summary.json
```

Para cada encargo muestra agregados antes/después separados: defectos estáticos, señales contextuales, incumplimientos de edición, nota subjetiva y USD informados. Incluye n, ausencias, media, mínimo y máximo. No lanza nada ni declara una mejora de calidad por una variación de nota. Rechaza resúmenes sin metadata v2 y diferencias de encargos, semillas, configuración o evaluador estático.

Cómo leerlo:

- La auditoría es determinista, pero contiene heurísticas: solo contraste y tokens inexistentes se cuentan como defectos estáticos; el resto requiere contexto o medición visual. Las notas del Crítico varían de una ejecución a otra, y con `--critic other` y `--critic same` no son comparables entre sí.
- Una sola ejecución es una muestra. Antes de dar por buena una mejora pequeña, repite los encargos afectados con `--only`.
- Compara siempre con la misma `--critic`, las mismas `--rounds` y el mismo modelo del Diseñador.

## Crítico de la otra familia

Un modelo que juzga tiende a favorecer lo que escribe su propia familia. Por eso el turno del Crítico de la cadena usa el otro proveedor (Claude ↔ Codex) con su modelo por defecto. El Diseñador conserva su sesión. La sesión del Crítico pertenece al proveedor que la abrió (`thread.criticProvider`) y no se reanuda con el otro. El Crítico sigue en solo lectura: `READ_TOOLS`, `-s read-only` / `sandbox_mode="read-only"` y `--ignore-user-config` en Codex, y `--tools ""`, `--allowedTools` y `dontAsk` en Claude. La persona puede cambiarlo en el menú de modo del chat, en «Crítico de la otra familia». La preferencia se guarda con los ajustes del proveedor. Grupos, jueces de variantes, equipos y proveedores por API siguen con su propio proveedor.

`scripts/check-critic-live.ts` mantiene `--critic same` por defecto (sus comprobaciones leen la sesión del Crítico de Claude). Con `--critic other`, toma el texto del Crítico capturado por el WS.

## Contexto y repeticiones

`--set contextual` añade dos encargos de edición: `dense-edit` cambia el estado y color de una factura en una tabla de escritorio de 12 filas, con tipografía de 13 px; `brand-edit` cambia solo la fecha de un cartel editorial ya aprobado con dos acentos y dos familias. `--set all` reúne core (6), extended (6) y contextual (2). `--only` selecciona ids de cualquier conjunto y rechaza los desconocidos.

```sh
npx tsx scripts/bench-design.ts --set contextual --repeat 3 --concurrency 1
# Añadir --live únicamente para ejecutar modelos reales.
```

`--repeat 1…10` crea sesiones, procesos y documento nuevos para cada repetición. No reutiliza el diseño anterior ni sesiones de agentes. Las muestras que no llegan a ejecutarse quedan como `aborted`; los agregados conservan su ausencia y excluyen resultados de ejecuciones fallidas. El presupuesto de USD informados abarca todas las repeticiones. Con concurrencia, varios encargos comparten documento y pueden introducir tokens globales: para aislar ese efecto usa un único `--only` y `--concurrency 1` en ambos lados.

`editContract` compara propiedades, identidad, presencia y orden de los nodos de los frames sembrados, permitiendo únicamente las propiedades pedidas con los valores esperados. `violations` registra cambios ajenos y `unmet` cambios pedidos ausentes. Es una comprobación de esos frames; no atribuye mutaciones globales de otros hilos ni sustituye la captura visual.

## Reproducibilidad y límites de evidencia

`metadata` contiene versión de criterio del evaluador, hash de briefs y documento inicial, configuración completa, Node/plataforma y SHA-256 de fuentes relevantes del servidor, harness y evaluador. `--server-root` toma las huellas del servidor desde ese checkout; el evaluador estático sigue siendo el local y se identifica aparte. Son huellas de fuentes relevantes, no una imagen de toda la máquina o sus fuentes tipográficas. El runtime registra ejecutable, versión y directorio del editor; prepara el mismo bundle y entorno de fuentes para comparaciones visuales.

El preflight rechaza modelos o esfuerzos desconocidos y un servidor que no ofrece el modelo solicitado. Si el hilo selecciona otro modelo/proveedor, registra el error, excluye esa muestra de los agregados de calidad y detiene nuevos encargos. `models` distingue el modelo seleccionado del último modelo observado en el stream, que puede ser desconocido; no inventa el modelo real del Crítico. Las diferencias de versión/configuración externa del CLI y el muestreo del modelo pueden impedir atribuir una diferencia al prompt, aunque la configuración solicitada coincida.

`costUsd: null` significa sin dato; un número suma solo USD informados. `costCoverage: reported-only` también se mantiene cuando hay tokens de Codex sin coste. El límite de gasto controla esa suma conocida; no es un límite del coste total de ambos proveedores. Los tokens conservan el uso informado sin convertirlo a dólares.

La política contextual y sus límites están en [contextual-design.md](contextual-design.md). Un simulacro acredita selección, semilla y metadatos; no acredita funcionamiento del harness en vivo, capturas ni calidad generada.
