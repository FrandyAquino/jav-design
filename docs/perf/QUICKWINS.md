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

## Q2 · F3 — encajar sin montar la página; instancias por índice

Cambio: `fitBoxes` reparte lo que se encuadra: raíces visibles con caja exacta del modelo o medida y vigente
(`measuredRootBox`) no tocan el DOM; solo se montan (`materialize({ ids })`, ya no `{ full: true }`) y miden las demás
(hug sin medir, ocultas, capas interiores, otras páginas), con el mismo código de antes. La expansión de instancias del
editor busca el componente con `locateInEditor` (índice del snapshot) mediante la opción nueva `component` de
`expandInstance`; sin ella sigue `locate` (exportación, servidor y MCP no cambian).

Evidencia: `docs/perf/evidence/quickwins/q2-{before,q2}/` (antes = app previa a Q1; incluye Q1) · load 2,5 → 4,8 (antes),
4,8 → 3,6 (Q2). Q1 solo, en la tabla anterior: fit a 10k 411 ms asentado; Q2 lo lleva a 289.

| tamaño | escenario | síncrono p50 antes → después | latencia p50 antes → después | asentado p50 antes → después |
|---|---|---|---|---|
| 1000 | zoom-to-fit | 0.7 → 0.9 | 49.8 → 47.3 | 56.2 → 58.9 |
| 10000 | zoom-to-fit | 0.8 → 1.0 | 423.4 → 244.2 | 470.9 → 288.5 |
| 50000 | zoom-to-fit | 1.5 → 2.4 | 5259.9 → 602.9 | 5826.4 → 673.8 |

Abrir (`meta.open.open`, ms hasta pintar mundo y capas): 1k 99–107 → 100; 10k 434–439 → 318–323; 50k 4469–4970 →
1389–2380.

Paridad de cámara (`scripts/perf/fit-parity.ts`, JSON en `evidence/quickwins/fit-parity/`): mismo resultado con ⌘0 al
abrir, tras desplazarse con raíces desmontadas y repetido, y con ⇧2 sobre una raíz girada, una hug y varias (exacta,
volteada, texto, instancia, grupo). Diferencias ≤ 0,2 px (redondeo de `getBoundingClientRect` de la app antigua en la
girada); con el documento del arnés a 10k (zoom sin topar) la cámara es idéntica. Única diferencia observada: el
encuadre **automático al abrir** a 10k daba zoom 0,052543 en la app antigua y 0,052466 en la nueva; el ⌘0 posterior
de la app antigua da 0,052466, así que la nueva llega antes al valor estable (≈ 1,6 px en el borde a esa escala).

Lectura: esperado 488 → ~10–50 ms a 10k. Medido 471 → 289 asentado (−39 %, por encima de la mitad del recorrido
hacia el objetivo pero lejos de ≤ 50 ms). El resto es pintar el documento entero tras cambiar el zoom: con las cajas
conocidas el encuadre en sí cuesta ~1 ms síncrono, pero a zoom 0,05 todo entra en la vista y se monta (1000 tarjetas
con texto e instancia). Eso es S1/LOD, no F3. **Objetivo «fit a 10k ≤ 50 ms»: no alcanzado** con Q2 solo.

Pruebas: `tests/editor/features/canvas/fitBoxes.test.ts` (reparto exacto/girada/medida/hug/texto/oculta/interior) e
`instanceExpansion.test.ts` · «F3: la expansión del editor busca componentes por índice y da el mismo árbol que locate».

Perfil del encuadre a 10k con Q1+Q2 (`evidence/quickwins/attr-q2-10000-zoom-to-fit.txt`, sourcemaps del mismo
código): de 1548 ms muestreados, 80 % reposo; `(program)` (estilo, layout y pintura nativos) 155 ms; JS de la app
~70 ms, casi todo montar `NodeView` (React `setValueForStyle`, `useRenderNodeState`, `VectorView`). `locate` y
`querySelector`, el 39 % y 22 % de F3, ya no aparecen. Lo que queda es montar y pintar las 1000 tarjetas que entran en
la vista a zoom 0,05: coste del DOM (S1 o el spike LOD), no del encuadre.

