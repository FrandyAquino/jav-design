# Sprint 9.1 · Implementación local

Fecha: 2026-11-11. Rama `sprint9/prototipos-interactivos`, base/HEAD `3940549`.
Implementación directa Codex GPT-6.1 Sol, esfuerzo medium; sin delegaciones, staging, commits, push ni publicación.
El padre conserva revisión Astra, aceptación independiente y actualización de TASKS.md.

## Contrato implementado

- `NodeProps.prototype?: PrototypeLink[]`: hasta tres enlaces, uno por evento `click`, `hover`, `afterDelay`.
  Acciones `navigate`, `overlay`, `back`. `targetId` obligatorio para las dos primeras y prohibido en back;
  `delayMs` entero 100–60000 solo en afterDelay. Objetos estrictos, sin propiedades arbitrarias.
- Fuentes concretas dentro de un frame raíz visible no nota. Destinos frames raíz visibles no nota del mismo documento.
  El batch comprueba referencias nuevas al finalizar, permitiendo insertar origen/destino en el mismo lote.
  Los enlaces preexistentes a destinos borrados/ocultos permanecen guardados, inertes y reparables.
  El esquema conserva estos enlaces rotos al cargar/importar un documento completo: no puede distinguir su historia.
- La fuente es un invariante: sacar un nodo enlazado de un frame válido, ocultar su frame raíz o convertirlo en nota
  exige quitar antes los enlaces de esas fuentes. La reparación quita enlaces de fuentes inválidas, sin borrar el documento.
- Duplicar frame, página, variantes, copiar/pegar y prefijar copias de librería remapean destinos del cierre copiado.
  Los enlaces hacia fuera del cierre se eliminan, incluso al copiar dentro del mismo documento. Entre documentos
  no se conservan por coincidencia de ID. Back se conserva. El pegado sin enlaces conserva su camino anterior.
  Importar un documento completo conserva sus IDs y referencias; undo/redo y persistencia usan los mecanismos existentes.
- `prototype` no va en overrides. Resolver una instancia elimina los enlaces heredados del componente y sus descendientes
  virtuales; conserva el enlace explícito de la instancia concreta. No se habilita editar descendientes virtuales.
- Sesión local, sin ops: navigate guarda el estado anterior; overlay conserva base y se centra con fondo atenuado;
  back restaura base y pila anteriores. Topes: 16 overlays y 100 estados de historial. Back vacío/destino roto son inertes.
- Solo la capa activa tiene hotspots y timers. Hijo enlazado prevalece sobre padre; hover usa entrada y relatedTarget,
  no cada movimiento. Timers en orden del árbol, cancelación y token de generación al cambiar, reiniciar, cerrar o invalidar.
- Player usa NodeView, temas/assets/layout/iconos existentes y medidas del DOM real, incluido hug/auto-layout.
  Controles volver/reiniciar/fullscreen/salir; teclado Enter/Espacio, foco acotado y restaurado al botón invocador.
  Escape respeta salida nativa de fullscreen; después cierra overlay o sesión. No abre ventanas ni cambia permisos.
  Documento o snapshot/revisión nuevos cierran la sesión y liberan timers, observadores, listeners y DOM.
- Inspector: acceso Prototipo en selección simple real, borrador con guardar/cancelar, añadir/editar/quitar y aviso de destino roto.
  Cada confirmación es un update atómico y un undo. Jugar desde barra superior; descarga HTML desde inspector, sin chat.
  Sección, sesión, player y exportador diferidos. El chat del inspector también pasa a lazy al abrir su pestaña para liberar bundle.
- `jav_set_prototype_links({docId?,id,links})`: reemplazo por batch, [] elimina, firma/diseño/zonas/read-only existentes.
  `jav_get_prototype_links({docId?,id?})`: solo lectura, lista de nodo o hasta 500 nodos con enlaces, `truncated` indica recorte.
  Ambos declarados en catálogo, registrados MCP y documentados en guía de operaciones/skill pública.
- `jav_export_html({docId?,id?,page?,prototype:true,path?})`: opción explícita interactiva, permiso export existente.
  No combinar con format/ids/fullDocument/assets/layerAttrs. Sin id usa el primer frame visible de la página indicada o del documento.
  HTML estático conserva su contrato. UI usa el mismo exportador puro sobre snapshot fijado y verifica documento tras precargar iconos.
- HTML incluye frames visibles, templates, JSON escapado y runtime local acotado. Reutiliza renderer HTML, fuentes, imágenes
  e iconos existentes; sin notas del presentador ni conversaciones/credenciales. No usa Jav para navegar. Intercepta href al jugar.
  Advierte que fuentes, imágenes e iconos externos pueden necesitar red. No es publicación ni garantiza recursos remotos offline.

