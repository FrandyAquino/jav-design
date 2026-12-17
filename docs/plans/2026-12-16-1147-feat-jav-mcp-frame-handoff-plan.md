---
title: Del frame de Jav al proyecto con MCP - Plan
type: feat
date: 2026-12-16
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Del frame de Jav al proyecto con MCP - Plan

## Goal Capsule

**Objetivo.** Una persona selecciona una pantalla en Jav Design y pide a Codex o Claude Code, también desde T3, que la implemente en su proyecto. Puede comprobar qué componentes del proyecto se usaron y dónde difiere el resultado del diseño.

**Medio.** Conexión desde Ajustes, una lectura coherente del frame, Code Connect, entrega de recursos y comparación automática del resultado renderizado (KTD1–KTD8).

**Primera demostración.** Elegir una tarjeta con un botón, abrir una sesión externa y pedir «Implementa el frame seleccionado». La sesión identifica esa tarjeta, produce React y CSS compilables y muestra la referencia visual. Después se demuestra la sustitución por el botón real del proyecto y la detección de una diferencia deliberada.

**Entrega.** Una integración en ocho unidades, con una sola PR propuesta. Quien integra reúne las evidencias por cliente y plataforma. La publicación y los cambios en configuraciones personales quedan sujetos a autorización separada. Rigen las instrucciones del proyecto, las reglas de seguridad de `AGENTS.md` y los contratos de área. Si cambia el destino durante una lectura, se descarta el resultado afectado.

---

## Product Contract

### Summary

Desde Ajustes se conecta el cliente que trabaja en el repositorio de destino. El agente recibe el diseño seleccionado, adapta la pantalla a los componentes existentes y devuelve un informe por ancho con las diferencias que requieren atención.

### Problem Frame

La revisión local del 16 de diciembre de 2026 encontró Claude Code conectado por configuración de usuario. Codex CLI tenía sesión iniciada y carecía de la entrada `jav-design`. Tampoco se encontró esa entrada en el entorno de T3 ni en el proyecto consultado. El chat integrado ya inyecta el MCP al iniciar cada turno de Codex o Claude.

El editor conectado devolvió seis frames raíz y una selección vacía. Un frame consultado por ID, de 1280 px y altura automática, produjo HTML y React con tema que compiló con TypeScript estricto y Vite. La captura terminó agotando el plazo de 20 s del editor. La causa sigue abierta. La selección se probó aparte en un documento temporal. Quedan por demostrar el recorrido desde la selección real y la fidelidad del resultado dentro de un proyecto.

### Requirements

**Conexión**

- R1. Desde Ajustes, la persona puede iniciar con una acción la conexión de Codex CLI, Claude Code o T3 y ver qué alcance tendrá.
- R2. El estado distingue instalación, registro y comunicación verificada con la instancia correcta. Repetir la conexión o desconectarla preserva configuraciones ajenas.

**Contexto**

- R3. `jav_get_design_context` entrega en una llamada el frame seleccionado, sus capas, tokens usados, componentes, medidas, referencia visual y código permitido. También admite un destino explícito.
- R4. Si falta la selección o hay varios destinos posibles, se informa qué elegir antes de generar código.
- R5. El agente distingue una captura válida, información parcial y un diseño que cambió durante la consulta. Puede continuar con la parte válida si solo falla la imagen.

**Implementación y comprobación**

- R6. El agente identifica componentes compatibles del repositorio y reutiliza los que puede resolver sin ambigüedad. Explica las sustituciones omitidas.
- R7. La integración conserva los estilos, recursos y perfiles de pantalla definidos en Jav. Señala las adaptaciones inferidas.
- R8. La comparación automática muestra diferencias globales y por región contra el resultado que ejecuta el proyecto. Indica los anchos que quedaron sin verificar.
- R9. La función respeta los permisos de cada turno y del proyecto de destino. Conectar un cliente no amplía los permisos del chat integrado.

### Actors and key flows

- A1. La persona elige cliente, proyecto y frame. Controla los vínculos permanentes del documento.
- A2. El agente externo trabaja con los permisos del repositorio abierto en su cliente.
- A3. Jav Design custodia el documento y produce la referencia. El agente interno mantiene las restricciones de su turno.
- F1. A1 conecta un cliente, abre una sesión nueva y comprueba desde ella el documento, la página y el frame vigentes (R1–R4).
- F2. A2 obtiene el contexto de A3, resuelve componentes en su proyecto y compila la pantalla en la ruta solicitada (R3, R6, R7, R9).
- F3. A2 compara esa ruta con la misma revisión de A3. A1 puede corregir una región y volver a comprobarla (R5, R8).

### Scope Boundaries

Se cubren el exportador React con Tailwind v4, la alternativa HTML existente y la entrega local a un repositorio autorizado. La persona puede seguir usando las herramientas granulares y el chat actual.

