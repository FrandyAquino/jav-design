# Segunda ola · 19 de diciembre de 2026

Implementación local de S04, S05 y S06 sobre `35f38d9a` y la primera ola sin commit. S04 y S05 partieron de worktrees de T3 con la misma versión de sus archivos asignados. El integrador conservó los cambios de la ola anterior, incluyendo su lógica de guardado al cerrar. Los controles de esta ola usaron Node y carpetas desechables en macOS arm64. Se impidió el lanzamiento de aplicaciones gráficas. No se abrió Chrome ni Electron y no se invocaron modelos reales desde la aplicación.

## S04 · Diagnóstico local

El contrato de `core/agents/diagnosticEvents.ts` distingue inicio del turno, arranque del proveedor, primera respuesta textual, herramientas, mutación confirmada, recibo en el editor y primer cambio editable comprobado. Cada registro valida campos y descarta el contenido adicional. La correlación requiere la misma referencia, hilo, turno, participante, llamada, instancia de documento y revisión. No se calcula tiempo entre relojes independientes. Las trazas se activan explícitamente en los constructores, conservan hasta 200 eventos por acumulador y no se guardan en disco.

La revisión encontró una mezcla posible si el commit precedía al ACK de otro hilo. El primer recibo válido fija la identidad. Se añadieron pruebas de respuestas tardías, turnos intercalados, captura activada y desactivada, cancelación, revisión omitida, expulsión y ausencia de contenido privado.

[Mediciones](evidence/wave2/trace.json) · 40 pares alternados de 200 turnos sintéticos, tras cuatro calentamientos. Tiempo mediano por turno de 0,0048 ms sin traza y 0,0260 ms con ella. El sobrecoste pareado tuvo mediana de 0,0196 ms, p95 de 0,0543 ms y máximo de 0,0591 ms por turno completo. Se cumple el presupuesto de menos de 1 ms mediano por evento en este fixture.

**Límite** · El envío de comprobantes por WebSocket y la observación del frame real corresponden a LIVE-003. Los tiempos sintéticos de las pruebas verifican el contrato. Todavía no se muestra esta métrica de extremo a extremo en la aplicación.

## S05 · Cancelación

Se supervisa cada hijo individual hasta el cierre de sus canales. La gracia POSIX es de 1500 ms. Solo se escala una vez al grupo que aún conserva la identidad del hijo. El plazo de confirmación es de 4000 ms. Si falta la confirmación se avisa y el hilo continúa ocupado. La API conserva AbortController. El límite de inactividad es opcional y está desactivado por defecto. Al cerrar se conserva la cola y se esperan las operaciones pendientes sin cancelar el guardado independiente de S01.

La revisión detectó carreras durante la preparación, la interrupción con cola llena y la publicación tardía de un hilo eliminado. Ahora una orden de parada puede invalidar la lectura del contexto antes del lanzamiento. Una devolución de cola que no se pueda persistir no impide señalar al resto de procesos.

[Ensayos de parada](evidence/wave2/shutdown.json) · Una medición por caso y versión, sin inferencia. El proceso que ignoraba TERM tardó 7202,4 ms en la base, hasta su salida programada, y 1505,7 ms en el candidato. El cooperativo terminó en 9,2 ms en el candidato. El servidor real con CLI de prueba resistente y una segunda petición pendiente cerró en 3315,9 ms, con código 0, sin hijo activo y con la cola pausada. La prueba de cierre con dos fallos de la primera ola mantuvo el guardado de B. Windows y el cambio de PID se probaron con dobles de proceso.

## S06 · Inicio

La conexión y los datos de proyecto siguen disponibles desde el arranque. En la primera entrada a Inicio se omiten las capas, el lienzo interactivo, las herramientas, la cabecera del editor y el inspector. Al entrar al editor se montan y, al volver a Inicio, se conservan inertes. La entrada directa y la del IDE mantienen el lienzo. Para capturas explícitas, la página activa sin mundo visible se prepara en CaptureStage. Se sincronizan las fuentes después de confirmar la revisión y se espera el catálogo dentro del mismo plazo que las hojas.

El integrador adaptó también los servicios de captura y fuentes y la expectativa del arnés de escritorio. Sin esos ajustes, una captura de la página activa exigiría un mundo que ya no existe en Inicio frío. Los arneses de navegador y escritorio quedaron actualizados, sin ejecución.

[Render en Node](evidence/wave2/home.json) · 20 pares de Inicio y editor por árbol, con dos calentamientos y 13.335 nodos sintéticos. React generó 13.335 nodos de diseño en Inicio en la base y cero en el candidato. La ruta directa conservó los 13.335. El tiempo de CPU mediano para componer la estructura inicial pasó de 86,089 a 0,183 ms. Esta comparación usa la reserva de Suspense y excluye el inspector de color, CSS, efectos y pintura.

**Sigue en revisión.** El p95 de CPU de la ruta directa en este ensayo pasó de 145,5 a 178,6 ms, con variación alta. El ensayo no mide la transición de Inicio a un proyecto editable. No se acredita el objetivo combinado de latencia, la conservación visual de borradores, los píxeles del MCP ni el recorrido nativo. No se infiere una ganancia porcentual del producto a partir del render sintético.

## Integración y validación

[Huellas y comprobaciones](evidence/wave2/checks.json). La suite general con bloqueo de navegadores y concurrencia cuatro contó 6118 casos. Pasaron 6059, se omitieron 59 y fallaron cero. Tras la última revisión cambiaron únicamente el runner y sus pruebas. Se ejecutaron de nuevo los controles focalizados de las tres áreas en el árbol final, con 123 aprobados de 123. Los conjuntos se solapan. Typecheck y build pasaron. ESLint focalizado terminó sin errores, con un aviso preexistente de escape redundante en turnDiagnostics. Vite conserva la advertencia de importación dinámica de googleFonts.

La verificación termina en el árbol local. Sin commit, publicación, despliegue ni inicio de la tercera ola.
