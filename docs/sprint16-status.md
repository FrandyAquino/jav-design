# Sprint 16 · Equipos coordinados

## Alcance y estado

Trabajo local en `sprint16/equipos-coordinados`, desde `d80cd6d`. Implementación y revisión exclusivamente con modelos OpenAI. Núcleo inicial en `9f3b37d`; interfaz, coordinación y correcciones integradas en `81585b7`. Aceptación final en `54c8710`; cierre local del 19 de noviembre de 2026. El Sprint 15 no forma parte de este cambio.

Contrato funcional: `TASKS.md`, sección Sprint 16. Contratos técnicos: `docs/specs/062-equipos-coordinados.md`.

## Evidencia registrada

- Backend inicial: typecheck y 434 pruebas focalizadas/regresión reportadas por el implementador. Integrador confirmó typecheck y 23 pruebas de dominio/runtime/arquitectura antes del commit.
- Primera suite integrada: **4187/4187**, 11 suites, sin fallos, cancelaciones ni omisiones, Node 24.22.2; `/tmp/jav-s16-full-tests.log`.
- Primer bundle integrado: **653095/675840 bytes gzip**, sin elevar límites; `/tmp/jav-s16-bundle.log`. Se construyó `dist` explícitamente antes de la aceptación visual; el comprobador de bundle no lo escribe.
- UI con fixtures: `.factory/shots/20261119-192727/`, estado `s16-team-fixtures`, sin errores JavaScript ni aserciones fallidas. Lanzamiento/error conserva borrador, presencia combinada con estados distintos, frame girado, temas claro/oscuro, reducción de movimiento y parada. PNG real idéntico con y sin overlay.
- El primer pase de fixtures `.factory/shots/20261119-192446/` fue fallido: faltaba habilitar Page y se leía mal el identificador del script CDP; el interceptor no actuó. Se corrigió el harness, se hicieron estrictos sus errores y se repitió sin relajar las aserciones. Ese primer pase no acredita la UI.

## Hallazgos reproducidos durante integración

- Configuración de esfuerzo no propagada al proceso del equipo: prueba roja y verde del `AgentRunner`; `options.effort` se valida y llega al CLI.
- Contexto grande podía reconstruir datos omitidos y superar el límite: prueba roja de 5,2 millones de caracteres; ahora el resumen completo permanece acotado y conserva identidad de tareas/destino sin binarios.
- Primer encargo real MCP: `.factory/sprint16-live/2026-11-19T19-24-45-627Z/`. Dos trabajadores solapados aplicaron los cambios y un trabajador verificó la integración; el cierre falló porque el parser concatenaba un comentario de progreso del revisor con su JSON final. No se acreditó éxito. Se corrigió seleccionando la respuesta final y se añadió regresión roja/verde.
- Primer intento desde UI: `.factory/sprint16-live/2026-11-19T19-31-16-150Z/`. Mencionar secciones del frame seleccionado se interpretaba como destino ambiguo. Se reprodujo en dominio y corrigió: las menciones dentro del subárbol seleccionado son compatibles; otros frames y selecciones múltiples siguen rechazándose.

## Límites

Fixtures acreditan contratos y estados UI, no proveedores reales. La aceptación real final y la resolución de la revisión independiente se registran abajo. Codex informa tokens, no coste monetario verificable; no se promete un tope USD con ese proveedor.

No se acredita Electron empaquetado, Safari/Firefox ni recuperación ante pérdida eléctrica. Sin remoto configurado, push ni publicación. Los assets y adjuntos sin seguimiento preexistentes permanecen fuera del trabajo.

## Revisión independiente y resolución

Recibo formal `status: complete`, ejecución `s16-20261119-review`, conservado en `.factory/sprint16-final/review/`. Diez lentes OpenAI revisaron corrección, estándares, pruebas, mantenimiento, paridad, seguridad, API, fiabilidad, adversarial y carreras de UI. El recibo original dice «Not ready»: la revisión coincidió con la integración y conserva hallazgos históricos y puertas de verificación. El integrador aplicó y probó las correcciones; no se presenta ese recibo como una aprobación independiente posterior de todos los cambios.

