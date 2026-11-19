# Equipos coordinados

## Resultado

La persona describe un objetivo y selecciona o menciona un frame existente. El equipo conserva ese documento, página y frame durante todo el encargo. El coordinador divide el objetivo en tareas, comparte decisiones, ejecuta las independientes en paralelo y revisa el documento resultante. No crea una pantalla por trabajador. Comparar variantes sigue siendo una intención separada.

El contrato de alcance y aceptación es la sección «Sprint 16» de `TASKS.md`.

## Modelo y ejecución

`core/agents/team.ts` define objetivo, destino, opciones, participantes, tareas, dependencias, criterios, ámbitos, mensajes y estados. `teamTarget.ts` infiere un destino único y rechaza ambigüedades. Los ámbitos declaran raíces, componentes, variables y temas; tareas que comparten propiedad requieren dependencias explícitas.

`server/agents/teamRuntime.ts` conserva los encargos y sus límites. `teamExecution.ts` pide un plan JSON a un proceso real de agente, valida el plan, programa tareas compatibles y encarga la revisión final. `teamWorker.ts` recibe propuestas de operaciones y las confirma mediante el batch existente. Los participantes tienen acceso de lectura y al canal de mensajes; no pueden escribir directamente ni lanzar equipos recursivos.

Se reserva primero al coordinador. El ancho de las dependencias del plan determina los trabajadores necesarios, hasta el máximo configurado. Sus identidades se conservan si el encargo se corrige o reanuda. Los componentes compartidos existentes deben estar vinculados al frame objetivo.

La comparación de la lectura original y la validación del documento resultante se realizan bajo el candado del batch. Cambios humanos en el ámbito, ancestros o recursos compartidos invalidan la propuesta. La revisión exige lectura y captura reales, todos los criterios aprobados y una revisión del documento que no haya cambiado durante la comprobación.

Los mensajes estructurados comunican progreso, resultados, decisiones, solicitudes y bloqueos. Un bloqueo o una revisión rechazada devuelve el control al coordinador dentro de los límites de rondas, reintentos, tiempo y uso. Corregir el objetivo detiene el trabajo anterior antes de replantear. Detener cancela los procesos y tareas pendientes.

Una solicitud o bloqueo de un trabajador obtiene una respuesta del coordinador durante la ejecución. Las consultas se serializan, cuentan dentro de los límites globales y tienen un máximo persistido de 20 por encargo. Si el tiempo vence mientras una corrección espera la parada, se confirma el objetivo corregido con estado detenido y motivo explícito, sin lanzar procesos fuera del presupuesto.

## Persistencia y reversión

`server/agents/teamStorage.ts` guarda estado y checkpoints en `.teams/`, dentro del directorio de documentos, con archivos privados y reemplazo atómico. Una intención de escritura guarda las huellas anterior y posterior; al recuperar se reconcilia sin reproducir operaciones de resultado desconocido.

Después de reiniciar, los procesos anteriores se consideran interrumpidos. Reanudar es explícito y relee el documento vigente. La reversión usa el checkpoint conjunto bajo el candado, conserva ediciones intercaladas y devuelve conflictos. Un checkpoint no es una copia completa que sustituye el documento.

Los checkpoints de equipo conservan el orden de hermanos para detectar reordenaciones humanas incluso cuando un índice individual coincide. Un fallo de persistencia posterior a un batch confirmado no repite la propuesta. Archivar un equipo inactivo libera uno de los 20 cupos y conserva estado/checkpoint en `.teams/archive/`; sale de la lista de control y requiere confirmación explícita en el editor. No cambia el diseño.

## Interfaces

- WS: `team:request` con `ref`, `action` y los campos de la acción; respuesta `team:result`; eventos `team:state`. Las conexiones nuevas reciben el estado y presencia actuales.
- Acciones: `launch`, `status`, `correct`, `stop`, `resume`, `revert`, `archive`. Corregir, reanudar, revertir y archivar comparan `expectedGeneration`.
- MCP: `jav_team_launch`, `jav_team_status`, `jav_team_correct`, `jav_team_stop`, `jav_team_resume`, `jav_team_revert`, `jav_team_archive`. `jav_team_message` identifica al participante por su identidad interna vigente.
- Las herramientas de control no se conceden a agentes del chat; la defensa también existe en RPC. Los grupos antiguos conservan sus contratos.

## Evidencia

Las pruebas de dominio y runtime comprueban ámbitos, conflictos, solapamiento, mensajes, cancelación, recuperación y reversión. Los fixtures no acreditan proveedores reales. `scripts/check-sprint16-live.ts --live` usa documentos, servidor y Chrome aislados, con Codex explícito, para comprobar el resultado y el solapamiento reales. La interfaz y los overlays requieren además sus capturas de aceptación.

Codex informa tokens, pero no un coste monetario verificable. No se presenta su uso como un presupuesto USD garantizado. La aceptación local tampoco certifica Electron empaquetado, Safari, Firefox ni recuperación ante pérdida eléctrica.
