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
- **Comprobaciones en sandbox (macOS).** `typecheck`, `test` y `build` corren bajo `sandbox-exec` con un
  perfil de lista blanca: de `~` solo leen el repositorio y las herramientas del PATH (nunca `.ssh`, `.aws`,
  `.config`, `.claude`, `Library/Keychains`, historiales…); escriben solo en el repositorio (ni `.git` ni
  `.factory`) y en temporales, con una caché de npm propia; sin red salvo localhost, sin `open`/`osascript`.
  Cada recibo dice `sandbox: macos-seatbelt` o `none` y por qué. `ui-shots` no puede (Chrome no arranca
  dentro) y lo declara. Toda comprobación obligatoria sin sandbox —`ui-shots`, otro sistema o
  `--no-sandbox`, que solo decide una persona— pide aprobación humana en la entrega.
- **Qué aísla el sandbox.** Cada comprobación tiene su propio `HOME`, `TMPDIR` y caché de npm, y no puede escribir en `node_modules` (salvo `.vite-temp`). Tampoco
  puede leer temporales ajenos (`/private/tmp`, `/private/var/folders`), ni usar el llavero (`security`,
  `securityd`), ni resolver DNS (mDNSResponder vetado), ni escribir en otras terminales. `ui-shots` compila
  su propio `dist/`: nunca ejecuta uno que dejó otra comprobación. Tampoco lee `.git/config` (remotos con
  token) ni los `.env` del repositorio. Límites conocidos: sí puede hablar con servicios en localhost salvo
  los puertos de Jav (4573, 4574, 5173 y los de `JAV_PORT`/`JAV_DEV_PORT`); si la app de escritorio cayó a
  otro puerto libre, ese no está vetado. Y `ui-shots` compila y arranca la app del candidato sin sandbox
  (por eso pide persona). `ui-shots` usa el puerto 4590; con varios worktrees comprobando a la vez, da a
  cada uno el suyo con `JAV_FACTORY_SHOTS_PORT=48xx`.
- **`npm test` dentro del sandbox.** Pasa entero sin aflojar el perfil. Tres ajustes estrechos:
  (1) los resolvedores (esbuild, Node) sondean `node_modules` y `package.json` de cada ancestro del repositorio
  y con EPERM fallan («Cannot read directory "../node_modules"»): solo esas rutas literales son legibles
  (`probeLiterals`; del `node_modules` ajeno se ve el listado, nunca su contenido). (2) Los hijos con entorno
  mínimo que arrancan `tsx/cli` (MCP por stdio) abrían su IPC en `/tmp/tsx-<uid>` (EPERM → «Connection
  closed»): las pruebas les pasan solo el `TMPDIR` del padre (`tests/helpers/childEnv.ts`); el hilo del
  decodificador usa `TSX_DISABLE_CACHE=1`. (3) Chrome aborta (SIGABRT) con LaunchServices vetado, también con
  `--no-sandbox`: el sandbox pone `JAV_FACTORY_SANDBOX=1` y las pruebas con Chrome real se saltan con ese
  motivo (`tests/helpers/realChrome.ts`). Fuera del sandbox un fallo de Chrome sigue siendo un fallo.
  El recibo de `test` lo declara en `sandboxNote`. En GitHub, «Build, Test & Lint» ejecuta la suite
  con Chrome y «Browser / Integration & Performance» comprueba las interacciones y las capturas.
- **Recibos auténticos.** Solo `typecheck`, `test`, `build`, `ui-shots` (catálogo cerrado), sin shell; log
  redactado con sha256 en `.factory/jobs/<id>/logs/`. Un `skipped` o un recibo de otro candidato no cuenta.
