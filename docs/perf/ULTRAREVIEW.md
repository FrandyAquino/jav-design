# ULTRAREVIEW · Rendimiento de Jav Design (escritorio)

Fecha: 2026-12-06 · rama `perf/investigation` · app medida: build de producción empaquetado `release/mac-arm64/Jav Design.app` (commit `02a32dc`, árbol limpio según su recibo, Electron 44.10.0).
Investigación de solo lectura: no se ha cambiado código de la app. Lo añadido son herramientas de medida en `scripts/perf/` y la evidencia de `docs/perf/evidence/`.

**Cómo reproducir todo**

```bash
npm run perf:ultrareview
```

Ejecuta la escalera 100 / 1.000 / 10.000 / 50.000 nodos, 3 corridas por tamaño y 6 arranques en frío, con perfiles de CPU a 10k y 50k. Escribe `report.json` y `summary.md` en `docs/perf/evidence/<fecha>/`, y los artefactos pesados (trazas, `.cpuprofile`, heap) en `.factory/perf/ultrareview/<fecha>/`. Tarda unos 35 minutos. Opciones: `--sizes`, `--runs`, `--cold`, `--profile`, `--heap`, `--skip-cold`, `--no-trace`, `--out`, `--raw`.

Herramientas complementarias:
- `npx tsx scripts/perf/diagnose.ts --nodes 1000|50000`: cadena de mutaciones tras confirmar un texto y perfiles de hover, pan, seleccionar, flechas, ⌘K, confirmar texto y encajar.
- `npx tsx scripts/perf/attribute.ts <perfil> <build>`: atribuye un `.cpuprofile` de producción a `src/file:line`. El build sale de `npx vite build --sourcemap --outDir <dir>`, que genera los mismos nombres con hash que la app empaquetada (verificado).
- `npx tsx scripts/perf/summarize.ts <report.json>`: regenera el resumen.

**Desviaciones respecto al brief, explícitas**
- No se usó Playwright `_electron`. No está instalado y añadirlo es una dependencia nueva. El arnés reutiliza el CDP propio del repo (`scripts/benchmark/desktopSession.ts`): lanza la app empaquetada con perfil, documentos y `JAV_PRIVATE_DIR` aislados, y envía entrada real por `Input.dispatch*`. También usa una segunda conexión CDP para `Tracing` (equivalente a `contentTracing`), `Profiler`, `HeapProfiler` y `Memory.getDOMCounters`, más `performance` / LoAF / `MutationObserver` dentro de la página. No se añadió ninguna dependencia.
- La traza de arranque de Chromium (`--trace-startup`) quedó vacía (0 B): Chromium solo la vuelca al salir y el arnés mataba el proceso. La sustituyen los hitos por fase de `JAV_STARTUP_REPORT` y la línea de tiempo de navegación del renderer.
- Cambios del arnés durante la investigación, sin tocar la lógica de medida:
  - antes del baseline B: zoom de trabajo con ⌘= cuando la rueda no llega en 15 s (50k) y ancla en el origen del mundo;
  - después de B: el proceso GPU se separa de los helpers, y el arranque en frío cierra siempre la app (`try/finally`, SIGTERM y luego SIGKILL por puerto de depuración, esperando a que salga). Esto corrige una instancia huérfana que apareció en un smoke.
  - Un primer smoke terminó una vez con `EINVAL setTypeOfService` de Node. No se reprodujo en dos repeticiones.

---

## 1. Resumen ejecutivo

Equipo: Apple M5, 10 núcleos, 24 GB, macOS 27.0.1, pantalla interna Liquid Retina XDR a 120 Hz (el rAF mide 8,3 ms de mediana en todos los gestos ligeros). Hubo dos baselines completos (A 19:17 UTC, B 19:55 UTC) más un 50k separado. La máquina tenía carga ajena: eslint de otro proyecto a ~200 % de CPU y Pen.app a ~100 %, con carga media de 4,7–11,6. Las diferencias de menos del 10 % entre A y B son ruido.

| Ámbito | Hoy (p50 · p95, mediana de corridas, baseline B) | Objetivo del brief | Veredicto |
|---|---|---|---|
| Gestos continuos, documento normal (≤ 10k, zoom de trabajo) | 18–19 ms evento→frame. JS de la app ≈ 1 ms (100–1k) y 4–5 ms (10k). El resto es la cola de entrada de Chromium (~14 ms) | ~1 ms | 1 ms **solo como trabajo del hilo principal**. Al ojo, suelo de 1 frame (8,3 ms) |
| Gestos a 50k (zoom de trabajo, 35 raíces montadas) | pan 231 ms · hover 192 ms · select 389 ms · drag 220 ms | ms | **Alcanzable con un arreglo de menos de un día** (§3 F1) |
| Clic/seleccionar | 16–30 ms (≤ 10k), de ellos 9–12 ms síncronos | ~1 ms | 1 ms percibido no. Sí el contorno en el frame siguiente con ≤ 2 ms de JS |
| Abrir documento | 84 ms (100) · 118 ms (1k) · 487 ms (10k) · **4,3 s (50k)** | ms | 10k → ~100 ms alcanzable; 50k necesita LOD (estructural) |
| Encajar todo (⌘0) | 32 ms · 52 ms · 488 ms · **5,4 s** | ms | Alcanzable en buena parte con arreglos de menos de un día (F3) |
| Captura de página (MCP `jav_screenshot` / exportar) | 134 ms · 1,08 s · **11,8 s** · **61 s**, y el renderer **+3,4 GB (10k) / +6,8 GB (50k) que no se liberan** | s → ms | Estructural (F2): de segundos a cientos de ms |
| Arranque en frío | FCP 686 ms · LCP 1.033 ms. Ventana a la espera del servidor (446 ms) | ms | ~1 s → ~0,5 s alcanzable. 1 ms imposible (solo lanzar Electron cuesta 117 ms) |
| Memoria | 667–728 MB en Inicio (4 procesos) · 1,35 GB al abrir 10k | — | Electron tiene un suelo de ~550 MB con cero documentos |

La conclusión es que el grueso de "segundos" no es Electron. Son tres algoritmos concretos del editor:
- un chequeo O(raíces²) que corre en cada render (F1),
- encajar y abrir montando todo y resolviendo instancias con recorridos lineales (F3),
- capturas con html-to-image (F2).

Además, por debajo de 10k, el DOM ya está en ~1 frame. Recomendación: **opción A (optimizar dentro de Electron)**, con un spike de capa LOD para zoom alejado (§6). GPUI (C) no ataca ninguno de los cuellos medidos y rompe la fidelidad del render con la exportación HTML/React (§5).

---

## 2. Baseline

Evidencia: [`baseline-a/summary.md`](evidence/baseline-a/summary.md), [`baseline-b/summary.md`](evidence/baseline-b/summary.md), [`baseline-a-50k/report.json`](evidence/baseline-a-50k/report.json) (50k antes de arreglar el arnés de zoom) y JSON completos al lado.

