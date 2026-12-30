---
title: Product 14 - Plan
type: feat
date: 2026-12-29
execution: code
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
---

# Product 14 - Plan

## Goal Capsule

Completar las primeras versiones de las catorce mejoras del informe de producto y corregir los dos defectos reproducidos. Astra dirige y revisa; Opus 5.5 implementa con esfuerzo bajo. La integración vive en `feat/product-14`, creada desde `534483e1f26551312b9b688de35b36e8f9f6a31f` del fork `ImRLopezAG/jav-design`. Cada unidad tiene rama y PR propios con destino a esa integración. No modificar las ramas protegidas por el encargo ni publicar nada en el repositorio original.

La fuente de alcance es el informe local `/tmp/jav-product-review-20261229/report.md`. Sus capturas son evidencia histórica, no acreditación de estos cambios. Una unidad que requiera una decisión exclusiva del propietario, exceda materialmente su primera versión o no cumpla las garantías se detiene con motivo documentado; las demás continúan.

---

## Product Contract

### Summary

Conectar descubrimiento, edición, comprobación y entrega mediante operaciones existentes y resultados verificables. Las superficies nuevas son locales y diferidas. Cada resultado distingue lo aplicado, lo pendiente y lo desactualizado.

### Problem Frame

La biblioteca exige conocer nombres internos; las auditorías no llevan a sus capas; exportar React exige reconstruir el entorno consumidor. La entrega y las pruebas están repartidas entre interfaces. La atribución humana incorrecta y el encuadre del reproductor reducen la confianza en esos recorridos.

### Requirements

R1. Entregar las catorce primeras versiones especificadas por U1–U14 y los defectos U15–U16 con estados completos, español, teclado y accesibilidad.

R2. Conservar documentos antiguos sin pérdida al abrir y guardar en la versión nueva; documentar qué descarta una versión antigua al guardar campos nuevos.

R3. Mantener identidad documental y revisión en toda escritura y evidencia; una vista previa o una afirmación del agente no acredita un cambio confirmado.

R4. Mantener las fronteras de permisos, capas y recursos de AGENTS.md; validación, escenarios y empaquetado no acceden a red ni ejecutan contenido.

R5. Mantener el límite inicial de 675840 bytes gzip y todas las pruebas y presupuestos existentes.

R6. Revisar cada unidad de forma independiente, corregir bloqueantes y exigir checks de GitHub antes de integrar.

### Scope Boundaries

No se añade hosting, base de datos de contenido, sincronización continua de repositorios, permisos de repositorio al chat ni inferencia semántica por nombres. La aceptación humana es distinta de un resultado automático. No se incorpora rollback selectivo de fragmentos. Botón y enlace tendrán contrato separado en U12; la primera interfaz expone encabezados, regiones y alt existentes.

---

## Planning Contract

### Key Technical Decisions

- KTD1. Reutilizar las operaciones y validaciones existentes antes de añadir mensajes; alternativa descartada: crear APIs paralelas para cada panel. Reduce superficies de autorización y conserva undo.
- KTD2. U7 crea un catálogo puro de capacidades de exportación compartido por U1 y U12. Alternativa: advertencias independientes que podrían contradecirse.
- KTD3. Las comparaciones y escenarios proyectan una copia en memoria con trabajo acotado. Alternativa: duplicar frames en el documento, que contaminaría historial y exportaciones.
- KTD4. U3 posee el contrato de recibos de entrega; U11 y U14 lo consumen después. Los recibos se vinculan a contexto, documento, raíz, revisión y consumidor autorizado. Alternativa: aceptar texto libre del chat como verificación.
- KTD5. Para U9 se propone mantener `text` como texto completo compatible y añadir intervalos opcionales de formato sobre índices UTF-16. Los intervalos deben ser ordenados, no solapados, acotados y coherentes con el texto; los límites no cortan pares sustitutos. Alternativa: HTML almacenado, descartada por seguridad y divergencia entre exportaciones. La prueba de conservación y edición determina viabilidad antes de implementar el recorrido completo.
- KTD6. Las preferencias de descubrimiento y presets permanecen locales y acotadas; no conceden autoridad. Los requisitos y recibos de importación que deban viajar con el documento requieren campos opcionales validados, no un archivo privado de política nuevo.
- KTD8. El paquete React autónomo usa la representación visual generada aunque haya Code Connect; el flujo de adaptación al proyecto conserva sus imports explícitos. Alternativa descartada: prometer un paquete independiente que depende de fuentes privadas no incluidas.
- KTD9. U3 añade recepción de recibos solo en la utilidad local autorizada por `DESIGN_CLI`, manteniendo el catálogo MCP administrado de dos lecturas. El servidor exige el consumidor original, consentimiento vigente y contexto actual; conocer un contextId no basta. El resumen histórico acotado se guarda en estado privado por documento, separado del `.jav`, mediante un servicio inyectado. No contiene rutas, fuentes ni comandos. La aceptación solo entra por WS del editor con docId, raíz, revisión y recibo esperado; nunca por ops/MCP. Copiar/importar no copia aceptaciones; undo o cualquier cambio de revisión vuelve histórica la evidencia sin recuperarla como vigente. U11 guarda únicamente requisitos editables en el documento y reutiliza esta aceptación privada. Alternativa descartada: aceptación como propiedad común de nodo.
- KTD7. Los workers implementan en worktrees preparados por T3, como máximo cinco simultáneos. Se serializan cambios de contratos compartidos. No tocar escritorio, scripts de escritorio ni almacenamiento/rendimiento salvo necesidad demostrada y coordinación.

