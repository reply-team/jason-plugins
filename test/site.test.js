// The catalog card and the plugin page, rendered with a small stand-in for the DOM: what they show comes from
// catalog.json and plugins/<id>.json alone, and every value reaches the page as text, never as markup.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

class Node {
  constructor(tag) { this.tag = tag; this.attributes = {}; this.children = []; this.className = ""; this._text = null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener() {}
  replaceWith() {}
  remove() {}
  replaceChildren(...nodes) { this.children = nodes; }
  get classList() { return { add: (name) => { this.className = `${this.className} ${name}`.trim(); } }; }
  append(...nodes) { this.children.push(...nodes); }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text ?? this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  find(className) { return this.all().find((n) => n.className.split(" ").includes(className)); }
  all() { return [this, ...this.children.filter((c) => typeof c !== "string").flatMap((c) => c.all())]; }
}
// The module also wires the page's copy buttons and catalog links when it loads; here those find nothing to wire.
globalThis.document = { createElement: (tag) => new Node(tag), createElementNS: (_, tag) => new Node(tag), addEventListener() {}, querySelectorAll: () => [] };
globalThis.fetch = async () => ({ ok: true, json: async () => catalog });
const catalog = JSON.parse(readFileSync(new URL("../site/catalog.json", import.meta.url), "utf8"));
const { formatDate, initials, pluginCard, pluginRow, safeUrl } = await import("../site/assets/js/shared.js");
const { pluginPage } = await import("../site/assets/js/plugin-page.js");
const { buildComingSoon } = await import("../scripts/lib/catalog.mjs");

const byId = (id) => catalog.plugins.find((p) => p.id === id);
const detailOf = (id) => JSON.parse(readFileSync(new URL(`../site/plugins/${id}.json`, import.meta.url), "utf8"));
const render = (plugin, detail) => { const main = new Node("main"); main.append(...pluginPage(plugin, detail, catalog)); return main; };
const page = (id) => render({ ...byId(id), ...detailOf(id) }, detailOf(id));
const badges = (node) => node.all().filter((n) => n.className.startsWith("badge")).map((n) => n.textContent);
const hasStar = (node) => node.all().some((n) => n.attributes.class === "star");
// The catalog lists no Coming soon entry today and the site still renders one, so one is made here as the builder makes it.
const soon = buildComingSoon({ id: "acme", availability: "coming-soon", name: "Acme", description: "Does a thing.", kind: "provider", category: "CRM", tags: ["crm"], sourceType: "official" });
// An outside author's entry as the builder writes one: the repository's stars, a version and a digest.
const community = { ...byId("ntfy"), id: "someone-ntfy", author: "someone", sourceType: "community", stars: 12, verificationStatus: "unverified" };
const VERSION = /\bv\d/;

test("a card shows the name, author, kind, description, category and version; ours show Official, not stars", () => {
  const p = byId("ntfy");
  const card = pluginCard(p);
  assert.equal(card.tag, "a");
  assert.equal(card.attributes.href, "plugin.html?id=ntfy");
  assert.equal(card.find("card__name").textContent, "ntfy");
  assert.equal(card.find("card__desc").textContent, p.description);
  assert.match(card.find("card__by").textContent, /^Reply team.*Notification/);
  assert.equal(card.find("card__meta").textContent, `Notifications · v${p.version}`);
  assert.deepEqual(badges(card), ["Official"]);
  assert.ok(!hasStar(card) && !/star/i.test(card.textContent), "no star count");
  const images = card.all().filter((n) => n.tag === "img").map((n) => n.attributes.src);
  assert.ok(images.includes(p.icon) && images.includes(p.screenshots[0].src), "the logo tile and the cover");
  const row = pluginRow(p);
  assert.deepEqual(badges(row), ["Official"]);
  assert.ok(!hasStar(row) && !/star/i.test(row.textContent));
  for (const id of ["reply", "slack", "telegram", "journal-forwarder"]) assert.deepEqual(badges(pluginCard(byId(id))), ["Official"], id);
});

test("an outside author's card keeps the repository's stars and carries no Official mark", () => {
  for (const node of [pluginCard(community), pluginRow(community)]) {
    assert.ok(hasStar(node), "the star");
    assert.match(node.textContent, /12 stars/);
    assert.deepEqual(badges(node), []);
    assert.match(node.textContent, /@someone/);
  }
});

test("a Coming soon card says so, by the Reply team, with no version, no stars and nothing to install", () => {
  for (const p of [soon.plugin]) {
    const id = p.id;
    for (const variant of ["card", "feature", "medium", "compact"]) {
      const card = pluginCard(p, { variant });
      assert.deepEqual(badges(card), ["Coming soon"], `${id} ${variant}`);
      assert.ok(!hasStar(card) && !VERSION.test(card.textContent) && !/null|undefined|install/i.test(card.textContent), `${id} ${variant}: ${card.textContent}`);
      assert.ok(card.textContent.includes(p.name));
    }
    assert.match(pluginCard(p).find("card__by").textContent, /^Reply team/);
    assert.equal(pluginCard(p).find("card__meta").textContent, `${p.category} · Coming soon`);
    const row = pluginRow(p);
    assert.deepEqual(badges(row), ["Coming soon"]);
    assert.ok(!hasStar(row) && !VERSION.test(row.textContent) && !/null|undefined/.test(row.textContent), row.textContent);
  }
});

test("a Coming soon page has no install command, version, digest, stars or prompt", () => {
  for (const id of [soon.plugin.id]) {
    const main = render({ ...soon.plugin, ...soon.detail }, soon.detail);
    const text = main.textContent;
    assert.ok(badges(main).includes("Coming soon"), id);
    assert.ok(!/jason plugin|Install|Digest|Version|Stars|Commit|Copy prompt|null|undefined/.test(text), `${id}: ${text}`);
    for (const cls of ["cta", "cmd", "install", "asks", "readme"]) assert.equal(main.find(cls), undefined, `${id}: .${cls}`);
    assert.match(text, /Reply team/);
    assert.match(text, /cannot be installed yet/);
  }
});

test("an official page shows Official and no star count; an outside author's page shows its stars", () => {
  const official = page("ntfy");
  assert.ok(badges(official).includes("Official"));
  assert.match(official.textContent, /jason plugin install ntfy/);
  assert.ok(!/Stars/.test(official.find("plugin-side").textContent));
  const detail = detailOf("ntfy");
  const outside = render({ ...detail, ...community }, detail);
  assert.match(outside.find("plugin-side").textContent, /Stars12/);
  assert.ok(badges(official.find("plugin-head")).includes("Official"));
  assert.deepEqual(badges(outside.find("plugin-head")).slice(0, 1), ["Community"]);
  assert.ok(!badges(outside.find("plugin-head")).includes("Official"));
});

test("an outside author's page offers no jason install command: it says so and shows the steps by hand", () => {
  const detail = { ...detailOf("ntfy"), install: { command: null, unix: ["git clone https://github.com/someone/jason-ntfy jason-plugin-src-someone-ntfy"], windows: ["git clone https://github.com/someone/jason-ntfy jason-plugin-src-someone-ntfy"] } };
  const outside = render({ ...detail, ...community, installCommand: null }, detail);
  assert.ok(!/jason plugin install|Install with one command/.test(outside.textContent), outside.textContent);
  assert.equal(outside.find("cta__label"), undefined);
  assert.match(outside.find("install").textContent, /not one of Jason's own/);
  assert.match(outside.find("install").textContent, /By hand: macOS \/ Linux/);
  assert.match(outside.find("install").textContent, /grant what it asks for/);
  assert.match(outside.textContent, /Not ours/);
  assert.match(page("ntfy").find("install").textContent, /jason plugin install ntfy/);
});

test("a plugin without pictures falls back to its initials", () => {
  const card = pluginCard({ ...byId("ntfy"), icon: null, screenshots: [] });
  assert.ok(card.all().every((n) => n.tag !== "img"));
  assert.ok(card.all().some((n) => n.textContent === "N"));
});

test("every plugin of the catalog renders a card and a page", () => {
  for (const p of catalog.plugins) {
    assert.ok(pluginCard(p).textContent.includes(p.name), p.id);
    assert.ok(page(p.id).textContent.includes(p.name), p.id);
  }
});

test("text from the catalog stays text", () => {
  const card = pluginCard({ ...byId("ntfy"), id: "a b&c", name: "<img src=x onerror=alert(1)>", description: "<script>x</script>" });
  assert.equal(card.find("card__name").textContent, "<img src=x onerror=alert(1)>");
  assert.ok(card.all().every((n) => n.tag !== "script" && !(n.tag === "img" && /onerror|<|x$/.test(n.attributes.src ?? ""))));
  assert.equal(card.attributes.href, "plugin.html?id=a%20b%26c");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("https://github.com/reply-team/jason-ai"), "https://github.com/reply-team/jason-ai");
});

test("small helpers", () => {
  assert.equal(initials("Google Sheets"), "GS");
  assert.equal(initials("ntfy"), "N");
  assert.equal(formatDate("2026-12-12T09:00:00Z"), "12 Dec 2026");
});
