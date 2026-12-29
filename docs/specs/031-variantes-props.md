# 031 · Variantes y propiedades de componente

Pedido: TASKS.md · Sprint 5 · 5.2 «Variantes y props de componente» (`core` `editor` `export`): conjuntos de variantes (Tamaño, Estado…) con selector en la instancia; props booleanas (mostrar/ocultar), de texto y de intercambio de instancia; exportación React con esas props. pen.dev no las tiene.

Trabajo de la fábrica `20261103-133112-c56a`, ciclo completo. Rama `sprint5/variantes` sobre `c0ed5d2` (`npm test` verde, 2607 pruebas). Modo autónomo: las decisiones están abajo; ninguna pregunta bloquea.

**Nombre que choca:** «variantes» ya existe en el código para la spec 019 (agentes: `core/agents/variants.ts`, `VariantPicker.tsx`, `VariantInfo`, `VariantAxis = "layout" | "style"`, página «Variantes»). Esta spec **no reutiliza ninguno de esos nombres**: sus módulos son `componentVariants.ts` / `componentProps.ts` y sus tipos llevan `VariantSet…` o `ComponentProp…`. En la UI no hay conflicto: «Variante» del Inspector es de componentes; la 019 vive en el chat.

Estado de partida (código leído el 2026-11-03 sobre `c0ed5d2`):
- Componente = frame con `reusable: true`. Instancia = `type: "instance"`, `ref`, `overrides: Record<claveHijo, Partial<NodeProps>>` (clave = id del hijo en el componente, o `idAnidada/idHijo` para internos de una instancia anidada), y desde la 030 `children` con `slotOf` (contenido de slots).
- `expandInstance` (`core/render/resolve.ts`, 211 líneas): clona el componente con ids `inst/id`, aplica `INSTANCE_PROPS` de la instancia en la raíz, expande anidadas (`expandNested`, cadena contra ciclos, `MAX_INSTANCE_DEPTH` 8, `MAX_EXPANDED_NODES` 20 000), aplica overrides y coloca el contenido de slots (`placeSlotContent`).
- `applyOps` (`core/operations/ops.ts`, 980 líneas): al final valida `ref`s, ciclos de componentes (`componentCycles`), temas, tipos de overrides y `checkSlots`; luego normaliza vectores, máscaras y grupos. `duplicate` quita `reusable` a la raíz de la copia; `withoutIds` (pegar) lo quita en todo el subárbol.
- `exportReact.ts` (1472 líneas): `Generator.spec()` saca **automáticamente** una prop `string` por cada texto del componente (`textProps`) y una `ReactNode` por slot (`reactSlots.ts`); `callable()` decide si una instancia sale como llamada `<Card title="…" />` (solo overrides de `text` en textos y sin props de raíz); `componentSource()` escribe la función. Modo HTML: expande cada instancia.
- Compilar de verdad ya existe en dos sitios: `scripts/smoke-mcp.ts` (§5: proyecto temporal con `node_modules` del repo enlazado y `vite build` con `@vitejs/plugin-react` + `@tailwindcss/vite`) y `scripts/ui-shots.ts` (`renderReact20`: esbuild + `react-dom/server`; `tailwindFor`: `@tailwindcss/node`). Las pruebas (`exportReact.slots.test.ts`) solo transpilan con `esbuild.transformSync` (no comprueban tipos).
- Inspector de una instancia hoy: cabecera con «Instancia de X», `ThemeSection`, `SlotSection` («Slots» con «Insertar»), Posición y tamaño… (captura `slot-instance-insert` de esta sesión). Menú contextual de instancia: «Ir al componente principal», «Restablecer cambios», «Desvincular instancia».
- Los kits ya tienen «variantes» como componentes sueltos (`sh-button`, `sh-button-secondary`…): con esta spec se pueden **combinar** en un conjunto sin rehacerlos.

## Objetivo
Que un componente tenga variantes con nombre por ejes (Tamaño: sm/md/lg; Estado: normal/hover/desactivado) y propiedades (mostrar u ocultar una capa, el texto de una etiqueta, qué icono pinta), y que cada instancia las elija con controles en el Inspector en vez de desvincular o de duplicar componentes. Lo mismo lo hace un agente por `jav_batch_design`, y la exportación React lo convierte en props tipadas que compilan.

Fuera de alcance (con motivo):
- **Exponer props de instancias anidadas** («propiedades anidadas» de Figma) y elegir la variante de una instancia anidada desde fuera: igual que los slots (030), una anidada se configura en su componente.
- **Props numéricas, de color o de variante sueltas** (sin conjunto): booleana, texto e intercambio cubren el pedido; el modelo (`type`) deja sitio sin migración.
- **Interacciones/prototipado entre variantes** (hover que cambia de variante): es Sprint de prototipado.
- **Marco visual propio del conjunto en el canvas** (borde discontinuo violeta de Figma): el conjunto es un frame normal; Capas e Inspector lo distinguen. Se puede añadir como chrome después.
- **Conservar overrides sin equivalente al volver a una variante anterior** (Figma los recuerda): aquí se descartan con aviso y se recuperan con ⌘Z.
- **Combinaciones que no existen en la exportación**: el componente React cae en la variante predeterminada (D11).

## Decisiones tomadas

### D1 · Conjunto de variantes = frame que agrupa componentes (no un componente con parches)
Un **conjunto** es un frame normal (no `reusable`) con `variantSet: { axes }`; sus **variantes** son sus hijos directos que son componentes (`reusable: true`) con `variant: { eje: valor }`. Una instancia de una variante es una instancia de siempre: `ref` apunta a **esa** variante.
- **Por qué:** cada variante es un componente completo, así que `expandInstance`, slots, zonas, `revert`, `duplicate`, la exportación HTML y las capturas funcionan **sin cambios** al elegir variante (solo cambia `ref`). Los kits que ya tienen variantes como componentes sueltos se combinan sin rehacerse. La alternativa (un componente con parches por variante) obligaría a una segunda capa de overrides con su precedencia, su exportación por clases condicionales y su migración.
- La variante **predeterminada** es la primera variante del conjunto en orden de capas. Valores por eje: en el orden de `axes[i].values`.

### D2 · Modelo de datos (aditivo en `types.ts`/`schema.ts`; documentos actuales válidos sin migración)
```ts
// types.ts · nuevos tipos (T1)
/** Spec 031 · eje de un conjunto de variantes («Tamaño»). `id` es identificador (también nombre de la prop React). */
export interface VariantSetAxis { id: string; name: string; values: string[] }
export interface VariantSetDef { axes: VariantSetAxis[] }
export type ComponentPropType = "boolean" | "text" | "swap";
interface ComponentPropBase { id: string; name: string }
export interface BooleanPropDef extends ComponentPropBase { type: "boolean"; default: boolean }
export interface TextPropDef extends ComponentPropBase { type: "text"; default: string }
/** `default`: id del componente que pinta por defecto; `preferred`: los que el editor ofrece primero (máx. 8). */
export interface SwapPropDef extends ComponentPropBase { type: "swap"; default: string; preferred?: string[] }
export type ComponentPropDef = BooleanPropDef | TextPropDef | SwapPropDef;
/** Qué campo de la capa controla qué propiedad (id) del componente dueño. */
export interface PropBinding { visible?: string; text?: string; ref?: string }
export type PropValue = boolean | string;

// types.ts · en NodeProps (T1)
/** Solo frames que no son componentes ni están dentro de uno (spec 031): agrupa variantes. */
variantSet?: VariantSetDef;
/** Solo componentes hijos directos de un conjunto: valor por eje (id de eje → valor). */
variant?: Record<string, string>;
/** Solo componentes sueltos o conjuntos: propiedades que configuran sus instancias. */
componentProps?: ComponentPropDef[];
/** Solo descendientes estrictos de un componente: campos controlados por una propiedad. */
bind?: PropBinding;
/** Solo instancias: valor por id de propiedad. Ausente = el `default` de la propiedad. */
propValues?: Record<string, PropValue>;
```
- **Topes** (constantes exportadas por T1, ver contrato): 1–4 ejes, 1–16 valores por eje, 64 variantes por conjunto, 24 propiedades por dueño, 8 preferidos, nombres de eje/propiedad 1–40 caracteres de una línea, valores de eje 1–40, texto de una propiedad ≤ 2000.
- **Ids de eje y de propiedad:** `/^[a-z][A-Za-z0-9]{0,31}$/` (camelCase: son el nombre de la prop React tal cual), únicos entre ejes y propiedades del mismo dueño, y fuera de `RESERVED_PROP_IDS` (palabras reservadas de JS/TS, `children`, `className`, `key`, `ref`, `__proto__`, `constructor`, `prototype`). El editor los genera del nombre con `propIdFrom` («Mostrar icono» → `mostrarIcono`, sin tildes; si choca, `mostrarIcono2`).
- `schema.ts` (aditivo en `propsShape`, con mensajes en español): `variantSet` objeto estricto con `superRefine` (ids y valores repetidos); `variant` registro `propId → valor` con `noReservedKeys`; `componentProps` lista de uniones discriminadas estrictas por `type`; `bind` objeto estricto con ids; `propValues` registro con `noReservedKeys`, valores `boolean | string ≤ 2000`. **Ninguna de las cinco claves entra en `OverridePatchSchema`** (como `slot`/`slotOf`): se añaden a la desestructuración de `overridableShape`.
- `repairDocument`: el bucle genérico de `propsShape` ya descarta un valor con forma inválida; además `repairComponentModel` (en `componentProps.ts`, llamado tras `repairSlots`) quita las cinco claves de los overrides y las que están en un tipo de nodo imposible (`variantSet` en no-frame, `variant`/`componentProps` en no-componente-ni-frame, `propValues` en no-instancia). Lo estructural (un `bind` a una propiedad que ya no existe, una variante con combinación repetida en un documento manipulado) se **conserva** y se ignora al pintar.

