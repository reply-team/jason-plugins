#!/usr/bin/env node
// Checks the plugin a submission issue names, or the request a removal issue makes, and prints the comment to post
// (or to put in place of the last one).
//   ISSUE_BODY='…' ASKER=<issue author> REMOVAL=<true|false> node scripts/validate-submission.mjs [--out comment.md]
// Exit code 0 when the package can be listed (or the plugin removed), 1 when not, 2 on an error of the check itself.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkRemoval, checkSubmission, failureReport, parseIssueBody, parseRemovalBody, removalReport, report } from "./lib/submission.mjs";
import { commitReachable, github, headCommit, parseRepo, publicMember, readGitHub, repositoryFacts } from "./lib/source.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;
const registry = JSON.parse(readFileSync(join(root, "registry.json"), "utf8"));
const io = {
  repositoryFacts,
  headCommit,
  commitReachable,
  publicMember,
  readPackage: readGitHub,
  hasRootFile: async (repo, commit, pattern) => {
    const tree = await github(`repos/${parseRepo(repo).slug}/git/trees/${commit}`);
    return tree.tree.some((e) => e.type === "blob" && pattern.test(e.path));
  },
};
try {
  const body = process.env.ISSUE_BODY ?? "";
  const [result, text] = process.env.REMOVAL === "true"
    ? await checkRemoval(parseRemovalBody(body), process.env.ASKER, registry, io).then((r) => [r, removalReport(r)])
    : await checkSubmission(parseIssueBody(body), registry, io).then((r) => [r, report(r)]);
  if (out) writeFileSync(out, text + "\n"); else console.log(text);
  process.exit(result.ok ? 0 : 1);
} catch (error) {
  const text = failureReport(error);
  if (out) writeFileSync(out, text + "\n"); else console.error(text);
  process.exit(2);
}
