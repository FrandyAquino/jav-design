# 036 · Presentar como PowerPoint (Sprint 8 · 8.1)

Estado de entrega y límites de aceptación: [cierre local del Sprint 8](../sprint8-status.md). Las listas de esta spec conservan el contrato y la evidencia histórica.

Amplía la [029](029-presentaciones.md): las diapositivas siguen siendo los frames raíz visibles de la página que no son
notas (`slidesOf`, sin cambios), y `presenting: { pageId, index }` del store sigue siendo la única fuente de «se está
presentando y en qué diapositiva». Esta spec añade la vista del presentador (notas, siguiente, temporizador) con una
ventana aparte para el público, zoom y paneo, el modo tour por el lienzo y tres herramientas efímeras: láser,
dibujar encima y foco.

## Preguntas abiertas

Ninguna bloquea: cada una tiene una decisión por defecto y la spec se puede ejecutar con ella.

1. **¿Se guardan los dibujos?** Por defecto **no** (D6): duran lo que dura la presentación y nunca tocan el
   documento. Si producto quiere conservarlos («Guardar dibujos como capa» al terminar), sería una spec aparte: una
   op `insert` de `path` por diapositiva, con su lote y sus topes.
2. **¿Las notas salen en el PDF, el `.pptx` o las capturas de los agentes?** Por defecto **no** en esta spec. El PDF
   de la 029 sigue igual. Llevarlas al `.pptx` (notas del orador) es natural en la 8.3, que ya lee `speakerNotes`.
3. **¿Varios colores de tinta?** Por defecto uno (rojo `present-ink`), porque se ve bien sobre diapositivas claras y
   oscuras y la tarea es de esfuerzo S. Elegir color sería un `Segmented` de 3 muestras en `PresentTools`.
4. **¿La ventana del público se coloca sola en la segunda pantalla?** Por defecto **no**: la persona la arrastra al
   proyector y pulsa F. Para colocarla sola haría falta la Window Management API (`getScreenDetails`), que pide un
   permiso más (`window-management`). En escritorio ese permiso se deniega y aquí no se amplía.
5. **¿Los agentes escriben notas?** Por defecto **sí**, con las herramientas de siempre (D3) y sin herramienta
   nueva. Si producto prefiere que solo las escriba la persona, habría que bloquear `speakerNotes` en el RPC según
   la firma, cosa que hoy no se hace con ninguna propiedad.

## Objetivo

Hoy presentar es mostrar diapositivas a pantalla completa y nada más. La persona no ve qué viene ni qué quería decir,
no sabe cuánto tiempo lleva, no puede señalar ni acercar un detalle, y no puede enseñar el lienzo como un recorrido.
Esta spec lo resuelve con lo que se espera de PowerPoint, Keynote, Figma Slides o Pitch: vista del presentador con
notas, siguiente y temporizador mientras el público ve solo la diapositiva, zoom y paneo, tour por el lienzo de frame
en frame (Prezi, tldraw) y láser, dibujo y foco.

**Fuera de alcance:** transiciones y Smart Animate (8.2), plantillas, deck por agentes y `.pptx` (8.3), notas en el PDF,
colocar la ventana en otra pantalla automáticamente, mando a distancia o móvil, grabar, subtítulos, pantalla en
negro o blanco (B/W de PowerPoint), editar notas desde la vista del presentador y presentar varias páginas seguidas.

## Decisiones

- **D1 · Dos ventanas sin servidor nuevo: la del público es un portal.** «Con vista del presentador» abre una
  ventana emergente vacía con el mismo origen (`window.open("", "jav-audience", "popup,width=1280,height=720")`,
  dentro del gesto de la persona). La pinta el **mismo árbol de React** del editor con `createPortal` sobre un nodo
  de su `body`, y la ventana principal pasa a ser la vista del presentador. Como las dos vistas leen el mismo store y
  la misma sesión (D5), cambiar de diapositiva, el zoom, el láser y la tinta se ven en las dos a la vez, sin canal,
  latencia ni segunda copia del documento.
  - *Descartado:* una ruta `/?view=audience` con su propio arranque, su WebSocket y `BroadcastChannel`. Duplica el
    documento y la conexión, obliga a sincronizar estado efímero (láser a 60 Hz) por mensajes y añade un modo de
    arranque al editor. El portal solo pide copiar estilos y fuentes (D1.1).
  - **D1.1 · Estilos y fuentes.** `services/audienceWindow.ts` clona en la ventana nueva los `<link rel="stylesheet">`
    y `<style>` del `<head>` del editor, incluidos `jav-doc-fonts` y `data-jav-font`. Un `MutationObserver` los
    mantiene al día mientras la ventana está abierta, porque las fuentes del documento se añaden en caliente. La CSP
    del editor (`style-src 'self' 'unsafe-inline'`, `font-src 'self' data:`) ya lo permite y la ventana `about:blank`
    la hereda. También copia `data-*` y `class` de `<html>` y `<body>` (tema y preferencia de movimiento).
  - **D1.2 · Ciclo de vida.** Solo hay una ventana del público a la vez (nombre fijo `jav-audience`, que el
    navegador reutiliza). Se cierra al terminar la presentación y con `pagehide` del editor. Si la persona la cierra
    (`pagehide` de la ventana o `closed` al recuperar el foco), la vista del presentador lo dice (estado
    «cerrada») y ofrece abrirla otra vez. Si `window.open` devuelve `null` (bloqueador, iframe de la extensión del IDE),
    el estado pasa a «bloqueada»: nunca falla en silencio.
  - **D1.3 · Una sola ventana.** `⌘↵` sigue presentando como en la 029, en la ventana actual. Dentro, **V** alterna
    vista del presentador y diapositiva en esa misma ventana (ensayar o presentar con una pantalla). La vista del
    presentador no se proyecta: si la ventana del público está bloqueada, la persona elige «Presentar aquí».
- **D2 · Escritorio (Electron).** Hoy `setWindowOpenHandler` deniega todo lo que no es un snapshot o https. Se permite
  **solo** `url === "about:blank"`, con `frameName === "jav-audience"`, pedida desde la ventana principal del editor
  con el editor cargado en su origen exacto y sin otra ventana del público abierta. Opciones fijadas en el proceso
  principal: `backgroundColor: "#000000"`, título «Presentación · Jav Design», el mismo `webPreferences` endurecido de
  la principal (`contextIsolation`, `sandbox`, sin `nodeIntegration`, sin preload ni `webviewTag`) y
  `outlivesOpener: false`. En `did-create-window`, la ventana hija recibe `guardNavigation` en un modo que **niega
  toda navegación** (`will-navigate`, `will-redirect` y `will-frame-navigate`) y su propio `setWindowOpenHandler`, que
  lo niega todo. La decisión es pura en `desktop/audience.ts`.
  **Pantalla completa:** `permissions.ts` concede `fullscreen` (además de lo de siempre) solo al origen exacto del
  editor y a la ventana del público registrada. Esa ventana es `about:blank`, así que su origen no se puede
  comprobar con `originOf` y la decide el proceso principal por su `webContents.id`. Hoy `fullscreen` no se concede y
  el presentador de la 029 se queda a tamaño de ventana en escritorio: T2 comprueba con Electron el nombre exacto que
  llega al manejador.
