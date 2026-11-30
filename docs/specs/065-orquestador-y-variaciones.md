# 065 · Agentes en paralelo con orquestador y exploración de variaciones

Estado: implementado (núcleo `core/agents/orchestra.ts`, servidor `server/agents/orchestraFlow.ts` y
`orchestraPrompts.ts`, editor «Ejecución»). Resumen vivo en `docs/sprints/agents-chat.md`.

## Problema

El compositor ya lanza varios agentes (spec 021) y variantes (spec 019), pero obliga a la persona a hacer el trabajo
del director:

- **Repartir** exige escribir la parte de cada agente (`parseLaunchSpec` rechaza partes vacías, `group.ts:255`).
- **Variantes** usa direcciones fijas (`LAYOUT_DIRECTIONS`, `variants.ts:43`) o el catálogo de estilos, sin mirar el
  frame: «Dos columnas» sobre un botón. No hay eje «Creativo» ni exploración en serie.
- El único orquestador real (equipos, spec 062) vive en otra pestaña, necesita un frame existente, tiene como mucho
  5 trabajadores y sus trabajadores proponen ops en JSON (más lentos y menos capaces que `jav_batch_design`).

Lo que se pide (y lo que hace pen.dev, `docs.pencil.dev/core-concepts/ai-agents`):

- **Agentes en paralelo 1–6.** La persona escribe UN encargo. Un orquestador lo divide, escribe el encargo de cada
  agente y su zona, los agentes trabajan a la vez con su propia sesión y el orquestador integra y revisa.
- **Explorar variaciones.** Con un eje (Layout, Estilo, Creativo) y un número, los agentes saben qué variar respecto
  al frame. La persona no escribe direcciones. «Una a una» las hace en serie, cada una sabiendo las anteriores.

## Investigación (resumen)

- pen.dev: *Divide and conquer* = el agente principal reparte partes; *Build separate versions* = misma tarea a
  cada agente para comparar (modelo por agente). *Explore variations*: Off o 1–5 después del primer resultado,
  en serie («each variation builds on the previous result»); Layout = nueva disposición con el mismo estilo,
  Style = otra dirección visual, Creative = inspiración de otro campo, puede replantear concepto e interacción.
  Su `spawn_agents` es `[{prompt, containerNodes}]`: un encargo y una zona por agente.
- Anthropic (multi-agent research, building effective agents): *sectioning* (repartir) vs *voting* (versiones);
  cada encargo con objetivo, formato de salida, herramientas y límites; esfuerzo proporcional a la complejidad (no
  lanzar 6 agentes para un botón); decisiones compartidas fijadas antes; pasada de integración al final; ~15× tokens.