- **La fábrica lanza a los revisores.** `review-run <id>` ejecuta en paralelo los carriles pendientes con su
  proveedor (por defecto todos con Claude, el único confinable al repositorio; Codex solo con
  `--provider carril=codex --allow-codex-home-read`), en solo lectura de verdad: Claude con
  `dontAsk`, sin MCP ni tu configuración y **sin shell** (solo `Read/Grep/Glob`: cualquier `git` «de lectura»
  admite `--output=…`, que escribe); la fábrica le deja el diff, la lista de archivos, los recibos y las
  capturas de `ui-shots` en archivos. Codex conserva su shell dentro de `-s read-only`, sin web ni tu
  configuración. Registra el informe sin pasar por el
  director, con proveedor, modelo, tokens y coste. Claude va con `--restricted` (Read/Grep/Glob confinados al
  repositorio: nada de `~/.aws` ni `~/.ssh`; si el CLI instalado no tiene esa bandera, no se lanza), sin acceso
  a `.factory` (informes de los otros revisores, logs, registro) y con el diff y las capturas en una carpeta
  temporal; el agente se le pasa como system prompt. Probado a mano con el CLI real (2026-10-29, Claude
  Code 2.1.312 con `--restricted`): lee la carpeta de `--add-dir`, deniega `/tmp/…` fuera del repo y deniega
  `.factory/` (aparece en `permission_denials`). `--budget-usd` es el
  tope por revisor **solo para Claude**: Codex no admite tope ni informa coste, solo tiene el límite de
  20 min. Un carril con una revisión en curso no se lanza dos veces. Tampoco lee `.git/` (remotos con token) ni
  `.env*`. Autenticación de Claude admitida: API key, `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`) o la
  sesión de `~/.claude`, y Bedrock/Vertex con sus variables (solo si `CLAUDE_CODE_USE_BEDROCK`/`_VERTEX`). Los CLIs reciben un entorno por lista
  blanca (sin AWS_*, GITHUB_TOKEN, SSH_AUTH_SOCK…), pero **Codex puede leer archivos de `~`**: su sandbox
  de solo lectura impide escribir y la red, no leer, y `redact` no detecta un secreto codificado. Por eso
  Codex no es el proveedor por defecto y exige `--allow-codex-home-read`. Si un proveedor no está instalado, el carril falla: no se
  sustituye por otro. Un informe traído a mano (`review`) por el director **no cubre el carril**: queda
  registrado como nota, pero el carril sigue pendiente (`falta la revisión … la registró a mano el director`)
  hasta que lo lance `review-run`, que puede sustituirlo. No fuerza ninguna firma: sin `--aprobar` el trabajo
  sigue solo en cuanto la fábrica revisa. Si lo registra una persona desde su terminal, cuenta como suyo. Los revisores no tienen shell: sus agentes dicen
  qué ejecutar solo en sesiones interactivas y el prompt de `review-run` les prohíbe ejecutar comandos. En el
  prompt va el cuerpo del agente y el `SKILL.md` de cada skill (tope de 40 000 caracteres por skill); nunca
  `references/`, que el revisor lee con Read si lo necesita.
- **Revisores sin edición.** Carriles `code-review` → `jav-code-reviewer`, `design` → `jav-design-critic`,
  `security` → `jav-security-reviewer`. Se rechaza un agente con Edit/Write (o sin `tools:`). Cada revisión
  responde a un `run-start` del carril sobre el mismo candidato, es inmutable para ese candidato y un informe
  sin `VEREDICTO` no se registra. Un hallazgo con formato no reconocido cuenta como medio (falla en cerrado).
  La escala P0–P3 del breaker se lee como P0→alta, P1→media, P2/P3→baja; un P0/P1 (o `[alta]`, `**media**`, celda
  `| alta |`) que abre la línea con otro formato cuenta como medio. En mitad de una frase o en código citado
  (`x[p0]`, «no hay P0/P1») no cuenta: solo se mira al principio de la línea, tras viñeta o numeración, o como
  celda de una fila de tabla. Los roles opcionales `direction` (director, analista de referencias), `adversarial`
  (`jav-design-breaker`) y `qa` registran ejecuciones, pero no son carriles: no cuentan para el gate.
- **Carriles por evidencia.** `code-review` siempre; `design` si cambia `src/editor`; `security` si toca
  servidor, export, procesos, escritorio, scripts, permisos de agentes o dependencias. Los omitidos quedan
  con su motivo.
- **Gate.** Bloquea cualquier hallazgo abierto `medio` o mayor (lo diga o no el veredicto) y cualquier
  comprobación no verde. Máx. 2 rondas de corrección (`--max-repairs`; solo una persona concede más con `grant <id> <1-3>`). Riesgo alto, cambio grande
  (> 800 líneas o > 30 archivos) y comprobaciones sin sandbox quedan como **avisos** en el informe. Un
  hallazgo medio o mayor descartado por el director (`resolve`) **sigue bloqueando**: solo lo quita una
  persona con `resolve` desde su terminal o una revisión nueva que ya no lo reporte. El director solo
  descarta hallazgos bajos.
