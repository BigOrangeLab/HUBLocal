# Fidelity: HubL vs Jinja2

HubL looks like Jinja2, but HubSpot renders it with **Jinjava**, a Java engine
with its own rules. A template that works in Python's Jinja2 can render
differently on HubSpot, or not at all. HUBLocal follows Jinjava, and this page
lists the differences that matter.

## How we check

The `oracle/` folder contains a test harness:

1. `oracle/cases.json` holds a list of small templates with their variables.
2. `oracle/run.sh` renders each one with **real Jinjava** (the open-source
   version of HubSpot's engine, run in Docker) and saves the results to
   `oracle/jinjava-results.json`.
3. `npm run oracle` renders the same cases with HUBLocal and reports every
   difference.

CI runs this on every push. Today 147 of 152 cases match exactly. The
remaining five are documented in `oracle/known-differences.json`.

What this can't check: HubSpot runs extensions on top of open-source Jinjava
(the `hubdb_*` functions, `format_currency_value`, the module tags, and so on).
Those are implemented from HubSpot's documentation and checked against a real
portal where possible.

## The differences

### Loops

| Template | Jinja2 | HubL |
|---|---|---|
| `{% for x in {"a": 1, "b": 2} %}{{ x }}{% endfor %}` | `ab` (keys) | `12` (**values**) |
| `{% for c in "ab" %}[{{ c }}]{% endfor %}` | `[a][b]` | `[ab]` (one item) |
| `{% for x in [] %}{% else %}empty{% endfor %}` | `empty` | nothing. The `else` is ignored, and its content is part of the loop body. |
| `{% for x in range(6) if x is even %}` | filters the loop | nothing (it's read as an inline-if) |
| `loop.depth` in a nested loop, `loop.parent` | 2, the parent loop | always 1; no `loop.parent` |

### Operators

| Template | Jinja2 | HubL |
|---|---|---|
| `{{ 'x' and 'y' }}` | `y` | `true`: `and` returns a boolean |
| `{{ none or 'fb' }}` | `fb` | `fb`: `or` returns an operand |
| `{{ '1' + 1 }}` | error | `11` |
| `{{ 'ab' * 3 }}` | `ababab` | error (renders nothing) |
| `{{ 1 < 2 < 3 }}` | `True` | syntax error (renders nothing) |
| `{{ not 'a' == 'b' }}` | `True` | `false`: `not` binds tighter, giving `(not 'a') == 'b'` |
| `{{ not 1 in [2] }}` | `True` | `false` |
| `{{ x % 3 }}` with x = -7 | `2` | `-1` (Java remainder) |
| `{{ true == 1 }}` | `True` | error (renders nothing) |
| `{{ -7 }}` | `-7` | `7`: the leading `-` inside `{{` is dropped |

### Numbers

Jinjava keeps integers (Long) and floats (Double) apart, and a float always
prints with a decimal point:

| Template | Jinja2 | HubL |
|---|---|---|
| `{{ 4 / 2 }}` | `2.0` | `2.0` |
| `{{ 1.0 }}` | `1.0` | `1.0` |
| `{{ 2 * 1.5 }}` | `3.0` | `3.0` |
| `{{ 5\|divide(2) }}` | — | `3` (rounded half-up to the dividend's scale) |
| `{{ [1.5, 2.5]\|sum }}` | `4.0` | `4.0` |
| `{{ 2.0\|int }}` | `2` | `2` |

In JavaScript, `2.0` and `2` are the same number, so HUBLocal wraps integral
floats in a `JDouble`. Numbers from JSON variables lose the distinction.

### Printing values

| Template | Jinja2 | HubL |
|---|---|---|
| `{{ [1, 'a', true, none] }}` | `[1, 'a', True, None]` | `[1, a, true, null]` |
| `{{ {'a': 1} }}` | `{'a': 1}` | `{a=1}` |
| `{{ true }}` | `True` | `true` |
| `{{ d.items() }}` | `dict_items([...])` | `[a=1]` |

### Syntax that doesn't exist in HubL

| Syntax | What happens on HubSpot (and in HUBLocal) |
|---|---|
| `{% filter upper %}...{% endfilter %}` | The tags are ignored; the content renders unfiltered. |
| `{% with x = 1 %}...{% endwith %}` | The tags are ignored; `x` is undefined. |
| `{% call(x) macro() %}` | Error; the block renders nothing. |
| `{% set a, b = [1, 2] %}` | Error. Write `{% set a, b = 1, 2 %}` instead. |
| `{% ifchanged %}` with no variable | Error. Write `{% ifchanged var %}`. |
| `list.0` | Syntax error. Write `list[0]`. |
| `list[::-1]` | Syntax error. Write `list\|reverse`. |
| `"abc".upper()`, `.startswith()` | Error. Use filters, or Java methods (`.toUpperCase()`, `.startsWith()`). |

### Filters

| Filter | Jinja2 | HubL |
|---|---|---|
| `"a, b,,c"\|split(",")` | — | `[a, b, c]` (trims pieces, drops empty ones) |
| `"The quick brown fox"\|truncate(12)` | `The quick...` | `The quick ...` |
| `range(5)\|batch(2)` | `[[0,1],[2,3],[4]]` | `[[0, 1], [2, 3], [4, null]]` |
| `range(5)\|slice(2)` | 2 slices | chunks of 2 |
| `"a b/c"\|urlencode` | `a%20b/c` | `a+b%2Fc` |
| `"abc"\|first` | `a` | `abc` |
| `[3,1]\|max`, `\|min` | `3`, `1` | not filters (render nothing) |
| unknown filter | error | renders nothing |
| `"2026-12-03"\|strtotime("yyyy-MM-dd")` | — | error: the pattern needs a zone |

## When HUBLocal is lenient, and why it warns

The aim is that **what you see locally is what HubSpot will show**. So when
HubSpot would error or drop output, HUBLocal produces the same output and adds a
warning explaining why, for example:

```
warning: templates/page.html:14 Chained comparisons (a < b < c) are not supported by HubL; use "and"
warning: templates/page.html:22 HubL ignores the leading "-" in "{{ -offset }}"; wrap it in parentheses or use 0 - x
```

Run `hublocal render --strict` in CI to fail on any of these.

## Reporting a difference

If HubSpot renders something differently from HUBLocal, please open a
"Rendering difference" issue with the template, its data, and both outputs. If
open-source Jinjava can reproduce it, add it to `oracle/cases.json`; see
[CONTRIBUTING.md](../CONTRIBUTING.md).
