---
name: jav-design-system
description: Referencia para diseñar o migrar tokens y primitivas del chrome de Jav Design manteniendo temas, arquitectura y aislamiento del contenido del canvas. Úsalo cuando cambies arc-foundation.css/arc-bridge.css, tokens semánticos o una primitiva de src/editor/ui.
user-invocable: false
---

# jav-design-system

1. Lee AGENTS.md, DESIGN.md, docs/design/ui-refactor.md, src/editor/styles.css, src/editor/design-system/ si existe y un consumidor representativo.
2. Inventaría semántica existente antes de añadir tokens. Preserva aliases durante migración; evita cambiar masivamente las utilidades de features.
3. Separa decisiones de superficie, texto, borde, acción, estado, tamaño, radio, sombra y movimiento. Los tokens son semánticos; los valores físicos viven en una fuente.
4. Reutiliza ui/fields.tsx, Popover, Tooltip y ResizeHandle. Extiende estados/variantes del componente existente; no crees otro selector con menos teclado o búsqueda.
5. Mantén la fuente del shell independiente de la tipografía de documentos, exportadores y recursos del runtime. Tema y reduced motion del editor tampoco deben cambiar documentos.
6. Valida claros/oscuros, foco, disabled, hover, presión, errores y overflow. Mide contraste compuesto y captura resultados; ejecuta comprobaciones exigidas por AGENTS.md.

Entregable: tokens con uso y aliases, variantes, consumidores migrados, fronteras y evidencia. Compartir con JavCollections significa contratos portables documentados; no extraer un paquete sin consumidor concreto.

