# Reproducir sin tocar proyectos reales

Las huellas de `checks.json` identifican los scripts usados en cada medición histórica. Después de medir, se hicieron explícitas las referencias a las API de Node en `wave3-capture.mjs`, `wave4-scan.mjs`, `wave5-live.mjs` y `wave6-wire.mjs`. El control de reconexión de la ola 5 conserva el socket vigente en `editor.socket`. Se mantienen las huellas originales de los informes.

## Ola 7 · Solo Node

Usar dos copias desechables con las mismas dependencias locales, una de `0e8d2310` y otra del candidato. Aislar HOME, TMPDIR y JAV_PRIVATE_DIR. Node 24.22.2. Copiar solo `wave7-lifecycle.mjs` a la misma subcarpeta en la base. Desde el candidato, con `BASE` apuntando a la raíz absoluta de la copia anterior, ejecutar cada banco por separado.

```bash
node --import tsx docs/audit/benchmarks/wave7-geometry.mjs "$BASE" .
NODE_ENV=production node --import tsx docs/audit/benchmarks/wave7-scan.mjs "$BASE"
(cd "$BASE" && NODE_ENV=production node --import tsx docs/audit/benchmarks/wave7-lifecycle.mjs --base)
NODE_ENV=production node --import tsx docs/audit/benchmarks/wave7-lifecycle.mjs
node --import tsx docs/audit/benchmarks/wave7-labels.mjs
```

El primero separa atribución de tiempos. El segundo alterna reservas y comprueba el marcado estático del candidato. El tercero monta el componente con React DOM sobre el árbol XML de `@xmldom/xmldom` ya presente en el lockfile. Inyecta cajas y cuadros sintéticos en un proceso de prueba. El último mide solo la colocación de etiquetas con obstáculos precalculados. [Límites y resultados](../WAVE_7_RESULTS.md).

### Matriz gráfica pendiente

Los siguientes bancos abren un navegador y quedan fuera de la ejecución autorizada en esta ola. Para una sesión con permiso, usar una copia aislada, editor compilado, perfiles temporales, sin proveedores y sin `JAV_BENCH_DESKTOP`. Preparar `out/` antes de escribir los informes.

- Atribución separada mediante `scripts/benchmark-interactions.ts --geometry --out out/text-geometry.json` y `scripts/benchmark-multi-selection.ts --geometry --roots 400 --out out/marquee-geometry.json`. Usar `--dev` para obtener ubicaciones de fuentes en vez de posiciones de bundle. Se exige cobertura mínima del 90 %.
- Medir en producción sin la sonda. Comparar `scripts/benchmark-interactions.ts --only commit-text --profile commit-text` y `scripts/benchmark-multi-selection.ts --roots 400` en 20 pares alternos de base y candidato. Separar los perfiles del ensayo de latencia. Contrastar rotación, cambio de fuente, scroll anidado y edición durante arrastre.
- Con `node --import tsx scripts/qa-agent-scan.ts --matrix --dpr 1` y después `--dpr 2`, conservar las muestras y capturas de cada pasada antes de la siguiente. La matriz correlaciona inicio y cierre por llamada con el conjunto final de contornos. Una lectura rápida puede acabar antes de que se pinte su fase activa. La captura retenida prueba el estado activo por separado. Complementar con `live.mjs` observando `data-agent-outline` para continuidad y `data-agent-scan` para lectura activa, viewport pequeño y los escenarios de equipos de `ui-shots`.

## Ola 6 · Solo Node

Usar dos copias desechables, una de la base con las olas 1–5 y otra con la sexta. Node 24.22.2 y dependencias locales. Aislar HOME, TMPDIR y JAV_PRIVATE_DIR. No usar perfiles personales, credenciales ni proveedores externos. Ejecutar las cargas una por vez. Los controles de esta ola no inician navegador ni Electron. La compilación de escritorio solo genera archivos en la copia de prueba.

Para el lienzo copiar `wave6-canvas.mjs` a la raíz de ambas copias. En cada una definir `version=base` o `version=candidate` y ejecutar lo siguiente.

```bash
NODE_ENV=production node --import tsx wave6-canvas.mjs "$version" 20
```

Se valida cada documento antes de medir. Se separa la consulta de raíces del render estático de NodeView a zoom fijo. El SSR no calcula layout ni monta el DOM. El control de integración de Canvas está en `tests/editor/features/canvas/overviewMount.test.ts`. Para repetir la referencia preliminar, copiar `wave6-mcp.mjs` a la misma subcarpeta de la copia base, compilar web y escritorio allí y usar `node --import tsx docs/audit/benchmarks/wave6-mcp.mjs --reference`.

