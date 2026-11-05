# 034 · Generación de assets con IA

> TASKS.md · Sprint 5 · 5.5 · `server` `editor`. Modo de construcción **rápido** (typecheck + pruebas espejo, 1 ronda, ui-shots solo de los estados nuevos al final) con **revisión de seguridad obligatoria**. 6 tareas con archivos disjuntos en 3 fases.

## Objetivo

La persona y sus agentes pueden poner en el lienzo, sin salir de Jav: una **imagen generada** (por defecto con un servidor local de modelos abiertos en su Mac; OpenAI opcional), una **foto de stock** de Unsplash con su atribución, y un **icono SVG** que dibuja el propio agente del chat. Sobre una imagen ya puesta: **quitar el fondo** y **vectorizar**, ambas cosas en local. Mientras algo se genera, un **placeholder** en el canvas enseña dónde caerá, el progreso y un botón para cancelar; al terminar se sustituye por el resultado en **un solo lote** (un ⌘Z).

**Fuera de alcance:** ComfyUI (exige un workflow propio por modelo; queda como adaptador futuro, ver D3), Vercel AI Gateway (solo genera imágenes por Chat Completions multimodal; adaptador futuro), editar imágenes con IA (inpainting, img2img, variaciones), vídeo, historial de prompts, galería de generaciones, guardar claves desde la UI, iconos con un modelo de imagen, vectorizar o quitar fondo en el servidor, varias generaciones en cola.

## Decisiones

**D1 · Un solo módulo de assets en el servidor, con proveedores por adaptador.** `server/assets/` tiene tres piezas: `http.ts` (cliente de red propio, acotado, sin redirecciones), `providers.ts` (adaptadores: local, OpenAI, Unsplash; configuración leída una vez del entorno) y `jobs.ts` (trabajos en curso = placeholders). `api/assetsRpc.ts` es la única puerta: la usan el WS del editor (firmado «Tú», campo a campo) y `POST /api/rpc` (MCP). *Por qué:* la red saliente es SSRF por diseño (como la spec 025); un único sitio donde se decide quién, adónde y con qué topes es lo único revisable.

**D2 · Red con destinos fijos, no con URLs.** Ningún parámetro de cliente, agente o documento es una URL. Los destinos son: el origen local de `JAV_IMAGE_LOCAL_URL` (solo `http`, **solo loopback** —clase `loopback` de `core/web/urlPolicy.ts`, también las IPs propias—, sin credenciales, sin ruta, nunca un puerto de Jav), `https://api.openai.com`, `https://api.unsplash.com` y `https://images.unsplash.com`. DNS resuelto una vez y fijado con `pinnedLookup` de `server/web/fetcher.ts`; los hosts de la nube exigen IP pública (un DNS envenenado que dé 127.0.0.1 o 169.254.169.254 para `api.openai.com` se bloquea). **Ninguna redirección se sigue** (3xx = error `provider`). `accept-encoding: identity` y cualquier `content-encoding` distinto se rechaza (sin descompresión: sin bombas). *Por qué:* reutiliza la política de la 025 (`classifyIp`, `classAllowed`, `portProblem`, `pinnedLookup`) pero con un cliente nuevo, porque `fetcher.ts` es GET/HEAD para Chrome y aquí hace falta POST JSON con cabeceras de autorización. No se toca `fetcher.ts` ni `netPolicy.ts`.

**D3 · Proveedor local = API de WebUI (`/sdapi/v1/*`).** Adaptador `local` que habla `POST /sdapi/v1/txt2img` (`prompt`, `width`, `height`, `steps` si `JAV_IMAGE_LOCAL_STEPS`, `seed: -1`, `batch_size: 1`) → `images[0]` en base64 PNG; progreso con `GET /sdapi/v1/progress` cada 1 s (`progress` 0…1); cancelar = abortar la petición + `POST /sdapi/v1/interrupt` de cortesía (404 se ignora). Lo implementan `sd-server` de stable-diffusion.cpp (MIT; documentado en `examples/server/api.md`: `/sdapi/v1/txt2img` y `/sdapi/v1/progress`), AUTOMATIC1111 y Forge, con FLUX.1-schnell (Apache-2.0) o SDXL (OpenRAIL++-M). *Por qué no ComfyUI:* su `POST /prompt` exige un workflow en formato API distinto por modelo; meterlo pide un archivo de workflow de la persona y su validación (otro dato hostil). Queda fuera; el adaptador es una interfaz (`ImageProvider`), añadirlo después no cambia nada más.

**D4 · Nube opcional = solo OpenAI images.** `POST https://api.openai.com/v1/images/generations` con `model` (`JAV_OPENAI_IMAGE_MODEL`, por defecto `gpt-image-1`, validado `^[\w.-]{1,64}$`), `prompt`, `n: 1`, `size` (1024x1024, 1536x1024, 1024x1536), `output_format: "webp"`, `quality: "medium"` → `data[0].b64_json`. Clave en **`JAV_OPENAI_API_KEY`**, no en `OPENAI_API_KEY`: Codex puede autenticarse con `OPENAI_API_KEY` y D6 borra las claves del entorno; usar la misma variable rompería Codex y mezclaría dos permisos distintos. Vercel AI Gateway queda fuera (su generación de imágenes va por Chat Completions multimodal, otro contrato). Sin clave → opción desactivada con motivo.

**D5 · Unsplash: copia local como adjunto, cumpliendo lo que se puede de las guías.** Verificado en las guías de la API (help.unsplash.com, «Unsplash API Guidelines») y la documentación: (1) usar las URLs de `photo.urls` (hotlink) conservando `ixid`; (2) al «descargar» (insertar en un diseño) llamar a `photo.links.download_location`; (3) atribuir a Unsplash y al fotógrafo con enlace a su perfil y `?utm_source=<app>&utm_medium=referral`; (4) la clave no sale al cliente; (5) demo = 50 peticiones/h a `api.unsplash.com` (las de `images.unsplash.com` no cuentan). El sandbox de Jav no admite imágenes remotas, así que:
- Miniaturas y foto final las pide **el servidor** a la URL exacta que devolvió la API (`urls.small` para la rejilla con `&w=400`, `urls.regular` para insertar), con `ixid` intacto: cada vista es una petición a `images.unsplash.com` (es su forma de contar vistas). El editor recibe las miniaturas como `data:` en la respuesta del WS y la foto final como `attachment:`.
- Al insertar, el servidor hace `GET download_location` con `Authorization: Client-ID …` antes del lote (si falla, la inserción sigue y el fallo no se reintenta).
- Atribución: en la rejilla, el nombre del fotógrafo enlaza a su perfil y el pie dice «Fotos de Unsplash» con enlace; el nodo insertado se llama «Foto de {nombre} en Unsplash»; la respuesta a agentes trae `attribution {photographer, profileUrl, unsplashUrl}`. Los enlaces los construye Jav (D11).
- Riesgo asumido (Riesgos · R2): guardar una copia local se aparta de «use hotlinked URLs, not copies». Es una herramienta local de una persona con su propia clave (modo demo); lo dice la ayuda del diálogo.

**D6 · Claves: leídas una vez y fuera del entorno.** `main.ts` llama a `readAssetConfig(process.env, …)` **antes** de crear ningún servicio y después `delete process.env[k]` para cada `ASSET_SECRET_ENV` (`JAV_OPENAI_API_KEY`, `UNSPLASH_ACCESS_KEY`). El runner además quita esos nombres del `env` de `spawn` (defensa en profundidad: hoy pasa `process.env` entero a Claude/Codex, cuya shell puede leerlo). Las claves viven solo en el cierre de `providers.ts`; nunca en respuestas, errores, logs, documentos, `.agents.json`, el feed ni `assets:status` (que solo dice «configurada» o el motivo). Los errores de un proveedor se traducen a un catálogo fijo por código HTTP (`ASSET_MESSAGES`): **nunca** se copia el cuerpo de la respuesta (OpenAI devuelve parte de la clave en «Incorrect API key provided: sk-…»).

**D7 · Iconos: los dibuja el agente del chat y entran por el importador SVG de la 023.** «Generar icono…» crea un trabajo `icon` (placeholder de 24×24) y encarga al agente de la conversación abierta (o a una nueva con los ajustes por defecto si no hay ninguna que pueda editar) un mensaje construido por el servidor (`iconTaskMessage`) con la descripción en un bloque delimitado `<<<ICONO … ICONO>>>` (delimitadores falsos escapados, como `guardSkillBody`) y el `jobId`. El agente escribe el SVG y llama a `jav_import_svg({ svg, jobId })`: el servidor reclama el trabajo (solo la firma del hilo encargado, una vez, sin caducar ni cancelar), pone la posición del trabajo y lo inserta por `svgImportOp` + `batch` («Generar icono»). Nunca HTML ni `src`. Si el turno acaba sin entregarlo → «El agente terminó sin entregar el icono». Si el hilo está trabajando, el diálogo lo dice y no encola (evita que el fin de un turno anterior cierre el trabajo). Un agente externo no necesita nada nuevo: escribe el SVG y llama a `jav_import_svg` sin `jobId`.

**D8 · Placeholder = capa de la UI respaldada por un registro del servidor, no un nodo del documento.** `server/assets/jobs.ts` guarda en memoria los trabajos vivos (`AssetJobView`: tipo, documento, página, padre o destino, caja, progreso, firma) y los difunde a **todos** los editores (`assets:jobs`); `features/assets/AssetPlaceholders.tsx` los pinta encima del lienzo como el chrome de `AgentPresence`. *Por qué no un nodo:* un nodo «pendiente» entraría en el historial (⌘Z a media generación), en `.jav` (basura si se cae el servidor), en exportaciones, en zonas de agentes en paralelo y en `jav_get_nodes` (un agente podría editarlo o borrarlo), y sustituirlo exigiría dos commits. Con la capa: cancelar no deja rastro, el resultado es **un** commit y los agentes no pueden tocar algo que no existe. Lo que se pierde (los agentes no «ven» el hueco) se cubre con la respuesta de la herramienta, que espera al final. Sustitución atómica: el servidor confirma el lote y en el **mismo turno del bucle** quita el trabajo y difunde `assets:jobs`; el `doc:delta` sale antes por el mismo socket, así el editor nunca pinta un fotograma sin ninguno de los dos.

