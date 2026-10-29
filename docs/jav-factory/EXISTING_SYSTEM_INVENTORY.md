# jav-factory: inventario del sistema existente (fase 0)

Fecha: 2026-10-28 · Base: `192ec21` (master, árbol limpio) · Responde a la sección 2 del blueprint
`JAV_FACTORY_SOFTWARE_FACTORY_BLUEPRINT.md` y decide **reutilizar / extender / añadir** cada pieza.

## 1. Lo que es jav-factory hoy (y lo que no es)

El blueprint supone un *plugin dentro de la app de Electron* con registro de agentes, IPC y pantallas.
**No existe nada así.** jav-factory es una **fábrica de desarrollo** que vive en Claude Code y construye
la propia app Jav Design:

| Pieza | Dónde | Qué hace |
|---|---|---|
| Skill director | `.claude/skills/jav-factory/SKILL.md` | La sesión principal coordina: intake → spec → construcción en paralelo → gates → correcciones (máx. 2) → QA → informe. Modos `<pedido>`, `review`, `audit <área>`, `improve [n] [área]`. |
| Registro de agentes | `.claude/agents/*.md` (frontmatter `model`, `tools`, `disallowedTools`, `skills`) | 8 agentes. Es el registro: no hay otro. |
| Skills de conocimiento | `.claude/skills/jav-{spec,app-ui,app-ux,motion,security,critique-app}/SKILL.md` | Rúbricas y sistema real (tokens, primitivas, modelo de amenazas). Equivale al "Brain" del blueprint. |
| Ejecución desatendida | `scripts/factory-improve.sh` | Worktree + rama `factory/improve-*`/`factory/task-*`, `claude -p` con `--max-budget-usd` y allowlist de herramientas; sin push. |
| Ojos | `scripts/ui-shots.ts` | Capturas reales con servidor y documentos aislados; sale con 1 si hay errores de JS. |
| Artefactos | `docs/specs/NNN-*.md`, `.factory/{audits,runs,shots}/` (ignorado por git), `docs/reviews/` | Specs versionadas en git; informes y capturas locales. |

La app de escritorio (`desktop/main.ts`) **no conoce la fábrica**: su chat de agentes
(`src/server/agents/runner.ts`) es para *diseñar documentos .jav* por MCP con herramientas `jav_*`
únicamente, no para escribir código.

### Agentes existentes

| Agente | Modelo | Edita | Entradas → salidas | Rol lógico del blueprint |
|---|---|---|---|---|
| `jav-spec-writer` | opus | solo `docs/specs` (Write, sin Edit) | pedido → spec con tareas por rol y propiedad de archivos | Spec Writer + Planner (la spec ya trae el DAG por fases) |
| `jav-ux-designer` | sonnet | sí | tarea de spec → código + informe | Builder (UX) |
| `jav-ui-engineer` | opus | sí | tarea de spec → código + capturas | Builder (UI) |
| `jav-motion-designer` | sonnet | sí | tarea → animaciones | Builder (motion) |
| `jav-design-critic` | sonnet | no | diff + capturas → hallazgos `[alta\|media\|baja]` + `VEREDICTO` | Revisor UI **y** UX (un solo agente cubre ambos) |
| `jav-code-reviewer` | sonnet | no | diff → hallazgos + `VEREDICTO` | Code Review |
| `jav-security-reviewer` | sonnet | no | diff → hallazgos `[crítica…baja]` + `VEREDICTO` | Security |
| `jav-qa` | haiku | no | — → typecheck, test, build, ui-shots | Quality gate (pero sus resultados eran texto del modelo) |

"Audit" y "Review" **no son agentes ni pantallas**: son modos de la skill director que lanzan
crítico/seguridad (audit) o los gates (review) sobre el estado actual o el diff.

## 2. Lo que faltaba (evidencia)

