# Arc UI · investigación y mapa de adopción

Fecha: 2026-11-28. Investigación de fuentes públicas, código local y fuentes Pro descargadas por el responsable principal tras verificar HTTP200. Esta tarea no accedió al portapapeles/token ni instaló código o cambió la aplicación. Leer fuentes no acredita render, rendimiento ni funcionamiento de los componentes.

## Conclusiones que cambian la implementación

1. Arc **sí ofrece componentes React reales** para el shell. `src/core/library/arc/` es un catálogo de nodos Jav para documentos; no es el código React de esos controles. No reutilizar ese catálogo como si ya instalara Arc UI.
2. Arc actual usa **CSS Modules, variables CSS, Motion y algunas primitivas Radix**. No es una colección de clases Tailwind. Tailwind v4 puede convivir con esos módulos, pero hay que probar la cascada, las capas CSS, las variables y los portales.
3. Los bloques completos son ejemplos de producto, con datos y callbacks propios. Se reutilizan su composición/componentes; se conectan a servicios y estado existentes. No se importan sus simulaciones, cronómetros ni estados locales de demostración como si fueran la fuente de verdad de Jav.
4. El usuario rechazó la iteración previa. La frase de `DESIGN.md` que la llama «aprobada» necesita convertirse en contexto histórico, no en veto a este nuevo diseño.
5. Las fuentes oficiales de Arc presentan deriva entre documentación y código. Las decisiones deben fijar el JSON recibido, su hash, sus dependencias y los cambios locales; no citar tiempos de una guía sin comprobar el módulo instalado.

## Registro y autenticación comprobados

