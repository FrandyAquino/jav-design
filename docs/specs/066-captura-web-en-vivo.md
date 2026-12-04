# 066 · Captura web en vivo

Pedido: la persona navega por una web o una app (con su sesión, diálogos y menús abiertos, formularios rellenos, `localhost`, archivos locales de una carpeta elegida) y con un clic convierte lo que ve en capas editables de Jav. Como el navegador con «Capture/Import» de pen.dev, pero mejor: escalable, rápido y con fidelidad **medida**.

Base: `docs/research/captura-web-en-vivo.md` (2026-12-03, mediciones con Chrome 152 en macOS arm64). Esta spec convierte esa investigación en decisiones, contratos, tareas y criterios, y no contradice sus mediciones. Aviso de numeración: la § 5 de la investigación usa una numeración antigua (headed = «fase 1», escritorio = «fase 2»). Aquí manda la de su § 9: **0** medida, **1** extractor v2, **2** navegador con ventana, **3** escalado, **4** escritorio, **5** fidelidad, **6** extensión.

**Alcance de este ciclo: fases 0 y 1.** Solo ellas tienen tabla de tareas con propiedad de archivos. Las fases 2–6 quedan como diseño con decisiones y criterios de aceptación. La tabla de tareas de cada una se escribirá cuando empiece, con el código que exista entonces.

Estado de partida (código leído el 2026-12-03):
- La spec 025 está entera en `main`. El flujo es `web:import` (WS) o `jav_import_web` (MCP) → `api/webRpc.ts · runWebImport` (guardas D9 → `importer.capture` → `parseWebTree` → imágenes → fuentes → `webImportOp` → `batch` «Importar web»). `WebImporter`/`WebCapture` en `server/web/types.ts`; pasos `WEB_IMPORT_STEPS` en `core/editorProtocol.ts`.
- `server/web/importer.ts`: Chrome headless por pipe, `Fetch.requestPaused` → `netPolicy` → `fetcher` → `fulfillRequest`. Después llama a `eagerExpression`, espera a que la red se calme y ejecuta `extractExpression` en un mundo aislado (`Page.createIsolatedWorld`, `Runtime.evaluate`).
- `server/web/extract.ts · extractPage` (extractor **v1**) llama a `window.scrollTo(0, 0)`. Lee `value` con `getAttribute` (pierde lo que se escribió), ignora el Shadow DOM y los pseudo-elementos, mide los tramos palabra a palabra con `Range` y marca `transformed` sin girar.
- `core/web/webTree.ts`: `WebTree { v: 1 }`, `WEB_LIMITS` (1500 nodos, 6000 visitados, 48 niveles, 4 MB, 200 tramos), `parseWebTree` trata la entrada como dato hostil. `core/web/webImport.ts`: `webTreeToNode`/`webImportOp` y el catálogo cerrado `WEB_WARNINGS`. `core/web/webLayout.ts · inferWebLayout`: auto layout simulado a ±1,5 px.
- `server/web/cdp.ts`: `MAX_CDP_MESSAGE` = 16 MB. Hoy cada mensaje se parsea en el hilo principal.
- Hilos del servidor: `storage/docSerializer.ts` (código del hilo como cadena fija, con reserva en el hilo principal) y `registries/compiler.ts` (worker `data:` con `resourceLimits`, `env: {}`, `execArgv: []`).
- Bancos: `scripts/bench/{stats,fixtures,server,…}.ts`, `scripts/benchmark/harness.ts` (servidor y editor aislados) y `scripts/check-pen-paste.ts` (diferencia de píxeles en una página de Chrome). CI: `ci.yml` **oculta Chrome** (`npm test` es unitario). `performance.yml` instala **Chrome for Testing 143** fijo y ejecuta los presupuestos interactivos.
- Inter del editor: `node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2`. `ui-shots` ya la sirve como «Propia Fixture».

## Objetivo

1. **Capturar el estado vivo** que la persona ve (con sesión, con interacción previa, en `localhost` o en un archivo local de una carpeta elegida) como **un** lote de capas editables que un ⌘Z quita entero.
2. Que sea **rápido** con pantallas reales: menos de 0,8 s del clic a las capas en una pantalla de app (con un fantasma en menos de 100 ms) y menos de 2,5 s en una página grande (§ D15).
3. Que la **fidelidad se mida**: puntuación de píxeles contra una captura de referencia, sobre fixtures locales y con presupuestos en CI sin red real (§ D14).
4. Sin abrir superficies nuevas a los agentes. **Solo la persona** captura estado vivo. `jav_import_web` y el WS `web:import` no cambian de contrato.

Fuera de alcance (con motivo):
- **Extensión de Chrome** (fase 6): da acceso a todas las pestañas del navegador real y exige emparejarse con el servidor local. Queda abierta hasta medir el uso de las fases 2 y 4 (§ D16).
- **Herramienta MCP de captura en vivo**: nunca. El estado vivo contiene la sesión de la persona (§ D12).
- **Interacciones JS** (estados que solo existen mientras dura una animación de `requestAnimationFrame`) y **grabar flujos** de varias pantallas.
- **Texto enriquecido** en el modelo y **CSS grid como rejilla editable**: Jav no tiene ninguna de las dos. El grid se queda en posiciones absolutas y se revisa en la fase 5.
- En las fases 0 y 1: **ningún cambio visible en la interfaz** salvo una mejor fidelidad del «Importar web…» de siempre.

## Decisiones

### D1 · Un pipeline, varias fuentes (`CaptureSource`)

```
            ┌─ HeadlessUrlSource   fase 1   URL limpia, la red la carga el servidor (025), MCP y editor
CaptureSource ─ HeadedChromeSource  fase 2   ventana de Chrome lanzada por el servidor, perfil propio persistente, estado vivo
            ├─ DesktopViewSource   fase 4   WebContentsView dentro de la app de escritorio
            └─ ExtensionSource     fase 6   fuera de alcance
                       │  RawCapture { snapshot (bytes), helper (JSON), screenshot, resources, viewport }
                       ▼
        worker_threads: readSnapshot → composeTree → style/text → WebTree v2 (JSON)
                       ▼
        parseWebTree (hilo principal, dato hostil) → [fase 3: simplificar, componentizar] → webImportOp
                       ▼
        imágenes (dedupe SHA-256, sniffImage, attachments) → fuentes → batch «Importar web» / «Capturar web» (un ⌘Z)
```

```ts
// src/server/web/captureSource.ts (F1-T1). Fase 1 solo lo usa por dentro de HeadlessUrlSource (= importer.ts).
export type CaptureSourceKind = "headless" | "headed" | "desktop" | "extension";
export type CaptureRegion = "viewport" | "page" | { selector: string } | { rect: { x: number; y: number; w: number; h: number } };
export interface LiveCaptureRequest {
  region: CaptureRegion;           // en vivo, "viewport" por defecto (D7)
  delayMs?: 0 | 3000 | 5000;       // cuenta atrás para hover y foco (fase 2)
  freezeAnimations?: boolean;      // Animation.setPlaybackRate 0 durante la captura (fase 2)
}
export interface RawCapture {
  snapshot: Uint8Array;            // bytes crudos de la respuesta de DOMSnapshot.captureSnapshot (dato hostil, ≤ SNAPSHOT_LIMITS.maxBytes)
  helper: string;                  // JSON del ayudante del mundo aislado (dato hostil, ≤ 4 MB)
  screenshot?: Uint8Array;         // PNG de la región (fases 2+; en la fase 1 solo lo piden los bancos)
  resources: Map<string, { bytes: Uint8Array; contentType: string }>; // por URL, de lo que la página ya cargó
  viewport: { w: number; h: number; dpr: number; scrollX: number; scrollY: number };
}
export interface CaptureSource {
  readonly kind: CaptureSourceKind;
  capture(req: LiveCaptureRequest, hooks: { onStep?: (s: CaptureStep) => void; signal?: AbortSignal }): Promise<RawCapture>;
}
export type CaptureStep = "snapshot" | "convert" | "images" | "insert";   // pasos de la captura en vivo (fase 2)
export type ExtractorMode = "v1" | "v2" | "auto";                         // auto = v2 con reserva a v1 (D5)
export type V2FallbackReason =
  | "disabled" | "tooManyElements" | "cdpError" | "tooBig" | "contract" | "workerUnavailable"
  | "workerTimeout" | "workerMemory" | "treeInvalid" | "selectorMap";
```

- **Por qué un contrato y no cuatro importadores**: el coste (decodificar, validar, convertir, imágenes, lote) es el mismo en todas las fuentes. Lo único que cambia es quién controla el navegador y cómo sale la red. Las pruebas de la conversión se escriben una vez y valen para todas las fuentes.
- `HeadlessUrlSource` **es** el `importer.ts` de hoy: el contrato público `WebImporter.capture(req) → WebCapture` no cambia. En la fase 1, v2 vive dentro y produce el mismo `WebCapture.tree` (cadena JSON) que hoy valida `webRpc`.

### D2 · Extractor v2: `DOMSnapshot` + ayudante mínimo + captura de pantalla

