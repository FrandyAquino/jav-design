# Sprint 8 · aceptación en navegador (2026-11-11)

Trabajo de QA sobre `sprint8/presentar`, con WIP concurrente y HEAD de referencia `4c5d3d4dced54c15b1959f87131ee44ab39fdb54`. La evidencia corresponde al código local sin commit. No se ejecutaron proveedores reales, staging, commits, push, ni pruebas sobre documentos de usuario. No se declara cerrado Sprint 8 ni aceptación nativa de PowerPoint/Electron.

Evidencia: [carpeta de esta ejecución](../.factory/shots/sprint8-acceptance-20261111-qa/). Los archivos `mixed.pptx` y `mixed-image-*` conservan deliberadamente el defecto anterior; usar **`mixed-fixed.pptx`** como resultado corregido.

## Entorno y límites de la evidencia

- Instancia propia en 4951, documentos y ajustes privados en `/tmp/jav-s8-acceptance.Hgo1uB/`. Se sembraron documentos sintéticos mediante RPC; hay copias y scripts de semilla en la carpeta de evidencia. No se copiaron documentos privados.
- El `dist/` del repositorio era anterior a decks/PPTX. Se compiló el WIP actual con `npx vite build --outDir /tmp/jav-s8-acceptance.Hgo1uB/dist` y se sirvió ese directorio. Logs `build.log` y `build-fix.log`.
- Navegador principal: preview de T3, motor Chrome 152 dentro del host T3/Electron 44. Esto **no** prueba el proceso principal ni el paquete de escritorio de Jav Design. Viewport 1280×800 y 600×800, perfil incognito de esta tarea.
- La ventana del público fue bloqueada en preview, también al pulsar Reintentar (`presenter-popup-blocked.png`). Más tarde `preview_snapshot` falló repetidamente con `Preview automation snapshot timed out after 15000ms.`; acciones y evaluaciones continuaron disponibles.
- Se usó entonces el fallback autorizado `ui-shots`: Chrome 156 headless con perfil, servidor 4952 y documentos temporales. Se añadió `--blank-docs` para evitar la copia predeterminada de `documents/`. El runner usa fixtures de CLI/fuentes; no acredita un proveedor real ni las fuentes de Google en PowerPoint. Sus pruebas de DOM, ventana del público, raster y puente PPTX usan Chromium real.
- Se cerró la pestaña propia y se detuvo el servidor propio. Los runners limpiaron sus procesos; al terminar no había listeners en 4951/4952/5952.

## Defecto reproducido y corregido

**P1 · PPTX pierde imágenes y subárboles rasterizados.** Una imagen azul y un frame amarillo con sombra/texto se veían en el navegador, pero sus dos PNG en `mixed.pptx` tenían alfa cero en todos los píxeles. El ZIP y OOXML eran válidos: esa validación no detecta la pérdida visual.

Reproducción: ejecutar `seed.py`/`seed_mixed.py` contra la instancia aislada, abrir Diapositivas y pulsar Descargar PPTX editable. Extraer `ppt/media/image-1-1.png` y `image-1-2.png`; ambos daban `Image.getbbox() == None`.

Causa: `capturePptxScene` serializaba el mismo host `position:fixed;left:-100000px` usado para ocultar el montaje. El clon conservaba ese desplazamiento dentro del SVG y quedaba fuera de la imagen. Corrección acotada en `src/editor/services/pptxScene.ts`: mantener el host externo y rasterizar un contenedor interior con posición relativa y origen local. Se conservan geometría, limpieza y cancelación.

Evidencia rojo/verde en `raster-regression.json`:

| Raster | Antes | Después |
| --- | --- | --- |
| Imagen azul, 218×138 | alfa 0, sin bounding box | caja visible `[9,9,209,129]`; centro RGBA `[0,136,187,255]` |
| Efecto, 714×294 | alfa 0, sin bounding box | caja visible `[51,51,671,251]`; centro RGBA `[255,204,51,255]` |

Se extrajeron y revisaron visualmente los PNG corregidos, incluido el texto `EFFECT-CHILD-CANARY`. `mixed-fixed.pptx` pasa el validador OOXML. La nueva regresión `present-pptx-raster` exporta por RPC/puente real, abre los PNG del ZIP en el navegador y exige píxeles visibles y aviso de rasterización; pasó en `fallback/report.json`. No se revirtió código compartido para repetir un rojo artificial: el rojo procede del archivo realmente descargado antes de corregir.

## Resultados por flujo

