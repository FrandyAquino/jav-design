# Sprint 9.3 · revisión integrada Astra

2026-11-11, `sprint9/estados-interactivos`, HEAD `3940549` y trabajo local sin commit.
Revisión del integrador GPT-6 Astra medium, solo Codex. Alcance: spec 042 y archivos de 9.3
enumerados en el resultado del implementador; 9.1/9.2 son la base local preservada.

## Hallazgo reproducido y corregido

**P2 · El foco inicial no activaba su variante.** Al abrir Jugar, `states-one` tenía foco DOM y
contorno, pero pintaba la base gris en vez de Focus violeta. El efecto enfocaba el hotspot antes
de instalar listeners. Se reprodujo en Preview sin eventos sintéticos y se añadió una aserción
al escenario `states-editor-player`; falló exactamente por esta condición, sin excepciones JS.

La sincronización se hace ahora junto al enfoque en `PrototypePlayer`: refleja explícitamente
el componente enfocado en el mapa efímero. Cubre tanto inicio como reinicio/navegación, incluso
si `.focus()` no emite un evento por conservar el mismo host. No escribe en el documento.
La actualización devuelve el mismo mapa si el estado ya está sincronizado.

Rojo: `acceptance/initial-focus-red.json`, `initial-red.log` y `initial-red/report.json`.
Recheck DOM independiente: `initial-focus-green.json`, foco real y pintura `rgb(124,58,237)`.
La regresión final exige foco inicial y el foco restaurado al reiniciar, además de las pruebas previas.

## Cobertura

- `variantSet.states` estricto, ejes parciales, combinación exacta y prioridad/fallback; copia,
  import/repair, renombrar/quitar ejes/valores, librerías y preservación de reusable en conjuntos.
- `expectedVariantSet` comprobado en applyOps bajo batch, permisos diseño/read-only/zonas/grupo,
  rollback, un undo/redo y round-trip. Paridad MCP por batch/get_nodes, sin herramientas duplicadas.
- Expansión efímera por ruta, matching de overrides/slots/props, dimensiones propias/heredadas,
  independencia anidada, alias de enlaces de contenido de slots y fuente sin mutación.
- Listeners/cleanup, hover entre hijos, pressed/up exterior/cancel/blur, teclado mantenido,
  supresión del clic de compatibilidad, overlay único y foco estable al sustituir renderer.
- Regresiones 9.1/9.2, arquitectura, exportación base y aviso explícito de que el HTML no incorpora
  los estados nuevos. Sin dependencias ni nuevo motor de animación.

## Actionable Findings y límites

El hallazgo de foco está corregido; no quedan hallazgos bloqueantes confirmados. Pruebas de
pointercancel/lostcapture/touch/blur/clic de compatibilidad del runner son simuladas y se distinguen
de puntero/teclado CDP y de Preview. No certifican hardware táctil ni accesibilidad nativa.

Un error inicial de QA (`Cannot set properties of undefined (setting 'updatedAt')`) vino de copiar
directamente a disco un fixture sin meta preparado para importación. Se importó por la API normal,
que completó fechas explícitamente. No se cambió el producto para acomodar ese montaje inválido.

## Veredicto

Revisión de fuente y corrección completas. El cierre local se acredita por los checks y escenarios
del corte final registrados en [aceptación](sprint9-states-acceptance.md). Sin commits ni publicación.
La revisión se realizó directamente en Astra conforme a la política de no duplicarlo; no hubo otro
proveedor ni se atribuye independencia entre modelos.