**Parada (regla del encargo):** la ganancia propia de Q2 a 10k es 411 → 289 ms (−122 ms) frente a los −440 ms que
esperaba el informe; menos de la mitad. Q3, Q4 y Q6 están escritos pero no se aplican ni se miden hasta decidir. Decisión (2026-12-06): seguir con Q3, Q4 y Q6.

## Q3 · F7 — sin animación de etiqueta tras commits del documento

Botón aislado con `scripts/perf/diagnose.ts` (descriptor con la etiqueta del botón): es «Agentes» de la barra de
herramientas. Un RPC externo reciente (8 s) enciende el punto de estado «Persona trabajando»; el punto entraba y salía
del árbol, la clave de la etiqueta de `Button` (`labelKey`: texto + nombres de elementos) cambiaba y Button hacía el
fundido y el muelle de anchura. Cambio: el punto queda siempre montado con `hidden` cuando no hay agente (mismo árbol de
accesibilidad: `hidden` lo quita, y la etiqueta solo existe mientras trabaja). `labelKey` pasa a un módulo puro
(`ui/arc/button/labelKey.ts`) para probarlo: `tests/editor/ui/arc/buttonLabelKey.test.ts`.

Medida (`diagnose.ts --mutations-only`, 1k, app Q2 frente a Q3, load 3,3): `evidence/diagnose/q3-ab-before/` y `q3-after/`.

| cadena | antes: mutaciones / última (ms) | después |
|---|---|---|
| confirmar texto, 1.ª (punto encendido) | 73 / 379,9 (6 en «Agentes», `data-motion-pop-id`) | 65 / 31,6 (4 en «Agentes»: `hidden`/`aria-label`, sin animación) |
| confirmar texto, 2.ª y 3.ª | 47 / 22,5 · 47 / 18,9 | 47 / 22,4 · 47 / 19,0 |
| flecha, 1.ª | 60 / 765,3 | 60 / 762,9 |
| flechas, 2.ª y 3.ª | 53 / 16,1 · 52 / 19,3 | 53 / 15,9 · 52 / 16,2 |

Lectura: esperado 370 → ~31 ms asentado; medido 380 → 32. La cola de la primera flecha no era F7: es un `div` del lienzo
que se quita a los 750 ms (aviso temporizado), igual antes y después; no se toca (sería cambio de comportamiento).
El A/B del arnés (`evidence/quickwins/q3-{before,q3}/`, con capturas y RPC saltados) no enciende el punto en ninguna de
las dos apps: confirmar texto asienta en 28–36 ms en ambas, sin diferencia.

## Q4 · F6 — contorno primero, inspector un frame después; sin layout forzado en `SegmentedControl`

Cambio: `state/deferredSelection.ts` publica la selección para los paneles en el siguiente `requestAnimationFrame`
(una vez por ráfaga; reserva de 100 ms con la ventana oculta; sin `requestAnimationFrame`, al momento). La usan
`DesignTab` (Inspector), `AlignRow` y `BooleanRow`; las acciones siguen leyendo la selección viva con `getState()` y
`DesignTab` sigue filtrando ids que ya no existen en el documento. `SegmentedControl` deja de leer `scrollWidth` dentro
del commit: con `ResizeObserver`, la primera llamada del observador (tras el layout, antes de pintar) hace lo mismo.
Prueba: `tests/editor/state/deferredSelection.test.ts` (el clic no publica; un frame por ráfaga; trae la última).

Evidencia: `evidence/quickwins/q4-{before,q4}/` (antes = app Q3) · load 3,9 → 4,3 (antes), 4,3 → 3,6 (Q4).

