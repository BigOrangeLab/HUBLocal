# Troubleshooting

## Warnings

Warnings mean "this is what HubSpot would do too, but it's probably not what you
meant." Each one includes the template and line number. Use `--strict` (CLI) or
`strict: true` (API) to turn them into errors.

| Warning | Cause | Fix |
|---|---|---|
| `Unknown filter "x"` | The filter doesn't exist in HubL; the expression renders nothing. | Check the spelling, or see [filters-and-tests.md](filters-and-tests.md). There are no `min` or `max` filters, for example. |
| `Unknown tag "x"` | The tag isn't HubL, or HUBLocal doesn't support it yet (module and `dnd_*` tags, for now). | `filter` and `with` aren't HubL. For HubSpot tags, check the [roadmap](../PLAN.md). |
| `Unknown test "x"` | The test doesn't exist. | See [the list of tests](filters-and-tests.md#tests). |
| `Chained comparisons (a < b < c) are not supported by HubL` | HubL allows one comparison per expression. | Write `a < b and b < c`. |
| `HubL ignores the leading "-" in "{{ -x }}"` | Jinjava reads the `-` as whitespace control. | Write `{{ 0 - x }}` or `{{ (-x) }}`. |
| `"..." is not a valid attribute; use [0]` | `list.0` isn't HubL. | Write `list[0]`. |
| `Slice steps ... are not supported by HubL` | `[::2]` and `[::-1]` aren't HubL. | Use the `reverse` filter, or a loop. |
| `"set" declares 2 variables but assigns 1 value(s)` | `{% set a, b = some_list %}`. | Write `{% set a, b = x, y %}`, or index the list. |
| `Cannot resolve property "x" on string` | Python-style methods (`.upper()`) and properties (`.length`) don't exist on Java strings. | Use filters (`\|upper`, `\|length`) or Java methods (`.toUpperCase()`). |
| `"x" is not callable` | Something that isn't a function or macro was called. Often follows the warning above. | Check the name. |
| `Cannot compare a boolean with a number` | e.g. `flag == 1`. | Compare with `true` or `false`, or use `flag` directly. |
| `Cannot apply "+" to ...` | Arithmetic on a value that isn't a number. | Convert with `\|int` or `\|float`. |
| `Division by zero` | `/`, `//` or `%` by zero. The result is undefined. | Guard with an `if`. |
| `Template not found: "..."` | `include`, `import` or `from` couldn't find the file. | Check the path and `--root`; see [path rules](getting-started.md#render-a-theme). Use `ignore missing` for optional includes. |
| `strtotime: the format "..." has no timezone` | HubSpot requires a zone in the pattern. | Add `Z`, `X` or `z` to the pattern and the input. |
| `hubdb_table_rows: no HubDB data source configured` | No database was found. | Import data, or pass `--db`. |
| `hubdb_table_rows: Column "x" does not exist in table "y"` | The query names a column that doesn't exist. | Check `hublocal hubdb list`. |
| `hubdb_table_rows: HubDB table "x" does not exist` | The table isn't in the local database. | `hublocal hubdb import` or `pull` it. |
| `Tag 'ifchanged' expects a variable parameter` | `{% ifchanged %}` without an argument. | Write `{% ifchanged item.group %}`. |

## Errors that stop rendering

| Error | Cause |
|---|---|
| `Unclosed "for" tag; expected "endfor"` | A block tag is missing its end tag. The line number points at the opening tag. |
| `Unterminated string literal` | A quote is missing. |
| `Expected a tag name` | Something like `{% %}` or `{% 123 %}`. |
| `Maximum render depth (50) exceeded` | A template includes or extends itself, directly or indirectly, or a macro recurses without stopping. |
| `template must be inside --root` | The CLI was given a template outside its root. Pass a wider `--root`. |

## FAQ

**My output has blank lines everywhere.**
Jinjava doesn't trim whitespace around block tags by default, and neither does
HUBLocal. Use `{%- ... -%}` where it matters. Setting `trimBlocks` or
`lstripBlocks` in the API changes the output so it no longer matches HubSpot.

**Numbers print as `2.0`.**
That's what HubSpot prints for floats (see [Numbers](fidelity.md#numbers)). Use
`|int` or `|round|int` for whole numbers.

**`{% for k in my_dict %}` gives values, not keys.**
That's correct for HubL. Use `{% for k, v in my_dict.items() %}`.

**Does `npm install github:BigOrangeLab/HUBLocal` work?**
Not yet. Node won't run TypeScript from inside `node_modules`. Use a clone with
`npm link`, as described in [Getting started](getting-started.md#install).

**Can it render my HubSpot modules and drag-and-drop areas?**
Not yet; they're the next milestones. Templates that use them still render,
with a warning for each unsupported tag.

**Is my HubSpot data sent anywhere?**
No. Rendering never touches the network. Only `hublocal hubdb pull` contacts
HubSpot, and only `api.hubapi.com`, with the token you provide.
