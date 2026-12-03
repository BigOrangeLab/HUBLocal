# HubDB

HUBLocal replaces HubSpot's HubDB with a local SQLite file, so HubDB-driven
templates render offline, quickly and with predictable data. Templates use the
same HubL functions and query strings as on HubSpot.

## Overview

```
 hs hubdb fetch ──┐
 CSV ─────────────┼──▶  hublocal hubdb import / pull  ──▶  hublocal.sqlite  ──▶  hubdb_table_rows(...) in templates
 HubDB API ───────┘
```

`hublocal render` uses `./hublocal.sqlite` unless you pass `--db`. In code,
pass `providers: { hubdb: new SqliteHubDb(path) }` to `createHublEnvironment`.

## HubL functions

### `hubdb_table_rows(table, query?)`

Returns a list of rows. `table` is a table name or numeric id. `query` is a
HubDB query string (see below).

```jinja
{% for row in hubdb_table_rows("team", "department=Engineering&active=true&orderBy=-years&limit=10") %}
  <h3>{{ row.full_name }}</h3>
  <img src="{{ row.photo.url }}" alt="{{ row.photo.altText }}">
  <p>{{ row.department.name }} · {{ row.skills|map(attribute="name")|join(", ") }}</p>
{% endfor %}
```

### `hubdb_table_row(table, row_id)`

Returns one row by `hs_id`, or `none`.

### `hubdb_table(table)`

Table metadata: `id`, `name`, `label`, `columns`, `row_count`, `created_at`,
`updated_at`, `published_at`, `use_for_pages`, `allow_child_tables` and
`enable_child_table_pages`.

### `hubdb_table_column(table, column)`

Column metadata: `id`, `name`, `label`, `type`, `options`, `foreign_table_id`,
and `getOptionByName(name)`.

```jinja
{% set dept = hubdb_table_column("team", "department") %}
<select>{% for o in dept.options %}<option value="{{ o.id }}">{{ o.label }}</option>{% endfor %}</select>
```

### Errors

If a table or column doesn't exist, or a value doesn't suit its column, the
function returns an empty list (or `none`) and produces a warning such as
`hubdb_table_rows: Column "nope" does not exist in table "team"`. A typo
therefore shows up as a warning instead of a silently wrong page. If no HubDB
database is configured, every call warns `no HubDB data source configured`.

## Rows

Every row has these system fields:

| Field | Description |
|---|---|
| `hs_id` | Row id (number). |
| `hs_path` | Page path, used for dynamic pages. |
| `hs_name` | Page title. |
| `hs_child_table_id` | Child table id, or `none`. |
| `hs_created_at`, `hs_updated_at` | Epoch milliseconds. |

Each column is also available as `row.column_name` or `row["column_name"]`. The
values look like this:

| Column type | Value in HubL |
|---|---|
| `TEXT`, `RICHTEXT`, `URL`, `CODE` | string |
| `NUMBER`, `CURRENCY` | number |
| `BOOLEAN` | `true` / `false` |
| `DATE`, `DATETIME` | epoch milliseconds, so use the date filters: `row.starts\|format_datetime` |
| `SELECT` | `{id, name, label, type: "option", order}`; usually printed as `row.col.name` |
| `MULTISELECT` | list of options; `row.col\|map(attribute="name")\|join(", ")` |
| `IMAGE` | `{url, width, height, altText, type: "image"}` |
| `LOCATION` | `{lat, long, lon, type: "location"}` |
| `FOREIGN_ID` | list of the **referenced rows** from the foreign table (each a full row) |
| `VIDEO`, `FILE`, `HUBSPOT_USER` | object, stored as given |
| empty cell | `none` (an empty list for `MULTISELECT`) |

> How HubSpot prints NUMBER and BOOLEAN values (`12` or `12.0`, `true` or `1`)
> hasn't been checked against a live portal yet. See the open questions in
> [PLAN.md](../PLAN.md).

## Query language

A query is a URL-style string of `key=value` pairs joined with `&`. A leading
`&` or `?` is ignored, and values are URL-decoded.

### Filters

`column=value` or `column__operator=value`. Several filters are combined with AND.

| Operator | Column types | Meaning |
|---|---|---|
| `eq` (default) | all | Equals. For SELECT, matches an option's name or id. For MULTISELECT, `a,b` matches exactly that set. |
| `ne` | all | Not equal; also matches empty cells. |
| `contains` | text types | Substring, case-sensitive. For MULTISELECT/FOREIGN_ID: has **all** of the comma-separated values. |
| `icontains` | text types | Substring, case-insensitive. |
| `startswith` | text types | Prefix. |
| `like`, `not_like` | text types | SQL `LIKE` (`%` and `_` wildcards; write `%25` for `%` in a URL-encoded query). |
| `lt`, `lte`, `gt`, `gte` | number, currency, date, datetime, text | Comparisons. Dates accept `YYYY-MM-DD`, ISO datetimes or epoch milliseconds. |
| `range` | number, currency, date, datetime | `range=low,high`, inclusive. |
| `in`, `not_in` | number, text, SELECT, MULTISELECT, FOREIGN_ID | Comma-separated list. For MULTISELECT: has **any** (`in`) or **none** (`not_in`) of them. |
| `is_null`, `not_null` | all | Whether the cell is empty; the value is ignored (`photo__not_null=`). |

