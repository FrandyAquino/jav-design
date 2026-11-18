# Sprint 10.1 · aceptación local

2026-11-12, `sprint10/breakpoints-responsive`, base d0cd813. Solo Codex, implementación Sol medium,
revisión y aceptación independiente Astra medium. Sin staging, commits ni publicación.
Evidencia final: [.factory/shots/sprint10-responsive/acceptance/](../.factory/shots/sprint10-responsive/acceptance/).

## Checks del integrador

- Typecheck PASS (`typecheck-final.log`). Suite **3942/3942**, cero fallos/skips, 63,20 s (`suite-final.log`).
- Un intento anterior falló únicamente en limpieza SIGTERM de CLI; se conserva `suite-cli-failure.log`.
  La prueba aislada pasó (`cli-recheck.log`) y la suite posterior sin builds concurrentes también.
  No se modificó CLI, su prueba ni sus timeouts.
- `check-react-export.ts` PASS (`react-export-final.log`): tsc/Vite/Tailwind reales, variantes,
  propiedades y demos/iconos existentes. `check-responsive-export.ts` compila proyectos nuevos
  React y HTML/Tailwind y genera HTML/CSS (`responsive-build.log`, fuentes/dist en exports/).
- Bundle PASS, **637994/675840 bytes gzip**, margen **37846 bytes** (`bundle-final.log`).
- Cinco escenarios UI PASS, cero exceptions/failures: `responsive-editor,responsive-export,
  states-editor-player,prototype-editor-player,motion-editor`, puerto 5002, `--blank-docs`, `ui/report.json`.
- Repetición final `responsive-export`, con aserción real de tres familias de iconos, PASS:
  `export-final.log`, `export-final/report.json`. Comparación en 1440/1024/1023/900/768/767/390 px
  y cajas iframe 1023.5/767.5; el reporte registra viewport/matchMedia efectivos, sin atribuir un
  viewport fraccionario cuando Chromium lo cuantiza. Pure tests cubren rangos fraccionarios.
- `git diff --check` PASS. Dos regresiones nuevas de exportación tienen rojo/verde separado.

Comandos principales, desde la raíz:

```sh
npm run typecheck
npm test
npx tsx scripts/check-react-export.ts
npx tsx scripts/check-bundle.ts --json
npx tsx scripts/ui-shots.ts --blank-docs --states responsive-editor,responsive-export,states-editor-player,prototype-editor-player,motion-editor --port 5002 --out .factory/shots/sprint10-responsive/acceptance/ui
npx tsx scripts/ui-shots.ts --no-build --blank-docs --states responsive-export --port 5002 --out .factory/shots/sprint10-responsive/acceptance/export-final
```

## Preview independiente

Preview T3 incognito, servidor propio 5001 con docs/private/fonts/skills/models temporales y fixture
sintético con metadatos completos (`runtime.json`). Sin documentos reales. La UI se abrió desde
build fresco; correcciones posteriores fueron del exportador y se recompilaron en proyectos exportados.

Desde controles reales: elegir Tablet, título/fontSize y guardar 36 px; Móvil mantiene su override
28 px. Restablecer propiedad elimina ese override y pinta 36 px heredados. DOM confirma 390 px
de frame y etiqueta Heredado (`preview-reset.json`). Escribir ancho 900 pasa a Tablet, mantiene
36 px y emite **cero ops** (`preview-resize.json`). Salir vuelve a la base de 64 px/1440 px.
`preview-editor.png` inspeccionada; controles y estado de herencia visibles.

Distribuciones compiladas servidas en 5003, separadas del editor. Preview inspeccionó los tres
formatos: HTML/CSS, React/Tailwind y HTML/Tailwind. A 1024: título 64 px, fila horizontal y padding
de ambas instancias 24 px. A 768: 40 px, columna, padding 16 px. A 390: 28 px, columna, padding
12 px en la primera y override 0 px en la segunda. Tres iconos SVG y sin overflow horizontal.
Datos: `preview-export-observed.json` y `preview-mobile-final.json`.

Algunas evaluaciones inmediatamente después de `preview_resize(390)` aún observaban 768 px;
no se cuentan como móvil. Se mantuvo fijo el viewport hasta observar `innerWidth=390` y se
remidieron los tres formatos. Los reports conservan tanto ancho solicitado como observado.

La selección interna corregida se exportó a `selection.html`: Preview midió **x=0,y=0,100×80**
(`preview-selection.json`). El fallo anterior emitía left 100/40 y top 50/30 con `!important`.
`assets:false` directo se comprueba además en los tres generadores por las regresiones de Node.

Se inspeccionaron capturas móviles/desktop del runner y `preview-export-mobile.png`: texto con
wrap/truncado, dos instancias, tres familias de iconos, imagen/fit, capas de pintura y visibilidad.
El padding 0/gap 0 del segundo componente móvil pertenece al fixture. Geometría de los tres formatos
coincide en las medidas registradas en `export-final/export-geometry.json`; no es QA de cualquier diseño.

## Correcciones del fixture y límites

- El proyecto de QA HTML/Tailwind usaba fragmento sin inicializar Lucide. Se añadió el runtime
  estándar del exportador y aserciones SVG. La primera aserción falló en React por buscar un SVG
  descendiente cuando era el host; se conserva `export-verified.log`. El resultado final pasa.
- El preview usa presets Desktop/Tablet/Móvil y viewport ajustable; no breakpoints arbitrarios.
  Path/polygon/star rechazan width/height/fill/stroke/radius/shadow/backdropBlur por perfil:
  geometría/pintura base; sí posición/visibilidad/transformación/opacidad y contenedores responsive.
- Tailwind requiere conservar/importar el CSS complementario generado. PNG/PDF/PPTX/Motion y
  prototipos mantienen base. No se implementó publicación, code layers, shaders ni Sprint 16.
- No se certificaron Electron empaquetado de Jav, Safari/Firefox ni los pendientes externos de
  Sprint 8. No se reintentaron ni se dispensaron. Fuentes remotas dependen del contrato existente.
- Hashes de TASKS y los dos informes Sprint 8 coincidían con baseline antes del cierre documental
  (`protected-files.json`). Adjuntos intactos. Pestañas y servidores propios cerrados; listeners
  5001/5002/5003/6002/8002 sin actividad al terminar (`listeners-final.txt`).
