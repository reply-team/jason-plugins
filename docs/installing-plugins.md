# Installing and managing plugins

How a person, or their AI agent, works with the plugins of the catalog. Everything here is in Jason 0.52.4.

## Find one

```sh
jason plugin search                    # every entry of the catalog
jason plugin search telegram           # the entries every word occurs in
jason plugin info telegram             # one entry whole: its state, version, digest, author, what it asks for
```

`search` reads the catalog's `catalog.json`. The words are matched on your machine and are never sent anywhere. An entry
is **ready** (it has a package) or **Coming soon** (the Reply team plans it and has not written it: no package, version
or digest, and `install` cannot place it).

Or browse the catalog site. Every plugin page shows the same facts.

## Install it

```sh
jason plugin install telegram          # a plugin of ours
```

`install` places the plugins the Reply team publishes with a Jason release: `reply`, `journal-forwarder`, `ntfy`,
`slack` and `telegram`. It takes the package of the release you run. The catalog can run ahead of a release: when it
lists a ready plugin of ours that your release does not publish, `jason update check` says whether a newer release does.
Any other id is refused, and the refusal points at `jason plugin info <id>`.

What `install` does:

1. Downloads the package file the release names, from that release's own directory.
2. Checks the file against the release's `checksums.txt`.
3. Unpacks it and compares the package's content digest with the one the release records. A different digest places
   nothing.
4. Moves the package whole to `~/.jason/plugins/<id>`. A different package already there is kept unless `--replace`
   says otherwise.
5. Asks the runtime to reload. With `--human` it says what the plugin asks for and prints the `grant` command for each
   item. It grants nothing.

## Grant what it asks for

A new plugin is given nothing. Grant each item yourself, and only the ones you agree with:

```sh
jason plugin grant telegram --http api.telegram.org --actor human:<Name>
jason plugin grant telegram --env TELEGRAM_BOT_TOKEN --actor human:<Name>
jason plugin grant journal-forwarder --subscription inbound_reply_observed --actor human:<Name>
jason plugin revoke telegram --http api.telegram.org --actor human:<Name>
```

A secret is yours to set, as the environment variable the plugin names. It is never written into a package or pasted
into a chat.

## Put it to work

- **A provider** is reached through a route: `jason route set` names the plugin for a campaign and an operation.
- **A notification plugin** is named in the `Notifications` settings.
- **A subscriber** receives the journal kinds you granted it.

## Check and update

```sh
jason plugin list                       # the installed plugins with their digests; compare with the plugin's page
jason update check                      # whether a newer Jason is out, and which installed packages of ours it replaces
jason update apply                      # updates Jason and replaces exactly those packages
```

`jason update apply` leaves every other package as it is.

## A plugin that is not ours

A plugin written by someone else is not one of ours, and no command of this release installs it: `install` places only
what a Jason release publishes. If you decide to use one, read the package first (`plugin.yaml` says what it asks for,
and `main.js` is everything it runs), then place it by hand and check it as a reload would:

```sh
git clone https://github.com/<owner>/<repo> jason-plugin-src
git -C jason-plugin-src checkout <commit>
jason plugin validate jason-plugin-src/<path>
cp -R jason-plugin-src/<path> ~/.jason/plugins/<id>
jason plugin reload --reason "installed <id>"
jason plugin list                       # the digest must equal the one on the plugin's page
```

On Windows the plugins folder is `%USERPROFILE%\.jason\plugins`. `validate` loads nothing.

## With an AI agent

Ask in your own words: "is there a Jason plugin for Telegram?" The agent searches the catalog with
`jason plugin search`, shows you what the plugin asks for, installs a ready plugin of ours after your yes, and grants
only what you confirm. A Coming soon plugin it names as planned and does not try to install. Each ready plugin's page has
a **Copy prompt for your AI** button with exactly that request.

## What a listing means

A plugin that is not ours is third-party code. After the check passes, a maintainer reads the package at the exact
commit the check names and lists only that commit; that is not a security audit. Read what a plugin asks for before you
grant it.
