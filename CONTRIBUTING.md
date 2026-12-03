# Contributing to HUBLocal

Thanks for helping. HUBLocal aims to render HubL exactly as HubSpot does, so the
most useful contributions are:

1. **Fidelity bugs:** a template that renders differently on HubSpot. Open an
   issue with the template, the variables or HubDB data it uses, what HubSpot
   rendered, and what HUBLocal rendered. A minimal reproduction is best.
2. **Missing HubL features:** filters, functions, tags and variables that
   HubSpot supports. Check [PLAN.md](PLAN.md) first; many are already planned.
3. **Data providers:** local stand-ins for more HubSpot data (CRM objects, blog
   posts, menus).

## Development setup

```console
git clone https://github.com/BigOrangeLab/HUBLocal.git
cd HUBLocal
npm install
npm test && npm run typecheck
```

You need Node.js 24 or later. Docker is optional; it's only needed to regenerate
the Jinjava comparison results (`oracle/run.sh`).

## The Jinjava comparison

`oracle/cases.json` is a list of `{ name, template, context }` cases.
`oracle/run.sh` renders them with real Jinjava (the open-source engine HubSpot
uses) and writes `oracle/jinjava-results.json`. `npm run oracle` renders the same
cases with HUBLocal and reports every difference.

When you change how something renders:

1. Add cases that cover it to `oracle/cases.json`.
2. Run `oracle/run.sh` and commit the updated `jinjava-results.json`.
3. Make `npm run oracle` pass. If a difference is deliberate, add it to
   `oracle/known-differences.json` with the reason.

Some filters and functions exist only on HubSpot (for example
`format_currency_value` and the `hubdb_*` functions), so Jinjava can't check
them. For those, include output from a real HubSpot portal in your PR description.

## Pull requests

- Keep each PR focused on one thing, and include tests.
- `npm run typecheck && npm test && npm run oracle` must pass. CI runs all three.
- Update the `docs/` pages for any user-visible change.
- Follow the conventions in [AGENTS.md](AGENTS.md): erasable TypeScript only, an
  SPDX header on every file, SQL built with parameters.

## License

By contributing, you agree that your contributions are licensed under the
GPL-3.0-or-later, the same license as the project.
