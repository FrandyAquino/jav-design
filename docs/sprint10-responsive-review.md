# Sprint 10.1 · revisión Astra

2026-11-12, rama `sprint10/breakpoints-responsive`, base d0cd813, sin commit. Revisión directa
del integrador GPT-6 Astra medium, provider Codex. Implementación previa Sol medium.

## Hallazgos corregidos

**P2 · Selección interna exportada conserva desplazamiento del padre.** Un frame hijo en x=100/y=50,
con override Tablet x=40/y=30, salía desplazado al exportarlo solo: las reglas responsive `!important`
pisaban la colocación local del exportador. Se normaliza el origen de las raíces seleccionadas al
generar sus snapshots CSS. La regresión exige origen local en todos los perfiles; Preview midió
x=0/y=0 y tamaño 100×80 en el HTML corregido.

**P2 · `assets:false` directo dejaba imágenes embebidas en CSS.** El markup usaba el documento
externalizado, pero `responsiveTailwind` generaba reglas desde el original. Reproducido en
exportReact, exportReactMany y exportHtmlTailwind, con imagen de relleno en Tablet. `prepared`
conserva ahora la fuente externalizada y el documento proyectado; ambos caminos comparten esa
fuente. Se reutiliza el resultado responsive por exportación, evitando recalcularlo para el CSS.

Las dos pruebas nuevas fallaron antes del fix (`export-red.log`) y pasan después (`export-green.log`).
La suite completa final y compilaciones reales incluyen ambas correcciones.

## Hallazgo del verificador

El proyecto HTML/Tailwind de QA omitía el runtime Lucide del fragmento, aunque el export completo
ya lo incluye: solo había dos SVG. Se completó el fixture con `LUCIDE_SCRIPTS` existente y se añadió
aserción de trazados en las tres familias. Primer selector erróneo exigía SVG descendiente y fallaba
en React, cuyo host es el propio SVG; se corrigió el selector sin debilitar la comprobación.
`export-final/report.json` y Preview muestran tres SVG reales en los tres formatos.

## Cobertura y veredicto

Revisados: whitelist/schema/repair, cero/false/reset, cascada y límites, componentes/overrides/slots,
validación del batch y conflictos, copia/importación/persistencia/undo y permisos; preview efímero,
enrutamiento de edición, fuente inmutable, fuentes/assets/iconos, especificidad/reset CSS, temas,
selección y formatos exportados. Fronteras de arquitectura y cap intactos. Sin nuevas dependencias.

Sin hallazgos bloqueantes pendientes en el alcance implementado. Se acepta el subconjunto visual
explícito: geometría y pintura vectorial path/polygon/star no varían por perfil y se rechazan con
mensaje; no se presenta como soporte completo de cualquier propiedad. CSS complementario forma
parte del contrato de exportación Tailwind. No se realizó certificación de navegadores ajenos a
Chromium ni prueba exhaustiva de todas las composiciones posibles.

Lista la implementación local para revisión del usuario. [Aceptación y límites](sprint10-responsive-acceptance.md).
Sin commits ni publicación; revisión en Astra sin duplicar otro Astra ni usar proveedores externos.
