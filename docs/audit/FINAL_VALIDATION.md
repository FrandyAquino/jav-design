# Validación final de Jav Design · 24 y 26 de diciembre de 2026

Este informe conserva la medición anterior. El [seguimiento del 29 de diciembre](FOLLOWUP.md) registra las correcciones, resultados y límites vigentes.

**Se verificaron 6 de las 13 sesiones pendientes en el entorno web local.** Quedan 6 en revisión y S12 bloqueada por falta de acceso a la API. Con las seis sesiones verificadas anteriormente, el programa suma 12 de 19 verificadas. No se modificó el producto durante la validación.

[Registro](SESSION_TRACKER.md) · [Métricas y alertas](evidence/final/summary.json) · [Huellas](evidence/final/checks.json) · [Repetición](benchmarks/final/README.md)

## Decisión de producto

Primero corregiría la pérdida de ubicación e identidad de los agentes y la demora después de elegir un proyecto. El servidor entregó los eventos en los ensayos locales. Lo que se ve en el lienzo depende también de cuándo hay geometría disponible y de si cabe la etiqueta.

1. **S11 y S18.** Los cinco contornos de los trabajadores aparecen, pero en la escena con cinco secciones no se ve ninguno de los nombres sobre el lienzo. Al restaurar la ventana, la superficie de presencia llega a medir 0 px de alto. Reproducir en la plataforma de destino y revisar el tamaño del viewport y las reglas de colocación. Si no caben cinco nombres, una lista fuera del diseño con enlaces al destino puede conservar la asociación real.
2. **S13.** Al cambiar a una raíz distinta, el conjunto nuevo de participantes puede excluir la geometría anterior antes de que se mida la nueva. Comprobar el orden de proyección y medida, y publicar la ubicación nueva en el mismo cuadro cuando ya esté montada. Nunca prolongar un escaneo terminado para cubrir el intervalo.
3. **S06.** Inicio aparece antes, pero la primera edición de un proyecto denso todavía exige unos dos segundos de espera después del clic. Perfilar montaje, fuentes y preparación del primer viewport. Proteger la entrada fría y la conservación del borrador.
4. **S09.** Aislar el origen de las diferencias tipográficas con la ruta canónica y explicar cada invalidación de caché. Las diferencias también estaban presentes en la referencia.
5. **S17.** El lazo es un candidato medible para eliminar lecturas repetidas dentro de la misma pasada de Overlay. Una prueba futura debe demostrar ahorro de CPU y precisión antes de incorporar una caché.

## Alcance

Apple M5, macOS 27.0.1 arm64, Node 24.22.2, compilaciones de producción, Playwright Core 1.65.0 y WebKit 27.2 sin ventana. Viewport de 1440 × 900 salvo indicación. La web se ejecutó en servidores de loopback con documentos, directorios privados y perfiles temporales. Se bloquearon Chrome, Chromium, Electron, el acceso al directorio de llaveros del usuario y los lanzamientos de CLI de modelos. La app no hizo llamadas de inferencia. No se instalaron dependencias ni se modificaron preferencias personales.

Candidato sobre `0e8d2310` con la ola 7 y los cambios locales de capas que ya existían. La referencia `9ef09633` de Inicio y del compositor precede a varias modificaciones. Es una comparación entre versiones, no una atribución causal a un único cambio. Para vista lejana se comparó el mismo build con el interruptor de detalle desactivado y activado. Las muestras del 26 completan las del 24 en la misma copia de producto. Los resultados distinguen WebSocket, DOM, intervalos entre cuadros y píxeles. Un cambio del DOM puede no llegar a una pintura física.

Medianas convencionales, p95 por rango más cercano. Los bancos se ejecutaron por separado. Las pruebas que observaron respuestas efectivas del servidor usaron entradas sintéticas. Las de tarjeta y revisor usaron eventos de transporte simulados. El [verificador](benchmarks/final/verify.mjs) devuelve **1** ante cinco áreas sin conformidad plena. Las siete entradas de alerta incluyen dos densidades de S18, dos controles de S09 y una capacidad de medición ausente en WebKit. Las validaciones manuales o de proveedor se registran aparte.

## S03

