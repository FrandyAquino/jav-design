# Carril de importación de 10 000 nodos: revisión de rendimiento (spec 066 · F3-T4)

Revisión **previa** a encender `lane: "import"` (D7). Mientras esta revisión no tenga el veredicto **aprobado** firmado por la persona, `IMPORT_LANE_ENABLED` sigue en `false` (`src/server/api/batchGuard.ts`) y se aplica el plan «si F3-T4 no aprueba» de la spec: topes de 1500 nodos de árbol / 2000 creados por lote, sin página nueva y con el criterio de 10 000 nodos pendiente en `TASKS.md`.

## Entorno

| | |
|---|---|
| Máquina | Apple M5, 10 núcleos, 24 GB |
| Node | v24.22.2 (`darwin-arm64`), `--expose-gc` |
| Commit base | `9d03106` (rama `feat/066-captura-web-v2`, con F3-T3 sin confirmar en el árbol de trabajo) |
| Fecha | 2026-12-04 |
| Banco | `node --expose-gc --import tsx scripts/bench/web-import-lane.ts --lotes 20` y `--lotes 100` |
| Datos | `.factory/perf/web-import-lane-2026-12-04-20.json` y `.factory/perf/web-import-lane-2026-12-04-100.json` (fuera de git) |

Sin Chrome ni red. Un solo proceso y un `DocStore` real sobre una carpeta temporal, con el serializador y su umbral de siempre (`DEFAULT_WORKER_FROM_BYTES` = 512 KiB) y el historial en `.jav-history/`.

## Método

- **Contenido**: el árbol de `tabla` grabado (`tests/fixtures/web-capture/snapshots/tabla.json`, 80 filas, Chrome 158) pasa por el decodificador v2 y `webImportOp`, como en una importación real. `webTreeToNode` todavía corta a 1900 nodos (el tope del carril en el núcleo llega con F3-T5), así que las filas ya convertidas se repiten (clon profundo, misma forma) hasta **10 000 nodos exactos** en un único `insert`.
- **Lote**: los pasos que hace `rpc.batch` en el hilo principal, con `maxCreated: MAX_CREATED_IMPORT_LANE`: `applyOps`, `describeBatch` (resumen y actividad), `isDeepStrictEqual` y `commitIf`. No se llama a `rpc.batch` porque, con el carril apagado, rechaza el lote a los 2000 nodos. No incluye adjuntos de imágenes ni fuentes (`tabla` no lleva).
- **Delta**: lo que `EditorHub` prepara por commit para los editores suscritos (`createDocumentDelta` + `JSON.stringify` del `doc:delta`). No incluye el envío por el socket ni el trabajo del editor al aplicarlo.
- **Persistencia**: `DocStore.flush()` tras cada lote (texto, huella, instantánea e historial) y el bloqueo máximo del hilo principal mientras dura (`monitorEventLoopDelay`, resolución 1 ms). También se anota si el `docSerializer` estaba en su hilo.
- **Serie**: el lote 1 inserta la captura; desde el 2, cada lote borra la captura anterior e inserta otra (`delete` + `insert` en el mismo lote). Así el `.jav` no supera el tope de 50 MB y cada paso del historial guarda una captura distinta, que es el peor caso para su memoria. Memoria (`heapUsed`, `arrayBuffers`, `rss`) tras dos `gc()`.
- **Escenarios**: documento en blanco y documento con 10 101 nodos (`makeDoc(1003)` del banco del servidor más 6 rectángulos).

## Resultados (20 lotes)

ms, p50 / p95 / máx. sobre 20 lotes.

| Medida | En blanco | Con 10 101 nodos |
|---|---:|---:|
| `applyOps` | 60,4 / 100,4 / 102,6 | 52,9 / 67,2 / 70,9 |
| Lote síncrono (`applyOps` + informe + comparación + `commitIf`) | 61,8 / 102,5 / 104,4 | 57,2 / 72,2 / 76,6 |
| Delta (`createDocumentDelta` + `JSON.stringify`) | 9,1 / 9,9 / 10,3 | 13,6 / 15,5 / 17,6 |
| **Lote + delta** | **71,0** / 112,3 / 114,3 | **70,9** / 85,3 / 89,2 |
| Tamaño del mensaje `doc:delta` | 2,26 MB | 2,27 MB |
| Guardado (`flush`) | 68,0 / 82,2 / 88,4 | 85,1 / 90,1 / 122,3 |
| Bloqueo del hilo durante el guardado | 1,8 / 10,5 / 27,4 | 1,8 / 3,6 / 18,0 |
| Primer guardado tras el lote 1 | 73,1 ms, bloqueo 9,6 ms, **en el hilo principal** | 122,3 ms, bloqueo 2,8 ms, en el hilo del serializador |
| Deshacer (⌘Z) del último lote + su delta | 0,2 + 11,2 ms (2,35 MB) | 0,1 + 13,5 ms (2,36 MB) |
| Bloqueo máximo del hilo en toda la serie | 155,2 ms | 140,4 ms |

Memoria e historial (tras dos `gc()`):

| Tras | En blanco: heap / rss | Historial en disco | Con 10 101: heap / rss | Historial en disco |
|---|---:|---:|---:|---:|
| base | 37,0 / 178 MB | — | 44,5 / 626 MB | — |
| 1 lote | 53,7 / 254 MB | 0,1 MB (1 paso) | 63,9 / 686 MB | 0,2 MB (1 paso) |
| 5 lotes | 93,0 / 415 MB | 0,6 MB (5 pasos) | 112,2 / 652 MB | 0,9 MB (5 pasos) |
| 20 lotes | 239,0 / 615 MB | 2,3 MB (20 pasos) | 292,6 / 870 MB | 3,3 MB (20 pasos) |

