# 066 · Captura web en vivo

Pedido: la persona navega por una web o una app (con su sesión, diálogos y menús abiertos, formularios rellenos, `localhost`, archivos locales de una carpeta elegida) y con un clic convierte lo que ve en capas editables de Jav. Como el navegador con «Capture/Import» de pen.dev, pero mejor: escalable, rápido y con fidelidad **medida**.

Base: `docs/research/captura-web-en-vivo.md` (2026-12-03, mediciones con Chrome 152 en macOS arm64). Esta spec convierte esa investigación en decisiones, contratos, tareas y criterios, y no contradice sus mediciones. Aviso de numeración: la § 5 de la investigación usa una numeración antigua (headed = «fase 1», escritorio = «fase 2»). Aquí manda la de su § 9: **0** medida, **1** extractor v2, **2** navegador con ventana, **3** escalado, **4** escritorio, **5** fidelidad, **6** extensión.

**Alcance:** las fases 0 y 1 están hechas (rama `feat/066-captura-web-v2`). Las fases 2–5 tienen su desglose en § «Tareas · fases 2 a 5», escrito sobre el código de esa rama. La fase 6 queda como diseño, sin tareas (D16).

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
3. **Ayudante** en el mundo aislado, síncrono y sin mutar la página. La capa superior se descubre en la página, antes de podar (`snapshotHelper.ts · findTopLayer`: `:modal`/`:popover-open`, ≤ 8 en orden de documento; los que pasen del tope se pierden sin aviso, límite conocido), con `Runtime.getProperties` + `DOM.describeNode` para su `backendNodeId`; el resto de objetivos que pidió el decodificador (D4: SVG en línea ≤ `WEB_LIMITS.maxSvgs` = 300 —40 hasta 2026-12-05: una barra de herramientas real perdía la mitad de sus iconos; el coste lo acotan el tope de nodos del lote y el presupuesto de bytes— y desplegables `<select>` sin layout en su opción elegida ≤ 64) se resuelven con `DOM.resolveNode({ backendNodeId, executionContextId })` (dentro del mismo reloj del ayudante: si vence durante la resolución, la llamada final no se envía) y llama **una** vez a `Runtime.callFunctionOn` con ellos como argumentos. Devuelve: el XML de cada SVG serializado sobre una **copia** limpiada con lista blanca de elementos y atributos (`core/web/webSvg.ts`, `server/web/svgCopy.ts`; sin texto, `title`/`desc`/`metadata`/`foreignObject`/`style`, `aria-*`/`data-*`; ids renombrados; los valores de atributos permitidos se copian tal cual) (antes de quitar `<style>`/`class`/`style`, la copia recibe el estilo computado que lee el conversor: `fill`/`stroke`/`stroke-width`/`opacity`/`color`, `stop-*`, `fill-opacity`/`stroke-opacity`/`fill-rule`/`stroke-linecap`/`stroke-linejoin`/`stroke-dasharray` si no son los iniciales, `display: none` salvo en `<symbol>` y `visibility`; la misma función en v1 y v2), la etiqueta de cada desplegable pedido **por su `backendNodeId`** (opción elegida, estilo efectivo —select, opción, `<optgroup>` y ≤ 64 descendientes— y texto leídos en la misma llamada; protegida → solo «había texto»; el decodificador usa esa etiqueta y nunca el texto del snapshot, y sin ella enmascara: así un cambio de selección entre snapshot y ayudante no deja salir texto antiguo ni un desplegable protegido enmascara a los públicos), el color computado de `::backdrop` de cada diálogo y las reglas `@font-face` legibles (los mismos topes que hoy). No hay que emparejar por orden: cada resultado va con su `backendNodeId`.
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
{ type: "plan"; targets: { svg: number[]; topLayer: number[] } } // backendNodeIds, ≤ 300 (maxSvgs) + ≤ 8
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
- El texto de la página **nunca sale por respuestas, avisos, registro, actividad ni nombres**: `capture:done` lleva el mismo resumen sin texto que `ImportWebResult` (con un canario en las pruebas). El nombre del frame se construye con el host y el tamaño («{host} · Captura {w}×{h}»), nunca con el título. La captura de referencia (fase 5, opcional) es un adjunto del documento como cualquier imagen. La URL actual solo va al socket del editor que abrió el navegador, para la barra. No se guarda en el documento ni en `.agents.json`. Precisión (no cambia la decisión): el contenido capturado entra al documento como cualquier importación y los agentes con acceso al documento lo leen (`jav_get_nodes`, contexto de selección); lo que se garantiza es que la captura en sí no les da un canal propio.

### D13 · Escritorio (fase 4)

- `WebContentsView` en la ventana del editor (`BrowserView` está obsoleto y `<webview>` desaconsejado). Sesión propia: `persist:jav-capture` si D10 está activado, partición en memoria si no. `sandbox`, `contextIsolation`, **sin preload**. `setPermissionRequestHandler` y `setPermissionCheckHandler` lo deniegan todo. `will-download` se cancela. `setWindowOpenHandler` abre en la misma vista. `webRequest.onBeforeRequest` (`<all_urls>`, también `webSocket`) aplica D11 desde **un único módulo** (`desktop/captureNet.ts`), porque Electron solo admite un oyente por evento y por sesión.
- CDP con `webContents.debugger.attach("1.3")` desde el proceso principal: el extractor v2 es el mismo. Abrir DevTools sobre la vista desconecta el depurador: la UI lo detecta y se vuelve a conectar al cerrarlas.
- **Canal sin preload**: el editor manda `capture:*` por su WS al servidor. El proceso principal habla con el servidor por un canal propio autenticado con un **token por conexión** (32 bytes aleatorios) que el proceso principal entrega al servidor hijo por el canal IPC que ya existe (`desktopIpc.ts`), nunca por el entorno (`ps eww` lo vería); se gasta al usarse y nunca llega a los agentes (contrato en F4-T4/F4-T5). Si el escritorio reutiliza un servidor sano que no lanzó él, no conoce el token: la vista embebida no está disponible y se usa `HeadedChromeSource`, con aviso. La geometría de la vista la fija el proceso principal a partir de un rectángulo que publica el editor (como mucho uno por fotograma).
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
- Fase 2 (medido el 2026-12-04, `check-live-capture.ts`): la captura en vivo **sí** cuenta el commit (`webImportOp` + `applyOps`) en la fila de los 16 ms, porque va en el mismo mensaje. `tabla?filas=2000` con «Página entera» bloqueaba 17,6 ms p50 (carga 20) y 12,6 ms p50 (carga ≈ 4,5) con los dos en un solo tramo. `webCommit.ts` cede un turno del bucle (`setTimeout(0)`) entre convertir y el lote: 7,3–9,8 ms p50 en seis corridas (máx 12,3–19,5). Sin desviación del presupuesto; números y perfil en `docs/sprints/performance.md` › «Captura en vivo». Con el carril (F3-T4, 10 000 nodos) `applyOps` crece: se vuelve a medir al encenderlo.

### D16 · Extensión (fase 6, abierta)

Fuera de alcance. Solo se reabre con datos de uso de las fases 2 y 4. Requisitos mínimos si llega: emparejamiento con un token mostrado en Ajustes (nunca en el chat), origen de la extensión fijado en el servidor, la misma decodificación hostil y un modelo de amenazas propio, porque la extensión ve todas las pestañas.

## Experiencia

### Fases 0 y 1 (este ciclo)
Sin cambios de interfaz. «Documentos» › «Importar web…» y `jav_import_web` funcionan igual, con mayor fidelidad: valores de los campos que pone la página, Shadow DOM, `::before`/`::after`/marcadores de lista, tramos de texto por línea medidos por el motor y elementos girados como capas giradas. Los textos, avisos y pasos (`WEB_IMPORT_STEPS`) no cambian.

### Fase 2 · Navegador de captura (diseño)
1. «Documentos» › **«Capturar web…»** (debajo de «Importar web…», icono `AppWindow` 14, `data-tip` «Abre un navegador para capturar lo que ves como capas»). En escritorio, Archivo › «Capturar web…». También en la paleta ⌘K (`app:captureWeb` en el grupo «Documento» de `commandModel.ts`, junto a `app:importWeb`; palabras «capturar navegador web página sesión»; `MENU_META` de `commandCatalog.ts` no se toca). Sin atajo global.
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
| Errores | Chrome ausente: el `CHROME_MISSING_MESSAGE` de siempre · «No hay ninguna página que capturar.» · «Solo se pueden capturar páginas http o https.» · «La página es demasiado grande para capturarla entera; captura lo visible.» · «El navegador de captura se cerró durante la captura.» · «Ya hay una captura en curso; espera a que termine.» · «Se perdió la conexión con el servidor; la captura se canceló.» · «El navegador de captura está abierto en otra ventana del editor.» · «El navegador de captura está abierto en otra instancia de Jav Design.» · «No se pudo convertir la página; vuelve a intentarlo.» · «La página es demasiado compleja para capturarla.» |
| Cerrado de forma inesperada | «El navegador de captura se cerró de forma inesperada.» + «Abrir de nuevo» |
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
| Navegador cerrado | — | «El navegador se cerró» + «Abrir de nuevo». Si salió de forma inesperada (`crashed`): «El navegador de captura se cerró de forma inesperada.» + «Abrir de nuevo» |
| Sin conexión | — | La barra muestra «Sin conexión con el servidor Jav» y «Capturar» queda deshabilitado. El servidor cierra el navegador cuando muere el socket dueño |
| Desbordado | — | URL larga truncada con `data-tip`. Error largo envuelto |
| Ancho mínimo | — | Lienzo < 520 px: «Lo visible»/«Página entera» pasan a iconos (`Monitor`/`ScrollText`) con `data-tip`, y el retardo a un icono `Timer`. «Capturar» nunca encoge |
| Movimiento reducido | Sin cambios | Sin `fade-in`. El spinner se mantiene. El fantasma ya aparece y desaparece sin animación |

## Diseño visual y movimiento (fase 2+)

- **Barra** (`features/capture/CaptureBar.tsx`): flotante arriba y en el centro del lienzo, como `InteractBar`/`PenBar`. Superficie `--surface`, borde `--border`, radio `--radius-panel`, sombra de panel, alto de control `--control-height-medium` (34 px). Usa las primitivas Arc/Jav: `Segmented` (`ui/fields.tsx`) para la región, `Popover role="menu"` con `menuitemradio` para el retardo y `ui/arc` Button (primario en «Capturar», secundario en «Cancelar»). Punto de estado + texto (el estado nunca depende solo del color). Todo botón de solo icono lleva `aria-label` y `data-tip`.
- **Convivencia con Interactuar**: con la herramienta Interactuar activa, `InteractBar` ocupa la franja superior y la barra de captura baja una fila (`top-15`; `top-23` sin conexión) para no taparla; durante la captura la región queda inerte (`aria-disabled`, atenuada al 40 %) y «Capturar» con `aria-disabled` se ve igual de apagado.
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
- [ ] **C5 · Sin cambio de superficie** (solo fase 1; la fase 2 añade `capture:*` y la 4 el puente, con C8 y C9): ni endpoints, ni mensajes WS, ni herramientas MCP, ni claves de respuesta nuevas. `JAV_WEB_EXTRACTOR` solo desde el entorno del servidor. El ayudante corre en el mundo aislado y no muta la página: es la misma garantía que v1 en headless, y obligatoria en vivo.
- [ ] **C6 · Puertos de Jav** (fase 2; `core/web/livePolicy.ts`, `server/web/liveNet.ts`): bloqueados en loopback, IPs propias (releídas en cada decisión) y red privada, también a través de un nombre que resuelve a 127.0.0.1, como redirección, como subrecurso, desde un service worker que despierta sin página y desde una pestaña nueva (auto-attach del navegador con `waitForDebuggerOnStart`: ninguna petición antes de `Fetch.enable`). Sigue habiendo 421 por Host y cierre por Origin. El registro nunca lleva la URL bloqueada.
- [ ] **C7 · Perfil** (fase 2; `server/web/headedChrome.ts`, `captureProfile.ts`, `captureSettings.ts`, `headedSource.ts`): carpeta 0700 dentro de `JAV_PRIVATE_DIR`, distinta del perfil del editor. Borrar no sigue enlaces, solo actúa sobre la ruta esperada y no borra si el candado es de otra instancia viva (`profileLocked`). El perfil temporal se borra siempre. Una sola instancia (candado), argumentos fijos sin `--no-sandbox` ni puerto de depuración (pipe), descargas denegadas y el entorno mínimo de 025 más una lista blanca exacta por plataforma (pantalla y bus de sesión en Linux; `HOME` real solo en el perfil persistente, para que el almacén del sistema cifre las cookies). `capture-last.json` (origen + ruta de la última página, 0600) solo con «Recordar sesiones»; se borra al apagarlo y cerrar, y con «Cerrar sesión y borrar datos».
- [ ] **C8 · Solo la persona** (fase 2; `server/editor/captureMessages.ts`, `server/api/captureRpc.ts`): `capture:*` solo por el WS del editor, campo a campo y firmado «Tú». `agent`/`chat`/`docId`/`group` del cliente se ignoran. El socket dueño se registra: `capture:take`/`cancel` desde otro socket no hacen nada y cerrar el socket cierra el navegador. `toolsFor` y el MCP no cambian (prueba con los nombres nuevos exactos). Errores solo con textos fijos de `captureCopy`, nunca `err.message`.
- [ ] **C9 · Escritorio** (fase 4; `desktop/captureNet.ts`, `captureView.ts`, `captureViewPolicy.ts`, `captureBridge.ts`, `localFolder.ts`, `server/web/desktopBridge.ts`, `desktopSource.ts`): sin preload. Token por conexión entregado por el canal IPC del proceso hijo (nunca por el entorno), consumido al usarse. Solo el renderer nativo (`hub.nativeEditors`) controla la vista. Lista blanca de métodos CDP con el mundo aislado obligatorio en `Runtime.evaluate`, `DOM.resolveNode` y `Runtime.callFunctionOn`. Vista con sandbox y todo permiso denegado. Política de red en un solo módulo; una página `jav-local` cuenta como pública. `jav-local://` (`standard`, `secure`, sin CORS) con la ruta comprobada, sin escapes y sin carpetas demasiado amplias. La vista no puede navegar al origen del editor.
- [ ] **C10 · Carril de importación** (fase 3; `core/operations/limits.ts`, `ops.ts`, `server/api/batchGuard.ts`, `rpc.ts`): `BATCH_LANE` es un símbolo, imposible por JSON; `lane` de texto se rechaza en `POST /api/rpc`, no existe en el MCP y el WS lo descarta al construir los parámetros. Solo lo ponen `webCommit` para la captura y el `web:import` de la persona, nunca `jav_import_web` del MCP. Apagado sin la revisión de rendimiento aprobada.

Riesgo residual aceptado y anotado: con «Recordar sesiones», las cookies de la sesión viven en el disco de la persona (cifradas por el sistema donde se pueda). La shell de solo lectura de Codex puede leer archivos del usuario. Los canales de salida de los agentes del chat siguen cerrados (025 · D9), así que leer no da forma de exfiltrar. Además:
- `capture-last.json` guarda en disco una URL (origen + ruta) que controla la página; solo con «Recordar sesiones» y sin query ni fragmento.
- Un proceso local del mismo usuario puede abrir `/ws` falsificando `Origin` y mandar `capture:*`: es el mismo nivel de riesgo que leer el perfil del disco; Host/Origin frenan a las páginas web, no a procesos locales.
- DNS rebinding contra servicios locales que no son Jav lo hace igual cualquier Chrome; Jav solo se protege a sí mismo (421 por Host, Origin exacto y puertos de Jav bloqueados).
- La escalada de pública a privada no se reproduce en la prueba real de F2-T14 (el fixture es loopback): la cubre solo `livePolicy.test.ts`.
- Escritorio: el token no viaja por el entorno (el entorno inicial de un proceso lo ve cualquier proceso del usuario con `ps eww` o `/proc/<pid>/environ`); va por IPC, uno por conexión. Aun así, un proceso local que gane la carrera a la conexión del escritorio no tiene el token y recibe 401.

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

## Tareas · fases 2 a 5

Desglose ejecutable de las fases 2–5 sobre el código de la rama `feat/066-captura-web-v2` (fases 0–1 hechas). La fase 6 queda fuera (D16): no tiene tareas. Las decisiones D1–D16 no se reabren; donde esta sección fija un detalle que la spec dejaba abierto (nombre de un mensaje, un tope, un texto nuevo), lo dice con «(se fija aquí)». Revisada contra el código de la rama (crítica de fases 2–5 aplicada; los puntos rechazados están al final de la sección).

### Reglas comunes (cópialas en cada encargo)

