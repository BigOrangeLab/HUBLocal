# Email templates

Set `"pageType": "email"` in the [site config](site.md) to render a template
as HubSpot's email template preview does:

```console
echo '{"pageType": "email", "domain": "www.example.com", "siteSettings": {"companyName": "Acme"}}' > email-site.json
hublocal render templates/newsletter.html --site email-site.json
```

Everything below was checked in a real HubSpot portal's template preview
(the `hs_email_*` and `hs_contact_tokens_in_page` cases in
`oracle/hubspot-cases.json`), except where it says otherwise.

## Email variables

| Variable | In an email |
|---|---|
| `unsubscribe_link` | `https://<domain>/hs/preferences-center/<lang>/page?data=...` |
| `unsubscribe_link_all` | The same, ending `/direct?data=...` (unsubscribe from everything) |
| `view_as_page_url` | `https://<domain>/<id>`, the web version of the email |
| `unsubscribe_section` | "You received this email because you are subscribed to emails from <company>. ..." with unsubscribe and email-preferences links |
| `view_as_page_section` | "Not rendering correctly? View this email as a web page here." with a link |
| `subscription_name` | `emails` |
| `email_body_padding` | `30` |
| `content.email_type` | `BATCH_EMAIL` |
| `content.subject` | `""` unless the site config's `content` sets it |
| `builtin_body_classes` | `  hs-content-id-1 hs-email ` |

A portal signs every link with a data token and gives each email's web version
its own id. HubLocal can't make those, so it uses `data=hublocal-preview` and
an id of zeros. The company name comes from `siteSettings.companyName`.

None of these exist in page templates, where they're undefined.

`site_settings` has the email settings in both kinds of template
(`site_settings.background_color`, `email_body_width`, ...).

## Recipient tokens: `contact`, `company`, `owner`

With no recipient, as in a preview, each of these is a dict in which every
property exists and prints as its token in capitals:

```hubl
{{ contact.firstname }}         {# CONTACT.FIRSTNAME #}
{{ contact.FirstName|lower }}   {# contact.firstname #}
{{ company.name }}              {# COMPANY.NAME #}
{{ contact }}                   {# {{contact}} #}
```

The dicts have no keys of their own: `"firstname" in contact` is false,
`{% if contact %}` is false, `contact|list` is `[{{contact}}]`, and
`contact.update(...)` changes nothing. `contact.get("firstname")` gives the
token too. A property's token is never empty, so `|default` doesn't apply, and
`{% if contact.firstname %}` is always true. Use
`personalization_token("contact.firstname", "Friend")`, which gives the default.

To render with a real recipient, put their values in the site config's
`request`. Missing properties still print as tokens:

```json
{ "pageType": "email", "request": { "contact": { "firstname": "Ada" }, "company": { "name": "Acme" } } }
```

These dicts exist in page templates too, as in a page template's preview (a
published page with a known visitor may differ). `variables` in the site config
replaces them, as it replaces any built-in global.

On HubSpot, a property the portal doesn't have prints as
`{{contact.my_prop}}` instead of `CONTACT.MY_PROP` (`hs_email_contact_unknown_prop`).
HubLocal doesn't know the portal's properties, so it prints every property as
a token. `contact|tojson` and `contact|pprint` also differ from HubSpot's.

## Wrappers and email tags

In an email, widget and menu wrappers are `div`s instead of `span`s, and so is
a missing module's. Widget, menu and module wrappers (custom modules too) have
`style="color: inherit; font-size: inherit; line-height: inherit;"`.

| Tag | In a preview |
|---|---|
| `{% email_simple_subscription "x" %}` | HubSpot's "Email Unsubscribe" page text |
| `{% email_view_as_web_page "x" %}` | an empty wrapper |
| `{% email_can_spam "x" %}` | an empty wrapper |

## Not supported yet

- Sending, or a sent email's per-recipient links.
- Drag-and-drop email layouts, and the email editor's own modules.
- `hs-email` CSS inlining.
