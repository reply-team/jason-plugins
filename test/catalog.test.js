import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AVAILABILITY, buildComingSoon, buildPlugin, llmsTxt, MAX_DOCUMENT_BYTES, PACKAGE_FIELDS, related, validateRegistryEntry } from "../scripts/lib/catalog.mjs";
import { renderMarkdown } from "../scripts/lib/markdown.mjs";
import { packageGone, readDirectory, workflowWarning } from "../scripts/lib/source.mjs";

const root = new URL("..", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const registry = read("registry.json");
const catalog = read("site/catalog.json");
const ntfyFiles = () => readDirectory(fileURLToPath(new URL("test/fixtures/ntfy", root)));
const ntfyEntry = { id: "ntfy", repo: "https://github.com/reply-team/jason-ai", commit: "7b4b5898964e3f3283329c8b8ee5a901c4967305", path: "plugins/ntfy", category: "Notifications", tags: ["push"], sourceType: "official", addedAt: "2026-10-02T05:47:58Z" };
const facts = { license: "MIT", stars: 7, repositoryUpdatedAt: "2026-12-01T00:00:00Z" };

const STRING = (v) => typeof v === "string" && v.length > 0;
const LIST = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
const SHAPE = {
  id: (v) => /^[a-z][a-z0-9-]{1,63}$/.test(v), name: STRING, description: STRING, author: STRING,
  version: (v) => /^\d+\.\d+\.\d+/.test(v), kind: (v) => ["provider", "notification", "subscriber"].includes(v),
  sourceType: (v) => ["official", "community"].includes(v), availability: (v) => ["installable", "coming-soon"].includes(v),
  category: (v) => catalog.categories.includes(v),
  tags: (v) => LIST(v) && v.length >= 1 && v.length <= 3, repo: (v) => v.startsWith("https://github.com/"),
  path: (v) => typeof v === "string", commit: (v) => v === null || /^[0-9a-f]{40}$/.test(v),
  digest: (v) => /^sha256:[0-9a-f]{64}$/.test(v),
  contracts: (v) => Array.isArray(v.protocol) && v.protocol.includes(1) && Array.isArray(v.operations),
  operations: LIST,
  capabilities: (v) => LIST(v.http) && LIST(v.exec) && LIST(v.env) && LIST(v.api) && LIST(v.subscriptions) && typeof v.files === "boolean" && typeof v.httpAnyGrantedHost === "boolean",
  installCommand: (v) => v === null || STRING(v), license: (v) => v === null || STRING(v), stars: (v) => v === null || Number.isInteger(v),
  addedAt: (v) => !Number.isNaN(Date.parse(v)), repositoryUpdatedAt: (v) => v === null || !Number.isNaN(Date.parse(v)),
  verificationStatus: (v) => ["verified", "unverified"].includes(v), url: STRING,
  icon: (v) => v === null || /^assets\/icons\/[a-z0-9-]+\.svg$/.test(v),
  screenshots: (v) => Array.isArray(v) && v.every((s) => /^assets\/shots\/[a-z0-9-]+\.jpg$/.test(s.src) && STRING(s.caption)),
};

const comingSoon = catalog.plugins.filter((p) => p.availability === "coming-soon");
const installable = catalog.plugins.filter((p) => p.availability === "installable");

test("catalog.json keeps the published schema", () => {
  assert.equal(catalog.schemaVersion, 2, "sample was removed and stars may be null: a new schema version");
  assert.ok(!Number.isNaN(Date.parse(catalog.generatedAt)));
  assert.deepEqual(AVAILABILITY, ["installable", "coming-soon"]);
  assert.deepEqual(catalog.counts, { plugins: catalog.plugins.length, installable: installable.length, comingSoon: comingSoon.length, authors: new Set(catalog.plugins.map((p) => p.author)).size, official: catalog.plugins.filter((p) => p.sourceType === "official").length });
  for (const plugin of catalog.plugins) {
    assert.deepEqual(Object.keys(plugin), Object.keys(SHAPE), `${plugin.id}: the fields and their order`);
    // A Coming soon entry has no package: every field that a package gives is null, and nothing else says so.
    const absent = plugin.availability === "coming-soon" ? PACKAGE_FIELDS : [];
    for (const [field, ok] of Object.entries(SHAPE)) {
      if (absent.includes(field)) assert.equal(plugin[field], null, `${plugin.id}.${field} is null`);
      else assert.ok(ok(plugin[field]), `${plugin.id}.${field} = ${JSON.stringify(plugin[field])}`);
    }
  }
});

test("every entry of ours is ready, and any Coming soon entry is the Reply team's with nothing to install", () => {
  assert.equal(comingSoon.length, 0);
  assert.equal(installable.length + comingSoon.length, catalog.plugins.length);
  assert.ok(!existsSync(new URL("samples", root)), "no placeholder packages");
  for (const p of comingSoon) {
    assert.equal(p.author, "reply-team", p.id);
    assert.equal(p.sourceType, "official", p.id);
    assert.ok(p.name && p.description && p.kind && p.category && p.icon, p.id);
    for (const field of ["installCommand", "version", "digest", "stars", "commit", "repo"]) assert.equal(p[field], null, `${p.id}.${field}`);
    const detail = read(`site/plugins/${p.id}.json`);
    for (const field of ["installCommand", "version", "digest", "stars", "install", "aiPrompt", "readmeHtml", "homepage"]) assert.equal(detail[field], null, `plugins/${p.id}.json ${field}`);
    assert.deepEqual(detail.grantCommands, [], p.id);
  }
  for (const entry of registry.plugins) assert.ok(!("sample" in entry), `${entry.id}: no sample listing is left`);
});

test("a Coming soon entry is built from its registry entry alone", () => {
  const entry = { id: "acme", availability: "coming-soon", name: "Acme", description: "Does a thing.", kind: "provider", category: "CRM", tags: ["crm"], sourceType: "official" };
  const { plugin, detail, problems } = buildComingSoon(entry, { icon: "assets/icons/acme.svg", screenshots: [] });
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(plugin), Object.keys(SHAPE));
  assert.equal(plugin.availability, "coming-soon");
  assert.equal(plugin.author, "reply-team");
  for (const field of PACKAGE_FIELDS) assert.equal(plugin[field], null, field);
  assert.deepEqual(plugin.operations, []);
  assert.equal(detail.install, null);
  assert.equal(detail.aiPrompt, null);
});