### Dependencies and Ownership

Ola A: U15, U16, U2, U4, U13. Ola B: U7 después de U15; U1 después de U7; U12 después de U1. Ola C: U3 después de U1; U11 después de U3 y U14 después de U11, serializados por DevPanel; U5 después de U16. Ola D: U6, U8 después de U4 por CreativePanel, U10. Ola E: U9 sola tras las demás unidades.

Cada unidad posee sus archivos de feature, pruebas espejo y documento de área. Los cambios en AGENTS.md, tipos/protocolo, catálogo, entradas de inspector y `scripts/ui-shots.ts` se mantienen mínimos y se rebasan antes de revisión final. La primera unidad que necesita un contrato compartido lo crea; las demás lo reutilizan.

```mermaid
flowchart TB
  U15 --> U7
  U7 --> U1
  U1 --> U12
  U3 --> U11
  U11 --> U14
  U16 --> U5
  U4 --> U8
  A[Unidades anteriores integradas] --> U9
```

```mermaid
stateDiagram-v2
  [*] --> Pendiente
  Pendiente --> Capturado: contexto autorizado
  Capturado --> Comparado: recibo validado
  Comparado --> Aceptado: acción humana
  Capturado --> Historico: cambia revisión o caduca
  Comparado --> Historico: cambia revisión
  Aceptado --> Historico: cambia revisión
```

---

## Implementation Units

### U1. Runnable React package

**Flujo y alcance:** una raíz → Exportar → paquete React → revisar archivos, dependencias y límites → descargar TSX, tema completo, recursos locales alcanzables, manifiesto versionado, ejemplo Vite/Tailwind y README. Conservar exportación de archivo único. Fuera: instalar, ejecutar, publicar o inventar comportamiento.

**Datos y archivos:** `core/export/code.ts`, `exportReact.ts`, catálogo de U7; módulo de ensamblado en `server/export/`; `editor/app/ExportMenu.tsx`, `services/fileDownload.ts`; pruebas espejo y `scripts/check-react-export.ts`. Sobre de exportación con identidad, revisión, raíz y capacidades; sin migración `.jav`. Documento: `docs/sprints/editor-features.md`.

**Seguridad:** nombres internos deterministas, límites antes de comprimir, solo adjuntos seleccionados, sin rutas arbitrarias ni descargas remotas de fuentes. Dependencias explícitas no equivalen a instalación automática.

**Aceptación/pruebas:** fixtures de variantes, tokens, iconos y Code Connect compilan con el contenido entregado; enlace de prototipo advierte antes de descargar y en manifiesto; recursos ausentes y fuentes offline se explican; revisión cambiada cancela; descarga usa fetch/blob. Dependencias: U7. Tamaño M.

### U2. Component discovery and placement

