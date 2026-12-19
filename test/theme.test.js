// The theme of the site: the device's own until a person picks one with the toggle, the pick kept in localStorage alone
// and applied before the first paint, and both palettes held to WCAG AA. The script runs here against a small stand-in
// for the page; the stylesheet and the four pages are read as text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const KEY = "jason-plugins-theme";

/** A page and a storage as the script touches them. `listeners` collects what it wires; `html` is <html>'s attributes. */
function page({ stored, refuses = false, hasToggle = true } = {}) {
  const html = new Map();
  const listeners = { document: {}, window: {}, button: {} };
  const items = new Map(stored ? [[KEY, stored]] : []);
  const button = {
    hidden: true, attrs: new Map(),
    setAttribute(name, value) { this.attrs.set(name, value); },
    addEventListener(type, fn) { listeners.button[type] = fn; },
  };
  const status = { textContent: "" };
  const storage = {
    getItem: (key) => { if (refuses) throw new Error("denied"); return items.get(key) ?? null; },
    setItem: (key, value) => { if (refuses) throw new Error("denied"); items.set(key, String(value)); },
    removeItem: (key) => { if (refuses) throw new Error("denied"); items.delete(key); },
  };
  globalThis.document = {
    documentElement: { setAttribute: (n, v) => html.set(n, v), removeAttribute: (n) => html.delete(n) },
    addEventListener: (type, fn) => { listeners.document[type] = fn; },
    querySelector: (selector) => (selector === "[data-theme-toggle]" ? (hasToggle ? button : null) : selector === "[data-theme-status]" ? status : null),
  };
  globalThis.addEventListener = (type, fn) => { listeners.window[type] = fn; };
  if (refuses) Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("denied"); } });
  else Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  return { html, listeners, items, button, status, storage };
}
const cleanup = () => { for (const name of ["document", "addEventListener", "localStorage", "JasonTheme"]) delete globalThis[name]; };
let n = 0;
/** Loads the script afresh, as a page load does, and fires DOMContentLoaded. */
async function load(options) {
  const p = page(options);
  await import(`../site/assets/js/theme.js?load=${++n}`);
  p.listeners.document.DOMContentLoaded?.();
  return p;
}

test("without a pick the page follows the device: no data-theme, nothing stored, the toggle says system", async () => {
  const p = await load();
  try {
    assert.equal(p.html.has("data-theme"), false);
    assert.equal(p.items.size, 0);
    assert.equal(p.button.hidden, false, "the toggle shows once the script runs");
    assert.equal(p.button.attrs.get("data-mode"), "system");
    assert.match(p.button.attrs.get("aria-label"), /^Color theme: system\. Switch to light\.$/);
  } finally { cleanup(); }
});

test("a stored pick is on <html> as soon as the script runs, before the page is parsed", async () => {
  for (const pick of ["light", "dark"]) {
    const p = page({ stored: pick });
    await import(`../site/assets/js/theme.js?load=${++n}`);
    try {
      assert.equal(p.html.get("data-theme"), pick, `${pick} applied with no DOMContentLoaded`);
    } finally { cleanup(); }
  }
});

test("the toggle cycles system, light, dark, system; the pick is kept, and system is no key at all", async () => {
  const p = await load();
  try {
    const click = () => p.listeners.button.click();
    click();
    assert.equal(p.html.get("data-theme"), "light");
    assert.equal(p.items.get(KEY), "light");
    assert.equal(p.button.attrs.get("aria-label"), "Color theme: light. Switch to dark.");
    assert.equal(p.status.textContent, "Color theme: light.");
    click();
    assert.equal(p.html.get("data-theme"), "dark");
    assert.equal(p.items.get(KEY), "dark");
    assert.equal(p.button.attrs.get("data-mode"), "dark");
    click();
    assert.equal(p.html.has("data-theme"), false);
    assert.equal(p.items.has(KEY), false, "system removes the key");
    assert.equal(p.button.attrs.get("aria-label"), "Color theme: system. Switch to light.");
  } finally { cleanup(); }
});

test("a stored value that is not a theme is the device's choice", async () => {
  const p = await load({ stored: "sepia" });
  try {
    assert.equal(p.html.has("data-theme"), false);
    assert.equal(p.button.attrs.get("data-mode"), "system");
  } finally { cleanup(); }
});

test("a storage that refuses leaves the toggle working for the page", async () => {
  const p = await load({ refuses: true });
  try {
    assert.equal(p.html.has("data-theme"), false);
    p.listeners.button.click();
    assert.equal(p.html.get("data-theme"), "light");
  } finally { cleanup(); }
});

