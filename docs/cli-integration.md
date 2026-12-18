# Jason and the plugin catalog: what Jason 0.52.4 does with it, and what waits

**For:** the engineers of [reply-team/jason-ai](https://github.com/reply-team/jason-ai) and anyone who reads the catalog
from a program.
**Status:** this describes what is built. The last section lists what waits for the first plugin an outside author
submits. The commands themselves are specified in the Jason repository's
[docs/plugins.md](https://github.com/reply-team/jason-ai/blob/main/docs/plugins.md), §4 and §12.

## The catalog is one file

This repository builds a static site after the model of plugins.omarchy.org. The site publishes `catalog.json` with
`schemaVersion: 2`, and **that file is the only API**. Every entry carries `id`, `name`, `description`, `kind`,
`availability` (`installable` or `coming-soon`), `sourceType` (`official` or `community`), `category` and `tags`; an
installable entry also carries `repo`, `path`, `commit`, `digest`, `version`, `operations`, `capabilities` and
`contracts`. The full list is in the [README](../README.md) and is fixed by `test/catalog.test.js`. An entry that is
`coming-soon` has no package: every field a package would give is `null`.

Today every entry is the Reply team's: five that install, and the ones the Reply team plans.

## What Jason does with it

| Command | What it does |
|---|---|
| `jason plugin search [<words>]` | Reads `catalog.json` and lists every entry, or the entries every word occurs in. The words are matched on the person's machine and never sent. |
| `jason plugin info <id>` | Shows one entry: its state (ready or coming soon), description, author, version, digest and what it asks for. |
| `jason plugin install <id>` | Places a ready plugin of ours that the running release publishes. It reads the release, not the catalog. Any other id is refused, and the refusal points at `jason plugin info <id>`. |
| `jason plugin new <id> [--kind <kind>]` | Writes a skeleton that passes `validate` to `~/.jason/plugins/<id>`. The skeletons are the ones under [`templates/`](../templates). |
| `jason plugin validate <dir>` | The checks a reload makes, plus the digest. Loads nothing. |
| `jason plugin submit <dir>` | Runs `validate`, then opens the catalog's submit form, or its update form when the catalog already lists that id from that repository. It sends nothing. |

`search` and `info` print JSON by default like the other verbs, and readable lines with `--human`. They read the address
compiled into the CLI, or the one `--catalog` names, and read no setting. Without a network they say so plainly; a
catalog whose `schemaVersion` is newer than the CLI knows is refused with a message that says to update Jason.

A catalog entry can run ahead of a release: a ready plugin of ours may be one that a newer release publishes. Then
`install` says so, and `jason update check` says whether that release is out.

## Ids

Short ids (`reply`, `ntfy`, `slack`, `telegram`, `journal-forwarder`) are reserved for plugins of ours, and so is the id
of every Coming soon entry. An outside author's plugin id carries its author's name: `<author>-<name>`, for example
`yourname-hubspot`. The manifest rule is `^[a-z][a-z0-9-]{1,63}$` (Jason's docs/plugins.md §3), because the id is also
the folder name and part of settings keys (`Plugins:Grants:<id>`), where a dot is a separator. `validate` and the
catalog's check both hold an id to this.

## Submitting

- `jason plugin submit` opens, or prints when there is no browser, the form's address. The site's buttons lead to the
  same forms: **Submit a plugin**, **Update a listing** and **Remove my plugin**.
- Everything after that happens in this repository: a workflow checks the submission at one exact commit and answers in
  the issue, a maintainer reads the package at that commit and approves it, the entry lands in `registry.json`, and from
  there in `catalog.json`.
- The plugin is then on the site and in `jason plugin search`. **Jason needs no change for a new listing.**

## What a listing means

A plugin that is not ours is third-party code. A listing means the check passed and a maintainer read the package at
the commit the listing names. It is not an audit: `verificationStatus` is `verified` for plugins of ours and
`unverified` for any other, and the site says so.

## What waits for the first outside submission

None of this is built, and no page may show it as working:

- Installing an outside author's package from the catalog, and from a git address. Until then no command of Jason places
  one: it is read, then placed by hand (see [installing-plugins.md](installing-plugins.md)). When it is built, Jason will
  trust the catalog file on our domain, and the documents will say plainly that an author's plugin is not ours and is
  read before it is installed. There are no signatures.
- Saying in `jason status` that an installed plugin of an outside author is behind the catalog.
- A Runtime API route for the catalog and a "Catalog" tab in Jason Desktop.
- Package signatures, an MCP wrapper over `catalog.json`, and view or install counters for the site.

## What the catalog already guarantees

- `catalog.json`, `plugins/<id>.json` and `llms.txt` keep their paths.
- Fields are added, never renamed or removed, within a `schemaVersion`.
- `digest` is computed by the algorithm of Jason's docs/plugins.md §2 and tested against the digest the Jason release
  publishes for `ntfy` 1.0.3.
- `installCommand` is `jason plugin install <id>` for each plugin of ours and `null` for any other entry, which has no
  command in this release. `plugins/<id>.json` also carries the steps by hand (`install.unix`, `install.windows`).
