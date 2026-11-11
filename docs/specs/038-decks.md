# Decks editables desde un brief

Estado de entrega y límites de aceptación: [cierre local del Sprint 8](../sprint8-status.md). Las listas de esta spec conservan el contrato y la evidencia histórica.

Primera parte de Sprint 8.3. Continúa Presentar (036) y Transiciones (037). No incluye PPTX, ejecución de proveedores reales ni publicación. TASKS.md conserva su estado; la suite completa y la revisión pertenecen al coordinador.

## Decisiones

- Cuatro plantillas: portada (apertura), sección (separador vertical), contenido (contexto y viñetas) y cierre (mensaje centrado y siguiente paso). Frames nativos de 1280 × 720, con textos y rectángulos editables; no imágenes, instancias, referencias externas ni datos nuevos en el formato `.jav`.
- Reutiliza los 11 estilos de `core/library/styles`: paleta del modo elegido, familias display/body, pesos y radio de acento. Colores y fuentes se resuelven a propiedades concretas. No llama a `applyStyle`, no crea variables, ejes ni temas y no modifica diseños existentes. El modo omitido usa el predeterminado del estilo, independiente del tema activo del documento.
- Una fila, separación de 80 px: origen explícito `x,y`, ancho total `N × 1360 − 80`. El agente busca espacio con `jav_find_space`; la inserción manual se coloca a la derecha de las raíces actuales. No reordena ni mueve raíces anteriores.
- Se añade `jav_create_deck` porque genera varias plantillas con el mismo contrato estructurado desde MCP y UI, sin pedir al agente duplicar manualmente geometría, estilos y límites. Sigue siendo una transformación a `insert`; `batch` conserva autoridad exclusiva sobre permisos, validación, ids y commit. Las ediciones posteriores usan `jav_batch_design`.

## Contrato

`deckOps(deck, {page,x,y})` es puro, determinista y devuelve un `insert` por diapositiva. Los nodos no llevan ids: `applyOps` los asigna contra los ids de todo el documento al confirmar. Alias `slide1…slide30` solo dentro del lote. Un deck completo es un commit y un deshacer; no hay inserciones parciales.

Entrada estricta:

```ts
{
  style: string, // id existente del catálogo
  mode?: "claro" | "oscuro",
  slides: [{
    template: "portada" | "seccion" | "contenido" | "cierre",
    title: string,
    body?: string,
    bullets?: string[]
  }]
}
```

De 1 a 30 diapositivas. Título de 1–80 caracteres UTF-16; contexto de 1–240 (hasta 120 en contenido); de 0–4 viñetas de 1–120, solo en contenido. Texto recortado en extremos, de una línea, sin controles ASCII. No se trunca contenido en silencio: se rechaza y el agente debe resumir o dividir. Campos extra rechazados. Brief del formulario: hasta 6000 UTF-16, multilínea. Los límites de texto no equivalen a una medición tipográfica; la revisión visual sigue siendo necesaria.

Márgenes principales: 64 px; ancho de texto 1100. Títulos 44 px, 36 en contenido, cuerpo y viñetas 22, etiquetas y número 16; interlineado 1,15. Contenido: título y=104, contexto y=250, viñetas y=358 con paso 74. El resto reserva 224 px desde el inicio del título hasta el contexto. Números al pie y=660.

`createDeck({docId,page,x,y,deck,agent})` exige documento y **id** de página explícitos, coordenadas finitas dentro de ±1 000 000 y el esquema anterior. Devuelve la respuesta normal de `batch` con ids en `bindings`. No acepta `parent`, ops arbitrarias ni parches de variables. Las diapositivas son raíces: un agente con zona se rechaza al intentar salir de su contenedor. Solo lectura y documento de grupo se comprueban en el `batch` real. Catálogo: nivel diseño; Crítico y turnos de plan no reciben la herramienta.

## Integración

