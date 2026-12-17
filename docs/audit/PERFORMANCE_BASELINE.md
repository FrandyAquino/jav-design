# Línea base reproducible

15 de diciembre de 2026 · Apple M5, 10 CPU lógicas, 24 GiB, macOS 27.0.1 arm64, Node 24.22.2, Vite 8.3.5, Chrome headless 158. Editor compilado con Vite y servido desde localhost con Node/tsx, perfiles y archivos nuevos, fuentes remotas desactivadas. 1440 × 813 CSS, DPR 1 salvo resize y sesión sostenida, a 1440 × 900 y DPR 2 emulado. Sin proveedor real. [Métodos y comandos](benchmarks/README.md) · [archivos](evidence/).

Se distingue tiempo de pared, tiempo acumulado de tareas, intervalo entre callbacks rAF y recepción a cambio DOM. Ninguno demuestra presentación física por el compositor. Los percentiles por gesto proceden de sus frames, no de usuarios o sesiones independientes. En las series de 25 se usa posición floor(n·p) desde cero. No se informa p95 de tres lanzamientos. La máquina no estaba dedicada, había una sesión DEV abierta. Evitar comparar resultados entre distintos harnesses como si fueran intercambiables.

## Escala · mismo diseño de 10 nodos por raíz

Una navegación inicial con perfil nuevo y otra caliente por tamaño. Umbral de apertura = mundo y fila de capas detectables, con espera de 15 ms entre sondeos. Para vacío se detecta solo el mundo, que apareció incluso antes del primer mensaje doc. Conteo montado 650 ms después. Trabajo = zoom ≥1 o tope del bucle. Cada gesto usa 50 eventos de rueda. Se intercalan 25 mutaciones secuenciales a cinco firmas, que alternan cada 36 ms más el RPC. Es carga concurrente con interacción, no cinco procesos de inferencia. La columna RPC es HTTP de lote, no pintura.

|Nodos|Inicio / recarga ms|DOM nodos de diseño inicial → trabajo|Mayor tarea al recargar ms|Pan p95 antes / durante / después ms|Peor durante ms|RPC p50 / p95 / peor ms|
|--:|--:|--:|--:|--:|--:|--:|
|[0](evidence/s0.json)|1757 / 46|0|ninguna ≥50|—|—|—|
|[100](evidence/s100.json)|16199 / 73|100 → 60|ninguna ≥50|17,5 / 17,7 / 17,5|21,8|2,15 / 5,91 / 15,14|
|[1000](evidence/s1000.json)|9674 / 83|1000 → 200|ninguna ≥50|17,3 / 17,5 / 17,4|21,2|2,10 / 3,71 / 17,83|
|[5000](evidence/s5000.json)|1186 / 168|5000 → 300|88|17,5 / 17,8 / 17,5|18,6|2,37 / 4,11 / 31,81|
|[10 000](evidence/s10000.json)|4349 / 299|10 000 → 1000|168|17,8 / 18,5 / 17,6|20,1|2,78 / 6,91 / 57,27|
|[50 000](evidence/s50000.json)|1388 / 587|26 000 → 1000|422|18,6 / 22,0 / 18,2|30,4|10,57 / 23,63 / 176,28|

En 50k la apertura inicial produjo tareas de 190 y 480 ms. La recarga recibió doc a 85 ms y alcanzó el umbral a 587 ms. Snapshot de 4.834.296 caracteres JSON, primeros deltas de 316 caracteres. La instrumentación del WS parsea JSON adicional y puede aumentar el coste. La pauta durante escrituras a 50k merece repetición ABBA aleatoria. No atribuir la diferencia a CPU del modelo.

**No hay una curva fría fiable.** En 100 nodos el primer doc llega a 16.146 ms. En [una navegación instrumentada aparte](evidence/resize.json), requestStart ocurre a 6602,1 ms, responseStart a 6607,7 y DOMContentLoaded a 6732,2. El gran intervalo en ese ejemplo precede a la solicitud HTTP, no se explica por 5,6 ms de servicio HTTP. Falta aislar arranque de perfil, espera de navegador y contención del equipo. La ejecución de capturas de 13k coincidió con pruebas pesadas y ya llevaba 106 s desde navegación antes de la primera muestra. No usarla como referencia de arranque. Repetir 30 perfiles, trazar desde spawn, primera salud, petición HTML, WS, doc, montaje e interacción real, con perfiles nuevos y existentes.

## Gestos trazados

Un gesto por celda. Orden dentro de cada celda = n de frames, p50 / p95 / peor en ms. Se usaron rueda, puntero y lotes reales con datos sintéticos. La prueba de arrastre cancela con Escape. [Arrastre con cambio de otro actor](evidence/drag.json) pasó 11/11 y [ciclo del gesto](evidence/lifecycle.json) 12/12.

|Caso|[13.335 auto layout](evidence/gestures.json)|[14.771 mixtos](evidence/mixed.json)|[13.335 DEV](evidence/dev.json)|
|---|---|---|---|
|Apertura, ms|2154|2999|3261|
|Montados a zoom de trabajo|5715|14.486|5715|
|Pan|205 · 16,6 / 17,7 / 19,7|215 · 16,7 / 18,1 / 33,7|210 · 16,7 / 18,7 / 22,5|
|Zoom|135 · 16,7 / 18,3 / 20,1|141 · 16,7 / 19,4 / 44,8|161 · 16,7 / 19,7 / 24,5|
|Hover|130 · 16,7 / 17,6 / 17,9|139 · 16,7 / 17,1 / 17,3|—|
|Selección|21 · 16,7 / 17,5 / 20,6|21 · 16,7 / 17,3 / 19,9|—|
|Arrastre|130 · 16,6 / 17,5 / 17,7|129 · 16,7 / 17,0 / 17,6|—|
|Cambiar texto|90 · 16,7 / 19,9 / 25,7|53 · 16,6 / 17,7 / 24,9|—|
|Cambiar color|52 · 16,7 / 19,3 / 19,8|45 · 16,7 / 16,9 / 17,0|—|

