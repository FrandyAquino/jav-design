# Arc UI · implementación y verificación

> Recibo de la adopción Arc previa. La dirección posterior con nuevo logo, carbón/coral/ámbar, vidrio acotado y herramientas agrupadas está en [chrome-polish](../chrome-polish.md). Los números de este documento acreditan esa ejecución histórica, no reemplazan los recibos de la versión posterior.

Trabajo local del 28 de noviembre de 2026 sobre `t3/arc-ui-ux-performance`, base `556d274f923328a8ee454d729ef83c421bf4d26d`. Sin commit ni publicación. Este registro sustituye la primera propuesta visual rechazada; no cambia los cierres históricos de los sprints.

## Implementación

- Arc Pro configurado y autenticado. Componentes reales Button, Input, SearchField, Switch, Tabs, SegmentedControl, Dialog y Popover; estilos Pro de chat, compositor y ajustes adaptados a los datos/acciones de Jav. Sin respuestas, cuentas, facturación o guardados simulados. Procedencia y restricciones en `src/editor/ui/arc/PROVENANCE.md`.
- Google Sans Flex local, identidad Jav, superficies neutrales y acento azul. Inicio con documentos reales, cabecera agrupada, herramientas verticales, pestañas de panel, ajustes con búsqueda y secciones. Temas y motion comparten fundamentos semánticos; la tipografía del documento no se sustituye por la de la aplicación.
- Diálogos y popovers comparten el ciclo de foco de Arc/Radix, con políticas de cancelación/pendiente de cada feature. Salida interrumpible, restauración de foco, formularios conservados tras error y limpieza al finalizar. Reduced motion responde a la preferencia de Jav y del sistema.
- Chat con selector de modelo buscable, esfuerzo y rol legibles a 320 px. Ledger de entrega independiente del montaje; distingue recibido, rechazado y desconocido. Recuperación de texto/skills/adjuntos sin pisar un borrador nuevo, cola con recibo y protección contra duplicados, seguimiento de respuestas crecientes que respeta la lectura manual. Los recibos tardíos conservan la navegación elegida por la persona.
- Motion: el aviso de guardado tenía una base flexible cero y se comprimía a 15.44 px en viewport500, causando overflow528. Una base de 16rem permite que pase a la siguiente fila (476 px disponibles); root/header vuelven a500 sin ocultar texto ni alterar la línea de tiempo. Evidencia antes/después en `.factory/design-breaker/motion-layout-before.json` y `motion-layout-after.json`.
- Canvas conserva renderer y operaciones. Escape respeta la capa de interacción delantera; las herramientas/minimapa permanecen accesibles durante dibujo. Se descartó una memoización que no produjo una mejora repetible.
- Inicialización de Chrome mediante un documento fijo e inerte evita el cierre de Chrome 158 al construir el iframe opaco. Se mantienen CSP, aislamiento, bloqueo de red, límites y cancelación. Revisión de seguridad independiente sin hallazgos sobre esos tres cambios; no es una auditoría de seguridad de toda la aplicación.
- Especialistas y skills nativos del proyecto, con revisión adversarial y adopción Arc descubribles por la infraestructura existente. No se añadieron roles ficticios al chat ni carriles nuevos a la fábrica.

## Evidencia ejecutada

| Comprobación | Resultado | Evidencia local |
| --- | --- | --- |
| TypeScript | PASA | `.factory/arc-research/final/typecheck.log` |
| Suite completa, incluida arquitectura | 4353/4353; 0 fallos, 0 omitidas | `.factory/arc-research/final/tests.log` |
| Build servido | PASA | `.factory/arc-research/final/build.log` |
| Bundle inicial | 565658 / 675840 bytes gzip; límite intacto | `.factory/arc-research/final-bundle.json` |
| Shell/navegación/ajustes/chat histórico | 34 estados sin errores JS ni assertions fallidas | `.factory/arc-research/acceptance-core/report.json` |
| Diálogos | 16 estados y 13 contratos de interacción pasan | `.factory/arc-research/dialogs/verified/`, `dialogs/contracts-final/` |
| Chat asincrónico | Recuperación, cola, timeout sin replay, seguimiento, galería y API pasan | `.factory/arc-research/chat/verification.json` |
| Electron empaquetado macOS arm64 | PASA arranque/archivos/segunda instancia/exportación/snapshot/cierre/persistencia, 0 huérfanos | `.factory/arc-research/final/desktop-smoke.log` |
| Funciones avanzadas | 28 estados efectivos aprobados tras retests; originales conservados | `.factory/design-breaker/final-advanced-consolidated.json` |
| Contratos de diálogos sobre build final | 13/13; 0 errores JS | `.factory/design-breaker/final-dialog-contracts/report.json` |
| Codex real | Un turno de solo lectura completo, sin herramientas ni cambios al documento | `.factory/arc-research/chat/live-codex.json` |

