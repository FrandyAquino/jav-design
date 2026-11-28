# Diagnóstico del canvas y shell · 2026-11-28

Investigación de solo lectura sobre el refactor local anterior. No se cambió código de producto, configuración de usuario ni documentos originales. Las mediciones usan documentos copiados a servidores/perfiles temporales. El puerto vivo 4574 solo se consultó para leer qué documento estaba activo; no se cambió su selección.

## Resultado principal

**CONFIRMADO:** desarrollo amplifica el coste del frontend. En copias idénticas, Vite/React dev necesitó aproximadamente cuatro veces el tiempo de primer contenido y 4,5 veces CPU de scripting durante pan frente al build. La diferencia de layout fue pequeña. El perfil de desarrollo concentra trabajo en `jsxDEV` y render de composición del canvas.

**NO REPRODUCIDO:** bloqueo sostenido o pan visiblemente por debajo de 60 Hz en estas cargas. Los intervalos p95 medidos fueron 16,8–16,9 ms. No es una medición de INP ni un certificado de fluidez en el escritorio del usuario.

**CONFIRMADO:** no se observó un bucle continuo de trabajo en reposo; la CPU del renderer durante 500 ms de reposo fue inferior a 0,5 ms en estas cuatro muestras.

Cambiar de biblioteca de controles no soluciona por sí mismo la causa medida. Arc puede mejorar el sistema visual; debe evitar añadir trabajo a cámara, selección y cada fragmento de chat.

## Estado y carga

- Se preservó `dist` en `.factory/arc-research/baseline-dist`, antes de nuevas modificaciones. Build heredado de la iteración anterior, no recompilado por este diagnóstico.
- Backend vivo de la preview: activo `jav-starter` al consultar, no el documento más grande. Los documentos originales no se abrieron ni escribieron.
- `jav-starter`: 1.296 nodos fuente, nueve raíces, raíz máxima 344, 15 instancias. La proyección montó 1.326 nodos en la página inicial.
- `proyecto-jav-3`: 6.930 nodos fuente, 22 raíces en todas las páginas, raíz máxima 1.931, 231 instancias. Su página inicial monta 387 nodos: contar todas las páginas exageraría la carga real visible.
- Existe otra copia de 14.771 nodos y 9.165.731 bytes, con 496 instancias, 387 sombras y 35 nodos con blur. No se ejecutó aún como carga de interacción; tiene cuatro strings URL remotos y requiere controlar recursos externos antes de una medición comparable.

## Medición

Misma máquina macOS arm64, Chrome headless 158, viewport CSS 1440×813, un documento por sesión, mismo backend aislado para built/dev. Vite escuchó solo en 127.0.0.1:5010, con `JAV_DEV=1/JAV_DEV_PORT=5010`, proxy al backend temporal y caché de dependencias privada. No se relajó Host/Origin. Fuentes del servidor offline. Sin proveedores de IA.

Cada variante: caché HTTP vaciada, navegación, espera de documento/canvas/conexión, fuentes listas y 1.500 ms de asentamiento; reposo 500 ms; 120 desplazamientos alternos en RAF. Profiler de 100 µs durante pan. CPU de la tabla incluye el coste de instrumentación. Orden built → dev, una muestra por variante: útil para atribución, insuficiente para inferencia estadística o un porcentaje de mejora de producto.

| Carga | Variante | Primer contenido ms | Recursos | CPU pan ms | Script ms | Layout ms | Heap MB aprox. |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Starter | Built | 418,6 | 45 | 385,9 | 80,2 | 9,3 | 24,7 |
| Starter | Dev | 1674,0 | 250 | 693,7 | 363,5 | 10,4 | 69,7 |
| Proyecto 3 | Built | 331,5 | 47 | 252,6 | 79,1 | 9,6 | 17,6 |
| Proyecto 3 | Dev | 1458,7 | 250 | 550,4 | 361,3 | 9,7 | 60,3 |

