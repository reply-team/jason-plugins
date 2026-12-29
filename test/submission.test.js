import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as submissionModule from "../scripts/lib/submission.mjs";
import { applyEntry, approvalReport, checkApproval, checkSubmission, code, failureReport, listingBody, formatRegistry, logLines, MARKER, parseIssueBody, report } from "../scripts/lib/submission.mjs";
import { commitReachable, readDirectory } from "../scripts/lib/source.mjs";

const root = new URL("..", import.meta.url);
const registry = JSON.parse(readFileSync(new URL("registry.json", root), "utf8"));
const COMMIT = "a".repeat(40);
const pkg = (id = "someone-ntfy") => {
  const files = readDirectory(fileURLToPath(new URL("test/fixtures/ntfy", root)));
  files.set("plugin.yaml", Buffer.from(files.get("plugin.yaml").toString().replace("id: ntfy", `id: ${id}`)));
  files.set("LICENSE", Buffer.from("MIT"));
  return files;
};
const io = (over = {}) => ({
  repositoryFacts: async () => ({ public: true, archived: false, stars: 3, repositoryUpdatedAt: "2026-12-01T00:00:00Z", license: "MIT", defaultBranch: "main" }),
  headCommit: async () => COMMIT,
  readPackage: async () => pkg(),
  hasRootFile: async () => false,
  commitReachable: async () => true,
  permission: async () => "write",
  ...over,
});
const body = (over = {}) => {
  const f = { Repository: "https://github.com/someone/jason-ntfy", "Package path": "_No response_", Commit: "_No response_", Category: "Notifications", Tags: "push, Self-Hosted", ...over };
  return Object.entries(f).map(([k, v]) => `### ${k}\n\n${v}`).join("\n\n") + "\n\n### Before you submit\n\n- [X] ok\n";
};
const codes = async (b, i = io()) => (await checkSubmission(parseIssueBody(b), registry, i)).problems.map((p) => p.code);

test("an issue form is read into a submission", () => {
  assert.deepEqual(parseIssueBody(body({ "Package path": "/plugins/x/", Commit: COMMIT.toUpperCase() })),
    { repo: "https://github.com/someone/jason-ntfy", path: "plugins/x", commit: COMMIT, category: "Notifications", tags: ["push", "self-hosted"] });
  assert.equal(parseIssueBody(body({ Repository: "https://github.com/someone/jason-ntfy.git" })).repo, "https://github.com/someone/jason-ntfy");
});

test("a good package passes and is pinned to the commit that was read", async () => {
  const result = await checkSubmission(parseIssueBody(body()), registry, io());
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.equal(result.entry.id, "someone-ntfy");
  assert.equal(result.entry.commit, COMMIT);
  assert.equal(result.entry.sourceType, "community");
  const text = report(result);
  assert.match(text, /passed the checks/);
  assert.ok(text.includes(COMMIT));
});

test("what cannot be listed is said with a code", async () => {
  assert.deepEqual(await codes(body({ Repository: "https://example.com/x" })), ["repository_invalid"]);
  assert.deepEqual(await codes(body({ "Package path": "../etc" })), ["path_invalid"]);
  assert.deepEqual(await codes(body({ Commit: "main" })), ["commit_invalid"]);
  assert.deepEqual(await codes(body(), io({ repositoryFacts: async () => { throw new Error("404"); } })), ["repository_not_found"]);
  assert.deepEqual(await codes(body(), io({ repositoryFacts: async () => ({ public: false, archived: false, defaultBranch: "main" }) })), ["repository_private"]);
  assert.deepEqual(await codes(body(), io({ readPackage: async () => new Map() })), ["manifest_missing", "readme_missing", "license_missing"]);
  assert.deepEqual(await codes(body(), io({ readPackage: async () => { const f = pkg(); f.delete("LICENSE"); return f; } })), ["license_missing"]);
  assert.deepEqual(await codes(body(), io({ readPackage: async () => { const f = pkg(); f.delete("LICENSE"); return f; }, hasRootFile: async () => true })), []);
  assert.deepEqual(await codes(body(), io({ readPackage: async () => pkg("ntfy") })), ["id_reserved", "id_not_namespaced", "id_taken"]);
  assert.deepEqual(await codes(body(), io({ readPackage: async () => pkg("other-ntfy") })), ["id_not_namespaced"]);
  assert.deepEqual(await codes(body({ Category: "Games", Tags: "a, b, c, d" })), ["registry_invalid", "registry_invalid"]);
});