| Área | Resultado comprobado | Evidencia |
| --- | --- | --- |
| 037 · Fade / Slide / Smart | Estados intermedios y finales reales. Fade cruza opacidades (`0.61019/0.38981` en una muestra); Slide desplaza árboles (`-391.555/+888.445` px). Smart produjo 240 muestras y movió la caja de x=30/ancho=100 a x=700/ancho=400. Al terminar desaparece el árbol temporal. | `transition-*-intermediate.png`, `transition-smart-dom.json`, `fallback-recheck/present-transition-*-intermediate.png` |
| 037 · navegación rápida | La transición siguiente contiene origen anterior y destino nuevo (`qa-s1/qa-s2`), sin recuperar el primer frame. El escenario aislado verifica limpieza y ausencia de ops. | `fallback/report.json`, caso `present-transition-interrupt` |
| Movimiento reducido | Preferencia real Siempre: destino final inmediato sin árbol temporal. Activarla durante una transición mediante evento storage sintético de preferencia entre pestañas cancela el árbol activo. Además el fallback emula `prefers-reduced-motion` y verifica cero animaciones en las tres vistas. | `reduced-motion-browser.json`, `reduced-motion.png`, `fallback-recheck/report.json` |
| Público/presentador | En Chrome aislado: ventana real `about:blank`, mismo progreso (tolerancia de la prueba <0.15), solo un escenario animado; miniatura siguiente estática. Zoom, láser y tinta sincronizados; notas y temporizador funcionando. | `fallback-final/present-transition-audience.png`, `fallback-recheck/present-presenter.png`, `present-presenter-audience.png` y notas del report |
| Tour | La transición de diapositivas se limpia al entrar a tour. Viaje de cámara de 433 ms/27 fotogramas distintos; 2 raíces pintadas; movimiento reducido salta al destino. | `fallback-final/report.json`, `present-tour*.png` |
| 038 · cuatro plantillas | Inserción desde los controles de UI: cuatro lotes y cuatro nombres/tipos distintos, con títulos propios. El selector se conduce con cambio DOM nativo; el texto se introduce mediante CDP en el input enfocado/seleccionado. | `fallback-decks-final/report.json`, `present-deck-templates.png` |
| 038 · estilos/textos | 16 slides sintéticas: cuatro plantillas × Editorial/Técnico × claro/oscuro, contexto hasta 240 caracteres y cuatro viñetas de 120. Revisión de capturas completas y contacto visual: sin cortes ni cruces en las muestras revisadas. Título, contexto y viñetas medidos en DOM. No equivale a cubrir todas las fuentes o todos los strings admitidos. | `seed_decks.py`, `deck-*.png`, `deck-contact-sheet.png`, `deck-dom.json`, `synthetic-documents/` |
| 038 · panel/ventana | Controles del deck dentro del panel de 200 px a ventana 600 px; interacción también a 1280. Presentador sin scroll horizontal a 600/800/1280, notas visibles y siguiente adaptado. | `fallback-decks-final/present-deck-templates-panel-200-window-600.png`, `fallback-recheck/present-presenter-narrow*.png` |
| 038 · brief | Preparar abre borrador con destino fijo sin enviar. GPT-6.1 Sol/Codex permanece seleccionado. Si existe borrador nuevo, se conserva `BORRADOR-CANARIO no reemplazar` y se muestra aviso. | `fallback-decks-final/present-deck-brief.png`, `brief-preserve-browser.json` |
| 039 · descarga UI real | Descargar → HTTP RPC → puente → medición del renderer → archivo. Deck: 16 slides, 120 formas nativas, 80 bloques `<a:t>`, cero imágenes de slide. | `deck-default.pptx`, `deck-notes.pptx`, `pptx-xml-summary.json` |
| 039 · notas | Sin canario en ningún part por defecto; opt-in solo en `ppt/notesSlides/notesSlide1.xml`, nunca en slide visible. El generador crea parts de notas vacíos incluso por defecto: ausencia de notas se comprobó por contenido, no por ausencia de parts ZIP. | `pptx-xml-summary.json`, `ooxml-default.log`, `ooxml-notes.log` |
| 039 · layout/instancia/tema/fallback | Fixture de nueve nodos renderizados, incluida instancia expandida: seis formas y dos imágenes en PPTX; efecto e hijo cubiertos por un raster. Título, instancia y pie siguen nativos. Geometría OOXML coincide con DOM (p. ej. instancia x=64/y≈138.398, 300×100). Color de fondo resuelto `rgb(250,249,246)`. Avisos nombran imagen, efecto e hijo. | `mixed-browser.png`, `mixed-fixed.pptx`, `mixed-dom.json`, `mixed-ooxml-geometry.json`, `fixed-image-*.png` |
| 039 · cancelar/reexportar | Fixture con 60 efectos reales. Un MutationObserver detectó el primer host de raster y pulsó el botón UI Cancelar descarga: stage presente al cancelar, después cero stages/hosts; UI «Exportación cancelada», sin descarga adicional. La exportación siguiente terminó y añadió una descarga. No se sustituyó ni bloqueó artificialmente el raster. | `cancel-browser.json`, `seed_stress.py` |
| 039 · cambio de documento | Durante otro raster real, el observer abrió el menú de documentos y seleccionó el fixture mixto. Cambió el destino visible, cero stages/hosts y ninguna descarga nueva. No se comprobó aquí editar contenido de la misma revisión durante raster. | `document-switch-browser.json` |
| 036 · básico/menú/notas | Menú y accesos de presentar, panel mínimo 200 px, edición de notas, presentador, audiencia, tamaños y reduced motion verificados por los escenarios de navegador. | `fallback-recheck/report.json`, `present-menu*.png`, `present-notes-field.png` |