Pan 13k consumió 2,12 ms de tareas por intervalo de media frente a 2,72 en DEV. Los muestreos de CPU adicionales de arrastre y texto en la primera columna introducen coste. La carga DEV usa otro origen y otra forma de esperar. No extrapolar un multiplicador de desarrollo.

## Matriz de recorridos

|Caso|Evidencia y alcance|
|---|---|
|A · vacío|s0, primer doc a 1766 / 52 ms. El mundo vacío por sí solo no demuestra conexión.|
|B · proyecto|live.json, conmutación directa al proyecto sintético de 13.335 nodos en 369 y 308 ms, regreso al de 55 en 66 y 53. RPC hasta dos rAF tras DOM, no recorrido por selector. Inicio montó 13.335 detrás de la galería.|
|C · cámara|Tabla anterior. En la escena mixta tres intervalos de pan/zoom excedieron 33,4 ms.|
|D · mover y tamaño|drag.json, lifecycle.json y resize.json. 681 nodos, 60 movimientos de resize efectivos al ocultar mapa, peor intervalo 18,3 ms. Con mapa no cambió la caja.|
|E–F · una y cinco pantallas|live.json inserta un frame de 11 nodos y otros cuatro concurrentes. Primero a DOM 14,6 ms, doble rAF 40 ms. Otros cuatro en 32,2–32,9 ms a doble rAF. Son ops preconstruidas. teams.jsonl usa 1 y 5 secciones sobre un único padre. [wire.json](evidence/wire.json) añade una y cinco pantallas por hilos simultáneos con MCP real y respuestas deterministas. Ningún modelo generó pantallas.|
|G · agentes|TeamRuntime y persistencia reales, FixtureRunner Codex, 5 trabajadores permitidos y 3 simultáneos observados. streams.json es otra carga de seis fuentes.|
|H · escritura mientras se manipula|scale.mjs, drag.json. Se probó contención local de mutaciones. No CPU de un CLI real ni captura simultánea con cada gesto.|
|I · escaneo|live.json alterna una y cinco lecturas 24 veces. capture.json mide seis capturas en cinco frames de 1905 nodos.|
|J · cancelar|cancel.jsonl, proceso simulado cooperativo termina en 2,3 ms y resistente en 7196,6 ms por salida propia.|
|K · recuperar|teams.jsonl, flush.jsonl y tests/server/agents/teamRuntime.test.ts:444–559,590–719,798–847,899–951. Fallos de persistencia, conflicto, proceso interrumpido, reanudación e intención incierta.|
|L · sesión sostenida|[soak.json](evidence/soak.json) 180,26 s, 711 escrituras, 178 lecturas, GC forzada cada 30 s. Heap JS de 15,37 a 19,12 MB decimales, 19,20 a 150 s. Nodos CDP 2230 → 2240, listeners 344 → 343. Incluye carga diferida de chat y crecimiento de historial. Insuficiente para excluir fugas.|
|M · historial|Las cinco escalas no vacías devolvieron undone y redone true después de cambios de agentes simulados. La prueba de equipo verifica revert selectivo y edición humana. No se hizo comparación visual de cada estado.|
|N · reconectar|live.json, cerrar WS, mutar durante la brecha y esperar RECUPERADO. Se recibió el contenido en snapshot y no se repuso la lectura anterior.|

## Objetivos propuestos para la siguiente fase

- Interacción y envío. p95 <100 ms hasta primera señal real. Medir también bloqueo posterior. Tres ensayos por brazo no bastan para certificar p95.
- Presencia. Separar inicio autorizado a WS y WS a DOM. p95 extremo a extremo <100 ms con 1–5 agentes, medido sin sumar percentiles independientes. El evento inicial de captura actual llega tarde.
- Cámara a 60 Hz. Etapa inicial p95 ≤20 ms, <1 % de intervalos >33,4 ms y cero tareas >50 ms durante un gesto estable de 10 s. Para acreditar 60 FPS medir presentación y pérdida de cuadros sobre pantalla física. 120 Hz exige 8,33 ms por cuadro y equipo validado aparte.
- Apertura. Objetivo preliminar caliente <250 ms para 5k y <450 ms para 50k, con tarea máxima mediana reducida ≥40 % en 50k. Fijar objetivos fríos tras aislar la espera previa a HTTP.
- Mutación pequeña. p95 local de RPC <16,7 ms hasta 10k y <25 ms a 50k, más medida independiente de revisión pintada. Las colas de 176 ms requieren investigar extremos. Memoria debe estabilizarse tras ciclos equivalentes con histórico acotado, prueba futura de 60 min y snapshots al mismo estado.
- Generación. Definir primer resultado útil como revisión confirmada con contenido solicitado visible y editable, no un contenedor vacío. Medir 30 encargos pareados por categoría, misma calidad y presupuesto. Objetivo relativo provisional −25 % en tiempo de aplicación antes del modelo y −20 % a primer resultado sin degradar criterios. No hay referencia de proveedor para prometer segundos.
