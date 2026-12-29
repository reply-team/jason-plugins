// Turns one registry entry and the bytes of its package into the entry the catalog publishes.
import { packageDigest } from "./digest.mjs";
import { catalogIdProblems, readManifest } from "./manifest.mjs";
import { renderMarkdown } from "./markdown.mjs";
import { cleanPath, parseRepo } from "./source.mjs";

export const SCHEMA_VERSION = 2;
// THE ONE PLACE the site's address is written. The builder takes it unless --base-url or CATALOG_BASE_URL says another;
// llms.txt is written from it, and every page links with a relative path.
export const CATALOG_BASE_URL = "https://plugins.jasonharness.ai/";
// THE FIELD that says whether an entry can be installed. "installable": a package at a pinned commit, with a version,
// a digest and an install command. "coming-soon": a plugin the Reply team plans and has not written; it has no
// package, so every field in PACKAGE_FIELDS is null. A reader installs an entry only when this is "installable".
export const AVAILABILITY = ["installable", "coming-soon"];
export const PACKAGE_FIELDS = ["version", "repo", "path", "commit", "digest", "contracts", "capabilities", "installCommand", "license", "stars", "addedAt", "repositoryUpdatedAt", "verificationStatus", "url"];
// The author of every official entry, the ones in the Jason repository and the ones that are coming.
export const OFFICIAL_AUTHOR = "reply-team";
const KINDS = ["provider", "notification", "subscriber"];
// A README and a CHANGELOG are rendered into every plugin page, so an outside author's are held to this size before
// they are read. The Reply team's own come through the merge gate as code does, and are not held to it.
export const MAX_DOCUMENT_BYTES = 128 * 1024;
const CONTRACTS = "https://github.com/reply-team/jason-ai/blob/main/docs/contracts";
export const LINKS = {
  operation: `${CONTRACTS}/operations/{operation}.md`,
  notification: `${CONTRACTS}/notifications/notification.send.md`,
  subscription: `${CONTRACTS}/subscriptions/subscription.handle.md`,
  authoring: "https://github.com/reply-team/jason-ai/blob/main/docs/plugins.md",
};

// A registry entry is installable unless it says "availability": "coming-soon". A Coming soon entry names the plugin
// itself (name, description, kind) and names no package: no repo, commit, path or date.
export function validateRegistryEntry(entry, categories) {
  const problems = [];
  const add = (path, message) => problems.push({ path, code: "registry_invalid", message });
  const soon = entry.availability === "coming-soon";
  if (typeof entry.id !== "string") add("id", "an id is required");
  if (entry.availability !== undefined && !AVAILABILITY.includes(entry.availability)) add("availability", `absent, or one of: ${AVAILABILITY.join(", ")}`);
  if (soon) {
    if (typeof entry.name !== "string" || !entry.name.trim()) add("name", "a Coming soon entry names the plugin");
    if (typeof entry.description !== "string" || !entry.description.trim()) add("description", "a Coming soon entry says what the plugin is for");
    if (!KINDS.includes(entry.kind)) add("kind", `one of: ${KINDS.join(", ")}`);
    if (entry.repo !== undefined) add("repo", "a Coming soon entry has no package");
    if (entry.commit !== undefined) add("commit", "a Coming soon entry has no package");
    if (entry.path !== undefined) add("path", "a Coming soon entry has no package");
    if (entry.sourceType !== "official") add("sourceType", "a Coming soon entry is the Reply team's: official");
  } else {
    try { parseRepo(entry.repo); } catch (e) { add("repo", e.message); }
    if (!/^[0-9a-f]{40}$/.test(entry.commit ?? "")) add("commit", "a full 40-character commit id");
    try { cleanPath(entry.path); } catch (e) { add("path", e.message); }
    // Our own entries may word the catalog's line themselves; an outside author's says what its package says.
    if (entry.description !== undefined && (entry.sourceType !== "official" || typeof entry.description !== "string" || !entry.description.trim())) add("description", "absent, or the text of our own entry");
  }
  if (!categories.includes(entry.category)) add("category", `one of: ${categories.join(", ")}`);
  if (!Array.isArray(entry.tags) || entry.tags.length < 1 || entry.tags.length > 3 || entry.tags.some((t) => !/^[a-z0-9][a-z0-9-]{0,23}$/.test(t))) add("tags", "1 to 3 lower-case tags");
  if (!soon && !["official", "community"].includes(entry.sourceType)) add("sourceType", "official or community");
  if (!soon && Number.isNaN(Date.parse(entry.addedAt ?? ""))) add("addedAt", "an ISO date");
  return problems;
}