| tamaño | escenario | síncrono p50 antes → después | latencia p50 antes → después | asentado p50 antes → después |
|---|---|---|---|---|
| 1000 | select | 9.6 → 3.0 | 19.6 → 20.1 | 22.6 → 23.2 |
| 1000 | select-root | 12.2 → 2.8 | 22.1 → 21.5 | 24.4 → 25.6 |
| 1000 | shift-select | 4.2 → 2.7 | 17.5 → 18.1 | 23.1 → 23.1 |
| 10000 | select | 9.7 → 3.0 | 21.6 → 21.5 | 26.6 → 26.9 |
| 10000 | select-root | 12.3 → 3.8 | 24.9 → 25.2 | 31.6 → 31.8 |
| 10000 | shift-select | 4.6 → 3.2 | 18.8 → 17.9 | 24.4 → 24.4 |
| 50000 | select | 9.3 → 4.2 | 24.1 → 29.4 | 29.7 → 35.2 |
| 50000 | select-root | 10.3 → 6.2 | 25.1 → 30.8 | 31.6 → 36.8 |
| 50000 | shift-select | 4.8 → 4.0 | 20.5 → 23.6 | 25.1 → 29.1 |

Lectura: esperado 9–12 → ≤ 2 ms síncronos. Medido 9,6–12,3 → 2,8–3,8 hasta 10k: más de la mitad del recorrido, sin
llegar al objetivo de 2 ms (lo que queda es el resto de suscriptores síncronos de `selection`: árbol de capas, overlay,
barra superior…). Latencia al primer frame y asentado no cambian a 1k/10k: el inspector llega dentro del mismo
asentado, como mucho un frame después. A 50k la latencia sube ~5 ms (24 → 29): el inspector se pinta en un frame
propio; dentro del ruido de carga de esta máquina, pero se anota.

## Q6 · F2 (memoria) — soltar la imagen intermedia y los lienzos al terminar una captura

Cambio: `rasterCanvas` apunta la imagen intermedia (el SVG `foreignObject` de la captura en una data URL) a `data:,` en
cuanto la pinta; `rasterPng`, `encode`, `captureRegion`, el teselado de `paintLayers` y la captura de selección ponen a
cero los lienzos que ya no se leen (el anterior del teselado solo si el tramo nuevo salió bien, para poder reintentar
por mitades). Píxeles: se suelta después de `drawImage`/`toDataURL`/`toBlob`, nunca antes.

Nueva herramienta: `scripts/perf/capture-memory.ts` (Electron real, documento temporal): RSS del renderer, heap, nodos
y documentos tras cada captura de página **con GC forzado y 5 s de espera**, y tras un aviso de presión crítica. Es la
comprobación de regresión de Q6 (no hay prueba unitaria posible: hace falta Blink).

Medida a 10k (`evidence/quickwins/capture-memory-{before,q6}.json`, app Q4 frente a Q6; tres capturas):

| | abierto | tras 1.ª | tras 2.ª | tras 3.ª | documentos / nodos tras capturar |
|---|---|---|---|---|---|
| antes (Q4) | 476 MB | 1092 (+616) | 1107 | 1110 (+634) | 2 / 34 193 |
| Q6 | 482 MB | 792 (+310) | 805 | 807 (+325) | 1 / 29 385 |

Variantes probadas en el camino: soltar solo lienzos = igual que antes (1091–1109 MB); `removeAttribute("src")` =
908–945 MB pero +18 nodos por captura (el documento interno del SVG seguía vivo). `src = "data:,"` destruye ese
documento (de 2 a 1) y no crece.

Sin GC forzado (lo que mide el arnés justo después del escenario, `evidence/quickwins/q6-{before,q6}/`) no cambia nada:
renderer 3,1–4,5 GB tras `screenshot-page` a 10k en ambas apps; tiempo de captura igual (9,7–10,1 s).

Lectura: el informe esperaba acotar los +3,4 GB «retenidos». Medido: casi todo ese pico es **basura recolectable**
(clones y cadenas de html-to-image), no retención; lo retenido de verdad era la imagen SVG con su documento interno
(+620 MB), que Q6 baja a +320 MB. Objetivo «RSS del renderer tras capturar 10k a ≤ 500 MB de antes»: **cumplido tras
GC** (+310–325 MB), **no** en el pico inmediato, que solo baja con F2 estructural (rasterizar con el compositor, sin
reserializar el DOM).

## Revisión cruzada (Codex) y arreglos

