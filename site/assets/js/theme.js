// The theme of the page: light or dark, always one of the two. Until a person presses the sun or the moon in the header the
// page takes the device's own scheme (prefers-color-scheme), and the button of that scheme shows as selected. A press is kept
// in localStorage only, under one key. There is no third choice: a stored value that is not "light" or "dark", or a storage
// that refuses, is the device's scheme.
// A classic script in <head>, so the theme is on <html> before the first paint; the buttons are wired when the page is parsed.
// data-theme on <html> is always the theme in effect, "light" or "dark" (assets/css/site.css reads it); data-js says a script
// is running, so the header holds the buttons' place from the first paint and shows nothing where there is no script.
(function (root) {
  'use strict';

  const KEY = 'jason-plugins-theme';

  /** The stored pick, or null when there is none (or the storage refuses, or holds something else). */
  function read(storage) {
    try {
      const value = storage.getItem(KEY);
      return value === 'light' || value === 'dark' ? value : null;
    } catch {
      return null;
    }
  }

  function write(storage, theme) {
    try {
      storage.setItem(KEY, theme);
    } catch {
      // A storage that refuses keeps the pick for this page only.
    }
  }

  /** The device's scheme; light where the browser cannot say. */
  function system(win) {
    try {
      return win.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }

  function apply(doc, theme) {
    doc.documentElement.setAttribute('data-theme', theme);
  }

  function start(win) {
    const doc = win.document;
    let storage = null;
    try {
      storage = win.localStorage;
    } catch {
      storage = null;
    }
    const keep = storage ?? { getItem: () => null, setItem() {} };
    // The theme in effect: the pick of this page (pressed or stored), else the device's.
    let pick = read(keep);
    const theme = () => pick ?? system(win);
    apply(doc, theme());
    doc.documentElement.setAttribute('data-js', '');

    doc.addEventListener('DOMContentLoaded', () => {
      const buttons = [...doc.querySelectorAll('[data-theme-set]')];
      const refresh = () => {
        apply(doc, theme());
        for (const button of buttons) {
          button.setAttribute('aria-pressed', button.getAttribute('data-theme-set') === theme() ? 'true' : 'false');
        }
      };
      refresh();
      for (const button of buttons) {
        button.addEventListener('click', () => {
          const chosen = button.getAttribute('data-theme-set');
          if (chosen !== 'light' && chosen !== 'dark') return;
          pick = chosen;
          write(keep, chosen);
          refresh();
        });
      }
      // Another tab of the site changed the pick: follow it.
      win.addEventListener('storage', (event) => {
        if (event.key === KEY || event.key === null) {
          pick = read(keep);
          refresh();
        }
      });
      // With no pick the page follows the device when the device changes.
      try {
        win.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
          if (pick === null) refresh();
        });
      } catch {
        // No matchMedia: the theme is fixed at load.
      }
    });
  }

  root.JasonTheme = { KEY, read, write, system, apply };
  if (root.document && root.document.documentElement) start(root);
})(globalThis);
