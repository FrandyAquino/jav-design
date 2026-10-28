# 005 · Ajustes de los agentes del chat (modelo, esfuerzo, plan, permisos)

Estado: **hecho**. Servidor en `src/core/agentSettings.ts`, `src/server/{agents,mcp,main}.ts`; UI en `src/editor/components/AgentSettings.tsx` (panel de ajustes y tarjeta del plan) y `AgentChat.tsx` (menú de modelos del catálogo, píldora "Modelo · Esfuerzo"). Verificado E2E con Haiku: plan sin cambios → aprobar → ejecuta.

## Objetivo
Que el usuario elija, por conversación, con qué modelo y esfuerzo trabaja el agente, si primero propone un plan que él aprueba, qué puede tocar y cuánto puede gastar. Los permisos se imponen con las herramientas que recibe el agente, no con el prompt.

## Protocolo (ya implementado)
- `agents` (servidor → editor, al conectar) trae además `capabilities: Record<"claude"|"codex", ProviderCapabilities>` (`src/core/agentSettings.ts`): `models[{id,label,hint}]`, `defaultModel`, `efforts[{id,label}]`, `supportsBudget`.
- `agent:send` acepta `settings: AgentSettings` (si falta, vale `model` como antes):
  ```ts
  { model: string; effort: string | null; plan: boolean;
    permissions: { level: "read" | "design" | "documents"; export: boolean; remoteImages: boolean };
    budgetUsd: number | null }
  ```
  El servidor valida (`parseSettings`) y responde `error` en español si algo no es válido.
- Los hilos (`agent:thread`) llevan `settings` y, mientras hay un plan, `pendingPlan: { role, task, rounds, ready }`. `ready: true` = plan terminado, esperando decisión.
- `agent:plan` (editor → servidor): `{ threadId, approve: boolean, note?: string }`. Aprobar ejecuta el plan en la misma sesión (con la crítica automática configurada); descartar lo cierra.
- Estados que añade el servidor al hilo: "Planificando · sin cambios hasta que apruebes", "Plan listo · apruébalo para ejecutarlo o descártalo", "Plan descartado"; mensaje del usuario "Plan aprobado[. nota]".

## Experiencia
- **Ajustes** (botón con icono de ajustes junto a la píldora de modelo, popover `role="dialog"` anclado al compositor, una sección por bloque):
  - Modelo: lista de `capabilities[provider].models` con `hint` (reemplaza a la píldora actual o la píldora abre este panel).
  - Esfuerzo: segmentado "Auto" (null) + `efforts`. Tooltip: "Más esfuerzo = mejores resultados, más lento y caro".
  - Planificar primero: interruptor. Ayuda: "El agente propone un plan sin tocar nada y tú lo apruebas".
  - Permisos: radio "Solo mirar" (read) · "Editar este documento" (design, por defecto) · "Editar y crear documentos" (documents); casillas "Exportar a disco (~/.jav-design/exports)" y "Imágenes remotas" con aviso en `text-danger`: "Permite cargar URLs externas: un documento malicioso podría usarlas para sacar datos".
  - Presupuesto por turno (solo si `supportsBudget`): campo numérico USD vacío = sin límite.
- Los ajustes se recuerdan por proveedor (localStorage) y se envían en cada `agent:send`; una conversación muestra los suyos (`thread.settings`).
- Resumen visible en el compositor: p. ej. chip "Opus · Alto · Plan" y un candado si el nivel es "Solo mirar".
- **Plan pendiente** (`pendingPlan.ready`): tarjeta bajo el último mensaje con el plan, campo opcional "Comentario para el agente" y botones "Aprobar y ejecutar" (primario) / "Descartar". Mientras haya plan pendiente, el compositor dice "Aprueba o descarta el plan para continuar" y el envío normal sigue disponible (enviar descarta el plan).

## Estados
Cargando capacidades (antes de `agents`: controles deshabilitados) · proveedor no instalado · error de validación (aviso con el mensaje del servidor) · ancho mínimo del chat (320 px: el panel cabe sin scroll horizontal) · reduced motion.

## Tareas
| Id | Rol | Qué | Archivos |
|---|---|---|---|
| T1 | ux | Panel de ajustes, tarjeta de plan, copy y estados | src/editor/components/AgentChat.tsx (o un `AgentSettings.tsx` nuevo) |
| T2 | ui | Tipos del protocolo en el editor (`capabilities`, `pendingPlan`, `settings`) y `sendToAgent(settings)`, `decidePlan()` | src/editor/lib/net.ts, src/editor/lib/store.ts, src/core/chat.ts |

## Criterios de aceptación
- [ ] Elegir modelo/esfuerzo cambia los flags reales (verificable en el stream: el turno usa ese modelo).
- [ ] Con "Planificar primero", el primer turno no cambia el documento; "Aprobar y ejecutar" lo ejecuta.
- [ ] Con "Solo mirar", el agente no puede editar (no recibe la herramienta).
- [ ] Capturas de: panel abierto, plan pendiente, chat a 320 px.