**Flujo y alcance:** Librerías → categoría Arc o búsqueda español/inglés → miniatura/tamaño → destino y modo explícitos → insertar y permanecer en el frame. Añadir recientes acotados y volver a instancia tras visitar original. Fuera: más kits, búsqueda remota o cambiar layout automáticamente.

**Datos y archivos:** `core/library/arc/manifest.ts`, `editor/features/libraries/{LibrariesPanel,ComponentGrid,insert}` y pruebas espejo; preferencias locales con limpieza de ids obsoletos. Sin cambios de documento/protocolo. Documento: `editor-features.md`.

**Seguridad:** metadatos como texto, destino calculado por la misma función de inserción, revalidación al confirmar. Conservar virtualización de miniaturas.

**Aceptación/pruebas:** encontrar botón y booking sin nombre interno, categorías por teclado, librería arbitraria sin categoría, destino eliminado, una inserción/un undo, selección y página estables, miniaturas acotadas. Dependencias: ninguna. Tamaño M.

### U3. Guided handoff completion

**Flujo y alcance:** Dev → raíz/revisión/formato/mapeos → contexto → esperar implementación externa → comparación → revisar diferencias → aceptar. Capturado, implementación, comparación, comportamiento y aceptación tienen estados separados. Fuera: acceso del chat al repositorio y verificación basada en prosa.

**Datos y archivos:** `editor/features/handoff/DevPanel.tsx` y módulo diferido de recorrido; `server/api/designContext.ts`, `server/cli/{handoff,compareDesign}.ts`, contrato `docs/agents/design-handoff.md`, `sprint-11-handoff.md`; recibo acotado con contexto, consumidor y revisión, sin fuentes ni salida de comandos.

**Seguridad:** KTD9 fija canal, persistencia e invalidación. Solo host/CLI autorizado aporta recibos; editor solo recibe proyección y acepta como persona. Nunca ampliar registro de repositorios. Enlaces a artefactos no abren rutas arbitrarias.

**Aceptación/pruebas:** fixture local completo sin proveedor; error, cancelación, contexto caducado, ventana distinta, consumidor distinto y cambio posterior quedan pendientes/históricos; no aceptación vigente con recibo antiguo. Dependencias: contexto y CLI existentes; puede implementarse en paralelo a U1 sin tocar sus exportadores. Tamaño L; detener si el canal seguro de recibos excede esta versión.

### U4. Actionable audit results

**Flujo y alcance:** analizar raíz → hallazgo → seleccionar/centrar capa → editar → repetir. Lista acotada por hallazgo, severidad, evidencia, limitación y antigüedad visibles. Fuera: arreglar todo, certificar WCAG o nueva medición inventada.

**Datos y archivos:** `editor/features/creative/{CreativePanel,client}.tsx/ts`, helper puro de navegación y pruebas; `core/agents/designAudit*.ts` solo si necesita procedencia explícita. Sobre local fija documento, revisión, página y alcance. Documento `sprint-12-ai.md`.

**Seguridad:** comprobar identidad y existencia al navegar; jamás seleccionar un homónimo en otro archivo. Sin proveedor automático.

**Aceptación/pruebas:** contraste y overflow sembrados, resultados estimados identificados, borrado/renombre/cambio de página/revisión, rerun y retorno de foco. Dependencias: ninguna. Tamaño S/M.

### U5. Agent change review summary

**Flujo y alcance (revisión autorizada):** encargo → Revisar cambios → raíces realmente modificadas, lista acotada de capas y nombres de propiedades sin valores previos, captura actual rotulada, comprobaciones e interferencia humana → aceptación humana o undo seguro existente. Declarar que no hay imagen anterior. Fuera: antes/después histórico, rollback por fragmentos y reproducir encargos recuperados. La comparación histórica se documenta como propuesta separada con presupuesto, privacidad y seguridad.

**Datos y archivos:** `features/agent/{checkpointModel,AgentTimeline}`, módulo de resumen; `features/history/VersionCompare.tsx`; proyección acotada en API/agentes solo cuando los datos existentes no bastan. Documentos `agents-chat.md`, `docs/agents/delivery-verification.md`.

**Seguridad:** correlación por turno y commits, no proveedor/nombre; no argumentos, checkpoints privados o secretos. Sin nuevas herramientas del chat.