**Método.** Documento sintético por tamaño (`scripts/perf/fixtures.ts`): tarjetas de 12 nodos (marco, portada, título, cuerpo, instancia de botón del kit, grupo decorativo, vector, estrella…), 20 por fila, con el kit en una segunda página. Tamaños del archivo: 0,03 / 0,13 / 1,20 / 6,03 MB.

Latencia de cada evento: `event.timeStamp` → final del primer frame del hilo principal tras el efecto (rAF + `MessageChannel`). Incluye JS, estilo, layout y paint del hilo principal. No incluye ráster en GPU ni el escaneo de pantalla. Las métricas son:
- «Cola»: `timeStamp` → listener de captura en `window`.
- «Síncrono»: captura → burbuja (manejadores de la app y render de React en microtareas).
- «Asentado»: hasta el frame tras la última mutación del DOM, con 200 ms de silencio.

Los gestos discretos se repiten 5–12 veces por corrida y los continuos tienen 60–120 eventos. La tabla muestra la mediana entre 3 corridas del p50 y del p95 de cada corrida.

### 2.1 Arranque en frío (ms desde `spawn`; 6 por baseline, mediana de las 5 últimas)

| Hito | A | B |
|---|---|---|
| main de Electron ejecutando JS (`report:starting`) | 132 | 117 |
| servidor responde `/api/health` | 456 | 412 |
| `server-ready` → se crea la ventana | 464 | 446 |
| renderer `navigationStart` | 519 | 497 |
| `DOMContentLoaded` | 595 | 567 |
| **FCP** | **737** | **686** |
| **LCP** | **1.061** | **1.033** |

RSS en Inicio: main 186 · renderer 221 · servidor 161 · helpers (GPU + red) 160–201 · **total 728–772 MB**.

### 2.2 Latencia por interacción (ms p50 / p95, baseline B)

| Interacción | 100 | 1.000 | 10.000 | 50.000 |
|---|---|---|---|---|
| abrir documento (navegación → mundo pintado) | 84 | 118 | 487 | 4.313 |
| pan con todo encajado | 18 / 19 | 19 / 22 | 74 / 109 | 375 / 481 |
| zoom con todo encajado | 19 / 21 | 20 / 28 | 128 / 163 | 409 / 564 |
| pan (zoom de trabajo) | 18 / 20 | 19 / 28 | 18 / 30 | 231 / 281 |
| zoom (zoom de trabajo) | 19 / 20 | 18 / 27 | 19 / 31 | 250 / 273 |
| hover | 7 / 11 | 9 / 11 | 9 / 15 | 192 / 248 |
| seleccionar (clic) | 17 / 22 | 24 / 31 | 28 / 36 | 389 / 431 |
| seleccionar raíz | 18 / 19 | 24 / 32 | 30 / 37 | 408 / 489 |
| shift-seleccionar | 14 / 15 | 24 / 25 | 28 / 36 | 451 / 496 |
| recuadro | 9 / 17 | 9 / 21 | 13 / 20 | 406 / 788 |
| arrastrar | 10 / 11 | 10 / 11 | 9 / 14 | 220 / 236 |
| mover con flechas (ida y vuelta al servidor) | 24 / 109 | 24 / 108 | 28 / 113 | 234 / 391 |
| deshacer | 23 / 24 | 24 / 24 | 26 / 32 | 213 / 259 |
| rehacer | 23 / 24 | 24 / 24 | 28 / 175 | 215 / 220 |
| entrar a editar texto (doble clic) | 23 | 32 | 54 | 917 |
| teclear en un texto | 16 / 16 | 11 / 13 | 13 / 13 | 14 / 16 |
| confirmar texto (asentado) | 369\* | 378\* | 378\* | 494\* |
| abrir ⌘K | 16 / 65 | 17 / 44 | 23 / 37 | 212 / 491 |
| teclear en ⌘K | 9 / 13 | 10 / 15 | 11 / 16 | 13 / 14 |
| lote remoto de agente (RPC, reloj) | 1,4 / 2,2 | 1,7 / 2,7 | 5,9 / 14 | 22 / 33 |
| captura de una tarjeta (RPC) | 27 / 57 | 34 / 52 | 59 / 76 | 523 / 535 |
| **captura de página (RPC)** | 134 / 155 | 1.085 / 1.204 | **11.758** | **61.072** |
| buscar nodos (RPC) | 0,6 / 1,7 | 0,7 / 2,4 | 1,9 / 4,4 | 4,1 / 12 |
| encajar todo (⌘0) | 32 | 52 | 488 | 5.426 |
| guardado en disco tras la tecla (p50 / p95) | 15 / 325 | 13 / 326 | 41 / 387 | 474 / 646 |

\* El «asentado» de confirmar texto incluye una animación decorativa de ~250 ms. El texto aparece en el lienzo a los **31 ms** (F7).

Montaje: con todo encajado se montan 10 / 100 / 1.000 / 3.920 raíces (120 / 1.200 / 12.000 / 47.040 nodos, 87.213 elementos a 50k). Con zoom de trabajo, a 50k quedan **35 raíces y 420 nodos**.

### 2.3 Descomposición cola · síncrono (ms p50, B)

| Interacción | 100 | 1.000 | 10.000 | 50.000 |
|---|---|---|---|---|
| pan (trabajo) | 14,1 · 1,1 | 14,7 · 0,8 | 11,5 · 4,3 | 14,6 · **213,5** |
| hover | 6,8 · 0,2 | 6,4 · 0,8 | 3,1 · 4,1 | 6,2 · **182,8** |
| seleccionar | 2,4 · 9,4 | 3,1 · 9,0 | 2,6 · 9,7 | 3,0 · **186,3** |
| arrastrar | 5,9 · 1,1 | 6,2 · 0,9 | 2,9 · 4,4 | 5,3 · **212,6** |
| flechas / deshacer / ⌘K | ≤ 0,3 · ≤ 0,7 | ≤ 0,2 · ≤ 0,8 | ≤ 0,2 · ≤ 1,0 | ≤ 0,2 · ≤ 1,3 |

### 2.4 Frames (ms entre rAF, p50 / p95 / frames > 16,7 ms)

Pan, zoom, hover, recuadro y arrastre a zoom de trabajo: **8,3 / 9,2–9,3 / 0** hasta 10k. A 50k el p95 sube a 217–333 ms (60–192 frames largos). Con todo encajado a 10k: pan 15,7 / 33,4 / 156 y zoom 16,7 / 66,7 / 89.

Traza de pan encajado a 10k (`baseline-a`, 120 eventos), tiempo del hilo principal del renderer: layerize 4.605 ms, script 3.005 ms, paint 1.787 ms, hit-test 574 ms, layout 163 ms, estilo 152 ms. El proceso GPU suma 4.443 ms. A 50k (`baseline-b`) el script domina con 25.199 ms (F1).