test("the catalog lists the registry, each plugin once, with its own file", () => {
  assert.deepEqual(catalog.plugins.map((p) => p.id).sort(), registry.plugins.map((p) => p.id).sort());
  assert.equal(new Set(catalog.plugins.map((p) => p.id)).size, catalog.plugins.length);
  for (const plugin of catalog.plugins) {
    assert.ok(existsSync(new URL(`site/plugins/${plugin.id}.json`, root)), `plugins/${plugin.id}.json`);
    const detail = read(`site/plugins/${plugin.id}.json`);
    assert.equal(detail.digest, plugin.digest);
    if (plugin.availability === "installable") assert.ok(detail.readmeHtml.length > 0 && Array.isArray(detail.install.unix) && Array.isArray(detail.install.windows));
    for (const id of detail.related) assert.ok(catalog.plugins.some((p) => p.id === id));
  }
});

test("the nineteen installable official plugins are verified, installed by id, and carry no star count", () => {
  const official = installable.filter((p) => p.sourceType === "official");
  assert.deepEqual(official.map((p) => p.id).sort(), ["apollo", "attio", "discord", "gmail", "hubspot", "hunter", "journal-forwarder", "matrix", "notion", "ntfy", "people-data-labs", "pipedrive", "pushover", "reply", "resend-email", "salesforce", "slack", "teams", "telegram"]);
  for (const p of official) { assert.equal(p.verificationStatus, "verified"); assert.equal(p.installCommand, `jason plugin install ${p.id}`); assert.equal(p.stars, null); }
});

test("our own entry may say its description in the registry; an outside author's cannot", () => {
  const description = "Says more than the manifest.";
  const { plugin, detail, problems } = buildPlugin({ ...ntfyEntry, description }, ntfyFiles(), facts);
  assert.deepEqual(problems, []);
  assert.equal(plugin.description, description);
  assert.equal(detail.description, description);
  const paths = (entry) => validateRegistryEntry(entry, registry.categories).map((p) => p.path);
  assert.deepEqual(paths({ ...ntfyEntry, description: " " }), ["description"]);
  assert.deepEqual(paths({ ...ntfyEntry, description, sourceType: "community" }), ["description"]);
});