- Componentes ajenos: propiedad limitada a componentes vinculados al frame, comprobada tanto al validar el plan como al confirmar el resultado.
- Deshacer y orden humano: checkpoint con orden de hermanos; regresiones con índice cambiado y con el mismo índice, y round-trip del checkpoint por almacenamiento/reinicio.
- Comunicación: las solicitudes obtienen respuesta real del coordinador durante el trabajo; cola serial, consultas acotadas y contabilización global.
- Persistencia: un batch confirmado no vuelve al bucle de propuestas si falla el guardado posterior. La regresión inicialmente insertaba dos nodos por una sola tarea y ahora conserva uno.
- Corrección: rechazar un encargo sin presupuesto conserva su estado. Si el plazo vence durante la parada, se confirma el objetivo corregido con estado detenido y explicación explícita.
- Retención: archivar un equipo inactivo conserva historial/checkpoint en disco y libera cupo; probado el encargo 21 tras alcanzar el límite.
- Presencia: eventos externos con TTL, deduplicación de participantes internos y limpieza; los turnos intermedios del equipo no anuncian falsamente que terminó el encargo.
- Tamaño del equipo: primero se reserva el coordinador; el plan determina los trabajadores necesarios. Un encargo de una tarea con máximo cinco reserva únicamente dos participantes.

La simplificación previa reutilizó el catálogo de componentes existente, eliminó búsquedas repetidas e imports/campos sin uso. Las pruebas de comportamiento se conservaron.

## Aceptación ampliada

- `.factory/sprint16-live/2026-11-19T19-33-06-466Z/`: lanzamiento real desde UI, dos trabajadores con **34943 ms** de solapamiento, documento persistido con los mismos IDs, mensajes, revisión con lectura/captura, stop MCP y deshacer desde UI. Aprobado.
- `.factory/shots/20261119-200343/`: **14 capturas**, sin errores JS ni fallos. Añade un trabajador, presencia externa/caducidad, cambio de página y retorno, viewport estrecho, zoom real y recorte por ancestro. Se inspeccionaron las capturas y se comprobó PNG idéntico con/sin overlay.
- `.factory/sprint16-live/2026-11-19T20-03-21-024Z/`: parada activa, reinicio limpio con nuevo PID, reanudación/corrección y resultado revisado. Falló una aserción del harness al buscar el rol «coordinador» después de que ese participante pasara a «revisor». Las respuestas dirigidas constan en los mensajes 14 y 21; se corrigió la comprobación por identidad inicial estable. Ese intento no se marca como pase integral.
- Recuperación fixture: snapshot realmente persistido con una tarea aplicada y otra en curso; un runtime nuevo marca interrupción, no lanza procesos al cargar y reanuda conservando la primera entrega. Esto no simula ni acredita pérdida eléctrica.

Bundle final integrado: **653258/675840 bytes gzip**, sin elevar límite; `.factory/sprint16-final/bundle.json`.

## Cierre local

- **Typecheck aprobado** y **4202/4202 pruebas**, 11 suites, sin fallos, cancelaciones ni omisiones. Node 24.22.2; `.factory/sprint16-final/typecheck.log` y `suite.log`. La guarda de orden relativo sobrevivió también a la serialización y recarga del checkpoint (`order-persistence.log`).
- **Aceptación completa UI + MCP aprobada** en `.factory/sprint16-live/2026-11-19T20-15-45-380Z/`. Codex `gpt-6.1-sol`, esfuerzo `medium`, tres participantes asignados automáticamente. Dos trabajadores solaparon **62879 ms**. Documento final con los mismos IDs, geometría y contenedores, textos/estilos esperados y persistencia comprobada.
- El flujo real detuvo procesos activos, comprobó estabilidad del documento, reinició el servidor con nuevo PID y sin arranque automático, reanudó y corrigió el objetivo durante trabajo activo. Terminó en ronda 3/generación 2. Cada trabajador recibió una respuesta real del coordinador antes de proponer. La revisión ejecutó lectura y captura reales; se revirtió desde UI y se archivó por MCP, conservando el checkpoint privado y liberando el cupo.
- Recibos: `result.json`, `controls.json`, `restart.json`, `intervals.json`, `threads.json`, `archive.json` y capturas de ese directorio. El intento anterior `2026-11-19T20-09-45-716Z` completó diseño y reversión, pero falló por exigir que desapareciera también el overlay del cliente externo de aceptación. Se corrigió la aserción para retirar las identidades del equipo y se repitió el flujo entero.
- Se resolvieron los hallazgos y puertas de verificación de la revisión. Disposición del integrador en `.factory/sprint16-final/review-resolution.json`; el recibo independiente original permanece intacto. No quedan hallazgos aceptados pendientes dentro del alcance.
- Commits: `9f3b37d` (núcleo), `81585b7` (interfaz, coordinación y correcciones), `54c8710` (aceptación y persistencia de orden). `TASKS.md` registra las 33 tareas completadas.

El reinicio real fue limpio, después de una parada confirmada. Interrupción con trabajo parcial y resultado desconocido se cubren por fixtures; no se certifica caída abrupta, pérdida eléctrica ni plataformas nativas adicionales.