- **Propiedad de archivos**: cada archivo pertenece a **una sola tarea por ola**. Si una tarea de otra fase ya lo tocó, se edita después de que esa tarea esté integrada (la dependencia está en la tabla). En los compartidos (`src/server/main.ts`, `src/server/editor/messages.ts`, `src/server/editor/hub.ts`, `src/core/editorProtocol.ts`, `src/editor/services/net.ts`, `src/editor/features/canvas/Overlay.tsx`, `src/editor/features/settings/GeneralSettingsBody.tsx`, `desktop/main.ts`, `desktop/menu.ts`, `scripts/ui-shots.ts`, `scripts/shots/agentGroups.ts`, `scripts/web-capture/runner.ts`, `scripts/check-web-capture.ts`, `tests/server/web/fakeChrome.ts`, `tests/fixtures/web-capture/manifest.json`, `tests/scripts/webCapture/fixtures.test.ts`, `AGENTS.md`, `TASKS.md`, `docs/sprints/*`, `.claude/skills/*`), solo cambios **aditivos y acotados**.
- **Cambios no aditivos declarados** (los únicos; cada uno con prueba de que lo anterior no cambia): F2-T8 refactoriza `webRpc.ts` para usar `webCommit.ts` (las pruebas de `webRpc` pasan sin tocarlas); F2-T9 saca `createDecoderPool()` de la llamada en línea de `main.ts` (hoy dentro de `createWebImporter`) a una constante compartida por el importador y la captura; F4-T4 pasa el `WebSocketServer` de `/ws` (`main.ts`, hoy `{server, path: "/ws"}`) a `noServer` con un enrutado de `upgrade` propio (`/ws` responde igual: prueba de que Host, Origin, `maxPayload` y el 400 de rutas desconocidas no cambian).
- **Superficie** (D12, C8): ninguna tarea añade métodos al objeto `rpc` de `POST /api/rpc`, herramientas MCP, entradas en `core/agents/tools.ts` ni claves en `IMPORT_WEB_RESULT_KEYS`. La captura en vivo solo entra por el WS del editor (`capture:*`) y, en la fase 4, por el canal del escritorio autenticado.
- **Sin Chrome en `npm test`** (CI de `ci.yml` oculta Chrome): las pruebas de `tests/` usan clientes CDP falsos en proceso o `tests/server/web/fakeChrome.ts`. Lo que necesita un Chrome o un Electron reales va en `scripts/` (o en pruebas con `{ skip: process.env.CHROME_PATH ? false : "sin CHROME_PATH" }`, patrón de `extract.secret.test.ts`) y se acredita en `performance.yml` o a mano con su informe. Un script nunca sustituye a la prueba unitaria de su contrato.
- **Sin red en `npm test`**: la resolución DNS es una dependencia inyectada (`lookup`) en `liveNet.ts` (F2-T5) y `desktop/captureNet.ts` (F4-T1); las pruebas pasan un resolvedor falso (el `dns.promises.lookup` real falla sin red). Las pruebas que necesitan `mkfifo` (F4-T2) se omiten en `win32` con su motivo.
- **Nada de Chrome con ventana en pruebas automáticas**: los scripts que miden la captura en vivo crean la fuente **en el mismo proceso** con la opción inyectada `headlessForTests: true` (parámetro de función, **nunca** una variable de entorno ni un mensaje). El modo `--headed` de `check-live-capture.ts` es manual, con informe, y nunca corre en CI.
- Scripts que abren puertos: `assertSafePorts`, bloque 4890–4899 (fase 2), 4900–4909 (fase 3), 4910–4919 (fase 4), 4920–4929 (fase 5); `JAV_PRIVATE_DIR`, documentos y perfiles temporales. Nunca red real ni el perfil de Chrome de la persona.
- `npm run typecheck && npm test` en verde al terminar cada tarea. Si toca el editor, además sus estados de `ui-shots`.
- No estás solo en el repositorio: conserva los cambios de otras tareas, no reformatees y no hagas commit salvo que el encargo lo diga.
- Roles: `security` (dato hostil, procesos, red, disco, superficie), `backend` (servidor y núcleo puro), `perf` (medida, bancos, presupuestos), `ux` (flujo, estado, copy, a11y), `ui` (componentes y estilos), `desktop` (Electron, proceso principal).
- **Canario**: toda tarea que produzca respuestas, avisos, registro, actividad o nombres siembra un canario en el texto de la página (texto, `<title>`, `value`, `alt`, nombre de fuente, query de la URL) y comprueba que no sale por su canal.

### Orden entre fases

```
Fase 2 ──────────────────────────────────────────────┐
  Olas 2A → 2B → 2C → 2D → 2E                        │
Fase 3 (en paralelo con la 2 donde no comparte):     │
  3A (F3-T1, F3-T2, F3-T3) junto a 2A/2B             │
  3B (F3-T4) tras F3-T3                              │
  3C (F3-T5) tras F2-T4 · 3D (F3-T6) tras F2-T9, F3-T4, F3-T5 · 3E (F3-T7; F3-T8 también tras F2-T14)
Fase 4 (depende de la 2: F2-T2, F2-T7, F2-T8, F2-T9, F2-T11)
Fase 5 (depende de la 2; F5-T1 y F5-T2 esperan a F3-T5 si la fase 3 está en curso: comparten webTree.ts y webImport.ts;
        F5-T6 espera a F3-T8 y F4-T8: comparten check-web-capture.ts, presupuestos y documentación)
```

Las olas marcan el **máximo** paralelismo seguro por propiedad de archivos. La política de orquestación limita la concurrencia real (dos encargos a la vez por defecto, tres solo con alcances claramente independientes).

### Fase 2 · Navegador de captura

Recorrido de una captura (lo implementan F2-T4…F2-T9):

```
editor «Capturar» ─WS capture:take {ref, region, delayMs}─▶ captureMessages (campo a campo, socket dueño, «Tú»)
 → captureRpc.take: guardas → cuenta atrás (capture:countdown)
 → fija documento y página del socket dueño (store.active + página de hub.humans/activa) para toda la captura
 → en paralelo: findSpace en ese documento ‖ session.take (headedSource): pestaña objetivo → liveExtract:
      [Animation.setPlaybackRate 0, siempre] · Page.getLayoutMetrics
      Page.captureScreenshot (JPEG, región visible) ─▶ capture:ghost {x, y, w, h, data}   (mensaje < 100 ms del take)
      [página entera: sondeo ≤ 50 000 o error; loading=eager con aviso y espera ≤ 2 s]
      extractV2 (sondeo, snapshot, worker con crop, ayudante) — sin reserva a v1 (v1 mueve el scroll)
   → liveResources (getResourceContent → getResponseBody por sendRaw, nada nuevo por red) → fuentes
 → webCommit: imágenes (sniffImage, topes, attachments) → fuentes (embedFonts) → batch «Capturar web» (un ⌘Z)
 ─WS capture:done {ref, ok, …resumen sin texto}─▶ editor: sustituye el fantasma, selecciona y encuadra
```

`Emulation.setFocusEmulationEnabled` **no** está en el recorrido: lo activa F2-T7 al adjuntar cada pestaña y se mantiene mientras viva (al hacer clic en el editor, la página ya habría recibido `blur`).

**En vivo no hay reserva a v1** (se fija aquí): `extract.ts` llama a `window.scrollTo` y fuerza imágenes perezosas, y el criterio de la fase 2 exige que la página no cambie de scroll ni de foco. `JAV_WEB_EXTRACTOR` no afecta a la captura en vivo (siempre v2; `preferV1Above` sin definir). Cada `V2FallbackReason` en vivo se traduce a un error con esta tabla (se fija aquí; `liveErrorOf(reason, region)` en `captureSource.ts`, F2-T1), y el motivo va a la consola del servidor solo como código, como en la fase 1:

| `V2FallbackReason` | `CaptureErrorCode` |
|---|---|
| `tooManyElements` | `pageTooBig` con «Página entera» · `tooComplex` con «Lo visible» |
| `tooBig` (motivo y `tooBig` fatal del canal CDP), `workerMemory`, `workerTimeout` | `tooComplex` |
| `cdpError`, `contract`, `treeInvalid`, `workerUnavailable`, `selectorMap` | `convert` |
| `disabled`, `preferV1` (no pueden ocurrir en vivo) | `convert` |

#### Contratos de la fase 2

```ts
// src/core/editorProtocol.ts (F2-T1, aditivo). El editor y el servidor validan lo mismo.
export type CaptureStep = "snapshot" | "convert" | "images" | "insert";
export const CAPTURE_STEPS: readonly CaptureStep[] = ["snapshot", "convert", "images", "insert"];
export type CaptureRegionKind = "viewport" | "page";
export const CAPTURE_REGIONS: readonly CaptureRegionKind[] = ["viewport", "page"];
export type CaptureDelay = 0 | 3000 | 5000;
export const CAPTURE_DELAYS: readonly CaptureDelay[] = [0, 3000, 5000];
export type CaptureBrowserState = "closed" | "opening" | "open" | "crashed";
export type CaptureBlockKind = "jav" | "other";
export type CaptureErrorCode =
  | "disabled" | "chromeMissing" | "noPage" | "notHttp" | "pageTooBig" | "closedDuring" | "busy"
  | "notOwner" | "otherOwner" | "profileLocked" | "convert" | "tooComplex" | "batch" | "canceled" | "disconnected";
// `CAPTURE_LIMITS` ya existe en core/agents/toolLimits.ts (topes de jav_screenshot): este se llama LIVE_CAPTURE_LIMITS.
export const LIVE_CAPTURE_LIMITS = Object.freeze({
  /** `host + ruta` que se enseña en la barra; nunca query ni fragmento (pueden llevar tokens). */
  urlChars: 512,
  /** Fantasma: JPEG calidad 70, lado mayor ≤ 1280 px, ≤ 1,5 MiB en base64. */
  ghostMaxPx: 1280, ghostQuality: 70, ghostChars: 1.5 * 1024 * 1024,
  /** `capture:state` al dueño, como mucho 4 por segundo (se agrupan). */
  stateMinMs: 250,
  /** `capture.json` y `capture-last.json` leídos. */
  settingsBytes: 4096,
  /** «Página entera»: espera acotada a las imágenes diferidas forzadas a `eager`. */
  eagerWaitMs: 2000,
});

// src/core/web/captureCopy.ts (F2-T1), puro: textos y avisos.
export type CaptureWarningCode = "lazyForced" | "imageTooLarge";
export const CAPTURE_WARNINGS: Readonly<Record<CaptureWarningCode, string>>;
```

```ts
// src/server/web/captureSource.ts (F2-T1): contrato de las fuentes vivas, antes que sus usuarios (F2-T4, F2-T7, F2-T8).
export interface CaptureView { state: CaptureBrowserState; url: string | null; blocked?: CaptureBlockKind }
export interface LiveCaptureRequest { region: CaptureRegionKind /* F4 añade backendNodeId */ }
export interface LiveCaptureHooks {
  signal: AbortSignal;
  onStep(step: CaptureStep): void;
  onGhost(ghost: { jpeg: Uint8Array; w: number; h: number; cssW: number; cssH: number }): void;
}
export interface LiveCaptureResult {
  tree: WebTree;                                  // ya validado por parseWebTree (V2Output.tree)
  extras: V2Output["extras"];
  images: Map<number, CapturedImage>;             // por índice de tree.images, de liveResources
  fonts: CapturedFont[];
  host: string;                                   // host de la pestaña (para el nombre y `origin`)
  viewport: { w: number; h: number; dpr: number };
  blocked: number;
  notes: CaptureWarningCode[];
}
export interface LiveCaptureSession {
  readonly kind: "headed" | "desktop";
  view(): CaptureView;
  owner(): symbol | null;
  open(owner: symbol): Promise<void>;
  close(owner: symbol): Promise<void>;
  /** Socket muerto: cierra el navegador si era el dueño. Idempotente. */
  release(owner: symbol): Promise<void>;
  take(owner: symbol, req: LiveCaptureRequest, hooks: LiveCaptureHooks): Promise<LiveCaptureResult>;
  clearData(owner: symbol | null): Promise<void>;
  onView(fn: (v: CaptureView) => void): () => void;
  dispose(): Promise<void>;
}
export class CaptureError extends Error { readonly code: CaptureErrorCode }
export function liveErrorOf(reason: V2FallbackReason, region: CaptureRegionKind): CaptureErrorCode;  // tabla de arriba
```

| Mensaje (editor → servidor) | Campos (todo lo demás se ignora) | Respuesta solo a ese socket |
|---|---|---|
| `capture:open` | `ref` | `capture:opened {ref, ok, error?, code?}`; el socket pasa a ser **dueño**. Si otro socket vivo ya es dueño: `code: "otherOwner"`; si el candado del perfil es de otra instancia viva: `code: "profileLocked"` |
| `capture:close` | `ref` | `capture:closed {ref, ok}` (solo el dueño; otro → `notOwner`) |
| `capture:take` | `ref`, `region ∈ CAPTURE_REGIONS`, `delayMs ∈ CAPTURE_DELAYS` | `capture:countdown {ref, seconds}`* · `capture:ghost {ref, x, y, w, h, data}` (una vez, `data` = base64 JPEG ≤ `ghostChars`; `x, y` del mundo, el mismo sitio que usará el lote) · `capture:progress {ref, step}`* · `capture:done {ref, ok: true, …ImportWebResult}` \| `{ref, ok: false, error, code}` |
| `capture:cancel` | `ref` | La captura en curso de ese `ref` termina con `capture:done {ok: false, code: "canceled"}` |
| `capture:settings` | `ref` | `capture:settings {ref, ok, settings: {remember: boolean}, browserOpen: boolean}` |
| `capture:saveSettings` | `ref`, `remember: boolean` | `capture:settings {…}` con lo guardado. Con el navegador abierto, el cambio vale **en la próxima apertura** (se fija aquí; la ayuda lo dice) |
| `capture:clearData` | `ref` | `capture:cleared {ref, ok, error?, code?}` (cierra el navegador si está abierto; solo el dueño o sin dueño; desde otro socket con dueño vivo → `ok: false, code: "otherOwner"` con su texto) |
| **servidor → dueño** | | `capture:state {state: CaptureBrowserState, url: string \| null, blocked?: CaptureBlockKind}` (≤ 4/s; `url` = host + ruta, ≤ `urlChars`) |

- `agent`, `chat`, `docId`, `group`, `parentId`, `x`, `y`, `selector`, `url` del cliente **nunca** llegan al servidor de captura. El documento y la página son los del socket dueño **en el momento de `take`** (`store.active` y la página de `hub.humans` para ese socket, o la activa), firmados `EDITOR_SIGNATURE`, como `web:import`, y quedan fijados hasta el lote: si la persona cambia de documento durante la captura, el lote va al documento fijado y el editor quita el fantasma (F2-T10).
- `capture:done` lleva exactamente `IMPORT_WEB_RESULT_KEYS` (`device` = `"desktop"` en la fase 2), con un canario en las pruebas. `name` = `«{host} · Captura {w}×{h}»`, nunca el título de la página. En el editor, el tipo de la respuesta vive en `services/captureClient.ts` (el editor no importa `server/`).
- Textos de error del servidor (se fijan aquí, en `src/core/web/captureCopy.ts`, puro): `chromeMissing` → `CHROME_MISSING_MESSAGE` (lo importa el servidor; el núcleo solo guarda el código), `noPage` «No hay ninguna página que capturar.», `notHttp` «Solo se pueden capturar páginas http o https.», `pageTooBig` «La página es demasiado grande para capturarla entera; captura lo visible.», `closedDuring` «El navegador de captura se cerró durante la captura.», `busy` «Ya hay una captura en curso; espera a que termine.», `disconnected` «Se perdió la conexión con el servidor; la captura se canceló.», `otherOwner` «El navegador de captura está abierto en otra ventana del editor.» (nuevo), `profileLocked` «El navegador de captura está abierto en otra instancia de Jav Design.» (nuevo), `notOwner` (no se enseña: la barra de otro socket no tiene navegador), `convert` «No se pudo convertir la página; vuelve a intentarlo.» (nuevo), `tooComplex` «La página es demasiado compleja para capturarla.» (nuevo), `batch` «No se pudieron crear las capas en el documento.», `disabled` «La captura de webs está desactivada (JAV_WEB_IMPORT=0).». Estado `crashed`: «El navegador de captura se cerró de forma inesperada.» + «Abrir de nuevo» (nuevo). Avisos de bloqueo: `jav` «Jav bloqueó una dirección: es la del propio Jav Design.», `other` «Jav bloqueó una dirección no permitida.». Avisos `CAPTURE_WARNINGS`: `lazyForced` «Se cargaron las imágenes diferidas de la página para capturarla entera.», `imageTooLarge` «Algunas imágenes eran demasiado grandes y quedaron como marcadores.» (nuevo). Los errores llegan al editor **solo** como estos textos fijos, nunca como `err.message` de Chrome, del worker o de la sesión.
- `JAV_WEB_IMPORT=0` apaga también la captura en vivo (`disabled`), leído en `main.ts`.
- Estados del navegador (se fija aquí): `closed` = no quedan pestañas de página (`Target.targetDestroyed` de la última; en macOS cerrar la ventana no termina el proceso, así que el servidor mata el grupo al llegar a cero pestañas) o el proceso salió con código 0; `crashed` = el proceso salió con código ≠ 0 o por señal sin que lo pidieran Jav ni la persona, o el pipe se rompió.