Un benchmark previo distinto, sin perfil de CPU, usó 10.000 nodos distribuidos en muchas raíces: 666 ms de CPU total para 120 eventos, 2.796 nodos montados y 1.002 rectángulos del minimapa. No mezclar esa cifra con las muestras de documentos reales ni atribuir su diferencia a un cambio de código.

## Atribución y rutas

El gesto de rueda modifica cámara en `src/editor/features/canvas/useCanvasWheel.ts`, que llama `setCamera`. `Canvas.tsx:63` observa cámara y reconstruye su composición, incluido el mapa de elementos raíz en `Canvas.tsx:154` y los overlays. El renderer de nodos conserva sus optimizaciones: `renderStore.ts` evita propagar cámara/chat a cada suscriptor de nodo y `NodeView` mantiene memoización. No hay evidencia para reescribirlo.

Muestras inclusivas de funciones de aplicación en el perfil dev Starter (no son porcentajes aditivos): Canvas 879, DocumentOverview 186, Overlay 179, FrameLabels 178; `useRootCulling` 32. Las muestras activas fueron 2.665. El mayor trabajo de función hoja está en `exports.jsxDEV`. Por tanto, el candidato inicial es reducir recomposición de elementos/overlays estables en la ruta de cámara; el perfil no justifica ampliar indiscriminadamente la elegibilidad de content-visibility.

`useRootCulling.ts:163–172` devuelve un Set nuevo al cambiar cámara aunque su membresía no varíe. Una optimización del mapa JSX de raíces requeriría preservar esa identidad en el caso equivalente, sin alterar histéresis, raíces fijadas ni materialización. Es una propuesta aún no implementada ni medida.

`observeCanvas.ts` coalesce por RAF, pero cada consumidor mantiene su propia suscripción/MutationObserver/ResizeObserver. SlotOverlay, ColumnGrids, AgentCursors y AssetPlaceholders continúan instalando observadores incluso con ausencia de contenido que pintar. Su coste existe en el perfil, pero es menor que la composición React en esta carga. No eliminar estos observadores sin demostrar que el paso de ausencia a presencia vuelve a conectarlos correctamente.

La nueva barra de herramientas usa un ResizeObserver que solo actualiza dos booleanos. No aparece como coste dominante ni hubo un bucle de ResizeObserver en las sesiones. Atribuirle la lentitud sin otra reproducción sería especulativo.

## Controles causales adicionales

### StrictMode y acciones del shell

Dos sesiones dev aisladas, una normal y otra con un transform de Vite que sustituye StrictMode **solo en la respuesta diagnóstica**, sin cambiar el archivo del proyecto. Starter, 120 eventos, perfil desactivado:

| Medida | StrictMode | Control sin StrictMode |
| --- | ---: | ---: |
| CPU total pan | 623,45 ms | 551,77 ms |
| Script pan | 328,01 ms | 236,54 ms |
| Layout pan | 8,72 ms | 9,93 ms |
| Ocultar paneles → siguiente paint | 31,2 ms | 31,0 ms |
| Mostrar paneles → siguiente paint | 29,4 ms | 29,4 ms |
| Primera apertura Inicio → siguiente paint | 346,4 ms | 344,5 ms |
| Volver al editor → siguiente paint | 31,7 ms | 31,3 ms |

StrictMode explica parte del trabajo adicional, no todo el coste dev. No se retiró del producto. La primera apertura de Inicio depende también de cargar/compilar su módulo diferido; la CPU fue 53,4/46,2 ms, menor que el tiempo total. El intervalo de observación por RAF cuantiza los tiempos; no son INP de usuarios reales. Es razonable precargar el módulo al intent de foco/puntero sin hacerlo eager en el bundle inicial. Esa responsabilidad pertenece al shell.

### Memoización de la composición del mundo: descartada

Se probó por transform una frontera `memo` que compara identidad de raíces/proyección responsive y membresía de raíces montadas. Mantiene los mismos NodeViews y el transform de cámara; no modifica culling ni el documento. Un primer pase parecía ahorrar 10 % de CPU, pero el pase ampliado recibió HMR de estilos mientras otros agentes trabajaban: **esa evidencia fue descartada**.

