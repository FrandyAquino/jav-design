# 035 · Cierre rápido del sprint 5

## Objetivo

Continuar 5.5 sobre la implementación existente de la spec 034, sin duplicar sus seis tareas ni cambiar sus contratos. Completar las guías internas que faltan y registrar evidencia acotada del resultado, distinguiendo código probado con fixtures de proveedores reales configurados.

Fuera de alcance: sprint 6, mejoras bajas de 5.2–5.4, nuevas integraciones, instalar modelos en la configuración habitual, gastar en proveedores, commits y cambios en `documents/`. La continuación autónoma permite descargar el modelo público fijado por la 034 a un temporal para verificar inferencia real. No se cierran registros históricos de fábrica ni se presenta esta revisión como entrega de fábrica.

Estado observado: rama `sprint5/assets-ia`, cambios locales de la 034 ya presentes; 5.1–5.4 figuran hechos en `TASKS.md`. `AGENTS.md` y `jav-security` todavía no documentan assets. Typecheck limpio y 165 pruebas específicas pasan en la revisión inicial. Esto no acredita inferencia con el modelo real ni llamadas a proveedores externos.

## Experiencia

Se conserva íntegra la experiencia de la 034: «Insertar imagen», «Generar imagen…», «Fotos de Unsplash…», «Generar icono…», «Quitar fondo» y «Vectorizar…». Ningún nuevo botón, permiso o paso para la persona.

La documentación explica dónde vive cada flujo, sus límites y cómo reproducirlo sin tocar los documentos reales. El informe separa las comprobaciones locales de las pruebas reales pendientes.

## Estados

Se mantienen vacío, cargando, error, lleno, desbordado, ancho mínimo de 360 px y reduced motion de la 034. Muestra visual de esta continuación: `assets-done` (incluye deshacer), `assets-stock-narrow` y `assets-vectorize`. No se repite todo el catálogo.

Si falta configuración o modelo, se mantiene el motivo de desactivado existente. No se instala ni configura nada automáticamente para convertir ese estado en éxito.

## Diseño visual y movimiento

Sin cambios visuales ni tokens nuevos. Conservar `bg-panel`, `bg-field`, `border-line`, `text-muted`, `accent`, los diálogos existentes y `motion-reduce` de la 034. Las capturas sirven para detectar fallos visibles, no para iniciar un rediseño.

## Técnico

- Documentar `core/assets`, `server/assets`, `assetsRpc`, `http/models`, `editor/state/assets`, los diálogos y placeholders y el worker/cliente.
- Mantener las guardas de rol, plan, grupo, zona y permiso `assets`; WS firmado «Tú» y construido campo a campo.
- Documentar destinos fijos, DNS fijado, ausencia de redirecciones, límites, secretos fuera del entorno de los agentes y errores del catálogo.
- Modelo local: ruta exacta, archivo regular sin symlink, tamaño y SHA-256 fijados; worker de un trabajo con límite temporal; resultado revalidado por RPC antes de `batch`.
- No modificar el código en curso salvo un fallo concreto reproducido. Si aparece, añadir su archivo y prueba a una tarea de reparación antes de editarlo; no ampliar preventivamente el alcance.
- Verificación rápida: una ejecución de typecheck y pruebas específicas; una ejecución de las tres capturas. El build incluido en `ui-shots` no se repite. Solo repetir lo afectado si hay una corrección.

## Tareas

| Id | Rol | Qué | Archivos (propiedad exclusiva) | Depende de |
|---|---|---|---|---|
| C1 | ui | Completar mapa de módulos, comandos y convenciones de assets | `AGENTS.md` | — |
| C2 | security | Documentar la frontera de confianza y pruebas existentes de la 034 | `.claude/skills/jav-security/SKILL.md` | — |
| C3 | ux | Registrar resultados y limitaciones de esta continuación, sin marcar entregado ni inventar commit | `docs/specs/035-cierre-sprint5.md`, `TASKS.md` | C1, C2, C4 |
| C4 | ui | Corregir cuerpo comprimido que desborda sobre el pie en `assets-stock-narrow`; dejar que el modal desplace el contenido completo | `src/editor/features/assets/StockPhotoDialog.tsx` | Captura inicial |
| C5 | security | Comprobar el MCP real por stdio: permisos, firma, sandbox y parámetros; servidor HTTP falso local, sin agentes ni proveedores | `tests/server/mcp.assets.test.ts` | Contratos 034 existentes |
| C6 | ui | Añadir captura opcional `assets-background` con `--bg-model <archivo>`: modelo fijado, worker real, alfa y deshacer; sin descargas dentro del test | `scripts/ui-shots.ts` | Modelo en temporal verificado por script existente |

