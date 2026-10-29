# Orquestador de jav-factory

`scripts/factory.ts` convierte cada encargo de `/jav-factory` en un **trabajo** con estados, recibos y
gates que decide el código. El director (la sesión de Claude Code que coordina) propone cada paso; la
política (`scripts/factory/policy.ts`) lo acepta o lo rechaza con un motivo. Inventario y decisiones:
[EXISTING_SYSTEM_INVENTORY.md](EXISTING_SYSTEM_INVENTORY.md).

## Estados

```
RECEIVED → TRIAGING ─┬→ [AWAITING_SCOPE_APPROVAL] → SPECIFYING → [AWAITING_SPEC_APPROVAL] → PLANNING ─┐
                     ├→ IMPLEMENTING (cambio pequeño, sin spec) ←───────────────────────────────────────┘
                     └→ REVIEWING (review-only / audit-only)
IMPLEMENTING → VERIFYING ──(check: verde)──→ REVIEWING ──(todas las revisiones)──→ CONSOLIDATING
                  │  (check: rojo)                                                     │ gate
                  └────→ FIXING → VERIFYING            FIXING ←── bloqueos, quedan rondas
                                                       BLOCKED ←── bloqueos, sin rondas
                                                       AWAITING_DELIVERY_APPROVAL ←── riesgo alto / cambio grande
                                                       PREPARING_PR → (deliver) → PR_READY → COMPLETED
Desde cualquier estado activo: cancel → CANCEL_REQUESTED → CANCELLED · BLOCKED · FAILED · INTERRUPTED (recover)
```

Las salidas de `CONSOLIDATING` (gate), `PREPARING_PR → PR_READY` (deliver) y las que siguen a `check` las
hace la fábrica; `advance` no puede forzarlas.

## Reglas que aplica el código

- **Candidato fijo.** `HEAD` + huella de lo no confirmado. Recibos, revisiones y la aprobación de entrega
  valen solo para su candidato; tocar un archivo los deja obsoletos.
- **Recibos auténticos.** Solo `typecheck`, `test`, `build`, `ui-shots` (catálogo cerrado), sin shell; log
  redactado con sha256 en `.factory/jobs/<id>/logs/`. Un `skipped` o un recibo de otro candidato no cuenta.
- **Revisores sin edición.** Carriles `code-review` → `jav-code-reviewer`, `design` → `jav-design-critic`,
  `security` → `jav-security-reviewer`. Se rechaza un agente con Edit/Write (o sin `tools:`). Cada revisión
  responde a un `run-start` del carril sobre el mismo candidato, es inmutable para ese candidato y un informe
  sin `VEREDICTO` no se registra. Un hallazgo con formato no reconocido cuenta como medio (falla en cerrado).
- **Carriles por evidencia.** `code-review` siempre; `design` si cambia `src/editor`; `security` si toca
  servidor, export, procesos, escritorio, scripts, permisos de agentes o dependencias. Los omitidos quedan
  con su motivo.
- **Gate.** Bloquea cualquier hallazgo abierto `medio` o mayor (lo diga o no el veredicto) y cualquier
  comprobación no verde. Máx. 2 rondas de corrección (`--max-repairs`). Riesgo alto, cambio grande
  (> 800 líneas o > 30 archivos) o un hallazgo medio o mayor suprimido por el director → aprobación humana.
- **Solo lectura de verdad.** `review-only` y `audit-only` no pueden pasar por estados de escritura y quedan
  `BLOCKED` si el árbol cambió.
- **Un trabajo que escribe a la vez** por árbol, y nunca sobre cambios sin confirmar ajenos (salvo
  `--allow-dirty`). Para trabajo en paralelo: `scripts/factory-improve.sh` (worktree propio).
- **Spec fija.** Se registra (`artifact`) solo en SPECIFYING o AWAITING_SPEC_APPROVAL. El gate bloquea si el
  archivo cambió en disco o, con `--aprobar-spec`, si no es la versión que firmó la persona.
- **Personas.** `approve` y reanudar un `BLOCKED` solo desde una terminal humana (TTY, sin `CLAUDECODE` ni
  `CODEX_*`), tecleando el sufijo del id. La aprobación de la spec se ata a su sha256 y la de entrega al
  candidato.
- **Entrega.** `deliver` escribe parche (redactado, sin `.env*` ni claves) y borrador de PR; nunca hace commit,
  push ni PR.

## Límites (léelos antes de confiar)

El registro **no está firmado**. Cualquier agente con shell en este repo puede escribir en
`.factory/jobs/`. Eso incluye al director y también a los revisores, que tienen `Bash`. Así, un agente
engañado por un documento o un issue podría forjar eventos, recibos o una aprobación con actor `humano:`.
También podría simular una terminal humana para `approve`, porque el sufijo que hay que teclear aparece
en pantalla.

Qué hay hoy:
- `verify <id>` (también lo ejecutan `gate` y `deliver`) detecta secuencias rotas o duplicadas y logs,
  informes o entregas que no coinciden con su hash. Un registro roto bloquea.
- Si cambian las reglas (guías, agentes, skills u orquestador) desde que empezó el trabajo, la entrega
  pide persona.
- Aprobaciones de actores no humanos se ignoran.

Nada de eso resiste a un atacante que recalcule los hashes. La defensa real son los permisos.
`scripts/factory-improve.sh` deniega escribir en `.factory/jobs/**` y `scripts/factory*` y ejecutar
`approve`, pero el código que el agente escribe corre con `npm test`/`build` con tu usuario y podría
saltarse eso. Firmar aprobaciones con un secreto fuera del alcance de los agentes (Keychain con presencia
de usuario) y quitar `Bash` a los revisores quedan pendientes.

La detección de credenciales (`redact`/`findSecret`) es por patrones: claves con prefijo conocido,
cabeceras `Authorization` y contraseñas en URLs (sin `/` sin codificar, hasta 256 caracteres). Plantillas
completas como `${PW}`, `$TOKEN` o `<token>` no cuentan. Lo que no tenga una de esas formas no se detecta.

## Probarlo en local

```sh
id=$(npx tsx scripts/factory.ts new "Auditar el panel de capas" --workflow audit-only --lanes design)
npx tsx scripts/factory.ts advance $id REVIEWING      # imprime el candidato y los carriles
# lanza jav-design-critic con ese candidato y guarda su informe en .factory/inbox/
npx tsx scripts/factory.ts review $id design --candidate <candidato> --file informe.md
npx tsx scripts/factory.ts gate $id                   # → COMPLETED (o BLOCKED si el árbol cambió)
npx tsx scripts/factory.ts status $id
```

Un trabajo de escritura sigue `new` → `advance … SPECIFYING`/`IMPLEMENTING` → (builders) →
`advance … VERIFYING` → `check` → revisiones → `gate` → `deliver`. `list` reconcilia trabajos tras un
cierre (`recover`): un proceso perdido deja el trabajo `INTERRUPTED` y se reanuda con `advance <id> resume`.
