# Sprint 10.3 · Código en el canvas

Implementación local del 2026-11-18 en `sprint10/breakpoints-responsive`, base `d0cd813`. Conserva el WIP de 10.1/10.2 y el resto de archivos previos. Solo OpenAI: GPT-6.1 Sol para el modelo y simplificación; GPT-6 Astra para runtime, integración y revisión. Sin staging, commit, push, merge ni cambios a documentos reales.

Contrato: [spec 045](specs/045-codigo-en-canvas.md).

## Resultado

- Configuración inerte `code` en frames raíz; TSX React y generadores de nodos, props JSON acotadas, persistencia/duplicado/undo/repair y guardia `expectedCodeLayer`.
- Ejecución en Chrome separado con perfil/contexto temporal e iframe sandbox opaco. Proxies sumidero, DNS/red bloqueados, entorno mínimo, sin cuentas ni código ejecutado en Node/editor. Imports virtuales cerrados a React. Arranque 20 s, código/inputs 8 s, sesión 120 s; timeout/cancelación libera proceso y perfil.
- Inspector diferido con source/props, ejemplos, borrador concurrente y errores. **Previsualizar e interactuar** no escribe. **Guardar vista** o **Ejecutar y reemplazar** confirma un único batch deshacible.
- La superficie React transmite imágenes e inputs; hooks reales, sin operaciones por refresco. Cambiar selección/página/documento o perder el socket detiene la ejecución. Las capturas y exportaciones usan el resultado guardado.
- Generadores producen capas nativas editables, hasta 500 nodos, profundidad 32 y 2 MiB, sin IDs/refs externos ni código anidado. Fuente/revisión fijadas y batch atómico: error o cancelación conserva el resultado previo.
- MCP `jav_run_code` / `jav_code_session`: paridad de ejecución, preview, input, capture, save y stop; imágenes visibles para clientes con visión junto a metadata de sesión, sin base64 dentro del texto. Permiso Diseño; críticos/plan/grupos no ejecutan. Propietario/doc/frame/token se comprueban.
- `esbuild-wasm@0.28.2` es la única dependencia nueva. Escritorio, CLI y VSIX llevan el runtime React precompilado y el compilador portable; se comprobó la presencia de WASM/JS/launcher dentro del VSIX.

## Verificación

- Suite completa final: **3973/3973**, sin fallos ni omitidas; incluye pruebas reales de Chrome. Typecheck aprobado. Un pase intermedio tuvo un fallo de tiempo en el test existente de conflicto de puerto (el harness mató el proceso a los 3 s); pasó aislado y en la suite completa posterior sin modificar la prueba ni su plazo. El compilador WASM se carga solo al ejecutar código, no durante el arranque normal del servidor.
- Bundle final: **639382/675840 bytes gzip**, margen **36458 bytes**, sin subir límites. Escritorio, CLI y VSIX se recompilaron tras las correcciones finales; el VSIX contiene React y todos los recursos del compilador portable.
- Chrome real: estado React tras clic, generador, canario HTTP con cero peticiones, denegación de localhost/archivos/padre/top, bucle infinito y recuperación, cancelación de input/navegación y limpieza de perfiles.
- Se comprobó además cancelar con el lanzamiento aún pendiente, retirada de permisos antes de guardar y liberación de la ejecución sin mutaciones.
- UI `code-layers`: clic CDP y píxeles prueban useState; preview no cambia hijos/HTML; captura omite overlay; guardar/undo/redo; generador de cuatro rectángulos; cancelar conserva resultado; borrador concurrente; MCP stdio real entrega preview/input como imágenes sin guardar.
- UI `code-async`: respuestas WS demoradas deliberadamente. Cinco aserciones fallaban antes de corregir campos editables durante guardado, save perdido en cola llena y reinicio adelantado al cierre/selección. El mismo escenario pasa tras los fixes.
- UI `code-inputs`: texto, caret, Delete/Backspace/Home/flechas, Tab/Enter/Espacio, rueda y Escape mediante CDP real; píxeles comprueban el estado y la cámara permanece fija. Se corrigió Enter añadiendo el carácter que CDP necesita para `keypress` y la acción nativa.
- Pruebas adicionales rojo/verde: errores ligados a su documento/frame y coincidencia entre preview y captura guardada en frames con auto layout/padding. El resultado se coloca en el origen del viewport sin alterar las propiedades del frame.
- HTTP real + DocStore: cerrar la petición aborta antes del commit y permite la siguiente ejecución; rojo/verde conservado. Preview temporal y PNG MCP tienen también regresiones rojo/verde.
- Compilador empaquetado ejecutado desde carpeta temporal fuera del repo; compilaciones desktop/CLI/VSIX aprobadas. No es aceptación nativa de Electron/IDE.
- Regresión UI de responsive-editor y site-export: aprobada, incluido MCP real de sitio y archivo offline a 1440/768/390 px.

Evidencia local: `.factory/shots/sprint10-code/`, con `result.json` (estado y hashes de fuentes), `report.json` (cinco escenarios sin errores ni fallos), capturas del editor, `code-mcp.json`, `code-mcp-preview.json`, `async-red/`, `error-red/`, `layout-red/` y `regression/`. Incluye `suite.log`, `typecheck.log`, `ui-shots.log`, `bundle.json`, logs de builds y rojo/verde, `review.json` y `review-metadata.json`.

## Revisión

`ce-code-review` completo con diez lentes OpenAI y sin hallazgos pendientes en el corte revisado. Ocho observaciones iniciales (una duplicada) quedaron atendidas, incluida la aclaración de preview temporal. No hubo un lote independiente de validación porque la consolidación no retuvo hallazgos; no se presenta como una validación ejecutada por revisores.

El recibo se emitió antes de la última suite y enumeró huecos de cobertura. Después se probaron arranque cancelado, permisos revocados y teclado/rueda. Las correcciones acotadas de Enter/Espacio, error por propietario y ubicación del resultado se comprobaron con rojo/verde, typecheck, UI y la suite completa final. La aceptación nativa pendiente permanece como límite.

## Límites

Una ejecución a la vez; requiere Chrome disponible. React autocontenido con las dependencias permitidas, sin paquetes arbitrarios, red ni APIs de Jav. Superficie raster con refresco hasta 4 Hz, clic/rueda/texto/teclas enumeradas; no DOM nativo dentro del editor, ni equivalencia completa de accesibilidad/drag/selección de texto. React exporta PNG de su última vista guardada, sin código ni comportamiento. Los generadores no reescriben el documento por timer.

Se verificó Chromium aislado local. Electron empaquetado, Safari/Firefox y otras plataformas no se certificaron. Los pendientes anteriores conservan su estado.

## Coordinación

Solo 10.3 / spec 045 en este checkout. 046 queda para shaders. Sprint 11 se implementó en su worktree (047–049; cierre comunicado `3410bf7`), y Sprint 12 en el suyo (050–053; cierre comunicado `ca6e633`, specs `6e5ec2c`). No se integraron ramas ni se modificaron esos árboles. La integración posterior debe conciliar types/schema/ops, Canvas/Inspector, net/messages/RPC/MCP, exportadores y empaquetado, preservando `code`/`expectedCodeLayer` y la separación entre comentarios conversacionales y anotaciones dev. Los resultados de esos otros sprints son los comunicados por sus responsables, no verificados aquí.