### 2.5 Memoria (RSS MB; mediana entre corridas, B)

| Tamaño | momento | main | renderer | servidor | helpers | total | heap JS | nodos DOM |
|---|---|---|---|---|---|---|---|---|
| 100 | abierto | 186 | 218 | 138 | 163 | 705 | 19 MB | 3.532 |
| 1.000 | abierto → tras escenarios | 185 | 268 → 755 | 160 | 170 | 783 → 1.302 | 41 → 62 MB | 8.848 |
| 10.000 | abierto → tras escenarios | 189 | 777 → **3.635** | 187 | 201 | 1.355 → 4.159 | 191 → 99 MB | 59.265 |
| 50.000 | abierto → tras escenarios | 151 | 1.949 → **6.959** | 120 | 208 | 2.422 → 7.338 | 836 → 539 MB | 261.317 |

«Helpers» incluye el proceso GPU: en macOS se llama «… Helper --type=gpu-process» sin sufijo en el nombre y el arnés de los baselines no lo separaba. Ya lo separa leyendo `--type=`: en un smoke posterior a 100 nodos, GPU 107 MB y servicio de red 55 MB.

Fugas: 10 ciclos abrir/cerrar ⌘K con GC forzado dejan nodos DOM y listeners estables (34.404 → 34.404, 477 → 472). El heap a 10k no tiene nodos desconectados (0) ([`baseline-a/report.json`](evidence/baseline-a/report.json) → `memory.heapSnapshot`).

---

## 3. Hallazgos, ordenados por impacto

Formato: evidencia → causa raíz (file:line) → arreglo → ganancia esperada → esfuerzo → riesgo → suelo físico y veredicto sobre 1 ms.

### F1 · El culling recalcula la validez de todas las raíces en cada render, con búsquedas O(raíces) — **50k: 185–215 ms síncronos por evento**

- **Evidencia.** Ver [`attr-50000-hover.txt`](evidence/diagnose/attr-50000-hover.txt), [`attr-50000-select.txt`](evidence/diagnose/attr-50000-select.txt), [`attr-50000-nudge.txt`](evidence/diagnose/attr-50000-nudge.txt) y [`attr-baseline-b-cpu-50000-fit-pan.txt`](evidence/diagnose/attr-baseline-b-cpu-50000-fit-pan.txt).
  - A 50k, con solo 35 raíces montadas, el hover pasa el 69 % del tiempo muestreado en `useRootCulling.ts:227`. Si se descuenta el inactivo, es el ~90 % de la CPU.
  - Tiempo propio: `lookupIn` 52,5 % y `depsValid` 15,4 %.
  - Seleccionar: 71 %. Flechas: `depsValid` 75,5 %. ⌘K: 38 %. Pan encajado: 58 %.
  - Lote remoto: `depsValid` 39 % y `useRootCulling.ts:227` 23 %.
  - A 1k el mismo camino ya aparece, aunque pequeño (`attr-1000-select.txt`).
- **Causa raíz.**
  1. `nodesById` (`src/editor/features/canvas/cullModel.ts:229-231`) crea un `Map` por subárbol de raíz (5.000 a 50k).
  2. `lookupIn` (`:220-226`) los recorre uno a uno.
  3. `componentDeps`/`swapRefs` (`:234-260`) tratan **cualquier cadena** de `overrides`/`propValues` como posible `ref`. Por eso los textos del botón del kit fallan la búsqueda y recorren las 5.000 maps.
  4. `depsValid` (`:322-326`) repite esas búsquedas.
  5. El `useLayoutEffect` **sin lista de dependencias** de `useRootCulling.ts:227-245` ejecuta `roots.some(… depsValid …)` sobre **todas** las raíces en **cada** render. `Canvas` re-renderiza con cada cambio de cámara, hover o selección.

  Resultado: O(raíces × refs × raíces) por evento.
- **Arreglo** (menos de un día):
  - (a) Índice plano `Map<id, nodo>` por documento en `nodesById`, conservando la semántica de "gana el último".
  - (b) Solo contar como dependencias los `ref` que son ids, o resolver contra el índice.
  - (c) Memorizar el resultado de «¿hay raíces obsoletas?» por `(doc, versión de caché)` en vez de recalcularlo por render.
- **Ganancia esperada.** Inferida, por verificar con el mismo arnés: hover, select, pan y drag a 50k bajan de 183–215 ms síncronos a un orden de 1–5 ms. Lo que queda es el mismo trabajo que a 1k sobre 420 nodos montados. Ese coste también se va de cada lote remoto y de cada tecla de flecha.
- **Riesgo.** Bajo. La lógica de caché del culling ya tiene pruebas (`tests/editor/features/canvas/cullModel*`). Hay que conservar la invalidación por cambio de componente.
- **Suelo y veredicto 1 ms.** Trabajo síncrono ≤ 1 ms: **alcanzable**. Al ojo: 1 frame (8,3 ms), **alcanzable solo como latencia percibida**.

### F2 · Captura de página/exportación con html-to-image: ~1,1 ms por nodo y memoria nativa que no se libera

- **Evidencia.**
  - Captura de página: 134 ms (100), 1.085 ms (1k), 11.758 ms (10k), 61.072 ms (50k). Es lineal: ~1,1–1,2 ms por nodo.
  - RSS del renderer por escenario (`baseline-b/report.json` → `memory.rendererByScenario`):
    - 10k: 597 → 3.960 MB tras `screenshot-page` (+3,4 GB).
    - 50k: 744 → 7.524 MB (+6,8 GB). En el 50k de A, +7,1 GB.
  - La memoria **no vuelve** al terminar: sigue en 3,5 GB y 7,0 GB al final.
  - El heap JS + Blink ronda los 100–540 MB, así que el resto es memoria nativa (imágenes decodificadas, lienzos, cadenas SVG), no una fuga de objetos JS.
- **Causa raíz.**
  - `src/editor/services/rasterize.ts:55` llama a `toSvg` de html-to-image. Esa función clona el subárbol, **inlinea el estilo computado de cada elemento** y serializa a SVG `foreignObject`. Después decodifica la imagen y la pinta en un `<canvas>` (`:57-72`).
  - La página entera pasa por `regionCanvas`, que clona cada raíz (`src/editor/services/screenshot.ts:317-373`), y por el teselado en `:458-467`.
  - El coste es O(elementos × propiedades CSS) en el hilo principal.
- **Arreglo** (estructural, días):
  - Rasterizar con el compositor de Chromium en vez de reserializar el DOM: `webContents.capturePage` o CDP `Page.captureScreenshot` con `clip` sobre una vista sin pantalla del mismo origen.
  - En el navegador sin Electron, usar el Chrome aislado que el servidor ya lanza para vistas previas (`src/server/export/proposalRenderer.ts`).
  - Mantener html-to-image como reserva.
  - Liberar explícitamente los lienzos (`width = height = 0`) y las URLs de objeto al terminar.