// `command` is the one line a person runs, and only for a plugin of ours: a release of Jason places the packages it
// publishes and refuses any other id, so an outside author's entry has no command (null). `unix` and `windows` are the
// install by hand, which works for any package: the package at the pinned commit, copied into place.
function installCommands(entry, id) {
  if (entry.sourceType === "official") {
    const command = `jason plugin install ${id}`;
    return { command, unix: [command], windows: [command] };
  }
  const command = null;
  const path = cleanPath(entry.path);
  const checkout = entry.commit ? entry.commit : null;
  const reload = `jason plugin reload --reason "installed ${id}"`;
  if (!path) {
    return {
      command,
      unix: [`git clone ${entry.repo} ~/.jason/plugins/${id}`, checkout && `git -C ~/.jason/plugins/${id} checkout ${checkout}`, reload].filter(Boolean),
      windows: [`git clone ${entry.repo} "%USERPROFILE%\\.jason\\plugins\\${id}"`, checkout && `git -C "%USERPROFILE%\\.jason\\plugins\\${id}" checkout ${checkout}`, reload].filter(Boolean),
    };
  }
  const src = `jason-plugin-src-${id}`;
  // The folder is held to safe characters (cleanPath) and quoted as well, in both shells.
  return {
    command,
    unix: [`git clone ${entry.repo} ${src}`, checkout && `git -C ${src} checkout ${checkout}`, `cp -R "${src}/${path}" ~/.jason/plugins/${id}`, reload].filter(Boolean),
    windows: [`git clone ${entry.repo} ${src}`, checkout && `git -C ${src} checkout ${checkout}`, `xcopy /E /I "${src}\\${path.replaceAll("/", "\\")}" "%USERPROFILE%\\.jason\\plugins\\${id}"`, reload].filter(Boolean),
  };
}

function grantCommands(id, caps) {
  const actor = "--actor human:<Name>";
  return [
    ...caps.http.map((h) => `jason plugin grant ${id} --http ${h} ${actor}`),
    ...caps.exec.map((p) => `jason plugin grant ${id} --exec ${p.name} ${actor}`),
    ...caps.env.map((v) => `jason plugin grant ${id} --env ${v} ${actor}`),
    ...caps.api.map((f) => `jason plugin grant ${id} --api "${f}" ${actor}`),
    ...(caps.files ? [`jason plugin grant ${id} --files <directory> ${actor}`] : []),
    ...caps.subscriptions.map((k) => `jason plugin grant ${id} --subscription ${k} ${actor}`),
  ];
}

