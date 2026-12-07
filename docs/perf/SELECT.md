# F6 · El clic de seleccionar: de 3–4 ms a menos de 1 ms síncronos

Objetivo (encargo F6, continuación de Q4 en [`QUICKWINS.md`](QUICKWINS.md)): el clic de seleccionar despacha
≤ 2 ms síncronos hasta 10k nodos y el contorno se pinta en el frame siguiente. Punto de partida (`master` 57b3b87,
tras Q4): 3,2–4,1 ms síncronos a 10k; a 50k, select 5,1 y raíz 6,9.

Rama `claude/laughing-driscoll-2df8f7`, commits:

| commit | qué |
|---|---|
| `e46d793` | `scripts/perf/select-profile.ts`: perfil del clic por despacho y por componente |
| `ab6559f` | Culling: seleccionar ya no vuelve a renderizar el lienzo entero |
| `b7b9675` | Imanes de mover al primer movimiento, no en el clic |
| `7e44c0b` | Cabecera y árbol de capas con la selección diferida; capas del Overlay memoizadas |
| `389c26a` | Los paneles se ponen al día después de pintar el contorno |
| `725fd63` | Revisión de Codex: exportar con la selección viva; la tarea diferida no adelanta otra ráfaga |
| `31f979d` | Comentario de los imanes alineado con su contrato |

## Método

1. **Herramienta nueva, `scripts/perf/select-profile.ts`.** Abre la app empaquetada con la misma vista de trabajo que
   el arnés `ultrareview` (zoom 0,6, tarjeta `c0` en la zona libre) y repite los clics de `select`, `select-root` y
   `shift-select`. Dos modos:
   - **traza** (por defecto): `EventDispatch` + muestras del perfilador de V8 (`disabled-by-default-v8.cpu_profiler.hires`)
     dentro de la ventana de cada `pointerdown`, atribuidas con los sourcemaps de un `vite build --sourcemap` con los
     mismos hashes que la app. Da el despacho p50/p95, el JS por clic y el tiempo inclusivo por archivo y función.
   - **`--renders`**: un gancho de DevTools de React (`__REACT_DEVTOOLS_GLOBAL_HOOK__`, sin dependencias) limpia el
     bit `PerformedWork` en la captura del `pointerdown` y cuenta qué componentes se renderizaron dentro del
     despacho («sync») y en los 2 frames + 150 ms siguientes («después»). Los nombres salen de `[[FunctionLocation]]`
     + sourcemaps.

   Uso: `npx tsx scripts/perf/select-profile.ts --dist <dir-con-sourcemaps> --app <ejecutable> [--nodes 10000]
   [--reps 24] [--renders] [--out <dir>]`.
2. **A/B** con `scripts/perf/ultrareview.ts` (escenarios select, select-root, shift-select, hover y drag), app
   empaquetada de `master` frente a la de la rama, 3 rondas intercaladas a 1k/10k/50k con el orden alterno por ronda y
   carga media < 4 antes de cada corrida.

## Dónde se iban los milisegundos (10k, `master`)

Perfil por traza ([`profiles/trace-master-10k.txt`](evidence/select/profiles/trace-master-10k.txt)), 24 clics:

| escenario | despacho p50 · p95 | JS por clic |
|---|---|---|
| select | 1,88 · 2,29 ms | 1,43 ms |
| select-root | 2,38 · 3,36 ms | 1,68 ms |
| shift-select | 2,28 · 2,78 ms | 1,89 ms |

El despacho de la traza (solo el `EventDispatch`) es menor que el «síncrono» del arnés, que va de la captura del
`pointerdown` a la burbuja en `window` e incluye el flush de React en microtareas; los dos bajan juntos.

Reparto por suscriptor (inclusivo, ms por clic): `Canvas.tsx` 0,32 (re-render del lienzo entero por `useRootCulling`,
que dependía de `selection` y `hover`), `canvasPointerDown` 0,17 (de ello ~0,1 ms en `snapContext`: imanes de las
hermanas calculados en el clic), `store` 0,13, `useRootCulling` + `cullModel` 0,19, `TopBar` 0,08 (y por ella
`WebImportDialog`/`urlPolicy`/`webImport` ~0,18 y `exportImageModel` 0,06), `LayersTree` 0,05, `Overlay` 0,05,
`ContextMenu` 0,01.

