# Deshacer/rehacer y confirmar texto a 50k (F11 de `docs/perf/ULTRAREVIEW.md`)

Rama `claude/funny-wu-410c58`, desde `master` 57b3b87. Objetivo: bajar la latencia de deshacer/rehacer (213 ms a 50k
en F11) y de confirmar texto asentado a 50k (129 ms en `QUICKWINS.md`; ≤ 50 ms ya se cumplía hasta 10k), sin cambiar
contratos: deltas con revisiones, `doc:resync`, un commit por lote, historial y deshacer por encargo.

**Resultado corto.** A 50k (medianas de 3 corridas intercaladas, app empaquetada): deshacer **53 → 33 ms**, rehacer
**45 → 31 ms**, mover con flecha **77 → 38 ms**, confirmar texto asentado **217 → 112 ms** (repetido: 158 → 100). El
servidor ya no es el cuello: deshacer cuesta 4–7 ms de ida y vuelta y el commit de texto bajó de 19 a 11 ms. En el renderer a 10k
todo queda dentro del ruido. **Ninguna medida pide cambiar el formato del historial ni del protocolo.** Confirmar
texto asentado ≤ 50 ms a 50k **no se alcanza**: lo que queda es renderer (≈ 30 ms por snapshot) y una medida diferida
del culling que marca el «asentado» sin bloquear la tecla (§ Pendiente).

## Método

- **Servidor.** `scripts/perf/server-history.ts` (nuevo): servidor aislado (documentos, `JAV_PRIVATE_DIR`,
  exportaciones y skills en temporales, `JAV_SPAWN=0`), el de `src/` con tsx o el `server.mjs` empaquetado de una app
  (`--app`, mismo binario con `ELECTRON_RUN_AS_NODE`). Un editor simulado por WebSocket (Origin exacto, `doc:subscribe`
  protocol 1) repite por ronda: mover una tarjeta, deshacer, rehacer y cambiar un texto. Mide ms desde enviar hasta
  recibir el `doc:delta`, bytes y `JSON.parse` del cliente. `--profile` abre el inspector del hijo solo durante las
  rondas y da tiempo inclusivo/propio por paso (incluido el guardado diferido, «save»).
- **Renderer.** `scripts/perf/ultrareview.ts` con los escenarios `nudge`, `undo`, `redo`, `text-commit` y el nuevo
  `--text-commits N` → `text-commit-repeat` (N confirmaciones seguidas; por defecto 0, la línea base no cambia).
  `scripts/perf/diagnose.ts` añade perfiles de deshacer/rehacer tras una flecha.
- **A/B.** App «antes» compilada desde `master` 57b3b87 y app «después» de esta rama, **intercaladas** (antes 1,
  después 1, antes 2, …), 3 rondas a 10k y 50k, mismas opciones. Medianas de las p50 por corrida.
- **Carga.** La consigna pedía carga media < 4 antes de medir. No se consiguió en toda la sesión: otras sesiones de
  agentes mantuvieron la carga en 25–41 durante el A/B del renderer y en 7–13 durante el del servidor. Por eso el A/B
  es intercalado y se lee solo dentro de cada tabla; las diferencias pequeñas del renderer no son concluyentes.
- La app «después» es la del commit final (incluye el arreglo de la revisión de Codex). Un primer A/B del renderer
  con una compilación anterior a ese arreglo se descartó y no se usa.
- Evidencia: `docs/perf/evidence/history/` (JSON del servidor por corrida, `summary.md`/`report.json` del renderer,
  `log.txt` con `uptime` al empezar y terminar cada corrida, perfiles por paso antes/después).

## Dónde se va el tiempo (antes, 50k)

Perfil del servidor (`server-history --profile`, `src/` con tsx, ms por paso):

| paso | CPU del servidor | lo principal |
|---|---|---|
| mover | 53 | `createDocumentDelta` 19,6 (de ellos `treeOf`, índice completo del documento nuevo, 12,6) · `applyOps` 14,6 (validaciones del documento entero: `checkComponentProps`, `componentCycles`, `checkSlots`, `checkVariantSets` ≈ 9; `cowDocument` 3,2) · `deliverySnapshot` 6,8 (hash de todas las raíces) |
| deshacer | 10 | `createDocumentDelta` 6,8 · `travel` 1,7 · huellas de entrega 1,5 |
| rehacer | 4 | `travel` 1,6 · huellas 1,3 (el delta sale de la memo) |
| texto | 37 | `createDocumentDelta` 13,8 (`treeOf` 7,8) · `applyOps` 12,9 · huellas |
| guardar (diferido) | 38 de hilo principal | `JSON.stringify` compacto 35,7 (F10; fuera del camino de la tecla) |

