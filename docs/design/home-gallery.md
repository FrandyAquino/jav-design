# Inicio como biblioteca visual

Refinamiento posterior a la observación «se ve muy básico». Se sustituyen las tarjetas dominadas por iconos por contenido visual real: proyecto destacado compacto, galería de archivos, sistemas publicados y kits con vistas previas. La cabecera mínima y los flujos de proyectos siguen vigentes.

## Inicio actualizado

La composición vigente se describe en [funcionalidades del editor](../sprints/editor-features.md#inicio) y [rendimiento](../sprints/performance.md#inicio-y-línea-de-tiempo). Las medidas de la franja, el bundle y el total de pruebas de este documento pertenecen a la galería anterior.

## Composición original

El proyecto más reciente ocupa una franja de 220 px y no se repite en la galería. Nombre, fecha y acción viven fuera de la miniatura; los iframes no están dentro de botones. Las tarjetas admiten clic sobre su superficie y foco visible. Los diseños vacíos y los errores de preview son estados distintos. Se conserva Google Sans Flex y la marca cálida de Jav.

La selección de imagen prefiere un frame compuesto sobre un frame inicial que solo contiene etiquetas/instrucciones. Es una heurística de portada, no un cambio del documento. Un kit mantiene su demo explícita. Las vistas muestran contenido existente, sin imágenes ficticias ni proyectos inventados.

## Previews y límites

`server/api/homePreview.ts` proyecta un frame mediante el exportador existente. No activa documentos ni guarda cambios; `readRegular` puede normalizar una copia en memoria y emitir un aviso. El router añade una identidad interna no falsificable por JSON tras la política Host/Origin existente. La ruta exige el editor y rechaza chat, firmas de agentes declaradas y solo lectura. No se expone una herramienta MCP nueva. Esto conserva el modelo de confianza local; no pretende autenticar procesos locales maliciosos mediante una cabecera.

Trabajo acotado antes de exportar: 700 nodos, 200 celdas de tabla, 400 puntos de gráficos, 2000 puntos vectoriales, 24 expansiones de instancia y límites de profundidad/texto. Máximo 600000 bytes HTML. Dos trabajos de servidor y ocho pendientes, con cancelación. La validación de HTML admite tablas solamente con una opción explícita para este flujo; su política predeterminada permanece intacta.

El cliente carga lo visible y próximo al viewport, con dos solicitudes concurrentes. Caché LRU de doce entradas y 6 MiB de HTML; salir de vista libera iframe y resultado, no solo la solicitud. Un iframe opaco, inerte, sin foco ni puntero, usa CSP sin scripts ni red; Inter se incorpora desde el recurso local del editor. No se lanzan Chrome ni renderers externos para producir cada miniatura.

Son previews HTML estáticas del perfil base, no capturas de fidelidad universal. Recursos remotos y grandes se omiten; fuentes personalizadas pueden usar fallback. Omisiones y presupuestos producen «Vista parcial» o estado no disponible. Los archivos de 4 y 8.7 MiB de la instancia dev se inspeccionaron en la galería; no es una certificación de latencia para todos los proyectos de 50 MiB.

## Correcciones encontradas

- Presupuestar solo capas permitía que muchas tablas generasen millones de celdas antes del límite de salida. Ahora se limita el coste generado antes del exportador; hay regresión con 699 tablas.
- El viewport del iframe se recortaba usando una altura estimada de fuente. Ahora llena su superficie; los frames de altura automática continúan sin dejar una franja vacía artificial.
- Cambiar de sección conservaba el scroll de Sistemas en Proyectos. La navegación reinicia el scroll del contenido.
- La prueba nativa inicial suponía que los iframes estarían en `Page.getFrameTree`. Electron los aisló como OOPIF; se corrigió el harness para inspeccionar también targets independientes y exigir contenido real. No se relajó la política de navegación nativa.

## Evidencia ejecutada

Artefactos bajo `.factory/home-gallery/`:

- Typecheck y **4375/4375 pruebas** pasan; sin omitidas. Incluyen autorización HTTP, fuentes no mutadas, cancelación, presupuestos, tablas opt-in y elección de frame.
- `previews-final/report.json`: **24 comprobaciones** pasan, concurrencia máxima 2, cero accesos al servidor trampa y cero errores JS. Incluye liberación fuera de vista, carga diferida de kits plegados, temas, scroll y geometría a 960 px.
- `workspace-final/report.json`: **44 comprobaciones** pasan, conservando los flujos existentes de apertura/creación, estados inciertos, recientes, librerías y cabecera.
- Bundle inicial **567231/675840 bytes gzip**, sin aumentar límite ni añadir paquetes.
- `desktop-smoke.log`: paquete macOS arm64 pasa arranque, archivos, segunda instancia, exportación, descarga, Home, persistencia y cero huérfanos. La preview nativa se leyó dentro de su target aislado y contiene el texto real «Hola escritorio»; desde el padre su documento es inaccesible. Captura revisada en `native/native-home.png`.
- Revisión independiente de seguridad sin P1/P2 pendientes después de corregir el coste de tablas. Su revisión fue de fuente; las pruebas integradas acreditan el navegador y el paquete local.

Se inspeccionaron los proyectos reales de dev y las capturas oscuras/claras de fixtures. Sin cambios de prueba en documentos del usuario, commits ni publicación. VoiceOver humano y Windows/Linux siguen sin acreditarse.
