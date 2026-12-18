// The workflows run on issues any person opens once the repository is public. These tests hold the parts of them
// that keep that safe; what only a real run shows is said in the pull request that wrote them.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parseYaml } from "../scripts/lib/yaml.mjs";

const dir = new URL("../.github/workflows/", import.meta.url);
const names = readdirSync(dir).filter((n) => n.endsWith(".yml")).sort();
const text = (name) => readFileSync(new URL(name, dir), "utf8");
const yaml = (name) => parseYaml(text(name));
const steps = (name, job) => yaml(name).jobs[job].steps;
const runs = (name) => Object.values(yaml(name).jobs).flatMap((j) => j.steps ?? []).filter((s) => s.run).map((s) => s.run);

test("the four workflows are the ones these tests read", () => {
  assert.deepEqual(names, ["approve-submission.yml", "deploy.yml", "test.yml", "validate-submission.yml"]);
});

test("every action is pinned by a full commit sha, with its tag beside it", () => {
  for (const name of names) {
    const uses = text(name).split(/\r?\n/).filter((l) => /^\s*(- )?uses:/.test(l));
    assert.ok(uses.length > 0, name);
    for (const line of uses) assert.match(line, /uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `${name}: ${line.trim()}`);
  }
});

test("no event text is put into a command line; it reaches a step only through env", () => {
  for (const name of names) for (const run of runs(name)) assert.ok(!run.includes("${{"), `${name}: ${run}`);
});

test("no checkout keeps its token in .git/config", () => {
  for (const name of names) {
    for (const step of Object.values(yaml(name).jobs).flatMap((j) => j.steps ?? [])) {
      if (String(step.uses ?? "").startsWith("actions/checkout@")) assert.equal(step.with?.["persist-credentials"], false, name);
    }
  }
});

test("a check run is bounded in time, and its concurrency sits on the job", () => {
  const job = yaml("validate-submission.yml").jobs.validate;
  assert.equal(job["timeout-minutes"], 5);
  assert.equal(yaml("validate-submission.yml").concurrency, undefined, "on the job, so a comment that starts nothing cancels nothing");
});

test("/recheck is taken from the issue's author or a maintainer, on an open issue, and the bot edits one comment", () => {
  const job = yaml("validate-submission.yml").jobs.validate;
  assert.match(job.if, /github\.event\.comment\.user\.login == github\.event\.issue\.user\.login/);
  assert.match(job.if, /fromJSON\('\["OWNER", "MEMBER", "COLLABORATOR"\]'\), github\.event\.comment\.author_association/);
  assert.match(job.if, /github\.event\.issue\.state == 'open'/);
  const mark = steps("validate-submission.yml", "mark").find((s) => s.name === "Say the check is running").run;
  assert.match(mark, /startswith\("<!-- jason-plugins:submission -->"\)/);
  const answer = steps("validate-submission.yml", "validate").find((s) => s.name === "Answer in the issue").run;
  assert.match(answer, /--method PATCH "repos\/\$GH_REPO\/issues\/comments\/\$COMMENT" -F body=@comment\.md/);
});

test("the approval starts from a maintainer's /approve comment, never from a label or a bot comment", () => {
  const w = yaml("approve-submission.yml");
  assert.deepEqual(Object.keys(w.on), ["issue_comment"]);
  assert.match(w.jobs.approve.if, /startsWith\(github\.event\.comment\.body, '\/approve '\)/);
  const all = text("approve-submission.yml");
  assert.ok(!/labeled|CHECK_COMMENT|jason-plugins:submission/.test(all), "nothing reads the check's comment");
  const env = steps("approve-submission.yml", "approve").find((s) => s.id === "entry").env;
  assert.deepEqual(Object.keys(env).sort(), ["ASKER", "COMMENTER", "COMMENT_BODY", "GITHUB_TOKEN", "ISSUE", "ISSUE_BODY", "REMOVAL"]);
  assert.equal(w.jobs.approve["timeout-minutes"], 5);
});

