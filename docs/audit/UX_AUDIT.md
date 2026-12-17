# Experiencia de producto

## Recorridos observados

Se inspeccionaron pantallas de Chrome con documentos sintéticos y se ejecutaron acciones mediante CDP. Las apreciaciones de claridad y jerarquía son juicio de diseño. Los tiempos y las intersecciones proceden de controles concretos. El modelo mostrado por defecto en una captura de chat es contenido de la interfaz. No se lanzó ese proveedor.

|Recorrido|Evidencia|Evaluación y decisión propuesta|
|---|---|---|
|Inicio, búsqueda y reapertura|[Inicio](evidence/home.png), [44 comprobaciones](evidence/navigation.json). La precarga no suma visita. Hay búsqueda vacía, creación, librerías y apertura con identidad confirmada.|Buena jerarquía entre continuar, buscar y crear. El coste oculto está detrás de la galería. Conservar identidad confirmada, borrador y reversibilidad al diferir el lienzo.|
|Error y carga|Home.tsx:155–215 muestra role=status, alert y reintento controlado. El harness simula rechazo y respuesta incierta. El rechazo conserva el nombre y el resultado incierto evita volver a crear.|Extender esa distinción al estado de agente. No mostrar una operación como fallida si solo se perdió el recibo.|
|Pantalla nueva y paneles|[960 × 600](evidence/header-960.png). Cabecera con cinco controles sin colisiones, laterales de aproximadamente 240 y 340 px. El lienzo restante es estrecho y la barra vertical cubre el inicio de «Crea un frame…».|El test de cabecera no alcanza la ayuda central. Reservar espacio según área útil, mantener accesos por borde y plegar ayuda secundaria antes de tapar el texto.|
|Herramientas, navegación y precisión|[Chat a DPR 2](evidence/chat.png), [hit test](evidence/resize.json). El minimapa visible ocupa la esquina de la selección y recibe el arrastre. Plegado, el mismo gesto sí redimensiona.|Dar prioridad a tiradores y foco sin cambiar la cámara a mitad de gesto. No resolverlo con mayor grosor del borde.|
|Menú contextual y teclado|[17 entradas](evidence/context-menu.json), [submenú Orden](evidence/context-menu-order.png). Se verificaron hover, enviar al fondo, navegación por flechas y Escape local.|Conservar agrupación y semántica de teclado. Los comandos de IA deberían explicar destino y alcance antes de ejecutar.|
|Paleta|[Captura con ⌘K](evidence/palette.png), CommandPalette.tsx:56–105. Se observan 102 acciones, atajos y motivos de opciones no disponibles. Hay guardas IME y limpieza de listener.|Es útil para funciones poco frecuentes. No duplicar todas en cabecera. Verificar búsqueda de personas, acciones y capas con vocabulario real en futura prueba de usuarios.|
|Chat inicial y envío|[Compositor](evidence/chat.png), Composer.tsx:76–91,156–189. Selección visible, sugerencias, selector de modelo y opciones. La preferencia de captura vive en ComposerPlusMenu.tsx:91–104 y la crítica en ModePicker.tsx:92–105.|El alcance efectivo se reparte entre varios lugares. Mostrar junto al envío una síntesis de destinatario, imagen, número de integrantes y revisión. Mantener el borrador recuperable.|
|Generación y seguimiento|[Cinco inserciones](evidence/multi.png), [lecturas](evidence/scan.png). Flashes por hijo, colores repetidos y etiquetas interiores llegan a tapar texto. TeamStatus.tsx:43–130 permite abrir chat, detener y ver detalles.|Usar un distintivo de ámbito y lista por participante. Ofrecer seguimiento explícito y salida manual. Diferenciar trabajando, entregado para revisión, validado y detenido. No equiparar color de rol con identidad.|
|Ediciones humanas, historial y fallos|drag.json y lifecycle.json cubren cancelación y cambios de contexto. ActivityList.tsx:9–29 intenta seleccionar nodos existentes y navegar a página. El historial de cambios no incluye todo el trabajo previo.|Conservar historial de contenido y mostrar por separado acciones recientes del agente. Señalar objeto eliminado o revisión obsoleta antes de ofrecer navegación.|
|Exportación, presentación e importación|Exportar y el inspector son visibles. Hay cobertura de suite y Chrome de extracción y exportación. No se completó un flujo manual por cada formato ni una importación autenticada.|No inferir fidelidad, accesibilidad ni velocidad de esos flujos con estos datos.|