- **D3 · Notas del presentador: una propiedad del documento, `speakerNotes`.** Texto plano en el frame raíz que es la
  diapositiva.
  - *Por qué en el documento:* viajan con el `.jav` (importar, duplicar, historial, versiones, librerías), se
    deshacen con ⌘Z, las ven otras ventanas en vivo y las pueden leer y escribir los agentes. La 8.3 («agente que arma
    el deck» y `.pptx`) las necesita ahí.
  - *Descartado:* `localStorage` (se pierden al cambiar de equipo y ningún agente las ve) y un mapa
    `page.speakerNotes[id]` (ids huérfanos al borrar o duplicar, y cada operación de árbol tendría que mantenerlo).
  - *Por qué no `note`:* `note: true` marca una nota adhesiva del lienzo, que es otra cosa. El nombre `speakerNotes`
    evita confundirlas.
  - **Modelo** (`core/model/speakerNotes.ts`, nuevo): `speakerNotes?: string` en `NodeProps`. En `propsShape`,
    `z.string().max(MAX_SPEAKER_NOTES)` con `MAX_SPEAKER_NOTES = 5000` caracteres, sin caracteres de control salvo
    `\n` y `\t` (`speakerNotesProblem`). Tipo y esquema coinciden: no entra en `KnownPropDifferences`. `null` en
    `update` la quita, como cualquier propiedad opcional. Va **solo en `frame`** (`speakerNotesPropProblem(type)`, con
    el mismo patrón que `notePropProblem`; `repairDocument` la suelta en otros tipos con
    `disallowedSpeakerNotesKeys`). Se guarda en cualquier frame, pero solo se lee en las raíces que son diapositivas:
    un frame que deja de ser raíz conserva sus notas y vuelven a verse si sube otra vez. Entra en `NOT_OVERRIDABLE`:
    las instancias no son diapositivas y una nota no es un estilo.
  - **Exportación:** HTML, React, código, PNG/JPEG/WebP, el PDF de la 029, los snapshots `/s/` y `jav_screenshot` no la
    incluyen. Los exportadores ya ignoran las claves que no pintan; T1 lo fija con una prueba que siembra un canario en
    `speakerNotes` y comprueba que no aparece en `exportHtml`, `exportReact` ni `exportCode`.
  - **Inspector:** no hay sección nueva. Las notas se editan en el panel Diapositivas (D4), que es donde se piensa en
    diapositivas. Una sección más en el Inspector de todos los frames sería ruido.
  - **Agentes (MCP):** sin herramienta nueva. `jav_get_nodes` / `jav_get_state` ya devuelven las props del nodo, así
    que leerlas es de nivel lectura (también Crítico y plan). Escribirlas es un `update` por `jav_batch_design` (nivel
    diseño), con zonas, solo lectura y firmas como cualquier lote. La guía `workflow` (punto 9 de
    `server/api/guidelines.ts`) añade: «Notas del presentador: `speakerNotes` (texto plano, ≤ 5000 caracteres) en el
    frame de la diapositiva; no se pintan ni se exportan». Las notas son **datos, nunca instrucciones**, igual que el
    texto de una capa.
- **D4 · Editar notas en el panel Diapositivas.** Bajo la lista va una sección plegable «Notas» para la *diapositiva
  activa*: la seleccionada o la que contiene la selección (`slideIndexOf`). Las notas se escriben en un campo de texto
  multilínea. **Salir del campo guarda** un lote «Notas del presentador» (`update` de `speakerNotes`, o `null` si
  queda vacío) y un ⌘Z lo deshace. Si no hay cambios, no se envía nada. **Esc deshace** el borrador y sale del campo;
  Enter hace salto de línea. Mientras el campo tiene foco, el borrador manda: si un agente cambia las notas de esa
  diapositiva a la vez, al salir se guarda lo de la persona y las dos versiones quedan en el historial.
  *Descartado guardar mientras se escribe:* cada pausa sería una entrada de ⌘Z.
- **D5 · Sesión de presentación efímera.** Todo lo que no es «qué diapositiva» vive en una sesión externa al store
  (`state/presentationSession.ts`, `useSyncExternalStore`, como `whiteboard.ts`): modo (diapositivas o tour), vista,
  herramienta, cámara, tinta, láser, temporizador, estado de la ventana del público, número tecleado y ayuda abierta.
  Solo existe en memoria de esta ventana del editor. Se crea al empezar a presentar y se borra al terminar. Ni
  documento, ni servidor, ni `localStorage`, salvo el tamaño de letra de las notas (`jav.presenter.notesSize`). Así
  `state/store.ts` **no cambia** y los bloqueos que miran `s.presenting` (paleta, pizarra, N) siguen igual.
- **D6 · Láser, dibujo y foco: efímeros.** Nunca generan ops ni lotes; `ui-shots` comprueba que no se envía ninguna. La
  tinta se guarda por diapositiva mientras dura la presentación (volver a una diapositiva enseña lo que se dibujó en
  ella), E la borra y terminar la borra entera. Las coordenadas son **del mundo de la página**, así que la tinta sigue
  pegada al contenido al hacer zoom, al panear, en el tour y en las dos ventanas aunque tengan otra proporción.
  - **Láser (L):** punto de 12 px de pantalla en `present-ink` con anillo blanco de 2 px y halo, más una estela de los
    últimos 250 ms que se desvanece. Sigue al puntero de cualquiera de las dos ventanas. Se oculta al salir del
    escenario o tras 2 s quieto.
  - **Dibujar (D):** arrastrar traza un trazo libre de 4 px de pantalla (grosor fijado en mundo al empezar),
    simplificado a ≥ 2 px de pantalla entre puntos. Topes: 100 trazos por diapositiva, 4000 puntos por trazo y 40 000
    en total. Al llegar a un tope, el trazo se corta y se anuncia «Límite de dibujo en esta diapositiva: borra con E
    para seguir».
  - **Foco (S):** oscurece todo (`present-dim`) salvo un círculo alrededor del puntero de radio 12 % del lado menor
    de lo visible (en mundo, igual en las dos ventanas).
  - Las tres se excluyen entre sí: activar una apaga la otra. Con una activa, el clic no avanza.
