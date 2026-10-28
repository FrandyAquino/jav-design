---
name: jav-spec
description: Plantilla y reglas para escribir specs de funcionalidades de Jav Design en docs/specs/ — objetivo, flujos, estados, criterios de aceptación y reparto de tareas en paralelo por rol con propiedad de archivos. Úsalo antes de implementar cualquier cambio de más de un archivo.
user-invocable: false
---

# Specs de Jav Design

Una spec convierte un pedido en trabajo que varios agentes pueden hacer **en paralelo sin pisarse**. Va en `docs/specs/NNN-slug.md` (NNN = siguiente número de 3 dígitos).

## Antes de escribir
- Lee `CLAUDE.md`, el código afectado y las skills jav-app-ui / jav-app-ux / jav-motion / jav-security según el tema.
- Mira el estado actual con `npx tsx scripts/ui-shots.ts --states …` si es UI.
- Si el pedido es ambiguo en algo que cambia el diseño, anótalo en "Preguntas abiertas" (no inventes respuestas de negocio).

## Plantilla
```markdown
# NNN · Título

## Objetivo
Qué problema del usuario resuelve, en 2–3 frases. Qué NO entra (fuera de alcance).

## Experiencia
Flujo paso a paso desde el punto de vista del usuario. Atajos de teclado. Copy exacto de botones, títulos y errores.

## Estados
Vacío · cargando · error · lleno · desbordado · anchos mínimos · reduced motion. Para cada uno, qué se ve.

## Diseño visual y movimiento
Tokens, tamaños y primitivas a usar (de jav-app-ui). Animaciones con duración/easing (de jav-motion).

## Técnico
Archivos y módulos afectados, cambios en el modelo/servidor/protocolo, riesgos de seguridad (de jav-security) y de rendimiento.

## Tareas
| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | ux | … | src/editor/features/<área>/X.tsx | — |
| T2 | ui | … | src/editor/features/<área>/Y.tsx, src/editor/styles.css | — |
| T3 | motion | … | (solo clases en archivos de T1/T2 → depende de T1,T2) | T1, T2 |

## Criterios de aceptación
- [ ] Verificables: comportamiento, captura de estado X, prueba en `*.test.ts`, typecheck y build limpios.

## Preguntas abiertas
```

## Reglas del reparto
- Roles posibles: `ux` (flujos, estructura, estados, copy, a11y), `ui` (implementación visual y componentes), `motion` (animaciones y transiciones), `security` (cambios de endurecimiento en server). Un rol por tarea.
- **Cada archivo pertenece a una sola tarea por fase.** Si dos roles necesitan el mismo archivo, la segunda tarea depende de la primera (se hace después) o se extrae un componente nuevo.
- `styles.css`, `state/store.ts`, `services/net.ts`, `core/*` y `server/*` son compartidos: asígnalos a una sola tarea explícitamente.
- Tareas pequeñas (≤ ~300 líneas de cambio). Si es más, divide.
- Las tareas sin dependencias entre sí se ejecutan en paralelo; dilo explícitamente al final: "Fase A en paralelo: T1, T2 · Fase B: T3".
