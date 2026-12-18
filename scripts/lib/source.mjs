// Where a package's bytes come from: a folder on disk (the tests' fixtures), a local checkout of the plugin's
// repository at the pinned commit, or GitHub at the pinned commit.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isHidden, MAX_BYTES, MAX_FILES } from "./digest.mjs";

export function parseRepo(url) {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url ?? "");
  if (!m) throw new Error(`not a GitHub repository URL: ${url}`);
  return { owner: m[1], name: m[2], slug: `${m[1]}/${m[2]}` };
}

// A package's folder is printed into copy-paste commands, so it is held to characters no shell reads.
const SAFE_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

export function cleanPath(path) {
  const p = (path ?? "").replace(/^\/+|\/+$/g, "");
  if (p && !SAFE_PATH.test(p)) throw new Error("a folder path of letters, digits, '.', '_' and '-', with '/' between folders");
  // Windows drops a folder name's trailing dots, so "plugin." or "..." would name another folder there.
  if (p.split("/").some((s) => s.endsWith("."))) throw new Error("a folder path whose folder names do not end in '.'");
  return p;
}

// Whether the named repository holds the commit: behind or equal to its default branch, or the commit of one of the
// 100 tags GitHub lists first. GitHub serves a fork's commits under the upstream's name too, so reading the commit
// alone proves nothing. Tags are read only when the compare does not settle it, and then one page, once: the calls a
// workflow's token has in an hour are shared with the approval and the deploy.
export async function commitReachable(repo, commit, defaultBranch, gh = github) {
  const { slug } = parseRepo(repo);
  try {
    const { status } = await gh(`repos/${slug}/compare/${encodeURIComponent(defaultBranch)}...${commit}`);
    if (status === "behind" || status === "identical") return true;
  } catch (error) {
    if (error.status !== 404 && error.status !== 422) throw error;
  }
  const tags = await gh(`repos/${slug}/tags?per_page=100`);
  return tags.some((t) => t.commit?.sha === commit);
}

// The commenter's permission on this repository, as GitHub says it: admin, maintain, write, triage, read or none.
export async function permissionOf(login, repository = process.env.GITHUB_REPOSITORY, gh = github) {
  if (!/^[A-Za-z0-9-]+(\[bot\])?$/.test(login ?? "") || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository ?? "")) return "none";
  let answer;
  try { answer = await gh(`repos/${repository}/collaborators/${encodeURIComponent(login)}/permission`); } catch (error) {
    if (error.status === 404) return "none";
    throw error;
  }
  return answer.role_name === "maintain" ? "maintain" : answer.permission;
}

// Whether a login is a public member of an organisation: GitHub answers 204 for one, 404 for anyone else and for a
// name that is a person's account rather than an organisation.
export async function publicMember(org, login, gh = github) {
  if (!/^[A-Za-z0-9-]+$/.test(org ?? "") || !/^[A-Za-z0-9-]+$/.test(login ?? "")) return false;
  try { await gh(`orgs/${org}/public_members/${login}`, { raw: true }); return true; } catch (error) {
    if (error.status === 404) return false;
    throw error;
  }
}

// GitHub's answer for a package whose repository was deleted or made private (404), taken down (451), or blocked for
// breaking GitHub's terms (403 whose JSON says "Repository access blocked" with a block reason). A rate limit, any
// other 403 or a server error is not: that entry stays a failure, so nothing is dropped by accident.
export function packageGone(error) {
  if (error?.status === 404 || error?.status === 451) return true;
  if (error?.status !== 403) return false;
  let answer;
  try { answer = JSON.parse(error.body ?? ""); } catch { return false; }
  return answer?.message === "Repository access blocked" && typeof answer.block?.reason === "string";
}

// A warning annotation on the workflow run, where a maintainer sees it on the run's summary.
export function workflowWarning(title, message) {
  const data = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const property = (s) => data(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
  return `::warning title=${property(title)}::${data(message)}`;
}

export function readDirectory(root) {
  const files = new Map();
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, prefix + name + "/");
      else files.set(prefix + name, readFileSync(full));
    }
  };
  walk(root, "");
  return files;
}

export function readLocalGit(dir, commit, path) {
  const git = (args, encoding) => execFileSync("git", ["-C", dir, ...args], { encoding, maxBuffer: 64 * 1024 * 1024 });
  const prefix = path ? path + "/" : "";
  const names = git(["ls-tree", "-r", "-z", "--name-only", commit, ...(path ? ["--", path] : [])], "utf8").split("\0").filter(Boolean);
  const files = new Map();
  for (const name of names) files.set(name.slice(prefix.length), git(["cat-file", "blob", `${commit}:${name}`]));
  return files;
}

export async function github(pathOrUrl, { token = process.env.GITHUB_TOKEN, raw = false } = {}) {
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `https://api.github.com/${pathOrUrl}`;
  const headers = { "User-Agent": "jason-plugin-catalog", Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { headers });
    if (response.ok) return raw ? Buffer.from(await response.arrayBuffer()) : response.json();
    if (attempt < 2 && (response.status >= 500 || response.status === 429)) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
    const error = new Error(`GitHub answered ${response.status} for ${url}`);
    error.status = response.status;
    error.body = (await response.text().catch(() => "")).slice(0, 2000);
    throw error;
  }
}

export async function readGitHub(repo, commit, path) {
  const { slug } = parseRepo(repo);
  const tree = await github(`repos/${slug}/git/trees/${commit}?recursive=1`);
  if (tree.truncated) throw new Error(`the tree of ${slug} is too large to list`);
  const prefix = path ? path + "/" : "";
  const blobs = tree.tree.filter((e) => e.type === "blob" && e.path.startsWith(prefix) && !isHidden(e.path.slice(prefix.length)));
  if (blobs.length > MAX_FILES || blobs.reduce((n, b) => n + (b.size ?? 0), 0) > MAX_BYTES) {
    const error = new Error("package_too_large"); error.code = "package_too_large"; throw error;
  }
  const files = new Map();
  for (const blob of blobs) {
    const encoded = blob.path.split("/").map(encodeURIComponent).join("/");
    files.set(blob.path.slice(prefix.length), await github(`https://raw.githubusercontent.com/${slug}/${commit}/${encoded}`, { raw: true }));
  }
  return files;
}

// The owner is the account GitHub names now: the API follows a rename or a transfer, so it may differ from the name in
// the URL that was listed.
export async function repositoryFacts(repo, gh = github) {
  const { slug } = parseRepo(repo);
  const r = await gh(`repos/${slug}`);
  return {
    public: r.private === false && r.visibility !== "internal",
    archived: r.archived === true,
    stars: r.stargazers_count ?? 0,
    repositoryUpdatedAt: r.pushed_at ?? null,
    license: r.license?.spdx_id && r.license.spdx_id !== "NOASSERTION" ? r.license.spdx_id : null,
    defaultBranch: r.default_branch,
    owner: { login: r.owner?.login ?? null, type: r.owner?.type ?? null },
  };
}

export async function headCommit(repo, ref) {
  const { slug } = parseRepo(repo);
  return (await github(`repos/${slug}/commits/${encodeURIComponent(ref)}`)).sha;
}