En la copia candidata, mantener `wave6-mcp.mjs` en su carpeta y copiar `wave6-wire.mjs` a la raíz. La prueba de arranque tiene un límite de regresión y devuelve código 1 si no cumple.

```bash
npm run build
node --import tsx scripts/build-desktop.ts
node --import tsx docs/audit/benchmarks/wave6-mcp.mjs
cp docs/audit/benchmarks/wave6-wire.mjs .
node --import tsx wave6-wire.mjs
```

El banco de escritura inicia un servidor local temporal por modo. El PATH de ese servidor solo contiene un CLI de prueba. Cada conversación abre el comando MCP que realmente recibió y confirma una operación. Para la reserva, crear otra copia desechable donde `build` sea un enlace a un directorio temporal, y ejecutar `node --import tsx wave6-wire.mjs fallback`. No cambiar el directorio de compilación del proyecto en uso. [Lectura de los resultados](../WAVE_6_RESULTS.md).

## Ola 5 · Solo Node

Usar Node 24 y copias desechables con dependencias instaladas. Aislar HOME, TMPDIR y JAV_PRIVATE_DIR sin credenciales ni aplicaciones gráficas. La base incluye las olas 1–4. Copiar los scripts `wave5-*.mjs` de esta carpeta a la raíz de cada copia. Ejecutar `node --import tsx wave5-live.mjs base` en la base. En el candidato usar los comandos siguientes.

```bash
node --import tsx wave5-live.mjs candidate
node --import tsx wave5-trace.mjs
node --import tsx wave5-route.mjs
node --import tsx scripts/benchmark-persistence.ts --runs 9
```

El primer control usa dos sockets y retiene la respuesta de captura en el segundo durante la reconexión. El de trazas prepara un CLI de prueba temporal, limita PATH a su directorio y usa el MCP local real. El de rutas recorre la matriz de disponibilidad en memoria. Copiar también `teams.mjs` y `flush.mjs` a la raíz y ejecutarlos con `node --import tsx`. Usar una copia nueva para repetir el fixture de equipos.

Para S14, preparar dos copias adicionales idénticas de la base. Aplicar [el parche descartado](../evidence/wave5/discarded-experiment.patch) con `git apply -p1` **solo en la segunda copia desechable**. Ejecutar desde la raíz del banco indicando las rutas absolutas de esas copias en orden base, experimento. El banco crea temporalmente un archivo de fixture exclusivo en cada copia. No apuntar al checkout de trabajo.

```bash
node --import tsx wave5-storage.mjs "$BASE" "$EXPERIMENTO" > paired.jsonl
python3 docs/audit/benchmarks/wave5-summarize.py paired.jsonl > paired-summary.json
```

Con solo `"$BASE"` se obtiene la serie inicial. Las trazas originales están comprimidas con gzip. Para recalcular los cuantiles se pueden descomprimir en un directorio temporal y ejecutar el mismo script. [Resultados y criterios de descarte](../WAVE_5_RESULTS.md).

## Ola 4 · Solo Node

Usar dos copias desechables de la raíz con dependencias locales, HOME, TMPDIR y JAV_PRIVATE_DIR privados, sin credenciales ni aplicaciones gráficas. La base incluye las tres primeras olas locales. Copiar `wave4-scan.mjs` y `wave4-team.mjs` a la raíz de cada copia. Definir `version=base` o `version=candidate` según la copia.

```bash
node --import tsx wave4-scan.mjs "$version"
node --import tsx wave4-team.mjs "$version"
```

El primer ensayo usa loopback, un servidor propio y dos sockets. La respuesta del puente está simulada y se retiene 35 ms. La prueba adicional de cancelación stdio solo se ejecuta en el candidato. El segundo ensayo extrae el fixture local de teamRuntime.test.ts a un archivo temporal exclusivo de la copia y lo retira al salir. Usa cinco trabajadores con barrera y mide la proyección en memoria de un evento registrado.

Solo en la copia candidata, ejecutar los siguientes controles por separado. El último escribe un fixture en la copia, que debe desecharse al terminar.

```bash
JAV_TEAM_CONTEXT=scope node --import tsx wave4-team.mjs candidate
node --import tsx scripts/benchmark/teamContext.ts
cp docs/audit/benchmarks/teams.mjs .
node --import tsx teams.mjs
```

