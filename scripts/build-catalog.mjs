#!/usr/bin/env node
// Builds site/catalog.json, site/plugins/<id>.json and site/llms.txt from registry.json.
//
//   node scripts/build-catalog.mjs [--local owner/name=/path/to/checkout]... [--offline] [--base-url URL] [--check]
//
// For each installable registry entry it takes the package at the pinned commit (from GitHub, or from a local checkout
// named with --local), reads and checks plugin.yaml, computes the content digest, and adds the repository's stars,
// last push and licence. A Coming soon entry has no package: it is listed from the registry alone. --offline asks GitHub nothing and keeps the repository facts of the catalog already on disk.
// --check builds everything and writes nothing. Exit code 1 when any entry is refused.
// An entry whose repository GitHub says is gone (deleted, made private, taken down) is skipped, not refused: it is
// left out of the catalog with a warning annotation on the run, and the rest is built and deployed. A maintainer
// then fixes or removes it in registry.json.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildComingSoon, buildPlugin, CATALOG_BASE_URL, llmsTxt, LINKS, related, SCHEMA_VERSION, validateRegistryEntry } from "./lib/catalog.mjs";
import { cleanPath, packageGone, parseRepo, readGitHub, readLocalGit, repositoryFacts, workflowWarning } from "./lib/source.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const values = (name) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []));
const local = new Map(values("--local").map((v) => { const [slug, ...dir] = v.split("="); return [slug.toLowerCase(), dir.join("=")]; }));
const offline = flag("--offline");
const baseUrl = values("--base-url")[0] ?? process.env.CATALOG_BASE_URL ?? CATALOG_BASE_URL;

const registry = JSON.parse(readFileSync(join(root, "registry.json"), "utf8"));
const catalogPath = join(root, "site", "catalog.json");
const previous = existsSync(catalogPath) ? JSON.parse(readFileSync(catalogPath, "utf8")) : { plugins: [] };
const previousById = new Map(previous.plugins.map((p) => [p.id, p]));

const factsCache = new Map();
async function factsFor(entry) {
  const kept = previousById.get(entry.id);
  const fallback = { license: kept?.license ?? null, stars: kept?.stars ?? 0, repositoryUpdatedAt: kept?.repositoryUpdatedAt ?? null };
  if (offline) return fallback;
  const { slug } = parseRepo(entry.repo);
  if (!factsCache.has(slug)) factsCache.set(slug, repositoryFacts(entry.repo).catch((error) => { console.warn(`! ${slug}: ${error.message}; keeping the facts on disk`); return null; }));
  return (await factsCache.get(slug)) ?? fallback;
}

async function filesFor(entry) {
  const path = cleanPath(entry.path);
  const dir = local.get(parseRepo(entry.repo).slug.toLowerCase());
  if (dir) return readLocalGit(dir, entry.commit, path);
  if (offline) throw new Error(`--offline needs --local ${parseRepo(entry.repo).slug}=<checkout>`);
  return readGitHub(entry.repo, entry.commit, path);
}

// The pictures the site holds for a plugin: its icon tile, and one image per caption the registry gives.
function assetsFor(entry) {
  const at = (path) => (existsSync(join(root, "site", path)) ? path : null);
  return {
    icon: at(`assets/icons/${entry.id}.svg`),
    screenshots: (entry.screenshots ?? []).map((caption, i) => ({ src: at(`assets/shots/${entry.id}-${i + 1}.jpg`), caption })).filter((s) => s.src),
  };
}

const plugins = [], details = [], refused = [], skipped = [];
const seen = new Set();
for (const entry of registry.plugins) {
  let problems = validateRegistryEntry(entry, registry.categories);
  if (seen.has(entry.id)) problems.push({ path: "id", code: "id_duplicate", message: `${entry.id} is listed twice` });
  seen.add(entry.id);
  if (!problems.length) {
    try {
      const built = entry.availability === "coming-soon"
        ? buildComingSoon(entry, assetsFor(entry))
        : buildPlugin(entry, await filesFor(entry), await factsFor(entry), assetsFor(entry));
      problems = built.problems;
      if (!problems.length) { plugins.push(built.plugin); details.push(built.detail); }
    } catch (error) {
      if (packageGone(error)) {
        skipped.push(entry.id);
        console.log(workflowWarning("Listing skipped", `${entry.id}: ${error.message}. It is left out of the catalog; fix or remove its entry in registry.json.`));
        continue;
      }
      problems = [{ path: "(package)", code: error.code ?? "package_unreadable", message: error.message }];
    }
  }
  if (problems.length) { refused.push({ id: entry.id, problems }); console.error(`x ${entry.id}\n${problems.map((p) => `    ${p.path}: ${p.code}: ${p.message}`).join("\n")}`); }
  else if (plugins.at(-1).availability === "coming-soon") console.log(`+ ${entry.id} coming soon`);
  else console.log(`+ ${entry.id} ${plugins.at(-1).version} ${plugins.at(-1).digest.slice(0, 19)}`);
}

plugins.sort((a, b) => a.id.localeCompare(b.id));
const catalog = {
  schemaVersion: SCHEMA_VERSION,
  generatedAt: new Date().toISOString(),
  marketplace: registry.marketplace,
  runtime: registry.runtime,
  links: { ...LINKS, submit: `${registry.marketplace}/issues/new?template=submit-plugin.yml`, update: `${registry.marketplace}/issues/new?template=update-plugin.yml`, remove: `${registry.marketplace}/issues/new?template=remove-plugin.yml` },
  categories: registry.categories,
  featured: (registry.featured ?? []).filter((id) => plugins.some((p) => p.id === id)),
  counts: {
    plugins: plugins.length,
    installable: plugins.filter((p) => p.availability === "installable").length,
    comingSoon: plugins.filter((p) => p.availability === "coming-soon").length,
    authors: new Set(plugins.map((p) => p.author)).size,
    official: plugins.filter((p) => p.sourceType === "official").length,
  },
  plugins,
};
// A rebuild that changed nothing keeps the old file, so the daily refresh commits only real changes.
const same = (a, b) => JSON.stringify({ ...a, generatedAt: 0 }) === JSON.stringify({ ...b, generatedAt: 0 });
if (same(catalog, previous)) catalog.generatedAt = previous.generatedAt;

if (!flag("--check")) {
  const out = join(root, "site", "plugins");
  mkdirSync(out, { recursive: true });
  // A skipped entry's page goes with its card: only what the catalog lists keeps a file.
  for (const name of readdirSync(out)) if (name.endsWith(".json") && (!seen.has(name.slice(0, -5)) || skipped.includes(name.slice(0, -5)))) rmSync(join(out, name));
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 1) + "\n");
  for (const detail of details) {
    const plugin = plugins.find((p) => p.id === detail.id);
    writeFileSync(join(out, `${detail.id}.json`), JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...detail, related: related(plugin, plugins) }, null, 1) + "\n");
  }
  writeFileSync(join(root, "site", "llms.txt"), llmsTxt(catalog, baseUrl));
}
console.log(`${plugins.length} listed, ${refused.length} refused, ${skipped.length} skipped`);
process.exit(refused.length ? 1 : 0);