// files: Map<relative path, Buffer>; facts: { stars, repositoryUpdatedAt, license }
// assets: { icon: path or null, screenshots: [{ src, caption }] }, the pictures the site holds for this plugin
export function buildPlugin(entry, files, facts, assets = { icon: null, screenshots: [] }) {
  const problems = [];
  const manifestBytes = files.get("plugin.yaml");
  if (!manifestBytes) return { plugin: null, detail: null, problems: [{ path: "plugin.yaml", code: "manifest_missing", message: `no plugin.yaml under ${entry.path || "the repository root"}` }] };
  const { manifest, problems: manifestProblems } = readManifest(manifestBytes.toString("utf8"));
  problems.push(...manifestProblems);
  if (!manifest || manifestProblems.length) return { plugin: null, detail: null, problems };
  if (manifest.id !== entry.id) problems.push({ path: "id", code: "id_mismatch", message: `the registry says ${entry.id}, the manifest says ${manifest.id}` });
  const owner = parseRepo(entry.repo).owner;
  problems.push(...catalogIdProblems(manifest.id, entry.sourceType, owner));
  const readmeName = [...files.keys()].find((p) => /^readme\.md$/i.test(p));
  if (!readmeName) problems.push({ path: "README.md", code: "readme_missing", message: "a package ships a README.md" });
  const changelogName = [...files.keys()].find((p) => /^changelog\.md$/i.test(p));
  for (const name of entry.sourceType === "official" ? [] : [readmeName, changelogName]) {
    if (name && files.get(name).length > MAX_DOCUMENT_BYTES) problems.push({ path: name, code: "document_too_large", message: `at most ${MAX_DOCUMENT_BYTES / 1024} KiB` });
  }
  if (problems.length) return { plugin: null, detail: null, problems };

  const path = cleanPath(entry.path);
  const ref = entry.commit ?? "main";
  const tree = `${entry.repo}/tree/${ref}${path ? "/" + path : ""}`;
  const blob = `${entry.repo}/blob/${ref}${path ? "/" + path : ""}/`;
  const caps = manifest.capabilities;
  const install = installCommands(entry, manifest.id);
  const plugin = {
    id: manifest.id,
    name: manifest.name,
    description: entry.description ?? manifest.description,
    author: owner,
    version: manifest.version,
    kind: manifest.kind,
    sourceType: entry.sourceType,
    availability: "installable",
    category: entry.category,
    tags: entry.tags,
    repo: entry.repo,
    path,
    commit: entry.commit,
    digest: packageDigest(files),
    contracts: { protocol: manifest.contracts.protocol, operations: manifest.contracts.operations },
    operations: manifest.operations,
    capabilities: {
      http: caps.http,
      httpAnyGrantedHost: caps.httpAnyGrantedHost,
      exec: caps.exec.map((p) => p.name),
      env: caps.env,
      api: caps.api,
      files: caps.files,
      subscriptions: caps.subscriptions,
    },
    installCommand: install.command,
    license: facts.license ?? null,
    // An official plugin is marked Official in place of a star count: the stars of the Jason repository say nothing
    // about one plugin in it. An outside author's entry keeps its repository's stars.
    stars: entry.sourceType === "official" ? null : facts.stars ?? 0,
    addedAt: new Date(entry.addedAt).toISOString(),
    repositoryUpdatedAt: facts.repositoryUpdatedAt ?? null,
    verificationStatus: entry.sourceType === "official" || entry.verified === true ? "verified" : "unverified",
    url: tree,
    icon: assets.icon,
    screenshots: assets.screenshots,
  };
  const detail = {
    ...plugin,
    homepage: manifest.homepage,
    install,
    grantCommands: grantCommands(manifest.id, caps),
    aiPrompt: entry.sourceType === "official"
      ? `Run "jason plugin info ${manifest.id}" and show me what the plugin asks for. After I say yes, run "jason plugin install ${manifest.id}", then grant only what I confirm.`
      : `Run "jason plugin info ${manifest.id}" and show me what the plugin asks for and who wrote it: it is an outside author's plugin from ${entry.repo}${path ? ` (folder ${path})` : ""}, not one of Jason's own, and no jason command installs it in this release. Do not copy anything into my plugins folder until I have read the package at commit ${entry.commit} and said yes; then place it by hand, check that "jason plugin list" reports the digest ${packageDigest(files)}, and grant only what I confirm.`,
    execRequirements: caps.exec,
    binding: manifest.binding,
    readmeHtml: renderMarkdown(files.get(readmeName).toString("utf8"), { baseUrl: blob }),
    changelogHtml: changelogName ? renderMarkdown(files.get(changelogName).toString("utf8"), { baseUrl: blob }) : null,
  };
  return { plugin, detail, problems };
}

// A Coming soon entry: what the plugin will be for, by the Reply team, and nothing that a package would give.
export function buildComingSoon(entry, assets = { icon: null, screenshots: [] }) {
  const none = Object.fromEntries(PACKAGE_FIELDS.map((field) => [field, null]));
  const plugin = {
    id: entry.id,
    name: entry.name.trim(),
    description: entry.description.trim(),
    author: OFFICIAL_AUTHOR,
    version: null,
    kind: entry.kind,
    sourceType: entry.sourceType,
    availability: "coming-soon",
    category: entry.category,
    tags: entry.tags,
    ...none,
    operations: [],
    icon: assets.icon,
    screenshots: assets.screenshots,
  };
  const ordered = Object.fromEntries(["id", "name", "description", "author", "version", "kind", "sourceType", "availability", "category", "tags", "repo", "path", "commit", "digest", "contracts", "operations", "capabilities", "installCommand", "license", "stars", "addedAt", "repositoryUpdatedAt", "verificationStatus", "url", "icon", "screenshots"].map((k) => [k, plugin[k]]));
  const detail = {
    ...ordered, homepage: null, install: null, grantCommands: [], aiPrompt: null, execRequirements: [], binding: null, readmeHtml: null, changelogHtml: null,
  };
  return { plugin: ordered, detail, problems: [] };
}