```ts
// src/core/web/livePolicy.ts (F2-T2), puro: D11 sin DNS. Lo usan el servidor (F2-T5) y el escritorio (F4-T1).
export type LiveRequestKind = "navigation" | "subresource" | "worker" | "websocket";
export interface LiveRequest {
  url: string;
  kind: LiveRequestKind;
  /** Clase del documento que la pide (`null` en la navegación de la persona). */
  initiator: AddressClass | null;
}
// Quien llama (F2-T5, F4-T1) pone `initiator: null` SOLO en la navegación que inicia la persona (barra de
// direcciones, «Abrir»). Las navegaciones que no origina ella (`location =`, redirecciones, `window.open`, envío de
// formularios) llevan la clase del documento que las inicia, nunca `null`. Una navegación a un **nombre** siempre
// devuelve `{resolve}` (aunque la inicie la persona): un nombre que resuelve a link-local (p. ej.
// `metadata.google.internal` → 169.254.169.254), `0.0.0.0`/`::` o una reservada queda bloqueado en `decideResolved`.
/** `ownIps` se relee en cada decisión (cambio de VPN o wifi), como `netPolicy.selfAddresses`. */
export interface LiveContext { javPorts: ReadonlySet<number>; ownIps(): ReadonlySet<string> }
export type LiveDecision =
  | { allow: true }
  | { allow: false; reason: CaptureBlockKind }
  | { resolve: string };          // nombre que hay que resolver antes de decidir (puerto de Jav o escalada posible)
export function decideLive(req: LiveRequest, ctx: LiveContext): LiveDecision;
export function decideResolved(req: LiveRequest, addresses: readonly string[], ctx: LiveContext): Exclude<LiveDecision, { resolve: string }>;
```

```ts
// src/server/web/liveNet.ts (F2-T5): sesiones de iframe expuestas para F5-T5 (se fija aquí).
export interface LiveNet {
  /** Sesiones CDP de iframes de otro proceso ya con `Fetch.enable`, por `frameId`. */
  frameSessions(): ReadonlyMap<string, string>;
  onFrameSession(fn: (frameId: string, sessionId: string) => void): () => void;
  dispose(): void;
}
export function attachLiveNet(client: CdpClient, ctx: LiveContext,
  deps: { lookup: (host: string) => Promise<string[]>; onBlock(kind: CaptureBlockKind): void; log(code: string): void }): Promise<LiveNet>;
```

```ts
// src/server/api/webCommit.ts (F2-T8): lo común a «Importar web» y «Capturar web», extraído de webRpc.ts sin cambiar su contrato.
export interface CommitInput {
  tree: WebTree; images: Map<number, CapturedImage>; fonts?: CapturedFont[];
  name: string; label: "Importar web" | "Capturar web";
  placement: { docId?: string; parentId: string | null; x: number; y: number };
  agent: string; embedFonts: boolean; origin: string; blocked: number; device: WebDevice;
  extraWarnings?: string[];
}
export function createWebCommit(deps: Pick<WebRpcDeps, "batch" | "attachments" | "setFonts" | "fontIds">):
  (input: CommitInput, hooks: { signal?: AbortSignal; onImages?(): void; onInsert?(): void }) => Promise<ImportWebResult>;
```

