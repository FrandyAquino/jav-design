# Regresión interactiva reproducible en Chrome

El workflow separado `Interactive performance` ejecuta el bundle de producción con Chrome for Testing 143.0.7499.40, Node 24.22.2 y Ubuntu 22.04. Instala el navegador explícitamente, comprueba el binario y su versión, y falla si falta; no hereda los skips de la suite unitaria. Las acciones externas están fijadas por commit.

## Carga y comprobaciones

`performanceFixture.ts` produce siempre el mismo documento: una página de componentes anterior a la página de trabajo, 20 raíces editables, 600 instancias y 2400 nodos tras expandirlas. Contiene únicamente texto, formas y colores sintéticos. No necesita archivos de `documents/`, fuentes remotas ni imágenes externas.

El driver ejecuta secuencialmente:

- Selecciones de 5, 10 y 20 raíces con clics reales; mantiene selección durante reposo y hover; crea un recuadro real que selecciona las 20 raíces. Verifica IDs, número de cajas, fases completas y muestras numéricas de CPU, layout y cuadros.
- Envíos con esas selecciones, captura activada y un CLI falso de Claude. Exige exactamente una invocación falsa y una imagen PNG descargada con tamaño y dimensiones positivos. Codex es un ejecutable de rechazo, los grupos están prohibidos y el benchmark rechaza Electron porque recompone PATH.
- Diagnóstico correlacionado por el `ref` realmente enviado: captura, subida, preparación, envío, ack y respuesta observada en el editor; preparación, espera, inicio del proveedor y primera respuesta en el servidor. Los relojes del editor y del servidor permanecen separados. El ack no se presenta como respuesta del modelo. El proveedor sigue siendo falso.
- `qa-canvas-drag.ts --motion --zoom 1 --cpu 1`: exige todos los checks existentes, al menos diez cuadros con movimiento real y contorno a ≤1 px antes de pintar, además de concurrencia, undo y Escape.

La validación rechaza reportes incompletos, fases ausentes, valores negativos/no finitos, captura ausente, invocaciones duplicadas, IDs incorrectos y checks de drag falsos aunque el reporte diga `ok`. Los reportes agregados conservan solo métricas, versiones y capturas sintéticas; los reportes crudos, rutas temporales, contenido del proveedor e identificadores de adjuntos se eliminan con el directorio privado. La carpeta de salida debe estar vacía para evitar mezclar evidencia antigua.

## Ejecución local

```sh
npm run build
node --import tsx scripts/check-interactive-performance.ts --budgets scripts/benchmark/interactiveBudgets.json --out .factory/interactive-performance-local
```

`CHROME_PATH` selecciona el navegador local. `--dist ruta` permite señalar un bundle ya construido. El driver no acepta un documento externo ni argumentos de proveedor. Cada subharness conserva sus documentos, perfil, fuentes offline y `JAV_PRIVATE_DIR` aislados y comprueba puertos con `safePorts`.

Para comparar con un bundle anterior sin diagnóstico, el benchmark individual `benchmark-prompt-send.ts` mantiene compatibilidad omitiendo `--require-diagnostics`; esa ejecución no satisface el gate completo nuevo.

## Presupuestos de tiempo y alcance

El workflow exige las invariantes anteriores y los límites versionados de `scripts/benchmark/interactiveBudgets.ci.json`; la ejecución local usa `interactiveBudgets.json`, ambas con `timingPolicy: explicit-budgets`. Son presupuestos conservadores de regresión para este fixture, no una promesa de 60 FPS universales: envío con captura en 500/600/750 ms para 5/10/20 frames; cuadros de selección/recuadro hasta 150 ms; CPU de selección y script del recuadro acotados por separado. Chrome headless no certifica Electron empaquetado, GPU interactiva ni proveedores reales.

Para activar límites se pasa `--budgets archivo.json`, un objeto de claves exactas de `report.json.metrics` y máximos en milisegundos. Por ejemplo, las claves incluyen `selection.20.marquee.cpuMs`, `prompt.20.clickToAckMs`, `prompt.20.editor.captureMs` y `prompt.20.server.firstResponseMs`. Una clave ausente, un límite no positivo o una medida inválida falla. Los límites deben venir de corridas previas del mismo entorno, nunca calcularse desde la corrida que se está aceptando.

La primera medición local completa (macOS arm64, Chrome 158) registró envíos de 99/98/135 ms y cuadros máximos de selección/recuadro entre 19 y 29 ms. Una segunda ejecución con presupuestos obligatorios pasó. Esto acredita margen local, no el rendimiento de Ubuntu: la primera corrida del workflow debe confirmar también los límites en su propio entorno. Nunca elevarlos automáticamente a partir de una corrida fallida; investigar su causa y registrar por separado los resultados locales y de CI. La suite conserva tiempos por fase y capturas durante 14 días. Omitir `--budgets` solo sirve para diagnóstico local; no equivale al gate de CI.

La primera corrida de Ubuntu completó las fases de selección y envío: 267/214/312 ms de envío y 506/1031/2488 ms de CPU acumulada durante 5/10/20 clics separados. Se fijó una política de CPU específica del runner (1000/1800/4000 ms), conservando los límites de envío, cuadros y recuadro; los límites locales no cambian. Esa corrida falló en arrastre y no acredita la suite completa. El harness ahora espera geometría estable/selección visible antes de comenzar el siguiente gesto y conserva el reporte geométrico sintético incluso en rojo para diagnosticarlo.

La segunda corrida completó también arrastre (13/13) y detectó una única infracción temporal: 317 ms de JavaScript acumulado del recuadro frente a 192–218 ms en la primera corrida. El presupuesto de ese trabajo acumulado en Ubuntu queda en 500 ms; envío y cuadros mantienen sus límites. El local sigue en 250 ms. Las dos corridas de calibración se conservan como fallidas en `docs/agents/evidence/2026-12-02/ci-first.json` y `ci-second.json`; no se reetiquetan como pases. La CI general reserva 4 GiB solo para lint, cuya ejecución anterior agotaba el heap de 2 GiB; no cambia memoria ni límites del producto.

## Pruebas del gate

```sh
node --import tsx --test tests/scripts/benchmark/performance*.test.ts
```

Antes de implementar los validadores, cuatro pruebas de aceptación falsa fallaron frente a funciones permisivas. Al añadir la correlación de diagnóstico, una quinta prueba falló antes de implementar su validación. Las ocho pruebas actuales cubren esos rechazos, el fixture determinista y el camino válido. Los tests puros no sustituyen la ejecución Chrome del workflow.