### D3 · Reglas (puras, al final de cada lote)
`applyOps` llama, tras `checkSlots`, a `checkVariantSets(doc, ctx.marked)` y `checkComponentProps(doc, ctx.marked)` (mismo contrato que `checkSlots`: `{ errors, warnings }`; el primer error rechaza el lote con su op). Un problema en algo **tocado** es error; lo que el lote causa sin tocarlo (borrar una propiedad con capas vinculadas) es aviso. Las claves fuera de sitio que llegan pegando o duplicando se **quitan con aviso** (como `slotOf` en la 030), para que copiar/pegar y ⌘D nunca fallen. Mensajes exactos (son para agentes: llevan ids; los nombres van entre «», en una línea y recortados con `slotLabel`):

| Caso | Tipo | Texto |
|---|---|---|
| `variantSet` en no-frame o en un componente | error | `variantSet: solo un frame que no es componente puede ser un conjunto de variantes (tipo "<tipo>")` |
| conjunto dentro de un componente o instancia | error | `variantSet: «<set>» está dentro del componente «<comp>»; un conjunto de variantes va fuera de los componentes` |
| hijo directo no componente | aviso | `«<hijo>» está en el conjunto «<set>» pero no es un componente: no es una variante` |
| variante sin valor para un eje | error | `«<v>» no tiene valor para "<eje>" en el conjunto «<set>»; añade "variant": {"<eje>": "<valor>"}` |
| clave que no es eje | error | `«<v>»: "<clave>" no es una propiedad de variante de «<set>» (ejes: <ids>)` |
| valor fuera del eje | error | `«<v>»: "<valor>" no es un valor de "<eje>" (valores: <valores>)` |
| combinación repetida | error | `«<v>» y «<otra>» tienen la misma combinación (<eje>=<valor>, …); cada variante necesita una distinta` |
| más de 64 variantes | error | `el conjunto «<set>» tiene <n> variantes; máximo 64` |
| `variant` fuera de un conjunto o en no-componente | aviso, se quita | `variant ignorado en «<nombre>»: no es un componente dentro de un conjunto de variantes` |
| `componentProps` en una variante | error | `componentProps: «<v>» es una variante; las propiedades van en el conjunto «<set>»` |
| `componentProps` en algo que no es componente ni conjunto | aviso, se quita | `componentProps ignorado en «<nombre>»: solo un componente o un conjunto de variantes tiene propiedades` |
| id repetido o igual a un eje | error | `componentProps: "<id>" está repetido o es un eje del conjunto` |
| `swap` con algo que no es componente | error | `componentProps "<id>": "<ref>" no es un componente (reusable: true)` |
| `swap` que crearía un ciclo | error | `componentProps "<id>": «<comp>» contiene a «<dueño>»; intercambiarlo crearía un ciclo` |
| `bind` fuera de un componente o en su raíz | aviso, se quita | `bind ignorado en «<nombre>»: solo las capas de dentro de un componente se vinculan` |
| `bind` a propiedad inexistente (tocado) | error | `bind.<campo>: «<nombre>» apunta a "<id>", que no es una propiedad de «<dueño>» (propiedades: <ids>)` |
| `bind` a propiedad que el lote quitó | aviso | `<n> capas de «<dueño>» siguen vinculadas a "<id>", que ya no existe: se ignora el vínculo` |
| campo/tipo incompatible | error | `bind.text: solo un texto puede vincular su contenido (tipo "<tipo>")` · `bind.ref: solo una instancia puede ser intercambiable (tipo "<tipo>")` · `bind.<campo>: "<id>" es una propiedad <de texto/booleana/de intercambio>; usa una <esperada>` |
| instancia intercambiable con cambios propios | error | `«<nombre>» es intercambiable ("<id>"): solo admite posición y tamaño propios; quita <claves>` |
| `propValues` en no-instancia | aviso, se quita | `propValues ignorado en «<nombre>»: solo las instancias tienen valores de propiedades` |
| clave que no es propiedad | error | `propValues: "<id>" no es una propiedad de «<comp>» (propiedades: <ids>)` |
| tipo de valor | error | `propValues.<id>: «<comp>» espera <true o false / un texto / el id de un componente>` |
| intercambio con ciclo | error | `propValues.<id>: «<x>» contiene a «<comp>»; crearía un ciclo` |

- **Dueño de una propiedad:** para una capa, el ancestro `reusable` más cercano; si ese componente es variante, el conjunto (`propOwnerOf`). Para una instancia, el componente de su `ref` o su conjunto (`propDefsOf`).
- «Instancia intercambiable» (con `bind.ref`): solo admite como propias `name`, `x`, `y`, `width`, `height`, `min*`/`max*`, `absolute`, `constraintX/Y` y `visible` (vinculado o no). Sin `overrides`, `propValues`, `children` ni pintura propia: así el canvas y la llamada React (`<Icono className="…" />`) coinciden siempre.
- Ciclos: `swapCycle(doc, ownerId, compId)` = `compId` es el dueño, una de sus variantes o contiene (por `ref` o por `default`/valores de intercambio, transitivamente) al dueño. `expandInstance` además mantiene su cadena de ciclos (defensa en profundidad).

### D4 · Ops: una sola op nueva, `setInstance` (sin herramientas MCP nuevas)
Definir conjuntos, ejes, propiedades y vínculos es `insert`/`update`/`move`/`duplicate` normales con los campos de D2. Configurar una instancia es:
```json
{"op":"setInstance","id":"btn1","variant":{"size":"lg"},"props":{"label":"Pagar","showIcon":false,"icon":"ico-heart"}}
```
- `id`: instancia o `@alias`. Si no es instancia: `setInstance: «<x>» no es una instancia`. Ni `variant` ni `props`: `setInstance necesita "variant" o "props"`.
- `variant`: claves = id de eje o su nombre (sin distinguir mayúsculas ni tildes); valores exactos o sin distinguir mayúsculas. El componente debe ser variante de un conjunto (`setInstance: «<comp>» no tiene variantes`). Se elige con `pickVariant` (D5); si ninguna variante tiene todos los valores pedidos: `setInstance: ninguna variante de «<set>» tiene <eje>=<valor> y <eje>=<valor> (variantes: <hasta 8 combinaciones>)`. Luego, en la misma op: `ref` = la elegida, overrides y contenido de slots traducidos (D6).
- `props`: claves = id o nombre; `null` vuelve al valor por defecto (borra la clave). Tipos y ciclos los valida `checkComponentProps` al final del lote. Además **quita los overrides que esconderían el valor** (D7): `overrides[c].text` de las capas vinculadas a esa prop de texto y `overrides[c].visible` de las vinculadas a esa booleana.
- Con las dos, primero la variante y después las props.
- `batchReport`: entrada `{ op: "setInstance", target, keys }` y frase ««Botón» → size=lg, label». `mcp.ts` añade `"setInstance"` al `enum` de ops.
- `update { propValues }` (sustituye el registro) y `update { ref }` (cambio de variante «en bruto», sin traducir) siguen valiendo y se validan igual.
- **Por qué una op y no campos sueltos:** la traducción de overrides y slots al cambiar de variante es la misma para la persona y para un agente; si viviera en el editor, un agente tendría que reimplementarla. `setInstance` es de nodo (no lanza procesos ni toca disco): no necesita herramienta propia.

### D5 · Elegir variante (`pickVariant`, puro)
Entre las variantes con **todos** los valores pedidos, gana la que conserva más valores actuales de los demás ejes, por prioridad de eje (el primero pesa más: comparación lexicográfica de coincidencias en el orden de `axes`); empate → orden de capas. Así «Tamaño: lg» desde «sm · hover» va a «lg · hover» si existe y si no a «lg · normal» (o la primera lg). El Inspector usa la misma función para ver qué pasará y para desactivar valores sin ninguna variante.