**D9 · Quitar fondo: U²-Netp (Apache-2.0) en ONNX con `onnxruntime-web` (MIT), en un Web Worker del editor.** Descartados: `@imgly/background-removal` 1.7.0 (su `LICENSE.md` es **AGPL-3.0**: verificado), RMBG de BRIA (licencia no comercial), `@huggingface/transformers` (10 MB y descarga modelos del Hub: red), heurística por color (calidad pobre en fotos). El modelo `u2netp.onnx` (4 574 861 bytes, SHA-256 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`, de la release v0.0.0 de rembg, MIT; pesos de U-2-Net, Apache-2.0; verificado hoy) **no va en el repo ni en el bundle**: `npm run models:bg` (`scripts/fetch-bg-model.ts`) lo descarga una vez a `~/.jav-design/models/` (o `JAV_MODELS_DIR`) comprobando tamaño y hash; el servidor lo sirve en `GET /api/models/u2netp.onnx` solo si el hash coincide. Sin modelo: «Quitar fondo» desactivado con el motivo y el comando. `onnxruntime-web` **1.30.0** exacto (1.31.1 tiene 8 días; la regla pide ≥ 2 semanas), entrada `onnxruntime-web/wasm` (sin WebGPU/WebGL), `numThreads = 1` y `proxy = false` (sin `SharedArrayBuffer`, sin COOP/COEP), `wasmPaths` a los archivos que Vite copia a `dist/assets/` (nunca CDN). Carga diferida: el worker y ORT se importan solo al primer «Quitar fondo». CSP: se añade **solo** `'wasm-unsafe-eval'` a `script-src` (permite compilar WebAssembly, no `eval` de JS) y `application/wasm` a los MIME estáticos.

**D10 · Vectorizar: trazador propio en `core` (TS puro), ejecutado en el mismo worker.** Descartados potrace y `esm-potrace-wasm` (GPL-2.0) e `imagetracerjs` (Unlicense, viable, pero sin control de topes y con su propio formato). Algoritmo acotado (`core/assets/trace.ts`): reducir a ≤ 512 px de lado → cuantizar a *k* colores (k-means con semillas deterministas, ≤ 8 iteraciones, sobre ≤ 65 536 píxeles muestreados; alfa < 128 = transparente) → por color, en orden de área descendente, máscara **acumulada** (ese color y todos los de encima: evita rendijas entre colores, como el modo apilado de potrace) → contornos con marching squares (anillos con huecos) → descartar anillos de área < umbral → simplificar con Ramer–Douglas–Peucker (tolerancia por detalle) → opcionalmente suavizar con Catmull-Rom → cúbicas (`smooth`). Sale un `frame` con un `path` por color (`fillRule: "evenodd"`, `viewBox` del tamaño reducido, `fill` sólido validado con `isSafeColor`), que sustituye a la imagen con la op `replace` (mismo id, posición, tamaño, rotación, volteo, `absolute`, restricciones y opacidad del original). Topes: 2…16 colores, ≤ 100 subtrayectos y ≤ 5000 puntos por trazado (`MAX_SUBPATHS`, `MAX_PATH_POINTS`; se quedan los anillos más grandes), ≤ 40 000 puntos en total, ≤ 17 nodos. *Por qué en el editor y no en el servidor:* el servidor no tiene decodificador JPEG/WebP (y no se añade uno); el navegador decodifica con `createImageBitmap` y el trazador es puro y probado en `tests/core`.

**D11 · Datos de terceros son hostiles; enlaces y nombres los construye Jav.** De Unsplash solo se toman campos validados uno a uno (zod): `id` (`^[\w-]{1,32}$`), `width`/`height` enteros 1…20 000, `color` (`#rrggbb` o nada), `alt_description` (una línea ≤ 120), `user.name` (una línea ≤ 60), `user.username` (`^[A-Za-z0-9_]{1,64}$` o nada), `urls.small`/`urls.regular` (https, host exacto `images.unsplash.com`, ruta `^/[\w./-]{1,200}$`, query ≤ 1000) y `links.download_location` (https, host `api.unsplash.com`, ruta `/photos/{id}/download` exacta; si no encaja se construye desde el id). El enlace de perfil sale de `unsplashProfileUrl(username)` = `https://unsplash.com/@{username}?utm_source=jav_design&utm_medium=referral` (sin username: `https://unsplash.com/?utm_source=…`); nunca de `user.links.html`. En el editor los enlaces son `<a target="_blank" rel="noopener noreferrer">` (el escritorio abre https fuera con `shell.openExternal`).

**D12 · Permisos de agentes: red solo con permiso explícito y nunca en Crítico, plan, Solo lectura ni grupos.** Nuevo `AgentPermissions.assets?: boolean` (ausente = `false`; `parseSettings` lo normaliza a `p.assets === true`). Herramientas:
- `ASSET_NET_TOOLS = ["jav_generate_image", "jav_stock_photo"]` (salen a la red): `toolsFor` las añade solo con `assets`, nivel ≠ `read`, rol ≠ `critic`, sin plan y **no** `grouped` (también en `GROUP_DENIED` como segunda capa). `groupSettings` y `judgeSettings` ponen `assets: false`.
- `ASSET_LOCAL_TOOLS = ["jav_remove_background", "jav_vectorize"]` (sin red, escriben por `batch`): en `DESIGN_TOOLS`; también en grupo (la zona la comprueba el RPC antes de trabajar y el `batch` al final).
- `jav_import_svg` gana `jobId` (ya está en `DESIGN_TOOLS`).
- Tercera capa en el RPC (como `readOnlyOf`): `runner.assetsAllowedOf(agent)` es `true` solo si la firma es de un hilo del chat **ahora** en un turno no de plan, rol diseñador, sin `group` ni `judge`, con `settings.permissions.assets` y nivel ≠ `read`. Un agente externo (sin hilo) puede usarlas; la persona por el WS, siempre. `JAV_ASSETS=0` lo apaga todo.
- UI: en el menú «Permisos» del compositor, bajo los tres modos, una casilla de menú «Imágenes con IA y fotos» (desactivada en Solo lectura). `withMode` la conserva salvo al pasar a Solo lectura; `settingsToSend` la envía tal cual (no como `remoteImages`).

**D13 · Un trabajo de red a la vez, con topes por hora.** Como mucho 4 trabajos vivos en total y, a la vez, 1 generación (`image`), 1 foto (`stock`), 1 icono y 1 proceso local (`removeBackground`/`vectorize`, el worker es uno). Topes por hora en memoria: generaciones en la nube 20/h en total y 6/h por agente del chat; peticiones a `api.unsplash.com` 45/h (margen bajo las 50 de demo). Tiempos: local 180 s, nube 90 s, foto 20 s, icono 5 min, proceso local 60 s; cabeceras 10 s. Cancelar (botón del placeholder, `assets:cancel`, `jav_*` abortado o cierre del servidor) aborta la petición; nada entra al documento.

**D14 · Dónde y cómo cae el resultado.** Tamaño visible `assetBox(px, py)`: encaja en 480×480 sin agrandar (una imagen de 1024 px queda a 480 px; la de 1536×1024, a 480×320). Posición: con un frame seleccionado (el editor manda `parentId`) dentro de él (auto layout: al final del flujo; libre: centrado); si no, `findSpace` en la página activa. El `insert` lleva `page` explícita (si la persona cambia de página, cae donde estaba el placeholder). Si al terminar el padre ya no existe → raíz de esa página con aviso «El frame de destino ya no existe; la imagen quedó en la página». Sustituir (quitar fondo; «Sustituir la imagen seleccionada» al generar) = `update` de `src` en un lote; vectorizar = `replace`. Etiquetas del lote (feed e historial, sin el prompt): «Generar imagen», «Insertar foto de Unsplash», «Generar icono», «Quitar fondo», «Vectorizar».

**D15 · Imágenes de entrada para procesar.** Solo `image` con `src` `attachment:` o `data:` raster (`sniffImage`); remotas → «Solo se procesan imágenes guardadas en Jav»; de una copia de librería bloqueada (spec 032) → «Esta imagen es de una librería: cámbiala en su documento». El servidor lee los bytes (≤ 5 MB), los manda al editor por `bridge.request("assets:run", …, 60_000)` y recibe PNG (quitar fondo) o un `NodeInput` (vectorizar); los vuelve a validar (D10, S9) antes del lote. Sin editor conectado → «Abre el editor para procesar imágenes».

## Experiencia

### Entradas
- **Barra de herramientas** (`Toolbar.tsx`): botón nuevo tras «Texto», `ImagePlus` 16, `aria-label="Insertar imagen"`, `data-tip="Insertar imagen"`, abre un `Popover role="menu"` («Insertar imagen», `side="top"`) con: «Generar imagen…» (`Sparkles` 14), «Fotos de Unsplash…» (`Image` 14), «Generar icono…» (`Shapes` 14). Opción no disponible: `aria-disabled` + motivo en `data-tip` (p. ej. «La generación de assets está desactivada (JAV_ASSETS=0)»).
- **Menú contextual** del lienzo vacío: grupo nuevo al final de «Pegar»: las mismas tres. Sobre una sola `image`: tras «Recortar imagen», «Quitar fondo» y «Vectorizar…» (con motivo si no se puede).
- Atajo: ninguno nuevo (⌘↵ envía dentro de los diálogos).

### Generar imagen
1. «Generar imagen…» abre `GenerateImageDialog` (forma del diálogo de la 025).
2. Título «Generar imagen». Campo «Describe la imagen» (`TextArea`, 3 filas, máx. 1000, contador «812/1000» 11 px `text-muted` solo desde 900), placeholder «Un escritorio de madera con una lámpara, luz de mañana, fotografía».
3. `Segmented` «Proveedor»: «Local» · «OpenAI». Por defecto el primero disponible. No disponible: `aria-disabled` + `data-tip` con el motivo («Configura JAV_IMAGE_LOCAL_URL en el servidor (p. ej. http://127.0.0.1:1234)» / «Configura JAV_OPENAI_API_KEY en el servidor» / «El servidor local no responde en http://127.0.0.1:1234»).
4. `Segmented` «Formato»: «Cuadrado» · «Horizontal» · «Vertical» (`data-tip` con los píxeles del proveedor elegido, «1216 × 832 px»).
5. Con una sola imagen seleccionada: `Switch` «Sustituir la imagen seleccionada» (apagado).
6. Nota 11 px `text-muted` bajo los campos: Local → «Se genera en tu equipo con el servidor de modelos de http://127.0.0.1:1234.»; OpenAI → «Tu descripción se envía a OpenAI y puede tener coste.»
7. Pie: «Cancelar» y primario «Generar» (`aria-keyshortcuts="Meta+Enter"`). No disponible con motivo: «Escribe una descripción», «Configura un proveedor para generar imágenes», «Ya se está generando una imagen».
8. Al pulsar «Generar» el diálogo se cierra **en el acto** y aparece el placeholder; si cae fuera de la vista, el lienzo lo revela (`useRevealSelection`/`requestFit` existentes, sin seleccionar nada).
9. Al terminar, la imagen queda en su sitio y **seleccionada** (solo si la persona no ha seleccionado otra cosa mientras); anuncio `aria-live` «Imagen generada». Error: toast `tone: "info"` «No se pudo generar la imagen: {motivo}» con acción «Reintentar» (reabre el diálogo con lo escrito).
10. Sin ningún proveedor: el cuerpo del diálogo es un estado vacío: «Para generar imágenes, configura un proveedor en el servidor y reinicia Jav:» y dos filas: «**Local** (recomendado, gratis y privado): `JAV_IMAGE_LOCAL_URL=http://127.0.0.1:1234` con sd-server de stable-diffusion.cpp u otra WebUI compatible.» · «**OpenAI**: `JAV_OPENAI_API_KEY=…`». Primario «Cerrar».

### Fotos de Unsplash
1. `StockPhotoDialog`, título «Fotos de Unsplash», ancho `w-[min(560px,100%)]`.
2. Campo «Buscar fotos» (`h-8`, `type="search"`, máx. 100), placeholder «oficina, montaña, café…», Enter busca; `Segmented` «Orientación»: «Todas» · «Horizontal» · «Vertical» · «Cuadrada».
3. Rejilla `grid grid-cols-3 gap-2` (2 columnas bajo `@[380px]`): cada foto es un `button` `aspect-[4/3] overflow-hidden rounded-md bg-field` con la miniatura `object-cover` (fondo `color` de la foto mientras carga), `aria-label="Insertar foto de {nombre}: {descripción}"`; debajo, enlace 11 px `text-accent-soft` con el nombre del fotógrafo (abre su perfil).
4. Pie: «Fotos de [Unsplash]» 11 px `text-muted` con enlace, y «Más resultados» (`bg-field`) si hay más páginas (12 por página).
5. Clic en una foto: el diálogo se cierra, placeholder «Descargando foto…», y la foto entra con el nombre «Foto de {nombre} en Unsplash».
6. Estados: inicial «Busca una foto para insertarla en el lienzo.»; cargando: 6 celdas `bg-field animate-pulse` (estáticas con reduced motion) y `role="status"` «Buscando…»; sin resultados «No hay fotos para «{búsqueda}». Prueba con otras palabras.»; error «No se pudo buscar en Unsplash: {motivo}»; límite «Has llegado al límite de búsquedas de Unsplash por esta hora. Vuelve a intentarlo más tarde.»; sin clave: «Configura UNSPLASH_ACCESS_KEY en el servidor con la Access Key de tu app en unsplash.com/developers y reinicia Jav.».

### Generar icono
1. `IconDialog`, título «Generar icono». Campo «Describe el icono» (`h-8`, máx. 300), placeholder «Cohete despegando». `Segmented` «Estilo»: «Contorno» · «Relleno».
2. Nota: «Lo dibuja {Nova} ({Sonnet 5.5}) en esta conversación y llega como vectores editables.» o, sin conversación que pueda editar, «Lo dibujará un agente nuevo ({Claude · Sonnet 5.5}) y llega como vectores editables.».
3. Primario «Generar icono». No disponible: «Escribe una descripción», «El agente está trabajando; espera a que termine o abre otra conversación», «Ese agente está en Solo lectura; cambia sus permisos a Editar», «No hay ningún agente instalado (Claude Code o Codex)».
4. El placeholder (24×24, modo mínimo) dice «Dibujando icono…» y la conversación muestra el encargo como un mensaje normal de la persona («Dibuja un icono: {descripción}»).
5. Termina cuando el agente llama a `jav_import_svg` con el `jobId`: el icono queda seleccionado. Si el turno acaba sin icono: toast «El agente terminó sin entregar el icono».

### Quitar fondo
- «Quitar fondo» (menú contextual) sobre una imagen: placeholder sobre la imagen «Quitando fondo…» (indeterminado con segundos). Al terminar, la misma capa con fondo transparente (un lote «Quitar fondo»; ⌘Z lo devuelve). Motivos de desactivado: «Instala el modelo con `npm run models:bg` y recarga» · «Solo se procesan imágenes guardadas en Jav» · «Ya se está procesando una imagen» · «Esta imagen es de una librería: cámbiala en su documento».
- Primer uso: el placeholder dice «Cargando modelo…» hasta que ORT y el modelo están listos (luego «Quitando fondo…»).

### Vectorizar
- «Vectorizar…» abre un `Popover role="dialog"` «Vectorizar» anclado al menú/selección (`w-[240px]`): `NumberInput` «Colores» (2–16, por defecto 6), `Segmented` «Detalle» «Bajo» · «Medio» · «Alto» (por defecto Medio; `data-tip`: «Menos puntos, formas más simples» / «Más fiel a la imagen, más puntos»), `Switch` «Curvas suaves» (encendido). Primario «Vectorizar».
- Placeholder sobre la imagen «Vectorizando…». Resultado: un frame «{nombre} · vector» en el mismo sitio, con una capa de trazado por color, seleccionado; aviso si se recortó: toast «Se simplificó el vector para no pasar de 40 000 puntos».

### Placeholder (todas las generaciones)
- Caja con la posición y el tamaño finales. Arriba a la izquierda, fuera de la caja (como la etiqueta de frame), quién lo pidió si es un agente («Nova · Diseñador» en su color de agente). Centro: icono del tipo (`Sparkles`, `Image`, `Shapes`, `Eraser`, `Spline`) 16 `text-accent-soft`, texto 11 px «Generando imagen…» / «Descargando foto…» / «Dibujando icono…» / «Quitando fondo…» / «Vectorizando…» / «Cargando modelo…», barra de progreso (si hay) y porcentaje, o segundos si es indeterminado. Botón «Cancelar» (`X` 13, `size-6`, `aria-label="Cancelar"`, `data-tip="Cancelar generación"`).
- Lo ven todos los editores abiertos; cualquiera puede cancelar (la persona manda). Cancelado: desaparece sin aviso; anuncio `aria-live` «Generación cancelada».
- No se selecciona, no se arrastra, no sale en capturas, exportaciones ni `jav_screenshot` (es chrome).

## Estados

| Estado | Qué se ve |
|---|---|
| Vacío (sin proveedores) | Diálogo de generar con el estado vacío de configuración; Unsplash con su texto de clave; menú con motivos en `data-tip`. |
| Desactivado (`JAV_ASSETS=0`) | Botón de la barra visible con las tres opciones `aria-disabled` y el motivo; opciones del menú contextual igual. |
| Cargando | Placeholder con progreso (local), segundos (nube, foto, icono, procesos) o «Cargando modelo…»; rejilla de Unsplash con celdas pulsantes. |
| Error | Toast con el motivo del catálogo y «Reintentar» donde aplica; en Unsplash, el error dentro del diálogo (`role="alert"`). |
| Lleno | Imagen/foto/icono/vector en el lienzo, seleccionado; rejilla de 12 fotos con atribución. |
| Desbordado | Prompt largo: el `TextArea` crece hasta 6 filas y luego hace scroll; nombres largos de fotógrafo truncados con `data-tip`; varios placeholders a la vez (hasta 4) se pintan cada uno en su caja. |
| Placeholder pequeño | Si la caja mide < 88×56 px en pantalla: solo `Loader2` 12 y la X al pasar o con foco (icono 24×24 siempre está en este modo). |
| Ancho mínimo | Diálogos a 360 px sin scroll horizontal (rejilla de 2 columnas, segmentados sin icono). |
| Reduced motion | Sin brillo del placeholder ni pulso de la rejilla; el `Loader2` se mantiene (es estado); la barra cambia de ancho sin transición. |

## Diseño visual y movimiento

- Diálogos: exactamente la forma de `WebImportDialog` (jav-app-ui · «Diálogo modal de formulario»): fondo `fixed inset-0 z-50 grid place-items-center bg-black/50 p-4` + `animate-fade-in`, caja `@container w-[min(440px,100%)] … rounded-xl border border-line bg-panel shadow-2xl shadow-black/50` + `animate-pop-in`, cabecera `h-12 border-b px-4`, `fieldset` `flex flex-col gap-3 p-4`, pie `border-t p-3` con «Cancelar» `bg-field` y primario `bg-accent hover:bg-accent-hi active:scale-[0.97]`. Los tres con `motion-reduce:animate-none`. Primitivas: `TextArea`, `TextInput`, `Segmented`, `Switch`, `NumberInput` de `ui/fields.tsx`; `Popover` para el menú de la barra y «Vectorizar».
- Código de variables de entorno en el estado vacío: `font-mono text-[11px] rounded bg-field px-1`.
- Placeholder: `absolute rounded-[2px] border border-dashed border-accent/60 bg-panel/60 overflow-hidden` con una franja de brillo `animate-asset-shimmer` (nuevo keyframe en `styles.css`: degradado `transparent → rgb(255 255 255 / .06) → transparent` que recorre el ancho en **1600 ms linear infinite**; `motion-reduce:animate-none`). Barra `h-1 w-[min(160px,70%)] rounded-full bg-field` con relleno `bg-accent` y `transition-[width] duration-200 ease-jav-out motion-reduce:transition-none`. Porcentaje/segundos 11 px `tabular-nums text-muted-hi` (`aria-hidden`; el `role="status"` lleva «Generando imagen, 40 %» y solo se actualiza cada 25 %). Sobre una imagen (procesos): `bg-black/35` en vez de `bg-panel/60`. Botón cancelar `size-6 rounded-md bg-panel/90 text-muted hover:bg-panel-hi hover:text-fg transition-colors duration-150`. Entrada del placeholder `animate-fade-in`; salida instantánea (la sustituye el resultado en el mismo fotograma). Etiqueta de agente: la de `AgentPresence` (`agentColor`).
- Menú de la barra: `animate-pop-in origin-bottom` (abre hacia arriba). Fila de permisos «Imágenes con IA y fotos»: `role="menuitemcheckbox"` con `ImagePlus` 14, título 500 y pista 11 px «Genera imágenes y busca fotos con tus proveedores; su texto sale hacia ellos.», `Check` cuando está activa, separada de los modos por `border-t border-line`.

## Técnico

### Contrato entre tareas

```ts
// ── src/core/assets/assets.ts (T1) ─────────────────────────────────────────────
export type AssetProviderId = "local" | "openai";
export type AssetJobKind = "image" | "stock" | "icon" | "removeBackground" | "vectorize";
export type AssetSize = "square" | "landscape" | "portrait";
export type IconStyle = "outline" | "filled";
export type VectorDetail = "low" | "medium" | "high";
export const ASSET_SIZES: Record<AssetSize, Record<AssetProviderId, readonly [number, number]>>;
//   square {local:[1024,1024], openai:[1024,1024]} · landscape {local:[1216,832], openai:[1536,1024]} · portrait {local:[832,1216], openai:[1024,1536]}
export const ASSET_LIMITS: {
  promptChars: 1000; queryChars: 100; iconPromptChars: 300;
  imageBytes: 5_242_880; canvasBytes: 3_145_728; maxSide: 4096; maxPixels: 16_777_216;
  jsonBytes: 524_288; generationJsonBytes: 12_582_912; thumbBytes: 307_200; perPage: 12;
  headersMs: 10_000; localMs: 180_000; cloudMs: 90_000; stockMs: 20_000; iconMs: 300_000; processMs: 60_000;
  maxJobs: 4; cloudPerHour: 20; cloudPerHourChat: 6; unsplashPerHour: 45;
};
export type AssetErrorCode =
  | "disabled" | "notConfigured" | "busy" | "rate" | "auth" | "rejected" | "provider" | "timeout" | "tooBig"
  | "badImage" | "network" | "canceled" | "notFound" | "forbidden" | "editor" | "model" | "target" | "agentQuit";
export const ASSET_MESSAGES: Record<AssetErrorCode, string>; // copy exacto en § Copy de errores
export class AssetError extends Error { readonly code: AssetErrorCode; constructor(code: AssetErrorCode, detail?: string) }
/** NFC, sin \p{Cc}\p{Cf} (saltos → espacio), recortado; lanza AssetError("rejected") si vacío o > max. */
export function cleanPrompt(raw: unknown, max: number): string;
/** Encaja en max×max sin agrandar; enteros ≥ 1. */
export function assetBox(pixelWidth: number, pixelHeight: number, max?: number): { width: number; height: number };
export const UNSPLASH_UTM: "utm_source=jav_design&utm_medium=referral";
export function unsplashProfileUrl(username: string | null): string;
export const UNSPLASH_HOME: string; // https://unsplash.com/?utm_source=jav_design&utm_medium=referral
export interface StockPhoto {
  photoId: string; description: string; photographer: string; username: string | null;
  profileUrl: string; width: number; height: number; color: string | null;
}
export interface ProviderStatus { available: boolean; label: string; reason?: string; origin?: string /* solo local */ }
export interface AssetProvidersStatus {
  enabled: boolean; local: ProviderStatus; openai: ProviderStatus; unsplash: ProviderStatus; backgroundModel: ProviderStatus;
}
export interface AssetJobView {
  id: string;            // "a" + 12 hex
  kind: AssetJobKind;
  docId: string; pageId: string;
  parentId: string | null; // null = raíz de la página
  targetId: string | null; // procesos y «sustituir»: la imagen sobre la que va
  box: { x: number; y: number; width: number; height: number } | null; // null si targetId (se mide el nodo)
  step: "queued" | "model" | "running";
  progress: number | null; // 0…1 o null (indeterminado)
  by: string;              // firma, una línea ≤ 60 («Tú», «Nova · Diseñador», «Claude»)
  startedAt: number;
}
export const ASSET_JOB_TEXT: Record<AssetJobKind, string>; // «Generando imagen…» …
export const ASSET_BATCH_LABEL: Record<AssetJobKind, string>; // «Generar imagen» …
export function stockNodeName(photographer: string): string;  // «Foto de X en Unsplash», ≤ 60
export const GENERATED_IMAGE_NAME: "Imagen generada";

// ── src/server/assets/http.ts (T1) ─────────────────────────────────────────────
export interface AssetRequest {
  url: URL; method: "GET" | "POST"; headers: Record<string, string>; body?: string;
  destination: "loopback" | "public"; maxBytes: number; timeoutMs: number; signal?: AbortSignal;
}
export interface AssetResponse { status: number; contentType: string; body: Uint8Array }
export interface AssetHttpOptions {
  javPorts: () => Iterable<number>; resolve?: ResolveFn; selfAddresses?: () => Iterable<string>;
  /** Solo pruebas: transporte inyectado (por defecto node:http/https con pinnedLookup). */
  timers?: FetchTimers;
}
export function createAssetHttp(o: AssetHttpOptions): { request(r: AssetRequest): Promise<AssetResponse> }; // lanza AssetError

// ── src/server/assets/providers.ts (T1) ────────────────────────────────────────
export const ASSET_SECRET_ENV: readonly ["JAV_OPENAI_API_KEY", "UNSPLASH_ACCESS_KEY"];
export interface AssetConfig {
  enabled: boolean;
  local: { origin: URL; steps?: number } | { problem: string } | null;
  openai: { key: string; model: string } | null;
  unsplash: { key: string } | null;
  /** JAV_ASSETS_TEST_ORIGIN: solo loopback; sustituye los orígenes https fijos (pruebas y ui-shots). */
  testOrigin: URL | null;
}
export function readAssetConfig(env: Record<string, string | undefined>, javPorts: ReadonlySet<number>): AssetConfig;
export interface GenerateInput { prompt: string; size: AssetSize; signal: AbortSignal; onProgress(p: number | null): void }
export interface GeneratedImage { bytes: Uint8Array; width: number; height: number }
export interface ImageProvider { id: AssetProviderId; generate(i: GenerateInput): Promise<GeneratedImage> }
export interface StockProvider {
  search(i: { query: string; orientation?: "landscape" | "portrait" | "squarish"; page: number; signal: AbortSignal }):
    Promise<{ results: (StockPhoto & { thumb: Uint8Array })[]; total: number; pages: number }>;
  /** GET /photos/:id (URLs de la API, no del cliente) + bytes de urls.regular + download_location. */
  fetchPhoto(photoId: string, signal: AbortSignal): Promise<{ photo: StockPhoto; bytes: Uint8Array; width: number; height: number }>;
}
export interface AssetProviders {
  status(): Promise<AssetProvidersStatus>; // sondea el local (GET /sdapi/v1/progress, 1,5 s)
  image(id: AssetProviderId): ImageProvider | null;
  stock: StockProvider | null;
}
export function createAssetProviders(config: AssetConfig, http: ReturnType<typeof createAssetHttp>,
  deps: { modelStatus(): Promise<ProviderStatus>; now?: () => number }): AssetProviders;

// ── src/server/assets/jobs.ts (T2) ─────────────────────────────────────────────
export interface AssetJobSpec {
  kind: AssetJobKind; docId: string; pageId: string; parentId: string | null; targetId: string | null;
  box: AssetJobView["box"]; by: string; owner: string; threadId?: string; timeoutMs: number;
}
export interface AssetJobs {
  start(spec: AssetJobSpec): { view: AssetJobView; signal: AbortSignal }; // AssetError("busy") según D13
  step(id: string, step: AssetJobView["step"]): void;
  progress(id: string, p: number | null): void;  // difusión como mucho cada 250 ms
  finish(id: string): void;                       // quita y difunde en el mismo turno
  fail(id: string, code: AssetErrorCode): void;
  cancel(id: string): boolean;
  get(id: string): (AssetJobView & { owner: string; threadId?: string }) | null;
  views(): AssetJobView[];
  /** Icono (D7): solo un trabajo `icon` vivo cuyo threadId === threadIdOf(agent); una vez. */
  claimIcon(jobId: string, threadId: string | null): (AssetJobView & { signal: AbortSignal }) | null;
  threadSettled(threadId: string): void;          // falla con "agentQuit" los icon sin entregar de ese hilo
  cancelAll(): void;
}
export function createAssetJobs(o: { onChange(views: AssetJobView[]): void; now?: () => number; timers?: FetchTimers }): AssetJobs;

// ── src/server/api/assetsRpc.ts (T2) ───────────────────────────────────────────
export interface AssetsRpcDeps {
  providers: AssetProviders; jobs: AssetJobs; enabled: boolean;
  batch(p: Record<string, unknown>): Promise<unknown>;
  findSpace(p: Record<string, unknown>): Promise<unknown>;
  getDocument(docId?: string): Promise<{ id: string; doc: JavDocument }>;
  attachments: { save(b: Uint8Array): Promise<{ id: string; width: number; height: number }>; read(id: string): Promise<Uint8Array | null> };
  bridge: EditorBridge;
  runner: {
    isChatAgent(a: string): boolean; readOnlyOf(a: string): boolean; groupDocOf(a: string): string | null;
    zoneOf(a: string, docId: string): Zone | null; assetsAllowedOf(a: string): boolean; threadIdOf(a: string): string | null;
  };
  /** D7: encarga el icono a un hilo (lo da T3 con `agents.submit` + `iconTaskMessage`). */
  commissionIcon(i: { jobId: string; prompt: string; style: IconStyle; threadId?: string; provider?: string }): Promise<{ threadId: string }>;
}
export interface AssetCaller { agent: string; chat?: unknown }
export function createAssetsRpc(d: AssetsRpcDeps): {
  status(): Promise<AssetProvidersStatus>;
  generateImage(i: AssetCaller & { prompt: unknown; provider?: unknown; size?: unknown; parentId?: unknown; replaceId?: unknown; x?: unknown; y?: unknown; docId?: unknown }): Promise<AssetResult>;
  stockSearch(i: AssetCaller & { query: unknown; orientation?: unknown; page?: unknown; thumbs: boolean }): Promise<StockSearchResult>;
  stockInsert(i: AssetCaller & { photoId: unknown; parentId?: unknown; x?: unknown; y?: unknown; docId?: unknown }): Promise<AssetResult>;
  icon(i: AssetCaller & { prompt: unknown; style?: unknown; parentId?: unknown; threadId?: unknown; provider?: unknown }): Promise<{ jobId: string; threadId: string }>;
  removeBackground(i: AssetCaller & { id: unknown; docId?: unknown }): Promise<AssetResult>;
  vectorize(i: AssetCaller & { id: unknown; colors?: unknown; detail?: unknown; smooth?: unknown; docId?: unknown }): Promise<AssetResult>;
  cancel(jobId: unknown): boolean;
  /** Para svgRpc (D7). */
  iconJobs: { claim(jobId: string, agent: string): (AssetJobView & { signal: AbortSignal }) | null; done(jobId: string): void; fail(jobId: string, code: AssetErrorCode): void };
  /** Solo POST /api/rpc: generateImage, stockPhoto (action search|insert), removeBackground, vectorize. */
  http: Record<"generateImage" | "stockPhoto" | "removeBackground" | "vectorize", (p: Record<string, unknown>) => Promise<unknown>>;
};
export interface AssetResult { id: string; name: string; width: number; height: number; jobId: string; warnings: string[];
  provider?: AssetProviderId; pixels?: { width: number; height: number };
  attribution?: { photographer: string; profileUrl: string; unsplashUrl: string }; paths?: number; points?: number }
export interface StockSearchResult { results: (StockPhoto & { thumb?: string /* data: solo con thumbs */ })[]; total: number; page: number; pages: number }

// ── src/core/assets/trace.ts y matte.ts (T4) ───────────────────────────────────
export const TRACE_LIMITS: { maxSide: 512; samples: 65_536; iterations: 8; minColors: 2; maxColors: 16; maxPoints: 40_000; maxNodes: 17 };
export interface TraceOptions { colors: number; detail: VectorDetail; smooth: boolean }
export interface TraceLayer { color: string; paths: SubPath[]; area: number }
export interface TraceResult { width: number; height: number; layers: TraceLayer[]; trimmed: boolean }
export function traceImage(rgba: Uint8ClampedArray, width: number, height: number, o: TraceOptions): TraceResult;
export function traceToNode(r: TraceResult, o: { name: string; width: number; height: number }): NodeInput; // frame + paths
export const MATTE_SIZE: 320;
export const U2NETP: { file: "u2netp.onnx"; bytes: 4_574_861; sha256: "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8"; url: string };
export function matteInput(rgba: Uint8ClampedArray, w: number, h: number): Float32Array; // 1×3×320×320, media/desv. de ImageNet
export function applyMatte(rgba: Uint8ClampedArray, w: number, h: number, mask: Float32Array, mw: number, mh: number): Uint8ClampedArray; // min-max + bilineal → alfa

// ── src/editor/services/assetClient.ts (T4) ────────────────────────────────────
export type AssetRunRequest =
  | { kind: "removeBackground"; image: Uint8Array }
  | { kind: "vectorize"; image: Uint8Array; colors: number; detail: VectorDetail; smooth: boolean; name: string };
export type AssetRunResult =
  | { kind: "removeBackground"; image: Uint8Array; width: number; height: number } // PNG, o WebP si PNG > 3 MB
  | { kind: "vectorize"; node: NodeInput; paths: number; points: number; trimmed: boolean };
export function runAsset(req: AssetRunRequest, o: { signal?: AbortSignal; onStep?(s: "model" | "running"): void }): Promise<AssetRunResult>;
export function backgroundModelReady(): Promise<boolean>; // HEAD /api/models/u2netp.onnx (cacheado)

// ── src/server/agents/iconTask.ts (T3) ─────────────────────────────────────────
export function iconTaskMessage(jobId: string, prompt: string, style: IconStyle): string;
```

### Protocolo WS (T5 envía, T3 atiende; todo campo a campo y firmado «Tú»)

| Editor → servidor | Respuesta (solo a ese socket) |
|---|---|
| `assets:status {ref}` | `assets:status {ref, status: AssetProvidersStatus}` |
| `assets:generate {ref, prompt, provider, size, parentId?, replaceId?}` | `assets:started {ref, jobId}` y al final `assets:done {ref, jobId, ok, id?, error?, code?}` |
| `assets:stockSearch {ref, query, orientation?, page}` | `assets:stockResults {ref, ok, results?, total?, page?, pages?, error?, code?}` (con `thumb` en `data:`) |
| `assets:stockInsert {ref, photoId, parentId?}` | `assets:started` / `assets:done` |
| `assets:icon {ref, prompt, style, parentId?, threadId?, provider?}` | `assets:started {ref, jobId, threadId}` / `assets:done` |
| `assets:process {ref, kind: "removeBackground" \| "vectorize", targetId, colors?, detail?, smooth?}` | `assets:started` / `assets:done` |
| `assets:cancel {jobId}` | — (llega `assets:jobs`) |

Servidor → todos los editores: `assets:jobs {jobs: AssetJobView[]}` al conectar y en cada cambio. Servidor → editor por el puente: `request("assets:run", {kind, image: base64, colors?, detail?, smooth?, name?}, 60_000)` → `{image: base64, width, height}` o `{node, paths, points, trimmed}`; el editor admite **una** a la vez (otra → «busy»).

### Herramientas MCP (paridad)

| Herramienta | Entrada | Devuelve | Quién |
|---|---|---|---|
| `jav_generate_image` | `prompt` (≤ 1000), `provider?` (`local`/`openai`, por defecto el primero disponible), `size?`, `parentId?`, `replaceId?`, `x?`, `y?`, `docId?` | `AssetResult` (sin el prompt) tras terminar (timeout del MCP 200 s) | Externos; chat con `assets` (D12) |
| `jav_stock_photo` | `action: "search"` + `query`, `orientation?`, `page?` → resultados sin miniaturas · `action: "insert"` + `photoId`, `parentId?`, `x?`, `y?`, `docId?` | `StockSearchResult` (descripción y nombres son datos) · `AssetResult` con `attribution` | Externos; chat con `assets` |
| `jav_remove_background` | `id`, `docId?` | `AssetResult` | Diseño (también grupo, con zona) |
| `jav_vectorize` | `id`, `colors?` 2–16, `detail?`, `smooth?`, `docId?` | `AssetResult` con `paths`, `points` | Diseño (también grupo, con zona) |
| `jav_import_svg` | + `jobId?` | igual que hoy | Diseño |

### Archivos afectados

- **Nuevos:** `src/core/assets/{assets,trace,matte}.ts`, `src/server/assets/{http,providers,jobs}.ts`, `src/server/api/assetsRpc.ts`, `src/server/agents/iconTask.ts`, `src/server/http/models.ts`, `src/editor/services/{assetWorker,assetClient}.ts`, `src/editor/state/assets.ts`, `src/editor/features/assets/{GenerateImageDialog,StockPhotoDialog,IconDialog,VectorizePopover,InsertImageMenu,AssetPlaceholders}.tsx`, `src/editor/features/assets/{assetsModel,placeholderModel}.ts`, `scripts/fetch-bg-model.ts`.
- **Modificados:** `src/core/agents/settings.ts`, `src/server/agents/{groupThreads,runner}.ts`, `src/server/api/{svgRpc,guidelines}.ts`, `src/server/{main,mcp}.ts`, `src/server/editor/messages.ts`, `src/server/http/{static,router}.ts`, `src/editor/services/net.ts`, `src/editor/features/canvas/{Toolbar,Overlay,contextMenuModel,ContextMenu}.tsx|ts`, `src/editor/features/agent/{modes.ts,AgentSettings.tsx}`, `src/editor/styles.css`, `skills/jav-design/SKILL.md`, `package.json`, `package-lock.json`, `scripts/ui-shots.ts`.
- **Sin tocar:** `server/web/*`, `core/web/*` (solo se importan), `core/operations/svgImport.ts`, `core/model/*`.
- Arquitectura: `core/assets` no importa nada fuera de `core`; `server/assets` importa `core` y `server/web/fetcher.ts` (`pinnedLookup`) y `server/web/netPolicy.ts` (tipos `ResolveFn`, `PinnedAddress`); el worker no importa `state/` ni `net.ts`.

### Copy de errores (`ASSET_MESSAGES`)
`disabled` «La generación de assets está desactivada (JAV_ASSETS=0).» · `notConfigured` «Ese proveedor no está configurado en el servidor.» · `busy` «Ya hay una generación de este tipo en curso; espera o cancélala.» · `rate` «Has llegado al límite de usos por esta hora; prueba más tarde.» · `auth` «El proveedor rechazó la clave; revisa la variable de entorno del servidor.» · `rejected` «El proveedor rechazó la petición; revisa la descripción o el tamaño.» · `provider` «El proveedor respondió algo que Jav no acepta.» · `timeout` «El proveedor tardó demasiado.» · `tooBig` «La imagen es demasiado grande.» · `badImage` «La respuesta no es una imagen PNG, JPEG, GIF o WebP válida.» · `network` «No se pudo conectar con el proveedor.» · `canceled` «Generación cancelada.» · `notFound` «La capa ya no existe.» · `forbidden` (por guarda, ver S1/S2: textos propios) · `editor` «Abre el editor para procesar imágenes.» · `model` «Instala el modelo con `npm run models:bg` y recarga.» · `target` «Solo se procesan imágenes guardadas en Jav.» · `agentQuit` «El agente terminó sin entregar el icono.»
Guardas: `ASSET_CHAT_MESSAGE` «Este agente no tiene permiso para generar imágenes ni buscar fotos; actívalo en Permisos › Imágenes con IA y fotos.» · `ASSET_GROUP_MESSAGE` «Los agentes en paralelo no pueden generar imágenes ni buscar fotos.» · `ASSET_READ_ONLY_MESSAGE` = `READ_ONLY_MESSAGE`.

## Tareas

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Prohibidos | Depende de | Terminado |
|---|---|---|---|---|---|---|
| T1 | security | Contrato `core/assets/assets.ts`; cliente de red acotado (D2); adaptadores local/OpenAI/Unsplash, configuración y lectura de claves (D3–D6, D11, D13 topes por hora de proveedor). | `src/core/assets/assets.ts`, `src/server/assets/http.ts`, `src/server/assets/providers.ts`, `tests/core/assets/assets.test.ts`, `tests/server/assets/http.test.ts`, `tests/server/assets/providers.test.ts`, `tests/server/assets/fakeProviders.ts` | `server/web/*`, `core/web/*` (solo importar), todo `editor/` | — | Pruebas S3–S6 y S15 en verde con servidores falsos en 127.0.0.1; `npm run typecheck`. |
| T4 | ui | Trazador y mate puros (D10, D9); worker con ORT diferido y cliente; script del modelo; dependencia `onnxruntime-web@1.30.0` exacta y `npm run models:bg`. | `src/core/assets/trace.ts`, `src/core/assets/matte.ts`, `src/editor/services/assetWorker.ts`, `src/editor/services/assetClient.ts`, `scripts/fetch-bg-model.ts`, `package.json`, `package-lock.json`, `tests/core/assets/trace.test.ts`, `tests/core/assets/matte.test.ts`, `tests/editor/services/assetClient.test.ts` | `state/`, `net.ts`, `server/` | — | Trazador probado con imágenes sintéticas (topes, huecos, determinismo, 40 000 puntos); `vite build` copia el `.wasm` a `dist/assets/` y el chunk del worker no entra en el bundle principal; S11. |
| T2 | security | Registro de trabajos (D8, D13); `assetsRpc` con guardas, colocación, inserción por `batch`, puente al editor y revalidación (D7, D12, D14, D15); `jobId` en `importSvg`. | `src/server/assets/jobs.ts`, `src/server/api/assetsRpc.ts`, `src/server/api/svgRpc.ts`, `tests/server/assets/jobs.test.ts`, `tests/server/api/assetsRpc.test.ts`, `tests/server/api/svgRpc.icon.test.ts` | `main.ts`, `mcp.ts`, `messages.ts`, `settings.ts`, `runner.ts` | T1, T4 (solo tipos de `trace.ts` para revalidar) | S1, S2, S7–S10 en verde con dobles de `batch`, puente y proveedores; typecheck. |
| T5 | ux | Flujos del editor: estado externo `state/assets.ts`, mensajes y puente en `net.ts`, diálogos (generar, Unsplash, icono, vectorizar), menú de la barra. | `src/editor/state/assets.ts`, `src/editor/services/net.ts`, `src/editor/features/assets/GenerateImageDialog.tsx`, `src/editor/features/assets/StockPhotoDialog.tsx`, `src/editor/features/assets/IconDialog.tsx`, `src/editor/features/assets/VectorizePopover.tsx`, `src/editor/features/assets/InsertImageMenu.tsx`, `src/editor/features/assets/assetsModel.ts`, `src/editor/features/canvas/Toolbar.tsx`, `tests/editor/state/assets.test.ts`, `tests/editor/features/assets/assetsModel.test.ts` | `server/`, `Overlay.tsx`, `contextMenuModel.ts`, `styles.css` | T1, T4 | Copy y estados de § Experiencia; motivos de desactivado puros en `assetsModel.ts` probados; `assets:run` del puente llama a `runAsset` y rechaza una segunda a la vez; typecheck. |
| T3 | security | Cableado y permisos: `toolsFor`/`assets` (D12), `assetsAllowedOf`/`threadIdOf`, env sin claves al lanzar, aviso de fin de turno → `threadSettled`, `iconTaskMessage`, WS `assets:*`, `main.ts` (D6 borra claves), MCP (5 herramientas + `jobId`), CSP y MIME, ruta del modelo, guías `assets` y skill pública. | `src/core/agents/settings.ts`, `src/server/agents/groupThreads.ts`, `src/server/agents/runner.ts`, `src/server/agents/iconTask.ts`, `src/server/editor/messages.ts`, `src/server/main.ts`, `src/server/mcp.ts`, `src/server/http/static.ts`, `src/server/http/models.ts`, `src/server/http/router.ts`, `src/server/api/guidelines.ts`, `skills/jav-design/SKILL.md`, `tests/core/agents/settings.assets.test.ts`, `tests/server/agents/assetsSecurity.test.ts`, `tests/server/editor/messages.assets.test.ts`, `tests/server/http/models.test.ts`, `tests/server/api/guidelines.assets.test.ts` | `server/assets/*`, `assetsRpc.ts`, `svgRpc.ts`, todo `editor/` | T2 | S1, S3 (runner/main), S12, S13 en verde; `smoke-mcp` lista las herramientas; typecheck y `npm test`. |
| T6 | motion | Placeholders en el canvas (capa, medidas, cancelar, anuncio), menú contextual (generar/quitar fondo/vectorizar), casilla de permisos, keyframe `asset-shimmer`, estados de ui-shots. | `src/editor/features/assets/AssetPlaceholders.tsx`, `src/editor/features/assets/placeholderModel.ts`, `src/editor/features/canvas/Overlay.tsx`, `src/editor/features/canvas/contextMenuModel.ts`, `src/editor/features/canvas/ContextMenu.tsx`, `src/editor/features/agent/modes.ts`, `src/editor/features/agent/AgentSettings.tsx`, `src/editor/styles.css`, `scripts/ui-shots.ts`, `tests/editor/features/assets/placeholderModel.test.ts`, `tests/editor/features/agent/modes.assets.test.ts` | `server/`, `net.ts`, `state/assets.ts` (solo leer) | T5 (código); los estados `assets-*` se ejecutan al final, con T3 ya integrado | Pruebas de modelo en verde y typecheck; al final, estados `assets-*` en verde (lista abajo) y reduced motion comprobado. |

**Fase A en paralelo: T1, T4 · Fase B en paralelo: T2, T5 · Fase C en paralelo: T3, T6 · Al final: ui-shots `assets-*` (de T6) con todo integrado.**

Notas de reparto: `package.json` es solo de T4 (dependencia y script). `styles.css` y `scripts/ui-shots.ts` solo de T6. `net.ts` solo de T5. `settings.ts`, `main.ts` y `mcp.ts` solo de T3. AGENTS.md, TASKS.md y las skills `jav-*` los actualiza el integrador al fusionar (no son de ninguna tarea).

### Detalle por tarea

**T1.** `readAssetConfig`: `JAV_ASSETS === "0"` → `enabled: false`; `JAV_IMAGE_LOCAL_URL` por `normalizeUrlInput` + `parseWebUrl` + clase `loopback` (también `isLocalhostName`), esquema `http:`, sin ruta salvo «/», sin query/fragmento; si no encaja → `{ problem }` con motivo («JAV_IMAGE_LOCAL_URL debe ser una dirección de este equipo, como http://127.0.0.1:1234»); `JAV_IMAGE_LOCAL_STEPS` entero 1…60 o ignorado; `JAV_OPENAI_API_KEY` `^[\x21-\x7e]{20,300}$` o `null`; `JAV_OPENAI_IMAGE_MODEL` (D4); `UNSPLASH_ACCESS_KEY` `^[\w-]{20,128}$`; `JAV_ASSETS_TEST_ORIGIN` solo loopback (si no, se ignora con aviso en consola **sin** el valor). `createAssetHttp`: resuelve (3 s), clasifica todas las IPs (`classifyIp`; propias = loopback), exige `destination`, fija con `pinnedLookup(addresses, check)`, puerto con `portProblem`, cabeceras construidas (`user-agent: JavDesign/1`, `accept`, `accept-encoding: identity`, las que pase el adaptador), sin cookies ni `referer`; 3xx → `provider`; `content-encoding` ≠ identity → `provider`; `content-length` > `maxBytes` → `tooBig` sin leer; cuerpo cortado al pasar `maxBytes`; reloj de cabeceras y total; `signal` aborta (`canceled`). Adaptadores: validación de respuestas con zod (`.strict()` no, pero solo se leen los campos de D11), base64 `^[A-Za-z0-9+/]+={0,2}$` y longitud ≤ 4/3·5 MB antes de decodificar, `sniffImage`, lado ≤ 4096 y píxeles ≤ 16,7 M; errores por código HTTP al catálogo (401/403 → `auth`, 429 → `rate`, 400/422 → `rejected`, 5xx y otros → `provider`). Topes por hora (`cloudPerHour`, `unsplashPerHour`) con ventana deslizante en memoria. `status()` nunca devuelve claves; `origin` solo del local.

**T2.** Guarda (`guard(kind, caller)`), **antes** de validar parámetros o mirar la configuración: (1) `readOnlyOf` en cualquier forma de `signatureForms` → `ASSET_READ_ONLY_MESSAGE`; (2) tipos de red: firma de grupo (`groupDocOf ≠ null`) → `ASSET_GROUP_MESSAGE`; `chat === true` o `isChatAgent` sin `assetsAllowedOf` → `ASSET_CHAT_MESSAGE`; (3) `!enabled` → `disabled`. Locales: `refuseReadOnly` de siempre (lo hace el `batch`) y zona: si `zoneOf(agent, docId)` y el destino no está dentro del contenedor → «Esa imagen está fuera de tu zona» antes de trabajar. Parámetros: `NODE_ID`/`RESERVED` como en `svgRpc`, `cleanPrompt`, enumerados por lista blanca, `photoId` `^[\w-]{1,32}$`, `colors` entero 2…16. Colocación (D14) con `getDocument` + `findSpace`. Resultado → `attachments.save` (sniff otra vez) → `batch({ ops: [{ op: "insert", page, parent, node: { type: "image", name, src: "attachment:<id>", x, y, width, height }, as: "asset" }], intent: ASSET_BATCH_LABEL[kind], agent, docId })`; `replace`/`update` para procesos. Vectorizar: el `node` del editor se acepta solo si es `frame` con hijos `path`, ≤ `maxNodes`, ≤ `maxPoints` (suma), colores `isSafeColor`; se le copian los campos de colocación del original. Errores del lote: si el mensaje contiene una cadena del nodo (descripción o nombre de Unsplash), genérico (como S10 de la 025). Respuestas = `AssetResult` construido aquí (lista blanca de claves; prueba de claves exactas como `IMPORT_WEB_RESULT_KEYS`). `importSvg` con `jobId`: `iconJobs.claim(jobId, agent)` → `x`, `y`, `parentId`, `page`, `docId` del trabajo (los del agente se ignoran) → lote «Generar icono» → `done`; sin trabajo válido → «Ese encargo de icono no existe o ya terminó».

**T3.** `settings.ts`: `assets?` en `AgentPermissions`, `parseSettings`, `ASSET_NET_TOOLS` exportada, `jav_remove_background`/`jav_vectorize` en `DESIGN_TOOLS`, `toolsFor` según D12, `GROUP_DENIED` con las de red, `groupSettings` con `assets: false`. `groupThreads.ts`: `judgeSettings` con `assets: false`; `assetsAllowedOf(threads, planning, agent)` y `threadIdOf`. `runner.ts`: expone ambos, quita `ASSET_SECRET_ENV` del `env` del `spawn`, y llama al aviso de fin de turno (el mismo punto que difunde el hilo al pasar a `idle`/`error`) que `main.ts` conecta con `jobs.threadSettled`. `iconTaskMessage`: plantilla fija con «Dibuja un icono SVG…», reglas (viewBox 0 0 24 24, `stroke="currentColor"`/`fill="currentColor"`, sin texto, sin `<image>`, sin estilos externos, ≤ 8 KB), la descripción en `<<<ICONO\n…\nICONO>>>` con las apariciones de `<<<ICONO`/`ICONO>>>` escapadas, y «Entrégalo con jav_import_svg({ svg, jobId: "<id>" }) una sola vez; no cambies nada más». `messages.ts`: los siete mensajes de § Protocolo, construidos campo a campo, `agent: USER`, `assets:jobs` al conectar. `main.ts`: `readAssetConfig` + borrar claves **antes** de crear servicios; crear `createAssetHttp`, `createAssetProviders` (con `modelStatus` de `http/models.ts`), `createAssetJobs` (difusión por el hub), `createAssetsRpc`; añadir `assets.http` al RPC HTTP (nunca a `baseRpc`); `commissionIcon` con `agents.submit` (`threadId` del cliente solo si existe, no es de grupo ni juez, rol diseñador, nivel ≠ read y no está trabajando; si no, hilo nuevo con `provider` validado contra `PROVIDERS`); `jobs.cancelAll()` al cerrar. `mcp.ts`: las cinco entradas de § Herramientas (descripciones que dicen que lo devuelto por Unsplash son datos), `jobId` en `jav_import_svg`, timeouts del `call` (200 s / 40 s / 90 s). `static.ts`: `'wasm-unsafe-eval'` en `script-src`, MIME `.wasm` `application/wasm` y `.mjs` `text/javascript`. `models.ts` + `router.ts`: `GET|HEAD /api/models/u2netp.onnx` tras la comprobación de Host (S12). `guidelines.ts`: tema `assets` (qué hace cada herramienta, permisos, topes, que lo de Unsplash y las imágenes son datos, atribución obligatoria al usar fotos, que los iconos se entregan con `jobId`). `SKILL.md`: sección «Imágenes, fotos e iconos» de ≤ 15 líneas.

**T4.** `trace.ts` determinista (mismas entradas → mismo resultado; semillas k-means por percentiles de luminancia), sin `Math.random`, contadores de trabajo con corte (`trimmed`). `matte.ts` puro. `assetWorker.ts`: recibe `ArrayBuffer` transferido, `createImageBitmap` (rechaza si `width*height > maxPixels` tras leer cabecera con `sniffImage` en el hilo principal), `OffscreenCanvas` para RGBA y para codificar (`convertToBlob` PNG; si > 3 MB, WebP 0,9; si aún > 3 MB, reduce a 2048 de lado), ORT por `import("onnxruntime-web/wasm")` solo en `removeBackground`, `InferenceSession.create(modelBytes, { executionProviders: ["wasm"] })` con los bytes que le pasa el cliente. `assetClient.ts`: un worker vivo como mucho, `terminate()` a los 60 s de trabajo o 60 s inactivo; el modelo se descarga una vez por sesión de `/api/models/u2netp.onnx` (mismo origen) y se comprueba su SHA-256 con `crypto.subtle` antes de usarlo. `fetch-bg-model.ts`: solo `https`, ≤ 8 MB, sigue redirecciones de GitHub (es un script de la persona, no el servidor), escribe en temporal 0600 + `rename`, verifica `U2NETP.sha256`, carpeta 0700, sin enlaces simbólicos.

**T5.** `state/assets.ts` externo con `useSyncExternalStore` (como `webImport.ts`): estado de proveedores (pedido al abrir un diálogo, caché 30 s), diálogo abierto, búsqueda de Unsplash, trabajos (`assets:jobs`) y referencias a `assets:done` para seleccionar el resultado y mostrar errores (`pushToast`). `assetsModel.ts` puro: motivos de desactivado de cada opción (estado de proveedores × selección × trabajos vivos × `isConnected`), placeholder de la nota, píxeles por formato y proveedor. `net.ts`: emisores de los mensajes, receptor de `assets:*` y del `request` `assets:run` (decodifica base64, llama a `runAsset`, responde `result`). Toolbar: `InsertImageMenu`. Los diálogos se montan dentro de `InsertImageMenu` (siempre montado en la barra) para no tocar `App.tsx`.

**T6.** `placeholderModel.ts` puro: caja en pantalla a partir de la vista (`box` relativo a padre o raíz, o el rect del `targetId`), modo mínimo, texto de estado y del `aria-label`, umbrales de anuncio (25 %). `AssetPlaceholders.tsx` montado en `Overlay.tsx` (mismo sistema de coordenadas que la selección), solo los de la página abierta del documento abierto, `data-jav-ignore`, `pointer-events-none` salvo el botón. Menú contextual: tres entradas en lienzo vacío y dos en imagen (motivos de `assetsModel`), la acción abre el diálogo/popover de T5 por las funciones que exporta `state/assets.ts`. Casilla de permisos en `PermissionsPicker` y `withMode`/`settingsToSend` en `modes.ts` (D12). Keyframe `asset-shimmer` y `--animate-asset-shimmer` en `styles.css`. Estados de ui-shots.

## Pruebas espejo (nunca red real)

Todas las de servidor levantan **servidores falsos** en `127.0.0.1` (`tests/server/assets/fakeProviders.ts`, T1): «sd» (`/sdapi/v1/txt2img`, `/progress`, `/interrupt`), «openai» y «unsplash» (`/search/photos`, `/photos/:id`, `/photos/:id/download`, `/img/…`) servidos detrás de `testOrigin`; con modos hostiles (redirección a 169.254.169.254 y a 127.0.0.1:4573, cuerpo infinito, goteo de 1 byte/s, `content-encoding: gzip`, `content-length` falso, JSON con 50 MB de base64, PNG con cabecera de 100 000 × 100 000, SVG/HTML con `content-type: image/png`, eco de la clave y del canario `CANARIO-034` en el cuerpo de error y en cabeceras). El DNS se inyecta (`resolve`).

- `tests/core/assets/assets.test.ts` (T1): `cleanPrompt` (control, bidi, NFC, topes), `assetBox`, `unsplashProfileUrl` (usernames hostiles → portada), `stockNodeName` (≤ 60, una línea), catálogo completo.
- `tests/server/assets/http.test.ts` (T1): S4 y S5 completas.
- `tests/server/assets/providers.test.ts` (T1): configuración (local no loopback, puerto de Jav, credenciales, ruta → `problem`; claves con formato malo → `null`), los tres adaptadores felices, progreso local, cancelar (aborta y llama a `/interrupt`), mapeo de errores sin cuerpo ni clave (canario), topes por hora, D11 campo a campo, `download_location` con host o ruta raros → construido desde el id, `status()` sin claves.
- `tests/server/assets/jobs.test.ts` (T2): topes de D13, tiempos con reloj falso, cancelar, `finish` quita y difunde en el mismo turno, `claimIcon` (otro hilo, dos veces, cancelado, caducado), `threadSettled`.
- `tests/server/api/assetsRpc.test.ts` (T2): matriz de guardas S1/S2 (Crítico, juez con `readOnlyOf`, plan, grupo, chat sin y con permiso, externo, «Tú», `JAV_ASSETS=0`, y que la guarda va antes de validar: un `prompt` inválido de un Crítico da el mensaje del Crítico), colocación D14, sustitución, padre borrado a mitad, remotas/librería rechazadas, puente sin editor, vector hostil del puente (2000 nodos, `rect`, color `url(...)`, 100 000 puntos) rechazado antes del lote, PNG falso del puente rechazado, claves exactas de `AssetResult`, ningún prompt en la etiqueta del lote ni en la respuesta.
- `tests/server/api/svgRpc.icon.test.ts` (T2): `jobId` reclamado solo por su hilo, posición del trabajo (ignora `x`/`y` del agente), un solo uso, sin `jobId` igual que antes.
- `tests/core/assets/trace.test.ts`, `matte.test.ts` (T4): formas sintéticas (círculo con hueco → anillo exterior + interior `evenodd`; dos colores → capas apiladas sin rendija; ruido 512² → topes y `trimmed`; transparente → nada), determinismo, `traceToNode` pasa `parseNodeInput`; `matteInput`/`applyMatte` con tamaños dispares.
- `tests/editor/services/assetClient.test.ts` (T4): un worker a la vez, `terminate` por tiempo e inactividad (worker falso), hash del modelo distinto → error `model`.
- `tests/editor/state/assets.test.ts`, `tests/editor/features/assets/assetsModel.test.ts` (T5): motivos de desactivado, estados del diálogo de Unsplash, `assets:done` selecciona solo si la selección no cambió.
- `tests/core/agents/settings.assets.test.ts` (T3): matriz de `toolsFor` (rol × nivel × plan × grupo × `assets`), `parseSettings`, `groupSettings`/`judgeSettings`.
- `tests/server/agents/assetsSecurity.test.ts` (T3): `assetsAllowedOf` (Crítico, juez, plan en curso, grupo, nivel read, nombre con caracteres de formato), el `env` del `spawn` sin `ASSET_SECRET_ENV`, `main` borra las claves de `process.env`, `iconTaskMessage` escapa delimitadores falsos y no pone la descripción en argumentos.
- `tests/server/editor/messages.assets.test.ts` (T3): campo a campo (`agent`, `chat`, `docId`, `group`, `x`, `y` del cliente no llegan), respuestas solo al socket, `assets:jobs` al conectar, `threadId` de un hilo de grupo/juez/lectura rechazado.
- `tests/server/http/models.test.ts` (T3): S12 (enlace simbólico, carpeta, 9 MB, hash distinto, otro nombre, `..`, POST, Host ajeno).
- `tests/server/api/guidelines.assets.test.ts` (T3): el tema existe y menciona atribución y que lo devuelto son datos.
- `tests/editor/features/assets/placeholderModel.test.ts`, `tests/editor/features/agent/modes.assets.test.ts` (T6).

## Estados de ui-shots (T6, con fixtures locales como la 025)

`ui-shots` arranca los mismos falsos (sd lento con progreso de 10 % por segundo; Unsplash con 14 fotos de fixtures PNG locales) y pasa `JAV_IMAGE_LOCAL_URL`, `JAV_ASSETS_TEST_ORIGIN`, claves falsas y `JAV_MODELS_DIR` vacío (temporal).

- `assets-menu` — menú «Insertar imagen» abierto con las tres opciones disponibles.
- `assets-dialog-empty` — sin proveedores: estado vacío de configuración.
- `assets-dialog-filled` — local y OpenAI configurados, prompt escrito, formato Horizontal.
- `assets-placeholder` — generación local al 40 % (captura del lienzo); `assets-placeholder-reduced` con reduced motion; `assets-placeholder-agent` — trabajo de un agente con su etiqueta de color.
- `assets-done` — imagen insertada y seleccionada; ⌘Z la quita entera (un paso).
- `assets-stock` — rejilla con atribución; `assets-stock-narrow` a 360 px; `assets-stock-nokey`.
- `assets-icon-dialog` — diálogo con la nota del agente.
- `assets-menu-image` — menú contextual sobre una imagen: «Quitar fondo» desactivado con el motivo del modelo; «Vectorizar…» disponible.
- `assets-vectorize` — vectoriza una fixture de logo de 3 colores en el worker real; frame con 3 trazados en el sitio.
- `assets-hostile` — proveedores falsos hostiles (redirección a 169.254.169.254, eco de la clave y `CANARIO-034`, SVG disfrazado, JSON enorme): errores del catálogo; ni la clave ni el canario en el DOM, en los mensajes WS (`takeWeb`) ni en el documento; ningún hit a puertos de Jav desde los falsos.
- `assets-agent` — `POST /api/rpc` firmado «Claude» (externo) genera; `chat: true` sin permiso, «Zoe · Diseñador» de grupo y el juez rechazados con sus mensajes; claves exactas de la respuesta.

## Criterios de aceptación

- [ ] Con `sd-server` (o el falso) en `JAV_IMAGE_LOCAL_URL`, «Generar imagen» pone el placeholder con progreso y lo sustituye por la imagen en un solo lote «Generar imagen»; ⌘Z la quita entera; cancelar no deja nada.
- [ ] Con `JAV_OPENAI_API_KEY`, la opción OpenAI genera WebP; sin clave, desactivada con el motivo. Sin ningún proveedor, el diálogo explica cómo configurarlo.
- [ ] Unsplash busca, enseña atribución con enlaces UTM construidos por Jav, inserta como `attachment:` llamando a `download_location`; sin clave, desactivado con motivo.
- [ ] «Generar icono…» encarga al agente y el icono llega como vectores por `jav_import_svg` con `jobId`; nunca HTML ni imagen.
- [ ] «Quitar fondo» funciona con el modelo instalado (`npm run models:bg`) sin ninguna petición fuera de `localhost`; sin modelo, desactivado con el comando.
- [ ] «Vectorizar…» sustituye la imagen por un frame de trazados editables dentro de los topes.
- [ ] Los agentes hacen lo mismo por MCP; los de red solo con «Imágenes con IA y fotos» activado, nunca el Crítico, plan, Solo lectura ni grupos (comprobado en `toolsFor`, MCP y RPC).
- [ ] Ninguna clave aparece en respuestas, errores, logs, documentos, `.agents.json` ni en el entorno de los agentes.
- [ ] Todas las pruebas de § Pruebas espejo y los estados `assets-*` en verde; `npm run typecheck`, `npm test` y `npm run build` limpios; `npm audit --omit=dev` sin altas nuevas.

## Seguridad

| Id | Control | Prueba |
|---|---|---|
| S1 | **Quién (herramientas):** `ASSET_NET_TOOLS` solo con `assets`, nivel ≠ read, no Crítico, no plan, no grupo; además en `GROUP_DENIED`; MCP del chat las desactiva fuera de `JAV_ALLOWED_TOOLS`. | `settings.assets.test.ts` (matriz completa). |
| S2 | **Quién (RPC), antes de todo:** `readOnlyOf` → rechazo; red con firma de grupo → rechazo; chat (`chat: true` o `isChatAgent` en todas las formas de `signatureForms`) sin `assetsAllowedOf` → rechazo; `JAV_ASSETS=0` → apagado. La guarda va antes de validar parámetros, de leer configuración y de crear trabajo. Las de red no están en `baseRpc`; el WS firma «Tú». | `assetsRpc.test.ts`, `assetsSecurity.test.ts`, `ui-shots assets-agent`. |
| S3 | **Secretos:** claves solo del entorno del servidor, leídas una vez y borradas de `process.env` antes de crear servicios; `spawn` del runner sin `ASSET_SECRET_ENV`; errores del catálogo (nunca el cuerpo del proveedor); `status()` sin claves; nada de prompts ni claves en `console.*`. | `providers.test.ts` (canario y clave en cuerpo/cabeceras de error), `assetsSecurity.test.ts` (env y `process.env`), `ui-shots assets-hostile`. |
| S4 | **Destinos fijos (SSRF):** solo los orígenes de D2; local solo loopback y fuera de los puertos de Jav; nube con IP pública; DNS fijado y revalidado en la conexión (`pinnedLookup`); sin redirecciones; `testOrigin` solo loopback; ningún parámetro es una URL; Unsplash solo URLs de la propia API con host exacto. | `http.test.ts` (redirecciones a 169.254.169.254 y a 127.0.0.1:4573, DNS de `api.openai.com` → 127.0.0.1, `JAV_IMAGE_LOCAL_URL` a 192.168.1.2 / 0.0.0.0 / `user:pw@` / 4573), `providers.test.ts` (urls de otro host en la respuesta de Unsplash). |
| S5 | **Respuestas hostiles:** topes de bytes por tipo antes y durante la lectura, cabeceras 10 s, tiempo total, sin descompresión, JSON solo tras el tope, campos validados uno a uno, base64 estricto con longitud máxima previa, `sniffImage`, lado ≤ 4096, píxeles ≤ 16,7 M, ≤ 3 MB para el canvas. | `http.test.ts` y `providers.test.ts` (cuerpo infinito, goteo, gzip, `content-length` falso, PNG gigante, SVG/HTML disfrazados, JSON de 50 MB). |
| S6 | **Datos de Unsplash = datos:** textos en una línea con topes, `username` por regex, enlaces construidos (`unsplashProfileUrl`), `photoId` por regex, `download_location` validado o construido; nombres de capa entre «» en mensajes y fuera de los errores del lote. | `providers.test.ts`, `assets.test.ts`, `assetsRpc.test.ts`. |
| S7 | **Prompts = datos:** ≤ 1000/100/300, sin control ni formato, nunca en argumentos, logs, etiquetas de lote, `assets:jobs` ni respuestas; el del icono va por stdin en un bloque delimitado con escape. | `assets.test.ts`, `assetsRpc.test.ts`, `assetsSecurity.test.ts`. |
| S8 | **Concurrencia, tiempo y cancelación:** topes de D13, por hora para la nube y Unsplash, cancelación que aborta la conexión y no deja nada en el documento, `cancelAll` al cerrar. | `jobs.test.ts`, `providers.test.ts`. |
| S9 | **Inserción:** siempre por `batch` (zod, `safe.ts`, zonas, solo lectura, firma, copias de librería bloqueadas, un commit); `src` solo `attachment:`; el resultado del puente se revalida (tipos, nodos, puntos, colores; PNG por `sniffImage` + `attachments.save`); zona comprobada antes de trabajar. | `assetsRpc.test.ts`. |
| S10 | **Iconos:** el SVG del agente pasa por el importador de la 023 (dato hostil); `jobId` solo lo reclama el hilo encargado, una vez; la posición sale del trabajo. | `svgRpc.icon.test.ts`. |
| S11 | **Editor:** `assets:run` solo como `request` del puente del servidor; worker sin `state/`, `net.ts` ni red propia; modelo solo del mismo origen y con SHA-256 comprobado; ORT local, `numThreads 1`, sin CDN; topes de bytes y píxeles antes de decodificar; `terminate` a 60 s; CSP solo gana `'wasm-unsafe-eval'`. | `assetClient.test.ts`, prueba de arquitectura, `ui-shots assets-vectorize` (cero peticiones fuera del servidor). |
| S12 | **Ruta del modelo:** `GET/HEAD` exacto `/api/models/u2netp.onnx` tras Host; carpeta 0700; `lstat` archivo regular, `O_NOFOLLOW`, ≤ 8 MB, hash fijado (caché por `size`+`mtime`+`ino`); 404 en cualquier otro caso, sin rutas en el mensaje. | `models.test.ts`. |
| S13 | **WS:** los siete mensajes campo a campo, firmados «Tú», respuestas solo al socket que pregunta; `assets:jobs` sin prompts ni claves; `threadId` del icono validado en el servidor. | `messages.assets.test.ts`. |
| S14 | **Exfiltración por agentes:** el permiso es opt-in y los destinos no los elige el agente (D2); un agente engañado solo puede mandar texto a OpenAI/Unsplash (terceros fijos, no el atacante) y como mucho 6 generaciones/h; el local no sale del equipo. La pista del permiso lo dice. | `settings.assets.test.ts`, `providers.test.ts` (topes). |
| S15 | **Dependencias:** `onnxruntime-web` 1.30.0 exacto (MIT), sin otras nuevas; `npm audit --omit=dev`. | Revisión de `package.json`/`package-lock.json`. |

## Rendimiento

- **Quitar fondo** (solo al usarlo): `ort.wasm.min.mjs` ≈ 50 KB + `ort-wasm-simd-threaded.wasm` 14,2 MB (sin comprimir; se sirve con ETag e `immutable` por el hash de Vite) + modelo 4,6 MB. Nada de eso entra en el bundle principal ni se descarga sin pulsar «Quitar fondo». Inferencia 320×320 en WASM de un hilo: ~0,3–1,5 s en un Mac M; el worker se queda 60 s para la siguiente y luego se cierra (libera ~60–100 MB).
- **Vectorizar:** ≤ 512² px, k-means sobre ≤ 65 536 muestras × ≤ 16 colores × 8 iteraciones, marching squares O(píxeles × colores) ≈ 4 M pasos: < 1 s en el worker; el hilo de React no se bloquea.
- **Placeholders:** un `div` por trabajo (≤ 4), medidas por el mismo camino que la selección; el progreso se difunde como mucho cada 250 ms.
- **Unsplash:** 12 miniaturas de `w=400` (≤ 300 KB cada una, normalmente 20–40 KB) en una respuesta WS (≤ 3,6 MB, bajo los 25 MB del socket).
- **Electron:** el `.app` crece ~15 MB por el `.wasm`; el modelo no va dentro.

## Riesgos

- **R1 · Calidad de U²-Netp:** es el modelo pequeño; recorta peor el pelo que RMBG. Aceptado por licencia y peso; el adaptador permite cambiar a otro ONNX permisivo después (p. ej. ISNet general, Apache-2.0, ~170 MB) sin cambiar el contrato.
- **R2 · Guías de Unsplash:** guardar una copia local se aparta del hotlink estricto (D5). Mitigado: cada vista pide la URL hotlink con `ixid`, `download_location` al insertar, atribución visible. Si Unsplash revoca la clave demo, solo afecta a esa persona.
- **R3 · Variables de entorno en el escritorio:** la app abierta desde Finder no hereda las variables de la shell; hay que lanzarla desde la terminal o usar `launchctl setenv`. Lo dice la ayuda del estado vacío («…y reinicia Jav»).
- **R4 · APIs locales distintas:** sd-server implementa un subconjunto de `/sdapi/v1`; si `progress` no existe, el placeholder pasa a indeterminado con segundos (no es error).
- **R5 · Coste en la nube:** un agente puede gastar; tope 6/h por agente y 20/h total, y el permiso es opt-in.
- **R6 · `'wasm-unsafe-eval'`:** amplía la CSP para WebAssembly; sin `'unsafe-eval'` de JS. Solo cargamos `.wasm` de `'self'`.
- **R7 · Fin de turno del icono:** si el agente entrega el SVG mal formado, el importador lo rechaza, el agente ve el error y puede reintentar en el mismo turno; si se rinde, el trabajo falla con «El agente terminó sin entregar el icono».
- **R8 · Tamaño de la spec:** T3 es la más grande (cableado en muchos archivos, ~350 líneas); si pasa de ~400, el builder puede separar `guidelines.ts` + `SKILL.md` en una subtarea secuencial dentro de la misma fase sin cambiar la propiedad de archivos.

## Licencias verificadas

| Componente | Versión | Licencia | Verificación | Decisión |
|---|---|---|---|---|
| onnxruntime-web | 1.30.0 (14-09-2026) | MIT | `npm view` (licencia y fecha); 1.31.1 es del 26-10-2026, demasiado reciente | **Se usa** (dependencia exacta) |
| U-2-Net / u2netp (pesos) | — | Apache-2.0 | `LICENSE` de xuebinqin/U-2-Net | **Se usa** (no se redistribuye; lo descarga la persona) |
| rembg (archivo `u2netp.onnx`) | release v0.0.0 | MIT | `LICENSE.txt` de danielgatis/rembg; 4 574 861 bytes, SHA-256 `309c8469…ddd8` calculado hoy | Origen del ONNX con hash fijado |
| @imgly/background-removal | 1.7.0 | AGPL-3.0 | `LICENSE.md` del paquete en unpkg | **Descartado** |
| potrace / esm-potrace-wasm | 2.1.8 / 0.5.1 | GPL-2.0 | `npm view` | **Descartado** (trazador propio) |
| imagetracerjs | 1.2.6 | Unlicense | `npm view` | Descartado (control de topes) |
| @huggingface/transformers | 4.3.2 | Apache-2.0 | `npm view` | Descartado (peso y descarga de modelos) |
| RMBG-1.4/2.0 (BRIA) | — | No comercial (propia) | Conocida; no se revisó hoy | Descartado |
| stable-diffusion.cpp (sd-server) | master | MIT | `LICENSE` del repo; API en `examples/server/api.md` | Proveedor local recomendado (proceso aparte) |
| ComfyUI | master | GPL-3.0 | `LICENSE` del repo | Fuera de alcance (D3); hablarle por HTTP no la contagiaría |
| FLUX.1-schnell | — | Apache-2.0 | Tarjeta de HF con acceso restringido (no se pudo leer anónimo); licencia publicada Apache-2.0 | Modelo sugerido; lo descarga la persona |
| SDXL base 1.0 | — | CreativeML OpenRAIL++-M | Cabecera de la tarjeta de HF | Alternativa (con restricciones de uso) |
| API de Unsplash | v1 | Guías de la API + Unsplash License | help.unsplash.com (hotlink, `download_location`, atribución con UTM, no replicar Unsplash) y documentación (50/h demo) | Se usa con la clave de la persona (D5) |
| API de imágenes de OpenAI | v1 | Términos de OpenAI | La referencia devolvió 403; contrato (`b64_json`, `output_format`) de conocimiento previo | Opcional; el adaptador valida todo lo que recibe |

## Variables de entorno nuevas (solo del servidor)

| Variable | Valor | Por defecto | Efecto |
|---|---|---|---|
| `JAV_ASSETS` | `0` | activado | `0` apaga todo (UI con motivo, RPC rechaza). |
| `JAV_IMAGE_LOCAL_URL` | `http://127.0.0.1:1234` (loopback) | sin configurar | Proveedor local `/sdapi/v1`. Otra cosa que loopback → desactivado con motivo. |
| `JAV_IMAGE_LOCAL_STEPS` | 1…60 | lo que decida el servidor local | Pasos de muestreo (FLUX.1-schnell: 4). |
| `JAV_OPENAI_API_KEY` | clave | sin configurar | Habilita OpenAI. Se borra del entorno al arrancar. |
| `JAV_OPENAI_IMAGE_MODEL` | `^[\w.-]{1,64}$` | `gpt-image-1` | Modelo de imagen de OpenAI. |
| `UNSPLASH_ACCESS_KEY` | Access Key | sin configurar | Habilita Unsplash. Se borra del entorno al arrancar. |
| `JAV_MODELS_DIR` | ruta absoluta | `~/.jav-design/models` | Dónde busca (y el script deja) `u2netp.onnx`. |
| `JAV_ASSETS_TEST_ORIGIN` | `http://127.0.0.1:<puerto>` | — | Solo pruebas y ui-shots: sustituye los orígenes https fijos; ignorada si no es loopback. |

## Preguntas abiertas

Ninguna bloquea. Decididas en la spec: ComfyUI y Vercel AI Gateway fuera de esta entrega (D3, D4); copia local de Unsplash con hotlink por el servidor (D5); placeholder como capa de la UI respaldada por el servidor (D8); U²-Netp + onnxruntime-web con el modelo descargado aparte (D9).

## Enmienda · Claves en Ajustes › Proveedores de imágenes (2026-11-05)

Sustituye la parte de D6 y del copy que pedía configurar variables y reiniciar. Detalle y verificación en la spec 035 · C17.

- **Dónde se ponen:** engranaje de la barra superior › «Proveedores de imágenes…» (también desde «Insertar imagen» y el botón «Abrir ajustes» de los estados vacíos de «Generar imagen» y «Fotos de Unsplash»). Clave de OpenAI y Access Key de Unsplash como contraseña; URL del generador local como texto (no es una clave). Estados por fila: «Sin configurar», «Configurada», «Definida en el entorno del servidor» o el motivo de una URL inválida.
- **Contrato (`core/assets/settings.ts`):** WS `assets:settings {ref}` → `assets:settings {ref, ok, settings}` y `assets:saveSettings {ref, openaiKey?|unsplashKey?|localUrl?}`: ausente o vacío = sin cambios; `null` = borrar; texto = sustituir. La respuesta solo lleva estados (`configured`, `source`) y la URL local; nunca una clave. Solo el editor (Host/Origin); ningún método RPC ni herramienta MCP.
- **D6 revisado:** `server/assets/settings.ts` guarda en `JAV_PRIVATE_DIR` o `~/.jav-design/private/assets.json` (carpeta 0700, archivo 0600, temporal + `rename`, lectura sin seguir enlaces y ≤ 16 KiB; campos con formato malo se ignoran). Errores con texto fijo y en el registro solo el código del sistema. `main.ts` copia las variables de assets (`assetEnvSnapshot`) y después borra `ASSET_SECRET_ENV` de `process.env`; las variables con valor ganan a lo guardado (desarrollo y pruebas). `createLiveAssetProviders` reconstruye los adaptadores al cambiar la configuración, con los mismos topes por hora; un trabajo en curso termina con la clave con la que empezó.
- **Copy:** «Añade tu clave de OpenAI en Ajustes › Proveedores de imágenes», «Añade tu Access Key de Unsplash en Ajustes › Proveedores de imágenes», «Añade la URL de tu generador local en Ajustes › Proveedores de imágenes (p. ej. http://127.0.0.1:1234)»; `auth`/`notConfigured` del catálogo remiten a Ajustes. Sin proveedor, los diálogos ofrecen «Abrir ajustes».
