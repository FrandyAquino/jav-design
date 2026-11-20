# Rendimiento de Jav Design

Código guardado en `44ec3f0`. Trabajo local sobre `optimize/app-performance`, desde `05ba2e0be933eb527ec315dad5870fe879455e70`. Coordinación con ocho subagentes OpenAI: canvas, paneles, dominio/servidor, carga/importación/exportación, dos revisores de corrección, un revisor de pruebas/evidencia y auditoría de suscripciones del renderer. No se modificaron documentos ni assets del usuario, dependencias, permisos o límites de bundle.

## Cambios

- **Edición y MCP:** clonación con menos objetos temporales; validación de estados eliminados recorre el documento de forma lineal en lugar de buscar dos veces por cada nodo del lote. Conserva atomicidad, aislamiento, validadores y orden de avisos.
- **Canvas:** proyección responsive estable durante pan/zoom, índice de raíces del overlay reutilizado y pan con puntero sin dos lecturas de layout innecesarias por evento. La decisión geométrica del culling se reutiliza mientras no cambian sus dependencias. Los observadores se reconectan al reemplazar el canvas de una página, corrigiendo overlays que no detectaban contenido diferido.
- **Capas y chat:** búsquedas de foco lineales y resolución de nombres por snapshot del documento, evitando repetirla durante cámara/hover/streaming. Renombrar, borrar, undo y overrides de instancias invalidan correctamente.
- **Shell:** App observa si hay documento, no cada edición; el indicador de zoom se actualiza sin volver a renderizar toda la barra superior.
- **Carga inicial:** Librerías y las plantillas de Nuevo documento se descargan al abrirlas. Helpers ligeros de geometría/temas se separan del catálogo completo, preservando exports existentes. El estado de carga conserva el foco y evita atajos accidentales del canvas.

## Resultados confirmados

Menor es mejor. Tiempos como mediana; no se suman porcentajes entre cargas.

| Carga | Antes | Después | Reducción |
|---|---:|---:|---:|
| JS inicial gzip (bytes) | 653,258 | 464,295 | 28.9% |
| Clonar 10.000 nodos (ms) | 3.763 | 1.479 | 60.7% |
| Editar una capa entre 10.000 (ms) | 8.365 | 5.299 | 36.7% |
| Lote de 40 ediciones (ms) | 14.301 | 6.428 | 55.0% |
| Insertar 2.000 nodos en documento de 10.000 (ms) | 147.785 | 9.420 | 93.6% |
| Pan responsive, 1.000 descendientes y 120 eventos (ms CPU) | 927.536 | 305.719 | 67.0% |

Dominio: quince pares alternados por carga. El candidato fue más rápido en 15/15 pares de clonado, lotes e inserción; 13/15 de edición única. Responsive: tres ejecuciones por versión, rango 901.8–1066.8 ms antes y 269.4–542.5 ms después. Todos los candidatos quedan por debajo del mínimo anterior; se verificó movimiento real, zoom y contenido. El tiempo de frame sigue ligado a RAF: no se declara una mejora equivalente de FPS.

Capas/chat, nueve muestras alternadas en el mismo proceso:

| Carga pura | Antes (ms) | Después (ms) |
|---|---:|---:|
| Foco con 20.000 filas y 1.000 selecciones externas | 17.258 | 0.399 |
| Foco tras retirada masiva de filas | 161.018 | 0.730 |
| 50 chips × 20 actualizaciones ajenas al documento | 55.442 | 0.023 |

Estas últimas cifras miden funciones y selectores calientes, no el render completo del panel. No hubo un conjunto independiente de benchmarks para extrapolar las ganancias; los controles de corrección cubren cargas distintas.

## Protocolo y evidencia

Documentos sintéticos; Chrome, servidores, perfiles y carpetas temporales aislados. Los benchmarks no abren documentos reales ni llaman a proveedores IA. Se conservan los JSON de resultados bajo `evidence/` y scripts reproducibles en `scripts/benchmark-{core,editor,canvas}-perf.ts`, `scripts/benchmark-renderer.ts` y `scripts/check-loading-perf.ts`.

Las primeras mediciones separadas mostraron variación apreciable de la máquina. La confirmación del dominio usa el código original extraído del commit base y el candidato en el mismo proceso, alternando el orden, con tres pares de calentamiento y quince pares medidos. El editor compara algoritmos anteriores y actuales en el mismo proceso con nueve muestras. Los escenarios de navegador conservan igual número de nodos/eventos y verifican el resultado visual además del tiempo CPU. Las cifras de estos escenarios no equivalen a una mejora global de FPS.

## Revisión y decisiones

Dos revisores independientes comprobaron semántica, contratos públicos, invalidación, foco y cierre asíncrono. Una revisión adicional detectó que condicionar el efecto de medición del culling podía ignorar raíces de tablas cargadas por Suspense: se retiró esa parte antes del resultado final. Se mantuvo la medición tras cada render y se eliminó la comparación adicional de conjuntos que ya no era necesaria.

## Cobertura y límites

Se inspeccionaron canvas/gestos/culling, capas/inspector/chat, tablas/gráficos, responsive, Motion/prototipos, handoff, comentarios/presencia/equipos, operaciones/validación, sincronización/historial, importación/exportación y arranque Electron. Las mejoras compartidas benefician varias features; no se afirma haber eliminado todo cuello de botella.