Fase A: C1, C2 independientes, ejecutadas secuencialmente sin subagentes por instrucción del usuario. Fase B: C4 y repetición solo de `assets-stock-narrow`. Fase C: C5, C6 y registro C3. En `TASKS.md` solo se registra avance local: no se da 5.5 por terminado sin evidencia de sus capacidades pendientes y sin el commit requerido por su convención.

## Criterios de aceptación

- [x] Guías internas alineadas con módulos y controles existentes, sin inventar capacidades.
- [x] Typecheck limpio y 165/165 pruebas específicas de assets; cero omitidas.
- [x] Capturas de los tres estados revisadas; registrar fallos concretos si aparecen.
- [x] Informe distingue fixtures, proveedores reales y modelo real; sin commit, staging, push ni escrituras en `documents/`.

### Resultado de esta continuación

C1–C4 ejecutadas. Se añadieron las guías de arquitectura y seguridad de assets; se corrigió únicamente el encogimiento del cuerpo y del pie de `StockPhotoDialog`, que superponía la rejilla sobre «Más resultados» a 360 px. El modal conserva el scroll completo; no se añaden contenedores de scroll ni estados.

- Typecheck limpio antes y después de la corrección; 165/165 pruebas específicas de assets, cero omitidas.
- `ui-shots` (incluye build): `assets-done`, `assets-stock-narrow`, `assets-vectorize`, sin errores de JavaScript. El primero comprueba insertar/deshacer y el tercero ejecuta vectorización en el worker.
- Capturas revisadas en `.factory/shots/sprint5-rapid-close/`; repetición tras corregir solo en `.factory/shots/sprint5-rapid-close-fixed/assets-stock-narrow.png`, sin superposición del pie ni errores de JavaScript.
- `git diff --check` limpio. No se ejecutó la suite completa ni se repitió el resto del catálogo visual.
- No se probaron proveedores reales, entrega de icono por un agente real ni inferencia con modelo real; 5.5 no se marca como completamente validado. Ninguna clave configurada, modelo descargado, commit creado ni documento real modificado.

## Preguntas abiertas

Ninguna bloquea este cierre documental. La validación con proveedor real y entrega de iconos por un agente real queda separada; no se deduce de las pruebas con dobles.

### Continuación autónoma

- C5: prueba nueva `tests/server/mcp.assets.test.ts` verde (MCP real por stdio contra HTTP local falso). Comprueba Crítico, plan, grupo, diseñador sin permiso y con permiso, y externo; las herramientas desactivadas y parámetros inválidos no llegan al RPC. Las cuatro llamadas de assets llevan firma, `chat: true` y `noRemote: true` en sandbox. No se ejecutan agentes de IA.
- C6: captura opcional `assets-background --bg-model <archivo>`; el archivo se copia al temporal solo si tamaño y SHA-256 coinciden con U²-Netp. La prueba nunca descarga nada. Para esta ejecución se descargaron los 4.4 MB fijados a `/tmp` mediante `fetch-bg-model.ts`, sin instalación en `~/.jav-design`.
- U²-Netp real pasó en el worker WASM del navegador: alfa 0–255, misma capa/tamaño, deshacer y rehacer, cero peticiones externas durante el flujo. Evidencia: `.factory/shots/sprint5-background/report.json` y `assets-background.png`.
- Estados nuevos verificados en `.factory/shots/sprint5-autonomous/`: `assets-placeholder-reduced`, `assets-hostile`, `assets-agent`, `assets-menu-image`; cero errores y cero fallos. Comprobados movimiento reducido, canario/secretos, permisos y desactivación sin modelo.
- Typecheck y `git diff --check` limpios. Total específico acumulado: 165 pruebas anteriores + 1 integración MCP real; no se repiten las 165 porque no cambió el código que cubren.
- Pendientes reales: OpenAI/Unsplash/servidor generativo local y entrega de SVG por un proceso de agente real. No se usan claves, no se lanzan subagentes, no se confirma ni publica código y no se modifica `documents/`.

### Revisión de código solicitada y reparaciones

El usuario amplió el cierre rápido a revisión, pruebas y corrección de todos los hallazgos confirmados. Revisión secuencial en el hilo principal, sin subagentes, commits ni cambios en `documents/`. Alcance: implementación local de assets 034, incluidas sus altas sin seguimiento; no se atribuye el resto del diff concurrente a esta revisión.