test("an entry is built from the package's own manifest", () => {
  const { plugin, detail, problems } = buildPlugin(ntfyEntry, ntfyFiles(), facts);
  assert.deepEqual(problems, []);
  assert.equal(plugin.version, "1.0.3");
  assert.equal(plugin.digest, "sha256:d50982cc87d84c724eab1ae6bc216daed0d11055b0bd5e4592a88e8870f5d87f");
  assert.deepEqual(plugin.capabilities, { http: ["ntfy.sh"], httpAnyGrantedHost: true, exec: [], env: ["NTFY_TOKEN"], api: [], files: false, subscriptions: [] });
  assert.deepEqual(detail.grantCommands, ["jason plugin grant ntfy --http ntfy.sh --actor human:<Name>", "jason plugin grant ntfy --env NTFY_TOKEN --actor human:<Name>"]);
  assert.equal(plugin.availability, "installable");
  assert.equal(plugin.stars, null, "an official plugin shows Official, not the stars of the Jason repository");
});

test("an outside author's entry keeps its repository's stars", () => {
  const files = ntfyFiles();
  files.set("plugin.yaml", Buffer.from(files.get("plugin.yaml").toString().replace("id: ntfy", "id: someone-ntfy")));
  const { plugin } = buildPlugin({ ...ntfyEntry, id: "someone-ntfy", repo: "https://github.com/someone/jason-ntfy", path: "", sourceType: "community" }, files, facts);
  assert.equal(plugin.stars, 7);
  assert.equal(plugin.verificationStatus, "unverified");
});

