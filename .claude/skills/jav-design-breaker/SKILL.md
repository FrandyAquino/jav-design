---
name: jav-design-breaker
description: "Revisión adversarial reproducible de flujos del editor Jav: transiciones async, overlays, teclado, streaming, rendimiento medido y paridad funcional. Produce hallazgos, matriz de cobertura y recibo de retest; no implementa fixes. Úsalo cuando haya que aceptar un refactor amplio del chrome o para el retest de hallazgos."
---

# Jav design breaker

Usar para una revisión crítica solicitada, aceptación de un refactor amplio o recheck de hallazgos. No convierte cualquier cambio menor en una auditoría global. La responsabilidad de implementar sigue en el agente dueño de la superficie.

## Preparar una prueba que pueda fallar

1. Leer `AGENTS.md` y el alcance vigente. Registrar HEAD, diff/untracked relevantes, runtime, build exacto, fixture, viewport/DPR, tema, reduced motion, conexión y modelo/proveedor simulado o real. No hacer stash ni revertir trabajo concurrente para obtener una baseline.
2. Abrir [matriz de aceptación](../../../docs/design/arc-research/acceptance-matrix.md); escoger las familias afectadas y sus vecinas. Para un encargo «toda la app», conservar las 31 familias y el inventario de 28 áreas de chat: no omitir las que no cupieron en el tiempo disponible.
3. Por cada acción, nombrar entrada, estado inicial, efecto esperado, destino del dato y mecanismo de confirmación. «Guardar» sin una señal autoritativa de guardado no es criterio de aceptación.
4. Ejecutar primero el camino normal; después los ataques relevantes. No confundir que un harness falló al arrancar con reproducir el fallo del producto. Ante un selector viejo, volver al DOM real y distinguir contrato cambiado de funcionalidad eliminada antes de editar la prueba.

## Ataques que cambian decisiones

- **Texto/contexto:** nombre vacío, largo hasta límite y fuera de límite, unicode/composición IME, markdown hostil, error largo, lista vacía, miles de filas/mensajes, IDs estables después de renombrar.
- **Overlays:** abrir con ratón y cerrar con teclado; popup dentro de modal; modal abierto desde un popup; Escape en campo editable; Tab/Shift+Tab en carga/error; trigger desmontado. `inert` no bloquea listeners globales en captura. Un portal no conserva `previousElementSibling` como relación con el disparador.
- **Async:** pending → ack/reject/timeout/disconnect, doble clic/Enter, dos refs fuera de orden, late ack tras unknown, cancelar mientras carga, cambiar documento/hilo antes del resultado. Unknown conserva información y nunca autoriza replay automático. Solo recibo/snapshot contractual confirma una escritura.
- **Chat:** enviar con texto/skill/adjuntos → salir de Agente → volver → rechazo; nuevo borrador mientras falla otro envío; quitar cola dos veces; recuperación de imágenes; cambiar proveedor/modelo/effort durante stream sin modificar el turno ya iniciado. Cambiar solo el texto de una respuesta, sin cambiar count/status, debe actualizar el seguimiento al final; alejarse/copy debe detenerlo.
- **Canvas/paneles:** pan/zoom/selección junto a streaming; resize perdido/cancelado, panel min/max, documento con muchos nodos, materialización para captura y retorno. No aceptar menos nodos, menos mensajes o supresión de warnings como optimización sin contrato aprobado.
- **Motion:** reabrir durante salida, invertir durante entrada, reduced motion activado en vivo. Nada esencial espera a que termine una animación; no blur/reveal por token, números no anuncian estados falsos por rebote.
- **Arc:** comprobar componente/props reales, fuente/licencia/dependencias, localización, tema y reduced motion explícito. Rechazar datos demo, botones sin handler real y save simulado; no publicar token ni Pro fuente como kit exportable.

## Mediciones y accesibilidad

Rendimiento: mismo build/fixture/runtime, calentamiento y caché descritos, procesos de benchmark serializados y sin HMR contaminando la muestra. Para p50/p95 de una interacción, conservar muestras crudas, cantidad y método; no calcular «p95» a partir de tres totales ni denominar INP al siguiente RAF. Separar carga fría/caliente, tiempo del proveedor, transporte, commit React, layout y paint. Un resultado acotado por vsync se declara así. Los presupuestos se fijan antes de evaluar; sin presupuesto o baseline comparable, informar medida y límite, no «rápido».