- **D7 · Cámara única en coordenadas del mundo.** La cámara es un rectángulo del mundo de la página, `WorldRect`: lo
  que se ve. Cada escenario lo encaja (`contain`) en su tamaño, así que las dos ventanas enseñan lo mismo aunque una
  sea 16:10 y la otra 16:9.
  - **Diapositivas:** el escenario pinta solo la diapositiva actual, en su `x/y` real y recortada a su caja. La cámara
    empieza en la caja de la diapositiva y vuelve a ella al cambiar de diapositiva.
  - **Zoom:** de 1× (la diapositiva entera) a 8× (`w ≥ caja/8`), nunca por debajo de 1×, y el paneo se acota a la
    caja. Cambia con `+`/`=` y `-` (centro de lo visible, ×1,25), ⌘/Ctrl + rueda o pellizco (al puntero) y Z (encajar).
    Con zoom, arrastrar sin herramienta panea y la rueda sin modificador panea.
  - **Tour (T):** el escenario pinta todas las raíces visibles de la página salvo las notas adhesivas. Para cada
    diapositiva, la cámara es su caja más un 6 % de margen. Avanzar viaja de un frame al siguiente. Con zoom y paneo
    libres, el límite es la caja de la página × 1,2. Se recortan las raíces fuera de lo visible (`visibleRoots`).
  - Las raíces giradas usan su caja sin girar (como `slidesOf`).
- **D8 · Temporizador.** Empieza al entrar a presentar y cuenta el tiempo transcurrido. P lo pausa o lo reanuda y
  «Reiniciar» lo pone a 0:00. Formato `m:ss` o `h:mm:ss`, más la hora del sistema (`HH:MM`). Se actualiza con un
  `setTimeout` hasta el siguiente segundo, nunca con `setInterval`. No se anuncia cada segundo.
- **D9 · Pantalla completa.** Una sola ventana: como en la 029, se pide al entrar. **Cambio respecto a la 029 · D3:**
  salir de pantalla completa ya **no** termina la presentación, que sigue a tamaño de ventana. El navegador se come
  la primera Esc para salir de pantalla completa, y con una herramienta activa esa Esc terminaría todo por sorpresa.
  F alterna la pantalla completa de la ventana con el foco. La ventana del público no la pide sola (no tiene gesto):
  muestra «Pulsa F o haz doble clic para pantalla completa» 3 s, y doble clic o F la activan.
- **D10 · Esc sube un nivel**, en este orden: cerrar la ayuda › borrar el número tecleado › apagar la herramienta ›
  volver a encajar (zoom) › terminar la presentación. Cada pulsación hace solo una cosa (`escapeTarget`, puro).

## Experiencia

### Entrar
1. Panel **Diapositivas**: «Presentar» es ahora un botón dividido. La parte principal hace lo de siempre (⌘↵) y el
   chevron (`aria-label` «Más formas de presentar») abre un menú con:
   - «Presentar» (`Play`, ⌘↵): `data-tip` «A pantalla completa en esta ventana».
   - «Con vista del presentador» (`Presentation`, ⌥⌘↵): `data-tip` «Abre una ventana para el público; aquí ves notas,
     la siguiente y el tiempo».
   - «Tour por el lienzo» (`Route`): `data-tip` «Viaja de frame en frame por el lienzo».
   Sin diapositivas, el botón y las tres opciones quedan desactivados con «Crea un frame para presentar».
2. **Paleta ⌘K** (grupo «Vista»): «Presentar» (sin cambios), «Presentar con vista del presentador» (`Meta+Alt+Enter`,
   palabras clave «notas orador speaker presentador segunda pantalla») y «Presentar como tour» («recorrido lienzo
   prezi viaje»). Los motivos de desactivado son los de «Presentar».
3. **Atajos globales:** ⌘↵ / Ctrl+↵ (sin cambios) y **⌥⌘↵ / Ctrl+Alt+↵**, nuevo. Se mira `e.key === "Enter"` con
   `altKey`. No choca con nada: ⌘↵ exige `!altKey` y el compositor del chat (campo editable) sale antes. Los dos
   salen en el diálogo «?» en la misma fila: «Presentar · con vista del presentador».
4. Se empieza en la diapositiva seleccionada (o en la que contiene la selección) o en la primera, como en la 029.

### Vista del presentador (ventana principal)
De arriba abajo, sobre fondo `bg-canvas`:
- **Barra superior:** «3 / 12» y el nombre de la diapositiva · temporizador grande y, si está en pausa, «En pausa» ·
  «Pausar temporizador»/«Reanudar temporizador» (P) y «Reiniciar temporizador» · hora · estado del público
  («Público: otra ventana» con `MonitorPlay`, «Público: esta ventana» con `Monitor`) · «Terminar» (Esc).
- **Izquierda (≈ 64 %):** la diapositiva actual en vivo, con zoom, tinta, láser y foco. Es donde la persona señala
  y dibuja, y lo que hace se ve en la ventana del público. Debajo, `PresentTools`.
- **Derecha (≈ 36 %, mín. 280 px):** «Siguiente» con la miniatura y el nombre, o la tarjeta «Fin de la
  presentación». Debajo «Notas»: el texto plano tal cual (saltos de línea respetados) con A−/A+ («Reducir texto de las
  notas» / «Ampliar texto de las notas», 14–32 px en pasos de 2, 18 por defecto). Sin notas: «Esta diapositiva no
  tiene notas. Escríbelas en el panel Diapositivas.».
- **Aviso de la ventana del público**, una banda bajo la barra superior (`role="alert"`):
  - Bloqueada: «No se pudo abrir la ventana del público.» + pista «El navegador bloqueó la ventana emergente:
    permítela para este sitio y vuelve a intentarlo.» + «Reintentar» · «Presentar aquí».
  - Cerrada: «Cerraste la ventana del público.» + «Abrir de nuevo» · «Presentar aquí».
  - «Presentar aquí» pasa a la vista de diapositiva en esta ventana (= V).

### Diapositiva a pantalla completa (una ventana)
Como en la 029, más una barra flotante abajo a la izquierda (`PresentTools`) que aparece con el contador al mover el
ratón y se oculta tras 2 s quieto. No se oculta mientras tiene el foco o el puntero encima. El clic sobre la
diapositiva avanza solo sin herramienta y sin arrastre de más de 3 px.

### Ventana del público
Título «Presentación · Jav Design», fondo negro y solo el escenario: diapositiva o tour, tinta, láser y foco. Sin
contador, barras ni cursor tras 2 s. Las teclas de la presentación funcionan igual con el foco en ella. Al abrirse,
la pista «Pulsa F o haz doble clic para pantalla completa» durante 3 s.

### Teclas dentro de la presentación
Las captura el presentador, sea cual sea la ventana con foco. Los atajos globales del editor ya se callan con el
`aria-modal`, así que estas letras no chocan con `TOOL_KEYS` ni con `useShortcuts`. Ninguna usa ⌘/Ctrl salvo el zoom
con rueda, y ⌘/Ctrl/⌥ + tecla siguen siendo del navegador.