test("no command installs an outside author's entry in this release: it carries no install command and its prompt says so", () => {
  const files = ntfyFiles();
  files.set("plugin.yaml", Buffer.from(files.get("plugin.yaml").toString().replace("id: ntfy", "id: someone-ntfy")));
  const entry = { ...ntfyEntry, id: "someone-ntfy", repo: "https://github.com/someone/jason-ntfy", path: "", sourceType: "community" };
  const { plugin, detail } = buildPlugin(entry, files, facts);
  assert.equal(plugin.installCommand, null);
  assert.equal(detail.install.command, null);
  assert.ok(detail.install.unix.length > 0 && detail.install.windows.length > 0, "the steps by hand stay");
  assert.ok(!/jason plugin install/.test(detail.aiPrompt), detail.aiPrompt);
  assert.match(detail.aiPrompt, /jason plugin info someone-ntfy/);
  assert.match(detail.aiPrompt, /not one of Jason's own/);
  const ours = buildPlugin(ntfyEntry, ntfyFiles(), facts);
  assert.equal(ours.plugin.installCommand, "jason plugin install ntfy");
  assert.match(ours.detail.aiPrompt, /jason plugin install ntfy/);
});

test("a community package gets commands that pin the commit, for a root and for a folder", () => {
  const files = ntfyFiles();
  files.set("plugin.yaml", Buffer.from(files.get("plugin.yaml").toString().replace("id: ntfy", "id: someone-ntfy")));
  const entry = { ...ntfyEntry, id: "someone-ntfy", repo: "https://github.com/someone/jason-ntfy", path: "", sourceType: "community" };
  const rootInstall = buildPlugin(entry, files, facts).detail.install;
  assert.equal(rootInstall.command, null);
  assert.deepEqual(rootInstall.unix, ["git clone https://github.com/someone/jason-ntfy ~/.jason/plugins/someone-ntfy", `git -C ~/.jason/plugins/someone-ntfy checkout ${entry.commit}`, 'jason plugin reload --reason "installed someone-ntfy"']);
  assert.match(rootInstall.windows[0], /%USERPROFILE%\\\.jason\\plugins\\someone-ntfy/);
  const folder = buildPlugin({ ...entry, path: "packages/ntfy" }, files, facts).detail.install;
  // The folder is quoted in every printed command, and held to a safe set of characters before that.
  assert.ok(folder.unix.includes('cp -R "jason-plugin-src-someone-ntfy/packages/ntfy" ~/.jason/plugins/someone-ntfy'), folder.unix.join("\n"));
  assert.ok(folder.windows.some((l) => l.startsWith('xcopy /E /I "jason-plugin-src-someone-ntfy\\packages\\ntfy" ')), folder.windows.join("\n"));
  assert.throws(() => buildPlugin({ ...entry, path: "packages/$(id)" }, files, facts), /path/);
});

test("a Runtime API family is quoted in its grant command", () => {
  const files = ntfyFiles();
  files.set("plugin.yaml", Buffer.from(files.get("plugin.yaml").toString().replace("capabilities:\n", "capabilities:\n  api: [read, journal.append]\n")));
  const { detail, problems } = buildPlugin(ntfyEntry, files, facts);
  assert.deepEqual(problems, []);
  assert.deepEqual(detail.grantCommands.filter((c) => c.includes("--api")), [
    'jason plugin grant ntfy --api "read" --actor human:<Name>', 'jason plugin grant ntfy --api "journal.append" --actor human:<Name>']);
});

test("registry paths are held to the same safe characters", () => {
  const paths = (entry) => validateRegistryEntry(entry, registry.categories).map((p) => p.path);
  for (const path of ["a;b", "a b", "$(x)", "a|b"]) assert.deepEqual(paths({ ...ntfyEntry, path }), ["path"], path);
});

// A listed repository that is gone or private is skipped with a warning a maintainer sees; a rate limit is not.
test("only a package GitHub says is gone is skipped, with an annotation", () => {
  const error = (status) => Object.assign(new Error(`GitHub answered ${status}`), { status });
  assert.equal(packageGone(error(404)), true);
  assert.equal(packageGone(error(451)), true);
  for (const status of [401, 403, 429, 500, 502, undefined]) assert.equal(packageGone(error(status)), false, String(status));
  assert.equal(packageGone(new Error("no status")), false);
  assert.equal(workflowWarning("Listing skipped", "acme: GitHub answered 404\nfor 100% of it"),
    "::warning title=Listing skipped::acme: GitHub answered 404%0Afor 100%25 of it");
  assert.equal(workflowWarning("a,b:c", "x"), "::warning title=a%2Cb%3Ac::x");
});

test("a package that does not match its listing is refused", () => {
  const codes = (entry, files = ntfyFiles()) => buildPlugin(entry, files, facts).problems.map((p) => p.code);
  assert.deepEqual(codes({ ...ntfyEntry, id: "slack" }), ["id_mismatch"]);
  assert.deepEqual(codes({ ...ntfyEntry, sourceType: "community" }), ["id_reserved", "id_not_namespaced"]);
  const noReadme = ntfyFiles(); noReadme.delete("README.md");
  assert.deepEqual(codes(ntfyEntry, noReadme), ["readme_missing"]);
  assert.deepEqual(codes(ntfyEntry, new Map()), ["manifest_missing"]);
});

test("registry entries are checked before anything is fetched", () => {
  const paths = (entry) => validateRegistryEntry(entry, registry.categories).map((p) => p.path);
  assert.deepEqual(paths(ntfyEntry), []);
  assert.deepEqual(paths({ ...ntfyEntry, commit: "main" }), ["commit"]);
  assert.deepEqual(paths({ ...ntfyEntry, path: "../x" }), ["path"]);
  assert.deepEqual(paths({ ...ntfyEntry, repo: "https://gitlab.com/a/b" }), ["repo"]);
  assert.deepEqual(paths({ ...ntfyEntry, tags: ["a", "b", "c", "d"], category: "Games" }), ["category", "tags"]);
  for (const entry of registry.plugins) assert.deepEqual(paths(entry), [], entry.id);
  const soon = { id: "acme", availability: "coming-soon", name: "Acme", description: "Does a thing.", kind: "provider", category: "CRM", tags: ["crm"], sourceType: "official" };
  assert.deepEqual(paths(soon), []);
  assert.deepEqual(paths({ ...soon, name: "", kind: "widget" }), ["name", "kind"]);
  assert.deepEqual(paths({ ...soon, commit: "a".repeat(40), repo: "https://github.com/a/b" }), ["repo", "commit"]);
  assert.equal(paths({ ...soon, availability: "soon" })[0], "availability");
});

test("related plugins come from the same category first", () => {
  const slack = catalog.plugins.find((p) => p.id === "slack");
  const ids = related(slack, catalog.plugins);
  assert.equal(ids.length, 4);
  assert.ok(!ids.includes("slack"));
  for (const id of ids) assert.equal(catalog.plugins.find((p) => p.id === id).category, "Notifications");
});

test("llms.txt names every plugin and the catalog file", () => {
  const text = llmsTxt(catalog, "https://example.org/base/");
  assert.match(text, /https:\/\/example\.org\/base\/catalog\.json/);
  for (const p of catalog.plugins) assert.ok(text.includes(`plugin.html?id=${p.id})`), p.id);
  for (const p of comingSoon) assert.ok(text.includes(`(${p.id}, ${p.kind}, coming soon)`), p.id);
  assert.ok(!/sample/i.test(text));
});

test("llms.txt speaks of Coming soon only while an entry is", () => {
  const prose = (c) => llmsTxt(c, "https://example.org/").split("\n").filter((l) => !l.includes("Fields:")).join("\n");
  assert.ok(!/coming.soon/i.test(prose(catalog)), "none is, so nothing is said of one");
  const soon = buildComingSoon({ id: "acme", availability: "coming-soon", name: "Acme", description: "Does a thing.", kind: "provider", category: "CRM", tags: ["crm"], sourceType: "official" }).plugin;
  const text = prose({ ...catalog, plugins: [...catalog.plugins, soon], counts: { ...catalog.counts, comingSoon: 1 } });
  assert.match(text, /ready and 1 coming soon/);
  assert.match(text, /cannot be installed/);
  assert.match(text, /\(acme, provider, coming soon\)/);
});

test("a README cannot bring markup or scripts of its own", () => {
  const html = renderMarkdown([
    "# Title", "", "<script>alert(1)</script> and <img src=x onerror=alert(1)>", "",
    "[ok](https://example.com) [bad](javascript:alert(1)) [data](data:text/html,x) [rel](docs/a.md)", "",
    "`<b>code</b>` **bold**", "", "```html", "<a href=\"javascript:1\">x</a>", "```", "", "| a | b |", "|---|---|", "| <i>1</i> | 2 |",
  ].join("\n"), { baseUrl: "https://github.com/o/r/blob/abc/pkg/" });
  assert.ok(!/<script|<img|<i>|onerror=\w|href="javascript:|href="data:/i.test(html.replace(/&lt;[^&]*&gt;/g, "")), html);
  assert.ok(!/<(script|img|i|b)[\s>]/i.test(html));
  assert.match(html, /<a href="https:\/\/example\.com" rel="noopener noreferrer nofollow">ok<\/a>/);
  assert.match(html, /<a href="https:\/\/github\.com\/o\/r\/blob\/abc\/pkg\/docs\/a\.md"/);
  assert.match(html, /<h2>Title<\/h2>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<table>/);
  for (const p of installable) {
    const detail = read(`site/plugins/${p.id}.json`);
    assert.ok(!/<(script|iframe|img|style|object|embed|form|input)[\s>]| on[a-z]+=|href="(?!https?:|mailto:)/i.test(detail.readmeHtml), p.id);
  }
});

// A README and a CHANGELOG are rendered for every page, so an outside author's are held to 128 KiB before they are
// read. The Reply team's own pass the merge gate as code does, and the Reply plugin's README is larger than that.
test("a community README or CHANGELOG over 128 KiB is refused without being rendered", () => {
  const community = { ...ntfyEntry, id: "someone-ntfy", repo: "https://github.com/someone/jason-ntfy", sourceType: "community" };
  for (const name of ["README.md", "CHANGELOG.md"]) {
    const files = ntfyFiles();
    files.set("plugin.yaml", Buffer.from(files.get("plugin.yaml").toString().replace("id: ntfy", "id: someone-ntfy")));
    files.set(name, Buffer.from("[".repeat(MAX_DOCUMENT_BYTES + 1)));
    const started = Date.now();
    const { plugin, problems } = buildPlugin(community, files, facts);
    assert.ok(Date.now() - started < 1000, `${name}: ${Date.now() - started} ms`);
    assert.equal(plugin, null, name);
    assert.deepEqual(problems.map((p) => `${p.path}:${p.code}`), [`${name}:document_too_large`]);
    assert.deepEqual(buildPlugin(ntfyEntry, ntfyFiles().set(name, Buffer.from("x".repeat(MAX_DOCUMENT_BYTES + 1))), facts).problems, [], `official ${name}`);
  }
  assert.equal(MAX_DOCUMENT_BYTES, 128 * 1024);
});

test("the inline patterns take time in proportion to the text", () => {
  const size = 128 * 1024;
  for (const [name, text] of [
    ["brackets", "[".repeat(size)], ["open labels", "[a".repeat(size / 2)], ["nested labels", "[[a]".repeat(size / 4)], ["open links", "[a](".repeat(size / 4)],
    ["autolinks", "<https://".repeat(size / 9)], ["code ticks", "`a``".repeat(size / 4)], ["stars", "**a*".repeat(size / 4)],
    ["escaped brackets", "\\[".repeat(size / 2)], ["an open label of escaped brackets", "[" + "\\[".repeat(size / 2)],
    ["escaped brackets after each open one", "[\\[\\[\\[".repeat(size / 7)],
  ]) {
    const started = Date.now();
    renderMarkdown(text);
    assert.ok(Date.now() - started < 1000, `${name}: ${Date.now() - started} ms`);
  }
  assert.match(renderMarkdown("[a [b](https://x.example)"), /^<p>\[a <a href="https:\/\/x\.example"[^>]*>b<\/a><\/p>$/);
  assert.match(renderMarkdown("[see [the docs]](https://x.example)"), /<a href="https:\/\/x\.example"[^>]*>see \[the docs\]<\/a>/);
  assert.doesNotMatch(renderMarkdown("\\[a](https://x.example)"), /<a /, "an escaped bracket opens no link");
});

// A link's text is rendered once: code and emphasis inside it keep their markup, and nothing is escaped twice.
test("a link whose text holds code or emphasis shows that text", () => {
  const html = renderMarkdown("see [`events.read`](https://x.example/e) and [**a & b**](https://x.example/a)");
  assert.match(html, /<a href="https:\/\/x\.example\/e"[^>]*><code>events\.read<\/code><\/a>/);
  assert.match(html, /<a href="https:\/\/x\.example\/a"[^>]*><strong>a &amp; b<\/strong><\/a>/);
  assert.doesNotMatch(html, /undefined|&amp;amp;|&lt;strong/);
  assert.match(renderMarkdown("[`x`](javascript:alert)"), /^<p><code>x<\/code><\/p>$/, "a refused link keeps its text");
});

// GitHub answers 403 with "Repository access blocked" and a block reason for a repository blocked for its terms. Any
// other 403 (a rate limit, a secondary rate limit that says it "blocked" a request) is not a package gone.
test("a repository GitHub blocked for its terms is gone; a rate limit is not", () => {
  const error = (status, body) => Object.assign(new Error(`GitHub answered ${status}`), { status, body });
  assert.equal(packageGone(error(403, '{"message":"Repository access blocked","block":{"reason":"tos","created_at":"2026-01-01T00:00:00Z"}}')), true);
  assert.equal(packageGone(error(403, '{"message":"Repository access blocked","block":{"reason":"sensitive_data"}}')), true);
  assert.equal(packageGone(error(403, '{"message":"API rate limit exceeded"}')), false);
  assert.equal(packageGone(error(403, '{"message":"You have exceeded a secondary rate limit and have been temporarily blocked from content creation."}')), false);
  assert.equal(packageGone(error(403, "Access to this resource is blocked")), false, "not GitHub's JSON");
  assert.equal(packageGone(error(403, '{"message":"Repository access blocked"}')), false, "no block reason");
  assert.equal(packageGone(error(403)), false);
});

test("the catalog links the three forms: submit, update and remove", () => {
  const form = (name) => `${registry.marketplace}/issues/new?template=${name}-plugin.yml`;
  assert.deepEqual([catalog.links.submit, catalog.links.update, catalog.links.remove], [form("submit"), form("update"), form("remove")]);
  for (const name of ["submit", "update", "remove"]) assert.ok(existsSync(new URL(`.github/ISSUE_TEMPLATE/${name}-plugin.yml`, root)), name);
  assert.match(readFileSync(new URL("scripts/build-catalog.mjs", root), "utf8"), /remove: `\$\{registry\.marketplace\}\/issues\/new\?template=remove-plugin\.yml`/);
});
