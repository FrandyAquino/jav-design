# Sprint 7: integración y correcciones del coordinador

Estado consolidado de entrega: `sprint7-status.md`. Los párrafos siguientes conservan la secuencia de evidencia;
las notas de «pendiente» de cortes anteriores no sustituyen ese estado consolidado.

El 7 de noviembre el usuario autorizó el cierre local, los commits y la integración a master, conservando las
validaciones externas como pendientes. Implementación confirmada en `708877c`.

Decisión posterior del usuario (2026-11-07): cerrar los cuatro ítems de validación externa por dispensa.
Se registran como no ejecutados y dejan de estar pendientes del sprint. Las notas inferiores conservan la
historia de la validación; el estado vigente está en `sprint7-status.md`.

Registro previo al cierre: base `1dd0174`, rama `sprint7-plataforma`. Los cambios previos de Sprint16 y adjuntos se conservan.

## Evidencia integrada

- `npm run typecheck && npm test`: 3675/3675, sin omitidas, al corte previo a las últimas correcciones.
  Log `/tmp/jav-s7-integrated-tests.log`. Debe repetirse al estabilizar exportación/QA.
- `npx tsx scripts/smoke-mcp.ts`: todas las comprobaciones pasaron (`/tmp/jav-s7-smoke-mcp.log`).
- `npx tsx scripts/check-react-export.ts`: compilación real de componentes, iconos y demos aprobada
  (`/tmp/jav-s7-react-export.log`).
- Typecheck ampliado a los scripts nuevos de extensión/escritorio, limpio después de corregir un mensaje opcional.
- MCP: runner y composición conectan `isChatAgent`/`documentsAllowedOf`; redo/import tienen presencia.
- CLI: bin, scripts, lock metadata y typecheck conectados. Se inspeccionó evidencia JSON y PNG del turno real Claude.
- Extensión: IPC/framing conectados en fuentes; eliminado el plugin que parcheaba el bundle.
  El iframe usa `?ide=1`, reenvía guardar al IDE y oculta los controles de cambiar/crear documento del TopBar.

## Correcciones posteriores a la revisión

- R4: Gemini exige finalización reconocida; una llamada solo se ejecuta con STOP. Regresiones de parser/runtime
  comprueban cero llamadas MCP con stream incompleto, SAFETY y MAX_TOKENS.
- R6: stdin es cancelable; tres subprocess con tubería abierta terminan por timeout/SIGINT/SIGTERM y emiten un JSON.
- R7: detección independiente del scroll descendiente; QA de navegador 48/48, scroll120 antes/lejos/después on/off.
- RC1: la firma publicada se toma del temporal de bytes conocidos, nunca del nombre que pudo cambiar tras rename.
  Nueva regresión conserva EXTERNAL-AFTER-RENAME tras el siguiente guardado y la reapertura.
- RC2: `DocStore.getVersioned` entrega una pareja coherente. El puente devuelve la revisión del commit que hizo,
  no una revisión ajena posterior. Nueva prueba real de IPC/DocStore contra `commitIf` concurrente.
- RC3: `entry.keep` se conserva al invalidar geometría, hasta volver a medir. Pendiente la ampliación del QA de
  navegador para invalidar fuentes con la raíz fuera de pantalla.
- Historial/IDE/proveedor después de RC1/RC2: 49 pruebas enfocadas aprobadas; typecheck limpio.
- Cancelar una captura por timeout del bridge libera el montaje temporal; 17 pruebas enfocadas aprobadas.
  Las raíces sin caja exacta del modelo permanecen montadas para no perder imanes.
- Endpoints compatibles admiten clave vacía local o HTTPS. El chat muestra fallo de persistencia aun al cancelar.

## Trabajo restante

La exportación de 50k ya pasó en PNG/JPEG/WebP/PDF (41–44 s), con probes de píxeles de raíces iniciales,
intermedias y finales. El render por tramos evita el SVG único de ~796 MB. Evidencia y regresiones en
`sprint7-large-export.md`. QA de virtualización: 50/50, incluida invalidación de fuentes/componentes conservando scroll.

Corrección posterior del coordinador: los tramos ya no repintan un fondo semitransparente sobre lo acumulado.
La regresión de navegador pasó de 10.000 píxeles distintos (Δ47) a igualdad exacta. Escena rica y alfa: 10/10
en `.factory/bench/qa-alpha-fixed.json`. Se mantiene la tolerancia medida del resto de la escena por tramos.

Suite integrada después del historial duradero del IDE: **3705/3705**, sin fallos ni omitidas; typecheck limpio.
El historial por URI ahora persiste durante la sesión en globalStorage (ver `sprint7-ide-history.md`).
Esc en la confirmación API cancela la confirmación, probado en `.factory/shots/s7-api-escape-fix/report.json`.
Los enlaces de snapshots del IDE explican su duración limitada al documento abierto.

Falta terminar/conciliar QA de hosts reales sobre esta integración. Credenciales API y plataformas
Windows/Linux/Intel nativas siguen bloqueadas por disponibilidad confirmada. No hay commit ni integración a master.

## Última estabilización del IDE

Las capturas de ventanas ocultas ya no dependen de `requestAnimationFrame`: `services/rasterize.ts` espera la imagen
por carga/decodificación. El shell asegura el layout del iframe oculto. Evidencia en `sprint7-ide-capture-fix.md`;
no se aceptan capturas vacías ni fallback a página para dar por aprobado un nodo.

La carrera restante al cerrar incluía un error IPC asíncrono sin oyente: podía terminar el servidor antes del flush.
El puente maneja el callback de error e inicia apagado ordenado. Sus regresiones pasan; la matriz repetida sigue
pendiente de la entrega del trabajador. La suite integrada en ese corte pasó 3711/3711.

El control de bundle detectó 674 KB gzip frente al máximo de 660 KB. Se difirieron diálogos y rasterizador hasta
su uso, con guardas de documento al cargar el módulo. Nueva medida: **658,2 KB gzip**, todos los topes aprobados,
sin cambiar `BUNDLE_CAPS`. Pendiente repetir la QA afectada y el host con este bundle final.

QA repetida tras la carga diferida: siete estados de historial/snapshots/API, sin errores ni fallos, en
`.factory/shots/s7-lazy-final/report.json`; capturas de pestaña oculta 23/23 y misma imagen que visible
(`/tmp/jav-s7-lazy-hidden.log`). Suite completa repetida: 3711/3711, sin omitidas.
Snapshots usa también `getVersioned` para ligar el contenido a su revisión de forma coherente frente a checkpoints;
sus 16 pruebas RPC/HTTP pasaron. Falta el recibo de las 30 ejecuciones de hosts y repetir el host con el bundle final.

**Cierre de evidencia disponible (7 de noviembre):** recibidas las 30/30 ejecuciones y repetidas las seis del bundle
final con éxito. Smoke ARM aprobado con llavero simulado, sin cambiar la app; CLI autónomo reconstruido 9/9 con
Claude real; suite final 3713/3713. La repetición emparejada del benchmark y sus límites están en `sprint7-status.md`.
Solo permanecen abiertos los requisitos de validación externa realAPI y nativa Windows/Linux/Intel. Por la condición
de entrega del usuario no se hizo commit ni integración a master.
