# 027 · Descargas de imagen (Sprint 4.1)

Exportar PNG, JPEG, WebP y PDF con escala 1×/2×/3× desde el Inspector y el menú, con formato y escala
guardados por capa, y la herramienta MCP `jav_export_image`. Modo rápido de la fábrica.

## Decisiones

- **D1 · Modelo.** Prop de nodo `export?: { format: "png" | "jpeg" | "webp" | "pdf"; scale: 1 | 2 | 3 }`
  (`ExportSetting` en `core/model/types.ts`, constantes `EXPORT_FORMATS` y `EXPORT_SCALES` ahí mismo). En
  `schema.ts` es un objeto `.strict()` con `z.enum` y literales; **no** va en overrides (como `slot`). Ausente =
  PNG 1× (`DEFAULT_EXPORT`). Se escribe con `update` como cualquier prop (un ⌘Z).
- **D2 · Nombre de archivo.** `safe.ts · exportFileName(name, setting)`: el nombre de la capa sin caracteres de
  ruta ni de control (`[^\p{L}\p{N} ._-]` → `-`, sin puntos al principio, ≤ 80), `capa` si queda vacío, sufijo
  `@2x`/`@3x` y extensión (`.png`, `.jpg`, `.webp`, `.pdf`). Lo usan editor y servidor.
- **D3 · Render.** Siempre en el editor (como `jav_screenshot`): `services/screenshot.ts` acepta
  `format: "png" | "jpeg" | "webp"` y devuelve `mimeType` en el resultado. JPEG y WebP pasan por `toCanvas` de
  html-to-image y `canvas.toDataURL(mime, 0.92)`; JPEG no tiene alfa: fondo blanco. El tope de 4000 px por lado se
  mantiene; si reduce la escala, el resultado lo dice (`scale` real).
- **D4 · PDF.** `core/export/pdf.ts · imagesToPdf(pages: { jpeg: Uint8Array; width: number; height: number }[]): Uint8Array`,
  puro y sin dependencias: una página por imagen, JPEG embebido con `DCTDecode`, tamaño de página en puntos =
  `width`/`height` en px CSS × 0.75 (la imagen va a `scale`× de resolución). Es un PDF raster, no vectorial (lo
  decimos en la UI). `jpegSize(bytes)` lee ancho/alto del SOF para validar. 4.3 lo reutiliza para varias páginas.
- **D5 · UI.** Sección «Exportar» al final del Inspector (selección única, también instancias y grupos): selector
  de formato, `Segmented` 1× 2× 3× y botón «Descargar»; cambiar formato o escala escribe `export` en el nodo.
  Menú contextual: «Exportar imagen» (`exportImage`) con el ajuste guardado de cada capa seleccionada (una descarga
  por capa). Menú Exportar de la barra superior: «Imagen de la selección (formato guardado)». Descarga con
  `Blob` + `<a download>`; errores con `showError`.
- **D6 · MCP `jav_export_image`.** Mismos parámetros que `jav_screenshot` (`id`, `page`, `scale`, `context`,
  `expand`) más `format` (por defecto el `export` de la capa, o png), `path` y `overwrite`. RPC
  `exportImage` → el mismo `bridge.request("screenshot", …)` con `format` (PDF pide JPEG y lo envuelve el servidor
  con `imagesToPdf`). Sin `path` devuelve la imagen como contenido (`image/png|jpeg|webp`); PDF exige `path`.
  Con `path`, **cualquier agente** escribe solo dentro de `~/.jav-design/exports` (`exportTarget(…, { sandbox: true })`,
  ruta relativa), con extensión acorde al formato; `writeGenerated` acepta `Buffer`. No está en `READ_TOOLS`
  (escribe a disco): va en `EXPORT_TOOLS` de `core/agents/settings.ts` y su etiqueta en `core/agents/chat.ts`.

## Tareas (archivos disjuntos)

| Tarea | Archivos |
|---|---|
| T1 core | `core/model/types.ts`, `core/model/schema.ts`, `core/model/safe.ts`, `core/export/pdf.ts` + `tests/core/export/pdf.test.ts`, `tests/core/model/exportSetting.test.ts` |
| T2 server/MCP | `server/api/rpc.ts`, `server/mcp.ts`, `server/storage/exports.ts`, `server/api/guidelines.ts`, `core/agents/settings.ts`, `core/agents/chat.ts` + `tests/server/api/exportImage.test.ts`, `tests/server/storage/exports.test.ts` |
| T3 editor | `editor/services/screenshot.ts`, `editor/services/net.ts`, `editor/state/exportImage.ts` (+ modelo puro), `editor/features/inspector/ExportSection.tsx`, `Inspector.tsx`, `canvas/contextMenuModel.ts`, `ContextMenu.tsx`, `app/TopBar.tsx` + `tests/editor/state/exportImage.test.ts` |