- **Ganancia esperada.** De decenas de segundos a cientos de ms en 10k–50k. Queda limitado por ráster en GPU y lectura de la textura, que no está medido aquí. La memoria se acota al tamaño de una tesela.
- **Riesgo.** Medio. Hay que garantizar paridad de píxeles con el render actual (existe `scripts/qa-large-export.ts`) y respetar el aislamiento de red y scripts de las capturas.
- **Suelo y veredicto 1 ms.**
  - Suelo físico: ráster y lectura de GPU de varios megapíxeles más la codificación PNG. Una sola tesela de 4096² ronda las decenas de ms; no está medido y falta instrumentación de tiempo por etapa en `screenshot.ts`.
  - 1 ms: **no alcanzable**. Segundos → ms: **alcanzable**.

### F3 · Abrir y encajar montan todo y resuelven instancias con recorridos lineales — **10k: 487 ms; 50k: 4,3 s abrir y 5,4 s encajar**

- **Evidencia.** [`attr-50000-zoom-to-fit.txt`](evidence/diagnose/attr-50000-zoom-to-fit.txt):
  - `InstanceView` → `expandInstance` → `locate` = 39,4 %, y `visit` (`core/model/tree.ts:26`) es el 36,7 % del tiempo propio.
  - `nodeEl` → `querySelector` = 22 %.
  - En el baseline A a 10k, una sola LoAF de 345 ms en un callback de rAF, con 48 ms de layout forzado (`baseline-a/report.json` → `zoom-to-fit.loafTop`).
  - Abrir a 50k: el mensaje `doc` (6,0 MB) se procesa en 11,5 ms. El frame llega a los 4.179 ms: montar 47.040 nodos.
- **Causa raíz.**
  - Encajar pide montar **todas** las raíces para medirlas en el DOM (`src/editor/features/canvas/useCanvasView.ts:50`) y une `getBoundingClientRect` por id (`:55`, `nodeEl` en `src/editor/lib/dom.ts:37`). Eso ocurre aunque el modelo ya tiene cajas exactas (`cullModel.ts · modelBox`).
  - Cada instancia resuelve su componente con `locate` (`src/core/render/resolve.ts:130` → `core/model/tree.ts:24`), un recorrido lineal del documento por instancia: O(instancias × nodos).
  - `MIN_ZOOM = 0.05` (`src/editor/lib/camera.ts:15`) impide encajar 50k, así que se monta una vista que no cabe.
  - Al abrir se pide encajar, con el mismo coste.
- **Arreglo.**
  - Menos de un día: encajar con cajas del modelo y medir en el DOM solo las raíces sin caja exacta; resolver `ref` con un índice por id (ya existe `editor/lib/documentLookup.ts`).
  - Estructural: LOD para zoom alejado (F4).
- **Ganancia esperada.**
  - Encajar a 10k: de 488 ms a un orden de 10–50 ms (inferido: queda el render de las raíces visibles).
  - Abrir 50k: el 39 % de `locate` desaparece. El resto (montar 47k nodos) requiere F4.
- **Riesgo.** Bajo–medio: cajas *hug* o de texto sin caja exacta en el modelo. Ya existe la reserva `measuredRootBox`.
- **Suelo y veredicto 1 ms.**
  - Suelo: parsear 6 MB de JSON ≈ 11 ms (medido) más el primer frame.
  - Abrir/encajar en ≤ 1 frame a 10k: **alcanzable**. A 50k: **solo con LOD**. 1 ms: **no alcanzable** (el parseo ya cuesta más).

### F4 · Con zoom alejado, el lienzo DOM pinta todo: 10k encajado = 74 / 128 ms por evento

- **Evidencia.** Pan/zoom encajado a 10k: 74 / 128 ms p50, con frames p95 de 33 / 67 ms. Traza A a 10k: layerize 4,6 s, paint 1,8 s y script 3,0 s para 120 eventos, más 4,4 s en el proceso GPU. En el perfil, `(program)` (trabajo nativo de Blink) es el 75 % ([`attr-baseline-b-cpu-10000-fit-pan.txt`](evidence/diagnose/attr-baseline-b-cpu-10000-fit-pan.txt)). Heap a 10k: `ImmutableCSSPropertyValueSet` 26 MB, `CSSVariableData` 9 MB y `CSSValueList` 7 MB (estilos en línea por nodo).
- **Causa raíz.** El lienzo es DOM: un `div` por nodo con estilo calculado (`core/render/style.ts · nodeStyle`, `NodeView.tsx`). El culling solo actúa sobre raíces (`useRootCulling.ts`, `cullModel.ts:407-421`) y no hay nivel de detalle: a zoom 0,05 se compone, se pinta y se divide en capas cada nodo de 1.000 raíces.
- **Arreglo** (estructural): capa LOD. Por debajo de un umbral de zoom o de nodos montados, las raíces se pintan como mapas de bits cacheados por raíz en un único `<canvas>` (Canvas2D o WebGL). El DOM queda solo para lo que está en interacción.
- **Ganancia esperada.** Es el objetivo del spike (§6): encajado a 10k p95 ≤ 20 ms y a 50k ≤ 25 ms.
- **Riesgo.** Medio–alto: fidelidad con el render DOM, invalidación por edición, memoria de texturas.
- **Suelo y veredicto 1 ms.** Un frame de 8,3 ms y la subida a GPU de las teselas nuevas. 1 ms: **solo como latencia percibida** (componer teselas ya subidas cuesta menos de 1 ms de CPU).

### F5 · Gestos continuos en documentos normales: la cola de entrada de Chromium pesa más que el código

- **Evidencia.** Pan/zoom ≤ 1k: 18 ms evento→frame. De ellos, cola de 14,1–14,7 ms y despacho síncrono de 0,6–1,5 ms. El arrastre se queda en 9–10 ms: `pointermove` tiene menos cola (5,9–6,3 ms).
- **Causa raíz.**
  - Chromium alinea `wheel`/`pointermove` con el frame y despacha la rueda a un listener **no pasivo** (`src/editor/features/canvas/useCanvasWheel.ts:34-62`), que bloquea el *scroll* asíncrono.
  - El zoom además lee `vp.getBoundingClientRect()` en cada evento (`useCanvasWheel.ts:50`).
  - Medido con entrada inyectada por CDP: la cola incluye la inyección. **Falta instrumentación** para entrada de hardware real (trackpad): traza `input` con eventos físicos o una cámara rápida.