Quedan fuera la inferencia de reglas de negocio, la creación de servicios de datos, la publicación y la ejecución de código del repositorio dentro de Jav. No se agrega un observador permanente del disco. La detección bajo demanda evita indexar proyectos ajenos. Reconsiderar un índice solo si las mediciones de proyectos grandes lo justifican.

---

## Planning Contract

### Assumptions

- Se propone validar primero macOS con Electron empaquetado y el entorno de desarrollo. Windows y Linux conservan sus rutas actuales y requieren evidencia nativa propia antes de anunciar soporte de instalación automática.
- La acción inicial en T3 puede necesitar confirmación dentro del host. La capacidad de invocar directamente su registro desde Electron sigue sin demostrar. Hasta acreditarla, T3 se presenta como «Conexión asistida».
- El primer proyecto de aceptación será un repositorio React y TypeScript desechable, con un botón, una tarjeta y una pantalla adaptable. Las rutas y los límites nuevos de este plan son propuestas de implementación.

### High-Level Technical Design

```mermaid
flowchart TB
  S[Ajustes de Jav] --> D[Proceso principal de Electron]
  D --> C[Registro de Codex o Claude]
  S --> T[Alta autorizada en T3]
  C --> M[MCP local por stdio]
  T --> M
  M --> J[RPC local de Jav]
  J --> V[Documento y contexto de ventana]
  J --> E[Editor que renderiza la referencia]
  M --> A[Agente externo]
  A --> R[Proyecto de destino]
  R --> P[Captura del resultado]
  P --> Q[Comparador local]
  E -->|Referencia versionada| Q
```

**Alta y prueba de conexión**

```mermaid
stateDiagram-v2
  [*] --> SinRegistro
  SinRegistro --> Registrado: alta y relectura
  SinRegistro --> Conflicto: nombre ocupado
  Registrado --> Verificado: lectura desde cliente
  Registrado --> Pendiente: app cerrada o sesion antigua
  Verificado --> Pendiente: cambia instancia o registro
  Pendiente --> Verificado: nueva prueba
  Verificado --> SinRegistro: retirar entrada propia
  Conflicto --> Registrado: comprobar entrada existente
```

**Lectura y vigencia**

```mermaid
sequenceDiagram
  participant A as Agente
  participant J as Jav
  participant E as Editor elegido
  A->>J: Seleccion o identificadores explicitos
  J->>J: Fijar destino, permisos y revision
  J->>E: Capturar la misma revision
  E-->>J: Imagen y recibo o error
  J->>J: Revalidar antes de responder
  J-->>A: Contexto completo, parcial o rechazado
  A->>J: Revalidar antes de integrar y comparar
```

**Reglas de resolución del destino**

| Entrada | Resultado |
|---|---|
| Documento, página e ID explícitos | Comprobar pertenencia e identidad, incluso con IDs repetidos en otros documentos |
| Un frame seleccionado | Usar exactamente ese frame, aunque sea anidado |
| Solo una capa hija | Ofrecer los frames antecesores con ID y nombre, sin ampliar silenciosamente |
| Varios objetos o ventanas candidatas | Devolver opciones acotadas y pedir un destino explícito |
| Sin selección o solo Inicio | Solicitar abrir el editor y seleccionar un frame, o usar un ID explícito |
| Selección, documento o revisión caducados | Rechazar el contexto obsoleto y solicitar una lectura nueva |

**Contenido según permiso**

| Consumidor | Estructura e imagen | Código en la respuesta | Escritura en el destino |
|---|---|---|---|
| Cliente externo conectado para implementar | Sí | Sí | Según permisos del cliente externo |
| Chat en Solo lectura | Sí | Omitido | Ninguna |
| Chat en Editar | Sí | Omitido | Ninguna |
| Chat con Acceso completo | Sí | Sí | Solo exportaciones existentes en su directorio aislado |
| Plan o Crítico | Sí | Omitido | Ninguna |
| Grupo o equipo | Solo dentro de su alcance | Según permiso efectivo del turno | Sin ampliar su zona ni sus herramientas |

### Key Technical Decisions

