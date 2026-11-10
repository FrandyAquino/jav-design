# Pasada 7 · `scripts/` y la fábrica

Alcance: `scripts/` (31 650 líneas; `ui-shots.ts` sola, 17 090) y `scripts/factory*`. Verificación: `npm run typecheck`
(ahora sobre todo `scripts/`), pruebas de la fábrica (99), una muestra de 7 estados de `ui-shots` que pasa por todo lo
tocado (`variants-legacy`, `web-import-hostile` y uno de cada módulo de `scripts/shots/`) y la protección de puertos
probada a mano (`--port 4173`, `--port 4573`).

## Arreglos (cada uno encima de los problemas que resuelve)

- **I1 · Todo `scripts/` en `npm run typecheck`** (`tsconfig.json` incluía 23 scripts uno a uno: uno nuevo quedaba sin
  comprobar). Salieron 29 errores; entre ellos:
  - **Comprobación que no podía fallar** (`shots/sprint7.ts:407`): `expect(cond, "mensaje")` sin el nombre del estado;
    el mensaje caía en `ok`, un texto no vacío, siempre verdadero.
  - **Tipos de página copiados:** `ui-shots.ts` no exportaba `Page` y cada módulo de `scripts/shots/` declaraba su
    propia versión parcial (`S6Page`, `SetPage`, `WbPage`, `S7Page`), ya distintas. Ahora `scripts/shots/page.ts`.
  - Tablas de teclas y `waitNode` con tipos que no casaban; un `sleep` duplicado sin tipo.
- **I2 · Puertos seguros en un sitio (`scripts/safePorts.ts`)** con `JAV_FIXED_PORTS` del núcleo.
  - **Error real:** `ui-shots` y `smoke-mcp` solo rechazaban `--port` 4573/5173; los puertos derivados (Chrome
    `PORT+1000`, estático y segundo servidor `PORT+2000`) no se comprobaban: `--port 4173` daba a Chrome el 5173. Y las
    listas no coincidían (`factory/sandbox.ts` tenía además el 4574).
- **I3 · Comprobaciones que aprobaban sin probar nada:**
  - `variants-legacy`: si la versión antigua y la actual lanzaban el mismo error, contaba como igual. Ahora un error es
    una diferencia con su motivo.
  - `web-import-hostile`: sin acceso a `~/Downloads`, «no apareció nada» salía verdadero. Ahora se omite y lo dice.
- **I4 · La fábrica cumple lo que dice su documentación:** `factory-improve.sh` deniega también escribir en
  `factory-improve.sh` y `factory-eval.ts` (la guía decía `scripts/factory*`; el código solo cubría `factory.ts` y
  `factory/**`). `SKILL.md` describía el carril de seguridad con otra lista que `SECURITY_PATHS`: ahora apunta a esa
  fuente. Comentario del script corregido (decía que el Bash del agente solo admitía `factory.ts`).

## Fuera de esta pasada (anotado)

- Arnés copiado: arrancar un servidor aislado (4 copias con variables de entorno distintas), lanzar Chrome y un cliente
  CDP (5 copias; el de `ui-shots`/`smoke-mcp` no tiene tiempo máximo ni error), `until` (10+ copias), limpieza de temporales,
  codificadores PNG (9 copias). El arreglo de fondo es un `scripts/harness/` común.
- `page.eval` de `ui-shots` descarta `exceptionDetails`: una excepción en la expresión evaluada vuelve como `undefined`.
  Cambiarlo puede destapar fallos en muchos de los 459 estados; necesita una pasada propia con el recorrido completo.
- `ui-shots.ts` (17 090 líneas): el registro de estados se monta de 4 formas, las banderas por estado (`KEEP_FOCUS`,
  `DIRTY`, `LAST`…) viven lejos de cada estado, y 608 esperas fijas. Depende de `documents/*.jav` de la máquina.
- Fábrica: nombres de agentes, catálogo de comprobaciones y reglas de riesgo repetidos en código, guía y skill;
  `BRAIN_FILE` (`workspace.ts`) y `RULE_PATHS` (`policy.ts`) son conjuntos distintos.
