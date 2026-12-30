# Arc UI en el chrome del editor (2026-11-28)

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

## Arc UI en el chrome · 2026-11-28

El foco del editor usa el tono neutro `--focus-outline` del tema. Para los controles usa `focus-visible:outline-focus` o `focus-visible:border-focus` si ya tienen borde. El lienzo y los contenedores pueden recibir el foco sin enmarcar toda la superficie. Conserva los colores semánticos de selección, errores y contenido del documento. El estado `ui-focus-chrome` de `ui-shots` cubre el lienzo, la barra, el buscador de capas y el chat en claro y oscuro.

- `src/editor/ui/arc/` contiene fuentes reales Arc adaptadas, CSS Modules y Motion; `PROVENANCE.json` distingue archivos presentes/retirados y hashes upstream/locales, `PROVENANCE.md` explica licencia y modificaciones. Los TSX/datos de demos Pro se retiraron; solo estilos Pro seleccionados y composiciones conectadas a estado Jav se conservan. No confundirlo con `core/library/arc`, catálogo de nodos del canvas.
- Fuente visual vigente: `design-system/arc-foundation.css` + `arc-bridge.css`; tokens en body, Google Sans Flex para chrome, tipografía/colores del documento independientes. Esta integración autorizada prevalece sobre recetas visuales históricas de las skills; sus contratos funcionales/seguridad siguen vigentes. No cambiar el fondo de exportación de html ni aplicar resets Arc al mundo del documento.
- Reutiliza `ui/Popover.tsx`, `ui/EditorDialog.tsx` y `ui/fields.tsx` antes de añadir otra primitiva. Los popovers portaled se relacionan por ID: `popoverTriggerOf`, nunca `previousElementSibling`. Conservar Escape por nivel, foco, borradores, busy y cancelación al migrar.
- `ui/useReducedMotion.ts` combina SO y preferencia explícita Jav; lo usan las piezas Arc. `ui/arc/motion-tokens.ts` es la tabla canónica y `ui/arc/lib/motion-tokens.ts` su reexport. No animar por token de chat ni durante gesto directo del canvas. Demos/timeout no acreditan éxito; entrega y cola esperan recibos correlacionados y nunca repiten unknown automáticamente.
- Arc Pro se usa en el editor como producto final; no redistribuir sus fuentes como kits/exportaciones/MCP. La configuración de desarrollo contiene solo referencia a `ARC_PRO_TOKEN`; nunca token en URL, cliente, Git o logs. Los secretos configurados por UI siguen el canal privado WS existente.
- Investigación/inventario/gates: `docs/design/arc-research/`; revisión crítica reusable: `jav-design-breaker` y su skill. Es descubrible por `agentInfo`, no un nuevo carril de fábrica ni rol del chat. Toda aprobación declara cobertura; medir latencia con árbol congelado, separar dev/build/native y no atribuir INP al siguiente RAF.

## Contraste del texto secundario

`--shell-muted` y `--shell-faint` (y sus equivalentes de `ui/workspace/workspace.module.css`) cumplen 4,5:1 sobre las superficies del chrome en claro y oscuro. No aclararlos para «suavizar» una etiqueta: baja el tamaño o el peso.