Fuente: [llms.txt](https://uiarc.dev/llms.txt), [catálogo](https://uiarc.dev/r/catalog.json), [configuración IA](https://uiarc.dev/docs/ai#pro-access).

```json
{
  "registries": {
    "@uiarc": "https://uiarc.dev/r/{name}.json",
    "@uiarc-pro": {
      "url": "https://uiarc.dev/r/pro/{name}.json",
      "headers": { "Authorization": "Bearer ${ARC_PRO_TOKEN}" }
    }
  }
}
```

El token oficial tiene prefijo `arc_pro_`. Usar variable `ARC_PRO_TOKEN` o archivo privado excluido de Git; jamás un literal en `components.json`, URL, código Vite, transcript o comando visible. El padre de esta tarea es dueño de configuración secreta y comprobación autenticada. Un 401/403 no autoriza reconstruir una pieza Pro ni reenviar la credencial a otro host.

El endpoint MCP es `https://uiarc.dev/api/mcp`; admite OAuth del cliente o el mismo Bearer. No hace falta añadir otro runtime al producto para instalar componentes de desarrollo.

El catálogo consultado anuncia 403 piezas: 257 componentes y 146 bloques; 122 componentes y 22 bloques gratuitos. El registry público devuelve 147 elementos instalables porque incluye auxiliares/fundamentos y excluye código Pro. Esos recuentos son un snapshot del catálogo, no una promesa de disponibilidad futura.

## Licencia y frontera del producto

[Licencia oficial](https://uiarc.dev/license), actualizada el 23 de noviembre de 2026:

- Las piezas gratuitas son MIT: conservar avisos de copyright/licencia.
- Pro permite modificar código y usarlo en productos finales, herramientas internas y proyectos de clientes.
- Pro prohíbe redistribuir/revender la fuente como biblioteca, kit o plantilla.
- Para Jav, integrar Pro en **el chrome del editor** es distinto de exponer sus fuentes como un kit exportable o registry que los usuarios copien. No introducir Pro automáticamente en `core/library/arc`, bundles descargables de componentes, exportadores de documentos ni herramientas que entreguen su fuente a terceros.

No se aceptaron términos ni se compró ningún plan en esta investigación. No se infirió el alcance de asientos del usuario a partir de la existencia de un token.

## Fuente inspeccionada y compatibilidad

Se descargaron y leyeron `arc-foundation`, `arc-motion-tokens`, `dialog`, `popover`, `tabs` y `resizable-panels` del registro público. El código exporta componentes React/hooks y módulos `.module.css`; no exige Next en esas piezas. No se ejecutó todavía con React 19, por lo que la compatibilidad es una evaluación de fuente, pendiente de compilación y ejecución en Jav.

| Pieza | Dependencias declaradas | Riesgo concreto |
| --- | --- | --- |
| foundation | Ninguna | Escribe `:root`, `color-scheme`, escala tipográfica, radios y selectores de foco globales. Importarlo sin adaptar puede contaminar canvas/exportación. |
| motion-tokens | Ninguna | Código actual y guía tienen tiempos distintos. Fijar el módulo recibido y compartir una sola política. |
| dialog | `@radix-ui/react-dialog`, `motion`, `lucide-react` | Root controlado, Portal, focus trap y salida animada. Etiqueta de cierre en inglés; adaptar/localizar. Guardas Jav y permisos no pertenecen al componente. |
| popover | `@radix-ui/react-popover` | Portal con `sideOffset=6` y `collisionPadding=10`; API distinta a `ui/Popover.tsx`, que acepta un render callback `close`. Un menú no es un simple popover. |
| tabs | `@radix-ui/react-tabs`, `motion`, `lucide-react` | Comprobar lazy panels, foco manual/automático y borradores que no pueden desmontarse. |
| resizable-panels | `motion`, `lucide-react` | Solo horizontal, tamaños relativos y `onLayoutChange` en porcentaje; Jav persiste píxeles. No sustituir el splitter sin política de migración. |

Los paquetes del registry no fijan todas sus versiones. El lockfile de Jav debe fijar la resolución concreta. Hay piezas del catálogo, como `activity-feed`, que declaran `next/image`; no introducir Next para reutilizar un bloque en Vite/Electron.

## Integración recomendada

Separar fuente upstream y adaptación Jav:

- `src/editor/ui/arc/…`: componentes recibidos del registry y sus CSS Modules, licencia/procedencia conservada.
- `src/editor/design-system/…`: una capa pequeña de tokens Jav → Arc y política de movimiento.
- Features existentes: datos, permisos, mutaciones, borradores y confirmación del servidor. Una pieza Arc nunca importa `server` ni escribe directamente un `.jav`.

La ubicación definitiva debe respetar `AGENTS.md`; esta estructura es propuesta, no implementada. Evitar dos componentes equivalentes con estilos paralelos: mantener fachada compatible de `ui/Popover`, campos y diálogos cuando reduzca riesgo, luego migrar consumidores en lotes comprobables.

Fundamentos: conservar Google Sans Flex para el chrome por petición del usuario; no cambiar las fuentes del documento. Sincronizar tema Arc con la preferencia Jav, incluidos portales. La preferencia explícita Jav de reducir movimiento debe llegar también a Motion, no solo a `prefers-reduced-motion`. Mantener `accent` de texto separado del relleno de control: Arc tiene `--control-on`, `--control-glyph` y `--control-thumb`, y no usa un mismo azul para todo.

## Mapa de reutilización

`Pro` significa que la fuente debe recibirse autenticada antes de adaptarla. La primera selección se hizo con metadata pública; posteriormente se inspeccionaron cinco fuentes Pro concretas, detalladas a continuación.

| Superficie Jav | Arc concreto | Contrato que debe permanecer | Decisión / riesgo |
| --- | --- | --- | --- |
| Header, documento e Inicio | `button-group`, `split-button`, `dropdown-menu`, `breadcrumb`, `search-field`; composición `workspace-sidebar` Pro | Abrir/crear/importar, título largo, IDE de documento único, tráfico nativo | Separar navegación, herramientas y entrega; no mezclar 20 botones con importancia idéntica. No añadir fake cuenta/espacio. |
| Navegación lateral | `sidebar-rail` o `workspace-sidebar` Pro | Capas, páginas, librerías, diapositivas, tamaño/persistencia, selección | Reutilizar layout y estados, no sus rutas/demo. `[`: atajo de la demo puede colisionar con orden de capas de Jav. |
| Árbol de capas | `tree-view`, `search-field`, `filter-toolbar`, `context-menu` | Ventaneo, DnD, slots, selección múltiple, renombre, bloqueo/visibilidad | Conservar motor/virtualización; no cambiar a árbol recursivo sin ventana por estética. |
| Herramientas del canvas | `action-button`, `toggle-group`, `split-button`, `tooltip`; `selection-toolbar` Pro | Atajos V/F/T/… y dibujo, escala, pizarra, follow, inserción | `dock` Pro no es opción predeterminada: magnificación/reflow no ayudan a precisión. |
| Paneles | `resizable-panels`, `tabs`, `segmented-control` | Ancho de 320 mínimo en chat, límites, cancelar arrastre, foco y datos montados | Reusar si puede adaptar píxeles/semántica; no imponer rebote ni reflow del documento en cada animación. |
| Campos del inspector | `input`, `number-field`, `scrub-input`, `select`, `combobox`, `toggle-group`, `switch`, `slider` | Enter/blur confirma una vez; Escape revierte; variables `$x`, mixed/herencia, restricciones | `scrub-input` es candidato fuerte, pero nunca convertir expresiones del documento o escribir por cada pixel sin batch. |
| Font/icon/style pickers | `combobox`, `search-field`, `tabs`, `popover`, `skeleton`, `empty-state` | Catálogos diferidos, búsqueda/teclado, offline, selección por familia | Mantener virtualización del picker; no sustituir búsqueda por select de 1000 opciones. |
| Menús contextuales | `context-menu`, `dropdown-menu` | Permisos, disabled con motivo, submenú, Escape por nivel, foco restaurado | Radix suele omitir disabled al navegar; conservar razones accesibles mediante descripción, no perder información. |
| Documentos/renombrar/borrar | `dialog`, `input`, `button`, `inline-edit`; `confirm-popover` Pro | ID fijado, cancelar inerte, doble envío impedido, error retiene borrador | No sustituir confirmación con solo animación. |
| Ajustes generales | `settings-page` / `settings-command` Pro, `switch`, `segmented-control` | Preferencias aplicadas inmediatamente; restaurar; persistencia | La demo usa «Save» y datos simulados: no imponer guardado falso a preferencias inmediatas. |
| Proveedores/registries | `input`, `password-field`, `dialog`, `tabs`, `callout`, `progress` | Token nunca expuesto, credentialOrigin, URL válida, cancelación, job CAS, previews | `password-field` reveal puede ser inapropiado para tokens ya guardados que servidor no devuelve; conservar configured-only. |
| Historial y ramas | `dialog`, `tabs`, `tree-table`, `button`, `empty-state` | Paginación, revisión completa, tokens/huellas y backup antes de merge | No convertir revisión paginada en vista resumida que habilite Merge antes de tiempo. |
| Compartir | `dialog`, `input`, `button`, `switch`; `share-sheet` Pro con cautela | Snapshot local, revocar, consentimiento/analytics, errores | La demo comparte a servicios externos; no conectar destinos inexistentes ni decir «público en Internet». |
| Comentarios/personas | `textarea`, `avatar`, `list`, `popover`, `toast` | Versión UUID, revisiones, ancla huérfana, reply/resolve CAS | Mantener edición concurrente y error sin pérdida. |
| Motion/prototipo/responsive | `tabs`, `segmented-control`, `slider`, `number-field`, `dialog` | Sesión efímera, preview sin ops, cancelación de export/DOM, expected guards | Chrome animado y timeline de documento son dominios diferentes; no aplicar reduced motion del shell a archivo exportado. |
| Handoff/código/exportación | `tabs`, `code-block`, `copy-button`, `select`, `dialog`, `progress` | Código inert/no ejecución, selección/revisión fijadas, warnings de fidelidad | No ocultar warnings ni simular éxito de exportación. |
| Presentar y audiencia | `action-button`, `tooltip`, `popover`, `segmented-control` | Reloj compartido, fullscreen, notas no exportadas por defecto, sesión público | Reusar controles del presentador; no alterar renderer exportable ni abrir público fuera de gesto. |
| Chat y equipos | `chat-thread`, `ai-chat`, `ai-composer`, `agent-run`, `agent-status`, `agent-plan`, `agent-timeline` Pro | Streaming/deltas, provider/effort, cola, pausa/cancelar, recibos, permisos y revisión | Investigación detallada a cargo del especialista de chat. No importar simulaciones de streaming ni hacer live cada token. |
| Errores/avisos/vacíos | `toast`, `toast-stack`, `empty-state`, `skeleton`, `progress` | Copia honesta, acción de recuperación, no duplicar mutación desconocida | Animar estado real; no mensajes de éxito por timeout o mock. |

## Motion: fuente actual frente a guía

La guía pública `r/skills/arc/motion.md` indica snappy .26/bounce .12, smooth .4, morph .42/bounce .16 y CSS spring580ms. El JSON recibido contiene:

```text
duration: instant .10, fast .15, exit .14, standard .20, considered .36
spring: snappy visualDuration .20 bounce0; smooth .30 bounce0; morph .30 bounce0
responsive: stiffness520 damping44; gentle: stiffness340 damping34
CSS foundation: duration-spring440ms, ease-spring linear(...) sin overshoot
```

Usar la fuente instalada como autoridad de esa revisión. No fusionar ambas tablas. Preservar movimiento opcional y cancelable; los controles frecuentes no deben esperar a que acabe una animación. Nunca usar blur/list stagger por token de chat ni magnificar herramientas precisas por hover.

## Segunda pasada: fuente Pro autenticada recibida

Fuentes locales: `.factory/arc-source/pro-{workspace-sidebar,sidebar-rail,settings-page,settings-command,selection-toolbar}.json`. No contienen el token. Son evidencia de código recibido; no copias para redistribuir como kit.

| Fuente | API real exportada | Hallazgo verificable y elección |
| --- | --- | --- |
| `workspace-sidebar` | `WorkspaceSidebar({className,onNavigate,defaultCollapsed,onCollapsedChange})` | Sus workspaces, favoritos, proyectos, planes, uso y avatares están dentro del archivo. `onNavigate` no convierte esos datos en controlados. Importa `next/image` aunque el JSON no declara Next. **No montar como shell tal cual.** Extraer/adaptar la composición de nav/filas y ampliar datos controlados con contrato Jav. |
| `sidebar-rail` | `SidebarRail()` sin props | Incluye páginas, métricas, personas y listas de demostración; toolbar/layout y rail son reutilizables, pero la pantalla completa no admite datos reales desde fuera. Reutilizar layout/nav interno con fuentes Jav, no renderizar sus páginas. |
| `settings-page` | `SettingsPage()` sin props | Perfil/notificaciones/security/billing propios; no ofrece API de persistencia externa. **No sustituir GeneralSettingsDialog por este bloque entero.** Reusar composición/filas/componentes con preferencias existentes. |
| `settings-command` | `sections`, `settings`, `defaultValues`, `suggested`, `onSave(values,changedIds)`, `onValuesChange(values)`, `title`, `className` | Mejor API para estructura de ajustes buscables, pero `SettingValue` solo string/boolean; sections es unión cerrada de seis IDs demo. Sin `onSave` simula guardado después de900ms. Muchas etiquetas inglesas y validación de campos demo. Requiere adaptar schema/localización/valores numéricos y diferenciar prefs inmediatas de borrador guardable. |
| `selection-toolbar` | `SelectionToolbar({count,actions,onClear,noun})`; actions `{label,icon,onClick,destructive?}` | Composición realmente reusable y acotada (~6.4k TSX), pero falta disabled/busy/atajos y anuncia selección en inglés. Adaptar props antes de conectar acciones con permisos/cambios async; no quitar motivo de disabled. |

Otros detalles que deben entrar en la revisión de adaptación:

- `workspace-sidebar` tiene creación demo retrasada280ms y nombre max32; Jav no debe perder sus límites/persistencia ni esperar una animación para enviar la acción.
- `settings-command` guarda `defaultValues` solo como estado inicial; cambios externos necesitan política de reconciliación, conflicto o sesión fijada. No usar `onValuesChange` para persistir inmediatamente mientras se muestra un botón Guardar que aparenta tener otra semántica.
- Sidebars importan animación, DnD/reorder, tooltip y más componentes con recursos `/media/people/...`. Evitar esos datos/assets ficticios en el producto, preservar Jav branding y rutas locales reales.
- Los tres bloques extensos tienen decenas de kilobytes de demo junto al layout. Importarlos completos para obtener una fila/nav aumentaría peso y complejidad. Una adaptación documentada de la pieza de layout, con procedencia, cumple la reutilización solicitada mejor que un wrapper alrededor de un dashboard ficticio.

Elección recomendada: **fuente `sidebar-rail` para estructura compacta de navegación**, **fuente `settings-command` para agrupación/búsqueda de ajustes con schema Jav**, **`selection-toolbar` para acciones contextuales**, y componentes gratuitos de dialog/popover/tabs/input/switch como base común. `workspace-sidebar` sirve como referencia/código de filas y selección, pero su API actual no encaja directamente con documentos Jav.

## Orden propuesto y criterio de avance

1. Configurar acceso y descargar solo piezas elegidas; guardar hashes/licencias y lista exacta de dependencias.
2. Auditar/resolver las causas de lentitud medidas antes de añadir Motion a listas grandes.
3. Adaptar fundamentos/portales/reduced motion y una familia de componentes; verificar temas y canvas intacto.
4. Sustituir estructura de shell, luego diálogo/menú/campo compartido; migrar consumidores por familia.
5. Integrar bloques Pro de chat/settings sin sus demos ni cambios en contratos de servidor.
6. Ejecutar matriz adversarial, pruebas de paridad, perfiles antes/después y revisión independiente. Ningún «todo mejorado» sin cobertura por superficie.

## Fuentes comprobadas

- https://uiarc.dev/llms.txt
- https://uiarc.dev/r/catalog.json
- https://uiarc.dev/r/registry.json
- https://uiarc.dev/r/arc-foundation.json
- https://uiarc.dev/r/arc-motion-tokens.json
- https://uiarc.dev/r/dialog.json
- https://uiarc.dev/r/popover.json
- https://uiarc.dev/r/tabs.json
- https://uiarc.dev/r/resizable-panels.json
- https://uiarc.dev/components/dialog/markdown
- https://uiarc.dev/components/resizable-panels/markdown
- https://uiarc.dev/components/blocks/sidebar/markdown
- https://uiarc.dev/components/blocks/settings-page/markdown
- https://uiarc.dev/license
- https://uiarc.dev/terms