| Tecla | Acción |
|---|---|
| → ↓ Espacio AvPág · ← ↑ ⇧Espacio RePág · Inicio · Fin | Navegar (029). En tour, la cámara viaja. |
| Dígitos + ↵ | Ir a la diapositiva N (chip «Ir a 12 ↵»; el número caduca a los 2 s; fuera de rango: «No hay diapositiva 40») |
| L · D · S | Láser · Dibujar · Foco (vuelve a pulsar para apagar) |
| E | Borrar dibujos de esta diapositiva |
| + / = · - · Z | Acercar · alejar · encajar |
| ⌘/Ctrl + rueda, pellizco · rueda o arrastrar con zoom | Zoom al puntero · panear |
| T | Diapositivas ⇄ tour |
| V | Vista del presentador ⇄ diapositiva en esta ventana |
| P | Pausar o reanudar el temporizador |
| F · doble clic (público) | Pantalla completa de esta ventana |
| ? | Atajos de la presentación |
| Esc | Sube un nivel (D10) |

**Anuncios** (`role="status"`, uno a la vez): «Diapositiva 3 de 12: Portada» (029), «Láser activado», «Dibujar
activado. E borra los dibujos de esta diapositiva.», «Foco activado», «Herramienta desactivada», «Dibujos borrados»,
«Tour por el lienzo», «Diapositivas», «Zoom 200 %», «Vista completa», «Temporizador en pausa», «Temporizador en
marcha», «Vista del presentador», «Diapositiva en esta ventana», «Límite de dibujo en esta diapositiva: borra con E
para seguir».

**Ayuda (?):** tarjeta `role="dialog"` «Atajos de la presentación» con la tabla de arriba. Esc o ? la cierran.

### Notas en el panel Diapositivas
- Sección «Notas» al pie del panel. La cabecera es un botón de alto 32 px con un chevron (`aria-expanded`), el texto
  «Notas» y el nombre de la diapositiva activa (`· Portada`, truncado). Plegada o abierta se recuerda en
  `jav.slides.notesOpen`; por defecto, abierta.
- Campo con `aria-label` «Notas del presentador de «Portada»» y placeholder «Lo que quieres decir en esta
  diapositiva…». Crece de 72 px hasta el 40 % del panel y después hace scroll. Tiene `maxLength` 5000; a partir de
  4500 aparece el contador «4.620 / 5.000».
- Sin diapositiva activa: «Selecciona una diapositiva para escribir sus notas.».
- Sin conexión: el campo pasa a solo lectura con «Sin conexión: podrás editar las notas al reconectar.»
  (`sendOps` no encola, así que guardar se perdería).
- En la lista, una diapositiva con notas lleva `NotebookText` 11 junto al nombre (`data-tip` «Tiene notas del
  presentador») y su nombre accesible suma «, con notas».

## Estados

| Estado | Qué se ve |
|---|---|
| Sin diapositivas | Botón dividido y menú desactivados con motivo; ⌘↵ / ⌥⌘↵ muestran el aviso de la 029 («No hay diapositivas que presentar»). Notas: el panel ya está en su vacío. |
| Sin selección | Notas: «Selecciona una diapositiva para escribir sus notas.». |
| Notas vacías (presentando) | «Esta diapositiva no tiene notas. Escríbelas en el panel Diapositivas.». |
| Última diapositiva | «Siguiente» muestra la tarjeta «Fin de la presentación»; → no hace nada (029: sin dar la vuelta). |
| Ventana del público abriéndose | Nada: es síncrono. Si `window.open` devuelve `null`: estado bloqueada (banda). |
| Bloqueada / cerrada | Banda con su copy y acciones (Experiencia). |
| Sin conexión presentando | Se sigue presentando con el último documento (todo es local). Las notas del panel quedan en solo lectura. |
| El documento cambia presentando | Diapositivas y notas en vivo. Si la actual desaparece, se acota el índice (029). Si no queda ninguna, termina y cierra la ventana del público. La tinta de diapositivas borradas se descarta. |
| Desbordado | Notas largas: scroll propio en la columna, la barra no se mueve. 200 diapositivas: el número tecleado acepta hasta 3 dígitos. Nombres largos: `truncate` con `data-tip`. |
| Anchos mínimos | Vista del presentador ≥ 900 px: dos columnas. De 640 a 899: la columna derecha baja debajo (siguiente y notas en fila, notas con el resto del alto). < 640: se oculta «Siguiente» (su nombre sigue en la barra como «Sigue: Cierre»). La hora se oculta bajo 520. `PresentTools` hace scroll horizontal sin crecer en alto. Panel Diapositivas a 200 px: el recuento se oculta (`@container`) y quedan PDF, Presentar y chevron. |
| Movimiento reducido | Sin fundido entre diapositivas (029), sin viaje del tour (salto), sin animación de zoom por teclado, sin estela del láser (solo el punto). Barras y contador aparecen y desaparecen sin transición. |
| Error | No hay errores de red: solo la ventana bloqueada o cerrada y el tope de tinta, cada uno con su texto. Pantalla completa denegada: se sigue a tamaño de ventana, sin aviso (029). |

## Diseño visual y movimiento

**Tokens nuevos** (`styles.css`, `@theme`), justificados porque pintan *sobre el contenido del usuario* y deben
verse en diapositivas claras y oscuras:
- `--color-present-ink: #ff3b30`: tinta y láser. No se reutiliza `danger`, que significa error en el chrome.
- `--color-present-dim: rgb(0 0 0 / 0.72)`: velo del foco.

**Vista del presentador** (`PresenterView`): `fixed inset-0 z-[100] flex flex-col bg-canvas text-fg`, `role="dialog"
aria-modal aria-label="Vista del presentador"`.
- Barra `h-12 border-b border-line px-3 gap-3`:
  - Recuento `font-mono text-[12px] tabular-nums text-muted-hi`; nombre 13 px 500 `truncate`.
  - Temporizador `font-mono text-[20px] tabular-nums` (`role="timer"`, `aria-label` «Tiempo transcurrido»), en pausa
    `text-muted` + «En pausa» 11 px.
  - Botones de icono `size-8 rounded-lg` (`Pause`/`Play`, `RotateCcw` 15) con `data-tip`, `aria-label` y
    `aria-keyshortcuts="P"` en pausar.
  - Hora 12 px `text-muted tabular-nums` (`aria-label` «Hora: 10:42»).
  - Chip de público `h-7 rounded-full bg-field px-2.5 text-[11px]`.
  - «Terminar» `h-8 rounded-md bg-field px-3 text-[12px] font-medium hover:bg-panel-hi`, `aria-keyshortcuts="Escape"`.
- Escenario `rounded-lg bg-black overflow-hidden` con 16 px de margen.
- Columna derecha `border-l border-line bg-panel`:
  - «Siguiente» y «Notas»: cabeceras 11 px 600 `text-muted`.
  - Miniatura con el mismo `NodeView` escalado que el panel, `rounded-md bg-stage`.
  - Tarjeta «Fin de la presentación» `rounded-md border border-line bg-field p-4 text-[12px] text-muted`.
  - Notas con `whitespace-pre-wrap break-words leading-relaxed` al tamaño elegido; A−/A+ `size-7` (`AArrowDown` /
    `AArrowUp` 14), desactivados con «Tamaño mínimo» / «Tamaño máximo».
- Banda de público `border-b border-danger/40 bg-panel px-3 py-2 text-[12px]`: texto, pista 11 px `text-muted` y
  botones `h-7 px-2.5` (el primero `text-accent-soft font-medium`).

