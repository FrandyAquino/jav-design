# Advanced feature verification · 2026-11-28

**28 requested UI states passed after targeted retests; 13 dialog contracts passed.** All runs used isolated documents/profiles and the freshly built editor, with no JavaScript errors. This receipt covers group E and the six separate runtime/export gates in `acceptance-matrix.md`; it is not certification of every product action or native accessibility.

## Receipts and supersession

| Artifact under `.factory/design-breaker/` | Result | Interpretation |
| --- | --- | --- |
| `final-advanced/report.json` | 22 states; 13 failed assertions/errors in 7 states; 0 JS errors | Original full group E run, retained unchanged |
| `final-advanced-retest/report.json` | 7 states; one failed Motion width assertion; 0 JS errors | Retest after repairing ambiguous test selectors and fixture setup |
| `final-runtime-ui/report.json` | 8 states passed; 0 assertions/errors | Motion editor/cancellation after the source fix, plus all six runtime/export gates |
| `final-dialog-contracts/report.json` | 13 contracts passed; 0 JS errors | Final common-modal verification |
| `final-advanced-consolidated.json` | 28 effective states passed; 0 remaining failures | Latest receipt per state, with original report paths and captured filenames |

The Motion source fix affects its deferred panel only. The other states retain their relevant preceding passes. Earlier failing reports were not rewritten or counted as passing runs.

## Diagnosed harness failures

- Prototype fixtures matched the newly compact header's visible `Prototipo` text instead of the inspector disclosure. Opening the player now uses its stable accessible name; the inspector disclosure is scoped to the right panel. Focus-return verification checks the accessible name rather than the shortened visible label.
- Motion assertions queried the first `[aria-label="Motion"]`, which became the header button. They now require the dialog role. This exposed the real narrow-layout defect described below.
- Version comparison's `Código` click targeted the inspector tab. Its button is now scoped to the version-comparison section.
- The teams fixture followed the registry fixture with the left panel still on Libraries. It now explicitly opens Layers and requires its target row before continuing. Team requests remain intercepted; no provider was launched.

No functional assertion or tolerance was removed. These setup/selector changes are confined to `scripts/shots/sprint9Prototype.ts`, `sprint9Motion.ts`, `sprint11Handoff.ts` and `sprint16.ts`.

## Confirmed product fix

At a 500 px viewport, saving Motion produced a status message inside a `flex: 1` header item with a zero basis. The item occupied only **15.44 px** of the remaining first row; its text overflow expanded the dialog's scroll width to **528 px**, despite the header already allowing wrapping. The empty-status state remained 500 px wide. There was no transformed containing block, and the 640 px timeline correctly stayed within its own horizontal scroller.

`MotionPanel.tsx` now gives the status a 16 rem preferred flex basis. It wraps onto a readable second row at the narrow viewport. Measured after rebuilding: dialog/header scroll width **500 px**, status width **476 px**. No text, controls or overflow were hidden. The existing strict width assertion passed, as did Motion editing, conflict handling, cancellation and real-format exports.

Measured artifacts: `motion-layout-before.json`, `motion-layout-after.json`, `motion-layout-before.log`, `motion-layout-after.log`. Visual before: `final-advanced-retest/motion-narrow.png`; after: `final-runtime-ui/motion-narrow.png`.

## Functional coverage

The 22 advanced states cover responsive editing; prototype draft conflicts/player/invalidation; Motion editing/cancellation; developer handoff/version comparison; AI request deadlines, comments and anchored pan/zoom; creative tools; collaboration presence, branches and paginated review; plugins and share analytics; data/drawing/overview; registry fixtures and team fixtures.

The six additional gates are `code-inputs`, `code-async`, `code-layers`, `motion-formats`, `site-export`, and `present-pptx-options`. They exercised real isolated Chrome inputs and React raster state, delayed WebSocket ordering and save/stop behavior, code-layer capture/undo/MCP, MP4/WebM/GIF/Lottie generation/decoding, local site download and presentation export options. Their images, files and detailed notes are under `final-runtime-ui/`.

Dialog contracts include initial/return focus, pending Escape/outside blocking, duplicate-submit prevention, rejected/offline draft retention, reconnect without replay, unchanged server data, real exit retention, interrupted reopen, stale completion, type replacement and reduced-motion cleanup. Interrupted same-kind reopening is explicitly imperative DOM-handler timing; ordinary pointer and keyboard paths use CDP input.

## Final receipt per state

Paths below are relative to `.factory/design-breaker/`; each directory contains `report.json` and the named state screenshot.

| State | Passing run |
| --- | --- |
| `responsive-editor` | `final-advanced/` |
| `prototype-draft-conflict` | `final-advanced-retest/` |
| `prototype-editor-player` | `final-advanced-retest/` |
| `prototype-invalidation` | `final-advanced-retest/` |
| `motion-editor` | `final-runtime-ui/` |
| `motion-cancellation` | `final-runtime-ui/` |
| `handoff-dev` | `final-advanced/` |
| `handoff-versions` | `final-advanced-retest/` |
| `s12-deadlines` | `final-advanced/` |
| `s12-comments` | `final-advanced/` |
| `s12-comments-pan` | `final-advanced/` |
| `s12-creative` | `final-advanced/` |
| `s13-people` | `final-advanced/` |
| `s13-branches` | `final-advanced/` |
| `s13-branch-pages` | `final-advanced/` |
| `s13-plugins` | `final-advanced/` |
| `s13-share` | `final-advanced/` |
| `s14-data` | `final-advanced/` |
| `s14-draw` | `final-advanced/` |
| `s14-overview` | `final-advanced/` |
| `s15-registry-fixtures` | `final-advanced/` |
| `s16-team-fixtures` | `final-advanced-retest/` |
| `code-inputs` | `final-runtime-ui/` |
| `code-async` | `final-runtime-ui/` |
| `code-layers` | `final-runtime-ui/` |
| `motion-formats` | `final-runtime-ui/` |
| `site-export` | `final-runtime-ui/` |
| `present-pptx-options` | `final-runtime-ui/` |

## Limits

This receipt is local browser/fixture evidence. Team/agent fixture checks do not prove provider execution. Fullscreen rejection is simulated. It does not establish screen-reader acceptance, physical trackpad behavior, all native window interactions, PowerPoint fidelity or cross-platform certification. The parent task owns final integrated typecheck/full tests, bundle verification and refreshed desktop packaging after the Motion source change. `npm run build` and scoped `git diff --check` passed here.