Observación fuera de la corrección: en la ventana del editor completa a 600 px la barra superior se amontona y queda poco canvas entre paneles. Está visible en las capturas estrechas; no se corrigió el shell global dentro de este encargo. Los controles de deck sí quedan dentro de su panel y el presentador a 600 px pasa sus comprobaciones.

## Fixtures y comprobaciones

Se corrigieron problemas del QA que la inspección visual hizo evidentes: el helper `p.click` del runner emite clic sin enfocar campos; los títulos quedaban vacíos o concatenados y el picker macOS conservaba Portada. Ahora se enfoca/selecciona el input, se cambia el select por su evento DOM y se exige cada etiqueta y título exactos. Se fijaron coordenadas del texto al quitar auto layout en el fixture de transiciones y se guardan capturas `-intermediate` separadas del final. No se modificó el producto para satisfacer esos fixtures.

- `npm run typecheck`: aprobado tras los últimos cambios (`typecheck-final.log`).
- 12/12 pruebas focalizadas: `captureRequest`, `screenshot`, RPC PPTX y serializador (`focused-final.log`). Estas pruebas incluyen dobles de DOM; no sustituyen las pruebas reales anteriores.
- `npx tsx scripts/check-bundle.ts --json`: aprobado, **675812/675840 bytes gzip** iniciales; margen 28 bytes, sin elevar topes (`bundle.log`).
- Validador de la skill PPTX, Python 3.13 con dependencias ya cacheadas y `uv --offline`: todos los archivos examinados pasan sin reparación (`ooxml-*.log`). El archivo roto anterior también pasaba estructuralmente.
- Primera pasada fallback: 8 escenarios, cero excepciones JS, tres fallos del fixture de decks conservados en `fallback/report.json`. Regresión de píxeles, transiciones y público pasaron.
- Recheck: 10 escenarios sin fallos ni excepciones JS (`fallback-recheck/report.json`). La posterior inspección de imagen endureció la aserción de tipos/títulos de decks.
- Verificación final: cuatro escenarios sin fallos/excepciones (`fallback-final/report.json`); decks repetidos con aserciones exactas y anchura mínima, dos escenarios sin fallos/excepciones (`fallback-decks-final/report.json`).
- Logs de consola: los reports del runner registran `Runtime.exceptionThrown`, todos con `errors: []`. No es un log de todos los mensajes `console.*`. Los primeros snapshots preview también devolvieron consola vacía; el timeout posterior impide afirmar un registro completo. Ver `preview-diagnostics.json`.
- Integración del padre posterior a esta corrección (2026-11-11): typecheck y **3.897/3.897** pruebas aprobadas; `git diff --check` limpio. El padre inspeccionó capturas, reports finales y los PPTX: 16 diapositivas, 120 formas nativas y 80 bloques de texto en cada deck; seis formas nativas y tres bloques de texto en el fixture mixto corregido.

Ejemplo de reproducción de la regresión aislada:

```sh
JAV_DIST_DIR=/ruta/a/dist-actual npx tsx scripts/ui-shots.ts --no-build --blank-docs --port 4952 --width 1280 --height 800 --states present-pptx-raster --out .factory/shots/s8-raster-recheck
```

## Pendiente de aceptación

- Abrir, editar y comparar fidelidad en PowerPoint real. No hay LibreOffice/soffice instalado, por lo que tampoco se renderizó el PPTX completo mediante CLI; se verificaron OOXML, geometría y PNG internos.
- Proveedor Codex real: aprobado en la ejecución posterior documentada en `sprint8-live-acceptance.md`; este QA inicial solo preparó el brief.
- Aplicación Jav Design Electron empaquetada, handler de apertura/permisos fullscreen, segunda pantalla física, Safari y Firefox.
- Cambio de contenido del mismo documento durante raster: aprobado en la ejecución posterior `sprint8-live-acceptance.md`. El raster que nunca resuelve conserva la cobertura simulada del padre, no evidencia real nueva.

## Archivos editados por este QA

- `src/editor/services/pptxScene.ts`: contenedor interior para corregir raster transparente.
- `scripts/shots/sprint8Pptx.ts`: regresión real de píxeles PNG del PPTX.
- `scripts/shots/sprint8Decks.ts`: foco, selección, aserciones exactas, Codex y panel estrecho.
- `scripts/shots/sprint8Transitions.ts`: geometría del fixture y conservación de captura intermedia.
- `scripts/ui-shots.ts`: únicamente opción `--blank-docs` y su línea de uso, preservando cambios concurrentes previos.
- Este documento y archivos bajo `.factory/shots/sprint8-acceptance-20261111-qa/`.

No se editó `TASKS.md`, `AGENTS.md` ni el estado de las specs en este QA.