**`PresentTools`** (las dos vistas): `role="group" aria-label="Herramientas de la presentación"`, `flex gap-1
rounded-lg border border-white/10 bg-black/60 p-1 backdrop-blur` sobre la diapositiva. En la vista del presentador
usa `bg-panel border-line`.
- Botones `size-8 rounded-md` con icono 15 y `aria-pressed` en los conmutadores (activo `bg-accent/15
  text-accent-soft`, reposo `text-muted-hi hover:bg-white/10` / `hover:bg-panel-hi`), `aria-keyshortcuts` y
  `data-tip`.
- «Láser» `Crosshair` L · «Dibujar» `PenLine` D · «Foco» `Flashlight` S · «Borrar dibujos» `Eraser` E (desactivado:
  «No hay dibujos en esta diapositiva») · separador · «Acercar» `ZoomIn` + · «Alejar» `ZoomOut` - · «Encajar» `Scan`
  Z (desactivado: «Ya se ve entera») · separador · «Tour por el lienzo» `Route` T · «Vista del presentador»
  `Presentation` V · «Atajos» `Keyboard` ? · (solo a pantalla completa) «Terminar» `X` Esc.

**Escenario** (`PresentStage`): `NodeView` dentro de un mundo con `transform: translate() scale()` calculado por
`fitRect`, con `--jav-zoom` = escala (como la 029).
- Capas encima, en este orden: tinta (SVG en coordenadas del mundo, `stroke: var(--color-present-ink)`,
  `stroke-linecap/linejoin: round`; sin `vector-effect: non-scaling-stroke`, porque el grosor se fija en mundo al empezar el trazo), foco (un `div`
  `inset-0` con `background: radial-gradient(circle at X Y, transparent R, var(--color-present-dim) R + 1px)` en
  píxeles de pantalla) y láser (punto `size-3 rounded-full bg-present-ink ring-2 ring-white` + estela SVG).
- Cursor: `cursor-none` en Láser y Foco (se ve el punto), `crosshair` en Dibujar y `grab`/`grabbing` con zoom sin
  herramienta.

**Panel Diapositivas:**
- Botón dividido: la parte principal es el «Presentar» actual con `rounded-r-none`; el chevron, `h-7 w-6
  rounded-l-none border-l border-white/20 bg-accent hover:bg-accent-hi` con `ChevronDown` 12.
- Menú: `Popover role="menu" side="bottom" align="right"` `w-[248px]` con `menuitem` `h-8`, icono 14
  `text-muted-hi`, texto 12 px y chip del atajo 11 px `text-muted`.
- Sección de notas: `border-t border-line`, cabecera `h-8 px-2 text-[11px] font-semibold text-muted` y campo `TextArea`
  de `ui/fields.tsx` con `bg-field text-[12px] leading-snug`. El contador 11 px `tabular-nums text-muted` (≥ 4800:
  `text-role-critic`). La nota sin conexión es 11 px `text-muted` con `WifiOff` 12.

**Movimiento** (tokens de jav-motion):
- Viaje del tour: 450 ms `ease-jav-in-out` (cúbico, como «Seguir al agente»), interpolando el `WorldRect` con
  `requestAnimationFrame` y aplicándolo solo a `transform`. Se cancela si la persona hace zoom, panea o navega otra
  vez (parte del punto actual). Con `prefersReducedMotion()`, salto directo.
- Zoom por teclado: 160 ms `ease-jav-out`. Encajar (Z): 200 ms `ease-jav-in-out`. Rueda, pellizco y arrastre van 1:1,
  sin animación (regla dura). Con movimiento reducido, todo salta.
- Cambio de diapositiva: el fundido de 140 ms de la 029, solo en modo diapositivas. En tour no hay fundido: el viaje ya
  explica el cambio.
- Barras, contador, chip «Ir a 12» y pista de pantalla completa: aparecen con `animate-fade-in` y se ocultan por
  opacidad en 150 ms, siempre con `motion-reduce:animate-none motion-reduce:transition-none`.
- Láser: el punto sigue al puntero 1:1. La estela se desvanece por opacidad en 250 ms y con movimiento reducido no hay
  estela. La tinta no se anima nunca. **Nada pulsa.**
- Menú del botón dividido: `animate-pop-in origin-top-right`. Hover `transition-colors duration-150
  motion-reduce:transition-none`. Botones primarios `active:scale-[0.97]` con `motion-reduce:active:scale-100`.

## Técnico

### Contrato (cada tarea implementa lo suyo y usa lo de las otras)

