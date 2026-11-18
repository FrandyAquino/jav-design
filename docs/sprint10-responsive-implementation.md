# Sprint 10.1 · Implementación responsive

Rama `sprint10/breakpoints-responsive`, base `d0cd813527952590f5f3904dcaa39de30c35e5e2`.
Implementación local de spec 043 por Codex Sol medium, sin delegaciones, staging, commits ni publicación.
El integrador conserva la revisión Astra, Preview independiente y el seguimiento de TASKS/AGENTS.

## Contrato implementado

- `responsive: { enabled: true }` habilita explícitamente un frame raíz no nota. No convierte documentos previos.
- Desktop usa las propiedades base. `breakpoints.tablet` y `breakpoints.mobile` guardan únicamente patches por nodo: cascada Desktop → Tablet → Móvil. Un campo ausente hereda; `0` y `false` son valores; eliminar una clave restablece la herencia. `breakpoints: null` elimina ambos patches. La UI restablece una propiedad o todo el perfil de la capa.
- Rangos: Desktop `width >= 1024`, Tablet `768 <= width < 1024`, Móvil `width < 768`. Preview inicial 1440/768/390; ancho efímero 240–3840 px. Cambiar perfil/ancho no guarda ops ni cambia cámara/página/selección. Salir recupera el diseño base.
- Un árbol persistido. `resolveResponsiveTree` y `responsiveProps` son puros; la expansión de componentes acepta un perfil opcional. Los defaults responsive del componente se aplican antes de los valores explícitos de instancia; el patch de instancia pisa su base; los overrides explícitos de hijos ganan sobre defaults del componente. Los slots y bindings usan la expansión existente. Dos instancias no comparten mutaciones.
- Los estilos de texto existentes son recipes con propiedades resueltas y referencias `$style.*`, no objetos de estilo referenciados por nodo. Estas propiedades y referencias se conservan; los patches tipográficos pueden referir otros tokens. No se introduce otro sistema de estilos. El exportador incluye las fuentes de todos los perfiles.
- `RESPONSIVE_KEYS` declara la whitelist. Se reutilizan los schemas de propiedades actuales, con límites, colores y variables existentes. Identidad, contenido `text`, árbol, ref, slots, variantes, props, bindings, motion y prototype no pueden entrar en patches. Los patches de grupos solo admiten propiedades compatibles con grupos.
- Compatibilidad vectorial deliberada: `path`/`polygon`/`star` conservan geometría y pintura base. Sus patches rechazan `width`, `height`, `fill`, `stroke`, `radius`, `shadow` y `backdropBlur` con motivo explícito; se puede adaptar el frame contenedor y variar posición/visibilidad/transformación/opacidad. No se anuncia exportación de geometría vectorial distinta por perfil.
- Los patches fuera de un frame habilitado son inertes y permanecen almacenados. Duplicar, copiar página, mover, importar, librerías y undo/redo siguen los caminos existentes. La reparación elimina configuración mal situada y perfiles incompatibles, preservando los válidos.
- `responsiveEdit` produce un update atómico; `expectedResponsive` es un snapshot JSON visual ordenado sin hijos. Se verifica sobre la fuente del batch bajo el candado antes de cualquier op. Evita conflictos entre borradores y cambios simultáneos sin rechazar las otras ops del mismo batch. La UI fija borradores por documento/capa/perfil, conserva el valor en conflicto y evita envíos repetidos pendientes.
- MCP usa batch/get_nodes: sin nuevas herramientas ni cambios de permisos. Se conservan diseño, read-only, zonas, grupo/documento, firma y sandbox de exportación. Guías y skill pública actualizadas.

## Renderer y exportación

El preview proyecta el árbol en memoria y lo entrega a NodeView. No activa prototipos ni Motion. El panel diferido permite elegir cualquier propiedad admitida, editar, confirmar y restablecer; la estructura se edita al salir del modo responsive. Los editores normales permanecen disponibles en base.

Los tres formatos generan un solo árbol accesible. Las instancias dentro de un frame web se expanden con refs/props/variantes/slots resueltos, como una instancia con overrides visuales del exportador existente. Fuera de frames web se conserva la generación de funciones de componentes y variantes existente. No se duplican árboles por perfil.

HTML/CSS entrega reglas base y media queries `(width < 1024px)` y `(width < 768px)`. React/Tailwind y HTML/Tailwind incluyen utilidades reales `max-[1024px]:[…]!` y `max-[768px]:[…]!`, con el modificador importante al final de Tailwind v4. La hoja complementaria resuelve las demás propiedades y los estilos de capas. Se debe conservar/importar el CSS generado. Los avisos de exportación lo indican.

Las reglas completas restauran las propiedades ausentes, evitando residuos de `flex`, `wrap`, visibilidad, límites y tamaño. `longhandStyle` expande flex/overflow antes de comparar snapshots para que un reset de longhand no invalide un shorthand vigente. La prioridad explícita evita que estilos inline o utilidades base anulen las media queries. Los spans de truncado y las capas de pintura se reutilizan entre rangos. El CSS se limita a la selección/página exportada. En Tailwind los tokens de color, espaciado y tipografía compatibles conservan referencias CSS a las variables del documento, para seguir los cambios de tema; la QA cambia el tema del DOM exportado y comprueba el color real.