- KTD1. **Registro por cliente y por instancia** (R1, R2). Usar las operaciones de alta, consulta y retirada de las CLI instaladas. En T3 usar exclusivamente `t3_mcp_servers_read` y `t3_mcp_server_update` desde el host autorizado, con proyecto o entorno explícito. No editar archivos de configuración por sustitución de texto. Diferenciar una entrada equivalente preexistente de una creada por Jav mediante un recibo privado con cliente, alcance y huella de configuración sin secretos.
- KTD2. **Lanzador local estable** (R2). Reutilizar el ejecutable de Electron con `ELECTRON_RUN_AS_NODE` y el recurso `server/mcp.mjs` en distribución. En desarrollo conservar `tsx` y el punto de entrada de fuentes. La conexión gestionada resuelve un descriptor privado por perfil con puerto vigente, identidad de instancia y versión de protocolo. Comprobarlo en el RPC antes de atender la petición y tras reconectar. Rechazar discrepancias. Desactivar el autoarranque en esta ruta para impedir abrir otro almacén. Mantener el contrato del MCP manual y el puerto inyectado por el chat.
- KTD3. **Una lectura estable** (R3–R5). El servidor elige la ventana por el contexto del turno o por una selección vigente inequívoca. El editor comunica estado de Inicio, página, selección y generación por socket. En una sección breve bajo el candado del documento, fijar instancia, documento, página, frame, revisión de `DocStore` y huella canónica. Liberar antes de esperar al editor. Revalidar al concluir y en continuaciones mediante una referencia opaca con caducidad. La secuencia de sincronización WS no sustituye a `headRevision`.
- KTD4. **Permisos comprobados en el servidor** (R3, R9). Registrar la lectura en el catálogo y separar internamente la generación de código. Para chat, comprobar el turno vivo, sus herramientas efectivas y su ámbito en el servidor antes de generar código. Denegar esa parte si la identidad es ambigua, expiró o falta permiso. Nunca aceptar privilegios del JSON. Las solicitudes del nuevo acceso externo para implementar se limitan a lectura y código en memoria. Conservar los registros externos previos que ofrecen más operaciones y mostrar su alcance.
- KTD5. **El proyecto se inspecciona desde el cliente externo** (R6). El agente usa el repositorio que ya tiene autorizado. Identifica módulos y props de forma estática y contrasta símbolos, tipos, variantes y slots. Un vínculo explícito válido prevalece. Una coincidencia única compatible se puede usar en el código local. Una coincidencia solo por nombre queda como sugerencia. Persistir un vínculo requiere confirmación en el panel Dev con `expectedCodeConnect`. El servidor de Jav nunca recorre rutas proporcionadas por el agente.
- KTD6. **Referencia independiente del código** (R5, R7, R8). Capturar el frame con el renderizador de Jav a escala conocida, en un montaje aislado del editor para cada ancho aplicable. La comparación usa el componente integrado en la aplicación de destino. Reutilizar el exportador para ambos lados ocultaría errores del propio exportador. Vincular el resultado a revisión, frame, perfil, tema, dimensiones CSS, escala, recursos y versión de la compilación de destino.
- KTD7. **Comparación local reproducible** (R8, R9). El agente externo obtiene una captura del elemento de destino mediante el navegador o arnés ya autorizado en el proyecto. La utilidad local de Jav recupera la referencia con el identificador de KTD3 y procesa el PNG del proyecto sin mandarlo al modelo. El servidor MCP no recibe rutas, comandos ni URLs para ejecutar. Una nueva lectura invalida el informe si el diseño cambió. Distinguir el resultado de comparación de la verificación interna de entregas de agentes descrita en `docs/agents/delivery-verification.md`.

- KTD8. **Entrega de recursos al proyecto** (R7, R9). Separar el manifiesto que recibe el agente de la exportación de archivos que autoriza la persona. La utilidad local de Jav presenta el destino y los recursos necesarios. Con permiso de exportación vigente, materializa los archivos en una carpeta nueva del proyecto autorizado. Comprueba la referencia de KTD3 antes de iniciar y antes de publicar la carpeta. La respuesta MCP, la salida de la CLI y los registros nunca incluyen datos binarios de fuentes. El permiso de lectura del contexto por sí solo no permite exportar archivos.

### Design context

Contrato propuesto de `jav_get_design_context` v1. La llamada normal devuelve todo lo permitido que quepa en una respuesta. Se puede solicitar solo estructura, elegir React o HTML y continuar una sección grande con la identidad original.

| Parte | Regla de entrega |
|---|---|
| Identidad | Versión del contrato, referencia de contexto, documento, página, frame, revisión y perfil |
| Estructura | Árbol con límites, layout, medidas declaradas y medidas renderizadas por separado, instancias y overrides |
| Estilos y recursos | Tokens utilizados y dependencias de alias, modos efectivos y tipografías. Manifiesto de KTD8 con identificador opaco, tipo, tamaño, huella y nombre relativo seguro por recurso |
| Componentes | Origen, propietario de variantes, props, slots, vínculos y motivos de incompatibilidad |
| Código | TSX y CSS complementario o HTML, dependencias y avisos. Sin rutas de escritura ni recursos binarios incrustados en el texto |
| Referencia | Un bloque de imagen MCP y metadatos de escala, procedencia, advertencias y revisión confirmada |
| Continuación | Secciones incluidas, omitidas por permiso, pendientes por tamaño o fallidas, con siguiente cursor cuando proceda |

