# Correcciones y controles del 29 de diciembre de 2026

**Cinco de las seis sesiones pendientes cumplen sus criterios en la web local.** Se verificaron S08, S09, S11, S13 y S18. S16 superó los controles de escala y fidelidad disponibles. Falta el tiempo de la tarea individual más larga al abrir. S12 sigue fuera de este bloque.

[Estado de las 19 sesiones](SESSION_TRACKER.md) · [Referencia anterior](FINAL_VALIDATION.md) · [Resultados](evidence/followup/summary.json) · [Verificación y huellas](evidence/followup/checks.json) · [Receta](benchmarks/followup/README.md)

Se trabajó sobre el árbol local de `main` en `0e8d2310`, con la séptima ola y las modificaciones de Capas conservadas. Copias desechables, compilación de producción, Node 24.22.2 en Apple M5 arm64, Playwright Core 1.65.0 y WebKit 27.2 sin ventana. Sin Chrome, Chromium, Electron, acceso al llavero, proyectos reales ni inferencia de la aplicación. Las pruebas usaron procesos locales aislados y no cambiaron dependencias del proyecto. Medianas convencionales y p95 por rango más cercano. Las series del 24 y 26 y las de hoy se tomaron en momentos distintos. Los cambios de tiempo entre ellas son descriptivos.

## S08

**VERIFIED local con lector virtual.** La región de estado existente anunció «Revisando · ronda 1» y «Completado · ronda 1». Un evento repetido de la misma fase no generó un segundo anuncio. El lector recorrió las definiciones de las tareas, incluidas cero entregas pendientes y cinco aprobadas al finalizar. El foco se mantuvo en Detalles. Se usó Guidepup Virtual Screen Reader 0.36.0 sobre el DOM de WebKit. El comportamiento del audio de VoiceOver nativo no se ha probado.

La tarjeta a 320 px no desbordó. En revisión mostró cinco entregas y cero aprobadas. Las pruebas de bloqueo, nueva ronda y parada no duplicaron tareas. Tiempo de cambio de estado a DOM, 30 muestras, mediana 17 ms, p95 18 ms y máximo 18 ms. No hizo falta cambiar la tarjeta. [Transcripción y árbol accesible](evidence/followup/reader-1.json) · [Panel](evidence/followup/team-1.json).

## S09

**VERIFIED local.** La caché conserva las identidades de fuente durante su única entrada y distingue los avisos tardíos del mismo ciclo de los cambios reales. Se mantienen el vencimiento a diez segundos, el límite de 5 MiB, el descarte ante carga nueva, fallo o cambio de fuente y la comprobación de revisión y mundo. El serializador canónico de selección restaura el tamaño original cuando el motor no devuelve `cssText`. Se observó que una cabecera a 16 px pasaba a 15,9 px en la copia. A 2× el redondeo de la línea antes de ampliar el SVG también separaba el texto un píxel físico de su referencia. La selección a esa densidad ahora calcula el layout del clon a la resolución de salida si hay soporte de zoom CSS. No se altera la exportación general ni el DOM de origen.

| Contexto de WebKit | Mediana fría / p95 | Mediana repetida / p95 | p95 de aviso | Reutilizadas |
|---|---:|---:|---:|---:|
| [DPR 1](evidence/followup/steady-1.json) | 84 / 91 ms | 4 / 5 ms | 13 ms | 30/30 |
| [DPR 2](evidence/followup/steady-2.json) | 84 / 89 ms | 4 / 5 ms | 14 ms | 30/30 |

Son dos series de 30 pares sobre cinco raíces y 525 descendientes. Cada serie alterna las escalas de salida 1× y 2×. En la referencia de diciembre hubo 22 aciertos en 30 pares y mediana repetida de 5 ms. Los envíos se interceptaron antes del proveedor y las subidas se hicieron al servidor temporal. No hubo envío ni subida tardía al cancelar durante la codificación. Los 60 pares conservaron el PNG al repetir y actualizaron el texto entre revisiones.

**Control independiente con fotografía del viewport.** En [DPR 1](evidence/followup/capture-1.json) y [DPR 2](evidence/followup/capture-2.json) hubo 29/30 aciertos en cada serie. La única recaptura se produjo en el par inmediatamente posterior a fotografiar el DOM. Máximos repetidos de 58 y 52 ms. Se conservan en ambos informes los indicadores de reutilización completa en falso. No se relajó la invalidación para forzar el acierto.

Las dos rutas produjeron RGBA idéntico en las muestras canónicas. El error máximo por canal frente al recorte nativo de la primera cabecera fue 1 sobre 255 en ambas densidades. Se comprobó también una fuente Inter local a 15,5 px con texto multilínea, Arial a 12 y 16 px, una imagen y cancelación durante el clonado, sin pintar el destino al abortar. [Escena 1×](evidence/followup/assets-1.json) · [Escena 2×](evidence/followup/assets-2.json).

El control histórico de hashes contra la versión previa sigue detectando cambios intencionales en las 15 revisiones de 2×. La referencia de pantalla detectó el error compartido por ambas rutas antes del ajuste. La nueva comprobación exige concordancia entre rutas, revisiones y recortes del DOM. No se afirma paridad para todas las fuentes, densidades fraccionarias ni motores.

## S11

**VERIFIED local.** El editor reúne las etiquetas de los destinos anidados fuera de su contenedor en orden espacial, con el color de cada contorno. Reserva el título y evita el carril izquierdo. En espacios reducidos reparte los nombres en filas y distingue una lectura real mediante un icono estático. Si no hay sitio conserva el texto accesible en lugar de cubrir contenido. Varios participantes del mismo destino siguen agrupados.