test("a pick made in another tab is followed", async () => {
  const p = await load();
  try {
    p.items.set(KEY, "dark");
    p.listeners.window.storage({ key: KEY });
    assert.equal(p.html.get("data-theme"), "dark");
    assert.equal(p.button.attrs.get("data-mode"), "dark");
    p.items.delete(KEY);
    p.listeners.window.storage({ key: KEY });
    assert.equal(p.html.has("data-theme"), false);
  } finally { cleanup(); }
});

test("a page without the toggle still gets its stored theme", async () => {
  const p = await load({ stored: "dark", hasToggle: false });
  try { assert.equal(p.html.get("data-theme"), "dark"); } finally { cleanup(); }
});

test("each of the four pages loads the script in <head> before the stylesheet, declares both schemes and has the toggle", () => {
  for (const file of ["index", "install", "plugin", "publish"]) {
    const html = read(`site/${file}.html`);
    const head = html.slice(0, html.indexOf("</head>"));
    const script = head.indexOf('<script src="assets/js/theme.js"></script>');
    assert.ok(script > 0, `${file}.html loads theme.js as a blocking classic script in <head>`);
    assert.ok(script < head.indexOf('rel="stylesheet"'), `${file}.html applies the theme before the stylesheet paints`);
    assert.match(head, /<meta name="color-scheme" content="light dark">/);
    const button = html.match(/<button class="theme-toggle"[^>]*>/)?.[0] ?? "";
    assert.match(button, /type="button"/);
    assert.match(button, /aria-label="Color theme: system\. Switch to light\."/, `${file}.html: the toggle is named for a screen reader`);
    assert.match(button, /\bhidden\b/, `${file}.html: the toggle shows only when the script runs`);
    assert.equal((html.match(/data-theme-status/g) ?? []).length, 1);
  }
});

// ---- the stylesheet ----
const css = read("site/assets/css/site.css");
const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const root = css.match(/\n:root \{([^}]*)\}/)[1];
const deviceDark = css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/)[1];
const pickedDark = css.match(/\n:root\[data-theme="dark"\] \{([^}]*)\}/)[1];
const light = tokens(root);
const dark = tokens(pickedDark);

test("the dark palette is the same for the device's choice and the person's, and covers every colour of the light one", () => {
  assert.deepEqual(tokens(deviceDark), dark);
  const colours = (t) => Object.keys(t).filter((k) => /^(c|tint|cover)-/.test(k)).sort();
  assert.deepEqual(colours(dark), colours(light));
  assert.equal(light["color-scheme"], undefined);
  assert.match(root, /color-scheme: light;/);
  assert.match(pickedDark, /color-scheme: dark;/);
});

test("no rule outside the palette names a colour: everything is read from the palette", () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("\n")
    .filter((line) => !/^\s*--[a-z0-9-]+:/.test(line) && !/^\s*(color-scheme|src):/.test(line));
  const loose = rules.filter((line) => /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(line));
  assert.deepEqual(loose, []);
});

function luminance(hex) {
  let h = hex.slice(1);
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Every pair the stylesheet puts text on: the foreground, then the grounds it sits on.
const TEXT_ON = [
  [["c-ink", "c-body", "c-muted", "c-brand", "c-ok"], ["c-ground", "c-band", "c-sunken", "c-brand-soft", "c-ok-soft"]],
  [["c-warn"], ["c-warn-soft", "c-ground"]],
  [["c-on-fill"], ["c-fill", "c-fill-hover"]],
  [["c-term-ink", "c-term-dim", "c-term-blue", "c-term-ok"], ["c-term", "c-term-bar"]],
  [["c-ink"], ["tint-0", "tint-1", "tint-2", "tint-3", "tint-4", "tint-5"]],
];
for (const [name, palette] of [["light", light], ["dark", dark]]) {
  test(`${name} theme: text is at least 4.5:1 on every ground it sits on (WCAG AA)`, () => {
    const failures = [];
    for (const [fronts, backs] of TEXT_ON) for (const f of fronts) for (const b of backs) {
      const r = ratio(palette[f], palette[b]);
      if (r < 4.5) failures.push(`${f} on ${b}: ${r.toFixed(2)}`);
    }
    // The chat bubble's small label sits on the fill too.
    if (ratio(palette["c-on-fill-dim"], palette["c-fill"]) < 4.5) failures.push("c-on-fill-dim on c-fill");
    assert.deepEqual(failures, []);
  });

  test(`${name} theme: a focus ring and a control's border are at least 3:1 against the page (WCAG 1.4.11)`, () => {
    assert.ok(ratio(palette["c-brand"], palette["c-ground"]) >= 3);
    assert.ok(ratio(palette["c-brand"], palette["c-band"]) >= 3);
  });
}