Presupuesto inicial propuesto de 64 KiB de JSON UTF-8 y una imagen de hasta 4 MiB en base64, respetando límites menores del cliente. La vista previa conserva el máximo actual de 1568 px por lado. Validar el tamaño serializado, devolver secciones completas o fragmentos numerados con huella y nunca cortar JSON arbitrariamente. La continuidad del código y del CSS debe poder comprobarse al recomponerlos. El límite de vista previa no sirve para acreditar una comparación a resolución completa.

### Stages

| Entrega | Unidades | Resultado visible |
|---|---|---|
| 1. Identidad y captura | U1 | El editor correcto responde o explica por qué no puede hacerlo |
| 2. Contexto y conexión | U2–U4 | Primera demostración desde cliente externo con React y CSS |
| 3. Integración | U5 | La tarjeta usa un componente real del proyecto |
| 4. Verificación | U6–U7 | Se localiza una diferencia deliberada y se comprueba su corrección |
| 5. Aceptación | U8 | Evidencia por cliente, distribución y plataforma |

U2 y U3 pueden avanzar en paralelo con un único responsable de integrar los cambios en `src/server/main.ts` y `src/server/mcp.ts`. U6 puede empezar cuando se estabilice U2. Revisar los cambios concurrentes en Inicio, el servidor y el empaquetado antes de tocar archivos compartidos. La base observada fue `485ce76b` con trabajo local en curso.

---

## Implementation Units

Las rutas marcadas con **+** son propuestas. Las demás señalan puntos de integración existentes.

### U1. Aislar el fallo de captura y fijar la ventana

**Objetivo y alcance.** R3–R5. Primera unidad, sin dependencias. Reproducir el plazo agotado antes de modificar el comportamiento.

**Archivos.** `src/server/editor/hub.ts`, `src/server/editor/messages.ts`, `src/core/editorProtocol.ts`, `src/server/api/rpc.ts`, `src/editor/app/App.tsx`, `src/editor/services/net.ts`, `src/editor/services/captureRequest.ts` y `src/editor/services/screenshot.ts`.

**Enfoque.** Medir por solicitud la elección del editor, cola, espera de hash, doble cuadro de animación, fuentes, rasterización, codificación y respuesta. Registrar tiempos y códigos sin contenido. El puente hoy elige el último socket y el servidor espera 20 s o 120 s en páginas de más de 10 000 nodos. Comprobar qué etapa se atasca. Aplicar KTD3 y propagar cancelación hasta liberar cola y recursos. Mantener la reserva canónica de S1 solo para fallos compatibles. Aumentar el plazo sin identificar la etapa dejaría el fallo abierto.

**Pruebas.** **+** `tests/server/editor/hub.capture.test.ts` comprueba enrutamiento. `tests/editor/services/captureRequest.test.ts` y `tests/editor/services/screenshot.test.ts` cubren cancelación. La suspensión real exige Electron.

- Dos ventanas con selecciones distintas, una en Inicio y una desconexión entre envío y respuesta. Ninguna imagen proviene de la ventana equivocada.
- Documento con altura automática, página grande, editor oculto y fuentes retrasadas. Se conoce la etapa y el resultado de cada solicitud.
- Editar durante la captura, cancelar y pedir una segunda captura. La primera pierde vigencia y la segunda puede terminar.

**Salida.** Demostrar una captura vigente del caso de 1280 px en una copia aislada o equivalente documentado. Entregar la causa reproducida, los tiempos antes y después y la prueba de regresión. Si la falla original sigue sin explicarse, dejarla abierta y separar el resultado de la reproducción equivalente.

### U2. Entregar el contexto del frame en una llamada

**Objetivo y dependencia.** R3–R5, R7, R9. Requiere U1 para la referencia visual.

**Archivos.** `src/core/agents/tools.ts`, `src/core/agents/toolLimits.ts`, `src/core/agents/settings.ts`, `src/server/agents/runner.ts`, `src/server/main.ts`, `src/server/http/router.ts`, `src/server/api/rpc.ts`, **+** `src/server/api/designContext.ts`, **+** `src/core/handoff/designContext.ts` y `src/server/mcp.ts`.

**Enfoque.** Implementar el contrato v1 con KTD3, KTD4 y el manifiesto de KTD8. Compartir los lectores de nodos, el resolvedor de iconos y los generadores de `src/core/export/` sobre el mismo snapshot. Filtrar el tema y los recursos antes de serializar. Reutilizar `omitFontData`, validar la firma con `signatureForms` y hacer llegar la desconexión HTTP a la captura. Tratar una imagen sin recibo como no verificada. Conservar la ruta de captura y auditoría exigida por los equipos.