`arrayBuffers` se queda en 2,2 MB en todos los puntos: las instantáneas comprimidas del serializador no se retienen. `.jav`: 4,9 MB (en blanco + captura) y 7,6 MB (10 101 + captura).

## Techo del historial (100 lotes = `HISTORY_STEP_LIMIT`)

| Tras | En blanco: heap / rss | Con 10 101: heap / rss | Historial en disco |
|---|---:|---:|---:|
| 50 lotes | 530,6 / 943 MB | 651,7 / 1486 MB | 5,7 / 8,1 MB |
| 100 lotes | **1016,2** / 1616 MB | **1252,8** / 1600 MB | 11,4 / 16,2 MB |

Con el montón cerca de 1 GB, las pausas de GC se notan: en el escenario con 10 101 nodos, lote + delta p95 186,8 ms (máx. 607,8), guardado máx. 717,5 ms y bloqueo máximo del hilo **1023,9 ms**. En blanco, lote + delta p95 103,8 ms y bloqueo máximo 323,2 ms.

## Criterios de la spec

| Criterio | Medida | Cumple |
|---|---|---|
| Lote + delta ≤ 400 ms p50 | 71,0 ms (en blanco) y 70,9 ms (10 101); con el historial lleno, 70,1 y 85,1 ms | Sí |
| Persistencia fuera del hilo (`docSerializer`) | Sí desde el segundo guardado y en documentos que ya pesaban ≥ 512 KiB. **Excepción**: el primer guardado de un documento que pesaba menos (p. ej. en blanco) se serializa en el hilo principal, porque el umbral mira el tamaño del guardado anterior. Bloqueo medido: 9,6 ms con 4,9 MB | Sí, con la excepción documentada |
| Memoria del historial acotada y documentada | En disco sí: 64 MB comprimidos como máximo (`HISTORY_MAX_BYTES`); medido 11–16 MB con 100 capturas. **En memoria solo la acota el número de pasos** (`HISTORY_STEP_LIMIT` = 100): unos 10–12 MB de montón por paso de 10 000 nodos, **≈ 1,0–1,25 GB** con el historial lleno y pausas de GC de hasta ≈ 1 s | Acotada solo por pasos; documentada aquí |

## Hallazgos

1. **Memoria del historial en el servidor.** Cada paso de deshacer guarda en memoria el documento anterior entero (`HistoryEntry.doc`), y las capturas no comparten estructura entre sí. Con capturas de 10 000 nodos, 100 pasos ocupan ≈ 1 GB de montón aunque en disco solo sean 11–16 MB. El tope de bytes (`HISTORY_MAX_BYTES`) solo cuenta las instantáneas en disco. Lo que falta para acotarlo: un tope de bytes **en memoria** (por ejemplo, soltar `doc` de los pasos antiguos que ya tienen instantánea en disco y recargarlos con `entryDoc`/`prefetch`, como tras un reinicio). Es un cambio de `server/storage/documents.ts`, fuera de F3-T4.
2. **Primer guardado en el hilo principal.** `DocumentSerializer` decide por el tamaño del guardado **anterior**. Un documento pequeño que recibe una captura de 10 000 nodos serializa ese primer guardado en el hilo principal (4,9 MB, ≈ 9–10 ms de bloqueo medido). Los siguientes ya van al hilo. Para quitarlo bastaría con usar como pista el mayor entre el guardado anterior y una estimación del documento nuevo.
3. **Bloqueo síncrono del lote.** `applyOps` con 10 000 nodos bloquea el hilo del servidor ≈ 55–60 ms (p50) y hasta ≈ 100 ms (p95) en el escenario en blanco. Mientras tanto, el WS no atiende a nadie. Cumple el criterio, pero cuenta para el criterio del arnés de la fase 3 (tareas largas en el **editor**, no medidas aquí).
4. **Tamaño del delta.** Cada lote o deshacer manda ≈ 2,3 MB por editor suscrito (máx. de mensaje WS: 25 MiB). Este banco no mide el coste de aplicarlo en el editor: lo cubre el criterio de `longtask` > 50 ms de la fase 3 (F3-T8).
5. **Sin regresiones en lo de siempre.** El banco no toca `rpc.batch`, `IMPORT_LANE_ENABLED` ni los topes de 1500/2000.

## Recomendación del revisor de rendimiento (no es el veredicto)

Lote + delta y persistencia cumplen con margen. La memoria del historial está acotada por pasos y documentada, pero ese techo (≈ 1–1,25 GB de montón y pausas de GC de hasta ≈ 1 s con 100 capturas de 10 000 nodos) es alto para un servidor local que comparte proceso con el resto del editor. Se recomienda **no aprobar todavía**, o aprobar con la condición explícita de acotar en bytes la memoria del historial (hallazgo 1) antes de encender el carril. La decisión es de la persona.

## Veredicto (lo firma la persona)

- [ ] **Aprobado**: se puede encender `IMPORT_LANE_ENABLED` (F3-T6).
- [ ] **Aprobado con condición**: _______________________________________________
- [ ] **No aprobado**: el carril sigue apagado; F3-T6 y F3-T8 siguen el plan «si F3-T4 no aprueba».

Firma: ____________________ · Fecha: __________

Mientras ninguna casilla esté marcada y firmada, el carril sigue **apagado**.