**Aceptación/pruebas:** encargo de dos raíces, sin cambios, fallido, propuesta no aplicada, captura vieja, humano intercalado, checkpoint restaurado; ninguno declara entrega por texto. Dependencias: U16. Tamaño M/L.

### U6. Width and theme comparison

**Flujo y alcance:** una raíz responsive → tres anchos de perfiles existentes × hasta dos modos elegidos → seis vistas de solo lectura y overflow disponible con procedencia. Para raíces fijas, conservar tamaño diseñado y mostrar viewport/recorte explícito en vez de cambiar su geometría. Fuera: breakpoints arbitrarios nuevos y copias persistidas.

**Datos y archivos:** feature diferida junto a `features/responsive/`, resolver `core/model/responsive.ts`, reutilizar `handoffCapture.ts` y captura existente; pruebas y `sprint-10-responsive-site-code.md`. Estado efímero; no protocolo de edición.

**Seguridad:** colas de captura seriales, límites de píxeles/tiempo, cancelación y liberación; no fuentes remotas nuevas.

**Aceptación/pruebas:** fixtures de raíz fija y responsive; contraste en modo alterno y overflow estrecho detectados, cerrar/cambiar documento cancela, exactamente cero ops y baseline exportado intacto. Dependencias: contratos existentes; puede avanzar antes de U12 sin modificar campos semánticos/exportadores. Tamaño M.

### U7. Prototype overview and export disclosure

**Flujo y alcance:** Prototipo → inicio, destinos y enlaces rotos → localizar → leer capacidades por salida. Lista accesible, no motor de grafos.

**Datos y archivos:** `core/model/prototype.ts`, nuevo catálogo puro `core/export/` compartido, `features/prototype/PrototypeSection.tsx`, pruebas de `prototypeHtml.ts`/`site.ts`; `sprint-09-prototypes-motion-states.md`. Sin esquema nuevo.

**Seguridad:** destinos por ids válidos y documento actual; no ejecutar enlaces para enumerarlos.

**Aceptación/pruebas:** todos los destinos ausentes/ocultos/no válidos se explican; React visual, HTML interactivo y sitio estático describen sus límites reales, incluidos estados, motion, fuentes y código. Dependencias: U15. Tamaño S/M.

### U8. Local content scenarios

**Flujo y alcance:** raíz → escenario local nombrado → mapa de textos → previsualizar normal/largo/vacío/error → volver al original o aplicar explícitamente en un lote. Fuera: binding a bases de datos, red y generación IA.

**Datos y archivos:** módulo puro en `core/` para mapas acotados; feature diferida junto a `creative`; preferencias locales con documento/raíz y revisión de origen. Primera versión guarda escenarios localmente, no añade campos `.jav`. Documento `sprint-12-ai.md`.

**Seguridad:** texto es dato, sin HTML ni interpolación ejecutable; aplicar exige ids del alcance vigente y docId. No trasladar contenido de un documento a otro.

**Aceptación/pruebas:** alternar sin ops, export baseline intacto, error/empty/long, destino borrado, cambio de documento, aplicación atómica y undo. Dependencias: U4. Tamaño M.

### U9. Rich text runs

**Flujo y alcance:** seleccionar parte de un texto → negrita/cursiva/enlace explícito → editar con selección e IME → guardar/copiar/exportar. Fuera: HTML arbitrario, párrafos complejos y reconstruir formatos no presentes en importaciones.

**Datos y archivos:** KTD5 debe probarse primero en `core/model/{types,schema,text}`, operaciones, render de texto, edición del canvas, búsqueda, overrides, MCP y todos los exportadores. Documentar formato y lectura por versiones antiguas en `editor-features.md` y AGENTS.md.

**Seguridad:** URLs con esquema permitido, apertura solo por gesto en contextos compatibles; links inertes al editar. Intervalos y texto acotados; no HTML guardado. Versiones antiguas estrictas rechazan documentos con los campos nuevos; se documenta la incompatibilidad sin prometer roundtrip inverso.

**Aceptación/pruebas:** frase mixta con emoji y composición IME conserva selección, save/open, undo/redo, copy, instancias/overrides, búsqueda y lectura/escritura MCP. HTML/React/SVG/raster/PDF/PPTX/sitio/prototipo/motion conservan representación aplicable o límite explícito verificado. Dependencias: todas las demás, sola. Tamaño L; detener si no se puede probar el contrato completo.