test("the App token is narrowed, and GITHUB_TOKEN holds only what each workflow uses", () => {
  const app = steps("approve-submission.yml", "approve").find((s) => String(s.uses).startsWith("actions/create-github-app-token@"));
  assert.deepEqual(Object.keys(app.with).filter((k) => k.startsWith("permission-")).sort(), ["permission-contents", "permission-pull-requests"]);
  assert.equal(app.with["permission-contents"], "write");
  assert.equal(app.with["permission-pull-requests"], "write");
  assert.ok(!("owner" in app.with) && !("repositories" in app.with), "this repository only");
  assert.deepEqual(yaml("approve-submission.yml").permissions, { contents: "read", issues: "write" });
  assert.deepEqual(yaml("validate-submission.yml").permissions, { contents: "read", issues: "write" });
  assert.deepEqual(yaml("test.yml").permissions, { contents: "read" });
  const deploy = yaml("deploy.yml");
  assert.deepEqual(deploy.permissions, { contents: "read" }, "the build parses third-party packages with read rights only");
  assert.equal(deploy.jobs.build.permissions, undefined);
  assert.deepEqual(deploy.jobs.deploy.permissions, { actions: "read", pages: "write", "id-token": "write" });
});

test("the listing branch is pushed with the App token, so test.yml runs on the listing pull request", () => {
  const open = steps("approve-submission.yml", "approve").find((s) => s.name === "Open the pull request").run;
  assert.match(open, /git push --force "https:\/\/x-access-token:\$\{APP_TOKEN\}@github\.com\/\$\{GH_REPO\}\.git" "\$branch"/);
  assert.ok(!/git push[^\n]*origin/.test(open));
  assert.match(open, /--body-file pr-body\.md/);
});

// One account keeps at most one check running, across all of its issues, so many issues cannot hold many runners.
test("a check runs one at a time per submitter, which also bounds each issue", () => {
  const job = yaml("validate-submission.yml").jobs.validate;
  assert.equal(job.concurrency.group, "validate-submission-${{ github.event.issue.user.login }}");
  assert.equal(job.concurrency["cancel-in-progress"], true);
});

// A run that never finishes must not leave an earlier pass standing: the comment says "checking" and `checked` goes
// before the package is read. That is a job of its own, grouped per issue, so a run of the same author's other issue,
// which cancels this run's check, cannot cancel the mark; the check needs it.
test("a check is marked as running by a job of its own, one per issue, which the check needs", () => {
  const w = yaml("validate-submission.yml");
  const { mark, validate } = w.jobs;
  assert.ok(mark, "a mark job");
  assert.equal(mark.if, validate.if, "the same runs");
  assert.equal(mark.concurrency.group, "validate-mark-${{ github.event.issue.number }}");
  assert.equal(mark.concurrency["cancel-in-progress"], false);
  assert.equal(mark["timeout-minutes"], 2);
  assert.deepEqual(mark.permissions, undefined, "the workflow's contents: read and issues: write");
  assert.equal(validate.needs, "mark");
  assert.ok(!mark.steps.some((s) => s.uses), "it runs nothing of the repository");
  const run = mark.steps.find((s) => s.name === "Say the check is running").run;
  assert.match(run, /--remove-label checked/);
  assert.match(run, /<!-- jason-plugins:submission -->/);
  assert.match(run, /--method PATCH "repos\/\$GH_REPO\/issues\/comments\/\$id"/);
  assert.match(run, /echo "comment=\$id" >> "\$GITHUB_OUTPUT"/);
  assert.equal(mark.outputs.comment, "${{ steps.comment.outputs.comment }}");
  assert.ok(!validate.steps.some((s) => s.name === "Say the check is running"), "not in the check job");
});

