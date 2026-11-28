# Fase 0 · Línea base de rendimiento · 2026-11-28

Línea base del plan [`2026-11-28-performance-plan.md`](2026-11-28-performance-plan.md). Todo medido el
2026-11-28 en Apple M5 (10 núcleos, 24 GB), Chrome 158 headless con GPU Metal, viewport 1440×900, DPR 1,
servidor/documentos/perfil aislados y editor compilado de `master` (`556d274`).

## Herramientas nuevas

| Script | Qué mide |
|---|---|
| `scripts/benchmark-interactions.ts` | Gestos reales por CDP (pan, zoom, hover, selección, arrastre con cancelación, 20 lotes RPC de texto y de color) con trazas de Chrome por fase del ciclo de vida y la prueba de culling (alejar la cámara 36.000 px). Comprueba los presupuestos del plan; `--enforce` sale con 1 si falla alguno. `--dev` sirve el editor con Vite; `--doc ruta.jav --page N` mide una copia temporal de un documento propio (el informe guarda recuentos, no contenido). |
| `scripts/benchmark-batch-pipeline.ts` | Coste por etapa de un lote de una propiedad en Node: `applyOps`, comparación de no-op, delta, aplicar delta, guardado y apertura, a 1k / 13k / 50k nodos y con la carga mixta. |
| `scripts/benchmark/pagesFixture.ts` | Documento sintético con la forma de los reales: raíces de 1280 con auto layout vertical y alto hug, flex anidado. 13.335 nodos, raíz mayor 1.905. |

`Session.debugPort` (harness y sesión de escritorio) permite abrir una segunda conexión CDP para `Tracing`.

Las fases de la traza (`mainThread`) se anidan: `script` incluye el estilo y layout forzados desde JS. Para
sumar, usar `cpu` (`Performance.getMetrics`).

## Interacciones

`ms/frame` = `TaskDuration` del renderer / frames de rAF durante el gesto. Commit = hilo principal del cliente
por lote (`TaskDuration` / 20).

| Escenario | Nodos montados | Culling al alejar | Pan ms/frame | Zoom: estilo · frames > 33 ms | Commit cliente (texto · color) | RPC lote (mediana) | Carga |
|---|---|---|---|---|---|---|---|
| Fixture «pages», prod | 13.335 | 7/7 montadas, 0 visibles | 9,2 | 874 ms · 56/143 | 82,6 · 55,7 ms | 18–19 ms | 0,63 s |
| Fixture «pages», Vite dev | 13.335 | 7/7, 0 visibles | 9,4 | 844 ms · 53/157 | 105,8 · 82,0 ms | 18–19 ms | 3,77 s |
| Documento real A, página 1 (abre por defecto) | 383 | — | 1,6 | 74 ms · 0 | 19,0 · 15,8 ms | 31–33 ms | 0,34 s |
| Documento real A, página 2 (6.543 nodos) | 8.510 | 9/9, 0 visibles | 2,5 | 641 ms · 0 | 42,7 · 36,8 ms | 19 ms | 0,73 s |
| Documento real B, página 1 (abre por defecto) | 1.719 | — | 1,7 | 160 ms · 0 | 35,4 · 31,2 ms | 56–57 ms | 0,49 s |
| Documento real B, página 2 (12.730 nodos) | 14.772 | 12/12, 0 visibles | 3,6 | 1.110 ms · 1/146 | 63,0 · 55,6 ms | 47 ms | 0,79 s |

A = `proyecto-jav-3` (4,2 MB), B = `proyecto-jav-2` (9,2 MB). Nodos montados > nodos de la página por la
expansión de instancias.

Desglose del fixture «pages» en prod (traza, ms totales del gesto):

| Gesto | Paint | Layerize | Estilo | JS (`ScriptDuration`) |
|---|---|---|---|---|
| Pan (90 eventos) | 914 | 1.371 | 36 | 91 |
| Zoom (60 eventos) | 1.109 | 912 | 874 | 67 |
| Arrastre (90 movimientos) | 102 | 66 | 4 | 430 (4,8 ms por movimiento) |
| Commit de texto (20) | 409 | 595 | 28 | 724, con 2.396 `getBoundingClientRect` por commit |

## Tubería de un lote (Node 24.22)

Mediana de 9 ejecuciones, `update` de color en el último texto del documento. Delta resultante: 166–167 bytes
en todos los casos.

