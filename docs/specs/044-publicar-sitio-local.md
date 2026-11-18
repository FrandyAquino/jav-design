# Publicar un sitio estático local

Sprint 10.2 continúa el renderer responsive de la spec 043. Un frame raíz visible representa una página web. Publicar crea una copia fija que puede abrirse sin Jav ni conexión. La publicación en Internet queda para una fase posterior de la hoja de ruta.

## Alcance

- Código ofrece «Descargar sitio estático» al seleccionar exactamente un frame raíz visible, fuera de páginas de librería y notas. Descarga `index.html`; la persona lo guarda en la carpeta que elija.
- `jav_export_site({docId?, id, dir})` crea una carpeta nueva con `index.html`. Respeta el permiso Exportación y el sandbox de exportaciones. No está disponible para críticos, turnos de plan ni agentes de grupo. No reemplaza carpetas existentes ni atraviesa enlaces simbólicos.
- El HTML incorpora imágenes, fuentes propias/Google e iconos de las tres familias. Conserva los breakpoints y los enlaces externos admitidos. No contiene scripts, dependencias CDN, cabecera del editor, notas del presentador, otras páginas ni contenido de librerías sin utilizar.
- Las imágenes remotas o rutas locales se rechazan con instrucciones para subirlas al documento. Las fuentes de Google se incorporan desde la caché existente; esta puede descargarlas del proveedor fijo cuando está en línea. Si faltan, falla con el nombre de la fuente. Abrir el resultado no necesita red.
- El documento y su revisión se copian bajo el candado compartido; las ediciones posteriores no cambian esa copia. Exportar no produce operaciones, historial ni modificaciones del diseño.
- Tamaño final máximo: 16 MiB. Se reutilizan renderers, fuentes y validación de exportación. El CSP impide scripts, formularios y recursos externos; la comprobación HTML admite únicamente las dos media queries responsive generadas.

## Límites

Una página por publicación, sin rutas multipágina, hosting, dominios ni servidor nuevo. Prototipos, motion y estados interactivos conservan sus exportaciones existentes. Un frame sin responsive conserva su ancho de diseño. La descarga web entrega el archivo; MCP crea la carpeta. No se escriben rutas arbitrarias desde el editor.

## Verificación

RPC con DocStore real y fuentes aisladas: recursos incorporados, ausencia de contenido ajeno, revisión congelada, críticos/grupos, imágenes remotas, destinos inválidos y ausencia de mutaciones. Escritor de carpeta: colisiones y enlaces simbólicos. HTTP: identidad explícita y descarga. Validador: CSS/HTML hostil. UI aislada: descarga, selección elegible, cero ops y render a 1440/768/390 px sin recursos de red. Typecheck, suite completa y bundle bajo el límite vigente.
