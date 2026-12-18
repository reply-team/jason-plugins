#!/usr/bin/env node
// Writes an approved submission into registry.json, or takes an approved removal out of it. The approval is a comment
// `/approve <commit>` on a submission, or `/approve <plugin id>` on a removal: GitHub is asked whether its author has
// write access to this repository. A submission's package is checked again at exactly the commit typed there; a
// removal's id must be the one the issue names, and the issue's author must still own the repository the catalog
// lists for it (the owner GitHub names now, or a public member of that organisation). No other comment is read, so
// nothing a submitter writes can name what is listed or removed.
//   COMMENT_BODY='/approve <sha>' COMMENTER=<login> ISSUE_BODY='…' ISSUE=<n> ASKER=<issue author> REMOVAL=<true|false> \
//     node scripts/approve-submission.mjs --out comment.md --pr-body pr-body.md
// Exit code 0 when registry.json was written, 1 when the approval was refused, 2 on an error of the check itself.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyEntry, applyRemoval, approvalReport, checkApproval, checkRemovalApproval, code, formatRegistry, listingBody, logLines,
  removalApprovalReport, removalBody,
} from "./lib/submission.mjs";
import { commitReachable, github, headCommit, parseRepo, permissionOf, publicMember, readGitHub, repositoryFacts } from "./lib/source.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const write = (name, text) => { if (option(name)) writeFileSync(option(name), text + "\n"); else console.log(text); };
const output = (pairs) => { if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, Object.entries(pairs).map(([k, v]) => `${k}=${v}\n`).join(""), { flag: "a" }); };
const registryPath = join(root, "registry.json");
const registry = JSON.parse(readFileSync(registryPath, "utf8"));
const removal = process.env.REMOVAL === "true";
const io = {
  repositoryFacts, headCommit, commitReachable, readPackage: readGitHub, publicMember,
  permission: (login) => permissionOf(login),
  hasRootFile: async (repo, commit, pattern) => (await github(`repos/${parseRepo(repo).slug}/git/trees/${commit}`)).tree.some((f) => f.type === "blob" && pattern.test(f.path)),
};
const asked = { comment: process.env.COMMENT_BODY, login: process.env.COMMENTER, issueBody: process.env.ISSUE_BODY };
try {
  if (removal) {
    const result = await checkRemovalApproval({ ...asked, asker: process.env.ASKER }, registry, io);
    write("--out", removalApprovalReport(result));
    if (!result.ok) { console.error(logLines(result.problems)); process.exit(1); }
    writeFileSync(registryPath, formatRegistry(applyRemoval(registry, result.entry.id)));
    write("--pr-body", removalBody(result, process.env.ISSUE));
    console.log(`removed ${result.entry.id}`);
    output({ id: result.entry.id, title: `Remove ${result.entry.id}` });
  } else {
    const result = await checkApproval(asked, registry, io);
    write("--out", approvalReport(result));
    if (!result.ok) { console.error(logLines(result.problems)); process.exit(1); }
    writeFileSync(registryPath, formatRegistry(applyEntry(registry, result.entry)));
    write("--pr-body", listingBody(result, process.env.ISSUE));
    console.log(`${result.update ? "updated" : "added"} ${result.entry.id} at ${result.entry.commit}`);
    output({ id: result.entry.id, title: `${result.update ? "Update" : "Add"} ${result.entry.id} at ${result.entry.commit.slice(0, 12)}` });
  }
} catch (error) {
  write("--out", `### The approval could not run\n\n${code(error?.message ?? error)}\n\nNothing was changed. Approve again to retry.`);
  console.error(error);
  process.exit(2);
}
