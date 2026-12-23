# Security policy

Jav Design runs on your machine. Its server listens only on `127.0.0.1`, launches coding agents with your own accounts and reads hostile input such as imported web pages, `.fig` files and `.jav` documents. A bug in any of those boundaries can matter, so please report it privately.

## Supported versions

Jav Design has no stable releases yet. Only the latest commit on `main` receives security fixes.

| Version | Supported |
| --- | --- |
| `main` | Yes |
| Older commits, forks and local builds | No |

## Report a vulnerability

**Do not open a public issue, discussion or pull request for a security problem.**

1. Go to [Security › Report a vulnerability](https://github.com/FrandyAquino/jav-design/security/advisories/new).
2. Describe the affected component, the version or commit, the impact and the steps to reproduce it. A minimal proof of concept helps.
3. Use synthetic data. Leave real documents, credentials, tokens and private logs out of the report.

You can expect an acknowledgement within 7 days and an assessment within 14 days. If the report is confirmed, the fix is developed in a private advisory, released on `main` and then disclosed with credit to you unless you prefer to stay anonymous. Please give us a reasonable window to ship a fix before disclosing it yourself.

## In scope

- Reaching the local HTTP or WebSocket server from another origin, host or network (DNS rebinding, Origin bypass).
- Chat agents getting tools, files, network access or process launches beyond the `jav_*` tools they are granted.
- SSRF or local network access through web import, live capture, image providers or shared libraries.
- Path traversal, symlink following or writes outside the documents folder and the export sandbox.
- Code execution or resource exhaustion from crafted `.jav`, `.fig`, SVG, clipboard or web content.
- Leaks of API keys, fonts data or private history to agents, exports or logs.
- Escapes from the Electron sandbox, extra permissions or navigation in the desktop app.

## Out of scope

- Attacks that already require control of your user account or machine.
- Behavior of third-party AI providers, Chrome or Electron themselves (report those upstream).
- Costs or output quality of the AI providers you connect.
- Missing hardening that has no demonstrated impact.

The threat model and the controls that must not be weakened are described in [AGENTS.md](AGENTS.md#seguridad-no-negociable).
