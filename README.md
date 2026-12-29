# Jason plugins

The public catalog of plugins for [Jason](https://github.com/reply-team/jason-ai), the open-source AI SDR by Reply.io.
A static site and one JSON file: no server, no accounts, no trackers.

| | |
|---|---|
| `registry.json` | The source of truth: one entry per plugin (repository, pinned commit, folder, category, tags; for a Coming soon entry, the plugin's name, description and kind instead of a package; an entry of ours may carry its own `description` in place of the package's). Changed only by pull request. |
| `scripts/build-catalog.mjs` | Reads each package at its pinned commit, checks `plugin.yaml`, computes the content digest, and writes `site/catalog.json`, `site/plugins/<id>.json` and `site/llms.txt`. |
| `site/` | The website: HTML, CSS and plain JavaScript modules, no build step. |
| `templates/` | A working skeleton for each kind of plugin (`notification`, `subscriber`, `provider`): the shape `jason plugin new` writes. |
| `icons/` | Sources of the logo tiles; `scripts/build-icons.mjs` writes `site/assets/icons/<id>.svg` from each entry's `icon`. |
| `site/assets/shots/` | Preview images, `<id>-<n>.jpg`, one per caption in the entry's `screenshots`. |
| `docs/` | [cli-integration.md](docs/cli-integration.md): what Jason 0.52.4 does with the catalog, and what waits for the first outside submission. [installing-plugins.md](docs/installing-plugins.md): the guide for people. |
| `test/` | `node --test` suites: the catalog's schema, the digest, the manifest rules, the README renderer, the submission check. |
| `.github/` | The submission form, the check that answers in the issue, the approval that opens a pull request, the deploy. |

## Run it

Node 24, no dependencies.

```sh
node scripts/build-icons.mjs            # the logo tiles, after a change of an entry's icon
node scripts/build-catalog.mjs          # asks GitHub for each package; set GITHUB_TOKEN to avoid the rate limit
node --test "test/*.test.js"
python3 -m http.server --directory site 8080
```

Without the network: `node scripts/build-catalog.mjs --offline --local reply-team/jason-ai=/path/to/jason-ai`
reads the pinned commit from a local clone and keeps the stars and dates already in `site/catalog.json`.

## What a plugin is

A folder with `plugin.yaml`, `main.js`, an optional `modules/`, a `README.md` and a `CHANGELOG.md`. Three kinds:
`provider` (performs Jason's canonical operations against a vendor tool), `notification` (delivers Jason's pointer to a
channel) and `subscriber` (receives journal lines of the kinds a person grants). The author's guide is
[docs/plugins.md](https://github.com/reply-team/jason-ai/blob/main/docs/plugins.md) in the Jason repository.

Official plugins live in `reply-team/jason-ai/plugins/` and are listed from there; `jason plugin install <id>` places
them. An outside author's plugin lives in the author's own public repository, and no command of Jason 0.52.4 installs
one: it is read, then placed by hand ([docs/installing-plugins.md](docs/installing-plugins.md)).

## `catalog.json` is a public API

The `jason` CLI and AI agents read it, so the schema is versioned (`schemaVersion: 2`) and the paths are stable:
`catalog.json`, `plugins/<id>.json`, `llms.txt`. A test fixes the fields of an entry and their order. A change that
removes or renames a field needs a new `schemaVersion`.

```json
{ "schemaVersion": 2, "generatedAt": "…", "plugins": [ {
  "id": "ntfy", "name": "ntfy", "description": "…", "author": "reply-team",
  "version": "1.0.3", "kind": "notification", "sourceType": "official", "availability": "installable",
  "category": "Notifications", "tags": ["push", "self-hosted"],
  "repo": "https://github.com/reply-team/jason-ai", "path": "plugins/ntfy",
  "commit": "<sha>", "digest": "sha256:…",
  "contracts": { "protocol": [1], "operations": [1] },
  "operations": [],
  "capabilities": { "http": ["ntfy.sh"], "httpAnyGrantedHost": true, "exec": [], "env": ["NTFY_TOKEN"], "api": [], "files": false, "subscriptions": [] },
  "installCommand": "jason plugin install ntfy",
  "license": "MIT", "stars": null, "addedAt": "…", "repositoryUpdatedAt": "…",
  "verificationStatus": "verified", "url": "…",
  "icon": "assets/icons/ntfy.svg",
  "screenshots": [ { "src": "assets/shots/ntfy-1.jpg", "caption": "…" } ]
} ] }
```

**`availability` says whether an entry can be installed**, and nothing else says it:

- `"installable"`: a package at a pinned commit, with a version and a digest, and for a plugin of ours an install
  command (`installCommand` is `null` for any other entry).
- `"coming-soon"`: a plugin the Reply team plans and has not written. It has no package, so `version`, `repo`, `path`,
  `commit`, `digest`, `contracts`, `capabilities`, `installCommand`, `license`, `stars`, `addedAt`,
  `repositoryUpdatedAt`, `verificationStatus` and `url` are `null` and `operations` is empty. Its card and page say
  "Coming soon" and offer nothing to install.

A reader offers an install only when `availability` is `"installable"`; any other value means it cannot be installed.

`stars` is the star count of an outside author's repository. It is `null` for official entries (`sourceType:
"official"`, the Reply team's), which are marked Official in its place.

The digest is the one `jason plugin list` reports for an installed copy (docs/plugins.md §2), so a person can check
what they installed against what the catalog listed.

## Pictures

A plugin has no interface of its own, so its pictures show the product it connects to. The logo tile comes from the
entry's `icon` in `registry.json` (a Simple Icons glyph or a monogram on the brand's colour). The preview images of the
first 30 listings were generated with an image model as plain interface mockups without brand marks; they illustrate,
they are not screenshots of running software. A submitted plugin may bring its own: put `<id>-1.jpg` (1200x800) in
`site/assets/shots/` and its caption in the entry's `screenshots`.

## Ids

A plugin's id is also its folder name, and Jason allows `^[a-z][a-z0-9-]{1,63}$`. The ids of our own plugins (`reply`, `ntfy`,
`slack` and the rest listed as ready) are reserved, and so is the id of any Coming soon entry. A community id starts with its author's GitHub name:
`<author>-<name>`, for example `yourname-hubspot`.

## Submitting a plugin

1. Open **Submit a plugin** under Issues and fill in the repository, the folder, a category and one to three tags.
2. `validate-submission` reads the package at one exact commit and answers in the issue: the repository is public,
   the commit is on its default branch or is the commit of one of the 100 tags GitHub lists first, `plugin.yaml` (at
   most 64 KiB), `README.md` and `LICENSE` are there, `README.md` and `CHANGELOG.md` are at most 128 KiB each, the
   manifest is valid, the id is free and carries the author's name. The issue's text has to be the form's own, as
   GitHub shows it: HTML markup of any kind (a comment, a tag, `<?`, `<!`), a code fence, a link reference
   definition, a heading the form does not have (the form's labels exactly, written `### Label`) and a field given
   twice are refused.
   It keeps one comment in the issue and edits it on every run: when the issue is edited or reopened, and when the
   issue's author or a maintainer comments `/recheck`. A run first sets that comment to "checking" and takes the
   `checked` label off, in a job of its own that runs one at a time per issue and that nothing from another issue
   cancels. The check itself runs one at a time per account, across all of its issues; a newer run cancels the older
   one. A check answers only if the issue still reads as the text it checked: an edit made while it ran has its own
   run, which marked the comment "checking" after the edit. So a run that stops early never leaves an earlier pass
   standing. A run reads one page of the issue's comments, and tags only when the default branch does not hold the
   commit.
3. A maintainer approves (below). `approve-submission` checks the package once more at the commit the maintainer
   typed and opens a pull request that adds exactly that commit to `registry.json`.
4. Merging the pull request deploys the site. A new version goes the same way with a new commit.

Labels the workflows set: `submission` (by the submit and update forms), `removal` (by the remove form), `checked`,
`needs-changes`, `approved`. They have to exist in the repository before the first issue; no workflow creates them.

### Approving a submission (maintainers)

Only a comment approves; a label does not. Text in the issue and in the check's comment comes from the submitter, so
the commit to list is the one you type, never one read from a comment.

1. Read the check's comment: the repository, the folder and the commit it checked.
2. Read the package itself at that commit, in that repository and folder: `main.js` and its modules, what
   `plugin.yaml` asks for, the README.
3. Comment `/approve <commit>` with the full 40-character commit id you read, and nothing else on the line.
4. The workflow asks GitHub whether you have write access to this repository (your role, not what the comment says),
   reads the issue's form as it is at that moment, and checks the package again at the commit you typed. If anything
   fails it refuses in a comment and lists nothing. Its answer names the plugin, the repository and the folder it
   listed.
5. The listing pull request names the repository, the folder, the commit and the digest. The repository and the
   folder come from the issue's form, which its author can edit, so compare all four with what you read before you
   merge it.

A submitter who pushes a later commit edits the issue's Commit field; the check runs again, and that commit needs its
own `/approve`.

### Removing a plugin (maintainers)

An author takes their plugin out with **Remove my plugin** under Issues, which names the plugin id. Only the owner of
the repository the catalog lists for that id may ask: the account that owns it, or a public member of the organisation
that owns it. The owner is the one GitHub's API names for the repository now, never the name in the listed URL: GitHub
frees a renamed account's old name for anyone to claim and keeps redirecting the old URL. The asker is the issue's
author as GitHub names them, never text in the issue. (GitHub does not tell a workflow's token who has write access to
another repository, so ownership is what can be checked.) The official plugins are not removed through the form.
A private member of the owning organisation is not seen by the check; the refusal tells them to make the membership
public, or to say so in the issue, and then a maintainer checks by hand and removes the entry with a pull request of
their own.

1. The check answers in the issue, under the same one comment: the id, the repository, the folder and the listed
   commit, and whether the asker is the owning account or a public member of the owning organisation; or why the
   request is refused.
2. Comment `/approve <plugin id>` with the id the issue names, and nothing else on the line.
3. The workflow asks GitHub whether you have write access to this repository, reads the issue's form as it is at that
   moment, refuses an id that is not the one the issue names, and checks again that the catalog lists that id as
   installable and that the issue's author owns its repository, or is a public member of the organisation that owns
   it, as GitHub names the owner then. If anything fails it refuses in a comment and changes nothing.
4. The pull request takes the entry, and its place among the featured, out of `registry.json`. Merging it deploys the
   site without the plugin. Copies people already installed stay where they are.

### Not yet seen working: watch the first submission (maintainers)

The submission and removal workflows are tested offline, but four of their parts have never run against GitHub for
real. Watch them on the first real submission and the first real removal request:

1. The token the approval uses opens the listing pull request: the CI App's installation token has the rights the
   workflow asks for.
2. The workflow's own token can read whether the commenter has write access to this repository, and whether the
   author is a public member of the organisation that owns their repository.
3. The per-account concurrency group lets one check run at a time for one author, and checks for different authors
   run side by side.
4. The issue body the event carries is the one GitHub's API returns. If they differ, the check never moves past
   "checking"; edit the issue once or comment `/recheck`, and look at the run's log.

## What a listing means

A Coming soon entry is a plan of the Reply team, not a plugin: there is nothing to install yet. The catalog checks
listings, not plugin security. A plugin that is not ours is third-party code: a maintainer read the package at the
pinned commit before it was listed, and nobody audited it. Every plugin page shows what the plugin asks for (hosts, programs,
environment variables, Runtime API families, folders, journal kinds), and Jason gives a plugin nothing a person did not
grant.

## Deploy

`deploy.yml` builds the catalog and publishes `site/` to GitHub Pages on every push to `main` and once a day, which is
what refreshes stars and last-push dates. It runs once the repository variable `DEPLOY_PAGES` is `true` and Pages is
set to deploy from GitHub Actions. Set the repository variable `CATALOG_BASE_URL` when the site has its own
domain; it is the address written into `llms.txt`. The site's own address is written once, as `CATALOG_BASE_URL` in
`scripts/lib/catalog.mjs`, which the builder takes when neither `--base-url` nor that variable says another; pages link
with relative paths.

The structure follows [plugins.omarchy.org](https://plugins.omarchy.org)
([omacom/omarchy-plugin-marketplace](https://github.com/omacom/omarchy-plugin-marketplace), MIT). The code, the design
and the texts here are our own.

## License

MIT. Each listed plugin has its own license.
