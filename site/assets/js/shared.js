// Shared by all four pages: the catalog fetch, DOM helpers, logo tiles, covers, cards, copy buttons.
// Everything from JSON goes into the DOM through textContent or setAttribute, never as HTML.
// Importing this file touches nothing but document.addEventListener and document.querySelectorAll.

export const KIND_LABEL = { provider: 'Provider', notification: 'Notification', subscriber: 'Subscriber' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SVG_NS = 'http://www.w3.org/2000/svg';

// Line icons on a 16px grid, drawn with stroke="currentColor".
const ICONS = {
  hosts: 'M2 8a6 6 0 1 0 12 0a6 6 0 1 0-12 0M2 8h12M8 2c2.2 1.9 2.2 10.1 0 12M8 2c-2.2 1.9-2.2 10.1 0 12',
  programs: 'M2.5 3.5h11v9h-11zM5 6.5l2 1.75L5 10M8.5 10h2.5',
  env: 'M10.5 8a2.5 2.5 0 1 0 0-5a2.5 2.5 0 0 0 0 5zM8.7 7.3L3 13M5 11l1.5 1.5',
  api: 'M6 2v3M10 2v3M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM8 11v3',
  files: 'M2 4.5h4l1.5 1.5H14v6.5H2z',
  journal: 'M3.5 2.5h9v11h-9zM6 5.5h4M6 8h4M6 10.5h2.5',
  shield: 'M8 2l5 2v4c0 3-2.2 5-5 6c-2.8-1-5-3-5-6V4zM8 6v2.5M8 10.6v.1',
  arrow: 'M3 8h10M9 4l4 4l-4 4',
};

/** One fetch of catalog.json per page, shared by every caller. */
let catalogPromise;
export function loadCatalog() {
  catalogPromise ??= (async () => {
    const res = await fetch('./catalog.json');
    if (!res.ok) throw new Error(`catalog.json: HTTP ${res.status}`);
    return res.json();
  })();
  return catalogPromise;
}

/** el('a', { class: 'x', href: '…', text: 'label' }, child, …): null, undefined and false are skipped. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child != null && child !== false));
  return node;
}

function svg(attrs, pathData) {
  const node = document.createElementNS(SVG_NS, 'svg');
  for (const [name, value] of Object.entries({ 'aria-hidden': 'true', ...attrs })) node.setAttribute(name, value);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathData);
  node.append(path);
  return node;
}

/** A line icon from the set above. */
export function icon(name, size = 16) {
  return svg({ class: 'icon', viewBox: '0 0 16 16', width: size, height: size }, ICONS[name]);
}

// The ★ before a star count, drawn as SVG so it looks the same whatever fonts a device has.
function star() {
  return svg({ class: 'star', viewBox: '0 0 12 12', width: 11, height: 11 },
    'M6 .8l1.6 3.3 3.6.5-2.6 2.6.6 3.6L6 9.1l-3.2 1.7.6-3.6L.8 4.6l3.6-.5z');
}

/** Only http(s) links from JSON become an href. */
export function safeUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
}

/** Icons and screenshots must be relative paths inside the site: no scheme, no host, no leading slash. */
export function assetPath(path) {
  return typeof path === 'string' && path && !/^[a-z][a-z0-9+.-]*:|^[\\/]|(^|[\\/])\.\.([\\/]|$)/i.test(path) ? path : null;
}

/** "2026-12-12T09:00:00Z" becomes "12 Dec 2026" (UTC, so everyone sees the same day). */
export function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** A plugin the Reply team plans and has not written: catalog.json says "availability": "coming-soon". */
export function isComingSoon(plugin) {
  return plugin.availability === 'coming-soon';
}

/** Installable entries before Coming soon ones; 0 within each group. */
export function installableFirst(a, b) {
  return isComingSoon(a) - isComingSoon(b);
}

export function byUpdated(a, b) {
  return installableFirst(a, b) || (Date.parse(b.repositoryUpdatedAt) || 0) - (Date.parse(a.repositoryUpdatedAt) || 0) || a.name.localeCompare(b.name);
}