#### Tabla de tareas · fase 2

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de | Pruebas obligatorias · acreditación sin Chrome |
|---|---|---|---|---|---|
| F2-T1 | security | Contratos de la fase 2: tipos, listas cerradas y `LIVE_CAPTURE_LIMITS` (arriba) en `editorProtocol.ts`; `captureCopy.ts` con errores, estado `crashed`, avisos de bloqueo, `CaptureWarningCode` y `CAPTURE_WARNINGS`; `captureSource.ts` reexporta `CaptureStep` del núcleo (el editor no puede importar `server/`) y define `CaptureView`, `LiveCaptureRequest`, `LiveCaptureHooks`, `LiveCaptureResult`, `LiveCaptureSession`, `CaptureError` y `liveErrorOf`. | `src/core/editorProtocol.ts` (aditivo), `src/core/web/captureCopy.ts`, `src/server/web/captureSource.ts` (aditivo), `tests/core/editorProtocol.capture.test.ts`, `tests/core/web/captureCopy.test.ts`, `tests/server/web/captureSource.live.test.ts` | — | Listas congeladas y sin duplicados; `CAPTURE_DELAYS` = D9; cada `CaptureErrorCode` tiene texto (salvo `notOwner`) en español, una línea, sin `jav_`; `CaptureStep` del servidor es el mismo tipo; `liveErrorOf` cubre los 11 `V2_FALLBACK_REASONS` con la tabla de arriba; `CAPTURE_LIMITS` de `toolLimits.ts` intacto. Puro. |
| F2-T2 | security | `livePolicy.ts` (D11 sin red): puertos de Jav en loopback/IP propia/privada siempre bloqueados (también `0.0.0.0`, `::`, IPv4 incrustada en IPv6, link-local, reservadas, `BAD_PORTS`); nombres con puerto de Jav → `resolve`; navegación de la persona a pública, `localhost` y privada permitida; subrecurso, worker o websocket de una página pública hacia loopback/privada → bloqueado (`classAllowed`; un nombre desde página pública → `resolve`); `file:`, `data:` de navegación, `javascript:`, `chrome:`, `devtools:` → bloqueado (`other`); `ws(s)` como `websocket`. `ownIps()` se llama en cada decisión. | `src/core/web/livePolicy.ts`, `tests/core/web/livePolicy.test.ts` | — | Tabla de casos: `127.0.0.1:4573`, `localhost:5173`, `[::1]:4574`, `[::ffff:127.0.0.1]:4573`, IP propia con puerto de Jav, `192.168.1.10:4573`, `169.254.169.254`, `0.0.0.0:3000`, `localhost:3000` (navegación sí, subrecurso de pública no), `jav.test:4573` → `resolve` y `decideResolved` con `127.0.0.1` → `jav`, puerto 6000 (`BAD_PORTS`), `file:///etc/passwd`; IP propia que cambia entre dos llamadas → la segunda decisión la ve. Puro. |
| F2-T3 | security | Chrome con ventana y perfil (D10, C7). `chrome.ts` solo **exporta** `killGroup` (sin cambio de comportamiento: `chrome.test.ts` intacto). `headedChrome.ts`: `headedChromeArgs(profile, size, {persistent})` sin `--headless`, sin sumidero ni `--host-resolver-rules` (la red la decide `Fetch`), con `--remote-debugging-pipe`, `--user-data-dir`, `--no-first-run`, `--no-default-browser-check`, `--disable-extensions`, `--disable-sync`, `--disable-background-networking`, `--disable-component-update`, `--deny-permission-prompts`, `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`, `--disable-background-timer-throttling`, `--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication`; persistente **sin** `--use-mock-keychain`/`--password-store=basic`, temporal **con** ellas. `headedChromeEnv(platform, env, {persistent, profile})`: la base de `chromeEnv` más una **lista blanca por plataforma** (Linux: `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`; macOS: ninguna extra) y `HOME` **real** en el perfil persistente (para que el Llavero/libsecret cifren las cookies; sin almacén Chrome caería a la clave fija y anularía el cifrado de D10), `HOME=perfil` en el temporal como 025. `launchHeadedChrome` (ese entorno, grupo de procesos, `kill()` que no borra el perfil persistente y siempre borra el temporal; `headlessForTests` solo como parámetro). `captureProfile.ts`: `captureProfileDir(privateDir)` = `privateDir/capture-profile`, `ensureProfile()` (crea 0700, `lstat` sin enlace, dueño = proceso, corrige a 0700), candado `privateDir/capture-profile.lock` (`O_EXCL`, pid + `JAV_INSTANCE_ID`, se recupera si el pid no vive; tomado por otro pid vivo → `CaptureError("profileLocked")`: el escritorio y `npm start` pueden compartir `~/.jav-design/private`), `clearProfile()` (**no borra** si el candado es de otro pid vivo; comprueba `realpath` = ruta esperada dentro de `realpath(privateDir)`, `rm` recursivo que no sigue enlaces, recrea 0700), `tempProfile()`. `captureSettings.ts`: `capture.json` `{v: 1, remember: boolean}` (por defecto `true`), 0600, temporal + `rename`, `O_NOFOLLOW`, ≤ 4 KiB, errores con texto fijo (patrón de `server/assets/settings.ts`). | `src/server/web/chrome.ts` (solo exportar), `src/server/web/headedChrome.ts`, `src/server/web/captureProfile.ts`, `src/server/web/captureSettings.ts`, `tests/server/web/headedChrome.test.ts`, `tests/server/web/captureProfile.test.ts`, `tests/server/web/captureSettings.test.ts` | — | Argumentos (sin `--no-sandbox`, `--remote-debugging-port`, `--remote-allow-origins`, `--disable-web-security`, `--headless` salvo `headlessForTests`; con las tres banderas de fondo); entorno **exacto** por plataforma (lista cerrada; sin `JAV_*`/`ANTHROPIC_*`/`OPENAI_*`; `HOME` real solo en persistente); carpeta 0700 y archivo 0600; `capture-profile` sembrado como enlace → rechazo; enlace **dentro** del perfil apuntando fuera → `clearProfile` borra el enlace y el destino sobrevive; ruta inesperada → no borra; candado de otro pid vivo → `profileLocked` y `clearProfile` no borra; candado huérfano → se toma; `capture.json` gigante, enlace, JSON roto → valores por defecto sin lanzar. Lanzamiento probado con un ejecutable falso (script de Node), sin Chrome. Cifrado real de cookies (macOS y Linux): acreditación manual en F2-T14 `--headed`. |
| F2-T4 | backend | Región y extracción en vivo. Núcleo: `snapshotTree.ts`/`snapshotDecode.ts` aceptan `crop?: {x, y, w, h}` (no `clip`: la guarda de `overflow.test.ts` reserva ese nombre) en coordenadas de documento (raíz del tamaño del recorte; lo que corta, recortado por `clipsContent` de la raíz; posiciones relativas al recorte: el scroll previo no cambia el resultado). Con `crop`, el corte por alto (`maxPageHeight`) se mide **desde `crop.y`**, y los subárboles enteros fuera del recorte se descartan **sin contar** en `maxVisited` (ni en `invalid`): con «Lo visible» en una página ya desplazada el resultado no sale vacío. `snapshotWorker.ts` valida y pasa `crop` (números finitos, ≤ `WEB_MAX_COORD`). `extractV2.ts`: `V2Input.crop?` y `rootBackendId?` (para F4). `liveExtract.ts`: `captureLive(client, target, job, req, hooks)` en este orden: `Animation.enable` + `setPlaybackRate 0` **siempre** (se restaura en `finally`) · `Page.getLayoutMetrics` (`cssVisualViewport` → región y `dpr`) · `Page.captureScreenshot {format: "jpeg", quality: 70, clip: {…visible, scale: min(1, 1280 / lado mayor)}}` (sin `captureBeyondViewport`) → `onGhost` · «Página entera»: sondeo > `SNAPSHOT_LIMITS.maxElements` → `pageTooBig`; `eagerLiveExpression` (solo `loading="lazy"` → `eager`, en el mundo aislado, nota `lazyForced`) y espera acotada a esas imágenes ≤ `eagerWaitMs` (excepción explícita a C5 y a «sin peticiones nuevas», solo en «Página entera») · `extractV2` con `preferV1Above` **sin definir** y sin reserva: un `fallbackReasonOf` → `CaptureError(liveErrorOf(…))` y el código a `log`. Nunca `scrollTo`, `scrollIntoView`, `focus()`, `blur()` ni `setFocusEmulationEnabled` (es de F2-T7). **No toca** `snapshotDecodeHelper.ts`, `snapshotDecodeText.ts` ni `snapshotWarmup.ts` (si el recorte los necesitara, pasan a ser suyos en esta ola y nadie más los toca en la fase 2). | `src/core/web/snapshot/snapshotTree.ts`, `src/core/web/snapshot/snapshotDecode.ts`, `src/server/web/snapshotWorker.ts`, `src/server/web/extractV2.ts`, `src/server/web/liveExtract.ts`, `tests/core/web/snapshot/snapshotDecode.clip.test.ts`, `tests/server/web/liveExtract.test.ts` | F2-T1 | Recorte con `SnapshotView` sintética (dentro, fuera, a caballo, con y sin scroll previo → mismo JSON); scroll de 20 000 px con 8000 elementos **por encima** del recorte → el árbol del recorte completo; `importer.v2.test.ts`, `tests/server/web/extractV2.test.ts` y los snapshots grabados de la fase 1 siguen pasando sin tocarlos. `liveExtract` con un cliente CDP falso en proceso: la captura de pantalla sale **antes** que `captureSnapshot`; ninguna expresión enviada contiene `scrollTo`/`scrollIntoView`/`.focus(`/`.blur(`; `setPlaybackRate` vuelve a 1 también si el snapshot falla; un motivo de reserva → el código de la tabla sin llamar a `extractExpression`; la espera de `eager` se corta a 2 s. |
| F2-T5 | security | Red en vivo sobre CDP (D11, C6). `liveNet.ts`: `attachLiveNet(client, ctx, deps)` (contrato arriba) a nivel de **navegador** (sesión sin `sessionId`): `Target.setAutoAttach {autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [page, iframe, worker, service_worker, shared_worker]}`, así una pestaña nueva (⌘T, `window.open`) o un service worker que despierta sin página (push, sync) nace **pausado**; en cada `attachedToTarget`: `Fetch.enable {patterns: [{urlPattern: "*", requestStage: "Request"}]}` en esa sesión **antes** de `Runtime.runIfWaitingForDebugger` (y el auto-attach recursivo dentro de la sesión); `requestPaused` → `decideLive` (+ `deps.lookup` inyectado, 2 s, caché 60 s ≤ 512 nombres; fallo de DNS en un nombre que lo necesitaba → bloqueado) → `Fetch.continueRequest {requestId}` sin tocar la petición, o `Fetch.failRequest {errorReason: "BlockedByClient"}`; las redirecciones se deciden igual (vuelven a pausarse); `Page.frameNavigated` del marco principal a un esquema no http(s) → `Page.navigate about:blank` + `onBlock("other")`. `onBlock` agrupa a ≤ 1 por segundo. El registro solo recibe códigos, **nunca la URL** bloqueada. Expone `frameSessions()`/`onFrameSession` para F5-T5. `netPolicy.ts` solo **exporta** su lectura de IPs propias (`selfAddresses`, sin cambio de comportamiento) para construir `ctx.ownIps`. | `src/server/web/liveNet.ts`, `src/server/web/netPolicy.ts` (solo exportar), `tests/server/web/liveNet.test.ts` | F2-T2 | Con un cliente CDP falso (emisor de eventos) y `lookup` falso: puerto de Jav por `localhost`, por nombre que resuelve a 127.0.0.1, como redirección, como subrecurso y **desde una sesión de service worker** → `failRequest`; una pestaña nueva no hace **ninguna** petición antes de su `Fetch.enable` (orden de mensajes); un service worker que despierta sin página queda pausado hasta su `Fetch.enable`; navegación a `http://localhost:3000` → `continueRequest`; subrecurso de pública a `192.168.1.10` → bloqueado; `file:` → `about:blank` + aviso; DNS que falla → bloqueado; `onBlock` agrupado; URL bloqueada con canario en la query → el canario no está en el registro. WebSocket no pasa por `Fetch`: la prueba enlaza a las de `server/http/access.ts` (421 por Host y cierre por Origin) que siguen intactas. |
| F2-T6 | backend | Recursos en vivo (D8). `liveResources.ts`: `createResourceCollector(client, sessionId)` con `Network.enable {maxTotalBufferSize: 64 MiB, maxResourceBufferSize: 8 MiB}` al crear la pestaña; registro `url → {requestId, frameId, mimeType}` desde `Network.responseReceived` (≤ 4000 entradas, se olvidan las más antiguas); `collect(urls, {signal, budgetMs: 800})` en orden `Page.getResourceContent {frameId, url}` → `Network.getResponseBody {requestId}`, los dos por `sendRaw` (D6: el cuerpo de hasta 8 MiB llega en base64, ≈ 11 MB de JSON; el campo se localiza por su prefijo fijo y se decodifica con `Buffer.from(…, "base64")` sin `JSON.parse` del mensaje en el hilo principal; forma inesperada → recurso ausente), con tope por archivo (`WEB_IMAGE_LIMITS.each`, fuentes `FONT_CAPTURE_LIMITS`) y total, concurrencia 4. Una imagen por encima de `each` no se copia: sale como marcador con la nota `imageTooLarge` (la reducción a 2× llega en la fase 5). **Nunca** `Network.loadNetworkResource`, `fetch` ni el `fetcher`. Sirve imágenes (por `tree.images`) y fuentes (`@font-face` del ayudante → `resolveFonts`). | `src/server/web/liveResources.ts`, `tests/server/web/liveResources.test.ts` | F2-T1 | Cliente falso: orden de los dos métodos y reserva al segundo; tope por archivo y total; imagen de 3 MB + 1 → ausente y nota `imageTooLarge`; ≤ 4 en vuelo; lista blanca de métodos enviados (ninguno pide red); respuesta cruda con forma rara → ausente sin lanzar; `data:` decodificado con el tope de siempre; URL desconocida → ausente, sin error. |
| F2-T7 | security | Sesión del navegador (`HeadedChromeSource`). `headedSource.ts`: `createHeadedCaptureSession({chromePath, privateDir, settings, javPorts, ownIps, lookup, decoderPool, launch?, headlessForTests?, log})` implementa `LiveCaptureSession`: **un** navegador por servidor y un socket dueño; `open` lee `remember` (perfil persistente con candado → `profileLocked` si es de otra instancia viva, o temporal), lanza con ventana a 1440 × 900, `Browser.setDownloadBehavior {behavior: "deny"}` (sin descargas, como 025 y D13; se fija aquí), abre la última URL solo si `remember` (`privateDir/capture-last.json`, solo `origin + ruta`, 0600, ≤ 4 KiB; con `remember: false` **no se escribe** y se borra al cerrar) o `about:blank`; `attachLiveNet` una vez a nivel de navegador y, en cada pestaña que se adjunta (también las que abra la persona), `createResourceCollector` y `Emulation.setFocusEmulationEnabled {enabled: true}` **al adjuntarla, mantenido** (el `blur` al hacer clic en el editor ya no cierra menús); pestaña objetivo al capturar = **la última activada que siga en pie** (registro por `Target.targetInfoChanged`/foco notificado desde el mundo aislado; nunca `document.visibilityState`: con la ventana tapada por el editor, macOS deja todas en `hidden`); `view()` con host + ruta del marco principal (≤ 512, sin query ni fragmento); `take` (una a la vez → `busy`; `noPage` en `about:blank`; `notHttp` fuera de http(s); arranca el worker en paralelo; `captureLive` + recursos; Chrome que muere a mitad → `closedDuring`); `release` y `close` matan el grupo; última pestaña destruida → `closed` y grupo muerto (sin dueño no se relanza); salida inesperada → `crashed`; `clearData` cierra, llama a `clearProfile` y borra `capture-last.json`. Con `headlessForTests` (parámetro) expone `testClient()` para que F2-T14 lea scroll y foco por el mismo CDP; sin él, no existe. `fakeChrome.ts` gana escenario «con ventana» (pestañas, `Target.attachedToTarget` de un worker y de una pestaña nueva, `targetDestroyed`, `captureScreenshot` con un JPEG mínimo, `getLayoutMetrics`, `getResourceContent`, salida a mitad de captura, salida con código ≠ 0). | `src/server/web/headedSource.ts`, `tests/server/web/headedSource.test.ts`, `tests/server/web/fakeChrome.ts` (aditivo) | F2-T3, F2-T4, F2-T5, F2-T6 | Con el Chrome falso: argumentos sin `--headless`; segundo `open` desde otro dueño → `otherOwner`; candado ajeno vivo → `profileLocked`; `release` mata el grupo de procesos (nieto incluido, como 025); `clearData` con navegador abierto lo cierra antes de borrar y borra `capture-last.json`; `remember: false` → perfil temporal borrado al cerrar y sin `capture-last.json`; `setFocusEmulationEnabled` enviado al adjuntar cada pestaña, no en `take`; pestaña objetivo = última activada aunque todas digan `hidden`; última pestaña cerrada → `closed` y grupo muerto; salida con código ≠ 0 → `crashed`; salida durante `take` → `closedDuring`; dos `take` → `busy`; la URL de `view()` nunca lleva query; nada del snapshot ni del ayudante en `log`. |
| F2-T8 | backend | Lote compartido y orquestador. `webCommit.ts`: extrae de `webRpc.ts` imágenes (`sniffImage`, topes, adjuntos), fuentes (`embedFonts`, retirada si falla) y el `batch` con su etiqueta; añade **dedupe por SHA-256** antes de `attachments.save` (que ya deduplica por SHA-256 en disco, `storage/attachments.ts`: el de aquí solo sirve para que una imagen repetida cuente **una vez** en el tope total). `webRpc.ts` pasa a usarlo sin cambiar su contrato (**no aditivo**, declarado). `captureRpc.ts`: `createCaptureRpc({session, commit, findSpace, enabled, log})` con `take(owner, {region, delayMs}, target: {docId, pageId}, {signal, onCountdown, onGhost, onStep})`: `disabled` → cuenta atrás por segundos (cancelable sin tocar Chrome) → `findSpace` del documento fijado **en paralelo** con `session.take` (el fantasma sale cuando los dos están listos, sin esperar a la conversión) → `onGhost` con `x, y` del mundo y el JPEG en base64 (≤ `ghostChars`; si no cabe, sin fantasma) → `webImportOp` → `commit` con `label: "Capturar web"`, el `docId`/`pageId` fijados y nombre `«{host} · Captura {w}×{h}»` → resumen con `IMPORT_WEB_RESULT_KEYS` y `CAPTURE_WARNINGS` mapeados a texto. `CaptureError` → su texto fijo de `captureCopy`; cualquier otro error → `convert`, nunca su `message`. **No** se registra en el objeto `rpc`. | `src/server/api/webCommit.ts`, `src/server/api/webRpc.ts` (no aditivo), `src/server/api/captureRpc.ts`, `tests/server/api/webCommit.test.ts`, `tests/server/api/captureRpc.test.ts` | F2-T1 | Las pruebas existentes de `webRpc` (`webRpc.test.ts`, `webRpc.v2.test.ts`, `messages.webImport.test.ts`, `mcp.catalog.test.ts`) pasan **sin tocarlas**. `webCommit`: dos imágenes iguales → cuentan una vez en el total; fallo del lote → se retiran solo las fuentes añadidas. `captureRpc` con sesión falsa: un solo commit «Capturar web» en el documento fijado aunque el activo cambie durante la captura; nombre sin título (canario en `<title>`, texto, `value`, `alt` y fuente → ausente del resultado); claves = `IMPORT_WEB_RESULT_KEYS`; `findSpace` arranca antes de que acabe `session.take`; fantasma antes de `done`; cancelar en la cuenta atrás → `session.take` no se llama; `x, y` del fantasma = las del lote; error con canario en su `message` → texto fijo sin canario. |
| F2-T9 | security | WS y composición (C8). `captureMessages.ts`: `createCaptureMessageHandler({capture, session, settings, targetOf})` (patrón de `codeMessages.ts`): campos de la tabla y nada más; dueño por socket (`Symbol` en un `WeakMap`); `targetOf(ws)` fija `{docId: store.active, pageId}` (página de `hub.humans` para ese socket o la activa) en el momento de `take`; `ws.once("close")` → cancela la captura de ese socket y `session.release`; respuestas solo a ese socket; errores solo con textos de `captureCopy`; `capture:clearData` de un socket que no es el dueño con dueño vivo → `otherOwner`; `capture:state` agrupado a ≤ 4/s solo al dueño. `messages.ts`: `Deps.capture?` y `case "capture:…"` → el manejador (sin él: `disabled`). `main.ts`: saca `createDecoderPool()` a una constante compartida por el importador y la captura (**no aditivo**, declarado: `importer.v2.test.ts` y `decoderPool.test.ts` intactos); crea `captureSettings`, la sesión (con ese `decoderPool`, `javPorts` de siempre, `ownIps` de `netPolicy`, `lookup` real), `captureRpc` y el manejador; `JAV_WEB_IMPORT=0` → sin captura; `dispose` al apagar. Nada de esto entra en el objeto `rpc`. | `src/server/editor/captureMessages.ts`, `src/server/editor/messages.ts` (aditivo), `src/server/main.ts` (no aditivo en el pool, aditivo en lo demás), `tests/server/editor/messages.capture.test.ts`, `tests/server/api/capture.surface.test.ts` | F2-T7, F2-T8 | `agent`/`chat`/`docId`/`group`/`x`/`url` del cliente no llegan (espía en `captureRpc`); `region`/`delayMs` fuera de lista → rechazo sin lanzar nada; `capture:take`/`cancel`/`close` desde otro socket → no hacen nada; `clearData` desde otro socket con dueño vivo → `otherOwner` con su texto; cerrar el socket dueño → `release` llamado y la captura en curso cancelada; `saveSettings` con `remember` no booleano → rechazo; error de la sesión con canario en su `message` → llega el texto fijo, sin canario. Superficie: los **nombres nuevos exactos** (`captureRpc`, `takeCapture`, `capture:*`, `LIVE_CAPTURE_LIMITS`, …) no están entre las claves de `rpc`, los nombres de `core/agents/tools.ts` ni las herramientas del MCP (no se busca la subcadena «capture»: ya existen `captureLayoutOf` y `captureLayoutText`); `toolsFor` igual para todos los roles. Todo con sesión falsa. |
| F2-T10 | ux | Estado y cliente del editor. `services/captureClient.ts` (peticiones por `request()` con `ref`, tiempo máximo de `pendingRequests.ts`; empuje `capture:state`/`ghost`/`progress`/`countdown`; tipo del resultado = el de `web:imported` ampliado aquí, sin importar `server/`); `services/net.ts` (aditivo: entrega los `capture:*` empujados al cliente); `state/capture.ts` (almacén externo como `state/webImport.ts`: `bar: "hidden" \| "shown"`, `browser`, `url`, `region`, `delayMs`, `phase: "idle" \| "countdown" \| "running"`, `step`, `startedAt`, `seconds`, `ghost`, `error`, `blocked`, `settings`, `pendingRemember`; `openCapture()`, `closeCapture()`, `takeCapture()`, `cancelCapture()`, `reopenBrowser()`, `saveCaptureSettings()`, `clearCaptureData()`; sin conexión → `disconnected` y fantasma fuera; cambio de documento durante la captura → fantasma fuera (el lote llega al documento fijado); éxito → `pushToast` «Captura creada: «{nombre}» · {n} capas» (+ « · {n} avisos», lista en `tip`), selección y `requestFit` solo si el documento sigue siendo el fijado; `listenCaptureEvent(window)` para `jav:capture-web` del escritorio, **autorregistrado** al cargar el módulo como `listenWebImportEvent` en `state/webImport.ts`, con `import.meta.hot.dispose`). | `src/editor/services/captureClient.ts`, `src/editor/services/net.ts` (aditivo), `src/editor/state/capture.ts`, `tests/editor/state/capture.test.ts`, `tests/editor/services/captureClient.test.ts` | F2-T1 | Transiciones puras: cuenta atrás → capturando → hecho; error borra el fantasma; desconexión a mitad → `disconnected` y fantasma fuera; cambio de documento → fantasma fuera y sin `requestFit`; `capture:state` ajeno (otro `ref`) ignorado; `region`/`delayMs` solo de las listas; el toast con avisos lleva `tip`; el evento `jav:capture-web` abre la barra sin llamada explícita. Sin navegador. |
| F2-T11 | ui | Barra y fantasma (§ Diseño visual). `features/capture/captureBarModel.ts` (puro: textos de estado incluidos `crashed` y `profileLocked`, motivo de «Capturar» deshabilitado, texto del paso « · {n} s», modo estrecho < 520 px, URL truncada + `data-tip`); `CaptureBar.tsx` (flotante arriba y en el centro como `InteractBar`, baja 32 px sin conexión; `role="group"` `aria-label="Navegador de captura"`; punto + texto de estado; `Segmented` «Región» «Lo visible»/«Página entera» (iconos `Monitor`/`ScrollText` en estrecho); `Popover role="menu"` «Retardo» con `menuitemradio` «Al instante»/«En 3 s»/«En 5 s» (icono `Timer` en estrecho); `Button` primario «Capturar» (Enter con foco en la barra; «Capturando…» deshabilitado; `aria-disabled` + `data-tip` «Abre una página en el navegador de captura» sin página); «Cancelar» en cuenta atrás y captura; X «Cerrar navegador de captura» `aria-keyshortcuts="Escape"`; error `role="alert"` ≤ 2 líneas `break-words`; «El navegador se cerró» o el texto de `crashed` + «Abrir de nuevo»; `aria-live` anuncia la cuenta atrás una vez); `CaptureGhost.tsx` (overlay en coordenadas del mundo, imagen al 60 %, borde discontinuo 1 px de acento, etiqueta «Capturando…» 11 px `text-muted-hi` sobre `--surface-muted`, `pointer-events: none`, sin animación). `Overlay.tsx` monta los dos (aditivo). | `src/editor/features/capture/captureBarModel.ts`, `src/editor/features/capture/CaptureBar.tsx`, `src/editor/features/capture/CaptureGhost.tsx`, `src/editor/features/canvas/Overlay.tsx` (aditivo), `tests/editor/features/capture/captureBarModel.test.ts` | F2-T10 | Modelo puro: copy exacto de § Experiencia, motivos de deshabilitado, truncado. Movimiento: `animate-fade-in motion-reduce:animate-none` en la barra, salida instantánea, hover 150 ms `motion-reduce:transition-none`, spinner `Loader2` que se mantiene con movimiento reducido; nada se anima en el lienzo. Capturas en F2-T13. |
| F2-T12 | ux | Entradas y ajustes. «Documentos» › «Capturar web…» debajo de «Importar web…» (icono `AppWindow` 14, `data-tip` «Abre un navegador para capturar lo que ves como capas», `aria-disabled` + motivo sin conexión); paleta: `app:captureWeb` justo después de `app:importWeb` en `commandModel.ts`, grupo **«Documento»** (el mismo de `app:importWeb`; `MENU_META` de `commandCatalog.ts` no se toca), palabras «capturar navegador web página sesión», `disabled: ctx.captureBlocked`; `CommandContext` gana `captureBlocked`, calculado en `currentContext()` de `commandRun.ts` (sin conexión → `OFFLINE_REASON`; captura en curso → «Ya hay una captura en curso»), y su acción en `commandRun.ts`; Ajustes › General: sección «Navegador de captura» (`CaptureSettings.tsx`: `Switch` «Recordar sesiones» con su `tip` y la ayuda «Al apagarlo no se borra lo guardado.»; con el navegador abierto, al cambiarlo, «Se aplicará la próxima vez que abras el navegador de captura.» (se fija aquí); botón peligro secundario «Cerrar sesión y borrar datos» → «Confirmar borrado» 4 s en el mismo sitio → «Datos borrados» 4 s; con el navegador abierto, ayuda «Se cerrará el navegador de captura.»; con `otherOwner`, su texto); `GeneralSettingsBody.tsx` añade la sección a `SECTIONS` (términos «captura navegador sesiones cookies») y su `Group`. Escritorio: Archivo › «Capturar web…» lanza `jav:capture-web` (cadena fija, sin preload ni IPC, como «Importar web…»). | `src/editor/features/documents/DocumentsMenu.tsx`, `src/editor/features/commands/commandModel.ts`, `src/editor/features/commands/commandRun.ts`, `src/editor/features/capture/CaptureSettings.tsx`, `src/editor/features/capture/captureSettingsModel.ts`, `src/editor/features/settings/GeneralSettingsBody.tsx` (aditivo), `desktop/menu.ts` (aditivo), `desktop/main.ts` (aditivo: solo la acción del menú), `tests/editor/features/capture/captureSettingsModel.test.ts`, `tests/desktop/menu.capture.test.ts` | F2-T10 | Modelo de ajustes puro (dos clics, plazos de 4 s, textos, ayuda de «próxima apertura»); la paleta lista «Capturar web…» en «Documento» con su motivo deshabilitado sin conexión y en curso (prueba de `commandModel` existente ampliada solo con casos nuevos); el menú de escritorio tiene la entrada con su evento fijo. |
| F2-T13 | ui | Capturas: `scripts/shots/capture.ts` con estados `capture-bar-empty`, `capture-bar-full`, `capture-bar-countdown`, `capture-bar-capturing` (con fantasma), `capture-bar-error`, `capture-bar-closed`, `capture-bar-crashed`, `capture-bar-narrow`, `capture-bar-reduced`, `capture-bar-offline` y `capture-settings`; registro en `ui-shots.ts`. El servidor de `ui-shots` hereda `CHROME_PATH`, así que un `capture:open` real abriría un Chrome con ventana: `capture.ts` instala un **gancho propio** que se traga todo `capture:*` saliente (nunca llega al servidor) y responde con inyecciones. `WS_HOOK` (`shots/agentGroups.ts`) se amplía para admitir ganchos compuestos (la guarda `Native.__javShots` hoy impide encadenar dos): cambio aditivo, `agentGroups` sigue igual. Cada estado mira foco visible, `aria-*`, truncado a 320 px de lienzo, cero errores de JS y cero `capture:*` recibidos por el servidor; `capture-bar-capturing` mide el pintado del fantasma (rAF tras la inyección, ≤ 2 fotogramas). | `scripts/shots/capture.ts`, `scripts/shots/agentGroups.ts` (aditivo), `scripts/ui-shots.ts` (aditivo) | F2-T11, F2-T12 | `npx tsx scripts/ui-shots.ts --port 4890 --out .factory/shots/spec066-f2 --states capture-bar-empty,…,capture-settings` sale con 0; los estados de `agentGroups` siguen pasando. Script (necesita el Chrome de `ui-shots`, no el de captura); fuera de `npm test`. |
| F2-T14 | perf | Medida y documentación. `scripts/check-live-capture.ts [--fixture a,b] [--iterations N] [--headed]`: **en proceso**, `createCaptureRpc` + `createHeadedCaptureSession({headlessForTests: true, launch})` + el `rpc` de un almacén de documentos temporal y `JAV_PRIVATE_DIR` temporal; el «clic» es la llamada a `take`; scroll y foco se leen por `testClient()` (mismo CDP). Fixture nuevo `sesion-imagen.html` (imagen que el servidor de fixtures solo sirve con la cookie que pone la propia página), marcado `liveOnly` en el manifiesto: `parseFixtureManifest` (`runner.ts`) lee el campo y `check-web-capture.ts` lo salta (headless, sin cookies, fallaría). Mide (p50 de ≥ 20 iteraciones, entorno anotado como en la fase 1): `take` → mensaje `capture:ghost` (< 100 ms) y `take` → `done` (≤ 0,8 s, `estado-vivo` y `dialogo`); `tabla?filas=2000` con «Página entera» ≤ 2,5 s; bloqueo máximo del hilo principal ≤ 16 ms (`monitorEventLoopDelay`, como el banco), también con una imagen de 8 MiB por `getResponseBody`. Comprueba que `scrollX/scrollY` y `document.activeElement` no cambian, que el registro del servidor de fixtures no tiene ninguna petición nueva tras el clic (salvo las imágenes diferidas de «Página entera»), que un `fetch` de la página a `127.0.0.1:{puerto de Jav}` y a `jav.localhost:{puerto}` falla (C6; la escalada de pública a privada no se reproduce con un fixture loopback: solo la cubre `livePolicy.test.ts`), que el canario de contraseña no sale y que la cookie persistente del fixture sobrevive a cerrar y abrir con `remember` encendido y desaparece con `remember` apagado. `--headed` (manual, nunca en CI): misma medida con ventana, ventana tapada (occlusion), foco y cifrado de las cookies del perfil (Llavero en macOS, libsecret en Linux: `Cookies` sin el valor en claro), con informe. Informe en `.factory/live-capture/`. Paso aditivo en `performance.yml` (informativo hasta calibrar, como D14). Documenta: AGENTS.md (comando, `capture:*` en la sección de seguridad), `docs/sprints/editor-features.md`, `docs/sprints/architecture-tree.md`, `docs/sprints/performance.md`, `.claude/skills/jav-security/SKILL.md` (C5 acotado a la fase 1; C6–C8 y C10 con sus archivos y pruebas y fila en la tabla), `TASKS.md`. | `scripts/check-live-capture.ts`, `tests/fixtures/web-capture/sesion-imagen.html`, `tests/fixtures/web-capture/manifest.json` (aditivo), `scripts/web-capture/runner.ts` (aditivo: `liveOnly`), `scripts/check-web-capture.ts` (aditivo: salta `liveOnly`), `scripts/web-capture/fixtureServer.ts` (aditivo: cookie del fixture), `tests/scripts/webCapture/fixtureServer.test.ts` (aditivo), `tests/scripts/webCapture/fixtures.test.ts` (aditivo: `liveOnly`), `.github/workflows/performance.yml` (aditivo), `AGENTS.md`, `TASKS.md`, `docs/sprints/editor-features.md`, `docs/sprints/architecture-tree.md`, `docs/sprints/performance.md`, `.claude/skills/jav-security/SKILL.md` (todos aditivos) | F2-T9, F2-T13 | `fixtures.test.ts` y `fixtureServer.test.ts` (sin Chrome) validan el fixture nuevo, `liveOnly` y la cookie. El script necesita Chrome: se acredita en `performance.yml` y con su informe local; `--headed` con su informe manual en macOS y Linux. Su ausencia es un hueco de verificación explícito, no un aprobado. |

