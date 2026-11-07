# Sprint 7: estado de entrega local

Corte del integrador: 7 de noviembre de 2026.

Base `1dd0174da57ad3583c343aabf3a9c10eaeb1e2a3`; implementación confirmada en `708877c`.
**Cerrado localmente con autorización expresa del usuario el 7 de noviembre de 2026.** El usuario autorizó
los commits y la integración local a `master`. Inicialmente quedaron pendientes las pruebas reales de API
y las nativas Windows/Linux/Intel; posteriormente pidió cerrar esos cuatro ítems por dispensa. Ya no son pendientes
del sprint y no se presentan como ejecutados ni aprobados. Sin remoto, publicación ni despliegue.
El plan previo de Sprint16 y `documents/.attachments/` se conservaron.

## Requisitos

| Requisito | Estado | Evidencia |
| --- | --- | --- |
| Historial persistente y versiones | Implementado y verificado localmente | Reinicios, redo, corrupción, límites, carreras, restauración con respaldo/revisión; también persiste al cerrar el IDE. `sprint7-history.md`, `sprint7-data-fixes.md`, `sprint7-ide-history.md`, `sprint7-ide-redo-fix.md`. |
| Snapshots | Implementado y verificado localmente | Revisión fija, recursos embebidos, HTTP/CSP, descarga y revocación; enlaces locales. `sprint7-share.md`, `sprint7-ui-qa.md`. |
| Proveedores API | Implementado; validación real dispensada, no ejecutada | Gemini, OpenRouter, OpenAI Responses, compatibles OpenAI/Anthropic; claves privadas/opcionales, streaming, herramientas, cancelación y uso. Fixtures no sustituyen llamadas reales. `sprint7-providers.md`. |
| CLI headless | Implementado y verificado | Bundle autónomo, nueve casos con archivos temporales, imágenes y encargo real Claude. `/tmp/jav-s7-cli-delivery/smoke-cli.json`, `sprint7-cli.md`. |
| Extensión IDE | Implementada y verificada en Mac | Cursor 3.28.7, Insiders 1.141, estable 1.145.2; dev y VSIX. Matriz repetida 30/30 más última 6/6, imágenes, dos documentos/vistas, save/reopen, versiones/redo y limpieza. `sprint7-ui-qa.md`, `sprint7-ide-capture-fix.md`, `sprint7-ide-redo-fix.md`. |
| Escritorio multiplataforma | Implementado; ARM verificado, resto dispensado | ARM empaquetado con firma ad hoc, startup/persistencia/exportación/Claude real. Pruebas nativas Windows/Linux/Intel dispensadas y no ejecutadas. `sprint7-desktop.md`, `sprint7-native-final.md`. |
| MCP | Implementado y verificado | `jav_redo`, `jav_import_document`, schemas y guardas de permisos/solo lectura/grupos; pruebas reales stdio→HTTP→disco. `sprint7-mcp.md`. |
| Virtualización | Implementada y medida | Capas por ventana y raíces del canvas; scroll/selección/medidas, exportación de 50.000 nodos en cuatro formatos. `sprint7-performance.md`, `sprint7-large-export.md`. |

## Gates finales

- `npm run typecheck && npm test`: **3713 pruebas, todas pasan; 0 omitidas**, `/tmp/jav-s7-delivery-tests.log`.
- Bundle: **658,2 KiB gzip inicial**, por debajo del máximo de 660; límites originales intactos (`/tmp/jav-s7-bundle.json`).
- Smoke MCP y export React compilado: pasan (`/tmp/jav-s7-smoke-mcp.log`, `/tmp/jav-s7-react-export.log`).
- QA UI: 24 estados S7 y 54 regresiones S6; el defecto de foco API se corrigió y repitió; tras carga diferida,
  siete estados afectados pasan (`.factory/shots/s7-lazy-final/report.json`).
- Capturas ocultas: 23/23, mismas imágenes que visibles; virtualización 50/50 con scroll invalidado; export grande
  40/40 y regresión alfa 10/10. Artefactos en `.factory/bench/`.
