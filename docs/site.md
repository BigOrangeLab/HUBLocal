# Site and page variables

HubSpot defines variables about the page and the site on every page:
`content`, `request`, `page_meta`, `hub_id`, `html_lang`,
`builtin_body_classes` and others. **HubL**ocal defines them too, from a site
config file and local defaults. Variables you pass with `--context` (or to
`render()`) still win.

```console
hublocal render templates/about.html --root . --site site.json
```

```json
{
  "portalId": 1234567,
  "domain": "www.example.com",
  "language": "en",
  "locale": "en-US",
  "currency": "USD",
  "timeZone": "America/New_York",
  "pageType": "site",
  "content": { "id": 42, "name": "About us", "html_title": "About | Example", "meta_description": "Who we are" },
  "request": { "query": "utm_source=newsletter" },
  "variables": { "site_settings": { "company_name": "Example Inc." } }
}
```

Every field is optional. An unknown field is an error, which catches
misspellings such as `portalID`. `locale`, `currency`, `timeZone` and `themeSettings`
are defaults for the matching CLI flags, which win. In the library, pass
the rest as `site` to `createHublEnvironment()`.

| Field | Used for |
|---|---|
| `portalId` | `hub_id` and `portal_id` (default `0`). |
| `domain`, `scheme` | `content.absolute_url`, `request.domain`, `request.full_url` (default `https://localhost`). |
| `language` | `html_lang`, lowercased (`fr-CA` gives `fr-ca`). HubSpot uses the domain's language; without this setting, HubLocal guesses from the locale. |
| `languageDirection` | `html_lang_dir` (`rtl`). None by default, as on HubSpot. |
| `pageType` | `builtin_body_classes` becomes `hs-<pageType>-page`. Only `landing` (the default, as a template preview shows) has been checked; HubSpot's classes for site pages and blog posts may differ. |
| `content` | Fields laid over `content`. |
| `request` | Fields laid over `request`. `path` and `query` drive `full_url`, `path_and_query` and `query_dict`. |
| `pageMeta` | Fields laid over `page_meta`. |
| `variables` | Any other global variables, such as `site_settings` or `brand_settings`. They replace built-in globals of the same name, functions included. |

## What the variables hold

These match a template preview on HubSpot (case `site_shapes`). The values
there are portal data, so only the shapes are checked.

- **`content`**:
  - `id` defaults to 1, as in a template preview.
  - `name`, `language`, `meta_description` and `meta_keywords` default to none; `html_title`, `title`, `featured_image` and `featured_image_alt_text` default to `""`.
  - `slug` is the page template's file name without the extension.
  - `absolute_url` is `scheme://domain/slug`, and `template_path` is the page template.
  - `publish_date` is a date (now); `created` and `updated` are milliseconds (now).
  - `state` is `DRAFT`, and `widgets`, `widget_containers` and `translated_content` are `{}`.
  - `type(content)` is `unknown`, as on HubSpot.
- **`request`**:
  - `domain`, `scheme`, `path` (`/` plus the slug), `query`, `full_url` and `path_and_query`.
  - `query_dict` is the query as a dict.
  - `headers`, `cookies` and `postDict` are `{}`.
  - `referrer` is `""`, `remote_ip` is `127.0.0.1`, and `contact` is none.
- **`page_meta`**:
  - The page's SEO fields under both their camelCase and snake_case names: `canonicalUrl`/`canonical_url` (the absolute URL), `htmlTitle`, `metaDescription`, `metaKeywords`, `name`, `featuredImageUrl`, `featuredImageAltText` and `featuredImageWidth`/`Height` (0).
  - They follow `content`, including a `content` you pass to the render (`--context`), laid over the defaults. A loop or `set` variable named `content` doesn't change them.
- **`builtin_body_classes`** is `  hs-content-id-<id> hs-<pageType>-page hs-page `. The leading and trailing spaces are intentional; HubSpot includes them too.
- **Editor flags**: `is_in_editor`, `is_in_previewer`, `is_in_template_previewer`, `is_listing_view` and the other `is_in_*` flags are `false`, because a local render is never in HubSpot's editor. (A probe of a HubSpot template preview showed `is_in_previewer` true.) `is_in_page_editor` and `group` are none.

Not modelled: `content.keys()` lists the fields locally, but on HubSpot it
prints nothing, because `content` is a Java object there. `type(hub_id)` is
`long` locally and `int` on HubSpot.