Pendientes identificados, sin ganancia medida ni modificación especulativa:

- Cada NodeView sigue suscrito al documento completo. Una edición puede despertar nodos no cambiados; separar recursos visuales requiere preservar dependencias de componentes, slots, variables y temas.
- El culling opera por raíces: un único frame enorme conserva todos sus descendientes montados.
- Presencia de equipos y overlay Dev tienen oportunidades de reducir trabajo ante streaming/cámara, pendientes de perfil específico.
- Google Fonts mantiene importaciones iniciales indirectas. Importación Figma ya usa Worker; exportaciones y codecs ya tienen diferidos y límites que se conservaron.

No se midió ni se empaquetó una nueva aplicación Electron nativa, ni se certificaron otras plataformas. El `dist` local se reconstruyó. No hay push ni despliegue.

## Experimento descartado y coste pendiente

El pan no responsive de 10.000 nodos no mostró una mejora concluyente en tres pares de versiones completas: mediana 769,2 → 795,1 ms CPU, con rangos solapados. No se declara resuelto. Una caché adicional de etiquetas redujo las lecturas DOM de 30.180 a 180, pero sus pares CPU fueron 968,19→861,52; 988,82→899,30; 825,58→1.001,74 ms. La media solo mejoró 0,7% y el tercer par empeoró 21,3%: se rechazó y retiró toda esa caché, su helper y los cambios del observador asociados a esa caché. Se conservan scripts diagnósticos para continuar con evidencia.

La primera comparación responsive se reemplazó por una nueva medición de ambas versiones tras añadir guardas contra un pan inoperante. Los JSON confirmados reflejan el mismo protocolo en ambos lados.

## Validación final

- `npm run typecheck`: aprobado, incluidos todos los scripts nuevos.
- Suite completa: **4.211 aprobadas, 0 fallos, 0 omitidas**, con `npx tsx --test --test-concurrency=4 'tests/**/*.test.ts'` (177 s). Las dos ejecuciones con concurrencia predeterminada terminaron 4.209/4.210: fallaron plazos de arranque de procesos distintos (CLI SIGTERM y transporte HTTP). No se modificaron esos tests ni sus expectativas.
- Se verificó la restauración exacta del producto tras retirar la caché de etiquetas. Después se aisló y corrigió el fallo de ciclo de vida del observador, y se volvió a ejecutar la validación completa. Los scripts diagnósticos pasan typecheck.
- `check-bundle.ts --json`: aprobado con los límites originales. `npm run build` reconstruyó `dist` después de retirar el experimento.
- Virtualización/capturas: **50/50**, repetidas sobre el build final, con geometría, fuentes, componentes, scroll, materialización y comparación por píxeles de PNG/JPEG/WebP/PDF.
- `ui-shots`: **9 escenarios**, repetidos sobre el build final, sin errores JS ni aserciones fallidas: responsive, teclado/búsqueda de capas, chat, librerías/iconos/vacío, nuevo documento y desconexión. Capturas inspeccionadas en `.factory/shots/app-performance-delivery/`.
- Primera descarga diferida: foco, atajos, Escape, reapertura, plantillas y librerías verificados con la petición del chunk detenida.
- Tres revisores OpenAI independientes: corrección general/carga, canvas y pruebas/evidencia. El fallo de validez del benchmark (pan potencialmente inoperante) se corrigió con comprobaciones de desplazamiento, zoom y contenido.

## Estado de entrega

Se cierra esta ronda con las mejoras medidas conservadas y los experimentos sin evidencia suficiente retirados. Ocho subagentes, con hasta tres trabajando en paralelo más el coordinador. Sin servicios IA externos llamados por las pruebas ni nuevas dependencias. El coste de tokens de los agentes no está disponible; no se estima un importe USD.

La evidencia seleccionada está en `evidence/`; el registro de trabajo y las referencias originales permanecen en `.context/compound-engineering/ce-optimize/app-performance/`. Las limitaciones anteriores siguen abiertas; no se presenta el proyecto como universalmente optimizado.

## Corrección de observadores reproducida en la versión original

El diagnóstico encontró tres raíces montadas pero solo dos etiquetas: faltaba la tabla que terminaba de cargar después. También se reprodujo usando el editor original del commit base. El observador seguía conectado al elemento de mundo sustituido al abrir/cambiar página.

La corrección mantiene las mediciones DOM originales: observa el reemplazo directo del mundo, reconecta MutationObserver/ResizeObserver y scroll al elemento vigente, invalida al cambiar página y retira listeners del mundo anterior. No conserva la caché de etiquetas descartada ni parsing de estilos. Una nueva regresión unitaria cubre mundo vacío/reemplazo, aparición diferida y limpieza; 20 controles del navegador verifican posiciones, página/documento, responsive y coordenadas grandes. Los eventos font/load/scroll sintéticos de ese diagnóstico comprueban cableado de invalidación, no carga real de fuentes o imágenes.

La corrección del observador también se verificó visualmente en el contorno de selección al regresar de responsive: el contorno vuelve a coincidir con el texto renderizado.
