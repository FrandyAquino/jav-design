# Calidad y rendimiento: cierre del bloque interno

## Entregado

- CI interactiva separada: Chrome fijo, fixture sintético de 20 frames/600 instancias, selecciones de 5/10/20, recuadro, arrastre y envío real hasta un proveedor falso con captura incluida. Rechaza evidencia incompleta y aplica presupuestos de tiempo versionados; ninguna ejecución automática usa documentos ni proveedores pagados de la persona.
- Diagnósticos del envío por UUID: preparación, captura, subida, ACK y recepción del primer contenido en el renderer; preparación, cola, init y primer contenido del servidor. Hasta 50 envíos locales, sin cuerpos/credenciales y sin comparar relojes entre procesos. Consulta: `window.javSendDiagnostics.snapshot()`.
- Siete skills conservadas, corpus versión 2: aplicación, límites de alcance y ejemplos comprobados. Dos contratos de edición reutilizados por pruebas y evaluación real. Los prompts orientan al agente; no se presentan como una garantía de obediencia.
- Benchmark real ampliado con `--set skills`, `--skills on|off`, `--compare-skills`, aceptación explícita y cobertura del documento completo en casos aislados. El preflight consulta `capabilities`, no aliases antiguos de `providers`.
- Notas vivas de TASKS que decían «sin commit» actualizadas a la integración real en main.

## Evidencia local

Implementación en `7eba03c`. TypeScript y 4812 pruebas aprobadas en la validación final, sin omisiones; incluye las dos regresiones de cierre. Lint sin errores (159 advertencias). Primera suite completa detectó que la reescritura de la guía de decks había cambiado recomendaciones visuales existentes; se restauraron ≤40 palabras, título 40–56, cuerpo ≥24 y márgenes 80–120 antes del pase completo. No se relajó la prueba. Son referencias visuales, no los valores exactos de todas las plantillas generadas. Las seis ejecuciones contextuales y las comparaciones de copy/revisión no usaron la skill de decks.

Dos corridas de Chrome completaron las siete fases interactivas; la segunda aplicó límites obligatorios. Son mediciones de macOS arm64/Chrome 158, no una línea base de Ubuntu ni una promesa de FPS universales. Datos sin contenido privado: [interactive-local-1.json](evidence/2026-12-02/interactive-local-1.json) y [interactive-local-budget.json](evidence/2026-12-02/interactive-local-budget.json).

Electron macOS arm64 empaquetado: 13/13 controles de `qa-canvas-drag.ts --motion`, 97 muestras de movimiento/medición y error máximo del contorno de 0 px. La persona dejó quieto el ratón para evitar interferencia física. Se conservaron el arrastre sobre hijos, cambios ajenos, undo y cancelación con Escape. [Recibo nativo](evidence/2026-12-02/native-drag.json). Los ensayos iniciales con puntero ajeno y control de ventana fallaron; no se cuentan como pases, no se cambiaron las guardas del canvas y se eliminó el harness físico experimental que no resolvió el aislamiento.

## Evaluación con modelos reales

Claude Sonnet 5.5 como diseñador y Codex como Crítico de otra familia, una ronda, concurrencia 1 por ejecución, perfiles/documentos nuevos por repetición. Las pruebas reales se ejecutaron explícitamente fuera de CI. El primer intento se rechazó en preflight sin iniciar modelo porque el harness confundía aliases con IDs canónicos; la corrección precede todas las muestras aceptadas.

| Caso | Sin skill | Con skill | Resultado |
|---|---:|---:|---|
| Copy acotado | 3/3 | 3/3 | Edición pedida completa, sin cambios ajenos |
| Revisión acotada | 3/3 | 3/3 | Edición pedida completa, sin cambios ajenos |
| Tabla densa y cartel con marca | — | 6/6 sin skill específica | Alcance conservado con política contextual |

Las 18 muestras terminaron con captura, configuración válida y cero incumplimientos de contrato. Coste informado total: 0,73 USD de Claude; Codex no informa USD y no está incluido. Las notas del Crítico no acreditan superioridad: en estos briefs explícitos, activar la skill no demostró una mejora estética concluyente. La skill de revisión sí produjo dos capturas por muestra frente a una en el control. No se generaliza a briefs ambiguos, al resto de skills ni a otros modelos.

Los hashes, configuración, ausencias, notas subjetivas y métricas objetivas se conservan por separado en [evidence/2026-12-02](evidence/2026-12-02/). Los hilos íntegros y PNG de los fixtures quedan privados bajo `.factory/quality-2026-12-02/`; no se publican prompts ni credenciales en diagnósticos.

## Revisión y publicación

`ce-code-review` completó ocho lentes y una revisión adversarial independiente de Claude Opus 5.5. Su hallazgo confirmado —comparaciones de skills que no comprobaban hashes del harness— se corrigió y probó rojo/verde. El controlador reprodujo además un tipo de evento JSON malformado que hacía lanzar `String(ev.type)` y lo corrigió con comparaciones estrictas. Se añadió causa de error acotada/saneada a los fallos de procesos de CI. [Recibo y resoluciones](evidence/2026-12-02/code-review.json).

El workflow remoto y sus artefactos se consultan en [Interactive performance](https://github.com/FrandyAquino/jav-design/actions/workflows/performance.yml); usar la ejecución asociada al commit publicado. La evidencia local no sustituye ese recibo. Las limitaciones de Safari/Firefox, PowerPoint y segunda pantalla registradas en TASKS siguen separadas de este bloque de rendimiento y agentes.
