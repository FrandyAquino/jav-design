# Incremental document synchronization

Implemented an opt-in, revisioned server-to-editor protocol without changing saved `.jav` files, mutation commands, or undo/redo semantics. No dependency added.

## Measured payloads and CPU trade-offs

Three runs on Node 24.22.1 arm64; medians below. Each run applies 100 identical coordinate edits to both transport implementations and asserts that every incremental result exactly equals the corresponding full snapshot. These are encoded JSON payload sizes and isolated encode/apply timings, not packet captures, end-to-end latency, FPS, or whole-app CPU measurements.

| Workload | Full update payloads | Incremental update payloads | Reduction |
| --- | ---: | ---: | ---: |
| 1,000 geometry nodes, 100 edits | 6,619,784 bytes | 33,474 bytes | 99.49% |
| 1,004 nodes including four embedded images, 100 edits | 146,466,784 bytes | 33,574 bytes | 99.977% |

Both modes also require an initial snapshot: 66,196 bytes for geometry and 1,464,660 bytes for the image-heavy fixture. Including that initial image-heavy snapshot gives approximately 147.93 MB versus 1.50 MB total. Recovery, reconnects and document switches also send snapshots and therefore reduce the savings in those workloads.

| Per-edit median CPU measurement | Full geometry | Incremental geometry | Full image-heavy | Incremental image-heavy |
| --- | ---: | ---: | ---: | ---: |
| Build + encode message | 0.080 ms | 0.522 ms | 0.558 ms | 0.589 ms |
| Parse + apply message | 0.130 ms | 0.194 ms | 0.579 ms | 0.220 ms |

Diffing adds server-side work; geometry-only encode/apply is slower in this microbenchmark despite much smaller payloads. Image-heavy receiving is about 62% faster here. The change targets document transfer/allocation costs, not a universal speedup. Raw results are alongside this report. Benchmark image data is synthetic base64; image rendering is covered separately by the actual browser/MCP smoke test.

## Protocol and implementation

- `doc:subscribe` with `protocol: 1` opts a connection into incremental delivery. Existing/older editors that do not subscribe continue receiving full `doc` messages. New editors also work with older servers that ignore the subscription.
- Full snapshots carry `id`, `revision`, `doc` and `documents`. They are used for initial connection, document switches, recovery, or a client whose server-side baseline does not match.
- `doc:delta` carries `id`, `baseRevision`, `revision`, `delta` and `documents`. Revisions can skip numbers when changes coalesce; the base must match exactly.
- The server retains one shared published document baseline, not one per client or an unbounded patch log. Per-client state contains only protocol support and the last sent revision. Data is encoded once for clients sharing a baseline.
- Node properties use explicit set/remove patches; child order is represented by node IDs. Moving/reordering nodes does not retransmit their image payloads. Nested variable/override updates avoid retransmitting unchanged sibling values.
- Patches describe authoritative model data, not operations to replay. Undo, redo, kit import, generated IDs and compound edits therefore do not need to be re-executed in the renderer.
- Application is atomic and immutable. Unchanged renderer subtrees keep their object identity. Unsafe paths, missing references, duplicate/cyclic trees, malformed root structure and unknown node types are rejected.
- The client requests one `doc:resync` snapshot on a document/revision mismatch or patch failure and ignores further deltas until it arrives. If recovery does not complete within ten seconds, it closes the stale socket and reconnects. Reconnect/disposal clears revision and recovery-timer state.
- Asynchronous document publication checks the active document, revision and snapshot identity after loading metadata, so obsolete snapshots are not published after a concurrent switch/edit.

Primary files: `src/core/document-delta.ts`, `src/server/main.ts`, `src/editor/lib/net.ts`.

## Verification

- **143 tests passed** in the shared checkout, including concurrent unrelated UI tests.
- New pure-model tests cover property changes, large image omission, untouched-subtree identity, insert/move/reorder/delete/replace/duplicate/repeat, forward and reverse deltas, variables, nested overrides, metadata, empty documents, real starter documents, invalid graphs and prototype pollution attempts.
- Renderer connection tests cover wrong revisions/documents, coalesced revision jumps, one outstanding recovery request, invalid-patch atomicity, resumed updates after snapshots, reconnect baseline reset, recovery timeout and disposal.
- Real loopback WebSocket integration verifies mixed legacy/incremental clients converge, image payload omission, undo/redo deltas, explicit resync, fresh-connection snapshots and switching away/back to a document.
- `npm run typecheck`, `npm run build`, and `npx tsx scripts/build-desktop.ts`: passed.
- Actual Electron lifecycle smoke: passed, including document save on immediate quit and backend exit.
- Real MCP/browser smoke on isolated port 4634: passed, including PNG captures, HTML/React export, actual React export compilation and no renderer JavaScript errors.
- `git diff --check`: passed. No repository lint script is defined.

## Reproduce

```sh
node --import tsx scripts/benchmark-document-sync.ts /tmp/jav-sync.json
npm run typecheck
npm test
npm run build
npx tsx scripts/build-desktop.ts
npx tsx scripts/smoke-desktop.ts
npx tsx scripts/smoke-mcp.ts /tmp/jav-delta-smoke --port 4634 --no-build
```

Tests and smoke scripts use temporary/isolated documents and ports. No live document, live server, external agent session, commit or deployment was changed by this run. Existing work and concurrent UI changes in the shared checkout were preserved.

## Remaining limits

Diffing and rebuilding the node index still traverse the document; this is not constant-time editing. Full document metadata lists still accompany updates. Initial/recovery snapshots and newly inserted/replaced image data must still transfer their content. Existing React components subscribed to the entire document may still re-render even though unchanged subtrees retain identity; no render-count improvement is claimed. Client mutation messages retain their existing semantics: this is not multi-writer conflict resolution or offline editing.
