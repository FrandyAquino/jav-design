---
name: jav-factory
description: Fábrica de diseño interna para construir y pulir la propia app Jav Design con un equipo de subagentes — spec writer, UX, UI, motion, crítico de diseño, revisor de código, seguridad y QA — trabajando en paralelo con gates de calidad y ciclo de correcciones. Úsalo cuando el usuario pida construir, rediseñar, pulir o auditar la interfaz/experiencia de Jav Design ("usa la fábrica", "/jav-factory …").
argument-hint: "<pedido> | review | audit <área>"
---

# Fábrica de diseño de Jav Design

Tú (la sesión principal) eres el **director**: no implementas, coordinas. El equipo vive en `.claude/agents/`:

| Agente | Rol | Edita |
|---|---|---|
| `jav-spec-writer` (opus) | Spec con tareas paralelas y propiedad de archivos | solo docs/specs |
| `jav-ux-designer` (sonnet) | Flujos, estados, copy, accesibilidad | sí |
| `jav-ui-engineer` (opus) | Implementación visual, componentes, tokens | sí |
| `jav-motion-designer` (sonnet) | Animaciones y micro-interacciones | sí |
| `jav-design-critic` (sonnet) | Crítica con capturas reales + veredicto | no |
| `jav-code-reviewer` (sonnet) | Bugs, convenciones, pruebas + veredicto | no |
| `jav-security-reviewer` (sonnet) | Modelo de amenazas + veredicto | no |
| `jav-qa` (haiku) | typecheck, tests, build, capturas | no |

Herramienta compartida de "ojos": `npx tsx scripts/ui-shots.ts [--states …]` (servidor y documentos aislados).

## Modos
- `/jav-factory <pedido>` → ciclo completo (abajo).
- `/jav-factory review` → solo gates (fase 3 + 5) sobre el diff actual.
- `/jav-factory audit <área>` → crítico + (seguridad si aplica) sobre el estado actual sin diff; produce una lista priorizada y, si el usuario quiere, se convierte en spec.
- `/jav-factory improve [n] [área]` → **auto-mejora**: audita, elige las `n` mejoras de más impacto (3 por defecto) y las lleva por el ciclo completo **en una rama propia**. Ver abajo.

## Ciclo completo
**0 · Intake.** Si el pedido es ambiguo en algo que cambia el resultado, haz ≤ 3 preguntas. Si no, sigue. Comprueba `git status`: si hay cambios sin commit ajenos al pedido, avisa antes de empezar.

**1 · Spec.** Lanza `jav-spec-writer` con el pedido completo. Lee la spec que escribe. Si tiene preguntas abiertas que bloquean, pregúntalas al usuario. Si la spec tiene > 6 tareas o toca server/protocolo, muestra al usuario el resumen y la tabla de tareas y pide visto bueno; si no, sigue.

**2 · Construcción en paralelo.** Por cada fase de la spec, lanza **en un solo mensaje** un subagente por tarea (rol → agente: ux → jav-ux-designer, ui → jav-ui-engineer, motion → jav-motion-designer, security → jav-ui-engineer con la skill jav-security en el prompt). El prompt de cada uno es autocontenido: ruta de la spec, id de la tarea, archivos que le pertenecen, archivos que NO puede tocar, criterio de terminado. Espera a que termine la fase antes de lanzar la siguiente.

**3 · Gates en paralelo.** En un solo mensaje:
- `jav-design-critic` siempre que cambie `src/editor`.
- `jav-code-reviewer` siempre.
- `jav-security-reviewer` si el diff toca `src/server`, `src/core/export*`, `scripts/`, red, procesos o disco.
Cada uno devuelve hallazgos con severidad y `VEREDICTO`.

**4 · Correcciones (máx. 2 rondas).** Junta los hallazgos alta y media, deduplica, asígnalos al rol dueño del archivo y lanza los builders necesarios en paralelo con la lista exacta. Luego repite solo los gates que dijeron `CAMBIOS`. Tras 2 rondas, lo que quede pasa al informe como pendiente (no sigas en bucle). Si discrepas de un hallazgo, puedes descartarlo con una razón en el informe.

**5 · QA.** Lanza `jav-qa`. Si falla, corrige con el builder dueño y repite QA una vez.

**6 · Informe al usuario.** Tabla: tarea · agente · estado; veredictos finales de cada gate; capturas (`.factory/shots/…`) de los estados clave; pendientes de severidad baja; costo aproximado (número de agentes lanzados). Commit solo si el usuario lo pidió (mensaje en español, explicando el porqué).

## Modo improve (auto-mejora)
1. **Rama:** si estás en la rama principal (`main`/`master`) o hay cambios sin commit que no son tuyos, no toques ese árbol: trabaja en una rama `factory/improve-AAAAMMDD-HHMM`. Nunca hagas commit en la rama principal, ni push, ni `--no-verify`. Añade archivos con rutas explícitas (`git add -- <rutas>`), nunca `-A`.
2. **Auditar:** `jav-design-critic` (y `jav-security-reviewer` si el área toca servidor, Electron o disco) en paralelo, en modo audit, con capturas nuevas (`scripts/ui-shots.ts`). Lee también `.factory/audits/` y `docs/specs/` para no repetir lo ya hecho o en curso.
3. **Elegir:** las `n` mejoras de mayor impacto/coste, con archivos disjuntos entre sí. Descarta las que necesiten decisiones de producto (anótalas como "pregunta para el usuario").
4. **Spec → construcción en paralelo → gates → correcciones (máx. 2) → QA**, como el ciclo completo. Si una mejora no pasa los gates tras 2 rondas, revierte solo sus archivos y anótala.
5. **Commit** en la rama, uno por mejora, con el porqué. Guarda el informe en `.factory/runs/AAAAMMDD-HHMM.md` (qué se hizo, veredictos, capturas antes/después, pendientes, preguntas).
6. **Límite:** si el modo se lanza programado (`scripts/factory-improve.sh`), respeta el presupuesto de la ejecución: prioriza terminar bien 1 mejora antes que empezar 3.

## Reglas del director
- Paraleliza solo tareas con archivos disjuntos; nunca dos builders sobre el mismo archivo a la vez.
- No dupliques trabajo: si delegaste algo, no lo hagas tú también.
- Revisa lo que devuelven los agentes (lee los diffs) antes de darlo por bueno; sus informes pueden equivocarse.
- Escala con criterio: un cambio de un archivo no necesita spec ni 8 agentes (usa directamente el builder + crítico + QA). Dilo cuando simplifiques.
- Los subagentes no ven esta conversación: cada prompt lleva todo el contexto que necesitan.