WCAG 2.2/APG: teclado operable, nombre/rol/valor, errores vinculados, foco visible no tapado, objetivos de 24 px o excepción justificada, texto 4.5:1 y no-texto 3:1 donde aplique, gestos con alternativa de puntero, anuncios de estado discretos. Tabs de activación automática requieren contenido sin latencia perceptible; si se difiere carga, comprobar prefetch o activación manual. Modal y popover no modal tienen contratos distintos. La auditoría de árbol/axe no acredita lector de pantalla real.

## Fuentes del proyecto

- `src/editor/ui/Popover.tsx` (`popoverTriggerOf`), `ui/EditorDialog.tsx`, `ui/useReducedMotion.ts`: capas, asociación de trigger y movimiento explícito.
- `src/editor/features/home/Home.tsx`, `app/EditorHotkeys.tsx` (con `state/appHotkeys.ts`), `features/canvas/useCanvasKeys.ts`, `state/modeHotkeys.ts` y capas drawing/crop/path: aislamiento de teclado, escalera de Escape y teclas mantenidas (`scripts/check-canvas-mode-keys.ts`).
- `src/editor/features/agent/{Conversation,Composer,ModelPicker,ModePicker,AgentSettings}.tsx`, `useComposerSend.ts`, `deliveryLedger.ts`: propietario de UI y entrega. Verificar la ruta vigente con `rg --files`; no inventar un módulo si se movió.
- `src/editor/state/store.ts`, `renderStore.ts`, `services/net.ts`, `core/agents/threadDelta.ts`, `server/editor/threadPublisher.ts`: identidad y sincronización.
- `src/server/api`, `server/registries/settings.ts`, `core/operations`: guardas, secretos y mutación atómica. UI nunca sustituye estas fronteras.
- [Inventario de diseño](../../../docs/design/arc-research/design-accessibility.md), [chat](../../../docs/design/arc-research/chat-interactions.md), [adopción Arc](../../../docs/design/arc-research/arc-adoption.md): contexto y evidencias, no dispensas permanentes.

## Hallazgo y retest

Severidad en el formato común de la fábrica: `[alta]` daño grave, exposición de credencial, pérdida de trabajo, mutación en destino equivocado o flujo central bloqueado; `[media]` acción/foco inaccesible, estado falso o degradación reproducible relevante; `[baja]` inconsistencia localizada sin bloqueo. No uses P0–P3: si aparecen, el parser los lee como P0→alta, P1→media, P2/P3→baja (más laxo que esta escala), así que escribe siempre la forma común. No elevar gusto personal a alta; no rebajar pérdida de datos por ser preexistente.

Por hallazgo, una línea `[alta|media|baja] archivo:línea — problema — escenario — arreglo` seguida, si hace falta, del detalle:

```text
ID / severidad / estado: CONFIRMADO | INFERIDO
Flujo y precondición:
Entrada → efecto observado → efecto esperado:
Fuente y artefacto (ruta, comando, fixture):
Causa y alcance (regresión/preexistente/entorno):
Corrección mínima propuesta:
Retest del caso original y caso vecino:
Responsable / estado de cierre:
```

Un retest usa el árbol corregido, repite el caso que falló y registra qué cambió. «Leí el fix» es revisión estática, no retest ejecutado. Si la corrección altera un contrato deliberado, devolver la decisión al coordinador con alternativas; no arreglarlo debilitando el test.

## Recibo de evidencia

```text
Alcance: familias/acciones/celdas incluidas y excluidas
Árbol: HEAD + diff relevante; build/artefacto y fecha
Entorno: runtime/versiones/viewport/DPR/tema/motion/fixture
Ejecución: comandos exactos y resultado; muestras y capturas
Cobertura: PASA / FALLA / NO VERIFICADO / NO APLICA por celda
Hallazgos: IDs, severidades, dueño, evidencia y estado
Retests: caso original + vecino + resultado sobre árbol corregido
Límites: proveedores/native/lector/FPS que no se comprobaron
```

Última línea exacta: `VEREDICTO: CAMBIOS` si queda un hallazgo alto/medio confirmado **o falta un gate indispensable** (dilo en «Límites» como evidencia insuficiente); `VEREDICTO: APROBADO` solo si todos los gates declarados se ejecutaron y no quedan bloqueos, y vale únicamente para el alcance del recibo.

No emitir una aprobación global desde un subconjunto de capturas. No aprobar con hallazgos altos o medios confirmados pendientes en el alcance. La persona que implementó puede autoexaminar, pero no presentarse como revisión independiente. El coordinador recibe hallazgos y hace mejoras; el breaker valida después, sin editar producto ni fabricar recibos de fábrica.
