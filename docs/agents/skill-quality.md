# Calidad de las skills integradas

El corpus `BUILTIN_SKILLS_VERSION = "2"` conserva las siete skills de Jav: `estados`, `movil`, `accesible`, `copy`, `variables`, `revisar-rapido` y `deck`. Cada cuerpo declara aplicación, casos donde no aplica y un ejemplo concreto. Los ejemplos son sintéticos y tienen comprobaciones locales; no son diseños aprobados por personas ni evidencia de calidad generada por un modelo.

Las skills siguen siendo datos elegidos por la persona y delimitados en stdin. No cambian el prompt de sistema, los permisos ni las herramientas. `SkillInfo` conserva nombre, descripción y origen; el editor no recibe el cuerpo. Se mantienen los topes de 2.000 caracteres por skill integrada, 32 KiB por archivo de usuario y el catálogo de herramientas permitido. Las skills de usuario siguen tratándose como contenido hostil, sin autoridad adicional.

## Alcance y ejemplos

| Skill | Aplicación y límite | Ejemplo comprobado |
|---|---|---|
| `estados` | Copias de los estados pedidos, conservando original y vecinos; no crear cuatro si se pide solo error | Una o cuatro copias con identidades nuevas y originales intactos |
| `movil` | Copia al ancho indicado, 390 px por defecto; no aplicar tamaños táctiles al original de escritorio | Perfil de 1280 px conservado, copia de 390 px |
| `accesible` | Defectos visuales dentro del encargo; distinguir escritorio de móvil y no certificar interacción con una captura | Texto de 13 px sobre blanco: contraste de `#aaaaaa` a `#595959`, sin cambiar geometría |
| `copy` | Solo textos solicitados; conservar datos, marca, trato y layout | `OK` → `Guardar perfil`, preservando título, email, botón y estilos |
| `variables` | Valores exactos, tipo y función compatibles en todos los modos; no unificar valores próximos | Dos radios de 8 a `$radio.tarjeta`, conservando vecino de 10 y temas existentes |
| `revisar-rapido` | Correcciones verificables autorizadas; otros hallazgos se informan | Ancho de Fecha de 80 a 240 px; conservar texto, fuentes y dos acentos del cartel |
| `deck` | Crear un deck desde un brief; una edición puntual no autoriza reemplazarlo | Tres slides válidas: Propuesta, Problema / Por confirmar y Siguiente paso / Validar la propuesta |

La guía de deck es compartida con el flujo de presentación (`deckGuide.ts`). Conserva destino explícito, esquema y límites de `jav_create_deck`, elementos nativos editables y prohibición de inventar evidencias o modificar estilos globales.

## Contratos reutilizables

`src/core/agents/skillContracts.ts` exporta `SKILL_CONTRACT_VERSION = "1"`, `SkillEditCase` y `SKILL_EDIT_CASES`. Son datos puros compatibles con los briefs del benchmark:

- `skill-copy`, skill `copy`, frame `b-skill-copy`: únicamente `skill-copy-label.text = "Guardar perfil"`.
- `skill-review`, skill `revisar-rapido`, frame `b-skill-review`: únicamente `skill-review-date.width = 240`.

Cada caso incluye `id`, `title`, `skill`, `frames`, `prompt` y `edits`. El harness debe enviar el nombre mediante el campo de skill del turno para que el servidor cargue el cuerpo real; nombrarla solo en el prompt no demuestra que se haya invocado. La versión del corpus y las huellas de `skills.ts`, `deckGuide.ts` y `skillContracts.ts` permiten identificar el texto y las semillas utilizados.

`tests/core/agents/skillContracts.test.ts` consume estas mismas semillas con `seedDocument`, `applyOps`, `validateDocument` y `checkEditContract`. Comprueba cambios esperados, cambios omitidos, valores incorrectos y alteraciones ajenas de propiedades, identidad, presencia y orden. Las operaciones positivas conservan variables y temas. Las demás pruebas ejecutan los ejemplos de copias, contraste, tokens y deck contra el modelo real.

El contrato observa los frames del caso. El benchmark activa además la preservación del documento completo cuando se ejecuta un único caso con concurrencia 1: detecta cambios globales y raíces/páginas ajenas, exceptuando la fecha de actualización. Con varios casos compartiendo documento solo se atribuyen cambios en sus frames. No mide legibilidad, píxeles ni calidad estética; una comparación correcta de datos no certifica accesibilidad completa. Las pruebas construyen operaciones explícitas: no prueban que un modelo vaya a elegir esas operaciones ni que siga el texto de una skill.

## Medición antes de ampliar el catálogo

Usar los dos casos por separado, con documento y sesión nuevos en cada repetición y concurrencia 1. Mantener proveedor, modelo, esfuerzo, crítica, presupuesto, bundle del editor y fuentes comparables. Registrar al menos tres repeticiones por caso y conservar fallos o ausencias, sin convertirlos en cero. Si se cambia un caso o contrato, incrementar su versión y no atribuir a la skill una diferencia que también cambió la semilla.

Para comparar el corpus anterior con el nuevo, enviar la misma skill desde ambos checkouts y mantener el mismo evaluador y semillas. Comparar también una ejecución sin skill si se pretende medir el efecto de añadirla al encargo. Los prompts de estos casos ya fijan la edición esperada: miden preservación bajo instrucciones precisas, no comprensión de encargos ambiguos ni mejora editorial libre.

Separar cumplimiento solicitado (`unmet`), cambios ajenos (`violations`), evidencia de captura vigente, defectos estáticos, notas subjetivas, duración, tokens y coste informado. Una sola muestra favorable o una subida de nota del Crítico no demuestra mejora. Sin resultados repetidos comparables, la conclusión es que el corpus y los contratos están preparados para evaluación, no que una skill sea superior.

Comprobación focalizada:

```sh
npx tsx --test tests/core/agents/skills.test.ts tests/core/agents/skillContracts.test.ts tests/core/library/decks.test.ts
```

El uso del benchmark real, sus parámetros y sus límites se documentan en [benchmark.md](benchmark.md). Ninguna prueba local invoca proveedores reales por sí sola.