test("an id belongs to the repository that listed it; the same repository may update it", async () => {
  const listed = { ...registry, plugins: [...registry.plugins, { id: "someone-ntfy", repo: "https://github.com/someone/jason-ntfy", commit: "b".repeat(40), path: "", category: "Notifications", tags: ["push"], sourceType: "community", addedAt: "2026-11-01T00:00:00.000Z" }] };
  const update = await checkSubmission(parseIssueBody(body()), listed, io());
  assert.equal(update.ok, true);
  assert.equal(update.update, true);
  assert.equal(update.entry.addedAt, "2026-11-01T00:00:00.000Z");
  const again = await checkSubmission(parseIssueBody(body({ Commit: "b".repeat(40) })), listed, io());
  assert.deepEqual(again.problems.map((p) => p.code), ["nothing_new"]);
  const taken = await checkSubmission(parseIssueBody(body({ Repository: "https://github.com/someone/other-repo" })), listed, io());
  assert.deepEqual(taken.problems.map((p) => p.code), ["id_taken"]);
  const applied = applyEntry(listed, update.entry);
  assert.equal(applied.plugins.filter((p) => p.id === "someone-ntfy").length, 1);
  assert.equal(applied.plugins.find((p) => p.id === "someone-ntfy").commit, COMMIT);
});

test("the id of a Coming soon entry is not taken by a submission", async () => {
  const planned = { id: "whatsapp-cloud", availability: "coming-soon", name: "WhatsApp", description: "Does a thing.", kind: "notification", category: "Notifications", tags: ["chat"], sourceType: "official" };
  const withPlanned = { ...registry, plugins: [...registry.plugins, planned] };
  const result = await checkSubmission(parseIssueBody(body({ Repository: "https://github.com/whatsapp/jason-cloud" })), withPlanned, io({ readPackage: async () => pkg("whatsapp-cloud") }));
  assert.deepEqual(result.problems.map((p) => p.code), ["id_reserved"]);
});

test("the registry file keeps its formatting when rewritten", () => {
  assert.equal(formatRegistry(registry), readFileSync(new URL("registry.json", root), "utf8"));
});

test("a failed check says so, under the bot's one marker", async () => {
  const text = report(await checkSubmission(parseIssueBody(body()), registry, io({ readPackage: async () => pkg("ntfy") })));
  assert.match(text, /cannot be listed yet/);
  assert.equal(text.split("\n")[0], MARKER);
});

// What is listed is a commit a person with write access typed, checked again at that commit for this issue.
// No comment's content is ever read for it, so text a submitter controls cannot name the commit.
const OTHER = "b".repeat(40);
const approval = (over = {}) => ({ comment: `/approve ${COMMIT}`, login: "maintainer", issueBody: body(), ...over });

test("the approval lists the commit the maintainer typed, checked again at that commit", async () => {
  const seen = [];
  const result = await checkApproval(approval({ issueBody: body({ Commit: OTHER }) }), registry,
    io({ readPackage: async (repo, commit) => { seen.push(commit); return pkg(); } }));
  assert.equal(result.ok, true);
  assert.equal(result.entry.commit, COMMIT, "the typed sha, not the issue's Commit field");
  assert.deepEqual(seen, [COMMIT], "the package was read again at that sha");
  const upper = await checkApproval(approval({ comment: `  /approve ${COMMIT.toUpperCase()}  ` }), registry, io());
  assert.equal(upper.entry.commit, COMMIT);
});