| Contrato del blueprint | Estado antes de este cambio |
|---|---|
| Estados deterministas y transiciones | Solo prosa en SKILL.md; el director (un LLM) decidía cada paso. |
| Registro de eventos / recuperación tras reinicio | Ninguno. Si la sesión moría, el trabajo se perdía salvo el diff. |
| Recibos auténticos de pruebas | `jav-qa` *contaba* el resultado; nada guardaba código de salida ni log. |
| Revisión sobre un candidato fijo | Los revisores leían `git diff` "en ese momento"; nada invalidaba una revisión si luego cambiaba el código. |
| Gate objetivo | El director juntaba veredictos; podía ignorar un hallazgo alto. |
| Separar autoría y aprobación | Por convención (revisores sin Edit/Write), sin comprobación. |
| Aprobación humana atada a algo | "Pide visto bueno" en el chat; nada lo registraba. |
| Proveedores por rol (Claude/Codex) | Todo Claude. Codex existe en la máquina (`codex-cli 0.165.0`) y el plugin `codex:codex-rescue`, pero la fábrica no lo usa. |
| GitHub / Sentry | Nada. Hay `gh` disponible. |

## 3. Decisiones por componente

| Componente del blueprint | Decisión | Dónde |
|---|---|---|
| Plugin / registro de agentes | **Reutilizar** `.claude/agents`. La fábrica lee su frontmatter (`agentInfo`) para resolver modelo y comprobar que un revisor no puede editar. | `scripts/factory/workspace.ts` |
| Spec Writer, UX, UI, motion, crítico, revisor, seguridad | **Reutilizar** tal cual, mismos prompts y formatos. | `.claude/agents/` |
| Modos `review` / `audit` / `improve` | **Extender**: mismos comandos; ahora cada paso queda en un trabajo (`review-only`, `audit-only`). | `.claude/skills/jav-factory/SKILL.md` |
| Orquestación (estados, guardas, gate) | **Añadir**, en código: el LLM propone, la política decide. | `scripts/factory/{model,policy}.ts` |
| Registro de eventos + recuperación | **Añadir** `.factory/jobs/<id>/events.jsonl` append-only con secuencia, actor, clave de idempotencia y candado. Sin base de datos nueva. | `scripts/factory/store.ts` |
| Recibos de verificación | **Añadir**: catálogo cerrado (`typecheck`, `test`, `build`, `ui-shots` de AGENTS.md), sin shell, log redactado + sha256, invalidado si el árbol cambia durante la ejecución. `jav-qa` sigue existiendo. | `scripts/factory/checks.ts` |
| Hallazgos (`Finding`) | **Añadir** un parser del formato que ya usan las skills (`[alta] archivo:línea — …` + `VEREDICTO`), con huella y deduplicación entre carriles. | `scripts/factory/findings.ts` |
| Candidato fijo (commit SHA) | **Añadir**: el flujo actual trabaja con cambios sin commit, así que el candidato es `HEAD` + huella de todo lo no confirmado. Cualquier edición lo cambia e invalida recibos, revisiones y aprobación de entrega. | `scripts/factory/workspace.ts` |
| Worktrees | **Reutilizar** `scripts/factory-improve.sh`. Localmente: un trabajo de escritura a la vez por árbol y rechazo de árbol sucio. | `scripts/factory.ts new` |
| Entrega / PR | **Añadir** parche + borrador de PR en Markdown. Sin commit, push ni `gh pr create` automáticos (los sugiere). | `scripts/factory.ts deliver` |
| Brain | **Reutilizar** AGENTS.md + skills + agentes; se guarda su huella (`brainSnapshot`) al crear cada trabajo y `status` avisa si cambió. | `workspace.ts brainSnapshot` |
| Pantallas en Jav Design (Inbox, Job Details…) | **No en esta fase.** La fábrica no está dentro de la app; meterla sería rediseñar la app para otro propósito. Vistas: `status` (terminal) y `report` (Markdown). | — |
| IPC / preload / proceso worker de Electron | **No aplica**: no hay plugin en Electron. Las comprobaciones corren en un proceso CLI propio, fuera del editor. | — |
| Adaptadores Claude/Codex | **Añadido (fase 2).** `review-run` lanza los revisores con `claude -p --restricted` (agente como system prompt) o `codex exec -s read-only`, con sus propias restricciones, no las del chat del editor (Claude `--restricted` —comprobado en el CLI instalado antes de lanzar—, sin shell, confinado al repo, sin acceso a `.factory` y con las entradas en una carpeta temporal; Codex en sandbox de solo lectura, que sí puede leer `~`) y entorno por lista blanca, y registra informe, tokens y coste. Todos los carriles van con Claude `--restricted` por defecto; Codex es opcional y explícito porque no se puede confinar al repo. | `scripts/factory/{providers,reviewers}.ts` |
| GitHub / Sentry | **Añadido (fase 3).** `new --from-issue` (con `gh`) y `new --from-sentry` (JSON exportado), solo desde fuentes que una persona marcó con `trust`; texto externo redactado y como datos, sin PII de Sentry, deduplicado; firmar la spec es opcional (`--aprobar-spec`). Nunca webhooks en el escritorio. | `scripts/factory/intake.ts` |

