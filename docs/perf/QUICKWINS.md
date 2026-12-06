# Quick wins Q1–Q4 y Q6 (docs/perf/ULTRAREVIEW.md)

Rama `perf/quick-wins`, desde `perf/investigation`. Un commit por punto. Métricas del arnés `scripts/perf/ultrareview.ts`
(app empaquetada, CDP): **síncrono** = `handler` (despacho del evento hasta devolver el control), **latencia** = del
`timeStamp` del evento al final del siguiente frame (`frameLatency` en gestos continuos, `firstFrame` en discretos),
**asentado** = última mutación del DOM. Medianas de las p50 por corrida.

## Método

- Baseline «antes» completa: `docs/perf/evidence/before-quickwins/` (1k, 10k y 50k × 3, 2026-12-06).
- La máquina no estuvo en reposo: otra sesión de agente (`~/Projects/firetechcrm`) lanzaba typecheck, lint y vitest
  a ratos (load 3–9; 9,5 al cerrar la corrida 3 de 50k). Por eso cada punto se mide **A/B intercalado**: copia de la app
  «antes» (`release/` antes de Q1, guardada fuera del repo) y la app nueva, mismas opciones y mismo rato, con `uptime`
  antes y después. Comparar solo dentro de cada tabla.
- Escenarios caros ajenos al punto se saltan con `--skip` (capturas, búsqueda, deshacer/rehacer, fit-pan/zoom,
  marquee, commit remoto); `--skip-cold --no-trace --profile 0`, 2 corridas por tamaño.

## Q1 · F1 — culling sin trabajo O(raíces) por frame

Cambio: `nodesById` es un `Map` plano por snapshot (copiado de los índices por raíz ya cacheados; «gana el último» se
conserva); las dependencias de una medida separan ids reales (`components`) de cadenas sin nodo (`missing`, que siguen
invalidando si aparece un nodo con ese id); las raíces sin medida vigente se calculan una vez por
(documento, raíces, índice, versión de la caché) en `createValidity`, y el efecto de cada render solo cruza conjuntos.

Evidencia: `docs/perf/evidence/quickwins/q1-{before,q1}/` · load 6,6 → 2,9 (antes) y 2,9 → 2,7 (Q1).

| tamaño | escenario | síncrono p50 antes → después | latencia p50 antes → después | asentado p50 antes → después |
|---|---|---|---|---|
| 10000 | pan | 5.6 → 0.8 | 24.8 → 18.2 | — |
| 10000 | hover | 4.7 → 0.8 | 10.2 → 8.5 | — |
| 10000 | select | 12.9 → 11.5 | 29.1 → 29.8 | 34.5 → 31.5 |
| 10000 | select-root | 14.0 → 12.4 | 30.4 → 28.2 | 33.6 → 32.6 |
| 10000 | drag | 6.3 → 1.0 | 15.2 → 8.8 | — |
| 10000 | nudge | 0.6 → 0.6 | 26.0 → 22.1 | 26.4 → 24.9 |
| 10000 | text-commit | — | 26.2 → 13.8 | 59.5 → 50.4 |
| 10000 | zoom-to-fit | 1.2 → 1.2 | 392.8 → 370.2 | 434.8 → 411.0 |
| 50000 | pan | 161.3 → 1.1 | 181.7 → 20.9 | — |
| 50000 | hover | 144.7 → 1.2 | 151.3 → 9.4 | — |
| 50000 | select | 161.1 → 11.9 | 331.1 → 34.1 | 331.2 → 38.2 |
| 50000 | select-root | 166.6 → 11.6 | 328.4 → 27.8 | 329.9 → 33.3 |
| 50000 | drag | 171.1 → 1.9 | 178.1 → 9.4 | — |
| 50000 | nudge | 1.5 → 0.8 | 217.8 → 50.5 | 221.1 → 50.7 |
| 50000 | text-commit | — | 187.7 → 18.9 | 416.4 → 151.1 |
| 50000 | zoom-to-fit | 2.5 → 2.0 | 4570.7 → 4198.0 | 5099.5 → 4730.1 |

Lectura:
- Esperado (informe): 50k hover/select/pan/drag ~200 → ~1–5 ms síncronos. Medido: pan, hover y drag 1,1–1,9 ms
  (objetivo ≤ 5 ms cumplido). Select 11,9 ms: ya no escala con el tamaño (igual que a 10k); el resto es F6 (Q4).
- Prueba de regresión: `tests/editor/features/canvas/cullModel.test.ts` · «F1: buscar y validar una raíz no escala con
  el número de raíces» cuenta las lecturas de `Map` con 10 y con 2000 raíces; otras dos cubren «gana el último», ids que
  reaparecen y la memoización por versión.