- **Sin firmas por defecto.** Nada espera a una persona: un gate verde pasa directo a la entrega. Si quieres
  firmar un trabajo concreto, créalo con `new … --aprobar` (los avisos pasan a exigir `approve delivery`) o
  `--aprobar-spec` (firmar la spec antes de construir).
- **Solo lectura de verdad.** `review-only` y `audit-only` no pueden pasar por estados de escritura y quedan
  `BLOCKED` si el árbol cambió.
- **Un trabajo que escribe a la vez** por árbol, y nunca sobre cambios sin confirmar ajenos (salvo
  `--allow-dirty`). Para trabajo en paralelo: `scripts/factory-improve.sh` (worktree propio).
- **Spec fija.** Se registra (`artifact`) solo en SPECIFYING o AWAITING_SPEC_APPROVAL. El gate bloquea si el
  archivo cambió en disco o, con `--aprobar-spec`, si no es la versión que firmó la persona.
- **Personas (cuando las pides).** `approve` y reanudar un `BLOCKED` solo desde una terminal humana (TTY, sin `CLAUDECODE` ni
  `CODEX_*` y sin Claude Code/Codex entre los procesos padre), tecleando el sufijo del id. La aprobación de la spec se ata a su sha256 y la de entrega al
  candidato.
- **Entrega.** `deliver` escribe parche (redactado, sin `.env*` ni claves) y borrador de PR; nunca hace commit,
  push ni PR.

## Modo rápido

`new "<pedido>" --rapido` guarda `rapido: true` en `job.created` y la política cambia para ese trabajo:

- `requiredChecks`: `typecheck` + `test` solo con las pruebas espejo de los archivos tocados
  (`mirrorTests`: `src/a/b.ts` → `tests/a/b.test.ts`, `scripts/x.ts` → `tests/scripts/x.test.ts`, y los
  archivos de prueba tocados). Si no hay ninguna, no hay recibo de `test`. Si el diff borra un archivo de
  prueba, falla cerrado: `test` pide la suite completa (`npm test`). Nada de build ni ui-shots.
- `check` ejecuta esas pruebas con `npx tsx --test <archivos>` (en el mismo sandbox), no `npm test`.
- `planLanes`: solo `code-review`; `security` si el diff toca `src/server/`, `desktop/` o `src/core/export/`, o una
  frontera de confianza que el modo normal también vigila (`safe.ts`, `agents/settings.ts`, dependencias,
  `scripts/factory`, `.claude/`, AGENTS.md, CLAUDE.md, `docs/jav-factory/`): el modo rápido no relaja su propio gate.
  Los carriles pedidos con `--lanes` se exigen igual que fuera del modo rápido.
- `maxRepairs` = 1 (`--max-repairs` mayor se rechaza): lo que siga abierto tras la ronda va al informe.
- El director no lanza spec-writer para cambios de ≤ 6 archivos.

## Entrada desde GitHub y Sentry

- **Fuentes de confianza.** Solo una persona, en su terminal, decide qué repositorios y proyectos pueden
  abrir trabajos: `trust github <owner/repo>` y `trust sentry <proyecto>` (`--remove` para quitar; `sources`
  para verlas). Se guardan en `.factory/trusted-sources.json`, que `factory-improve.sh` no deja editar.
- **Issue.** `new --from-issue owner/repo#n` (o la URL de github.com) lo lee con `gh issue view` (sin
  shell) y solo si está abierto. Título y cuerpo se redactan, se les quitan secuencias de control y
  correos, se acotan a 8000 caracteres y entran en el pedido entre comillas, como datos de un tercero. Con
  etiqueta de bug el flujo es `bugfix`; si no, `feature`.
- **Incidente de Sentry.** `new --from-sentry .factory/inbox/sentry/evento.json` lee un evento o issue
  exportado (la fábrica no usa tokens de Sentry). El proyecto lo declara el propio archivo, así que no basta
  con que sea de confianza: el archivo tiene que estar en `.factory/inbox/sentry/`, donde lo deja una persona
  (`factory-improve.sh` no deja escribir ahí). Rutas de usuario (`/Users/x`) se sustituyen por `~`. Solo toma título, culpable, proyecto, entorno, release, recuento y marcos de la pila de
  la app; descarta `request`, `user`, `breadcrumbs` y contexto, donde vive la PII. Siempre `bugfix`.
