# **HubL**ocal documentation

1. [Getting started](getting-started.md): install, render a first template, load HubDB data
2. [CLI reference](cli.md): `hublocal render`, `hublocal hubdb ...` and `hublocal crm ...`
3. [Library API](library-api.md): using **HubL**ocal from JavaScript/TypeScript, and extending it
4. [HubL language support](templates.md): tags, expressions, scoping, inheritance, includes
5. [Filters and tests](filters-and-tests.md): full reference
6. [Modules](modules.md): `{% module %}` and `{% module_block %}`, `fields.json` defaults, and how HubSpot reads the tag's arguments
7. [Drag-and-drop areas](drag-and-drop.md): `{% dnd_area %}` and the `dnd_*` tags, numbering and style classes
8. [HubDB](hubdb.md): the SQLite store, the query language, importing and pulling data
9. [CRM objects](crm.md): `crm_object`, `crm_objects`, `crm_associations`, and pulling records into SQLite
10. [Fidelity: HubL vs Jinja2](fidelity.md): how HubSpot's engine differs from Jinja2, and how we test for it
11. [Architecture](architecture.md): how the pieces fit together
12. [Troubleshooting](troubleshooting.md): what each warning means, and FAQs
13. [Agent skill](../skills/hublocal/SKILL.md): a Claude Code / Agent Skills skill that teaches coding agents to use **HubL**ocal

The roadmap is in [PLAN.md](../PLAN.md).