**Pruebas.** **+** `tests/server/api/designContext.test.ts` para revisión y permisos, **+** `tests/server/mcp.designContext.test.ts` para transporte real, `tests/server/mcp.catalog.test.ts`, `tests/server/mcp.annotations.test.ts` y `tests/server/agents/api/mcpTools.test.ts` para catálogo y límites. La compilación se comprueba aparte.

- Selección única, hija, múltiple, vacía, ID de otra página y documento cambiado. Aplicar la tabla de resolución.
- Crítico, plan, Editar, Acceso completo, equipo, proveedor API y externo. Forzar petición de código con permiso insuficiente y comprobar que el servidor lo omite.
- Captura agotada con código disponible, revisión cambiada con imagen tardía y cursor caducado. Solo el primer caso admite contenido parcial utilizable.
- Probar alias, modo oscuro, instancia modificada, imágenes grandes y fuente propia. Reensamblar TSX y CSS sin filtrar binarios ni romper JSON.
- Verificar que el manifiesto incluye imágenes de relleno y fuentes usadas en los perfiles de la selección, excluye recursos de otras pantallas y señala los ausentes.

**Salida.** El mismo frame pequeño llega por stdio en una llamada y compila con su CSS. Los casos grandes declaran qué falta y permiten recuperarlo sin mezclar revisiones.

### U3. Registrar el MCP de la instancia elegida

**Objetivo y dependencia.** R1, R2, R9. Independiente de U1. Acordar con U2 la identidad que viaja en cada solicitud.

**Archivos.** `desktop/main.ts`, **+** `desktop/mcpRegistration.ts`, `src/server/desktopIpc.ts`, `src/server/main.ts`, `src/server/mcp.ts`, `src/server/http/router.ts`, `scripts/build-desktop.ts` y `scripts/desktop-config.ts`.

**Enfoque.** Aplicar KTD1, KTD2 y el perfil externo de KTD4. Electron resuelve binarios confiables y ejecuta argumentos cerrados sin shell. El registro queda reservado a la persona. Usar el canal privado del proceso hijo y confirmación nativa del alcance. Excluir de MCP y de RPC público toda operación de configuración. El descriptor privado se reemplaza de forma atómica y solo su dueño vigente puede retirarlo. Si dos instancias reclaman el mismo perfil, pedir una elección explícita. Una sesión abierta contra la anterior debe reconectar.

**Pruebas.** **+** `tests/desktop/mcpRegistration.test.ts` y **+** `tests/server/mcp.instance.test.ts` comprueban adaptadores y aislamiento. `scripts/smoke-desktop-packaged.ts` debe probar el binario instalado sin depender del repositorio.

- Puerto 4573 ocupado, segunda instancia, reinicio con otro puerto y cierre tardío de la primera. Solo responde el destino autorizado.
- Ruta con espacios, CLI inexistente, instalación anterior idéntica, nombre ocupado con otro comando y configuración modificada después del alta. Ningún registro ajeno se reemplaza o elimina.
- Cancelar el consentimiento o interrumpir la CLI después de guardar. Releer el estado antes de ofrecer reintento y no duplicar entradas.

**Salida.** Registrar, comprobar y retirar en perfiles temporales de Codex y Claude. Acreditar paridad entre fuentes y paquete con la app abierta. Con la app cerrada, la entrada administrada informa cómo abrirla.

### U4. Conectar y comprobar desde Ajustes

**Objetivo y dependencias.** R1–R4, R9. Requiere U2 y U3.

**Archivos.** `src/editor/features/settings/GeneralSettingsBody.tsx`, **+** `src/editor/features/settings/McpConnections.tsx`, **+** `src/editor/state/mcpConnections.ts`, `src/editor/services/net.ts`, `src/server/editor/messages.ts` y `src/core/editorProtocol.ts`.

**Enfoque.** Añadir «Conexiones MCP» sin ocupar otro botón en la cabecera. Cada cliente muestra alcance, acción principal, error recuperable y última comprobación. Separar «Registrado» de «Verificado» mediante una prueba de lectura iniciada en la sesión del cliente. Correlacionar el resultado con un desafío breve, de un uso, ligado a la instancia y al registro. Mostrar aparte si el editor puede capturar.

Para T3, comprobar primero si el host ofrece una entrada autorizada desde Electron. Si existe, ofrecer el alta directa y releer su alcance. Si falta, preparar con una acción una solicitud para T3 con nombre, ejecutable, argumentos y alcance. La persona la entrega al host que aplica KTD1. Mostrar «Pendiente en T3» hasta comprobarla. Aplicar el mismo principio de asistencia en el editor web sin puente nativo.

**Pruebas.** **+** `tests/editor/state/mcpConnections.test.ts` y `tests/server/editor/messages.test.ts` cubren estados y autorizaciones. `scripts/ui-shots.ts` comprueba la presentación. La compatibilidad del host se confirma por separado.

