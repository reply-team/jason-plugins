// index.html — the store front and the catalog. One fetch; search, filters, sort and view run in
// memory and live in the URL.
import { loadCatalog, el, logo, pluginCard, pluginRow, pluginUrl, formatDate, byUpdated, installableFirst, isComingSoon, KIND_LABEL } from './shared.js';

// Coming soon entries have no date and no stars: in these orders they come after every installable entry.
const byName = (a, b) => a.name.localeCompare(b.name);
const byStars = (a, b) => installableFirst(a, b) || (b.stars ?? -1) - (a.stars ?? -1) || byName(a, b);
const SORTS = {
  added: (a, b) => installableFirst(a, b) || (Date.parse(b.addedAt) || 0) - (Date.parse(a.addedAt) || 0) || byName(a, b),
  updated: byUpdated,
  az: byName,
};
const SOURCES = ['official', 'community'];

const $ = (id) => document.getElementById(id);
const input = $('q');
const sortSelect = $('sort');

let catalog;
let index = []; // per plugin: the lower-cased text a plain word is matched against
let known = {}; // every tag and operation in the catalog, to tell an exact token from a prefix

// ---------- state <-> URL ----------
function readState() {
  const params = new URLSearchParams(location.search);
  const pick = (key, allowed) => (allowed.includes(params.get(key)) ? params.get(key) : '');
  return {
    q: (params.get('q') ?? '').trim(),
    kind: pick('kind', Object.keys(KIND_LABEL)),
    source: pick('source', SOURCES),
    category: pick('category', catalog.categories),
    sort: pick('sort', Object.keys(SORTS)) || 'added',
    view: pick('view', ['list']) || 'grid',
  };
}

function writeState(state, { replace = false } = {}) {
  const params = new URLSearchParams();
  for (const key of ['q', 'kind', 'source', 'category']) if (state[key]) params.set(key, state[key]);
  if (state.sort !== 'added') params.set('sort', state.sort);
  if (state.view !== 'grid') params.set('view', state.view);
  const query = params.toString();
  history[replace ? 'replaceState' : 'pushState'](null, '', query ? `?${query}` : location.pathname);
  render();
}

// ---------- search ----------
// Plain words must all appear in name, description, id, tags, author or operations.
// Tokens: kind:provider  tag:crm  @author  op:message.send
function matcher(query) {
  const tests = query.toLowerCase().split(/\s+/).filter(Boolean).map((word) => {
    const token = /^(kind|tag|op):(.+)$/.exec(word);
    if (token?.[1] === 'kind') return (p) => p.kind.startsWith(token[2]);
    if (token?.[1] === 'tag') return (p) => hasValue(p.tags, token[2], known.tags);
    if (token?.[1] === 'op') return (p) => hasValue(p.operations, token[2], known.operations);
    if (word.length > 1 && word.startsWith('@')) return (p) => p.author.toLowerCase().startsWith(word.slice(1));
    return (p, text) => text.includes(word);
  });
  return (plugin, text) => tests.every((test) => test(plugin, text));
}

// A complete tag or operation matches exactly; while it is still being typed, it matches as a prefix.
function hasValue(values, wanted, all) {
  return all.has(wanted)
    ? values.some((value) => value.toLowerCase() === wanted)
    : values.some((value) => value.toLowerCase().startsWith(wanted));
}

// ---------- render ----------
function render() {
  const state = readState();
  const filtering = Boolean(state.q || state.kind || state.source || state.category);

  if (document.activeElement !== input || input.value.trim() !== state.q) input.value = state.q;
  sortSelect.value = state.sort;
  for (const group of document.querySelectorAll('[data-filter]')) {
    for (const pill of group.querySelectorAll('.pill')) {
      pill.setAttribute('aria-pressed', String(pill.dataset.value === state[group.dataset.filter]));
    }
  }
  for (const button of $('view').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
  }

  const matches = matcher(state.q);
  const found = catalog.plugins
    .filter((plugin, i) =>
      (!state.kind || plugin.kind === state.kind) &&
      (!state.source || plugin.sourceType === state.source) &&
      (!state.category || plugin.category === state.category) &&
      matches(plugin, index[i]))
    .sort(SORTS[state.sort]);

  // The store front (featured, new and updated, categories) shows only on the unfiltered catalog.
  // It sits above the controls, so keep the controls where they are on screen when it comes or goes.
  const store = $('store');
  if (store.hidden !== filtering) {
    const anchor = $('browse');
    const before = anchor.getBoundingClientRect().top;
    store.hidden = filtering;
    window.scrollBy(0, anchor.getBoundingClientRect().top - before);
  }

  const list = $('list');
  const asList = state.view === 'list';
  list.className = asList ? 'rows' : 'grid';
  list.replaceChildren(...found.map((plugin) => el('li', {}, asList ? pluginRow(plugin) : pluginCard(plugin))));
  list.hidden = found.length === 0;
  $('count').textContent = `${found.length} of ${catalog.plugins.length}`;
  $('empty').hidden = found.length > 0;
}

