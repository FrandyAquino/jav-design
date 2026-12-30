# S16 · Tareas nativas de apertura en Firefox

Este banco complementa el [control WebKit](../followup/README.md). Usa Firefox de Playwright sin ventana. Los perfiles no salen del laboratorio. No se requieren Chrome, Chromium, Electron, cuentas ni proveedores de modelos.

## Entorno

Usar una copia desechable compilada con `npm run build`, dependencias locales, Node 24 y Playwright Core 1.65.0 con Firefox 159.0 revisión 1572. El proyecto no incorpora Playwright como dependencia. La prueba de macOS arm64 empleó el archivo oficial `firefox-mac-arm64.zip` de la ruta `builds/firefox/1572` de Playwright en una carpeta temporal. Su huella figura en el [registro](../../evidence/s16/checks.json).

Las variables `PW_CORE` y `PLAYWRIGHT_BROWSERS_PATH` indican, respectivamente, la ruta absoluta a playwright-core y la carpeta que contiene firefox-1572. Ejecutar con HOME, CFFIXED_USER_HOME y TMPDIR temporales, sin credenciales, sin perfiles personales ni las variables globales de escritorio o de perfilado. Crear las subcarpetas de Library/Application Support y Library/Caches en el HOME temporal. Conservar el aislamiento propio de Firefox. En macOS el sandbox adicional del servidor no se puede superponer al del renderer de Gecko. Si se usa `JAV_QA_SERVER_GUARD`, debe apuntar a un ejecutable que reciba el comando de Node como argumentos y respete las variables JAV_PORT, JAV_DIST_DIR, JAV_DOCS_DIR y JAV_PRIVATE_DIR que fija el banco.

El lanzador crea un contexto nuevo y solo admite navegación de la prueba al servidor local. Se desactivan el proveedor de agentes y la importación web en el servidor. El modo Firefox del ejecutor general requiere `JAV_S16_FIREFOX=1` y se limita a los escenarios de S16. Para WebKit usar la carpeta correspondiente a su propio motor, sin esa variable.

## Ejecución

### Primer gesto con el minimapa denso

La [serie de primer gesto](../../evidence/first-gesture/) compara dos builds con el minimapa denso y la misma escena de 50.000 nodos. La copia `prior` conserva la consulta lineal. El candidato comparte el resto de fuentes con la referencia. En ambos casos usar el banco actualizado desde el directorio del candidato. El argumento `base` solo selecciona el servidor de la copia hermana. Mantener los tiempos, la cámara, la ventana y la resolución del banco. Cada proceso comienza con un perfil nuevo.

Registrar la fuente de alimentación, el modo de bajo consumo y la CPU libre antes de cada ejecución. Para la referencia local se usó el modo normal, con al menos un 65 % de CPU libre al comenzar cada medición. Separar las pruebas de saturación y registrar también los resultados que no cumplen el límite. Alternar el orden de los pares. Usar una carpeta diferente por muestra, ya que el banco sobrescribe su salida anterior.

```bash
set -eu
bench=docs/audit/benchmarks
export JAV_S16_FIREFOX=1
for name in old1 new1 new2 old2 old3 new3 new4 old4 new-probe old-probe; do
  case "$name" in old*) variant=base ;; *) variant=candidate ;; esac
  case "$name" in *-probe) mode=gesture ;; *) mode=scale ;; esac
  node --import tsx "$bench/final/run.mjs" "$mode" "$out/$name" 1 "$variant" 1
  cp "$out/$name"/firefox-"$mode"-1*.json "$out/$name.json"
done
node "$bench/s16/firstGesture.mjs" "$out"
```

La sonda `gesture` cuenta consultas a `Map.get` y `Set.has` en el contexto de la página entre la recepción de la rueda y la primera mutación del estilo del mundo. Comprueba los 60 destinos consecutivos, 7 px por evento. El intervalo hasta la mutación incluye la propia sonda. El siguiente callback de animación no acredita presentación física. Solo los cuatro controles `scale` sin instrumentar determinan el p95 del primer gesto. Se mantienen sus 600 ms previos y el primer cuadro. El verificador exige además menos consultas en ambos p95 y el mismo recuento de raíces en cada paso. Los contadores no miden tiempo de CPU.

Para recalcular la evidencia guardada sin abrir un navegador, ejecutar desde la raíz del repositorio. El control SVG es la referencia histórica anterior al minimapa denso. Se utiliza únicamente en el informe general. La comparación directa de las dos versiones con minimapa denso usa `old` y `new`.

```bash
set -eu
bench=docs/audit/benchmarks/s16
data=docs/audit/evidence/first-gesture
node "$bench/firstGesture.mjs" "$data"
check=$(mktemp -d)
cp "$data"/*.json "$check/"
cp docs/audit/evidence/firefox-pan/firefox-before.json "$check/firefox-before.json"
for i in 1 2 3 4; do
  cp "$data/new$i.json" "$check/firefox-scale-1.json"
  node "$bench/verify.mjs" "$check" --dense-map
done
```

### Apertura, minimapa y controles gráficos

