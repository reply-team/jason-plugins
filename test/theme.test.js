// The theme of the site: light or dark, never a third. The device's scheme until a person presses the sun or the moon, the
// press kept in localStorage alone and applied before the first paint, and both palettes held to WCAG AA. The script runs
// here against a small stand-in for the page; the stylesheet and the four pages are read as text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const KEY = "jason-plugins-theme";

/** A page and a storage as the script touches them. `html` is <html>'s attributes; `device` is the device's scheme. */
function page({ stored, refuses = false, device = "light", hasButtons = true, noMatchMedia = false } = {}) {
  const html = new Map();
  const listeners = { document: {}, window: {}, device: null };
  const items = new Map(stored !== undefined ? [[KEY, stored]] : []);
  const mkButton = (which) => {
    const attrs = new Map([["data-theme-set", which], ["aria-pressed", "false"]]);
    return { attrs, listeners: {}, getAttribute: (n) => attrs.get(n) ?? null, setAttribute: (n, v) => attrs.set(n, String(v)), addEventListener(t, fn) { this.listeners[t] = fn; }, press() { this.listeners.click(); } };
  };
  const light = mkButton("light");
  const dark = mkButton("dark");
  const storage = {
    getItem: (key) => { if (refuses) throw new Error("denied"); return items.get(key) ?? null; },
    setItem: (key, value) => { if (refuses) throw new Error("denied"); items.set(key, String(value)); },
    removeItem: (key) => { if (refuses) throw new Error("denied"); items.delete(key); },
  };
  const state = { device };
  globalThis.document = {
    documentElement: { setAttribute: (n, v) => html.set(n, v), removeAttribute: (n) => html.delete(n) },
    addEventListener: (type, fn) => { listeners.document[type] = fn; },
    querySelectorAll: (selector) => (selector === "[data-theme-set]" && hasButtons ? [light, dark] : []),
  };
  globalThis.addEventListener = (type, fn) => { listeners.window[type] = fn; };
  if (!noMatchMedia) {
    globalThis.matchMedia = (query) => ({ matches: query === "(prefers-color-scheme: dark)" && state.device === "dark", addEventListener: (_t, fn) => { listeners.device = fn; } });
  }
  if (refuses) Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("denied"); } });
  else Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  return { html, listeners, items, light, dark, state };
}
const cleanup = () => { for (const name of ["document", "addEventListener", "matchMedia", "localStorage", "JasonTheme"]) delete globalThis[name]; };
let n = 0;
/** Loads the script afresh, as a page load does, and fires DOMContentLoaded. */
async function load(options) {
  const p = page(options);
  await import(`../site/assets/js/theme.js?load=${++n}`);
  p.listeners.document.DOMContentLoaded?.();
  return p;
}
const pressed = (p) => [p.light.attrs.get("aria-pressed"), p.dark.attrs.get("aria-pressed")];

test("without a pick the page takes the device's scheme and its button is the pressed one; nothing is stored", async () => {
  for (const device of ["light", "dark"]) {
    const p = await load({ device });
    try {
      assert.equal(p.html.get("data-theme"), device);
      assert.equal(p.html.has("data-js"), true, "the header's place is held from the first paint");
      assert.equal(p.items.size, 0);
      assert.deepEqual(pressed(p), device === "light" ? ["true", "false"] : ["false", "true"]);
    } finally { cleanup(); }
  }
});

test("a stored pick wins over the device and is on <html> as soon as the script runs, before the page is parsed", async () => {
  for (const [pick, device] of [["light", "dark"], ["dark", "light"]]) {
    const p = page({ stored: pick, device });
    await import(`../site/assets/js/theme.js?load=${++n}`);
    try {
      assert.equal(p.html.get("data-theme"), pick, `${pick} applied with no DOMContentLoaded`);
    } finally { cleanup(); }
  }
});

test("pressing the sun or the moon sets that theme, keeps it, and presses only that button; pressing again changes nothing", async () => {
  const p = await load({ device: "light" });
  try {
    p.dark.press();
    assert.equal(p.html.get("data-theme"), "dark");
    assert.equal(p.items.get(KEY), "dark");
    assert.deepEqual(pressed(p), ["false", "true"]);
    p.dark.press();
    assert.equal(p.html.get("data-theme"), "dark");
    assert.deepEqual(pressed(p), ["false", "true"]);
    p.light.press();
    assert.equal(p.html.get("data-theme"), "light");
    assert.equal(p.items.get(KEY), "light");
    assert.deepEqual(pressed(p), ["true", "false"]);
  } finally { cleanup(); }
});

