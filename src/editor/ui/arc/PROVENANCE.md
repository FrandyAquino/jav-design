# Procedencia de Arc en el editor Jav

Esta carpeta contiene piezas de Arc recibidas de su registry y adaptadas al **chrome del editor**. El manifiesto [PROVENANCE.json](PROVENANCE.json) registra el snapshot original y las huellas del árbol local en `verifiedAt`. Una descarga, dependencia o entrada de manifiesto no significa que un bloque entero esté instalado o montado.

## Fuente y licencia

- Registro gratuito: `https://uiarc.dev/r/{name}.json`, namespace `@uiarc`.
- Registro Pro: `https://uiarc.dev/r/pro/{name}.json`, namespace `@uiarc-pro`, autenticación privada por Bearer de `ARC_PRO_TOKEN`.
- [Licencia oficial](https://uiarc.dev/license): las piezas gratuitas son MIT; se conserva [LICENSE-MIT.txt](LICENSE-MIT.txt). Las piezas Pro son material licenciado para productos finales, no una biblioteca/kit/plantilla para redistribuir.
- Los JSON originales están en `.factory/arc-source/` como evidencia local ignorada por Git. No son parte del bundle del editor ni una API pública del producto. El manifiesto contiene URLs sin credenciales y hashes, nunca secretos.

No se copian fuentes Pro a `src/core/library/arc`, documentos `.jav`, exportaciones de componentes ni respuestas MCP para que terceros las reutilicen. El catálogo Arc de nodos de diseño preexistente es un sistema diferente. Cualquier futura distribución de fuente debe revisar la licencia aplicable y conservar sus avisos.

## Qué se conserva

La lista exacta es el conjunto `items[].files` del JSON. Al refrescar este manifiesto se verificaron 22 archivos derivados de registry, incluyendo la base trasladada a `design-system`, y seis adaptaciones Jav relacionadas.

- **Primitivas gratuitas:** button, tabs, dialog, switch, popover, segmented-control, input y search-field, con sus CSS Modules.
- **Movimiento:** `motion-tokens.ts` es la configuración canónica recibida; `lib/motion-tokens.ts` es únicamente un reexport compatible, no una segunda tabla de tiempos.
- **Pro retenido parcialmente:** `settings-command/settings-command.module.css`, `ai-composer/ai-composer.module.css` y `ai-chat/chat.module.css`. Sus consumidores Jav conectan datos, preferencias, envío y confirmación existentes.
- **Foundation adaptada:** [arc-foundation.css](../../design-system/arc-foundation.css), derivada del registry, y [arc-bridge.css](../../design-system/arc-bridge.css), adaptación Jav.

`workspace-sidebar` no está instalado como componente ni CSS entero. Su composición de navegación/filas sirvió para adaptar [Home.tsx](../../features/home/Home.tsx) y [Home.module.css](../../features/home/Home.module.css), documentados en `adaptations`. No se montan sus espacios, planes, proyectos ni personas ficticias.

## Qué se retiró y por qué

`notRetainedFiles` conserva las rutas y hashes upstream como procedencia histórica, sin `localSha256` ni afirmación de instalación actual. Se retiraron TSX/datos de demo de workspace-sidebar, settings-command, ai-composer y ai-chat; también piezas auxiliares no usadas como avatar, animated-counter, text-morph, text-shimmer, copy-button, hover-card, select, tooltip y dropdown-menu de Arc.

No instalar esas dependencias de nuevo solo porque aparezcan en `upstreamDependencies`: esa lista describe el JSON original. Las versiones declaradas/resueltas del entorno local aparecen por separado en `runtimeDependencies`; no equivalen a un análisis de alcance del bundle.

Motivos concretos de la selección:

- Sidebars completos contenían navegación y datos internos de demostración; workspace-sidebar importaba `next/image` sin declararlo en dependencias.
- Settings-command simulaba guardado al omitir `onSave`; Jav conserva preferencias inmediatas y validación numérica en su feature.
- Los bloques de chat incluían simulación de respuestas/estados; Jav conserva el protocolo, recibos, bandejas, cola y permisos propios.
- No se añadieron controles decorativos o promesas de funciones sin handler real para completar una demo visual.

## Adaptaciones locales que una actualización no debe borrar

1. Tokens Arc en `body[data-jav-theme]`, aliases y densidad en `arc-bridge.css`; `html` mantiene el fondo de exportación y el mundo del documento conserva sus propios estilos. Google Sans Flex es la fuente del chrome solicitada por el usuario.
2. Las piezas retenidas usan [useReducedMotion.ts](../useReducedMotion.ts), que respeta SO **y** preferencia explícita Jav. No volver al hook exclusivo del SO.
3. Etiquetas accesibles localizadas, mixed/null del segmentado, props necesarias para integración y comportamientos de foco/teclado adaptados; consultar diff y fuente antes de sustituir un archivo.
4. [Popover.tsx](../Popover.tsx) es la fachada Jav sobre Arc/Radix: asociación por ID con `popoverTriggerOf`, posicionamiento/portales, roles y callbacks compatibles. No recuperar el trigger por `previousElementSibling`.
5. [EditorDialog.tsx](../EditorDialog.tsx) y las features mantienen alcance del objeto, cancelación, busy y foco; el diseño visual no amplía permisos ni confirma mutaciones.
6. Los paneles reutilizan triggers/listas Arc, conservando el montaje de su contenido pesado; no duplicar conversaciones o renderer mientras se anima una pestaña.

Los valores de la documentación web de motion difirieron del JSON recibido. La autoridad de esta revisión son los archivos locales hashados, no ejemplos externos sin versión. No añadir otro motor ni aplicar motion al contenido del canvas para imitar el chrome.

## Significado de las huellas

`registrySha256`: bytes del JSON recuperado. `upstreamSha256`: contenido original del archivo dentro de ese JSON. `localSha256`: bytes del archivo presente en `verifiedAt`. `modifiedFromUpstream` es una comparación de contenido, no una evaluación de corrección. Los hashes no acreditan licencia vigente, accesibilidad, fidelidad o rendimiento.

Los estados de item son `retained`, `partially-retained` y `not-retained`. `files` solo contiene rutas que existen; `notRetainedFiles` no contiene falsas huellas de archivos instalados. La base trasladada declara `previousLocalPath`.

Verificación de lectura, desde la raíz del repositorio:

```sh
node --input-type=module <<'JS'
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
const manifest = JSON.parse(readFileSync('src/editor/ui/arc/PROVENANCE.json', 'utf8'));
const files = [...manifest.items.flatMap(item => item.files), ...manifest.adaptations];
for (const file of files) {
  if (!existsSync(file.path)) throw Error(`Missing: ${file.path}`);
  const digest = createHash('sha256').update(readFileSync(file.path)).digest('hex');
  if (digest !== file.localSha256) throw Error(`Changed since verification: ${file.path}`);
}
console.log(`Verified ${files.length} current files`);
JS
```

## Actualizar sin perder integración

Leer primero API/fuentes/metadata actuales, fijar JSON y dependencias en privado, comparar upstream antiguo/nuevo con adaptación local. No ejecutar un overwrite general del CLI. Mantener `LICENSE-MIT.txt` y la frontera Pro. Tras cada edición, refrescar hashes locales/fecha y comprobar rutas retiradas; luego ejecutar los gates relevantes de [acceptance-matrix.md](../../../../docs/design/arc-research/acceptance-matrix.md). No marcar como instalado, probado o aprobado un archivo que solo se descargó.
