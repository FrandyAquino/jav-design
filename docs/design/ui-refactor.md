# Refactor de interfaz · 2026-11-28

> Registro histórico de la primera iteración, rechazada visualmente por el usuario. El trabajo posterior utiliza Arc real y se documenta en [entrega Arc](arc-research/delivery.md). Los once fallos de Chrome descritos aquí fueron corregidos después; véase [recuperación del runtime](arc-research/chrome-runtime-recovery.md). No usar los resultados de este documento como aceptación del árbol actual.

## Referencias y evidencia

Referencia principal: Pen abierto en macOS, documento `firetechcrm.pen`. Se leyó la captura AppShot entregada y se recorrió la aplicación mediante Computer Use. La primera automatización AX con agent-desktop devolvía éxito sin cambios visibles; no se contó como aceptación. Computer Use sí produjo cambios visibles.

| Superficie | Evidencia observada |
| --- | --- |
| Shell | AppShot 1512×896: barra 48 px, botones 28 px, rail 36 px, zoom inferior derecho 112×32 px. Medidas del árbol de accesibilidad de la captura. |
| Inicio | Recientes, Borradores, Design Systems, cambio lista/rejilla, compositor, archivos reales e importación Figma. |
| Panel lateral | Chat, Capas, Diapositivas, Components y Libraries abiertos y observados. Galerías de componentes con búsqueda; miniaturas de diapositivas cargadas después. |
| Herramientas | Menús Move/Scale y Primitives, paleta de comandos, Find layers, variables con columnas light/dark. |
| Chat | Run settings con opciones deshabilitadas, variaciones y modos; selector de modelos con búsqueda y proveedores. No se lanzó ningún encargo. |
| Inspector | Selección de frame, contexto, alineación, posición, flex, dimensiones, apariencia, fill/stroke/effects, tema, formatos de código y exportación. Desplazamiento real hasta el final. |
| Ventanas | Compartir snapshot abierto y cerrado sin crear enlace; Goodies; navegador integrado abierto y cerrado; Presentar, siguiente y salir. |
| Menús y preferencias | Menú contextual, submenú Settings con teclado, General y Chat. No se cambiaron credenciales, permisos ni configuración de cuenta. |

El recorrido comprueba superficies y patrones, no ejecuta cada acción destructiva ni cada opción sobre los documentos reales. No se modificaron capas de Pen. La selección/cámara cambió al presentar y se dejó una vista general sin selección, con el panel lateral cerrado. No hay grabación por fotogramas, medición de curvas o FPS de Pen; las duraciones son **no verificadas**. Los tonos extraídos visualmente son aproximados; solo las geometrías indicadas arriba son medidas.

El usuario reiteró Pen como la aplicación que debía inspeccionarse. No se recibió una referencia independiente de otra aplicación denominada Agent Desktop.

Gemini se abrió en navegador y se inspeccionaron `document.fonts` y reglas `@font-face`: la fuente cargada es **Google Sans Flex**, no únicamente Google Sans. Se distribuyen subsets latin/latin-ext de Fontsource 5.3.2 bajo SIL OFL, con licencia junto a los binarios. Fuente oficial: https://github.com/google/fonts/tree/main/ofl/googlesansflex. La versión local puede diferir de la versión servida a Gemini; se comparte familia, no se promete equivalencia de todos sus ejes ópticos.

## Auditoría del editor

La arquitectura existente separa dominio puro, servidor Node y editor React. El renderer usa suscripciones selectivas y las funciones avanzadas se cargan diferidas. Se preservan estas fronteras y no se reescriben documentos, operaciones ni exportadores.

Hallazgos: barra superior cargada de etiquetas y tamaños mezclados; rail horizontal largo; iconos Unicode en herramientas añadidas; superficies con tinte violeta; sombras/radios repetidos; tarjetas anidadas en sugerencias del chat; pestañas del inspector sin navegación roving completa; limpieza incompleta del separador al perder captura. No había Inicio independiente.

## Implementación

1. Fundamentos CSS extraídos y centralizados; Google Sans Flex local; paletas neutrales con roles de color preservados.
2. Campos, secciones, popovers, tooltips, contexto, paleta y ajustes utilizan fundamentos compartidos.
3. Barra compacta y rail vertical; herramientas y handlers existentes conservados. Menús laterales fijados al viewport, con inversión y límites.
4. Pestañas accesibles; separador limpia captura/listeners/cursor; sugerencias y compositor del chat más planos.
5. Inicio diferido con documentos reales, búsqueda, crear/importar y apertura confirmada por snapshot. Editor montado e inerte detrás; aislamiento de teclado/portapapeles.
6. Chrome macOS unificado con controles de ventana nativos. Sin cambio de permisos Electron.
7. Once especialistas y sus skills, descubiertos por el sistema existente. No son nuevos roles del chat.

