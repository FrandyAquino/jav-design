<p align="center">
  <img src="src/editor/public/brand/jav-design-256.png" width="104" height="104" alt="" />
</p>

<h1 align="center">Jav Design</h1>

<p align="center">
  A local design canvas for people and coding agents.<br />
  Draw an interface, edit it together in real time, and export it to React or HTML.
</p>

<p align="center">
  <a href="https://github.com/FrandyAquino/jav-design/actions/workflows/ci.yml"><img src="https://github.com/FrandyAquino/jav-design/actions/workflows/ci.yml/badge.svg?branch=main" alt="Continuous Integration on main" /></a>
  <a href="https://nodejs.org/en/download"><img src="https://img.shields.io/badge/Node.js-24-39754B?logo=nodedotjs&amp;logoColor=white" alt="Node.js 24" /></a>
  <a href="https://github.com/FrandyAquino/jav-design/issues"><img src="https://img.shields.io/github/issues/FrandyAquino/jav-design?color=DC5426&amp;label=open%20issues" alt="Open issues" /></a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#work-with-agents">Agents &amp; MCP</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="README.es.md">Español</a>
</p>

![Jav Starter in the editor, with reusable components on the left, a selected dashboard on the canvas and the agent panel on the right](docs/readme/editor.png)

## Quick start

Install [Git](https://git-scm.com/downloads) and [Node.js 24](https://nodejs.org/en/download) with npm. CI uses Node.js 24.22.2. You can design and export without an AI account or API key.

```sh
git clone https://github.com/FrandyAquino/jav-design.git
cd jav-design
npm ci
npm run dev
```

Open **[localhost:5173](http://localhost:5173)** when both the editor and server are ready. The interface is in Spanish. On a fresh checkout, [open the sample dashboard](http://localhost:5173/?view=editor) to explore the project shown above.

### Make your first edit

1. From **Inicio**, choose **Nuevo proyecto**, name it, select **Arc** and click **Crear**.
2. Start on the empty **Página 2**. **Página 1** holds the kit and its examples. Open **Librerías** and insert a component from any of Arc’s nine sections.
3. Press **F** to draw a frame and **T** to add text. Use **V** to select the frame, then open **Exportar** to get React with Tailwind CSS or HTML.

Jav saves changes automatically. Source builds keep readable `.jav` files in [`documents/`](documents/). Keep that folder private. It can also contain attachments, history and agent conversations.

<details>
<summary><strong>Other ways to run Jav and troubleshoot startup</strong></summary>

| Goal | Command | What to expect |
| --- | --- | --- |
| Work on the web editor | `npm run dev` | Vite on port 5173 proxies the API and WebSocket to port 4573. |
| Try the built editor | `npm start` | Builds the editor and serves it at [localhost:4573](http://localhost:4573). |
| Develop the desktop app | `npm run desktop:dev` | Electron watches the editor and server, using a separate development profile. |
| Check the macOS package | `npm run desktop:rebuild` | Builds and verifies a locally signed app under `release/`. Requires macOS and Xcode 26. |

Stop the current command with Ctrl+C before switching modes. If another Jav server owns port 4573, run `JAV_PORT=4693 npm run dev` in a POSIX shell. If Vite picks 5174, restart with `JAV_PORT=4693 JAV_DEV_PORT=5174 npm run dev` so the server accepts that origin. Use the port Vite actually prints.

To check the default server, open [localhost:4573/api/health](http://localhost:4573/api/health). If you see the wrong project, verify that the editor and your MCP client are connected to the same instance.

</details>

## How it works

The editor and agents share one document. If an agent adds a card to a frame, you can select that card in **Capas**, change its padding in **Diseño**, or undo the entire batch in one step.

| Step | What happens | Where to look |
| --- | --- | --- |
| 1 · Edit | The React editor sends operations over WebSocket. External agents call tools through the Model Context Protocol (MCP). | [Editor](src/editor/) · [MCP server](src/server/mcp.ts) |
| 2 · Validate | Both paths reach the same RPC service. The core validates the batch and applies it atomically. | [RPC](src/server/api/rpc.ts) · [Operations](src/core/operations/) |
| 3 · Save and sync | The server records the revision, schedules the save and sends changed data to connected editors. | [Document store](src/server/storage/documents.ts) · [Editor connection](src/editor/services/net.ts) |
| 4 · Export | The exporter resolves components, modes and design tokens into the selected output. | [Exporters](src/core/export/) · [React export guide](README.es.md#exportar-a-react) |

A `.jav` document contains pages, layers, variables and themes. Components are reusable nodes. Instances reference them by ID and store their own overrides. See the [document types](src/core/model/types.ts) and the [starter project](src/core/library/starter.ts) for concrete examples.

## Work with agents

**Design in Jav.** Install and sign in to Claude Code or Codex, select a frame and open **Agente**. The built-in chat connects the CLI to Jav automatically. Choose the permissions for the task and try a prompt like this.

> Create a 390 px mobile version of the selected dashboard beside the original. Reuse its components and colors. Check the result for clipped text.

**Implement a design in your codebase.** Open **Ajustes generales → Conexiones MCP** and follow the instructions for your client. Start a fresh client session, run the read check and select one frame. The managed connection exposes `jav_get_state` and `jav_get_design_context`. Your external agent uses its own project permissions to write code.

[Connect a client and verify a handoff](docs/agents/design-handoff.md) · [Explore the tool catalog](src/core/agents/tools.ts) · [Set up editing tools manually](README.es.md#conectar-un-agente-externo)

> [!NOTE]
> Projects live on your machine. When you use a provider, prompts, selected content or images may be sent to it and charges may apply. Review the selection and permissions before sending. [Image providers are optional](README.es.md#proveedores-de-imágenes).

## Contributing

Start with an [open issue](https://github.com/FrandyAquino/jav-design/issues) and the [contributor guide](CONTRIBUTING.md). It covers forks, local checks, regression tests and the five checks required to merge into `main`.

| If you want to work on… | Start here | Further reading |
| --- | --- | --- |
| Layers, components and kits | [`src/core/`](src/core/) | [Editor features](docs/sprints/editor-features.md) |
| Canvas, inspector and shortcuts | [`src/editor/`](src/editor/) | [Editor guide](docs/sprints/sprint-06-editor.md) |
| Saving, synchronization and performance | [`src/server/`](src/server/) | [Performance notes](docs/sprints/performance.md) |
| Agent chat and tools | [`src/server/agents/`](src/server/agents/) | [Agent architecture](docs/sprints/agents-chat.md) |
| Electron and VS Code | [`desktop/`](desktop/) · [`extension/`](extension/) | [Desktop and distribution](docs/sprints/sprint-07-distribution.md) |

Run a focused test while you work, then run the local checks before opening a pull request.

```sh
node --import tsx --import ./tests/helpers/freezeSharedRoots.ts --test tests/core/model/pages.test.ts
npm run ci
```

The [repository guide](AGENTS.md), [architecture map](docs/sprints/architecture-tree.md) and [technical documentation](docs/sprints/) are in Spanish.

## License

Jav Design is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You can use, study, modify and share it for free for any noncommercial purpose, including personal projects, research, education and use by nonprofits. Selling it, offering it as a paid service or using it for commercial purposes requires separate permission from the author. [Contact the maintainer](https://github.com/FrandyAquino) to ask about a commercial license.

Please read the [Code of Conduct](CODE_OF_CONDUCT.md), the [security policy](SECURITY.md) and the [accessibility statement](ACCESSIBILITY.md).
