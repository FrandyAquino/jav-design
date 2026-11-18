# Sprint 11 · Handoff para desarrolladores

## Alcance

Base independiente: d0cd813, cierre del Sprint 9. El Sprint 10 se desarrolla en otro checkout; no se copian sus cambios pendientes. Sprint 12 reserva comentarios conversacionales; las anotaciones de esta especificación son instrucciones de implementación sin conversación.

## Modo dev

Un control explícito activa inspección por hover: medidas reales del renderer, propiedades y código CSS/React Tailwind. La selección fija el elemento inspeccionado y permite copiar su código. No genera operaciones por hover, zoom ni medición. Metadatos opcionales por nodo: `devAnnotation` (texto plano, máximo 2000 caracteres) y `devReady` (booleano, solo frame). Se editan mediante batch y conservan deshacer, permisos y zonas. No se admiten como overrides virtuales. Las anotaciones se colocan sobre la geometría renderizada, siguen movimientos y desaparecen por debajo de 50% de zoom. No se exportan a imágenes ni a código. El inspector permite editar el texto y estado con comprobación de concurrencia; cambiar de nodo/documento descarta el contexto anterior.

## Comparar versiones

Desde Historial se eligen dos versiones guardadas o una versión y el documento actual. Ambas se leen por el canal privado de historial, sin restaurar ni mutar. Mostrar capas añadidas/eliminadas/modificadas, cambios en variables/temas/páginas, vistas visuales antes/después y código generado. Para antes/después de un encargo, guardar versiones antes y después permite compararlas con el mismo flujo. Reutilizar renderer con documento explícito sin contaminar el store vivo. Respuestas tardías al cambiar documento/selección se ignoran. Lecturas de historial acotadas y sin rutas arbitrarias.

## Tokens y componentes de repositorio

Intercambio bidireccional explícito de variables con globals.css, Style Dictionary y DTCG/W3C. Parsers puros; entradas hostiles no se evalúan ni ejecutan. Tipos, alias y modos deben conservarse en roundtrip de salida propia; formatos externos no representables producen errores/avisos claros. Previsualizar cambios y conflictos antes de aplicar un batch, sin pisar modificaciones concurrentes. Exportación descargable y CLI con rutas explícitas para uso en repositorios; nunca ejecutar su código.

Code Connect guarda por componente reutilizable/conjunto un mapeo declarativo de módulo, export y propiedades. La exportación React usa imports y componentes del repo; HTML conserva su renderer normal. Validar identificadores, módulos y props, sin interpolar expresiones ejecutables recibidas como texto. Componentes no mapeados conservan el comportamiento anterior. Representar props de texto/booleanas, ejes de variantes y slots cuando corresponde; avisar de overrides no representables.

## Propiedad de implementación

- Host: modo dev, tipos/esquema/operaciones comunes, integración de navegación, catálogo/guías, capturas y validación final.
- Comparación: módulos nuevos de comparación, historial privado y diálogo de historial, pruebas espejo. No editar tipos/esquema/ops, shell, net, RPC general ni catálogo; proponer al host cualquier enganche faltante.
- Tokens: módulos nuevos `core/handoff`, panel `features/handoff/TokenSyncPanel`, CLI `scripts/sync-tokens.ts`, pruebas espejo. No editar archivos compartidos ni instalar paquetes.
- Code Connect: módulo puro nuevo, `exportReact.ts`/`reactProps.ts`, panel nuevo y pruebas espejo. Host integra tipos/esquema/operaciones y navegación; no editar esos archivos compartidos.

## Verificación

Pruebas de comportamiento por módulo, sin simular como real la aceptación nativa. Comprobar lote atómico, permisos, datos hostiles, roundtrip de tokens y generación React compilable. `npm run typecheck`, `npm test`, `ui-shots` con documentos/puertos privados, `check-bundle.ts --json` sin elevar el límite. Simplificación y revisión antes del cierre. Registrar comandos, resultados y límites en un documento de estado; ningún commit de otras ramas ni publicación remota.
