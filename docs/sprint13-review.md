# Revisión y resolución · Sprint 13

Revisión independiente `ce-code-review`, modo agent, base `1330a92`, recibo `sprint13-20261118` en `/tmp/compound-engineering-501/ce-code-review/sprint13-20261118/review.json`. Estado del recibo: `complete`, veredicto inicial `Ready with fixes`. Once perspectivas de revisión, únicamente modelos OpenAI; siete hallazgos confirmados por validación. No se utilizó revisión de otro proveedor.

## Resolución

| Hallazgo | Corrección | Evidencia |
|---|---|---|
| #1 · Ciclos de alias tras fusionar | Variables y temas pasan por `applyVariablesPatch`; una combinación inválida produce conflicto, sin reparar en silencio. | Regresión roja/verde en `tests/core/branches/variables.test.ts`. |
| #2 · Commit aplicado pero registro de rama sin guardar | Intención privada duradera antes del commit; huellas de antes/resultado y respaldo. Flush y confirmación; reconciliación al listar/revisar, sin repetir mutaciones. Un estado intermedio desconocido permanece bloqueado. | Fallos antes de intención y después de commit, reapertura de DocStore y ausencia de doble undo en `tests/server/branches/reviewRecovery.test.ts`. |
| #3 · Cambios fuera de la revisión truncada | Paginación acotada ligada a ambas revisiones; lectura idempotente; token de fusión solo después de la última página. Totales explícitos. | Más de 1000 cambios, cursor falsificado/obsoleto y reintento; UI `s13-branch-pages`. |
| #4 · Contexto del agente tomado de otra ventana | Contexto confiable por conexión, transportado por símbolo interno y conservado en cada mensaje en cola. Runner y defaults del RPC usan documento/página/selección del encargo. Activar un documento explícitamente desde el agente libera ese contexto. | `tests/server/collaboration/{context,agentScope,session}.test.ts`; cola y batch real de DocStore. |
| #5 · Última posición del cursor descartada | Envío diferido final; cancelación al salir, cambiar documento o desconectar. | `tests/editor/services/humanTransport.test.ts`; dos editores reales, error final 0 px. |
| #6 · Cambio de página descartado por límite de cursores | Navegación y selección tienen caminos confirmados fuera del límite efímero. El último foco queda disponible para MCP externo sin mover otras ventanas. | `presenceLimits.test.ts`, `session.test.ts`, dos editores reales. |
| #7 · Selección grande recorrida completa por cada movimiento | Límite antes de validar, índice del documento y caché de selección. El cliente no retransmite más de 100 IDs con cada cursor. | `presenceLimits.test.ts`; prueba local con 10 000 nodos, 1000 IDs enviados y 17 actualizaciones conservó 100 IDs. |

La resolución la integró y verificó el agente principal con tests y QA; no se presenta como una segunda revisión independiente completa.

## Defectos adicionales reproducidos

- La revisión de una rama sin cambios en el original mostraba «Ausente → Ausente»: corregida la enumeración por campo; `reviewDetails.test.ts` falló antes del arreglo.
- El contenedor de analíticas heredaba una política que bloqueaba assets del iframe. Chrome mostró imagen de 0 px y WOFF2 sin cargar; tras permitir solo `img-src data:` y `font-src data:` en el contenedor confiable, imagen de 96 px y WOFF2 cargada. El iframe sigue opaco y el script hostil no se ejecuta. QA duradera en `scripts/check-share-analytics.ts`.
- Un callback de cierre antiguo podía borrar la identidad de una conexión nueva: el reset ahora sucede después de comprobar la conexión; regresión en `humanTransport.test.ts`.

## Simplificación

Revisión separada con `ce-simplify-code`: 1308 líneas fuente, modalidad single-pass, cinco criterios combinados. Aplicadas tres mejoras sin cambiar contratos: reutilización de `RESERVED_KEYS`, una serialización de presencia por emisión y reutilización del buffer de frames. Las pruebas de comportamiento se conservaron.

Los resultados finales, capturas, peso y límites de aceptación se registran en `sprint13-status.md`.
