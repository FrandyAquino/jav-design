#!/bin/zsh
# Auto-mejora de Jav Design con la fábrica, sin tocar tu carpeta de trabajo:
# crea un worktree en una rama nueva desde la rama principal, ejecuta /jav-factory improve en modo
# headless con presupuesto limitado y deja la rama lista para que la revises y la fusiones tú.
#
#   scripts/factory-improve.sh [n] [área]        (FACTORY_BUDGET_USD=15 por defecto; 0 = sin tope)
#   FACTORY_TASK="<pedido>" scripts/factory-improve.sh   → ciclo completo de /jav-factory con ese encargo
#
# Límites: el agente solo puede editar dentro del worktree (ni .git, ni node_modules, ni el registro
# de la fábrica en .factory/jobs, ni el orquestador scripts/factory*, ni package.json/package-lock.json —los
# scripts que corre `npm test`—, ni .claude/** —sus propios permisos, agentes y hooks—, ni tests/helpers/** ni
# las pruebas de la fábrica, que se cargan en cada `npm test`), no puede firmar aprobaciones
# (factory.ts approve), no hace push
# ni commits sin hooks, y no sale de la rama nueva. Ojo: ejecuta pruebas y build sobre el código que
# escribe, es decir, código nuevo corre con tu usuario. Úsalo con presupuesto y revisa la rama.
set -euo pipefail

REPO="${0:A:h:h}"
N="${1:-3}"
AREA="${2:-}"
BUDGET="${FACTORY_BUDGET_USD:-15}"
# 0 = sin tope de gasto estimado: la sesión solo se detiene al terminar, al bloquearse la fábrica o por la cuota del plan.
BUDGET_ARGS=(--max-budget-usd "$BUDGET")
[[ "$BUDGET" == "0" ]] && BUDGET_ARGS=()
STAMP="$(date +%Y%m%d-%H%M)"
# FACTORY_RESUME=<worktree>: retoma la última conversación del director en ese worktree (p. ej. si se cortó
# esperando a sus subagentes); no crea worktree ni rama nuevos.
RESUME="${FACTORY_RESUME:-}"
TASK="${FACTORY_TASK:-}"
if [[ -n "$TASK" ]]; then
  PROMPT="/jav-factory $TASK"
  BRANCH="factory/task-$STAMP"
else
  PROMPT="/jav-factory improve $N $AREA"
  BRANCH="factory/improve-$STAMP"
fi
WT="$HOME/.jav-design/factory/$STAMP"
CONTINUE_ARGS=()
if [[ -n "$RESUME" ]]; then
  WT="${RESUME:A}"
  STAMP="${WT:t}"
  BRANCH="$(git -C "$WT" rev-parse --abbrev-ref HEAD)"
  PROMPT="Retoma el encargo donde lo dejaste: la sesión se cortó mientras esperabas a tus subagentes y pueden haber quedado cambios a medias en el árbol. Mira el trabajo con npx tsx scripts/factory.ts list/status y el árbol con git status y git diff, relanza (en primer plano, esperando su resultado) lo que falte de la fase en curso y sigue el ciclo de la fábrica hasta el commit en tu rama."
  CONTINUE_ARGS=(--continue)
fi
LOG="$REPO/.factory/runs/$STAMP.log"

# Rama principal: main o master (la que exista).
BASE=""
for candidate in main master; do
  if git -C "$REPO" rev-parse --verify -q "refs/heads/$candidate" > /dev/null; then BASE="$candidate"; break; fi
done
[[ -n "$BASE" ]] || { echo "No encontré la rama main ni master en $REPO" >&2; exit 1; }

# El worktree sale del último commit de la rama principal: el modo improve tiene que estar ahí.
if ! git -C "$REPO" show "$BASE:.claude/skills/jav-factory/SKILL.md" 2> /dev/null | grep -q "Modo improve"; then
  echo "La rama $BASE no tiene todavía el modo improve de la fábrica: haz commit primero." >&2
  exit 1
fi

if [[ -z "$RESUME" ]]; then
mkdir -p "$REPO/.factory/runs" "${WT:h}"
git -C "$REPO" worktree add -q -b "$BRANCH" "$WT" "$BASE"

# Si algo falla antes de que trabaje el agente, no quedan worktree ni rama huérfanos.
cleanup() {
  echo "Fallo preparando la ejecución: limpio el worktree y la rama." >&2
  git -C "$REPO" worktree remove --force "$WT" 2> /dev/null || true
  git -C "$REPO" branch -D "$BRANCH" 2> /dev/null || true
}
trap cleanup ERR

# Dependencias propias del worktree (sin scripts de instalación): nada apunta al repo real.
(cd "$WT" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error)
mkdir -p "$WT/.factory/runs"
trap - ERR
fi

