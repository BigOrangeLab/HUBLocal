# Security policy

**HubL**ocal is a development tool. It renders templates you control, against data
you control, on your own machine. Even so, we take these seriously:

- SQL injection through HubDB query strings or imported data
- Path traversal: templates loading files outside the configured root,
  including through symlinks
- Templates reaching JavaScript internals (`__proto__`, `constructor`, ...) or
  changing state shared between renders
- HTML injection through filters that return markup marked safe
- Credential leaks, for example `HUBSPOT_ACCESS_TOKEN` appearing in output or logs
- Denial of service from small templates (unbounded loops, recursion, memory use)

## Reporting a vulnerability

Please **don't open a public issue.** Report it privately through
[GitHub's private vulnerability reporting](https://github.com/BigOrangeLab/HubLocal/security/advisories/new).
Include a reproduction if you can. We aim to reply within a week.

## Supported versions

Only the latest commit on `main` is supported while the project is pre-1.0.