| Hallazgo | Impacto | Reparación y evidencia |
|---|---|---|
| P1 · Resultado de proceso sobre una imagen sustituida durante la espera | Se perdía la nueva imagen de la persona | Comprobar `src` original al recibir el resultado y el nodo vigente bajo el candado de `batch`; regresiones de quitar fondo y vectorizar |
| P1 · Cancelación entre comprobación y commit | Un resultado cancelado podía insertarse, también un icono | Guarda interna por `Symbol`, no representable en JSON, ejecutada dentro del lote; generación e icono cancelados antes del candado no insertan |
| P2 · Unsplash recalculaba usando la página activa tras descargar | La foto aparecía en otra página | Pasar la página capturada a `findSpace`; prueba con cambio de página durante la operación |
| P2 · Selección tardía sin identidad de documento/página | Un ID repetido seleccionaba una capa ajena | Capturar documento y página, comprobarlos también al esperar el delta; dos regresiones |
| P2 · Éxito de una petición borraba el siguiente borrador | Se perdía el prompt nuevo | Limpiar solo si conserva el valor enviado; expectativa corregida en la prueba existente |
| P2 · Descarga del modelo fuera del temporizador y cancelación | El cliente podía quedar ocupado indefinidamente | Plazo global desde el inicio, señal a fetch, carrera de cancelación y dispose; tres regresiones con fetch que nunca resuelve |
| P2 · Modelo leído completo sin límite si faltaba Content-Length | Consumo de memoria antes de validar | Lectura del stream acotada por bytes fijados y cancelación del lector; regresión de stream excesivo |
| P2 · Vectorizar eliminaba propiedades de colocación | Se perdían límites de tamaño, bloqueo y metadatos de slot/tema | Conservar propiedades compatibles, incluidas dimensiones; regresión de límites y bloqueo |
| P2 · Errores del worker perdían su código en el puente | Modelo ausente, ocupado y timeout acababan como proveedor genérico | Enviar códigos del catálogo y aceptar solo la lista de fallos locales; errores desconocidos siguen ocultos; pruebas en ambos extremos |

Archivos de esta revisión (7 de código, 4 de pruebas y este informe):

- `src/editor/services/assetClient.ts`, `src/editor/services/net.ts`, `src/editor/state/assets.ts`.
- `src/server/api/assetsRpc.ts`, `src/server/api/rpc.ts`, `src/server/api/svgRpc.ts`, `src/server/api/batchGuard.ts` (nuevo; evita dependencia circular).
- `tests/editor/services/assetClient.test.ts`, `tests/editor/state/assets.test.ts`, `tests/server/api/assetsRpc.test.ts`, `tests/server/api/svgRpc.icon.test.ts`.
- `docs/specs/035-cierre-sprint5.md`.

Validación realizada:

- Baseline: **3.159/3.159** pruebas; demuestra que los casos hallados no estaban cubiertos.
- Tras reparar: **3.174/3.174**, cero fallos, canceladas u omitidas; **15 pruebas nuevas** y una expectativa existente corregida. Duración de suite: 62,77 s.
- Subconjunto afectado: **55/55**. Tras extraer el símbolo para evitar el ciclo, arquitectura y RPC afectados: **34/34**. `npm run typecheck` limpio en el estado final.
- Build y navegador: **3/3** estados en `.factory/shots/sprint5-review/report.json`, sin errores JS ni fallos; capturas revisadas. Generación con fixture y deshacer, vectorización real del worker (3 trazados), Unsplash con fixture a 360 px (2 columnas, 12 celdas).
- No se repitió inferencia U²-Netp real en esta revisión; la evidencia anterior sigue en `.factory/shots/sprint5-background/`. La carga acotada, el hash y los nuevos fallos temporales se cubren con pruebas del cliente.

Desviación respecto al modo rápido original: suite completa y revisión de concurrencia autorizadas por el último encargo; se añadió la guarda interna de lote necesaria para cerrar la carrera de commit. No cambia el protocolo público ni añade permisos. Quedan fuera de esta evidencia llamadas reales a proveedores de pago/Unsplash y entrega por un proceso de agente real; no se marca el sprint completo como entregado por estas pruebas.

### Continuación: pendientes técnicos de 5.2–5.4

Objetivo: cerrar los seis pendientes registrados en TASKS sin red, agentes ni documentos reales. Ejecución secuencial en este hilo.

