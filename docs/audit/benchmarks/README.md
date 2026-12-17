# Reproducir sin tocar proyectos reales

El directorio contiene diagnósticos de fase 1, separados de la aplicación. Son scripts mjs para Node con tsx. Se copian **a la raíz de una copia desechable**, nunca se lanzan en el directorio de trabajo ni sobre 4573. Los scripts teams y codex-fixture generan otros scripts temporales a partir de fixtures de la revisión. Cada intento usa una copia vacía o se conserva el anterior con nombre diferente. Los perfiles nuevos de Chrome arrancan con puertos aleatorios. Mantener cerrado el acceso a proveedores reales.

## Preparación equivalente en macOS

Usar Node 24.22.2, las dependencias ya instaladas de esta revisión y Chrome local. Los ensayos web originales usaron git archive y copias APFS. La receta utiliza un clon local para permitir también la identificación Git del build de escritorio. La carpeta del código y TMPDIR deben ser hermanas. El primer ensayo de suite falló precisamente por esa precondición. Los diagnósticos del envío crean un stub CommonJS sin extensión, que debe vivir fuera de un paquete ESM.

```bash
set -eu
root="$(git rev-parse --show-toplevel)"
lab="$(mktemp -d /private/tmp/jav-audit-repeat.XXXXXXXX)"
git clone --quiet --local --no-hardlinks "$root" "$lab/app"
git -C "$lab/app" checkout --detach 485ce76b3d289bb04a96e0483dd20826df58c1d5
cp -cR "$root/node_modules" "$lab/app/"
cd "$lab/app"
mkdir -p out home "$lab/tmp"
nodebin="$(dirname "$(command -v node)")"
env -i HOME="$PWD/home" TMPDIR="$lab/tmp" JAV_FONTS_OFFLINE=1 PATH="$PWD/node_modules/.bin:$nodebin:/usr/bin:/bin:/usr/sbin:/sbin" AUDIT_SOURCE="$root/docs/audit/benchmarks" /bin/bash --noprofile --norc
```

En esa shell limpia, ejecutar antes de crear diagnósticos en el árbol. Verificar el SHA. Para una comparación posterior sustituir el SHA por el candidato en otro laboratorio.

```bash
set -eu
npm run typecheck
npm run build
npm test
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node --import tsx --import ./tests/helpers/freezeSharedRoots.ts --test --test-concurrency=2 tests/scripts/webCapture/checkInterrupt.test.ts tests/server/web/{extract.compat,extract.secret,inspectionTarget.chrome,livePage.chrome,liveResources,snapshot,topLayer.chrome}.test.ts
node --import tsx scripts/build-desktop.ts
mkdir -p native/build/desktop/server
cp build/desktop/server/mcp.mjs native/build/desktop/server/
sed 's/\[tmp\], {/["--use-mock-keychain",tmp], {/' scripts/smoke-desktop.ts >scripts/audit-native.ts
JAV_PRIVATE_DIR="$PWD/home/native" node --import tsx scripts/audit-native.ts
cp "$AUDIT_SOURCE"/*.mjs .
```

El smoke de Electron se ejecutó en un clon separado del mismo SHA con dist idéntico, llavero simulado y un lanzador aislado. El primer build de escritorio sobre el archivo sin .git fue rechazado por sourceIdentity. La copia con historial local permitió completar la verificación. No instala, firma ni sustituye la aplicación de escritorio.

## Medir una carga por vez

```bash
node --import tsx scale.mjs
node --import tsx live.mjs
node --import tsx capture.mjs
node --import tsx teams.mjs >out/teams.jsonl
node --import tsx flush.mjs >out/flush.jsonl
node --import tsx cancel.mjs >out/cancel.jsonl
node --import tsx resize.mjs
node --import tsx soak.mjs
node --import tsx wire.mjs
node --import tsx startup.mjs
node --import tsx codex-fixture.mjs
for i in 1 2 3
do
  for c in off on
  do
    node --import tsx scripts/audit-send.ts --doc audit.jav --selected 5 --capture "$c" --out "out/send-$c-$i.json" --require-diagnostics --save-image
  done
done
```

wire genera procesos sintéticos que leen únicamente la configuración de prueba de Codex, comprueban la ruta y puerto de su servidor y lanzan el MCP local. No se usa codex real. El primer intento del diagnóstico resolvió una ruta desde el directorio de trabajo del hijo y expiró. El script entregado resuelve desde su propia ruta. Un intento temprano de envío no vio la marca del stub con TMPDIR en el árbol ESM. Se corrigió la ubicación del fixture. En cada muestra aceptada se exigió exactamente una invocación simulada y un diagnóstico correlacionado. No hay datos de inferencia.

Los bancos preexistentes se ejecutan en la misma shell de laboratorio. Conservar versiones alternativas de salida si se repite una medición.

```bash
node --import tsx scripts/benchmark-interactions.ts --profile drag,commit-text --out out/gestures.json
node --import tsx scripts/benchmark-interactions.ts --fixture mixed --out out/mixed.json
node --import tsx scripts/benchmark-interactions.ts --dev --only pan,zoom --out out/dev.json
node --import tsx scripts/benchmark-batch-pipeline.ts --runs 12 --out out/batch.json
node --import tsx scripts/benchmark-server-agent-team.ts out/streams.json
node --import tsx scripts/benchmark-giant-frame.ts --out out/giant.json
node --import tsx scripts/benchmark-render-edit.ts --kinds ordinary --sizes 1000,10000 --samples 3 --renders --out out/fibers.json
node --import tsx scripts/benchmark-multi-selection.ts --roots 400 --out out/selection.json
node --import tsx scripts/benchmark-persistence.ts --runs 5 --out out/persistence.json
node --import tsx scripts/qa-agent-scan.ts
node --import tsx scripts/qa-canvas-drag.ts --out out/drag
node --import tsx scripts/qa-canvas-gesture-lifecycle.ts --out out/lifecycle
node --import tsx scripts/qa-context-menu.ts
node --import tsx scripts/check-workspace-home.ts --out out/navigation
```

## Cómo interpretar

- Revisar errores de proceso y campos error, errors, completed, ok y longTasks. Un archivo escrito en finally no prueba éxito. En flush y teams el fallo inducido es el resultado buscado. El caso count=0 designa una tarea con respuesta inválida.
- En scale el reloj del navegador se reinicia con cada navegación. cold es perfil nuevo, no arranque frío del sistema operativo. harnessMs incluye Chrome y servidor, por lo que no mide el servidor solo. s0 no exige fila de capas. GC se fuerza fuera del gesto. El perfil de fibras es independiente de las trazas de gestos.
- Para separar hardware, repetir en sesión dedicada con energía y frecuencia fijadas, Chrome con ventana visible, después Electron empaquetado identificado por manifiesto. Sincronizar marcas por id y nunca por resta de relojes. Variar orden, conservar calentamientos y 30 pares por escenario antes de fijar contratos.
- La pasada de wire usa un padre sintético y cinco hilos independientes. En startup se ejecutan 48 procesos MCP de prueba en grupos, sin proveedor, sobre lecturas de solo estado. La referencia usa 1 y 5 firmas o tareas según el banco. La ejecución con proveedor requiere otro presupuesto y aprobación. No sustituir los stubs en estos scripts ni activar flags live. Para una hora de memoria, extender el bucle de soak a 120 ventanas de 30 s en una copia, tomar snapshots tras GC y comparar retenedores al mismo estado de historial.
- Eliminar únicamente el laboratorio creado para la repetición una vez revisados resultados y cerrado su árbol de procesos. No tocar la carpeta documents del usuario.