// An edit made while a check runs starts a run of its own, whose mark follows the edit. The older run answers only if
// the issue still reads as the text it checked, so its pass cannot land on the edited text.
test("the check answers only for the issue's text as it still is, in the comment the mark found", () => {
  const answer = steps("validate-submission.yml", "validate").find((s) => s.name === "Answer in the issue");
  assert.equal(answer.env.ISSUE_BODY, "${{ github.event.issue.body }}");
  assert.equal(answer.env.COMMENT, "${{ needs.mark.outputs.comment }}");
  const run = answer.run;
  const read = run.indexOf('gh api "repos/$GH_REPO/issues/$ISSUE" --jq');
  assert.ok(read >= 0, "it reads the issue again");
  assert.ok(read < run.indexOf("--method PATCH"), "before it writes");
  assert.match(run, /\[ "\$now" != "\$\(printf '%s' "\$ISSUE_BODY"\)" \]/);
  assert.match(run, /--method PATCH "repos\/\$GH_REPO\/issues\/comments\/\$COMMENT" -F body=@comment\.md/);
  assert.match(run, /case "\$COMMENT" in ''\|\*\[!0-9\]\*\)/, "a comment id is digits");
});

// GITHUB_TOKEN has 1,000 REST calls an hour for this repository, shared with the approval and the deploy: a run lists
// the issue's comments once, one page, and never pages through them.
test("a check run lists the issue's comments once, one page of 100", () => {
  const all = text("validate-submission.yml");
  assert.ok(!all.includes("--paginate"), "no paging");
  assert.equal(all.split('issues/$ISSUE/comments?per_page=100"').length - 1, 1, "one listing");
});

test("test and deploy are bounded in time", () => {
  assert.equal(yaml("test.yml").jobs.test["timeout-minutes"], 15);
  assert.equal(yaml("deploy.yml").jobs.build["timeout-minutes"], 15);
  assert.equal(yaml("deploy.yml").jobs.deploy["timeout-minutes"], 15);
});

// The site's address is the builder's to know: the deploy names no address of its own. The repository variable, when
// it is set, names another; when it is not, the empty value is dropped so the builder's own address is written.
test("the deploy builds with the builder's own address unless the repository variable names another", () => {
  const all = text("deploy.yml");
  assert.ok(!/github\.io|--base-url|PAGES_URL/.test(all), "no address of the deploy's own");
  const build = steps("deploy.yml", "build").find((s) => s.name === "Build the catalog");
  assert.equal(build.env.CATALOG_BASE_URL, "${{ vars.CATALOG_BASE_URL }}");
  assert.match(build.run, /^\[ -n "\$CATALOG_BASE_URL" \] \|\| unset CATALOG_BASE_URL\nnode scripts\/build-catalog\.mjs\n?$/);
});

// "Remove my plugin" is the third issue form. Its issues carry the `removal` label and go through the same two
// workflows: the check answers in the issue, and a maintainer's `/approve <id>` opens the pull request.
test("the remove form asks for the plugin id and labels its issue removal", () => {
  const form = parseYaml(readFileSync(new URL("../.github/ISSUE_TEMPLATE/remove-plugin.yml", import.meta.url), "utf8"));
  assert.deepEqual(form.labels, ["removal"]);
  const fields = form.body.filter((f) => f.type !== "markdown");
  assert.equal(fields[0].attributes.label, "Plugin id");
  assert.equal(fields[0].validations.required, true);
});

test("both workflows take a removal issue, and learn who asked from the event, never from the text", () => {
  const check = yaml("validate-submission.yml").jobs.validate;
  const approve = yaml("approve-submission.yml").jobs.approve;
  for (const job of [check, approve]) assert.match(job.if, /contains\(github\.event\.issue\.labels\.\*\.name, 'submission'\) \|\| contains\(github\.event\.issue\.labels\.\*\.name, 'removal'\)/);
  for (const env of [check.steps.find((s) => s.id === "check").env, approve.steps.find((s) => s.id === "entry").env]) {
    assert.equal(env.ASKER, "${{ github.event.issue.user.login }}");
    assert.equal(env.REMOVAL, "${{ contains(github.event.issue.labels.*.name, 'removal') }}");
  }
  const open = approve.steps.find((s) => s.name === "Open the pull request");
  assert.equal(open.env.TITLE, "${{ steps.entry.outputs.title }}");
  assert.match(open.run, /git commit -m "\$TITLE"/);
  assert.match(open.run, /--title "\$TITLE"/);
});
