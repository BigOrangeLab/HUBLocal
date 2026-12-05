# Content lookups

`content_by_id`, `content_by_ids`, `file_by_id` and `files_by_ids` read pages
and files from the local database. Load them from HubSpot or from a file:

```console
hublocal content pull --account my-portal      # site pages, landing pages and files
hublocal content import content.json           # {"pages": [...], "files": [...]}
hublocal content list
```

A snapshot holds the API's own records: CMS v3 pages
(`/cms/v3/pages/site-pages`, `/cms/v3/pages/landing-pages`) and Files v3
files. Each list can also be a whole API response with `results`. Every
record needs an `id` that is a whole number (`"007"` is stored as 7).

## Pages

`content_by_id(id)` gives a page as HubSpot does: a Java object
(`type()` is `unknown`) that prints as `Page <id> <html title>`. Its fields
are the API's, in camelCase, and snake_case names read them
(`page.html_title` reads `htmlTitle`). A few are filled in as on a portal:

| Field | Value |
|---|---|
| `id` | a number |
| `absolute_url` | the API's `url`, or the site's domain and the slug |
| `template_path` | the API's `templatePath` with a leading `/` |
| `publish_date` | a datetime |
| `label` | the page name |
| `state` | as the API gives it (`PUBLISHED_OR_SCHEDULED`, `DRAFT`, ...) |

`content_by_ids([id, ...])` gives a dict from each found id to its page, in
the order asked. Its keys are numbers (`type()` is `long`), but `d[1001]` and
`d["1001"]` both work.

Ids can be numbers or numeric strings. A missing page gives null
(`content_by_id`), or is left out of `content_by_ids` (so none found gives
`{}`), as on HubSpot. Each missing or invalid id gets a warning, and so does
passing `content_by_ids` something other than a list.

These shapes were checked against a portal's pages in a template preview.
The committed cases (`hs_content_*` in `oracle/hubspot-cases.json`) cover only
the missing-page results, since real page ids are portal-specific.

Blog posts aren't in this store yet; see #34 (the draft is #66).

## Files

`file_by_id(id)` and `files_by_ids([...])` work the same way. A file's fields
are the Files API's as they are (`url`, `name`, `extension`, `width`, ...).
**Not checked:** the test portal has no files, so the HubL shape of a found file
is a guess. A missing file gives null or `{}`, as on HubSpot.

## Other lookups

| Function | Locally |
|---|---|
| `follow_me_links()` | The site config's `followMeLinks` list; `[]` without it, as on a portal with no social accounts. The fields of each link aren't checked. |
| `postal_location(...)` | null, with a warning. HubSpot geocodes on its servers (`postal_location("02139")` gives a `LatLon`). |
| `get_public_template_url_by_id(id)` | `""`, with a warning |
| `topic_cluster_by_content_id(id)` | null, with a warning |
| `oembed(...)` | null, with a warning. HubSpot fetches the embed code, and HubLocal never makes network calls. A template preview gives null too. |