**Contrato decidido (primera versión pequeña, aprobada por el padre antes de producción):**

- Almacenamiento: `textRuns?: {start,end,bold?,italic?,href?}[]` solo en `type: "text"`, sobre índices UTF-16 de `text`; ordenados, sin solaparse, sin cortar pares sustitutos, canónicos, ≤ 256, con al menos una marca; `href` con `isSafeHref`. Nunca HTML. En un nodo, `[]` se rechaza (se omite); en un override, `[]` = sin formato.
- Herencia: marca ausente = la del nodo; `bold: true|false` → 700|400; `italic: true|false` → cursiva|normal. Nunca se normaliza contra el nodo al guardar; la barra guarda `undefined` cuando el valor coincide con el del nodo.
- Una sola regla de remapeo (`remapRuns`) para editar, overrides de solo texto y props de texto: prefijo y sufijo comunes conservan marcas; lo insertado hereda de la izquierda (de la derecha al principio); un enlace solo se extiende dentro de sí mismo. Mismo texto = mismas marcas. La regla no cambia en el tope: cortar un enlace puede dar 257 tramos y entonces el lote entero se rechaza (nodos y texto resuelto de instancias con `expandInstance`, también al validar un documento guardado, sin reparación automática; ver la decisión de preservación). Los tramos explícitos inválidos también rechazan el lote (borrador conservado en el editor).
- Overrides: `textRuns` solo junto a su `text`. Editar después solo el `text` del override remapea sus propios tramos.
- Edición: `plaintext-only` con trozos pintados por código; nada se guarda en composición IME; ⌘B/⌘I en `commands.ts` (`textEdit.*`, documentados en el título de los botones); enlace solo desde la barra accesible por teclado (sin atajo nuevo). Cada formato y la salida = un `update` confirmado con `expectedTextRuns`; conflicto → `role="alert"`, borrador abierto, Esc descarta. El texto vinculado a una propiedad no se formatea.
- Exportación: enlaces de tramo dentro de un enlace se escriben sin `<a>` con aviso; la función React formatea su texto por defecto y una instancia con otro texto con formato se expande en línea; solo un valor nuevo de la prop en tiempo de ejecución sale sin formato (aviso). Se mantienen los límites de enlaces existentes (paquete sin enlaces, raster sin interactividad).
- Compatibilidad: documentos planos sin cambios; una versión anterior a U9 rechaza abrir un documento con `textRuns`.

**Evidencia de compatibilidad (ejecución del cargador real, no copia del esquema):** `git archive 534483e src/core` en un directorio temporal y `node --import tsx scripts/check-old-loader.ts <dir>` (validar → `repairDocument` → validar, el orden de `DocStore`): `plain: abre`; `textRuns`, `importReceipt` y `devRequirements`: `RECHAZA: … Unrecognized key`. Sobre la base actual (`cce05318`): `plain: abre`, `textRuns: RECHAZA` (antes de U9), `importReceipt: abre tras reparar`, `devRequirements: abre`. Por eso se corrigen las notas de compatibilidad de U10 y U11 (decían «descarta el campo»). Prueba IME previa en Chrome 159 real: `plaintext-only` conserva los `span`, la composición y los offsets UTF-16.

**Matriz de evidencia:**

