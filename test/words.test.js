// What the site, the docs and the agent-facing files say matches what Jason 0.54.0 does, and the catalog's address is
// written once. These read the files of the tree, so a page that shows a verb Jason does not have fails here.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CATALOG_BASE_URL, llmsTxt } from "../scripts/lib/catalog.mjs";

const root = new URL("..", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const text = (path) => read(path);

// Every file that says something to a reader about plugins: the pages, the scripts of the pages, the guides, the
// agent-facing text, the entries' own prompts and the builder's wording of them.
const WORDS = tracked.filter((path) =>
  /^site\/[a-z-]+\.(html|txt)$/.test(path) || /^site\/assets\/js\//.test(path) || /^site\/plugins\/.+\.json$/.test(path)
  || /^docs\/.+\.md$/.test(path) || path === "README.md" || /^templates\/.+\.md$/.test(path) || path === "scripts/lib/catalog.mjs");

// The `jason plugin` verbs Jason 0.54.0 has.
const OURS = ["reply", "journal-forwarder", "ntfy", "slack", "telegram", "discord", "pushover", "teams", "resend-email", "hubspot", "pipedrive", "hunter", "attio", "notion", "people-data-labs", "matrix", "salesforce", "apollo", "gmail"];
const VERBS = ["search", "info", "install", "list", "grant", "revoke", "reload", "validate", "new", "submit", "update", "remove", "set-config", "unset-config"];

test("no page, guide or prompt shows a `jason plugin` verb that 0.54.0 does not have", () => {
  for (const path of WORDS) {
    for (const [, verb] of text(path).matchAll(/jason plugin ([a-z][a-z-]*)/g)) assert.ok(VERBS.includes(verb), `${path}: jason plugin ${verb}`);
  }
});

test("nothing shows an install from an address, an install of an outside package or a command that is not built", () => {
  for (const path of WORDS) {
    const body = text(path);
    assert.ok(!/jason plugin install\s+(https?:|git@|<git-url>|<url>)/i.test(body), `${path}: install from an address`);
    // `install` places the nineteen packages a release publishes; any id written after it is one of them, or the <id> placeholder.
    for (const [, , id] of body.matchAll(/jason plugin install\s+(--?[a-z-]+\s+)?([^\s`"')<\\]+|<id>)/g)) {
      assert.ok(OURS.includes(id) || id === "<id>" || id.startsWith("-") || id.startsWith("${"), `${path}: jason plugin install ${id}`);
    }
    assert.ok(!/fieldnote/i.test(body), `${path}: an invented author`);
    assert.ok(!/# planned|\*planned\*/.test(body), `${path}: a command marked planned`);
    assert.ok(!/community-built/i.test(body), `${path}: community-built`);
  }
});

test("the temporary address is gone and the real one is written once, in the builder", () => {
  const address = new URL(CATALOG_BASE_URL).host;
  assert.equal(address, ["plugins", "jasonharness", "ai"].join("."));
  const holders = tracked.filter((path) => !/\.(jpg|woff2)$/.test(path) && read(path).includes(address));
  // llms.txt is written by the builder from that one setting; no page, guide or script holds a copy.
  assert.deepEqual(holders.sort(), ["scripts/lib/catalog.mjs", "site/llms.txt"]);
  for (const path of tracked.filter((p) => !/\.(jpg|woff2)$/.test(p) && p !== "test/words.test.js")) {
    assert.ok(!/ts\.net|tailscale|tailnet|\b100\.\d+\.\d+\.\d+\b/i.test(read(path)), `${path}: a private address`);
  }
});

test("llms.txt is what the builder writes from the catalog", () => {
  assert.equal(read("site/llms.txt"), llmsTxt(JSON.parse(read("site/catalog.json")), CATALOG_BASE_URL));
});

test("the authors' guide gives three paths, add, update and remove, and says what a maintainer approves", () => {
  const page = read("site/publish.html").replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
  for (const title of ["Add a plugin", "Update a listing", "Remove your plugin"]) assert.ok(page.includes(title), title);
  assert.ok(page.includes("After the check passes, a maintainer reads your package at the exact commit the check names and lists only that commit; to list a later one, put its full id in the issue's Commit field so it is checked and approved again."));
  assert.match(page, /Copies already installed stay where they are/);
});

test("the home page's lede claims no community plugins and its terminal shows a ready plugin of ours", () => {
  const home = read("site/index.html");
  assert.ok(!/community-built|community plugins/i.test(home));
  const term = home.slice(home.indexOf('<figure class="term"'), home.indexOf("</figure>"));
  const catalog = JSON.parse(read("site/catalog.json"));
  const ready = catalog.plugins.filter((p) => p.availability === "installable").map((p) => p.id);
  const [, shown] = /jason plugin install ([a-z-]+)/.exec(term) ?? [];
  assert.ok(ready.includes(shown), `the terminal installs ${shown}`);
  assert.match(term, new RegExp(`jason plugin search`));
});

test("what a guide says to a person who wants an outside author's plugin is that no command installs it yet", () => {
  for (const path of ["site/install.html", "docs/installing-plugins.md"]) {
    const body = text(path).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    assert.match(body, /not one of ours|not ours/i, path);
    assert.match(body, /read (the package|it)/i, path);
  }
});

test("the store front offers no sort that promises stars, and the skeletons are the ones jason plugin new writes", () => {
  const home = read("site/index.html");
  const sort = home.slice(home.indexOf('<select id="sort">'), home.indexOf("</select>", home.indexOf('<select id="sort">')));
  assert.ok(sort.includes('value="added"') && !/star/i.test(sort), "the sort offers no stars");
  const sorts = read("site/assets/js/catalog.js");
  assert.ok(!/^\s+stars:/m.test(sorts.slice(0, sorts.indexOf("const SOURCES"))), "no sort named for stars");
  const guide = read("site/publish.html").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.ok(!/filled-in form/.test(guide), "submit opens the form's address; the person fills it in");
  assert.match(guide, /opens the (submission|update) form|opens the form/);
  // The subscriber answers under the line's kind with an envelope and nothing beside it; the provider answers its list in the contract's shape.
  const subscriber = read("templates/subscriber/main.js");
  assert.ok(!/"subscription\.handle"/.test(subscriber) && /input\.line\.kind/.test(subscriber) && /envelope: input\.envelope/.test(subscriber));
  assert.match(read("templates/provider/main.js"), /has_more/);
  assert.match(read("templates/README.md"), /here `sender\.list`(?! and)/);
});
