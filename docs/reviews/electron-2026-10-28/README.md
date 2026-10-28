# Electron performance and security review — 2026-10-28

Follow-up: [large-document memory optimization](../document-memory-2026-10-28/README.md) reduces image-heavy undo retention and adds metadata-only listing plus bounded read-only caching. The remaining-limits section below records the state at this initial review.

Implemented fixes in the desktop main process, React renderer, HTTP/WebSocket bridge, persistence, and MCP export boundary. No dependency was added. No preload or Electron IPC bridge exists in this app: the sandboxed renderer uses the local server, and native menu actions make occasional RPC calls. Adding a preload would introduce another privileged interface without addressing the measured bottleneck.

## Measured results

Synthetic document: 100 frames with nine text children each (1,000 nodes), 1440×900 Chrome headless viewport. Two seconds idle, then 120 wheel/pan events. Three alternating baseline/current runs on the same Mac; table shows medians. Raw samples are alongside this report.

| Metric | Before | After | Interpretation |
| --- | ---: | ---: | --- |
| Idle geometry reads / 2 s | 12,342 | 0 | Eliminated continuous layout measurement |
| Idle animation callbacks / 2 s | 242 | 0 | No idle polling from the canvas observers |
| Idle renderer task time / 2 s | 915.58 ms | 1.194 ms | About 99.9% less measured renderer task work |
| Pan renderer task time / 120 events | 1,504.17 ms | 1,270.30 ms | About 15.5% less measured renderer task work |
| Idle JS heap snapshot | 31.03 MiB | 21.26 MiB | Observed snapshot, not a retained-memory or whole-app RAM guarantee |

The baseline renderer was built separately from `4afd9ac`; both benchmark variants use the same current isolated server and fixture. Initial measurements against the untouched working renderer independently showed the same idle polling. Timing and heap values vary with GC and system load; another task was active on this Mac. Concurrent unrelated UI edits also mean bundle and end-to-end timings are not clean attribution to one change. Zero idle geometry reads/callbacks is the strongest deterministic result. These measurements are Chromium renderer results, not Electron-wide CPU, RSS, battery, or FPS measurements.

Actual Electron 44.10.0 / Node 24.22.1 development lifecycle smoke: latest measured first loaded editor ~566 ms, with previously installed dependencies and an isolated blank document. No before/after startup claim is made. Packaged app startup was not benchmarked.

The final editor entry bundle was 542.18 kB / 158.12 kB gzip, versus the initial 539.26 / 156.94 kB. A screenshot lazy-loading experiment increased the entry bundle to 623.05 kB due to shared chunk/preload overhead and was reverted. There is no bundle-size improvement claim.

## Findings and implemented fixes

| Priority | Finding | Fix and evidence |
| --- | --- | --- |
| High | Overlay and agent cursor effects read layout and serialize geometry every animation frame, including idle | `observeCanvas` coalesces store, DOM, size, image and font changes into a scheduled measurement. Highlights use expiration deadlines. Observer tests cover idle, coalescing, font changes, expiration and teardown; benchmark confirms zero idle polling. |
| High | Every camera update recursively rendered the unchanged canvas node tree | Memoized `NodeView` retains node-specific store subscriptions. Selection publishing no longer subscribes the entire App component to selection changes. Pan benchmark and visual/screenshot smoke pass. Full document replacements still re-render dependent nodes. |
| High | Reconnect timers and callbacks could survive replacement/HMR; follow-camera retries and nested fit frames were not fully cancelled | Explicit connection disposal, stale-socket guards, reconnect selection publishing, HMR disposal, and cancellation of retry/animation frames. Expired highlight/presence entries are pruned on new activity and cleared on document switches. Connection lifecycle tests pass. |
| High | Unbounded slow-client output and screenshot request ownership/cleanup gaps | Slow sockets are disconnected above a 32 MiB queued-output threshold; capture requests are bounded and tied to the selected socket; disconnect rejects pending requests immediately. Renderer captures are serialized and queue-limited. Responses cannot be completed by a different editor. Integration test exercises spoofing and disconnect. |
| High | Overlapping autosaves and shutdown flushes shared temporary filenames | Per-document and chat write queues serialize temporary writes/renames. Completed timer entries are removed; dirty documents remain retryable after failed saves. Document creation reserves IDs before writing. Tests cover concurrent creation, overlapping flushes, undo/redo and private chat-file permissions. |
| High | No CSP and unsafe assumptions around static files | Added CSP, `nosniff`, no-referrer and anti-framing directives. Static files are streamed; missing assets return 404; symlinks escaping the asset root are refused. Tests cover traversal, malformed paths, symlinks, HEAD, ETag/304 and CSP. Electron smoke confirms inline script injection is blocked. |
| High | Sandbox export paths could traverse a pre-existing directory symlink | Sandbox writes validate each descendant directory before creating deeper paths. Final files are opened with no-follow/exclusive-create protection and validated before truncation. Generated-file checks read a 400-byte prefix instead of an entire file. Regression test verifies neither directories nor files appear outside the sandbox. Native unsandboxed exports preserve user-selected destinations. |
| Medium | Main-process file reads/copies block startup and imports | Document seeding, bounds loading and import reads use async filesystem operations. Development skips unnecessary login-shell startup; packaged shell-PATH recovery is retained. Startup fails promptly on child errors and has a deadline; RPC has a timeout. Tiny synchronous bounds write on close remains deliberate. |
| Medium | Packaged log descriptors leaked; quitting did not wait for saves | Shared log descriptor is closed in the parent after spawn. Development launches the Node server directly instead of waiting on a tsx wrapper. Quit waits for server exit with a five-second fallback. Real Electron smoke edits then immediately quits and verifies saved content and a closed server port. No real agent processes were launched. |
| Medium | Repeated document notifications and reload asset transfers waste work | Document notifications are coalesced within an event-loop turn; asynchronous snapshots are checked for staleness before sending. Hashed assets use immutable caching; other assets revalidate. Socket wire formats are preserved. |
| Medium | A second server on an occupied port crashed with an unhandled WebSocket error | Explicit server/WebSocket error handling produces an actionable Spanish error and exits with status 1. Integration test covers duplicate binding without the unhandled error stack. |

