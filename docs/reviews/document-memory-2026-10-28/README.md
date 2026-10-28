# Large-document memory optimization

Follow-up: [incremental document synchronization](../document-sync-2026-10-28/README.md) replaces repeated full updates for upgraded editors. The transport limitation below describes the state at this memory review.

Implemented without changing the `.jav` format, wire protocol, or 100-step undo limit. No dependency added.

## Results

Three fresh Node 24.22.1 arm64 processes per variant, alternating baseline and optimized code. Retained heap was measured after explicit GC. Fixture: 1,004 nodes, four distinct base64 image payloads, 1.397 MiB serialized document, 100 edits, and a library of 16 documents. Baseline modules were copied from `d5133ef` to a temporary directory, with the identical benchmark script and installed dependencies.

| Median measurement | Before | After |
| --- | ---: | ---: |
| Additional retained heap for 100 history entries | 148.69 MiB | 10.52 MiB |
| Additional retained heap from listing 16 documents | 21.14 MiB | 0.082 MiB |
| Edit + commit latency | 0.638 ms | 0.402 ms |
| Edit + commit p95 within each run | 1.551 ms | 1.295 ms |
| Initial listing | 60.77 ms | 60.75 ms |
| Warm listing | 0.221 ms | 0.671 ms |

History retention decreased by about **93%** and listing retention by about **99.6%** in this workload. The cold listing still parses and validates external files, so no cold-start improvement is claimed. Warm listings trade ~0.45 ms for filesystem freshness checks. Raw samples are included in this directory.

This measures Node heap for model/store operations, not Electron RSS or decoded GPU/image memory. Payloads are random bytes encoded as schema-valid image data URLs; actual decoding is deliberately outside this benchmark. Real image rendering and screenshot/export behavior are covered separately by the MCP smoke test. Edit timings exclude disk flush and renderer/network work. Concurrent work on the machine can affect timing.

## Changes

- `src/core/clone.ts`: clone validated JSON-shaped `.jav` data with independent mutable objects/arrays while retaining immutable string values. `structuredClone` was allocating fresh copies of large data URLs in every revision. This helper is intentionally not a general-purpose clone for Maps, Dates, class instances, or cycles.
- `src/core/ops.ts`: use the document clone for batch isolation, duplicates and repeat snapshots. Failed operations still cannot mutate the source document.
- `src/server/store.ts` and `rpc.ts`: use the same clone for variable updates and kit import snapshots.
- Document listings retain lightweight metadata, with inode/size/mtime/ctime checks for uncached external files. New/deleted files are discovered on each listing; invalid files remain omitted. Listing does not populate the full-document cache.
- Clean inactive read-only document bodies use an eight-document LRU cache. The active document, pending/failed saves, and documents with undo/redo history are protected. Concurrent reads of the same document share one load.
- Small ID reservations survive cache eviction so concurrent create/import calls cannot reuse an ID based on a stale directory listing.

## Verification

- `npm test`: **134 passed**, zero failures across the current shared checkout.
- Added regression coverage for nested mutable-container isolation, prototype-shaped keys, image replacement/duplication, failed-batch isolation, metadata refresh, caller mutation of metadata results, invalid/deleted files, concurrent loading, read-cache eviction, dirty/history pinning, concurrent creation beyond the cache capacity, and all 100 undo/redo steps after cache churn.
- `npm run typecheck`: passed, including the new benchmark script.
- `npm run build` and `npx tsx scripts/build-desktop.ts`: passed.
- Actual Electron lifecycle smoke passed: editor load, renderer isolation, CSP, pending-edit persistence on quit, and server shutdown.
- MCP smoke passed on isolated port 4632: operations, PNG screenshots, HTML/React export, real React export build, and no renderer JavaScript errors.
- `git diff --check`: passed. No repository lint script exists.

The shared tree contains earlier review work and unrelated concurrent UI changes; those were preserved. No live user document or running server was modified, and no commit or deployment was performed by this run.

## Reproduce

```sh
node --expose-gc --import tsx scripts/benchmark-documents.ts /tmp/jav-memory.json
npm run typecheck
npm test
npm run build
npx tsx scripts/build-desktop.ts
npx tsx scripts/smoke-desktop.ts
npx tsx scripts/smoke-mcp.ts /tmp/jav-memory-smoke --port 4632 --no-build
```

The benchmark creates and deletes temporary synthetic documents; it also asserts successful undo and redo of all 100 revisions.

## Remaining limits

Mutable node containers are still copied per edit, and transport still uses full-document snapshots. Distinct image replacements legitimately remain in undo history. Edited inactive documents stay pinned to preserve undo/redo; the LRU count is not a global heap-byte budget. Active/cached document bodies retain the original behavior of not automatically reloading external edits. Metadata refresh applies to uncached files, and this change does not introduce a filesystem watcher or conflict-resolution policy.
