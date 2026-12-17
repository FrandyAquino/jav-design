# Fiabilidad, pruebas y fallos

## Defectos reproducidos

### P0 · Guardado al cerrar

En [flush.jsonl](evidence/flush.jsonl), ambos archivos temporales del control conservaron la edición. Al sustituir solo publishDoc de A por un rechazo inducido, la lista de publicaciones fue [0] y, tras 350 ms, ninguno contenía el nodo nuevo. El script restaura la función y vacía antes de limpiar su directorio. No se destruyó un proyecto ni se indujo una caída en el servidor del usuario. El salto de ese rechazo a salida 1 se validó en main.ts:507–512, no mediante terminación de una sesión real. Un conflicto externo reiterado es una forma plausible de rechazo. [STATE-001](issues/STATE-001.md).

### P0 · Reinicio de equipos

[teams.jsonl](evidence/teams.jsonl), fila 3. La petición de coordinación es válida. La respuesta interna con un espacio pasa min(1), se guarda dentro de messages, el equipo alcanza completed y TeamStorage.load rechaza messages[1].text. La carga normal recorta antes de validar. El arranque de main.ts:196–197 espera init y no aísla el fallo por archivo. El impacto en arranque se deduce de ese camino y la excepción real del lector. Frecuencia desconocida. No se afirma que haya ocurrido al usuario. [RELIABILITY-001](issues/RELIABILITY-001.md).

### P1 · Cancelación no confirmada

[cancel.jsonl](evidence/cancel.jsonl). AgentRunner lanzó un ejecutable local de prueba controlado y sin red en macOS. El cooperativo terminó a 2,3 ms del stop. El segundo ignoró SIGTERM y seguía busy a 5100 ms. Se cerró por su propio límite de 7200 ms y registró settled a 7196,6 ms. Ninguno quedó vivo al final. La ruta POSIX de process.ts:210–231 manda la señal al grupo, Windows usa taskkill. No se observó proceso zombi real. Un CLI ordinario que no cierra puede mantener el turno indefinidamente. La API posee AbortSignal y tiempo máximo, distinto del límite del equipo. [AGENT-001](issues/AGENT-001.md).

## Defensas y riesgos pendientes

- El manejador JSONL de runner.ts:905–916 ignora líneas no parseables. La ruta de presencia en main.ts:426 y el montaje de TeamPresenceOverlay.tsx:61–64 también tienen errores sin señal visible. Un contador acotado por causa, sin copiar salida sensible, permitiría distinguir ausencia de herramienta de fallo del observador. Cubrir en AI-003 y SCAN-002.
- Una lectura de pantalla puede recaer en la última ventana conectada. Probar dos ventanas con páginas diferentes y una en segundo plano antes de atribuir una captura perdida al modelo. Revisar timeout, cancelación y pertenencia de reqId. No se demostró captura de documento incorrecto.
- Hub corta un cliente con cola excesiva. El reintento de 1200 ms no lleva dispersión en net.ts:1585. Riesgo de ráfaga tras fallo compartido sin reproducción de tormenta. No se justifica infraestructura distribuida para este servidor local.
- Las pruebas de teamRuntime incluyen respuestas tardías, conflictos, recuperación de intención, parada y limpieza de listeners. El fixture usa mensajes de herramienta declarados por el simulador. No sustituye prueba de proveedor con comprobación de píxeles. La traza de aprobación sintética confirma el recorrido del planificador, no calidad.
- El ensayo de tres minutos y la limpieza visible en observeCanvas, figClient y docSerializer no prueban ausencia de fugas. Para comprobarlas repetir una hora con historial estabilizado, recorridos equivalentes, perfiles de heap tras GC, retención por dominador, listeners, procesos hijos y memoria nativa antes y después. No se confirmó crecimiento ilimitado, reintento infinito ni código muerto de impacto. No se propone limpieza masiva.

## Evidencia de verificación

[Resumen de ejecuciones](evidence/checks.txt). Compilación web y typecheck correctos en copia limpia. El primer npm test obtuvo 5877 aprobadas, una fallida y 41 omitidas. tests/server/web/headedChrome.test.ts:185–195 supone que cwd queda fuera de la carpeta temporal. Con TMPDIR=/private/tmp la copia estaba dentro de ese árbol. Una segunda ejecución usando TMPDIR hermano de la copia pasó 5878 de 5919, 41 omitidas por CHROME_PATH. Se ejecutaron los ocho archivos afectados con el binario explícito, 97 de 97, incluidas pruebas previamente omitidas. Son conjuntos solapados. No se deben sumar. No se cambió la prueba ni la aplicación.

[Electron](evidence/electron.json) real sin empaquetar, 44.10.0 con Node 24.22.1 y perfil desechable, una ejecución. 2322,6 ms desde inicialización del runner hasta comprobar contenido y preferencias. El smoke conservó sandbox, contextIsolation, bloqueo del script de prueba, salida del servidor y guardado de una mutación pendiente al cerrar. No cubre el caso de error en dos documentos, una app firmada o interacción sostenida en escritorio.

El laboratorio web incluyó además 44 comprobaciones de navegación, 11 de arrastre y 12 de ciclo de gestos. El menú contextual pasó su recorrido por ratón y teclado. El ensayo directo de cinco hilos observó sus estados idle tras aparecer los objetos y no registró excepciones del renderer.

Cuatro candidatos estáticos se revisaron con tres investigadores y tres validadores OpenAI independientes mediante Jav Audit. Los cuatro se confirmaron en el alcance evaluado. El inventario automático parcial de 2723 archivos incluyó artefactos previos. El analizador AST de Python solo cubrió 19 archivos y produjo dos indicios en útiles históricos de capturas, sin tratarlos como defectos del producto. No hubo hooks de Claude, verificación de seguridad integral, consulta de issues externos ni publicación. Las demás observaciones se basan en inspección y reproducción del auditor principal. El inventario Git de esta carpeta separa las rutas activas de esos artefactos.