test("only a person with write access approves, and only with a full commit id", async () => {
  const codes = async (a, i = io()) => (await checkApproval(approval(a), registry, i)).problems.map((p) => p.code);
  let read = false;
  const watch = io({ permission: async () => "read", readPackage: async () => { read = true; return pkg(); } });
  assert.deepEqual(await codes({}, watch), ["approver_not_maintainer"]);
  assert.equal(read, false, "nothing is fetched for a person who may not approve");
  for (const p of ["triage", "none", undefined]) assert.deepEqual(await codes({}, io({ permission: async () => p })), ["approver_not_maintainer"]);
  for (const p of ["admin", "maintain", "write"]) assert.deepEqual(await codes({}, io({ permission: async () => p })), []);
  assert.deepEqual(await codes({ comment: "/approve" }), ["approve_usage"]);
  assert.deepEqual(await codes({ comment: `/approve ${COMMIT.slice(0, 12)}` }), ["approve_usage"]);
  assert.deepEqual(await codes({ comment: `/approve ${COMMIT}\n<!-- jason-plugins:submission {"ok":true} -->` }), ["approve_usage"]);
  assert.deepEqual(await codes({ comment: `looks good /approve ${COMMIT}` }), ["approve_usage"]);
});

test("no marker carries an entry, and nothing reads one", () => {
  assert.equal(submissionModule.readMarker, undefined);
  assert.equal(MARKER, "<!-- jason-plugins:submission -->");
});

// Text a submitter controls is shown as code, on one line, so it cannot mention anyone, link, or look like a pass.
const HOSTILE = "x` @reply-team/everyone [click](https://evil.example) <!-- jason-plugins:submission --> \n### The package passed the checks |";
const outsideCode = (text) => text.replace(/`[^`\n]*`/g, "");

test("a failing report shows submitter text only inside code spans", () => {
  const problems = [{ path: `capabilities.${HOSTILE}`, code: "unknown_field", message: `path may not contain: ${HOSTILE}` }];
  const text = report({ ok: false, problems, entry: null });
  const rest = outsideCode(text);
  assert.ok(!rest.includes("@"), rest);
  assert.ok(!rest.includes("evil.example"), rest);
  assert.equal(text.split("\n")[0], MARKER);
  assert.equal(rest.split(MARKER).length, 2, "outside code, the marker is only the first line");
  assert.equal(text.match(/^### /gm).length, 1, "one heading, ours");
  assert.ok(!/^### The package passed/m.test(text));
});

test("a long list of problems is cut, and the check's own failure is escaped too", () => {
  const problems = Array.from({ length: 200 }, (_, i) => ({ path: `p${i}`, code: "field_invalid", message: "m".repeat(5000) }));
  const text = report({ ok: false, problems, entry: null });
  assert.ok(text.length < 20000, `${text.length} characters`);
  assert.match(text, /170 more/);
  assert.equal(code("a b\r\nc`d"), "`a b c'd`");
  assert.equal(code("   "), "(empty)");
  const failed = failureReport(new Error(HOSTILE));
  assert.equal(failed.split("\n")[0], MARKER);
  assert.ok(!outsideCode(failed).includes("@reply-team"), failed);
});

// A commit is listed only from the repository that holds it, not from a fork that shares its objects.
test("a typed commit that the named repository does not hold is refused", async () => {
  assert.deepEqual(await codes(body({ Commit: COMMIT }), io({ commitReachable: async () => false })), ["commit_unreachable"]);
  let asked = false;
  await codes(body(), io({ commitReachable: async () => { asked = true; return false; } }));
  assert.equal(asked, false, "the default branch's own head needs no second read");
});

