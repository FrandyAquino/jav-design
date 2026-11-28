# Chrome runtime recovery · 2026-11-28

## Observed failure

The full test baseline contained 11 Chrome failures across code layers, plugins and registry conversion, also reproduced on clean HEAD. They failed after roughly 1–3 seconds when the CDP pipe ended, before their operation deadlines.

A diagnostic copy of the plugin runtime and Chrome launcher, stored under `.factory/chrome-diagnosis/`, preserved the launch flags and isolation but captured stderr and method names. It located the failure at `Page.setDocumentContent`, when adding a sandboxed, opaque `srcdoc` iframe to a newly created `about:blank` target:

```text
FATAL:content/browser/site_instance_impl.cc:1720] Check failed: has_site_.
CHROME_EXIT null SIGTRAP
```

Installed Google Chrome version: **158.0.8127.37**, macOS. CDP commands preceding document installation completed normally. The CDP terminator was valid; the registry resource watchdog was not implicated (plugins and code layers have no such watchdog).

## Controlled comparison and fix

An explicit navigation to `about:blank` still produced the same crash. Navigating first to a fixed, inert `data:text/html` document allowed document installation, opaque child attachment, isolated-world execution and cleanup to complete. This identifies the initial host document/SiteInstance as the relevant local trigger; it does not establish the upstream Chromium implementation defect or affected version range.

The three runtimes now perform that fixed local navigation after enabling the parent Page domain and before installing the existing iframe document. The bootstrap contains only a doctype and title, no user input, scripts or network resources. The existing execution document replaces it before any supplied code runs.

No changes were made to Chrome flags, temporary profiles, sandbox attributes, CSP, isolated-world permissions, Fetch interception, proxy/DNS sink, download restrictions, watchdogs, budgets, timeouts, validation or operation guards. No user Chrome profile was accessed.

## Verification

```sh
npx tsx --test --test-concurrency=1 \
  tests/server/code/runtime.test.ts \
  tests/server/plugins/runtime.test.ts \
  tests/server/registries/converter.test.ts
```

**17 passed, 0 failed, 0 skipped**, including the previously failing 11. The existing real-Chrome tests exercised network/file/parent/Node denial, infinite-loop termination, abort during launch/input, navigation cancellation, slot recovery, registry extraction, embedded assets and temporary-profile cleanup. `git diff --check` passed for the three changed source files.

Evidence:

- `.factory/chrome-diagnosis/repro.log`: unchanged plugin failure.
- `.factory/chrome-diagnosis/stages.log`: method sequence and fatal Chrome stderr.
- `.factory/chrome-diagnosis/navigation-aboutblank.log`: failed control.
- `.factory/chrome-diagnosis/navigation-data.log`: successful diagnostic variant.
- `.factory/chrome-diagnosis/focused-fixed.log`: all three suites after source correction.

The parent task owns the final integrated typecheck/full suite. This verification establishes local system-Chrome runtime behavior only; it does not certify packaged Electron, other Chrome versions, Windows or Linux, and it is unrelated to the user's perceived editor-rendering latency.
