# Integración entre sprints

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

## Integración de Sprints 10–12

Contratos y evidencia conjunta en `docs/sprints-10-12-integration.md`. No sustituir warnings/CSS/fuentes responsive por Code Connect: los componentes conectados dentro de proyección responsive se exportan visualmente con aviso. Un conjunto de variantes no es viewport ejecutable de `code`.

`brand.guide.*` está fuera del intercambio genérico de tokens; el import lo rechaza incluso en nombres restaurados y aliases. JSON con tokens que también son prefijos usa hojas reversibles y metadata `org.jav-design.originalName`; `value` puede ser nombre de grupo, no siempre un token Style Dictionary.

Copias de formato eliminan perfiles responsive y código ejecutable, conservando el resultado visual estático; localización React raster se rechaza. Quitar Code Connect solo a raíces despromovidas, conservar conexiones válidas anidadas; limpiar devReady de copias modificadas. CommentsOverlay invalida medidas al cambiar preview responsive, manteniendo pan/zoom sin remontar raíces. Historial y capturas siguen inertes.

## Integración de Sprints 13–14

Conservar conjuntamente defaults RPC por persona y `getNodes.dataRead`; la lectura paginada y sus guardas no sustituyen el contexto de la persona. Ramas valida el documento fusionado con `dataDocumentProblem`: chart no puede ocultar hijos ni coexistir con code, tampoco por overrides. Plugins conserva table/chart/pathText y sus guardas mediante el batch existente.

La revisión de ramas desglosa celdas/anchos de tablas y fuentes de gráficos por fragmentos; la paginación y el token cuentan esas entradas reales. No volver a resumir una matriz modificada solo por su longitud. Pruebas conjuntas en `tests/server/api/sprints13And14.test.ts`; evidencia en `docs/sprints-13-14-integration.md`.
