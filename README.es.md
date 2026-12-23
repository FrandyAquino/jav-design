<p align="center">
  <img src="src/editor/public/brand/jav-design-256.png" width="104" height="104" alt="" />
</p>

<h1 align="center">Jav Design</h1>

<p align="center">
  Un lienzo local para diseñar con tus agentes.<br />
  Dibuja una interfaz, edítala en equipo y expórtala a React o HTML.
</p>

<p align="center">
  <a href="#instalación"><strong>Instalación</strong></a> ·
  <a href="#primer-proyecto">Primer proyecto</a> ·
  <a href="#chat-con-agentes">Agentes</a> ·
  <a href="#conectar-un-agente-externo">MCP</a> ·
  <a href="#contribuir">Contribuir</a> ·
  <a href="README.md">English</a>
</p>

![Jav Starter con los componentes de Jav Kit, el dashboard seleccionado y el panel Agente](docs/readme/editor.png)

## Instalación

Necesitas [Git](https://git-scm.com/downloads) y [Node.js 24](https://nodejs.org/en/download) con npm. GitHub Actions usa Node.js 24.22.2. Puedes diseñar y exportar sin contratar servicios de IA.

```sh
git clone https://github.com/FrandyAquino/jav-design.git
cd jav-design
npm ci
npm run dev
```

Cuando estén listos el editor y el servidor, entra en **[localhost:5173](http://localhost:5173)**. En una instalación nueva puedes [abrir directamente Jav Starter](http://localhost:5173/?view=editor) para explorar el ejemplo de la captura.

| Comando | Cuándo usarlo |
| --- | --- |
| `npm run dev` | Desarrollar con recarga automática. Vite escucha en 5173 y dirige la API y el WebSocket al servidor en 4573. |
| `npm start` | Compilar y servir el editor en [localhost:4573](http://localhost:4573). |
| `npm run desktop:dev` | Trabajar en Electron con recarga automática y un perfil de desarrollo independiente. |
| `npm run desktop:rebuild` | Generar y verificar la aplicación para macOS sin instalarla. Requiere Xcode 26. |

Detén el comando actual con Ctrl+C antes de cambiar de modo. Si otra instancia usa 4573, en macOS o Linux puedes ejecutar `JAV_PORT=4693 npm run dev`. Si Vite elige 5174, reinicia con `JAV_PORT=4693 JAV_DEV_PORT=5174 npm run dev` para que el servidor reconozca el origen. Ajusta el valor al puerto que anuncie Vite.

## Primer proyecto

1. En **Inicio**, pulsa **Nuevo proyecto**, escribe un nombre, elige **Arc** y pulsa **Crear**.
2. El proyecto se abre en **Página 2**, vacía. La primera página conserva los componentes y ejemplos. Desde **Librerías** puedes insertar componentes de las nueve secciones de Arc.
3. Pulsa **F** para dibujar un frame y **T** para añadir texto. Con **V**, selecciona el frame y abre **Exportar** para obtener React con Tailwind CSS o HTML.

También puedes empezar con Jav Kit, shadcn/ui o **En blanco**. La opción en blanco crea una única página.

### Controles del editor

| Acción | Control |
| --- | --- |
| Seleccionar o entrar en una capa | Clic, doble clic para entrar, Esc para subir |
| Dibujar | **F** frame, **R** rectángulo, **O** elipse, **T** texto |
| Recorrer el lienzo | **H** o mantener Espacio al arrastrar |
| Mover y reordenar | Arrastra en el lienzo o en **Capas**. Las guías indican bordes y centros. |
| Duplicar, agrupar, deshacer y rehacer en macOS | ⌘D, ⌘G, ⌘Z y ⇧⌘Z |
| Consultar los demás atajos | **?** |

## Cómo funciona

El editor envía operaciones por WebSocket. Los agentes externos usan herramientas del protocolo MCP. Ambos caminos llegan al [mismo servicio RPC](src/server/api/rpc.ts). El [núcleo](src/core/operations/) valida cada lote completo. Si una operación falla, se rechaza el lote. El [servidor](src/server/storage/documents.ts) registra la revisión, programa el guardado y comunica los cambios a los editores conectados.

Los archivos `.jav` son documentos JSON con páginas, capas, variables y temas. Un componente tiene `reusable: true`. Sus instancias lo referencian con `ref` y guardan sus cambios en `overrides`. Consulta los [tipos del documento](src/core/model/types.ts) y el [proyecto inicial](src/core/library/starter.ts).

El editor guarda automáticamente en `documents/` cuando trabajas desde el repositorio. Puedes usar `JAV_DOCS_DIR` para elegir otra carpeta. Mantén en privado los proyectos, el historial de chat y los adjuntos.

## Chat con agentes

Instala Claude Code o Codex e inicia sesión en su CLI. Selecciona un frame y abre **Agente**. Jav conecta el MCP de esa instancia al chat. Elige permisos adecuados y prueba una petición concreta.

> Crea junto al dashboard una versión móvil de 390 px. Reutiliza los componentes y los colores. Comprueba que ningún texto quede cortado.

El Diseñador trabaja en el documento. El Crítico revisa en modo de lectura. Puedes pedir un plan antes de editar, ajustar la crítica automática y detener un turno. El panel de actividad muestra las acciones y el lienzo resalta los cambios.

Revisa qué selección y adjuntos vas a enviar. Un proveedor externo puede recibir contenido del proyecto y generar cargos. Los permisos de Jav controlan las herramientas disponibles. El aislamiento de archivos también depende de la CLI. Consulta [agentes y permisos](docs/sprints/agents-chat.md).

## Conectar un agente externo

Para implementar una pantalla en tu repositorio, abre **Ajustes generales → Conexiones MCP** y sigue las instrucciones de tu cliente. En macOS, la aplicación puede registrar la conexión tras una confirmación nativa. En T3 elige el alcance de proyecto o de entorno. Inicia una sesión nueva, completa la prueba de lectura y pulsa **Actualizar**.

El perfil administrado expone `jav_get_state` y `jav_get_design_context`. Selecciona un solo frame y pide al agente que lo implemente reutilizando los componentes del proyecto. El cliente externo escribe con sus propios permisos. Consulta la [guía de implementación y verificación](docs/agents/design-handoff.md).

<details>
<summary><strong>Configuración manual para editar por MCP</strong></summary>

La configuración manual puede conceder permisos de edición. Desde la raíz de una copia de desarrollo, en una terminal de macOS o Linux, elige el cliente que utilizas.

```sh
# Claude Code
claude mcp add jav-design -s user -- "$PWD/node_modules/.bin/tsx" "$PWD/src/server/mcp.ts"

# Codex CLI
codex mcp add jav-design -- "$PWD/node_modules/.bin/tsx" "$PWD/src/server/mcp.ts"
```

Comprueba las entradas existentes antes de registrar otra conexión. El servidor MCP usa stdio y se comunica por loopback con la instancia local. Si cambiaste `JAV_PORT`, configura el mismo valor en el cliente. Para capturar, abre el editor de esa instancia. `JAV_AGENT_NAME` cambia el nombre visible en el lienzo.

| Herramientas | Uso |
| --- | --- |
| `jav_get_state` · `jav_get_design_context` | Consultar el documento y obtener el contexto de un frame |
| `jav_get_guidelines` · `jav_find_space` | Consultar pautas y buscar espacio libre |
| `jav_get_nodes` · `jav_search_nodes` | Leer el árbol y buscar capas |
| `jav_batch_design` · `jav_undo` · `jav_redo` | Aplicar, deshacer o rehacer cambios |
| `jav_get_variables` · `jav_set_variables` | Consultar y modificar variables de diseño |
| `jav_list_kits` · `jav_import_kit` | Explorar e importar librerías |
| `jav_get_reference` | Consultar una composición canónica en claro u oscuro sin añadir capas al proyecto |
| `jav_list_documents` · `jav_open_document` · `jav_create_document` | Gestionar documentos |
| `jav_screenshot` · `jav_export_react` · `jav_export_html` | Verificar una captura y exportar código |

Las herramientas disponibles dependen del perfil y los permisos. [Catálogo completo](src/core/agents/tools.ts).

</details>

## Exportar a React

Selecciona el frame y exporta el componente y el tema CSS. En tu proyecto de React con Tailwind CSS v4, importa el tema desde la hoja principal. Sustituye el nombre del archivo por el de tu exportación.

```css
@import "tailwindcss";
@import "./jav-starter.theme.css";
```

Revisa los imports del TSX, incluidos los iconos de `lucide-react` cuando corresponda. Algunos componentes se generan como funciones con propiedades para sus textos. Las instancias con cambios específicos pueden quedar expandidas en línea. [Guía de exportación](docs/sprints/sprint-10-responsive-site-code.md).

## Proveedores de imágenes

Configúralos en **Proveedores de imágenes**. Los cambios se aplican sin reiniciar.

| Opción | Qué necesitas | Variable del servidor |
| --- | --- | --- |
| OpenAI | Clave de API para generar imágenes con cargo a tu cuenta | `JAV_OPENAI_API_KEY` |
| Unsplash | Access Key de una [aplicación de Unsplash](https://unsplash.com/developers) | `UNSPLASH_ACCESS_KEY` |
| Generador local | URL de un servidor WebUI en tu equipo | `JAV_IMAGE_LOCAL_URL` |

La configuración local se guarda en `~/.jav-design/private/assets.json` o en el directorio indicado por `JAV_PRIVATE_DIR`. Las variables de entorno con valor tienen prioridad. Para retirar una clave guardada, usa **Borrar**. Para **Quitar fondo**, ejecuta `npm run models:bg` una vez y recarga el editor.

## Escritorio en macOS

`npm run desktop:rebuild` genera una aplicación con firma ad hoc en `release/mac-arm64/` o `release/mac/`, según la arquitectura. La distribución a terceros requiere firma y notarización de Apple. La aplicación instalada guarda proyectos en `~/Documents/Jav Design` por defecto y usa su propio servidor. Consulta [compilación, verificación y registros](docs/sprints/sprint-07-distribution.md).

## Contribuir

Elige un [issue abierto](https://github.com/FrandyAquino/jav-design/issues), reproduce el problema y crea una rama en tu fork. Añade una prueba que falle antes del arreglo y pase después. Con Chrome configurado en `CHROME_PATH`, ejecuta `npm run ci`. Adjunta capturas con datos de ejemplo si cambias la interfaz. Enlaza el issue en el PR con `Closes #123` cuando lo resuelvas por completo.

Todos los cambios a `main` pasan por un PR y cinco comprobaciones obligatorias. Consulta la [guía para contribuir](CONTRIBUTING.md), las [convenciones del proyecto](AGENTS.md) y el [mapa de arquitectura](docs/sprints/architecture-tree.md).

Para la automatización opcional con Claude Code, consulta la [guía de Jav Factory](docs/jav-factory/README.md). Las ejecuciones con proveedores reales pueden tener coste.

## Licencia

Jav Design es de código disponible bajo la [PolyForm Noncommercial License 1.0.0](LICENSE). Puedes usarlo, estudiarlo, modificarlo y compartirlo gratis para cualquier fin no comercial: proyectos personales, investigación, educación y organizaciones sin ánimo de lucro. Venderlo, ofrecerlo como servicio de pago o usarlo con fines comerciales requiere un permiso aparte del autor. [Contacta con el mantenedor](https://github.com/FrandyAquino) para una licencia comercial.

Consulta también el [código de conducta](CODE_OF_CONDUCT.md), la [política de seguridad](SECURITY.md) y la [declaración de accesibilidad](ACCESSIBILITY.md).