- **WS**: el delta pesa 326–346 bytes; `JSON.parse` en el cliente < 0,1 ms. El transporte no cuenta.
- **Ida y vuelta medida** (servidor + loopback, app empaquetada): deshacer 5,8 ms, rehacer ~2 ms, mover ~28 ms,
  texto ~23 ms a 50k. Es decir: de los 213 ms de F11 el servidor nunca fue más de ~6 ms; el resto era el renderer,
  y Q1 (culling, `QUICKWINS.md`) ya lo había bajado a ~40–55 ms según la carga.
- **Renderer** (`diagnose`, perfil de rehacer a 50k, tiempo propio): `(program)` 111 ms de 1,6 s muestreados (pintar y
  estilo nativos), store/selectores ~33 ms, `documentLookup` 31 ms (recorrido O(n) por snapshot), reconciliación de
  React ~60 ms repartidos, GC 31 ms. En confirmar texto, la última mutación del DOM que marca «asentado» es
  `data-jav-containment` desde la medida del culling en un callback inactivo (~220 ms tras la tecla en el perfil), no
  trabajo bloqueante de la tecla.

## Cambios

Todos parten de un recorrido O(n) por snapshot medido arriba. Comportamiento y contratos iguales.

1. **Índice compartido por snapshot** (`src/core/model/treeIndex.ts`, nuevo). `id → nodo` e `id → dueño` de un
   snapshot inmutable, cacheado por identidad. El siguiente snapshot (commit, deshacer, delta aplicado) se **deriva**
   como una capa con solo lo que cambió sobre el anterior; cada 24 capas o 8192 entradas acumuladas se aplana
   (coste amortizado O(n/24)). Un id repetido lanza, como el índice que sustituye. Nunca sobre el documento mutable de
   `applyOps`.
2. **`createDocumentDelta` sin índice completo del documento nuevo** (`src/core/operations/documentDelta.ts`). El
   recorrido poda por identidad: un subárbol que es el mismo objeto que antes no se visita (solo se anota si cambió
   de dueño); los borrados se buscan solo entre los hijos viejos de los nodos que cambiaron y de las páginas
   quitadas. Al terminar deriva el índice del documento nuevo. Páginas con id repetido o un id duplicado caen a
   `createDocumentDeltaFull` (el algoritmo anterior, exportado como referencia). `applyDocumentDelta` usa el mismo
   índice y deriva el del resultado, así el editor tampoco recorre el documento por delta.
3. **Lecturas del editor perezosas sobre el índice**: `documentLookup.ts` (ubicación y bloqueo heredado por id con
   memo, posiciones por lista de hijos en `WeakMap`), `instanceExpansion.ts` (componentes por id), `cullModel.ts`
   (`nodesById`). Con ids repetidos (fixtures sin validar) vuelven al recorrido de siempre con su regla de «gana el
   primero/último».
4. **`fontFaces.needsGoogleCatalog`** cachea por raíz (las raíces no tocadas no se vuelven a recorrer).
5. **`deliverySnapshot`** (`src/server/agents/deliveryVerification.ts`) cachea por raíz los componentes y la huella;
   una raíz no tocada no se vuelve a serializar ni a hashear.

Lo que **no** se tocó, a propósito: las validaciones de documento entero de `applyOps` (≈ 9–13 ms a 50k; hacerlas
incrementales cambia dónde se detectan errores y pide su propia prueba de paridad), el guardado (F10) y la
re-renderización de paneles del editor.

## A/B

### Servidor (ida y vuelta, app empaquetada, ms p50; mediana de 3 corridas intercaladas)

Carga durante el A/B: 6,4–13,1.

