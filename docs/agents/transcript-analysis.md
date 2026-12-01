# Análisis del historial del chat de agentes

Fecha: 2026-11-29 · fuente: `documents/.agents.json` local (21 hilos, 1178 items, 56 turnos; 776 items de octubre y 402 de noviembre).
Herramienta: `npx tsx scripts/analyze-agent-transcripts.ts [--file ruta] [--since AAAA-MM-DD] [--json]`, lógica pura en
`src/core/agents/transcriptStats.ts`, pruebas en `tests/core/agents/transcriptStats.test.ts`.

Privacidad: el script lee el archivo en local, por trozos (un hilo cada vez, tope de 64 MiB por hilo) y solo imprime
agregados: cifras, nombres de herramienta y modelo y categorías de error enmascaradas (sin comillas, rutas, ids ni dígitos;
≤ 120 caracteres). No imprime mensajes, prompts, intents, adjuntos, títulos ni ids, y no usa la red. Este documento solo
contiene agregados.

## Límites de los datos

- **Ops por lote:** desde 2026-11-29 `toolSummary` guarda «intent · N ops» en cada `jav_batch_design`; `batch.opsPerCall` es la media de los lotes que lo llevan (null en historiales anteriores).
- **33 de 49 herramientas fallidas no tienen motivo** (todas de Codex): `applyCodexEvent` solo guarda `item.error?.message`,
  que llega vacío cuando la herramienta MCP devuelve `isError`. Solo se pueden categorizar los errores de Claude.
- **Uso por hilo, no por turno.** Tokens y coste son totales de sesión. Se atribuyen a un rol solo si la sesión sigue
  enlazada en `thread.sessions`. Los hilos antiguos solo tienen `costUsd`, sin tokens.
- **Las 9 críticas son anteriores al formato estructurado** (2026-10-28, 2026-10-29 y 2026-11-21; el bloque JSON llegó
  el 2026-11-28). Hasta que haya hilos nuevos, «0 estructuradas» es lo esperado y no indica un fallo.
- **La regla «captura + auditoría antes de terminar» (prompts.ts) es del 2026-11-29**, posterior a todo el historial.
  El 0 % de auditoría es la línea base anterior a esa regla.
- Muestra pequeña (21 hilos, 1–12 por modelo). Las tasas por modelo son orientativas.

## Rol × proveedor/modelo

| rol | proveedor/modelo | hilos | turnos | herr./turno | turno (mediana / p90, s) |
|---|---|---|---|---|---|
| designer | codex/gpt-6-astra | 11 | 26 | 19.2 | 133 / 311 |
| designer | claude/claude-opus-5-5 | 4 | 8 | 17.6 | 218 / 413 |
| critic | codex/gpt-6-astra | 3 | 6 | 10.0 | 27 / 60 |
| ui (antiguo) | codex/gpt-6-astra | 1 | 6 | 19.2 | 121 / 197 |
| ui / ux (antiguos) | claude/sonnet | 1 | 2 + 2 | 18.0 | 101 / 295 |
| critic | claude/sonnet | 2 | 2 | 5.0 | 34 |
| critic | claude/claude-opus-5-5 | 1 | 1 | 11.0 | 63 |
| designer | codex/gpt-6.1-sol, claude/claude-fable-5-1 | 1 + 1 | 1 + 1 | 15 / 18 | 79 / 157 |

Uso: claude-opus-5-5 suma 8.7 M tokens de caché, 105 k de salida y 9.70 USD en 4 hilos (el Crítico, 147 k tokens).
codex/gpt-6-astra suma 9.4 M de caché y 40 k de salida en 4 hilos con uso (Codex no informa coste). Otros costes antiguos:
fable 2.08 USD, sonnet 1.94 USD y haiku 0.01 USD.

## Herramientas

| herramienta | llamadas | errores | tasa | categorías |
|---|---|---|---|---|
| jav_screenshot | 321 | 18 | 6 % | 9 sin detalle (Codex) · 9 «el editor no respondió a tiempo» |
| jav_batch_design | 254 | 25 | 10 % | 18 sin detalle · 2 fill inválido · 2 clave no reconocida en overrides/props · 1 página inexistente · 1 no es descendiente · 1 src inválido |
| jav_get_nodes | 129 | 5 | 4 % | 5 sin detalle |
| jav_search_nodes | 17 | 1 | 6 % | 1 sin detalle |
| jav_get_guidelines 92 · get_state 45 · find_space 33 · get_variables 24 · set_variables 10 · import_kit 7 · export_react 5 · otras ≤ 3 | | 0 | 0 % | |

- Los 9 tiempos agotados de captura ocurrieron el mismo día, en hilos de Claude, y todos con `id`. Apuntan a un editor en
  segundo plano o bloqueado, no a páginas grandes. De las 18 capturas fallidas, solo 3 tuvieron después una captura
  correcta en el mismo hilo: el agente sigue trabajando sin verificar.
