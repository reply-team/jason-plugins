// The theme of the page: the device's own (prefers-color-scheme) until a person picks one with the toggle, which cycles
// system, light and dark. The pick is kept in localStorage only, under one key; "system" is no key at all.
// A classic script in <head>, so the pick is on <html> before the first paint; the toggle is wired when the page is parsed.
// data-theme on <html> is "light" or "dark" for a pick and absent for the device's choice (assets/css/site.css reads it).
(function (root) {
  'use strict';

  const KEY = 'jason-plugins-theme';
  const MODES = ['system', 'light', 'dark'];
  const NAME = { system: 'system', light: 'light', dark: 'dark' };

  /** The stored pick; anything else, or a storage that refuses, is the device's choice. */
  function read(storage) {
    try {
      const value = storage.getItem(KEY);
      return value === 'light' || value === 'dark' ? value : 'system';
    } catch {
      return 'system';
    }
  }

  function write(storage, mode) {
    try {
      if (mode === 'light' || mode === 'dark') storage.setItem(KEY, mode);
      else storage.removeItem(KEY);
    } catch {
      // A storage that refuses keeps the pick for this page only.
    }
  }

  function apply(doc, mode) {
    if (mode === 'light' || mode === 'dark') doc.documentElement.setAttribute('data-theme', mode);
    else doc.documentElement.removeAttribute('data-theme');
  }

  function next(mode) {
    return MODES[(MODES.indexOf(mode) + 1) % MODES.length];
  }

  /** What a screen reader says of the button: the state, and what pressing it does. */
  function label(mode) {
    return `Color theme: ${NAME[mode]}. Switch to ${NAME[next(mode)]}.`;
  }

  function wire(doc, storage, button, status) {
    let mode = read(storage);
    const show = () => {
      button.setAttribute('data-mode', mode);
      button.setAttribute('aria-label', label(mode));
      button.setAttribute('title', label(mode));
    };
    show();
    button.hidden = false;
    button.addEventListener('click', () => {
      mode = next(mode);
      write(storage, mode);
      apply(doc, mode);
      show();
      if (status) status.textContent = `Color theme: ${NAME[mode]}.`;
    });
    return {
      // Another tab of the site changed the pick: follow it.
      sync() {
        mode = read(storage);
        apply(doc, mode);
        show();
      },
    };
  }

  function start(win) {
    const doc = win.document;
    let storage = null;
    try {
      storage = win.localStorage;
    } catch {
      storage = null;
    }
    const keep = storage ?? { getItem: () => null, setItem() {}, removeItem() {} };
    apply(doc, read(keep));
    doc.addEventListener('DOMContentLoaded', () => {
      const button = doc.querySelector('[data-theme-toggle]');
      if (!button) return;
      const wired = wire(doc, keep, button, doc.querySelector('[data-theme-status]'));
      win.addEventListener('storage', (event) => {
        if (event.key === KEY || event.key === null) wired.sync();
      });
    });
  }

  root.JasonTheme = { KEY, MODES, read, write, apply, next, label };
  if (root.document && root.document.documentElement) start(root);
})(globalThis);
