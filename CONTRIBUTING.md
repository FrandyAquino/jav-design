# Contributing to Jav Design

A good first pull request fixes one reproducible problem. Pick an [open issue](https://github.com/FrandyAquino/jav-design/issues), reproduce it on the latest `main` and describe the expected behavior. If someone is already working on it, coordinate in the issue before starting a second implementation.

[Set up the project](#set-up-the-project) · [Run tests](#run-tests) · [Open a pull request](#open-a-pull-request) · [Required checks](#required-checks) · [Guía en español](README.es.md#contribuir)

## Set up the project

Use Git, Node.js 24.22.2 and npm. For an external contribution, [fork the repository](https://github.com/FrandyAquino/jav-design/fork) and replace `YOUR-USERNAME` with your GitHub username.

```sh
git clone https://github.com/YOUR-USERNAME/jav-design.git
cd jav-design
git remote add upstream https://github.com/FrandyAquino/jav-design.git
git switch -c fix/short-description
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). You can work on the editor without signing in to an AI provider. For other launch modes and port conflicts, see [Quick start](README.md#quick-start).

### Find the right layer

Read [AGENTS.md](AGENTS.md) and the relevant [area guide](docs/sprints/) first. The [architecture tests](tests/architecture.test.ts) enforce these boundaries.

- **Core** owns the document model, validation, operations and export. Keep it independent of Node.js, React and the DOM.
- **Server** owns persistence, RPC, MCP and agent processes. **Editor** owns rendering, interaction and local UI state. Both can import core. They communicate through HTTP and WebSocket.
- **Tests** mirror the source path. For example, [`src/core/model/pages.ts`](src/core/model/pages.ts) is covered by [`tests/core/model/pages.test.ts`](tests/core/model/pages.test.ts).

Use strict TypeScript and relative imports with file extensions. Keep user-facing editor text, errors and code comments in Spanish. GitHub Actions labels are in English. When changing a public contract or layer boundary, update the area guide and [AGENTS.md](AGENTS.md) in the same PR.

## Run tests

For a bug fix, write a test that fails on the original behavior. Run it before and after the fix. Include an edge case such as an empty document, a missing selection or a failed save.

```sh
node --import tsx --import ./tests/helpers/freezeSharedRoots.ts --test tests/core/model/pages.test.ts
```

Run the local suite from the repository root before submitting.

```sh
npm run ci
```

This checks TypeScript, builds the editor, runs tests, evaluates design responses, measures bundle size and runs ESLint. The build supplies `dist/` for integration tests. To exercise the browser cases, set `CHROME_PATH` to an absolute Chrome or Chromium executable before running the suite. Check the skipped count in the test summary.

<details>
<summary><strong>Chrome setup and targeted checks</strong></summary>

In a POSIX shell, choose the command for your installation.

```sh
# macOS
export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# Linux with Google Chrome on PATH
export CHROME_PATH="$(command -v google-chrome)"
```

For editor and MCP changes, run `npm run build` first. Use synthetic projects and run these commands separately.

| Area | Command |
| --- | --- |
| Editor screenshots | `node --import tsx scripts/ui-shots.ts --no-build --blank-docs --states design,agent-empty` |
| Arc project creation | `node --import tsx scripts/check-kit-startup.ts` |
| MCP and exports | `node --import tsx scripts/smoke-mcp.ts --no-build` |
| macOS packaging with Xcode 26 | `npm run desktop:rebuild` |
| VS Code extension | `npm ci --prefix extension --ignore-scripts` followed by `npm run extension:build` |

The screenshot command writes to `.factory/shots/`. For browser import changes, follow the [capture verification guide](docs/sprints/performance.md#verificación-portátil-del-navegador-m6). For a desktop fix, state the OS, CPU architecture and whether you tested the running application or just the package.

</details>

## Open a pull request

1. Review `git status --short` and `git diff --check`. Keep personal documents, chat history, credentials, local logs and build outputs out of the diff.
2. Commit the focused change and push your branch with `git push -u origin HEAD`. Open a PR against `FrandyAquino/jav-design:main`.
3. Link the issue with `Closes #123` when the fix fully resolves it. Explain the cause and provide reproduction steps, the regression test and any untested scenarios. For visual changes, include before and after screenshots using sample data.
4. Resolve review threads. If `main` advances, bring the branch up to date and rerun the checks.

## Required checks

GitHub requires a PR, an up-to-date branch and five successful checks for everyone, including administrators. A cancelled, missing or skipped job blocks the final check.

| Check | What it verifies |
| --- | --- |
| **Workflow & Dependency Review** | Actionlint, whitespace and new high or critical npm advisories in the root and extension lockfiles compared with the base commit. An invalid audit report fails. |
| **Build, Test & Lint** | TypeScript, editor build, full test suite with Chrome, architecture, design evaluation, bundle limits, lint and VSIX packaging. Linux may skip only the macOS sandbox test. |
| **macOS Package & Sandbox** | The native sandbox test, x64 package, resources, build receipt and ad hoc signature on macOS 26 Intel. Apple Silicon and live desktop testing are separate. |
| **Browser / Integration & Performance** | Arc, MCP, exports, canvas interactions, simulated agent requests, capture fidelity and timing. Synthetic reports are kept for 14 days. |
| **Required CI** | Confirms that the four jobs above all succeeded. If this check fails, inspect the first unsuccessful job in the [Actions run](https://github.com/FrandyAquino/jav-design/actions/workflows/ci.yml). |

The dependency comparison identifies findings by package, version, location, severity and advisory. A different affected version counts as a new finding. ESLint currently allows at most the 166 warnings recorded on `f56c5e5b`. Avoid adding warnings or loosening [performance budgets](docs/sprints/performance.md) to make a check pass.

Changes to files covered by [CODEOWNERS](.github/CODEOWNERS) require owner review for contributors. The administrator exception applies only to that review. CI runs with read-only repository permissions and packages the app without publishing it.

### Maintaining CI

Keep [ci.yml](.github/workflows/ci.yml), [performance.yml](.github/workflows/performance.yml), the `required` job’s dependency list and the five required GitHub Actions names in the `main` ruleset in sync. Keep the review rule separate from mandatory checks. Branch deletion and force pushes are blocked.

## License of contributions

Jav Design is distributed under the [PolyForm Noncommercial License 1.0.0](LICENSE). By submitting a pull request, you confirm that you have the right to submit the work and you agree that your contribution is licensed under the same terms. You also grant the maintainer a perpetual, worldwide, royalty-free right to use, modify and relicense your contribution, including under commercial terms. This keeps the project able to offer commercial licenses.

Everyone taking part in the project follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in [SECURITY.md](SECURITY.md).
