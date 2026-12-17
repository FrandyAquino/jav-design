# Sprint 7 · exportación de página grande (50k nodos)

> Este informe recoge la implementación original. Desde el 16 de diciembre de 2026 los tramos se pintan directamente en el mismo lienzo. La [guía de rendimiento](sprints/performance.md#exportación-canónica-por-tramos) explica la geometría corregida y cómo se mide la fidelidad WebP respecto del PNG original.

Unidad de rendimiento/exportación. Archivos propios: `src/editor/services/screenshot.ts` (solo `captureRegion` y su
pintura por tramos), `src/editor/services/captureLayers.ts` (nuevo, puro), `tests/editor/services/captureLayers.test.ts`
(nuevo), `scripts/benchmark/qaFixtures.ts` (`richExportDocument`, instancia en el caso de scroll),
`scripts/qa-large-export.ts` (nuevo) y `scripts/qa-virtualization.ts` (regresión RC3). Sin commits, sin tocar
`TASKS.md`, documentos reales ni el resto del código del integrador. Este documento no declara cerrado el Sprint 7.

## Diagnóstico

La exportación PNG de la página entera de `benchmarkDocument(50000)` (hash
`08894ad3af2c89652fd1ad48f30b1c14fdb7f918d1e187948a256470379fd80b`) fallaba con `Error: [object Event]` a los 28–31 s
aunque el bridge espera 120 s (`.factory/bench/large-export-fixed.json` anterior: `ok:false`, 31 303 ms). No era un
tiempo de espera:

- html-to-image (1.11.13) clona cada elemento copiando **todas** las propiedades computadas (564 en Chrome 156) en
  estilo en línea, serializa el árbol con `XMLSerializer`, lo pasa por `encodeURIComponent` y lo decodifica como
  `<img>` SVG. El `Event` es el `onerror` de esa imagen.
- Medido en el editor con 50k (`/tmp/jav-s7-lx/diag2.mts`, culling apagado): 56 818 elementos en el mundo, ~14 008
  caracteres codificados por elemento (muestra de 1 de cada 100) → **~796 MB** de data URL.
- Umbral medido en el mismo Chrome con SVG sintéticos de `foreignObject`: 64/128/256/400/500 MB decodifican (1,3–10,6 s);
  ~700 MB ya no se puede ni construir (`RangeError: Invalid string length`, tope de cadena de V8). La página de 50k
  está por encima de lo que JS puede representar como una sola cadena; con el estilo completo no hay forma de que una
  pasada funcione.
- El intento anterior del integrador (caja con `transform: scale(s)` dentro de un viewport del tamaño de salida) atacaba
  el tamaño en píxeles del SVG, no su peso en bytes: seguía fallando. Además cambiaba los píxeles de las capturas
  normales frente al editor anterior (escena rica a 2×: 315 214 píxeles distintos, Δ máx. 219). **Se deshizo** y la
  pasada única vuelve a ser la de siempre (`pixelRatio: s` sobre la región en px de canvas); se conservan las demás
  correcciones del integrador (AbortSignal en `screenshot`/`withStage`, materializar/soltar, etc.).

## Corrección: tramos sobre lo ya pintado

`captureLayers.ts` (puro) reparte las raíces clonadas que entran en la región, **en orden de pintura**, en tramos
consecutivos de ≤ 8 000 elementos (`LAYER_ELEMENT_BUDGET`, ≈ 110 MB). Hasta 16 000 elementos (`SINGLE_PASS_MAX`) se
hace una sola pasada, exactamente como antes: una página de 10k nodos (~14 300 elementos) no cambia ni un píxel.

`captureRegion` pinta cada tramo con html-to-image con **la imagen PNG (sin pérdida) del lienzo acumulado debajo**,
dentro de la misma caja de región: lo nuevo se rasteriza sobre los mismos píxeles opacos que en una pasada, no sobre
transparente (la primera versión, componiendo tramos transparentes, daba Δ hasta 30 en bordes antialiasados).

- Nada se recorta por cajas: cada tramo lleva raíces **enteras** sobre la región entera, así que sombras, contenido
  que sobresale, giros/volteos, grupos con hijos lejanos e instancias pintan donde pintarían; el orden z se respeta
  porque los tramos son consecutivos y cada uno va encima del anterior. Fuentes: html-to-image incrusta las usadas en
  cada tramo (lo ya pintado va como imagen).
- Lo que lee lo de debajo no se separa de ello: una raíz con `mix-blend-mode`, `backdrop-filter` o `z-index` negativo
  sin `isolation: isolate` que lo encierre obliga a que todo lo anterior vaya en su mismo tramo (el primero); una con
  `z-index` positivo sin aislar, a que todo lo posterior vaya con ella (`splitWindow`). Las capas de pintura de Jav
  (`zIndex: -1` dentro de un nodo con `isolation: isolate`) no cuentan.
- Geometría de los tramos ajustada a píxeles enteros de salida (`trunc(región × escala)`, el tamaño que ya tenía el
  lienzo de una pasada; se pierde < 1 px de salida a la derecha/abajo en vez de comprimir la región en él): la imagen
  de lo anterior cae 1:1 sobre el lienzo y no se vuelve a muestrear en cada tramo.
- Un tramo que el navegador aun así no decodifica (p. ej. imágenes muy pesadas) se parte en dos dentro de las fronteras
  permitidas (`bisectLayer`); también la pasada única, si falla con el `Event`. Si no se puede partir: error con motivo
  («el navegador no pudo rasterizar la captura (…, N elementos que no se pueden separar en tramos); captura un área o un
  nodo más pequeño»), nunca `[object Event]` ni una imagen incompleta.
- La cancelación del bridge (`AbortSignal`) se comprueba antes de cada tramo.
- `width`/`height` devueltos son los del lienzo real (`canvas.width`/`height`). Antes se devolvía `Math.round`, que podía
  decir 1 px más que la imagen (p. ej. 2053 frente a 2052; 4000 frente a 3999 en la página de 50k).
- El tope de 4000 px por lado se mantiene: la página de 50k sale a ≈ 0,23× aunque se pidan 0,25×. El aviso ya existía:
  el MCP añade «(escala reducida a … para no pasar de 4000 px)» y el editor muestra su toast de «menos escala».
- `localStorage["jav.captureLayerBudget"]` solo **baja** el tope (QA compara muchos tramos con una pasada); no puede
  subirlo.

No se tocaron los timeouts (`rpc.ts` sigue con 120 s para páginas > 10k nodos), ni html-to-image, ni el servidor.

## Evidencia

Build: `npx vite build --outDir /Users/frandyaquino/jav-design/.factory/bench/fixes-dist --emptyOutDir`
(`index.html` sha256 `f7c4c0fed040…`). Todo con servidor, documentos, `JAV_PRIVATE_DIR` y perfil de Chrome temporales
(`scripts/benchmark/harness.ts`), Google Chrome 156 headless, macOS ARM. Sin APIs ni agentes reales.

### Reproducción original

`node --import tsx /tmp/jav-s7-large-export.mts` → `.factory/bench/large-export-fixed.json`:
`ok:true`, 41 723 ms, imagen 3999×4000, 11 169 556 bytes, 5001 raíces antes y después, sin errores de JS.

### `scripts/qa-large-export.ts` → `.factory/bench/large-export-qa.json` (40/40)

```
npx tsx scripts/qa-large-export.ts --dist /Users/frandyaquino/jav-design/.factory/bench/fixes-dist \
  --baseline /Users/frandyaquino/jav-design/.factory/bench/baseline-dist --out .factory/bench/large-export-qa.json
```

**50k real, culling encendido, página entera a 0,25× pedida (0,2297× real, 4000×4000):**

| Formato | Tiempo | Bytes | Comprobación de píxeles decodificados |
| --- | --- | --- | --- |
| PNG | 42,4 s | 9 842 557 | ✔ |
| JPEG | 42,7 s | 5 382 315 | ✔ |
| WebP | 44,3 s | 3 416 386 | ✔ |
| PDF | 40,8 s | 5 383 030 (JPEG extraído del PDF y decodificado) | ✔ |

En cada formato se decodifica la imagen y, en la caja esperada de cada raíz (posición del modelo × escala, 70 % central,
120 px superiores), se cuenta la fracción de píxeles con su color: primera raíz plana `frame-0` 0,91, la plana más
cercana al centro `frame-2507` 0,83–0,87, la última plana `frame-4992` 0,84–0,85 (fondo del lienzo 0 en las tres) y la
última raíz `frame-4999` (auto layout: color de su columna) 0,65–0,67. Tras exportar quedan las mismas raíces montadas
(906 → 906) y no hay errores de JS.

**Escena rica** (`richExportDocument`: 400 nodos del benchmark + sombras múltiples que caen sobre otras raíces,
frame girado 33° y volteado con borde exterior e hijo que sobresale, imagen `data:` con radio, vector con curvas,
instancia girada, `blendMode: multiply` y `backdropBlur` a mitad del orden z, una elipse con sombra grande encima de todo
y un grupo con un hijo lejano; una lámina sin girar hace que la región sea entera, 2800×1900):

| Captura | Una pasada = editor anterior (`baseline-dist`) | Tramos (tope 40) frente a una pasada |
| --- | --- | --- |
| Página PNG 1× | 0 píxeles distintos | 3 560 (0,067 %), Δ máx. 29 |
| Página PNG 1,25× | 0 | 5 682 (0,068 %), Δ máx. 15 |
| Página PNG 0,5× | 0 | 895 (0,067 %), Δ máx. 15 |
| Página JPEG 1× | 0 | 9 532 (0,18 %), Δ máx. 19 |
| Página WebP 1× | 0 | 67 046 (1,26 %), Δ máx. 21 |
| Nodo + 300 px de contexto 1× | 0 | 50, Δ máx. 1 |
| Nodo + contexto 2× | 0 | 1, Δ máx. 1 |

Lectura honesta de las diferencias por tramos (no se presentan como equivalencia exacta):

- Separando la raíz con fusión (`/tmp/jav-s7-lx/diff2.mts`), desaparecen las ~3 500 diferencias de Δ 1–3: son redondeo
  de la composición posterior a la fusión en la pasada única.
- Quedan ~60 píxeles con Δ 6–29 en el borde antialiasado de una elipse (`rx-late`), sin fusión ni vidrio. La pasada
  única es determinista (dos capturas, 0 diferencias) y con tope 300 o 1000 esa diferencia no aparece; con 40 sí. Causa
  no verificada: hipótesis de que Chrome rasteriza ese borde distinto según lo que comparte la misma pasada.
- JPEG/WebP parten del mismo lienzo que el PNG; el codificador con pérdida amplía las diferencias (WebP 1,26 %).
- El QA exige igualdad exacta de la pasada única con el editor anterior y, para tramos, mismo tamaño, ≤ 0,2 % (PNG) o
  ≤ 2 % (JPEG/WebP) de píxeles distintos y Δ ≤ 32. En la página de 50k no hay pasada única con la que comparar:
  no cabe en una cadena de JS.

### `scripts/qa-virtualization.ts` → `.factory/bench/qa-large-export-virt.json` (50/50)

Las 48 comprobaciones de antes y 2 nuevas para RC3 (culling encendido y apagado): con `qa-scroll-inner` en
`scrollTop = 120`, pan lejos (raíz fuera de vista), editar por RPC el componente `bench-card` del que depende la raíz
(instancia nueva `qa-scroll-inst` dentro de `qa-scroll-clip`) y subir una fuente propia por el WS del editor
(`fonts`, WOFF2 de Inter de `node_modules`, cambia `doc.fonts`); en cada paso y al volver, 120.

Mutante (copia en `/tmp/jav-s7-lx/mut`, solo `entry.keep` dentro de `depsValid`, como antes del arreglo RC3):
`48/50`; fallan las dos con culling encendido (`scrollAfterComponent: null`, `scrollAfterFonts: null`,
`scrollAfter: 0`). Con culling apagado pasan, como debe ser.

### Pruebas y tipos

```
node --import tsx --test tests/editor/services/captureLayers.test.ts tests/editor/services/screenshot.test.ts \
  tests/editor/services/captureWarnings.test.ts tests/editor/services/scrollExpand.test.ts \
  tests/editor/features/canvas/cullModel.test.ts tests/editor/lib/canvasMount.test.ts tests/architecture.test.ts
# 44/44
npx tsc --noEmit -p .   # 0 errores
```

`npm test` completo no se ejecutó (lo hace el integrador).

## Benchmark 1k/10k frente a `baseline-dist`

Mismo `scripts/benchmark-renderer.ts`, servidor del árbol vivo, `JAV_DIST_DIR` distinto; mediana [mín–máx]. 1k × 3 y
10k × 2 por lado (el pan de la base cuesta ~2 min por escenario), en este orden: después 1k, base 1k, después 10k,
base 10k. Un QA corto (`node --test` de 44 pruebas + `tsc`) corrió a la vez que «después 1k». Artefactos:
`.factory/bench/lx-{after,baseline}-{1k,10k}.json`, log `/tmp/jav-s7-lx/bench.log`.

| Métrica | 1k base | 1k ahora | 10k base | 10k ahora |
| --- | --- | --- | --- | --- |
| Carga / asentado | 276 / 315 ms | 183 / 207 ms | 2 152 / 4 203 ms | 410 / 577 ms |
| Elementos DOM tras cargar | 17 510 | 2 349 | 168 433 | 14 344 |
| Pan a vista completa: tarea | 1 171 [1 128–1 173] | 460 [431–523] | 112 530 [111 874–113 187] | 1 526 [1 439–1 613] |
| Pan a ≥ 100 %: tarea | 1 180 [1 139–1 209] | 327 [270–438] | 114 981 [114 361–115 600] | 472 [432–512] |
| Raíces montadas tras ajustar a ≥ 100 % | 101 | 100 | 1 001 | 262 |
| Scroll de Capas: tarea | 162 [160–183] | 163 [163–191] | 832 [819–844] | 241 [234–248] |
| PNG nodo / lejano / + contexto | 35 / 33 / 45 ms | 35 / 33 / 44 ms | 45,5 / 43,5 / 93 ms | 34,5 / 34 / 70,5 ms |
| JPEG / WebP / PDF de nodo | 21 / 18 / 16 ms | 22 / 18 / 16 ms | 41 / 35,5 / 34,5 ms | 28 / 17 / 15 ms |
| **PNG de página** | **719 [708–722]** | **792 [769–795]** | **7 957 [7 896–8 018]** | **8 008 [7 996–8 019]** |

Lectura:

- 1k y 10k siguen en una sola pasada (≤ 16 000 elementos): mismos píxeles que antes; el código nuevo solo añade
  `layerItemOf` (un `querySelectorAll` por raíz clonada) antes de pintar.
- **Regresión medida, PNG de página 1k: 719 → 792 ms (+10 %, rangos sin solapar).** La serie anterior del documento de
  rendimiento ya daba 761 → 780 ms por materializar todo antes de capturar; esta vez la base salió más rápida. No se
  separó cuánto es `layerItemOf` y cuánto materializar. 10k: 7 957 → 8 008 ms (+0,6 %, rangos solapados).
- Pan a ≥ 100 % en 10k: 472 ms ahora frente a 369 ms en la serie anterior del documento de rendimiento, con 262 raíces
  montadas frente a 112. Viene de mantener montadas las raíces con `modelBox === null` (cambio del integrador), no de
  la exportación. Sigue muy por debajo de la base (114 981 ms).

## Límites y pendientes

Actualización del coordinador: corregida acumulación de alfa en el fondo entre tramos. La prueba nueva de
`qa-large-export.ts` fallaba con 10000 píxeles distintos y Δ47; después da igualdad exacta. La escena rica conserva
sus tolerancias medidas; 10/10 en `.factory/bench/qa-alpha-fixed.json`. Suite integrada posterior: 3705/3705.

- 50k a página entera tarda ~41–44 s por formato (dentro de los 120 s del bridge, no se subieron). No se perfiló dónde
  va el tiempo ni se midió el pico de memoria; lo dominante esperado es la copia de estilo computado de html-to-image
  (0,34 ms por elemento medidos) y codificar el PNG de 4000×4000 de lo acumulado una vez por tramo (8 tramos).
- La captura por tramos solo entra con > 16 000 elementos (o con el tope bajado a mano): por debajo, nada cambia.
- Raíces con fusión, vidrio o `z-index` sin aislar al final del orden z obligan a un primer tramo grande; si ese tramo
  no decodifica, la captura falla con el mensaje de arriba (no se ha visto en el benchmark: no usa esos efectos).
- Imágenes y fuentes pesadas cuentan en bytes, no en elementos: el tope por elementos no las ve; las cubre la
  división de un tramo que falla, no una estimación previa.
- `AGENTS.md`: el integrador puede añadir `services/captureLayers.ts` a la lista de `editor/services` (no lo toqué).
