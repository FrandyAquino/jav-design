# Shell del editor (Pen «Flujo · Editor», ha4WG)

Fuente: `~/Desktop/jav-design.pen`, frame `ha4WG`. Implementados los 13 estados en claro y oscuro: 1 lienzo vacío, 2–5 paneles y capas, 6 frame seleccionado, 7 librerías, 8 diapositivas, 9 variables, 10 menús del agente, 11 actividad, 12 código y 13 dev. Pendiente de decisión de producto (estado 7): el modo «librería sin publicar» de la barra superior («Librería sin publicar», «Local», «Publicar librería»), la tarjeta «Tu librería empieza vacía», la hoja de componentes sugerida y el bloque «Librería» del inspector; el editor solo distingue una librería ya publicada (`doc.library`).

## Tokens

`src/editor/design-system/shell.css` traduce las variables `jav-*` del diseño a `--shell-*` en `body[data-jav-theme]` (claro) y `body[data-jav-theme="dark"]`. Valores 1:1 con Pen; `--shell-canvas`/`--shell-dot` son el fondo y los puntos del shader `fine-grid.glsl` (mezcla al 55 %).

Materiales reutilizables: `.jav-raised` (relieve 3/3/6), `.jav-raised-sm` (2/2/4), `.jav-inset` (hundido), `.jav-primary` (degradado naranja), `.jav-glass` (cristal 16 px, solo en piezas pequeñas), `.jav-stage` + `.jav-canvas-card` (lienzo como tarjeta hundida, radio 18).

Tipografía del chrome: Inter Tight local (`design-system/fonts/inter-tight-*.woff2`, OFL), sin red.

## Piezas

| Diseño | Código |
|---|---|
| Top Bar | `app/TopBar.tsx` + `TopBar.module.css`; estado de guardado `app/SaveState.tsx` (`lib/savedLabel.ts`, `updatedAt` del servidor, un temporizador hasta el próximo cambio de texto) |
| Tool Rail / View Rail | `features/canvas/Toolbar.tsx`; «Reglas» (`data-jav-rulers-toggle`) sustituye a «Pizarra» salvo dentro de la pizarra («Salir de pizarra» siempre visible). Entrar a la pizarra: Más acciones › Vista y edición › «Modo pizarra» o la paleta |
| Empty State | `features/canvas/CanvasEmpty.tsx`; «Crear frame» crea 1440 × 900 con commit confirmado y solo entonces encuadra y selecciona (`emptyFrameCamera.ts`) |
| Zoom Control | `features/canvas/ZoomControl.tsx` (se suscribe solo al porcentaje redondeado) |
| Paneles (hojas) | `layers/LayersPanel.tsx`, `inspector/Inspector.tsx` + `EditorPanels.module.css`: columna transparente con 10 px de margen y `.jav-sheet` (radio 18) dentro. El ancho guardado es el de la hoja (`content-box`); por defecto 288 / 320. `.jav-sheet` redefine los tokens del chrome (`--surface`, `--color-panel`…) para que todo el contenido herede el shell. Sin `backdrop-filter`: detrás solo hay el fondo plano de la tarjeta. La sombra interior de la tarjeta (`::after`, z 1) queda por debajo de las hojas (z 2) y del gesto de redimensionar (z 45), así no cambia al arrastrar |
| Páginas / pestañas / capas | `PagesPanel.tsx`, `PageRow.tsx`, pestañas segmentadas en `EditorPanels.module.css`, `LayerSearch.tsx`, `LayerRow.tsx` (filas de 30 px, sangría 16; `ROW_HEIGHT` en `layerWindow.ts`), vacío y pie en `LayersTree.tsx` + `LayersTree.module.css` |
| Secciones del inspector | `ui/fields.tsx · Section` (plegable, chevron), campos hundidos, interruptor 38 × 22 (`ui/arc/switch`), `.jav-empty-note` |
| Inspector de capa y Variables (6, 9) | `inspector/` (`PositionSection.tsx`, `ThemeSection.tsx` con segmentado ≤ 3 modos, `AutoLayoutSection.tsx` con interruptor «Recortar» y menú «Desbordar» solo al recortar, `VariablesPanel.tsx` + `VariableGroups.tsx`/`variableGroups.ts`), etiquetas del lienzo en `canvas/FrameLabels.tsx`/`Overlay.tsx`; reglas en `shell.css · Carril inspector` |
| Agente, menús y Actividad (5, 10, 11) | `agent/` (`EmptyChat.tsx`, `Composer.tsx`, `ThreadMenu.tsx` + `threadMenuModel.ts`, `ActivityList.tsx` + `activityModel.ts`, `agentMenus.css`); reglas en `shell.css · Carril agente` |
| Minimap | `features/overview/DocumentOverview.tsx`; margen de `mapBounds` ~8 % de la vista (marco a ±1 px del Pen); se oculta con el lienzo por debajo de 460 px para no pisar el zoom |
| Canvas (shader) | `canvasBackdrop.ts`: puntos de 16 px y viñeteado en CSS (`cqh` sobre `.jav-canvas-main`), sin WebGL |