Componentes renderizados dentro del despacho ([`profiles/renders-master-10k.txt`](evidence/select/profiles/renders-master-10k.txt)):
**74 por clic**, entre ellos el árbol de la cabecera (Popover/Radix/framer-motion de Exportar y la importación web), el
lienzo y todas las capas del Overlay.

## Cambios (cada uno sobre un cuello medido)

1. **Culling sin `selection`/`hover` en el render del lienzo** (`ab6559f`). `useRootCulling` se suscribía a la
   selección y al hover para fijar («pin») las raíces que están fuera de la vista; cualquier clic re-renderizaba
   `Canvas`. Ahora `createInteractionPins` (`cullModel.ts`) calcula dentro del selector de zustand una clave estable
   con solo las raíces fuera de `inner` que hay que mantener montadas; el lienzo solo se re-renderiza si esa clave
   cambia (casi nunca al hacer clic en algo visible). `setMeasure` deja de crear un array vacío nuevo en cada clic.
   Prueba: `cullModel.test.ts` (equivalencia con `mountedRoots` en combinaciones de selección/hover y memoización).
2. **Imanes perezosos** (`b7b9675`). El `pointerdown` de mover calculaba los imanes de todas las hermanas
   (`snapContext`: una búsqueda de DOM por hermana; ~0,8 ms a 10k y ~4 ms a 50k al seleccionar una raíz). Ahora deja
   `snapPending` y `resolveMoveSnap` los calcula una vez en el primer movimiento real, antes del primer patch. Un clic
   sin arrastre no los paga. Prueba: `canvasPointerDown.test.ts` (200 raíces: el clic hace < 10 búsquedas; el primer
   movimiento ≥ 199; una sola vez por gesto; falla con el código de `master`).
3. **Cabecera, árbol de capas, menú contextual y Overlay** (`7e44c0b`). `TopBar` y `LayersTree` leen la selección
   diferida (el resaltado de cada `LayerRow` sigue inmediato); `ContextMenu` solo se suscribe a la selección con el
   menú abierto; las capas del Overlay que no dependen de la selección (`SlotOverlay`, cursores de agentes,
   marcadores de assets, captura, edición de trazado, recorte) van en `memo`. Componentes en el despacho: 74 → 29 → 19–21
   ([`renders-v1`](evidence/select/profiles/renders-v1-10k.txt), [`renders-v2`](evidence/select/profiles/renders-v2-10k.txt)).
4. **Paneles después de pintar** (`389c26a`). El rAF de `deferredSelection` se registraba antes que el de
   `observeCanvas`, así que el inspector se renderizaba dentro del frame del contorno. Ahora publica en una tarea
   posterior al rAF: el contorno se pinta primero y los paneles llegan justo después.
5. **Revisión de Codex** (`725fd63`, `31f979d`):
   - El menú Exportar pasa a `app/ExportMenu.tsx`. Solo existe con el popover abierto y lee la selección **viva**:
     sus URL nunca llevan el nodo anterior. `TopBar` ya no se suscribe a la selección y del documento lee solo su
     nombre. Prueba: `tests/editor/app/ExportMenu.test.ts` (modelo `exportTargets` con selección viva frente a la
     diferida).
   - `deferredSelection` guarda la tarea posterior al frame (`afterFrame`) y la cancela con el resto. Una publicación
     anticipada (campo enfocado) ya no deja una tarea vieja que publique la ráfaga siguiente antes de su contorno ni
     cancele su rAF. Prueba nueva en `deferredSelection.test.ts`, que falla sin el arreglo.

## Resultado del perfil (10k, rama)

[`profiles/trace-rama-v3-10k.txt`](evidence/select/profiles/trace-rama-v3-10k.txt) (código de `389c26a`):

