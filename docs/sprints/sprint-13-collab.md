# Sprint 13 · Colaboración (specs 054–057)

Documento autoritativo de esta área, movido desde `AGENTS.md` (que conserva el resumen, las reglas transversales y la seguridad). Si cambias el área, actualiza este archivo en el mismo cambio.

### Sprint 13 · Colaboración (specs 054–057)

- `server/collaboration/presence.ts`: identidad efímera por conexión; `human:join/update` no escribe documentos. Overlay diferido fuera del mundo exportable, con montaje temporal liberado. El documento activo e historial siguen compartidos; las páginas de personas son independientes. Contexto de chat por conexión/mensaje en cola mediante símbolo interno, defaults del RPC ligados al encargo; nunca tomar página/selección de otra ventana. No abrir acceso LAN ni relajar Host/Origin.
- `core/branches/` fusiona tres vías por IDs/campos, con órdenes atómicos y conflictos explícitos. `server/branches/` guarda bases privadas; `branchesRpc` bloquea ambos documentos en orden estable, fija revisiones y exige revisión paginada completa antes de fusionar con respaldo duradero y commit condicional. Intención persistente y reconciliación por huellas, sin replay de escrituras desconocidas. No sustituir revisión por una fusión forzada.
- `core/plugins/` publica API v1 y permisos; `server/plugins/` ejecuta cada fuente en Chrome separado/origen opaco, sin Node ni red. La persona aprueba permisos y hash por ejecución; `pluginsRpc` fija revisión y confirma ops con `BATCH_GUARD`. Instalación/aprobación solo por WS del editor. Nunca evaluar fuente en Node ni darle DOM del editor.
- Analíticas de compartir son opt-in más consentimiento del visitante. `/s/<token>/view` ejecuta solo instrumentación fija por nonce; cada diseño sigue en iframe opaco sin scripts. Sesiones acotadas y métricas agregadas privadas; revocación invalida sesiones. `/s/<token>` y descarga permanecen inertes. Tiempo aproximado, no personas únicas.
- QA: estados `s13-people,s13-branches,s13-branch-pages,s13-plugins,s13-share`, `scripts/check-human-collaboration.ts` y `scripts/check-share-analytics.ts`. Límites y evidencia en `docs/sprint13-status.md`; no inferir aceptación nativa o remota.
