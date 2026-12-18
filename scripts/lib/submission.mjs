// A submission is a GitHub issue made from .github/ISSUE_TEMPLATE/submit-plugin.yml. This module reads the issue's
// text, checks the package it names at one exact commit, and writes the answer a person reads in the issue. An
// approval is a maintainer's `/approve <commit>` comment: the same check, at the commit the maintainer typed.
import { buildPlugin, validateRegistryEntry } from "./catalog.mjs";
import { readManifest } from "./manifest.mjs";
import { cleanPath, packageGone, parseRepo } from "./source.mjs";

// The first line of the one comment the check keeps in an issue, by which the next run finds it to edit it. It carries
// no data: nothing is ever read back from a comment.
export const MARKER = "<!-- jason-plugins:submission -->";
const MAX_ECHO = 300;
const MAX_PROBLEMS = 30;

// Text a submitter controls is shown only as an inline code span on one line: no markdown, link, image, heading,
// HTML or @-mention renders from it. `cell` is the same for a table cell, where a pipe would end the cell.
export function code(text) {
  let s = String(text ?? "").replace(/\s+/g, " ").replace(/`/g, "'").trim();
  if (s.length > MAX_ECHO) s = s.slice(0, MAX_ECHO) + "...";
  return s ? "`" + s + "`" : "(empty)";
}
const cell = (text) => code(text).replace(/\|/g, "\\|");

// GitHub renders an issue form as "### Label\n\nvalue" blocks. What is read has to be what a maintainer sees, so a body
// carries `invalid`, and is refused, when it holds anything GitHub hides or shows other than as written, or a heading
// the form does not write:
// - markup: a `<` that opens a tag, a comment, a processing instruction, a declaration or CDATA;
// - a code fence, a link reference definition, or a setext underline;
// - a heading line other than "### " and one of the form's labels exactly (a look-alike space, another case, another
//   level, an indent or closing hashes render like the real label);
// - a label given twice.
const MARKUP = /<[A-Za-z!?\/]/;
const HIDING_LINE = /^ {0,3}(```|~~~|\[[^\]]*\]:|(=+|-+)[ \t]*$)/;
const HEADING_LINE = /^ {0,3}#{1,6}([ \t]|$)/;
const SUBMISSION_LABELS = ["Repository", "Package path", "Commit", "Category", "Tags", "Before you submit"];
const REMOVAL_LABELS = ["Plugin id", "Why"];

function readSections(body, labels) {
  const fields = Object.create(null);
  let invalid = null;
  const refuse = (why) => { invalid ??= `the issue ${why}; edit it back to the form's own fields`; };
  const text = (body ?? "").replace(/\r\n?/g, "\n");
  if (MARKUP.test(text)) refuse("holds HTML markup, which GitHub hides or shows other than as written");
  let label = null;
  const lines = [];
  const close = () => { if (label !== null) fields[label] = lines.join("\n").trim(); lines.length = 0; };
  for (const line of text.split("\n")) {
    if (HIDING_LINE.test(line)) refuse("holds a code fence, a link reference definition or a heading underline");
    if (!HEADING_LINE.test(line)) { if (label !== null) lines.push(line); continue; }
    const name = line.startsWith("### ") ? line.slice(4) : null;
    if (name === null || !labels.includes(name)) { refuse("has a heading the form does not have"); continue; }
    if (name in fields || name === label) refuse("gives a field twice");
    close();
    label = name;
  }
  close();
  const pick = (name) => { const v = fields[name] ?? ""; return v === "_No response_" ? "" : v; };
  return { pick, invalid };
}

export function parseIssueBody(body) {
  const { pick, invalid } = readSections(body, SUBMISSION_LABELS);
  const path = pick("Package path").replace(/^\/+|\/+$/g, "");
  return {
    repo: pick("Repository").replace(/\.git$/, "").replace(/\/+$/, ""),
    path: path === "." ? "" : path,
    commit: pick("Commit").toLowerCase(),
    category: pick("Category"),
    tags: pick("Tags").split(/[,\s]+/).map((t) => t.trim().toLowerCase()).filter(Boolean),
    ...(invalid ? { invalid } : {}),
  };
}