El frame web exportado llena el ancho disponible; los anchos de preview no se guardan como dimensiones de diseño. El viewport gobierna las media queries. PNG/PDF/PPTX/Motion y HTML de prototipo mantienen la base; no se añaden reproductores responsive.

## Fuentes consultadas

Se usó `find-docs` mediante `npx ctx7@latest`, sin instalación global ni dependencias de proyecto nuevas:

- https://github.com/tailwindlabs/tailwindcss.com/blob/main/src/docs/responsive-design.mdx — variantes arbitrarias `max-[…]` y rangos estrictos `<`.
- https://github.com/tailwindlabs/tailwindcss.com/blob/main/src/docs/upgrade-guide.mdx — modificador `!` al final en v4.

Respuestas guardadas en `implementation/docs-library.log` y `implementation/docs-tailwind.log`.

## Verificación y evidencia

Raíz de evidencia: `.factory/shots/sprint10-responsive/implementation/`. El resultado completo y el listado de archivos están en `result.json`. Resultado final: 3940 pruebas en verde; focused 35/35; typecheck, diff-check, cinco estados UI y compilaciones reales aprobados. Bundle inicial 637981/675840 bytes gzip (base 636774; no se elevó el límite).

- Rojo inicial: `red.log`, import del nuevo módulo inexistente; después se ejecutaron tests de comportamiento verde sobre cascada, límites, reset, precedencia, copy/move/repair y conflictos.
- `focused.log`: modelo, exportación, RPC/DocStore real y regresiones de grupos/overflow. Importación estricta, persistencia, undo/redo y rechazo atómico por read-only/zonas/grupo/documento.
- `typecheck.log`, `suite.log`, `bundle.log`, `react-export.log`, `diff-check.log`: resultados finales, incluidos tests de arquitectura y compilación real de exportaciones existentes.
- `ui-shots.log` y `report.json`: configuración/edición por WS, perfiles y resize sin ops, cascada, reset, undo/redo y borrador en conflicto. Fixtures/servidores/Chrome/documentos privados con `--blank-docs`.
- `export-geometry.json`: DOM/geometría y estilos medidos de HTML/CSS, React/Tailwind y HTML/Tailwind a 1440, 1024, 1023, 900, 768, 767 y 390 px; también cajas iframe de 1023.5 y 767.5 px. Chromium cuantiza el viewport del iframe: se registran `viewportWidth`, `tablet` y `mobile` efectivos; no se confunde el ancho fraccionario de la caja con un viewport fraccionario nativo. Los tests puros comprueban 1023.99/767.99 y la equivalencia de los rangos CSS/Tailwind no deja huecos.
- `export-{css,react,tailwind}-{ancho}.png`: 21 capturas de exportación. `exports/` contiene fixture, fuentes de proyectos, distribuciones Vite y CSS compilado. Los tres formatos coinciden en las medidas comprobadas, sin overflow horizontal en el fixture. Incluye dos instancias, texto con wrap/truncado, imagen/fit, capas de pintura e iconos Lucide/Material/Phosphor.
- `wip-preserved.json`: hashes de TASKS y los dos informes Sprint 8 iguales al baseline. No se tocaron documentos/adjuntos reales.

Un primer run paralelo de la suite encontró una expectativa de GROUP_KEYS que requería incluir breakpoints, una lectura CSS atrapada por la guardia sintáctica de overflow y un test temporal de librerías que excedió 50 ms bajo carga. Se actualizó la expectativa del contrato, se centralizó la expansión CSS en style.ts y se repitió la suite sin builds concurrentes. No se relajaron reglas ni umbrales. Los resultados finales están en los logs.

## Reproducción y QA del integrador

1. `npm run typecheck` y `npm test`.
2. `npx tsx scripts/check-react-export.ts`.
3. `npx tsx scripts/check-responsive-export.ts .factory/shots/sprint10-responsive/implementation/exports` compila React y HTML/Tailwind con tsc+Vite+Tailwind v4 reales y exporta HTML/CSS.
4. `npx tsx scripts/ui-shots.ts --blank-docs --states responsive-editor,responsive-export,states-editor-player,prototype-editor-player,motion-editor --out .factory/shots/sprint10-responsive/implementation --port 4596` reproduce UI y geometría con servidores privados.
5. `npx tsx scripts/check-bundle.ts --json`; no elevar el cap 675840 bytes gzip.
6. Para Preview independiente, usar el fixture guardado en un servidor/documentos privados; habilitar un frame raíz, editar Desktop/Tablet/Móvil, inspeccionar herencia y reset, luego cambiar ancho sin ops y revisar selección/cámara al salir. Probar una instancia y un hijo interno por separado; cambiar el componente sin contaminar la otra instancia. Revisar CSS/TSX compilados y la selección/página exportada. La revisión Astra pertenece al padre.

UNRUN: Preview independiente del padre, revisión Astra y aceptación Electron empaquetado/Safari/Firefox. No se reintentaron PowerPoint, segunda pantalla ni permisos de Accesibilidad. Ninguna prueba Chromium acredita esas plataformas ni dispensa sus pendientes.
