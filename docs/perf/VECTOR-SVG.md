# El `<svg>` de estrellas y polígonos con todo encajado — medido, sin cambio

Rama `claude/beautiful-wiles-2052d1` (sobre `master`, 57b3b87). Fecha: 2026-12-07. Origen: `docs/perf/LOWZOOM-PAINT.md`
(«Variantes»): ocultar la estrella de cada tarjeta bajaba a 10k el pan encajado de 59 a 42 ms y el zoom de 103 a
82 ms (p50), y el coste parecía estar en su `<svg>`.

**Resultado:** el `<svg>` explica más o menos la mitad de lo que cuesta la estrella, y el trazo de hit-test oculto que
lleva dentro no cuenta nada. Quitar el `<svg>` en las formas cerradas rellenas mejora el encajado alrededor de un 10 %
a 10k, pero cambia la tolerancia del borde de D12: un clic a 3 px fuera del borde de una forma rellena deja de
seleccionarla. Según el encargo, **no se cambia el producto: queda como decisión pendiente** (abajo). Las dos vías que
conservan el comportamiento (ocultar la raíz `<svg>`, quitar el `viewBox`) no sirven. Entra solo una prueba de
regresión que fija la tolerancia del borde.

## Qué hay en el `<svg>` de una estrella rellena

`VectorView` (`src/editor/features/canvas/NodeView.tsx`) pinta un vector con un `div` de relleno recortado con
`clip-path`, que capta el puntero dentro de la forma, y un `<svg>` (`overflow: visible`, `viewBox` 1:1 con la caja) con
bordes, remates, texto en trazado y un `<path data-jav-hit>` por subtrayecto. Ese trazado es transparente y está
oculto, y gracias a `pointer-events: stroke` capta el clic de 8 a 11,3 px de pantalla alrededor del borde. La estrella
de la tarjeta del arnés no tiene borde (`fill: $jav.mint`), así que su `<svg>` solo lleva el trazado de hit.

En una forma rellena, ese trazado da la mitad exterior de la tolerancia: de 4 a 5,7 px fuera del borde. La mitad
interior ya la cubre el relleno.

## Método

App empaquetada (`npm run desktop:build`); el build de `master` es una copia del `.app` de 57b3b87, que estaba limpio.
Arnés `scripts/perf/ultrareview.ts`, 10k nodos, solo `fit-pan` y `fit-zoom` (todo encajado, zoom ≈ 0,05), una corrida
por invocación y 3 rondas intercaladas de las 6 variantes. **Carga:** otras sesiones compilaban y lanzaban pruebas en la
máquina, y la carga media no bajó de 4 en una hora. Por indicación de la sesión coordinadora se midió sin esperar: la
carga al empezar cada corrida fue de 6 a 40 y está anotada en `evidence/vector-svg/variants.md`. Las rondas intercaladas
reparten esa carga entre variantes, pero el ruido es alto: la base va de 63 a 77 ms de pan y de 86 a 109 de zoom entre
rondas.

Variantes: `m-*` = build de `master` con una hoja inyectada (`--inject-css`; las hojas están en la carpeta de
evidencia). `nosvg` y `novb` = builds empaquetados con los parches de la misma carpeta.

## Resultados (10k, mediana de p50 / p95, ms)

| variante | qué cambia | fit-pan | fit-zoom | vs base (pan · zoom) |
|---|---|---|---|---|
| base | — | 70,2 / 104,0 | 91,2 / 118,0 | — |
| estrella oculta | `visibility: hidden` en la estrella | 52,9 / 77,8 | 77,3 / 101,9 | −25 % · −15 % |
| `<svg>` fuera | `display: none` en el `<svg>` de la estrella | 66,7 / 100,9 | 85,5 / 120,5 | −5 % · −6 % |
| trazo de hit fuera | `display: none` en `[data-jav-hit]` (el `<svg>` se queda) | 68,1 / 100,0 | 90,3 / 117,4 | −3 % · −1 % |
| build sin `<svg>` | parche `nosvg` (2 rondas: la 1 cayó por un timeout de CDP con carga 40) | 62,2 / 94,7 | 80,9 / 104,7 | −11 % · −11 % |
| build sin `viewBox` | parche `novb` | 66,4 / 101,6 | 89,3 / 119,0 | −5 % · −2 % |

