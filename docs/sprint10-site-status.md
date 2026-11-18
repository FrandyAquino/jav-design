# Sprint 10.2 · Publicación estática local

Implementación local del 2026-11-18 sobre `sprint10/breakpoints-responsive`, base `d0cd813`. Se conserva el trabajo previo sin commit de 10.1 y el resto de cambios existentes. Solo modelos OpenAI: implementación e integración GPT-6 Astra, simplificación GPT-6.1 Sol y revisión OpenAI. Sin staging, commit, push ni publicación en Internet; no se tocaron documentos reales.

## Resultado

- Código → **Descargar sitio estático** entrega `index.html` del frame raíz seleccionado. Se fija docId y se cancela al cambiar documento/selección. La guardia final también consulta la selección vigente antes de descargar, sin depender del momento del cleanup de React.
- **`jav_export_site({docId, id, dir})`** crea una carpeta nueva con el mismo HTML completo. Permiso Exportación; no críticos, plan o grupos. Respeta el sandbox existente, no atraviesa enlaces simbólicos y nunca reemplaza una carpeta previa.
- HTML sin JavaScript ni CDN, con imágenes, fuentes e iconos incorporados; responsive a partir del mismo renderer. La preparación puede descargar fuentes desde la caché/proveedor fijo existente; el archivo terminado se abre sin conexión. Imágenes externas o rutas sin incorporar se rechazan.
- Copia de documento/revisión bajo el candado, sin ops ni cambios en el diseño. Se excluyen notas del presentador y subárboles de notas adhesivas, incluidos los de componentes. CSP y validador restringen el contenido. Tope de salida: 16 MiB, también después de expandir fuentes a base64.

Contrato: [spec 044](specs/044-publicar-sitio-local.md). Fuentes compartidas con snapshots en `server/export/embeddedFonts.ts`; no se añade otro servidor, librería o dependencia.

## Verificación

- `npm run typecheck`: aprobado.
- `npm test`: **3949/3949**, sin fallos ni omitidas. Incluye arquitectura, regresiones responsive y snapshots.
- `check-bundle --json`: **637996/675840 bytes gzip**, margen **37844 bytes**, sin elevar el límite. Tras las guardas finales del componente se repitieron typecheck, UI/MCP y bundle.
- Pruebas nuevas: RPC/DocStore real, alcance, fuentes e iconos incorporados, ausencia de mutaciones, revisión congelada mientras cambian los textos, críticos/grupos, HTTP con identidad explícita, carpetas existentes y symlinks, CSS/HTML hostil y tamaño de fuentes antes/después de base64.
- `ui-shots --blank-docs --states site-export`: descarga del editor, respuesta demorada y cambio de selección sin descarga obsoleta, cero ops, archivo `file://` real a 1440/768/390 px sin recursos HTTP. MCP **stdio real** crea la carpeta, conserva el HTML/fuentes íntegros y rechaza reemplazarla. Documentos, servidor, perfil de Chrome y carpeta de publicación aislados.
- Simplificación: una revisión combinada; reutilizado el tipo de fuentes y eliminados dos comentarios redundantes, sin modificar pruebas de contrato.
- Revisión: corregida la filtración de una nota adhesiva anidada con prueba que falló antes y pasó después; añadida guardia de selección vigente para la ventana anterior al cleanup de React.
- Recibo `ce-code-review` **complete**, sin hallazgos ni acciones pendientes en el alcance 10.2. Validación independiente de ambas correcciones. Se conserva `review.json` y `review-metadata.json`; el peso final autoritativo es el de `bundle.json`, posterior a la cifra intermedia citada por los revisores.

Evidencia local en `.factory/shots/sprint10-site/`: `result.json`, `review.json`, `review-metadata.json`, `report.json`, `index.html`, `site-editor-downloaded.png`, `site-1440.png`, `site-768.png`, `site-390.png`, `suite.log`, `typecheck.log`, `ui-shots.log`, `bundle.json`, `focused.log`, `notes-red.log`, `notes-green.log` y `font-limit.log`.

## Límites y continuación

Una página/frame por sitio; sin navegación multipágina, hosting o dominios. Los enlaces externos necesitan su conexión habitual al seguirlos. Prototipos, motion y estados interactivos no forman parte de esta salida. Un frame sin responsive conserva el ancho de diseño.

La QA usa Chromium y fuentes WOFF2 locales de fixtures; no acredita descargas reales de proveedores, Electron empaquetado, Safari/Firefox ni PowerPoint. Los pendientes de Sprint 8 conservan su estado.

Siguiente bloque de la hoja de ruta: **10.3 Código en el canvas** (componentes React aislados y nodos generados por código). La publicación por enlace de Internet sigue siendo posterior al alcance local de 10.2.