Experiencia: abrir un id que apunta a un enlace o archivo especial se rechaza como documento inexistente; Código ofrece «Reintentar» cuando falla la carga de iconos. La booleana de propiedades conserva su control compacto y accesible. Los iconos exportados usan la variable con el modo efectivo, igual que su precarga. Sin cambios de formato del documento ni protocolo.

Estados y diseño: conservar carga/error/vacío del panel Código; reintentar vuelve a «Cargando iconos…». Botón de 28 px con tokens existentes, foco visible y movimiento reducido; switch compacto comparte pista y animación con Switch. No modificar estilos globales.

| Id | Rol | Qué | Archivos propios | Depende de |
|---|---|---|---|---|
| C7 | security | Abrir solo documentos regulares, sin seguir enlaces, con límite antes/durante lectura | `src/server/storage/documents.ts`, `tests/server/storage/documents.test.ts` | — |
| C8 | ui | Reutilizar análisis de ciclos durante una exportación | `src/core/model/componentProps.ts`, `src/core/export/reactProps.ts`, `src/core/export/exportReact.ts`, pruebas espejo de propiedades/exportación | — |
| C9 | ui | Variables de iconos y avisos sobre el estado final del lote | `src/core/render/iconRefs.ts`, `src/core/export/exportHtml.ts`, `src/core/export/exportReact.ts`, `src/core/operations/ops.ts`, pruebas de iconRefs/iconSets/ops | C8 |
| C10 | ui | Switch compacto compartido y reintento explícito de iconos | `src/editor/ui/fields.tsx`, `src/editor/features/inspector/ComponentPropsSection.tsx`, `src/editor/features/code/CodePanel.tsx`, `scripts/ui-shots.ts` si requiere estado de regresión | — |
| C11 | security | Registrar resultados y pendientes realmente cerrados | `TASKS.md`, esta spec, `.claude/skills/jav-security/SKILL.md` | C7–C10 |

Aceptación: regresiones de enlaces/archivos excesivos, ciclos y exportación de variables; typecheck y suite verdes; capturas de Código y propiedades. No cerrar registros históricos de fábrica ni pruebas de proveedores reales. Preguntas abiertas: ninguna para estos seis arreglos.

### Resultado C7–C11

Los seis pendientes técnicos de 5.2–5.4 están corregidos localmente y así figuran en TASKS, sin atribuirles un commit. No se modificaron los dos registros BLOCKED de fábrica ni se cerró 5.5.

- Disco: lectura regular compartida por apertura normal y librerías, sin seguir enlaces, descriptor validado, modo no bloqueante y tope durante la lectura. Prueba con enlace, directorio y archivo que supera el tope configurado.
- Ciclos: `createSwapCycleCheck` guarda el índice de componentes, aristas consultadas y respuestas dentro de cada `Generator`. Un nuevo snapshot crea otro análisis. Regresión de ciclo transitivo y aislamiento entre exportaciones.
- Iconos: los borrados antes de finalizar el lote no generan avisos; exportación HTML, HTML + Tailwind y React resuelve `$var` con el modo efectivo. La precarga propaga esos mismos modos por ancestros e instancias. Prueba con las tres familias y modo alternativo.
- UI: `Switch compact` elimina la pista duplicada. Código ofrece «Reintentar», limpia el error e inicia una nueva precarga; no reintenta en bucle.

Archivos tocados en esta continuación:

- Dominio/exportación: `src/core/model/componentProps.ts`, `src/core/export/reactProps.ts`, `src/core/export/exportReact.ts`, `src/core/export/exportHtml.ts`, `src/core/render/iconRefs.ts`, `src/core/operations/ops.ts`.
- Servidor: `src/server/storage/documents.ts`.
- Editor: `src/editor/ui/fields.tsx`, `src/editor/features/inspector/ComponentPropsSection.tsx`, `src/editor/features/code/CodePanel.tsx`.
- Pruebas: `tests/server/storage/documents.test.ts`, `tests/core/model/componentProps.test.ts`, `tests/core/operations/ops.test.ts`, `tests/core/export/export.iconSets.test.ts`, `scripts/ui-shots.ts`.
- Documentación: `TASKS.md`, `.claude/skills/jav-security/SKILL.md` y esta spec.

Evidencia final:

