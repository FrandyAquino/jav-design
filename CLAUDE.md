@AGENTS.md

## Claude Code en este repo

- La guía completa (comandos, arquitectura, patrones, convenciones y seguridad) está en `AGENTS.md`, importado arriba. Es la fuente única: cambia ahí lo que valga para cualquier agente y deja aquí solo lo propio de Claude Code.
- Si mueves archivos o cambias una capa, actualiza `AGENTS.md`, las reglas de `tests/architecture.test.ts` y las rutas de las skills de `.claude/skills/` en el mismo cambio.

## Fábrica de diseño (equipo interno)

Para construir o pulir la UI/UX de la propia app usa `/jav-factory <pedido>` (o `review`, `audit <área>`, `improve`). Equipo en `.claude/agents/` (spec writer, UX, UI, motion, crítico, revisor de código, seguridad, QA) con skills en `.claude/skills/` (`jav-app-ui`, `jav-app-ux`, `jav-motion`, `jav-security`, `jav-critique-app`, `jav-spec`). Specs en `docs/specs/`.

- `npx tsx scripts/ui-shots.ts [--states design,variables,agent-empty,…]`: capturas con servidor y documentos aislados en `.factory/shots/` (sale con 1 si hay errores de JS). Los agentes la usan para ver la app.
- `scripts/factory.ts`: orquestador obligatorio de cada ciclo (estados, recibos de pruebas, candidato fijo, gate, aprobaciones humanas). La política está en `scripts/factory/policy.ts`; inventario y decisiones en `docs/jav-factory/`.
- `scripts/factory-improve.sh`: mejora autónoma en un worktree (`factory/improve-*` o `factory/task-*` con `FACTORY_TASK`). Hace commit solo en su rama; revisar y fusionar en `master` es tuyo.
- Las skills describen el sistema real: si cambias tokens, primitivas o patrones, actualiza la skill en el mismo cambio.