- **Arreglo** (menos de un día, ganancia pequeña): cachear el rectángulo del viewport (ya hay `ResizeObserver`) y aplicar la cámara al `transform` del mundo sin esperar al render de React. El de React se puede hacer en `startTransition`.
- **Ganancia esperada.** ≤ 1 ms de JS (hoy ~1 ms). La cola no cambia.
- **Suelo y veredicto 1 ms.** El JS ya está en ~1 ms: **alcanzable**. Evento→píxel: suelo de un frame más composición. **No alcanzable** en 1 ms con ningún framework de vsync, GPUI incluido (§5).

### F6 · Seleccionar: 9–12 ms síncronos por clic a cualquier tamaño ≤ 10k

- **Evidencia.**
  - Despacho síncrono de seleccionar: 9,4 / 9,0 / 9,7 ms; seleccionar raíz: 11,3–11,8 ms (B, 100 / 1k / 10k).
  - Perfil a 1k ([`attr-1000-select.txt`](evidence/diagnose/attr-1000-select.txt)): poco JS de la app. Lo más visible es `segmented-control.tsx:33` (1,7 ms por clic, incluye layout forzado) y el resto es estilo/layout nativo.
  - 26 componentes se suscriben a `selection` (TopBar, App, LayersTree/LayerRow, Inspector y sus filas, CodePanel, DevPanel, Composer, CommandPalette, ContextMenu, Overlay…).
- **Causa raíz.**
  - Cambiar la selección monta o re-renderiza el inspector entero de forma síncrona en el mismo despacho (`src/editor/features/inspector/Inspector.tsx:130-131` y secciones).
  - `SegmentedControl` lee `scrollWidth` dentro de `useLayoutEffect` (`src/editor/ui/arc/segmented-control/segmented-control.tsx:29-42`), lo que fuerza un layout síncrono del documento en el commit.
- **Arreglo** (menos de un día):
  - Pintar el contorno de selección primero (Overlay) y diferir paneles con `useDeferredValue(selection)` o `startTransition`.
  - Mover la lectura de `scrollWidth` a `ResizeObserver` o a `requestAnimationFrame`.
- **Ganancia esperada.** Despacho ≤ 2 ms y contorno en el frame siguiente. El inspector llega 1 frame después. Inferido.
- **Riesgo.** Bajo: el estado intermedio dura un frame, con el inspector mostrando la selección anterior.
- **Suelo y veredicto 1 ms.** **Alcanzable como latencia percibida** (1 frame).

### F7 · «Confirmar texto» y la cola de las flechas: el UI sigue moviéndose ~250 ms por una animación decorativa

- **Evidencia.** Cadena de mutaciones tras Escape ([`text-commit-mutations-1000.json`](evidence/diagnose/text-commit-mutations-1000.json)):
  - el texto confirmado llega al mundo (`characterData capa:c2-title`) a **31,1 ms**;
  - desde los 124 ms hasta los 375 ms solo cambia `style` de un `span` con `data-motion-pop-id` dentro de la región «Agentes».

  A 50k el texto llega a 490 ms, por F1. La cola de 370 ms es idéntica de 100 a 10k (369 / 378 / 378), firma de un temporizador y no de trabajo.
- **Causa raíz.** Cada commit cambia la etiqueta de un botón del panel de Agentes y el `Button` de Arc anima el cambio con `AnimatePresence mode="popLayout"` y el ancho (`src/editor/ui/arc/button/button.tsx:117-124`). Qué botón concreto no está aislado; está en la región `aria-label="Agentes"`.
- **Arreglo** (horas): no animar cambios de etiqueta que vienen de commits del documento, o animar solo con `opacity`/`transform` sin layout.
- **Ganancia esperada.** «Asentado» de 370 ms a ~31 ms. Menos trabajo de estilo por frame tras cada edición.
- **Pendiente de verificar.** La cola p95 de las flechas (~108–113 ms frente a un p50 de 24 ms) probablemente tiene la misma causa. No se registró su cadena de mutaciones; el arnés puede hacerlo con `diagnose.ts`.
- **Suelo y veredicto 1 ms.** La ida y vuelta al servidor de un commit es de 24 ms p50 (flechas/deshacer ≤ 10k), con ≤ 0,8 ms síncronos. **Alcanzable como latencia percibida**, pintando la vista previa local (ya existen los `patches`) en el frame siguiente.

### F8 · Arranque en frío: la ventana espera al servidor; el servidor compila 8,7 MB sin caché

- **Evidencia.** Ver [`static-measures.md`](evidence/static-measures.md).
  - Servidor aislado hasta `/api/health`: 276–348 ms (5 corridas).
  - Perfil: compilar el ESM, 72 ms; `__init` de módulos, 72 ms, de ellos `src/core/library/kits.ts` 48 ms; esperas de E/S, 84 ms.
  - En la app: `server-ready` a 446–464 ms, la navegación del renderer empieza ~50 ms después, FCP 686–737 ms.
- **Causa raíz.**
  - `desktop/main.ts:686-692`: `await startServer()` y `await shellPath` van antes de `createWindow()`.
  - El servidor arranca sin `NODE_COMPILE_CACHE`. Se retiró por seguridad en el commit `41ad787` y `src/server/main.ts:97-99` lo borra.
  - El servidor inicializa en serie (`src/server/main.ts:91-479`) y el catálogo de kits se construye al importar.
- **Arreglo.**
  - Menos de un día: crear la ventana en paralelo con el arranque del servidor, con una pantalla de carga local estática que conecta cuando hay `health`; construir los kits bajo demanda.
  - Estructural / decisión de seguridad: caché de compilación V8 firmada o en un directorio privado de la app.
- **Ganancia esperada.** FCP de ~700 ms a ~300–400 ms. Inferido: el renderer y el servidor se solapan unos 300 ms.
- **Riesgo.** Bajo. La espera de `shellPath` existe para que ningún agente herede un `PATH` viejo: debe quedarse en el camino de lanzar agentes, no en el de la ventana.
- **Suelo y veredicto 1 ms.** Lanzar el proceso main de Electron hasta ejecutar JS cuesta 117–132 ms (medido). 1 ms: **no alcanzable**. Ventana útil en ~300 ms: **alcanzable**.

### F9 · Memoria base y por documento

- **Evidencia.** 667–728 MB en Inicio entre 4 procesos (main ~185, renderer ~187–221, servidor ~138–161, helpers ~160). Al abrir: 1,35 GB a 10k y 2,4 GB a 50k. Heap a 10k: 240 MB, dominado por estructuras de CSS de Blink (F4).
- **Causa raíz.** Proceso por rol de Electron más el servidor Node aparte: el documento vive dos veces, en el servidor y en el renderer (`server/storage/documents.ts`, `useEditor.doc`). Además, estilos en línea por nodo.
- **Arreglo.** Opcional: estilos en clases compartidas para propiedades repetidas. El suelo de ~550 MB con cero documentos es de Electron + Node.
- **Veredicto.** Bajar del suelo de Electron solo es posible con B/C (§5).

### F10 · Guardado: 250 ms de agrupación más escribir JSON con sangría