- **76/76** pruebas específicas verdes.
- **3.178/3.178** suite completa, cero fallos/omitidas/canceladas; cuatro regresiones nuevas. Duración: 29,78 s.
- Typecheck y `git diff --check` limpios.
- Build y capturas revisadas: `.factory/shots/sprint5-pending/` (`code-icons-retry`, `variants-set-inspector`) y `.factory/shots/sprint5-pending-switch/` (`component-props-switch`), sin errores JS ni fallos finales. Reintento probado bloqueando y desbloqueando las descargas Material por CDP; el código vuelve a generarse. Switch probado con clic y tecla Espacio. El primer intento de esta última prueba carecía de foco porque el helper usa clic sintético; se corrigió el test enfocando el botón antes de enviar la tecla, sin cambiar el comportamiento del control.

Límites: sin red externa, proveedores reales, procesos de agentes, commits, staging, push ni escrituras en documentos del usuario. Los pendientes externos de 5.5 y el cierre administrativo de fábrica permanecen abiertos.

### Continuación 2026-11-04 · validación real A–D

Alcance autorizado: verificar proveedores configurados y un único proceso real de agente integrado, sin delegación, instalación de modelos, staging, commit ni cambios en documentos reales. A–C solo mediante adaptadores existentes; OpenAI requiere autorización concreta de gasto previa. No se reescriben contratos.

| Id | Rol | Trabajo y propiedad exclusiva | Dependencia |
|---|---|---|---|
| C12 | security | Entorno temporal, comprobación de configuración sin valores sensibles, harness y evidencia en `.factory/shots/sprint5-real-close/` | Contrato 034 |
| C13 | ui | Validar icono desde editor real, un proceso, placeholder, SVG editable y deshacer; capturas aisladas | C12 |
| C14 | security | Typecheck, suite final y registro en `TASKS.md` y esta spec | C12–C13 |

Ejecución secuencial en el hilo principal. Si se reproduce un defecto de producto, se asignarán aquí sus archivos y regresiones antes de editarlos. La evidencia histórica se conserva y no se atribuye a esta sesión.

### Resultado C12–C14 · 2026-11-04 (sin commit)

Rama verificada `sprint5/assets-ia`; cambios previos conservados. No se cambió código de producto ni pruebas del repositorio: no apareció un fallo nuevo de producto reproducible. Se modificaron únicamente esta spec y `TASKS.md`, además de crear evidencia/harness en `.factory/shots/sprint5-real-close/` (ignorado por Git).

| Validación | Tipo y resultado | Evidencia / bloqueo |
|---|---|---|
| A · Generador local | No ejecutada con proveedor real | `providers.json`: `JAV_IMAGE_LOCAL_URL` ausente; adaptador informa no configurado. No existe un origen configurado que sondear. No se escanearon puertos ni se instaló un generador. |
| B · OpenAI | No ejecutada con proveedor real | `JAV_OPENAI_API_KEY` ausente y sin límite de gasto aprobado. Cero peticiones de generación. El contrato preparado sigue siendo una imagen cuadrada 1024×1024, WebP, calidad medium, modelo por defecto `gpt-image-1`; cuando haya configuración debe solicitarse una única autorización concreta antes del POST, sin reintentos automáticos. |
| C · Unsplash | No ejecutada con proveedor real | `UNSPLASH_ACCESS_KEY` ausente. Cero búsquedas/inserciones reales. Miniaturas, atribución, notificación de descarga y cambio de contexto reales quedan pendientes; cobertura con fixtures separada. |
| D · Icono | Real, correcto | `icon-real.json` y cuatro PNG `icon-{before,placeholder,result,undone}.png`. Un proceso real Codex, modelo `gpt-6-luna`, esfuerzo low, autenticación ChatGPT; no CLI falso ni llamada manual a importSvg. |

Comprobación de configuración: solo presencia/ausencia del entorno y archivos `.env`, `.env.local`, `.env.development` del repo y `~/.jav-design/.env` (ausentes), y referencias a los tres nombres de configuración en los archivos de inicio de zsh comprobados (ninguna). No se imprimieron valores sensibles. `readAssetConfig` y `createAssetProviders.status` confirman los tres proveedores no disponibles. Esto describe la configuración accesible a esta sesión, no prueba ausencia de servicios en toda la máquina.

D se ejecutó desde el diálogo del editor conectado al servidor temporal (4921), sobre documento sintético vacío y una conversación temporal con permisos design, assets=false, export=false y remoteImages=false; sin plan ni crítica. El servidor construyó el encargo delimitado con `jobId=a8879574612f0`. El agente entregó por el flujo integrado de SVG y apareció un único frame `q8gb1d`, 24×24, con dos hijos path; documento `validacion-sintetica-sprint-5`, página `page-1`, posición (0,0), coincidentes con el trabajo. Placeholder presente durante el encargo y ausente al finalizar. Un undo por RPC quitó todo el icono. No se cambió el contexto durante este intento real. Las pruebas locales de `svgRpc.icon` y `jobs` cubren firma ajena, entrega duplicada, cancelación bajo el candado y entrega caducada/tardía; están verdes en la suite final.