Revisión de solo lectura por Codex (rol Performance & Code Reviewer, vía `codex:codex-rescue`; el MCP de T3 no está en
esta sesión, así que no se pudo fijar modelo/esfuerzo del registro) sobre `c7c2dd3..303a97e`, y un recheck de los
arreglos. Sin hallazgos en Q1, Q3 ni Q6. Hallazgos aplicados (`8d1ea89`, `dd67a11`), con pruebas:
- **Q4 (mayor):** un campo del inspector con el foco confirma al perderlo con el `id` que pintó; con la selección
  diferida podía editar la capa anterior. Ahora la selección se publica al momento si el foco está en un campo de texto
  fuera del lienzo (o entra en él con un frame pendiente): mismo camino que antes de Q4.
- **Q2 (mayor):** la raíz en vista previa responsive (otro ancho) y, durante un gesto o una edición de texto, todas las
  raíces se miden en el DOM como antes (`domOnly`).
- **Q2 (menor):** tras esperar al montaje, las cajas se recalculan con el snapshot de ahora y se monta lo que haga falta.
Límites que señaló el recheck y quedan abiertos: las pruebas nuevas son unitarias (sin React ni eventos reales de
foco/blur ni orquestación de `materialize`); la paridad de cámara con vista previa responsive no está automatizada.

## Resultado final (arnés completo, mismas opciones que la baseline)

`npm run perf:ultrareview -- --sizes 1000,10000,50000` (3 corridas, arranques en frío, trazas): antes =
`evidence/before-quickwins/`, después = `evidence/after-quickwins/` (HEAD tras los arreglos, load 5,4 → 1,9; la
baseline tuvo load 3–9,5). Medianas de las p50.

| tamaño | escenario | síncrono p50 antes → después | latencia p50 antes → después | asentado p50 antes → después |
|---|---|---|---|---|
| 1000 | pan | 0.8 → 0.6 | 18.6 → 17 | — |
| 1000 | hover | 0.7 → 0.7 | 8.8 → 8.1 | — |
| 1000 | select | 8.8 → 3.7 | 19.4 → 25 | 23.5 → 31.1 |
| 1000 | select-root | 11.9 → 3.2 | 21.5 → 25.1 | 23.9 → 32.5 |
| 1000 | shift-select | 4.2 → 2.9 | 18 → 20.1 | 23.6 → 23.1 |
| 1000 | drag | 0.9 → 0.8 | 9.7 → 8.4 | — |
| 1000 | nudge | 0.7 → 0.9 | 20.3 → 22.8 | 23.8 → 23.8 |
| 1000 | undo | 0.5 → 0.8 | 19.8 → 23.2 | 23 → 23.7 |
| 1000 | text-commit | None → None | 11.6 → 14 | 377.4 → 30.8 |
| 1000 | zoom-to-fit | 0.5 → 1 | 10.4 → 13.2 | 49.7 → 57.3 |
| 10000 | pan | 4.6 → 0.8 | 18.6 → 18.4 | — |
| 10000 | hover | 4.2 → 0.8 | 8.8 → 8.7 | — |
| 10000 | select | 8.9 → 3.9 | 21.6 → 28.4 | 25.4 → 31.1 |
| 10000 | select-root | 9.9 → 4.1 | 23.6 → 26.2 | 28.3 → 32.4 |
| 10000 | shift-select | 6.2 → 3.8 | 19.6 → 21 | 22.6 → 24.3 |
| 10000 | drag | 4.6 → 1.1 | 9.1 → 8.9 | — |
| 10000 | nudge | 0.4 → 0.6 | 23.8 → 20.8 | 25.5 → 24.7 |
| 10000 | undo | 0.6 → 0.9 | 25 → 27.3 | 25.7 → 27.5 |
| 10000 | text-commit | None → None | 20.7 → 12 | 375.4 → 44.9 |
| 10000 | zoom-to-fit | 1 → 1.4 | 393.7 → 17.8 | 438.6 → 269.9 |
| 50000 | pan | 177.2 → 1.2 | 197.9 → 20.3 | — |
| 50000 | hover | 164.9 → 1.3 | 171.9 → 9.3 | — |
| 50000 | select | 175 → 5.1 | 364.4 → 31.7 | 366.8 → 38 |
| 50000 | select-root | 168.7 → 6.9 | 353.1 → 31.1 | 355.3 → 39.9 |
| 50000 | shift-select | 162.9 → 5.1 | 333 → 26.3 | 338.1 → 33.3 |
| 50000 | drag | 164.3 → 1.9 | 172.2 → 9.3 | — |
| 50000 | nudge | 1 → 0.8 | 213.6 → 48.8 | 219.8 → 48.9 |
| 50000 | undo | 0.9 → 1.4 | 213.9 → 40.5 | 216.2 → 40.6 |
| 50000 | text-commit | None → None | 190.2 → 15.7 | 460.1 → 129.3 |
| 50000 | zoom-to-fit | 1.8 → 2.5 | 5040.4 → 64.7 | 5042.2 → 702.3 |