- CLI ausente, registro sin sesión nueva, editor desconectado y lectura válida sin captura. Cada caso tiene una acción distinta.
- T3 sin puente, denegación, proyecto equivocado y respuesta tardía de una sesión anterior. Ninguno muestra una conexión verificada.
- Un cliente intenta gestionar conexiones por MCP o desde una ventana sin autorización nativa. La configuración permanece intacta.
- Recorrer con teclado el panel en temas claro y oscuro, con movimiento reducido y textos largos.

**Salida.** Una sesión de cada cliente recupera la tarjeta elegida. Documentar qué clientes admiten alta directa y cuáles requieren un paso en el host. La asistencia en T3 no acredita el objetivo de un clic.

### U5. Reutilizar componentes del proyecto

**Objetivo y dependencia.** R6, R7, R9. Requiere U2. La demostración completa usa U4.

**Archivos.** `skills/jav-design/SKILL.md`, `src/core/model/codeConnect.ts`, `src/core/export/reactCodeConnect.ts`, `src/core/export/exportReact.ts`, **+** `src/core/handoff/componentMatch.ts`, `src/editor/features/handoff/CodeConnectSection.tsx`, `src/server/cli/main.ts`, `src/server/cli/args.ts`, **+** `src/server/cli/componentInventory.ts` y **+** `src/server/cli/handoffAssets.ts`.

**Enfoque.** Añadir a la CLI de Jav una consulta local que el agente externo pueda ejecutar dentro del proyecto autorizado. Recorrer solo fuentes admitidas con límites de archivos, bytes y tiempo. Resolver exports, reexports, alias y tipos con análisis estático. No cargar plugins, scripts del proyecto, archivos de entorno ni dependencias nuevas. Rechazar escapadas por enlaces simbólicos y comprobar las rutas relativas a partir del archivo de destino.

Aplicar KTD5 a componentes reutilizables y conjuntos de variantes. Mantener el mapeo sugerido en memoria para esa exportación. Exponer el resultado al agente para que adapte los imports y props en el repositorio. En el panel Dev, conservar los controles de guardado, conflicto y deshacer. Mostrar la causa de cada reserva al render generado, incluidos temas, overrides y breakpoints incompatibles.

Para KTD8, reutilizar la validación de destinos de `src/server/storage/exports.ts` y la selección de fuentes de `src/server/export/embeddedFonts.ts`. Resolver solo los recursos del manifiesto mediante la exportación local, sin descargas implícitas. Verificar huellas y topes de bytes antes de vincular rutas relativas en TSX, HTML y CSS. Si falta autorización o un archivo, conservar el informe de recursos pendientes y suspender el veredicto visual de las regiones afectadas.

**Pruebas.** **+** `tests/server/cli/componentInventory.test.ts`, **+** `tests/core/handoff/componentMatch.test.ts` y `tests/core/export/codeConnect.test.ts` cubren inventario y decisión. **+** `tests/server/cli/handoffAssets.test.ts` comprueba aislamiento e integridad de los archivos. Extender `scripts/check-react-export.ts` para comprobar el import real.

- Un único botón con alias, variante y slot compatibles. La salida importa el botón del proyecto y compila sin duplicar su implementación.
- Dos botones homónimos, prop obligatoria ausente, export retirado o archivo externo al workspace. Se informa la incompatibilidad y se evita un import inventado.
- Cambiar el mapeo en paralelo y luego aceptar una propuesta vieja. El lote falla sin pisar el vínculo nuevo.
- Exportar una imagen y una fuente variable a un proyecto temporal. Reabrir el resultado sin red ni servidor de Jav y comprobar imagen, glifos y pesos. Verificar que el agente recibió solo el manifiesto y el resultado.
- Cambiar la revisión, retirar el permiso o sustituir el destino por un enlace simbólico durante la preparación. Descartar los temporales sin publicar una carpeta parcial ni sobrescribir archivos.
- Solo HTML, sin CLI de inventario o sin permiso para inspeccionar. Conservar la salida visual disponible y declarar qué quedó sin cotejar.

**Salida.** El informe identifica qué se reutilizó, dónde y por qué. El componente resultante respeta el tema y las dependencias del proyecto. Sin confirmación en Jav, el documento conserva sus vínculos originales.

### U6. Capturar referencias por ancho

**Objetivo y dependencia.** R5, R7, R8. Requiere U1 y U2.

**Archivos.** `src/core/model/responsive.ts`, `src/editor/services/captureRequest.ts`, `src/editor/services/screenshot.ts`, **+** `src/editor/services/handoffCapture.ts`, `src/server/api/designContext.ts` y `src/server/editor/hub.ts`.