// io: { repositoryFacts(repo), headCommit(repo, ref), commitReachable(repo, commit, branch), readPackage(repo, commit, path),
//       hasRootFile(repo, commit, name) }
export async function checkSubmission(submission, registry, io, now = new Date()) {
  const problems = [];
  const add = (path, code, message) => problems.push({ path, code, message });
  if (submission.invalid) { add("issue", "issue_body_invalid", submission.invalid); return { ok: false, problems, entry: null, plugin: null }; }
  let slug;
  try { slug = parseRepo(submission.repo).slug; } catch { add("repository", "repository_invalid", "a public https://github.com/<owner>/<name> URL"); }
  try { cleanPath(submission.path); } catch (e) { add("package path", "path_invalid", e.message); }
  if (submission.commit && !/^[0-9a-f]{40}$/.test(submission.commit)) add("commit", "commit_invalid", "a full 40-character commit id, or leave it empty for the newest commit");
  if (problems.length) return { ok: false, problems, entry: null, plugin: null };

  let facts;
  try { facts = await io.repositoryFacts(submission.repo); } catch (e) {
    add("repository", "repository_not_found", `GitHub does not show ${slug} to the public (${e.message})`);
    return { ok: false, problems, entry: null, plugin: null };
  }
  if (!facts.public) add("repository", "repository_private", "the repository has to be public");
  if (facts.archived) add("repository", "repository_archived", "the repository is archived");
  const commit = submission.commit || (await io.headCommit(submission.repo, facts.defaultBranch));
  // A commit named by hand is listed only if this repository holds it, not a fork that shares its objects.
  if (submission.commit && !(await io.commitReachable(submission.repo, commit, facts.defaultBranch))) {
    add("commit", "commit_unreachable", `the commit is neither on the default branch of ${slug} nor the commit of one of the 100 tags GitHub lists first for it`);
    return { ok: false, problems, entry: null, plugin: null };
  }
  const existing = registry.plugins.filter((p) => p.availability !== "coming-soon");
  const entry = {
    id: null, repo: `https://github.com/${slug}`, commit, path: submission.path, category: submission.category,
    tags: submission.tags, sourceType: "community", addedAt: now.toISOString(),
  };

  let files;
  try { files = await io.readPackage(entry.repo, commit, entry.path); } catch (e) {
    add("(package)", e.code ?? "package_unreadable", e.message);
    return { ok: false, problems, entry, plugin: null };
  }
  if (!files.has("plugin.yaml")) add("plugin.yaml", "manifest_missing", `no plugin.yaml under ${entry.path || "the repository root"} at ${commit.slice(0, 12)}`);
  if (![...files.keys()].some((p) => /^readme\.md$/i.test(p))) add("README.md", "readme_missing", "the package ships a README.md");
  const licensed = [...files.keys()].some((p) => /^licen[sc]e(\.md|\.txt)?$/i.test(p)) || (await io.hasRootFile(entry.repo, commit, /^licen[sc]e(\.md|\.txt)?$/i));
  if (!licensed) add("LICENSE", "license_missing", "a LICENSE file in the package or at the repository root");
  if (problems.length) return { ok: false, problems, entry, plugin: null };

  // The manifest names the id; the registry entry is checked with it.
  const probe = buildPlugin({ ...entry, id: "" }, files, facts);
  const manifestProblems = probe.problems.filter((p) => p.code !== "id_mismatch");
  entry.id = readManifest(files.get("plugin.yaml").toString("utf8")).manifest?.id ?? null;
  problems.push(...manifestProblems);
  problems.push(...validateRegistryEntry({ ...entry, id: entry.id ?? "" }, registry.categories).filter((p) => p.path !== "id"));
  // The id of a plugin the Reply team plans is kept for it: when it is written, it is listed as official.
  if (registry.plugins.some((p) => p.availability === "coming-soon" && p.id === entry.id)) add("id", "id_reserved", `${entry.id} is reserved for a plugin the Reply team plans`);
  const sameId = existing.find((p) => p.id === entry.id);
  const update = Boolean(sameId && sameId.repo.toLowerCase() === entry.repo.toLowerCase());
  if (sameId && !update) add("id", "id_taken", `${entry.id} is already listed from ${sameId.repo}`);
  if (update) { entry.addedAt = sameId.addedAt; if (sameId.commit === commit) add("commit", "nothing_new", "this commit is the one already listed"); }
  if (problems.length) return { ok: false, problems, entry, plugin: null, update };
  const built = buildPlugin(entry, files, facts);
  return { ok: built.problems.length === 0, problems: built.problems, entry, plugin: built.plugin, update };
}

