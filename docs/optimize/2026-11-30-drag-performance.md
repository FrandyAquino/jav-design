# Arrastre y mediciones de geometría · 2026-11-30

Se reprodujeron dos fallos sobre la base `7ebaa8c`: presionar un hijo cambiaba el objetivo aunque el frame raíz estuviera seleccionado; una revisión ajena borraba los patches durante un arrastre y soltar sin otro movimiento perdía la posición. La corrección difiere la selección del hijo hasta el clic sin arrastre y conserva la preview durante el gesto válido. No cambia las garantías de confirmación después de soltar.

`scripts/qa-canvas-drag.ts` usa entrada CDP real, documento/perfil temporales y comprueba selección, movimiento completo, contorno asentado, clic al hijo, revisión concurrente, commit, undo independiente y Escape. Se ejecutó a zoom objetivo 0,5/1/2. Las capturas/estados quedan en `.factory/performance-drag/`; el reporte exige `completed:true` antes de declarar éxito. La versión inicial no medía el desfase durante el movimiento; la ampliación de abajo cubre ese hueco.

## Borde que se separa durante el movimiento

La aclaración de la persona permitió reproducir el síntoma temporal en `dbe2a87`: el DOM del frame ya tenía la posición nueva, pero el estado React medido por `Overlay` desde rAF se confirmaba después de paint. En 41 de 48 muestras previas a paint, el borde estaba en la posición anterior (4 px por paso; 90 px en el cambio brusco de dirección). Una captura asentada no detectaba el defecto.

`observeCanvas` ahora confirma el estado producido por la medición con `flushSync` dentro del rAF. Esto cubre sus consumidores de selección/etiquetas, presencia/zonas, rejillas, slots, trazados y recorte; sigue agrupando invalidaciones y no sondea estando inactivo. La sincronización queda acotada a geometría visual; los eventos de puntero no fuerzan todo el renderer.

Regresión: `npx tsx scripts/qa-canvas-drag.ts --motion --out <carpeta>`. Un marcador invisible con ResizeObserver permite leer frame y contorno después de rAF/layout y antes de pintar. Exige al menos diez cuadros con movimiento y error ≤1 px en todas las muestras, incluyendo cambios bruscos de dirección. El mismo check falla en la base y pasa en el candidato (49 muestras, error máximo 0 px). También pasa a zoom 0,5 y 2 con CPU ralentizada ×4. Muestras y comparación preservadas en [selection-tracking.json](drag-performance-evidence/selection-tracking.json); reportes completos y capturas en `.factory/selection-tracking/`.

Coste en fixture pages, orden serial B/C/C/B, producción y mismo servidor (ms CPU del cliente por cuadro): pan 3,69/3,08/2,80/3,66; zoom 3,06/2,73/2,60/2,96; reordenación 1,94/1,88/2,62/2,42. Las dos últimas corridas tuvieron un cuadro >33 ms durante reordenación, tanto candidato como base; esta variación no acredita una regresión específica. El presupuesto previo de JS por movimiento sigue incumplido en ambos. No se presenta este arreglo como una mejora global de FPS.

Electron 44.10.0 empaquetado arm64: 13/13 comprobaciones, incluyendo muestras previas a paint, con perfil/documentos aislados. El primer intento agotó `Page.navigate` con la app en un diálogo nativo antes del editor; el harness ahora espera que termine la carga inicial antes de navegar. La repetición pasó. Esto valida el fixture empaquetado, no el perfil habitual.

## Medición del cambio de culling

Chrome headless 158, macOS arm64, producción, fixture `pages` de 13 335 nodos (5715 montados), mismo servidor y viewport 1440×813. Orden serial B/C/C/B, 20 commits por escenario y sesión. Base: bundle preservado de `7ebaa8c`; candidato: equivalencia geométrica limitada a cambios de `color` en texto ordinario. Evidencia JSON en [drag-performance-evidence](drag-performance-evidence/).

| CPU del cliente por commit | B1 | C1 | C2 | B2 |
|---|---:|---:|---:|---:|
| Texto | 21,935 ms | 21,705 ms | 22,055 ms | 22,905 ms |
| Color de texto | 18,170 ms | 11,970 ms | 12,470 ms | 18,515 ms |

Promedio de color: 18,34 → 12,22 ms (33,4% menos CPU); lecturas de cajas DOM: 2368 → 11 por commit. Texto permanece dentro del ruido entre corridas y por encima del presupuesto de 16 ms de CPU total por commit. No hubo frames >33 ms en estos escenarios; CPU acumulada por commit no equivale a duración de un frame.

Comando de comparación: `npx tsx scripts/benchmark-interactions.ts --fixture pages --only commit-text,commit-color --dist <bundle> --out <reporte>`. Los perfiles dev se usaron solo para atribución (`measureRoot`/`getBoundingClientRect`), nunca para comparar tiempos con producción. Este resultado no demuestra que toda la app mejore un 33%, ni certifica el perfil habitual de Electron.

## Siguientes candidatos para medir

1. Estadísticas del inspector y `pageStyles.ts` después de editar texto: separar coste del panel y del renderer en el mismo fixture.
2. Observadores de geometría de overlays: medir contorno y nodo en cada frame durante arrastre de un documento grande antes de compartir lecturas.
3. Huellas de evidencia del servidor: medir RPC real con/sin entregas activas; el microbenchmark de lotes omite ese observador.

Estos son candidatos de investigación; no se les atribuyen mejoras implementadas.
