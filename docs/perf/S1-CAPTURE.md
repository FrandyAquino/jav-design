# S1 · Captura y exportación sin copiar el estilo calculado — resultado

Rama `perf/s1-capture` (sobre `perf/quick-wins`, e7608b8). Hallazgo: `docs/perf/ULTRAREVIEW.md` · F2. Fecha: 2026-12-07.
App empaquetada (`npm run desktop:build`), documentos y perfil aislados, misma máquina (Apple M5, 24 GB).

**Resultado:** la captura de página baja de ~10–12 s a ~0,7–0,9 s con 10k nodos y de ~56–67 s a ~4–5 s con 50k (unas
13×); el renderer queda en ~1,1–1,3 GB tras capturar 10k (antes 4,1–4,7 GB). El camino canónico sigue idéntico píxel a píxel y es la reserva.

## Qué se hizo y por qué no la captura nativa

El perfil de una captura de página de 10k con el editor anterior
([`evidence/s1/attr-qw-10000-screenshot-page.txt`](evidence/s1/attr-qw-10000-screenshot-page.txt), 10,7 s muestreados)
reparte el tiempo propio así:

| función | % |
|---|---|
| `isInstanceOfElement` (html-to-image, al recorrer cada clon) | 23,5 |
| `setProperty` (copiar cada propiedad calculada al clon) | 20,4 |
| `serializeToString` (SVG enorme con todo el estilo en línea) | 13,0 |
| `getPropertyValue` (leer el estilo calculado) | 12,3 |
| `(program)` | 22,0 |

~70 % es copiar el estilo calculado de cada elemento. El editor ya tenía un serializador que no lo hace:
`selectionRaster.ts`, la captura automática del compositor (hojas CSS compartidas, estilos en línea propios, fuentes
e imágenes embebidas). S1 lo usa también para exportar (`exportImage`) y para `jav_screenshot` (nodo, nodo con contexto
y página):

- `screenshot.ts · encodeFast` (nodo suelto) y `regionCanvas` (página y contexto) llaman a `selectionRasterCanvas`.
- Reserva al camino canónico (html-to-image, por tramos en páginas grandes) solo si el contenido no se admite
  (`SelectionRasterUnsupportedError`: controles vivos, `<canvas>`, iframes, shadow DOM, `<use>` externos, `@import`,
  hojas de > 2 M caracteres) o si el navegador no decodifica el SVG (rechazo con `Event`). Cada reserva avisa en consola
  (`[jav] captura rápida → camino canónico`). Abortar nunca dispara un segundo render.
- `localStorage["jav.captureFast"] = "off"` fuerza el canónico (lo usa el QA para comparar y para ejercitar los tramos).
- Memoria: la imagen SVG intermedia y el lienzo se sueltan al terminar, también si la captura falla o se aborta y si la
  imagen llega tarde (`releaseImage`, `releaseCanvas`; `loadImage` suelta la URL de una imagen que no carga).
- El compositor ya usaba este camino; ahora también cae al canónico si el SVG no decodifica (antes devolvía el error).

La captura nativa del compositor de Chromium (`webContents.capturePage` / CDP `Page.captureScreenshot` sobre una vista sin
pantalla, propuesta en F2) no se hizo: exige un canal IPC nuevo editor → proceso principal, una vista oculta del mismo
origen y su revisión de seguridad (`desktop/permissions.ts`, aislamiento de capturas), y no existe en el navegador sin
Electron. S1 no añade IPC, permisos ni dependencias, funciona igual en el navegador y en escritorio y quita el coste
dominante. La captura nativa sigue siendo la opción para lo que queda (ver «Límites»).

## Tiempo

Arnés `scripts/perf/ultrareview.ts` (escenarios `screenshot-card` = un nodo, `screenshot-page` = página entera por RPC
`screenshot`), A/B intercalado `qw` (quick-wins) / `s1`, 2 rondas, reloj p50 (ms). Evidencia:
`evidence/s1/ab-{qw,s1}-{1,2}/`.

| nodos | escenario | qw ronda 1 / 2 | s1 ronda 1 / 2 |
|---|---|---|---|
| 1000 | página | 1012 / 1133 | 112 / 96 |
| 10000 | página | 10341 / 11674 | 692 / 734 |
| 50000 | página | 57787 / 56056 | 4189 / 3839 |
| 1000 | nodo | 32,7 / 32,1 | 24,7 / 27,7 |
| 10000 | nodo | 44,8 / 45,8 | 34,5 / 38,0 |
| 50000 | nodo | 136,5 / 124,6 | 131 / 135 |

Ronda 3, con el build final (`evidence/s1/ab-{qw,s1f}-3/`; carga media 7–10 por otra sesión de agente que compilaba
a la vez, así que todo sube un poco): página qw 975 / 11011 / 67104 ms → s1 128 / 869 / 5300 ms (1k / 10k / 50k); nodo
35 / 41 / 133 → 29 / 42 / 202 ms (el 202 de 50k es ruido de la carga: en las rondas 1–2 el nodo no cambia).

Sin errores de JS en ninguna corrida.

## Memoria

RSS del renderer (MB) al abrir → tras `screenshot-page` (mismas corridas, `memory.rendererByScenario`):

| nodos | qw ronda 1 / 2 | s1 ronda 1 / 2 |
|---|---|---|
| 1000 | 262 → 614 / 264 → 776 | 258 → 344 / 263 → 359 |
| 10000 | 786 → 4736 / 786 → 4685 | 784 → 1228 / 783 → 1309 |
| 50000 | 2176 → 6747 / 2225 → 4026 | 2401 → 3321 / 2389 → 2666 |

