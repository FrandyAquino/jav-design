# 040 · Prototipos interactivos

Sprint 9.1. Estado: implementado y validado localmente, implementación guardada en 9b0bfc3.
Evidencia: [aceptación](../sprint9-acceptance.md), [revisión](../sprint9-review.md) y [estado](../sprint9-status.md).

## Objetivo y alcance

Crear recorridos entre frames mediante clic, entrada del puntero o temporizador, abrir overlays,
volver y reproducir a pantalla completa. Editables por la persona y por MCP, y exportables a HTML
interactivo. No incluye timeline, vídeo/GIF/Lottie, estados de componentes, publicación ni Sprint 16.
Se conservan las aceptaciones y pendientes externos de Sprint 8 sin repetirlos.

## Contrato de documento

- Campo opcional `prototype` en nodos concretos: lista acotada de enlaces declarativos. Ausente o
  vacío conserva el comportamiento actual. No contiene código, URL, HTML ni rutas de archivos.
- Un enlace tiene `trigger: click | hover | afterDelay`, `action: navigate | overlay | back`,
  `targetId` para navigate/overlay y `delayMs` solo para afterDelay (entero 100–60000).
  Máximo tres enlaces por nodo, uno por trigger; propiedades desconocidas o combinaciones inválidas
  se rechazan. Los IDs se validan con las reglas existentes. `back` no acepta destino.
- Origen: nodo real dentro de un frame raíz visible, no nota. Destino: frame raíz visible, no nota,
  del mismo documento. No se habilita editar descendientes virtuales de instancias.
- Escrituras por operaciones existentes y validación final del lote: insertar fuente y destino en
  un lote funciona. Una referencia nueva inválida se rechaza atómicamente. Al borrar un destino,
  los enlaces que quedan sin destino no navegan ni rompen el documento; la UI informa del enlace
  roto y permite repararlo. No impedir borrar frames ni descartar el documento completo al cargarlo.
- Duplicar/copiar/importar remapea destinos internos junto con los IDs del árbol; las referencias
  que no pertenecen a la copia no deben apuntar por coincidencia a un nodo ajeno. Documentar y probar
  la política concreta de referencias externas en copia entre documentos.
- Guardar, importar, reparar, undo/redo e historial conservan los datos válidos. Las instancias no
  heredan accidentalmente enlaces con destinos del componente fuera del recorrido.

## Reproducción

- Sesión local efímera, sin operaciones ni cambios de revisión. Inicio desde el frame seleccionado
  o el primer frame visible de la página; mensaje claro si no hay ninguno. Renderer actual con
  temas, assets, layout e iconos, ajustado a la ventana; sin duplicar motor visual.
- `navigate` cambia el frame y añade el estado anterior al historial. `overlay` abre un frame
  centrado sobre un fondo atenuado, conservando la pantalla base. Se permite una pila acotada;
  `back` restaura el estado anterior (incluido overlay) y es inerte si no hay historial.
- Solo la capa activa recibe interacciones y temporizadores. Clic en un hijo con enlace prevalece
  sobre el padre. Hover significa entrada, no cada movimiento; no dispara al moverse entre hijos.
  Temporizadores se programan al entrar en el estado y se cancelan al salir, reiniciar o cerrar;
  empates se resuelven por orden del árbol y un cambio invalida los callbacks anteriores.
- Barra accesible: volver, reiniciar, pantalla completa y salir. Escape cierra primero el overlay
  o sale de reproducción cuando no lo hay, sin interferir con las reglas nativas de fullscreen.
  Activar clic por teclado en hotspots y restaurar foco al cerrar. No ejecutar enlaces `href`
  externos al usar un hotspot del prototipo.
- Pantalla completa solicitada desde gesto real; si el navegador la rechaza, reproducción en
  ventana con aviso y control para reintentar. No modificar permisos globales ni abrir ventanas.
- Cerrar/invalidate la sesión al cambiar documento o revisión, para evitar referencias obsoletas.
  Liberar timers/listeners/DOM y fullscreen propio; conservar selección/cámara del editor.

## Editor y arquitectura

Inspector con acceso visible a Prototipo para selección simple: añadir/editar/quitar enlace,
elegir evento, acción y destino; tiempo en ms solo cuando corresponde. Usar primitivas existentes
y operaciones atómicas (una edición confirmada, un undo). Probar ancho mínimo del panel.
Acceso a Jugar y a descargar HTML del prototipo sin depender del chat.