| Documento | MB | `applyOps` | No-op (`isDeepStrictEqual`) | `createDocumentDelta` | Servidor por lote | + punto de control de agente | `applyDocumentDelta` (cliente) | Guardado bloqueante | Abrir: `validateDocument` |
|---|---|---|---|---|---|---|---|---|---|
| pages 1k | 0,39 | 1,3 | 0,5 | 1,9 | 3,7 | 5,6 | 0,7 | 0,8 | 9 |
| pages 13k | 4,7 | 11,5 | 4,7 | 23,1 | 39,4 | 62,4 | 9,6 | 10,1 | 99 |
| mixta 15k | 4,7 | 15,0 | 6,1 | 30,0 | 51,1 | 81,1 | 11,5 | 10,1 | 111 |
| pages 50k | 17,5 | 46,9 | 18,1 | 98,5 | 163,5 | 262,0 | 44,1 | 38,4 | 359 |

«+ punto de control» suma el segundo `createDocumentDelta` de `recordCommit` cuando hay un encargo de agente
abierto (calculado, no cronometrado de punta a punta).

## Presupuestos (sección 3 del plan)

| Presupuesto | Fixture «pages», prod | Estado |
|---|---|---|
| Pan ≤ 4 ms/frame | 9,2 | ✗ |
| Zoom: frames > 33 ms ≤ 5 | 56 | ✗ |
| Arrastre: JS ≤ 1,5 ms por movimiento | 4,8 | ✗ |
| Commit de texto ≤ 16 ms en cliente | 82,6 | ✗ |
| Commit de color ≤ 16 ms en cliente | 55,7 | ✗ |

## Conclusiones

1. **El culling no desmonta raíces con auto layout ni alto hug, confirmado en documentos reales.** En las dos
   páginas pesadas quedan montadas todas las raíces (9/9 y 12/12) aunque ninguna esté en pantalla. Causa C2.
2. **Lo que más se nota en los documentos reales es el commit, no el pan.** En la página pesada de B, cada lote
   cuesta ~63 ms de hilo principal en el cliente y 47 ms en el servidor; 20 de 20 lotes pierden frames. Con
   agentes escribiendo en ráfaga, eso es lentitud continua. Causas C4 y C5.
3. **El zoom recalcula el estilo de todo el mundo**: 1,1 s de estilo en 60 pasos en la página pesada de B.
   Causa C3.
4. **El pan en documentos reales todavía cabe en el frame** (2,5–3,6 ms) en Chrome con un M5; el fixture
   «pages» (9,2 ms) es más exigente por sus sombras, textos con ajuste de línea y tarjetas con borde.
5. **El build de desarrollo no explica la lentitud por sí solo.** Carga 6× más lenta (3,8 s frente a 0,6 s) y
   2–3× más JS por gesto, pero el estilo, paint y layerize (lo dominante en pan y zoom) son iguales. Usar
   producción ayuda en arrastre y commit, no en pan ni zoom.
6. La página que se abre por defecto en ambos documentos es ligera y va fluida; la lentitud aparece al trabajar
   en la segunda página.

## Pendiente de la fase 0

- **Safari/WebKit y el webview de T3 Code**: son los navegadores con conexiones vivas al editor. Automatizar
  Safari exige activar «Permitir automatización remota» (menú Desarrollo); queda como paso manual.
- **Electron empaquetado actual**: `release/` es del 20-nov, anterior a HEAD. Medir con
  `npm run desktop:build` y `JAV_BENCH_DESKTOP=<ejecutable> npx tsx scripts/benchmark-interactions.ts`.
- Modo de traza de escritorio (`contentTracing`), punto 4 del plan.
- Repetir con DPR 2: el diagnóstico previo no vio cambios en el hilo principal, pero no en la GPU.

## Estado de la suite

`npm run typecheck` en verde. `npm test`: 4.336 de 4.347; los 11 fallos son pruebas con Chrome real del
sandbox de código, plugins y registries («Plugin cancelado o tiempo de ejecución agotado» en ~1 s). Fallan igual
sin los cambios de esta fase (comprobado con `tests/server/plugins/runtime.test.ts` sobre `master`). Chrome
instalado: 158.0.8127.37. Causa sin investigar; fuera del alcance de este plan.

## Reproducir

```sh
npm run build
npx tsx scripts/benchmark-interactions.ts --out .factory/perf/pages-prod.json
npx tsx scripts/benchmark-interactions.ts --dev --out .factory/perf/pages-dev.json
npx tsx scripts/benchmark-interactions.ts --doc documents/<doc>.jav --page 1 --out .factory/perf/real.json
npx tsx scripts/benchmark-batch-pipeline.ts --out .factory/perf/pipeline.json
```