- **Evidencia.** Tecla → archivo en disco: p95 de 325–387 ms (≤ 10k) y 474 / 646 ms a 50k, con un archivo de 13,3 MB. El mismo documento viaja por WebSocket en 6,0 MB.
- **Causa raíz.** `scheduleSave` agrupa 250 ms (`src/server/storage/documents.ts:836-846`) y `docText` escribe con `JSON.stringify(doc, null, 2)` (`src/server/storage/docSerializer.ts:17`), 2,2× el tamaño compacto.
- **Arreglo.** Si importa la durabilidad, escribir compacto (con un formateador al exportar) y reducir la espera. **Falta instrumentación** de duración por etapa de `write()` (serializar, hash, gzip, publicar). Las medidas previas del repo dan 3,3–12,1 ms de hilo principal por guardado y 33–121 ms de latencia asíncrona (`docs/optimize/2026-11-28-phase5-results.md`).
- **Suelo y veredicto 1 ms.** Escribir y renombrar en APFS/SSD unos MB son ms; no está aislado aquí. Al ojo no aplica: el guardado no bloquea la interacción.

### F11 · Deshacer/rehacer a 50k: 213 ms

- **Evidencia.** 213 / 259 ms a 50k (24–28 ms ≤ 10k). Despacho síncrono ≤ 1,3 ms. En el cliente, `applyDocumentDelta` cuesta ~3 ms por mensaje y F1 se lleva la mayor parte del resto ([`attr-50000-nudge.txt`](evidence/diagnose/attr-50000-nudge.txt)).
- **Pendiente.** El tiempo en el servidor (`DocStore.travel`, `documents.ts:757-790`) no se ha perfilado. Falta instrumentación: un perfil del proceso servidor durante deshacer a 50k (`--cpu-prof` en el hijo, igual que en `static-measures.md`).

### F12 · Bundle

JS inicial: 33 archivos, 1.956 KB sin comprimir y 614 KB gzip. Dentro del presupuesto del repo (660 KB gzip). La entrada pesa 1,24 MB y `server.mjs` 8,7 MB sin minificar. La única medida del arranque ligada al tamaño son los 72 ms de compilación del servidor (F8). El parseo del editor no aparece aislado: DCL llega a ~55 ms de la respuesta. No es cuello de botella hoy.

---

## 4. Victorias rápidas (< 1 día) frente a cambios estructurales

| # | Cambio | Hallazgo | Ganancia esperada (a verificar con el arnés) |
|---|---|---|---|
| Q1 | Índice plano en `nodesById`, `swapRefs` solo con ids, chequeo de obsoletas memorizado | F1 | 50k: hover, select, pan y drag ~200 → ~1–5 ms síncronos; flechas y lotes más baratos a todos los tamaños |
| Q2 | Encajar con cajas del modelo; `ref` → índice por id en la expansión de instancias | F3 | Encajar a 10k: 488 → ~10–50 ms; abrir a 50k sin el 39 % de `locate` |
| Q3 | Sin animación de etiqueta en commits del documento | F7 | Asentado tras confirmar texto: 370 → ~31 ms; posiblemente también la cola de las flechas |
| Q4 | Contorno primero, paneles diferidos; quitar el layout forzado de `SegmentedControl` | F6 | Seleccionar: 9–12 → ≤ 2 ms síncronos |
| Q5 | Ventana en paralelo con el servidor; kits perezosos | F8 | FCP ~700 → ~350 ms |
| Q6 | Liberar lienzos y URLs tras capturar | F2 (memoria) | Acota los +3,4 / +6,8 GB retenidos (no el tiempo) |

| Estructural | Hallazgo | Ganancia |
|---|---|---|
| S1 · Captura nativa (Chromium/GPU) en lugar de html-to-image | F2 | Página 10k: 11,8 s → cientos de ms; memoria acotada |
| S2 · Capa LOD (mapas de bits o WebGL por raíz) para zoom alejado | F3, F4 | Encajado 10k: 74 → ≤ 20 ms p95; abrir 50k: 4,3 s → < 1 s |
| S3 · Estilos compartidos en vez de en línea | F4, F9 | Menos memoria de CSS de Blink; menos estilo y layout |
| S4 · Caché de compilación del servidor (con decisión de seguridad) | F8 | −~70 ms de arranque |

---

## 5. Estrategia: A / B / C

### 5.1 Qué fija cada número

Cuellos medidos y quién manda en cada uno:

