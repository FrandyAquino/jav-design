# Repetir la validación web sin Chrome ni Electron

Esta es la referencia del 26 de diciembre. Para los cambios posteriores usar también la [receta de seguimiento](../followup/README.md). El verificador histórico exige píxeles idénticos a la referencia antigua, que redondeaba la línea de texto a 2×.

Se usaron macOS arm64, Node 24.22.2, Playwright Core 1.65.0 externo al proyecto y su WebKit 2388 en modo sin ventana. El ejecutor selecciona WebKit por defecto. El [banco de S16](../s16/README.md) permite Firefox explícitamente para esos controles. No usar los bancos originales basados en CDP ni configurar el ejecutable de escritorio.

## Preparación

Preparar dos copias desechables hermanas, `prior` de `9ef09633` y `candidate` del árbol a comprobar. Compilar cada una con `npm run build` y las dependencias locales. No apuntar a datos del usuario ni a procesos que ya estuvieran abiertos. Ejecutar desde la raíz de `candidate`. Las rutas de importación del banco son relativas a esa copia.

En los ejemplos, `safe` designa el lanzador aislado del laboratorio. Vaciar el entorno, asignar HOME, TMPDIR y JAV_PRIVATE_DIR temporales, PATH de Node y utilidades de sistema, JAV_FACTORY_SANDBOX=1, JAV_FONTS_OFFLINE=1, JAV_SPAWN=0, JAV_MCP_AUTOSTART=0 y JAV_WEB_IMPORT=0. Definir PW_CORE como ruta del paquete playwright-core ya instalado y PLAYWRIGHT_BROWSERS_PATH como directorio que contiene webkit-2388. En la ejecución original, sandbox-exec denegó launch de aplicaciones de /Applications, Chrome, Chromium, electron, open, security, osascript, codex y claude, así como acceso al directorio de llaveros del usuario. La caché de WebKit queda fuera de /Applications. No instalar navegadores como efecto secundario.

El ejecutor reserva un puerto aleatorio verificado, crea documentos de prueba y un servidor propio y bloquea las peticiones de página a otros orígenes. Las sesiones de equipo y los perfiles de proveedor son datos simulados dentro de la prueba. Los scripts de envío interceptan el mensaje antes de transmitirlo. No requieren claves. Para `home`, Python toma una instantánea local de tiempo de CPU de los procesos WebContent de Playwright. Comprobar que hay un solo proceso nuevo por muestra.

## Receta

Usar rutas absolutas para el lanzador, el directorio de salida vacío y la copia. Ejecutar en serie. El argumento de densidad controla el viewport de Playwright. El ensayo de captura varía además el DPR leído por el capturador mediante una propiedad temporal de la página.

```bash
bench=docs/audit/benchmarks/final
runner="$bench/run.mjs"
python3 "$bench/cpu.py" "$safe" node --import tsx "$runner" home "$out"
"$safe" node --import tsx "$runner" entry "$out"
for scenario in team bridge burst geometry scale; do
  "$safe" node --import tsx "$runner" "$scenario" "$out"
done
for dpr in 1 2; do
  for scenario in live nested; do
    "$safe" node --import tsx "$runner" "$scenario" "$out" "$dpr"
  done
  for run in 1 2 3; do
    "$safe" node --import tsx "$runner" resize "$out" "$dpr"
    if [ "$run" != 3 ]; then
      mv "$out/resize-$dpr.json" "$out/resize-$dpr-run$run.json"
    fi
  done
done
for variant in candidate base; do
  "$safe" node --import tsx "$runner" capture "$out" 1 "$variant"
done
"$safe" node --import tsx scripts/benchmark/teamContext.ts > "$out/context.json"
"$safe" node --import tsx "$bench/context.mjs"
"$safe" node "$bench/verify.mjs" "$out" > "$out/summary.json"
```

La prueba `geometry` adapta la captura de la pila al formato de WebKit. La sonda afecta la cadencia. No comparar su duración con ensayos de latencia. La selección se valida sobre las identidades emitidas por el cliente, antes del límite de 200 del servidor. En `scale`, WebKit no ofrece la API de tareas largas. En `nested`, mantener la geometría anterior y posterior a la captura para conservar cualquier fallo transitorio. El modo de encuadre automático se puede explorar por separado con `nested "$out" 1 candidate 20 auto` en un directorio distinto.

El código de salida de cada escenario indica si pudo recoger datos. El control transversal `verify.mjs` exige los artefactos, comprueba subresultados y devuelve 1 si encuentra alertas. Un fallo de un control de exploración no bloquea por sí mismo otra sesión. Revisar también las imágenes, el historial de ejecución y los criterios que no admite el motor. El [informe](../../FINAL_VALIDATION.md) explica la decisión por sesión. Se preservan los JSON y una selección de capturas. La imagen de cada gesto puede sobrescribirse en la siguiente repetición.

## S12 y coste

El [seguimiento de S12](../../S12_RESULTS.md) usa la versión `spacing-scale-v2`. Se alterna el orden dentro de cada tamaño y ambas medidas de la solución pertenecen a la escala canónica. Ejecutar con Node 24 desde la raíz del proyecto.

```bash
node --import tsx scripts/benchmark/teamContext.ts
node --import tsx docs/audit/benchmarks/final/context.mjs
node --import tsx docs/audit/benchmarks/s12/check.mjs
node --import tsx --test --import ./tests/helpers/freezeSharedRoots.ts tests/server/agents/teamPrompts.test.ts
```

El tercer comando usa un proceso aislado, una clave ficticia y un doble de `fetch`. Comprueba el orden, la validación de operaciones, la parada al agotar el margen y el rechazo de un segundo registro, respuestas ambiguas y consumo inválido. Los resultados simulados no cuentan como gasto ni como evidencia de calidad de un modelo.

El banco `context.mjs` sin argumentos no conecta a proveedores. La opción explícita `--live` requiere una clave de texto temporal de OpenAI en el archivo indicado por S12_KEY_FILE, S12_BUDGET_USD=2 y la ruta de un registro nuevo como argumento posterior a la opción. Las credenciales se manejan mediante tarjeta privada. No almacenar la clave en el repositorio ni en los JSON. El banco solicita únicamente el modelo fijado, por HTTPS directo, con almacenamiento desactivado, sin reintentos y con una herramienta local de lectura sintética. El corpus no contiene documentos del usuario.

Antes de usar el modo real, comprobar la [tarifa oficial](https://developers.openai.com/api/docs/models/gpt-5.4-mini) y el saldo de la autorización. Se reserva el contexto máximo y hasta 600 tokens de salida por petición. Se actualiza el techo sin descontar caché solo después de validar el uso. El fallo o consumo incierto detiene la ejecución. El límite es acumulado para S12. Nunca reiniciar con un informe nuevo tras un gasto sin reconciliar el anterior. No se envió ninguna solicitud en la validación del 26.

Para una ejecución autorizada, usar siempre el mismo directorio de usuario. El banco crea en exclusiva `~/.jav-design/private/benchmarks/s12-openai-usd2.lock` antes de la primera solicitud. El archivo identifica el registro y el límite, sin clave. Es compartido por las copias del proyecto de ese usuario. Un cambio de usuario, máquina o HOME no comparte esta protección. Si existe, consultar el registro anterior y reconciliar el gasto y las reservas inciertas antes de cualquier nueva autorización. Conservar el registro fuera del repositorio y de las carpetas temporales de la prueba.
