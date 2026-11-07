# Sprint 7: revisión final del integrador

Revisión de Astra sobre el árbol local `sprint7-plataforma`, luego confirmado en `708877c`. Se integra la revisión independiente
`sprint7-review.md`, su relectura `sprint7-review-recheck.md`, las correcciones posteriores y evidencia observada.
No es un recibo CE multipersona ni una certificación de plataformas/proveedores no disponibles.

## Hallazgos y resolución

- Escrituras externas: la identidad guardada corresponde al temporal de bytes conocidos; preparación/publicación
  conservan cambios externos observados y el índice distingue pendiente/cerrado. Regresiones cubren antes y después
  de rename, reapertura y recuperación. El intervalo final entre renames externos sigue documentado como límite.
- Snapshot/recarga IDE: documento y revisión se leen juntos con `getVersioned`; recarga exige revisión y `commitIf`.
  Guardar no limpia cambios posteriores. Snapshots compartidos usan el mismo contrato de lectura coherente.
- Redo al cerrar: revisión al limpiar dirty, y errores IPC asíncronos manejados antes de flush. Pruebas reales de
  servidor y 30/30 ciclos de host conservaron redo; la última matriz del bundle final pasó 6/6.
- Gemini incompleto no ejecuta herramientas. Conversaciones excesivas o ilegibles fallan explícitamente;
  errores de persistencia no se ocultan. Cancelar conserva la advertencia de guardado.
- Stdin termina por timeout y primera SIGINT/SIGTERM con resultado JSON y limpieza.
- Virtualización conserva scroll aun invalidando geometría; mantiene montadas las raíces que necesitan DOM para
  medidas/imanes. Materialización se libera al cancelar; capturas ocultas no dependen de frames de animación.
- Exportación grande por tramos: pruebas de contenido y cuatro formatos en 50k; comparaciones de escena rica,
  igualdad del camino de una pasada y tolerancias explícitas para tramos. El fondo alfa se pinta una sola vez.
- Foco API, formularios y carga diferida comprobados en UI. El límite de bundle se mantiene sin ampliarlo.
- Artefacto ARM: el fallo de navegación se aisló al llavero. La prueba usa mock-keychain, no cambia la app y no
  certifica la autorización al llavero personal. Native smoke, exportaciones, persistencia y Claude real pasan.

No queda un defecto concreto confirmado sin corrección en los casos revisados y comprobados. Eso no elimina
las limitaciones explícitas de tamaño, guardado diferido, escritores externos, host Cursor o cobertura de plataformas.

## Cobertura y veredicto

Suite integrada final: 3713/3713, sin omitidas; typecheck limpio. Smoke MCP, export React compilado, bundle,
CLI autónomo con Claude real, artefacto ARM y tres hosts IDE aportan evidencia de integración. Los informes por
área detallan qué se ejecutó por WS, CDP, proceso real, fixture o con llavero simulado.

**Implementación local verificada; cierre local autorizado por el usuario el 7 de noviembre de 2026.** No se ejecutaron
las validaciones reales de los nuevos proveedores API y de Windows/Linux/macOS Intel. El usuario las dejó como pendientes
documentados y autorizó los commits y la integración local. Posteriormente pidió cerrar los cuatro ítems por
dispensa; ya no quedan pendientes del sprint, pero no se afirma que esas pruebas externas hayan pasado.
