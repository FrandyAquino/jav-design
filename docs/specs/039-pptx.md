# 039 · PowerPoint editable (Sprint 8 · 8.3)

Estado de entrega y límites de aceptación: [cierre local del Sprint 8](../sprint8-status.md). Las listas de esta spec conservan el contrato y la evidencia histórica.

## Contrato

`jav_export_presentation` conserva PDF por defecto. `format: "pptx"` pide un PowerPoint editable y exige `path`
con extensión `.pptx`; PDF sigue exigiendo `.pdf`. Ambas salidas MCP quedan dentro de `EXPORT_ROOT` y reemplazar
un binario existente requiere `overwrite: true`. El PPTX se publica desde un temporal completo mediante link/rename;
los errores no truncan el destino ni dejan un archivo parcial. No cambia el catálogo ni los permisos de exportación.

Diapositivas = `slidesOf`: frames raíz visibles que no son notas, en orden de capas, una diapositiva por frame.
Se fija documento, página y revisión antes de medir. `includeNotes` es booleano y está desactivado por defecto;
solo con `true` se añaden `speakerNotes` a las notas de PowerPoint, nunca a texto visible ni a la escena del editor.

El panel diferido `SlidesPanelBody` ofrece «Descargar PPTX editable», una casilla de notas desactivada, progreso
indeterminado, cancelación y avisos. La descarga HTTP usa el mismo RPC y no escribe en disco en el servidor.
Cerrar el panel o cambiar documento/página cancela la descarga. Cerrar HTTP aborta la petición del puente; su
cancelación o timeout manda `screenshot:cancel` al editor. Desconectar el editor rechaza la petición pendiente.

## Medición y serialización

- `core/export/pptxScene.ts`: contrato plano estricto y acotado. Coordenadas en píxeles CSS; texto, formas y PNG
  en datos base64. Rechaza rutas/URLs, claves desconocidas, números no finitos, texto XML inválido y exceso de tamaño.
- `editor/services/pptxScene.ts`: diferido mediante `captureRequest.ts`. Reutiliza `withStage`/`CaptureStage` y
  `NodeView`, sin otro motor de layout. El escenario ya materializa toda la página fuera de pantalla; no necesita
  pedir montaje adicional al canvas ni cambiar la página visible. Espera fuentes e iconos. Mide DOM y estilos reales:
  flex/auto layout, hug/fill, instancias, variables, temas y fuentes salen del mismo renderer del editor.
- No captura durante una edición de texto o con patches temporales. Se compara SHA256 del documento del editor con
  el snapshot del servidor y se observa su identidad durante la captura. Un cambio aborta; los montajes y clones se
  liberan en `finally` y en abort. La revisión opaca `DocStore.headRevision` se devuelve sin compararla con el contador
  de `EditorHub`. El servidor verifica ambas identidades, ids y orden de las diapositivas antes de serializar y
  vuelve a comprobar el head antes de devolver bytes.
- `server/api/pptxRpc.ts`: factoría explícita separada de `rpc.ts`; fija identidad, notas y límites.
- `server/export/pptx.ts`: `pptxgenjs@4.0.1`, solo Node, empaquetado con el servidor/escritorio. Nunca recibe rutas ni
  URLs de imágenes: únicamente PNG validados por firma y dimensiones. Un generador nuevo por archivo.

Texto normal (incluidos subrayado/tachado y alineación vertical), rectángulos, rectángulos redondeados y elipses son
objetos nativos. Las imágenes se capturan con su aspecto visible y entran como objetos de imagen editables.
El recorrido mantiene orden de pintura, colores, opacidad y rotaciones. Las plantillas de 038 usan texto y
rectángulos nativos: no se sustituyen por capturas de diapositiva.

Máscaras, filtros, sombras, gradientes, vectores complejos, volteos, texto recortado/transformado y composiciones no
representables pasan a PNG por subárbol. Los avisos identifican la capa y las capas incluidas. Un blend/backdrop
necesita incluir su fondo: se sube hasta el contexto de composición necesario; un contexto aislado permite conservar
el resto editable. No se usa una captura de todas las páginas como implementación de PPTX.

El formato del deck usa la proporción medida de la primera diapositiva. Las demás se encajan, centradas, con escala
uniforme y aviso de adaptación. PowerPoint exige dimensiones entre 1 y 56 pulgadas de alto para este exportador;
proporciones fuera de ese rango se rechazan. Las fuentes no se incrustan: se avisa de que PowerPoint debe tenerlas
instaladas y de que su ajuste del texto puede variar. No se exportan transiciones ni Smart Animate; si existen, se
avisa por diapositiva.