- Variaciones divergentes: planificar primero N direcciones con dimensiones explícitas y la regla «cada par difiere
  en ≥ 2 dimensiones» (Luminate, CHI'24); catálogo de arquetipos de layout; en serie, pasar las anteriores con
  «no repitas X»; el juez marca casi-duplicados.

## Decisiones

**D1 · Un lanzador, dos modos y una exploración** (popover «Ejecución», como el de pen.dev, en el botón «Agentes»):

| Control | Valores | Por defecto |
|---|---|---|
| Agentes | 1 · 2 · 3 · 4 · 5 · 6 | 1 |
| Modo (≥ 2 agentes) | Repartir el trabajo · Versiones separadas | Repartir |
| Explorar variaciones | No · 1–5 | No |
| Qué variar | Layout · Estilo · Creativo | Layout |
| Una a una | sí/no (en serie, más profunda) | no con 2+ agentes, sí con 1 |

Con 1 agente y sin variaciones, el compositor es el de siempre. El lanzador antiguo con filas (partes y direcciones
a mano) queda como «Avanzado» para quien quiera fijarlas; nunca es obligatorio.

**D2 · Repartir = grupo planificado (021 + planificador), no el runtime de equipos.** Los agentes de 021 escriben
directo con `jav_batch_design` dentro de su zona (rápido, capaz, ya con presencia, color, hilo propio, Detener y
zona validada en el RPC). Lo que falta es el director:

1. **Plan** (turno de solo lectura del orquestador, `READ_TOOLS`): lee estado, guías y captura; devuelve JSON
   `{ decisions, target: "screens"|"sections", parts: [{ name, brief, criteria[] }] }` con 1..N partes (puede usar
   menos agentes de los pedidos si el encargo es pequeño: se informa). Validado con zod; reintento una vez con el
   error; si falla, se informa y no se lanza nada.
2. **Decisiones compartidas**: van en el encargo de cada agente («Decisiones compartidas: …»). No se aplican
   variables en un lote previo: el orquestador es de solo lectura y los agentes ya pueden crear variables nuevas.
3. **Reparto**: `planContainers` reserva las zonas (pantallas nuevas o secciones del frame elegido) y cada agente
   recibe su `brief` + criterios + las decisiones + las partes de los demás (bloque de 021 D7 ampliado).
4. **Integración**: cuando terminan todos (o fallan), el orquestador vuelve en su sesión (solo lectura): captura,
   audita y devuelve JSON `{ fixes: [{ name, message }] }`; cada corrección (una por agente como mucho) va a la
   sesión de ese agente, que la aplica en su zona. Así el orquestador nunca necesita permisos de escritura sobre
   contenedores ajenos (decisión de implementación: sustituye a «acceso al contenedor completo»).
5. Fallo de un agente: se reintenta una vez con el error en su encargo; si vuelve a fallar, la integración lo
   informa y deja intacto lo terminado.

El runtime de equipos (062) sigue en su pestaña para encargos con dependencias sobre un frame existente.

**D3 · Versiones separadas** = `compare` de 021: misma tarea, modelo por agente, frames lado a lado y el Crítico
puntúa (ya existe el juez de 019).

**D4 · Variaciones con direcciones automáticas.** Antes de lanzar, un turno «director» de solo lectura mira el frame
y devuelve N direcciones `{ label, brief, dims }` distintas en el eje elegido y entre sí (≥ 2 dimensiones de
diferencia). Ejes y lo que varía:

- **Layout**: misma identidad visual (tokens, tipografía, color); cambia disposición, jerarquía y arquetipo.
- **Estilo**: misma estructura y contenido; cambia tipografía, paleta, densidad, forma, elevación y tratamiento.
- **Creativo**: libre; inspiración de otro campo (editorial, señalética, interfaz de juego…), puede replantear
  concepto e interacción manteniendo el objetivo.

Sin frame seleccionado, las variaciones se hacen sobre el resultado del encargo (como pen.dev). Si el director
falla, se usan los presets actuales como respaldo.

**D5 · Una a una.** Se reservan todas las copias al principio, pero se lanza una cada vez; la siguiente recibe las
direcciones y resúmenes de las anteriores y la consigna «ve más lejos o a otro sitio, no repitas …». El juez espera
a la última.

**D6 · Límites.** Máximo 6 agentes trabajando contando grupos, variantes, juez, director/orquestador y equipos
(`runningGrouped` también cuenta `team`). Presupuesto por agente el del compositor; el lanzador muestra «≈ N× el
coste de un mensaje». Los agentes del grupo siguen sin `jav_undo`, importar kits ni abrir/crear documentos.

**D7 · Mejorar el frame = equipos 062 desde «Ejecución»; pestaña Equipo retirada.** Problema: había dos puertas para
repartir trabajo (el popover y una pestaña «Equipo» con su propio formulario de objetivo, proveedor, modelo y límites).
Decisión: el radiogroup «Modo» (con ≥ 2 agentes) gana «Mejorar el frame seleccionado» (hint: un coordinador reparte
tareas sobre ese frame, con dependencias, y revisa; los cambios se aplican al mismo frame). Solo se puede elegir si
`inferTeamTarget` da destino; si lanza, la opción queda `aria-disabled` con el texto del error en `data-tip`.
Incompatible con «Explorar variaciones» (explorar apaga el modo y «No» lo recupera). Admite 1…5 trabajadores: al
elegirlo con 6 se recorta a 5 y la opción 6 queda bloqueada («Como mucho 5 agentes en un equipo»). Lanzar dice «Iniciar
equipo de N» y envía `team:request {launch}` (no `agent:launch`) con proveedor, modelo y esfuerzo de la primera fila,
presupuesto solo en Claude, 3 rondas, 300 000 tokens y 20 min; plan, Crítico o Solo lectura lo bloquean con motivo y el
encargo es obligatorio. Los errores salen por `showError` y el borrador se conserva. El seguimiento pasa al chat:
`features/teams/TeamStatus.tsx` es una tarjeta «Equipo» (objetivo, fase, «N/M tareas · ronda R», participantes que
abren su chat, Detener) con «Detalles» (tareas y dependencias, decisiones, avances, uso, Enviar corrección, Reanudar,
Deshacer encargo, Archivar con confirmación). Un equipo terminado se oculta de la tarjeta con «Ocultar» (sin archivar; por documento, máx. 50, vuelve si se reanuda) y el modo se recuerda en `prefs.multi.team`. Alternativa descartada: dejar la pestaña como vista de solo seguimiento
(volvía a partir el flujo en dos sitios). Verificación: `tests/editor/features/agent/teamLaunch.test.ts` y los estados
`agent-execution-improve`, `agent-team-status` y `s16-team-fixtures`.

## Seguridad

Sin cambios de superficie: todo va por el WS del editor (`agent:launch` ampliado) y los turnos de plan/director son
de solo lectura. El JSON del plan es dato del modelo: validado con zod y topes (nombres `PART_MAX`, briefs ≤ 2000,
criterios ≤ 12), nunca ejecutado; el `brief` va por stdin dentro del bloque delimitado de siempre.

## Tareas

1. core: tipos y validación del plan (`group.ts`/`groupPlan.ts`), eje `creative`, `sequential`, conteo de equipos.
2. server: turno de plan y de director (`prompts.ts`: `planBrief`, `directorBrief`; `launcher.ts`), integración al
   final del grupo (`groupTurns.ts`), secuencia de variantes (`variantsFlow.ts`).
3. editor: popover «Ejecución» (agentes, modo, variaciones, eje, una a una) que sustituye a las filas obligatorias;
   barra de progreso del grupo con «Planificando… · N de M · Integrando».
4. pruebas de dominio, de flujo con runner simulado y capturas `ui-shots`; una prueba real con `--live`.
5. editor (D7): modo «Mejorar el frame seleccionado» en «Ejecución», `TeamStatus` en el chat y retirada de la pestaña Equipo.