// Installable entries first; among the rest, the given order.
export const installableFirst = (a, b) => (a.availability === "coming-soon") - (b.availability === "coming-soon");

export function related(plugin, all, count = 4) {
  const score = (other) => (other.category === plugin.category ? 4 : 0) + (other.kind === plugin.kind ? 1 : 0) + other.tags.filter((t) => plugin.tags.includes(t)).length * 2;
  return all.filter((o) => o.id !== plugin.id).map((o) => [score(o), o]).filter(([s]) => s > 0)
    .sort((a, b) => b[0] - a[0] || installableFirst(a[1], b[1]) || (b[1].stars ?? -1) - (a[1].stars ?? -1) || a[1].id.localeCompare(b[1].id)).slice(0, count).map(([, o]) => o.id);
}

export function llmsTxt(catalog, baseUrl) {
  const b = baseUrl.replace(/\/$/, "");
  const soon = catalog.counts.comingSoon;
  return `# Jason plugins

> The public catalog of plugins for Jason (${catalog.runtime}), the open-source AI SDR by Reply.io. A plugin is a JavaScript package that performs Jason's canonical operations against a vendor tool, delivers notifications, or receives journal lines. This catalog lists ${catalog.plugins.length} plugins: ${catalog.counts.installable} ready${soon ? ` and ${soon} coming soon` : ""}.

## Machine-readable catalog

- [catalog.json](${b}/catalog.json): every plugin, schema version ${catalog.schemaVersion}. Fields: id, name, description, author, version, kind (provider, notification, subscriber), sourceType (official, community), availability (installable, coming-soon), category, tags, repo, path, commit, digest, contracts, operations, capabilities, installCommand, license, stars, addedAt, repositoryUpdatedAt, verificationStatus, url, icon, screenshots.
- ${b}/plugins/<id>.json: one plugin, with its README as HTML, the install steps, and the grant commands generated from its capabilities.

## Finding and installing a plugin

- \`jason plugin search [<words>]\` lists the catalog, every entry with no words, and with words the entries they match; the words are matched on the person's machine and never sent. \`jason plugin info <id>\` shows one entry and its state.
- \`jason plugin install <id>\` places a ready plugin of the Reply team's that the Jason release being run publishes, and checks its content digest. Any other id is refused, and the refusal points at \`jason plugin info <id>\`.
${soon ? "- An entry with \"availability\": \"coming-soon\" cannot be installed: it is a plugin the Reply team plans and has not written, with no package, version, digest or install command. Say so; do not offer to install it.\n" : ""}- No command in this release installs a plugin that someone else wrote. It is not ours: show the person what it asks for and who wrote it, and place it by hand (copy the package at the pinned commit to ~/.jason/plugins/<id>, then \`jason plugin reload --reason "installed <id>"\`) only after the person has read the package and said yes.
- A new plugin is given nothing. Show the person the capabilities it requests, and run \`jason plugin grant\` only for what they confirm.
- Check an installed copy against the catalog: \`jason plugin list\` reports the package digest.

## Trust

- The plugins of the Reply team ("sourceType": "official") are ours. A plugin by an outside author is third-party code and is not ours: after the check passes, a maintainer reads the package at the exact commit the check names and lists only that commit. That is not a security audit; read what it asks for before you grant it.

## Writing and submitting a plugin

- \`jason plugin new <id> [--kind provider|notification|subscriber]\` writes a skeleton that passes the check, \`jason plugin validate <dir>\` checks a package folder as a reload would and loads nothing, and \`jason plugin submit <dir>\` validates, then opens the catalog's submit form, or its update form when the catalog already lists that id from that repository. It sends nothing.
- [Author's guide](${LINKS.authoring})
- [Install and manage plugins](${b}/install.html)
- [Build and publish](${b}/publish.html)
- [Submit a plugin](${catalog.marketplace}/issues/new?template=submit-plugin.yml)

## Plugins

${catalog.plugins.map((p) => `- [${p.name}](${b}/plugin.html?id=${p.id}) (${p.id}, ${p.kind}, ${p.availability === "coming-soon" ? "coming soon" : p.sourceType}): ${p.description}`).join("\n")}
`;
}