// The approval: a comment `/approve <commit>` by a person GitHub says has write access to this repository. The
// package the issue names is checked again at exactly that commit; no comment other than this one is read, and of
// it only the commit id. io adds permission(login): admin, maintain, write, triage, read or none.
export const APPROVE = /^\/approve +([0-9a-fA-F]{40})$/;
export const APPROVERS = ["admin", "maintain", "write"];

export async function checkApproval({ comment, login, issueBody }, registry, io, now = new Date()) {
  const refuse = (code, message) => ({ ok: false, problems: [{ path: "approval", code, message }], entry: null, plugin: null });
  if (!APPROVERS.includes(await io.permission(login))) return refuse("approver_not_maintainer", "only a person with write access to this repository approves a listing");
  const m = APPROVE.exec(String(comment ?? "").trim());
  if (!m) return refuse("approve_usage", "comment /approve, a space and the full 40-character commit id the check named, and nothing else");
  return checkSubmission({ ...parseIssueBody(issueBody), commit: m[1].toLowerCase() }, registry, io, now);
}

const problemLines = (problems) => [
  ...problems.slice(0, MAX_PROBLEMS).map((p) => `- ${code(p.path)} ${code(p.code)}: ${code(p.message)}`),
  ...(problems.length > MAX_PROBLEMS ? [`- and ${problems.length - MAX_PROBLEMS} more.`] : []),
];

// The one comment the check keeps in the issue. It starts with MARKER and carries nothing to read back.
export function report(result) {
  const lines = [MARKER];
  if (result.ok) {
    const p = result.plugin;
    const list = (values) => values.map(cell).join(", ");
    const asks = [
      p.capabilities.http.length && `hosts ${list(p.capabilities.http)}${p.capabilities.httpAnyGrantedHost ? " (or a host the person grants)" : ""}`,
      p.capabilities.exec.length && `programs ${list(p.capabilities.exec)}`,
      p.capabilities.env.length && `variables ${list(p.capabilities.env)}`,
      p.capabilities.api.length && `Runtime API ${list(p.capabilities.api)}`,
      p.capabilities.files && "appending to a folder the person grants",
      p.capabilities.subscriptions.length && `${p.capabilities.subscriptions.length} journal kinds`,
    ].filter(Boolean);
    lines.push(`### The package passed the checks`, "",
      `| | |`, `|---|---|`,
      `| Plugin | ${cell(p.id)} ${cell(p.version)} (${p.kind}) |`,
      `| ${result.update ? "Update of a listing" : "New listing"} | ${cell(p.category)} · ${list(p.tags)} |`,
      `| Repository | ${cell(p.repo)} |`,
      `| Folder | ${p.path ? cell(p.path) : "the repository root"} |`,
      `| Commit | ${cell(p.commit)} |`,
      `| Digest | ${cell(p.digest)} |`,
      `| License | ${p.license ? cell(p.license) : "not detected by GitHub"} |`,
      `| It asks for | ${asks.length ? asks.join("; ") : "nothing"} |`, "",
      "A maintainer reads the package at this commit. It is listed only when a maintainer comments `/approve` with this full commit id; a different commit is checked here again and needs its own approval.",
      "", "This check reads the manifest and the layout. It is not a security audit.");
  } else {
    lines.push("### The package cannot be listed yet", "", ...problemLines(result.problems), "",
      "Fix these, then edit the issue or comment `/recheck` to run the check again.");
  }
  return lines.join("\n");
}

// Problems for the run's log, one JSON line each: no text from a package starts a line, so none is read as a
// workflow command.
export const logLines = (problems) => problems.map((p) => JSON.stringify(p)).join("\n");

// The same comment when the check itself could not run.
export function failureReport(error) {
  return [MARKER, "### The check itself failed", "", code(error?.message ?? error), "",
    "This is not about your plugin. Comment `/recheck` to try again."].join("\n");
}