Los helpers de modelo ahora comprueban apertura, opciones y navegación reales: cinco estados finales (modelo, esfuerzo, teclado, proveedores API y brief de deck) pasan en `.factory/arc-research/chat/model-acceptance-final/report.json`. `check-arc-chat` se repitió sobre el `dist` integrado y pasó; log `chat/verification-final.log`. La [verificación avanzada](advanced-verification.md) vincula cada estado al run que lo aprobó; el ensayo nativo está descrito más abajo. Los fallos iniciales por selectores ambiguos, preparación de pestañas y overflow real de Motion permanecen en los logs originales.

Una revisión independiente de 22 capturas y fuente no encontró nuevos defectos P1/P2; verificó visualmente separación de controles, prioridades del inspector, descubribilidad del rail y color del minimapa. No ejecutó interacciones ni acredita toda la aplicación.

## Rendimiento: qué se midió

El usuario identifica lentitud en canvas, chat y documentos/paneles. Se reprodujeron fallos de interacción, pero no una pausa extrema sostenida. La diferencia de Vite dev frente a build es un resultado de entorno, no una mejora atribuible al refactor.

En seis ejecuciones seriales AB/BA/AB, con seis hilos de 400 items y 60 eventos por caso, la mediana de CPU bajó 7.85% en streaming visible, 8.91% con seis agentes alternados, 14.55% al escribir y 6.76% en streaming más edición. En segundo plano subió 14.95% (20.03 ms en el caso completo), con rangos solapados y sin layout/mutaciones del historial en ambas versiones. Se conserva ese resultado adverso; tres muestras no acreditan ni descartan una regresión uniforme.

Vectores, hashes y runtime: `.factory/arc-research/chat/paired-summary.json` y `paired-*.json`. Detalles y límites en [chat-interactions.md](chat-interactions.md) y [canvas-performance.md](canvas-performance.md). No son mediciones de INP, latencia del proveedor ni prueba universal de fluidez.

## Límites de aceptación

La [matriz](acceptance-matrix.md) conserva las acciones sin evidencia. Las pruebas aisladas no equivalen a proveedores API reales, lector de pantalla humano, todas las combinaciones del inspector, ni aceptación Windows/Linux. La inspección de Pen observó sus superficies en vivo; no midió curvas o FPS y no ejecutó acciones destructivas sobre documentos del usuario. No se recibió otra referencia independiente identificada como Agent Desktop.

El servicio de inspección nativa interactiva se intentó nuevamente: `Native apps: Error: Sky Computer Use native pipe startup failed`; el host de navegador de ese servicio tampoco estaba disponible. No se cuenta esa llamada como aceptación de Electron. El preview T3 sigue disponible por su herramienta propia.

La build nativa fue firmada ad hoc y quedó en `release/mac-arm64/Jav Design.app`; no fue publicada ni notarizada. `smoke-desktop-packaged.ts` usó documentos, perfil, fuentes, privados y puertos aislados. La primera ventana tardó 3496 ms en esta ejecución única, sin valor de percentil. El ensayo validó PNG320×200, HTML, exportación por MCP empaquetado, snapshot sin scripts, descarga, segunda instancia y persistencia tras reinicio. No ejecutó un proveedor real dentro de Electron; el turno Codex acreditado ocurrió en Chrome aislado. Arrastre físico de ventana, fullscreen y VoiceOver siguen sin inspección nativa interactiva.

## Cierre de esta ejecución local

Después del ajuste final de Motion se repitieron typecheck, las 4353 pruebas (todas pasan, sin omitidas), el control de bundle (565658/675840 gzip), el empaquetado y el smoke nativo (pasa, 0 procesos huérfanos). La build de Motion es la fuente del `dist` usado por los últimos gates y por el paquete; logs y manifiesto final se conservan en `.factory/arc-research/final/`. `git diff --check` pasa.

Dev continúa abierto en http://localhost:5173 con backend aislado en4574; se comprobó conexión del editor. El servidor manual de QA5040 se cerró; los harnesses liberaron5010/5020/5063. Se eliminó la copia temporal de la credencial; `.env.local` sigue ignorado y con permisos0600. No se hicieron commits, despliegues ni cambios en documentos del usuario para las pruebas.