Captura de página (`screenshot-page`, reloj p50): 10k 11,2 s → 10,0–10,2 s; 50k 55–85 s → 51,5–51,9 s. Abrir
(`meta.open.open`): 10k 405–459 → 304–315 ms; 50k 5,66–5,76 s → 1,34–1,44 s.

Objetivos del encargo:

| objetivo | resultado | |
|---|---|---|
| 50k hover/select/pan/drag ≤ 5 ms síncronos | pan 1,2 · hover 1,3 · drag 1,9 · select 5,1 (raíz 6,9) | cumplido salvo seleccionar, en el límite |
| Encajar a 10k ≤ 50 ms | primer frame 17,8 ms; asentado 270 ms | no: el resto es montar y pintar ~1000 tarjetas (S2/LOD) |
| Confirmar texto asentado ≤ 50 ms | 1k 30,8 · 10k 44,9 · 50k 129 | cumplido hasta 10k; 50k no |
| Seleccionar ≤ 2 ms síncronos hasta 10k | 3,2–4,1 | no: quedan los demás suscriptores síncronos de `selection` |
| RSS del renderer tras capturar 10k a ≤ 500 MB de antes | +310–325 MB con GC; pico sin GC +1,7–3,4 GB | cumplido tras GC; el pico es basura de html-to-image (S1) |

Observaciones:
- Seleccionar a 1k/10k: latencia al primer frame 19–22 → 25–28 ms y asentado +6–8 ms en esta corrida; el A/B
  intercalado de Q4 (mismo rato, misma carga) no mostró diferencia (19,6 → 20,1). Sin aislar; el inspector llega en
  su propio frame.
- 50k: el renderer queda en ~3,6–4,0 GB de RSS tras abrir y hacer zoom (antes bajaba a 0,7 GB al desplazarse). Con GC
  forzado tras abrir es igual que antes (`capture-memory.ts --nodes 50000 --captures 0`: 1135 MB antes, 1158 MB
  después; heap 325/330 MB): no es retención, es más basura transitoria al abrir (heap 852 frente a 423 MB, el doble de
  nodos DOM sin recolectar). Pendiente de explicar.
- Comprobaciones de píxeles: `qa-virtualization.ts` 50/50; `qa-large-export.ts` con `--baseline` (editor de antes):
  una pasada = editor anterior píxel a píxel en las 7 escenas; los 2 fallos («context2x» por tramos ≈ una pasada:
  279 859 píxeles, y el hash fijado del documento de 50k) fallan igual en la base (`c7c2dd3`) y no dependen del editor.
- Paridad de cámara final (`evidence/quickwins/fit-parity/*-final.json`): idéntica a la app anterior a Q1 (≤ 0,2 px en
  la raíz girada). `fit-parity.ts` ahora espera a que Inicio cargue: navegar durante la carga inicial dejaba
  `Page.navigate` sin respuesta a veces, también con la app anterior a Q1.
- `npm test`: 5708 pruebas, 5692 pasan, 0 fallan (16 omitidas). Typecheck limpio. Lint sin errores; un aviso
  preexistente (`pageId` sin usar en `useRootCulling.ts`, igual en la base).