1. **Algorítmicos en el editor** (F1, F3, F7): segundos a 50k y cientos de ms a 10k. Son código TypeScript O(n²) u O(n) por evento. Se arreglan igual en cualquier framework y **reescribir no los arregla por sí solo**.
2. **Coste del DOM al pintar mucho** (F4, abrir 50k): layerize, paint y estilo de Blink. Se arregla sin salir de Electron con LOD sobre `<canvas>`/WebGL (A) o con un renderizador propio (B/C).
3. **Captura con html-to-image** (F2): se arregla con el compositor de Chromium (A).
4. **Suelos de plataforma**: la cola de entrada alineada al frame (~1 frame), unos 120 ms de lanzar Electron y ~550 MB base. Solo B/C mueven los dos últimos. El primero no lo mueve nadie: GPUI también dibuja por vsync (Zed apunta a 120 fps = 8,33 ms por frame; [zed.dev/blog/videogame](https://zed.dev/blog/videogame), 2023-03-07).

### 5.2 Opciones

**A · Optimizar dentro de Electron.** Q1–Q6, S1–S3; Workers o WASM solo donde haya cómputo medido.
- El render del documento sigue siendo el de Chromium, que es también el de la exportación HTML/React/sitio (`core/export/*`) y el de la captura de web: fidelidad WYSIWYG gratis.
- No hace falta Rust. No hay ni una línea en el repo hoy (`find . -name '*.rs'` vacío).

**B · Núcleo en Rust y UI web** (Electron o Tauri).
- El núcleo del servidor ya es barato: lote remoto de 1,4–22 ms de reloj hasta 50k y búsqueda de 0,6–4 ms. El coste está en el renderer, que B no toca.
- Tauri usa el WebView del sistema: WKWebView en macOS, que se actualiza con el sistema; según su documentación, «unsupported macOS versions do not receive WebKit updates» ([v2.tauri.app/reference/webview-versions](https://v2.tauri.app/reference/webview-versions/), actualizada 2026-05-17).
  - Eso implica dos motores de render distintos según la plataforma (WebKit en macOS, Chromium en Windows) para un producto cuya salida es HTML fiel. Además, la captura de web y el escritorio dependen de CDP y de Chromium (`desktop/captureView.ts`, `server/web/*`).
  - El runtime CEF de Tauri v3 sigue en desarrollo: v3.0.0-alpha.6 del 2026-11-06, issues abiertas #16726 (2026-12-04) y #16708 (2026-12-03) ([tauri-apps/tauri/releases](https://github.com/tauri-apps/tauri/releases), [#16726](https://github.com/tauri-apps/tauri/issues/16726)).
- Ganaría memoria base y arranque, al coste de reescribir ~39k líneas del servidor y ~72k de `core` compartidas con el editor.

**C · Reescritura completa en Rust + GPUI.** Lo que dicen las fuentes primarias (todas consultadas el 2026-12-06):

| Aspecto | Estado verificado | Fuente · fecha |
|---|---|---|
| Publicación y estabilidad del API | En crates.io, `gpui` tiene 0.2.0–0.2.2 (la última del 2025-10-22) y nada después. `gpui_platform` no existe en crates.io. El README dice «pre-1.0» y «There will often be breaking changes between versions». gpui.rs: «For the near future, GPUI is tied to Zed». | [crates.io/api/v1/crates/gpui](https://crates.io/api/v1/crates/gpui); [README](https://github.com/zed-industries/zed/blob/main/crates/gpui/README.md); [gpui.rs](https://www.gpui.rs/) |
| Lanzamiento independiente | `zed-industries/gpui`: `main` solo con «See you in a few weeks.» (2026-11-23). La rama `release-docs` (2026-12-03) tiene libro y flujos de publicación, y `status.md` deja versiones, cadencia y testers en «TBD». **Anunciado, no publicado.** | [status.md](https://github.com/zed-industries/gpui/blob/release-docs/status.md) |
| Ritmo de cambios | 54 commits en `crates/gpui` entre el 2026-11-01 y el 2026-12-01. El PR #65805 renombró `ScrollWheelEvent` (2026-10-20). | [commits](https://github.com/zed-industries/zed/commits/main/crates/gpui); [#65805](https://github.com/zed-industries/zed/pull/65805) |
| Plataformas | Metal (macOS); D3D11 + DirectWrite (Windows, estable desde 2025-10-15); wgpu en Linux desde el 2026-02-13 (PR #46758). La composición de vistas nativas solo existe en macOS (#67311, 2026-11-22); la multiplataforma #62379 se cerró sin fusionar. | [zed.dev/blog/zed-for-windows-is-here](https://zed.dev/blog/zed-for-windows-is-here) (2025-10-15); [#46758](https://github.com/zed-industries/zed/pull/46758); [#67311](https://github.com/zed-industries/zed/pull/67311) |
| Texto e IME | Modelado con APIs del sistema (CoreText / DirectWrite / cosmic-text) y atlas de glifos. No hay campo de texto listo upstream; el `editor` de Zed es GPL-3.0. Hay 14 issues abiertas de IME. RTL/bidi sin soporte (#31102, abierta desde 2025-05-21). | [input.rs](https://github.com/zed-industries/zed/blob/main/crates/gpui/src/input.rs); [#31102](https://github.com/zed-industries/zed/issues/31102) |
| Accesibilidad | AccessKit desde el PR #56065 (2026-05-27). `accessible_mode` de Zed: «experimental and incomplete». Abierta: «Windows: Screen reader accessibility missing completely» (#41138, desde 2025-10-24). | [#56065](https://github.com/zed-industries/zed/pull/56065); [all-settings](https://zed.dev/docs/reference/all-settings); [#66691](https://github.com/zed-industries/zed/issues/66691) |
| Lienzo propio y hit-testing | Conjunto **cerrado** de primitivas (Quad, Path, Shadow, Underline, sprites, Surface, NativeView). Solo los sprites de glifos llevan matriz: **no hay rotación ni escala de subárboles ni de quads/paths**. Sin shaders propios públicos. Hit-testing por rectángulos alineados a ejes, en recorrido lineal (`window.rs`, `hitboxes.iter().rev()`), sin índice espacial. | [scene.rs](https://github.com/zed-industries/zed/blob/main/crates/gpui/src/scene.rs); [window.rs](https://github.com/zed-industries/zed/blob/main/crates/gpui/src/window.rs) |
| Rendimiento publicado | No hay benchmark oficial por número de elementos. Una crítica independiente midió 3.000 filas: 8,4 ms con caché y 92 ms sin ella (arnés no publicado). | [blog.zortax.de/posts/a-critique-of-gpui](https://blog.zortax.de/posts/a-critique-of-gpui) (2026-11-08) |
| Ecosistema | gpui-kit (antes gpui-component), Apache-2.0, 75+ componentes, versiones casi semanales con rupturas (v0.12.0 del 2026-11-30 trae 5). `gpui-webview` experimental, sin Wayland, y en upstream no se puede recortar por encima de popovers. La bifurcación gpui-ce se aleja del API upstream. | [gpui-kit v0.12.0](https://github.com/longbridge/gpui-kit/releases/tag/v0.12.0); [webview README](https://github.com/longbridge/gpui-kit/blob/main/crates/webview/README.md); [gpui-ce](https://github.com/gpui-ce/gpui-ce) |
| Licencias | Los crates `gpui*` son Apache-2.0. `ui`, `editor`, `text`, `multi_buffer` y `theme` de Zed son GPL-3.0-or-later. | [Zed README](https://github.com/zed-industries/zed/blob/main/README.md) |
| Lanzado frente a anunciado | Longbridge Pro sí está publicado sobre GPUI ([zed.dev/blog/community-champion-jason-lee](https://zed.dev/blog/community-champion-jason-lee), 2026-04-27). Discord «Phoenix» está **anunciado**: solo publicaciones del CTO en X, sin descarga ni beta. Los 290 MB salen de una captura sin metodología ([InfoQ](https://www.infoq.com/news/2026/11/discord-rust-rewrite-gpui-zed/), 2026-11-19; [análisis de dev.to](https://dev.to/jamilxt/electron-vs-gpui-what-discords-290-mb-rust-rewrite-can-and-cannot-prove-34b6), 2026-11-08). Su Android no es GPUI: UI nativa con núcleo Rust ([9to5google](https://9to5google.com/2026/11/06/discord-is-about-to-get-way-way-faster-on-your-android-phone/), 2026-11-06). La lista awesome-gpui (2026-12-06) no incluye ningún editor de diseño o vectorial. | como se cita |

**Funcionalidades de Jav frente a GPUI** (existe / hay que construir / bloqueado):

| Funcionalidad | GPUI hoy |
|---|---|
| Paneles, menús, árbol de capas, inspector, paleta ⌘K | **Existe** con gpui-kit (rehacer ~215 componentes TSX, 30,6k líneas) |
| Lienzo: marcos con auto layout flex | **Hay que construir** sobre Taffy. La paridad con el flex de Chromium no está garantizada, y debe coincidir con la exportación HTML |
| Rotación, volteo y transformaciones de subárbol (spec 013) | **Bloqueado / hay que construir**: sin transformaciones de subárbol (`scene.rs`). Exige un renderizador propio (wgpu/vello) dentro de GPUI |
| `clip-path` de vectores, booleanas, máscaras (spec 020/023) | **Hay que construir** (renderizador propio) |
| `blendMode`, `blur`, `backdropBlur`, sombras por capas (spec 012) | **Hay que construir** (no hay shaders públicos) |
| Texto con fuentes de Google, ajuste de líneas igual al de la web | **Hay que construir** la paridad (CoreText ≠ el layout de texto de Blink); RTL bloqueado (#31102) |
| Edición de texto en el lienzo e IME | **Hay que construir** (`EntityInputHandler`; el editor de Zed es GPL) |
| Exportación HTML/React/sitio fiel a lo que se ve | **Bloqueado conceptualmente**: el render deja de ser el navegador, así que lo exportado y lo visto divergen |
| Importar o capturar web (CDP, Chromium), código en el lienzo (iframes), registries, vista previa | **Bloqueado / hay que construir** con WebView; `gpui-webview` es experimental y no se puede recortar bajo menús en upstream |
| Capturas, PDF, PPTX, motion | **Hay que construir** (hoy dependen de html-to-image y del DOM) |
| Accesibilidad (lectores de pantalla) | **Experimental** |
| Servidor, MCP, agentes y protocolo WS | Se quedarían en Node, o se reescriben (~39k líneas) |

**Esfuerzo (estimación, no medida).**
- A: Q1–Q6 suman días; S1–S3 suman semanas.
- B: reescribir servidor y `core` (~110k líneas de TS) más un puente, y aun así el render sigue siendo web.
- C: reescribir ~180k líneas más un renderizador vectorial propio más paridad de texto con la web, sobre un API pre-1.0 sin publicar. Son muchos meses-persona de un equipo con experiencia en Rust y GPU, que hoy no existe en el repo.

### 5.3 Matriz de decisión

| Criterio (con los números de §2) | A · Electron optimizado | B · Rust + web | C · Rust + GPUI |
|---|---|---|---|
| F1 / F3 / F7 (algorítmicos: de segundos a ms) | ✅ días | ✅ igual que A, el mismo trabajo | ✅ al reescribir, nada que no dé A |
| F4 (DOM con zoom alejado) | ✅ LOD sobre canvas/WebGL (spike) | ✅ igual que A | ✅ renderizador propio obligatorio |
| F2 (capturas) | ✅ compositor de Chromium | ⚠️ con Tauri/WKWebView no hay CDP | ❌ hay que construirlo |
| F5 (cola de entrada, ~1 frame) | ⚠️ suelo de vsync | ⚠️ igual | ⚠️ igual (vsync a 120 Hz) |
| F8 (arranque, ~120 ms de Electron) | ⚠️ ~300–400 ms de FCP | ✅ menos | ✅ menos |
| F9 (suelo de ~550 MB) | ❌ se queda | ✅ con Tauri | ✅ |
| Fidelidad con la exportación HTML/React | ✅ es el mismo motor | ⚠️ WebKit/Chromium según plataforma | ❌ dos motores distintos |
| Riesgo de plataforma | bajo | medio | alto: pre-1.0, sin publicar, a11y experimental, IME/RTL |
| Esfuerzo | días–semanas | meses | muchos meses |

**Recomendación: A.** Lo que C arregla y A no son la memoria base de ~550 MB y los ~120 ms de lanzar Electron. Ninguno de los dos está entre los cuellos que llevan a «segundos». A cambio, C rompe la fidelidad con la exportación y obliga a construir un renderizador vectorial completo.

**Qué cambiaría la recomendación:**
1. Que, tras Q1–Q4 y el spike LOD, las interacciones a zoom de trabajo con documentos reales sigan por encima de 1 frame por el estilo y layout de Blink de lo montado.
2. Que el producto pase a exigir < 300 MB o < 300 ms de arranque como requisito duro.
3. Que se renuncie a que la exportación HTML/React sea lo mismo que se ve.
4. Que GPUI publique 1.0 con transformaciones de subárbol y accesibilidad estable.

Cualquiera de 1–3 justificaría evaluar B o C con un spike propio.

---

## 6. Spike propuesto (dentro de A)

**Spike LOD «lienzo alejado»** (3–5 días, en una rama descartable).
- Por debajo de un umbral (zoom < 0,25 o más de N raíces visibles), cada raíz sin interacción se pinta como un mapa de bits cacheado. Se rasteriza con el compositor (`capturePage` con `clip`, o Canvas2D desde el modelo para formas simples) y se compone en un único `<canvas>`.
- El DOM queda montado solo para lo seleccionado, en hover, en edición o con presencia de agentes.
- Antes del spike se aplican Q1 y Q2, para no medir el problema O(n²) en vez del DOM.

**Criterio de continuar o parar**, medido con `npm run perf:ultrareview -- --sizes 10000,50000`:
- Continuar si: pan/zoom encajado a 10k con p95 de evento→frame ≤ 20 ms (hoy 109 / 163) **y** a 50k ≤ 25 ms (hoy 481 / 564); abrir 50k ≤ 1 s (hoy 4,3 s); RSS del renderer a 50k abierto ≤ 1,2 GB (hoy 1,9 GB); diferencia de píxeles con el render DOM a zoom 1 ≤ 0,5 % (con `scripts/qa-virtualization.ts`).
- Parar si: cualquiera de los anteriores falla con margen, o si la invalidación por edición añade más de 1 frame al confirmar un cambio.

No se construye nada para C sin tu aprobación. Si quisieras evaluarlo, el spike mínimo sería pintar 50k quads con texto y rotación de subárbol en GPUI y medir lo mismo, sabiendo que la rotación hoy obliga a un renderizador propio.

---

## 7. Preguntas abiertas

1. ¿Qué tamaño de documento es el objetivo real? Los documentos locales del repo son de 0,7–9,2 MB (≈ 383–14.772 nodos por página, según `docs/optimize/2026-11-28-phase0-baseline.md`). Si 50k no es realista, F4 y S2 bajan de prioridad y F1/F3 bastan.
2. ¿Qué pesa más: memoria (F9) o latencia? La memoria base solo baja con B/C.
3. ¿La fidelidad entre el lienzo y la exportación HTML/React es un requisito duro? Es lo que descarta C.
4. ¿Se acepta la caché de compilación V8 del servidor (S4) con el modelo de amenazas del repo? Se retiró en `41ad787`.
5. Instrumentación pendiente para cerrar huecos:
   - entrada de hardware real (no CDP) para F5;
   - RSS del proceso GPU por tamaño (el arnés ya lo separa; falta repetir la escalera);
   - perfil del servidor durante deshacer a 50k (F11);
   - etapas de `DocStore.write` (F10);
   - etapas de la captura (F2);
   - qué botón exacto anima en F7 y si la cola de las flechas es la misma;
   - medidas en Windows/Linux (todo lo de aquí es macOS arm64).
