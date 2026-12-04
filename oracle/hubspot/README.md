# Checking against a real HubSpot portal

Open-source Jinjava (`oracle/run.sh`) can't check HubSpot's own additions:
`hubdb_*` functions, `format_currency_value`, portal locales, include paths and
so on. HubSpot also runs a newer Jinjava than the published one. This folder
renders the same cases on a real portal and records what it produced.

| File | What it is |
|---|---|
| `../hubspot-cases.json` | HubSpot-only cases. The Jinjava cases in `../cases.json` are rendered too. |
| `../hubspot-results.json` | What the portal rendered. Committed, so anyone can compare without a portal. |
| `run.ts` | Uploads the cases and renders them on a portal. |
| `portal.json` | The portal's locale and currency, and the folder the cases go in. |
| `fixtures/` | Partials the include cases use, and test modules (`*.module/`) for the module cases, uploaded to `<folder>/cases/_fx/`. |
| `hubdb/` | Snapshots (HubDB v3 API JSON) of the tables the HubDB cases read; `compare.ts` loads them into SQLite. |
| `hubdb-setup/` | The input used to create those tables with `hs hubdb create`. |
| `known-differences.json` | Accepted differences, each with its reason. |

## Comparing (no portal needed)

```console
npm run oracle:hubspot        # add -- -v to show known differences
```

CI runs this on every push.

## Re-rendering on a portal

You need the HubSpot CLI (`hs`) authenticated for a **test portal**. The script
uploads one page template per case to the folder named in `portal.json`.

1. Set `locale` and `currency` in `portal.json` to the portal's own settings.
   HubSpot formats numbers and dates in the portal's language.
2. Once per portal, create the HubDB tables, tags first:

   ```console
   hs hubdb create --path oracle/hubspot/hubdb-setup/hublocal_conf_tags.json -a <account>
   ```

   Then put the new tags table's id and row ids into `hubdb-setup/hublocal_conf.json`
   (`foreignTableId`, and the `tags` values), and create that table too. Snapshot
   both tables into `hubdb/` with `GET /cms/v3/hubdb/tables/<id>` and `/rows`.
   Remove account details (`portalId`, user ids) before committing them.
3. Render:

   ```console
   npm run oracle:hubspot:run -- -a <account>               # every case
   npm run oracle:hubspot:run -- -a <account> --only a,b    # just these cases
   ```

How rendering works: `hs cms upload` uploads the templates. The template's
`previewKey` comes from `/designmanager/v1/templates/by-path/<path>`. The
template-preview URL is signed with `/url-signer-rest/v1/signing`. Fetching the
signed URL returns the rendered page. Each case's output sits between
`@@CASE@@` and `@@END@@` markers.

A template HubSpot can't render at all comes back as an empty page. It is
recorded as `"output": "", "blankPage": true`.

In a case template, `{{FOLDER}}` stands for `<folder>/cases`, for absolute
include paths.

## Adding a case

Add it to `../hubspot-cases.json` (or to `../cases.json` if open-source Jinjava
should agree), run it with `--only`, then fix hublocal until
`npm run oracle:hubspot` passes. Commit the updated `hubspot-results.json`.