**VERIFIED local.** Se conservaron los [57 controles funcionales de la ola 1](WAVE_1_RESULTS.md#s03--interacción). Tres gestos por combinación de densidad y minimapa, 60 movimientos por gesto. El tirador sureste recibió el puntero y se guardó el cambio en las 12 pruebas, con error final de 0,35 px. El p95 de los intervalos agrupados por condición cumple ≤20 ms. El primer gesto a DPR 1 con mapa abierto dio 23 ms de p95. La agrupación no descarta tirones puntuales ni garantiza 60 FPS sostenidos.

| DPR y mapa | Cuadros | p50 / p95 / máximo en ms | p95 por gesto |
|---|---:|---:|---|
| 1 abierto | 165 | 17 / 20 / 58 | 23, 19, 19 |
| 1 cerrado | 152 | 17 / 19 / 87 | 20, 18, 19 |
| 2 abierto | 138 | 17 / 19 / 22 | 19, 18, 18 |
| 2 cerrado | 135 | 17 / 19 / 20 | 20, 18, 18 |

[Primera pasada](evidence/final/resize-1-run1.json) · [DPR 2](evidence/final/resize-2.json). Los tres ensayos por densidad se conservan en la carpeta de evidencia.

## S06

**VERIFIED web local.** [Inicio](evidence/final/home-1.json) y [destino seleccionable](evidence/final/entry-1.json), dos series independientes de 20 pares alternos con 13.335 nodos y un calentamiento por versión excluido. La primera mide un botón de proyecto habilitado y accesible al puntero, la CPU acumulada de su nuevo proceso WebContent en ese momento y el montaje tras abrir. La segunda hace clic al detectarlo, comprueba altura positiva y pertenencia del punto a la raíz, pulsa y espera un tirador. El reloj del segundo ensayo se detiene en el primer punto seleccionable. El clic de comprobación queda fuera del tiempo.

| Medición en ms | Referencia p50 / p95 | Candidato p50 / p95 |
|---|---:|---:|
| Respuesta HTML a Inicio | 2.543 / 3.547 | 416,5 / 513 |
| CPU acumulada de WebContent | 3.230 / 4.240 | 300 / 410 |
| Clic a montaje del editor | 451 / 667 | 2.423 / 3.046 |
| Clic a raíz seleccionable | 446 / 512 | 2.045 / 2.516 |
| Respuesta HTML a raíz seleccionable | 2.659 / 3.513 | 2.452,5 / 2.942 |

El candidato confirmó 20/20 selecciones. En la referencia un intento no obtuvo el punto a tiempo. Se conserva al final del orden, sin inventar una duración. El p95 es el 19.º valor en ambas versiones. El candidato redujo 90,7 % la mediana de CPU previa y 16,3 % el p95 combinado hasta el destino. La CPU corresponde al proceso aislado e incluye arranque del renderer. En el [control del puente](evidence/final/bridge-1.json), Inicio frío mantuvo cero nodos de diseño incluso después de capturar, el PNG coincidió con el del editor y el borrador sobrevivió a volver a Inicio. La apertura de archivo por integración nativa sigue fuera del alcance. [Captura de Inicio](evidence/final/home.png).

## S07

**VERIFIED para identidad y vencimiento.** A la [prueba de dos procesos MCP](WAVE_3_RESULTS.md#s07) se suman dos UUID con el mismo nombre por RPC. En cada densidad se midieron 30 cambios. p95 de recepción a DOM de 32 ms en ambas. Se observaron dos contornos independientes. Al renovar una sesión, venció la otra, y finalmente desaparecieron ambas. En la disposición probada solo cabía un rótulo exterior. La segunda identidad se conservó como texto accesible y en el historial. El problema de descubribilidad se mantiene en S11 y S18. [DPR 1](evidence/final/live-1.json) · [DPR 2](evidence/final/live-2.json) · [Imagen](evidence/final/sessions-1.png).

## S08

**IN_REVIEW.** [30 cambios simulados de equipo](evidence/final/team-1.json) dieron p95 de 17 ms hasta el DOM. Se observaron cinco entregas y cero aprobaciones antes de la aprobación colectiva, foco conservado, fase y ronda en la región de estado, parada y reparto nuevo sin duplicación. El panel de 320 px no desbordó horizontalmente. Falta comprobar el anuncio real con lector de pantalla. No se activó VoiceOver en el equipo del usuario. [Captura](evidence/final/s08-review.png).

## S09

**IN_REVIEW.** Cinco raíces, 525 nodos, 30 pares por versión, dos calentamientos, seis envíos sin captura y cancelación durante codificación. Se interceptó el envío de chat antes de salir y se simuló el acuse. La subida del PNG fue real al servidor temporal. Las escalas 1× y 2× del capturador fueron emuladas, no dos pantallas físicas.

| Métrica en ms | Referencia p50 / p95 | Candidato p50 / p95 |
|---|---:|---:|
| Captura fría | 81,5 / 97 | 99,5 / 111 |
| Repetición | 83,5 / 94 | 5 / 89 |
| Señal de envío | 7 / 13 | 6 / 14 |
| Clic a envío interceptado | 103,5 / 119 | 105 / 135 |

Los 30 pares del candidato conservaron los mismos píxeles que la referencia. El candidato reutilizó 22 de 30 capturas y registró una repetición de 106 ms. Al cancelar mantuvo el borrador y no subió una imagen tardía. El control adicional de paridad entre la ruta rápida y la canónica falló en ambas versiones. Diferencia media absoluta RGBA de 1,740 a 1× y 0,687 a 2×, con máximos de 183 y 161. Las imágenes muestran diferencias en los glifos. Ese control compara las dos rutas entre sí, no decide cuál reproduce mejor la pantalla. Falta contrastar con píxeles del DOM y repetir la matriz completa de tipografías e imágenes. [Base](evidence/final/capture-1-base.json) · [Candidato](evidence/final/capture-1.json) · [Rápida](evidence/final/capture-candidate-1x-cold.png) · [Canónica](evidence/final/capture-candidate-1x-canonical.png).

## S10

**VERIFIED local.** En [30 capturas reales por el puente](evidence/final/bridge-1.json), cada inicio tuvo un cierre único, mismo id y PNG equivalente. El p95 desde la petición local hasta la primera señal recibida fue 2 ms y desde la señal hasta la marca en el DOM 17 ms. El navegador usó el mismo reloj para ambos hitos. Una búsqueda devolvió cinco raíces y la vacía ninguna. El corte eliminó las marcas. En otra prueba se retuvo deliberadamente el resultado para observar el estado activo. Esa espera no forma parte de estas latencias. [Protocolo y cancelación de la ola 4](WAVE_4_RESULTS.md#s10).

## S11

**IN_REVIEW.** Con [cinco participantes simulados](evidence/final/team-1.json) hubo cinco contornos en 34 ms p95, 30 muestras. El seguimiento por teclado centró cada destino, conservó el foco y no devolvió la cámara a su sitio después de un movimiento manual. Se comprobaron lectura, espera, reasignación y parada. [El panel muestra los nombres](evidence/final/s11-follow.png), pero las cinco etiquetas de las secciones quedaron ocultas en el lienzo. En el caso anidado, la propia raíz contenedora ocupa el espacio que busca la etiqueta. Ver [geometría](../../src/editor/features/teams/presenceGeometry.ts) y [reasignación](evidence/final/nested-1.json). La medición cubre presentación. La concurrencia real del runtime se documentó en la [ola 4](WAVE_4_RESULTS.md#s11).

## S12

**BLOCKED para la comparación con OpenAI real.** El presupuesto autorizado es US$2 acumulados y el gasto de la aplicación fue **US$0**. No había una clave de API de texto en el entorno ni un perfil de texto en el directorio privado de Jav. Caducó la solicitud privada. No se usaron credenciales de imágenes, llavero ni sesiones de otros productos. El modo por ámbito continúa optativo.

Se repitieron [30 pares locales por tamaño](evidence/final/context.json) con cinco trabajadores. Con 1.905 nodos el contexto por ámbito aumentó de 16.260 a 45.821 bytes de prompts totales y redujo de 20 a 5 las lecturas de una política sintética. Ningún contexto por ámbito del ensayo superó 6.476 caracteres. La comparación no acredita calidad de diseño ni decisiones de un modelo.

Se prepararon [20 pares para el proveedor](benchmarks/final/context.mjs) y se validaron los 40 casos sin enviar solicitudes. Un doble local de consumo máximo confirmó que el controlador rechaza la séptima petición tras reservar US$1,8135 ficticios. El banco usa las tarifas estándar de [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) y reserva una solicitud completa antes de ejecutarla. Verifica una propuesta de espaciado, uso de una herramienta acotada y validez de operaciones con el modelo. Incluso cuando se ejecute, para activar el modo por defecto seguirá haciendo falta una evaluación visual de entregas representativas.

## S13

**IN_REVIEW.** En [25 ráfagas de 25 lecturas](evidence/final/burst-1.json), 625 cierres distintos dentro de sus respectivas ráfagas, secuencias completas y p95 de 25 ms desde el último cierre hasta el contorno final. El destino final fue exclusivo de cada ráfaga y alternó entre f10 y f11. El historial saturado conservó 100 llamadas agrupadas, equivalentes a los 200 eventos recientes. [Localizar](evidence/final/burst-1.png) seleccionó f4 en el control de 25 llamadas. Al reconectar se recuperó el cambio hecho durante el corte, sin reponer la captura cancelada.

Las 25 ráfagas presentaron una muestra de animación sin contorno entre destinos distintos. Con f0 común no hubo pérdida en S18. En otro ensayo de diagnóstico se registraron [dos mutaciones dentro de un mismo intervalo](evidence/final/bridge-1.json). Una notificación DOM no equivale necesariamente a una pintura. Pendiente comprobar la continuidad perceptible y el límite de una actualización visual por cuadro.

## S15

**VERIFIED local.** La [prueba de interfaz](evidence/final/team-1.json) cubrió cero, uno y dos proveedores simulados, elección explícita de Codex, desactivación y reactivación de la revisión, nombre accesible y recuperación de foco. El panel de 320 px no desbordó. En 30 cambios, p95 de 2 ms hasta actualizar el resumen. Las otras opciones que aparecen en la [captura](evidence/final/s15-reviewer.png) son datos simulados. No se ejecutó otro modelo. Se complementa con las [24 combinaciones de la ola 5](WAVE_5_RESULTS.md#s15).

## S16

**IN_REVIEW.** En [20 pares de apertura con 50.000 nodos al 5 %](evidence/final/scale-1.json), el máximo intervalo entre cuadros por corrida pasó de 1.986 a 584,5 ms de mediana. WebKit no ofreció la API Long Tasks. No se puede atribuir ese intervalo a una sola tarea ni acreditar la reducción del 40 % de la tarea más larga.

En 12 corridas sin detalle compacto se montaron 50.000 elementos y en 8 se montaron 30.400 por el recorte de raíces. Con detalle compacto se montaron 10.000 en 20/20. El PNG de f1860 coincidió al exportar en ambos modos. A zoom normal el paneo desplazó 420 px, con 88 intervalos y p95 de 18 ms. Falta verificar la paridad completa de texto, interacción, fuentes tardías y recortes. [Detalle individual](evidence/final/scale-false.png) · [Vista compacta](evidence/final/scale-true.png).

## S17

**VERIFIED por la vía de evidencia de la ficha, sin introducir una caché.** Se atribuyó el 100 % de las [lecturas de cajas](evidence/final/geometry-1.json) a ubicaciones del bundle. Se comprobaron 20 cambios de texto sobre un destino visible y 24 movimientos del lazo. La cámara de texto se verificó con altura positiva y detección del destino bajo el puntero. El editor publicó las 400 raíces correctas. El servidor conserva solo las primeras 200 por el [límite del hub](../../src/server/editor/hub.ts#L115).

| Operación | Lecturas | Repetidas con la misma caja en el grupo |
|---|---:|---:|
| Cambio de texto | 12.129 | 210 (1,73 %) |
| Lazo | 26.126 | 7.655 (29,30 %) |

El [Overlay](../../src/editor/features/canvas/Overlay.tsx) obtiene la caja orientada y vuelve a leer el rectángulo de selección. Después mide las etiquetas. Estas dos rutas acumularon 3.557 repeticiones cada una. El diagnóstico previo de Node no montaba esos consumidores. Una lectura repetida no prueba un recálculo forzado ni un ahorro de CPU equivalente. Antes de optimizar se requieren 20 pares de una alternativa con ≥25 % menos lecturas y ≥10 % menos CPU, control de desfase ≤1 px y regresión p95 ≤5 %.

## S18

**IN_REVIEW.** En las matrices [DPR 1](evidence/final/live-1.json) y [DPR 2](evidence/final/live-2.json) se midieron 20 muestras por tamaño y densidad. El p95 desde la recepción del inicio por WebSocket hasta el conjunto final de contornos y texto de cierre en DOM fue 16/29/33 ms y 16/30/33 ms respectivamente para 1/5/12 destinos. El polígono común se conservó durante toda la alternancia. No se observaron cruces con los títulos entre las dos etiquetas visibles de doce. El modo reducido suprimió la animación y los PNG con y sin presencia fueron idénticos. [Escaneo de doce tarjetas](evidence/final/scan-1.png).

Con [rotación de 27°, desplazamiento de 140 px y ventana de 960 × 600](evidence/final/nested-1.json) se respetó el recorte. Cinco escrituras bajo la misma raíz produjeron un destello. Al restaurar la ventana, tanto a DPR 1 como a [DPR 2](evidence/final/nested-2.json), a los 500 ms el overlay medía 778 × 0 y no había contornos. Tras solicitar una captura al navegador se observaron 778 × 832 y cinco contornos. La prueba inicial con encuadre automático también dio geometría inestable. Se fijó la cámara para aislar el cambio de tamaño. La anomalía se observó en WebKit sin ventana. Falta determinar si afecta a una ventana visible o a otros motores.

## Orden de cierre recomendado

- **Lienzo y presencia.** Reproducir primero la altura cero, luego S11 y S13 con los mismos cinco trabajadores y destinos disjuntos. Evitar dos sesiones editando simultáneamente Overlay y TeamPresenceOverlay.
- **En paralelo.** Investigar S09 en el rasterizador y el compositor. Validar S08 con un lector de pantalla autorizado. Para S16 medir tareas del hilo principal en un entorno que las exponga.
- **Por separado.** S12 requiere acceso a la API. El límite de US$2 se mantiene para toda la comparación. Reconciliar el registro de gasto antes de cualquier reanudación. No activar el contexto alternativo a partir de ensayos sintéticos.
