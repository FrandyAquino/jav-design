# Captura web en vivo (investigación · 2026-12-03)

Estado: **investigación**, sin implementar. Es la base para la spec 066; no sustituye a una spec ni a su revisión de seguridad.

Objetivo: igualar y superar la función de Pen (pen.dev) de navegar por una web o app (con sesión, estado abierto, formularios rellenos) y pulsar «Capturar» para convertir lo que se ve en capas editables de Jav, rápido incluso en páginas grandes y con fidelidad medible.

---

## 1. Resumen ejecutivo

1. **Jav ya tiene el 60 % del sistema** (spec 025): Chrome aislado por CDP, extractor en mundo aislado, árbol validado como dato hostil (`parseWebTree`), conversión pura con auto layout, tramos de texto y fuentes propias, un único lote «Importar web». Lo que falta es **capturar un estado vivo** en vez de una URL recién cargada.
2. **El extractor actual no sirve tal cual para estados vivos** (medido, § 3.2): mueve el scroll de la página (`window.scrollTo(0,0)`), pierde lo que la persona escribió en formularios, los checkboxes marcados, el Shadow DOM y los pseudo-elementos.
3. **Recomendación técnica central**: un extractor v2 basado en `DOMSnapshot.captureSnapshot` (una sola llamada CDP, sin ejecutar JS en la página, columnar). Medido: misma velocidad que el extractor actual (~12 µs por elemento), pero **no muta la página**, trae Shadow DOM, pseudo-elementos, valores vivos de formularios, orden de pintura y **tramos de texto por línea ya medidos**. Un pequeño complemento en mundo aislado cubre lo que el snapshot no da (SVG serializado, `@font-face`).
4. **El cuello de botella no es la velocidad, es el tope**: extracción + parseo + conversión + `applyOps` cuestan < 60 ms con el tope actual de 1500 nodos. Una tabla de CRM se corta a ~200 filas. Escalar = subir topes con un carril de importación propio, simplificar el árbol (aplanar envoltorios) y **componentizar filas repetidas**.
5. **Arquitectura por fuentes de captura** (`CaptureSource`) con un solo pipeline:
   - **Fase 1 · Chrome con ventana lanzado por el servidor** (perfil persistente propio): funciona en navegador y escritorio, reutiliza `chrome.ts`/`cdp.ts`, sin tocar Electron.
   - **Fase 2 · Navegador embebido en la app de escritorio** (`WebContentsView` + `webContents.debugger`): la experiencia exacta de Pen.
   - **Fase 3 (opcional) · extensión de Chrome** para capturar desde el navegador real de la persona.
6. Fidelidad **medida, no opinada**: cada captura guarda una captura de pantalla de referencia y una prueba compara píxeles contra el render de Jav (puntuación por región).

---

## 2. Qué hace Pen (de la captura de la persona)

- Pestaña de navegador dentro de la app, con barra de URL, atrás/adelante/recargar, «Open Folder» (abre HTML locales, p. ej. `/tmp/pen-snap/out/…`), selector de dispositivo y botón **Capture**.
- Se captura **el estado actual**: diálogo «Registrar llamada» abierto, menú «Resultado» desplegado, foco en el campo. Nada de eso existe en una carga limpia de la URL.
- Conclusión: el valor está en (a) interacción previa de la persona, (b) sesión/cookies, (c) acceso a localhost y archivos locales, (d) un clic.