| Recorrido | Resultado verificado | Evidencia |
|---|---|---|
| Modelo, validación, límites, repair | tramos canónicos; inválidos rechazados; repair descarta incoherentes; plano idéntico | `tests/core/model/textRuns.test.ts` |
| Edición de texto / IME / emoji / salto | remapeo en el mismo lote; sin guardado durante composición | test de modelo + `u9-rich-text-*` (CDP `imeSetComposition`) |
| Formato ⌘B/⌘I, quitar marca del nodo | `bold/italic` explícitos y `false` | tests de modelo/export + `u9-rich-text-*` |
| Enlace por teclado, error, inerte | barra con Tab; error accesible; `span` sin `<a>` en el lienzo | `u9-rich-text-*` |
| Atómico, docId, conflicto | un `update` confirmado con `expectedTextRuns`; borrador abierto; Esc descarta | test `expectedTextRuns` + `u9-rich-text-*` |
| Undo/redo, guardar/reabrir | ⌘Z/⇧⌘Z por guardado; recarga conserva | `u9-rich-text-*` |
| Duplicar, copiar/pegar | texto, tramos y override con formato | test de modelo (`duplicate`, `pasteOps`) |
| Overrides / props / variables | regla única; mismo texto conserva; `text` nunca resuelve variables (literal) | tests de modelo (`expandInstance`), lectura de `resolve.ts` |
| HTML / sitio / compartir / prototipo | `runsHtml`; anidado sin `<a>` con aviso; compartir valida `<em>` | `tests/core/export/textRuns.test.ts` |
| React / React ZIP | clases Tailwind; función formatea el defecto; no defecto en línea; paquete sin enlaces | `tests/core/export/textRuns.test.ts` |
| PPTX | `parts` editables validados en el servidor | `tests/core/export/textRuns.test.ts` |
| SVG / raster / PDF / Motion / Lottie | render real del lienzo (Lottie: texto nunca nativo) | `nativeLottiePossible` lo excluye; captura canónica sin cambios |
| MCP / contexto de diseño / búsqueda | nodos completos con tramos; concisa da número; búsqueda sobre `text` | `conciseView.ts`, guía de ops |

### U10. Import receipt and repair

**Flujo y alcance:** importación web confirmada → recibo persistente acotado → origen sanitizado, alcance, aproximaciones y recursos ausentes → localizar capa y usar reparación existente. Fuera: nuevas capturas, subir límites o atribuir precisión no medida.

**Datos y archivos:** `core/model/` campo opcional de recibo en raíz importada; `server/api/webRpc.ts` y `features/import/WebImportDialog.tsx`, resumen importado existente, pruebas y `editor-features.md`. Mantener separación con captura en vivo y su superficie cerrada.

**Seguridad:** guardar solo origen sin usuario/contraseña/query/fragmento, ni texto de página ni rutas locales; ningún URL de recibo se consulta automáticamente. Reparar solo mediante acción existente confirmada.

**Aceptación/pruebas:** persistencia tras reabrir, recurso ausente enlazado cuando se conoce, capa eliminada, undo de reparación, URL sanitizada y recibo truncado honestamente. Dependencias: ninguna; se implementa antes de U11 para separar cambios del modelo. Tamaño M.

### U11. Frame acceptance requirements

**Flujo y alcance:** Dev → hasta cinco requisitos breves vinculados opcionalmente a capas → entregar con contexto → ver evidencia actual/histórica → persona acepta. Fuera: gestor de tareas, ejecución de prosa y autoaceptación del modelo.

**Datos y archivos:** campo opcional validado en frame raíz mediante `core/model/devHandoff.ts`, schema/ops, panel handoff y proyección `designContext.ts`; pruebas de copy/undo/save, `sprint-11-handoff.md`.

**Seguridad:** aceptación como estado humano en límite autorizado, no writable por herramientas ordinarias de diseño; texto no concede permisos. Evidencia vinculada a revisión; borrar referencia produce requisito huérfano visible.

**Aceptación/pruebas:** requisitos viajan con contexto, cambios invalidan evidencia, humano y máquina separados, agente no puede autovalidarse, documentos sin campo idénticos. Dependencias: U3. Tamaño M.

### U12. Accessible semantics inspector

**Flujo y alcance:** seleccionar capa → semántica explícita → heading/landmark o alt → exportar. Solo campos existentes `semantic` y `alt`. Especificar por separado button/link, nombre accesible, destino, tipo y comportamiento soportado antes de ofrecerlos; no emitir controles ficticios.

**Datos y archivos:** sección diferida en inspector, `core/model/types.ts`/schema existentes, `core/export/{code,exportReact}.ts`, pruebas espejo; `editor-features.md` y documento de contrato de comportamiento separado.

**Seguridad:** nunca deducir por nombre; advertir nesting inválido sin ejecutar contenido. Ninguna autoridad ni red nueva.

**Aceptación/pruebas:** heading, regiones y alt se guardan, deshacen y exportan; quitar vuelve a representación por defecto; selección múltiple/instancias y valores inválidos tratados. Dependencias: U1. Tamaño M.