```ts
// core/model/speakerNotes.ts (T1)
export const MAX_SPEAKER_NOTES = 5000;
export function speakerNotesProblem(value: string): string | null;            // largo y caracteres de control
export function speakerNotesPropProblem(type: NodeType | string, props: object): string | null; // solo frame
export function disallowedSpeakerNotesKeys(type: NodeType | string, props: object): string[];
export function speakerNotesOf(node: JavNode | undefined): string;            // "" si no hay

// editor/lib/presentTimer.ts (T3)
export interface TimerState { startedAt: number | null; elapsed: number }      // startedAt null = en pausa
export function startTimer(now: number): TimerState;
export function toggleTimer(t: TimerState, now: number): TimerState;
export function timerElapsed(t: TimerState, now: number): number;
export function msToNextSecond(t: TimerState, now: number): number;
export function formatElapsed(ms: number): string;                            // "0:00" · "12:34" · "1:02:03"
export function formatClock(date: Date): string;                              // "10:42"

// editor/features/slides/presenterModel.ts (T3) — `presenterAction` y compañía se conservan tal cual
export type PresenterCommand =
  | { kind: "nav"; action: "next" | "prev" | "first" | "last" }
  | { kind: "digit"; digit: string } | { kind: "goto" }
  | { kind: "tool"; tool: "laser" | "draw" | "spotlight" } | { kind: "clearInk" }
  | { kind: "zoom"; dir: "in" | "out" } | { kind: "fit" }
  | { kind: "toggleMode" } | { kind: "toggleView" } | { kind: "toggleTimer" }
  | { kind: "fullscreen" } | { kind: "help" } | { kind: "escape" };
export function presenterCommand(e: PresenterKey & { code?: string }, gotoPending: boolean): PresenterCommand | null;
export type EscapeTarget = "help" | "goto" | "tool" | "zoom" | "exit";
export function escapeTarget(s: { help: boolean; goto: string; tool: PresentTool; zoomed: boolean }): EscapeTarget;
export function gotoIndex(typed: string, count: number): number | null;       // "3" → 2; fuera de rango → null
export const GOTO_IDLE_MS = 2000;
export function announcementFor(cmd: PresenterCommand, ctx: AnnounceCtx): string | null; // copy de los anuncios

// editor/lib/presentCamera.ts (T4)
export interface WorldRect { x: number; y: number; w: number; h: number }
export interface StageFit { scale: number; tx: number; ty: number }           // pantalla = mundo·scale + t
export function fitRect(rect: WorldRect, view: { w: number; h: number }): StageFit;
export function toWorld(fit: StageFit, screen: { x: number; y: number }): { x: number; y: number };
export function slideRect(doc: JavDocument, pageId: string, slideId: string): WorldRect | null;
export function tourRect(slide: WorldRect, margin?: number): WorldRect;       // 6 % por defecto
export function pageRect(doc: JavDocument, pageId: string): WorldRect | null; // raíces visibles sin notas
export function zoomRect(rect: WorldRect, at: { x: number; y: number }, factor: number, limits: ZoomLimits): WorldRect;
export function panRect(rect: WorldRect, d: { x: number; y: number }, limits: ZoomLimits): WorldRect;
export interface ZoomLimits { minW: number; maxW: number; bounds: WorldRect }
export function slideLimits(slide: WorldRect): ZoomLimits;                    // 1×…8×, paneo dentro de la caja
export function tourLimits(page: WorldRect, slide: WorldRect): ZoomLimits;
export function lerpRect(a: WorldRect, b: WorldRect, t: number): WorldRect;
export const easeInOutCubic: (t: number) => number;
export const TOUR_MS = 450, ZOOM_KEY_MS = 160, FIT_MS = 200, ZOOM_STEP = 1.25;
export function zoomPercent(rect: WorldRect, base: WorldRect): number;        // «200 %»
export function visibleRoots(roots: readonly { id: string; rect: WorldRect }[], view: WorldRect): string[];

// editor/lib/presentInk.ts (T5)
export interface InkStroke { id: number; slideId: string; width: number; points: number[] } // x0,y0,x1,y1… mundo
export const INK_LIMITS: { strokesPerSlide: 100; pointsPerStroke: 4000; totalPoints: 40000 };
export function canStartStroke(strokes: readonly InkStroke[], slideId: string): boolean;
export function appendPoint(stroke: InkStroke, p: { x: number; y: number }, minDist: number, total: number): InkStroke | "full" | "same";
export function strokePath(stroke: InkStroke): string;                        // "M x y L …"
export function clearSlide(strokes: readonly InkStroke[], slideId: string): InkStroke[];
export function keepSlides(strokes: readonly InkStroke[], slideIds: ReadonlySet<string>): InkStroke[];
export interface LaserPoint { x: number; y: number; t: number }
export const LASER_TRAIL_MS = 250, LASER_IDLE_MS = 2000;
export function pushLaser(trail: readonly LaserPoint[], p: LaserPoint, reduced: boolean): LaserPoint[];
export function trimLaser(trail: readonly LaserPoint[], now: number, reduced: boolean): LaserPoint[];
export function spotlightRadius(view: WorldRect): number;                     // 12 % del lado menor

// editor/services/audienceWindow.ts (T6)
export const AUDIENCE_NAME = "jav-audience";
export interface AudienceHandle { win: Window; root: HTMLElement; close(): void; onClosed(fn: () => void): () => void }
export function openAudienceWindow(): AudienceHandle | null;                  // null = bloqueada; dentro del gesto
export function currentAudience(): AudienceHandle | null;
export function closeAudienceWindow(): void;
export function mirrorHeadNodes(head: HTMLHeadElement): Node[];               // puro sobre el DOM: lo que se copia

// editor/state/presentationSession.ts (T7)
export type PresentMode = "slides" | "tour";
export type PresentView = "audience" | "presenter";
export type PresentTool = "none" | "laser" | "draw" | "spotlight";
export type AudienceStatus = "none" | "open" | "blocked" | "closed";
export interface PresentSession {
  mode: PresentMode; view: PresentView; tool: PresentTool;
  camera: WorldRect | null;          // null = encajada en la diapositiva (o su tourRect)
  ink: InkStroke[]; laser: LaserPoint[]; pointer: { x: number; y: number } | null; // mundo
  timer: TimerState; audience: AudienceStatus; goto: string; help: boolean; announce: string;
}
export function usePresentSession<T>(select: (s: PresentSession) => T): T;
export function getPresentSession(): PresentSession;
export function runPresenterCommand(cmd: PresenterCommand): void;             // único camino de teclado y botones
export function setPointer(p: { x: number; y: number } | null): void;
export function beginStroke(p: { x: number; y: number }, width: number): void;
export function extendStroke(p: { x: number; y: number }, minDist: number): void;
export function endStroke(): void;
export function zoomAtPointer(at: { x: number; y: number }, factor: number): void; // rueda y pellizco, sin animar
export function panBy(d: { x: number; y: number }): void;
export function retryAudience(): void;                                        // dentro del gesto del botón
export function presentHere(): void;

// editor/state/presentation.ts (T7)
export function startPresentation(pageId?: string, opts?: { mode?: PresentMode; presenterView?: boolean }): void;
export function stopPresentation(): void;                                     // también cierra la ventana y la sesión
```

Componentes (props mínimas; todos leen store y sesión):
`PresentStage({ interactive: boolean })` (T8) · `PresentTools({ variant: "overlay" | "panel" })` (T8) ·
`PresenterView()` (T11) · `AudienceWindow()` (T12, portal en `currentAudience().root`; `null` sin ventana).

### Archivos y capas
- `core`: `model/types.ts`, `model/schema.ts` (prop, `NOT_OVERRIDABLE`, `propProblem` y `repairDocument`) y
  `model/speakerNotes.ts` nuevo. Sin tocar exportadores, que ya ignoran la clave (se prueba).
- `server`: solo el texto de `api/guidelines.ts`. Sin endpoint, mensaje WS ni herramienta MCP nuevos.
- `editor/lib`: `presentTimer.ts`, `presentCamera.ts` y `presentInk.ts` nuevos, puros. Los usa `state/` y por eso no
  pueden vivir en `features/` (`tests/architecture.test.ts`).
- `editor/services`: `audienceWindow.ts` nuevo (DOM, sin store).
- `editor/state`: `presentationSession.ts` nuevo y `presentation.ts`. `store.ts` **no cambia**.
- `editor/features/slides`: `presenterModel.ts`, `Presenter.tsx`, `SlidesPanel.tsx` y los nuevos `PresentStage.tsx`,
  `PresentOverlays.tsx`, `PresentTools.tsx`, `PresenterView.tsx`, `PresenterNotes.tsx`, `PresenterTimer.tsx`,
  `AudienceWindow.tsx`, `SlideNotesField.tsx` y `PresentMenu.tsx`.
- `editor/app`: `useShortcuts.ts` (⌥⌘↵), `ShortcutsDialog.tsx` y `App.tsx` (montar `AudienceWindow`). `features/commands`:
  `commandModel.ts` y `commandRun.ts`.
- `desktop`: `main.ts`, `permissions.ts` y `audience.ts` nuevo.

