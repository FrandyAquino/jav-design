# Desenredar el codebase (`/untangle-codebase`)

Refactor por pasadas en la rama `refactor/untangle`. Cada pasada sigue la skill: lista de problemas sin tocar
nada, rediseño (cada arreglo encima de los problemas que resuelve), implementación y revisión con subagentes.
Una pasada termina con `npm run typecheck && npm test`, la prueba de arquitectura y la comparación con la línea base.

## Línea base (2026-11-10, `b473505`)

- `npm run typecheck`: sin errores.
- `npm test`: 3713 pruebas, 3713 pasan, 0 fallan, 0 omitidas.
- Foto de exportaciones: `npx tsx scripts/untangle-export-golden.ts <salida.json>` (todos los kits en todos los formatos; comparar con `cmp`).
- Grafo: `npx tsx scripts/untangle-deps.ts [--dir src/server] [--top 20] [--json]` (carpetas, fan-in/out, ciclos). 0 ciclos en `src/server/api`.

## Pasadas

| # | Área | Estado | Bitácora |
|---|---|---|---|
| 1 | Capacidades de agentes: `mcp.ts`, RPC, `toolsFor`, guías | Rondas A y B hechas | [pass-01-agent-capabilities.md](pass-01-agent-capabilities.md) |
| 2 | Protocolo WebSocket editor ↔ servidor (`net.ts`, `messages.ts`) | Hecha (C1–C3) | [pass-02-ws-protocol.md](pass-02-ws-protocol.md) |
| 3 | Almacenamiento (`DocStore`, `documents.ts`) | Hecha (D1–D4; partir la clase, anotado) | [pass-03-storage.md](pass-03-storage.md) |
| 4 | Modelo y operaciones (`schema.ts`, `ops.ts`, `types.ts`) | Hecha (E1–E4) | [pass-04-model-ops.md](pass-04-model-ops.md) |
| 5 | Exportación (`exportReact.ts`) | Hecha (F1–F3; salida idéntica byte a byte) | [pass-05-export.md](pass-05-export.md) |
| 6 | Editor (Inspector, App, agente, capas) | Hecha (H1–H4; lo grande, anotado) | [pass-06-editor.md](pass-06-editor.md) |
| 7 | `scripts/` y la fábrica | Hecha (I1–I4; arnés común, anotado) | [pass-07-scripts.md](pass-07-scripts.md) |
| 8 | Comentarios (opción elegida; pruebas no) | Hecha (~735 líneas, solo comentarios) | [pass-08-comments.md](pass-08-comments.md) |

## Reglas del proyecto que manda sobre la skill

- Seguridad no es «caso especial»: topes, `READ_TOOLS`/`GROUP_DENIED`, `readOnlyOf`, `zoneOf`, Host/Origin y los
  tiempos máximos existen a propósito. Se pueden mover y unificar, nunca quitar ni relajar.
- Mover archivos o capas obliga a actualizar `AGENTS.md`, `tests/architecture.test.ts` y las rutas de `.claude/skills/`.
- Comentarios en español; se conservan los que explican una razón externa (seguridad, proveedores, Electron).