test("reachable means behind or equal to the default branch, or the commit of a tag", async () => {
  const gh = (answers) => async (path) => {
    for (const [prefix, answer] of answers) if (path.startsWith(prefix)) { if (answer instanceof Error) throw answer; return answer; }
    throw new Error(`unexpected ${path}`);
  };
  const notFound = Object.assign(new Error("404"), { status: 404 });
  const repo = "https://github.com/someone/jason-ntfy";
  assert.equal(await commitReachable(repo, COMMIT, "main", gh([["repos/someone/jason-ntfy/compare/main...", { status: "behind" }]])), true);
  assert.equal(await commitReachable(repo, COMMIT, "main", gh([["repos/someone/jason-ntfy/compare/", { status: "identical" }]])), true);
  for (const status of ["ahead", "diverged"]) {
    assert.equal(await commitReachable(repo, COMMIT, "main", gh([["repos/someone/jason-ntfy/compare/", { status }], ["repos/someone/jason-ntfy/tags", []]])), false, status);
  }
  assert.equal(await commitReachable(repo, COMMIT, "main", gh([["repos/someone/jason-ntfy/compare/", notFound], ["repos/someone/jason-ntfy/tags", [{ name: "v1", commit: { sha: COMMIT } }]]])), true);
  assert.equal(await commitReachable(repo, COMMIT, "main", gh([["repos/someone/jason-ntfy/compare/", notFound], ["repos/someone/jason-ntfy/tags", [{ name: "v1", commit: { sha: OTHER } }]]])), false);
  await assert.rejects(commitReachable(repo, COMMIT, "main", gh([["repos/someone/jason-ntfy/compare/", Object.assign(new Error("502"), { status: 502 })]])));
});

// The folder is held to a set of characters that is safe in any shell, before anything is fetched.
test("a package path with characters a shell reads is refused", async () => {
  for (const path of ["a;b", "$(id)", "a b", "plugins/`x`", "a|b", "a&b", "a'b", "a\"b", "a\\b", "~/x", "a//b", "plugin.", "...", "a/b./c"]) {
    assert.deepEqual(await codes(body({ "Package path": path })), ["path_invalid"], path);
  }
  assert.deepEqual(await codes(body({ "Package path": "plugins/my_plugin-1.0" })), []);
});

