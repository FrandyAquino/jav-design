# Chrome, herramientas y chat · refinamiento de marca

Encargo del 28 de noviembre de 2026. El usuario pidió reducir la barra de herramientas, equilibrar la información, pulir el chat y sus desplegables, incorporar glassmorphism y reemplazar el logo. Esta dirección sustituye la restricción anterior contra blur y el acento azul; conserva las funciones y contratos del refactor Arc.

## Decisiones implementadas

- Carbón y grises neutros con coral/ámbar del nuevo logo. Acento textual específico por tema; relleno de controles `#c04a28`, con contraste calculado de 4.94:1 para texto blanco. El color nunca sustituye etiquetas/estados.
- Vidrio: opacidad 92–93% en superficies pequeñas y 98% en menús para que el texto subyacente no compita. Blur estático de 16 px solo en rail/popovers/minimapa; sin filtros en canvas, paneles grandes, mensajes, compositor ni scrim modal. Fallback sólido con reduced-transparency y forced-colors. No animación de blur.
- Nueve accesos principales en el rail: selección, frame, formas, dibujo, texto, imagen, insertar contenido, navegación y agentes. Los grupos conservan todas las acciones y atajos, muestran su herramienta activa y no cancelan dibujo al abrirse. Pizarra conserva salida explícita y exclusiones. El menú de imagen permanece montado para no perder sus diálogos.
- Header: navegación/documento, edición, autoría y entrega tienen separación óptica. Pestañas con indicador fino y un solo contenido pesado montado. Inicio y ajustes comparten materiales y jerarquía; propiedades y rotación usan el mismo campo de 30 px.
- Chat: configuración del próximo mensaje arriba, prompt al centro y acciones abajo. Permisos/plan están en Opciones; modo y modelo siguen visibles. Modelo buscable, esfuerzo independiente, detalles avanzados plegables y cierre al elegir. Conversación separada de Chat/Equipo/Actividad. Sin cambios de transporte, ledger, cola o permisos del servidor.
- Marca nueva en header, Inicio, chat, conexión, favicon/touch y fuente de iconos nativos. Procedencia y tamaños en `assets/brand/README.md`.

## Correcciones durante la revisión

La revisión independiente identificó pérdida de foco al elegir modelo/herramienta con el ratón. Se reprodujo: tras cerrar, el foco caía en BODY y Tab avanzaba a Inicio. El cierre explícito ahora devuelve foco al disparador si el foco sigue en el menú; el cierre por clic fuera conserva su destino, y el handoff a otro diálogo conserva su política. La regresión usa entrada CDP real y comprueba que Tab sigue hacia Esfuerzo/Frame. Se conservan las pruebas de Escape anidado y proveedores API.

Una captura detectó exceso de transparencia detrás de las opciones del mensaje: el menú pasó a 98% de opacidad. El recorrido de formas detectó contacto entre menú lateral y rail; su offset pasó a 12 px para respetar el padding del control y la entrada de la animación, manteniendo la comprobación geométrica.

## Evidencia

Artefactos aislados bajo `.factory/chrome-polish/`. No usar la build de Vite dev para atribuir mejoras de rendimiento a estos cambios; `before-dist` conserva el editor anterior. Los resultados finales se añaden después de ejecutarlos. No se publicaron cambios ni se modificaron documentos del usuario como fixtures.

Límites: las pruebas locales no acreditan toda combinación de features, proveedores remotos, lector de pantalla humano, Windows/Linux, ni la desaparición de una pausa extrema que no se ha reproducido.


### Recorridos ya ejecutados

- `chat/shots/report.json`: 13 estados de chat/modelo/esfuerzo/permisos/plan/lectura/320px, sin errores JS ni assertions fallidas.
- `chat/pointer-focus-green.log`: ledger, cola, adjuntos, rechazo/timeout sin replay, galería, foco API, Escape anidado y elección real por puntero pasan. El recibo rojo `model-pointer-focus-red.json` se conserva.
- `shell/report.json`: 14 estados, un fallo geométrico en Formas. `final-shell/report.json`: siete estados repetidos tras la corrección, todos pasan; incluye selección por puntero→foco→Tab, claro/oscuro, reduced motion, Home, edición/undo/cámara y conservación del documento. Los otros siete estados del primer run (ajustes/capas/dibujo) pasaron.
- Los nombres y atajos de cada acción agrupada se comprueban mediante menús reales. Las pruebas no exigen mantener la distribución antigua; sí que las funciones sigan alcanzables y sus efectos se conserven.

### Rendimiento acotado

Cuatro ejecuciones seriales **A/B/B/A**, builds congeladas, fixture idéntico solicitado de 1000 nodos, 120 eventos de pan, Chrome158/macOS arm64. Sin builds ni otras pruebas concurrentes. Los archivos `perf-before-{1,2}.json` y `perf-after-{1,2}.json` contienen entorno, huellas, muestras y errores. Todos terminaron sin errores, sin tareas largas durante pan y sin lecturas de geometría en reposo.

CPU TaskDuration del caso pan (ms): antes `[391.728, 404.277]`, después `[381.640, 388.846]`. Pan con zoom: antes `[382.583, 388.088]`, después `[350.224, 335.435]`. Son dos muestras por build: no acreditan percentiles ni una mejora universal. El headless no certifica coste GPU o gestos físicos en Electron. No se desactivó StrictMode ni se cambió renderer/culling para obtener estas cifras.


### Streaming y cierre

Un par adicional antes/después con seis hilos de 400 items, 60 eventos y 1000 nodos conserva historial, borrador, cola, estado y presencia. CPU del caso activo: 416.57→455.03ms (+38.46ms por 60eventos); escritura 393.03→397.57ms; combinado 546.49→550.64ms. Es una muestra por build y no demuestra significancia ni mejora: se conserva el incremento observado. Los archivos `perf-chat-before.json` y `perf-chat-after.json` incluyen los vectores de latencia hasta RAF, configuración y runtime. No representan latencia del proveedor ni INP.

- Typecheck aprobado; suite completa **4353/4353**, sin omisiones. Después se ajustó únicamente CSS de foco/reduced-transparency y se repitieron shell/temas sobre build fresca, además de typecheck para el helper actualizado.
- **27 estados UI efectivos aprobados**, con recibos por estado en `acceptance.json`; logs fallidos originales conservados.
- **13 contratos de diálogo** aprobados. El cierre por clic fuera y el handoff de foco a formularios siguen comprobados.
- Bundle final **565963/675840 bytes gzip**, sin elevar límite ni añadir dependencias.
- Paquete macOS arm64 reconstruido y firmado ad hoc; smoke nativo aprueba inicio, archivos, segunda instancia, exportaciones, descarga, cierre/persistencia y 0 huérfanos. El icono ICNS empaquetado coincide píxel a píxel con el PNG 1024 generado. No publicación/notarización.
- Revisión visual independiente de 12 capturas sin P1/P2. El foco parcialmente recortado de las pestañas se corrigió con outline interior y se revisó en el shell final. El fallback de transparencia tuvo un fallo real de precedencia CSS: se corrigió cambiando los tokens de material en la media query; el retest comprueba blur ausente y alfa 255.
- El primer intento de capturas en 5060 fue rechazado por `fetch` como `bad port` (SIP); se usó 5070 y se corrigieron los comandos documentados. No fue un fallo del servidor de Jav.

Dev queda visible en http://localhost:5173 con Agente abierto. Sin commit ni despliegue. Las limitaciones de lector de pantalla, gestos físicos y certificación de otras plataformas permanecen explícitas; no se afirma perfección ni rendimiento universal.