// What the approval answers in the issue: a new comment, never the check's own.
export function approvalReport(result) {
  if (result.ok) {
    const e = result.entry;
    return `Approved at commit ${code(e.commit)}: ${code(e.id)} from ${code(e.repo)}, folder ${e.path ? code(e.path) : "the repository root"}. The listing is in a pull request and goes live when it is merged.`;
  }
  return ["### The approval was refused", "", ...problemLines(result.problems), "", "Nothing was listed."].join("\n");
}

// The body of the listing pull request: what is listed, read again from the approval's own check.
export function listingBody(result, issue) {
  const p = result.plugin;
  return [
    `Lists ${code(p.id)} ${code(p.version)} at commit ${code(p.commit)}.`, "",
    `- Repository: ${code(p.repo)}`,
    `- Folder: ${p.path ? code(p.path) : "the repository root"}`,
    `- Digest: ${code(p.digest)}`, "",
    `Checked again at that commit by the approval in #${Number(issue)}. Closes #${Number(issue)}.`,
  ].join("\n");
}

// "Remove my plugin": an issue made from .github/ISSUE_TEMPLATE/remove-plugin.yml names a listed id. Only the owner
// of the repository the catalog lists for that id may ask: the account that owns it, or a public member of the
// organisation that owns it. The asker is the issue's author as the event names them, never text in the issue.
// The owner is the one GitHub's API names for the repository now, never the name in the listed URL: GitHub frees a
// renamed account's old name for anyone to claim and keeps redirecting the old URL.
// GitHub tells a workflow's token nobody's write access to another repository ("Must have push access to view
// collaborator permission"), so ownership is the one thing the request can be checked against. An official plugin is
// the Reply team's, and is not removed through the public form.
// io: { repositoryFacts(repo), publicMember(org, login) }, and permission(login) for the approval.
const ID = /^[a-z][a-z0-9-]{1,63}$/;
export const APPROVE_REMOVAL = /^\/approve +(\S+)$/;

export function parseRemovalBody(body) {
  const { pick, invalid } = readSections(body, REMOVAL_LABELS);
  return { id: pick("Plugin id").trim().toLowerCase(), ...(invalid ? { invalid } : {}) };
}

export async function checkRemoval(request, asker, registry, io) {
  const refuse = (path, code, message) => ({ ok: false, problems: [{ path, code, message }], entry: null });
  if (request.invalid) return refuse("issue", "issue_body_invalid", request.invalid);
  if (!ID.test(request.id)) return refuse("plugin id", "id_invalid", "a plugin id as the catalog lists it, such as yourname-example");
  const entry = registry.plugins.find((p) => p.id === request.id && p.availability !== "coming-soon");
  if (!entry) return refuse("plugin id", "id_not_listed", `the catalog lists no plugin ${request.id}`);
  if (entry.sourceType === "official") return refuse("plugin id", "id_official", `${entry.id} is an official plugin of the Reply team; it is not removed through this form`);
  const { slug } = parseRepo(entry.repo);
  let facts;
  try { facts = await io.repositoryFacts(entry.repo); } catch (error) {
    if (!packageGone(error)) throw error;
    return refuse("repository", "repository_gone", `GitHub no longer shows ${slug} (${error.status}), so its owner cannot be checked; a maintainer removes the listing by hand`);
  }
  const owner = String(facts.owner?.login ?? "");
  const organisation = facts.owner?.type === "Organization";
  const login = String(asker ?? "");
  if (owner && owner.toLowerCase() === login.toLowerCase()) return { ok: true, problems: [], entry, asker: "owner", owner, login };
  if (owner && organisation && (await io.publicMember(owner, login))) return { ok: true, problems: [], entry, asker: "member", owner, login };
  return refuse("asker", "asker_not_owner", organisation
    ? `only a public member of ${owner}, the organisation that owns ${slug} on GitHub, asks to remove it. A private member: make your membership of ${owner} public, or say so in this issue and a maintainer checks by hand`
    : `only ${owner || "the account that owns it"}, the account that owns ${slug} on GitHub, asks to remove it`);
}