// ---------- the store front ----------
// A category no plugin is listed in offers nothing to browse.
const filledCategories = () => catalog.categories.filter((category) => catalog.plugins.some((plugin) => plugin.category === category));

function storeFront() {
  const byId = new Map(catalog.plugins.map((plugin) => [plugin.id, plugin]));
  const featured = (catalog.featured ?? []).map((id) => byId.get(id)).filter(Boolean);
  $('featured-large').replaceChildren(...featured.slice(0, 3).map((p) => el('li', {}, pluginCard(p, { variant: 'feature' }))));
  $('featured-more').replaceChildren(...featured.slice(3, 6).map((p) => el('li', {}, pluginCard(p, { variant: 'medium' }))));
  $('featured-more').hidden = featured.length <= 3;
  $('featured').hidden = featured.length === 0;

  const installable = catalog.plugins.filter((plugin) => !isComingSoon(plugin));
  $('recent-list').replaceChildren(...installable.sort(byUpdated).slice(0, 6).map((plugin) =>
    el('li', {}, el('a', { class: 'pchip', href: pluginUrl(plugin.id) },
      logo(plugin, 28),
      el('span', { class: 'pchip__text' },
        el('span', { class: 'pchip__name', text: plugin.name }),
        el('span', { class: 'pchip__meta', text: `Updated ${formatDate(plugin.repositoryUpdatedAt)}` }))))));
  $('recent').hidden = installable.length === 0;

  $('cat-list').replaceChildren(...filledCategories().map((category) => {
    const inside = catalog.plugins.filter((plugin) => plugin.category === category).sort(byStars);
    return el('li', {}, el('button', { type: 'button', class: 'cat', 'data-category': category },
      el('span', { class: 'cat__stack', 'aria-hidden': 'true' }, inside.slice(0, 4).map((plugin) => logo(plugin, 28))),
      el('span', {},
        el('span', { class: 'cat__name', text: category }),
        el('span', { class: 'cat__count', text: `${inside.length} ${inside.length === 1 ? 'plugin' : 'plugins'}` }))));
  }));
  $('cats').hidden = filledCategories().length === 0;
}

function setup() {
  index = catalog.plugins.map((p) =>
    [p.name, p.description, p.id, p.author, ...p.tags, ...p.operations].join(' ').toLowerCase());
  known = {
    tags: new Set(catalog.plugins.flatMap((p) => p.tags.map((tag) => tag.toLowerCase()))),
    operations: new Set(catalog.plugins.flatMap((p) => p.operations.map((op) => op.toLowerCase()))),
  };

  const { installable, comingSoon } = catalog.counts ?? {};
  $('counts').textContent = [[installable, installable === 1 ? 'plugin to install' : 'plugins to install'], [comingSoon, 'coming soon']]
    .filter(([count]) => count).map(([count, label]) => `${count} ${label}`).join(' · ');

  // While every entry is the Reply team's, a Source filter has nothing to tell apart.
  const sources = new Set(catalog.plugins.map((plugin) => plugin.sourceType));
  document.querySelector('[data-filter="source"]').hidden = sources.size < 2;

  $('categories').append(...filledCategories().map((category) =>
    el('button', { type: 'button', class: 'pill', 'data-value': category, 'aria-pressed': 'false', text: category })));
  storeFront();

  // Filters and sort add a history entry, so Back undoes them one at a time.
  document.addEventListener('click', (event) => {
    const pill = event.target.closest('[data-filter] .pill');
    if (pill) return writeState({ ...readState(), [pill.closest('[data-filter]').dataset.filter]: pill.dataset.value });
    const tile = event.target.closest('.cat');
    if (tile) {
      writeState({ ...readState(), category: tile.dataset.category });
      $('browse').scrollIntoView();
      return $('categories').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    const view = event.target.closest('[data-view]');
    if (view) writeState({ ...readState(), view: view.dataset.view }, { replace: true });
  });
  sortSelect.addEventListener('change', () => writeState({ ...readState(), sort: sortSelect.value }));
  $('clear').addEventListener('click', () => {
    writeState({ ...readState(), q: '', kind: '', source: '', category: '' });
    input.focus({ preventScroll: true });
  });
  // Typing adds one entry when a search starts, then updates it in place.
  input.addEventListener('input', () => {
    const state = readState();
    const q = input.value.trim();
    if (q !== state.q) writeState({ ...state, q }, { replace: Boolean(state.q) });
  });
  window.addEventListener('popstate', render);
  render();
}

// ⌘K on a Mac, Ctrl K elsewhere, focuses the search field.
const isMac = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');
$('q-hint').textContent = isMac ? '⌘K' : 'Ctrl K';
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    input.focus();
    input.select();
  }
});

try {
  catalog = await loadCatalog();
  setup();
} catch {
  $('count').textContent = '';
  $('list').replaceWith(el('p', { class: 'empty', role: 'alert', text: 'The catalog could not be loaded. Reload the page to try again.' }));
}