## 4. Fronteras de confianza y limitaciones honestas

- **Quién escribe el registro.** En una sesión interactiva el director tiene Edit/Write sobre el repo y
  *podría* escribir en `.factory/jobs/` a mano o editar `scripts/factory/policy.ts`; los revisores
  también tienen `Bash`. `verify` (y `gate`/`deliver`) detecta ediciones torpes (secuencia, hashes de
  logs, informes y entregas) y un cambio de reglas exige persona, pero nada resiste a quien recalcule
  los hashes: el registro no está firmado. En `factory-improve.sh` se deniega por permisos Edit/Write sobre `.factory/jobs/**` y
  `scripts/factory*`, y el subcomando `approve`; sus trabajos se copian aparte (`.factory/jobs-from-worktree/`).
- **Aprobaciones humanas.** `approve` y la reanudación de un trabajo `BLOCKED` exigen TTY y que no
  haya variables de entorno de agentes (`CLAUDECODE`, `CODEX_*`), más teclear el sufijo del id. Un agente
  con shell sin restricciones podría simular una TTY; por eso el modo desatendido además lo deniega por
  permisos.
- **Worktree ≠ sandbox.** Las comprobaciones ejecutan código nuevo con tu usuario. Desde la fase 4, en
  macOS van bajo `sandbox-exec` (escritura solo en repo y temporales, sin credenciales de ~, sin red
  externa); `ui-shots` no puede y lo declara en su recibo.
- **Las revisiones siguen siendo modelos, y las registra el director.** La fábrica no puede probar que un
  informe lo escribió el revisor (el director lo guarda y lo registra). Garantiza que responde a un
  `run-start` del carril sobre el candidato actual, que el agente del carril no tiene Edit/Write, que no se
  sustituye una vez registrado, y que sus hallazgos medios o mayores bloquean. Que la fábrica lance ella
  misma a los revisores: hecho en la fase 2 con `review-run` (el informe manual sigue existiendo y pide persona).

## 5. Plan mínimo (ordenado por dependencia y riesgo)

1. **Fase 1 (hecha, `16c37ff`).** Modelo de estados + registro + recibos + candidato fijo + gate +
   aprobaciones + entrega por parche; skill director y `factory-improve.sh` conectados; pruebas.
2. **Fase 2 (hecha en parte).** `review-run`: la fábrica lanza a los revisores en paralelo con Claude o
   Codex (Claude `--restricted` por defecto; Codex opcional), en solo lectura por banderas, con tokens y coste por revisión y
   presupuesto por revisor de Claude (`--budget-usd`; Codex no admite tope); rondas extra solo por persona (`grant`). Falta: presupuesto
   total por trabajo y revisión incremental.
3. **Fase 3 (hecha).** `new --from-issue` con `gh issue view` y `new --from-sentry` con un evento exportado,
   desde fuentes de confianza fijadas por una persona (`trust`); sin webhooks.
4. **Fase 4 (hecha).** Comprobaciones en `sandbox-exec` con el modo en cada recibo, y evaluación
   (`scripts/factory-eval.ts`): 12 controles deterministas y, con `--live`, defectos sembrados para medir a
   los revisores. Vista de trabajos: panel HTML local (`factory.ts dashboard`), fuera del editor a propósito.