**Fase 2 · olas.** 2A en paralelo: F2-T1, F2-T2, F2-T3 · 2B en paralelo: F2-T4, F2-T5, F2-T6, F2-T8, F2-T10 · 2C en paralelo: F2-T7, F2-T11, F2-T12 · 2D en paralelo: F2-T9, F2-T13 · 2E: F2-T14.

Notas del reparto (fase 2):
- `editorProtocol.ts`, `captureCopy.ts` y `captureSource.ts` (F2-T1) son el contrato entre servidor (F2-T4…F2-T9) y editor (F2-T10…F2-T13): las dos mitades avanzan en paralelo desde la ola 2B contra él. Los tipos de la sesión viven en `captureSource.ts` desde 2A: ninguna tarea de 2B importa `headedSource.ts`.
- F2-T4 es la única que toca el núcleo del snapshot y `extractV2.ts` en esta fase; F2-T7 es la única que toca `fakeChrome.ts`; F2-T9 la única que toca `messages.ts` y `main.ts`; F2-T12 la única que toca `desktop/` en la fase 2; F2-T13 la única que toca `agentGroups.ts`; F2-T14 la única que toca `runner.ts` y `check-web-capture.ts`.
- Si `headedSource.ts` pasa de ~400 líneas, la elección de pestaña y `view()` se extraen a `src/server/web/captureTabs.ts` dentro de F2-T7.

### Fase 3 · Escalado

#### Contratos de la fase 3

```ts
// src/core/web/webSimplify.ts (F3-T1), puro
export interface SimplifyResult { tree: WebTree; flattened: number }
/** D7: aplana un `box` sin pintura (fondo, borde, sombra, filtro, opacidad < 1), sin flex inferible, sin recorte, sin `rot`
 *  ni `transformed`, sin imagen de fondo y con **un** hijo; el hijo hereda la posición absoluta. Pila explícita, sin recursión. */
export function simplifyWebTree(tree: WebTree): SimplifyResult;
// Un solo punto de aplicación (se fija aquí): `snapshotDecode` (worker, v2), antes del corte por profundidad y nodos, con
// `simplify?: boolean` (por defecto true; `false` solo lo pasan los bancos de F3-T8). `webImportOp` NO aplana; v1 no se aplana.

// src/core/web/webComponentize.ts (F3-T2), puro, sobre la salida de webTreeToNode
export interface ComponentizeResult { root: NodeInput; components: number; instances: number }
/** Firma = tipos, estilos normalizados, nº de hijos, forma recursiva y geometría: tamaño de la raíz del subárbol y cajas de
 *  los hijos relativas a ella, redondeadas a 1 px; sin texto ni `src`. ≥ 8 hermanos con la misma firma bajo el mismo padre:
 *  el primero pasa a componente principal en su sitio, el resto a instancias con `overrides` solo de `content` (texto) y
 *  `src` (imagen). Nombres fijos sin texto de la página: «Repetición {n}» (componente e instancias). Ids prefijados
 *  (`web-c{n}-…`), únicos en el documento. */
export function componentizeImport(root: NodeInput, opts?: { min?: number /* 8 */ }): ComponentizeResult;

// src/core/operations/limits.ts (F3-T3)
export const MAX_CREATED_IMPORT_LANE = 10_000;
// src/core/operations/ops.ts (F3-T3): ApplyOptions.maxCreated?: number (por defecto MAX_CREATED_PER_BATCH; > MAX_CREATED_IMPORT_LANE → error)
// src/server/api/batchGuard.ts (F3-T3): export const BATCH_LANE = Symbol("batchLane"); // p[BATCH_LANE] = "import"; imposible por JSON
// rpc.batch: una clave de texto `lane` en los parámetros → «lane no es un parámetro de jav_batch_design» (rechazo explícito).
// WS `ops`: `messages.ts` construye los parámetros de `rpc.batch` campo a campo, así que `lane` del cliente se ignora (no llega).

// src/core/web/webTree.ts (F3-T5)
export const WEB_LIMITS_LANE = { ...WEB_LIMITS, maxNodes: 10_000, maxVisited: 30_000, maxJsonChars: 16 * 1024 * 1024 } as const;
export function parseWebTree(json: string, opts?: { limits?: typeof WEB_LIMITS | typeof WEB_LIMITS_LANE }): WebTree;
// src/core/web/webImport.ts (F3-T5): webImportOp(tree, parent, opts?: { componentize?: boolean })
//   avisos nuevos en WEB_WARNINGS (el catálogo se amplía, sigue cerrado):
//   components(k) «{k} repeticiones se agruparon como componentes.»  ·  page(host) «La captura no cabía en esta página: se creó «Captura · {host}».»
// src/core/editorProtocol.ts (F3-T6, aditivo): capture:take gana `componentize: boolean` (por defecto true).
// src/server/api/captureRpc.ts (F3-T6): CAPTURE_RESULT_KEYS = [...IMPORT_WEB_RESULT_KEYS, "components"] solo para capture:done
//   (no en core: IMPORT_WEB_RESULT_KEYS es un reexport de server/api/webRpc.ts y core no importa de server).
//   IMPORT_WEB_RESULT_KEYS no cambia.
```

Alcance del carril (se fija aquí):
- **Quién**: la captura en vivo y «Importar web…» de la persona (WS `web:import`) cuando el árbol viene de v2. `jav_import_web` (MCP) **no** usa el carril ni componentiza: los agentes reciben la estructura de siempre (con el aplanado de v2, que no cambia claves ni respuesta) y sus topes de 1500/2000.
- **`auto`**: el corte `V2_AUTO_MAX_ELEMENTS` (6000 → `preferV1`) **no cambia** (decisión de rendimiento de F1-T10); una URL con más elementos va a v1, sin carril. La medida de 10 000 nodos de F3-T4/F3-T8 usa la captura en vivo o `JAV_WEB_EXTRACTOR=v2`.
- **Página nueva**: se crea cuando `parseWebTree` con `WEB_LIMITS_LANE` **trunca por `maxNodes`** (la página tenía más de lo que cabe); el árbol truncado va a la página nueva «Captura · {host}» en el mismo lote con el aviso `page`. Sin truncar, va a la página fijada.
- **Si F3-T4 no aprueba**: el carril queda apagado (`IMPORT_LANE_ENABLED = false`), los topes siguen en 1500 nodos de árbol / 2000 creados por lote y no hay página nueva. F3-T6 entrega igualmente componentizar, `componentize` y `components` (sin el aviso `page` ni `WEB_LIMITS_LANE`); F3-T8 mide sin el caso de 10 000 nodos y el criterio correspondiente queda como pendiente explícito en `TASKS.md`, no como aprobado.

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de | Pruebas obligatorias · acreditación sin Chrome |
|---|---|---|---|---|---|
| F3-T1 | backend | `simplifyWebTree` (arriba). Nunca aplana la raíz, un nodo con `name` propio de la capa superior, un contenedor cuyo flex inferido dependa de él ni un `field`. | `src/core/web/webSimplify.ts`, `tests/core/web/webSimplify.test.ts` | — | Árboles sintéticos y los JSON grabados de la fase 1 decodificados: reducción medida en `estado-vivo` y `tabla` (≥ 30 %), cajas finales idénticas (la geometría absoluta de cada hoja no cambia), profundidad de 10 000 sin desbordar la pila. Puro. |
| F3-T2 | backend | `componentizeImport` (arriba) con la forma de componente principal e instancia del modelo (la misma que «Crear componente», spec 031). | `src/core/web/webComponentize.ts`, `tests/core/web/webComponentize.test.ts` | — | 600 filas sintéticas → 1 componente + 599 instancias con `overrides` de texto; 7 repeticiones → nada; firmas distintas por estilo o por geometría de un hijo → nada; el resultado pasa `applyOps` (ids únicos, refs válidas, sin ciclos `componentCycles`) y editar el componente cambia todas las instancias en `expandInstance`/`findResolved` (`core/render/resolve.ts`); nombres de componente e instancia fijos (canario en el texto de las filas → ausente de `name` y del texto de actividad de `batchReport`). Puro. |
| F3-T3 | security | Carril `lane: "import"` (D7). `limits.ts`, `ops.ts` (`ApplyOptions.maxCreated`), `batchGuard.ts` (`BATCH_LANE`) y `rpc.ts` (`batch` lee el símbolo y pasa `maxCreated: MAX_CREATED_IMPORT_LANE`; rechaza la clave de texto `lane`). El carril está **apagado** hasta F3-T6 (`IMPORT_LANE_ENABLED = false` en `batchGuard.ts`). | `src/core/operations/limits.ts`, `src/core/operations/ops.ts`, `src/server/api/batchGuard.ts`, `src/server/api/rpc.ts`, `tests/core/operations/ops.lane.test.ts`, `tests/server/api/rpc.lane.test.ts` | — | 2001 nodos sin carril → error de siempre; con `maxCreated` 10 000 → un commit; 10 001 → error. `POST /api/rpc` con `{lane: "import"}` → rechazo; WS `ops` con `lane` → **se ignora**: no llega a `rpc.batch` (espía) y el lote sigue con el tope de 2000; el esquema MCP de `jav_batch_design` no tiene `lane` (`mcp.catalog.test.ts` intacto). Sin navegador. |
| F3-T4 | perf | Revisión de rendimiento del carril **antes** de activarlo: `scripts/bench/web-import-lane.ts` (documento en blanco y documento con 10 101 nodos; `insert` de `tabla` con 10 000 nodos por `batch` con carril: `applyOps`, commit, delta al editor, persistencia por `docSerializer` fuera del hilo, historial y memoria (`heapUsed`, `arrayBuffers`) tras 1, 5 y 20 lotes; bloqueo máximo del hilo). Escribe `docs/optimize/AAAA-MM-DD-web-import-lane.md` (fecha del día del banco, convención de la carpeta) con números, entorno y veredicto firmado (**aprobado** solo si lote + delta ≤ 400 ms p50, persistencia fuera del hilo y memoria del historial acotada y documentada). | `scripts/bench/web-import-lane.ts`, `docs/optimize/AAAA-MM-DD-web-import-lane.md` | F3-T3 | El banco es script (sin Chrome: usa el árbol de `tabla` grabado y `webImportOp`, no un navegador), así que también corre en local sin Chrome. Sin veredicto aprobado, F3-T6 sigue el plan «si F3-T4 no aprueba» de arriba. |
| F3-T5 | backend | Integración en el núcleo: `WEB_LIMITS_LANE` y `parseWebTree(json, {limits})` (informa si truncó por `maxNodes`); `webImportOp` con `componentize` (sin `simplify`); avisos nuevos; `snapshotDecode.ts` aplica `simplifyWebTree` (opción `simplify`, por defecto true) antes del corte por profundidad y por nodos, y acepta los topes del carril. | `src/core/web/webTree.ts`, `src/core/web/webImport.ts`, `src/core/web/snapshot/snapshotDecode.ts`, `tests/core/web/webTree.lane.test.ts`, `tests/core/web/webImport.scale.test.ts`, `tests/core/web/snapshot/snapshotDecode.simplify.test.ts` | F3-T1, F3-T2, F2-T4 | Con los topes de siempre, los v1 y v2 existentes dan lo mismo (`webTree.v2.test.ts`, `webImport.v2.test.ts`, `snapshotDecode.test.ts` intactos salvo el aplanado esperado, que se documenta caso a caso); `webImportOp` sin opciones = hoy; `WEB_LIMITS_LANE` solo cuando se pide; truncado por `maxNodes` detectable; avisos del catálogo. Puro. |
| F3-T6 | backend | Integración en el servidor: `webCommit.ts` usa `BATCH_LANE` (y activa `IMPORT_LANE_ENABLED` en `batchGuard.ts` si F3-T4 aprobó) para la captura y el `web:import` de la persona, nunca para `importWeb` del MCP; árbol truncado por el carril → `addPage` «Captura · {host}» + `insert` en el mismo lote y aviso `page`; `extractV2.ts`, `importer.ts` y `snapshotTypes.ts` pasan los topes del carril (`SNAPSHOT_LIMITS.maxVisited` y `maxTreeChars` del carril, `parseWebTree(data, {limits})` en `extractV2.ts` y en `importer.ts`) solo cuando lo pide el llamador, sin tocar `preferV1`; `decoderPool.ts`/`snapshotWorker.ts` aceptan el tope de salida del carril (16 MiB) solo en ese caso; `captureRpc.ts` define `CAPTURE_RESULT_KEYS`, pasa `componentize` y devuelve `components`; `captureMessages.ts` valida `componentize` (booleano); `editorProtocol.ts` añade `componentize` a `capture:take`. | `src/server/api/webCommit.ts`, `src/server/api/webRpc.ts` (aditivo: carril solo con firma «Tú» del WS), `src/server/api/batchGuard.ts` (una línea), `src/server/web/extractV2.ts`, `src/server/web/importer.ts`, `src/core/web/snapshot/snapshotTypes.ts`, `src/server/web/decoderPool.ts`, `src/server/web/snapshotWorker.ts`, `src/server/api/captureRpc.ts`, `src/server/editor/captureMessages.ts`, `src/core/editorProtocol.ts` (aditivo), `tests/server/api/webCommit.lane.test.ts`, `tests/server/api/captureRpc.components.test.ts` | F3-T4, F3-T5, F2-T9 | Árbol truncado por el carril → página nueva con 10 000 y aviso, un solo ⌘Z; sin truncar → en la página fijada; `importWeb` del MCP → sin carril ni componentes (topes de siempre); `auto` con > 6000 elementos sigue yendo a v1; tope de salida del worker de 4 MiB fuera del carril (C4 intacto: `decoderPool.test.ts`, `snapshotWorker.test.ts`, `extractV2.test.ts`, `importer.v2.test.ts`); `capture:done` con `CAPTURE_RESULT_KEYS` y `web:imported` con `IMPORT_WEB_RESULT_KEYS` sin cambios. Sin navegador. |
| F3-T7 | ui | Barra: menú «Más opciones» (`MoreHorizontal`, `Popover role="menu"`) con `menuitemcheckbox` «Agrupar repeticiones en componentes» (recordado en preferencias del editor); toast de éxito con « · {k} repeticiones como componentes»; tipo del resultado con `components` en `captureClient.ts`; estado `capture-components` de `ui-shots`. | `src/editor/features/capture/CaptureBar.tsx`, `src/editor/features/capture/captureBarModel.ts`, `src/editor/state/capture.ts`, `src/editor/services/captureClient.ts`, `scripts/shots/capture.ts`, `tests/editor/features/capture/captureBarModel.components.test.ts` | F3-T6, F2-T13 | Modelo puro (texto del toast con y sin componentes); `ui-shots --states capture-components,capture-bar-full` con 0. |
| F3-T8 | perf | Medida: `--simplify on,off` en `scripts/web-capture/runner.ts`, `scripts/bench/web-capture.ts` y `scripts/check-web-capture.ts`; criterios de § Criterios › Fase 3 (≥ 30 % menos nodos en `estado-vivo` y `tabla`, ≤ 0,5 puntos de pérdida con aplanado y con componentes, `tabla` con 600 filas → 1 + 599; en el editor del arnés, ninguna tarea larga > 50 ms (`PerformanceObserver` `longtask`) durante una captura de 10 000 nodos en otra página, sin la página nueva activa); presupuestos v2 actualizados; documenta `docs/sprints/performance.md`, `docs/sprints/editor-features.md` y `TASKS.md`. | `scripts/web-capture/runner.ts`, `scripts/bench/web-capture.ts`, `scripts/check-web-capture.ts`, `scripts/web-capture/budgets.json`, `scripts/web-capture/budgets.ci.json`, `docs/sprints/performance.md`, `docs/sprints/editor-features.md`, `TASKS.md` (aditivos) | F3-T6, F2-T14 | Necesita Chrome (`check-web-capture`): CI de `performance.yml` y el informe local. Las pruebas puras de F3-T1/F3-T2/F3-T5 ya acreditan la lógica sin él. |

