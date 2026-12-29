// "Remove my plugin": the owner of the repository the catalog lists for an id asks, a maintainer approves by typing
// the id, and a pull request takes the entry out of registry.json.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  applyRemoval, checkRemoval, checkRemovalApproval, formatRegistry, MARKER, parseRemovalBody, removalApprovalReport,
  removalBody, removalReport,
} from "../scripts/lib/submission.mjs";
import { publicMember, repositoryFacts } from "../scripts/lib/source.mjs";

const root = new URL("..", import.meta.url);
const registry = JSON.parse(readFileSync(new URL("registry.json", root), "utf8"));
const COMMIT = "c".repeat(40);
const listed = {
  ...registry,
  plugins: [...registry.plugins,
    { id: "someone-ntfy", repo: "https://github.com/someone/jason-ntfy", commit: COMMIT, path: "plugins/ntfy", category: "Notifications", tags: ["push"], sourceType: "community", addedAt: "2026-11-01T00:00:00.000Z" },
    { id: "planned-one", availability: "coming-soon", name: "Planned", description: "Does a thing.", kind: "provider", category: "CRM", tags: ["crm"], sourceType: "official" },
    { id: "acme-crm", repo: "https://github.com/acme/jason-crm", commit: COMMIT, path: "", category: "CRM", tags: ["crm"], sourceType: "community", addedAt: "2026-11-01T00:00:00.000Z" }],
  featured: [...registry.featured, "someone-ntfy"],
};
// GitHub's own answer for the listed repository: who owns it now, which follows renames and transfers.
const OWNERS = { "someone/jason-ntfy": { login: "someone", type: "User" }, "acme/jason-crm": { login: "acme", type: "Organization" } };
const facts = (owner) => ({ public: true, archived: false, defaultBranch: "main", owner });
const io = (over = {}) => ({
  permission: async () => "write",
  publicMember: async () => false,
  repositoryFacts: async (repo) => facts(OWNERS[repo.replace("https://github.com/", "")]),
  ...over,
});
const body = (id = "someone-ntfy", extra = "") => `### Plugin id\n\n${id}\n\n### Why\n\n_No response_\n${extra}`;
const codes = async (b, asker, i = io(), reg = listed) => (await checkRemoval(parseRemovalBody(b), asker, reg, i)).problems.map((p) => p.code);

test("a removal issue is read for its plugin id, and hidden or repeated text is refused", () => {
  assert.deepEqual(parseRemovalBody(body("  Someone-Ntfy ")), { id: "someone-ntfy" });
  assert.ok(parseRemovalBody(body("someone-ntfy", "<!-- ### Plugin id\n\nacme-crm -->")).invalid);
  assert.ok(parseRemovalBody(body("someone-ntfy", "### Plugin id\n\nacme-crm\n")).invalid);
  assert.ok(parseRemovalBody(body("someone-ntfy", "<?\n### Plugin id\n\nacme-crm\n?>")).invalid, "a processing instruction");
  assert.ok(parseRemovalBody(body("someone-ntfy").replace("### Plugin id", "### Plugin\u00a0id")).invalid, "a look-alike label");
  assert.ok(parseRemovalBody(body("someone-ntfy", "### Package path\n\nx\n")).invalid, "a label of the other forms");
  assert.equal(parseRemovalBody(body("someone-ntfy", "I moved it, <3")).invalid, undefined, "free text in Why");
});

test("the owner of the listed repository may ask; anyone else may not", async () => {
  assert.deepEqual(await codes(body(), "someone"), []);
  assert.deepEqual(await codes(body(), "SomeOne"), [], "a login is matched without case");
  assert.deepEqual(await codes(body(), "stranger"), ["asker_not_owner"]);
  // An organisation's repository: a public member of that organisation asks for it.
  const asked = [];
  const member = io({ publicMember: async (org, login) => { asked.push([org, login]); return org === "acme" && login === "acme-dev"; } });
  assert.deepEqual(await codes(body("acme-crm"), "acme-dev", member), []);
  assert.deepEqual(asked, [["acme", "acme-dev"]]);
  assert.deepEqual(await codes(body("acme-crm"), "stranger", member), ["asker_not_owner"]);
});