1. Antes del snapshot, un **sondeo** en el mundo aislado cuenta los elementos (incluidas las raíces de sombra abiertas). Si pasan de `SNAPSHOT_LIMITS.maxElements` (50 000, unos 20 MB a ~400 B por elemento), no se pide el snapshot: se usa la reserva (D5, `tooManyElements`).
2. `DOMSnapshot.captureSnapshot({ computedStyles: SNAPSHOT_STYLES, includeDOMRects: true, includePaintOrder: true })` por `sendRaw` (D6). La respuesta no se parsea en el hilo principal.
3. **Ayudante** en el mundo aislado, síncrono y sin mutar la página. La capa superior se descubre en la página, antes de podar (`snapshotHelper.ts · findTopLayer`: `:modal`/`:popover-open`, ≤ 8 en orden de documento; los que pasen del tope se pierden sin aviso, límite conocido), con `Runtime.getProperties` + `DOM.describeNode` para su `backendNodeId`; el resto de objetivos que pidió el decodificador (D4: SVG en línea ≤ 40 y desplegables `<select>` sin layout en su opción elegida ≤ 64) se resuelven con `DOM.resolveNode({ backendNodeId, executionContextId })` (dentro del mismo reloj del ayudante: si vence durante la resolución, la llamada final no se envía) y llama **una** vez a `Runtime.callFunctionOn` con ellos como argumentos. Devuelve: el XML de cada SVG serializado sobre una **copia** limpiada con lista blanca de elementos y atributos (`core/web/webSvg.ts`, `server/web/svgCopy.ts`; sin texto, `title`/`desc`/`metadata`/`foreignObject`/`style`, `aria-*`/`data-*`; ids renombrados; los valores de atributos permitidos se copian tal cual) (antes de quitar `<style>`/`class`/`style`, la copia recibe el estilo computado que lee el conversor: `fill`/`stroke`/`stroke-width`/`opacity`/`color`, `stop-*`, `fill-opacity`/`stroke-opacity`/`fill-rule`/`stroke-linecap`/`stroke-linejoin`/`stroke-dasharray` si no son los iniciales, `display: none` salvo en `<symbol>` y `visibility`; la misma función en v1 y v2), la etiqueta de cada desplegable pedido **por su `backendNodeId`** (opción elegida, estilo efectivo —select, opción, `<optgroup>` y ≤ 64 descendientes— y texto leídos en la misma llamada; protegida → solo «había texto»; el decodificador usa esa etiqueta y nunca el texto del snapshot, y sin ella enmascara: así un cambio de selección entre snapshot y ayudante no deja salir texto antiguo ni un desplegable protegido enmascara a los públicos), el color computado de `::backdrop` de cada diálogo y las reglas `@font-face` legibles (los mismos topes que hoy). No hay que emparejar por orden: cada resultado va con su `backendNodeId`.
4. `Page.captureScreenshot({ clip })` de la región, solo en las fuentes vivas (fase 2+) y en los bancos. Sirve de referencia para la fidelidad, de fantasma (D9) y de recorte para `canvas`, vídeo e iframes de otro origen (fase 5).
5. La decodificación (tablas columnares → `WebTree v2`) va en un `worker_threads` (D4). Su salida pasa por `parseWebTree` en el hilo principal, como hoy. La lista blanca de los SVG se aplica en el worker (`readHelper`: `cleanWebSvg` si el XML no está ya limpio); en el hilo principal `parseWebTree` solo comprueba en lineal y sin reescribir (`isCleanWebSvg`) y reescribe lo que no tenga la forma limpia, también en v1, cuya copia ya sale limpia de la página (#5: 35 SVG de 475 trazados, 1,8 M de XML, bajan el bloqueo del hilo hasta `convert` de ≈ 28 ms a ≈ 14 ms p50).

**Capa superior recuperada**: la composición preliminar usa la heurística (`position: fixed`); si el ayudante confirma otra, se recompone. Para no perder el único contenido visible antes de eso, `planDecode` no declara `empty` mientras haya candidatos (`<dialog open>`, `[popover]`) sin subir; los SVG de los candidatos van al plan aunque el primer árbol los pode (mismo tope de 40), y el corte por alto, como el recorte y `opacity: 0`, sigue por los caminos hacia la capa superior. Un desplegable dentro de un modal que solo aparece al recomponer sale enmascarado (no estaba en el plan). Un intermedio rescatado fuera de un recorte con `opacity`/`blur` queda como envoltorio de grupo aunque esté oculto (`visibility: hidden`), para que sus hijos `visible` hereden el efecto.

**Límites conocidos (fase 1)**: más de 64 desplegables sin layout en la opción → los que no caben en el plan salen enmascarados. Una opción con contenido propio de más de 64 elementos se da por protegida. Un desplegable que la página quita entre snapshot y ayudante sale enmascarado. Del SVG se materializan las propiedades que lee el conversor, no `transform` por CSS ni `clip-path`/`mask` (el conversor tampoco los aplica desde una hoja).

**Lista fija de propiedades** (`SNAPSHOT_STYLES`, en `core/web/snapshot/snapshotTypes.ts`, ≤ 60, todas longhands): `display`, `visibility`, `opacity`, `position`, `z-index`, `overflow-x`, `overflow-y`, `transform`, `transform-origin`, `background-color`, `background-image`, `background-size`, `border-{top,right,bottom,left}-{width,style,color}`, `border-{top-left,top-right,bottom-right,bottom-left}-radius`, `box-shadow`, `filter`, `backdrop-filter`, `color`, `font-family`, `font-size`, `font-weight`, `font-style`, `line-height`, `letter-spacing`, `text-align`, `text-transform`, `text-decoration-line`, `white-space`, `flex-direction`, `flex-wrap`, `align-items`, `justify-content`, `row-gap`, `column-gap`, `padding-{top,right,bottom,left}`, `object-fit`, `content-visibility`, `-webkit-text-security`, `accent-color` (Chrome ≥ 93) y `appearance` (Chrome ≥ 84) para los campos nativos. Nunca `--custom` ni shorthands: una propiedad desconocida tumba **toda** la llamada. Una prueba comprueba la lista contra una lista blanca de longhands.

**Qué aporta frente a v1**: no llama a `window.scrollTo` ni a `eagerImages` en las fuentes vivas. Lee los valores vivos de los campos (`inputValue`, `textValue`, `inputChecked`, `optionSelected`), el Shadow DOM (`shadowRootType`) y los pseudo-elementos (`pseudoType`) con su texto medido. Los tramos por línea salen de `textBoxes`, ya medidos por el motor, en coordenadas de documento, y no hace falta compensar el scroll. Tiene el orden de pintura real (`paintOrders`) y `transform` para reconstruir el giro. Y es una sola llamada atómica: la página no puede intercalar código.

**Límites del snapshot y su solución** (verificados en la investigación § 4.2; cada fila tiene prueba en F1):

| Límite | Solución en Jav |
|---|---|
| El dominio es **experimental** y `textBoxes` no es estable entre versiones | `readSnapshot` comprueba la forma (D3). Si falta un campo, se usa la reserva a v1 (`contract`). Prueba de contrato contra Chrome for Testing 143 (CI) y Chrome del sistema en `check-web-capture`. Contra Electron 44, en la fase 4 |
| Una propiedad desconocida o una `--custom` tumba toda la llamada | `SNAPSHOT_STYLES` fija y probada. Si alguna vez hace falta una variable CSS, se lee desde el ayudante |
| `bounds` es la caja alineada a los ejes | Se piden `transform` y `transform-origin`. `snapshotGeometry` descompone `matrix()`/`matrix3d()` afín: un giro con traslación da la caja sin girar más `rot` (grados). Escala no uniforme o sesgo: caja alineada y `transformed` (el aviso de siempre). Lo que no se puede expresar sin girar se rasteriza en la fase 5 |
| Los iframes de otro proceso (OOPIF) no salen | Fase 1: el headless ya bloquea los documentos de iframes (placeholder de 025). Fase 2+: `Target.setAutoAttach` y un snapshot por iframe desplazado por su caja de contenido. Si no se puede, recorte de la captura de pantalla (fase 5) |
| No salen `::placeholder`, `::backdrop`, `::selection` ni la sombra del agente de usuario | Placeholder desde el atributo (como v1). `::backdrop` es un rectángulo del tamaño del viewport con el color del ayudante, justo debajo de su diálogo. `::selection` y la sombra del agente de usuario se ignoran |
| `paintOrders` es grueso (por capa de pintura) | Dentro de cada contexto se conserva el orden del DOM. Solo se reordenan los hermanos posicionados con `z-index`. Los elementos de la capa superior (diálogo modal, popover) y los portales `fixed` suben al final de la raíz con `abs`. Los hijos en flujo de un flex nunca se reordenan (`inferWebLayout` depende de su orden) |
| No aplica el recorte de los contenedores con scroll | `overflow-x/y` ≠ `visible` da `clipsContent`. Las cajas ya vienen desplazadas, como se ven. Los descendientes que quedan enteros fuera del recorte se descartan (cuentan en `invalid`) |
| `content-visibility:auto` y las imágenes perezosas fuera de la vista | Headless (fase 1): `eagerExpression` sigue antes de esperar a la red, porque la página es nuestra y está recién cargada. Vivo (fase 2+), región «Página entera»: el ayudante fuerza `loading=eager` **solo** en ese modo y lo avisa. En «Lo visible» no hace falta |
| Slots del Shadow DOM sin asignación en el snapshot | Asignación estándar por nombre a partir de los atributos (`slot` del hijo ↔ `name` del `<slot>`; sin `slot`, al slot por defecto). Con `slotAssignment: "manual"`, al slot por defecto. Las posiciones son de documento, así que un error de jerarquía no mueve nada en pantalla: como mucho impide inferir el auto layout de ese contenedor |

### D3 · `WebTree v2`: compatible, mismo validador

- `parseWebTree` acepta `v: 1` (extractor v1, sin cambios) y `v: 2`. Los campos nuevos son **opcionales**: con un árbol v1, `webTreeToNode` hace lo mismo que hoy.

```ts
// src/core/web/webTree.ts (F1-T6), ampliación compatible
export interface WebTree { v: 1 | 2; /* resto igual */ }
// En cualquier WebNode con caja (box, text, image, svg, placeholder, field):
//   rot?: number   // grados en (-180, 180], solo v2; box = caja SIN girar (spec 013). |rot| < 0,01 se descarta.
// En k: "field":
//   control?: "checkbox" | "radio"   // tag "input" de ese tipo
//   checked?: boolean                // solo con control
//   secret?: true                    // campo de contraseña o con -webkit-text-security ≠ none
//   accent?: string                  // solo con control: accent-color de la página, hex opaco
//   pad?: [t, r, b, l]               // solo sin control (input, textarea, select): padding + borde medidos
//   arrow?: true                     // solo en select: Chrome dibuja su flecha (appearance ≠ none)
// Un <select> sigue siendo tag "select" con el texto de la opción elegida.
```

- Las reglas hostiles no cambian y se extienden: `rot` finito y acotado (se normaliza con `normalizeRotation`), `control` en una lista blanca, `checked` booleano, `accent` solo con `control` y opaco, `pad` cuatro números ≥ 0 solo sin `control` y `arrow: true` solo en `select`. Los pseudo-elementos llegan como nodos `text`/`box` normales con `tag` `"before"`/`"after"`/`"marker"` (`[a-z0-9-]`, ≤ 16). `counts.pseudo` pasa a contar **solo los ignorados**, así que el aviso de siempre sigue siendo cierto.
- **Contraseñas**: cuando el `type` del `input` es `password` o el campo tiene `-webkit-text-security` distinto de `none`, el decodificador nunca copia el valor: emite «••••••••» si había valor y el placeholder si no. Un texto fuera de un campo con `-webkit-text-security` sale también como esa máscara fija (por fragmento), nunca con un `•` por carácter (revisión de la fase 1: revelaba la longitud), igual en v1. El decodificador marca esos campos con `secret: true` y `parseWebTree` lo vuelve a comprobar: un campo `secret` cuyo texto no sea «••••••••» ni su placeholder (`placeholder: true`) se sustituye por «••••••••» y cuenta en `invalid`.
- `webTreeToNode` (F1-T6): `rot` se convierte en `rotation` de Jav sobre la caja sin girar (`composeTransform`, spec 013), también para los hijos de un auto layout, porque Jav, como CSS, no deja que la transformación cambie el layout. Un `field` con `control` se dibuja como un frame del tamaño medido (fuera de 8–64 px, 16 × 16) con borde `#767676`. Marcado, toma `accent` (sin él, el azul de serie de Chrome `#0075ff`): la casilla se rellena con el icono `check` de Lucide en blanco y la opción lleva borde y punto del acento. Con `appearance: none` el decodificador no pone `control` (lo pinta la página). Con `pad`, el texto del campo empieza en el padding medido (`textarea` desde arriba); un `select` con `arrow` añade 4 px de sangría y el icono `chevron-down` de Lucide fuera del auto layout. Nada de esto toca `WEB_WARNINGS`: el catálogo sigue cerrado y sin cambios en la fase 1.
- Topes iguales que hoy en la fase 1 (`WEB_LIMITS`: 1500 nodos, 6000 visitados, 48 niveles, 4 MB de JSON). v2 visita como mucho 6000 elementos del árbol **compuesto**, en el mismo orden de documento que v1. Subir los topes es la fase 3.

### D4 · Decodificar en un worker del servidor

- **Por qué**: un snapshot de 7000 elementos pesa 2,8 MB y uno de 28 000, 11,4 MB (medido). `JSON.parse` más la composición bloquearían el hilo del servidor (WS de todos los editores, RPC de los agentes) mucho más de 16 ms. En el worker, el hilo principal solo pasa bytes **transferidos**, sin copia.
- `src/server/web/snapshotWorker.ts` es el punto de entrada: solo importa `core/web/snapshot/*` y `core/web/webTree.ts`, y nada de `server/`. `src/server/web/decoderPool.ts` arranca el hilo. Protocolo:

```ts
// hilo principal → worker
{ type: "decode"; bytes: ArrayBuffer /* transferido */; opts: { selectorBackendId?: number; viewport: { w: number; h: number }; maxPageHeight: number } }
{ type: "helper"; json: string }                          // respuesta del ayudante (≤ 4 MB)
// worker → hilo principal
{ type: "plan"; targets: { svg: number[]; topLayer: number[] } } // backendNodeIds, ≤ 40 + ≤ 8
{ type: "tree"; json: string }                            // WebTree v2 en JSON (≤ WEB_LIMITS.maxJsonChars)
{ type: "error"; code: "contract" | "tooBig" | "empty" | "invalid" }
```

- **Límites**: `resourceLimits { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64, stackSizeMb: 4 }`, `env: {}` y 5 s de reloj por captura en la fase 1. Al pasarse del tiempo, `terminate()` (`workerTimeout`). Si el worker sale con `ERR_WORKER_OUT_OF_MEMORY`, `workerMemory`. Un worker por captura, que muere siempre al terminar. **Precalentado**: el pool lo arranca en paralelo con Chrome (paso `launch`), así que su arranque no cuenta en el presupuesto de decodificación.
- **Empaquetado**: en código fuente el worker es `./snapshotWorker.ts` (Node 24 hereda el `--import tsx` en `execArgv`). En las compilaciones es `webSnapshotWorker.mjs` junto a `server.mjs`. `build-desktop.ts`, `build-cli.ts` y `build-extension.ts` añaden esa entrada a esbuild. El pool elige la ruta según `import.meta.url`. Si el archivo falta o el hilo no arranca: `workerUnavailable` y reserva a v1. **Nunca** se decodifica v2 en el hilo principal.
- El worker no es un sandbox (comparte proceso y permisos). Su entrada es hostil, pero su código es nuestro y puro: el riesgo es de agotar recursos (DoS), y los límites de arriba lo cubren. No lee disco ni red. Una prueba comprueba que no importa `node:fs`, `node:net`, `node:child_process` ni `node:http(s)`.

### D5 · Reserva automática a v1

- `ExtractorMode`: `auto` por defecto. Prueba v2 y, ante cualquier `V2FallbackReason`, ejecuta v1 **en la misma sesión de Chrome**, con la página ya cargada (headless: `scrollTo` no importa porque la página es nuestra). Todo dentro de los 45 s de siempre. Con `v2` no hay reserva (lo usan los bancos). Con `v1`, el camino de hoy.
- `JAV_WEB_EXTRACTOR=v1|v2|auto` se lee **solo del entorno del servidor**, en `main.ts`. Así se puede apagar v2 sin desplegar nada. Un valor desconocido equivale a `auto`.
- El motivo de la reserva va a la consola del servidor como código del catálogo (nunca con texto de la página) y a los informes de `bench`/`check`. **No** va a `ImportWebResult`, que no cambia de claves (`IMPORT_WEB_RESULT_KEYS`).
- `empty` de v2 también activa la reserva: es raro y cuesta poco. Un `tooBig` del canal CDP (D6) no tiene reserva: mata la sesión como hoy («la página es demasiado compleja para importarla»). El sondeo de D2.1 existe precisamente para que ese caso no ocurra.

### D6 · Transporte crudo por CDP y tope de mensaje

- `cdp.ts` gana `sendRaw(method, params, sessionId?) → Promise<Uint8Array>`. La respuesta se identifica sin parsearla: se compara el prefijo `{"id":<n>,` en los primeros 32 bytes (Chrome serializa `id` primero, y la prueba de contrato lo comprueba). Si la forma no coincide, `sendRaw` rechaza con `CdpError` y v2 cae a v1 (`cdpError`), sin volver a serializar el `result` en el hilo principal (revisión de la fase 1; antes recibía el `result` serializado de nuevo). Se cuenta como `rawFallback` en los informes.
- El tope por mensaje pasa a ser **por sesión**: `createCdp({ maxMessage })`. La sesión de v2 usa 32 MB (`SNAPSHOT_LIMITS.maxBytes`) y el resto de mensajes siguen siendo pequeños. La investigación sugería hasta 64 MB: con 32 MB y el sondeo de 50 000 elementos hay margen de sobra (un 30 % sobre el tamaño medido) sin doblar la memoria transitoria. Se puede subir en la fase 3 con medida.
- El hilo principal nunca hace `JSON.parse` del snapshot ni lo copia a otra cadena. Los bytes se transfieren al worker.

### D7 · Escalado (fase 3)

| Técnica | Decisión |
|---|---|
| Región | En vivo, «Lo visible» por defecto (una pantalla de app tiene entre 300 y 2000 nodos útiles). «Página entera» bajo demanda. «Elemento» desde la fase 4 |
| Aplanar envoltorios | `core/web/webSimplify.ts`, puro: un `box` sin pintura, sin layout útil (no infiere flex), sin recorte ni `rot` y con un solo hijo se aplana **antes** de cortar por profundidad. Objetivo medido: entre un 30 y un 60 % menos de nodos en `tabla-2000` y `estado-vivo` |
| Componentizar repeticiones | `core/web/webComponentize.ts`, puro: firma estructural del subárbol (tipos, estilos normalizados, número de hijos, sin texto). Con ≥ 8 repeticiones de la misma firma bajo el mismo padre, la primera pasa a ser el componente principal (en su sitio, sin nodos fuera del lienzo) y las demás instancias con `overrides` de texto e imagen. Activado por defecto e indicado en el aviso de éxito. Opción «Agrupar repeticiones en componentes» en el menú de la barra (fase 2) |
| Carril de importación | `batch` con opción interna `lane: "import"`: hasta 10 000 nodos creados en **un** commit. Solo la ponen las llamadas internas del servidor (`webRpc`/captura). **Nunca** entra por `POST /api/rpc`, el WS ni el MCP: el esquema de parámetros la rechaza. Exige revisión de rendimiento (delta, persistencia por `docSerializer`, historial y memoria) con el fixture de 10 000 nodos antes de activarse (§ Criterios, fase 3) |
| Más allá del carril | Si la conversión pasa de 10 000 nodos, se crea una **página nueva** del documento («Captura · {host}») con lo que cabe y un aviso. El lienzo actual no se bloquea |

### D8 · Imágenes y recursos de las fuentes vivas (fase 2+)

- Headless: el `fetcher` del servidor, sin cambios (025 · D6).
- En vivo, **solo de lo que la página ya cargó**, nunca con una petición nueva que lleve cookies. Orden: `Page.getResourceContent({ frameId, url: currentSourceURL })` → `Network.getResponseBody` (búfer abierto con `Network.enable({ maxTotalBufferSize: 64 MB, maxResourceBufferSize: 8 MB })` al crear la vista) → recorte de la captura de pantalla. Así funcionan las imágenes protegidas por la sesión.
- Dedupe por SHA-256 antes de `attachments.save`. Siguen `sniffImage` y los topes por imagen y totales (`WEB_IMAGE_LIMITS`), con una concurrencia de 4. Una imagen enorme se reduce a 2× su tamaño pintado. Nunca SVG como imagen.

### D9 · Experiencia percibida

- **Fantasma**: al pulsar «Capturar», en menos de 100 ms aparece la captura de pantalla en el sitio final del lienzo (D11 de 025: borde derecho + 120 px) como overlay efímero: no es un nodo ni entra en el historial. Las capas la sustituyen en el mismo sitio cuando el lote se confirma. Si la captura falla o se cancela, el fantasma desaparece.
- **Pasos** del progreso: `CaptureStep` = «Capturando…», «Convirtiendo…», «Guardando imágenes…», «Creando capas…», con los segundos.
- **Cuenta atrás** de 3 o 5 s para el hover y el foco: la persona vuelve a la ventana del navegador. `Emulation.setFocusEmulationEnabled` mantiene `:focus` aunque la ventana de Chrome no tenga el foco.

### D10 · Perfil persistente (decidido por la persona, no se reabre)

- El navegador de captura **recuerda las sesiones** en un perfil propio y persistente: `JAV_PRIVATE_DIR/capture-profile` (o `~/.jav-design/private/capture-profile`), con la carpeta en 0700. Está **separado** del perfil del editor y del Chrome personal. **Activado por defecto.**
- Interruptor en Ajustes. Apagado, cada apertura usa un perfil temporal 0700 que se borra siempre, como en 025. Apagarlo **no borra** lo guardado: lo borra «Cerrar sesión y borrar datos». La ayuda lo dice.
- «Cerrar sesión y borrar datos»: si el navegador está abierto, primero lo cierra. Después borra la carpeta entera (sin seguir enlaces, comprobando que es la ruta esperada dentro de `JAV_PRIVATE_DIR`) y la vuelve a crear vacía en 0700. Pide confirmación en dos clics en el mismo sitio, porque no se puede deshacer.
- Cifrado en reposo: el perfil persistente **no** usa `--use-mock-keychain` ni `--password-store=basic`. Las cookies se cifran con el almacén del sistema (Llavero en macOS, libsecret/kwallet en Linux si existe; si no, Chrome cae a texto). El perfil temporal mantiene las banderas de 025. Riesgo residual anotado en § Seguridad: la shell de solo lectura de Codex puede leer archivos del usuario (limitación conocida, igual que `assets.json`).
- Ajuste guardado en `JAV_PRIVATE_DIR/capture.json` (0600, escritura atómica, ≤ 4 KiB al leer, el mismo patrón que `server/assets/settings.ts`). Se cambia solo desde el WS del editor (`capture:settings`), nunca por RPC ni MCP.

### D11 · Red del navegador en vivo: decidida, no cargada (fase 2)

- La red **no** pasa por el `fetcher`, porque rompería las cookies y la sesión. `Fetch.enable({ patterns: [{ urlPattern: "*", requestStage: "Request" }] })` en modo **decidir**: `Fetch.continueRequest` o `Fetch.failRequest { errorReason: "BlockedByClient" }`. Además, auto-attach a los workers y service workers de la página con `Fetch.enable` en cada sesión.
- **Siempre bloqueado**: los puertos de Jav (`JAV_FIXED_PORTS` ∪ `JAV_PORT` ∪ `JAV_DEV_PORT` ∪ el puerto real) en cualquier host loopback, en las IPs propias de la máquina y en la red privada. Incluye los nombres que resuelven allí: cuando el puerto es de Jav, el servidor resuelve el nombre por su cuenta y bloquea si alguna IP es loopback, propia o privada. También se bloquean link-local (169.254.169.254), `0.0.0.0`/`::`, las reservadas y `BAD_PORTS`.
- **Permitido** (a diferencia de 025, porque aquí navega la persona y no un agente): páginas públicas, `localhost` y red privada como **destino de navegación**. Los subrecursos de una página pública no pueden pedir nada a loopback ni a la red privada (no hay escalada, `classAllowed`). `file:` en la fase 2: bloqueado (`Page.frameNavigated` a `file:` vuelve a `about:blank` con un aviso). Los archivos locales llegan en la fase 4 por una carpeta elegida.
- Defensa real si algo se escapa (WebSocket, que `Fetch` no intercepta; DNS rebinding): el servidor de Jav ya rechaza un Host ajeno (421) y un Origin que no es exacto (`server/http/access.ts`). No se debilita.

### D12 · Quién captura

| Quién | Captura en vivo | `jav_import_web` |
|---|---|---|
| La persona en el editor | Sí: WS `capture:*` del editor (Host y Origin exactos), firmado «Tú», campo a campo | Sí (025) |
| Agente externo por MCP | **No**. No existe herramienta MCP ni método RPC de captura en vivo | Sí, sin cambios |
| Agentes del chat, Crítico, plan, solo lectura, grupos, variantes, juez | **No** | No (025 · D9) |

- **Por qué**: el estado vivo es la sesión de la persona (su CRM, su correo). Una herramienta para agentes sería un canal para leer y exfiltrar datos autenticados.
- El texto de la página **nunca vuelve a los agentes**: `capture:done` lleva el mismo resumen sin texto que `ImportWebResult` (con un canario en las pruebas). El nombre del frame se construye con el host y el tamaño («{host} · Captura {w}×{h}»), nunca con el título. La captura de referencia (fase 5, opcional) es un adjunto del documento como cualquier imagen. La URL actual solo va al socket del editor que abrió el navegador, para la barra. No se guarda en el documento ni en `.agents.json`.

### D13 · Escritorio (fase 4)

- `WebContentsView` en la ventana del editor (`BrowserView` está obsoleto y `<webview>` desaconsejado). Sesión propia: `persist:jav-capture` si D10 está activado, partición en memoria si no. `sandbox`, `contextIsolation`, **sin preload**. `setPermissionRequestHandler` y `setPermissionCheckHandler` lo deniegan todo. `will-download` se cancela. `setWindowOpenHandler` abre en la misma vista. `webRequest.onBeforeRequest` (`<all_urls>`, también `webSocket`) aplica D11 desde **un único módulo** (`desktop/captureNet.ts`), porque Electron solo admite un oyente por evento y por sesión.
- CDP con `webContents.debugger.attach("1.3")` desde el proceso principal: el extractor v2 es el mismo. Abrir DevTools sobre la vista desconecta el depurador: la UI lo detecta y se vuelve a conectar al cerrarlas.
- **Canal sin preload**: el editor manda `capture:*` por su WS al servidor. El proceso principal habla con el servidor por un canal propio autenticado con un **token por lanzamiento** (32 bytes aleatorios) que genera al arrancar el servidor hijo y le pasa por el entorno. El servidor lo quita de `process.env` al leerlo y nunca llega a los agentes. Si el escritorio reutiliza un servidor sano que no lanzó él, no conoce el token: la vista embebida no está disponible y se usa `HeadedChromeSource`, con aviso. La geometría de la vista la fija el proceso principal a partir de un rectángulo que publica el editor (como mucho uno por fotograma).
- **Carpeta local**: «Abrir carpeta» con el diálogo nativo. La carpeta se sirve por un protocolo propio de la sesión de captura (`jav-local://<token>/…`, `session.protocol.handle`), **no** por `file://`: ruta real con prefijo comprobado, sin enlaces que escapen, solo archivos regulares de ≤ 50 MB y sin listado de directorios. Así un HTML local no puede leer otros archivos del disco.
- `desktop/permissions.ts` no amplía nada para el editor: la vista de captura tiene su propio manejador, que lo deniega todo.

### D14 · Fidelidad medida

- `scripts/check-web-capture.ts`: para cada fixture local (§ Fase 0), abre la referencia en una pestaña de Chrome aislada con el mismo viewport y el mismo estado y hace `Page.captureScreenshot`. Importa por el WS del editor como «Tú» en un servidor aislado (`JAV_FONTS_OFFLINE=1`, `JAV_PRIVATE_DIR` temporal, documentos temporales) y exporta el frame a 1×. Compara píxeles: tolerancia de 16 por canal, puntuación = 100 − % de píxeles distintos, en total y **por región** (`data-capture-region` del fixture). Guarda `report.json` (puntuaciones, peores regiones, nodos, ms por etapa, motivo de reserva) y `diff.png` por fixture.
- Fuentes deterministas: los fixtures solo usan Inter (la misma del editor, servida por el servidor de fixtures desde `node_modules`) y «Propia Fixture» (`@font-face` que Jav incrusta con `embedFonts`). Nunca red real.
- Presupuestos versionados: `scripts/web-capture/budgets.json` (local) y `budgets.ci.json` (Chrome for Testing 143 en `performance.yml`) por fixture: puntuación mínima, ms totales máximos y nodos máximos. Línea base de v1 en `scripts/web-capture/baseline.v1.json`. Una corrida incompleta (fixture sin regiones, sin referencia o con errores de JS) **falla**: no cuenta como aprobada.

### D15 · Presupuestos de rendimiento (investigación § 8)

| Etapa | Pantalla de app (≤ 5 k elementos) | Página grande (≤ 30 k) |
|---|---|---|
| Snapshot + ayudante + captura de pantalla | ≤ 150 ms | ≤ 600 ms |
| Decodificar + convertir (worker) | ≤ 100 ms | ≤ 500 ms |
| Imágenes (caché, ≤ 40) | ≤ 300 ms | ≤ 800 ms |
| Lote + delta al editor | ≤ 100 ms | ≤ 400 ms |
| **Clic → capas en el lienzo** | **≤ 0,8 s** (fantasma < 100 ms) | **≤ 2,5 s** |
| Hilo principal del servidor bloqueado por la captura | ≤ 16 ms por tramo | ≤ 16 ms por tramo |

- En la fase 1 cuentan las tres primeras filas y la última, sin captura de pantalla: el headless no la necesita. `applyOps` y el commit del lote se miden pero quedan **fuera** de la fila de los 16 ms en la fase 1, porque ya están medidos (14–21 ms con 1500 nodos) y no cambian. La fase 3 los revisa con el carril.
- Presupuestos de CI = locales con un margen calibrado en la primera corrida de `performance.yml` (el patrón de `interactiveBudgets.ci.json`). Nunca se relajan sin evidencia escrita.

### D16 · Extensión (fase 6, abierta)

Fuera de alcance. Solo se reabre con datos de uso de las fases 2 y 4. Requisitos mínimos si llega: emparejamiento con un token mostrado en Ajustes (nunca en el chat), origen de la extensión fijado en el servidor, la misma decodificación hostil y un modelo de amenazas propio, porque la extensión ve todas las pestañas.

## Experiencia

### Fases 0 y 1 (este ciclo)
Sin cambios de interfaz. «Documentos» › «Importar web…» y `jav_import_web` funcionan igual, con mayor fidelidad: valores de los campos que pone la página, Shadow DOM, `::before`/`::after`/marcadores de lista, tramos de texto por línea medidos por el motor y elementos girados como capas giradas. Los textos, avisos y pasos (`WEB_IMPORT_STEPS`) no cambian.

### Fase 2 · Navegador de captura (diseño)
1. «Documentos» › **«Capturar web…»** (debajo de «Importar web…», icono `AppWindow` 14, `data-tip` «Abre un navegador para capturar lo que ves como capas»). En escritorio, Archivo › «Capturar web…». También en la paleta ⌘K (`MENU_META`: grupo «Importar», palabras «capturar, navegador, web, página, sesión»). Sin atajo global.
2. Se abre una ventana de Chrome con el perfil de captura en la página de inicio, o en la última URL si se recuerdan las sesiones. Sobre el lienzo aparece la **barra de captura**.
3. La persona navega, inicia sesión, abre el diálogo, rellena el formulario. La barra muestra la URL actual (host y ruta, truncada; completa en `data-tip`).
4. Elige «Región» («Lo visible» por defecto, «Página entera») y, si quiere, el retardo («Al instante», «En 3 s», «En 5 s»), y pulsa **«Capturar»** (Enter con el foco en la barra).
5. Con retardo: la barra dice «Capturando en 3…» y ofrece «Cancelar». Se anuncia una vez por `aria-live`.
6. Al capturar: el fantasma aparece al instante en el lienzo y el pie de la barra muestra el paso y los segundos. Éxito: el frame queda seleccionado y encuadrado (`requestFit`) con el aviso «Captura creada: «{nombre}» · {n} capas» (con avisos, « · {n} avisos» y la lista en el `tip`). ⌘Z la quita entera (lote «Capturar web»).
7. «Cerrar navegador de captura» (X de la barra, `aria-keyshortcuts="Escape"` con el foco en la barra) cierra Chrome. Con las sesiones recordadas, el perfil se queda.

Ajustes › General › sección **«Navegador de captura»**:
- `Switch` «Recordar sesiones» (encendido). `tip`: «Guarda cookies e inicios de sesión del navegador de captura en este equipo, separados de tu Chrome.» Ayuda: «Al apagarlo no se borra lo guardado.»
- Botón «Cerrar sesión y borrar datos» (peligro, secundario). Primer clic: cambia a «Confirmar borrado» durante 4 s en el mismo sitio. Segundo clic: borra. Estado: «Datos borrados» (texto de estado, 4 s). Con el navegador abierto, la ayuda dice «Se cerrará el navegador de captura.»

Copy de la barra y los errores (fase 2):

| Dónde | Texto |
|---|---|
| Estado | «Abriendo el navegador…» · «Sin página abierta» · `{host}{ruta}` · «El navegador se cerró» + botón «Abrir de nuevo» |
| Región | `Segmented` «Región»: «Lo visible», «Página entera» |
| Retardo | menú «Retardo»: «Al instante», «En 3 s», «En 5 s» |
| Botones | «Capturar» (en curso: «Capturando…») · «Cancelar» · X «Cerrar navegador de captura» |
| Pasos | «Capturando…» · «Convirtiendo…» · «Guardando imágenes…» · «Creando capas…» + « · {n} s» |
| Aviso de bloqueo | «Jav bloqueó una dirección: es la del propio Jav Design.» · «Jav bloqueó una dirección no permitida.» |
| Errores | Chrome ausente: el `CHROME_MISSING_MESSAGE` de siempre · «No hay ninguna página que capturar.» · «Solo se pueden capturar páginas http o https.» · «La página es demasiado grande para capturarla entera; captura lo visible.» · «El navegador de captura se cerró durante la captura.» · «Ya hay una captura en curso; espera a que termine.» · «Se perdió la conexión con el servidor; la captura se canceló.» |
| Éxito | «Captura creada: «{nombre}» · {n} capas» (+ avisos). Con componentes (fase 3): « · {k} repeticiones como componentes» |

### Fase 4 · Navegador dentro de la app (diseño)
La misma barra, con la vista embebida en el área del lienzo (dividida a la izquierda, redimensionable con `ResizeHandle`, ancho recordado). Atrás, Adelante, Recargar y el campo de URL en la barra. «Elegir elemento» (`Overlay.setInspectMode`: el elemento resaltado rellena la región). «Abrir carpeta…» (diálogo nativo). Selector de dispositivo («Escritorio · 1440», «Tablet · 768», «Móvil · 390», como en 025).

## Estados

| Estado | Fases 0–1 | Fase 2+ (barra de captura) |
|---|---|---|
| Vacío | — | «Sin página abierta». «Capturar» con `aria-disabled` y `data-tip` «Abre una página en el navegador de captura» |
| Cargando | Pasos de 025 sin cambios | «Abriendo el navegador…» con `Loader2` 14 `animate-spin` |
| Lleno | Igual que 025 | URL truncada, región, retardo y «Capturar» activos |
| Cuenta atrás | — | «Capturando en 3…», «Cancelar». El número cambia sin animación |
| Capturando | — | Fantasma en el lienzo. En el pie, spinner + paso + segundos. «Capturar» pasa a «Capturando…» deshabilitado |
| Error | Errores de 025 | Bloque `role="alert"` en la barra (hasta 2 líneas, `break-words`). El fantasma desaparece |
| Reserva a v1 | Invisible para la persona: mismo resultado y mismos avisos | — |
| Navegador cerrado | — | «El navegador se cerró» + «Abrir de nuevo» |
| Sin conexión | — | La barra muestra «Sin conexión con el servidor Jav» y «Capturar» queda deshabilitado. El servidor cierra el navegador cuando muere el socket dueño |
| Desbordado | — | URL larga truncada con `data-tip`. Error largo envuelto |
| Ancho mínimo | — | Lienzo < 520 px: «Lo visible»/«Página entera» pasan a iconos (`Monitor`/`ScrollText`) con `data-tip`, y el retardo a un icono `Timer`. «Capturar» nunca encoge |
| Movimiento reducido | Sin cambios | Sin `fade-in`. El spinner se mantiene. El fantasma ya aparece y desaparece sin animación |

## Diseño visual y movimiento (fase 2+)

- **Barra** (`features/capture/CaptureBar.tsx`): flotante arriba y en el centro del lienzo, como `InteractBar`/`PenBar`. Superficie `--surface`, borde `--border`, radio `--radius-panel`, sombra de panel, alto de control `--control-height-medium` (34 px). Usa las primitivas Arc/Jav: `Segmented` (`ui/fields.tsx`) para la región, `Popover role="menu"` con `menuitemradio` para el retardo y `ui/arc` Button (primario en «Capturar», secundario en «Cancelar»). Punto de estado + texto (el estado nunca depende solo del color). Todo botón de solo icono lleva `aria-label` y `data-tip`.
- **Fantasma** (`features/capture/CaptureGhost.tsx`): overlay en coordenadas del mundo, imagen al 60 % de opacidad, borde discontinuo de 1 px con el acento y etiqueta «Capturando…» (11 px, `text-muted-hi` sobre `--surface-muted`). No captura el puntero.
- **Movimiento**: la barra entra con `animate-fade-in motion-reduce:animate-none` y sale al instante. El menú de retardo usa el `Popover` estándar. Hover con `transition-colors duration-150 motion-reduce:transition-none`. **Nada se anima en el lienzo**: el fantasma y su sustitución por las capas son instantáneos. El spinner se mantiene con movimiento reducido (es estado). Duraciones de `ui/arc/motion-tokens.ts`. Sin tokens nuevos.

## Técnico

### Capas y archivos

- `core/web/snapshot/` (nuevo, puro, sin Node ni DOM): `snapshotTypes.ts` (forma columnar como tipos, `SnapshotView`, `SNAPSHOT_STYLES`, `SNAPSHOT_LIMITS`), `snapshotRead.ts` (lector hostil), `snapshotTree.ts` (árbol compuesto, visibilidad, capa superior y orden, recorte, topes), `snapshotGeometry.ts` (transform → `rot` + caja sin girar), `snapshotStyle.ts` (estilos → `WebStyle`/`WebFont`/`WebFlex`), `snapshotText.ts` (`textBoxes` → tramos, campos vivos, contraseñas), `snapshotDecode.ts` (orquestador en dos fases: `planDecode` → objetivos del ayudante, `finishDecode` → JSON del `WebTree v2`).
- `core/web/webTree.ts` y `core/web/webImport.ts`: ampliación compatible (D3).
- `server/web/`: `captureSource.ts` (contrato), `cdp.ts` (`sendRaw`, `maxMessage` por sesión), `snapshot.ts` (sondeo, snapshot, objetivos del ayudante por `DOM.resolveNode` + un `callFunctionOn`), `snapshotHelper.ts` (funciones del mundo aislado, autocontenidas como `extract.ts`), `decoderPool.ts`, `snapshotWorker.ts` y `importer.ts` (modo, v2 y reserva).
- `server/main.ts`: lee `JAV_WEB_EXTRACTOR` y lo pasa a `createWebImporter`.
- **No se tocan** en las fases 0–1: `server/api/rpc.ts`, `server/api/webRpc.ts`, `server/storage/*`, `server/editor/messages.ts`, `server/mcp.ts`, `core/editorProtocol.ts`, `core/agents/*`, todo `src/editor/`, `desktop/`, `server/web/extract.ts` (v1 queda como reserva estable) y `server/web/{netPolicy,fetcher,fonts,chrome}.ts`.
- Dependencias: `core/web/snapshot/*` solo importa `core`. `server/web/*` importa `core`. El editor no se toca. `tests/architecture.test.ts` no cambia de reglas.

### Seguridad

Checklist (cada punto con prueba en F1 o en la fase indicada):
- [ ] **C1 · Dato hostil del snapshot** (F1): `readSnapshot` reconstruye sin prototipo. Comprueba que cada columna es un arreglo de enteros o índices de `strings` en rango, longitudes coherentes entre columnas, `parentIndex < índice` (orden previo: un ciclo o una referencia hacia delante se rechaza como `contract`), `strings` ≤ 2 M entradas y ≤ 1 MB cada una, claves reservadas descartadas, números finitos y acotados a `WEB_MAX_COORD`, `textBoxes.start/length` dentro del texto de su layout y `layoutIndex` en rango. Recorrido con pila explícita y como mucho `maxVisited` elementos compuestos.
- [ ] **C2 · Contraseñas** (F1): un canario dentro de un `input[type=password]` (y otro dentro de un campo con `-webkit-text-security: disc`) no aparece en el `WebTree`, el documento, la respuesta, `report.json` ni la consola del servidor. Ni el snapshot ni el ayudante se escriben nunca en disco ni en el registro.
- [ ] **C3 · Texto de la página fuera de las respuestas** (F1): con v2 y con la reserva, `ImportWebResult` mantiene exactamente `IMPORT_WEB_RESULT_KEYS` y no contiene el canario (sembrado en texto, `::before`, Shadow DOM, `value` de un campo, `alt`, nombre de fuente y ruta de una redirección).
- [ ] **C4 · Recursos** (F1): tope por sesión CDP de 32 MB, sondeo de 50 000 elementos, worker con `resourceLimits`, `env: {}` y 5 s. El worker no importa módulos de E/S. La salida del worker es ≤ 4 MB y vuelve a pasar `parseWebTree`.
- [ ] **C5 · Sin cambio de superficie** (F1): ni endpoints, ni mensajes WS, ni herramientas MCP, ni claves de respuesta nuevas. `JAV_WEB_EXTRACTOR` solo desde el entorno del servidor. El ayudante corre en el mundo aislado y no muta la página: es la misma garantía que v1 en headless, y obligatoria en vivo.
- [ ] **C6 · Puertos de Jav** (fase 2): bloqueados en loopback, IPs propias y red privada, también a través de un nombre que resuelve a 127.0.0.1, como redirección, como subrecurso y desde un service worker. Sigue habiendo 421 por Host y cierre por Origin.
- [ ] **C7 · Perfil** (fase 2): carpeta 0700 dentro de `JAV_PRIVATE_DIR`, distinta del perfil del editor. Borrar no sigue enlaces y solo actúa sobre la ruta esperada. El perfil temporal se borra siempre. Una sola instancia (candado), argumentos fijos sin `--no-sandbox` ni puerto de depuración (pipe) y el entorno mínimo de 025.
- [ ] **C8 · Solo la persona** (fase 2): `capture:*` solo por el WS del editor, campo a campo y firmado «Tú». `agent`/`chat`/`docId`/`group` del cliente se ignoran. El socket dueño se registra: `capture:take`/`cancel` desde otro socket no hacen nada y cerrar el socket cierra el navegador. `toolsFor` y el MCP no cambian (prueba de que no existe ninguna herramienta `capture`).
- [ ] **C9 · Escritorio** (fase 4): sin preload. Token por lanzamiento fuera del entorno de los agentes y quitado de `process.env`. Vista con sandbox y todo permiso denegado. Política de red en un solo módulo. `jav-local://` con la ruta comprobada y sin escapes. La vista no puede navegar al origen del editor.

Riesgo residual aceptado y anotado: con «Recordar sesiones», las cookies de la sesión viven en el disco de la persona (cifradas por el sistema donde se pueda). La shell de solo lectura de Codex puede leer archivos del usuario. Los canales de salida de los agentes del chat siguen cerrados (025 · D9), así que leer no da forma de exfiltrar.

### Rendimiento
- Medido con `scripts/bench/web-capture.ts` (fase 0: línea base v1; fase 1: v1 y v2), en el mismo proceso. Etapas `launch`, `load`, `settle`, `probe`, `snapshot`, `helper`, `decode` (worker), `parse` (`parseWebTree`), `convert` (`webImportOp`), `applyOps` (documento en blanco en memoria) e `images`. Tamaños: bytes del snapshot, caracteres del árbol y nodos creados. Hilo principal: `monitorEventLoopDelay` y un temporizador de 1 ms que registra el bloqueo máximo durante `snapshot`–`convert`. Percentiles con `scripts/bench/stats.ts`. Con menos de 1000 observaciones, p99 sale como «insuficiente» (política de `performance.md`).
- Riesgo: Chrome for Testing 143 en CI frente a Chrome 152 medido. La prueba de contrato y la reserva lo cubren. Si en 143 falta un campo, CI lo verá como `contract` en el informe y el presupuesto de fidelidad de v2 fallará: no se aprueba en silencio.

## Fase 0 · Medir la línea base (este ciclo)

Fixtures locales (`tests/fixtures/web-capture/`). Cada uno es HTML estático más un `<script>` propio que, al cargar, aplica el «estado vivo» de forma determinista (`showModal()`, `showPopover()`, `input.value = …`, `checked = true`, `scrollTo`). Sin URLs absolutas. Cada uno marca al menos dos regiones `data-capture-region` y lleva el canario `CANARIO-066` en un texto.

| Fixture | Qué ejercita |
|---|---|
| `dialogo.html` | `<dialog>` modal con `::backdrop`, título, campos y botones; el menú «Resultado» desplegado |
| `popover.html` | `popover` abierto anclado a un botón, portal `position: fixed` |
| `shadow.html` | `x-card` con Shadow DOM abierto, slots por nombre y por defecto |
| `pseudo.html` | `::before`/`::after` con texto («★») y con fondo, marcadores de lista |
| `grid.html` | CSS grid de 3 × 3 con huecos (hoy absoluto) |
| `transform.html` | Tarjetas giradas 12° y −30°, una escalada y otra sesgada |
| `tabla.html?filas=N` | Tabla tipo CRM, 7 columnas, N filas (2000 por defecto); bancos con 100, 2000 y 10 000 |
| `formulario.html` | Texto escrito, contraseña escrita (con canario), checkbox y radio marcados, `select` cambiado, `textarea` |
| `fuente-propia.html` | `@font-face` «Propia Fixture» (Inter servida con otro nombre) en precios y párrafos |
| `estado-vivo.html` | El caso de la investigación § 3.2: scroll de página de 500 px, scroll interno, campos, diálogo, popover, Shadow DOM, `::before`, canvas pintado y portal |

`manifest.json`: por fixture, `{ file, device, query?, regions: string[], target: string[] /* regiones que v2 debe mejorar */, canary: true }`.

## Fase 1 · Extractor v2 detrás del importador por URL (este ciclo)

Resumen del recorrido nuevo dentro de `importer.ts`, con modo `auto`:

```
launch (+ precalentar worker) → load → settle → [eagerExpression, como hoy]
→ probe (elementos ≤ 50 000) → [selector: probeSelector + describeNode → backendNodeId]
→ sendRaw(DOMSnapshot.captureSnapshot) → worker.decode(bytes) → plan
→ DOM.resolveNode × objetivos + 1 Runtime.callFunctionOn (ayudante) → worker.helper(json) → tree (JSON v2)
→ WebCapture { tree, images (como hoy, por índice de tree.images), origin, blocked, fonts (@font-face del ayudante → resolveFonts) }
cualquier fallo de V2FallbackReason → extractExpression (v1) en la misma pestaña
```

`webRpc.ts` no cambia: recibe el mismo `WebCapture` y ejecuta el mismo `parseWebTree`.

## Tareas

Restricciones para todas las tareas (cópialas tal cual):
- Cada archivo pertenece a **una sola tarea por fase**. En los archivos compartidos (`src/server/main.ts`, `scripts/build-*.ts`, `.github/workflows/performance.yml`, `AGENTS.md`, `TASKS.md`, `docs/sprints/*`, `.claude/skills/*`), solo cambios **aditivos y acotados**.
- No tocan: `src/server/api/rpc.ts`, `src/server/api/webRpc.ts`, `src/server/storage/*`, `src/server/editor/messages.ts`, `src/server/mcp.ts`, `src/core/editorProtocol.ts`, `src/core/agents/*`, `src/editor/**`, `desktop/**`, `src/server/web/extract.ts`, `src/server/web/{netPolicy,fetcher,fonts,chrome}.ts`.
- Pruebas `node:test` en `tests/`, espejo de `src/` o `scripts/`, **sin navegador ni red real**. Los snapshots grabados son fixtures JSON. `npm run typecheck && npm test` en verde al terminar cada tarea.
- Los scripts que abren puertos usan `assertSafePorts`, bloques fuera de 4573/4574/5173 (sugerido: 4880–4889) y `JAV_PRIVATE_DIR`/documentos temporales. Nunca red real ni Chrome del perfil de la persona.
- No estás solo en el repositorio: conserva los cambios de otras tareas y no reformatees.
- Roles: `core` (lógica pura y bancos) y `security` (servidor, procesos, dato hostil), como en 025.

### Fase 0

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| F0-T1 | core | Diez fixtures de § Fase 0 con estado vivo por script propio, regiones, canario y `manifest.json`. Prueba: el manifiesto es válido, cada archivo existe, ningún fixture tiene URL absolutas ni `http(s)://`, cada uno pesa ≤ 64 KB y tiene ≥ 2 regiones y el canario. | `tests/fixtures/web-capture/*.html`, `tests/fixtures/web-capture/manifest.json`, `tests/scripts/webCapture/fixtures.test.ts` | — |
| F0-T2 | core | Puntuación de píxeles pura: decodificar y codificar PNG de 8 bits RGB/RGBA sin entrelazado (`node:zlib`), diferencia con tolerancia por canal, puntuación total y por región, peores regiones, máscara `diff.png`, esquema de `report.json` y `checkBudgets(report, budgets)`. | `scripts/web-capture/png.ts`, `scripts/web-capture/pixelDiff.ts`, `scripts/web-capture/report.ts`, `tests/scripts/webCapture/png.test.ts`, `tests/scripts/webCapture/pixelDiff.test.ts`, `tests/scripts/webCapture/report.test.ts` | — |
| F0-T3 | security | Arnés: servidor de fixtures en 127.0.0.1 (sirve `tests/fixtures/web-capture/` e Inter de `node_modules` también como «Propia Fixture», `query` incluida, rechaza `..`, enlaces y rutas fuera de la carpeta, registra las peticiones). `runner.ts` en el mismo proceso (`createWebImporter` con una política que permite el puerto del fixture, tiempos por `onStep` y marcas propias, `parseWebTree`, `webImportOp`, `applyOps` sobre un documento en blanco y bloqueo máximo del hilo). `reference.ts` (pestaña de Chrome aislada con `scripts/benchmark/chrome.ts`, mismo viewport y `captureScreenshot` con recorte y cajas de las regiones). | `scripts/web-capture/fixtureServer.ts`, `scripts/web-capture/runner.ts`, `scripts/web-capture/reference.ts`, `tests/scripts/webCapture/fixtureServer.test.ts` | — |
| F0-T4 | core | `scripts/bench/web-capture.ts [--fixture a,b] [--iterations N] [--rows 100,2000,10000] [--out x.json]`: etapas, tamaños y bloqueo del hilo de § Rendimiento, solo con v1. Tabla con `printTable` y JSON con `environment()`. | `scripts/bench/web-capture.ts` | F0-T1, F0-T3 |
| F0-T5 | core | `scripts/check-web-capture.ts [--fixture …] [--port …] [--budgets …] [--out .factory/web-capture] [--update-baseline]`: `render.ts` (servidor y editor aislados con `scripts/benchmark/harness.ts`, `JAV_FONTS_OFFLINE=1`, importación por WS como «Tú» con `embedFonts`, exportación del frame a 1×) + referencia + puntuación. Sale con 1 si hay errores de JS, una corrida incompleta o un presupuesto no cumplido. Graba `baseline.v1.json`, `budgets.json` y `budgets.ci.json` (CI = local con un margen inicial de ×2 en ms y −2 puntos, a calibrar en la primera corrida de CI) y añade un paso a `performance.yml` que sube `.factory/web-capture-ci/` como artefacto. | `scripts/check-web-capture.ts`, `scripts/web-capture/render.ts`, `scripts/web-capture/budgets.json`, `scripts/web-capture/budgets.ci.json`, `scripts/web-capture/baseline.v1.json`, `.github/workflows/performance.yml` (aditivo) | F0-T1, F0-T2, F0-T3 |

**Fase 0 · A en paralelo: F0-T1, F0-T2, F0-T3 · B en paralelo: F0-T4, F0-T5.**

### Fase 1

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| F1-T1 | security | Contratos: `captureSource.ts` (D1, `ExtractorMode`, `V2FallbackReason`) y `snapshotTypes.ts` (forma columnar tipada, `SnapshotView`, `SNAPSHOT_STYLES`, `SNAPSHOT_LIMITS`). Grabador `record-snapshots.ts` (Chrome aislado + servidor de fixtures de F0-T3; graba la respuesta cruda de `captureSnapshot` y la del ayudante por fixture, `tabla` con 100 filas, ≤ 512 KB cada una y ≤ 3 MB en total) y los JSON grabados. Prueba: `SNAPSHOT_STYLES` ⊂ lista blanca de longhands, sin `--` ni shorthands, ≤ 60; los JSON grabados respetan el tamaño. | `src/server/web/captureSource.ts`, `src/core/web/snapshot/snapshotTypes.ts`, `scripts/web-capture/record-snapshots.ts`, `tests/fixtures/web-capture/snapshots/*.json`, `tests/core/web/snapshot/snapshotTypes.test.ts` | Fase 0 |
| F1-T2 | security | Lector hostil `readSnapshot(raw, limits) → SnapshotView` (C1): forma, columnas, índices, orden previo, `strings`, `rareStringData`/`rareBooleanData`, `textBoxes`, topes y error `contract`/`tooBig`. Pruebas hostiles: `__proto__` en `strings` y en claves, índices negativos o fuera de rango, `parentIndex` hacia delante o en ciclo, columnas de distinta longitud, `NaN`/`1e308` en `bounds`, `textBoxes` fuera de su texto, 2 M + 1 cadenas, columnas que no son arreglos, documento sin `layout`. | `src/core/web/snapshot/snapshotRead.ts`, `tests/core/web/snapshot/snapshotRead.test.ts`, `tests/core/web/snapshot/snapshotHostile.test.ts` | F1-T1 |
| F1-T3 | core | Árbol compuesto y geometría sobre `SnapshotView`: raíces de sombra y slots por nombre, `display: contents`, visibilidad (sin layout, `visibility`, `opacity:0`, 0 × 0 sin hijos), pseudo-elementos como nodos, capa superior, `::backdrop` como hueco para el ayudante, orden de pintura (D2), recorte de contenedores con scroll, corte por alto y por `maxVisited`, raíz por `backendNodeId` del selector. `snapshotGeometry`: `matrix`/`matrix3d` afín → `rot` + caja sin girar o `transformed`. | `src/core/web/snapshot/snapshotTree.ts`, `src/core/web/snapshot/snapshotGeometry.ts`, `tests/core/web/snapshot/snapshotTree.test.ts`, `tests/core/web/snapshot/snapshotGeometry.test.ts` | F1-T1 |
| F1-T4 | core | Estilo y texto: estilos computados → `WebStyle`/`WebFont`/`WebFlex` (colores con `cssColorToHex`, sombras ≤ 4, radios, bordes por lado, fondos con `url()` → índice de `images` desde `currentSourceURL`/`background-image`). `textBoxes` → tramos por bloque (≤ `maxRuns`; si no, un estilo y `mixed`). Campos vivos (`inputValue`, `textValue`, `inputChecked`, `optionSelected` → texto de la opción), contraseñas y `-webkit-text-security` (C2), `control`/`checked`. | `src/core/web/snapshot/snapshotStyle.ts`, `src/core/web/snapshot/snapshotText.ts`, `tests/core/web/snapshot/snapshotStyle.test.ts`, `tests/core/web/snapshot/snapshotText.test.ts` | F1-T1 |
| F1-T5 | core | `WebTree v2` compatible (D3): `parseWebTree` acepta `v: 2`, `rot`, `control`/`checked`, `secret` y su regla y `counts.pseudo` como ignorados. `webTreeToNode`: `rot` → `rotation`, casilla y radio. Solo casos nuevos en las pruebas existentes; los de v1 siguen idénticos. | `src/core/web/webTree.ts`, `src/core/web/webImport.ts`, `tests/core/web/webTree.v2.test.ts`, `tests/core/web/webImport.v2.test.ts` | — |
| F1-T6 | security | CDP y ayudante: `sendRaw` y `maxMessage` por sesión en `cdp.ts` (D6). `snapshot.ts`: sondeo, `captureSnapshot` con `SNAPSHOT_STYLES`, `selector → backendNodeId`, objetivos por `DOM.resolveNode` + un `callFunctionOn`. `snapshotHelper.ts` (SVG sobre copia, color de `::backdrop`, `@font-face` con los topes de 025; autocontenido, sin mutar). Pruebas con CDP falso: marcos crudos partidos y pegados, prefijo distinto → camino normal (`rawFallback`), 32 MB + 1 → `tooBig`, el ayudante no llama a ningún setter (prueba con un DOM falso que registra escrituras). | `src/server/web/cdp.ts`, `src/server/web/snapshot.ts`, `src/server/web/snapshotHelper.ts`, `tests/server/web/cdp.raw.test.ts`, `tests/server/web/snapshot.test.ts` | F1-T1 |
| F1-T7 | security | Worker (D4): `snapshotWorker.ts` (protocolo `decode`/`plan`/`helper`/`tree`/`error`, solo `core`), `decoderPool.ts` (precalentar, transferir, 5 s, `resourceLimits`, `env: {}`, `terminate` siempre, códigos `workerUnavailable`/`workerTimeout`/`workerMemory`) y la entrada `webSnapshotWorker.mjs` en las tres compilaciones. Pruebas con un worker inyectado (lento, que revienta memoria, que no arranca) y una prueba de importaciones prohibidas en el worker. | `src/server/web/snapshotWorker.ts`, `src/server/web/decoderPool.ts`, `scripts/build-desktop.ts` (aditivo), `scripts/build-cli.ts` (aditivo), `scripts/build-extension.ts` (aditivo), `tests/server/web/decoderPool.test.ts`, `tests/server/web/snapshotWorker.test.ts` | F1-T1 |
| F1-T8 | core | Orquestador `snapshotDecode.ts` (`planDecode`, `finishDecode` → JSON v2 ≤ 4 MB). Paridad con los snapshots grabados: cada fixture decodifica y pasa `parseWebTree`; `formulario` trae el texto escrito y la contraseña enmascarada; `shadow` incluye los nodos del Shadow DOM; `pseudo` trae «★»; `transform` trae `rot` 12/−30 y `transformed` en escala y sesgo; `dialogo` tiene el diálogo y su fondo al final de la raíz; `estado-vivo` no depende del scroll. Canario de contraseña ausente del JSON. | `src/core/web/snapshot/snapshotDecode.ts`, `tests/core/web/snapshot/snapshotDecode.test.ts` | F1-T2, F1-T3, F1-T4, F1-T5 |
| F1-T9 | security | Integración (D5): `importer.ts` con `extractor: ExtractorMode` (`auto` por defecto), el recorrido de § Fase 1, la reserva a v1 en la misma pestaña por cada `V2FallbackReason`, el registro del motivo (solo el código), `@font-face` del ayudante hacia `resolveFonts` y el reloj de 45 s respetado. `main.ts` lee `JAV_WEB_EXTRACTOR`. Pruebas con el Chrome falso ampliado (responde a `captureSnapshot` con los JSON grabados): mismo contrato `WebCapture`, una reserva por cada motivo, `v2` sin reserva, el selector y la cancelación matan el worker y Chrome. `webRpc.v2.test.ts` (importador falso que devuelve un árbol v2 con canarios): un solo commit, `IMPORT_WEB_RESULT_KEYS` sin cambios, sin canario en la respuesta (C3). | `src/server/web/importer.ts`, `src/server/main.ts` (aditivo), `tests/server/web/importer.v2.test.ts`, `tests/server/api/webRpc.v2.test.ts` | F1-T6, F1-T7, F1-T8 |
| F1-T10 | core | Medida y documentación: `--extractor v1,v2,auto` en el runner, el banco y el check. Corre los dos extractores, escribe `baseline.v2.json` y los presupuestos v2 (local y CI) y confirma los criterios de fidelidad y tiempo. Documenta: AGENTS.md (comandos `check-web-capture` y `bench/web-capture`, `core/web/snapshot/` en la arquitectura, `JAV_WEB_EXTRACTOR`), `docs/sprints/editor-features.md` (línea de importar web), `docs/sprints/performance.md` (presupuestos de la 066), `docs/sprints/architecture-tree.md`, la sección «Captura web en vivo (spec 066)» de `jav-security` con C1–C5 y una fila en su tabla, y `TASKS.md`. | `scripts/web-capture/runner.ts`, `scripts/bench/web-capture.ts`, `scripts/check-web-capture.ts`, `scripts/web-capture/budgets.json`, `scripts/web-capture/budgets.ci.json`, `scripts/web-capture/baseline.v2.json`, `AGENTS.md`, `TASKS.md`, `docs/sprints/editor-features.md`, `docs/sprints/performance.md`, `docs/sprints/architecture-tree.md`, `.claude/skills/jav-security/SKILL.md` (todos aditivos) | F1-T9 |

**Fase 1 · A en paralelo: F1-T1, F1-T5 · B en paralelo: F1-T2, F1-T3, F1-T4, F1-T6, F1-T7 · C: F1-T8 · D: F1-T9 · E: F1-T10.**

Notas del reparto:
- `snapshotTypes.ts` (F1-T1) es el contrato entre el lector (F1-T2), el árbol (F1-T3), el estilo y texto (F1-T4) y el worker (F1-T7). Las tareas de la fila B trabajan contra `SnapshotView` con vistas sintéticas. Los JSON grabados solo los usan F1-T8 y F1-T9.
- F1-T5 es independiente: el contrato v2 está escrito en D3.
- `runner.ts`, `bench/web-capture.ts`, `check-web-capture.ts` y los presupuestos pasan de la fase 0 (F0-T3, F0-T4, F0-T5) a F1-T10 en la fase 1.
- F1-T9 es la única que toca `importer.ts` y `main.ts`. Si pasa de ~300 líneas, la secuencia v2 se extrae a `src/server/web/extractV2.ts` dentro de la misma tarea.

## Criterios de aceptación

### Fase 0
- [ ] `npm run typecheck && npm test` en verde. Las pruebas de `tests/scripts/webCapture/` no lanzan Chrome ni abren la red.
- [ ] `npx tsx scripts/bench/web-capture.ts --iterations 20` imprime, para cada fixture y tamaño de `tabla` (100, 2000, 10 000), los ms por etapa, los bytes y nodos y el bloqueo máximo del hilo, con el extractor v1, y guarda el JSON.
- [ ] `npx tsx scripts/check-web-capture.ts` sale con 0 en local, con una puntuación total y por región para los 10 fixtures, `diff.png` y `report.json`. `baseline.v1.json` queda versionado. Un fixture sin regiones o con un error de JS hace que salga con 1 (probado forzándolo).
- [ ] El paso nuevo de `performance.yml` ejecuta el check con `budgets.ci.json` y sube el artefacto. Ningún fixture hace peticiones fuera de 127.0.0.1 (registro del servidor de fixtures).
- [ ] Los huecos de v1 quedan medidos y nombrados en `report.json` (regiones `target` de `formulario`, `shadow`, `pseudo`, `transform` y `estado-vivo`).

### Fase 1
- [ ] Con `JAV_WEB_EXTRACTOR` sin definir (`auto`), «Importar web…» y `jav_import_web` usan v2. El WS `web:import`, `web:progress` (mismos pasos), `web:imported`, el esquema de `jav_import_web` e `IMPORT_WEB_RESULT_KEYS` no cambian (las pruebas existentes de `webRpc`, `messages.webImport` y `mcp.catalog` pasan sin tocarlas).
- [ ] **Fidelidad**: en cada fixture, la puntuación de v2 es ≥ la de v1 (sin regresión) y, en cada región `target`, estrictamente mayor. En `formulario` se ve el texto escrito y «••••••••». En `shadow` sale el contenido de `x-card`. En `pseudo`, «★». En `transform`, capas con `rotation` 12 y −30. En `estado-vivo`, el resultado es el mismo con o sin scroll previo.
- [ ] **Rendimiento** (local, `bench/web-capture.ts`, p50 de ≥ 20 iteraciones): `probe` + `snapshot` + `helper` ≤ 150 ms en los fixtures de ≤ 5 k elementos y ≤ 600 ms en `tabla` con 2000 filas (~16 k elementos). `decode` en el worker ≤ 100 ms y ≤ 500 ms respectivamente. Bloqueo máximo del hilo principal entre `snapshot` y `convert` ≤ 16 ms. Total de v2 ≤ total de v1 + 10 % en cada fixture. Los presupuestos de CI se cumplen en `performance.yml`.
- [ ] **Reserva**: cada `V2FallbackReason` forzado en `importer.v2.test.ts` produce un `WebCapture` de v1 válido dentro de los 45 s. `JAV_WEB_EXTRACTOR=v1` restaura el camino de hoy en `tree`, idéntico al v1 de la base (`8f3f28b`) salvo las diferencias intencionales de compatibilidad de abajo. Una página de más de 50 000 elementos no pide el snapshot.
  - **Cambio intencional de compatibilidad de v1** (antes «byte a byte»; se corrigió v1 junto con v2 para que la reserva no dé peor resultado que hoy en lo que ya estaba mal). Diferencias permitidas en el `tree` crudo de v1 frente a la base, y ninguna más:
    1. **Texto de bloques con `runs`**: `text` es el del bloque y conserva `\n` (`<br>`, `pre`/`pre-line`); la base unía los tramos con un espacio. Mismos caracteres visibles y mismos `runs`; `parseWebTree` (`webRunsText`) solo lo acepta si coincide con los tramos salvo blancos.
    2. **Flex `flow-start`/`flow-end`**: Chrome reciente los da en `getComputedStyle`; el crudo no cambia y `parseWebTree` (`webFlexKeyword`) los normaliza a `flex-start`/`flex-end` para v1 y v2.
    3. **Máscara de `-webkit-text-security`** (C2): texto, campos (`input`/`textarea`/`select`/`button`) y texto de SVG pintados con símbolos salen como «••••••••» (una máscara por nodo o tramo, sin longitud); `foreignObject` sale de la copia del SVG. Etiquetas de `<button>` sin saltos de `<br>` (como `textContent`).
  - Prueba: `tests/server/web/extract.compat.test.ts` (con `CHROME_PATH`) ejecuta en el mismo DOM de `estado-vivo` (sin secretos) el v1 de hoy y el de `8f3f28b`, regenerado desde git en una carpeta temporal fuera del repo (sin referencia grabada ni texto de páginas en disco), y exige igualdad del árbol crudo salvo la diferencia 1 (las 2 y 3 no cambian el crudo de ese fixture). Sin la base en el historial (clon superficial) solo se omite esa comparación.
- [ ] **Seguridad**: C1–C5 cumplidos con sus pruebas (`snapshotRead`, `snapshotHostile`, `snapshotText`, `snapshotDecode`, `cdp.raw`, `snapshot`, `decoderPool`, `snapshotWorker`, `importer.v2`, `webRpc.v2`).
- [ ] `npm run cli:build` y `npm run desktop:build` producen `webSnapshotWorker.mjs` junto a `server.mjs`, y una importación con el servidor empaquetado usa v2 (motivo de reserva ausente en la consola).
- [ ] `npm run typecheck && npm test` en verde. `npx tsx scripts/ui-shots.ts --port 4871 --out .factory/shots/spec066 --states web-import-done,web-import-hostile,web-import-agent` sale con 0 (los estados de 025 siguen pasando con v2).
- [ ] AGENTS.md, `docs/sprints/{editor-features,performance,architecture-tree}.md`, TASKS.md y `jav-security` describen v2, la reserva y los comandos nuevos.

### Fase 2 · Navegador de captura (diseño; criterios para cuando se implemente)
- [ ] «Capturar web…» abre Chrome con el perfil de captura. La persona inicia sesión, la cierra y vuelve a abrir: la sesión sigue (con «Recordar sesiones» encendido) o desaparece (apagado).
- [ ] Desde un fixture con el diálogo abierto, un campo escrito y un popover, «Capturar» («Lo visible») crea un lote «Capturar web» con ese estado. El fantasma aparece en < 100 ms (medido desde el clic hasta el primer frame pintado). Las capas, en ≤ 0,8 s. ⌘Z lo quita entero. La página **no** cambia de scroll ni de foco por capturar.
- [ ] Las imágenes protegidas por cookie del fixture salen de `getResourceContent`/`getResponseBody` sin ninguna petición nueva (registro del fixture).
- [ ] C6–C8 con pruebas. «Cerrar sesión y borrar datos» deja la carpeta vacía en 0700 y no sigue enlaces sembrados.
- [ ] Estados de `ui-shots`: `capture-bar` (vacío, lleno, cuenta atrás, capturando, error, cerrado, estrecho, movimiento reducido) y `capture-settings`.

### Fase 3 · Escalado
- [ ] `webSimplify` reduce ≥ 30 % los nodos de `estado-vivo` y `tabla` sin bajar la puntuación de píxeles más de 0,5 puntos.
- [ ] `tabla` con 600 filas da 1 componente y 599 instancias con `overrides` de texto. Editar el componente cambia todas las filas. El aviso lo dice.
- [ ] Revisión de rendimiento firmada antes de activar `lane: "import"` con `tabla` de 10 000 nodos: lote + delta ≤ 400 ms, persistencia fuera del hilo principal (`docSerializer`), memoria del historial medida y documentada en `docs/optimize/`. El parámetro `lane` se rechaza por `POST /api/rpc`, el WS y el MCP (prueba).
- [ ] Más de 10 000 nodos → página nueva «Captura · {host}» con aviso. El lienzo actual responde durante la captura (≤ 16 ms por tramo).

### Fase 4 · Escritorio
- [ ] La vista embebida captura con el mismo extractor. Prueba de contrato del snapshot contra Electron 44 (`textBoxes`, OOPIF con `Target.setAutoAttach`).
- [ ] C9 con pruebas (`tests/desktop/captureNet.test.ts`, `captureView.test.ts`, token). La vista no puede abrir el origen del editor ni ningún puerto de Jav. Abrir DevTools y cerrarlas vuelve a conectar.
- [ ] «Abrir carpeta…» sirve solo esa carpeta por `jav-local://`. `../`, enlaces simbólicos y archivos no regulares se rechazan.
- [ ] «Elegir elemento» rellena la región. El selector de dispositivo cambia el viewport de la vista.

### Fase 5 · Fidelidad
- [ ] Degradados CSS lineales, radiales y cónicos → pinturas de Jav (spec 012). Canvas, vídeo e iframes de otro origen → recorte de la captura de pantalla. Transformaciones no expresables → raster con aviso. Opción «Mantener captura de referencia» (capa oculta y bloqueada debajo).
- [ ] Cada mejora sube la puntuación de su fixture y actualiza el presupuesto. Ninguna baja otra región.

### Fase 6 · Extensión
- [ ] No se implementa sin una decisión nueva de la persona con datos de uso (D16).

## Preguntas abiertas

Ninguna bloquea las fases 0 y 1. Para las fases siguientes, decididas arriba de forma reversible:
1. **Componentizar por defecto** (D7): activado con ≥ 8 repeticiones e indicado en el aviso. Si sorprende, pasa a desactivado por defecto sin cambiar el formato.
2. **Apagar «Recordar sesiones» no borra** (D10): borrar es una acción aparte y explícita. Si la persona prefiere que apagar borre, es un cambio de copy y de una llamada.
3. **Atajo para «Capturar»** (fase 2): sin atajo global, porque la persona suele estar en la ventana de Chrome cuando captura. Enter con el foco en la barra.
4. **Red privada como destino en vivo** (D11): permitida porque navega la persona. Si se quiere el criterio de 025, basta con `JAV_WEB_IMPORT_PRIVATE`.