### U13. Read-only validation CLI

**Flujo y alcance:** archivo local explícito → validar/auditar → resumen humano o JSON determinista con versión de reglas y exit status. Fuera: reparación, proveedor, plugins, ejecución de code layers y abrir servidor.

**Datos y archivos:** entrada `bin/jav.mjs`, `server/cli/` subcomando y lector acotado, `core/model/schema.ts`, `core/agents/designAudit.ts`; pruebas espejo, `sprint-07-distribution.md`. Sin `.jav` ni MCP nuevos.

**Seguridad:** tamaño/profundidad/límites antes de procesar, archivo explícito regular, sin escritura ni red; no seguir referencias como recursos. Errores sin secretos del contenido.

**Aceptación/pruebas:** mismo archivo produce mismo JSON, inválido/ilegible/no hallazgos/hallazgos tienen estados documentados; bytes del archivo no cambian; plugins y código permanecen inertes, ningún proceso proveedor. Dependencias: ninguna. Tamaño M.

### U14. Scoped handoff presets

**Flujo y alcance:** guardar elecciones de entrega → seleccionar preset local → ver raíz, formato, mapeos, checklist y proveedor/destino → confirmar. Fuera: políticas globales, conceder permisos y transferir historial.

**Datos y archivos:** helper de preferencias acotadas y panel diferido en handoff, usando contrato de U3 y CodeConnect existente; sin esquema `.jav` ni herramientas nuevas. Documentos `sprint-11-handoff.md` y `design-handoff.md`.

**Seguridad:** preset es solo valores sugeridos, sin rutas/secretos/ejecución. Selección y permisos explícitos prevalecen; ids obsoletos requieren revisión.

**Aceptación/pruebas:** repetir requiere menos elecciones, alcance siempre visible, preset corrupto/obsoleto no se aplica, proveedor no cambia por cargarlo. Dependencias: U11. Tamaño S/M.

### U15. B1 prototype fitting

**Flujo y alcance:** Jugar encaja y centra frames grandes, iguales y pequeños sin recortar esquinas ni hotspots. Corregir caja transformada, sin alterar navegación.

**Datos y archivos:** `features/prototype/PrototypePlayer.tsx`, helper geométrico si se requiere, QA de navegador y `sprint-09-prototypes-motion-states.md`. Sin protocolo/modelo. Seguridad: preview permanece sin ops.

**Aceptación/pruebas:** reproducir primero 1440×900 en 1280×800, comprobar cuatro esquinas y hotspot inferior derecho; frames fixed/hug y resize; claro/oscuro ancho/estrecho. Dependencias: ninguna. Tamaño S.

### U16. B2 typed actor attribution

**Flujo y alcance:** crear/renombrar como humano nunca anuncia agente; cambios confirmados de agente sí. Firma visible no determina autoridad ni tipo de actor.

**Datos y archivos:** identidad tipada del actor en contrato de actividad compartido, productor servidor `editor/messages.ts`/`main.ts`, consumidor `services/net.ts`/`state/store.ts`, etiquetas de capas, pruebas y `agents-chat.md`/`sprint-13-collab.md`. Propagar en replay; compatibilidad explícita para eventos antiguos sin actor.

**Seguridad:** origen autenticado del servidor determina tipo; cliente no puede suplantarlo con nombre. Tocar almacenamiento solo si no existe otro punto correcto, coordinando alcance mínimo.

**Aceptación/pruebas:** humano local/remoto, nombre que coincide con agente, MCP y sistema, replay/reconexión, cambio de documento, etiqueta accesible correcta. Dependencias: ninguna. Tamaño M.

---

## Verification Contract

Antes de cada unidad reproducir el defecto o fijar el contrato con prueba que falle cuando corresponda. Usar Node 26.15.1 mediante fnm sin cambiar el default y `command npm`. Compilar antes de probar. Chrome for Testing 159 procede de `~/.agent-browser/browsers/chrome-159.0.8154.107`. Documentos y estado privado siempre temporales; proveedores simulados.

