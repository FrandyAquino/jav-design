# Pintado con zoom alejado — spike medido

Rama `perf/lowzoom-paint` (sobre `perf/zoom-layout`, e1e866f). Fecha: 2026-12-07. Origen: `docs/perf/ZOOM-LAYOUT.md`
propuso simplificar lo que se pinta por debajo de un umbral de zoom (p. ej. ocultar texto y sombras a zoom < 0,1).

**Resultado:** ocultar contenido por zoom no compensa. La medida señaló en cambio un coste sin valor visual: el trazo
invisible del hit-test de cada vector. Ocultarlo (`visibility: hidden`) es el cambio que entra; aplazar la actualización
de su ancho durante el gesto mejora mucho más el zoom, pero deja el hit-test viejo y se descartó. Entra en cambio la
actualización por escalones con el ancho redondeado hacia arriba: recupera la mitad de esa mejora sin dejar el hit-test
viejo (rama `perf/hit-zoom-steps`, sección «Escalones»; decisión del 2026-12-07).

## Método

App empaquetada (`npm run desktop:build`), arnés `scripts/perf/ultrareview.ts`, escenarios `fit-pan` y `fit-zoom` (todo
el documento encajado, zoom ≈ 0,05; el zoom va de 0,052 a 0,32 y vuelve), 10k y 50k nodos (tarjetas de 10 nodos:
4 textos, rectángulo, elipse, estrella girada, grupo, instancia de botón). Latencia evento → frame, p50 / p95 (ms),
mediana de 2–3 corridas intercaladas, cada una tras esperar a carga media < 4 (otras sesiones compilaban en la máquina).

Para medir el techo de cada idea sin tocar el editor, el arnés acepta `--inject-css <archivo>`: inyecta una hoja tras
abrir el documento (las reglas usadas están en `evidence/lowzoom-paint/*.css`).

## Variantes (CSS inyectado, mismo build)

| variante | qué oculta | 10k pan | 10k zoom | 50k pan | 50k zoom |
|---|---|---|---|---|---|
| base | — | 63 / 99 | 115 / 139 | 135 / 205 | 142 / 292 |
| texto | `[data-jav-type="text"]` | 50 / 77 | 99 / 125 | 137 / 197 | 135 / 301 |
| texto + formas | texto, estrella, elipse, grupo, path, polígono | 36 / 49 | 71 / 114 | 92 / 138 | 102 / 256 |
| techo | todo salvo la caja de cada raíz | 24 / 34 | 60 / 76 | 64 / 102 | 98 / 184 |

- Ocultar el texto apenas mueve 10k (−20 % pan) y nada a 50k. Es la parte más visible del contenido.
- Incluso el techo (tarjetas vacías) deja el zoom en 60–98 ms: el coste que queda es el número de elementos montados
  (estilo, layerize), no lo que pintan. Simplificar el pintado no llega a los objetivos de F4 (≤ 20 / 25 ms p95).
- «Texto + formas» rinde mucho más que «texto». Aislando (10k, 2 corridas): ocultar solo la estrella baja el pan de 59 a
  42 ms y el zoom de 103 a 82; quitarle el `clip-path` o el giro no cambia nada; la elipse, poco. El coste de la estrella
  está en su `<svg>`. Seguimiento en `docs/perf/VECTOR-SVG.md`: el `<svg>` explica la mitad y quitarlo cambia la tolerancia
  del borde de D12; queda como decisión pendiente.

## El trazo del hit-test

Cada vector (`path`, `polygon`, `star`) lleva un `<path data-jav-hit>` transparente con
`stroke-width: max(<borde>px, calc(8px / var(--jav-zoom)))` (spec 020 · D12): 8 px de pantalla a cualquier zoom, es
decir 160 unidades a zoom 0,05. Chromium lo pinta aunque sea transparente, y su caja de tinta agranda el área de
pintura de cada vector. Además, cada paso de zoom reescribe `--jav-zoom` y recalcula estilo y geometría de todos esos
trazos.