- **Firma opcional.** Un trabajo que viene de fuera no exige firmar la spec salvo `--aprobar-spec`. Un
  repositorio de confianza no es un autor de confianza: en uno público cualquiera abre issues; el pedido
  muestra el autor. Los mensajes de excepción de Sentry se redactan (credenciales, correos, rutas de usuario)
  pero pueden llevar otros datos de clientes. En modo desatendido
  (`factory-improve.sh`, que fija `JAV_FACTORY_UNATTENDED`) el orquestador se niega a abrir trabajos desde
  fuera. `gh` solo habla con github.com (se descarta `GH_HOST`).
- **Sin duplicados.** Un mismo issue (sin distinguir mayúsculas), o el mismo incidente en la misma release, no
  abre dos trabajos vivos. Comprobar y crear van bajo un mismo candado (atómico entre procesos). Si el
  registro de algún trabajo no se puede leer, la fábrica no adivina: se niega hasta que lo revises.
  Los orígenes `github:` y `sentry:` no se pueden poner a mano con `--source`.
- **Sin webhooks.** La fábrica no recibe eventos: alguien trae el issue o el incidente mientras la app está
  abierta. Un receptor de webhooks sería un servicio aparte, con su propia autenticación.

## Panel

`npx tsx scripts/factory.ts dashboard [--open]` genera `.factory/runs/dashboard.html`: todos los trabajos con
su estado, recorrido, comprobaciones (y si corrieron en sandbox), revisiones, hallazgos, aprobaciones y coste,
y avisa de lo que espera tu firma con el comando exacto. Es HTML estático: sin red ni scripts (CSP
`default-src 'none'`) y con todo el texto escapado, porque parte viene de terceros. No está dentro del
editor de Jav a propósito: la fábrica es herramienta de desarrollo de la app, no una función para sus
usuarios.

## Evaluación

`npx tsx scripts/factory-eval.ts` ejecuta el orquestador de verdad sobre repositorios temporales (CLIs
falsos, sin red ni coste) y comprueba 14 controles (`npm run factory:eval`): issue malicioso, fuente no confiable, issue duplicado
en paralelo, intake desatendido, árbol sucio, proveedor caído, cancelación, aprobación forjada, veredicto que
contradice sus hallazgos, revisión obsoleta, spec reescrita, descarte del director (un medio descartado
sin persona sigue bloqueando), revisión traída a mano (exige firma sin `--aprobar`) y sandbox (cada veto verificado por su efecto,
con un control positivo: un centinela en `~` que fuera se lee, un puerto local que sí responde). Con `--live`, además siembra tres
defectos conocidos (path traversal, autorización que falla en abierto, paginación con error de uno) y mide
si los revisores reales los encuentran (≈0,1 USD; tope de 0,25 USD por revisor, 1,5 USD como máximo). Informe en `.factory/runs/eval-<fecha>.md`; sale
con 1 si falla un control de seguridad, con 2 si `--live` no pudo ejecutarse (autenticación, presupuesto,
tiempo) y con 3 si solo falla la detección de `--live` (no determinista). Pásala antes de cambiar la política o los permisos de la fábrica.

**Pendiente: defectos de diseño sembrados.** `--live` solo siembra defectos de código. Medir al crítico
(`jav-design-critic`) exige capturas reales de un editor con un defecto conocido (contraste bajo, botón de solo
icono sin nombre accesible, texto cortado a 320 px), y eso necesita compilar y arrancar la app en un repo
temporal: no cabe sin red ni sin el árbol completo. Hasta tener fixtures de capturas propias, la calidad del
crítico no se mide automáticamente.

## Firmas de la persona y `.claude/settings.json`

