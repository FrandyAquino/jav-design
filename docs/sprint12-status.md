# Sprint 12 · IA y agentes

Implementación local en `sprint12/ai-agents`, worktree propio desde `d0cd813527952590f5f3904dcaa39de30c35e5e2`. Coordinada con los hilos de Sprint 10 y Sprint 11; no se copiaron cambios pendientes, no se integraron ramas ajenas y no se modificaron sus documentos ni servidores. Specs 050–053. Todos los agentes de desarrollo, revisión y aceptación usados son modelos de OpenAI.

Commits de este alcance: `6e5ec2c` define los contratos; **`a1ad478` implementa y verifica el sprint**. La integración posterior debe reconciliar Canvas/schema/ops/RPC/MCP/net/AGENTS/TASKS con Sprint 11, conservando comentarios y anotaciones dev como contratos distintos.

Revisión completa aprobada: [recibo y validación independiente](reviews/sprint12/README.md), nueve hallazgos corregidos, cero pendientes. Cierre local; la integración con Sprints 10/11 es una operación posterior.

## Funcionalidad

- **Comentarios:** capa o punto de página, crear/responder/resolver/reabrir, pin en el canvas y encargo al agente. Conflictos conservan borrador; la firma procede del servidor. Anclas eliminadas quedan huérfanas. Persistencia, historial, deshacer por encargo y delta; sin exportar conversaciones privadas. Contrato independiente de `devAnnotation` y `devReady` de Sprint 11.
- **Boceto/captura:** dibujo con puntero, archivo o pegar imagen; fuente real adjunta al encargo Codex. Produce nodos editables con operaciones existentes. Cambio de documento/página cancela la preparación. Las teclas/pegado del diálogo no afectan al canvas.
- **Auditoría:** análisis sin mutación de contraste WCAG resoluble, texto pequeño, descripción de imágenes, referencias/tokens e inconsistencias; propuestas y encargo al Crítico. Pinturas/composición inciertas se declaran no evaluables. Hasta 500 hallazgos visibles; se informa del recorte. Metadatos de guía de marca excluidos del inventario de tokens sin uso.
- **Marca y contenido:** logo o URL importada mediante el importador seguro; guía JavStyle validada, guardada junto a `style.*`, reemplazo explícito y revisión esperada opcional. Textos/datos sintéticos y avatares ilustrados mediante agente. Copias por idioma con traducción real del agente y aviso estimado de ajuste. Post/story/banner editables, originales conservados y un deshacer por preparación.

Entrada: botón **Herramientas IA** de la barra superior. Para agentes: `jav_list_comments`, `jav_create_comment`, `jav_reply_comment`, `jav_set_comment_resolved`, `jav_audit_design`, `jav_get_brand_style`, `jav_save_brand_style`, `jav_resize_design`, `jav_prepare_localization`, `jav_get_text_fit`; guía `creative` en `jav_get_guidelines`.

## Verificación ejecutada