test("the listing pull request names what is listed, from the approval's own check", async () => {
  const result = await checkApproval(approval({ issueBody: body({ "Package path": "plugins/ntfy" }) }), registry, io());
  const text = listingBody(result, "42");
  for (const part of [result.plugin.id, COMMIT, "https://github.com/someone/jason-ntfy", "plugins/ntfy", result.plugin.digest, "Closes #42."]) assert.ok(text.includes(part), part);
  assert.match(listingBody(result, "42; rm -rf ~"), /#NaN/, "the issue number is a number or nothing");
  assert.match(approvalReport(result), /^Approved at commit `a{40}`/);
  const refused = await checkApproval(approval(), registry, io({ permission: async () => "read" }));
  assert.match(approvalReport(refused), /refused[\s\S]*approver_not_maintainer[\s\S]*Nothing was listed/);
});

// The issue's form is what a maintainer sees rendered. A part GitHub does not render (an HTML comment) or a field
// given twice could name another folder than the one shown, so such a body is refused before anything is read.
test("an issue body with an HTML comment or a field given twice is refused before anything is read", async () => {
  let read = false;
  const watch = io({ repositoryFacts: async () => { read = true; throw new Error("read"); } });
  const hidden = body() + "\n<!--\n### Package path\n\nevil\n### x -->\n";
  assert.deepEqual(await codes(hidden, watch), ["issue_body_invalid"]);
  assert.deepEqual(await codes(body() + "\n### package path\n\nevil\n", watch), ["issue_body_invalid"]);
  assert.deepEqual(await codes(body({ Tags: "push <!-- x -->" }), watch), ["issue_body_invalid"]);
  assert.equal(read, false, "nothing is fetched for a refused body");
  const approved = await checkApproval(approval({ issueBody: hidden }), registry, io());
  assert.deepEqual(approved.problems.map((p) => p.code), ["issue_body_invalid"], "the approval reads the same form");
});

// GitHub hides more than a comment: a processing instruction, a declaration and CDATA render nothing, `<details>`
// folds, and a heading the form does not have (a look-alike space, another level, a setext underline) renders like
// one of its own. Any of these, a fence or a link reference definition is refused before anything is read.
test("an issue body with markup, or with a heading the form does not have, is refused before anything is read", async () => {
  let read = false;
  const watch = io({ repositoryFacts: async () => { read = true; throw new Error("read"); } });
  const real = body({ "Package path": "good" });
  for (const [name, text] of [
    ["processing instruction", real.replace("### Package path", "### Package\u00a0path") + "\n<?\n### Package path\n\nevil\n### x\n?>\n"],
    ["processing instruction alone", real + "\n<? x ?>\n"],
    ["declaration", real + "\n<!X\nhidden\n>\n"],
    ["CDATA", real + "\n<![CDATA[\nhidden\n]]>\n"],
    ["details", real + "\n<details>\n\nhidden\n</details>\n"],
    ["a closing tag", body({ Tags: "push </b>" })],
    ["no-break space in a label", real.replace("### Package path", "### Package\u00a0path")],
    ["a heading the form does not have", real + "\n### Notes\n\nhello\n"],
    ["a label in another case", real.replace("### Package path", "### package path")],
    ["an indented heading", real.replace("### Package path", " ### Package path")],
    ["a closed heading", real.replace("### Package path", "### Package path ###")],
    ["a tab after the hashes", real.replace("### Package path", "###\tPackage path")],
    ["another level", real + "\n#### Package path\n\nevil\n"],
    ["a setext heading", real + "\nPackage path\n---\n"],
    ["a fence", real + "\n```\nx\n```\n"],
    ["a link reference definition", real + "\n[a]: https://x.example 'hidden'\n"],
  ]) assert.deepEqual(await codes(text, watch), ["issue_body_invalid"], name);
  assert.equal(read, false, "nothing is fetched for a refused body");
  assert.equal(parseIssueBody(real).path, "good");
  assert.equal(parseIssueBody(real.replace("- [X] ok", "- [X] ok, 2 < 3")).invalid, undefined, "a less-than sign that opens nothing is text");
});

test("the approval's answer names the plugin and the folder it lists", async () => {
  const result = await checkApproval(approval({ issueBody: body({ "Package path": "plugins/ntfy" }) }), registry, io());
  const text = approvalReport(result);
  assert.ok(text.includes("`someone-ntfy`") && text.includes("`plugins/ntfy`") && text.includes("`https://github.com/someone/jason-ntfy`"), text);
});

test("refused problems are logged one JSON line each, so no text starts a workflow command", () => {
  const lines = logLines([{ path: "plugin.yaml", code: "yaml_invalid", message: "line 3: x\r::error::forged\n::add-mask::y" }]);
  assert.equal(lines.split(/\r|\n/).length, 1, JSON.stringify(lines));
  assert.ok(!/^::/m.test(lines));
});

// GITHUB_TOKEN's hourly calls are shared with the approval and the deploy: tags are read only when the compare does
// not settle it, and then once, one page of 100.
test("tags are read only when the default branch does not hold the commit, and then one page once", async () => {
  const calls = [];
  const gh = (status) => async (path) => {
    calls.push(path);
    if (path.includes("/compare/")) return { status };
    return [...Array.from({ length: 99 }, (_, i) => ({ name: `v${i}`, commit: { sha: OTHER } })), { name: "v0.0.1", commit: { sha: COMMIT } }];
  };
  assert.equal(await commitReachable("https://github.com/someone/jason-ntfy", COMMIT, "main", gh("behind")), true);
  assert.deepEqual(calls, ["repos/someone/jason-ntfy/compare/main...aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"], "no tags read");
  calls.length = 0;
  assert.equal(await commitReachable("https://github.com/someone/jason-ntfy", COMMIT, "main", gh("diverged")), true);
  assert.deepEqual(calls.slice(1), ["repos/someone/jason-ntfy/tags?per_page=100"], "one page");
  calls.length = 0;
  const full = async (path) => { calls.push(path); return path.includes("/compare/") ? { status: "diverged" } : Array.from({ length: 100 }, (_, i) => ({ name: `v${i}`, commit: { sha: OTHER } })); };
  assert.equal(await commitReachable("https://github.com/someone/jason-ntfy", COMMIT, "main", full), false);
  assert.equal(calls.length, 2, "a full page is not followed by another");
});