/** Who wrote it: ours read "Reply team", an outside author is their GitHub name. */
export function authorLabel(plugin) {
  return plugin.sourceType === 'official' ? 'Reply team' : `@${plugin.author}`;
}

/** 1–2 letters from the name: "Google Sheets" gives GS, "ntfy" gives N. */
export function initials(name) {
  const words = String(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?')[0];
  return letters.toUpperCase();
}

// One of six soft tints, picked from the id.
function tint(id) {
  let hash = 0;
  for (const char of String(id)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `tint--${hash % 6}`;
}

/** The initials tile: the fallback when a plugin has no icon or its icon does not load. */
export function tile(plugin, size = 40) {
  return el('span', { class: `tile ${tint(plugin.id)}`, style: `--s:${size}px`, 'aria-hidden': 'true', text: initials(plugin.name) });
}

/** The plugin's logo tile at `size` px. */
export function logo(plugin, size = 40) {
  const src = assetPath(plugin.icon);
  if (!src) return tile(plugin, size);
  const img = el('img', { class: 'logo', src, alt: '', width: size, height: size, style: `--s:${size}px`, loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => img.replaceWith(tile(plugin, size)), { once: true });
  return img;
}

/** The 16:10 cover: the first screenshot, or a soft tinted panel with the big logo centred. */
export function cover(plugin, logoSize = 72) {
  const shot = plugin.screenshots?.[0];
  const src = assetPath(shot?.src);
  const box = el('div', { class: `cover ${tint(plugin.id)}` });
  const empty = () => {
    box.classList.add('cover--empty');
    box.replaceChildren(logo(plugin, logoSize));
  };
  if (!src) empty();
  else {
    const img = el('img', { class: 'cover__img', src, alt: shot.caption ?? '', width: 1200, height: 800, loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', empty, { once: true });
    box.append(img);
  }
  return box;
}

export function badge(text, variant) {
  return el('span', { class: `badge badge--${variant}`, text });
}

export function pluginUrl(id) {
  return `plugin.html?id=${encodeURIComponent(id)}`;
}

// Ours are marked Official in place of a star count; an outside author's entry shows its repository's stars.
function stars(plugin) {
  if (plugin.sourceType === 'official' || !Number.isInteger(plugin.stars)) return null;
  return [star(), String(plugin.stars), el('span', { class: 'sr-only', text: ' stars' })];
}

// The mark beside the name: Coming soon, or Official for ours that install; none for an outside author.
function mark(plugin) {
  if (isComingSoon(plugin)) return badge('Coming soon', 'soon');
  return plugin.sourceType === 'official' ? badge('Official', 'official') : null;
}

// The footer line: category, version and, for an outside author, stars; or "Coming soon".
function metaLine(plugin, compact) {
  const lead = compact ? [] : [plugin.category];
  if (isComingSoon(plugin)) return el('span', { class: 'card__meta', text: [...lead, 'Coming soon'].join(' · ') });
  const count = stars(plugin);
  return el('span', { class: 'card__meta' }, [...lead, `v${plugin.version}`].join(' · '), count && ' · ', count);
}

/**
 * The plugin card, a link to the plugin page.
 *   variant 'card'     cover on top, logo over its corner, 2-line description, footer line (the list)
 *   variant 'feature'  the same, larger, one-line description (featured row)
 *   variant 'medium'   cover at the left, one-line description (second featured row)
 *   compact: true      no cover and no description; `meta` replaces the footer line
 */
export function pluginCard(plugin, { variant = 'card', compact = false, meta } = {}) {
  if (compact) variant = 'compact';
  const title = el('div', { class: 'card__title' },
    el('div', { class: 'card__name-row' },
      el('h3', { class: 'card__name', text: plugin.name }),
      mark(plugin)),
    el('p', { class: 'card__by' },
      el('span', { text: authorLabel(plugin) }),
      el('span', { class: 'card__kind', text: KIND_LABEL[plugin.kind] ?? plugin.kind })));
  const desc = el('p', { class: 'card__desc', text: plugin.description });
  const foot = el('p', { class: 'card__foot' },
    meta ? el('span', { class: 'card__meta', text: meta }) : metaLine(plugin, variant === 'compact'));
  const link = (...children) => el('a', { class: `card card--${variant}`, href: pluginUrl(plugin.id) }, ...children);

  if (variant === 'compact') {
    return link(el('div', { class: 'card__body' }, el('div', { class: 'card__head' }, logo(plugin, 32), title), foot));
  }
  if (variant === 'medium') {
    return link(
      el('div', { class: 'card__media' }, cover(plugin, 40), el('span', { class: 'card__logo' }, logo(plugin, 28))),
      el('div', { class: 'card__body' }, title, desc));
  }
  const big = variant === 'feature';
  return link(
    el('div', { class: 'card__media' }, cover(plugin, big ? 96 : 72), el('span', { class: 'card__logo' }, logo(plugin, big ? 52 : 44))),
    el('div', { class: 'card__body' }, title, desc, !big && foot));
}

/** The List view: one compact row per plugin. */
export function pluginRow(plugin) {
  return el('a', { class: 'row', href: pluginUrl(plugin.id) },
    logo(plugin, 36),
    el('span', { class: 'row__title' },
      el('span', { class: 'row__name-row' },
        el('span', { class: 'row__name', text: plugin.name }),
        mark(plugin)),
      el('span', { class: 'row__by', text: `${authorLabel(plugin)} · ${KIND_LABEL[plugin.kind] ?? plugin.kind}` })),
    el('span', { class: 'row__desc', text: plugin.description }),
    el('span', { class: 'row__num row__num--version', text: isComingSoon(plugin) ? '' : `v${plugin.version}` }),
    el('span', { class: 'row__num row__num--stars' }, stars(plugin)),
    el('span', { class: 'row__end' }));
}

/** A dark code block with its own Copy button. */
export function codeBlock(text, { title = '', wrap = false, label = title || 'Code' } = {}) {
  return el('div', { class: `code${wrap ? ' code--wrap' : ''}` },
    el('div', { class: 'code__bar' },
      el('span', { class: 'code__title', text: title }),
      el('button', { type: 'button', class: 'code__copy', 'data-copy': true, 'aria-label': `Copy: ${label}`, text: 'Copy' })),
    el('pre', { tabindex: '0', 'aria-label': label }, el('code', { text })));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Plain http or an older browser: fall back to a hidden textarea.
    const area = el('textarea', { class: 'sr-only', readonly: true });
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

// Copy buttons, on every page:
//   <button data-copy> copies the <pre> or <code> of the .code / .cmd block it sits in;
//   <button data-copy-text="…"> copies that text.
// The label reads "Copied" for two seconds.
const copyTimers = new WeakMap();
document.addEventListener('click', async (event) => {
  const button = event.target.closest?.('[data-copy], [data-copy-text]');
  if (!button) return;
  const text = button.dataset.copyText ?? button.closest('.code, .cmd')?.querySelector('pre, code')?.textContent ?? '';
  await copyText(text);
  button.dataset.label ??= button.textContent;
  button.textContent = 'Copied';
  clearTimeout(copyTimers.get(button));
  copyTimers.set(button, setTimeout(() => { button.textContent = button.dataset.label; }, 2000));
});

// Links that come from the catalog: <a data-link="marketplace"> or <a data-link="links.submit">,
// with an optional data-link-suffix="/tree/main/templates".
// The href written in the HTML stays as the fallback when the catalog cannot be read.
loadCatalog().then((catalog) => {
  for (const link of document.querySelectorAll('a[data-link]')) {
    const key = link.dataset.link;
    const url = safeUrl(key.startsWith('links.') ? catalog.links?.[key.slice(6)] : catalog[key]);
    if (url) link.href = url + (link.dataset.linkSuffix ?? '');
  }
}).catch(() => {});