| Gate | Evidencia requerida |
|---|---|
| Tipos | `command npm run typecheck` sin errores |
| Lint | `command npm run lint -- --max-warnings 166`, sin subir límite |
| Build | `command npm run build` correcto |
| Bundle | `npx tsx scripts/check-bundle.ts --json`, inicial ≤675840 bytes |
| Suite | `command npm test` con CHROME_PATH, cero fallos y cero skips |
| Navegador | escenarios reales, claro/oscuro y ancho/estrecho, teclado, error, cancelación; capturas inspeccionadas |
| Revisión | Astra esfuerzo bajo en tarea nueva; revisión defensiva de seguridad para archivos/URLs/CLI/MCP/WS/agentes |
| GitHub | checks requeridos del head revisado aprobados antes de merge |
| Integración | repetir gates de conjunto después de cada ola y al final |

El recibo de cero skips corresponde a la suite completa en macOS con Chrome por cada head. La CI Linux conserva su único skip nativo cubierto por el job macOS; Required CI debe aprobar sus cuatro dependencias directas. No relajar pruebas, límites ni fixtures. Fallos de teamRuntime de cinco workers y cli/e2e SIGTERM se repiten aislados y se contrastan con base; no se declaran flakes por intuición. Un skip de plataforma se documenta como bloqueo del gate, no se oculta. El baseline histórico es 664908 bytes; medir la base local antes de atribuir diferencias.

---

## Definition of Done

Cada unidad tiene implementación completa, documentos actualizados, pruebas y capturas de su head, revisión independiente sin bloqueantes y PR integrado con checks aprobados, o un motivo explícito de detención. El informe final enumera las 16 unidades con URL, SHA, checks, revisión, decisiones, cambios de formato/protocolo, bundle antes/después, pruebas finales y capturas absolutas. No presentar una parte como la primera versión completa si faltan criterios del informe.


Ajuste de ejecución: U3 se inicia antes del merge de U1 porque usa los formatos existentes de design-context y su canal CLI; sus archivos de entrega/recibos no se solapan con el paquete ZIP. Se mantiene U12 después de U1 por cambios compartidos de exportación. U11/U14 esperan U3, y texto enriquecido sigue último y solo. Alternativa descartada: bloquear trabajo de recibos sin dependencia técnica en ZIP.

Ajuste de ejecución U6: la comparación de ancho/tema usa resolvers existentes y estado efímero; U12 no es dependencia técnica. Se inicia en paralelo con propiedad de archivos separada, sin cambiar los exportadores de U1, el flujo de U3 ni la revisión de U5.

Ajuste de ejecución U10: el recibo de importación no usa aceptación ni recibos de entrega; se implementa antes de U11 para evitar solapamiento en el modelo. Cinco implementadores como máximo; cualquier serialización protegida requiere coordinación explícita.

### Decisiones previas de U9 (2026-12-30)

La investigación de Opus confirma texto plano, editor plaintext-only y escena PPTX sin intervalos. Se decide enlace mediante barra accesible sin atajo nuevo: ⌘K ya está ocupado y no se añade otra combinación difícil de descubrir. PPTX ampliará su escena validada para conservar formato mixto; alternativa de aplanar con aviso descartada cuando se puede conservar representación. La compatibilidad prometida es abrir/guardar documentos antiguos en la versión nueva sin pérdida; un archivo nuevo con intervalos puede ser rechazado por versiones antiguas estrictas, comportamiento que debe probarse y documentarse. No se afirma lectura inversa compatible.

El contrato de intervalos sigue en revisión antes de código: marcas deben permitir desactivar negrita/cursiva heredada, cambios válidos no descartan intervalos silenciosamente, texto reemplazado mediante props/overrides debe usar una política coherente y los enlaces anidados se suprimen con aviso en la salida. No se cambia KnownPropDifferences para ocultar deriva de tipos. El inicio de implementación espera integración de U12/U14.

Decisión U9 de preservación: un documento cuyo texto efectivo tras props/overrides rebasa 256 tramos se rechaza sin reparación automática de componentes compartidos. Alternativa descartada: modificar el origen compartido y crear overrides reparados, porque cambia formato válido de otras instancias. La reparación automática de ese estado inválido no forma parte del alcance solicitado; se conserva el original y se informa el error. Las operaciones válidas siguen siendo atómicas y los documentos antiguos sin tramos conservan su comportamiento.