No fue necesario editar la spec 040. Las precisiones rutinarias anteriores son decisiones de implementación dentro de su contrato.

## Archivos propios

Modelo y operaciones:

- `src/core/model/prototype.ts` (contrato, índices, remapeo, consultas, estado puro).
- `src/core/model/types.ts`, `schema.ts`, `group.ts`, `vector.ts`.
- `src/core/operations/ops.ts`, `edit.ts`, `variantEdit.ts`.
- `src/core/library/shared.ts`, `src/core/render/resolve.ts`.

Exportación y MCP:

- `src/core/export/prototypeHtml.ts`, `src/core/export/exportHtml.ts`.
- `src/core/agents/tools.ts`, `src/server/api/rpc.ts`, `guidelines.ts`, `src/server/mcp.ts`.
- `skills/jav-design/SKILL.md`.

Editor:

- `src/editor/features/prototype/PrototypeSection.tsx`, `PrototypePlayer.tsx`, `prototypeSession.ts`, `launcher.tsx`, `download.ts`.
- `src/editor/features/inspector/Inspector.tsx`, `src/editor/app/TopBar.tsx`.

Pruebas y escenarios:

- `tests/core/model/prototype.test.ts`, `tests/core/model/group.test.ts` (lista de claves ampliada por contrato).
- `tests/core/export/prototypeHtml.test.ts`, `tests/server/api/prototypeRpc.test.ts`.
- `tests/editor/features/prototype/prototypeSession.test.ts`.
- `scripts/shots/sprint9Prototype.ts`, registro en `scripts/ui-shots.ts`.
- Este informe.

## Evidencia de construcción y fallos corregidos

Raíz de evidencias: `.factory/shots/sprint9-implementation/` (logs y fixtures locales, ignorados por Git).
Se inspeccionaron los tests existentes de ops, pastePlan, grupos, RPC decks/importación, permisos, catálogo y arquitectura.

Pruebas antes de implementación, en pasos separados:

- `core-red.log`: módulo de contrato ausente; luego `core-green.log` acredita formato/lotes/referencias/runtime.
- `import-red.log`: `Missing expected exception` para fuente importada fuera de frame. Corregida validación/reparación.
- `instance-red.log`: enlaces del componente heredados por instancia. Corregida resolución; la prueba ahora exige
  ausencia en raíz/hijos virtuales y conservación del enlace propio de instancia.

Pruebas añadidas tras implementar las otras superficies: RPC real con DocStore temporal, HTML hostil/estático, temporizadores
con scheduler determinista (incluidos callbacks ya encolados), copias entre documentos con IDs colisionantes y tipos concretos.
Se ejercitan guardas existentes; no mocks que inventen el resultado del RPC. Los tests de temporizadores no acreditan por sí solos navegador.

Fallos observados durante integración, conservados en logs:

- `bundle-first.log`: 677065 bytes gzip, por encima del tope. Se difirió AgentChat; `bundle-second.log` bajó a 632915.
- `suite-first.log`: el plan de pegado sin prototype dejó de ser idéntico por IDs generados anticipadamente.
  Corregido manteniendo la ruta original cuando no hay enlaces; no se relajó el test.
- `focused-first.log`: applyProps rechazaba la nueva prop `prototype` como nombre reservado. La excepción se limita a esa
  propiedad ya validada; IDs, alias y segmentos siguen rechazando prototype/__proto__/constructor.
- `ui-first.log`: Illegal invocation de setTimeout al llamar como método. Corregido binding a globalThis.
- `ui-second.log`: puerto 4590 ocupado por ejecución anterior. Se dejó terminar; no se eludió la comprobación de puertos.
- `suite-second.log`: expectativa antigua de GROUP_KEYS sin la nueva prop. Actualizada junto con prueba funcional de grupos/vectores.
- `ui-final.log`: fixture no había enfocado el separador antes de Home; la captura seguía en 340 px. El escenario ahora lo enfoca,
  envía Home y exige 320 px reales; `ui-pass` pasa y su captura muestra el inspector completo sin desbordamiento.
- `invalidation.log`: restauración del foco fallaba al usar el clic sintético del runner sin foco previo. Se conserva explícitamente
  el botón invocador a través del import diferido. `invalidation-pass` pasa.
- `suite-final.log`: 3908/3909; único fallo en CLI e2e preexistente, fixture SIGTERM no inició dentro de 20 s durante builds/capturas
  concurrentes. `cli-recheck.log`: 8/8 aislados, incluido SIGTERM. No se modificó el test ni su timeout.

## Verificación final

Implementación y comprobaciones locales concluidas; aceptación independiente del padre separada.