### D6 · Cambiar de variante: overrides y slots se traducen por camino de nombres
- **Camino de capa** (`layerPath(comp, nodeId)`): segmentos `nombre#k` desde la raíz del componente (sin incluirla), donde `nombre` es `name` o el tipo y `k` el ordinal entre hermanos con el mismo `nombre` (`Contenido#0/Etiqueta#0`). Las variantes hechas duplicando (lo habitual, y lo que hace «Añadir variante») comparten caminos aunque sus ids difieran.
- **Overrides:** cada clave del componente viejo se lleva a la capa con el mismo camino **y el mismo tipo** del nuevo; en claves `anidada/hijo` solo se traduce el primer segmento (los internos de la anidada no cambian si su `ref` es el mismo; si no existen, se conservan y se ignoran al pintar, y el lote avisa: `«<inst>»: <n> cambios de instancias anidadas no alcanzan ninguna capa en «<variante>» y no se aplican`; donde la ruta sigue siendo válida no hay aviso, #31). Lo que no tiene equivalente se **descarta** con un aviso: `«<inst>»: <n> cambios no tienen capa equivalente en «<variante>» y se quitaron` (⌘Z los devuelve).
- **Slots:** el `slotOf` de cada capa de contenido se traduce al slot del nuevo componente con el mismo camino; sin equivalente, el contenido **se conserva** como huérfano (regla de la 030: no se pinta, lo avisan el lote, Capas e Inspector) y vuelve a su sitio si se elige otra variante que tenga ese slot.
- **`propValues`:** se conservan tal cual (las propiedades son del conjunto, compartidas por todas sus variantes).
- Tamaño de la instancia: sus `width`/`height` propios se conservan (la persona los fijó); sin ellos, mide lo que la variante nueva.

### D7 · Precedencia en una capa de una instancia (de menos a más)
1. **Variante elegida** (`ref`): el árbol base, con los valores de sus capas.
2. **`default` de la propiedad** vinculada (si la instancia no da valor).
3. **`propValues`** de la instancia.
4. **`overrides`** explícitos de esa capa: ganan siempre.

Por qué gana el override: es el mecanismo explícito de siempre y así un documento donde se vincula una capa que ya tenía textos cambiados en sus instancias no pierde nada. Para que no haya dos fuentes de verdad en el uso normal:
- El editor, al editar un campo **vinculado** de una capa interna de instancia (texto en el canvas, Inspector, ojo de Capas), escribe la **propiedad** (`setInstance props`) y no un override (`boundEditOps`, D14).
- `setInstance props` borra los overrides que la esconderían (D4).
- Un agente que hace `update "inst/etiqueta" {text}` sigue escribiendo un override (sin magia); la guía le dice que use `setInstance`.
- El componente principal se pinta con los valores de sus capas, no con los `default`; el editor mantiene ambos iguales (cambiar el `default` actualiza las capas vinculadas en el mismo lote; crear una propiedad desde una capa toma su valor como `default`).

### D8 · Render: `expandInstance` aplica los vínculos antes que los overrides
En `expand`, tras clonar y copiar `INSTANCE_PROPS` y **antes** de `expandNested`: `bindProps(doc, inst, comp, root)` (módulo nuevo `core/render/bindings.ts`) recorre el clon sin entrar en instancias anidadas y, para cada capa con `bind`, con el valor efectivo (`propValues` ⊕ `default`): `visible` = valor booleano; `text` = valor; `ref` = valor si es un componente válido (si no, el de la capa). Después siguen `expandNested` (que expande ya con el `ref` intercambiado y su cadena de ciclos), overrides y slots, sin cambios. Las anidadas aplican **sus** propiedades en su propia expansión.
- Atajo: si la instancia no tiene `propValues` y el componente no tiene capas con `bind` (caché `WeakMap<JavNode, boolean>` por nodo de componente), `bindProps` no hace nada: los documentos actuales pintan igual y al mismo coste.
- `exportHtml`, `jav_screenshot`, Capas y el canvas no cambian: todos pintan lo expandido.
- `detachOps` (`edit.ts`): la copia desvinculada quita `bind`, `componentProps`, `variant`, `variantSet` y `propValues` de todo el subárbol (como ya quita `slot`/`slotOf`).

### D9 · Exportación React: un conjunto = una función con props tipadas
Lógica nueva en `core/export/reactProps.ts`; `exportReact.ts` solo recibe ganchos aditivos.
- **Componente suelto con `componentProps`:** las props declaradas se añaden a la firma con su tipo y `default`; los textos **sin** `bind` siguen saliendo como props automáticas (`textProps`) como hoy; los vinculados usan la prop declarada. Un componente sin `componentProps` sale exactamente igual que hoy (prueba de no regresión).
- **Conjunto:** una sola función con el nombre del conjunto (`pascal(name)`), sin props automáticas de texto (los ids de los textos difieren entre variantes); props = ejes (unión de literales) + `componentProps` + slots (por nombre de slot, unión de todas las variantes) + `className`. Cuerpo: un `if` por variante no predeterminada y el `return` final con la predeterminada:
```tsx
import type { ComponentType, ReactNode } from "react";

export function Boton({ size = "md", state = "normal", label = "Comprar", showIcon = true, icon: IconSwap = IconoFlecha, children, className }: { size?: "sm" | "md" | "lg"; state?: "normal" | "hover" | "desactivado"; label?: string; showIcon?: boolean; icon?: ComponentType<{ className?: string }>; children?: ReactNode; className?: string }) {
  if (size === "sm" && state === "normal") return (
    <div className={`flex … ${className ?? "w-[96px] h-[32px]"}`}>…</div>
  );
  …
  return (
    <div className={`flex … ${className ?? "w-[120px] h-[40px]"}`}>
      {showIcon && <IconSwap className="size-4 shrink-0" />}
      <p className="…">{label}</p>
    </div>
  );
}
```
  - `className` sin `default` en conjuntos: cada variante tiene su caja (`className ?? "<cajas de esa variante>"`).
  - Una combinación que no existe cae en la predeterminada (el editor nunca la produce: `ref` siempre es una variante real).
- **Tipos:** eje → unión de `JSON.stringify(valor)`; booleana → `boolean`; texto → `string`; intercambio → `ComponentType<{ className?: string }>` (todos los componentes exportados aceptan `className` y tienen todas sus props opcionales, así que encajan). Import `import type { ComponentType, ReactNode } from "react"` solo con lo que se use.
- **Pintado de capas vinculadas** dentro de la función: `bind.text` → `{label}`; `bind.visible` → `{showIcon && (…)}` (la capa se escribe sin su `visible` propio); `bind.ref` → `<IconSwap className="<caja de la anidada>" />`. El alias local del intercambio es `pascal(id) + "Swap"` y, si choca con una función exportada o con otro alias, `…Swap2`, `…Swap3` (`swapAlias`). El `default` registra y exporta la función de ese componente (las declaraciones de función se elevan: el orden no importa).
- **Llamada** (`callable`): además de lo de hoy, vale si los overrides solo tocan `text` de textos automáticos **o vinculados** a una prop de texto. Salen: los ejes cuyo valor difiere de la predeterminada (`size="lg"`), cada `propValues` explícito (`showIcon={false}`, `label="Pagar"` con `jsxAttr`, `icon={IconoCorazon}`) y el override de un texto vinculado como su prop (gana, D7). Lo demás sale expandido como hoy (correcto visualmente).
- Modo HTML (spec 028) y `exportHtml`: sin cambios (expanden).
- **Seguridad del código generado:** ids de prop y eje ya son identificadores validados y no reservados; valores y textos solo como literales `JSON.stringify`/`jsxAttr`; nombres de capa nunca como código.

### D10 · Compilar de verdad (gate de AGENTS.md)
- **Script nuevo `scripts/check-react-export.ts`** (T3), reutilizando el método de `smoke-mcp.ts §5`: construye en memoria (solo `core`, sin servidor) el documento de prueba `variantsFixture()` (conjunto «Botón» con ejes `size` sm/md/lg y `state` normal/hover/desactivado y 5 variantes, props `label` texto, `showIcon` booleana e `icon` intercambio con 2 iconos preferidos, un slot «Acciones»; un componente suelto «Tarjeta» con una booleana; un componente sin props; una pantalla con 6 instancias que cubren predeterminada, otra variante, prop de texto, booleana a `false`, intercambio y un override que gana). Exporta la pantalla con `exportReact`, escribe en `mkdtemp(tmpdir(), "jav-react-")` `src/Pantalla.tsx`, el tema, `src/main.tsx`, `src/index.css` (`@import "tailwindcss"` + tema), `index.html` y un `tsconfig.json` estricto (`jsx: react-jsx`, `moduleResolution: bundler`, `noEmit`, `types: []`); enlaza `node_modules` del repo; ejecuta **`node_modules/.bin/tsc -p <tmp>`** (con `spawnSync`, sin shell) y **`vite build`** (API, `@vitejs/plugin-react` + `@tailwindcss/vite`, `logLevel: "warn"`); comprueba que el CSS compilado contiene las clases de cada variante y el JS los textos; borra el directorio en `finally` (salvo `--keep`); sale con 1 si algo falla. Exporta `buildReactProject(files): Promise<{ dir: string; dist: string; css: string; js: string }>` para `ui-shots`. Se añade a `include` de `tsconfig.json`.
- **Prueba** `tests/core/export/exportReact.variants.tsc.test.ts` (T3): el mismo fixture pasa `tsc` (spawn, ~2 s con TS 7) para que una regresión de tipos (unión, `ComponentType`, alias) rompa `npm test`, no solo el script.
- **Comparación con `jav_screenshot`:** estado `variants-export` de `ui-shots` (T7) — ver Estados.

### D11 · Agentes (MCP y guías; sin herramientas nuevas)
- `jav_get_state` (aditivo en `rpc.ts`, como `slotsEntry`): cada `components[]` gana, si aplica, `variantOf` (id del conjunto) y `variant` (valores), y `props` (definiciones, solo componentes sueltos con propiedades); y una lista nueva `variantSets: [{ id, name, page, axes, variants: [{ id, name, values }], props }]` solo si hay conjuntos. `jav_get_nodes` ya devuelve `propValues`, `bind`, etc. (son props).
- `jav_batch_design` (`mcp.ts`): `"setInstance"` en el `enum` y una línea en la descripción: «Variantes y propiedades: un frame con variantSet agrupa componentes-variante (variant: {eje: valor}); componentProps en el componente o el conjunto; bind en sus capas; en una instancia, {"op":"setInstance","id":"…","variant":{…},"props":{…}}. Guía: jav_get_guidelines("components").»
- `guidelines.ts`: una línea en `OPS_REFERENCE` tras la de Slots y un bloque «Variantes y propiedades» al final de `components` (texto en Técnico · T4). `skills/jav-design/SKILL.md`: tres líneas en la parte de componentes.
- **Controles iguales que la persona:** todo entra por `batch` → `refuseReadOnly` (el Crítico no puede), `zoneOf`/`zoneViolations` (un agente de grupo puede configurar instancias de su zona; definir propiedades o variantes en un componente fuera de su zona se rechaza entero, como cualquier cambio), firma y presencia. `toolsFor` no cambia.

### D12 · Editor: Inspector
Cuatro secciones nuevas, cada una decide sola si se pinta (lógica en su `*Model.ts`, como `SlotSection`). `Inspector.tsx` solo las importa y monta (4 líneas): `VariantsSection` y `ComponentPropsSection` tras `SlotSection`; `PropBindingSection` tras `AppearanceSection`; `InstanceSection` justo tras la cabecera (antes de `ThemeSection`), porque elegir variante y props es lo primero que se toca en una instancia.

1. **`InstanceSection`** (instancia cuyo componente tiene variantes o propiedades; nada si no):
   - Sección «Variante» (si es de un conjunto): una fila por eje, `Field` con el nombre del eje y un `Segmented` si el eje tiene ≤ 3 valores de ≤ 8 caracteres, o un `SelectInput` si no. Valor actual = el de su `ref`. Un valor sin ninguna variante: opción con `blocker` «Ninguna variante tiene «lg»». Elegir → `setInstance { variant: { eje: valor } }`, lote «Cambiar variante». Debajo, si el lote anterior avisó de cambios descartados, nada extra: el aviso del lote basta.
   - Sección «Propiedades» (si hay): booleana → `Switch` con el nombre; texto → `Field` + `TextInput` (`placeholder` = default); intercambio → `Field` + botón disparador `h-7 bg-field` con `Component` 12 + nombre del componente actual y menú `Popover role="menu"` `align="left"` `w-[240px] max-h-[280px] overflow-y-auto` con grupos «Preferidos» y «Todos los componentes» (sin el propio ni los que crearían ciclo). Cada cambio → `setInstance { props }`, lote «Cambiar propiedad». Acción de la sección: `IconButton` `RotateCcw` 12 «Restablecer propiedades» (`setInstance` con todas a `null`, lote «Restablecer propiedades»), `aria-disabled` con «Sin cambios» si no hay `propValues`. Un valor distinto del default lleva el texto del control en `text-fg`; el default, `text-muted` (patrón «heredado» de `SelectInput muted`).
2. **`VariantsSection`** (componentes y conjuntos):
   - **Componente suelto:** sección «Variantes», nota 11 px `text-muted` «Agrupa este componente con sus variantes (Tamaño, Estado…).» y botón «Añadir variante» (`h-7 bg-field`, `Plus` 13) → crea el conjunto alrededor y una segunda variante (lote «Añadir variante»), selecciona la nueva.
   - **Conjunto:** sección «Variantes» con un bloque por eje: `TextInput` del nombre + `IconButton` `X` 12 «Quitar «Tamaño»» (`aria-disabled` «Un conjunto necesita al menos una propiedad de variante» con un eje, o «Quitarla dejaría variantes repetidas: <a> y <b>»); valores en filas `h-7` (`TextInput` + `X` «Quitar «lg»», bloqueado con «<n> variantes usan «lg»; cámbialas antes»); «Añadir valor» (texto `text-[11px] text-accent-soft hover:underline`). Pie: «Añadir propiedad de variante» (mismo estilo de texto) y botón «Añadir variante». Renombrar un valor actualiza todas las variantes que lo usan en el mismo lote («Valores de variante»).
   - **Variante:** sección «Variante»: un `SelectInput` por eje (`blocker` «Ya existe «sm · hover»» si la combinación es de otra variante) y nota «Variante de «Botón»» con botón de texto «Seleccionar conjunto». Lote «Propiedad de variante».
3. **`ComponentPropsSection`** (componente suelto o conjunto; en una variante, nada — la nota de «Variante» lo explica: «Las propiedades se definen en el conjunto»): sección «Propiedades» con acción `IconButton` `Plus` 12 «Añadir propiedad» que abre `Popover role="menu"` `align="right"` con «Booleana (mostrar u ocultar)», «Texto», «Intercambio de instancia» (este, `aria-disabled` «No hay otros componentes en el documento»). Fila por propiedad `h-8`: icono de tipo 12 (`ToggleLeft` / `Type` / `ArrowLeftRight`, `text-component`) · `TextInput` del nombre · valor por defecto compacto (`Switch` sin etiqueta con `aria-label` «Valor por defecto de «Mostrar icono»», `TextInput`, o disparador del componente) · `X` 12 «Quitar «Mostrar icono»». Bajo la fila, 11 px `text-muted`: «2 capas vinculadas» / «Sin capas vinculadas». En intercambio, «Preferidos» con la misma lista y «Añadir preferido» que los sugeridos de slot (030 · D8); con 8, «Máximo 8 preferidos». Quitar una propiedad quita también sus vínculos y los `propValues` de sus instancias (lote «Quitar propiedad»).
4. **`PropBindingSection`** (capa estricta dentro de un componente o variante, no dentro de una instancia): sección «Propiedad del componente» con filas `Field`: «Mostrar» (toda capa: booleanas), «Texto» (solo textos: de texto), «Componente» (solo instancias anidadas: de intercambio). Cada una es un `SelectInput` con «Ninguna», las propiedades del tipo y «Nueva propiedad…» (crea con nombre = nombre de la capa y default = su valor, y la vincula: lote «Crear propiedad»). En un conjunto, vincular una capa vincula también la capa con el mismo camino en las demás variantes (si existe). Una instancia anidada con cambios propios: «Componente» `aria-disabled` con «Quita sus cambios propios para hacerla intercambiable».

### D13 · Menú contextual y Capas
- Menú (`canvas/variantMenu.ts`, aditivo en `contextMenuModel.ts`): con ≥ 2 componentes sueltos seleccionados, «Combinar como variantes» (desactivada con motivo: «Elige componentes que no estén ya en un conjunto» · «Elige componentes del mismo contenedor»); con un componente suelto o una variante, «Añadir variante»; sobre una capa dentro de un componente, «Crear propiedad de visibilidad», «Crear propiedad de texto» (solo textos) y «Crear propiedad de intercambio» (solo instancias anidadas; desactivada con el motivo de D12.4). «Restablecer cambios» de una instancia también quita `propValues` y se activa si hay overrides **o** valores. Sin atajos nuevos.
- «Combinar como variantes»: un lote que inserta un frame conjunto en el sitio del primero (`layout: "horizontal"`, `wrap: true`, `gap: 24`, `padding: 24`, `width`/`height` `hug`, sin relleno, nombre = el del primer componente), mueve dentro los componentes en orden de capas y da a cada uno `variant: { variante: <su nombre> }` con el eje `{ id: "variante", name: "Variante", values: <nombres sin repetir> }` (repetidos → «Nombre 2»). Selecciona el conjunto.
- Capas (`layers/variantLayers.ts`, aditivo en `LayersPanel.tsx`): el conjunto lleva el icono `Boxes` 12 `text-component` y nombre en `text-component`; cada variante, a la derecha, un chip 11 px `text-muted` `max-w-[96px] truncate` con sus valores «sm · hover» (`data-tip` con «Tamaño: sm · Estado: hover»; nombre accesible «…, variante sm, hover»); una capa con `bind`, un `Link2` 11 `text-component/80` tras el nombre con `data-tip` «Vinculada a «Etiqueta»» (nombre accesible «…, vinculada a Etiqueta»). Bajo 220 px de panel, chips fuera (`@container`, como la 030).

### D14 · Ediciones de campos vinculados desde el editor
`services/net.ts · updateNode(id, props)` pasa antes por `boundEditOps(doc, id, props)` (T2, puro): si `id` es `inst/hijo` de primer nivel y `hijo` tiene `bind` para `text`/`visible` con dueño = componente (o conjunto) de esa instancia, devuelve `[{ op: "setInstance", id: inst, props: { [prop]: valor } }]`; si no, `null` y sigue el `update` de siempre. Cubre texto en el canvas (`NodeView`), Inspector y el ojo de Capas sin tocar esos archivos.

### D15 · Deshacer, `revert`, zonas, slots
- Cada acción del editor es **un** lote con nombre: «Combinar como variantes», «Añadir variante», «Propiedad de variante», «Valores de variante», «Cambiar variante», «Cambiar propiedad», «Restablecer propiedades», «Crear propiedad», «Editar propiedad», «Quitar propiedad», «Vincular propiedad». Un ⌘Z deshace cada uno.
- `revert.ts` y `zones.ts`: sin cambios de código; registran y comparan nodos enteros, así que las claves nuevas entran solas (pruebas en T2).
- Slots (030): conviven sin regla nueva salvo la traducción de D6. Una variante puede tener sus propios slots; el contenido vive en la instancia.

## Experiencia
1. **Combinar.** En «Componentes», la persona selecciona «Botón sm», «Botón md» y «Botón lg» → clic derecho → «Combinar como variantes». Aparece el frame «Botón sm» con los tres dentro; Inspector «Variantes» muestra el eje «Variante» con «Botón sm», «Botón md», «Botón lg». Renombra el eje a «Tamaño» y los valores a «sm», «md», «lg» (cada edición es un lote). «Añadir propiedad de variante» → «Estado» con el valor «Predeterminado» en las tres; lo renombra «normal». «Añadir variante» sobre «Botón md» → «Botón md 2» con la siguiente combinación libre; la persona le pone «Estado: hover» y le cambia el relleno.
2. **Propiedades.** Selecciona el texto «Comprar» dentro de «Botón md» → «Propiedad del componente» → «Texto» → «Nueva propiedad…»: se crea «Comprar» (texto, `default` «Comprar») vinculada en las cinco variantes. Selecciona el icono → «Mostrar» → «Nueva propiedad…» (booleana «Icono», `true`). Selecciona la instancia anidada del icono → «Componente» → «Nueva propiedad…» (intercambio). En el conjunto, «Propiedades» lista las tres; renombra «Comprar» a «Etiqueta» y añade «Corazón» a preferidos.
3. **Usar.** En una pantalla, selecciona una instancia «Botón»: el Inspector muestra arriba «Variante» (Tamaño `Segmented` sm/md/lg, Estado sm…) y «Propiedades» («Icono» `Switch`, «Etiqueta» campo, «Icono intercambiable» con el menú Preferidos/Todos). Tamaño → lg: la instancia cambia de variante, conserva su etiqueta «Pagar» y su contenido de «Acciones». Doble clic en la etiqueta en el canvas y escribir «Pagar ya» cambia la propiedad (no un override). ⌘Z deshace cada paso.
4. **Exportar.** «Copiar como React»: `export function Boton({ size = "md", state = "normal", label = "Comprar", … })` y en la pantalla `<Boton size="lg" label="Pagar" showIcon={false} />`. Compila con Vite + Tailwind v4 y coincide con el canvas.
5. **Agente.** `jav_get_state` da `variantSets`; el agente hace `{"op":"setInstance","id":"cta","variant":{"size":"lg"},"props":{"label":"Pagar"}}` y ve el resultado con `jav_screenshot`.

Copy exacto (editor):
- Secciones: «Variante», «Variantes», «Propiedades», «Propiedad del componente».
- Botones y menús: «Añadir variante», «Añadir valor», «Añadir propiedad de variante», «Añadir propiedad», «Booleana (mostrar u ocultar)», «Texto», «Intercambio de instancia», «Preferidos», «Añadir preferido», «Todos los componentes», «Restablecer propiedades», «Seleccionar conjunto», «Combinar como variantes», «Crear propiedad de visibilidad», «Crear propiedad de texto», «Crear propiedad de intercambio», «Ninguna», «Nueva propiedad…», «Mostrar», «Texto», «Componente».
- Notas: «Agrupa este componente con sus variantes (Tamaño, Estado…).» · «Variante de «Botón»» · «Las propiedades se definen en el conjunto» · «2 capas vinculadas» / «1 capa vinculada» / «Sin capas vinculadas».
- Nombres accesibles y tooltips: «Quitar «Tamaño»», «Quitar «lg»», «Quitar «Mostrar icono»», «Valor por defecto de «Mostrar icono»», «Quitar «Corazón» de preferidos», «Vinculada a «Etiqueta»», «Tamaño: sm · Estado: hover».
- Motivos: «Ninguna variante tiene «lg»» · «Ya existe «sm · hover»» · «Un conjunto necesita al menos una propiedad de variante» · «Quitarla dejaría variantes repetidas: «A» y «B»» · «N variantes usan «lg»; cámbialas antes» · «No hay otros componentes en el documento» · «Máximo 8 preferidos» · «Máximo 24 propiedades» · «Máximo 64 variantes» · «Sin cambios» · «Elige componentes que no estén ya en un conjunto» · «Elige componentes del mismo contenedor» · «Quita sus cambios propios para hacerla intercambiable».
- Valores nuevos por defecto: eje «Propiedad» (id `propiedad`) con valor «Predeterminado»; propiedad booleana «Visible», texto «Texto», intercambio «Componente» (si se crean desde el menú y no desde una capa); combinación nueva de «Añadir variante»: el primer valor libre del último eje; si no queda, se añade «Variante N» al primer eje.

Teclado: todos los menús son `Popover role="menu"` (flechas, Inicio/Fin, Enter, Esc devuelve el foco al disparador); `Segmented` con ←/→; `Switch` con Espacio. Sin atajos nuevos (no cambia `ShortcutsDialog`).

## Estados
- **Documento sin variantes ni propiedades (todos los actuales):** idéntico a hoy: ninguna sección nueva en instancias, componentes sin «Propiedades» salvo la entrada «Variantes» con «Añadir variante» (y «Propiedades» con «Añadir propiedad» vacía: nota «Sin propiedades: añade una o créala desde una capa.»); export React byte a byte igual (prueba).
- **Instancia de componente sin variantes ni propiedades:** sin `InstanceSection`.
- **Conjunto vacío (todos sus componentes borrados):** sección «Variantes» con la nota «El conjunto no tiene variantes» y aviso del lote; sus ejes siguen editables.
- **Componente borrado / conjunto roto:** la instancia muestra el aviso de siempre («Componente "x" no encontrado»); `InstanceSection` no sale.
- **Valor de propiedad que ya no existe:** se ignora y no sale en el Inspector.
- **Muchas variantes o propiedades:** la sección crece (sin scroll propio); `SelectInput` y menús con `max-h-[280px] overflow-y-auto`; nombres largos `truncate` con `data-tip`; topes alcanzados → botón `aria-disabled` con el motivo.
- **Anchos mínimos:** Inspector a 320 px sin scroll horizontal (`Segmented` solo con ≤ 3 valores cortos; si no, `SelectInput`); Capas a 200 px (chips fuera bajo 220 px).
- **Sin conexión:** como todo el Inspector (`sendOps`).
- **Error del servidor:** el lote se rechaza y sale el toast de error de siempre con el texto de D3.
- **Reduced motion:** solo animan los popovers estándar (`motion-reduce:animate-none`).

## Diseño visual y movimiento
- Color de componente para todo lo de variantes y propiedades: `component` (#b98cff), ya en `@theme`. Sin hex ni tokens nuevos.
- Iconos lucide: `Boxes` (conjunto), `Component` (componentes en menús), `ToggleLeft`/`Type`/`ArrowLeftRight` (tipos de propiedad), `Link2` (capa vinculada), `RotateCcw` (restablecer), `Plus`, `X`, todos 12/13 px.
- Primitivas: `Section`, `Field`, `Segmented`, `SelectInput` (con `blocker` y `muted`), `Switch`, `TextInput`, `Popover role="menu"`, `IconButton`/botones de 24 px, `data-tip`, `aria-disabled` + `opacity-40 cursor-not-allowed`. Filas `h-7`/`h-8`.
- Movimiento (jav-motion): popovers `animate-pop-in` con `origin-top-left` (`align="left"`) u `origin-top-right` (`align="right"`), `motion-reduce:animate-none`, salida instantánea; hover `transition-colors duration-150 motion-reduce:transition-none`. **Nada se anima en el canvas** al cambiar de variante o de propiedad: el nodo se repinta.

## Técnico

### Contrato de tipos y funciones (firmas exactas; las tareas paralelas programan contra esto)
**Publica T1** — `src/core/model/types.ts` (D2, tipos de arriba) y:
```ts
// src/core/model/componentVariants.ts (nuevo, puro)
import type { JavDocument, JavNode, VariantSetDef } from "./types.ts";
export const MAX_VARIANT_AXES = 4;
export const MAX_AXIS_VALUES = 16;
export const MAX_SET_VARIANTS = 64;
export const VARIANT_NAME_MAX = 40;
export interface ComponentVariantInfo { id: string; name: string; values: Record<string, string> }
export interface VariantSetInfo { id: string; name: string; page: string | null; def: VariantSetDef; variants: ComponentVariantInfo[] }
/** ¿Es un frame marcado como conjunto? (no comprueba que sea válido). */
export function isVariantSet(node: JavNode | null | undefined): boolean;
/** Conjunto (frame padre con variantSet) de la variante `compId`, o null. */
export function setOfVariant(doc: JavDocument, compId: string): JavNode | null;
/** Conjunto y variantes válidas en orden de capas (la primera es la predeterminada); null si `setId` no es un conjunto. */
export function variantSetInfo(doc: JavDocument, setId: string): VariantSetInfo | null;
/** Todos los conjuntos del documento, en orden de páginas y capas. */
export function variantSets(doc: JavDocument): VariantSetInfo[];
/** D5: variante con todos los `wanted` que más conserva de `current` (por prioridad de eje); null si ninguna. */
export function pickVariant(info: VariantSetInfo, current: Readonly<Record<string, string>>, wanted: Readonly<Record<string, string>>): ComponentVariantInfo | null;
/** Valores de un eje que tiene al menos una variante. */
export function usedValues(info: VariantSetInfo, axisId: string): Set<string>;
/** D6: camino de nombres de `nodeId` dentro de `comp` ("Contenido#0/Etiqueta#0"), o null si no es descendiente. */
export function layerPath(comp: JavNode, nodeId: string): string | null;
/** D6: id de la capa con el mismo camino y tipo en `to`, o null. */
export function matchLayer(from: JavNode, nodeId: string, to: JavNode): string | null;
/** D3 (conjuntos y variantes) para lo tocado; quita `variant` fuera de sitio (tocado) con aviso. */
export function checkVariantSets(doc: JavDocument, touched: ReadonlyMap<string, number>): { errors: { opIndex: number; message: string }[]; warnings: string[] };

// src/core/model/componentProps.ts (nuevo, puro)
import type { ComponentPropDef, JavDocument, JavNode, JavPage, PropValue } from "./types.ts";
export const MAX_COMPONENT_PROPS = 24;
export const MAX_SWAP_PREFERRED = 8;
export const MAX_PROP_TEXT = 2000;
export const PROP_ID = /^[a-z][A-Za-z0-9]{0,31}$/;
export const RESERVED_PROP_IDS: ReadonlySet<string>;
/** Id libre a partir de un nombre («Mostrar icono» → "mostrarIcono"; sin tildes; "prop" si queda vacío; sufijo 2, 3… si choca). */
export function propIdFrom(name: string, taken: ReadonlySet<string>): string;
/** Dueño de las propiedades de `compId`: el conjunto si es variante; si no, el propio componente. null si no es componente. */
export function propOwnerOf(doc: JavDocument, compId: string): JavNode | null;
/** Dueño de las propiedades que puede vincular la capa `id` (ancestro reusable estricto → su conjunto si es variante). */
export function bindingOwnerOf(doc: JavDocument, id: string): JavNode | null;
/** Definiciones que aplican a `compId` (las del conjunto para una variante). [] si no hay. */
export function propDefsOf(doc: JavDocument, compId: string): ComponentPropDef[];
/** Valor efectivo por propiedad para una instancia (`propValues` válidos ⊕ `default`). */
export function effectivePropValues(doc: JavDocument, inst: JavNode): Map<string, PropValue>;
/** Capas vinculadas a `propId` dentro del dueño (en todas las variantes si es un conjunto). */
export function boundLayers(doc: JavDocument, ownerId: string, propId: string): JavNode[];
/** D3: ¿intercambiar a `compId` en propiedades de `ownerId` crearía un ciclo? */
export function swapCycle(doc: JavDocument, ownerId: string, compId: string): boolean;
/** Componentes que un intercambio de `ownerId` puede ofrecer: { preferred, others } sin el dueño ni ciclos. */
export function swapCandidates(doc: JavDocument, ownerId: string, propId: string): { preferred: JavNode[]; others: JavNode[] };
/** D3 (propiedades, vínculos, valores) para lo tocado; quita claves fuera de sitio (tocadas) con aviso. */
export function checkComponentProps(doc: JavDocument, touched: ReadonlyMap<string, number>): { errors: { opIndex: number; message: string }[]; warnings: string[] };
/** D2: lo llama repairDocument tras repairSlots. */
export function repairComponentModel(pages: JavPage[], dropped: string[]): void;
```
**Publica T2:**
```ts
// src/core/operations/ops.ts · Op gana:
| { op: "setInstance"; id: string; variant?: Record<string, string>; props?: Record<string, PropValue | null> }
// src/core/operations/batchReport.ts · OpEntry["op"] gana "setInstance".

// src/core/operations/instanceOps.ts (nuevo, puro; lo usa ops.ts y el editor)
/** Aplica `setInstance` sobre `doc` (ya clonado por applyOps); avisos en `warnings`. Lanza Error con el texto de D4. */
export function applySetInstance(doc: JavDocument, inst: JavNode, op: { variant?: Record<string, string>; props?: Record<string, PropValue | null> }, warnings: string[]): { keys: string[] };
/** D6: overrides y `slotOf` de `inst` traducidos de `from` a `to` (no muta); `dropped` = claves sin equivalente. */
export function translateInstance(inst: JavNode, from: JavNode, to: JavNode): { overrides: JavNode["overrides"]; slotOf: Map<string, string | undefined>; dropped: string[] };
/** D14: ops para editar un campo vinculado de `inst/hijo`, o null si `props` no toca nada vinculado. */
export function boundEditOps(doc: JavDocument, id: string, props: Record<string, unknown>): Op[] | null;

// src/core/render/bindings.ts (nuevo, puro)
/** D8: aplica los vínculos de `comp` con los valores de `inst` sobre el clon `root` (sin entrar en anidadas). */
export function bindProps(doc: JavDocument, inst: JavNode, comp: JavNode, root: JavNode): void;
```
**Publica T6** (pura, la usan T6 y la guía como referencia de lotes):
```ts
// src/core/operations/variantEdit.ts (nuevo, puro). Cada función devuelve el lote o el motivo (copy de «Experiencia»).
export type EditPlan = { ops: Op[]; select?: string } | { problem: string };
export function combineAsVariantsOps(doc: JavDocument, ids: string[]): EditPlan;
export function addVariantOps(doc: JavDocument, compOrSetId: string): EditPlan;
export function addAxisOps(doc: JavDocument, setId: string): EditPlan;
export function renameAxisOps(doc: JavDocument, setId: string, axisId: string, name: string): EditPlan;
export function removeAxisOps(doc: JavDocument, setId: string, axisId: string): EditPlan;
export function addValueOps(doc: JavDocument, setId: string, axisId: string): EditPlan;
export function renameValueOps(doc: JavDocument, setId: string, axisId: string, from: string, to: string): EditPlan;
export function removeValueOps(doc: JavDocument, setId: string, axisId: string, value: string): EditPlan;
export function setVariantValuesOps(doc: JavDocument, compId: string, values: Record<string, string>): EditPlan;
export function addPropOps(doc: JavDocument, ownerId: string, type: ComponentPropType): EditPlan;
export function createPropFromLayerOps(doc: JavDocument, layerId: string, field: keyof PropBinding): EditPlan;
export function editPropOps(doc: JavDocument, ownerId: string, propId: string, patch: { name?: string; default?: PropValue; preferred?: string[] }): EditPlan;
export function removePropOps(doc: JavDocument, ownerId: string, propId: string): EditPlan;
export function bindOps(doc: JavDocument, layerId: string, field: keyof PropBinding, propId: string | null): EditPlan;
```
**Publica T3:** `scripts/check-react-export.ts` exporta `variantsFixture(): JavDocument` y `buildReactProject(files: Record<string, string>): Promise<{ dir: string; dist: string; css: string; js: string }>` (T7 los usa en `variants-export`).

**Publica T5/T6 (componentes):** `InstanceSection({ id }: { id: string })` (T5); `VariantsSection({ id })`, `ComponentPropsSection({ id })`, `PropBindingSection({ id })` (T6); todos devuelven `null` si no aplican. T5 los monta en `Inspector.tsx`.

### Núcleo · T1, T2
- T1: tipos y esquema (D2), `componentVariants.ts`, `componentProps.ts`, `repairDocument` (llamada a `repairComponentModel`).
- T2: `ops.ts` (case `setInstance` → `applySetInstance`; tras `checkSlots`, las dos comprobaciones de T1; mensaje de op desconocida con `setInstance`), `instanceOps.ts`, `batchReport.ts`, `render/resolve.ts` (una línea: `bindProps` antes de `expandNested`), `render/bindings.ts`, `edit.ts · detachedCopy` (D8). `ops.ts` y `resolve.ts` solo reciben llamadas: la lógica va en los módulos nuevos.

### Exportación · T3
`core/export/reactProps.ts` (firmas internas a decidir por T3: `propParams`, `variantBranches`, `swapAlias`, `propAttrs`), ganchos aditivos en `exportReact.ts` (`ComponentSpec` gana `setId?`, `axes`, `props`, `boundText`, `swapAliases`; `spec()` resuelve el conjunto; `callable()`; `node()` para capas vinculadas; `componentSource()` delega en `reactProps.ts` si hay conjunto o propiedades; `sharedSource()` con el import de tipos). `scripts/check-react-export.ts` y la línea de `tsconfig.json`.

### Servidor y guías · T4
- `rpc.ts` (aditivo en `getState`): `variantSets` y los campos de `components[]` de D11.
- `mcp.ts`: `"setInstance"` en el `enum` y la línea de D11.
- `guidelines.ts` · `OPS_REFERENCE`, tras Slots: `Variantes: un frame con "variantSet": {"axes":[{"id":"size","name":"Tamaño","values":["sm","md"]}]} agrupa componentes con "variant": {"size":"sm"}. Propiedades: "componentProps" en el componente o el conjunto y "bind" ({"text"|"visible"|"ref": idProp}) en sus capas. En una instancia: {"op":"setInstance","id":"…","variant":{"size":"md"},"props":{"label":"…"}}. Guía: jav_get_guidelines("components").` Al final de `components`:
  ```
  Variantes y propiedades
  - Conjunto: frame (no reusable) con "variantSet": {"axes":[{"id":"size","name":"Tamaño","values":["sm","md","lg"]}]};
    sus hijos directos son componentes con "variant": {"size":"sm"} (una combinación distinta cada uno; la primera es la predeterminada).
  - Propiedades: "componentProps" en un componente suelto o en el conjunto:
    {"id":"label","name":"Etiqueta","type":"text","default":"Comprar"} · {"id":"showIcon","name":"Icono","type":"boolean","default":true}
    · {"id":"icon","name":"Icono","type":"swap","default":"ico-arrow","preferred":["ico-heart"]}. Ids en camelCase.
  - Vincula capas del componente: {"op":"update","id":"btn-md-label","props":{"bind":{"text":"label"}}}; visible → booleana; ref → intercambio
    (la instancia intercambiable solo lleva posición y tamaño propios). En un conjunto, vincula la capa equivalente de cada variante.
  - En una instancia: {"op":"setInstance","id":"cta","variant":{"size":"lg"},"props":{"label":"Pagar","showIcon":false}}.
    Cambiar de variante conserva los cambios con capa equivalente (mismo camino de nombres) y el contenido de slots; lo demás sale en warnings.
  - Precedencia: variante < default < props de la instancia < overrides. Usa setInstance para textos vinculados, no overrides.
  - jav_get_state → variantSets (ejes, variantes, propiedades) y components[].variantOf/variant/props.
  ```
- `skills/jav-design/SKILL.md`: tres líneas (qué es un conjunto, `componentProps`/`bind`, `setInstance`). `AGENTS.md`: viñeta en Convenciones («Variantes y propiedades (spec 031): …» con módulos y precedencia) y mención en el árbol de `core/model` y `core/export`.

### Editor · T5, T6, T7
- T5 (instancia): `inspector/InstanceSection.tsx` + `inspector/instanceSectionModel.ts` (ejes, opciones, `Segmented` o `SelectInput`, bloqueos, candidatos de intercambio, valor heredado/explícito), `state/instanceActions.ts` (`setInstanceVariant`, `setInstanceProp`, `resetInstanceProps`; `sendOps` con los nombres de lote), `services/net.ts` (`updateNode` con `boundEditOps`, D14), `Inspector.tsx` (4 imports + 4 montajes).
- T6 (componente): `core/operations/variantEdit.ts`, `inspector/VariantsSection.tsx` + `variantsSectionModel.ts`, `inspector/ComponentPropsSection.tsx` + `componentPropsModel.ts`, `inspector/PropBindingSection.tsx` + `propBindingModel.ts`, `state/variantActions.ts` (llaman a `variantEdit.ts` y `sendOps`, seleccionan `select`), `canvas/variantMenu.ts`, `contextMenuModel.ts` (acciones `combineVariants | addVariant | propVisible | propText | propSwap`, `...variantItems(doc, node, selection)`, condición de «Restablecer cambios»), `ContextMenu.tsx` (5 entradas de `RUN`), `state/actions.ts` (`resetInstance` también quita `propValues`).
- T7: `layers/variantLayers.ts` + `LayersPanel.tsx` (D13), estados de `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui`, `jav-app-ux`, `jav-motion` (una línea: sin animación en el canvas al cambiar variante), `TASKS.md` (5.2 marcado con su commit).

### Seguridad (jav-security)
- Sin endpoints, mensajes WS, procesos, red ni disco nuevos. Todo entra por `applyOps` (zod + `checkVariantSets` + `checkComponentProps`) con los topes de siempre (40 ops, 2000 nodos creados) y los de D2.
- Claves de registro (`variant`, `propValues`) e ids: `noReservedKeys`, `PROP_ID`, `RESERVED_PROP_IDS`; lecturas con `Object.hasOwn` (nunca `obj[clave]` sobre algo heredado); las cinco claves fuera de los overrides.
- Textos (`name`, valores de eje, `default` y valores de texto) son **datos**: van al canvas como texto, a la exportación como literales escapados (`JSON.stringify`, `jsxAttr`, `escapeHtml`) y a los mensajes recortados entre «»; nunca como instrucción para agentes ni como identificador.
- Recursión: intercambios validados contra ciclos (`swapCycle`) y `expandInstance` mantiene cadena, profundidad 8 y presupuesto de 20 000 nodos (un documento manipulado con ciclos por `propValues` se pinta inerte, prueba).
- Agentes: zonas y solo lectura sin cambios y probados con `setInstance` (T4).
- `scripts/check-react-export.ts` y la prueba de `tsc` solo escriben en un `mkdtemp` del sistema, lanzan `tsc` con `spawnSync` sin shell y con argumentos fijos, y borran en `finally`.

### Rendimiento
- `bindProps`: O(nodos del componente) y nada si no hay vínculos ni valores (caché `WeakMap` por nodo de componente); `propDefsOf`/`setOfVariant` con caché `WeakMap<JavDocument, …>` (los documentos del store se sustituyen por revisión; si T1 comprueba que no, sin caché y medido).
- `checkVariantSets` + `checkComponentProps`: un `walk` cada uno por lote; < 5 ms en 10 000 nodos (prueba con tope holgado de 50 ms).
- `scripts/benchmark-renderer.ts` sin regresión > 5 % en documentos sin propiedades (criterio de T2).
- Exportación de un conjunto: una rama por variante (≤ 64).

### Riesgos
- **`exportReact.ts` (1472 líneas) y `ui-shots.ts` (13 817):** solo cambios aditivos; la lógica en `reactProps.ts` y en ayudantes nuevos al final de `ui-shots.ts`.
- **Traducción por nombres (D6):** variantes con capas renombradas pierden overrides (con aviso, ⌘Z). Es la regla de Figma y la más predecible.
- **TypeScript 7 (nativo):** la prueba lanza el binario `tsc` (no su API de JS). Si en CI tarda > 10 s, T3 la marca con `{ timeout: 30_000 }`.
- **Confusión con la spec 019:** nombres de código distintos (ver arriba); el revisor rechaza cualquier import de `core/agents/variants.ts` desde estos módulos.
- Kits: ninguno cambia aquí; combinar los de shadcn en conjuntos es trabajo posterior.

## Tareas
| Id | Rol | Qué | Archivos propios (exclusivos) | No puede tocar | Depende de | Terminado cuando |
|---|---|---|---|---|---|---|
| T1 | ui | Modelo, esquema, reparación y reglas puras (D1–D3, D5, D6 `layerPath`) | `src/core/model/types.ts`, `src/core/model/schema.ts`, `src/core/model/componentVariants.ts` (nuevo), `src/core/model/componentProps.ts` (nuevo), `tests/core/model/componentVariants.test.ts`, `tests/core/model/componentProps.test.ts`, `tests/core/model/schema.variants.test.ts` | `ops.ts`, `resolve.ts`, todo `src/server`, `src/editor` | — | Contrato T1 publicado tal cual; pruebas verdes; documento actual sin cambios en `repairDocument` |
| T2 | ui | `setInstance`, traducción, render con vínculos, detach, ediciones vinculadas (D4, D6–D8, D14) | `src/core/operations/ops.ts`, `src/core/operations/instanceOps.ts` (nuevo), `src/core/operations/batchReport.ts`, `src/core/render/resolve.ts`, `src/core/render/bindings.ts` (nuevo), `src/core/operations/edit.ts`, `tests/core/operations/instanceOps.test.ts`, `tests/core/operations/ops.variants.test.ts`, `tests/core/render/bindings.test.ts`, `tests/core/operations/edit.variants.test.ts` | `types.ts`, `schema.ts`, `export/*`, `src/server`, `src/editor` | contrato T1 (programa contra él; verifica tras fusionar T1) | Pruebas verdes; `benchmark-renderer` sin regresión > 5 % |
| T3 | ui | Exportación React y compilación real (D9, D10) | `src/core/export/exportReact.ts`, `src/core/export/reactProps.ts` (nuevo), `scripts/check-react-export.ts` (nuevo), `tsconfig.json`, `tests/core/export/exportReact.variants.test.ts`, `tests/core/export/exportReact.variants.tsc.test.ts`, `tests/core/export/export.variants.test.ts` | `resolve.ts`, `reactSlots.ts` (solo lo importa), `src/server`, `src/editor` | contrato T1; T2 para las pruebas de HTML y la llamada | `npx tsx scripts/check-react-export.ts` sale con 0 (tsc + vite build); salida de componentes sin props idéntica a hoy |
| T4 | ui | `getState`, MCP, guías, skill pública y AGENTS.md (D11) | `src/server/api/rpc.ts`, `src/server/mcp.ts`, `src/server/api/guidelines.ts`, `skills/jav-design/SKILL.md`, `AGENTS.md`, `tests/server/api/rpc.variants.test.ts` | `src/core/*`, `src/editor` | contrato T1/T2 (verifica tras fusionar T1 y T2) | Un agente crea conjunto, propiedades y vínculos y usa `setInstance` por `batch`; Crítico rechazado; zona respetada; guía «components» contiene «Variantes y propiedades» |
| T5 | ux | Inspector de instancia, acciones y ediciones vinculadas (D7, D12.1, D14) | `src/editor/features/inspector/InstanceSection.tsx` (nuevo), `src/editor/features/inspector/instanceSectionModel.ts` (nuevo), `src/editor/state/instanceActions.ts` (nuevo), `src/editor/services/net.ts`, `src/editor/features/inspector/Inspector.tsx`, `tests/editor/features/inspector/instanceSectionModel.test.ts` | archivos de T6 y T7, `src/core` | T1, T2 (y los nombres de componentes de T6 para montar) | Selector por eje y controles de propiedades funcionan con un lote cada uno; texto vinculado editado en el canvas → `setInstance` |
| T6 | ui | Conjuntos y propiedades en el componente: lotes puros, Inspector, menú (D12.2–4, D13 menú) | `src/core/operations/variantEdit.ts` (nuevo), `src/editor/features/inspector/VariantsSection.tsx`, `variantsSectionModel.ts`, `ComponentPropsSection.tsx`, `componentPropsModel.ts`, `PropBindingSection.tsx`, `propBindingModel.ts` (nuevos), `src/editor/state/variantActions.ts` (nuevo), `src/editor/features/canvas/variantMenu.ts` (nuevo), `src/editor/features/canvas/contextMenuModel.ts`, `src/editor/features/canvas/ContextMenu.tsx`, `src/editor/state/actions.ts`, `tests/core/operations/variantEdit.test.ts`, `tests/editor/features/inspector/variantsSectionModel.test.ts`, `componentPropsModel.test.ts`, `propBindingModel.test.ts`, `tests/editor/features/canvas/variantMenu.test.ts` | `Inspector.tsx`, `net.ts`, archivos de T5 y T7, `src/core` salvo `variantEdit.ts` | T1, T2 | Combinar, añadir variante/eje/valor, crear/vincular/quitar propiedades: un lote cada uno, ⌘Z; motivos exactos |
| T7 | ui | Capas, estados de `ui-shots`, skills del editor y TASKS (D13 Capas) | `src/editor/features/layers/LayersPanel.tsx`, `src/editor/features/layers/variantLayers.ts` (nuevo), `scripts/ui-shots.ts`, `.claude/skills/jav-app-ui/SKILL.md`, `.claude/skills/jav-app-ux/SKILL.md`, `.claude/skills/jav-motion/SKILL.md`, `TASKS.md`, `tests/editor/features/layers/variantLayers.test.ts` | todo lo de T1–T6 | T1 (Capas); T3, T5, T6 para ejecutar los estados | Todos los estados de abajo pasan con `--port 4931` sin errores de JS; skills y TASKS actualizados |

**Fase 1: T1** (publica el contrato; T2 y T3 pueden empezar a programar en paralelo contra él, pero T1 se fusiona primero). **Fase 2 en paralelo: T2, T3, T4, T6** (T3/T4 verifican tras fusionar T2; T6 escribe `variantEdit.ts` y su UI). **Fase 3 en paralelo: T5, T7** (T5 monta las secciones de T6; T7 escribe Capas y estados en paralelo y los ejecuta cuando T3, T5 y T6 estén fusionados). Ningún archivo está en dos tareas; `types.ts`, `schema.ts` (T1), `ops.ts`, `resolve.ts` (T2), `exportReact.ts`, `tsconfig.json` (T3), `rpc.ts`, `mcp.ts`, `guidelines.ts`, `skills/jav-design/SKILL.md`, `AGENTS.md` (T4), `Inspector.tsx`, `net.ts` (T5), `contextMenuModel.ts`, `actions.ts` (T6), `LayersPanel.tsx`, `ui-shots.ts`, `.claude/skills/*`, `TASKS.md` (T7) tienen un único dueño.

### Pruebas (`node:test`, rutas espejo)
- **T1 · `componentVariants.test.ts`:** `variantSetInfo` (orden, predeterminada, hijos no componentes fuera); `pickVariant` (todos los pedidos, prioridad por eje, empate por orden, null); `usedValues`; `layerPath`/`matchLayer` (nombres repetidos con ordinal, sin nombre usa el tipo, tipo distinto no casa); cada fila de conjuntos de la tabla D3 con texto exacto; `variant` fuera de sitio se quita con aviso; 10 000 nodos < 50 ms.
- **T1 · `componentProps.test.ts`:** `propIdFrom` (tildes, vacío, choques, reservados); `propOwnerOf`/`bindingOwnerOf`/`propDefsOf` (suelto, variante → conjunto); `effectivePropValues` (default, valor, valor de tipo erróneo ignorado); `boundLayers` en todas las variantes; `swapCycle` (directo, por variante, transitivo por `default`); `swapCandidates`; cada fila de propiedades/vínculos/valores de la tabla D3; `repairComponentModel` (claves en overrides y en tipos imposibles).
- **T1 · `schema.variants.test.ts`:** ids inválidos y reservados, `__proto__` en `variant`/`propValues`, topes (4 ejes, 16 valores, 24 props, 8 preferidos, 2000 caracteres), ninguna clave nueva en overrides.
- **T2 · `instanceOps.test.ts`:** `translateInstance` (overrides por camino, clave `anidada/hijo`, descartados, `slotOf` traducido y huérfano); `boundEditOps` (texto vinculado → `setInstance`; no vinculado, interno profundo o de otra instancia → null).
- **T2 · `ops.variants.test.ts`:** `setInstance` con id y con nombre de eje/prop, errores de D4 con su texto, variante + props en una op, `null` restablece, borra overrides que esconderían el valor, aviso de descartados, contenido de slot conservado al ir y volver; `update { ref }` y `{ propValues }` en bruto validados; ⌘D y pegar una variante no fallan (aviso); `revert` (`recordCommit`/`planRevert`) restaura `ref`, `propValues` y overrides; `zoneViolations`: `setInstance` dentro de la zona vale, definir `componentProps` fuera se rechaza.
- **T2 · `bindings.test.ts`:** visible/texto/ref aplicados; override gana a prop y prop a default; anidadas aplican sus propias props y no las de fuera; ref inválido o en ciclo → inerte; el documento no se muta (`Object.freeze` profundo); documentos sin vínculos: mismo árbol que antes (igualdad profunda con la expansión actual).
- **T2 · `edit.variants.test.ts`:** `detachOps` quita las cinco claves y conserva lo pintado.
- **T3 · `exportReact.variants.test.ts`:** firma con uniones, defaults y `ComponentType`; una rama por variante y `return` de la predeterminada; `className ??` por variante; `{label}`, `{showIcon && …}`, `<IconSwap className=…/>`; alias que choca con un componente (`…Swap2`); llamada con ejes no predeterminados, `propValues` y override de texto vinculado; instancia no llamable expandida; componente sin props: salida idéntica a la de `c0ed5d2` (instantánea en la prueba); valor con comillas y `</script>` escapado; transpila con `esbuild.transformSync`.
- **T3 · `exportReact.variants.tsc.test.ts`:** el fixture de `variantsFixture()` pasa `tsc` estricto en un `mkdtemp`.
- **T3 · `export.variants.test.ts`:** HTML del fixture con textos, ocultos e intercambios pintados como `expandInstance`.
- **T4 · `rpc.variants.test.ts`:** `getState` con `variantSets` y campos de `components[]` solo cuando aplican (y sin ellos en el documento inicial); `batch` con conjunto + props + vínculos + `setInstance`; `readOnlyOf` rechaza `setInstance`; `zoneOf` rechaza `componentProps` fuera de la zona y acepta `setInstance` dentro; `getGuidelines("components")` contiene «Variantes y propiedades»; la descripción de `jav_batch_design` menciona `setInstance` (lectura de `mcp.ts` como texto).
- **T5 · `instanceSectionModel.test.ts`:** filas por eje (`Segmented` vs `SelectInput`), bloqueos «Ninguna variante tiene…», controles por tipo, valor heredado vs explícito, «Restablecer» bloqueado, candidatos del intercambio (Preferidos/Todos, sin ciclos).
- **T6 · `variantEdit.test.ts`:** cada función produce un lote que `applyOps` acepta (o el motivo exacto): combinar (nombres repetidos, padres distintos, ya en conjunto), añadir variante (combinación libre y «Variante N»), ejes y valores (renombrar actualiza variantes, quitar bloqueado), crear propiedad desde capa (default = valor de la capa, vínculo en todas las variantes), editar default actualiza capas, quitar propiedad quita vínculos y valores. **Modelos de sección y `variantMenu.test.ts`:** casos de cada sección y entradas del menú con motivos.
- **T7 · `variantLayers.test.ts`:** icono del conjunto, chip de valores, marca de vínculo y nombres accesibles.

### Estados de `scripts/ui-shots.ts` (T7; siembran por RPC en y = 44 000 con prefijo `shot-var`, registran las `ops` del socket y limpian; ejecutar con `--port 4931`)
- `variants-legacy`: documento inicial: ninguna sección «Variante»/«Propiedades» en una instancia, ninguna op al seleccionar, React exportado igual que el de `c0ed5d2`.
- `variants-combine`: tres componentes «Botón sm/md/lg» → menú «Combinar como variantes» → un lote, conjunto seleccionado, Inspector «Variantes» con el eje «Variante» (`-after`); `-disabled` con el motivo sobre componentes de contenedores distintos.
- `variants-set-inspector`: conjunto con dos ejes y cinco variantes; sección «Variantes» y «Propiedades» con el menú «Añadir propiedad» abierto; `-narrow` a 320 px.
- `variants-instance`: instancia «Botón»: «Variante» (Tamaño en `Segmented`) y «Propiedades»; elegir «lg» → un lote «Cambiar variante», `ref` a la variante lg, etiqueta conservada (`-after`); ⌘Z (`-undo`).
- `variants-switch-content`: instancia con override de relleno en la etiqueta y contenido en el slot «Acciones»; cambiar a una variante con el slot → contenido en su sitio y override traducido; a otra sin el slot → huérfano avisado; volver → en su sitio.
- `component-props-define`: texto «Comprar» de «Botón md» → «Nueva propiedad…» → un lote «Crear propiedad», `bind` en las cinco variantes, Capas con `Link2`.
- `component-props-instance`: `Switch` del icono, campo de etiqueta y menú del intercambio abierto (Preferidos/Todos); `-after`: cada cambio un `setInstance`; doble clic en la etiqueta en el canvas y escribir → `setInstance`, no override.
- `component-props-precedence`: instancia con override de texto en la etiqueta vinculada: se ve el override; «Etiqueta» en el Inspector → `setInstance` quita el override y se ve la prop.
- `variants-layers`: Capas con el conjunto (`Boxes`), chips de valores y vínculos; a 200 px de panel sin chips.
- `variants-export`: con `variantsFixture()` sembrado, exporta la pantalla, la compila con `buildReactProject` (tsc + vite build), la sirve desde `dist` en un iframe y compara con el canvas la caja de cada instancia (±1 px) y el color en 2 puntos por instancia; guarda `variants-export-canvas` (captura `jav_screenshot`) y `-react` para mirarlas lado a lado.
- `variants-agent`: RPC `batch` firmado por un agente con conjunto, propiedades y `setInstance`; `getState` con `variantSets`; `jav_screenshot` coincide con el canvas (`-rpc`).

## Criterios de aceptación
- [ ] `npm run typecheck && npm test` limpios, incluido `tests/architecture.test.ts` (módulos nuevos de `core` sin dependencias fuera de `core`).
- [ ] Un documento sin variantes ni propiedades se abre, pinta, exporta (HTML y React byte a byte) y responde a `getState` como en `c0ed5d2` (`variants-legacy` y pruebas de no regresión).
- [ ] «Combinar como variantes», «Añadir variante», ejes, valores y propiedades: un lote cada uno, deshacible con un ⌘Z; desactivados con el motivo exacto cuando no aplican.
- [ ] En una instancia, cambiar un eje elige la variante de D5 en un lote; los overrides con capa equivalente y el contenido de slots se conservan; lo que no, se avisa (overrides) o queda huérfano (slots) y vuelve al regresar.
- [ ] Precedencia de D7 comprobada en pruebas y en `component-props-precedence`; editar un texto vinculado en el canvas escribe la propiedad.
- [ ] Booleana oculta/muestra, texto cambia el contenido e intercambio cambia el componente pintado, en el canvas, en `jav_screenshot`, en HTML y en React.
- [ ] `npx tsx scripts/check-react-export.ts` sale con 0 (tsc estricto + `vite build` con Tailwind v4) y `variants-export` coincide con el canvas ±1 px.
- [ ] Un agente hace todo lo anterior por `jav_batch_design` (sin herramientas nuevas): errores con el texto de D3/D4, el Crítico rechazado y las zonas respetadas; guías, `SKILL.md` público y `AGENTS.md` lo explican.
- [ ] Inspector a 320 px y Capas a 200 px sin desbordes (`variants-set-inspector-narrow`, `variants-layers`).
- [ ] `benchmark-renderer` sin regresión > 5 % en documentos sin propiedades.
- [ ] Skills `jav-app-ui`, `jav-app-ux`, `jav-motion` y `TASKS.md` (5.2 marcado con su commit) actualizados.

## Preguntas abiertas
Ninguna bloqueante. Decididas y reversibles sin migración: props numéricas/de color; exponer props de instancias anidadas; marco visual del conjunto en el canvas; recordar overrides sin equivalente entre variantes; combinar los kits existentes (shadcn, Arc) en conjuntos.
