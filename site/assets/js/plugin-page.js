// The blocks of plugin.html?id=…, built from one catalog entry merged with its plugins/<id>.json.
// A Coming soon entry has no package: its page has no install command, prompt, version, digest, stars or README.
// Importing this file touches nothing in the page; plugin.js fetches and places what pluginPage returns.
import { el, icon, safeUrl, assetPath, formatDate, logo, badge, pluginCard, codeBlock, KIND_LABEL, authorLabel, isComingSoon } from './shared.js';

const section = (title, ...children) => el('section', { class: 'section' }, el('h2', { text: title }), ...children);
const chips = (values, href) => values.map((value) => {
  const url = href && safeUrl(href(value));
  return url ? el('a', { class: 'chip', href: url, text: value }) : el('span', { class: 'chip', text: value });
});

// The one-line install: plugins/<id>.json has install.command, the catalog has installCommand. Only a plugin of ours
// has one: no command of Jason installs an outside author's, so for any other entry it is null and nothing shows.
const oneLine = (p) => (isComingSoon(p) || p.sourceType !== 'official' ? '' : p.install?.command ?? p.installCommand ?? '');

// ---------- blocks ----------
function head(p) {
  const command = oneLine(p);
  const prompt = !isComingSoon(p) && p.aiPrompt;
  const source = isComingSoon(p)
    ? badge('Coming soon', 'soon')
    : p.sourceType === 'official' ? badge('Official', 'official') : badge('Community', 'plain');
  return el('header', { class: 'plugin-head' },
    logo(p, 72),
    el('div', {},
      el('h1', { text: p.name }),
      el('div', { class: 'chips' },
        source,
        badge(KIND_LABEL[p.kind] ?? p.kind, 'plain'),
        p.verificationStatus === 'verified' && badge('Verified', 'verified')),
      el('p', { class: 'plugin-head__desc', text: p.description })),
    (command || prompt) && el('div', { class: 'cta' },
      command && el('span', { class: 'cta__label', text: 'Install with one command' }),
      command && el('div', { class: 'cmd' },
        el('span', { class: 'cmd__prompt', 'aria-hidden': 'true', text: '$' }),
        el('code', { tabindex: '0', 'aria-label': 'Install command', text: command }),
        el('button', { type: 'button', class: 'code__copy', 'data-copy': true, 'aria-label': 'Copy the install command', text: 'Copy' })),
      prompt && el('button', { type: 'button', class: 'btn btn--secondary btn--sm', 'data-copy-text': prompt, 'aria-live': 'polite', text: 'Copy prompt for your AI' })));
}

// The first screenshot large, thumbnails under it when there are more; a click swaps the large image.
function gallery(p) {
  const shots = (p.screenshots ?? []).filter((shot) => assetPath(shot?.src));
  if (shots.length === 0) return null;

  const image = el('img', { src: shots[0].src, alt: shots[0].caption ?? '', width: 1200, height: 800, decoding: 'async' });
  const caption = el('figcaption', { 'aria-live': 'polite', text: shots[0].caption ?? '' });
  const figure = el('figure', { class: 'gallery' }, el('div', { class: 'gallery__frame' }, image), caption);
  // A screenshot that does not load takes its thumbnail with it; with none left, the gallery goes.
  image.addEventListener('error', () => figure.remove(), { once: true });
  if (shots.length === 1) return figure;

  const thumbs = shots.map((shot, i) => {
    const thumb = el('img', { src: shot.src, alt: '', width: 1200, height: 800, loading: 'lazy', decoding: 'async' });
    const button = el('button', { type: 'button', class: 'thumb', 'aria-pressed': String(i === 0), 'aria-label': `Screenshot ${i + 1} of ${shots.length}: ${shot.caption ?? ''}` }, thumb);
    thumb.addEventListener('error', () => { button.hidden = true; }, { once: true });
    button.addEventListener('click', () => {
      image.src = shot.src;
      image.alt = shot.caption ?? '';
      caption.textContent = shot.caption ?? '';
      for (const other of thumbs) other.setAttribute('aria-pressed', String(other === button));
    });
    return button;
  });
  figure.append(el('div', { class: 'gallery__thumbs', role: 'group', 'aria-label': 'Screenshots' }, thumbs));
  return figure;
}