- Typecheck de proyecto aprobado. Suite completa final: **3969/3969**, cero fallos, mediante `npx tsx --test --test-concurrency=2 'tests/**/*.test.ts'` (230198 ms). No hay script lint configurado.
- La primera suite completa ejecutó 3959 pruebas: 3957 aprobadas, dos fallos temporales fuera del diff (presupuesto de 50 ms de libraryLockProblem y arranque/colisión de servidor en transport). Ambas pruebas pasaron en repetición enfocada, 14/14. La suite con concurrencia 2 eliminó esos fallos; detectó un encabezado duplicado introducido en la documentación de la skill, corregido y repetido 3/3.
- UI aislada final en `.factory/shots/sprint12-closure/`: **cuatro estados aprobados**, sin errores JavaScript. Creación/respuesta/resolución/reapertura, conflicto con borrador conservado, edición deshabilitada durante guardado, pin, ventana 620×800, auditoría, dibujo, pegado sin mutar canvas, Delete dentro del diálogo, formatos y marca vacía. Incluye pan/zoom sobre 21 frames comentados y dos peticiones bloqueadas durante 30 segundos reales (RPC y upload), con controles recuperados, aviso de resultado desconocido y fuente/brief conservados. Capturas examinadas visualmente.
- Aceptación **Codex real**, solicitando `gpt-6.1-sol`, esfuerzo `medium`, permiso diseño y sin crítica automática: `.factory/sprint12-live/2026-11-18T14-55-36-111Z/`. Dos hilos terminaron idle. La imagen pegada se subió realmente; el agente creó capas nativas y avatar, guardó guía, creó/tradujo copia inglesa, estimó ajuste, creó post y auditó. Un segundo hilo cambió el título, verificó, respondió y resolvió un comentario usando el contrato con UUID. Las aserciones releen la copia inglesa y el post; exigen título exacto tras resolver y conservación de las props de cada otra capa. `result.json`, los dos `*-thread.json`, `state.json`, `card.json`, `brand.json`, `localized.json`, `after-comment.json` y capturas conservan la evidencia. El primer ensayo detectó propagación del pegado al canvas; se corrigió y las repeticiones prohíben esa inserción.
- MCP stdio real: se comprobó el catálogo de las diez herramientas nuevas y una lectura de auditoría; los encargos reales ejecutaron mutaciones/lecturas a través del MCP habitual.
- Bundle final: **638677/675840 bytes gzip**; el límite no se elevó. Las interfaces nuevas se cargan diferidas.

## Correcciones surgidas de la revisión

- Token UUID por mutación de comentario, además del contador: impide aceptar un borrador antiguo después de deshacer y crear una rama distinta con el mismo número de revisión.
- Checkpoints conservan respuestas humanas intercaladas aunque el agente haya vuelto a responder o resolver después.
- Un ancla huérfana no se reasigna a un nodo nuevo con el mismo ID cuando restaurar el nodo original queda en conflicto.
- La guía codificada, sus tokens y el eje Modo se protegen como conjunto frente a cambios ajenos; no se retiran cabeceras de una guía posterior dejando fragmentos ilegibles.
- Guardar comentarios deshabilita temporalmente los compositores para no perder texto nuevo al limpiar el envío anterior.
- El escalado incluye tamaños numéricos implícitos del renderer (iconos, formas e imágenes) y conserva hug/fill.
- El smoke real exige el cambio solicitado y preservación de las demás capas, además de respuesta/resolución.
- Los pins guardan posiciones de mundo y se proyectan con la cámara; pan/zoom ya no remonta las raíces comentadas fuera de pantalla. La prueba real falló antes con un máximo de 21 raíces y pasó después exigiendo menos de cuatro.
- RPC y upload tienen un límite de 30 segundos que cancela el transporte y libera el diálogo, incluso si el trabajo no resuelve. Sin reenvío automático; una mutación sin confirmación se trata como resultado desconocido.

Las regresiones reprodujeron los fallos antes de corregirlos. Después pasaron 46 pruebas enfocadas de comentarios/marca/revert/checkpoints, 14 de RPC/formatos, tres de deadlines y la suite completa final de 3969.

## Límites de la evidencia y del comportamiento

- No certifica Electron empaquetado, Safari, Firefox, otra pantalla, publicación ni integración con el WIP de Sprints 10/11.
- Auditoría estática no acredita accesibilidad completa: no evalúa semántica final ni lector de pantalla. El nombre de imagen es descripción de diseño, no prueba de atributo alt exportado. Instancias y composiciones complejas requieren revisión visual.
- Ajuste de texto es estimado por caracteres. El agente también solicita capturas; no se presenta el cálculo como métrica tipográfica de navegador.
- Redimensionado mantiene proporciones; no inventa una composición nueva. Instancias conservan el componente y stretch recibe aviso para revisión manual. Las medidas vinculadas a tokens se resuelven en las copias y el original conserva sus vínculos.
- Guía de marca: namespace reservado `brand.guide.*`, máximo 160 partes de 480 caracteres URI. Una guía incompleta o ajena no se sobreescribe. Fuentes inferidas desde un logo se presentan como inferencias.
- La aceptación real cubrió logo/captura y la cadena de herramientas. La ruta de URL reutiliza el importador web y su política existente; no se acreditó una web externa concreta como fuente de marca en esta sesión.
- Sin push, despliegue ni cambios en las otras ramas.