BOOLEAN values accept `true`, `1` and `yes` (anything else counts as false).
System columns (`hs_id`, `hs_path`, `hs_name`, `hs_child_table_id`,
`hs_created_at`, `hs_updated_at`) can be filtered too.

### Sorting and paging

| Key | Description |
|---|---|
| `orderBy=column` / `orderBy=-column` | Ascending or descending. Repeat it, or comma-separate, for more than one sort key. Text sorts ignore case; SELECT sorts by option name. Rows with equal keys keep their insert order. |
| `limit=N` | At most N rows. Default 1000, maximum 10000. |
| `offset=N` | Skip N rows. |

`sort` and `order_by` are accepted as aliases for `orderBy`.

### Geo distance

For LOCATION columns:

```jinja
{# offices within 25 miles of a point, nearest first #}
{% set near = hubdb_table_rows("offices",
     "geo_distance(location,42.36,-71.06,MI)__lt=25&orderBy=geo_distance(location,42.36,-71.06,MI)") %}
```

`geo_distance(column, lat, long, unit)` uses the haversine formula. Units are
`MI` (default), `KM`, `M`, `FT` and `NM`. It works with `eq ne lt lte gt gte range`.

### Testing queries

```console
hublocal hubdb query team "skills__in=java,css&orderBy=full_name"
```

## Importing data

### From `hs hubdb fetch`

```console
hs hubdb fetch <table-id> team.json
hublocal hubdb import team.json
```

This file format (`name`, `label`, `columns`, `rows[]` with `path`, `name` and
`values`) can be imported unchanged.

### From HubDB API JSON

A table object from `GET /cms/v3/hubdb/tables/{table}`, with a `rows` or
`results` array from `/rows`, imports the same way. Numeric `id`s are kept, so
FOREIGN_ID references between imported tables keep working. You can also import
an array of tables, or `{ "tables": [...] }`, in one go.

### From CSV

```console
hublocal hubdb import products.csv --name products --type Category=SELECT --type Tags=MULTISELECT
```

- The first row is the header. Header text becomes the column label, and its
  lowercased, `snake_case` form becomes the column name (`On Sale` → `on_sale`).
- Columns named `hs_path`, `hs_name` or `hs_id` (or `path`, `name`, `id`) fill
  the system fields. If there's a `hs_path` or `path` column, the table is marked
  `useForPages`.
- If you don't set a type with `--type`, it is inferred from the values in that
  column:

| Values | Inferred type |
|---|---|
| all `true`/`false` | `BOOLEAN` |
| all numbers | `NUMBER` |
| all `YYYY-MM-DD` | `DATE` |
| all `YYYY-MM-DD HH:MM...` | `DATETIME` |
| all image URLs (`.png`, `.jpg`, ...) | `IMAGE` |
| all `http(s)://` URLs | `URL` |
| any value containing HTML tags | `RICHTEXT` |
| anything else | `TEXT` |

- SELECT and MULTISELECT options are created as they're first seen. In a
  MULTISELECT cell, separate the values with commas (wrap the cell in quotes).

### Value formats when inserting

When importing JSON or calling `insertRows`, these value forms are accepted:

| Type | Accepted values |
|---|---|
| `SELECT` | option name, label or id, or `{id}` / `{name}` |
| `MULTISELECT` | array of those, or a comma-separated string |
| `IMAGE` | URL string, or `{url, width, height, altText}` |
| `LOCATION` | `"lat,long"`, or `{lat, long}` (also `lon` or `lng`) |
| `FOREIGN_ID` | array of row ids or `{id, name}`, or a comma-separated string |
| `DATE`, `DATETIME` | epoch milliseconds, `YYYY-MM-DD`, an ISO string or a `Date` |
| `BOOLEAN` | `true`/`false`, `1`/`0`, `"yes"`/`"no"` |

Put column values under `values` when a column is called `name`, `path` or `id`,
because at the top level of a row those words mean the system fields.

## Pulling from HubSpot

```console
HUBSPOT_ACCESS_TOKEN=pat-na1-... hublocal hubdb pull team
HUBSPOT_ACCESS_TOKEN=pat-na1-... hublocal hubdb pull 1234567 --draft
```

This fetches the table schema and every row page by page, then replaces the
local copy. The token needs the `hubdb` scope. In code: `await pullTable(db,
'team', { token })`. The `fetch` option lets you inject a mock for tests.

## Storage layout

You can open `hublocal.sqlite` with any SQLite tool:

| Table | Contents |
|---|---|
| `hubdb_tables` | One row per table: id, name, label, flags, timestamps. |
| `hubdb_columns` | One row per column: type, options (JSON), foreign table id, position. |
| `hubdb_rows_<id>` | The rows: `hs_*` system columns, `hs_order`, then one column per HubDB column. Structured types are JSON text. |

Editing values directly in SQLite works; keep JSON columns valid JSON. Prefer
re-importing for structural changes.

## Not yet supported

- Dynamic pages: routing `/prefix/{hs_path}` to a template with
  `dynamic_page_hubdb_row` set. Planned with the dev server.
- Child-table pages.
- Draft and published versions of the same table locally. A local table is
  whichever version you imported.