| variante (10k / 50k) | pan p50 / p95 | zoom p50 / p95 |
|---|---|---|
| base | 60 / 88 · 132 / 198 | 103 / 125 · 135 / 277 |
| trazo `visibility: hidden` | 52 / 72 · 126 / 187 | 94 / 121 · 121 / 262 |
| trazo `display: none` (techo, rompe el clic) | 52 / 80 · 130 / 190 | 81 / 104 · 107 / 230 |

`pointer-events: stroke` ignora `visibility` (SVG 2), así que el trazo oculto sigue captando el clic:
`scripts/qa-hit-zoom.ts` comprueba con Chrome real que el trazo está oculto, que mide 8 px de pantalla en cada zoom y que
un clic a 3 px de una línea de 1 px la selecciona. Sin cambio visual (era transparente) ni en capturas.

**Esto es lo que entra** (`NodeView.tsx`). Build final frente a S1: ver «Build final».

## Descartado: aplazar `--jav-zoom` (commit 7ff5590, rama borrada)

La diferencia entre «oculto» y el techo en el zoom es recalcular el ancho de miles de trazos en cada paso. Con un
programador que aplica un salto suelto al momento y agrupa los pasos de un gesto hasta 120 ms de calma, el zoom
encajado baja de 105 a 70 ms (10k) y de 134 a 87 ms (50k), p50; pan, zoom de trabajo, hover, marquee y arrastre no
cambian.

Pero durante esos 120 ms el hit-test usa el ancho del paso anterior: un clic justo después de acercar puede seleccionar
un vector a 12 px (ancho viejo 24 px en vez de 4), y uno justo después de alejar puede no seleccionarlo. Se cubrió la
ruta principal (asentar en captura en `window` y volver a resolver el objetivo con `elementFromPoint`, con prueba real
en Chrome y control negativo), pero la revisión cruzada siguió encontrando rutas que leen el objetivo antes de poder
corregirlo (texto en edición que para la propagación, desplazamiento con flechas en Interactuar). Cambia la semántica
del hit-test; descartado en favor de los escalones (abajo). Alternativas que se valoraron: aceptar un ancho algo mayor durante el gesto (cuantizar el
zoom por escalones y redondear el ancho hacia arriba: nunca falla un clic, a veces capta un poco más lejos) o un
hit-test propio desde el modelo. `vector-effect: non-scaling-stroke` no sirve: Chromium ignora la escala CSS del mundo
(a zoom 0,05 el trazo mide 0,4 px).

## Escalones (rama `perf/hit-zoom-steps`, lo que entra)

`hitZoomStep` cuantiza el zoom por escalones de 2^(1/k) y lo redondea hacia abajo (`q ≤ zoom < q × 2^(1/k)`); la regla
CSSOM solo se reescribe al cruzar un escalón. El trazo mide entre 8 px y 8 px × 2^(1/k) de pantalla: nunca menos de 8,
así que todo clic que acertaba sigue acertando, y no hay ventana con el ancho viejo (cada paso de zoom aplica su escalón
en el mismo layout effect). El precio es la otra cara: un clic algo más lejos del eje (hasta 5,7 px con k = 2 en vez
de 4) puede caer en un vector fino que está encima de otro nodo en vez de en ese nodo (revisión cruzada, P2 aceptado
como cambio de especificación de D12). El gesto de rueda del arnés (30 pasos de ×1,062) cruza unos 5 escalones con
k = 2 en vez de 30 actualizaciones.

A/B de builds empaquetados frente al trazo oculto, 3 rondas intercaladas, mediana de p50 / p95 (ms)
(`evidence/lowzoom-paint/ab-steps.md`):