## Verificación

`npx tsx scripts/ui-shots.ts --states editor-flow-empty-light --width 1440 --height 900` (y `editor-flow-empty-dark`, `editor-flow-panels-{light,dark}`, `editor-flow-{frame,variables,libraries,slides,code,dev,agent,activity}-{light,dark}` y `editor-flow-agent-menu-*-light`, una por ejecución; módulos en `scripts/shots/editorFlow{Inspector,Agent,Content}.ts`) y comparar con las capturas de Pen.

## Carril contenido (Estados 7, 8, 12 y 13)

| Diseño | Código |
|---|---|
| Librerías (`tqRHG` / `E0sUAL`) | `libraries/LibrariesPanel.tsx` (buscador de 38 px, «En esta librería», «Copiar desde un kit» con 6 destacados y «Ver los N kits»), `libraries/KitList.tsx` (miniaturas por kit, `kitComponentCount`). Compartidas, iconos e «Importar registry de shadcn…» siguen debajo |
| Diapositivas (`FT1PJ` / `ecnP2`) | `slides/SlidesPanel.tsx` + `PresentMenu.tsx` (Presentar dividido + PDF), `DeckControls.tsx` (tarjeta «Plantillas y deck desde brief»), `SlidesPanelBody.tsx` (orden, miniatura activa con borde de acento, «Añadir frame como diapositiva» = herramienta Frame), `SlideTransitionField.tsx` (segmentado Ninguna/Disolver/Deslizar; Heredada y Smart Animate en el icono de ajustes), `SlideNotesField.tsx` (palabras en la cabecera), `PptxDownload.tsx` (interruptor «Notas») |
| Código (`efwuO` / `n0Sg5w`) | `code/CodePanel.tsx` (selector con icono, segmentados compactos, archivo con bytes y nodos), `code/CodeBlock.tsx` + `codeHighlight.ts` (números en `::before`, coloreado hasta 1500 líneas), `code/SiteExport.tsx` |
| Dev (`L00Qr` / `DJLj0`) | `handoff/DevPanel.tsx` (tarjeta fijada, interruptor de hover, «Medidas» con `devSpecs.ts`, anotación, tokens plegados, código) |

Piezas en `shell.css` › «Carril contenido»: `.jav-btn`, `.jav-btn-primary`, `.jav-btn-square`, `.jav-well`, `.jav-card`, `.jav-divider`, `.jav-block-head`, `.jav-code*`, `.jav-check-switch` (en `@layer components`, así las utilidades las ajustan) y `.jav-seg` (segmentado compacto, sin capa porque corrige el módulo de Arc).

Pendiente: tarjeta flotante «Tu librería empieza vacía», hoja de componentes sugerida y bloque «Librería» del inspector (lienzo e inspector, fuera de este carril); línea resaltada «Línea N = «capa» seleccionada» (exige mapear nodos a líneas en la exportación); «Notas» del PPTX encendido por defecto (cambiaría qué exporta).