`core/model` contiene contratos, validación y consultas; `core` mantiene pura la transición de
estados. `editor/features/prototype` y su sesión se cargan por import diferido. `server/api` integra
MCP y exportación; nunca importa editor. Exportación reutiliza `core/export/exportHtml.ts` y sus
reglas de assets/fuentes/iconos. Sin nuevas dependencias de runtime ni cambios a reglas de arquitectura.

## HTML y MCP

- HTML autónomo con todos los frames necesarios, estilos, datos escapados y runtime local acotado.
  Conserva click/hover/delay/navigate/overlay/back y controles de reiniciar/fullscreen. No llama al
  servidor para navegar. Preserva resolución de assets/fuentes del exportador existente; avisar
  si esos recursos siguen requiriendo red. No filtrar notas del presentador ni datos privados.
- Exportación de prototipo explícita; no convertir la exportación HTML estática existente en un
  reproductor inesperadamente. El contrato público y la UI deben identificar la opción claramente.
- `jav_set_prototype_links`: reemplaza la lista del nodo (vacía elimina), por batch existente,
  permiso diseño, firma, zonas y rechazo read-only/critic. `jav_get_prototype_links`: lectura,
  nodo opcional y consulta acotada por documento. Declarar ambos primero en catálogo y registrar
  en MCP; actualizar guías y comprobar paridad. Exportar conserva permisos de exportación.
- Validación equivalente desde MCP, RPC, WS/ops e importación; los wrappers no evitan guardas.

## Verificación y aceptación

1. Tests de esquema/lotes: formato, límites, destino nuevo inválido, borrar destino, undo/redo,
   clon/copia, importación y round-trip. Tests de runtime puro: cada trigger/acción, overlay/back,
   historial vacío, destino roto y límites. Regresiones de cancelación de timers.
2. Tests de permisos y catálogo MCP: lectura, escritura, read-only, diseño, grupos/zonas y batch
   atómico. Exportación con contenido hostil escapado, referencias válidas y notas ausentes.
3. Navegador real en fixtures aislados: crear enlace desde UI, clic/hover/delay, overlay/back,
   reiniciar, fullscreen real o rechazo documentado, salir y cero mutaciones por reproducción.
   Descargar HTML y ejecutar las mismas acciones sin conexión al servidor de Jav; capturas y
   excepciones registradas. ui-shots con `--blank-docs`, nunca documentos reales.
4. `npm run typecheck`, `npm test`, `npx tsx scripts/check-bundle.ts --json`, `git diff --check`.
   Bundle inicial ≤675840 bytes gzip, sin aumentar límite. Medir y liberar código inicial si hace falta.
5. Revisión final Astra y corrección de fallos reproducidos. Estado/evidencia distingue tests
   simulados, navegador real y no ejecutado. No certificar Electron, Safari/Firefox ni PowerPoint
   a partir de Chromium. No commits, staging, push, merge ni publicación.

## Ejecución

Precisiones implementadas: máximo 16 overlays y 100 estados de historial; copiar conserva únicamente
destinos internos al cierre copiado, incluso dentro del mismo documento. Back se conserva. Un origen
con enlaces debe permanecer dentro de un frame raíz visible: antes de ocultar/mover ese frame a una
posición no válida hay que quitar los enlaces. Borrar un destino conserva enlaces rotos reparables.
Exportación explícita mediante `jav_export_html` con `prototype:true`, incompatible con opciones
de código estático. Consulta MCP limitada a 500 nodos, con `truncated`. Borradores se fijan al documento
y detectan cambios recibidos de la lista antes de guardar, conservando el borrador y avisando.
No hay una nueva operación CAS: se conserva la serialización y política de conflicto del batch existente.
Fullscreen real por botón aprobado en Preview; Escape nativo y otras plataformas quedan sin acreditar.

Rama `sprint9/prototipos-interactivos`, desde master `3940549`. Cambios previos en TASKS.md,
docs/sprint8-status.md, docs/sprint8-cross-browser-acceptance.md y documents/.attachments/ se conservan.
Astra prepara/revisa; Sol medium implementa el bloque integrado modelo–MCP–editor–HTML y sus
tests, porque comparten el contrato. El integrador realiza aceptación independiente y actualiza
TASKS.md/estado al concluir. Solo provider `codex`; sin subdelegación del implementador.