El harness tuvo un intento preparatorio sin lanzar agente: detectó que no había seleccionado la conversación temporal y se detuvo antes de enviar. Se corrigió el selector del harness y se lanzó **un solo proceso** real. Los seis pasos de herramientas acabaron done; el resumen JSON conserva estados pero omitió sus nombres por usar `name` en vez de `tool`, por lo que no constituye un transcript nominal de herramientas. La evidencia del recorrido es el encargo/jobId, la inserción real bajo ese trabajo, el resultado vectorial y las capturas; no se volvió a llamar al modelo para enriquecer el reporte.

Consumo del stream del hilo: inputTokens=27.092, cachedTokens=27.008, outputTokens=430; duración del flujo 18.781 ms. Son cifras reportadas por Codex, sin precio ni coste monetario informado. No se estima USD. Generaciones OpenAI/local y búsquedas/inserciones Unsplash reales: cero.

Validación final actual:

- `npm run typecheck`: exit 0 (`typecheck.log`).
- `npm test`: **3.178/3.178**, cero fallos/canceladas/omitidas, **24.798,624458 ms** (`tests.log`), una sola ejecución completa sobre el código final.
- `ui-shots --states assets-dialog-empty,assets-icon-dialog,assets-hostile,assets-agent --port 4917`: build correcto, **4/4 estados**, cero errores JS y fallos (`local-ui/report.json`). Proveedores y CLI de estos estados son fixtures; no acreditan A–C ni D real. Las cuatro capturas fueron inspeccionadas visualmente.
- Cuatro capturas adicionales del intento real D inspeccionadas: formulario, placeholder, resultado con capas editables y undo. Total **8 PNG** de esta sesión. El icono a zoom 60 % es pequeño; los datos estructurados verifican su geometría.
- `git diff --check`: limpio. `git status --short documents`: vacío. Puertos propios 4917, 4921 y 5917 sin listeners al terminar.
- Directorio temporal de D, perfil Chrome, copia privada de autenticación, historial, adjuntos y configuración eliminados. Servidor y navegador propios detenidos; no se tocaron procesos ajenos. Ui-shots usa copias temporales de documentos existentes según su implementación; no escribe los originales. El agente real solo vio el documento sintético.

Corrección documental administrativa: los eventos finales de `20261103-133112-c56a` son CANCEL_REQUESTED (98) → CANCELLED (99), y de `20261103-171503-a4c9` son CANCEL_REQUESTED (53) → CANCELLED (54), ambos del 2026-11-03. `factory status` confirmó CANCELLED (reportes `factory-031.txt`, `factory-032.txt`). TASKS estaba desactualizado. No corresponde ejecutar `grant` para cerrar un trabajo cancelado; no se proporciona un comando que fuerce su estado. No se mutó ningún registro ni se acreditó una entrega de fábrica.

Queda exactamente: configurar un servidor local compatible para A; disponer de `JAV_OPENAI_API_KEY` y aprobar gasto concreto para B; disponer de `UNSPLASH_ACCESS_KEY` para C. Con ello se podrán ejecutar los recorridos reales restantes, incluida la comprobación de destino durante descarga de stock. D y las validaciones independientes están cerradas localmente. Sin staging, commit, push, merge, despliegue, modelos instalados ni secretos en los reportes. Sprint 5 permanece sin cierre completo por A–C.

### Continuación C15 · Unsplash real con clave disponible

2026-11-04: el usuario guardó la Access Key en configuración privada y solicita continuar los pendientes. Propiedad de esta tarea secuencial: harness/reportes `.factory/shots/sprint5-unsplash-real/`, esta spec y `TASKS.md`. Reutilizar adaptadores sin cambios, una búsqueda y una inserción reales desde editor temporal; observar únicamente host/ruta sin query y estado HTTP para acreditar notificación de descarga sin secretos. Comprobar miniaturas, atribución, adjunto, destino y undo. No repetir el proceso real de agente ni gastar en OpenAI; no reiniciar instancias ajenas. Si aparece un defecto, asignar aquí sus archivos antes de repararlo.

### Resultado C15 · validación parcial real de Unsplash