Tres capturas seguidas de 10k con GC forzado entre medias (`scripts/perf/capture-memory.ts`,
`evidence/s1/capture-memory-{qw,s1}.json`): qw 493 → 806 / 778 / 722 MB, ~10,2–10,7 s por captura; s1 479 → 519 / 521 /
523 MB, ~0,55 s por captura. El heap JS no cambia (92 MB): lo retenido era memoria nativa de imágenes y lienzos.

## Fidelidad

`scripts/qa-large-export.ts --baseline <editor anterior>` (escena rica `richExportDocument` + 50k), evidencia
`evidence/s1/qa-large-export.json`:

- **Camino canónico = editor anterior, píxel a píxel**, en las 11 capturas de la escena rica (página PNG a 0,5/1/1,25×,
  JPEG, WebP, contexto 1× y 2×, nodo girado, imagen, nodo JPEG y nodo con `expand`).
- **Rápida ≈ canónica**: mismo tamaño en todas; difieren el grosor y la posición subpíxel del texto (≤ 1 px css) y el
  ruido del desenfoque de fondo. Por píxel: 1,3–15 % distintos según cuánto texto haya; en celdas de 8×8 (media
  premultiplicada) Δ ≤ 47 y ≤ 0,1 % de celdas con Δ > 24. Criterio obligatorio: ≤ 20 % de píxeles, y a 1/8 Δ ≤ 64 y
  ≤ 0,5 % de celdas con Δ > 24 (una forma de ≥ 16 px que falte o se mueva lo supera; el tope fino caza un patrón
  reordenado dentro de la celda). La imagen sola (`nodeImg`) sale idéntica.
- ¿Cuál se acerca más a lo que se ve? `qa-selection-raster.ts` compara con una captura del DOM real: la rápida no
  difiere en ningún píxel de la escena sintética; el canónico, en 5502 (1,45 %, sobre todo bordes del texto)
  (23/23 comprobaciones, `evidence/s1/qa-selection-raster/`).
- Nodo PNG con esquinas redondeadas: esquina transparente; nodo JPEG: esquina blanca. La rápida no cayó nunca a la
  reserva en la escena rica (sin avisos en consola) y se comprueba que se ejecutó (sus capturas con texto difieren).
- 50k: PNG, JPEG, WebP y PDF pintan la primera, una del medio y la última raíz en su sitio; el culling se restaura.
- `qa-virtualization.ts`: 50/50.

Resultado: 61/64. Los 3 fallos no dependen de S1 (ver «Límites»). Tiempos en la escena rica (Chrome headless, ms,
rápida / canónica): página PNG 81 / 434, JPEG 40 / 421, WebP 160 / 395, contexto 43 / 182; los nodos sueltos pequeños
quedan igual (20–49 / 17–45).

## Pruebas y comprobaciones

- `tests/editor/services/screenshot.test.ts`: solo contenido no admitido o un SVG que no decodifica vuelven al canónico;
  un aborto u otro error no. `tests/editor/services/rasterize.test.ts`: una imagen que no carga rechaza con su evento y
  suelta la URL.
- `npm run typecheck` limpio; `npm test` 5710 pruebas, 5694 pasan, 0 fallan (16 omitidas); ESLint sin errores (avisos `no-useless-assignment` en
  `qa-large-export.ts`, el mismo patrón que ya avisaba en la base).
- Revisión cruzada (Codex, solo lectura), dos pasadas. La primera: sin bloqueos; pidió propagar la señal de aborto al
  nodo suelto, soltar imagen y lienzo en fallo y llegada tarde, criterios obligatorios en el QA y documentación — hecho.
  La segunda confirmó esos arreglos (sin doble liberación ni uso tras liberar) y señaló tres menores: la imagen que no
  carga no soltaba su URL, la media 8×8 podía esconder un patrón reordenado y faltaba este informe — hechos (`loadImage`,
  tope fino del 20 % y comprobación directa de que no hubo reserva). T3 no está disponible en esta sesión: la revisión
  se hizo con el agente Codex local.

## Límites

- 50k sigue en ~4–5 s: la página entera materializa todas las raíces (el culling se desactiva durante la captura) y el
  navegador decodifica y pinta un SVG de decenas de MB. Perfil de la captura de 50k con S1
  ([`evidence/s1/attr-s1-50000-screenshot-page.txt`](evidence/s1/attr-s1-50000-screenshot-page.txt), 4,2 s): `(program)`
  32 % (decodificar y pintar el SVG, nativo), `cloneNode` 9 %, `getPropertyValue` 7 %, montar las raíces en React
  (~6 %), esperar fuentes 4 %, recorrer las fuentes web de html-to-image 3 %, `toDataURL` 3 %. Ya no hay un coste
  dominante en JS: para bajar de ahí hace falta no materializar (captura nativa por teselas o render propio); ver F2.
- La rápida no es idéntica a la canónica en texto (subpíxel, ≤ 1 px css). Quien compare exportaciones nuevas con
  archivos antiguos píxel a píxel verá esas diferencias.
- Una hoja de estilos del documento con URLs remotas dentro (fuentes o fondos) depende de que el serializador las
  embeba igual que antes; la escena rica no las cubre (riesgo condicionado que señaló Codex).
- Fallos del QA que no dependen de S1 (fallan igual con el editor anterior): «context2x» tramos ≈ una pasada
  (279 859 píxeles), el hash fijado del documento de 50k y, con la escena nueva `rx-scroll`, «pageWebp» tramos ≈ una
  pasada (2,94 % de píxeles, Δ ≤ 20; misma fracción exacta con el editor anterior). Los tramos son del camino canónico,
  que S1 no toca.
- La app medida en las rondas 1–2 es anterior a los arreglos de la revisión (señal de aborto, liberaciones); la ronda 3
  usa el build final salvo el arreglo de `loadImage`, que no está en el camino medido.