| tamaño | paso | antes (3 corridas) | después (3 corridas) | mediana antes → después |
|---|---|---|---|---|
| 10000 | mover | 5,7 · 6,2 · 6,8 | 3,3 · 3,5 · 3,5 | 6,2 → 3,5 |
| 10000 | deshacer | 1,8 · 2 · 1,9 | 1,6 · 1,6 · 1,5 | 1,9 → 1,6 |
| 10000 | rehacer | 1 · 1,1 · 1 | 1,4 · 1,2 · 1,1 | 1 → 1,2 |
| 10000 | texto | 10,7 · 11,7 · 9,8 | 8,6 · 7,5 · 6,7 | 10,7 → 7,5 |
| 50000 | mover | 20,6 · 27,7 · 33 | 17,3 · 17,2 · 11,7 | 27,7 → 17,2 |
| 50000 | deshacer | 3,3 · 6,6 · 8,6 | 4,5 · 4,4 · 3,1 | 6,6 → 4,4 |
| 50000 | rehacer | 1,3 · 1,5 · 3 | 1,5 · 1,9 · 1,2 | 1,5 → 1,5 |
| 50000 | texto | 18,9 · 19,1 · 34,6 | 11,9 · 11,3 · 10,6 | 19,1 → 11,3 |

Rehacer ya salía de la memo del delta; la diferencia está dentro del ruido.

Perfil del servidor después (`server-history --profile`, `src/`, 50k, carga ~9, ms de CPU por paso):

| paso | antes | después | qué queda |
|---|---|---|---|
| mover | 53 | 23 | `applyOps` 13,4 (validaciones de documento entero ≈ 9, `cowDocument` 3,3) · delta 4,7 |
| deshacer | 10 | 6 | delta 3,1 (consultas al índice ~1,7) · `travel` 1,3 · huellas 1,1 |
| rehacer | 4 | 1,7 | `travel` 0,9 · huellas 0,8 |
| texto | 37 | 18 | `applyOps` 11,8 · delta 2,8 |
| guardar (diferido) | 38 | 30 | `JSON.stringify` 25 (F10, sin tocar) |

### Renderer (app empaquetada, `ultrareview`, ms p50; mediana de 3 corridas intercaladas)

Escenarios `nudge`, `undo`, `redo`, `text-commit` y `text-commit-repeat` (6 confirmaciones seguidas). **Asentado** =
última mutación del DOM; **primer frame** = del evento al final del siguiente frame. Carga: 39,5 → 41,4 (ronda 1),
34,8 → 32,2 (ronda 2), 24,6 → 11,2 (ronda 3; la carga bajó durante la última corrida «después», por eso se comparan
también las rondas 1 y 2, con carga parecida, y dan la misma dirección).

| tamaño | escenario | asentado antes (3) | asentado después (3) | mediana asentado | mediana primer frame |
|---|---|---|---|---|---|
| 10000 | mover | 28,2 · 33,3 · 88,5 | 30,3 · 30 · 24,5 | 33,3 → 30 | 32,9 → 27,8 |
| 10000 | deshacer | 29,2 · 27,1 · 25,1 | 28,3 · 23,2 · 24,2 | 27,1 → 24,2 | 24,9 → 20,9 |
| 10000 | rehacer | 30,5 · 23,7 · 24,5 | 32,8 · 23,8 · 23,8 | 24,5 → 23,8 | 21,3 → 21,9 |
| 10000 | confirmar texto | 50,6 · 65,9 · 109,8 | 109,7 · 45,4 · 37 | 65,9 → 45,4 | 9,9 → 10,2 |
| 10000 | confirmar texto ×6 | 42,6 · 39,5 · 41,3 | 45,5 · 43,1 · 32,4 | 41,3 → 43,1 | 12,5 → 10,4 |
| 50000 | mover | 103,6 · 77 · 66,4 | 114,6 · 36,4 · 38,4 | 77 → 38,4 | 76,9 → 37,5 |
| 50000 | deshacer | 57,6 · 53,1 · 42,6 | 42,1 · 27,5 · 32,6 | 53,1 → 32,6 | 52,9 → 32,5 |
| 50000 | rehacer | 77 · 45,1 · 45,3 | 41,4 · 31 · 30,6 | 45,3 → 31 | 44,3 → 30,7 |
| 50000 | confirmar texto | 333,3 · 180,8 · 216,8 | 215,2 · 104,3 · 112 | 216,8 → 112 | 11,3 → 13,8 |
| 50000 | confirmar texto ×6 | 182,6 · 142,1 · 157,9 | 117 · 99,5 · 97,8 | 157,9 → 99,5 | 11,1 → 11,3 |

Lectura: a 50k deshacer/rehacer y mover bajan ~30–50 % (el primer frame igual que el asentado: es el trabajo
síncrono del snapshot nuevo). Confirmar texto baja a la mitad en asentado; el primer frame ya era ~11 ms antes y
después (la tecla no espera). A 10k las diferencias están dentro del ruido. Con carga de 25–41 las cifras absolutas
son más altas que las de `QUICKWINS.md` (129 ms de confirmar texto a 50k con carga 3–9); compárense solo dentro de esta
tabla.