// Who asked, as the check found it: the owning account, or a public member of the owning organisation.
const askerWords = (result, its) => result.asker === "member"
  ? `a public member of ${code(result.owner)}, the organisation that owns ${its} repository`
  : `the account that owns ${its} repository`;

// The approval: `/approve <id>` by a person with write access to this repository, where the id is the one the issue
// names. The owner is checked again, against the registry as it is now.
export async function checkRemovalApproval({ comment, login, issueBody, asker }, registry, io) {
  const refuse = (code, message) => ({ ok: false, problems: [{ path: "approval", code, message }], entry: null });
  if (!APPROVERS.includes(await io.permission(login))) return refuse("approver_not_maintainer", "only a person with write access to this repository approves a removal");
  const m = APPROVE_REMOVAL.exec(String(comment ?? "").trim());
  if (!m) return refuse("approve_usage", "comment /approve, a space and the plugin id the issue names, and nothing else");
  const request = parseRemovalBody(issueBody);
  if (!request.invalid && m[1].toLowerCase() !== request.id) return refuse("approve_id_differs", "the id typed is not the one the issue names");
  return checkRemoval(request, asker, registry, io);
}

const entryLines = (e) => [
  `| Plugin | ${cell(e.id)} |`, `| Repository | ${cell(e.repo)} |`,
  `| Folder | ${e.path ? cell(e.path) : "the repository root"} |`, `| Listed commit | ${cell(e.commit)} |`,
];

// The one comment the check keeps in a removal issue, under the same marker.
export function removalReport(result) {
  if (!result.ok) {
    return [MARKER, "### The plugin cannot be removed on this request", "", ...problemLines(result.problems), "",
      "Fix these, then edit the issue or comment `/recheck` to run the check again."].join("\n");
  }
  return [MARKER, "### The plugin can be removed", "", "| | |", "|---|---|", ...entryLines(result.entry), "",
    `The issue's author, ${code(result.login)}, is ${askerWords(result, "the")} the catalog lists for it. A maintainer removes it by commenting ${code(`/approve ${result.entry.id}`)}; a pull request then takes it out of the catalog.`].join("\n");
}

export function removalApprovalReport(result) {
  if (result.ok) return `Approved: ${code(result.entry.id)} from ${code(result.entry.repo)} comes out of the catalog in a pull request and is gone when it is merged.`;
  return ["### The approval was refused", "", ...problemLines(result.problems), "", "Nothing was removed."].join("\n");
}

export function removalBody(result, issue) {
  const e = result.entry;
  return [
    `Removes ${code(e.id)} from the catalog, at the request of ${code(result.login)}, ${askerWords(result, "its")}.`, "",
    `- Repository: ${code(e.repo)}`,
    `- Folder: ${e.path ? code(e.path) : "the repository root"}`,
    `- Listed commit: ${code(e.commit)}`, "",
    `Who asked was checked again, against the repository's owner as GitHub names it, by the approval in #${Number(issue)}. Closes #${Number(issue)}.`,
  ].join("\n");
}

// The registry without the entry, and without its place among the featured.
export function applyRemoval(registry, id) {
  return { ...registry, plugins: registry.plugins.filter((p) => p.id !== id), ...(registry.featured ? { featured: registry.featured.filter((f) => f !== id) } : {}) };
}

// The registry with the entry added, or replaced when the id is already listed.
export function applyEntry(registry, entry) {
  const plugins = registry.plugins.filter((p) => p.id !== entry.id);
  const at = registry.plugins.findIndex((p) => p.id === entry.id);
  if (at < 0) plugins.push(entry); else plugins.splice(at, 0, entry);
  return { ...registry, plugins };
}

export function formatRegistry(registry) {
  // Short lists and small objects stay on one line, so a listing reads as a dozen lines.
  return JSON.stringify(registry, null, 2)
    .replace(/\[\n\s+("[^\[\]{}]*?")\n\s+\]/gs, (_, items) => "[" + items.replace(/\n\s+/g, " ") + "]")
    .replace(/\{\n\s+("[^\[\]{}]*?")\n\s+\}/gs, (_, items) => "{ " + items.replace(/\n\s+/g, " ") + " }") + "\n";
}
