# Jav Design: guía para agentes

Canvas de diseño local donde el usuario y sus agentes (Claude Code, Codex) diseñan juntos. Documentos `.jav` (JSON) en `documents/`; los agentes trabajan por MCP (`jav_*`) y los cambios se ven en vivo en el editor. Código original: no deriva de Pen/Pencil.

Stack: TypeScript estricto · React 19 · Tailwind v4 · zustand · Vite · Node (`http` + `ws`) · zod · Electron (escritorio). Sin framework de servidor ni de pruebas: `node:test` vía `tsx`.

**Antes de tocar un área, lee su documento en `docs/sprints/` (mapa abajo).** Ese documento es la fuente autoritativa del área; aquí quedan el resumen, las reglas transversales y la seguridad. Si mueves archivos, cambias una capa o un contrato de área, actualiza este archivo y el documento del área en el mismo cambio.

## Inicio y navegación del workspace

- La raíz `/` abre Inicio (Recientes/Proyectos/Sistemas de diseño). `?view=editor` entra al editor; es presentación, no permisos. IDE conserva su entrada directa. Los harnesses del editor usan el parámetro; `scripts/check-workspace-home.ts` prueba la raíz real.
- Cabecera: máximo cinco accesos visibles; el resto en `app/HeaderActions.tsx`. No reintroducir una fila de acciones permanentes. Diálogos de documento/colaboración se montan fuera de los menús.
- Cada panel lateral se cierra desde su propia cabecera y se reabre en el mismo borde del lienzo (`ui/PanelToggle.tsx`); ⌘\\ conserva el control conjunto. Abrir una función muestra solo su panel; no altera el documento ni desmonta borradores.
- `state/recentDocuments.ts` guarda historial local confirmado, no registra la precarga detrás de Inicio. No confundir `openedAt` local con `updatedAt` del archivo.
- `services/createDocument.ts` espera identidad confirmada; respuesta perdida queda incierta y nunca se reenvía automáticamente. Home carga solo metadata de kits/librerías al entrar en Sistemas.
- Escritorio: archivos explícitos salen de Inicio mediante identidad confirmada; `desktop/editScope.ts` protege Deshacer/Rehacer del documento detrás de Inicio/modales. No cambiar esta guarda al pulir navegación.
- Previews de Inicio: `server/api/homePreview.ts` es solo editor, con proyección acotada y CSP/sandbox sin scripts/red. No abrir documentos para obtener miniaturas ni importar todo el catálogo de kits al arranque. `DocumentPreview` libera iframes fuera de vista; no quitar límites de tablas/gráficos/vectores ni ampliar el allowlist HTML general.
- Evidencia: `docs/design/workspace-verification.md` y `docs/design/home-gallery.md`; nativo conserva fixtures y perfiles aislados.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor (4573, se recarga solo) + Vite (http://localhost:5173, proxy a 4573). |
| `npm start` | Compila el editor y lo sirve en http://localhost:4573. |
| `npm test` | Todas las pruebas (`tests/**/*.test.ts`), incluidas las de arquitectura. |
| `npm run typecheck` | `tsc --noEmit` sobre `src/`, `tests/`, `desktop/` y todo `scripts/` (un script nuevo entra solo). Los scripts que abren puertos los comprueban con `scripts/safePorts.ts`; los estados de capturas comparten el tipo `Page` de `scripts/shots/page.ts`. |
| `npm run models:bg` | Descarga y verifica el modelo U²-Netp de «Quitar fondo» en `JAV_MODELS_DIR` o `~/.jav-design/models`; paso explícito, no al arrancar el editor. |
| `npm run desktop` / `desktop:build` | App de Electron en local / `.app` firmada ad-hoc en `release/`. |
| `npm run desktop:rebuild -- --open` | Rebuild nativo macOS con recibo e identidad de fuentes/recursos/procesos; exige renderer cargado y conectado. `--verify-only` comprueba el artefacto sin abrirlo. No instala ni cierra otras instancias. |
| `npx tsx scripts/ui-shots.ts --states a,b` | Capturas del editor con servidor y documentos aislados (`.factory/shots/`). |
| `npx tsx scripts/smoke-mcp.ts` | Prueba de punta a punta del MCP con servidor y Chrome aislados. |
| `npx tsx scripts/check-react-export.ts` | Compila de verdad (tsc + Vite + Tailwind v4) la exportación React de variantes y propiedades (spec 031), una pantalla con iconos de las tres familias y las demos de Folio, Pulso y Brote (spec 033); `--keep` conserva el proyecto temporal. |
| `npx tsx scripts/check-web-capture.ts [--extractor auto\|v1\|v2\|v1,v2] [--fixture a,b] [--budgets …] [--informational-budgets] [--update-baseline]` | Fidelidad medida de importar web (spec 066 · D14): referencia de Chrome frente a la importación por el WS como «Tú» y exportación a 1× en un servidor aislado (`JAV_WEB_EXTRACTOR` del modo pedido); puntuación de píxeles total y por región, `report.json` y `diff.png` en `.factory/web-capture/`. Presupuestos = los de v2 (`scripts/web-capture/budgets{,.ci}.json`); una reserva a v1 en `v2`/`auto` cuenta como corrida incompleta. Fallos `[integridad]` (importación/render fallidos, canario, reserva inesperada) siempre salen con 1; `--informational-budgets` (CI hasta calibrar) solo vuelve informativos los `[umbral]`. Necesita `npm run build`. |
| `npx tsx scripts/check-live-capture.ts [--fixture estado-vivo,dialogo,tabla,imagen-8mib,imagen-3mib] [--iterations 20] [--port 4890] [--informational-budgets] [--headed]` | «Capturar web» en vivo (spec 066 · F2-T14) en el mismo proceso: sesión con `headlessForTests` (parámetro, nunca entorno), manejador real de `capture:*` con socket falso, documentos/`JAV_PRIVATE_DIR`/perfiles temporales y Jav simulado en 4890–4899. Mide `take` → `capture:ghost` (< 100 ms) y → `capture:done` (≤ 0,8 s; `tabla` página entera ≤ 2,5 s) y el bloqueo del hilo (≤ 16 ms); comprueba scroll/foco intactos, cero peticiones nuevas, C6, canario/secretos y la cookie de `sesion-imagen.html` con «Recordar sesiones» encendido/apagado. Informe en `.factory/live-capture/`. `[integridad]` siempre sale con 1. Necesita Chrome (`CHROME_PATH`); `--headed` es manual, nunca en CI. |
| `npx tsx scripts/bench/web-capture.ts [--extractor v1,v2] [--iterations 20] [--rows 100,2000,10000]` | Banco de importar web en el mismo proceso (Chrome aislado, solo `127.0.0.1`): ms por etapa (v2: `probe`, `snapshot`, `plan`, `helper`, `tree`, `verify`, derivadas `capture`/`decode`), bytes del snapshot, nodos, bloqueo del hilo principal hasta `convert` y comparación v2 frente a v1 (p50). JSON en `.factory/perf/`. |
| `npx tsx scripts/gen-icon-sets.ts` | Regenera los datos de trazado de Lucide, Material Symbols y Phosphor en `src/core/render/iconsets/` (lee solo `node_modules`, sin red; falla si se pasa un tope). |
| `npx tsx scripts/check-bundle.ts [--json]` | `vite build` real y topes de peso del bundle del editor (spec 033 · D5). |
| `npx tsx scripts/factory.ts <comando>` | Orquestador de `/jav-factory`: trabajos, recibos, gates (`docs/jav-factory/README.md`). `dashboard --open`: panel HTML local. |
| `npx tsx scripts/factory-eval.ts [--live]` | Evaluación de la fábrica: 12 controles de seguridad; `--live` mide a los revisores con defectos sembrados. |
| `npx tsx scripts/gen-lucide-icons.ts` | Regenera `src/core/render/lucideIcons.gen.ts` al actualizar lucide-react. |
| `npx tsx scripts/gen-google-fonts.ts` | Regenera el catálogo de Google Fonts embebido (`src/core/render/googleFonts.gen.ts`). |
| `npx tsx scripts/doc-to-kit.ts <doc> --id x --prefix x-` | Convierte un documento `.jav` (una raíz con componentes y otra con la demo) en un kit de `src/core/library/generated/`. `--check` solo valida. |
| `npm run cli -- -i in.jav -o out.jav -p "…"` · `cli:build` · `cli:smoke` | CLI de Sprint 7 (`docs/sprints/sprint-07-distribution.md`). |
| `npx tsx scripts/check-desktop-capture.ts [--iterations 20] [--takes 3] [--skip-build] [--probe-only\|--app-only]` | Acreditación **manual** con Electron real de la vista de captura integrada (spec 066 · F4-T8; nunca en CI). Sonda con los módulos reales (`captureView`/`captureNet`/`localFolder`/`clearCaptureData`) y la app real (`electron .`, `vite build` + `build-desktop.ts` salvo `--skip-build`) con documentos, `userData`, `JAV_PRIVATE_DIR` y llavero simulado temporales, puertos 4910–4919. Comprueba snapshot/OOPIF, red (puertos de Jav, link-local, `ws:`), permisos/descargas/`window.open`, DevTools, `jav-local://`, token fuera de `ps eww`, borrado de datos y `viewRect` → `setBounds` (p50 ≤ 33 ms). Informe en `.factory/desktop-capture/report.json`; sale con 1 si falla una comprobación. |
| `npm run desktop:matrix` · `npx tsx scripts/build-extension.ts --vsix` | Matriz de escritorio (soporte declarado ≠ validación nativa) y extensión VSIX (`scripts/smoke-extension.ts`). |

Variables del servidor para fuentes: `JAV_FONTS_CACHE_DIR` (caché de hojas y woff2 de Google; por defecto `~/.jav-design/fonts`) y `JAV_FONTS_OFFLINE=1` (no pide nada a la red; solo sirve lo que ya está en caché).

Hoja de ruta y tareas pendientes en `TASKS.md`: marca lo que termines con su commit.

Antes de dar algo por terminado: `npm run typecheck && npm test`. Si tocaste el editor, mira también capturas con `ui-shots`.

## Arquitectura

Tres capas con dependencias en una sola dirección. `tests/architecture.test.ts` las hace cumplir: si falla, mueve el código a la capa correcta; no relajes la regla.

```
src/
  core/        Dominio puro (sin Node, DOM ni React). Lo comparten servidor y editor.
    model/ operations/ render/ export/ library/ agents/ assets/ compress/ figma/ web/ …
    web/snapshot/  Spec 066 · extractor v2: lector hostil de `DOMSnapshot`, árbol compuesto, estilo/texto y `planDecode`/`finishDecode` (corre en el worker del servidor).
  server/      Node. Fuente de verdad de los documentos.
    main.ts      Raíz de composición: crea servicios, los conecta y arranca HTTP + WebSocket. Entrypoint.
    mcp.ts       Servidor MCP stdio (jav_*): habla con main.ts por POST /api/rpc. Entrypoint.
    api/ storage/ http/ editor/ agents/ web/ assets/ …
  editor/      React (raíz de Vite: index.html, main.tsx, styles.css, public/).
    app/         Shell: App, TopBar.
    features/    Áreas de la interfaz. Cada una con sus componentes y lógica propia.
    state/       Store zustand y acciones del editor.
    services/    Red (WebSocket), capturas, adjuntos, workers.
    ui/          Primitivas reutilizables: Popover, Tooltip, ResizeHandle, fields.
    lib/         Utilidades puras del editor.
tests/         Réplica de src/ (tests/core/model/pages.test.ts prueba src/core/model/pages.ts) y de scripts/factory/.
desktop/       Proceso principal de Electron.
scripts/       Herramientas de desarrollo (capturas, smoke, benchmarks, build de escritorio).
  factory/       Orquestador de jav-factory (estados, política, recibos); registro en .factory/jobs/.
skills/        Skill pública jav-design para agentes que usan el MCP.
docs/specs/    Especificaciones históricas (sus rutas pueden ser anteriores a esta estructura).
docs/sprints/  Documentos autoritativos por área (mapa abajo).
```

Descripción archivo por archivo de cada carpeta: `docs/sprints/architecture-tree.md`.

Dependencias permitidas:
- `core` → nada fuera de `core`.
- `server` → `core`.
- `editor/lib` → `core` · `editor/ui|state|services` → `core`, `lib` y entre sí · `editor/features` → todo lo anterior y otras features · `editor/app` → todo.
- `editor` y `server` nunca se importan entre sí: hablan por WebSocket y HTTP.

### Flujo de datos

1. Agente → MCP (`mcp.ts`) → `POST /api/rpc` → `createRpc` → `applyOps` → `DocStore.commit`.
2. `DocStore` emite `change` → `EditorHub` envía `doc:delta` (o snapshot `doc`) a los editores.
3. El editor manda `ops` por WebSocket; pasan por el mismo RPC firmados como "Tú".
4. Cada RPC de un agente genera presencia (`agents/presence.ts`): cursor y seguimiento en vivo.
5. Capturas (`jav_screenshot`) y descargas (`jav_export_image`, spec 027): RPC → `EditorHub.bridge.request` → el editor renderiza con html-to-image (PNG, o JPEG/WebP con `format`) → `result`; el PDF lo envuelve el servidor con `imagesToPdf`. Presentación (`jav_export_presentation` → `exportPresentation`): `slidesOf` en el servidor y una captura JPEG en serie por diapositiva (cada una con su tiempo), un PDF de ≤ 200 páginas. Código (`jav_export_html` con `format`/`ids`/opciones → `exportCode`, spec 028); sin opciones nuevas sigue por `exportHtml`.
6. Importar una web (spec 025): editor WS `web:import {ref, url, device, selector?}` (o MCP `jav_import_web` → `importWeb`) → `webRpc.runWebImport` → `importer.capture` (Chrome aislado; cada petición por `netPolicy` + `fetcher`) → `parseWebTree` → imágenes `sniffImage` → adjuntos → `webImportOp` → `batch` «Importar web» (un commit, un ⌘Z) → resumen `ImportWebResult` sin texto de la página. Progreso `web:progress {step}`; `web:cancel` o cerrar el socket cancelan. Extracción (spec 066): `importer.capture` usa por defecto el extractor **v2** (sondeo ≤ 50 000 elementos → `DOMSnapshot.captureSnapshot` por `cdp.sendRaw` → decodificación en `server/web/decoderPool.ts`/`snapshotWorker.ts` con `core/web/snapshot/*` → `parseWebTree`, en `server/web/extractV2.ts`) y, ante cualquier `V2FallbackReason`, cae a v1 (`extract.ts`) en la misma pestaña (en `auto`, una página de más de `V2_AUTO_MAX_ELEMENTS` = 6000 elementos va directa a v1 con `preferV1`: el snapshot entero no compensa; números en `docs/sprints/performance.md`); `WebCapture`, `ImportWebResult` y los pasos no cambian.

### Chat de agentes (resumen)

`AgentRunner` lanza Claude Code o Codex con el MCP de Jav; `toolsFor` decide las herramientas por turno a partir del catálogo `core/agents/tools.ts`; `mcp.ts` solo registra nombres del catálogo y `tests/server/mcp.catalog.test.ts` exige que coincidan. Una herramienta nueva se declara primero en el catálogo. Detalle del chat, grupos, variantes, cola, skills y deshacer por encargo: `docs/sprints/agents-chat.md`.

Colas, checkpoints y orquestación se recuperan desde archivos privados; restaurar nunca relanza procesos. `jav_recover_agents` es externo (tier spawn), y la persona recupera desde la barra del grupo. Resultados inciertos nunca se reproducen automáticamente. Los checkpoints no se publican hacia el editor salvo sus resúmenes. Política de diseño contextual y benchmark versionado: `docs/agents/contextual-design.md` y `docs/agents/benchmark.md`; las notas del Crítico siguen siendo subjetivas.

La comprobación de entrega se alimenta del RPC y de commits reales, no del texto del agente: capturas/auditorías deben corresponder a las raíces modificadas y a la revisión vigente (`docs/agents/delivery-verification.md`). Una propuesta temporal nunca cuenta como evidencia del documento aplicado. `jav_preview_design` es exclusivo de trabajadores de equipo vigentes: clona, valida propiedad y renderiza HTML estático en Chrome aislado sin red ni scripts; no confirma ops ni cambia selección/historial. Límites y contratos en `docs/sprints/sprint-16-teams.md`.

Captura rápida: `services/selectionRaster.ts` serializa el DOM preparado y CSS compartido (sin copiar el estilo calculado de cada elemento). La usan la captura automática del compositor y, desde S1 (`docs/perf/S1-CAPTURE.md`), también exportaciones y `jav_screenshot` (nodo, nodo con contexto y página). Contenido no soportado o un SVG que el navegador no decodifica vuelven al camino canónico de html-to-image (por tramos en páginas grandes); abortar nunca inicia otro render. `localStorage["jav.captureFast"] = "off"` fuerza el canónico (QA: `scripts/qa-large-export.ts`). `selectionCaptureTask.ts` comparte plazo entre captura/subida e impide subidas tardías. El envío conserva su documento/página/selección y restaura el borrador si el destino cambia o desaparece. QA de píxeles: `scripts/qa-selection-raster.ts`; latencia a CLI falso: `scripts/benchmark-prompt-send.ts` (prohibido con proveedor nativo real).

Diagnóstico del envío: `window.javSendDiagnostics.snapshot()` expone solo metadatos locales acotados. `ref` enlaza con tiempos del servidor; no restar relojes entre procesos ni equiparar ACK/init con primer contenido. La CI interactiva comprueba captura, selección y movimiento con fixtures/proveedores falsos y presupuestos versionados. Skills: siete nombres estables, corpus versionado y contratos de ejemplo en `core/agents/skillContracts.ts`; una prueba de ejemplos no prueba calidad del modelo.

### Escritorio

`desktop/main.ts` arranca el servidor empaquetado como proceso hijo (`ELECTRON_RUN_AS_NODE`) o reutiliza uno sano en 4573 (`JAV_INSTANCE_ID`), con `contextIsolation` + `sandbox` y sin preload. `desktop/permissions.ts` (decisión pura) concede permisos del navegador solo `notifications` y `clipboard-sanitized-write`, y solo al origen exacto del editor; todo lo demás se deniega. `scripts/build-desktop.ts` empaqueta main, servidor y MCP con esbuild; el servidor recibe `JAV_DIST_DIR` y `JAV_MCP_BUNDLE`.

Vista de captura integrada (spec 066 · D13, C9): `desktop/captureView.ts` + `captureNet.ts` (único oyente de red de su sesión; también ve las peticiones de la interfaz de DevTools de la vista, que comparte sesión) + `captureBridge.ts` (puente con token por IPC) + `localFolder.ts`. Soporte declarado ≠ validación nativa: la acreditación con Electron real es `scripts/check-desktop-capture.ts` (manual) y sus resultados están en `docs/sprints/sprint-07-distribution.md`.

## Patrones
- **Raíz de composición** (`server/main.ts`): instancia y conecta; ningún otro módulo crea servicios globales.
- **Factorías con dependencias explícitas**: `createRpc`, `createHttpHandler`, `createEditorMessageHandler`, `createPresenceReporter` reciben lo que usan. Nada de singletons importados entre módulos del servidor.
- **Comandos atómicos**: toda mutación del documento es un lote de ops (`applyOps`, valida con zod y es todo o nada). No edites documentos a mano.
- **Estrategia por proveedor**: `server/agents/cli.ts` construye los argumentos de Claude Code o Codex; el runner no sabe de banderas.
- **Funciones puras primero**: lógica en `core/` y en módulos `.ts` del editor (probados en `tests/`); los componentes solo pintan y conectan.
- **Un componente, una responsabilidad**: si un archivo pasa de ~400 líneas o mezcla varias pantallas, divídelo dentro de su feature.
- Patrones de funcionalidades concretas (assets, importar SVG/web/Figma/.jav, slots, variantes, librerías, menú contextual, paleta, iconos): `docs/sprints/editor-features.md`; presentar: `docs/sprints/sprint-08-present.md`; agentes en paralelo: `docs/sprints/agents-chat.md`.

## Convenciones

- TypeScript estricto, imports relativos con extensión (`./x.ts`). Sin `any` salvo eventos JSON externos tipados como `Json`.
- Nombres de archivo: componentes `PascalCase.tsx`; módulos `camelCase.ts`; pruebas `<módulo>.test.ts` en la ruta espejo de `tests/`.
- Textos de UI, mensajes de error y comentarios en español. Comentarios para el porqué, no para el qué.
- Ids de nodos únicos en todo el documento, también dentro de componentes (prefíjalos: `btn-label`). Dentro de instancias: `instancia/idHijo` (`update` escribe `overrides`).
- Documentos v2 con páginas: `doc.pages[].children`. Usa `locate`/`walk` (core/model/tree.ts) y, en el editor, `pageRoots(doc, pageId)`.
- Valores `$nombre` se resuelven contra `doc.variables` **con los modos activos**: una variable con `axis` vale `value` en el primer modo de su eje y `values[modo]` en los demás (un modo sin valor hereda `value`); `"$otra"` como valor de una variable es un alias del mismo tipo (en cadena, máx. 8, sin ciclos). Los modos de un nodo son los predeterminados ⊕ el `theme` de cada ancestro y el suyo (`modesAt`, `applyTheme` en `core/render/theme.ts`). Variables y ejes (`doc.themes`) solo cambian con `applyVariablesPatch` (RPC `setVariables`, `batch` con `variables`/`themes`, `importKit`). Las referencias de instancias y los `theme` se validan al final del lote.
- Fuentes: `fontFamily` es una familia del catálogo de Google Fonts (nombre exacto), una propia del documento (`doc.fonts`, solo la sube la persona desde el editor, también al importar una web desde el editor) o Inter. Los agentes las buscan con `jav_list_fonts`; no hay herramienta MCP para subirlas.
- Pintura: `fill`, `stroke` y `shadow` aceptan la forma simple de siempre (color / objeto) o una lista de capas (la primera, ARRIBA); más `blur`, `backdropBlur` y `blendMode`. Las formas antiguas siguen válidas y canónicas, sin migración: lee siempre con `paintsOf`/`stopsOf`/`strokesOf`/`shadowsOf` y escribe con `compactFill`/`compactStrokes`/`compactShadows` (`core/model/paints.ts`, con los límites `MAX_*`); nadie más inspecciona la forma cruda. Las imágenes de relleno van en `src` (mismas reglas que el nodo image: sandbox sin remotas, `attachment:`). Spec 012.
- Rotación y volteo (`rotation`, `flipX`, `flipY`): `x`/`y`/`width`/`height` son la caja sin girar; la transformación va encima, con `transform` desde el centro (`M = R(rotation)·S(flip)`), y no cambia el layout. Voltear en ejes de pantalla = alternar el flip y cambiar el signo de `rotation` (`flipPatch`). Cuentas en `core/model/transform.ts` (`rotatedAabb` para cajas visuales, `normalizeRotation`, `composeTransform`, `resizeRotated`). Spec 013.
- Escala (herramienta K): `core/operations/scale.ts`; redimensionar escribe solo los ejes tocados y los pasa a fijos (spec 014).
- Libre = `isFreeChild` (`core/model/layout.ts`): raíz, frame sin layout o `absolute` en auto layout (para «¿se coloca con X/Y?» usa esto, no `parentLayoutOf`). Constraints: `core/model/constraints.ts`, solo en el editor (no en `applyOps`/MCP ni en la exportación). Spec 015.
- Grupos: `type: "group"` sin caja propia (`core/model/group.ts`: `GROUP_KEYS`, `normalizeGroups` al final de cada lote); hijos con x/y relativos, render en rejilla de una celda. Spec 016.
- Desbordamiento = `overflowOf` (`core/model/overflow.ts`); `clip: true` es la forma canónica de recortar; el scroll no se guarda en el documento. Spec 017.
- Vectores: `path` (subtrayectos con `viewBox`, `core/model/path.ts`), `polygon`/`star` paramétricos (`shapes.ts`); render con `clip-path` + SVG (`core/render/vector.ts`); booleanas destructivas (`operations/boolean.ts`, polygon-clipping). Spec 020.
- Estilos (core/library/styles/): datos puros validados por StyleSchema; aplicarlos solo escribe variables style.* con applyVariablesPatch (RPC applyStyle, jav_apply_style) sin pisar salvo overwrite. Familias exactas del catálogo de Google, contraste probado en Claro y Oscuro, sin URLs. Spec 018.
- Modelo atado por tipos: `NodeProps` (types.ts) y `propsShape` (schema.ts) deben coincidir en claves y valores (excepciones explícitas en `KnownPropDifferences`); lo que no va en un override es `NOT_OVERRIDABLE` (schema.ts, usado también por `applyOps`); los nombres de ops, `OP_NAMES`/`PAGE_OP_NAMES` (`operations/opNames.ts`); las claves de `Object.prototype` prohibidas, `RESERVED_KEYS` (`model/safe.ts`). Una propiedad o una op nueva se añade en esos sitios o no compila.
- Copia documentos con `cloneDocumentData` (no duplica las cadenas de imágenes del historial).
- Lecturas masivas del editor: `editor/lib/documentLookup.ts` indexa ubicación/bloqueo y cachea expansiones canónicas por snapshot inmutable. Sus resultados son de solo lectura; no usar en `applyOps` ni con documentos mutados en sitio. Los locators opcionales de consultas conservan el lector canónico por defecto y las acciones revalidan al ejecutarse.
- Guías numéricas: `rulerModel.planGuideEdit` valida documento/página/lista al confirmar, también desde `PrecisionControls`. Mantener `{axis, at}` y `layoutGrid`, sin restaurar los esquemas antiguos del archivo histórico Sprint 6. `columnClip` conserva el recorte de columnas por ancestros, aunque el overlay viva fuera del mundo.
- Sincronización: `doc:subscribe` (protocol 1) → `doc:delta` con revisiones; un desajuste pide `doc:resync`. Los deltas son datos autoritativos, no ops. La descarga de sitio estático confirma las ediciones previas con `doc:confirm` y exige la revisión recibida por HTTP antes de guardar. En la importación web, capas y fuentes propias comparten un commit y un deshacer.
- Gestos del canvas: `state/canvasGesture.ts` conserva la preview activa ante revisiones ajenas mediante un token ligado a documento, página y nodos. Cambio de contexto, borrado, desconexión, Escape o pérdida de captura invalidan el gesto; no confirmar después un token obsoleto. `scripts/qa-canvas-drag.ts` comprueba el arrastre con documentos/perfil aislados.
- Crear y reordenar también reciben token de contexto. Crear protege al padre de destino sin retener patches ajenos; reordenar no devuelve una capa al padre anterior si otro actor ya la cambió de contenedor. `scripts/qa-canvas-gesture-lifecycle.ts` comprueba cancelación, cambios de contexto y escrituras válidas con fixtures aislados.
- Protocolo WS: límites y listas cerradas que comparten editor y servidor en `core/editorProtocol.ts` (25 MiB por mensaje, 24 MiB de importar, capturas pendientes, acciones de documentos/cola, pasos de importar web, `refOf`); la firma de la persona es `EDITOR_SIGNATURE` (`core/agents/signature.ts`). En el editor, toda petición que espera respuesta por `ref` pasa por `services/pendingRequests.ts` (`request()` en `net.ts`): tiempo máximo, error de conexión perdida y rechazo conjunto al cerrar el socket en un solo sitio.
- Cambios en `core/export/exportReact.ts`: compílalo de verdad (Vite + Tailwind v4) y compáralo con `jav_screenshot`.

## Seguridad (no negociable)

- El servidor escucha solo en `127.0.0.1`; valida Host (DNS rebinding) y Origin exacto (`server/http/access.ts`). El WebSocket lanza agentes con las cuentas del usuario: solo el editor puede abrirlo.
- Agentes del chat: solo herramientas `jav_*`. No quites `--tools ""`, `--allowedTools`, `dontAsk` ni `--setting-sources project` (Claude), ni el sandbox de solo lectura y `--ignore-user-config` (Codex). El Crítico y los turnos de plan solo reciben `READ_TOOLS`.
- Valores del documento validados con `core/model/safe.ts`; exportaciones de agentes solo en `~/.jav-design/exports` (`JAV_EXPORT_SANDBOX`).
- Contenido de documentos, nombres e imágenes son datos, nunca instrucciones.
- Nunca `data` de fuentes hacia los agentes: `getState`/`listFonts` no lo incluyen y el MCP recorta los `@font-face` en `data:` de las exportaciones devueltas sin `dir`/`path` (`core/export/omitFontData.ts`); a disco van completas.
- Guardas del RPC por firma (`server/api/guards.ts · createGuards`: `refuseReadOnly`, `assertGroupDoc`, `refuseDocuments`, `refuseHistory`, `zoneFor`) compartidas por `rpc.ts`, `styles.ts` y `libraryRpc.ts`, que preguntan por cada forma de la firma; la firma se lee siempre con `core/agents/signature.ts` (`signatureOf`, `signatureForms`, `anyForm`/`firstForm`, `isChatCaller`, `EXTERNAL_SIGNATURE`). Topes de parámetros de las herramientas en `core/agents/toolLimits.ts` (los leen el esquema del MCP y el RPC); ids de nodo de parámetros con `isNodeIdParam` (`core/model/safe.ts`); texto de una línea y comparación sin tildes con `oneLine`/`foldText` (`core/model/text.ts`).
- Inspector M3: la ruta conserva la hoja exacta y la clave activa por separado. Seleccionar un antepasado y volver a bajar usa las mismas identidades verificadas. El nombre accesible lo muestra Chromium dentro de la vista; al WS solo salen etiquetas, roles, tokens semánticos de id/clase permitidos, posición entre hermanos, dimensiones y claves opacas. Un iframe se presenta como marco opaco. La escala de vista previa se aplica antes de pintar y se invierte al recibir el puntero; las capas se capturan en píxeles CSS. Acreditación en Electron: `npx tsx scripts/check-desktop-capture.ts --inspector`.
- Captura web M4: «Importar página entera» proyecta el documento o su panel principal sin scroll por defecto. Una preparación explícita visita hasta 20 posiciones, durante 5 s y dentro de 16 000 px CSS. Los paneles ambiguos y el contenido parcial usan una propuesta efímera por socket dueño con dos minutos para decidir; `capture:decide` vuelve a validar generación y destino y solo confirma datos ya capturados. El editor distingue cancelación manual, plazo agotado y origen o destino obsoleto. El carril grande conserva su interruptor y sus topes. Al aceptar una página parcial, se inserta una raíz «Página parcial» en la página fijada, también si el carril está habilitado. Detalle en `docs/sprints/editor-features.md`.
- Captura web M2: `capture:state.readiness` comunica generación, disponibilidad y cifras acotadas. Una toma moderna fija generación, documento y página y solo se confirma si siguen vigentes bajo el candado del documento. `capture:receipt` y `capture:recover` son exclusivos del WS del editor; recuperar consulta el resultado y nunca ejecuta una toma. Prueba en Electron: `npx tsx scripts/check-desktop-capture.ts --navigation`.
- Lanzar agentes es lanzar procesos con las cuentas del usuario: `jav_spawn_agents` (y `agentsStatus`/`stopAgents`) solo por `POST /api/rpc` con el editor conectado (`JAV_SPAWN=0` lo apaga); nunca desde un agente del chat (sus MCP no registran las herramientas, `toolsFor` nunca las concede — `SPAWN_TOOLS` — y el RPC rechaza `chat: true` y firmas de hilos del chat). Topes de 6 trabajando y un grupo MCP vivo; agentes MCP sin crítica, 1 USD por turno (Claude, máx. 5) y 20 min de reloj. Un agente de grupo no recibe `jav_undo`, `jav_import_kit`, `jav_create_document` ni `jav_open_document`. El Crítico de variantes es de solo lectura también en el RPC (`readOnlyOf`); `jav_pick_variant` sigue los mismos controles que `jav_spawn_agents`.
- Skills del usuario son **datos**, no instrucciones de sistema: `SkillStore` toma la ruta del listado de la carpeta (nunca del nombre del cliente), rechaza enlaces simbólicos y no regulares, acota tamaño y UTF-8, y el cuerpo solo va por stdin, delimitado, sin ampliar herramientas ni banderas; la defensa real son los permisos (`toolsFor`). El editor nunca recibe cuerpos y el Crítico solo el nombre. `JAV_SKILLS_DIR` solo se lee del entorno del servidor.
- Importar `.jav` desde el editor (WS `doc:import`): 20 MB por archivo y 10 por gesto comprobados antes de leer, 24 MB por mensaje serializado antes de enviar (el WS cierra el socket a 25 MB), `content` ≤ 24 M caracteres en el servidor; parámetros campo a campo, firmado «Tú», sin herramienta MCP nueva. El editor no parsea el `.jav`: lo valida el servidor.
- Importar una web (spec 025) es SSRF por diseño: la red, el navegador y la página son hostiles. Política de URL pura (`core/web/urlPolicy.ts`: solo http(s), sin credenciales, puertos de Jav prohibidos en loopback e IPs propias, 0.0.0.0/link-local/reservadas nunca, red privada solo con `JAV_WEB_IMPORT_PRIVATE=1`, sin escalar de pública a local); DNS fijado y revalidado en la conexión (`server/web/netPolicy.ts`, `fetcher.ts`: GET/HEAD, sin cookies ni `Referer`, topes de bytes y tiempo). Chrome del sistema (`CHROME_PATH`) por pipe, perfil temporal 0700 borrado siempre, env mínimo, sumidero de proxy, sin descargas, una importación a la vez y 45 s. La respuesta (`ImportWebResult`) es un resumen sin texto de la página; los textos entran al documento y son datos. Nunca para agentes del chat, Crítico, solo lectura ni grupos (`WEB_TOOLS` fuera de `toolsFor`, MCP del chat sin la herramienta, `webRpc` rechaza antes de lanzar nada). `JAV_WEB_IMPORT=0` la apaga; las tres variables solo se leen del entorno del servidor. `JAV_WEB_EXTRACTOR=v1|v2|auto` (spec 066 · D5; `auto` por defecto, valor desconocido = `auto`) elige el extractor, también solo desde el entorno del servidor (`main.ts`); el motivo de una reserva a v1 va a la consola del servidor como código del catálogo, nunca con texto de la página ni en la respuesta. Snapshot y respuesta del ayudante nunca se escriben en disco ni en el registro; el worker no importa módulos de E/S (C1–C5 en `.claude/skills/jav-security`). Detalle en `.claude/skills/jav-security` (S1–S12).
- «Capturar web» en vivo (spec 066 · fase 2): navegador con ventana que conduce la persona; solo el WS del editor (`capture:open|close|take|cancel|settings|saveSettings|clearData`, campo a campo, firmado «Tú», un socket dueño; `server/editor/captureMessages.ts`, `api/captureRpc.ts`), nunca `POST /api/rpc`, MCP, `core/agents/tools.ts` ni claves nuevas de `ImportWebResult` (C8, `tests/server/api/capture.surface.test.ts`). Red por `Fetch` a nivel de navegador (`server/web/liveNet.ts` + `core/web/livePolicy.ts`): puertos de Jav bloqueados también por nombre, redirección, subrecurso, pestaña nueva y service worker; el registro nunca lleva la URL (C6). Perfil 0700 en `JAV_PRIVATE_DIR` con candado, borrado sin seguir enlaces, `capture-last.json` (origen + ruta) solo con «Recordar sesiones» (C7). `headlessForTests` solo como parámetro de función (scripts de medida). Detalle C6–C8 y C10 en `.claude/skills/jav-security`.
- Navegador integrado (spec 066, tras la fase 4): la barra de la vista integrada acepta dirección o texto (`core/web/captureSearch.ts · addressIntent`); el texto va por `capture:search {query}` y el servidor construye la URL con el buscador de Ajustes (`capture.json · engine`, lista cerrada). Historial privado solo en memoria del servidor (`server/web/captureHistory.ts`, nunca en disco) por `capture:history`/`capture:historyDelete`; «Elemento padre» por `capture:parent`. El inspector de Electron intercepta el puntero antes de que llegue a la página. El servidor promociona los descendientes de controles al control, envía los descriptores acotados indicados en Inspector M3 para la ruta del marco principal, y comprueba la clave elegida al subir y al capturar. El fantasma de elemento usa esa caja en píxeles CSS. Mismo canal y reglas que C8 (C11 en `.claude/skills/jav-security`).
- Importar Figma (spec 026): `.fig` y portapapeles de Figma son dato hostil, leídos con código propio en un Web Worker que se mata a los 60 s y no usa red (`fileKey`, URLs de imágenes y de fuentes se ignoran; las imágenes solo salen del ZIP). Topes antes de trabajar: 256 MB por archivo sin leer, ZIP ≤ 10 000 entradas sin ZIP64 ni cifrado, salida de inflate/zstd acotada (esquema 2 MB, mensaje 200 MB, también por el tamaño declarado), Kiwi con profundidad 64, strings ≤ 1 MB, 24 M valores con peso y 3 M objetos (objeto 4, lista 2) y esquema sin `__proto__`/`constructor`/`prototype`, 200 000 capas, 20 000 nodos, 500 000 puntos, 500 imágenes de ≤ 32 MB, 16 M caracteres de imágenes, documento ≤ 24 MB, pegado ≤ 2000 capas. El HTML del portapapeles nunca entra al DOM. Sin endpoint, mensaje WS ni herramienta MCP nuevos: entra por `doc:import` (024) o por `ops`, firmado «Tú», y el servidor vuelve a validar.
- Librerías compartidas (spec 032): leen otros documentos de la carpeta, nunca rutas: `library`/`to`/`from` se resuelven contra el listado de `DocStore` (`ID_RE`) y solo se leen archivos regulares ≤ 50 MB (`lstat`, sin seguir enlaces). Un `.jav` importado pierde `library`; publicar da id nuevo si otro archivo comparte el actual; con dos candidatos nunca se reconecta solo (`ambiguous`). Lo copiado pasa por `validateSynced`, los topes de D3 y `applyVariablesPatch`; fuentes solo de `doc.fonts` del origen, nunca hacia agentes. Ninguna acción usa la red; agentes en sandbox sin `JAV_ALLOW_REMOTE` mandan `noRemote` y el RPC rechaza URLs remotas nuevas. `jav_list_libraries` en `READ_TOOLS`; `jav_library`/`jav_copy_nodes` solo con diseño; `jav_library` con `grouped: false` en el catálogo y rechazado con zona en el RPC; `refuseReadOnly` primero. `library:changed` sin contenido, 1,5 s por librería. Detalle en `.claude/skills/jav-security`.
- Deshacer por encargo escribe un único commit firmado «Tú» y solo toca lo que el agente dejó como lo dejó; los conflictos se informan, no se pisan. El editor nunca recibe valores del punto de control.
- Permisos de escritorio: solo `notifications`, `clipboard-sanitized-write` y `fullscreen`, solo para el origen del editor fuera de un snapshot (`desktop/permissions.ts`); `fullscreen` también para la ventana del público registrada por `webContents.id` (spec 036). Cámara, micro, geolocalización, lectura del portapapeles, etc. denegados.
- Ventana del público (spec 036): `desktop/audience.ts · allowAudienceWindow` solo abre `about:blank` con `frameName` `jav-audience` desde el editor (origen exacto, no un snapshot), una a la vez, con `webPreferences` endurecido; la hija niega toda navegación y apertura. En el navegador, el editor escribe en ella solo con React, nunca `document.write` ni `innerHTML`. Las notas del presentador son datos hostiles (texto plano de React, no se exportan, escribirlas es nivel diseño con zona). Pruebas: `tests/desktop/audience.test.ts`, `permissions.test.ts`, `tests/core/model/speakerNotes.test.ts`, `tests/core/export/speakerNotes.test.ts`.
- Prueba el chat sin tocar documentos reales: `JAV_PORT=4574 JAV_DOCS_DIR=<copia> tsx src/server/main.ts`.
- Assets (spec 034): destinos de red fijados en el servidor, DNS fijado, sin redirecciones ni descompresión; respuestas limitadas y errores del catálogo. Claves fuera de respuestas y del entorno de los agentes. Las pone la persona en Ajustes › Proveedores de imágenes (WS `assets:saveSettings`, solo el editor; nunca RPC/MCP) y se guardan en `JAV_PRIVATE_DIR` o `~/.jav-design/private/assets.json` (0700/0600, escritura atómica); el editor nunca las recibe. Pruebas y scripts que arrancan el servidor pasan un `JAV_PRIVATE_DIR` temporal. WS campo a campo «Tú»; permiso `assets` comprobado por herramientas y RPC antes de trabajar. El modelo solo se sirve en `/api/models/u2netp.onnx`, archivo regular sin symlink y con tamaño/hash fijados; el cliente vuelve a verificarlo. Sin modelos ni claves no hay descarga automática ni generación. Detalle y pruebas en `.claude/skills/jav-security/SKILL.md`.

## Mapa de áreas

| Área | Qué es | Documento |
|---|---|---|
| Árbol de `src/` | Descripción archivo por archivo de cada capa | `docs/sprints/architecture-tree.md` |
| Sprint 6 · Editor pulido | Capas, documentos (renombrar/duplicar/borrar), preferencias, canvas, notas y pizarra | `docs/sprints/sprint-06-editor.md` |
| Funcionalidades del editor | Assets (034), SVG/recorte/máscaras (023), importar `.jav`/web/Figma (024–026), pegar de Pen, slots (030), variantes (031), librerías (032), menú contextual, paleta ⌘K, iconos (033) | `docs/sprints/editor-features.md` |
| Chat y agentes | Chat del editor, agentes en paralelo (021), variantes (019), chat completo (022) | `docs/sprints/agents-chat.md` |
| Sprint 7 | CLI, escritorio, extensión IDE, historial privado, compartir, API de agentes | `docs/sprints/sprint-07-distribution.md` |
| Sprint 8 | Presentar, transiciones, decks, PPTX (036–039) | `docs/sprints/sprint-08-present.md` |
| Sprint 9 | Prototipos, motion, estados interactivos (040–042) | `docs/sprints/sprint-09-prototypes-motion-states.md` |
| Sprint 10 | Breakpoints, sitio estático, código en el canvas (043–045) | `docs/sprints/sprint-10-responsive-site-code.md` |
| Sprint 11 | Handoff: panel Dev, comparar versiones, tokens, Code Connect (047–049) | `docs/sprints/sprint-11-handoff.md` |
| Sprint 12 | Comentarios, auditoría, guía de marca, variantes de formato/idioma (050–053) | `docs/sprints/sprint-12-ai.md` |
| Sprint 13 | Presencia humana, ramas, plugins, analíticas de compartir (054–057) | `docs/sprints/sprint-13-collab.md` |
| Sprint 14 | Tablas, gráficos, texto en trazado, minimapa (058–061) | `docs/sprints/sprint-14-editor-plus.md` |
| Sprint 15 | Registries shadcn | `docs/sprints/sprint-15-registries.md` |
| Sprint 16 | Equipos coordinados y escaneo de lectura (062) | `docs/sprints/sprint-16-teams.md` |
| Integración | Contratos cruzados Sprints 10–12 y 13–14 | `docs/sprints/integration.md` |
| Rendimiento | Render, deltas, culling, COW de `applyOps`, persistencia, benchmarks | `docs/sprints/performance.md` |
| Arc UI | Fuentes Arc en el chrome, tokens, motion, Arc Pro | `docs/sprints/arc-chrome.md` |