## Revisión cruzada (Codex, solo lectura)

Revisión de `codex:codex-rescue` centrada en historial y coherencia de deltas (índice derivado frente a recorrido
completo, deshacer/rehacer, cambio de dueño de subárboles idénticos, borrados, ids duplicados, memo del delta).

- **Hallazgo mayor, corregido:** la búsqueda perezosa de `documentLookup` calculaba la posición con `indexOf` sobre
  los hermanos en cada consulta: O(N²) al ubicar muchos hermanos (el Inspector filtra la selección retenida tras cada
  snapshot, también tras deshacer). Codex midió 410 ms al ubicar 50 000 raíces, frente a 14 ms del mapa completo
  anterior. Ahora la posición sale de una tabla por lista de hijos (`WeakMap` por identidad del array; gana la primera
  aparición, como `indexOf`). Microbanco tras el arreglo (50 000 raíces, todas ubicadas, índice ya hecho): 43–48 ms
  con carga 65; el caso real (selecciones pequeñas) es O(selección). Prueba: `tests/editor/lib/documentLookup.test.ts`
  («muchos hermanos…», 3000 raíces, cero `indexOf`).
- Sin hallazgos materiales en: coherencia de delta e historial, deshacer por encargo, lotes `replace`,
  revisiones/`doc:resync`; dueños del índice derivado, subárboles movidos, cambios de páginas, ids recreados y
  aplanado; bloqueo heredado, ids duplicados, propiedades de conjuntos de variantes; huellas de entrega y caché del
  catálogo de fuentes. No encontró mutación en sitio de snapshots confirmados. La retención de capas la acota el
  aplanado (revisado leyendo código, sin perfil de heap).
- Codex ejecutó 92 pruebas dirigidas, `tsc` y 11 transiciones de paridad extra (snapshots parseados, umbral de 8192,
  quitar/reordenar páginas, ids reutilizados, snapshots indexados antiguos): todas pasan. La recarga del historial
  desde disco se simuló parseando, no por el sistema de archivos.

## Pruebas de regresión

- `tests/core/model/treeIndex.test.ts`: índice completo, caché e id repetido; derivación con borrados que tapan;
  100 capas seguidas (aplanado) frente a un índice nuevo.
- `tests/core/operations/documentDeltaParity.test.ts`: cadena larga de lotes + deshacer/rehacer comparada con
  `createDocumentDeltaFull` (borrados como conjunto) y aplicada en el cliente; índice derivado del cliente tras muchos
  deltas; subárbol idéntico movido de padre (dueño correcto en servidor y cliente; se comprobó que falla con la poda
  mal hecha).
- `tests/server/agents/deliveryVerification.test.ts`: huellas con caché iguales a las de un `structuredClone` en
  cada paso y en el historial.
- `tests/editor/lib/fontFaces.test.ts`: la caché depende de las fuentes propias.
- `tests/editor/lib/documentLookup.test.ts`: posiciones sin recorrer hermanos.

## Pendiente (no se hizo; con medida)

| qué | coste a 50k | por qué no aquí |
|---|---|---|
| Validaciones de documento entero en `applyOps` (`checkComponentProps`, `componentCycles`, `checkSlots`, `checkVariantSets`) | ≈ 9–13 ms por lote | Incrementalizarlas cambia el orden/alcance de errores; pide diseño y paridad propios. |
| Renderer por snapshot (pintar nativo, reconciliación de paneles, GC) | ≈ 30 ms | Ya no hay recorrido O(n) del documento dominante; el resto es React y pintura (S1/LOD, paneles diferidos). React 19 vuelve a escribir el atributo `name` de los `<input>` en cada render de paneles: mutaciones inútiles a revisar. |
| «Asentado» de confirmar texto | ≈ 100–112 ms | La última mutación es la medida diferida del culling (`data-jav-containment`) en un callback inactivo; no bloquea la tecla. Bajar ese número es adelantar o evitar esa medida, no el commit. |
| Guardado (F10) | 36 ms de hilo principal, diferido | Ya estaba documentado; fuera del camino de la tecla. |
| `store.list()` en cada envío del hub | < 1 ms | No apareció en los perfiles. |

Ninguno exige cambiar el formato del historial ni el protocolo.