test("only an id the catalog lists as installable can be removed", async () => {
  let asked = false;
  const watch = io({ publicMember: async () => { asked = true; return true; } });
  assert.deepEqual(await codes(body("nobody-here"), "someone", watch), ["id_not_listed"]);
  assert.deepEqual(await codes(body("planned-one"), "reply-team", watch), ["id_not_listed"], "a Coming soon entry is the Reply team's plan");
  assert.deepEqual(await codes(body("Not an id!"), "someone", watch), ["id_invalid"]);
  assert.deepEqual(await codes(body("someone-ntfy", "<!-- x -->"), "someone", watch), ["issue_body_invalid"]);
  assert.equal(asked, false, "nothing is asked of GitHub for a request that is refused on its face");
});

test("the check's comment names what would be removed, under the bot's one marker", async () => {
  const ok = await checkRemoval(parseRemovalBody(body()), "someone", listed, io());
  const text = removalReport(ok);
  assert.equal(text.split("\n")[0], MARKER);
  for (const part of ["`someone-ntfy`", "`https://github.com/someone/jason-ntfy`", "`plugins/ntfy`", "`/approve someone-ntfy`"]) assert.ok(text.includes(part), part);
  const refused = removalReport(await checkRemoval(parseRemovalBody(body()), "stranger", listed, io()));
  assert.match(refused, /^<!-- jason-plugins:submission -->\n### The plugin cannot be removed on this request/);
  assert.match(refused, /asker_not_owner/);
});

test("a maintainer approves by typing the id the issue names; the owner is checked again", async () => {
  const approve = (over = {}, i = io()) => checkRemovalApproval({ comment: "/approve someone-ntfy", login: "maintainer", issueBody: body(), asker: "someone", ...over }, listed, i);
  const ok = await approve();
  assert.equal(ok.ok, true);
  assert.equal(ok.entry.id, "someone-ntfy");
  const codesOf = async (over, i) => (await approve(over, i)).problems.map((p) => p.code);
  assert.deepEqual(await codesOf({}, io({ permission: async () => "triage" })), ["approver_not_maintainer"]);
  assert.deepEqual(await codesOf({ comment: "/approve" }), ["approve_usage"]);
  assert.deepEqual(await codesOf({ comment: `/approve ${COMMIT}` }), ["approve_id_differs"]);
  assert.deepEqual(await codesOf({ comment: "/approve acme-crm" }), ["approve_id_differs"], "the typed id is the issue's");
  assert.deepEqual(await codesOf({ comment: "/approve someone-ntfy\nand more" }), ["approve_usage"]);
  assert.deepEqual(await codesOf({ asker: "stranger" }), ["asker_not_owner"], "the issue's author, checked again");
  assert.match(removalApprovalReport(ok), /^Approved: `someone-ntfy` from `https:\/\/github\.com\/someone\/jason-ntfy` comes out of the catalog/);
  assert.match(removalApprovalReport(await approve({ asker: "stranger" })), /refused[\s\S]*asker_not_owner[\s\S]*Nothing was removed/);
});

test("the removal takes the entry and its featured place out, and the file keeps its formatting", async () => {
  const after = applyRemoval(listed, "someone-ntfy");
  assert.equal(after.plugins.some((p) => p.id === "someone-ntfy"), false);
  assert.equal(after.featured.includes("someone-ntfy"), false);
  assert.equal(after.plugins.length, listed.plugins.length - 1);
  assert.equal(formatRegistry(applyRemoval(registry, "nobody")), readFileSync(new URL("registry.json", root), "utf8"));
  const ok = await checkRemovalApproval({ comment: "/approve someone-ntfy", login: "m", issueBody: body(), asker: "someone" }, listed, io());
  const text = removalBody(ok, "42; x");
  for (const part of ["`someone-ntfy`", "`https://github.com/someone/jason-ntfy`", "`plugins/ntfy`", `\`${COMMIT}\``, "#NaN"]) assert.ok(text.includes(part), part);
});

test("public membership is asked of GitHub, and a name that is not a login asks nothing", async () => {
  const calls = [];
  const gh = (answer) => async (path, options) => { calls.push([path, options]); if (answer instanceof Error) throw answer; return answer; };
  assert.equal(await publicMember("acme", "acme-dev", gh(Buffer.alloc(0))), true);
  assert.deepEqual(calls[0], ["orgs/acme/public_members/acme-dev", { raw: true }]);
  assert.equal(await publicMember("someone", "x", gh(Object.assign(new Error("404"), { status: 404 }))), false);
  await assert.rejects(publicMember("acme", "x", gh(Object.assign(new Error("502"), { status: 502 }))));
  calls.length = 0;
  assert.equal(await publicMember("acme", "../x", gh(Buffer.alloc(0))), false);
  assert.equal(calls.length, 0);
});

// GitHub frees a renamed account's old name for anyone to claim and keeps redirecting the old URL, so the name in the
// listed URL says nothing about who owns the repository now. The owner is the one GitHub's API names.
test("the owner is the account GitHub names for the repository now, never the name in the listed URL", async () => {
  const moved = (owner) => io({ repositoryFacts: async () => facts(owner) });
  assert.deepEqual(await codes(body(), "someone", moved({ login: "someone2", type: "User" })), ["asker_not_owner"], "the freed old name");
  assert.deepEqual(await codes(body(), "someone2", moved({ login: "someone2", type: "User" })), [], "the renamed owner");
  const asked = [];
  const org = io({ repositoryFacts: async () => facts({ login: "newco", type: "Organization" }), publicMember: async (o, l) => { asked.push([o, l]); return true; } });
  assert.deepEqual(await codes(body(), "newco-dev", org), [], "a public member of the organisation it was transferred to");
  assert.deepEqual(asked, [["newco", "newco-dev"]]);
  asked.length = 0;
  const user = io({ repositoryFacts: async () => facts({ login: "someone2", type: "User" }), publicMember: async (o, l) => { asked.push([o, l]); return true; } });
  assert.deepEqual(await codes(body(), "someone", user), ["asker_not_owner"]);
  assert.deepEqual(asked, [], "an account that is a person's has no members to ask about");
  const gone = (status) => io({ repositoryFacts: async () => { throw Object.assign(new Error(`GitHub answered ${status}`), { status }); } });
  assert.deepEqual(await codes(body(), "someone", gone(404)), ["repository_gone"]);
  await assert.rejects(checkRemoval(parseRemovalBody(body()), "someone", listed, gone(502)), "a failure of GitHub is the check's own");
});

test("the repository's facts carry its owner as GitHub names it", async () => {
  const seen = [];
  const gh = async (path) => { seen.push(path); return { private: false, archived: false, stargazers_count: 1, default_branch: "main", owner: { login: "someone2", type: "User", id: 1 } }; };
  const f = await repositoryFacts("https://github.com/someone/jason-ntfy", gh);
  assert.deepEqual(f.owner, { login: "someone2", type: "User" });
  assert.deepEqual(seen, ["repos/someone/jason-ntfy"]);
});

test("an official plugin is not removed through the public form", async () => {
  let asked = false;
  const watch = io({ repositoryFacts: async () => { asked = true; return facts({ login: "reply-team", type: "Organization" }); }, publicMember: async () => { asked = true; return true; } });
  for (const id of ["reply", "ntfy", "slack", "telegram", "journal-forwarder"]) assert.deepEqual(await codes(body(id), "reply-team-dev", watch), ["id_official"], id);
  assert.equal(asked, false);
});

// The answer says which the asker is: the owning account, or a public member of the owning organisation.
test("the check, its answer and the pull request say whether the asker owns the repository or is a member", async () => {
  const owner = await checkRemoval(parseRemovalBody(body()), "someone", listed, io());
  assert.equal(owner.asker, "owner");
  assert.match(removalReport(owner), /The issue's author, `someone`, is the account that owns the repository/);
  assert.match(removalBody(owner, 7), /at the request of `someone`, the account that owns its repository/);
  const member = await checkRemoval(parseRemovalBody(body("acme-crm")), "acme-dev", listed, io({ publicMember: async () => true }));
  assert.equal(member.asker, "member");
  assert.match(removalReport(member), /The issue's author, `acme-dev`, is a public member of `acme`, the organisation that owns the repository/);
  assert.match(removalBody(member, 7), /at the request of `acme-dev`, a public member of `acme`, the organisation that owns its repository/);
});

// A private member of the owning organisation is not seen by the check; the refusal says what to do.
test("a refusal for an organisation's repository says what a private member does", async () => {
  const refused = await checkRemoval(parseRemovalBody(body("acme-crm")), "acme-dev", listed, io());
  const message = refused.problems[0].message;
  assert.match(message, /make your membership of `?acme`? public/);
  assert.match(message, /say so in this issue/);
  assert.ok(message.length <= 300, "it is shown whole");
  const person = await checkRemoval(parseRemovalBody(body()), "stranger", listed, io());
  assert.doesNotMatch(person.problems[0].message, /membership/);
});