**Enfoque.** Aplicar KTD6 sin modificar el zoom, la selección ni la página de la persona. El ancho de perfil se fija antes del layout. Para el frame fijo, usar su caja real, incluida la altura resuelta. Para el adaptable, producir referencias independientes con el resolvedor de perfiles del editor. Reusar la preparación de fuentes, iconos e imágenes, la cancelación y los límites de rasterización. La utilidad local solicita una referencia de comparación por vez con el permiso de exportación. Si no se puede mantener la escala pactada dentro de los topes, devolver «Sin verificar».

**Pruebas.** **+** `tests/editor/services/handoffCapture.test.ts` para identidad y limpieza, `tests/core/export/responsive.test.ts` para perfiles y `scripts/check-responsive-export.ts` para CSS real. La inspección de píxeles corresponde a U7.

- Capturar a 390, 820 y 1280 px, y a ambos lados de 768 y 1024 px. Verificar el perfil aplicado, la cascada y el ancho efectivo.
- Un frame fijo sin variante móvil solo tiene referencia del tamaño diseñado. Etiquetar cualquier adaptación adicional como inferencia.
- Fuente sin cargar, escala reducida, capa recortada o cambio de documento. Distinguir una limitación real de un recorte intencional del diseño.
- Comparar el estado del editor antes y después de éxito, fallo y cancelación. No debe quedar un montaje oculto ni un cambio de selección.

**Salida.** Cada referencia tiene recibo verificable y dimensiones conocidas. La imagen pequeña de contexto nunca se amplía para pasar por una captura a 1×.

### U7. Comparar la pantalla integrada con Jav

**Objetivo y dependencias.** R5–R8. Requiere U5 y U6.

**Archivos.** `src/server/cli/main.ts`, `src/server/cli/args.ts`, **+** `src/server/cli/compareDesign.ts`, **+** `src/core/handoff/pixelDiff.ts`, `scripts/web-capture/pixelDiff.ts`, `scripts/web-capture/png.ts`, `scripts/build-cli.ts`, `scripts/build-desktop.ts` y `skills/jav-design/SKILL.md`.

**Enfoque.** Distribuir los comandos locales de inventario y comparación junto al MCP con una ruta comprobable desde el host. Mantener la CLI independiente. Extraer el cálculo puro de diferencias hacia `core` y conservar el adaptador de los bancos existentes. La decodificación y los límites de PNG pertenecen a Node. Recibir la imagen mediante una entrada local acotada y un manifiesto con tamaño, escala, tema, recorte, estado de recursos y huella del build o de sus fuentes.

El flujo del agente identifica la ruta y el selector en el proyecto autorizado, espera fuentes y datos estables, desactiva animaciones en la prueba y captura el elemento. La utilidad valida el manifiesto antes de comparar. Para cada ancho, devuelve JSON, zonas afectadas y un mapa visual local en una carpeta nueva. Una sesión sin navegador o sin autorización para ejecutar el proyecto termina con la comprobación pendiente. No se conserva una copia privada de la pantalla en registros del agente.

**Decisión por ancho**

| Condición | Resultado |
|---|---|
| Cambió el diseño o el build durante la prueba | Obsoleto, repetir con identidades actuales |
| Faltan recursos, referencia, región exigida por el arnés o datos de escala | Sin verificar |
| El perfil, tema o recorte solicitado difiere entre entradas | No comparable |
| El elemento real desborda, recorta o cambia de tamaño con entradas válidas | Diferencias con las cajas medidas |
| Se supera el presupuesto global o de una región | Diferencias con localización |
| Todas las comprobaciones exigidas pasan | Coincide dentro de tolerancia |

**Pruebas.** **+** `tests/core/handoff/pixelDiff.test.ts`, **+** `tests/server/cli/compareDesign.test.ts` y `tests/scripts/webCapture/pixelDiff.test.ts` cubren decisión y compatibilidad. **+** `scripts/check-design-handoff.ts` compara Jav con la aplicación de prueba compilada en un navegador aislado.

- Imagen idéntica frente a icono ausente, texto truncado, desplazamiento de 4 px e inversión de un patrón de cuadros. Cada defecto sembrado debe fallar aunque afecte pocos píxeles.
- PNG inválido, dimensiones excesivas o cancelación. Rechazar antes de reservar memoria excesiva y limpiar temporales.
- Corregir el botón, recompilar y repetir. El resultado actualizado identifica el nuevo build y la misma revisión del diseño.

**Salida.** Calibrar en capturas repetidas del mismo entorno y congelar los umbrales antes de evaluar cambios. Partir de la tolerancia por canal 16 del comparador existente. Exigir que los controles idénticos pasen y los defectos sembrados fallen. Si no se separan, mantener el veredicto pendiente. Para regiones críticas comprobar también texto y geometría. Un porcentaje global alto nunca anula un fallo regional.

### U8. Probar el recorrido completo y documentar la entrega