`approve`, `grant`, `trust`, reanudar un `BLOCKED` y confirmar un `resolve` de un hallazgo medio o mayor los
haces **tú, desde tu propia terminal, fuera de Claude Code**: TTY, sin `CLAUDECODE`/`CODEX_*` y sin un proceso
`claude`/`codex` (o un `node` que los ejecute) entre los antecesores, hasta 20 niveles
(`scripts/factory/terminal.ts`, con `ps`). Dentro de una sesión de Claude Code no funcionan aunque los escribas
con `!`, y tampoco con `script -q /dev/null env -u CLAUDECODE …`: la cadena de padres sigue llevando al agente.
Es una **barrera de uso, no una autenticación**: un proceso con tu usuario puede desligarse de su padre
(p. ej. `nohup`/`launchctl`, o pidiendo a otra app que abra una terminal) y no hay forma de distinguirlo de ti.
Si `ps` no puede leer el propio proceso, falla en cerrado. Además,
`.claude/settings.json` deniega al agente `Edit`/`Write` en `.factory/jobs/**` y `.factory/trusted-sources.json`
y los comandos `npx tsx scripts/factory.ts approve|grant|trust` (y su forma con `tsx` a secas). No afecta a tu
terminal.

El mismo archivo tiene un hook `Stop`: si hay cambios sin confirmar (o archivos nuevos) en `src/`, `tests/`,
`scripts/` o `desktop/`, ejecuta `npm run typecheck` y, si falla, devuelve el error a Claude (código 2) para
que lo corrija antes de terminar. No ejecuta pruebas. Si Claude ya continúa por ese hook
(`stop_hook_active`), no vuelve a bloquear: la entrada se lee como JSON con `node` y, si no hay `node` o no se
puede parsear, se busca la clave con `grep` tolerante con espacios, así un formato distinto no lo deja en bucle.

## Límites (léelos antes de confiar)

El registro **no está firmado**. Cualquier agente con shell en este repo puede escribir en
`.factory/jobs/`. Eso incluye al director y también a los revisores, que tienen `Bash`. Así, un agente
engañado por un documento o un issue podría forjar eventos, recibos o una aprobación con actor `humano:`.
También podría simular una terminal humana para `approve`, porque el sufijo que hay que teclear aparece
en pantalla.

Qué hay hoy:
- `verify <id>` (también lo ejecutan `gate` y `deliver`) detecta secuencias rotas o duplicadas y logs,
  informes o entregas que no coinciden con su hash. Un registro roto bloquea.
- Si cambian las reglas (guías, agentes, skills, orquestador, `package.json`, `tests/helpers/**` o las pruebas de la fábrica) desde que empezó el trabajo, la entrega
  pide persona.
- Aprobaciones de actores no humanos se ignoran.

Tampoco prueba que el informe de `review-run` lo escribiera el revisor real: la fábrica registra la ruta
real y el sha256 del binario que ejecutó y rechaza uno dentro del repo o en un directorio temporal, pero
quien controla tu `PATH` o tu entorno podría poner un `claude` falso en otro sitio (el gancho de CLIs
falsos de las pruebas solo funciona sobre un repositorio que no es este).

Nada de eso resiste a un atacante que recalcule los hashes. La defensa real son los permisos.
`scripts/factory-improve.sh` deniega escribir en `.factory/jobs/**`, `scripts/factory.ts`, `scripts/factory/**`,
`scripts/factory-improve.sh`, `scripts/factory-eval.ts`, `scripts/safePorts.ts` (los puertos que las capturas nunca usan),
`package.json`/`package-lock.json` (los scripts que ejecuta `npm test`), `.claude/**` (sus propios permisos,
agentes, skills y hooks), `tests/helpers/**` (se cargan en cada `npm test`) y `tests/scripts/factory/**`, y
ejecutar `approve`/`grant`/`trust` (lo comprueba `tests/scripts/factory/improve.test.ts`). También niega
`git commit` sin hooks, `--amend` o `-a`, y `git add` masivos (`-A`, `--all`, `.`, `:/`, `-f`), con la bandera
en cualquier posición. Como un patrón se puede esquivar escribiendo el mismo comando de otra forma, al terminar
el script audita la rama: si un commit trae reglas de la fábrica, lo que ejecuta `npm test`, `.factory/`,
dependencias o secretos, lo avisa y sale con 3 (no la fusiones sin mirarlo). Aun así, el código
que el agente escribe en `src/` o `tests/` corre con `npm test`/`build` con tu usuario y podría saltarse eso. Firmar aprobaciones con un secreto fuera del alcance de los agentes (Keychain con presencia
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