function installBox(p) {
  if (isComingSoon(p)) return null;
  const command = oneLine(p);
  const grants = p.grantCommands?.length && el('div', {},
    el('h3', { class: 'install__sub', text: 'Then grant what it asks for' }),
    codeBlock(p.grantCommands.join('\n'), { label: 'Grant commands' }));
  // A plugin of ours installs with Jason. No command installs an outside author's: it is read first, then placed by
  // hand, so its page shows the steps by hand and says why.
  const ours = p.sourceType === 'official';
  const withJason = ours && el('div', { class: 'install__panel' }, codeBlock(command, { label: 'Install command' }), grants);
  const byHand = ours ? [] : [['unix', 'By hand: macOS / Linux'], ['windows', 'By hand: Windows']]
    .filter(([key]) => p.install?.[key]?.length)
    .map(([key, label]) => [key, label, el('div', { class: 'install__panel' }, codeBlock(p.install[key].join('\n'), { label }))]);
  const panels = [...(withJason ? [['jason', 'With Jason', withJason]] : []), ...byHand];
  const outsideNote = ours ? null : [
    el('p', { class: 'install__note', text: "This plugin is not one of Jason's own, so no jason command installs it in this release. Read the package at the commit below, then place it by hand." }),
    grants,
  ];

  const title = el('h2', { id: 'install-title', text: 'Install' });
  const foot = el('p', { class: 'install__foot' }, el('a', { class: 'more', href: 'install.html' }, 'How install works', icon('arrow', 14)));
  const box = el('section', { class: 'install', 'aria-labelledby': 'install-title' });
  if (panels.length === 0) {
    box.append(title, ...(outsideNote ?? []), foot);
    return box;
  }
  if (panels.length === 1) {
    box.append(title, panels[0][2], foot);
    return box;
  }

  const tabs = panels.map(([key, label, panel]) => {
    panel.id = `panel-${key}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `tab-${key}`);
    return el('button', { type: 'button', class: 'tab', role: 'tab', id: `tab-${key}`, 'aria-controls': panel.id, text: label });
  });
  const select = (tab) => {
    tabs.forEach((other, i) => {
      other.setAttribute('aria-selected', String(other === tab));
      other.tabIndex = other === tab ? 0 : -1;
      panels[i][2].hidden = other !== tab;
    });
  };
  const tablist = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'How to install' }, tabs);
  tablist.addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (tab) select(tab);
  });
  tablist.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = tabs[(tabs.indexOf(document.activeElement) + step + tabs.length) % tabs.length];
    select(next);
    next.focus();
  });
  select(tabs[0]);

  box.append(el('div', { class: 'install__top' }, title, tablist), ...(outsideNote ? [outsideNote[0]] : []), ...panels.map(([, , panel]) => panel), ...(outsideNote ? [outsideNote[1]] : []), foot);
  return box;
}

function asksFor(p) {
  if (isComingSoon(p)) return null;
  const c = p.capabilities ?? {};
  const list = (values) => (values?.length ? el('div', { class: 'chips' }, chips(values)) : null);
  const rows = [
    ['hosts', 'Hosts', c.http?.length || c.httpAnyGrantedHost
      ? el('div', { class: 'chips' }, chips(c.http ?? []),
          c.httpAnyGrantedHost && el('span', { text: c.http?.length ? 'or a host you grant' : 'A host you grant' }))
      : null],
    ['programs', 'Programs', list(c.exec)],
    ['env', 'Environment variables', list(c.env)],
    ['api', 'Runtime API', list(c.api)],
    ['files', 'Files', c.files ? 'May append to a folder you grant' : null],
    ['journal', 'Journal kinds', list(c.subscriptions)],
  ];
  return section('What this plugin asks for',
    el('p', { class: 'section__note', text: 'A new plugin is given nothing. You grant each item yourself.' }),
    el('dl', { class: 'asks' }, rows.map(([name, term, value]) =>
      el('div', { class: value ? '' : 'is-empty' },
        el('span', { class: 'asks__icon' }, icon(name)),
        el('dt', { text: term }),
        value ? el('dd', {}, value) : el('dd', { class: 'nothing', text: 'Nothing' })))));
}

function notice(p) {
  const [variant, text] = isComingSoon(p)
    ? ['notice notice--soon', 'Coming soon. The Reply team plans this plugin and has not written it, so it cannot be installed yet.']
    : p.sourceType === 'official'
      ? ['notice notice--official', 'Official plugin, maintained in the Jason repository.']
      : ['notice', 'Not ours: this plugin is third-party code. A maintainer read the package at the pinned commit before it was listed, and that is not a security audit. Read what it asks for before you grant it.'];
  return el('p', { class: variant, role: 'note' }, icon('shield', 18), el('span', { text }));
}

function operations(p, links = {}) {
  if (isComingSoon(p)) return null;
  let items;
  if (p.kind === 'notification') items = chips(['notification.send'], () => links.notification);
  else if (p.kind === 'subscriber') items = chips(['subscription.handle'], () => links.subscription);
  else if (p.operations?.length) items = chips(p.operations, (op) => links.operation?.replace('{operation}', encodeURIComponent(op)));
  return items && section('Operations', el('div', { class: 'chips' }, items));
}

function readme(p, detail) {
  if (isComingSoon(p)) return null;
  const prose = (html) => {
    const node = el('div', { class: 'prose readme' });
    node.innerHTML = html; // readmeHtml and changelogHtml arrive sanitised; nothing else is inserted as HTML
    return node;
  };
  return el('section', { class: 'section' },
    el('h2', { text: 'README' }),
    detail?.readmeHtml
      ? prose(detail.readmeHtml)
      : el('p', { class: 'prose prose--unavailable', text: 'The README is unavailable for this plugin.' }),
    detail?.changelogHtml && prose(detail.changelogHtml));
}

function side(p) {
  const soon = isComingSoon(p);
  const hex = String(p.digest ?? '').replace(/^sha256:/, '');
  const repo = safeUrl(p.repo);
  const versions = (label, list) => (list?.length ? `${label} ${list.join(', ')}` : null);
  const contracts = [versions('protocol', p.contracts?.protocol), versions('operations', p.contracts?.operations)].filter(Boolean);
  // Ours are marked Official in place of a star count; an outside author's entry shows its repository's stars.
  const stars = p.sourceType !== 'official' && Number.isInteger(p.stars) && String(p.stars);
  const rows = soon ? [
    ['Status', 'Coming soon'],
    ['Author', authorLabel(p)],
  ] : [
    ['Version', p.version],
    ['Digest', hex && el('button', { type: 'button', class: 'linkish', 'data-copy-text': p.digest, 'aria-live': 'polite', title: `Copy the full digest: ${p.digest}`, text: hex.slice(0, 12) })],
    ['Commit', p.commit && (repo
      ? el('a', { class: 'mono', href: `${repo}/tree/${encodeURIComponent(p.commit)}`, text: p.commit.slice(0, 7) })
      : el('span', { class: 'mono', text: p.commit.slice(0, 7) }))],
    ['Contracts', contracts.join(' · ')],
    ['License', p.license],
    ['Author', p.author && authorLabel(p)],
    ['Stars', stars],
    ['Added', p.addedAt && formatDate(p.addedAt)],
    ['Updated', p.repositoryUpdatedAt && formatDate(p.repositoryUpdatedAt)],
    ['Repository', safeUrl(p.url) && el('a', { href: p.url, text: repo ? new URL(repo).pathname.slice(1) : 'Source' })],
  ];
  rows.push(
    ['Category', p.category && el('a', { href: `./?category=${encodeURIComponent(p.category)}`, text: p.category })],
    ['Tags', p.tags?.length && el('div', { class: 'chips' }, p.tags.map((tag) =>
      el('a', { class: 'chip', href: `./?q=${encodeURIComponent(`tag:${tag}`)}`, text: tag })))]);
  return el('aside', { class: 'plugin-side', 'aria-labelledby': 'details-title' },
    el('h2', { id: 'details-title', text: 'Details' }),
    el('dl', { class: 'kv' }, rows.filter(([, value]) => value).map(([term, value]) =>
      el('div', {}, el('dt', { text: term }), el('dd', {}, value)))));
}

function related(detail, catalog) {
  const found = (detail?.related ?? [])
    .map((relatedId) => catalog.plugins.find((plugin) => plugin.id === relatedId))
    .filter(Boolean).slice(0, 4);
  if (found.length === 0) return null;
  return el('section', { class: 'related', 'aria-labelledby': 'related-title' },
    el('div', { class: 'block__head' }, el('h2', { class: 'block__title', id: 'related-title', text: 'Related' })),
    el('ul', { class: 'grid grid--4', role: 'list' }, found.map((plugin) => el('li', {}, pluginCard(plugin)))));
}

/** The page's blocks for one plugin: `plugin` is the catalog entry merged with `detail`, its own file or null. */
export function pluginPage(plugin, detail, catalog) {
  return [
    el('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' },
      el('a', { href: './', text: 'Plugins' }),
      el('span', { 'aria-hidden': 'true', text: '/' }),
      el('span', { 'aria-current': 'page', text: plugin.name })),
    head(plugin),
    el('div', { class: 'plugin-layout' },
      el('div', { class: 'plugin-main' },
        gallery(plugin),
        installBox(plugin),
        asksFor(plugin),
        notice(plugin),
        operations(plugin, catalog?.links),
        readme(plugin, detail)),
      side(plugin)),
    catalog && related(detail, catalog),
  ].filter(Boolean);
}