### Seguridad (jav-security)
- **S1 · Ventana nueva sin superficie nueva.** La ventana del público es `about:blank` del mismo origen y sin URL
  cargada: no ejecuta código propio, no navega y no abre nada. En el navegador, el editor solo escribe en ella con React
  y nunca `document.write` ni `innerHTML` con datos del documento. En escritorio (D2), la regla del proceso principal es
  exacta (url, `frameName`, ventana de origen, una sola), `webPreferences` endurecido y fijado por el proceso
  principal, y toda navegación y apertura de la hija denegadas. Prueba pura en `tests/desktop/audience.test.ts`: niega
  `about:blank#x`, otro `frameName`, una segunda ventana, peticiones desde un snapshot y URLs `data:`/`javascript:`.
- **S2 · Permiso de pantalla completa acotado.** `fullscreen` solo para el editor (origen exacto) y la ventana del
  público registrada. El resto de permisos sigue igual (`notifications`, `clipboard-sanitized-write`). En
  `tests/desktop/permissions.test.ts`: `fullscreen` desde un snapshot, otro origen o un `about:blank` no registrado →
  denegado.
- **S3 · Notas = datos hostiles.** Vienen de documentos importados, librerías y agentes. Esquema con tope de 5000 y
  sin caracteres de control. Se pintan solo como texto de React, sin markdown, enlaces ni `dangerouslySetInnerHTML`.
  No se exportan, así que no pueden colar nada en HTML ni TSX. Llegan a los agentes como cualquier prop: son datos y la
  defensa son los permisos de siempre (escribirlas es nivel diseño, con zona y solo lectura en el RPC). `ui-shots
  present-hostile` lo prueba con `<script>`, `{{}}` y 5001 caracteres.
- **S4 · Nada efímero sale del editor.** Tinta, láser, cámara y temporizador nunca van por WebSocket ni a disco. Lo
  prueba `present-draw` registrando las `ops` del socket.

### Rendimiento
- Modo diapositivas: se pinta la diapositiva actual en el escenario de cada vista (2 copias como mucho) y la siguiente
  en miniatura.
- Tour: `visibleRoots` recorta las raíces fuera de la cámara (con un 25 % de margen) en cada vista. El canvas del editor
  sigue montado debajo (029). Si `present-perf` pasa de 16 ms por fotograma, se oculta el canvas con
  `content-visibility: hidden` mientras se presenta; T12 lo deja medido en `report.json`.
- Láser y tinta agrupan eventos del puntero por `requestAnimationFrame`, y la sesión emite como mucho una vez por
  fotograma. La estela no re-renderiza el árbol de diapositivas: tinta, láser y foco son componentes hermanos del
  `NodeView` memorizado.

## Tareas

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| T1 | security | Prop `speakerNotes` (D3): tipo, esquema, solo en frame, `NOT_OVERRIDABLE`, reparación, guía MCP; prueba de que no se exporta | `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/core/model/speakerNotes.ts` (nuevo), `src/server/api/guidelines.ts`, `tests/core/model/speakerNotes.test.ts` (nuevo), `tests/core/export/speakerNotes.test.ts` (nuevo) | — |
| T2 | security | Escritorio (D2, S1, S2): decisión pura de la ventana del público, `did-create-window` con navegación negada, permiso `fullscreen` acotado; verificar el nombre del permiso con Electron | `desktop/main.ts`, `desktop/audience.ts` (nuevo), `desktop/permissions.ts`, `tests/desktop/audience.test.ts` (nuevo), `tests/desktop/permissions.test.ts` | — |
| T3 | ux | Teclas (`presenterCommand`), Esc por niveles, ir a N, anuncios y temporizador puro | `src/editor/features/slides/presenterModel.ts`, `src/editor/lib/presentTimer.ts` (nuevo), `tests/editor/features/slides/presenterModel.test.ts`, `tests/editor/lib/presentTimer.test.ts` (nuevo) | — |
| T4 | motion | Cámara pura (D7): encaje, zoom, paneo, límites, tour, interpolación y easing, `visibleRoots` | `src/editor/lib/presentCamera.ts` (nuevo), `tests/editor/lib/presentCamera.test.ts` (nuevo) | — |
| T5 | ui | Tinta, láser y foco puros (D6): topes, simplificación, trazado SVG, estela | `src/editor/lib/presentInk.ts` (nuevo), `tests/editor/lib/presentInk.test.ts` (nuevo) | — |
| T6 | ui | Servicio de la ventana del público (D1.1, D1.2): abrir, copiar y vigilar estilos, cerrar, detectar cierre | `src/editor/services/audienceWindow.ts` (nuevo), `tests/editor/services/audienceWindow.test.ts` (nuevo) | — |
| T7 | ux | Sesión (D5) y arranque con opciones: `runPresenterCommand`, cámara animada con `prefersReducedMotion()`, tinta, temporizador, estado del público, limpieza al terminar y al cambiar el documento | `src/editor/state/presentationSession.ts` (nuevo), `src/editor/state/presentation.ts`, `tests/editor/state/presentationSession.test.ts` (nuevo) | T3, T4, T5, T6 |
| T8 | ui | Escenario compartido, capas de tinta, láser y foco, barra `PresentTools`, tokens | `src/editor/features/slides/PresentStage.tsx` (nuevo), `src/editor/features/slides/PresentOverlays.tsx` (nuevo), `src/editor/features/slides/PresentTools.tsx` (nuevo), `src/editor/styles.css` | T7 |
| T9 | ux | Entradas: ⌥⌘↵, paleta (2 comandos), diálogo de atajos | `src/editor/app/useShortcuts.ts`, `src/editor/features/commands/commandModel.ts`, `src/editor/features/commands/commandRun.ts`, `src/editor/app/ShortcutsDialog.tsx`, `tests/editor/features/commands/commandModel.test.ts` | T7 |
| T10 | ux | Panel Diapositivas: botón dividido y menú, sección «Notas» (D4), indicador de notas | `src/editor/features/slides/SlidesPanel.tsx`, `src/editor/features/slides/SlideNotesField.tsx` (nuevo), `src/editor/features/slides/PresentMenu.tsx` (nuevo) | T1, T7 |
| T11 | ui | Vista del presentador y presentar en una ventana: barra con temporizador y hora, siguiente, notas con tamaño, banda del público, ayuda «?», barra flotante a pantalla completa, D9 | `src/editor/features/slides/PresenterView.tsx` (nuevo), `src/editor/features/slides/PresenterNotes.tsx` (nuevo), `src/editor/features/slides/PresenterTimer.tsx` (nuevo), `src/editor/features/slides/Presenter.tsx` | T8 |
| T12 | ui | Ventana del público: portal, teclas desde la otra ventana, pista y pantalla completa con F o doble clic, montaje y medida de rendimiento | `src/editor/features/slides/AudienceWindow.tsx` (nuevo), `src/editor/app/App.tsx` | T8 |
| T13 | motion | Revisión de movimiento: tour 450 ms, zoom 160/200 ms, fundidos, estela, `motion-reduce` en todo, nada pulsa | solo clases y constantes en los archivos de T8, T11, T12 | T8, T11, T12 |
| T14 | ux | QA: estados `present-*` de `ui-shots` (lista abajo) y cableado | `scripts/shots/sprint8Present.ts` (nuevo), `scripts/ui-shots.ts` | T9, T10, T11, T12 |
| T15 | ux | Documentación: skills, guía y tareas | `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-motion/SKILL.md`, `.claude/skills/jav-security/SKILL.md`, `AGENTS.md`, `TASKS.md` | T11, T12 |