echo "Fábrica${RESUME:+ (retomada)} · base $BASE · rama $BRANCH · worktree $WT · presupuesto \$$BUDGET" | tee -a "$LOG"
cd "$WT"
rc=0
# Sin esto, `claude -p` corta a los 10 min a los subagentes que el director deja en segundo plano al cerrar su turno.
export CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0
# JAV_FACTORY_UNATTENDED: el orquestador no abre trabajos desde fuera (issues, Sentry) en esta sesión. El
# agente no puede quitarla: ninguno de sus comandos permitidos (npm, git, ls, ui-shots, factory.ts) cambia el entorno
# de esta sesión.
JAV_FACTORY_UNATTENDED=1 claude -p "$PROMPT" "${CONTINUE_ARGS[@]}" \
  --permission-mode acceptEdits \
  "${BUDGET_ARGS[@]}" \
  --allowedTools Read Grep Glob Agent \
    "Edit(/$WT/**)" "Write(/$WT/**)" \
    "Bash(npm run typecheck:*)" "Bash(npm test:*)" "Bash(npm run build:*)" \
    "Bash(npx tsx scripts/ui-shots.ts:*)" "Bash(npm audit:*)" \
    "Bash(npx tsx scripts/factory.ts:*)" \
    "Bash(git status:*)" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git add -- :*)" "Bash(git commit:*)" "Bash(ls:*)" \
  --disallowedTools \
    "Edit(/$WT/.git/**)" "Write(/$WT/.git/**)" "Edit(/$WT/node_modules/**)" "Write(/$WT/node_modules/**)" \
    "Edit(/$WT/.factory/jobs/**)" "Write(/$WT/.factory/jobs/**)" \
    "Edit(/$WT/.factory/trusted-sources.json)" "Write(/$WT/.factory/trusted-sources.json)" \
    "Edit(/$WT/.factory/inbox/sentry/**)" "Write(/$WT/.factory/inbox/sentry/**)" \
    "Bash(npx tsx scripts/factory.ts trust:*)" "Bash(npx tsx scripts/factory.ts grant:*)" \
    "Bash(npx tsx scripts/factory.ts new --from-:*)" \
    "Edit(/$WT/scripts/factory.ts)" "Write(/$WT/scripts/factory.ts)" "Edit(/$WT/scripts/factory/**)" "Write(/$WT/scripts/factory/**)" \
    "Edit(/$WT/scripts/factory-improve.sh)" "Write(/$WT/scripts/factory-improve.sh)" "Edit(/$WT/scripts/factory-eval.ts)" "Write(/$WT/scripts/factory-eval.ts)" \
    "Edit(/$WT/scripts/safePorts.ts)" "Write(/$WT/scripts/safePorts.ts)" \
    "Edit(/$WT/package.json)" "Write(/$WT/package.json)" "Edit(/$WT/package-lock.json)" "Write(/$WT/package-lock.json)" \
    "Edit(/$WT/.claude/**)" "Write(/$WT/.claude/**)" "Edit(/$WT/tests/helpers/**)" "Write(/$WT/tests/helpers/**)" \
    "Edit(/$WT/tests/scripts/factory/**)" "Write(/$WT/tests/scripts/factory/**)" \
    "Bash(npx tsx scripts/factory.ts approve:*)" \
    "Bash(git push:*)" "Bash(git checkout:*)" "Bash(git switch:*)" "Bash(git reset:*)" "Bash(git merge:*)" \
    "Bash(git commit --no-verify:*)" "Bash(git commit -n:*)" "Bash(git add -A:*)" "Bash(git add .:*)" \
    "Bash(git commit *--no-v*)" "Bash(git commit * -n*)" "Bash(git commit -a*)" "Bash(git commit * -a*)" "Bash(git commit *--all*)" \
    "Bash(git commit *--amend*)" "Bash(git commit *hooksPath*)" \
    "Bash(git add * -A*)" "Bash(git add *--all*)" "Bash(git add -f*)" "Bash(git add * -f*)" "Bash(git add *--force*)" \
    "Bash(git add * .)" "Bash(git add * ./)" "Bash(git add *:/*)" "Bash(git add *:(top)*)" \
  < /dev/null 2>&1 | tee -a "$LOG" || rc=$?

# Las reglas de permisos son una barrera por patrón y se pueden esquivar con otra forma de escribir el mismo
# comando: lo que decide es lo que quedó en la rama. Si un commit trae algo que el agente no debía tocar (reglas
# de la fábrica, lo que ejecuta `npm test`, registro, dependencias o secretos), se avisa y no se fusiona.
FORBIDDEN_RE='^(\.claude/|\.factory/|node_modules/|package(-lock)?\.json$|scripts/factory(\.ts$|/|-improve\.sh$|-eval\.ts$)|scripts/safePorts\.ts$|tests/helpers/|tests/scripts/factory/)|(^|/)\.env|\.(pem|key|p12|p8|pfx|token)$|(^|/)id_(rsa|ed25519|ecdsa)$|(^|/)\.(npmrc|netrc|git-credentials)$'
forbidden="$(git -C "$WT" diff --name-only --no-renames "$BASE...HEAD" 2> /dev/null | grep -E "$FORBIDDEN_RE" || true)"
if [[ -n "$forbidden" ]]; then
  echo "ATENCIÓN: la rama $BRANCH incluye archivos que el agente no debía confirmar. No la fusiones sin revisarlos:" | tee -a "$LOG" >&2
  print -r -- "$forbidden" | sed 's/^/  /' | tee -a "$LOG" >&2
  [[ $rc -eq 0 ]] && rc=3
fi

# El informe vuelve al repo principal; la rama queda para revisión (también si se agotó el presupuesto).
cp "$WT"/.factory/runs/*.md "$REPO/.factory/runs/" 2> /dev/null || true
# Los trabajos (registro, recibos, revisiones, parches) también, aparte: los escribió código del worktree,
# así que no se mezclan con .factory/jobs del repo (no bloquean `new` ni aportan pids a `cancel`).
mkdir -p "$REPO/.factory/jobs-from-worktree/$STAMP" && cp -RP "$WT"/.factory/jobs/. "$REPO/.factory/jobs-from-worktree/$STAMP/" 2> /dev/null || true
echo
[[ $rc -eq 0 ]] || echo "La ejecución terminó con código $rc (¿presupuesto agotado?). Lo hecho hasta ahí está en la rama."
echo "Revisa los cambios:  git -C \"$REPO\" log $BASE..$BRANCH --stat"
echo "Fusionar:            git -C \"$REPO\" merge $BRANCH"
echo "Descartar:           git -C \"$REPO\" worktree remove --force \"$WT\" && git -C \"$REPO\" branch -D $BRANCH"
exit $rc
