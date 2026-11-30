# Harnesses internos de QA

`ui-shots.ts` conserva el arranque, aislamiento, registro de estados, capturas y limpieza. Los módulos de `scripts/shots/` reciben `Page` y dependencias explícitas; importarlos no arranca Chrome, un servidor ni agentes.

## Grupos y recuperación

- `agentGroups.ts`: 14 hilos de tres grupos, sus identidades y zonas, inyección WS y controles del lanzador/barra/conversaciones. `SHOT_THREADS` contiene las mismas semillas que se escriben en el historial temporal; la UI recibe los cambios de estado simulados por WS.
- `agentCliFixtures.ts`: ejecutables falsos `claude` y `codex`, antepuestos al PATH únicamente del servidor aislado. Conserva los formatos anteriores de control, log, stdin y respuestas.
- `agentRecovery.ts`: estado `agent-group-recovery`. El interceptor se instala antes de interactuar y retiene todas las órdenes `agent:recoverGroup`; ninguna llega al servidor. Bloquea además los envíos/lanzamientos de agentes. Las respuestas usan el contrato real `agent:group-recovery-result`, pero son simuladas.

La recuperación comprueba pausa frente a resultado incierto, reanudar deshabilitado en este último, Volver/Escape/clic exterior sin peticiones, una petición por doble clic, contexto y diálogo conservados tras rechazo, y reintento explícito con referencia nueva. El interceptor se restaura y el editor se recarga en `finally`. La observación de ops se instala antes del interceptor para no eludirla al delegar en el transporte previo. Esto no acredita recuperación real de procesos ni durabilidad nativa.

El mismo estado inyecta un hilo normal con `deliveryVerification`: captura el detalle expandido de `stale`, `unverified` y `verified` (`agent-group-recovery-delivery-*.png`), comprueba los contadores excluyendo raíces eliminadas y la aclaración sobre revisión visual. Verifica que el pie desaparece con hilo `running`, de equipo o estado `not-required`. Son resúmenes simulados por WS; no constituyen evidencia de capturas/auditorías ejecutadas por un agente.

El escenario `s6wb-board-toggle` consulta los menús actuales Selección, Dibujar e Insertar contenido, comprueba las herramientas que contienen y accede al chat por Agentes. La herramienta activa se lee del botón/grupo presionado y su descripción accesible. Se conservan los controles de cámara, selección, preferencias y ausencia de ops. `ui-panel-controls` mantiene su cobertura independiente sin cambios.

## Inventario y aislamiento

Antes de extraer: `ui-shots.ts` tenía 17 185 líneas. Una lectura AST de TypeScript encontró **452 identificadores literales únicos de estado**: 365 en el archivo principal y 87 en módulos, sin duplicados. Después: **453**, sin pérdidas; solo se añade `agent-group-recovery`. El recuento es estático (propiedades con `about` o llamadas `st`/`state`), no una afirmación sobre estados generados dinámicamente. Los identificadores, orden y argumentos CLI anteriores se conservan.

La extracción no cambia `assertSafePorts`, la carpeta temporal de documentos, el perfil aislado de Chrome ni `JAV_PRIVATE_DIR`, fuentes, skills y modelos temporales. `--blank-docs` permite ejecutar los escenarios siguientes sin copiar documentos personales. No usar un servidor del usuario ni seleccionar documentos reales para completar estos fixtures.

## Parser de respuestas de equipos

`teamJson.ts` sigue rechazando entradas de más de 200 000 caracteres y limita a 64 los reinicios del escaneo de objetos desequilibrados. Buscar primero el cierre de una cerca evita el retroceso cuadrático de la regexp anterior con una etiqueta larga sin cierre. La lectura de cabecera conserva idioma, espacios y posición final. Los candidatos vacíos se descartan antes de `JSON.parse`, evitando miles de excepciones con backticks consecutivos.

La prueba hostil exige ahora el error accionable para cada entrada; antes lo capturaba sin comprobarlo. Mantiene el presupuesto de **200 ms de CPU por entrada**, y publica también tiempo de reloj. Cada archivo de `node:test` usa su propio proceso: la CPU distingue coste del parser de las pausas de planificación causadas por otras pruebas/builds. No equivale a una garantía de latencia de pared bajo carga. Para comparar rendimiento, ejecutar aislado y conservar los diagnósticos:

```sh
node --import tsx --test --test-concurrency=1 tests/core/agents/teamJson.test.ts
```

Evidencia local de esta implementación: una etiqueta sin cierre de 4k/8k/16k caracteres tardó 0,9/3,1/12,4 ms con la regexp anterior (crecimiento cuadrático); con el escaneo corregido, 199k tarda aproximadamente 0,1 ms. La optimización de candidatos vacíos, medida por separado con calentamiento y cinco repeticiones de 198k backticks, pasó de mediana 44,71 ms a 2,99 ms. Son mediciones locales, no límites universales.

## Verificación

Pruebas enfocadas sin navegador, puertos ni modelos:

```sh
node --import tsx --test tests/core/agents/teamJson.test.ts tests/scripts/shots/agentGroups.test.ts tests/scripts/shots/agentRecovery.test.ts
```

Resultado durante la implementación: **17/17**. Cubren el parser, integridad de semillas, idempotencia/inyección del gancho WS y bloqueo/intercepción/restauración del transporte de recuperación. No sustituyen el QA visual.

Después de integrar y ejecutar `npm run typecheck && npm test`, construir el renderer actual mediante el harness y ejecutar Chrome aislado (elegir otro puerto libre si hace falta):

```sh
npx tsx scripts/ui-shots.ts --blank-docs --port 4590 --states s6wb-board-toggle,ui-panel-controls,agent-group-recovery,agent-group-bar,agent-group-done,agent-group-narrow,agent-group-threads
```

Durante esta unidad no se ejecutaron build, suite completa, Chrome ni app. El comando visual queda a cargo de la integración; inspeccionar PNG y `report.json` antes de afirmar aceptación visual. Usar `--no-build` solo cuando el renderer en `dist` corresponda a las fuentes actuales.