Para repetir el control de homónimos de la ola 3, en la copia de `wave3-mcp.mjs` saltar la fase de inicio con `if (p.scan?.phase === "start") continue` antes de incrementar `events` y exigir `p.scan?.phase === "done"` en los cierres. [Alcance y resultados](../WAVE_4_RESULTS.md).

## Ola 3 · Solo Node

En dos copias desechables con las dependencias locales, copiar a cada raíz `wave3-mcp.mjs`, `wave3-team.mjs` y `wave3-capture.mjs`. Usar Node 24, HOME, TMPDIR y JAV_PRIVATE_DIR aislados, sin credenciales ni procesos gráficos. La base incluye los cambios locales de las olas 1 y 2. Indicar `version=base` allí y `version=candidate` en la copia con la tercera ola.

```bash
for mode in same named legacy; do
  node --import tsx wave3-mcp.mjs "$version" "$mode"
done
NODE_ENV=production node --import tsx wave3-team.mjs "$version"
node --import tsx wave3-capture.mjs "$version"
```

MCP levanta un servidor temporal en loopback y dos procesos stdio. Mide desde el cliente hasta la suscripción de Zustand en el mismo reloj y comprueba el modelo visual. El segundo control usa React SSR. El tercero conserva la preparación, la materialización y el flujo de envío, con dobles de DOM, raster, toBlob y fetch. El contenido del blob es un identificador sintético para detectar cruces de revisión o escala. No mide calidad de imagen ni tiempos de pintura. [Resultados](../WAVE_3_RESULTS.md).

## Ola 2 · Solo Node

Las siguientes pruebas no requieren navegador, Electron ni cuentas de IA. Usar Node 24.22.2 con dependencias locales, en copias desechables separadas de base y candidato. Copiar `wave2-node.mjs`, `wave2-shutdown.mjs` y `cancel.mjs` a la raíz de la copia correspondiente. Usar HOME en `$PWD/home`, TMPDIR en un directorio temporal hermano de la copia y JAV_PRIVATE_DIR desechable. No usar directorios de usuario como fixtures. Mantener bloqueado el lanzamiento de aplicaciones externas. No ejecutar las recetas de navegador de la fase histórica para validar esta ola.

```bash
NODE_ENV=production node --import tsx wave2-node.mjs home
NODE_ENV=production node --import tsx wave2-node.mjs trace
node --import tsx cancel.mjs
node --import tsx wave2-shutdown.mjs
```

Comparar home y cancel entre la base y el candidato. Ejecutar trace y wave2-shutdown en el candidato. El primero alterna el registro activo e inactivo. El segundo lanza un servidor propio de prueba con un único ejecutable de fixture en PATH y examina el cierre por SIGTERM con un mensaje en cola. El renderizado de React en Node es un control estructural con el inspector de color excluido. No sustituye los tiempos de interacción ni una captura rasterizada. [Alcance y resultados](../WAVE_2_RESULTS.md).

## Ola 1 · Pruebas de servidor sin navegador

Usar dos copias desechables, una de la base 35f38d9a y otra con las correcciones, con las mismas dependencias y temporales separados de los árboles. Copiar únicamente `wave1-process.mjs` y `wave1-storage.mjs` a la raíz del candidato. En cada copia usar HOME, TMPDIR y JAV_PRIVATE_DIR desechables, sin credenciales ni servidores compartidos. Estos dos diagnósticos no necesitan Chrome, Electron ni proveedores.

```bash
node --import tsx wave1-process.mjs
node --import tsx wave1-storage.mjs ../base .
```

El primero emite JSON por caso. El control sano sale con 0 y guarda A y B. En los dos órdenes de fallo inducido deben aparecer los dos eventos, código de salida 1 y B guardado. En ambos reinicios se espera un aviso, dos estados interrumpidos, el original intacto y ningún relanzamiento. Para comprobar la base, copiar el primer script también a su raíz y ejecutarlo allí. El segundo alterna dos árboles de fuentes, descarta cinco calentamientos, mide 60 guardados de dos documentos, valida 20 equipos y fuerza 30 conflictos consecutivos por versión. Cada conflicto introduce dos cambios externos en A durante la publicación y comprueba B desde una instancia nueva.

La sección siguiente describe la auditoría histórica completa. Sus recetas de navegador y escritorio son independientes de las comprobaciones anteriores.

## Fase 1 · Laboratorio original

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