- `npm run typecheck` → `typecheck.log`: PASS.
- Focused (modelo prototype/grupo, export HTML, sesión, RPC, pastePlan, catálogo) → `focused.log`: 36/36 PASS.
- `npm test` → `suite.log`: 3909/3909 PASS, 0 skips (73.1 s).
- `npx tsx scripts/check-bundle.ts --json` → `bundle.log`: PASS, inicial 633043 bytes gzip ≤675840 (42797 bytes de margen).
- `git diff --check` → `diff-check.log`: PASS (salida vacía).

UI aislada, mediante runner del repositorio (Chromium headless, clics DOM sintéticos y teclas/puntero CDP; no aceptación nativa):

```sh
npx tsx scripts/ui-shots.ts --blank-docs --states prototype-editor-player,prototype-html-offline --out .factory/shots/sprint9-implementation/ui-pass
npx tsx scripts/ui-shots.ts --blank-docs --states prototype-invalidation --out .factory/shots/sprint9-implementation/invalidation-pass
```

`ui-pass.log`: PASS, sin excepciones JS. Crea enlace real por WS/batch a 320 px; prueba click/hover/delay/overlay/back,
Enter sobre hotspot, reiniciar/salir, cero ops y nodos sin mutaciones. HTML generado se abre como data URL con Network offline;
prueba click, overlay, back por teclado y delay, sin conexión al servidor. Export guardado en `ui-pass/prototype-export.html`.

`invalidation-pass.log`: PASS, sin excepciones JS. Cambio de revisión con timer pendiente, cambio de documento, cámara/selección,
restauración de foco y cero ops. Fullscreen se rechaza mediante función sustituida **solo en el elemento del fixture**: SIMULADO.
No acredita requestFullscreen nativo, activación real ni comportamiento nativo de Escape.

Capturas revisadas localmente: `ui-pass/prototype-inspector-draft.png`, `ui-third/prototype-overlay.png` y `ui-verified/prototype-html-offline.png`.
Última repetición integrada: `ui-verified.log`: PASS, los tres escenarios sobre el código final, sin errores de JavaScript.
Capturas/HTML final en `ui-verified/`; incluye rechazo fullscreen simulado y el HTML generado que se abrió offline.
No se usó preview_* ni navegador manual.

## QA que retiene el padre

1. Repetir los tres estados anteriores con `--blank-docs` en instancias aisladas; nunca arrancar estos escenarios sin ese flag.
2. Abrir mediante preview_* un fixture temporal y crear/editar/quitar enlaces desde el inspector. Verificar 320 px,
   una confirmación/un undo, enlace roto tras borrar destino y reparación.
3. Desde gesto real: Jugar, fullscreen, salir de fullscreen, Escape para overlay/sesión, foco de regreso. Si requestFullscreen
   es rechazado, registrar el rechazo real y la posibilidad de reintentar (la prueba local anterior solo simuló esa rama).
4. Descargar mediante el botón **Descargar HTML interactivo** y abrir el archivo descargado con Jav detenido o sin conexión.
   Repetir click/hover/delay/overlay/back/reiniciar/fullscreen con entrada real; verificar imágenes/fuentes/iconos del fixture.
5. Revisar snapshot/revisión, timers, aislamiento de zona y rechazo critic desde MCP/WS según criterio independiente Astra.

No ejecutados por este implementador: preview_* y aceptación independiente, fullscreen nativo, Electron empaquetado,
Safari/Firefox, segunda pantalla, PowerPoint o automatización con accesibilidad. No se reintentaron los bloqueos externos de Sprint 8.
No se acredita fidelidad en plataformas no ejecutadas.

## Límites y estado de entrega

Cambios fuera de alcance: ninguno. AgentChat lazy es el ajuste de peso necesario; no cambia el contrato del chat.
TASKS.md, docs/sprint8-status.md, docs/sprint8-cross-browser-acceptance.md y documents/.attachments/ eran cambios ajenos y no se editaron.
La spec 040 ya era un archivo sin seguimiento preparado por el padre y se dejó intacta. Sin documentos reales, configuraciones globales,
credenciales, permisos, nuevas dependencias, publicaciones ni cambios de arquitectura o topes.

Registro de ruta: actual_route=native; actual_model=gpt-6.1-sol (runtime del host), esfuerzo medium; requested_route/model/effort
corresponden a la instrucción directa del padre. implementation_engine_binding=null, fallback_reason=null, run_id=null,
source_kind=plan, source_digest=null, unit_receipts=null, plan_checkpoint=null, standalone_shipping_skipped=true.
U-IDs: no definidos por la spec. Decisiones session-settled en conflicto: ninguna. Sin commit por prohibición expresa del padre.
