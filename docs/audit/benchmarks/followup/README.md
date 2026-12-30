# Repetir las seis sesiones en WebKit

Seguir el [aislamiento del laboratorio](../final/README.md#preparación). Usar una copia desechable compilada con las dependencias locales y Playwright Core 1.65.0 externo. Solo se inicia WebKit sin ventana. No se usa el perfil del usuario, no se llama a proveedores y no hace falta una clave. Cada prueba arranca su propio servidor y lo cierra al terminar.

El lector virtual se obtiene fuera del proyecto. En el laboratorio se verificó la integridad SHA-512 del tarball de npm de `@guidepup/virtual-screen-reader@0.36.0` y se extrajo solo el módulo del navegador y su documentación. Pasar la ruta absoluta a `lib/esm/index.browser.js` mediante `reader`. Su SHA-256 es `b4061c65555449bf9fefbda7775b19abe4304b6243eaf1cc290707f4ad185bf1`. El ejecutor sirve el módulo en el origen temporal. No instalarlo como dependencia de Jav.

Desde la raíz de la copia candidata, con un directorio vacío de salida y el lanzador aislado de la receta anterior, ejecutar en serie.

```bash
runner=docs/audit/benchmarks/final/run.mjs
mkdir -p "$out/steady"
"$safe" env NODE_ENV=production node --import tsx docs/audit/benchmarks/wave7-lifecycle.mjs --disjoint > "$out/lifecycle.json"
"$safe" env JAV_READER_MODULE="$reader" node --import tsx "$runner" reader "$out"
for mode in team burst bridge scale; do
  "$safe" node --import tsx "$runner" "$mode" "$out"
done
for dpr in 1 2; do
  for mode in nested live overview assets; do
    "$safe" node --import tsx "$runner" "$mode" "$out" "$dpr"
  done
  "$safe" node --import tsx "$runner" capture "$out" "$dpr" candidate --dom
  "$safe" node --import tsx "$runner" capture "$out/steady" "$dpr"
  cp "$out/steady/capture-$dpr.json" "$out/steady-$dpr.json"
done
"$safe" node docs/audit/benchmarks/followup/verify.mjs "$out" > "$out/summary.json"
```

Guardar los PNG de cada pasada antes de repetir si se necesitan ambos juegos. El archivo `steady` de cada densidad corresponde al ensayo de reutilización sin fotografía intermedia del viewport. La ejecución `--dom` es independiente y registra las diferencias frente a la pantalla y las recapturas observadas. La muestra de la cabecera usa la densidad nativa de cada contexto. Cada serie alterna ambas escalas de salida. `assets` carga por separado los dos módulos reales del producto con esbuild y datos locales.

El verificador de seguimiento lee los subresultados y exige los datos de las dos densidades. Su salida 0 acredita los controles ejecutables. `S16.longestTaskMeasured` permanece en falso porque el banco de escala mide intervalos de animación. No atribuir la reducción de esos intervalos a una única tarea. Esa medición de 20 pares y la comprobación del umbral del 40 % se realizan por separado con el [perfilador de Gecko](../s16/README.md).

[Resultados y limitaciones](../../FOLLOWUP.md)