Se congelaron entonces `src/editor`, `src/core` y CSS compilado en `.factory/arc-research/frozen-src`/`baseline-dist`, con caché Vite privada, para cuatro sesiones B/C/C/B y tres muestras por sesión. Las seis muestras de cada variante dieron:

- CPU mediana: 723,55 ms base frente a 718,06 ms candidato (**menos de 1 %**, no concluyente).
- Script mediano: 289,71 frente a 264,84 ms (8,6 % menos), sin beneficio claro en CPU total.
- Los 1.326 nodos y toda su geometría permanecieron iguales en las cuatro sesiones.
- Diferencia de captura decodificada: 0–1 byte de canal; también se observa 1 byte entre las dos sesiones base, por lo que no indica un cambio de diseño del candidato.
- Sin errores de JavaScript.

**Decisión: no introducir la memoización en código fuente.** El dato medido no justifica ampliar la superficie de mantenimiento ni afirmar que se resolvió la lentitud. Se conservan el experimento y resultados para no repetir una hipótesis aparentemente prometedora sin control.

## Propuesta ordenada

1. Mostrar al usuario preview compilada para evaluación de fluidez, manteniendo dev/HMR como herramienta de construcción. Esto aclara entorno, no constituye una corrección de rendimiento del producto.
2. Precargar Inicio al intent explícito, y comprobar apertura fría/caliente. No quitar StrictMode permanentemente para esconder trabajo duplicado.
3. La frontera memo del mundo se descartó por no mejorar CPU total. Mantener cámara, medidas, selección y gesto en sus fuentes de verdad; no introducir RAF que retrase la entrada.
4. Repetir versiones alternadas y al menos tres muestras con perfiles desactivados. Separar CPU de conteos React y latencia de entrada.
5. Solo si la atribución sigue señalándolos, evitar observadores de features ausentes, con pruebas de reactivación y cancelación.

## Pruebas que protegen la intervención

- `tests/editor/state/renderStore.test.ts`: aislamiento de cámara/chat/patches y suscripciones; no acredita paint.
- `tests/editor/features/canvas/cullModel.test.ts`, `subtreeContainment.test.ts`, `tests/editor/lib/canvasMount.test.ts`: invariantes geométricos/materialización; no reemplazan captura.
- `tests/editor/features/canvas/observeCanvas.test.ts`: invalidación, plazos y cleanup; ampliar si se comparte o difiere una suscripción.
- `scripts/benchmark-render-edit.ts`: CPU y conteos en ejecuciones separadas; una optimización de cámara no debe invalidar render de variable/tema/componente.
- `scripts/qa-virtualization.ts`, `scripts/qa-frame-labels.ts`, `scripts/benchmark-giant-frame.ts`: geometría, captura y materialización fuera de pantalla.
- Repetir teclado, rueda, zoom hacia cursor, selección, arrastre, crop/path edit, exportación y captura sobre la misma carga. No aceptar menos nodos pintados como aceleración sin equivalencia visual.

## Evidencia y límites

Artefactos: `.factory/arc-research/overview-baseline.json`, `canvas-built-dev.json`, `strict-control.json`, `memo-world-frozen.json`, scripts `probe-canvas.ts`, `probe-strict.ts`, `probe-memo.ts` y cuatro perfiles `*-pan.cpuprofile`. El archivo `memo-world-paired.json` anterior está contaminado por HMR y no se utiliza para conclusiones. Los JSON contienen métricas, no texto del documento. No hay cambios de fuente ni commits en este diagnóstico.

No se midieron Electron empaquetado, GPU/energía, VoiceOver, escenarios con agentes reales, grandes imágenes, las cuatro URLs remotas ni todas las páginas del documento. Los eventos son rueda sintética distribuida por RAF, no un gesto físico de trackpad. La cadencia está acotada por refresco del navegador; CPU total/120 no es latencia por evento. La hipótesis de ralentización severa en la sesión exacta del usuario sigue abierta.