| escenario | despacho p50 `master` → rama | JS por clic |
|---|---|---|
| select | 1,88 → **0,58** ms | 1,43 → 0,39 ms |
| select-root | 2,38 → **0,64** ms | 1,68 → 0,29 ms |
| shift-select | 2,28 → **0,62** ms | 1,89 → 0,31 ms |

Lo que queda en el despacho (~0,4 ms de JS): `canvasPointerDown` 0,21 ms (impacto y selección), `setHover` 0,09,
`setSelection` 0,04, el Overlay (contorno y tiradores, que deben ir en este frame), `LayerRow` (resaltado) y
`FrameLabels`.

## A/B empaquetado (`master` 57b3b87 frente a rama 725fd63)

Evidencia: [`evidence/select/final/`](evidence/select/final/) (`ab-summary.md`, `ab.log` y un directorio por corrida).
3 rondas intercaladas, orden alterno por ronda, `--runs 1 --skip-cold --no-trace --profile 0`. Medianas de las p50
de cada ronda (ms):

| tamaño | escenario | síncrono `master` → rama | primer frame `master` → rama | asentado `master` → rama |
|---|---|---|---|---|
| 1000 | select | 1,6 → **0,6** | 13,4 → 10,0 | 23,8 → 32,1 |
| 1000 | select-root | 1,6 → **0,5** | 17,9 → 9,9 | 24,9 → 33,7 |
| 1000 | shift-select | 1,5 → **0,4** | 12,1 → 8,9 | 24,9 → 33,2 |
| 1000 | hover | 0,5 → 0,2 | 7,5 → 7,5 | — |
| 1000 | drag | 0,6 → 0,6 | 7,9 → 7,9 | — |
| 10000 | select | 2,1 → **0,5** | 23,0 → 9,4 | 27,7 → 33,6 |
| 10000 | select-root | 2,2 → **0,5** | 18,0 → 13,3 | 26,4 → 35,4 |
| 10000 | shift-select | 2,1 → **0,5** | 15,4 → 10,4 | 24,9 → 34,0 |
| 10000 | hover | 0,6 → 0,2 | 8,0 → 8,1 | — |
| 10000 | drag | 0,8 → 0,9 | 8,5 → 8,7 | — |
| 50000 | select | 2,1 → **0,9** | 19,6 → 14,8 | 25,4 → 34,9 |
| 50000 | select-root | 3,6 → **0,7** | 20,0 → 10,1 | 26,4 → 34,5 |
| 50000 | shift-select | 3,5 → **1,4** | 19,2 → 17,3 | 25,3 → 41,6 |
| 50000 | hover | 0,8 → 0,3 | 8,6 → 8,5 | — |
| 50000 | drag | 1,6 → 1,7 | 9,3 → 9,5 | — |

**Carga.** Otras sesiones compilaban y medían en la misma máquina y la carga no bajó de 4 en horas; por indicación de
la sesión que coordina, el A/B corrió sin esperar y con las rondas intercaladas para repartir el ruido. Carga media de
1 minuto al empezar y al acabar cada corrida: `master` 6–39, rama 6,7–31 (detalle en `ab-summary.md`). La corrida
`branch-r1-10000` falló al arrancar (`CDP timeout: Page.navigate`, carga 25–31): a 10k la rama tiene 2 rondas.
Los valores absolutos de `master` quedan por debajo de los de Q4 y del encargo (3,2–4,1 ms) porque cada corrida
aquí es corta y en caliente (`--skip-cold`); la comparación vale dentro de esta tabla.

**Lectura.**
- **Síncrono: objetivo cumplido.** ≤ 0,6 ms hasta 10k en los tres escenarios (×3–4 menos) y 0,7–1,4 ms a 50k
  (antes 2,1–3,6). Coincide con el perfil por traza.
- **Primer frame (contorno):** mejora en todos los escenarios de seleccionar (p. ej. 10k select 23 → 9 ms): el
  contorno ya no espera al lienzo, la cabecera ni el inspector.