test("a stored value that is not a theme, including the old \"system\", is the device's scheme", async () => {
  for (const junk of ["sepia", "system", "", "null"]) {
    const p = await load({ stored: junk, device: "dark" });
    try {
      assert.equal(p.html.get("data-theme"), "dark", `stored "${junk}"`);
      assert.deepEqual(pressed(p), ["false", "true"]);
    } finally { cleanup(); }
  }
});

test("a storage that refuses leaves the buttons working for the page, and the device's scheme at load, with no error", async () => {
  const p = await load({ refuses: true, device: "dark" });
  try {
    assert.equal(p.html.get("data-theme"), "dark");
    p.light.press();
    assert.equal(p.html.get("data-theme"), "light");
    assert.deepEqual(pressed(p), ["true", "false"]);
  } finally { cleanup(); }
});

test("a browser that cannot say its scheme gets light", async () => {
  const p = await load({ noMatchMedia: true });
  try {
    assert.equal(p.html.get("data-theme"), "light");
    assert.deepEqual(pressed(p), ["true", "false"]);
  } finally { cleanup(); }
});

test("a pick made in another tab is followed; clearing it goes back to the device's scheme", async () => {
  const p = await load({ device: "light" });
  try {
    p.items.set(KEY, "dark");
    p.listeners.window.storage({ key: KEY });
    assert.equal(p.html.get("data-theme"), "dark");
    assert.deepEqual(pressed(p), ["false", "true"]);
    p.items.delete(KEY);
    p.listeners.window.storage({ key: KEY });
    assert.equal(p.html.get("data-theme"), "light");
    assert.deepEqual(pressed(p), ["true", "false"]);
  } finally { cleanup(); }
});

test("with no pick the page follows the device when it changes; with a pick it does not", async () => {
  const p = await load({ device: "light" });
  try {
    p.state.device = "dark";
    p.listeners.device();
    assert.equal(p.html.get("data-theme"), "dark");
    assert.deepEqual(pressed(p), ["false", "true"]);
    p.light.press();
    p.state.device = "dark";
    p.listeners.device();
    assert.equal(p.html.get("data-theme"), "light");
  } finally { cleanup(); }
});

test("a page without the buttons still gets its theme", async () => {
  const p = await load({ stored: "dark", hasButtons: false });
  try { assert.equal(p.html.get("data-theme"), "dark"); } finally { cleanup(); }
});

test("each of the four pages loads the script in <head> before the stylesheet, declares both schemes and has the sun and the moon, and no third choice", () => {
  for (const file of ["index", "install", "plugin", "publish"]) {
    const html = read(`site/${file}.html`);
    const head = html.slice(0, html.indexOf("</head>"));
    const script = head.indexOf('<script src="assets/js/theme.js"></script>');
    assert.ok(script > 0, `${file}.html loads theme.js as a blocking classic script in <head>`);
    assert.ok(script < head.indexOf('rel="stylesheet"'), `${file}.html applies the theme before the stylesheet paints`);
    assert.match(head, /<meta name="color-scheme" content="light dark">/);
    const group = html.match(/<div class="theme-switch"[^>]*>/)?.[0] ?? "";
    assert.match(group, /role="group"/);
    assert.match(group, /aria-label="Color theme"/);
    const switchHtml = html.slice(html.indexOf('<div class="theme-switch"'), html.indexOf("</div>", html.indexOf('<div class="theme-switch"')));
    assert.doesNotMatch(switchHtml, /\shidden[\s>=]/, `${file}.html: the switch is not hidden until the script runs, so nothing shifts when it does`);
    const buttons = [...html.matchAll(/<button class="theme-btn[^>]*>/g)].map((m) => m[0]);
    assert.equal(buttons.length, 2, `${file}.html: exactly two buttons`);
    for (const [button, which, name] of [[buttons[0], "light", "Light theme"], [buttons[1], "dark", "Dark theme"]]) {
      assert.match(button, /type="button"/);
      assert.match(button, new RegExp(`data-theme-set="${which}"`));
      assert.match(button, /aria-pressed="false"/);
      assert.match(button, new RegExp(`aria-label="${name}"`));
      assert.match(button, new RegExp(`title="${name}"`));
    }
    assert.doesNotMatch(html, /theme-toggle|data-theme-status|[Ss]ystem theme/);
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

  test(`${name} theme: the theme switch's border and icons are at least 3:1 (WCAG 1.4.11), the pressed button's icon and text-free fill included`, () => {
    assert.ok(ratio(palette["c-muted"], palette["c-ground"]) >= 3, "the switch's border and the unpressed icon on the page");
    assert.ok(ratio(palette["c-brand"], palette["c-brand-soft"]) >= 4.5, "the pressed icon on its fill");
    assert.ok(ratio(palette["c-brand"], palette["c-ground"]) >= 3, "the pressed button's border on the page");
    assert.ok(ratio(palette["c-ink"], palette["c-ground"]) >= 4.5, "the hovered icon");
  });
}