Una búsqueda real con consulta sintética y una inserción, sin repetir peticiones. La clave privada fue aceptada: tres llamadas a api.unsplash.com con HTTP 200 (búsqueda, detalle, notificación de descarga), doce miniaturas y una descarga final de images.unsplash.com, todas HTTP 200. Evidencia `stock-real.json`, `network.jsonl`, `stock-results.png` en `.factory/shots/sprint5-unsplash-real/`. Observador de transporte solo registra host, ruta sin query y estado; no altera respuestas ni captura secretos/cabeceras.

Editor real temporal en 4923: 12 miniaturas decodificadas, enlaces de perfil construidos con UTM de Jav, target blank y noopener noreferrer; captura inspeccionada. Una foto 480×320, «Foto de Kalen Emsley en Unsplash», insertada en `unsplash-temporal/page-1`. Se cambió al documento temporal `otro-contexto-temporal` al recibir el trabajo stock; ese documento quedó vacío y la foto permaneció en el original. `assets:done` ok=true. Notificación `/photos/Bkci_8qcdvQ/download` HTTP 200. Sin coste monetario informado.

Límite descubierto en el harness: comprobaba que getNodes devolviera src attachment:, pero `rpc.batch` llama a `resolveAttachmentSources` y persiste data: por diseño. Por eso se detuvo en localAttachment antes de verificar desaparición visual, captura final y undo. No es defecto reproducido del producto. La imagen es una copia embebida JPEG, no hotlink; no se acredita con esta ejecución la inspección del archivo de adjunto temporal. Se eliminó el contenido base64 del reporte, conservando solo tipo/tamaño y metadatos; no se publicó la clave. No se repitió ninguna búsqueda o inserción real para conservar el límite del encargo. Una primera ejecución del harness falló por sintaxis antes de iniciar procesos/peticiones.

C permanece parcialmente pendiente: captura del resultado y undo real. Para completar hace falta una nueva inserción autorizada con el harness corregido; los temporales anteriores ya se eliminaron. A/B continúan bloqueados como antes. Ningún agente lanzado, ningún modelo instalado, documentos reales intactos y procesos propios detenidos. Sin cambios de código de producto ni pruebas: no se repite la suite 3.178/3.178 ni typecheck del cierre anterior, que siguen siendo evidencia de aquel estado. `git diff --check` limpio. Archivos de esta continuación: TASKS.md, spec 035 y evidencia/harness ignorados por Git.

### C16 · Ajuste de alcance y cierre de Unsplash

El usuario excluye OpenAI del cierre y solicita completar Unsplash si está listo. Se interpreta como autorización para una comprobación final acotada con una búsqueda y una inserción adicionales, necesarias porque el entorno anterior fue eliminado. Propiedad: TASKS.md, esta spec y `.factory/shots/sprint5-unsplash-final/`. Corregir solo el harness para verificar data: y la copia en adjuntos, captura final y undo; sin cambios de producto ni nuevas llamadas a agentes/OpenAI. La integración opcional OpenAI permanece implementada y su validación real queda fuera de alcance, no aprobada.

### Resultado C16 · Unsplash listo; OpenAI fuera del cierre

Validación real final correcta: una búsqueda y una inserción adicionales desde el editor temporal, 12 miniaturas decodificadas y atribución enlazada; foto 480×320 de 203.030 bytes. Se comprobó igualdad de bytes entre imagen embebida y archivo del adjunto, destino `unsplash-temporal/page-1` aunque se abrió otro documento durante la descarga, placeholder retirado y un solo undo deja el documento vacío. Capturas de resultado y undo inspeccionadas. Notificación de descarga HTTP 200. Duración búsqueda/inserción/verificaciones: 2.490 ms. Reporte `stock-real.json`, tres PNG y `network.jsonl` en `.factory/shots/sprint5-unsplash-final/`. Ningún error de las 13 comprobaciones del harness.

El único arreglo fue al harness: aceptar data: tras la resolución del adjunto y comprobar los bytes en disco. No cambió código de producto; no se repiten typecheck ni suite del cierre anterior. Temporales y procesos propios eliminados, sin documentos reales ni secretos en reportes. En los dos intentos reales de C se hicieron en total dos búsquedas y dos inserciones: seis llamadas api.unsplash.com y 26 imágenes, todas HTTP 200; sin coste monetario informado.

