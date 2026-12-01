---
name: jav-arc-ui
description: Implementar y revisar el chrome de Jav Design con las fuentes reales de Arc UI/Pro, preservando contratos de documentos, accesibilidad, rendimiento y entregas de agentes. Úsalo cuando toques src/editor/ui/arc, sus fachadas o un componente del chrome que deba usar Arc.
user-invocable: false
---

# Arc en Jav Design

Lee las reglas de Arc en `docs/sprints/arc-chrome.md`, `DESIGN.md`, `docs/design/arc-research/arc-adoption.md` y `src/editor/ui/arc/PROVENANCE.json`. Inspecciona la API instalada antes de copiar un ejemplo web: la documentación de Arc ha diferido de sus fuentes en tiempos, tamaños y props.

## Selección y límites

- Reutiliza `src/editor/ui/arc/` o las fachadas `ui/Popover.tsx`, `ui/fields.tsx` y `ui/EditorDialog.tsx`. No instales otra implementación paralela para el mismo control.
- Los bloques Pro se adaptan como producto final. Nunca introduzcas su fuente en kits del canvas, exportadores de componentes o endpoints MCP de descarga.
- `workspace-sidebar`, `settings-page`, `ai-chat` y `ai-composer` contienen demos. No montes datos de prueba, respuestas simuladas, progreso ficticio, micrófono simulado, usuarios, facturas o acciones no implementadas. Usa estado/servicios Jav.
- La credencial de desarrollo es `ARC_PRO_TOKEN` en `.env.local` excluido de Git. `components.json` contiene solo la referencia de entorno. No leer/imprimir el token, ponerlo en una URL ni pasarlo al navegador. Los tokens privados del producto son otro flujo, protegido por WS.
- El usuario pidió Google Sans Flex. La adaptación central está en `design-system/arc-foundation.css` y `arc-bridge.css`; no reemplazarla por Geist/Inter ni cambiar las fuentes del documento.

## Contratos de integración

1. `Popover` mantiene render callbacks y `anchored`; sus portales viven dentro del modal activo si existe. Obtén el disparador con `popoverTriggerOf`, nunca por parentesco DOM.
2. `EditorDialog` centraliza capas, foco y Escape. No añadas otro listener global ni trap de Tab en la feature. Declara foco inicial/retorno, política de busy y acción de cancelar. No cierres una escritura pendiente por accidente.
3. Arc Tabs conserva navegación nativa y activación por click/AXPress. Usa IDs de paneles estables; no montes dos conversaciones o renderers de canvas durante una transición de pestaña.
4. Los campos Jav conservan borradores y confirmación Enter/blur. El radio segmentado admite `value=null` para mixto. No convertir `$variable`, 0, false o valores heredados por el aspecto del control.
5. Las piezas Arc usan `ui/useReducedMotion.ts`: preferencia Jav y SO. No reintroducir el hook exclusivo del SO. Animación del documento/exportación es un dominio distinto.
6. No animar cada token, toda la conversación o la geometría del canvas. No ocultar esperas con contadores/progreso inventados. Un callback async refleja el recibo real.
7. Envíos, colas y operaciones tienen identidad: pending, rejected, unknown, confirmed. No tratar timeout como éxito ni replay automático; conservar el origen del borrador al cambiar hilo/documento.

## Verificación y ruptura

Ejecuta la matriz `docs/design/arc-research/acceptance-matrix.md`. Además de tipos y tests, prueba ambos temas, 960×600, chat320px, nombres largos, navegación por teclado, capas anidadas, reapertura durante salida, controles durante dibujo y los casos async de chat. Usa `jav-design-breaker` para la revisión independiente.

Mide rendimiento con source/build congelados, sin HMR ni perfiles concurrentes. No quites StrictMode ni cambies culling por una medición contaminada. Registra qué cambió y qué sigue sin reproducirse. Conserva el presupuesto del bundle.

Entrega procedencia y modificaciones de Arc, controles migrados, casos ejecutados, datos preservados y límites. Instalación y screenshot no equivalen a aceptación de todas las acciones.