Existing security properties retained: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, no webview, navigation restriction, denied unapproved permissions, hardened packaged fuses, loopback-only server, Host/Origin checks, and restricted agent tools. Remote document images remain supported; CSP consequently permits HTTP(S) image fetches. This is not a claim that arbitrary same-user local processes are isolated from the local MCP server.

## Validation

- `npm run typecheck`: passed, including both new runnable measurement scripts.
- `npm test`: 126 passed, zero failures. Includes concurrent changes' tests as well as this review's regressions.
- `npm run build`: passed.
- `npx tsx scripts/build-desktop.ts`: passed.
- `npx tsx scripts/smoke-desktop.ts`: passed in actual Electron; verifies loaded editor, renderer isolation, denied popup, blocked inline injection, immediate-quit persistence and backend exit.
- `npx tsx scripts/smoke-mcp.ts /tmp/jav-review-smoke --no-build`: passed; real MCP operations, PNG capture, HTML/React exports, React export build, kits, and no renderer JS errors. Default `.factory/smoke` output initially hit the existing hidden-directory export restriction; a non-hidden temporary destination resolved it without weakening the restriction.
- `npx tsx scripts/ui-shots.ts --states design,variables --port 4628 --out /tmp/jav-review-ui --no-build`: passed without JS errors. The design screenshot was visually inspected: selection bounds, handles, labels and dimensions align with the canvas.
- `npx electron-builder --mac --dir --config.directories.output=/tmp/jav-review-release`: passed for macOS arm64. Ad-hoc `codesign --force --deep --sign -` and `codesign --verify --deep --strict` passed. Artifact: `/tmp/jav-review-release/mac-arm64/Jav Design.app`. The packaged binary was built and signature-checked, not interactively tested or notarized.
- `npm audit --json`: zero known vulnerabilities reported across the installed dependency tree. This does not certify Electron/Chromium against all vulnerabilities.
- `git diff --check`: passed at completion. No lint script is defined in this repository.

## Remaining limits and next measurements

1. The protocol still sends full document snapshots. `applyOps` clones the document, and undo history retains up to 100 snapshots per document. Large image-heavy documents can consume substantial memory. Delta sync or byte-budgeted undo would change behavior and deserves a dedicated large-document benchmark and compatibility design; neither was silently introduced.
2. `DocStore.list()` still reads the directory and loads document contents into its cache. Many-document startup and inactive-document cache eviction were not benchmarked. A metadata index would need explicit external-file refresh semantics.
3. Pan still measures visible selection/labels and React still processes camera updates. Offscreen canvas culling/virtualization was not introduced because it can break screenshots, auto-layout and component-instance resolution. No FPS target is claimed.
4. No long-running live Claude/Codex sessions, provider spend, memory-soak test, packaged startup benchmark, or other-OS validation was performed. The Electron smoke tests the backend lifecycle, not termination behavior of real external agents that ignore signals.
5. Export checks prevent ordinary symlink escapes and final-file substitution; they are not an OS security boundary against a malicious process running as the same user and racing ancestor directories. The export root itself is a trusted user-configured location.

## Reproduce

```sh
npm run typecheck
npm test
npm run build
npx tsx scripts/benchmark-renderer.ts /tmp/jav-benchmark.json
npx tsx scripts/build-desktop.ts
npx tsx scripts/smoke-desktop.ts
npx tsx scripts/smoke-mcp.ts /tmp/jav-smoke --no-build
```

The benchmark uses fresh temporary documents and browser profile, ephemeral ports and no agent calls. Set `CHROME_PATH` if Chrome is installed elsewhere. `JAV_DIST_DIR` can point to a separately built baseline renderer while keeping the same server/workload. The smoke scripts do not use the user's live server/documents.

Source guidance: [Electron performance](https://www.electronjs.org/docs/latest/tutorial/performance), [Electron security](https://github.com/electron/electron/blob/main/docs/tutorial/security.md), [React memo](https://react.dev/reference/react/memo), [React effect cleanup](https://react.dev/reference/react/useEffect). Context7 tools were unavailable; official documentation was used directly.

Provenance: this shared checkout was being edited concurrently. Existing Dock icon changes and unrelated agent-settings/UI work were preserved. Another process committed portions of these fixes in `fb289c7` and `d5133ef` during this run, so the remaining unstaged diff alone does not represent this review. This review did not create commits or publish a release.