Usar rutas absolutas en `out` y `webkit_dir`. Reservar una carpeta de salida nueva. Ejecutar en serie sin compilaciones ni otras pruebas de rendimiento. No guardar perfiles completos, trazas de otros programas ni información personal. Para el control de paneo se necesitan dos copias desechables. Compilar la versión anterior a la corrección en la carpeta hermana `prior`. Ejecutar los comandos desde la copia corregida con el mismo banco para ambas versiones. La variante `base` solo cambia la raíz del servidor de prueba. La base debe incluir las correcciones previas locales de S16. Las [huellas](../../evidence/firefox-pan/checks.json) identifican los cuatro archivos de producto.

```bash
bench=docs/audit/benchmarks
runner="$bench/final/run.mjs"
export JAV_S16_FIREFOX=1
node --import tsx "$runner" overview "$out" 1
node --import tsx "$runner" overview "$out" 2
node --import tsx "$runner" minimap "$out" 1
node --import tsx "$runner" minimap "$out" 2
node --import tsx "$runner" exports "$out" 1
node --import tsx "$runner" pan "$out" 1
mv "$out/firefox-pan-1.json" "$out/firefox-pan-a.json"
node --import tsx "$runner" pan "$out" 1 base
mv "$out/firefox-pan-1-base.json" "$out/firefox-before.json"
node --import tsx "$runner" pan "$out" 1
mv "$out/firefox-pan-1.json" "$out/firefox-pan-b.json"
node --import tsx "$runner" scale "$out" 1 candidate 1
for dpr in 1 2; do
  JAV_S16_FIREFOX=0 PLAYWRIGHT_BROWSERS_PATH="$webkit_dir" node --import tsx "$runner" minimap "$out" "$dpr"
  mv "$out/minimap-$dpr.json" "$out/webkit-minimap-$dpr.json"
  JAV_S16_FIREFOX=0 PLAYWRIGHT_BROWSERS_PATH="$webkit_dir" node --import tsx "$runner" resize "$out" "$dpr"
done
JAV_S16_FIREFOX=0 PLAYWRIGHT_BROWSERS_PATH="$webkit_dir" node --import tsx "$runner" pan "$out" 1
mv "$out/pan-1.json" "$out/webkit-pan.json"
node --import tsx "$runner" pan "$out" 1 candidate --diagnose
mv "$out/firefox-pan-1.json" "$out/minimap-control.json"
node --import tsx "$runner" pan "$out" 1 candidate --individual
mv "$out/firefox-pan-1.json" "$out/firefox-pan-off.json"
node --import tsx "$bench/s16/tasks.mjs" "$out" 20
node "$bench/s16/verify.mjs" "$out" --dense-map
```

## Interpretación

- El control de paneo conserva los 20 gestos de 60 eventos y el primer gesto. Comprueba visibilidad en los límites de cada gesto. Lee el búfer al terminar la serie. El escenario separado de minimapa cuenta los dibujos de las 5.000 cajas, comprueba el clic sobre el margen, alterna el tema, edita y deshace una raíz, pliega y vuelve a mostrar el control, cruza el umbral de ancho y simula la pérdida del contexto. Ejecutarlo en carpetas diferentes por motor si se quieren conservar ambas colecciones de PNG.
- Para verificar los resultados publicados sin navegador, ejecutar `node docs/audit/benchmarks/s16/verify.mjs docs/audit/evidence/firefox-pan --dense-map`. La grabación histórica en `evidence/s16` requiere omitir `--dense-map` y conserva su fallo original de paneo.

- Cada apertura medida usa un proceso nuevo de Firefox, la misma superficie de 1440 × 900, cámara fija al 5 %, 50.000 nodos y un servidor de prueba ya iniciado. Se descarta un par de calentamiento. El orden se invierte en cada par. La referencia desactiva `jav.overviewDetail` sobre la misma compilación. El valor “off” también desactiva la preparación de montaje inicial asociada a esta función.
- `MOZ_PROFILER_STARTUP` registra marcadores de GeckoMain con `nostacksampling`. La marca inicial se pone al crear el documento, antes del editor. La final exige árbol de capas, raíces presentes, tamaño útil, fuentes resueltas y al menos cinco cuadros de recuento estable y un segundo desde el primer montaje. Los conteos detallados y la calibración se hacen después.
- `trace.mjs` identifica la URL sintética, la ventana de nivel superior y el hilo de pestaña. El control posterior introduce dos tareas de 80 y 140 ms con pausa de 80 ms. Se comprueba que cada una caiga en un intervalo nativo separado y que difiera menos de 15 ms del reloj de la página. No se restan tiempos de procesos diferentes. Si faltan marcadores, se pierde la asociación o no hay tarea registrada, la apertura no se acepta.
- Se exige que el mayor intervalo coincida con el máximo de las tareas activas completas dentro de la ventana. El informe no interpreta un hueco de animación como una tarea. Las entradas de `tasks.json` son los intervalos reducidos del perfil. Ver [implementación de Gecko](https://github.com/mozilla-firefox/firefox/blob/main/xpcom/threads/nsThread.cpp) en `PerformanceCounterState::MaybeReportAccumulatedTime`.
- `verify.mjs` recalcula los 20 máximos por modo, valida la geometría, los controles y los casos negativos del lector. También verifica por separado los resultados de paneo de ambos motores. La prueba de exportación compara los píxeles RGBA decodificados. Un hash de los bytes PNG puede diferir por los metadatos. La comprobación integral sale con código 1 si falla un objetivo de interacción, aunque la medición de apertura cumpla su objetivo.