TASKS marca Unsplash completado localmente, sin commit. Por decisión explícita del usuario OpenAI deja de ser requisito de cierre, conservando implementación opcional y sin presentarlo como validado. La clave de Unsplash está guardada en archivo privado y fue cargada solo en estos servidores temporales; la instancia habitual no se reinició ni se configuró automáticamente para cargarla. Queda únicamente A como validación funcional pendiente del Sprint 5: generador local real configurado. Los registros de fábrica siguen CANCELLED, sin entrega aprobada.

### C17 · Claves de proveedores en Ajustes (cambio de alcance, 2026-11-05)

El usuario pide un ajuste visible donde cada persona ponga sus propias claves en vez de variables internas, y deja las suyas vacías por ahora; eso no debe mantener abierto el Sprint 5. Se acepta el cambio de alcance: los proveedores (OpenAI, Unsplash, generador local) son credenciales opcionales y la validación real externa sin claves deja de ser requisito de cierre. El trabajo previo de 034/035 está en 0121c5f. El `~/.jav-design/private/assets.env` que se preparó sin integrar se sustituye por Ajustes y deja de leerse (no se leyó ni se tocó el archivo real de la persona).

Propiedad: `src/core/assets/settings.ts`, `src/server/assets/settings.ts`, `src/server/assets/providers.ts` (copy, `localOriginOf`, topes compartidos, `createLiveAssetProviders`), `src/server/main.ts`, `src/server/editor/messages.ts`, `src/editor/services/net.ts`, `src/editor/state/assetSettings.ts`, `src/editor/state/assets.ts`, `src/editor/features/assets/` (`ProviderSettingsDialog.tsx`, `providerSettingsModel.ts`, entradas y estados vacíos), `src/editor/app/TopBar.tsx`, sus pruebas espejo, `scripts/ui-shots.ts` (estados `assets-settings-*`; `JAV_PRIVATE_DIR` temporal en todos los servidores aislados, también `smoke-mcp`, `benchmark-renderer` y las pruebas que arrancan `main.ts`), README, AGENTS, skill `jav-security`, TASKS y la enmienda de la spec 034.

### Resultado C17 · cerrado localmente en c490419

- Pruebas primero: `tests/server/assets/settings.test.ts` y los casos nuevos de `messages.assets.test.ts`, `tests/editor/state/assets.test.ts` y `providerSettingsModel.test.ts` fallaron antes de implementar (módulos y mensajes inexistentes) y pasan después. Cubren: instalación sin claves válida y sin crear nada al leer; guardar crea carpeta 0700 y archivo 0600 sin temporales; recarga desde disco; vacío no borra; sustituir; borrar explícito; valores inválidos con texto fijo sin eco y sin escribir; archivo hostil (enlace simbólico, > 16 KiB, JSON roto, campos malos); escritura imposible con error saneado y estado intacto; carpeta privada enlazada rechazada; prioridad del entorno; cambios en vivo sin reiniciar con el trabajo en curso conservando su clave; WS campo a campo sin secretos en respuestas ni errores; editor sin claves en estado tras guardar, sin `localStorage` y borradores olvidados al cerrar; MCP, RPC y agentes sin acceso a los ajustes.
- `npm run typecheck` limpio; `npm test` **3.196/3.196**, cero fallos, omitidas o canceladas.
- `ui-shots` aislado (`--states assets-menu,assets-dialog-empty,assets-stock-nokey,assets-settings-empty,assets-settings-saved,assets-settings-invalid,assets-settings-env,assets-dialog-filled,assets-stock`): 9 capturas, sin errores de JavaScript ni expectativas fallidas. Proveedores falsos en 127.0.0.1 y clave falsa; ninguna petición real ni modelo instalado.
- No se valida ningún proveedor real nuevo: el generador local real (A) sigue sin probar y OpenAI sin validación real; Unsplash (C) e icono (D) conservan la evidencia histórica.
- Límite conocido: la shell de solo lectura de Codex en el chat puede leer archivos del usuario, incluido el de ajustes (igual que antes con cualquier archivo de la carpeta personal). Endurecerlo es otro cambio del lanzamiento de agentes.

Validación final del orquestador (2026-11-05): typecheck limpio, 3.196/3.196 pruebas, cero fallos/omitidas/canceladas; cuatro estados de Ajustes en `.factory/shots/20261105-184724/`, sin errores ni expectativas fallidas, capturas revisadas. Revisión de código completada (`asset-settings-final-s8ilww9s`); corregido su P2 de borrador durante guardado, con regresión observada antes del arreglo. También cubiertos el cierre durante guardado y los permisos de una carpeta privada preexistente. Sin proveedor real nuevo validado, sin push ni publicación.
