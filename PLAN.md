# hublocal plan

A GPL-3.0-or-later engine that renders HubSpot HubL templates locally, with
SQLite stand-ins for HubDB and other HubSpot data.

## Decisions

- **TypeScript on Node 24.** Node runs `.ts` files directly (type stripping), so
  there's no build step during development. `node:sqlite` is built in, so there
  are no native modules. Theme developers already have Node because of the `hs` CLI.
- **Our own parser and evaluator, made to behave like Jinjava rather than Jinja2.**
  HubSpot renders HubL with Jinjava (Apache-2.0) plus extensions it hasn't open
  sourced. The two engines disagree often, so we match Jinjava and test against
  it (see "Fidelity").
- **The engine never makes network calls.** Every HubL function that reads
  outside data asks a provider (`src/providers/types.ts`). Each provider has
  three possible backends: SQLite (local work), fixtures (tests), and a recorder
  that copies data from HubSpot's API into SQLite.
- **Single package, split by folder** (`src/core`, `src/hubl`, `src/providers`,
  `src/cli`, later `src/server`). This replaces the separate packages first
  proposed, and can be split later if needed.
- **License:** GPL-3.0-or-later. That keeps us compatible with Apache-2.0
  Jinjava if we ever port code from it. Don't copy HubSpot's documentation into
  the repo, and keep "HubSpot" out of the package name.

## Fidelity

`oracle/` runs every case in `oracle/cases.json` through real Jinjava (Docker
or CI) and compares the output with hublocal's (`npm run oracle`). Where
HubSpot would error or silently drop output, hublocal produces the same output
**and** records a warning, so problems show up locally before you deploy.

Jinjava behaviours this has already pinned down, many of them different from Jinja2:

| Behaviour | HubL / Jinjava |
|---|---|
| `{% for x in dict %}` | iterates **values** |
| `{% for c in "abc" %}` | runs once, with the whole string |
| `for … else`, `for … if`, `{% filter %}`, `{% with %}`, `call(args)` | not supported |
| `l[::-1]`, `l.0`, `a < b < c` | syntax errors |
| `'1' + 1` | `"11"` (any string means concatenate) |
| `x and y` / `x or y` | boolean / first truthy operand |
| `not a == b` | `(not a) == b` |
| `-7 % 3` | `-1` (Java remainder); `//` floors |
| `4 / 2`, `1.0` | `2.0`, `1.0`: integers and floats are separate types |
| `{{ -x }}` | the leading `-` is dropped |
| printing a list / dict | `[1, a, null]` / `{a=1}` |
| unknown filter | renders nothing |
| `strtotime` | the format must include a timezone |
| `slice(n)` | chunks of n items; `batch` pads with null |

The known differences we accept are listed in `oracle/known-differences.json`.

## Milestones

1. **Core engine.** Done.
   - Lexer, parser and evaluator; inheritance, include, import, macros, call.
   - About 100 filters and 40 tests; date formatting (strftime and Java patterns).
   - Jinjava comparison suite: 147/152 match, and the rest are documented.
2. **HubL globals and functions.** Next.
   - Functions: `today`, `unixtimestamp`, `local_dt`, `type`, `resize_image_url`, `get_asset_url`, `require_css`/`require_js` collection, `color_variant`, `cta`, `blog_*`, `menu`, and so on.
   - The HubSpot-only filters missing from open-source Jinjava.
3. **Themes.**
   - Modules: `module.html`, defaults from `fields.json`, `meta.json`, scoped CSS/JS.
   - `dnd_area`/`dnd_section`/`dnd_row`/`dnd_column`/`dnd_module`, rendered from template defaults.
   - Partials, `theme` settings from `fields.json`.
   - Dev server with file watching, live reload and an error overlay.
4. **HubDB.** Largely done.
   - SQLite store and the query language, including SELECT/MULTISELECT, foreign IDs and geo_distance.
   - `hubdb_table_rows`, `hubdb_table_row`, `hubdb_table`, `hubdb_table_column`.
   - Import from `hs hubdb fetch` JSON, API JSON and CSV; `hubdb pull` from the live API.
   - Still to do: dynamic pages (`dynamic_page_hubdb_row`, `/prefix/{hs_path}` routing) and child tables.
5. **Other providers.**
   - CRM: `crm_object(s)`, `crm_associations`, stored as a generic SQLite object store.
   - Blog posts, menus (YAML), forms (stub embed), per-route context (`request`, `contact`).
   - A recorder for each.
6. **Email templates and polish.**
   - A build step for publishing to npm, since Node won't strip types inside `node_modules`.

**Not planned:** the drag-and-drop editor, HubSpot's exact wrapper markup and
tracking scripts, form submissions, serverless functions.

## Open questions to check against a real portal

Open-source Jinjava can't answer these. Check them against a real HubSpot portal.

- Output of the HubSpot-only filters (`format_currency_value` and others).
- How HubDB NUMBER and BOOLEAN values print (`12` or `12.0`? `true` or `1`?).
- What a FOREIGN_ID column returns in HubL (our current answer: a list of foreign rows).
- How `hubdb_table_rows` treats an unknown column (our current answer: no rows, plus a warning).
- Whether `{% set %}` inside an included template leaks into the parent (our current answer: it doesn't).
- How include paths resolve without `./` (our current answer: relative to the current file first, then to the root).