- **El coste es el elemento `<svg>`, no su trazado de hit.** Quitar solo el trazado no se distingue de la base. Quitar
  el `<svg>` entero baja de un 5 a un 11 %, según se haga con CSS o en el build. Lo que queda hasta «estrella oculta» es
  el resto de la estrella: el `div` girado y el relleno recortado.
- **El `viewBox` no influye**: es la identidad (el `<svg>` mide `svgWidth` × `svgHeight`, lo mismo que su `viewBox`) y
  quitarlo no mueve los números.
- Con este ruido, la mejora del build sin `<svg>` (unos 8 ms de pan y 10 de zoom) es probable, pero no está demostrada.
  Tampoco acerca el objetivo F4 (≤ 20 / 25 ms p95). No se midieron 50k ni el A/B completo (pan, zoom, hover, select,
  marquee y arrastre de trabajo), porque ningún cambio entra en el producto.

## Qué cambia si se quita el `<svg>` (decisión pendiente)

El parche `nosvg` (`evidence/vector-svg/nosvg.patch`) quita el `<svg>` de las formas cerradas que tienen relleno y no
tienen borde, remates ni texto en trazado. Lo que se ve no cambia: el `<svg>` solo llevaba el trazado oculto. El
hit-test sí cambia:

- Dentro de la forma, el relleno recortado sigue captando el clic. En la caja, fuera de la forma, el clic sigue
  atravesando a lo de debajo. Las líneas y los trazados abiertos conservan su `<svg>`, así que una línea de 1 px se
  sigue pudiendo pulsar.
- **Fuera del borde se pierde la tolerancia.** Un clic a 3 px de pantalla fuera de la punta de una estrella rellena ya
  no la selecciona: cae en el frame de debajo. Hoy, el trazado de hit capta de 4 a 5,7 px fuera del borde (D12). Lo
  comprueba la nueva aserción de `ui-shots --states vector-hit`, que pasa en `master` y falla con el parche (control
  negativo ejecutado).

Si alguien decide que la tolerancia exterior de las formas rellenas puede caer, como en un hit-test «solo dentro de
la forma», el parche está listo y habría que repetir el A/B completo a 10k y 50k. Si no, el coste se queda.

Vías que conservan la tolerancia y se descartaron:
- **`visibility: hidden` en la raíz `<svg>`** (no solo en el trazado): Chromium deja entonces de buscar el clic en sus
  hijos, aunque lleven `pointer-events: stroke`. `vector-hit` falla igual que sin `<svg>`. Comprobado con el editor
  real.
- **Quitar el `viewBox`**: no cambia el comportamiento ni los números (tabla).
- **Recortar o escalar el relleno hacia fuera**: escalar la forma desde su centro no equivale a desplazar el borde (las
  esquinas interiores de la estrella apenas se mueven), y `clip-path: path()` no admite desplazamiento ni `calc()`.
  `clip-path: shape()` sí admite `calc(var(--jav-zoom))`, pero habría que construir en el núcleo el contorno
  desplazado con uniones redondeadas, curvas y radios. Es mucho cambio para un 10 % y no se intentó.

## Comprobaciones

- `scripts/ui-shots.ts --states vector-hit`: aserción nueva «clic a 3 px fuera de la punta de la estrella la
  selecciona». En `master` pasa; con el parche `nosvg` y con el `<svg>` oculto falla.
- `scripts/qa-hit-zoom.ts`: ok. `scripts/qa-selection-raster.ts`: 23/23, error frente al DOM de 0,0000/255.
- `npm run typecheck` limpio. `npm test`: 5713 pruebas, 5697 pasan, 0 fallan (16 omitidas).
- Revisión cruzada (agente Codex local, solo lectura; T3 no está disponible en esta sesión): sin P1 ni P2. La aserción
  es correcta: `seedRot` fija el zoom, Escape deja seleccionado el frame y la punta queda dentro de él. P3, no
  aplicado: la estrella solo se comprueba al zoom de encuadre; repetir el clic tras alejar y añadir uno a 12 px que
  no seleccione reforzaría la prueba. Codex coincide en que el ~11 % es una señal con ruido, no una ganancia
  demostrada. Su única vía alternativa es el contorno desplazado con `clip-path`, ya descrito arriba.

## Evidencia

`evidence/vector-svg/`: hojas inyectadas (`star.css`, `svgnone.css`, `hitnone.css`), parches de los dos builds
(`nosvg.patch`, `novb.patch`) y tabla por corrida con la carga (`variants.md`).