Los cinco nombres de la escena que antes quedaban ocultos son visibles. Se comprobó seguimiento individual por teclado, lectura, espera, reasignación, parada y cancelación del seguimiento por desplazamiento manual. No volvió la cámara al destino anterior. Las 30 activaciones con cinco participantes dieron mediana 18 ms, p95 19 ms y máximo 21 ms hasta el DOM, frente al p95 previo de 34 ms. El banco inyecta estados de equipo en el cliente. No mide inferencia ni concurrencia del proveedor. [Captura anterior](evidence/final/s11-follow.png) · [Captura actual](evidence/followup/s11-follow.png) · [Resultados](evidence/followup/team-1.json).

## S13

**VERIFIED local.** La proyección de WebSocket ya se agrupa por cuadro. Al cambiar los ids, la capa de presencia ahora mide los destinos montados en el efecto de layout antes de pintar. Así evita esperar otro cuadro y no arrastra el contorno anterior. Su observador omite solo la invalidación de presencia redundante. Las capas que aún no existen conservan la reserva y la recuperación por cambios de DOM.

Se probaron 25 ráfagas de 25 lecturas con servidor y WebSocket locales. Cada ráfaga conservó sus 25 cierres únicos y 50 secuencias contiguas. **Cero de 25 ráfagas con cuadros muestreados sin contorno**, frente a 25 de 25 anteriormente. No hubo dos cambios de destino en el mismo intervalo observado. Desde el último cierre hasta su destino exclusivo, mediana 8 ms, p95 10 ms y máximo 11 ms. La prueba de React comprobó el cambio disjunto antes del cuadro siguiente y la recuperación de una capa tardía. La reconexión recuperó la edición y no resucitó la captura interrumpida. [Ráfagas](evidence/followup/burst-1.json) · [Ciclo de vida](evidence/followup/lifecycle.json) · [Puente](evidence/followup/bridge-1.json).

## S16

**Actualización posterior.** El [perfil de tareas de Firefox](S16_RESULTS.md) resolvió la medición de apertura. La sesión sigue abierta por el paneo en ese motor. Lo que sigue documenta la referencia previa de WebKit.

**IN_REVIEW por una medición.** En [20 pares al 5 % con 50.000 nodos](evidence/followup/scale-1.json), se montaron 3.040 raíces en ambas modalidades. La mediana de elementos DOM bajo el mundo bajó de 30.400 a 6.080, un 80 %. El paneo a escala normal registró mediana de 17 ms y p95 de 18 ms en 126 intervalos. Esta serie se ejecutó con el cambio de tamaño del lienzo antes de los últimos ajustes de captura del compositor y de las etiquetas de presencia. Esas rutas no participan en la apertura sin agentes del ensayo.

El máximo intervalo de animación por apertura tuvo mediana de 2.465 ms sin compactación y 649,5 ms con ella. WebKit no expuso `longtask`. Un intervalo puede incluir varias tareas, layout y pintura. No se puede dar por probado el requisito de reducir un 40 % la mediana de la mayor tarea. También queda margen para mejorar la primera pintura.

En el candidato integrado se comparó el modo individual con el compacto a [DPR 1](evidence/followup/overview-1.json) y [DPR 2](evidence/followup/overview-2.json). Coincidieron los cuatro impactos, la edición por doble clic, el recorte, el scroll de 200 px con rueda sintética y las tres capturas, incluida una hoja remota. Los rangos de texto coincidieron con 0 px de desfase y los recortes tuvieron los mismos píxeles antes y después de cargar la fuente local, y en la tarjeta de escala. Estas verificaciones funcionales emplean un documento menor.

## S18

**VERIFIED local.** La superficie ocupa ahora los cuatro bordes del contenedor posicionado. La altura porcentual anterior podía dar cero tras redimensionar en WebKit. Al volver de 960 × 600 a 1440 × 900, la medición **anterior a la captura** devolvió 778 × 832, con cinco marcas y cinco nombres en ambas densidades. El recorte se mantuvo con giro de 27° y desplazamiento de 140 px. En la vista pequeña se vieron los cuatro destinos que quedaron dentro del área visible. Cinco escrituras en la misma raíz produjeron un destello. [DPR 1](evidence/followup/nested-1.json) · [DPR 2](evidence/followup/nested-2.json) · [Vista restaurada](evidence/followup/restored-1.png).

En 20 muestras por tamaño y densidad, el p95 de inicio recibido a contornos y cierre en DOM fue de 19/18/15 ms a [DPR 1](evidence/followup/live-1.json) y de 19/17/18 ms a [DPR 2](evidence/followup/live-2.json) para uno, cinco y doce destinos. Se conservó la identidad de f0 durante la alternancia. Con doce tarjetas del mismo lector se dibujaron doce contornos y cuatro rótulos exteriores, sin cruzar títulos. El movimiento reducido retiró la animación. Los PNG solicitados con y sin presencia coincidieron. [Captura de escaneo](evidence/followup/scan-1.png).

## Calidad de la integración

[Huellas y validaciones](evidence/followup/checks.json). La revisión independiente realizada con modelos OpenAI motivó controles de anchura extrema y reglas, indicación estática de lectura, comparación con el DOM, pruebas de fuentes y cancelación y separación de los dos ensayos de caché. La verificación automatizada de seguimiento comprueba los resultados de cada escenario, incluidos los campos que no provocan por sí solos una salida de error. No sustituye la traza de tareas que falta en S16.
