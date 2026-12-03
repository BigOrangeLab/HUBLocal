# CLI reference

```
hublocal <command> [arguments] [options]
```

Run `hublocal --help` for a summary. If you haven't run `npm link`, use
`node /path/to/HUBLocal/src/cli/index.ts` instead of `hublocal`.

## `hublocal render`

Renders a template to standard output. Warnings go to standard error.

```
hublocal render <template> [--root DIR] [--db FILE] [--context FILE] [--locale TAG] [--currency CODE] [--strict]
```

| Option | Default | Description |
|---|---|---|
| `<template>` | (required) | Path to the template file. |
| `--root DIR` | the template's folder | Theme or design-manager root. `include`, `import` and `extends` resolve against it, and templates can't load files outside it (symlinks are resolved first, so a link can't point outside either). The template itself must be inside the root. |
| `--db FILE` | `hublocal.sqlite` | SQLite file with HubDB data. If the file doesn't exist, HubDB functions return no rows and print a warning. |
| `--context FILE` | none | JSON object whose keys become template variables. |
| `--locale TAG` | `en-US` | The portal's language (`de-DE`, `fr`, `sr-Cyrl-ME`), for number and date formatting. HubSpot uses the portal's or page's language. |
| `--currency CODE` | `USD` | The portal's currency, the default for `format_currency_value`. |
| `--strict` | off | Stop with an error at the first warning, instead of finishing the render. Useful in CI. |

Examples:

```console
hublocal render templates/home.html --root .
hublocal render templates/team.html --root . --db fixtures/hubdb.sqlite --context fixtures/team-page.json
hublocal render templates/home.html --root . --strict > /dev/null   # lint: exit 1 on any warning
```

Each warning looks like this:

```
warning: templates/home.html:12 Unknown filter "titlecase"
```

**Exit codes:** `0` means the template rendered, even if there were warnings,
unless you pass `--strict`. `1` means a syntax error, a missing template, a
warning under `--strict`, or a bad argument.

## `hublocal hubdb list`

Lists the tables in the database, one per line: id, name, row count and columns.

```console
$ hublocal hubdb list
1	team	4 rows	full_name:TEXT, title:TEXT, years:NUMBER, active:BOOLEAN, department:SELECT
```

## `hublocal hubdb import`

Loads a table, or several, into the database.

```
hublocal hubdb import <file> [--db FILE] [--name NAME] [--replace] [--type COLUMN=TYPE]...
```

| Option | Description |
|---|---|
| `<file>` | A `.json` file (from `hs hubdb fetch`, a HubDB API response, or an array or `{ "tables": [...] }` of either) or a `.csv` file. |
| `--name NAME` | Table name. Required for CSV unless the file name works as one, which it does after lowercasing and replacing other characters with `_`. For JSON, this renames a single table. |
| `--replace` | Drop and recreate the table if it exists. Without this flag, importing an existing table is an error. |
| `--type COLUMN=TYPE` | CSV only. Sets a column's type instead of inferring it. Repeatable. Use the CSV header text as `COLUMN`. Types: `TEXT RICHTEXT URL NUMBER CURRENCY BOOLEAN DATE DATETIME SELECT MULTISELECT IMAGE VIDEO FILE LOCATION FOREIGN_ID`. |

See [HubDB → Importing data](hubdb.md#importing-data) for the file formats and
the type inference rules.

## `hublocal hubdb query`

Runs a HubL HubDB query and prints the matching rows as JSON. The query is the
same string you would pass to `hubdb_table_rows`, so this is handy for testing
queries.

```console
$ hublocal hubdb query team "department=Engineering&orderBy=-years&limit=1"
[
  {
    "hs_id": 2,
    "hs_path": "grace",
    "hs_name": "Grace",
    ...
    "department": { "id": "1", "name": "Engineering", "label": "Engineering", "type": "option", "order": 0 }
  }
]
```

## `hublocal hubdb pull`

Copies a table's schema and all of its rows from HubSpot's HubDB v3 API into the
local database, replacing any local copy.

```
HUBSPOT_ACCESS_TOKEN=<token> hublocal hubdb pull <table-id-or-name> [--db FILE] [--draft] [--name NAME]
```

| Option | Description |
|---|---|
| `HUBSPOT_ACCESS_TOKEN` | Required environment variable: a service key or private app token with the `hubdb` scope. It is only sent to `api.hubapi.com`. |
| `--draft` | Pull the draft version instead of the published one. |
| `--name NAME` | Store the table under a different local name. |

If you already use the HubSpot CLI, `hs hubdb fetch` followed by
`hublocal hubdb import` gets the same data without creating a token.