- Hosts del bundle final: 6/6, `/tmp/jav-s7-final-hosts.log`; previas 30/30 con redo en todas.
- Native smoke ARM: aprobado en `/tmp/jav-s7-native-final-smoke.log` y `-agent.log`. Usa `--use-mock-keychain`
  solo en el harness; no prueba la autorización del llavero personal. La app no cambia sus fusibles.
- CLI autónomo reconstruido y probado con `--bundle --real claude`: 9/9; entrada intacta y cero procesos huérfanos.

## Rendimiento: repetición del build de entrega

Mismo script, fixtures y 20 eventos de pan por caso; dos intentos por build/tamaño, en la misma Mac y sesión.
La máquina tenía carga ajena al benchmark que no se detuvo. Artefactos: `.factory/bench/delivery-baseline.json`
y `delivery-after.json`. El build actual terminó ambas muestras de cada tamaño sin errores. La referencia de 10k
terminó una y agotó el timeout CDP en la otra; sus cifras de 10k son **una observación**, no una mediana robusta.

| Métrica | Base 1k (2 muestras) | Entrega 1k (2) | Base 10k (1 válida, 1 timeout) | Entrega 10k (2) |
| --- | --- | --- | --- | --- |
| Carga, ms | 823 [726–920] | 443 [437–448] | 4374 | 618 [611–626] |
| Pan a ≥100%, trabajo CPU, ms | 382 [347–417] | 50 [49–52] | 78649 | 85 [82–87] |
| PNG de página, ms | 1612 [1192–2031] | 955 [927–982] | 17564 | 10016 [9717–10314] |
| Elementos DOM iniciales | 17510 | 2352 | 168433 | 14347 |

Regresiones y dispersión conservadas: la serie anterior registró PNG de 1k de 719 a 792 ms (+10%, rangos sin solapar),
y una repetición posterior del build final dio 1669,5 ms contra esa base antigua de 719 ms. La referencia repetida en
la misma sesión también se volvió más lenta (1611,5 ms), por lo que no se atribuye la diferencia entre sesiones
solo al código. La serie emparejada final no reproduce esa regresión, pero tampoco prueba una mejora universal.
Las series anteriores y sus hashes siguen en `sprint7-large-export.md` y `.factory/bench/`.

## Límites que permanecen explícitos

- No hay claves para validar los nuevos proveedores API. La solicitud privada fue cancelada. Claude Code real
  prueba el camino CLI, no Gemini/OpenRouter ni los adaptadores API.
- Solo hay Mac ARM disponible. Compilar para otro destino o ejecutar Rosetta no cuenta como prueba nativa.
- Snapshots normales requieren que Jav esté encendido y solo son accesibles en este equipo. En IDE duran mientras
  el documento está abierto; descargar el HTML conserva la copia. Revocar no borra copias descargadas.
- El guardado diferido puede perder los últimos 250 ms ante SIGKILL. El apagado normal sí drena el historial.
  Un escritor externo que renombra en el último intervalo de publicación no tiene exclusión mutua portable.
- Una segunda ventana IDE que no obtiene la propiedad del diario avisa que su historial es temporal; documentos
  sin URI estable también tienen historial de sesión. El almacenamiento duradero conserva límites por documento.
- Capturas grandes: límite de 4000 px por lado; tramos preservan contenido con pequeñas diferencias de rasterización
  medidas. Escenas que no pueden dividirse por dependencias de pintura pueden requerir capturar un área menor.
- Cursor rechaza el comando de quit del harness en hot exit/guardar; SIGTERM termina con 0 y sin huérfanos.
  No se presenta como quit voluntario. Teclado probado por CDP al iframe, sin permiso de Accesibilidad del sistema.
- Artefacto ARM ad hoc: el arranque normal puede mostrar el aviso del llavero. No hay Developer ID ni notarización.

Las revisiones originales se conservan como recibos históricos. Sus hallazgos y correcciones se concilian en
`sprint7-integration.md`; las cifras no certifican proveedores/plataformas que no se probaron. El cierre local
es el alcance aceptado por el usuario; las cuatro validaciones externas están cerradas por dispensa en `TASKS.md`,
sin ampliar la evidencia técnica ni la cobertura de pruebas.