![El minimapa se superpone al área de selección mientras el chat está abierto](evidence/chat.png)

## Lenguaje visual y accesibilidad

El contraste de superficies y la reducción de la cabecera ayudan a priorizar el lienzo. El espacio disponible se reduce al abrir ambas barras. El estado de equipo tiene una lista y etiquetas de 11–12 px y una zona desplazable de hasta 45 % del panel. El alcance, actividad y criterios compiten con el espacio para redactar. Un resumen de dos líneas con contadores tabulares de ancho estable y un único detalle expandible permitiría distinguir fase y responsable. Mantener tokens Arc, estados de hover y foco visibles y accesos de teclado. Usar una transición breve solo al cambiar de fase y una variante fija con reducción de movimiento. No usar color como único indicador, porcentajes inferidos ni una animación continua para representar una lectura pasada.

Los accesos de cabecera y Escape anidado pasaron la prueba de navegación. El overlay de equipo es pointer-events-none y su SVG está oculto al árbol accesible. Necesita equivalente navegable en el panel y anuncios agrupados de cambios de fase, sin anunciar cada operación. No se midieron relaciones WCAG, VoiceOver, contraste en todos los temas, navegación completa sin ratón ni legibilidad a 200 %. Verificar texto largo, zoom, ambos temas, paneles cerrados, bajo ancho y salida del seguimiento. No hay certificación de accesibilidad.

## Referencias públicas inspeccionadas el 15 de diciembre de 2026

|Fuente pública|Observado directamente en la página o guía|Aplicación propuesta, sin inferir su arquitectura|
|---|---|---|
|[pen.dev](https://pen.dev/)|Página pública con nombres Drift, Echo, Flare y Nova, canvas de carga, creación e importación y propuesta de trabajo con agentes.|Identidad estable y acción principal junto al espacio de trabajo. No se probó su ejecución paralela.|
|[Figma Design](https://www.figma.com/design/) y [guía de herramientas](https://help.figma.com/hc/en-us/articles/360041064174-Pages-in-Figma-Design-files)|La guía devuelta se titulaba Access design tools from the toolbar y agrupaba mover, mano y escala. La página pública distingue colaboración y fundamentos de diseño.|Agrupar funciones adyacentes, mantener edición precisa y evitar que navegación tape un tirador.|
|[Linear Search](https://linear.app/docs/search)|La guía distingue búsqueda global con /, local con Cmd/Ctrl F y acceso a identificadores con O I. Describe teclado y ratón.|Nombrar el ámbito de búsqueda y de ejecución en el punto de acción.|
|[Cursor](https://cursor.com/) y [guía de agentes](https://cursor.com/docs/agent/overview)|La portada mostraba el anuncio de Grok Build y trabajo delegado paralelo. La ruta de documentación mostró otra marca y secciones de planificación, revisión y herramientas.|Explicar preparación, intervención y verificación en fases diferenciadas. Las afirmaciones promocionales no son mediciones.|

Dos direcciones antiguas de Linear y una de Figma devolvieron página no encontrada. Se usaron las páginas accesibles de la tabla. No se accedió a espacios privados ni se hicieron benchmarks comparativos de competidores.

Prioridad de diseño — [interacción sin obstrucción](issues/UX-001.md), [avance honesto](issues/UX-002.md), [lectura](issues/SCAN-002.md), [presencia](issues/LIVE-002.md) y [proveedor](issues/AI-004.md).
