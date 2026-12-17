# Workspace templates

A workspace template is one YAML file that builds a whole workspace from the core and its
`@webship.co/workspace-*` plugins, with no code: the brand, the languages, the plugins and their settings,
the folders and their order, the menus and the buttons, the labels, the themes, the trackers and the AI
Assistant. A company keeps its "Acme Workspace" in one file, applies it to a fresh core, and stays on the
core as it updates.

What a template selects, at a glance:

| It selects | With |
|---|---|
| The default language of every page | `languages.default` (`en-US`, `fr-FR`, `ar-JO`, …) |
| The languages the names are written in | `languages.enabled` (`[en, fr]`) |
| The colours | `brand.tokens`, `themes` (`default`, `mode`, `tokens`, `dark`) |
| The plugins (packages) | `plugins.require`, `activate`, `install`, `settings` |
| The folders and their order | `workspaces` |
| The menus, buttons and command order | `ui` |
| The brand, the labels, the trackers, the AI Assistant | `brand`, `labels`, `trackers`, `ai` |

A template is only a bundle of **ordinary settings**. Every key lands in a file the core or a plugin
already reads, and that a person could have edited by hand or on the Settings screen. Nothing in a
template is a setting of its own.

```bash
bash core/scripts/plugins.sh --template-list                          # the templates offered here, by name
bash core/scripts/plugins.sh --template acme --dry-run                # one of them: check it, say what would change
bash core/scripts/plugins.sh --template acme.template.yml --dry-run   # or a file
bash core/scripts/plugins.sh --template acme.template.yml             # apply it
bash core/scripts/plugins.sh --template https://example.com/acme.template.yml
bash core/scripts/plugins.sh --template @acme/workspace-template-acme # an npm package
bash core/scripts/plugins.sh --template-export acme.template.yml      # this workspace, as a template
```

The same in the dashboard: **Settings → Templates**. Pick one of the templates offered here, or paste the YAML or upload its file, **Preview the
changes** to see the schema errors or the diff, **Apply** (it runs `plugins.sh --template` in a screen
session), or **Export this workspace**.

The example: [`templates/acme-workspace.template.yml`](templates/acme-workspace.template.yml).
The schema: [`workspace-template.schema.json`](workspace-template.schema.json) (JSON Schema 2020-12).

## The templates offered here: one YAML file

`core/config/templates.yml` lists the templates a workspace offers, by name. Settings → Templates shows each
with its **Preview the changes** and **Apply**, and `plugins.sh --template <name>` applies one. A team keeps
its templates in this one file, the way `settings.yml` keeps its folders:

```yaml
templates:
  acme:
    label: { en: Acme Workspace, fr: Espace de travail Acme }
    description: { en: An example for a Drupal team, fr: Un exemple pour une équipe Drupal }
    source: core/workspace-app/templates/acme-workspace.template.yml   # a file, https://…, or an npm spec
  company:
    label: Company Workspace
    source: "@acme/workspace-template-company@^1.0.0"
```

A file source is read from the workspace root (or is absolute); its brand files (`assets`) are read beside
it. An npm package is checked and previewed by `plugins.sh` when it is applied.

## What applying does

1. **Fetch** the template: a file, an `https://` address, or an npm package (`npm pack`): its
   `workspace-template.yml`, or the file its `package.json` names as `"workspaceTemplate"`.
2. **Check** it against the schema. A template with an error changes nothing. A template that carries a
   secret (a token, a key, a password with a real value) is refused: set those on the machine.
3. **Say what changes**: the plugin steps still to run, each setting with its value now and the
   template's, and the AI item steps. `--dry-run` stops here.
4. **The plugins**: `--require` each package that is not here, `--activate` each plugin that is not
   active, `--install` each that is not installed, each with `--with-needs`.
5. **The settings**: every value that differs is written. Settings files are edited line by line, so their
   comments stay; a value that is already the template's is not touched.
6. **The AI items**: `ai-items.sh <kind> source-add` for each source not added yet, and
   `ai-items.sh <kind> install` for each item not installed in its CLI.
7. **Record** it in `core/config/template.applied.yml`: the template's name, version, source and sha256,
   the files it sets and its plugins. Settings → Templates shows it.

Applying the same template again changes nothing: every step and every value is compared first, and the
command says `Applied before: nothing changed.`

## Where each key lands