- `jav_audit_design` se usó 1 vez en todo el historial. `jav_get_text_fit` no se usó nunca.

## jav_batch_design

254 llamadas y 25 fallidas (10 %). Todas las fallidas se reintentaron en el mismo turno y 21 de 25 reintentos funcionaron
a la primera. Ningún fallo quedó abandonado, así que los mensajes de error que existen se entienden. Mediana de 5 lotes
por turno de Diseñador.

## Hábitos de verificación (Diseñador, incluidos ui/ux antiguos)

- 46 turnos, 42 con lotes.
- 86 % (36/42) terminan con una captura correcta después del último lote. En los otros 6, el último lote no se vio.
- 1.04 capturas por lote y 0.44 `jav_get_nodes` por lote.
- 0 % de los turnos con lotes usan `jav_audit_design` (antes de la regla nueva).
- El 78 % empiezan con `jav_get_guidelines` o `jav_get_state`.

## Cadena de revisión

- 9 rondas de revisión y 8 de corrección. 9 turnos del Crítico, todos con al menos una captura.
- Releídas con `judgeCritique`: 1 aprobada (11 %), 0 estructuradas y 9 sin bloque, por ser anteriores al formato.
- Sin notas ni hallazgos estructurados que promediar. Hay que repetir el análisis con `--since 2026-11-29` cuando haya
  hilos nuevos.

## Propuestas concretas (no implementadas aquí)

1. **Transcript de Codex (`src/server/agents/transcript.ts · applyCodexEvent`)**: el 67 % de los errores llega sin motivo.
   Problema: `closeTool(thread, item.id, !failed, item.error?.message)` ignora el resultado de la llamada MCP fallida.
   Propuesta: usar `item.error?.message ?? resultText(item.result?.content)` (con la misma `shortError`; comprobar antes
   el campo exacto contra `tests/fixtures/streams/`), y si no hay
   ninguno, guardar `"Error: sin mensaje del proveedor"`. Sin esto, no se puede saber qué descripción confunde a Codex.
2. **`jav_screenshot` (descripción en `src/server/mcp.ts` y error en `server/editor/hub.ts`)**. Problema: «el editor no
   respondió a "screenshot" a tiempo», y el agente sigue sin verificar (15 de 18 fallos sin una captura correcta después).
   Redacción del error: «el editor no respondió a tiempo (15 s): puede estar en segundo plano o ocupado. Reintenta una vez
   esta captura; si vuelve a fallar, dilo en tu respuesta final en vez de dar el diseño por verificado.» En la
   descripción, añadir: «Si falla, no des la sección por verificada.»
3. **`jav_batch_design` / guía de overrides**. Problema: claves no reconocidas en `overrides`/props (2) y rutas de
   instancia que no son descendientes (1). Añadir a la descripción: «En `overrides` van solo propiedades visuales de la
   capa (las de `update`), nunca `children` ni `type`. Los hijos de una instancia se direccionan como `instancia/idHijo`,
   con el id del componente original.» Además, el error «Unrecognized key» debería traducirse y sugerir la clave válida
   más parecida.
4. **`jav_batch_design`: `fill`**. Problema: 2 lotes con `fill: []` o un formato no admitido, aunque el error ya dice
   `fill: null`. Añadir a la descripción: «Quitar un relleno, borde o sombra: `fill: null`, `stroke: null`,
   `shadow: null`, nunca una lista vacía.»
5. **`jav_batch_design`: `src`** (1 fallo) y `page` (1 fallo). Descripción: «`src` solo acepta https://,
   data:image/…;base64 o attachment:<id>. Para fotos usa jav_stock_photo.» y «`page` es el id o el nombre exacto que
   devuelve jav_get_state.»
6. **Prompt del Diseñador (`src/server/agents/prompts.ts`)**. En el 14 % de los turnos con lotes el último lote no se vio.
   La regla nueva («Antes de terminar… jav_screenshot y jav_audit_design del frame raíz») ya lo cubre. Para medir si
   funciona, repetir el análisis con `--since 2026-11-29`. Objetivo: ≥ 95 % de captura tras el último lote y ≥ 80 % de
   auditoría.
7. **Respuesta de `jav_batch_design`**. Con 1.04 capturas por lote, el recordatorio funciona. Para reforzar la regla 6,
   terminar el texto de éxito con «Último paso del turno: jav_screenshot + jav_audit_design del frame raíz.»
8. **Crítico**. No hay datos estructurados todavía. Con hilos nuevos, vigilar `legacyMissing + legacyInvalid` (objetivo:
   0). Si aparecen, repetir en el turno del Crítico que el bloque ```json es obligatorio, va al final y no lleva texto
   después salvo la línea `VEREDICTO:`.
9. **Medición futura (fuera de este alcance)**. Guardar en el item de `jav_batch_design` el número de ops (un entero, no
   su contenido) para poder medir ops por llamada y relacionarlo con los fallos.
