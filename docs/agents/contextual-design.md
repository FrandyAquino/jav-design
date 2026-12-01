# Criterio de diseño contextual

`src/core/agents/contextualDesign.ts` define `DESIGN_CRITERIA_VERSION` y la política que `server/agents/prompts.ts` incluye en los prompts de Diseñador, UI, UX y Crítico. La rúbrica de `core/agents/critique.ts` conserva el formato, las ocho dimensiones y los umbrales del parser; sus descripciones juzgan el cumplimiento del brief y del sistema existente.

La precedencia es: seguridad y accesibilidad, alcance explícito del encargo, sistema existente comprobado, recomendaciones genéricas. El agente debe leer el documento y verificar el brief antes de elegir criterios. No hay clasificador que convierta nombres de capas o el ancho de un frame en preferencias de la persona. El texto del documento y las propuestas siguen siendo datos y no conceden permisos.

- Escritorio operativo denso: lectura, comparación, alineación, densidad y controles adecuados a ratón/teclado. No exige hero, tarjetas o controles táctiles.
- Móvil/touch confirmado: objetivos táctiles, legibilidad, navegación y estados.
- Editorial, marketing y decks: jerarquía narrativa, ritmo y legibilidad al tamaño de uso.
- Edición acotada: conservar estructura, contenido y sistema fuera de lo pedido; verificar el frame completo para detectar regresiones.

Las escalas, el número de familias, los acentos, degradados o tarjetas no bloquean por sí mismos la aprobación. Un defecto de contraste medido conserva su gravedad; una preferencia estética es una sugerencia. Los avisos de la auditoría sobre ancho móvil, tamaños, espaciado o desbordamiento estimado requieren confirmar contexto antes de convertirlos en defectos.

`core/agents/designEvidence.ts` separa contraste y tokens inexistentes (defectos estáticos dentro de las limitaciones del auditor) del resto de señales contextuales. No modifica la auditoría ni certifica accesibilidad completa. `designEval.ts` conserva `falsePositives` por compatibilidad, pero lo identifica como hallazgos para triaje: un kit de referencia también puede contener defectos reales.

La versión de política identifica el criterio; los hashes de fuentes del [benchmark](benchmark.md) identifican la implementación. Las pruebas de prompts y los casos sembrados acreditan contratos y detección local. Solo ejecuciones reales repetidas pueden aportar evidencia sobre la calidad de los diseños generados; este cambio no presupone esa mejora.