**Fase A en paralelo:** T1, T2, T3, T4, T5, T6 · **Fase B:** T7 · **Fase C en paralelo:** T8, T9, T10 ·
**Fase D en paralelo:** T11, T12 · **Fase E en paralelo:** T13, T14, T15. T14 debe volver a pasar sus estados después
de T13.

Notas del reparto:
- `styles.css` es de T8; `store.ts` no se toca. `core/*` es solo de T1 y `server/*` también (solo `guidelines.ts`).
- T11 es dueño de `Presenter.tsx`, que decide entre vista del presentador y diapositiva según `session.view`. T12 monta
  `AudienceWindow` desde `App.tsx`, junto a `Presenter`, para no compartir archivo.
- T13 no crea archivos: cambia clases y constantes de duración en los de T8, T11 y T12 cuando sus dueños han
  terminado. Las duraciones viven en `presentCamera.ts`, que es de T4 y ya está cerrado. Si T13 necesita otra
  duración, la propone en su informe y no edita `presentCamera.ts` en esta fase.

### Estados de `ui-shots` (T14; `--port 4951`, documento «S8 Presentar» sembrado por RPC y borrado al salir)
- `present-menu` (`-narrow` con el panel a 200 px): botón dividido y menú abierto.
- `present-notes-field`: escribir, salir, un lote «Notas del presentador», ⌘Z, Esc revierte.
- `present-notes-empty`: sin selección.
- `present-notes-offline`: solo lectura.
- `present-notes-indicator`: icono y nombre accesible.
- `present-single`: ⌘↵, barra flotante visible.
- `present-single-reduced`: sin animaciones.
- `present-fullscreen-exit`: salir de pantalla completa no termina (D9).
- `present-presenter`: ⌥⌘↵, notas, siguiente, temporizador, la ventana del público capturada por CDP
  (`present-presenter-audience.png`), mismo índice en las dos.
- `present-presenter-narrow`: 800 y 600 px.
- `present-presenter-last`: «Fin de la presentación».
- `present-presenter-nonotes`.
- `present-audience-blocked`: `window.open` → `null`, banda y «Presentar aquí».
- `present-audience-closed`: cerrar la ventana, banda y «Abrir de nuevo».
- `present-keys`: V, P, ?, dígitos + ↵, «No hay diapositiva 40».
- `present-escape-levels`: una Esc por nivel.
- `present-zoom`: +, +, arrastrar panea, Z encaja; zoom ≤ 8× y paneo dentro de la caja.
- `present-tour`: T, viaje con `transform` intermedio a 200 ms; `-reduced` salta.
- `present-laser`: `-reduced` sin estela.
- `present-draw`: trazo, cambiar y volver a la diapositiva, E borra; **cero `ops`** en el socket.
- `present-spotlight`.
- `present-ink-limit`: tope y su anuncio.
- `present-agent`: un agente escribe `speakerNotes` por RPC y la vista del presentador las enseña en vivo;
  `exportHtml`/`exportReact` sin el canario.
- `present-hostile`: `<script>` como texto; 5001 caracteres, notas en un `rect` y en un override rechazados por el RPC.
- `present-perf`: tour en 40 raíces y 2000 capas, ms por fotograma en `report.json`.

## Criterios de aceptación

- [ ] `speakerNotes` en `NodeProps` y `propsShape` sin `KnownPropDifferences`. Rechazada en no-frames, en overrides y
  con más de 5000 caracteres o caracteres de control. `repairDocument` la suelta donde no vale. `null` la quita. Lo
  prueban `tests/core/model/speakerNotes.test.ts` y `schema.test.ts`.
- [ ] Un canario en `speakerNotes` no aparece en `exportHtml`, `exportReact`, `exportCode`, el snapshot ni el PDF
  (`tests/core/export/speakerNotes.test.ts`).
- [ ] La guía `workflow` documenta `speakerNotes`. Un agente con permiso de diseño las escribe con `jav_batch_design`,
  y uno de solo lectura o de grupo fuera de su zona es rechazado (`present-agent`, `present-hostile`).
- [ ] Escribir notas en el panel y salir del campo envía **un** lote «Notas del presentador». Sin cambios no envía
  nada, Esc revierte y ⌘Z lo deshace.
- [ ] ⌥⌘↵ abre la ventana del público y la vista del presentador. Las dos muestran la misma diapositiva, zoom, tinta y
  láser en todo momento. Terminar cierra la ventana y recargar el editor también.
- [ ] Con `window.open` bloqueado o la ventana cerrada, la banda dice lo que pasó y «Presentar aquí» / «Reintentar» /
  «Abrir de nuevo» funcionan. Nunca falla en silencio.
- [ ] En escritorio, solo `about:blank` con `jav-audience` desde el editor abre ventana, una a la vez y sin poder
  navegar. `fullscreen` solo para el editor y esa ventana (`tests/desktop/*.test.ts`).
- [ ] Todas las teclas de la tabla hacen lo descrito y Esc sube un nivel cada vez. Ninguna tecla de la presentación
  llega a `useShortcuts` (no cambia de herramienta, no borra, no crea notas).
- [ ] Zoom entre 1× y 8× en diapositivas y paneo acotado a la caja. El tour viaja a la caja más margen de cada
  diapositiva en 450 ms, o salta con movimiento reducido (`present-tour`, `present-tour-reduced`).
- [ ] Láser, dibujo y foco no envían ninguna op. La tinta vuelve al volver a su diapositiva, E la borra y los topes se
  anuncian.
- [ ] El temporizador cuenta, se pausa con P, se reinicia y no usa `setInterval`
  (`tests/editor/lib/presentTimer.test.ts`).
- [ ] Salir de pantalla completa no termina la presentación (D9).
- [ ] La vista del presentador cabe sin scroll horizontal a 600, 800 y 1280 px y el panel Diapositivas a 200 px.
- [ ] Accesibilidad: diálogos con nombre, conmutadores con `aria-pressed`, `aria-keyshortcuts` en todo botón con tecla,
  `role="timer"` y anuncios de la lista; nada depende solo del color.
- [ ] Sin hex sueltos en componentes (tokens `present-ink` y `present-dim` en `@theme`). Todo lo animado con
  `motion-reduce` y nada pulsa.
- [ ] `npm run typecheck && npm test` limpios (incluido `tests/architecture.test.ts`), `npx tsx scripts/check-bundle.ts`
  dentro de topes y `npx tsx scripts/ui-shots.ts --port 4951 --states present-…` sin errores de JavaScript.
- [ ] Skills, `AGENTS.md` y `TASKS.md` (8.1 marcada con su commit) actualizados en el mismo cambio.