**Objetivo y dependencias.** R1–R9. Requiere U4, U5 y U7.

**Archivos.** `scripts/smoke-mcp.ts`, `scripts/check-design-handoff.ts`, `scripts/smoke-desktop-packaged.ts`, `README.md`, `AGENTS.md`, `skills/jav-design/SKILL.md`, `docs/sprints/agents-chat.md`, `docs/sprints/sprint-07-distribution.md`, `docs/sprints/sprint-10-responsive-site-code.md`, `docs/sprints/sprint-11-handoff.md` y `docs/sprints/performance.md`.

**Enfoque.** Preparar un proyecto de prueba con un botón real y un homónimo incompatible. Conservar los perfiles y directorios temporales de los bancos existentes. Documentar en español conexión, desconexión, alcance, recuperación de captura y comprobación por cliente. Actualizar cada contrato de área junto con la unidad que lo cambia. Al integrar, registrar en `TASKS.md` solo lo efectivamente terminado con su commit.

**Pruebas.** **+** `tests/server/mcp.handoff.test.ts` para stdio y `tests/server/api/deliveryEvidenceRpc.test.ts` para el contrato anterior. La aceptación de clientes necesita sesiones reales.

- F1 y F2 desde Codex CLI, Claude Code y T3 con cada proveedor disponible. Comparar documento, ID y revisión. Registrar el modo de alta real y comprobar qué componente se importó.
- F3 con referencia válida, defecto sembrado y corrección. Repetir tras editar el diseño y verificar que la evidencia anterior caduca.
- Repetir con el chat interno en Solo lectura y Acceso completo. Comprobar que el nuevo contexto no acredita por sí mismo una entrega ni concede escritura en el repositorio.
- Retirar la integración gestionada, reiniciar y comprobar el MCP manual anterior, `jav_get_state`, `jav_screenshot`, `jav_export_react` y `jav_export_html`.

**Salida.** Matriz de resultados reproducible, separando simulación, cliente real, modelo real, web y escritorio empaquetado. Cada limitación tiene una causa conocida o una investigación identificada.

---

## Verification Contract

| Prueba de la implementación | Qué demuestra | Criterio para cerrar |
|---|---|---|
| `npm run typecheck` y `npm test` | Tipos, arquitectura, permisos y regresiones | Ambas pasan en la integración final |
| `npm run build`, `npm run lint` y `scripts/check-bundle.ts` | Editor y coste de las nuevas funciones | Sin errores nuevos ni aumento de los topes |
| `scripts/smoke-mcp.ts` y `npm run cli:smoke` | Contratos reales con entornos aislados | Funcionan los clientes simulados sin llamadas a modelos |
| `scripts/check-react-export.ts` y `scripts/check-responsive-export.ts` | Compilación de TSX, tema, iconos y CSS adaptable | Funciona el proyecto de prueba con los imports esperados |
| `scripts/ui-shots.ts`, `scripts/qa-selection-raster.ts` y `scripts/qa-large-export.ts` | Ajustes y regresiones de captura | Inspeccionar estados, contenido y ruta de rasterización |
| `scripts/check-design-handoff.ts` propuesto | Recursos locales y comparación de la pantalla integrada | Reapertura sin red de U5, controles, defectos y caducidad de U7 y U8 |
| `npm run desktop:smoke` y prueba por cliente | Arranque empaquetado y conexión externa | Recibos de la instancia, revisión y alcance correctos |

**Evidencia.** Guardar resultados sintéticos por ejecución en `.factory/design-handoff/`, con versión de app, cliente, sistema, modo de alta, revisión, anchos, tiempos por etapa y motivo de fallos. Los bancos no utilizan sesiones reales ni consumen modelos. Separar las comprobaciones manuales autorizadas, con cuentas de prueba y coste acotado si se invocan proveedores. La revisión independiente de los cambios de código cubre permisos, concurrencia y privacidad antes del cierre.

**Retirada.** Desactivar la entrada administrada de la instancia afectada y conservar las herramientas previas. La desconexión se rige por KTD1. Los vínculos confirmados siguen siendo datos válidos de Code Connect. Una caída del comparador no debe impedir abrir, editar ni exportar el documento.

---

## Definition of Done

- U1–U4 demuestran F1 con una selección real, sin confundir sesiones, proyectos ni ventanas.
- U5 demuestra F2 con un componente existente y un caso de incompatibilidad explicado.
- U6–U7 demuestran F3 en los perfiles definidos y recuperan una comparación tras corregir un defecto.
- U8 publica en la documentación la matriz de evidencia y los límites pendientes. El alta directa en T3 queda abierta mientras solo exista el flujo asistido.
- La integración conserva los permisos de chat y las herramientas anteriores. Se eliminan pruebas exploratorias, credenciales, procesos y archivos temporales que no formen parte de la evidencia prevista.