| escenario | oculto | k = 2 (8–11,3 px) | k = 4 (8–9,5 px) |
|---|---|---|---|
| 10k zoom encajado | 94,6 / 120,0 | 78,6 / 101,8 | 87,3 / 109,3 |
| 50k zoom encajado | 129,1 / 273,3 | 103,4 / 226,1 | 109,4 / 265,5 |
| 10k pan encajado | 54,0 / 79,9 | 55,4 / 75,0 | 53,1 / 83,6 |
| 50k pan encajado | 131,9 / 193,7 | 135,5 / 198,5 | 138,0 / 207,2 |

Con k = 2 el zoom encajado baja un 17 % (10k) y un 20 % (50k), igual en las tres rondas (78,6 · 78,6 · 78,8 a 10k);
el aplazamiento llegaba a 70 / 86 ms. Pan, zoom de trabajo, hover, select, marquee y arrastre no cambian (el pan no
toca el zoom; la diferencia de 10k pan, 18,7 → 20,4, es ruido entre rondas: el oculto también dio 20,2). Se elige
k = 2.

Comprobaciones: `tests/editor/features/canvas/hitZoom.test.ts` (escalón ≤ zoom < escalón × factor en 4000 zooms y
tres k, escalones exactos, número de cruces de un gesto); `scripts/qa-hit-zoom.ts` (Chrome real: ancho entre 8 y
8√2 px de pantalla en cada zoom, clic a 3 px selecciona); `ui-shots --states vector-hit` (escalón esperado, clic a
3 px selecciona y a 12 px no); `npm test` 5713 pruebas, 5697 pasan, 0 fallan (16 omitidas); typecheck y ESLint
limpios. Revisión cruzada (Codex, solo lectura): sin P1; P2 del área más ancha (aceptado, arriba) y P2 de la aserción
exacta de `vector-hit` (corregido).

## Build final

A/B de builds empaquetados, S1 (`s1f`) frente a esta rama, 3 rondas intercaladas, mediana de p50 (ms)
(`evidence/lowzoom-paint/ab-hidden.md`):

| escenario | 10k S1 → rama | 50k S1 → rama |
|---|---|---|
| pan encajado | 58,3 → 51,8 | 133,7 → 129,1 |
| zoom encajado | 102,0 → 93,2 | 135,2 → 124,8 |
| pan / zoom de trabajo | 18,2 / 17,7 → 18,0 / 17,9 | 20,3 / 22,0 → 20,1 / 21,0 |
| hover · select · marquee · drag | 8,6 · 32,2 · 7,3 · 8,7 → 8,5 · 31,4 · 7,3 · 8,6 | 9,4 · 38,3 · 7,8 · 9,2 → 9,1 · 37,7 · 7,9 · 9,2 |

Mejora del 8–11 % con todo encajado a 10k y del 3–8 % a 50k; nada más cambia. El A/B equivalente del build con
`--jav-zoom` aplazado está en `evidence/lowzoom-paint/ab-debounce.md` (zoom encajado 102,6 → 69,8 y 135,1 → 86,4).

Comprobaciones: `scripts/qa-hit-zoom.ts` (Chrome real) OK; `scripts/qa-selection-raster.ts` 23/23 (captura rápida
0 píxeles distintos del DOM); `npm test` 5710 pruebas, 5694 pasan, 0 fallan (16 omitidas); `npm run typecheck` limpio;
ESLint sin errores en lo tocado. Revisión cruzada (Codex, solo lectura): para el trazo oculto, sin hallazgos
(`pointer-events: stroke` ignora `visibility`, las capturas conservan el estilo en línea, el culling ya excluía estos
trazos, Presentar pone su propio `--jav-zoom`); sus hallazgos P2 son todos del aplazamiento, que no entra. T3 no está
disponible en esta sesión: la revisión se hizo con el agente Codex local.

## Evidencia

`evidence/lowzoom-paint/`: hojas inyectadas, tablas por corrida (`summary-variants.md`), A/B del build de esta rama
(`ab-hidden.md`), del build con aplazamiento (`ab-debounce.md`) y de los escalones (`ab-steps.md`).