| Template key | Setting |
| --- | --- |
| `template`, `name`, `version`, `description` | The template itself (`template: 1` is this format) |
| `brand.name`, `short_name`, `tagline`, `footer`, `logo`, `logo_dark`, `favicon`, `links` | `settings.yml` `brand:` (#1120) |
| `brand.tokens`, `brand.fonts` | `brand-tokens.json` `tokens`, `fonts` |
| `assets` | brand files copied into `core/config/brand/`, served at `/brand/<file>`: `assets: { brand/acme.svg: logo.svg }` takes a path next to the template or an `https://` address; an SVG is cleaned of scripts. `brand.logo: brand/acme.svg` then uses it |
| `languages.default` | `settings.yml` `language:` |
| `languages.enabled` | `settings.yml` `languages:`, the languages the names are written in (one input each in Settings) |
| `plugins.require` | `plugins.sh --require` (npm specs) |
| `plugins.activate` | `plugins.sh --activate`: `settings.yml` `plugins.<name>.enabled` |
| `plugins.install` | `plugins.sh --install` (absent: every activated plugin) |
| `plugins.settings.<name>` | the plugin's own settings file (its manifest's `settingsFile`, else `plugin.<name>.settings.yml`) |
| `plugins.workspaces.<name>` | `settings.yml` `plugins.<name>.workspaces`: the folders its feature shows in |
| `workspaces[]` | `settings.yml` `workspaces:`, in that order: the home page cards. The list replaces the one there |
| `workspaces[].label`, `subtitle`, `noun`, `plural`, `icon`, `kind` | `workspace.<key>.settings.yml` `presentation:` |
| `workspaces[].settings` | any other key of `workspace.<key>.settings.yml` |
| `ui.navigation` | `navigation.defaults.yml`: the sidebar and the top bar (the toolbar buttons), under `navigation.yml` |
| `ui.buttons` | `row-actions.defaults.yml`: the project row's buttons, their menus and the row actions, under `row-actions.yml` |
| `ui.command_order` | `build-order.defaults.yml`: the builders and tools each workspace offers first, under `build-order.yml` |
| `labels` | `settings.labels.local.yml`, over `settings.labels.yml` |
| `themes.default`, `themes.mode` | `style.yml` `theme`, `mode` |
| `themes.tokens.<name>`, `themes.dark.<name>` | `theme.<name>.yml` `tokens:`, `dark:` |
| `style` | `style.yml` |
| `norms` | `norms.yml` (`norms`, `safeguards`, `canvas_required_sections`) |
| `trackers.<name>` | the tracker plugin's settings, the same as `plugins.settings.<name>` (Jira's spaces, a forge's projects) |
| `ai.assistant` (`name`, `greeting`, `placeholder`, `suggestions`, `avatar`, `avatars`, `agent`) | `settings.yml` `assistant:` |
| `ai.sources[]` | `ai-items.sh <kind> source-add <source> [--as --ref --path]` |
| `ai.install[]` | `ai-items.sh <kind> install <name> --cli <cli>` (Claude Code when `cli` is absent) |
| `settings.<file>` | any other key of `settings.yml`, `style.yml`, `workspace.<key>.settings.yml`, `plugin.<name>.settings.yml` or `theme.<name>.yml` |

A text the owner names (the brand, a folder's label, the assistant's name and greeting) may be one string,
or one per language with English required: `{ en: Acme Workspace, fr: Espace de travail Acme }`.

### The layouts: what a workspace ships, under what a person saves

The navigation, the row buttons and the command order are each one file per machine that holds only what
someone changed (`navigation.yml`, `row-actions.yml`, `build-order.yml`). A template writes the
`.defaults.yml` beside each: the same shape, read under the saved file. Per scope (`global`, then each of
`workspaces:`), a key the saved file has replaces the template's, and a key it does not have is the
template's. Deleting the saved file goes back to the template's layout; deleting both, to the dashboard's.

### A folder the core does not have

A workspace folder is a plugin (`manifest.workspace`): require and activate it, and its settings file comes
with its install. A folder with no plugin is a settings file and a folder: give it a `key`, a `label`, an
`icon`, a `kind` and its `settings`, and the template writes `workspace.<key>.settings.yml`. Never a code
change.

## Secrets

A template never carries a secret. A key that is a secret (`token`, `api_key`, `password`, `secret`, a map
of `tokens`, …) with a value that is not a placeholder is refused, and `--template-export` leaves them out.
A placeholder (`CHANGE_ME`) only fills a key that is empty: it never replaces a secret set on the machine.
A brand file must be the picture its name says (PNG, JPG, WebP, ICO or SVG, cleaned of scripts).
The palettes (`brand.tokens`, `themes.tokens`) are colours, not credentials. Set tokens and keys on the
machine, in Settings.

## A template in its own repository or package

A template may live anywhere `plugins.sh --template` can fetch it: a file, an `https://` address (a raw file
in a repository), or an npm package named `@<scope>/workspace-template-<name>` whose `package.json` says
`"workspaceTemplate": "<file>.yml"` (or that ships `workspace-template.yml`). Pin a version
(`@acme/workspace-template-acme@1.2.0`) to apply the same template on every machine.

`plugins.require` takes npm package names for a reason: the plugin a package is can be found before it is
fetched, so a second apply skips it. A `github:` spec is fetched again each time.

## Exporting

`--template-export [<file>]` (or **Export this workspace**) writes what this workspace is: the brand and its
tokens, the languages, the plugins with their versions (`^<installed>`), their settings without secrets or
placeholders, the folders with their presentation and settings, the layouts (shipped and saved, as one),
the local labels, the theme, the norms and the assistant. Brand files are not in it: add them under `assets`. Applying the export to the workspace it came from
changes nothing. Other keys of `settings.yml` (short codes, sign-in, sources) are not exported: add them under
`settings` to carry them to a fresh core.
