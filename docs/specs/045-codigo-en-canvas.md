# Código en el canvas

Continúa Sprint 10.3 de TASKS.md: componentes React reales aislados y scripts que producen nodos nativos editables. Se conserva el trabajo local previo de 10.1/10.2. Implementación y revisiones solo con OpenAI. No se ejecuta código al abrir, importar, seleccionar o exportar un documento.

## Contrato

Un frame raíz visible, no nota ni componente reutilizable/página de librería, puede llevar `code: {kind:"react"|"generator", source:string, props?:object}`. El source es un módulo JS/TSX autocontenido con export default. React admite importaciones de `react` y su JSX runtime; no paquetes, archivos, URLs ni dependencias del proyecto. Recibe `{...props,width,height}`. El generador exporta una función que recibe lo mismo y devuelve un array de nodos sin ids ni referencias externas al resultado.

Configurar y guardar código es un batch deshacible, con `expectedCodeLayer` para preservar borradores concurrentes. La configuración se conserva al duplicar, guardar/reabrir y deshacer. No es un override de instancia ni un breakpoint. Configuración mal situada se rechaza al final del batch y se elimina durante repair.

## Ejecución y aislamiento

- Ejecución explícita desde Inspector o MCP; permiso Diseño, mismos controles de solo lectura, documento y zonas. Grupos no ejecutan código en esta entrega.
- Compilación con esbuild-wasm y resolución virtual cerrada. React/ReactDOM se precompilan como recurso de confianza al empaquetar; desktop, CLI y VSIX llevan el compilador WASM portable, sin depender de un binario nativo de esbuild en la máquina destino. El código del documento nunca se importa ni ejecuta en Node, el editor o Electron.
- Runtime en un proceso Chrome aislado, reutilizando `server/web/chrome.ts` y CDP por pipe: perfil temporal, entorno mínimo, sandbox de Chromium activo, proxy sumidero, DNS bloqueado. Sin red, disco del proyecto, cuentas, secretos ni API de Jav.
- El código corre en un iframe `sandbox="allow-scripts"` dentro de ese navegador separado: no same-origin, popups, navegación superior, formularios ni descargas. CSP cerrado, interceptación de todas las peticiones y cierre de targets nuevos. Ningún HTML del documento entra en el DOM del editor.
- Un runtime activo a la vez. Preparación/arranque hasta 20 s; al empezar el código se fija un plazo separado de 8 s, igual que para inputs/capturas. Sesión React máxima de 2 minutos. Timeout, parada, desconexión, cambio de documento/revisión o fallo liberan proceso, pipes, perfil y turno. Un bucle infinito solo bloquea el proceso desechable.
- Source hasta 65536 caracteres; props JSON hasta 16 KiB UTF-8, profundidad 8, sin claves reservadas. Viewport fijo 1–1920 px por lado. PNG hasta 3 MiB. Generadores: salida JSON hasta 2 MiB, 500 nodos y profundidad 32. No elevan los límites generales de batch/WS.

## Resultados y experiencia

React se renderiza de verdad con React/ReactDOM empaquetados del proyecto dentro del runtime. La imagen de su superficie aparece en el frame del canvas. Previsualizar e interactuar no cambia los hijos guardados ni el historial; clics, movimiento, rueda, texto y teclas admitidas se envían al runtime, con capturas efímeras sin ops por evento. Guardar vista reemplaza el resultado en un único batch deshacible. Al salir queda el último resultado guardado; hooks/estado no se persisten. Ejecutar y reemplazar es la alternativa de una sola ejecución que guarda directamente.

Los generadores producen nodos nativos editables, sin ejecutar código en el editor. El resultado reemplaza los hijos del frame en un único batch, con validación normal, IDs nuevos y revisión fijada antes de ejecutar. La interfaz explica el reemplazo antes del botón Ejecutar. Error, cancelación o revisión concurrente conservan el resultado anterior. Reejecutar requiere el gesto explícito; no hay timers que escriban el documento.

El editor permite elegir modo, editar source/props, guardar, ejecutar, interactuar, guardar vista y detener; muestra errores y conserva borradores. La sesión efímera se cancela al cambiar selección/documento y se carga de forma diferida. Ejemplos locales: contador React con estado y generador de barras/patrón. No crea controles sin soporte real.

La superficie se transmite por imágenes, con refresco de hasta 4 Hz: no es DOM incrustado ni una promesa de animación a 60 fps. Admite clic, movimiento, rueda, texto y las teclas enumeradas; no replica toda la accesibilidad/selección de texto/arrastre nativo del DOM del componente. El campo de configuración se bloquea mientras se confirma su escritura. Guardar vista no se descarta al llenarse la cola de entradas; iniciar espera al cierre anterior y revalida documento/selección. Desconectar la petición HTTP también cancela antes de confirmar resultados.

MCP: lectura por get_nodes, configuración por batch; `jav_run_code` ejecuta/genera y guarda un resultado por defecto. Con `keepAlive:true` abre una previsualización React sin escribir; `jav_code_session` admite input/capture/save/stop para mantener paridad con la UI. Sin ejecutar fuentes suministradas fuera del documento ni aceptar métodos CDP arbitrarios.

## Exportación

Los resultados guardados son nodos ordinarios: generadores mantienen editabilidad; React aporta una imagen raster. Las exportaciones no ejecutan código ni incluyen el source en HTML/React/PPTX/PDF/sitio local; se informa que React exporta la última vista guardada y no su comportamiento. Las copias `.jav` sí conservan el source, inerte hasta ejecutar.

## Unidades y aceptación

1. Modelo y operaciones: esquema `code`, límites, guardas/repair/expected, pruebas de batch, persistencia y duplicado. Propiedad opcional, sin nuevo tipo de nodo.
2. Compilador/runtime: módulos en `server/code/`, imports cerrados, Chrome real, React/JSX/hooks e inputs, generador, cancelación y liberación. Pruebas reales de bucle infinito, intento de red/localhost, lectura de archivos y de acceso al padre.
3. RPC/MCP y transporte del editor: revisión/documento fijados, permisos y grupos, resultados atómicos, identidad de sesiones y cleanup. Pruebas integradas con DocStore y runtime.
4. Inspector/superficie diferidos y ejemplos: source/props/borradores, resultados e interacción, sin ops por reproducción. Capturas y E2E aislados, incluyendo error y cancelación.
5. Revisión de seguridad y cierre: typecheck, suite completa, bundle bajo 675840 gzip, regresiones 10.1/10.2, reporte de evidencia y límites. No afirmar certificación Electron/Safari/Firefox sin ejecutarla.