Lo que documentan públicamente ([docs de Pen](https://docs.pencil.dev/core-concepts/import-and-export), [changelog](https://www.pen.dev/changelog)): navegador integrado con **Import** (capas editables) y **Capture** (imagen), cada uno con «Visible» o «Page»; elegir un elemento y arrastrarlo al lienzo; además una extensión de Chrome que copia la página o un elemento para pegarlo en la app. Admiten que se pierden las interacciones JS y que hay que revisar fuentes y efectos. No publican el algoritmo.

Otros productos:

| Producto | Cómo captura | Límites conocidos |
|---|---|---|
| Figma «Code to canvas» | Inyecta un `capture.js` en la página viva (Playwright o `#figmacapture`), barra propia, página o elementos | Script de terceros dentro de la página |
| html.to.design | Importación por URL en su servidor + extensión con la sesión de la persona (página, selección, flujos) | Fuentes, solo lo visible, UA, bots |
| Builder `html-to-figma` (MIT, 2022) | `TreeWalker` + `getComputedStyle` + `Range` por nodo de texto | Un rectángulo por nodo de texto (pierde saltos de línea), sin pseudo ni iframes |

Ninguno documenta un extractor basado en `DOMSnapshot`; la propuesta de § 4.2 es una ventaja técnica real, no una copia.

---

## 3. Lo que hay hoy en Jav (medido)

### 3.1 Pipeline actual (spec 025)

```
editor WS web:import / MCP jav_import_web
  → webRpc.runWebImport (guardas D9, parámetros)
  → importer.capture: Chrome headless por pipe, perfil temporal, Fetch.requestPaused → fetcher del servidor
  → Page.navigate → espera de red → Runtime.evaluate(extractPage) en mundo aislado
  → parseWebTree (dato hostil) → imágenes (sniffImage → attachments) → webImportOp → batch «Importar web»
```

Topes clave: `WEB_LIMITS.maxNodes` 1500, `maxVisited` 6000, `maxImages` 40, `maxPageHeight` 16 000, `MAX_CREATED_PER_BATCH` 2000, `MAX_WEB_OUTPUT_DEPTH` 24, mensaje CDP 16 MB, una importación a la vez, 45 s.

### 3.2 Pruebas de fidelidad sobre un estado vivo

Fixture con estado modificado por la persona (campo escrito, checkbox marcado, `select` cambiado, scroll interno y de página, `<dialog>` modal, `popover`, Shadow DOM, `::before`, canvas pintado, portal `fixed`):

| Caso | Extractor actual | `DOMSnapshot.captureSnapshot` |
|---|---|---|
| Scroll de la página (500 px) | **Lo cambia a 0** (`window.scrollTo`) | No toca nada |
| Texto escrito en `<input>` | Pierde el valor (lee el atributo → muestra el placeholder) | `inputValue` = «Juan Pérez» |
| Checkbox marcado / `select` | Pierde el marcado; `select` sí | `inputChecked`, `optionSelected` |
| Shadow DOM (`x-card`) | **Desaparece** | Incluido (`shadowRootType`) |
| `::before` con contenido | Ignorado (aviso) | Nodo propio + caja de texto («★» medido) |
| Texto con `<b>` dentro | 1 `Range` por palabra (hasta 8000 medidas por bloque) | `textBoxes`: un tramo por línea y estilo, ya medido |
| `<dialog>` modal / `popover` | Textos presentes; sin capa superior ni `::backdrop` | Presentes, con orden de pintura (`paintOrders`) |
| Canvas | Rectángulo gris | Igual; se resuelve con recorte de `Page.captureScreenshot` |

Ejemplo real de `textBoxes` para `<p>Confirmó la <b>visita técnica</b> para el martes por la tarde</p>` a 180 px:

```
"Confirmó la "      [0,16,88,18]  400
"visita"            [88,16,42,18] 700
"técnica"           [0,34,57,18]  700
" para el martes"   [57,34,108,18] 400
"por la tarde"      [0,52,83,18]  400
```

Las coordenadas son de documento (con scroll de 300 px siguen en y=16): no hace falta compensar el scroll.

### 3.3 Rendimiento medido (Chrome 152 headless, M-series, tabla tipo CRM)

| Elementos DOM | Extractor actual sin topes | `DOMSnapshot` (50 propiedades + rects + orden de pintura) | Tamaño snapshot | `Page.captureScreenshot` (viewport) |
|---|---|---|---|---|
| 1 409 | 24 ms | 17 ms | 0,55 MB | 27–40 ms |
| 7 009 | 100 ms | 88 ms | 2,8 MB | 27 ms |
| 28 009 | 417 ms | 340 ms | 11,4 MB | 33 ms |
| 84 009 | 1 291 ms | 1 078 ms | 34,6 MB | 40 ms |

Pipeline del servidor con el tope actual (1500 nodos, fila tipo CRM): extracción 12–23 ms, `parseWebTree` 4–8 ms, `webImportOp` 2–5 ms, `applyOps` 14–21 ms. **Total < 60 ms.** El informe de documentos grandes (`docs/optimize/large-document-report.md`) acredita el canvas con 10 101 nodos montados y culling.

Conclusiones:
- Ambos extractores escalan lineal (~12–15 µs/elemento). Elegir `DOMSnapshot` no es por velocidad: es por **corrección** (no muta, ve todo) y por **simplicidad** (texto medido por el motor).
- El snapshot pesa ~400 B por elemento: con 84 k elementos supera el tope de 16 MB del canal CDP. Se resuelve pidiendo pocas propiedades, deduplicando cadenas (ya lo hace la tabla `strings`) y subiendo el tope solo para este mensaje con un máximo explícito (p. ej. 64 MB).
- Lo caro de verdad está en las imágenes (bytes) y en cuántos nodos entran al documento.

---

## 4. Arquitectura propuesta

### 4.1 Un pipeline, varias fuentes

```
            ┌─ HeadlessUrlSource   (actual: URL limpia, Fetch por el servidor, MCP)
CaptureSource ─ HeadedChromeSource  (fase 1: ventana Chrome con perfil propio, estado vivo)
            ├─ DesktopViewSource   (fase 2: WebContentsView dentro de la app)
            └─ ExtensionSource     (fase 3: Chrome real de la persona)
                       │  RawCapture { snapshot, helper, screenshot, resources }
                       ▼
        worker_threads: decodeSnapshot → WebTree v2 → simplify → componentize → NodeInput
                       ▼
        imágenes (dedupe SHA-256, sniffImage, attachments) → batch «Capturar web» (un ⌘Z)
```

Contrato:

```ts
interface CaptureSource {
  readonly kind: "headless" | "headed" | "desktop" | "extension";
  capture(req: LiveCaptureRequest, hooks: { onStep?: (s: CaptureStep) => void; signal?: AbortSignal }): Promise<RawCapture>;
}
interface LiveCaptureRequest {
  region: "viewport" | "page" | { selector: string } | { rect: Box };
  delayMs?: 0 | 3000 | 5000;   // para hover/foco
  freezeAnimations?: boolean;  // Animation.setPlaybackRate 0 durante la captura
}
interface RawCapture {
  snapshot: string;            // JSON de DOMSnapshot (dato hostil, ≤ tope)
  helper: string;              // SVG serializados + @font-face del mundo aislado (dato hostil)
  screenshot: Uint8Array;      // PNG de la región (referencia + rasterizar canvas/vídeo/iframe)
  resources: Map<string, CapturedImage | Uint8Array>; // por URL, de la caché del navegador
  viewport: { w: number; h: number; dpr: number; scrollX: number; scrollY: number };
}
```

`HeadlessUrlSource` envuelve el importador actual: `jav_import_web` y el diálogo actual no cambian de contrato.

### 4.2 Extractor v2 (`DOMSnapshot` + ayudante)

1. `Animation.setPlaybackRate({playbackRate: 0})` opcional y `Emulation.setFocusEmulationEnabled({enabled: true})` para conservar `:focus` mientras la persona pulsa «Capturar» en otra ventana.
2. `DOMSnapshot.captureSnapshot({ computedStyles: [~45 propiedades], includeDOMRects, includePaintOrder, includeBlendedBackgroundColors, includeTextColorOpacities })`.
3. Ayudante en `Page.createIsolatedWorld` (síncrono, sin mutar): SVG inline serializados con estilos computados (el de hoy), reglas `@font-face`, `currentSrc` de imágenes con `srcset`.
4. `Page.captureScreenshot({ clip, captureBeyondViewport })` de la región: referencia y recortes para `canvas`/`video`/iframes de otro origen.
5. Decodificación en el servidor, en un `worker_threads` (como `docSerializer`): tablas columnares → `WebTree v2` validado con las mismas reglas que `parseWebTree` (sin prototipo, números acotados, colores a hex, pila explícita).

Límites del snapshot que el diseño tiene que cubrir (verificados en el código de Chromium `inspector_dom_snapshot_agent.cc` y en `DOMSnapshot.pdl`):

| Límite | Solución |
|---|---|
| Dominio **experimental**; `textBoxes` «no estable entre versiones» | Prueba de contrato del extractor contra el Chrome de CI y contra Electron; error claro y vuelta al extractor actual si falta un campo |
| Una propiedad desconocida o una `--custom` hace fallar **toda** la llamada | Lista fija de longhands validada en prueba; variables CSS, si se necesitan, desde el ayudante |
| `bounds` es la caja alineada a ejes: un elemento girado pierde su caja real | Pedir `transform` y `transform-origin`; reconstruir caja sin girar + `rotation` de Jav (spec 013) |
| Iframes de otro proceso (OOPIF) no salen | `Target.setAutoAttach` + snapshot por iframe y desplazamiento por la caja de contenido; si no, recorte del screenshot |
| Sin `::placeholder`, `::backdrop`, `::selection`, sombra de agente de usuario | Placeholder desde el atributo; `::backdrop` como rectángulo con el color computado del ayudante |
| `paintOrders` por capa de pintura (grueso) | Orden del DOM dentro de cada capa; suficiente para portales, top layer y `z-index` |
| Recorte de contenedores con scroll no aplicado | `overflow` + `scrollRects`/`clientRects` → `clip` y desplazamiento de hijos |
| `content-visibility:auto` y perezosas fuera de vista | En modo «página entera», el ayudante fuerza `loading=eager` **solo** en ese modo y avisa; en «viewport» no hace falta |

Ventajas sobre el actual: sin `window.scrollTo`, sin `eagerImages` (que muta `loading`), sin `getComputedStyle` repetido en `inlineOnly`/`mixedStyle` (cuadrático en inline anidado), texto por línea del motor, orden de pintura real para portales, top layer y `z-index`.

### 4.3 Conversión que escala

| Técnica | Efecto |
|---|---|
| **Región** (`viewport` por defecto en vivo) | Una pantalla de app tiene 300–2000 nodos útiles, no 30 000 |
| **Aplanar envoltorios** sin pintura, sin layout útil, sin recorte | 30–60 % menos nodos en apps React |
| **Componentizar repeticiones** (firma estructural de subárbol + estilos) | 600 filas = 1 componente + 600 instancias con overrides de texto; el documento ocupa una fracción y la edición se propaga |
| **Carril de importación** con presupuesto propio (p. ej. 10 000 nodos), un solo commit | Supera el tope de 2000 de `MAX_CREATED_PER_BATCH` sin abrirlo a agentes |
| **Captura de página entera como página nueva del documento** si pasa del carril | No bloquea el lienzo actual |
| Profundidad: aplanar antes de cortar a 24 niveles | Menos «hijos suben al padre» |

Cada técnica es pura, en `core/web/`, con pruebas propias.

### 4.4 Imágenes y recursos

- Fuente headless (actual): el `fetcher` del servidor, sin cambios.
- Fuentes vivas: **de lo que la página ya cargó**, nunca una petición nueva con cookies. Primero `Page.getResourceContent({frameId, url})` (no exige `Network.enable` previo), con la URL de `currentSourceURL` del snapshot (la elegida por `srcset`); si falta (expulsada de caché), `Network.getResponseBody` de un búfer abierto con `Network.enable` al crear la vista; si tampoco, recorte del screenshot. Así funcionan imágenes protegidas por la sesión.
- Deduplicar por SHA-256 antes de `attachments.save`; `sniffImage` y topes por imagen y totales como hoy; concurrencia limitada (4).
- Canvas, vídeo, iframe de otro origen: recorte del screenshot como imagen (no marcador gris).
- Imágenes enormes: reducir a 2× el tamaño pintado antes de guardarlas.

### 4.5 Experiencia percibida

- Al pulsar «Capturar»: en < 100 ms aparece en el lienzo la captura de pantalla como «fantasma» en el sitio final; las capas la sustituyen en el mismo lugar al confirmar el lote.
- Progreso por pasos con el `web:progress` actual más «Capturando», «Convirtiendo», «Imágenes».
- Cuenta atrás opcional (3 s / 5 s) para hover y foco.
- Modo «Elegir elemento» con `Overlay.setInspectMode` / `Overlay.highlightNode`: rellena la región.
- Opción «Mantener captura de referencia» (capa oculta bloqueada debajo) para comparar.

---

## 5. Fuentes de captura en detalle

### 5.1 Fase 1 · Chrome con ventana lanzado por el servidor

- Reutiliza `launchChrome` con banderas distintas: sin `--headless`, sin sumidero de proxy ni `--host-resolver-rules` (la persona navega como en un navegador), perfil propio separado del de la persona: temporal por defecto y, si la persona lo activa, persistente en `JAV_PRIVATE_DIR/capture-profile` (0700) con «Cerrar sesión y borrar datos» en Ajustes (§ 10.1).
- La red no pasa por el `fetcher` (rompería cookies). La política se aplica con `Fetch.enable` en modo **decidir**, no cargar: `Fetch.continueRequest` o `Fetch.failRequest`. Siempre bloqueado: los puertos de Jav (4573, 5173, `JAV_PORT`, el real) en cualquier host loopback. El servidor de Jav ya rechaza un Host ajeno (DNS rebinding, `server/http/access.ts`).
- El editor muestra «Abrir navegador de captura», la URL actual y «Capturar»; Chrome es una ventana aparte.
- Coste: casi todo el código existe. Funciona sin Electron.

### 5.2 Fase 2 · Navegador embebido (escritorio)

- `WebContentsView` en la ventana del editor, sesión propia separada del editor (partición en memoria por defecto; `persist:jav-capture` solo si la persona activa recordar sesiones), `sandbox`, `contextIsolation`, sin preload, `setPermissionRequestHandler` que lo niega todo, `will-download` cancelado, `setWindowOpenHandler` que abre en la misma vista, `webRequest.onBeforeRequest` que bloquea los puertos de Jav.
- CDP con `webContents.debugger.attach("1.3")` y `sendCommand` desde el proceso principal: el extractor v2 es idéntico. Abrir DevTools sobre esa vista desconecta el depurador (`detach`): la UI lo detecta y reconecta al cerrarlo. Los OOPIF por `Target.setAutoAttach` hay que probarlos en Electron 44.
- `webRequest`: un solo oyente por evento y sesión (el último reemplaza al anterior), así que la política vive en un único módulo; `onBeforeRequest` con `<all_urls>` y decisión en código (también `webSocket`). `setPermissionCheckHandler` además del de peticiones.
- `BrowserView` está obsoleto y `<webview>` desaconsejado por Electron: solo `WebContentsView`.
- Canal editor ↔ proceso principal sin preload (mantener la regla de `AGENTS.md`): el editor manda `capture:*` por su WS al servidor; el proceso principal habla con el servidor por un canal propio autenticado con un token por lanzamiento que el principal genera al arrancar el servidor (env). La geometría de la vista la fija el principal a partir de un rectángulo que el editor publica (throttle a 1 por frame).
- `file://` solo dentro de una carpeta elegida con el diálogo nativo («Abrir carpeta», como Pen).

### 5.3 Fase 3 · Extensión (opcional)

Captura desde el Chrome real de la persona (todas sus sesiones). Requiere emparejar la extensión con el servidor local (token mostrado en Ajustes, nunca en el chat) y revisar el modelo de amenazas: la extensión tiene acceso a todas las pestañas. Se deja para después de medir el uso de las fases 1–2.

---

## 6. Seguridad (cambios frente a la spec 025)

| Tema | Spec 025 | Captura en vivo |
|---|---|---|
| Red | El servidor carga todo; sin cookies | El navegador carga; la política solo decide. Jav bloqueado siempre |
| Perfil | Temporal y borrado | Persistente propio, 0700, separado, «Borrar datos» |
| Quién | Persona y agentes externos | **Solo la persona** (WS del editor firmado «Tú»). Ninguna herramienta MCP para capturar el estado vivo; `jav_import_web` sigue igual |
| Contenido | Dato hostil | Igual, más: puede contener datos personales de la sesión. Nunca vuelve texto de la página a agentes; la captura de referencia es un adjunto del documento como cualquier imagen |
| Contraseñas | Enmascaradas | Enmascaradas (`input[type=password]` → «••••••••») también con `inputValue`; opción de enmascarar todos los campos |
| Escritorio | Sin preload | Sin preload; canal por el servidor con token por lanzamiento |
| Recursos | Topes de bytes, tiempo, nodos | Iguales + tope del mensaje del snapshot y del worker |

Pruebas obligatorias: puertos de Jav bloqueados (incluido vía nombre que resuelve a 127.0.0.1), perfil 0700, la vista no navega al editor, agentes rechazados antes de tocar nada, canario de texto de la página ausente de toda respuesta.

---

## 7. Fidelidad medible

- `scripts/check-web-capture.ts`: fixtures locales (diálogo, popover, shadow DOM, pseudo, grid, transform, tabla de 2000 filas, formulario rellenado, fuente propia), captura, render con `jav_screenshot` y diferencia de píxeles por región con el screenshot de referencia. Puntuación y regiones peores en `report.json`.
- Presupuestos en CI (fixtures, nunca red real): fidelidad mínima por fixture, tiempo total, nodos creados.
- Gaps actuales a cerrar con esa medida: degradados como sólido, `transform` ignorado, pseudo-elementos, Shadow DOM, CSS grid (hoy posiciones absolutas, correcto pero no editable como rejilla).

---

## 8. Presupuestos de rendimiento propuestos

| Etapa | Pantalla de app (≤ 5 k elementos) | Página grande (≤ 30 k) |
|---|---|---|
| Snapshot + ayudante + screenshot | ≤ 150 ms | ≤ 600 ms |
| Decodificar + convertir (worker) | ≤ 100 ms | ≤ 500 ms |
| Imágenes (caché, ≤ 40) | ≤ 300 ms | ≤ 800 ms |
| Lote + delta al editor | ≤ 100 ms | ≤ 400 ms |
| **Clic → capas en el lienzo** | **≤ 0,8 s** (fantasma < 100 ms) | **≤ 2,5 s** |
| Hilo principal del servidor bloqueado | ≤ 16 ms por tramo | ≤ 16 ms por tramo |

---

## 9. Plan por fases

| Fase | Entrega | Riesgo |
|---|---|---|
| 0 | Spec 066 + modelo de amenazas + fixtures y `check-web-capture` midiendo el extractor actual (línea base) | Bajo |
| 1 | Extractor v2 (`DOMSnapshot`) detrás de `HeadlessUrlSource`; misma salida `WebTree`, más fidelidad; worker | Medio: paridad con el actual |
| 2 | `HeadedChromeSource` + UI «Navegador de captura» + región viewport + fantasma | Medio: perfil persistente, política de red |
| 3 | Escalado: aplanar, componentizar, carril de importación | Medio: contrato del lote |
| 4 | `DesktopViewSource` (WebContentsView) + elegir elemento + carpeta local | Alto: Electron y canal con token |
| 5 | Fidelidad: degradados, transform, grid, canvas rasterizado | Bajo, incremental |
| 6 | Extensión (si el uso lo justifica) | Alto |

---

## 10. Riesgos y decisiones abiertas

1. **Perfil persistente** — **decidido por la persona (2026-12-03): sí se recuerdan las sesiones.** Perfil propio persistente (0700, separado del editor y del Chrome de la persona) con «Cerrar sesión y borrar datos» en Ajustes y un interruptor para desactivarlo.
2. **Dependencia de un dominio CDP experimental**: mitigada con prueba de contrato y extractor actual como reserva.
3. **Tamaño del mensaje**: WS del editor 25 MiB, canal CDP 16 MB. La conversión ocurre en el servidor; al editor solo llega el delta del lote, nunca el snapshot.
4. **Carril de importación > 2000 nodos**: cambia un contrato transversal del lote; necesita revisión de rendimiento (delta, persistencia, historial) con el fixture de 10 000 nodos.
5. **Componentizar** puede sorprender (editar una fila cambia todas): opción visible, activada solo con ≥ N repeticiones idénticas en estructura.
6. **Animaciones JS** (`requestAnimationFrame`) no se congelan con `Animation.setPlaybackRate`; la cuenta atrás y el snapshot atómico lo hacen aceptable.

## 11. Evidencia y reproducción

Medido el 2026-12-03 con Chrome del sistema (Chromium 152) en macOS arm64, con `launchChrome`/`createCdp` del repo y páginas sintéticas cargadas con `Page.setDocumentContent` (sin red). Los scripts de medida fueron temporales (`/tmp/jav-capture-bench/`): la fase 0 los convierte en `scripts/bench/web-capture.ts` con fixtures versionados.