**Fase 3 · olas.** 3A en paralelo (y a la vez que las olas 2A/2B): F3-T1, F3-T2, F3-T3 · 3B: F3-T4 · 3C: F3-T5 (tras F2-T4) · 3D: F3-T6 (tras F2-T9) · 3E en paralelo: F3-T7, F3-T8 (F3-T8 tras F2-T14: hereda `runner.ts` y `check-web-capture.ts`).

Notas del reparto (fase 3): `snapshotDecode.ts` pasa de F2-T4 a F3-T5; `webCommit.ts`, `webRpc.ts`, `captureRpc.ts`, `captureMessages.ts`, `extractV2.ts`, `importer.ts`, `snapshotTypes.ts`, `decoderPool.ts` y `snapshotWorker.ts` a F3-T6; la barra, `state/capture.ts` y `captureClient.ts` a F3-T7; `runner.ts` y `check-web-capture.ts` de F2-T14 a F3-T8. `rpc.ts` lo toca solo F3-T3 en todas las fases 2–5.

### Fase 4 · Navegador dentro de la app (escritorio)

#### Contratos de la fase 4

```ts
// Token por conexión (D13, C9; transporte precisado aquí sin cambiar el modelo de D13: secreto de lanzamiento que solo
// conocen el proceso principal y el servidor hijo, nunca los agentes). desktop/main.ts lo manda por el canal IPC de `spawn`
// que ya existe (`src/server/desktopIpc.ts`, hoy `jav:path`): `{type: "jav:captureToken", token}` con randomBytes(32)
// en base64url, un token NUEVO por cada intento de conexión del puente. No va por el entorno: `delete process.env` no
// borra el entorno inicial que el sistema enseña (`ps eww`, `/proc/<pid>/environ`) a cualquier proceso del usuario.
// Sin canal IPC (servidor reutilizado o lanzado sin `ipc`) no hay token ni puente.
// server/desktopIpc.ts: `captureTokenMessage(message) → string | null` (forma exacta, 43 caracteres base64url).

// Canal escritorio ↔ servidor: WebSocket en GET /desktop-capture (src/server/web/desktopBridge.ts, F4-T4)
//  - `main.ts` pasa los WebSocketServer de `/ws` y `/desktop-capture` a `noServer` con un solo enrutado de `upgrade`
//    (con `{server, path}` el de `/ws` responde 400 a toda ruta que no case): no aditivo, con prueba de que `/ws` no cambia;
//  - Host de Jav (421 si no); SIN cabecera Origin (si viene → 403: ningún navegador puede abrirlo);
//  - cabecera `x-jav-capture-token` comparada con timingSafeEqual contra el token vigente; mal o ausente → 401 sin cuerpo;
//    el token se consume al usarse (una conexión por token);
//  - una conexión a la vez (la segunda → 409); maxPayload 40 MiB; ping 10 s; un corte detectado (ping sin respuesta o
//    cierre) invalida la conexión y el escritorio pide token nuevo por IPC.
// La fuente de escritorio se elige solo para el socket `/ws` del **renderer nativo** (`hub.nativeEditors`, el mismo
// mecanismo de `JAV_NATIVE_RENDERER_ID`; `hub.ts` gana `isNativeEditor(ws)`): una pestaña del navegador en
// `localhost:4573` sigue con `HeadedChromeSource` y nunca controla la vista integrada.
type BridgeToDesktop =
  | { t: "cmd"; id: number; method: string; params?: Record<string, unknown>; sessionId?: string; raw?: true }
  | { t: "view"; op: "open" | "close" | "back" | "forward" | "reload" | "pick" | "pickCancel" | "openFolder" }
  | { t: "view"; op: "navigate"; url: string }               // ya pasado por decideLive en el servidor
  | { t: "view"; op: "bounds"; rect: { x: number; y: number; w: number; h: number } }   // w = h = 0 → vista oculta
  | { t: "view"; op: "device"; device: WebDevice };
type DesktopToBridge =
  | { t: "res"; id: number; result?: unknown; error?: string }
  | { t: "evt"; method: string; params: unknown; sessionId?: string }       // lista blanca de eventos
  | { t: "view"; state: CaptureBrowserState; url: string | null; canBack: boolean; canForward: boolean; devtools: boolean }
  | { t: "folder"; ok: boolean; label?: string /* nombre de la carpeta, una línea ≤ 60 */ }
  | { t: "picked"; backendNodeId: number };
// `raw: true` → respuesta binaria: [4 bytes id big-endian][bytes JSON de `result`] (≤ 32 MiB). El JSON.stringify lo hace el
// proceso principal de Electron, nunca el hilo principal del servidor (D6).
// Métodos permitidos en el escritorio (lista blanca, lo demás → error): Page.enable, Runtime.enable, DOM.enable,
// Network.enable (los exigen frameNavigated, executionContextCreated, Overlay y liveResources), DOMSnapshot.captureSnapshot,
// DOM.describeNode, DOM.resolveNode, Runtime.evaluate, Runtime.callFunctionOn, Runtime.getProperties,
// Runtime.releaseObjectGroup, Runtime.terminateExecution, Page.createIsolatedWorld, Page.getFrameTree, Page.getLayoutMetrics,
// Page.captureScreenshot, Page.getResourceContent, Network.getResponseBody, Emulation.setFocusEmulationEnabled,
// Emulation.setDeviceMetricsOverride, Animation.enable, Animation.setPlaybackRate, Overlay.enable, Overlay.setInspectMode,
// Target.setAutoAttach.
// Mundo aislado obligatorio: `Runtime.evaluate` y `DOM.resolveNode` solo con `executionContextId`/`contextId` del mundo
// aislado que creó el propio puente (`Page.createIsolatedWorld`); `Runtime.callFunctionOn` solo con ese
// `executionContextId` o con un `objectId` que el puente obtuvo en ese mundo (registro de objetos por grupo). Lo demás → error.
// Eventos permitidos: Page.frameNavigated, Runtime.executionContextCreated/Destroyed, Network.responseReceived,
// Overlay.inspectNodeRequested, Target.attachedToTarget/detachedFromTarget.

// src/core/editorProtocol.ts (F4-T4, aditivo)
//   capture:viewRect {x, y, w, h}        (≤ 1 por fotograma en el editor; el servidor reenvía el último cada 16 ms;
//                                          w = h = 0 cuando un diálogo, menú, paleta o aviso cruza la vista)
//   capture:navigate {ref, url} | capture:nav {ref, op: "back" | "forward" | "reload"}
//   capture:pick {ref} → capture:picked {ref, ok, label?: "{etiqueta} · {w}×{h}"}
//     (etiqueta = solo el nombre de la etiqueta HTML en [a-z0-9-], ≤ 32; sin id, clase ni texto de la página)
//   capture:device {ref, device: WebDevice} · capture:openFolder {ref} → capture:folder {ref, ok, label?}
//   capture:state gana { source: "headed" | "desktop", embedded: boolean, canBack, canForward, picked: boolean }
//   capture:take gana region "element" (solo con algo elegido); CAPTURE_REGIONS = ["viewport", "page", "element"]
// src/server/web/captureSource.ts (F4-T4): LiveCaptureRequest gana { backendNodeId?: number }.
// desktop/main.ts (F4-T5): `protocol.registerSchemesAsPrivileged([{scheme: "jav-local", privileges: {standard: true,
//   secure: true}}])` antes de `app.ready` (sin `corsEnabled`, `bypassCSP`, `supportFetchAPI` ni `allowServiceWorkers`).
```

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de | Pruebas obligatorias · acreditación sin Electron |
|---|---|---|---|---|---|
| F4-T1 | security | `captureNet.ts`, **único** oyente de red de la sesión de captura: `installCaptureNet(session, ctx, {lookup})` con `webRequest.onBeforeRequest({urls: ["<all_urls>"]})` (incluye `webSocket`), decisión por `decideLive`/`decideResolved` (DNS inyectado, misma caché y fallo cerrado que F2-T5), bloqueo del origen del editor y de todo puerto de Jav en cualquier host local, `file:` bloqueado salvo `jav-local://<token de la carpeta abierta>/`. Una página `jav-local://` tiene clase de origen **`public`** (la más estricta) en `decideRequest`: sus subrecursos no llegan a loopback ni a la red privada. `decideRequest(details, ctx)` es pura y exportada. | `desktop/captureNet.ts`, `tests/desktop/captureNet.test.ts` | F2-T2 | `decideRequest` con la tabla de F2-T2 más `ws://127.0.0.1:4573/ws`, `http://127.0.0.1:{puerto real}/`, `jav-local://otro-token/` → bloqueado; HTML `jav-local` que pide `http://localhost:3000/` o `http://192.168.1.10/` → bloqueado; `installCaptureNet` con una sesión falsa: un solo `onBeforeRequest` registrado. Sin Electron (solo tipos). |
| F4-T2 | security | Carpeta local: `localFolder.ts` con `folderProblem(real, {home, forbidden})` puro (rechaza `/`, la carpeta personal y toda carpeta que contenga `JAV_PRIVATE_DIR`, la carpeta de documentos o el perfil de captura: la página lee todo su origen y podría mandarlo a internet; texto «Elige una carpeta más concreta: esa contiene datos privados o es demasiado amplia.», se fija aquí), `registerLocalFolder(session, root)` → `jav-local://<token>/` (token aleatorio por carpeta) por `session.protocol.handle`; `resolveLocalPath(rootReal, urlPath)` puro: decodifica una vez, rechaza `..`, `\`, `%2f`, NUL, absolutas; `realpath` con prefijo `rootReal + sep`; `lstat` archivo regular ≤ 50 MB con `O_NOFOLLOW`; sin listado (directorio → 404, `index.html` explícito sí); `content-type` de lista blanca por extensión, `nosniff`, sin cabeceras de CORS. | `desktop/localFolder.ts`, `tests/desktop/localFolder.test.ts` | — | Carpeta temporal: `../`, `%2e%2e/`, enlace simbólico que sale, enlace dentro de la carpeta hacia otro archivo de dentro (rechazado también: sin enlaces), FIFO (omitido en `win32`), archivo de 50 MB + 1, directorio sin `index.html` → rechazo; HTML local que pide `jav-local://<token>/../x` → 404; `folderProblem` con `/`, la carpeta personal, una que contiene el `JAV_PRIVATE_DIR` temporal, los documentos o el perfil → rechazo; una subcarpeta normal → aceptada. Sin Electron. |
| F4-T3 | desktop | `captureView.ts`: `createCaptureView({window, remember, folder?, onState}, {WebContentsView, session})` (clases **inyectadas**) → `WebContentsView` con `session.fromPartition(remember ? "persist:jav-capture" : "jav-capture-" + aleatorio)`, `webPreferences {sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, navigateOnDragDrop: false}` y **sin preload**; `setPermissionRequestHandler`/`setPermissionCheckHandler` → todo denegado; `will-download` cancelado; `setWindowOpenHandler` → `deny` + `loadURL` en la misma vista si `decideLive` lo permite; `will-navigate`/`will-redirect` comprobados; `installCaptureNet` y, con carpeta, `registerLocalFolder`; `debugger.attach("1.3")`, `Emulation.setFocusEmulationEnabled` al adjuntar, `detach` por DevTools → estado `devtools: true` y reconexión al cerrarlas. Partes puras en `captureViewPolicy.ts` (no importa `electron` en tiempo de ejecución, carga en `node --test`): `capturePreferences()`, `boundsFrom(rect, contentBounds)` (recorta a la ventana, ≥ 0, enteros; `w = h = 0` → oculta), `openDecision()`. | `desktop/captureView.ts`, `desktop/captureViewPolicy.ts`, `tests/desktop/captureView.test.ts` | F4-T1, F4-T2 | Puras: preferencias exactas (sin `preload`), límites, rectángulo vacío → oculta, decisión de `window.open`; con `WebContentsView`/`session` falsos inyectados: manejadores de permiso registrados y que niegan, descarga cancelada, reconexión tras `detach` con motivo de DevTools. La vista real se acredita en F4-T8. |
| F4-T4 | security | Servidor: `desktopBridge.ts` (ruta `/desktop-capture`, reglas de arriba, mensajes con forma comprobada y topes, lista blanca de métodos con la regla del mundo aislado, solo eventos de la lista blanca hacia arriba) y `desktopSource.ts` (`RawCdpClient` sobre el puente para reutilizar `extractV2`, `liveExtract` y `liveResources` tal cual; `LiveCaptureSession` de tipo `desktop`; red **no** por `Fetch` sino por `captureNet` del escritorio; `pick` por `Overlay.setInspectMode {mode: "searchForNode"}` → `backendNodeId` + etiqueta HTML sin texto; región `element` → `rootBackendId`; `device` → `Emulation.setDeviceMetricsOverride` con `WEB_DEVICES`). `desktopIpc.ts`: `captureTokenMessage`. `hub.ts`: `isNativeEditor(ws)`. `main.ts`: recibe el token por IPC, pasa `/ws` y `/desktop-capture` a `noServer` con enrutado de `upgrade` (**no aditivo**, declarado) y elige la sesión: escritorio si el puente está conectado **y** el socket es el renderer nativo; si no, `HeadedChromeSource` con el aviso «La vista integrada no está disponible; se usará una ventana de Chrome.» (se fija aquí). `editorProtocol.ts` y `captureSource.ts` con los contratos de arriba; `captureMessages.ts` valida los mensajes nuevos campo a campo. | `src/server/web/desktopBridge.ts`, `src/server/web/desktopSource.ts`, `src/server/desktopIpc.ts` (aditivo), `src/server/editor/hub.ts` (aditivo), `src/server/main.ts` (no aditivo en el enrutado de `upgrade`), `src/core/editorProtocol.ts` (aditivo), `src/server/web/captureSource.ts` (aditivo), `src/server/editor/captureMessages.ts`, `tests/server/web/desktopBridge.test.ts`, `tests/server/web/desktopSource.test.ts`, `tests/server/editor/messages.capture.desktop.test.ts`, `tests/server/desktopIpc.capture.test.ts` | F2-T9 (y F3-T6 si la fase 3 está en curso: `captureMessages.ts`, `editorProtocol.ts`, `captureSource.ts`) | Puente con un cliente `ws` de prueba: sin token / token malo / token ya usado / con `Origin` / segunda conexión → rechazo; el token nunca está en `process.env` ni en el entorno que construye el runner de agentes; `/ws` sigue igual tras el cambio a `noServer` (Host, Origin, `maxPayload`, ruta desconocida); socket `/ws` que no es el renderer nativo → `HeadedChromeSource`; respuesta cruda partida en marcos → mismos bytes que una directa; método fuera de lista → error; `Runtime.evaluate`/`DOM.resolveNode`/`Runtime.callFunctionOn` en el mundo principal o con un `objectId` ajeno → error; `capture:picked` con un elemento con id, clase y texto canario → solo la etiqueta. `desktopSource` con un escritorio falso: captura que pasa por `extractV2` y produce el mismo `WebTree` que el Chrome falso con el mismo snapshot grabado. Sin Electron ni Chrome. |
| F4-T5 | desktop | `captureBridge.ts` (cliente del puente en el proceso principal: pide token nuevo por intento, lo manda por IPC, conecta **al instante**; ejecuta `cmd` por `webContents.debugger.sendCommand` aplicando la lista blanca y la regla del mundo aislado, serializa `raw` y lo manda binario, reenvía eventos permitidos, aplica `view`/`bounds` como mucho uno por fotograma) y `main.ts` (`registerSchemesAsPrivileged` de `jav-local` antes de `ready`; token solo si lanzó él el servidor y con canal IPC; reutilizando un servidor ajeno no hay token ni puente; `openFolder` con `dialog.showOpenDialog({properties: ["openDirectory"]})` + `folderProblem`; cierre de la vista al cerrar la ventana o al morir el puente; el entorno del hijo **no** lleva el token). | `desktop/captureBridge.ts`, `desktop/main.ts` (aditivo), `tests/desktop/captureBridge.test.ts` | F4-T3, F4-T4 (y F2-T12: `desktop/main.ts`) | Con `ws`, IPC y `debugger` falsos: lista blanca y mundo aislado, marco binario con id, `bounds` agrupados, reconexión tras un corte **con token nuevo** (nunca el anterior), ningún `cmd` antes de autenticarse, el entorno del hijo sin `JAV_CAPTURE_TOKEN`; `registerSchemesAsPrivileged` con los privilegios exactos (sin `corsEnabled`). Sin Electron. |
| F4-T6 | ux | Estado y protocolo del editor para la vista integrada: `state/capture.ts` (`embedded`, `canBack`/`canForward`, `picked`, `device`, `folderLabel`, campo de URL con su borrador y el mismo `normalizeUrlInput` de 025, región «Elemento» solo con algo elegido) y `services/captureClient.ts` (mensajes nuevos; `capture:viewRect` desde un `requestAnimationFrame`, uno por fotograma como mucho). | `src/editor/state/capture.ts`, `src/editor/services/captureClient.ts`, `tests/editor/state/capture.desktop.test.ts` | F4-T4 (y F3-T7: `state/capture.ts`, `captureClient.ts`) | Transiciones puras: elegir → `picked` → región «Elemento»; Esc durante «Elegir elemento» lo cancela sin cerrar la barra (Esc sube un nivel); `viewRect` agrupado; URL con puerto de Jav rechazada en local con el texto de 025. |
| F4-T7 | ui | Componentes: `CaptureNav.tsx` (Atrás, Adelante, Recargar con `aria-label`/`data-tip`, campo «Dirección» con Enter), `CaptureViewSlot.tsx` (zona dividida a la izquierda del lienzo, `ResizeHandle` + `usePanelWidth("capture-view", 720, 360, 1400)`, publica su rectángulo; publica `w = h = 0` (vista oculta) mientras un diálogo, menú, popover, la paleta ⌘K o un aviso cruce su rectángulo, porque la vista nativa se pinta encima de todo el DOM; con DevTools abiertas, texto «Cierra las herramientas de desarrollo para capturar.» (se fija aquí)), «Elegir elemento» (`MousePointerClick`, `aria-pressed`), «Abrir carpeta…» (`FolderOpen`, nombre de la carpeta truncado con `data-tip`) y selector «Dispositivo» («Escritorio · 1440», «Tablet · 768», «Móvil · 390») en `CaptureBar.tsx`; montaje de la zona en `app/App.tsx` (aditivo); estados `capture-embedded`, `capture-embedded-narrow`, `capture-embedded-menu` (vista oculta con un menú abierto), `capture-pick` en `ui-shots` (con eventos inyectados: en el navegador no hay vista). | `src/editor/features/capture/CaptureNav.tsx`, `src/editor/features/capture/CaptureViewSlot.tsx`, `src/editor/features/capture/CaptureBar.tsx`, `src/editor/features/capture/captureBarModel.ts`, `src/editor/app/App.tsx` (aditivo), `scripts/shots/capture.ts`, `tests/editor/features/capture/captureBarModel.desktop.test.ts` | F4-T6 | Modelo puro (prioridad al estrecharse; la barra integrada nunca encoge «Capturar»; rectángulo vacío con capa abierta que cruza); `ui-shots --states capture-embedded,capture-embedded-narrow,capture-embedded-menu,capture-pick` con 0. |
| F4-T8 | perf | Acreditación con Electron real: `scripts/check-desktop-capture.ts` (necesita `npm run desktop:build`; abre la app con documentos y `JAV_PRIVATE_DIR` aislados, carga los fixtures por `jav-local://` y por el servidor de fixtures, captura con la vista integrada y comprueba: contrato del snapshot en Electron 44 (`textBoxes`, forma de columnas), OOPIF con `Target.setAutoAttach`, que la vista no abre `http://127.0.0.1:{puerto}` ni ningún puerto de Jav, DevTools abrir/cerrar → reconexión, `../` y enlaces por `jav-local://` rechazados, el token ausente de `ps eww` del servidor, y `viewRect` → `setBounds` con p50 ≤ 33 ms (dos saltos: editor → servidor → escritorio), 20 iteraciones). Documenta AGENTS.md (Escritorio), `docs/sprints/sprint-07-distribution.md` (escritorio), `jav-security` (C9) y `TASKS.md`. | `scripts/check-desktop-capture.ts`, `AGENTS.md`, `docs/sprints/sprint-07-distribution.md`, `.claude/skills/jav-security/SKILL.md`, `TASKS.md` (aditivos) | F4-T5, F4-T7 | Solo con Electron construido: acreditación manual o en un job de macOS; su ausencia queda como hueco de verificación nativa (AGENTS.md: soporte declarado ≠ validación nativa). Las pruebas puras de F4-T1…F4-T6 cubren la lógica en `npm test`. |

**Pendiente de la revisión de 4A para F4-T3** (se fija aquí): `captureNet` trata el `window.open` que `setWindowOpenHandler` carga con `loadURL` en la misma vista como navegación sin anunciar del marco principal y la clasifica `public` (falla cerrado: una página loopback que abre otra loopback queda bloqueada; prueba en `tests/desktop/captureNet.test.ts`). F4-T3 puede resolver la clase del documento que abre (su `frame.url`/origen en el manejador) y pasarla como iniciador; sin eso, el comportamiento actual es el correcto.

**Fase 4 · olas.** 4A en paralelo: F4-T1, F4-T2, F4-T4 · 4B en paralelo: F4-T3, F4-T6 · 4C en paralelo: F4-T5, F4-T7 · 4D: F4-T8.

### Fase 5 · Fidelidad

Lo que la spec pide en § Criterios › Fase 5: degradados CSS → pinturas de Jav (spec 012); canvas, vídeo e iframes de otro origen → recorte de la captura de pantalla; transformaciones no expresables → raster con aviso; «Mantener captura de referencia»; cada mejora sube su fixture sin bajar otra región. Se añaden aquí, por D2/D8, los OOPIF por snapshot propio (con el recorte como reserva) y las imágenes enormes reducidas a 2× su tamaño pintado (por recorte de la captura, porque el servidor no tiene decodificador de imágenes). El CSS grid se **mide** en `grid.html` y sigue en posiciones absolutas (fuera de alcance como rejilla editable).

Se fija aquí:
- **Solo lo visible se recorta**: `Page.captureScreenshot` sin `captureBeyondViewport` (en el Chrome con ventana cambia el tamaño del viewport: dispara `resize`, unidades `vh` y `sticky`, y la página cambiaría). Un objetivo fuera de la zona visible (en «Página entera») queda como marcador con el aviso `rasterized`.
- **Imágenes enormes**: solo las que el servidor identifica como JPEG (sin alfa) se reducen por recorte; PNG, WebP y GIF por encima de `WEB_IMAGE_LIMITS.each` siguen como marcador con `imageTooLarge` (un recorte de pantalla pierde la transparencia).
- **Presupuesto**: los recortes tienen el suyo (≤ 1,5 s) y **no** cuentan dentro de los 0,8 s de D15, que se miden sin objetivos de raster; con objetivos, clic → capas ≤ 0,8 s + el tiempo de recortes (≤ 1,5 s).

#### Contratos de la fase 5

```ts
// src/core/web/cssGradient.ts (F5-T1), puro y hostil: ≤ 512 caracteres, ≤ 16 paradas, lectura lineal con indexOf (sin regex que retroceda)
export type WebGradient =
  | { type: "linear"; angle: number; stops: { color: string; at: number }[] }
  | { type: "radial"; shape: "circle" | "ellipse"; cx: number; cy: number; stops: { color: string; at: number }[] }
  | { type: "conic"; from: number; cx: number; cy: number; stops: { color: string; at: number }[] };
export function parseCssGradient(css: string): WebGradient | null;   // null → color de reserva de siempre
// WebStyle.gradient?: WebGradient (webTree.ts, validado: colores con isSafeColor, at ∈ [0, 1], ángulos finitos)

// src/core/web/rasterTargets.ts (F5-T2), puro. Los tamaños los pone el servidor (liveResources): core no conoce bytes
// ni importa WEB_IMAGE_LIMITS (vive en server/api/webRpc.ts), así que el tope llega como parámetro.
export type RasterKind = "canvas" | "video" | "iframe" | "embed" | "object" | "transform" | "image";
export interface RasterTarget { path: number[]; kind: RasterKind; rect: { x: number; y: number; w: number; h: number } }
export interface RasterInput {
  viewport: { w: number; h: number; x: number; y: number };          // zona visible (solo se recorta lo de dentro)
  images: ReadonlyMap<number, { bytes: number; jpeg: boolean }>;      // por índice de tree.images
  maxImageBytes: number;                                              // WEB_IMAGE_LIMITS.each
}
/** ≤ 32 objetivos por área decreciente, área total ≤ 4 × viewport; `image` = JPEG > maxImageBytes o > 2× su caja. */
export function rasterTargets(tree: WebTree, input: RasterInput): RasterTarget[];
// WebNode de tipo placeholder/box/image gana `shot?: number` (índice en LiveCaptureResult.shots)
// LiveCaptureResult.shots?: Map<number, CapturedImage>  ·  WebCapture no cambia (headless sigue con placeholder)
// WEB_WARNINGS.rasterized(n) «Se rasterizaron {n} elementos (lienzo, vídeo, marcos de otra web o giros no editables).»
// capture:take gana keepReference: boolean (por defecto false). Capa «Referencia de captura»: image, primer hijo del frame,
// visible: false, locked: true, del tamaño del frame, adjunto PNG de la región.
```

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de | Pruebas obligatorias · acreditación sin Chrome |
|---|---|---|---|---|---|
| F5-T1 | backend | Degradados: `parseCssGradient`; `snapshotStyle.ts` lo usa con `background-image` (además de los `gradientStops` de reserva); `webTree.ts` valida `gradient`; `webImport.ts` lo convierte en capas de pintura con `compactFill` (lineal, radial, cónico; varias capas de fondo en orden, la primera ARRIBA); v1 sin cambios. | `src/core/web/cssGradient.ts`, `src/core/web/snapshot/snapshotStyle.ts`, `src/core/web/webTree.ts`, `src/core/web/webImport.ts`, `tests/core/web/cssGradient.test.ts`, `tests/core/web/webImport.gradient.test.ts` | Fase 2 (y F3-T5 si está en curso) | Parser: ángulos (`to right`, `45deg`, `0.25turn`), posiciones, `transparent`, colores con alfa, repetidos → `null`, entradas hostiles (5000 comas, paréntesis sin cerrar, `url(`) en tiempo lineal; `parseWebTree` rechaza `gradient` mal formado (cuenta en `invalid`); `webTreeToNode` → pinturas que `paintsOf` lee igual. Puro. |
| F5-T2 | backend | Objetivos de raster: `rasterTargets` (contrato arriba); `snapshotTree.ts`/`snapshotDecode.ts` marcan los iframes de otro origen (`documentURL` del marco ≠ origen de la página) y los `transformed`; `webTree.ts` valida `shot`; `webImport.ts` pinta un nodo con `shot` como `image` del tamaño de su caja (sin rótulo de placeholder) o, sin el recorte, el placeholder de siempre. | `src/core/web/rasterTargets.ts`, `src/core/web/snapshot/snapshotTree.ts`, `src/core/web/snapshot/snapshotDecode.ts`, `src/core/web/webTree.ts`, `src/core/web/webImport.ts`, `tests/core/web/rasterTargets.test.ts`, `tests/core/web/webImport.shot.test.ts` | F5-T1 | Árboles sintéticos: orden por área, topes (33 candidatos → 32, área total), objetivo fuera de la zona visible → no es objetivo, giros expresables **no** se rasterizan (siguen como `rot`), PNG grande → no es objetivo (marcador), JPEG grande → objetivo `image`, `shot` fuera de rango → placeholder y `invalid`. Puro. |
| F5-T3 | backend | Recortes en vivo: `liveShots.ts` (`captureShots(client, targets, {dpr, budgetMs: 1500})`: un `Page.captureScreenshot {format: "png", clip: {…rect, scale: min(dpr, 2)}}` por objetivo, **sin** `captureBeyondViewport`, ≤ 24 MiB en total, `sniffImage` sobre cada uno); `headedSource.ts` y `desktopSource.ts` lo llaman tras el árbol (con los tamaños de `liveResources`) y lo devuelven en `shots`; `webCommit.ts` guarda los recortes como adjuntos (dedupe incluido) y añade el aviso `rasterized`. Headless no cambia (D2.4). | `src/server/web/liveShots.ts`, `src/server/web/headedSource.ts`, `src/server/web/desktopSource.ts` (si existe la fase 4), `src/server/api/webCommit.ts`, `tests/server/web/liveShots.test.ts`, `tests/server/api/webCommit.shots.test.ts` | F5-T2 (y F4-T4 si la fase 4 existe; F3-T6 por `webCommit.ts`) | Cliente CDP falso: un recorte por objetivo con su `clip` y sin `captureBeyondViewport`, tope de bytes y de tiempo (los que no caben → placeholder), PNG inválido descartado; `webCommit` crea imágenes con los adjuntos; `importer.v2.test.ts` intacto (headless sin recortes). Sin Chrome. |
| F5-T4 | ux | «Mantener captura de referencia»: `menuitemcheckbox` en «Más opciones» de la barra (apagado por defecto, recordado), `keepReference` en `capture:take` (`editorProtocol.ts`, `captureMessages.ts`), captura PNG de la región en `liveExtract.ts` solo si se pide, y capa «Referencia de captura» (oculta, bloqueada, primer hijo) en `webCommit.ts`/`captureRpc.ts`. `ui-shots` `capture-reference`. | `src/core/editorProtocol.ts` (aditivo), `src/server/editor/captureMessages.ts`, `src/server/web/liveExtract.ts`, `src/server/api/captureRpc.ts`, `src/server/api/webCommit.ts`, `src/editor/features/capture/CaptureBar.tsx`, `src/editor/features/capture/captureBarModel.ts`, `src/editor/state/capture.ts`, `scripts/shots/capture.ts`, `tests/server/api/captureRpc.reference.test.ts` | F5-T3 (y F4-T7 si la fase 4 existe) | Con sesión falsa: la capa existe solo con la opción, es la primera, `visible: false`, `locked: true`, y ⌘Z la quita con el resto (un lote); no cuenta en `nodes` del resumen (se fija aquí: el resumen cuenta lo convertido). `ui-shots --states capture-reference` con 0. |
| F5-T5 | backend | OOPIF en vivo: `liveFrames.ts` (por cada sesión de iframe de otro proceso que da `liveNet.frameSessions()`/`onFrameSession` (F2-T5), ≤ 4 y ≤ 8 MiB cada uno: `captureSnapshot` en su sesión, decodificación en el mismo hilo del worker con el mensaje nuevo `{type: "frame", bytes, offset}` y composición desplazada por la caja de contenido del `<iframe>`; fallo → objetivo de raster de F5-T2); **integración**: `headedSource.ts` y `desktopSource.ts` llaman a `liveFrames` y pasan sus árboles a la composición (en escritorio, las sesiones de iframe llegan por `Target.attachedToTarget` del puente). `snapshotWorker.ts`/`decoderPool.ts` aceptan `frame` con los mismos topes de C4. Contraseñas del marco enmascaradas igual que en la página (C2). | `src/server/web/liveFrames.ts`, `src/server/web/headedSource.ts`, `src/server/web/desktopSource.ts` (si existe la fase 4), `src/server/web/snapshotWorker.ts`, `src/server/web/decoderPool.ts`, `src/core/web/snapshot/snapshotDecode.ts`, `tests/server/web/liveFrames.test.ts`, `tests/core/web/snapshot/snapshotDecode.frames.test.ts` | F5-T3 | Dos snapshots sintéticos (página y marco) → nodos del marco desplazados y recortados por el `<iframe>`; marco hostil (forma rota) → `contract` solo para ese marco y recorte de reserva; 5 marcos → 4 + 1 raster; contraseña con canario dentro de un iframe de otro proceso → «••••••••», canario ausente del árbol y de la respuesta; worker sin `node:fs`/`net` (prueba transitiva de siempre). Sin Chrome. |
| F5-T6 | perf | Fixtures y presupuestos: `degradados.html` (lineal, radial, cónico, varias capas), `lienzo.html` (canvas pintado, vídeo con `poster`, iframe de otro origen servido por un segundo puerto del servidor de fixtures, tarjeta con sesgo; el origen del iframe es una plantilla `{{ORIGEN_2}}` que el servidor de fixtures sustituye al servir, porque el puerto es dinámico); `manifest.json` (aditivo, con regiones `target`); `check-web-capture.ts --source live` (usa la sesión en proceso de F2-T14 con `headlessForTests`); presupuestos nuevos y actualizados por fixture (solo suben); `grid.html` medido y anotado. Documenta `docs/sprints/performance.md`, `docs/sprints/editor-features.md`, `TASKS.md`. | `tests/fixtures/web-capture/degradados.html`, `tests/fixtures/web-capture/lienzo.html`, `tests/fixtures/web-capture/manifest.json` (aditivo), `scripts/web-capture/fixtureServer.ts` (aditivo: segundo origen y plantilla), `tests/scripts/webCapture/fixtures.test.ts` (aditivo: admite la plantilla), `tests/scripts/webCapture/fixtureServer.test.ts` (aditivo), `scripts/check-web-capture.ts`, `scripts/web-capture/budgets.json`, `scripts/web-capture/budgets.ci.json`, `docs/sprints/performance.md`, `docs/sprints/editor-features.md`, `TASKS.md` (aditivos) | F5-T1, F5-T3, F5-T5, F3-T8, F4-T8 | `fixtures.test.ts` valida los fixtures nuevos sin Chrome (sin URLs absolutas: la única referencia al segundo origen es la plantilla; ≤ 64 KB, ≥ 2 regiones, canario); `fixtureServer.test.ts` comprueba la sustitución. Puntuaciones con Chrome en `performance.yml` y en el informe local: cada mejora sube su fixture y ninguna región baja más de 0,2 puntos (ruido de antialias; se fija aquí y se recalibra con evidencia escrita). |

**Fase 5 · olas.** 5A: F5-T1 · 5B: F5-T2 · 5C: F5-T3 · 5D en paralelo: F5-T4, F5-T5 · 5E: F5-T6 (tras F3-T8 y F4-T8). (F5-T4 y F5-T5 no comparten archivos: `liveExtract.ts`/`captureRpc.ts`/`webCommit.ts`/`captureMessages.ts`/`editorProtocol.ts` y el editor frente a `liveFrames.ts`/`headedSource.ts`/`desktopSource.ts`/`snapshotWorker.ts`/`decoderPool.ts`/`snapshotDecode.ts`.)

### Resumen de olas (fases 2–5)

| Ola | Tareas en paralelo | Condición |
|---|---|---|
| 2A + 3A | F2-T1, F2-T2, F2-T3 · F3-T1, F3-T2, F3-T3 | — |
| 2B + 3B | F2-T4, F2-T5, F2-T6, F2-T8, F2-T10 · F3-T4 | 2A hecha; F3-T4 tras F3-T3 |
| 2C + 3C | F2-T7, F2-T11, F2-T12 · F3-T5 | F3-T5 tras F2-T4, F3-T1, F3-T2 |
| 2D | F2-T9, F2-T13 | — |
| 2E + 3D | F2-T14 · F3-T6 | F3-T6 tras F2-T9, F3-T4 (veredicto, aprobado o no), F3-T5 |
| 3E + 4A | F3-T7, F3-T8 · F4-T1, F4-T2 | F3-T8 tras F2-T14; F4-T4 espera a F3-T6 (`captureMessages.ts`, `editorProtocol.ts`, `captureSource.ts`) |
| 4A′ | F4-T4 | tras F3-T6 |
| 4B · 4C · 4D | F4-T3, F4-T6 · F4-T5, F4-T7 · F4-T8 | F4-T6 tras F3-T7 |
| 5A … 5E | F5-T1 → F5-T2 → F5-T3 → (F5-T4, F5-T5) → F5-T6 | Fase 2 hecha; F5-T1 tras F3-T5; F5-T3 tras F3-T6 y F4-T4; F5-T6 tras F3-T8 y F4-T8 |

### Crítica de fases 2–5: puntos no aplicados tal cual

- **B2 · «`HOME` real o comprobar que el Llavero funciona»**: se elige una sola vía (`HOME` real en el persistente) más la acreditación manual; dejar las dos abiertas no es ejecutable.
- **B4 · «Sin reconexión con el mismo token salvo tras un corte detectado»**: sustituido por algo más estricto que permite el canal IPC existente (token nuevo por conexión, consumido al usarse); con IPC el token ya no está en el entorno, así que el riesgo de `ps eww` queda eliminado en lugar de solo anotado.
- **E1 · «Medir el cuerpo de 8 MiB o pasarlo por `sendRaw`»**: se aplican las dos (`sendRaw` en F2-T6 y medida del bloqueo en F2-T14) en lugar de elegir una.
- **E3 · «Limitar `captureBeyondViewport` o avisar en «Página entera»»**: se limita (sin `captureBeyondViewport` en ningún caso) y los objetivos fuera de lo visible quedan como marcador con aviso; avisar sin limitar rompería «la página no cambia».
- Ningún punto de la crítica se rechazó por incorrecto: los 9 bloqueantes y las demás observaciones se comprobaron contra el código de la rama.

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
- [ ] «Capturar web…» abre Chrome con el perfil de captura. Prueba guionizada en `check-live-capture.ts` con la cookie persistente del fixture: tras cerrar y abrir, la sesión sigue con «Recordar sesiones» encendido y desaparece con él apagado (sin `capture-last.json` en disco). Acreditación manual `--headed` en macOS y Linux: las cookies del perfil persistente quedan cifradas por el almacén del sistema.
- [ ] Desde un fixture con el diálogo abierto, un campo escrito y un popover, «Capturar» («Lo visible») crea un lote «Capturar web» con ese estado. Medido en proceso (p50 de ≥ 20 iteraciones, entorno anotado): mensaje `capture:ghost` < 100 ms desde `take` y capas en ≤ 0,8 s (`estado-vivo`, `dialogo`); el pintado del fantasma en el editor ≤ 2 fotogramas tras recibirlo (`ui-shots capture-bar-capturing`). `tabla?filas=2000` con «Página entera» ≤ 2,5 s. Hilo principal del servidor bloqueado ≤ 16 ms por tramo, también con una imagen de 8 MiB. ⌘Z lo quita entero. La página **no** cambia de scroll ni de foco por capturar, también con una página desplazada 20 000 px («Lo visible» no sale vacío).
- [ ] Las imágenes protegidas por cookie del fixture salen de `getResourceContent`/`getResponseBody` sin ninguna petición nueva (registro del fixture). Excepción explícita: con «Página entera», las imágenes `loading="lazy"` forzadas a `eager` (aviso `lazyForced`, espera ≤ 2 s).
- [ ] C6–C8 y C10 con pruebas (incluidas pestaña nueva y service worker sin página antes de `Fetch.enable`, y los canarios de error, registro y nombres). «Cerrar sesión y borrar datos» deja la carpeta vacía en 0700, borra `capture-last.json`, no sigue enlaces sembrados y no borra si el candado es de otra instancia viva (`profileLocked`).
- [ ] Estados de `ui-shots`: `capture-bar` (vacío, lleno, cuenta atrás, capturando, error, cerrado, cerrado de forma inesperada, estrecho, movimiento reducido, sin conexión) y `capture-settings`, sin ningún `capture:*` recibido por el servidor del arnés.

### Fase 3 · Escalado
- [ ] `webSimplify` reduce ≥ 30 % los nodos de `estado-vivo` y `tabla` sin bajar la puntuación de píxeles más de 0,5 puntos. Componentizar tampoco la baja más de 0,5 puntos. Los fixtures grabados son HTML mínimo y casi no tienen envoltorios sin efecto (el aplanado quita 1 de 69 nodos en `estado-vivo` y 1 de 1463 en `tabla`): la prueba pura de F3-T1 acredita la lógica sobre esos árboles con envoltorios **sintéticos**, y el objetivo del 30 % sobre páginas reales (envoltorios `div > div > div` sin pintura y de frameworks) se mide en F3-T8 (`--simplify on,off`), no en `npm test`.
- [ ] `tabla` con 600 filas da 1 componente y 599 instancias con `overrides` de texto. Editar el componente cambia todas las filas (`expandInstance`/`findResolved`). El aviso lo dice. Nombres de componente e instancia sin texto de la página.
- [ ] Revisión de rendimiento firmada (`docs/optimize/AAAA-MM-DD-web-import-lane.md`) antes de activar `lane: "import"` con `tabla` de 10 000 nodos: lote + delta ≤ 400 ms, persistencia fuera del hilo principal (`docSerializer`), memoria del historial medida y documentada. El parámetro `lane` se rechaza por `POST /api/rpc` y no existe en el MCP; por el WS se ignora (no llega a `batch`) (pruebas). Sin veredicto aprobado: carril apagado y criterio de 10 000 nodos pendiente explícito.
- [ ] Árbol truncado por el carril → página nueva «Captura · {host}» con aviso. Durante una captura de 10 000 nodos, el editor del arnés no registra ninguna tarea larga > 50 ms (`PerformanceObserver` `longtask`) en la página actual.

### Fase 4 · Escritorio
- [ ] La vista embebida captura con el mismo extractor. Prueba de contrato del snapshot contra Electron 44 (`textBoxes`, OOPIF con `Target.setAutoAttach`).
- [ ] C9 con pruebas (`tests/desktop/captureNet.test.ts`, `captureView.test.ts`, `captureBridge.test.ts`, puente y token). El token va por IPC, uno por conexión, y no aparece en el entorno del servidor ni de los agentes. Solo el renderer nativo usa la vista integrada. `/ws` no cambia tras el enrutado `noServer`. La vista no puede abrir el origen del editor ni ningún puerto de Jav.
- [ ] Abrir DevTools y cerrarlas vuelve a conectar. `viewRect` → `setBounds` con p50 ≤ 33 ms. La vista se oculta mientras un menú, diálogo, la paleta o un aviso la cruzan.
- [ ] «Abrir carpeta…» sirve solo esa carpeta por `jav-local://` (clase de origen pública). `../`, enlaces simbólicos, archivos no regulares y carpetas demasiado amplias (`/`, la personal, las que contienen datos privados, documentos o el perfil) se rechazan.
- [ ] «Elegir elemento» rellena la región (etiqueta sin texto de la página). El selector de dispositivo cambia el viewport de la vista.

### Fase 5 · Fidelidad
- [ ] Degradados CSS lineales, radiales y cónicos → pinturas de Jav (spec 012). Canvas, vídeo e iframes de otro origen visibles → recorte de la captura de pantalla, sin `captureBeyondViewport`. Transformaciones no expresables → raster con aviso. Opción «Mantener captura de referencia» (capa oculta y bloqueada debajo). Contraseñas dentro de iframes de otro proceso enmascaradas.
- [ ] Cada mejora sube la puntuación de su fixture y actualiza el presupuesto. Ninguna otra región baja más de 0,2 puntos. Clic → capas ≤ 0,8 s sin objetivos de raster; los recortes, ≤ 1,5 s aparte.

### Fase 6 · Extensión
- [ ] No se implementa sin una decisión nueva de la persona con datos de uso (D16).

## Navegador integrado (tras la fase 4)

La vista integrada pasa a ser un navegador de verdad. Se fija aquí:

- **Barra**: placeholder «Busca o escribe una dirección». `core/web/captureSearch.ts · addressIntent`: dirección = `http(s)://…`, `localhost`, IP o nombre con punto (con puerto y ruta); todo lo demás (también `javascript:`, `data:`, `file:`, `about:` y cualquier texto con espacios o controles) se busca como texto. Las direcciones siguen la comprobación local de 025 y `decideLive` en el servidor.
- **Búsqueda**: `capture:search {ref, query}` → `capture:navigated`. Solo viaja el texto (`cleanQuery`); el servidor construye la URL con `searchUrl(engine, query)`: origen https fijo por buscador (DuckDuckGo por defecto, Google, Bing, Brave Search) y un único parámetro `q` con `URLSearchParams`. Ajustes › General › «Navegador de captura» › «Buscador» (`capture.json · engine`).
- **Historial privado.** Hasta 200 entradas. El escritorio guarda en su perfil las búsquedas enviadas y las visitas elegibles con «Recordar sesiones» activo. Electron garantiza un escritor por perfil mediante el bloqueo de instancia única. Las pestañas web mantienen un historial separado en memoria. Las visitas usan el origen y la ruta, sin credenciales, parámetros ni fragmento. Se excluyen las páginas de resultados de los buscadores. `capture:history` y `capture:historyDelete` conservan su contrato de lectura y borrado. «Cerrar sesión y borrar datos» también vacía el historial persistente. La barra ofrece sugerencias por teclado y el menú Historial permite reabrir, quitar o borrar con confirmación.
- **Elegir elemento**: el resaltado al pasar el puntero muestra etiqueta y tamaño (lo pinta Chromium en la vista; no viaja). Esc con el foco en la página cancela (`before-input-event` → `{t: "pickEscape"}`). El elegido queda resaltado (`Overlay.highlightNode`, añadido a la lista blanca con `Overlay.hideHighlight`) y se quita antes de capturar. «Elemento padre» (`ArrowUpToLine`) → `capture:parent` → `capture:picked {label}`: el padre (`parentElement`, sin subir a `<html>`) se resuelve en el mundo aislado.
- **Carga**: `capture:state` gana `loading` y `loadError` (`CAPTURE_LOAD_ERRORS`: `offline` | `failed`); Recargar gira mientras carga y la barra dice «Sin conexión a internet. Comprueba la red y recarga.» o «No se pudo cargar la página. Comprueba la dirección y recarga.».
- **Exportar**: elemento, lo visible o página entera entran como capas por el camino de siempre (`webCommit`, un lote, un ⌘Z, «Tú»). PNG/HTML desde la barra: fuera de este ciclo.
- **Chrome con ventana**: sin barra de dirección propia (usa la de Chrome); sus visitas sí entran en el historial.

### Panel lateral del navegador (2026-12-06)

- **Entrada**: icono «Navegador web» (`Globe`) en la barra de herramientas del lienzo, debajo de Agentes. Abre o cierra el navegador como «Capturar web…» (`aria-pressed` mientras está abierto; bloqueado con el mismo motivo que el menú: sin conexión o con una captura en curso).
- **Apertura.** La aplicación reserva el lateral desde el clic. El servidor comunica el primer estado integrado sin esperar al temporizador de agrupación y antes de confirmar la apertura. Una respuesta tardía no debe sustituir una apertura posterior. El cierre conserva una página web válida para su dueño con Recordar activo y cancela la interacción de captura.
- **Controles dentro del panel**: con la vista integrada abierta, la barra deja de flotar sobre el lienzo y pasa arriba del panel (`CaptureDockedBar`). Fila 1: Atrás, Adelante, Recargar, «Dirección» (con sugerencias), «Historial» y cerrar. Fila 2 (solo con página): «Elegir elemento», ruta de jerarquía, «Opciones de captura» (región, retardo, dispositivo, carpeta y agrupar) y «Capturar». Chrome con ventana conserva la barra flotante.
- **Webs recientes**: sin página (`about:blank`, `url` null) la vista nativa se oculta (`capture:viewRect` 0×0) y el panel enseña las visitas del historial (sin repetir, ≤ 12; host como título y ruta debajo). Pulsar una la reabre (`capture:navigate`); la X la quita del historial. La primera apertura tras reiniciar puede recuperar la última visita segura del perfil.
- **Ruta de jerarquía** (sustituye a «Elemento padre»): `capture:picked` gana `path`, las etiquetas HTML desde `<body>` hasta el elegido (`DESKTOP_CAPTURE_LIMITS.pathDepth` = 32 como mucho, los más cercanos). Se calcula en el mundo aislado (`localName` de cada `parentElement`, sin `<html>`) y se sanea en el servidor (`pickedPathOf`: etiqueta no válida → «elemento») y en el editor (`capturePickPathOf`: cualquier paso no válido deja solo la etiqueta del elegido). Nunca clases, ids, atributos ni texto. En el editor cada paso lleva un nombre legible (`elementName`: «Sección», «Botón», «Título 2»…); pulsar uno manda `capture:parent {levels}` (entero 1–32, validado en cliente, manejador y sesión) y ese antepasado pasa a ser el elegido.
- **Al pasar el puntero**: el recuadro de Chromium muestra etiqueta, clases, tamaño y rol/nombre accesible (`showAccessibilityInfo`); se pinta dentro de la vista y no viaja al servidor ni al editor. La fila del panel explica cómo leerlo mientras se elige.

## Preguntas abiertas

Ninguna bloquea las fases 2–5. Decididas arriba de forma reversible:
1. **Componentizar por defecto** (D7): activado con ≥ 8 repeticiones e indicado en el aviso. Si sorprende, pasa a desactivado por defecto sin cambiar el formato.
2. **Apagar «Recordar sesiones» no borra** (D10): borrar es una acción aparte y explícita. Si la persona prefiere que apagar borre, es un cambio de copy y de una llamada.
3. **Atajo para «Capturar»** (fase 2): sin atajo global, porque la persona suele estar en la ventana de Chrome cuando captura. Enter con el foco en la barra.
4. **Red privada como destino en vivo** (D11): permitida porque navega la persona. Si se quiere el criterio de 025, basta con `JAV_WEB_IMPORT_PRIVATE`.
