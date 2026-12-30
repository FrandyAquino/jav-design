# S16 · Apertura y paneo con 50.000 nodos

## Primer gesto en Firefox

29 de diciembre de 2026 · [Cuatro pares y contadores](evidence/first-gesture/first.json) · [Entorno](evidence/first-gesture/environment.json) · [Reproducción](benchmarks/s16/README.md#primer-gesto-con-el-minimapa-denso)

**VERIFIED en la web local. El primer gesto cumplió el presupuesto de 20 ms en cuatro pruebas de referencia.** La versión anterior también cumplió en esas condiciones. La evidencia confirma una reducción de consultas por evento. No permite prometer una mejora de FPS de la misma magnitud ni un ritmo uniforme con la CPU saturada.

### Qué cambió

Antes, cada evento de rueda recorría 5.000 raíces para decidir cuáles montar y volvía a buscar la raíz de la hoja bajo el puntero. Cuando cambiaba el montaje, React filtraba otra vez las 5.000 raíces. `createMountCandidates` conserva una sola zona de búsqueda ampliada a partir de 256 raíces y la comparte con `WorldRoots`. Se renueva al cambiar datos, medidas o fijaciones, al rebasar la zona y al acercarse desde la vista general. La selección y el hover reutilizan la asociación entre hojas y raíces. El cálculo exacto de visibilidad e histéresis sigue ejecutándose en cada paso. Las capturas por región mantienen la consulta completa.

La [sonda de la base](evidence/first-gesture/old-probe.json) y la [del candidato](evidence/first-gesture/new-probe.json) verificaron las 60 transformaciones consecutivas del primer gesto. El número de raíces montadas coincidió en cada paso, entre 30 y 40. Las medianas de consultas del contexto de la página pasaron de 10.001 a 130 para `Map.get` y de 15.052 a 375 para `Set.has`. La mutación de estilo del mundo tuvo un p95 de 2 ms en las dos versiones. Estos contadores globales incluyen cualquier otro trabajo de la página en la misma ventana temporal. La prueba unitaria comprueba por separado el recorte y el orden contra el recorrido completo.

### Medición sin instrumentar

Firefox 159.0 de Playwright, producción web local, Apple M5, ventana de 1440 × 900, DPR 1 y minimapa visible. Ambos builds incluyen la corrección anterior del minimapa. Solo difieren en los tres archivos del lienzo indicados en el [registro](evidence/first-gesture/checks.json). Cada ejecución abre las vistas al 5 %, exporta la misma raíz y mide en otra pestaña el primer desplazamiento de 420 px al 100 %. Se alternó el orden de cada par. El p95 de cada corrida se calcula por rango más cercano. Se conservan los cuadros lentos y el primer evento.

| Par | p95 anterior | Intervalos nuevos | Mediana nueva | p95 nuevo | Peor nuevo |
|---|---:|---:|---:|---:|---:|
| 1 | 16,68 ms | 112 | 8,34 ms | 16,68 ms | 33,32 ms |
| 2 | 17,46 ms | 115 | 8,34 ms | 16,66 ms | 17,06 ms |
| 3 | 16,66 ms | 115 | 8,34 ms | 16,68 ms | 33,56 ms |
| 4 | 16,68 ms | 115 | 8,34 ms | 16,66 ms | 16,96 ms |

Los p95 de las series de 20 gestos fueron [9,18 ms](evidence/first-gesture/firefox-pan-a.json) y [9,16 ms](evidence/first-gesture/firefox-pan-b.json) en Firefox y [18 ms](evidence/first-gesture/webkit-pan.json) en WebKit. La sonda con contadores dio 25,60 ms en el candidato y 16,72 ms en la base. Esas ejecuciones instrumentadas se mantienen separadas de la aceptación.

### Comprobación integral

El [verificador de S16](evidence/first-gesture/summary.json) pasó con cada uno de los cuatro primeros gestos. El campo `baseline` de ese archivo corresponde al control SVG histórico. La referencia actual con minimapa denso figura en [first.json](evidence/first-gesture/first.json). El verificador del primer gesto también rechazó tres controles negativos independientes con datos de prueba alterados en una carpeta temporal. Se comprobó que detecta modos de detalle duplicados, una cámara inmóvil y una serie por encima del límite.

En [40 perfiles nuevos](evidence/first-gesture/tasks.json) la vista compacta ganó los 20 pares. La mediana de la tarea más larga de apertura pasó de 857,02 a 256,63 ms (−70,1 %) y el p95 de 1.058,33 a 360,95 ms. Los elementos bajo el mundo pasaron de 30.400 a 6.080 (−80 %). Esta comparación corresponde a los modos individual y compacto del mismo build. La tarea más larga todavía se percibe al abrir el documento.

La comparación gráfica conservó edición, selección, scroll, recorte, fuentes tardías, seis exportaciones de la raíz y controles de minimapa a DPR 1 y 2. En [una captura inicial a 2×](evidence/first-gesture/before-opacity-control.json) el fondo blanco tenía un valor de 252 frente a 255 sin cambio de geometría. El control de texto ahora espera la opacidad final de la capa antes de comparar píxeles. El [control a 1×](evidence/first-gesture/firefox-overview-1.json) y el [control a 2×](evidence/first-gesture/firefox-overview-2.json) coincidieron. La espera solo se aplica a capturas estáticas. Se conservaron las mediciones originales de apertura y paneo.

Compilación, TypeScript, 30 pruebas focalizadas, comprobación de espacios y dos revisiones independientes OpenAI completadas. La suite general ejecutó 6.421 casos. Pasaron 6.328 en la primera ejecución, 59 se omitieron y 34 fallaron al invocar Git mediante Xcode dentro del entorno aislado. Se repitieron los tres archivos afectados con Git de Homebrew. Pasaron sus 40 pruebas, incluidas las 34 anteriores. El total consolidado es de 6.362 aprobadas, 59 omitidas y cero fallos pendientes. Se conservan las advertencias anteriores de importación de fuentes y dependencia `variables`. Las pruebas usaron copias desechables con el mismo código ajeno a S16 en ambos builds de referencia, sin abrir Chrome ni Electron.

### Límites de la medición

- La referencia usa el modo de energía normal y ≥65 % de CPU libre antes de la corrida. El par inicial en modo normal registró 0 % libre en ambos lanzamientos. El p95 fue [41,74 ms en la base](evidence/first-gesture/oldStress.json) y [50,04 ms en el candidato](evidence/first-gesture/newStress.json). Bajo saturación el problema sigue siendo visible. El dato de CPU es una lectura inicial y puede variar durante la prueba.
- En las [series exploratorias](evidence/first-gesture/exploratory.json) se observó el modo de bajo consumo. El banco de página vacía en WebKit registró [34 ms de p95](evidence/first-gesture/webkit-eco.json) y, al volver el sistema al modo normal, [17 ms](evidence/first-gesture/webkit-blank.json). En Firefox el control vacío se mantuvo por debajo de 9 ms. La potencia disponible influye en el resultado. El banco no cambia los ajustes del sistema.
- En un diagnóstico de Firefox, el [intervalo de presentación del compositor](evidence/first-gesture/render.json) tuvo una mediana de 40,59 ms con la escena completa, mientras que `ViewManagerFlush` dio 1,13 ms. El [control de la rejilla](evidence/first-gesture/effects.json) no identificó una variante que cumpliera de forma consistente. Se conservan la rejilla, el viñeteado y todos los controles. Los marcadores se agruparon por inicio de intervalo, alineando la hora de inicio de cada proceso del mismo perfil. Las duraciones pueden solaparse. Ninguna equivale al tiempo físico entre ratón y pantalla.

## Corrección del paneo en Firefox

29 de diciembre de 2026 · [Reproducción](benchmarks/s16/README.md) · [Datos del paneo](evidence/firefox-pan/) · [Controles previos](#medición-anterior-a-la-corrección)

**Resultado previo a la optimización del primer gesto.** Con el minimapa visible, las dos series de 20 gestos cumplieron en Firefox y la de referencia cumplió en WebKit. El [verificador integral de esa versión](evidence/firefox-pan/summary.json) devolvió 1. Exige además que el primer gesto de la prueba de escala tenga p95 ≤20 ms. Se conservó ese límite y se registraron las cuatro ejecuciones.

**Qué consumía tiempo.** El minimapa tenía un rectángulo SVG por raíz. Gecko hacía trabajo de presentación incluso con el encuadre del mapa congelado. En el perfil de la pestaña se alternaron dos recorridos de 30 eventos por condición, primero en un orden y después al revés. Se midieron los intervalos de `ViewManagerFlush` iniciados durante cada recorrido. Es una parte de la actualización de la vista. La duración del gesto y el intervalo entre cuadros se miden por separado.

| [Condición del perfil](evidence/firefox-pan/markers.json) | Intervalos | Mediana | p95 |
|---|---:|---:|---:|
| SVG original con 5.000 rectángulos | 64 | 17,47 ms | 35,85 ms |
| Sin desenfoque | 67 | 18,39 ms | 33,96 ms |
| Con el encuadre SVG congelado | 68 | 13,87 ms | 20,21 ms |
| Ocultando solo los rectángulos | 70 | 2,74 ms | 3,71 ms |
| Ocultando todo el mapa | 71 | 2,41 ms | 3,16 ms |
| Piloto de textura estática con todas las raíces visibles en el mapa | 66 | 2,37 ms | 3,11 ms |

**Cambio.** Desde 500 cajas, el minimapa dibuja las raíces una vez por actualización de datos, tema, resolución o tamaño. Mover la cámara proyecta la textura y el marco de la vista. A DPR 1 son 180 × 95 píxeles para esta escena. El umbral es un criterio de implementación. El banco midió 5.000 raíces, sin buscar un punto de cruce exacto. Páginas pequeñas y pérdida del contexto 2D usan SVG. El mundo de React reutiliza los hijos cuando coinciden las raíces, su pertenencia, el modo responsive y el nivel de detalle. El cálculo de visibilidad sigue consultando las raíces de la página. No se ha eliminado todo el trabajo proporcional al documento.

**Paneo en producción local.** Se reconstruyeron dos copias del árbol de trabajo. Solo difieren en cuatro fuentes del editor. Se ejecutaron 20 gestos por serie, cada uno con 60 eventos de rueda y 420 px de desplazamiento efectivo, al 100 %, sin descartar el primero. La versión original se ejecutó entre ambas series finales de Firefox. El banco verifica que el mapa esté visible a ambos extremos de cada gesto y lee sus píxeles después del último. El objetivo es p95 ≤20 ms por serie.

| Versión y motor | Intervalos | Mediana | p95 | Peor |
|---|---:|---:|---:|---:|
| [Firefox corregido A](evidence/firefox-pan/firefox-pan-a.json) | 2.454 | 8,34 ms | 9,32 ms | 33,96 ms |
| [Firefox original intercalado](evidence/firefox-pan/firefox-before.json) | 2.431 | 8,34 ms | 16,68 ms | 58,40 ms |
| [Firefox corregido B](evidence/firefox-pan/firefox-pan-b.json) | 2.424 | 8,34 ms | 16,66 ms | 83,36 ms |
| [WebKit corregido](evidence/firefox-pan/webkit-pan.json) | 1.352 | 17 ms | 18 ms | 26 ms |

La base también cumplió en el control intercalado. En esta máquina la carga de otros procesos cambia mucho. Los [ensayos exploratorios](evidence/firefox-pan/pilots.json) registraron p95 de 34,28 y 41,66 ms con el SVG original y hasta 164,68 ms durante saturación. Redibujar la textura a cada movimiento dio 24,96 ms. La textura estática dio 20,88 y 18,34 ms. Al reutilizar además el árbol, antes de añadir la detección del cambio de monitor, se midieron 25,02 y 9,32 ms. El perfil y el [control alterno](evidence/firefox-pan/minimap-control.json) ofrecen una comparación más directa del mapa. Tras la corrección, el p95 fue 9,24 ms visible y 9,08 ms plegado. Persisten cuadros lentos aislados. Estos datos no garantizan 60 o 120 FPS sostenidos.

**Primer gesto pendiente.** El banco de escala abre y cierra varias pestañas, compara el detalle al 5 %, exporta una raíz y crea otra pestaña al 100 % para un solo gesto. Las cuatro ejecuciones recorrieron los 420 px. No se puede atribuir esta demora a la exportación solo por el orden de las pruebas. En el control aparte con `jav.overviewDetail` desactivado el [p95 fue 25,02 ms](evidence/firefox-pan/firefox-pan-off.json).

| Escala, un gesto por ejecución | Intervalos | Mediana | p95 | Peor |
|---|---:|---:|---:|---:|
| [A](evidence/firefox-pan/firefox-scale-1.json) | 68 | 16,66 ms | 25,02 ms | 33,32 ms |
| [B](evidence/firefox-pan/firefox-scale-B.json) | 91 | 24,24 ms | 165,82 ms | 391,58 ms |
| [C](evidence/firefox-pan/firefox-scale-C.json) | 111 | 8,68 ms | 33,18 ms | 50,54 ms |
| [D](evidence/firefox-pan/firefox-scale-D.json) | 115 | 8,36 ms | 25,56 ms | 40,84 ms |

Un [perfil adicional](evidence/firefox-pan/cold.json) registró p95 de 74,8 ms en el primer gesto, 9,04 ms en reposo, 64,32 ms al volver, 9,28 ms en reposo y 16,74 ms al repetir. Los [marcadores de Gecko](evidence/firefox-pan/cold-markers.json) del primer gesto incluyen una recolección menor de 39,1 ms, una tarea de 50,6 ms y un p95 de 6,6 ms en `ViewManagerFlush`. Esos intervalos pueden solaparse y no explican todos los cuadros lentos. En [dos pasadas en orden inverso](evidence/firefox-pan/css-control.json) ni `will-change: transform` sobre el mundo ni retirar la rejilla o el desenfoque cumplieron ambas veces. Las variantes solo se inyectaron en el laboratorio.

El primer gesto de las dos series directas, sin aperturas previas ni exportación, dio 16,68 y 58,32 ms de p95. El arranque irregular también puede aparecer en una pestaña limpia. Para aislar el coste pendiente, comparar en un equipo sin compilaciones simultáneas el mismo gesto en pestañas nuevas tras cero y cuatro aperturas, alternando el orden. Registrar la entrega del evento, la actualización de cámara y el compositor de Firefox. La diferencia entre el tiempo de presentación de la pestaña y el de los cuadros impide atribuir el resto a React o al compositor con este perfil.

**Fidelidad.** El [control de Firefox](evidence/firefox-pan/firefox-minimap-2.json) y el [de WebKit](evidence/firefox-pan/webkit-minimap-2.json) se ejecutaron a DPR 1 y 2. Las 5.000 cajas se dibujaron sin repetir el lote durante el paneo, zoom y navegación por clic. Con la cámara fuera del contenido, el clic en el margen tuvo menos de 0,05 px de error. Se comprobó el cambio de tema, la edición de una raíz por RPC y su deshacer, plegado por teclado, ocultación y recuperación por ancho, pérdida simulada del contexto y navegación SVG. [Mapa oscuro](evidence/firefox-pan/map-2.png) · [Claro](evidence/firefox-pan/other-2.png) · [Respaldo SVG](evidence/firefox-pan/svg-2.png).

En WebKit el tirador inferior derecho recibió el gesto con mapa abierto y plegado en las dos densidades. El desfase final quedó en 0,35 px. En Firefox los controles de edición, selección, recorte, fuente tardía y scroll conservaron el resultado a ambas densidades. Las [seis exportaciones de f1860](evidence/firefox-pan/firefox-exports-1.json) coincidieron al decodificar los píxeles. Mover una ventana real entre dos monitores queda fuera del banco sin ventana.

**Apertura con la corrección aplicada.** En los [20 pares nuevos](evidence/firefox-pan/tasks.json), la vista compacta redujo la mediana del máximo de tarea un 69,4 % y ganó los 20 pares. Las dos modalidades conservaron 3.040 raíces y 27.360 filas de texto. Los 80 controles de calibración se mantuvieron dentro de la tolerancia de 15 ms, con un desfase máximo de 10,89 ms. La carga del equipo fue especialmente alta durante esta ejecución. Comparar las modalidades del mismo ensayo. El tiempo absoluto de apertura depende de la máquina y de su carga.

| Firefox 159.0, cámara al 5 % | Individual | Compacta |
|---|---:|---:|
| Mediana del máximo por apertura | 3.026,81 ms | 927,33 ms |
| p95 de los máximos | 4.749,13 ms | 1.321,59 ms |
| Peor tarea | 5.567,82 ms | 1.358,68 ms |
| Elementos bajo el mundo | 30.400 | 6.080 |

**Alcance y pruebas.** [Huellas y resultados](evidence/firefox-pan/checks.json) de dos copias locales sobre `0e8d2310`, producción web sin ventana. Compilación, TypeScript, 24 pruebas focalizadas, ESLint y comprobación de espacios correctos. Suite completa con cuatro procesos de prueba en paralelo, 6.355 aprobadas, 59 omitidas y cero fallos. Permanecen las advertencias de importación de fuentes y dependencia `variables` del lienzo. La revisión independiente de OpenAI detectó las carencias de cobertura de tinta y cambio de densidad. Se añadió la comprobación gráfica y se renueva la consulta de resolución al cambiar el DPR. No se ejecutaron los bancos originales que arrancan Chrome ni la aplicación Electron. La validación usa documentos de prueba, sin proveedores.

## Medición anterior a la corrección

29 de diciembre de 2026 · [Criterios](sessions/S16.md) · [Resultados y alertas](evidence/s16/summary.json) · [Repetición](benchmarks/s16/README.md) · [Entorno y huellas](evidence/s16/checks.json)

**La vista compacta cumplió el objetivo de apertura.** Redujo un 69,9 % la mediana de la tarea más larga y un 80 % los elementos montados. Los 20 pares favorecieron a la vista compacta. En esta primera medición el paneo superaba el presupuesto en Firefox. WebKit sí lo cumplía.

## Tareas nativas

| Medición en Firefox | Individual | Compacta | Objetivo |
|---|---:|---:|---|
| Mediana del máximo de tarea por apertura | 1.594,3 ms | 479,5 ms | Reducir ≥40 % |
| p95 de esos máximos | 2.601,3 ms | 709,2 ms | Informativo |
| Peor tarea | 2.732,9 ms | 1.139,9 ms | Informativo |
| Elementos DOM bajo el mundo | 30.400 | 6.080 | Reducir ≥50 % |
| Raíces montadas | 3.040 | 3.040 | Conservar geometría |
| Filas de texto montadas | 27.360 | 27.360 | Conservar contenido |

La tarea máxima mediana de 479,5 ms todavía supone una pausa perceptible. Es la duración de una tarea individual. No es el tiempo total de apertura ni equivale al [intervalo entre cuadros de la medición anterior](FOLLOWUP.md#s16).

**Método.** Se utilizó el mismo build de producción local sobre `0e8d2310`, con y sin `jav.overviewDetail`, en Firefox 159.0 sin ventana, en un Apple M5 con macOS 27.0.1. Cada apertura creó un proceso nuevo. Se descartó un par de calentamiento y se alternó el orden en los siguientes 20 pares. El documento tenía 5.000 tarjetas de nueve textos cada una. Se mantuvieron cámara al 5 %, viewport del lienzo de 778 × 832 px y ventana de 1440 × 900. La medición incluye el inicio del editor y la estabilización del árbol. No se compararon dos binarios históricos.

El perfilador de Gecko emitió [318 intervalos nativos](evidence/s16/tasks.json) en 40 hilos principales de pestaña identificados por URL, ventana y marcas locales. Se tomó el mayor intervalo activo completo de cada apertura. Un intervalo de 241,3 ms cruzó la marca final de una apertura. Excluirlo no cambia su máximo de 709,2 ms. No hubo intervalos ociosos en la muestra. La mediana es el promedio de los dos valores centrales y el p95 usa rango más cercano.

Cada perfil contiene además dos controles de duración de 80 y 140 ms separados por una pausa y posteriores a la apertura. Las 80 comprobaciones concordaron con el reloj de la página con una diferencia máxima de 5,21 ms. Los controles no cuentan en las cifras de apertura. Se conservaron los intervalos de interés y se descartaron los perfiles completos.

La máquina compartida registró carga variable. La mediana de la primera mitad y la segunda fue de 1.327 a 2.079 ms en modo individual y de 369 a 519 ms en modo compacto. Es más fiable la comparación alternada que extrapolar los tiempos absolutos a otra máquina.

## Fidelidad visual

A [DPR 1](evidence/s16/firefox-overview-1.json) y [DPR 2](evidence/s16/firefox-overview-2.json) coincidieron las selecciones de texto, rectángulo, hoja rotada y vector, la entrada a edición, el recorte y el scroll de 200 px. Las cajas de glifos coincidieron sin desfase y los píxeles fueron idénticos antes y después de cargar la fuente local. Las capturas de los nodos de prueba, incluido el destino remoto, coincidieron en ambas modalidades. Esta matriz funcional usa una escena menor. La prueba de scroll despacha un evento de rueda con modificador.

En el documento de 50.000 nodos, el [primer control](evidence/s16/firefox-scale-1.json) devolvió dos huellas de archivo diferentes. Se repitió la captura de la misma raíz f1860 tres veces por modo. Las [seis imágenes decodificadas](evidence/s16/firefox-exports-1.json) compartieron la misma huella RGBA, 240 × 200 y 1.800 píxeles con tinta según el umbral del banco. La diferencia de los PNG reproducidos se localizó en el bloque auxiliar `deBG`. Se conservan las muestras [individual](evidence/s16/root-false.png) y [compacta](evidence/s16/root-true.png).

## Paneo al 100 %

Cada serie de 20 gestos recorre 420 px por gesto, alternando el sentido, con 60 eventos de rueda. Los intervalos pertenecen al reloj de animación del navegador y se agrupan por serie, nunca entre motores. Se incluyó el primer gesto. El objetivo es p95 ≤20 ms.

| Serie con minimapa visible | Intervalos | p50 | p95 | Peor |
|---|---:|---:|---:|---:|
| [WebKit 27.2](evidence/s16/webkit-pan.json) | 1.935 | 17,0 ms | 18,0 ms | 61,0 ms |
| [Firefox A](evidence/s16/firefox-pan-a.json) | 2.375 | 8,34 ms | 32,86 ms | 166,0 ms |
| [Firefox B](evidence/s16/firefox-pan-b.json) | 2.533 | 8,36 ms | 33,34 ms | 141,68 ms |
| [Firefox con la opción desactivada](evidence/s16/firefox-pan-off.json) | 2.690 | 9,15 ms | 50,38 ms | 225,62 ms |

En el [diagnóstico alternado del minimapa](evidence/s16/minimap-control.json) el p95 fue de 25,74 ms con el mapa visible y 17,04 ms oculto. El minimapa merece un perfil específico. La carga externa varió, y estos datos no aíslan el coste de sus rectángulos frente al desenfoque, el render del lienzo o la composición. A zoom normal se usan las capas individuales en ambas modalidades. Desactivar la opción de vista lejana no resolvió el problema.

En copias temporales se probaron aislamiento CSS, agrupación de rectángulos en un trazado y dibujo en canvas. No cumplieron de manera fiable el objetivo y se descartaron. Se detuvo un piloto de transformación del mapa y otro de rueda sintética durante periodos de saturación del equipo. No se usaron para la aceptación. No se ocultó el minimapa para obtener una cifra de aprobación.

## Decisión inicial antes del perfil del minimapa

Se mantiene la vista compacta. No hay cambios del producto en esta medición. La [verificación](benchmarks/s16/verify.mjs) pasa apertura, contenido, paridad y paneo de referencia en WebKit. Devuelve 1 por paneo en Firefox. Antes de cambiar la implementación del minimapa conviene repetir en una máquina sin cargas de compilación externas y atribuir el tiempo del gesto entre trabajo del editor, estilos y composición gráfica. El control debe mantener el minimapa visible y comprobar tanto el desplazamiento como el hit del mapa.

No se abrió Chrome ni Electron. No se modificaron documentos del usuario, dependencias del proyecto, preferencias personales ni modelos de la aplicación. El servidor y los perfiles de prueba fueron temporales. La prueba de Firefox usó el aislamiento propio de su renderer. No se acredita aquí el rendimiento de una aplicación nativa ni la experiencia de una ventana en primer plano.