- `core/library/decks.ts`: esquema, límites, etiquetas y construcción pura.
- `server/api/decksRpc.ts`, composición en `rpc.ts`, registro en `mcp.ts` y permiso en `core/agents/tools.ts`.
- Skill builtin `/deck` con guía en `core/agents/deckGuide.ts`: audiencia, objetivo, estructura narrativa, selección de estilo, inserción del deck entero y revisión. Cifras/fuentes/testimonios no aportados no se presentan como hechos; se identifican como hipótesis o «Por confirmar».
- `DeckControls` dentro de `SlidesPanelBody`, que ya se carga de forma diferida: selección de estilo y plantilla, título, contexto opcional, viñetas, inserción y brief. Catálogo, esquema y generador quedan en el chunk diferido.
- «Preparar en el chat» abre una conversación nueva y rellena su borrador, conservando conversaciones y preferencias de modelo. Si ya hay borrador o adjuntos nuevos, informa y no los sustituye. No envía al preparar.
- La intención de deck sobrevive al montaje del chat y fija documento/página. `useComposerSend` reutiliza `sendToAgent` y AgentRunner normales; conserva el proveedor elegido, bloquea grupo y destino cambiado y usa skill `deck`, rol Diseñador, sin crítica automática ni captura de selección. No cambia el modelo/esfuerzo ni amplía permisos. «Nueva conversación» cancela la intención y vacía ese brief. No hay cliente ni proveedor alternativo, ni agentes paralelos automáticos.
- La inserción manual es síncrona y usa `sendOps` con página explícita, después de revalidar documento/página/conexión actuales. `sendOps` acepta un destino opcional; el WS rechaza un documento que ya no esté activo y fija su id antes del `batch`. Los clientes anteriores conservan el comportamiento sin destino. No hay petición asíncrona de UI que pueda completar sobre otro destino.

## Aceptación y evidencia local

- Pruebas espejo: cuatro plantillas, 11 estilos × 2 modos, nodos nativos, propiedades de tamaño/posición, determinismo, ids únicos en inserciones repetidas, preservación de documento/variables/temas y rechazos del esquema.
- RPC con DocStore temporal real: destino distinto del documento activo, firma, un commit/un undo, solo lectura, zona, documento del grupo y errores sin commit parcial. Sin procesos de proveedores.
- Intención: conserva Codex, Claude o API según la elección de la persona; grupo y cambio de documento/página rechazados. La restricción de usar solo Codex en este encargo afecta al trabajo de implementación y validación, no al producto. Catálogo MCP, skills y arquitectura cubiertos por sus pruebas existentes actualizadas.
- Rojo inicial observado: `decks.test.ts` falló por módulo aún inexistente. Al integrar la skill fallaron expectativas antiguas de skills y menú `/` (seis skills, filtro y orden); se actualizaron a siete skills y se mantuvo el orden anterior añadiendo deck al final, sin relajar permisos. Dos pruebas de destino WS fallaron antes de implementar el contrato (docId ausente y falta de rechazo de documento cambiado). La nueva prueba MCP falló inicialmente por usar la variable de firma equivocada en su fixture; se corrigió `JAV_AGENT_NAME` y el orden de limpieza temporal.
- `npm run typecheck`: aprobado. Conjunto focalizado ampliado: 136/136 aprobadas (incluye stdio MCP real, editor WS, chat, permisos, skills y arquitectura). `npx tsx scripts/check-bundle.ts --json`: aprobado, 675645 bytes gzip iniciales frente a 675840 (660 KiB); quedan 195 bytes. Medición repetida tras el último cambio de código. Advertencia existente de import dinámico ineficaz de googleFonts; no se relajan los topes. La suite general queda al padre.
- Escenarios registrados `present-deck-templates` y `present-deck-brief` en `scripts/shots/sprint8Decks.ts`, integrados con los fixtures aislados de Presentar. No ejecutados por instrucción: ni browser, preview ni shots. El segundo prepara el borrador; nunca pulsa Enviar.

Revisión del integrador, 2026-11-11: se eliminó la restricción accidental que obligaba a usar Codex dentro del producto. Una prueba reprodujo el rechazo de Claude/API y pasó tras corregirlo. Typecheck y suite completa: **3.881/3.881** aprobadas. Bundle final: **675.588/675.840 bytes gzip**, todos los topes aprobados.

Pendiente de aceptación externa: verificación visual de tipografía/desbordes, flujo completo con proveedor real y Electron. No se afirma validación de un proveedor, un modelo o un deck generado realmente. Sin cambios deliberados en transiciones, documentos reales, dependencias, staging, commits o push.