## Verificación

Capturas y notas de ejecución locales en `.factory/ui-refactor/`; suite nueva en `scripts/shots/uiRefactor.ts`. Cada estado crea un documento aislado y compara datos antes/después cuando la acción debe ser solo de interfaz.

Cobertura específica: tamaños 1512×896 y 960×600, pestañas por teclado, rail y hit testing de sus menús, fuente realmente cargada, temas sin modificar tipografía del documento, reduced motion del SO y explícito, commit/undo de campo, pan/zoom sin ops, Inicio y aislamiento del canvas. La ejecución inicial detectó una suposición incorrecta del test: Zoom no es la última herramienta y podía caber sin scroll; la prueba final exige alcanzar la última acción real con geometría e hit test.

La captura histórica `inspector-frame` falló por depender de `shot-layout`, ausente en los documentos de este checkout; se sustituyó para esta iniciativa por fixtures propios, sin debilitar el script histórico.

## Resultados de esta ejecución

- `npm run typecheck`: aprobado. `git diff --check`: aprobado.
- `npm test` final: 4351 pruebas, 4340 pasan, 11 fallan, ninguna omitida. Los mismos 11 fallos se reprodujeron sobre una extracción limpia de HEAD (17 pruebas de los tres archivos afectados: 6 pasan y 11 fallan). Afectan runtime Chrome de código, plugins y conversión de registries; errores de ejecución detenida o muestra cancelada. No se modificó ese runtime ni se debilitaron sus pruebas. Logs en `/tmp/jav-ui-final-tests.log` y `/tmp/jav-ui-baseline-tests.log` durante esta sesión.
- 23 pruebas enfocadas de UI/pizarra: aprobadas. Cuatro cubren colocación lateral, bordes y viewport pequeño.
- Seis estados `ui-refactor-*`: aprobados sin errores JS, reconstruidos y repetidos sobre la fuente final (`delivery/report.json`). El shell pasa separación geométrica entre todos los botones a 960 px, incluida la reserva macOS. Se revisaron las capturas finales, incluido el indicador explícito de herramientas inferiores.
- 24 escenarios adicionales: capas/búsqueda/filtros/teclado, documentos, Nuevo, cancelar borrado, ajustes, claro/reduced motion, exportación, paleta, historial, compartir, chat/modelos/permisos/adjuntos, librerías, diapositivas, atajos y contexto (`regression/report.json`): todos pasan, sin errores JS. Fixtures aislados; no proveedores reales.
- Bundle inicial final: 470791 bytes gzip de 675840 permitidos. Sin dependencias de animación, fuentes locales separadas y Home diferido. Medición archivada en `.factory/ui-refactor/bundle.json`.
- Contraste calculado de fg/muted/muted-hi/accent-soft sobre panel/field/panel-hi: mínimos respectivos en oscuro 11.34/5.13/6.46/5.19; en claro 14.47/4.85/6.50/5.83. No equivale a auditar todas las composiciones translúcidas de la aplicación.
- Inspector visual independiente: corregidos solapamiento del selector en tamaño mínimo, prioridad de propiedades esenciales, descubribilidad del scroll del rail y acento del minimapa.
- Revisión independiente de código: corregidos Escape de Inicio con Lápiz activo y cambio a Pizarra con teclado. La regresión detectó además Escape de menú abierto por ratón: ahora restaura foco. CDP necesitó `text: "\\r"` para activar botones con Enter; no se sustituyó la prueba por clic programático.
- Detector de diseño Impeccable: sin hallazgos en los archivos inspeccionados.
- Electron de desarrollo con documentos/perfil privados en puerto 4992: arranque y captura real del chrome macOS unificado. Las acciones nativas posteriores quedaron limitadas por `global_window_inventory_unstable` del inspector de escritorio. La captura no acredita arrastre de ventana, fullscreen, ni todos los controles nativos.

Evidencia local bajo `.factory/ui-refactor/`. Compilar no acredita aceptación nativa completa. No se certifican Windows/Linux, distribución empaquetada, VoiceOver completo, proveedores remotos, medición de FPS/latencia bajo carga ni cada combinación de estado de cada función avanzada. No se afirma haber ejecutado cada acción destructiva o de publicación de Pen/Jav. El cierre global sigue pendiente de los fallos de Chrome y esas aceptaciones; el refactor fuente y los recorridos indicados sí están implementados y verificados.
