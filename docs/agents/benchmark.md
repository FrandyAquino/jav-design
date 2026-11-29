# Benchmark de diseño con agentes reales

`scripts/bench-design.ts` mide la calidad de lo que entregan el Diseñador y la crítica automática del chat sobre 6 encargos fijos, con modelos reales. Sirve para comparar cambios en prompts, guías, herramientas o en el Crítico, siempre contra el mismo conjunto de encargos.

## Qué ejecuta

- Servidor, documentos, `JAV_PRIVATE_DIR` y Chrome aislados (`scripts/benchmark/harness.ts`). El editor solo hace de puente para las capturas.
- Un documento con un frame blanco vacío por encargo. El encargo nombra su frame y prohíbe tocar el resto:

| id | encargo | frame(s) |
|---|---|---|
| `pricing` | Tarjeta de precios Pro (escritorio) | `b-pricing` 1280×800 |
| `login` | Login móvil | `b-login` 390×844 |
| `dashboard` | Cabecera de dashboard con 4 KPIs | `b-dashboard` 1440×360 |
| `settings` | Formulario de ajustes con error de validación | `b-settings` 1280×900 |
| `hero` | Hero de landing | `b-hero` 1440×900 |
| `deck` | Mini deck de 3 diapositivas | `b-deck-1…3` 1280×720 |

- Diseñador: Claude `claude-sonnet-5-5`, 1 USD por turno (`--max-budget-usd`), permisos Editar, sin plan.
- Crítica automática: `--rounds` (1 por defecto). Por defecto el Crítico es **de la otra familia** (`criticProvider: "other"`, Codex con su modelo por defecto). Si Codex no está instalado, critica Claude. `--critic same` fuerza el mismo proveedor.
- Encargos en paralelo de 2 en 2 (`--concurrency`, máximo 3). Si el gasto en USD supera `--max-usd` (10 por defecto), se paran los hilos vivos y los encargos que faltan quedan como `aborted`.

## Cómo ejecutarlo

```sh
npx vite build                                   # el editor compilado (dist/) hace de puente para las capturas
npx tsx scripts/bench-design.ts                  # simulacro: plan sin gastar
npx tsx scripts/bench-design.ts --live           # ejecución real (≈ 6–8 USD con 1 ronda)
npx tsx scripts/bench-design.ts --live --only pricing,login --critic same --rounds 2
```

Otras opciones: `--timeout-min 20` (por encargo), `--port 4996` (servidor y CDP en `port+1`), `--dist dist`, `--out <carpeta>`.

Requiere los CLI `claude` y, para el Crítico de la otra familia, `codex`, con sus cuentas iniciadas.

## Qué guarda

En `.factory/bench/design-<fecha>/` (o `--out`):

- `summary.json`: configuración, runtime, totales y un resultado por encargo.
- `<frame>.png`: captura de cada frame final (RPC `screenshot`, el mismo camino que `jav_screenshot`).
- `<encargo>.thread.json`: el hilo completo y el texto íntegro de cada mensaje del Crítico (antes de que el servidor oculte el bloque json).
- `bench.jav`: el documento final.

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

```sh
npx tsx scripts/bench-design.ts --compare .factory/bench/design-A/summary.json .factory/bench/design-B/summary.json
```

Para cada encargo muestra errores, avisos, nota final, aprobado y coste (antes→después, y si mejora o empeora), y al final los totales. No lanza nada.

Cómo leerlo:

- Lo más fiable es la auditoría: es determinista sobre el documento. Las notas del Crítico varían de una ejecución a otra, y con `--critic other` y `--critic same` no son comparables entre sí.
- Una sola ejecución es una muestra. Antes de dar por buena una mejora pequeña, repite los encargos afectados con `--only`.
- Compara siempre con la misma `--critic`, las mismas `--rounds` y el mismo modelo del Diseñador.

## Crítico de la otra familia

Un modelo que juzga tiende a favorecer lo que escribe su propia familia. Por eso el turno del Crítico de la cadena usa el otro proveedor (Claude ↔ Codex) con su modelo por defecto. El Diseñador conserva su sesión. La sesión del Crítico pertenece al proveedor que la abrió (`thread.criticProvider`) y no se reanuda con el otro. El Crítico sigue en solo lectura: `READ_TOOLS`, `-s read-only` / `sandbox_mode="read-only"` y `--ignore-user-config` en Codex, y `--tools ""`, `--allowedTools` y `dontAsk` en Claude. La persona puede cambiarlo en el menú de modo del chat, en «Crítico de la otra familia». La preferencia se guarda con los ajustes del proveedor. Grupos, jueces de variantes, equipos y proveedores por API siguen con su propio proveedor.

`scripts/check-critic-live.ts` mantiene `--critic same` por defecto (sus comprobaciones leen la sesión del Crítico de Claude). Con `--critic other`, toma el texto del Crítico capturado por el WS.