## Límites y privacidad

200 diapositivas, 20 000 nodos/objetos totales, 16 384 px por lado, 32 millones de píxeles por raster, 5 MiB por PNG,
20 MiB por escena serializada/salida y 120 s para la captura. La escena queda por debajo de los 25 MiB del WS.
También se cuenta el DOM expandido de instancias. Un exceso falla, sin omitir contenido silenciosamente.
Las notas no se leen del DOM ni se envían con la escena. Los proveedores del producto siguen siendo elegibles por
la persona; este trabajo no introduce ninguna preferencia de proveedor en el producto.

## Evidencia y aceptación pendiente

- Rojo inicial real: `tests/core/export/pptxScene.test.ts` falló con `ERR_MODULE_NOT_FOUND` antes de implementar.
- Pruebas espejo: contrato malicioso, objetos editables y OOXML, notas opt-in, orden/colores/rotaciones/tamaño,
  identidad/revisión, cancelación del puente, desconexión, sandbox/extensiones/overwrite y MCP stdio real con HTTP
  de fixture y HOME temporal. Incluye regresión PDF y reglas de arquitectura.
- Fixture temporal generado por `tests/server/export/pptx.test.ts`: `join(tmpdir(), "jav-pptx-editable-fixture.pptx")`.
  El validador de la skill `pptx/scripts/office/validate.py` pasó sin reparaciones. Python del sistema es 3.9 y no
  admite su sintaxis; se usó Python 3.13 ya instalado mediante un entorno efímero de uv con defusedxml/lxml.
- Estado visual añadido: `present-pptx-options` (`scripts/shots/sprint8Pptx.ts`). NO EJECUTADO por instrucción.
- Pendiente: captura/medición real en navegador, comparación visual de decks de 038 (auto layout/instancias/temas,
  efectos y fuentes), cancelación durante raster real, apertura/edición y fidelidad en PowerPoint real. OOXML válido
  y builds no sustituyen estas aceptaciones.

Verificación local de esta entrega: `npm run typecheck` verde; 51 pruebas focused verdes (incluye PDF, catálogo MCP
arquitectura y MCP PPTX real); `npx tsx scripts/build-desktop.ts` verde. Última medición antes de documentar:
675811/675840 bytes gzip iniciales, sin elevar topes.

Revisión final del integrador (2026-11-11): un raster que no resuelve podía mantener bloqueada `stageQueue` tras
cancelar. `withStage` ahora libera tanto el montaje como la cola al abortar. La prueba de regresión reprodujo
`blocked` antes del cambio y después confirmó cancelación, limpieza y arranque de la siguiente captura.
Validación final: typecheck y **3.897/3.897** pruebas aprobadas, build servidor/escritorio aprobado y validador OOXML
repetido sin reparaciones. Bundle final **675.807/675.840 bytes gzip**, todos los topes aprobados. La prueba de cola
usa DOM simulado; no sustituye la cancelación durante raster real pendiente. Sin commit.

Archivos nuevos de esta entrega:
- `src/core/export/pptxScene.ts`.
- `src/server/api/pptxRpc.ts`, `src/server/export/pptx.ts`, `src/server/storage/pptxExport.ts`.
- `src/editor/services/pptxScene.ts`, `src/editor/services/captureRequest.ts`,
  `src/editor/features/slides/PptxDownload.tsx`.
- `scripts/shots/sprint8Pptx.ts` y esta spec.
- `tests/core/export/pptxScene.test.ts`, `tests/server/export/pptx.test.ts`,
  `tests/server/api/pptxRpc.test.ts`, `tests/server/storage/pptxExport.test.ts`,
  `tests/server/editor/hub.pptx.test.ts`, `tests/editor/services/captureRequest.test.ts`,
  `tests/server/mcp.pptx.test.ts`.

Integraciones aditivas en archivos compartidos: `package.json`, `package-lock.json`, `src/server/api/rpc.ts`,
`src/server/mcp.ts`, `src/server/editor/hub.ts`, `src/server/http/router.ts`, `src/server/storage/imageExport.ts`,
`src/editor/services/net.ts`, `src/editor/services/screenshot.ts`, `src/editor/features/slides/SlidesPanelBody.tsx`
y `scripts/shots/sprint8Present.ts`. Se preservó su WIP anterior. No se editó `TASKS.md` ni documentos de usuario;
no hubo staging, commits, push, subagentes ni procesos de proveedores reales.
