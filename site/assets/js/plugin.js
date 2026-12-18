// plugin.html?id=… — one plugin. Reads plugins/<id>.json; when that file is missing the page
// still renders from catalog.json and says the README is unavailable. The blocks are plugin-page.js's.
import { loadCatalog, el } from './shared.js';
import { pluginPage } from './plugin-page.js';

const main = document.getElementById('main');
const id = new URLSearchParams(location.search).get('id') ?? '';

async function loadDetail() {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) return null;
  try {
    const res = await fetch(`plugins/${encodeURIComponent(id)}.json`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

function state(title, text) {
  return el('div', { class: 'state' },
    el('h1', { text: title }),
    el('p', { text }),
    el('a', { class: 'btn btn--secondary btn--sm', href: './', text: 'Back to all plugins' }));
}

const [catalogResult, detailResult] = await Promise.all([loadCatalog().catch(() => null), loadDetail()]);
const detail = detailResult?.id === id ? detailResult : null;
const listed = catalogResult?.plugins.find((plugin) => plugin.id === id);
const plugin = detail ? { ...listed, ...detail } : listed;

if (!plugin) {
  document.title = 'Plugin not found · Jason plugins';
  main.replaceChildren(catalogResult || !id
    ? state('Plugin not found', id ? `There is no plugin with the id “${id}” in the catalog.` : 'This link does not name a plugin.')
    : state('The catalog could not be loaded', 'Reload the page to try again.'));
} else {
  document.title = `${plugin.name} · Jason plugins`;
  for (const selector of ['meta[name="description"]', 'meta[property="og:description"]']) {
    document.querySelector(selector)?.setAttribute('content', plugin.description);
  }
  document.querySelector('meta[property="og:title"]')?.setAttribute('content', `${plugin.name} · Jason plugins`);
  main.replaceChildren(...pluginPage(plugin, detail, catalogResult));
}
main.setAttribute('aria-busy', 'false');