- **Asentado sube ~8–10 ms (shift-select a 50k, +16).** Es el precio buscado de `389c26a`: el asentado mide la última
  mutación del DOM, y ahora los paneles (inspector, cabecera, árbol de capas) mutan en el frame siguiente al del
  contorno en vez de en el mismo. El contorno llega antes y los paneles un frame después; el encargo pedía
  exactamente eso («inspector un frame después»). Si se prefiere el asentado de antes a costa del primer frame,
  basta con volver a publicar dentro del rAF (revertir `389c26a`): el síncrono no cambia.
- **Hover** baja (0,5–0,8 → 0,2–0,3 ms síncronos) por el culling; **drag** queda igual dentro del ruido (0,6–1,6 →
  0,6–1,7 ms): los imanes se calculan ahora en el primer movimiento y no se nota en el arrastre.

## Comportamiento conservado y QA

- **Foco, teclado, selección pendiente al enfocar un campo (dd67a11)**: `deferredSelection` publica al momento con un
  campo del panel enfocado y en `focusin`; pruebas en `deferredSelection.test.ts` (4).
- **Gestos con token** (`canvasGesture.ts`): `scripts/qa-canvas-gesture-lifecycle.ts` 12/12 y
  `scripts/qa-canvas-drag.ts` 11/11 con el build final.
- **Culling**: `scripts/qa-virtualization.ts` 50/50 (código de `389c26a`; el culling no cambió después).
- **Menú Exportar**: `ui-shots --states export-menu` sin errores de JavaScript, mismo aspecto.
- `scripts/qa-frame-labels.ts` falla «píxeles de etiquetas distintos 3 !== 0» también de `master` contra `master`:
  preexistente, no lo introduce la rama.
- `npm run typecheck` en verde y `npm test` en verde sobre `31f979d` (5718 pruebas: 5702 pasan, 0 fallan, el resto
  omitidas). Una corrida anterior con la máquina a carga ~35 tuvo 2 fallos de servidor ajenos al diff
  (`tests/server/cli/stdin.test.ts` SIGTERM y `tests/server/registries/converter.test.ts`), que pasaron aislados
  (13/13, dos veces) y en la corrida final. Las pruebas de regresión de F6 (`deferredSelection`, `ExportMenu`,
  `canvasPointerDown`, `cullModel`): 24/24.

## Cambio de comportamiento documentado

Los imanes de mover se calculan en el primer movimiento, no en el clic: toman el documento y el DOM de ese momento.
Si otro actor mueve una hermana entre el clic y el primer movimiento, el gesto se imanta a donde está ahora (antes, a
donde estaba al pulsar). `box` e `items` siguen siendo los del clic, y durante el arrastre los imanes no cambian, como
antes.

## Revisión cruzada

Codex (`codex:codex-rescue`, solo lectura), dos pasadas:

1. Sobre `ab6559f`–`389c26a`: verificó el culling en 640 combinaciones, el cierre de zustand, que nada lee `snap`
   antes de resolverlo, el menú contextual, las capas memoizadas, el árbol de capas y `focusin` con `pending`.
   Hallazgos: URL de exportar con la selección diferida (mayor), tarea vieja de `deferredSelection` (mayor) e imanes
   con geometría del primer movimiento (menor). Corregidos o documentados en `725fd63`.
2. Sobre `725fd63`: sin defectos funcionales. Nit del comentario de `canvasPointerMove.ts`, corregido en `31f979d`.

## Límites

- La prueba de `ExportMenu` comprueba el modelo `exportTargets` con la selección viva, no el componente montado: en
  `node:test` no hay DOM y el render de servidor de zustand lee el estado inicial. Que el componente lea
  `useEditor((s) => s.selection)` queda por inspección y por la captura del menú.
- Las pruebas de `deferredSelection` no cubren todas las combinaciones entre ráfagas por `focusin` y por la reserva
  de 100 ms; Codex no encontró una ruta fuera de orden.
- Medidas en una máquina compartida con otras sesiones: cada corrida del A/B esperó carga < 4, pero no hay aislamiento
  de CPU.
