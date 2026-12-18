#!/usr/bin/env node
// Writes site/assets/icons/<id>.svg for every registry entry that has an `icon`:
//   { "glyph": "telegram", "color": "#26A5E4" }   a 24x24 glyph from icons/<glyph>.svg, white on the colour
//   { "monogram": "SL", "color": "#5B5BD6" }      one or two letters on the colour
//   { "file": "reply" }                           icons/<file>.svg copied as it is (a finished 64x64 tile)
// `ink` (optional) is the colour of the glyph or letters, white when absent.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "site", "assets", "icons");
mkdirSync(out, { recursive: true });
const registry = JSON.parse(readFileSync(join(root, "registry.json"), "utf8"));
const COLOR = /^#[0-9a-fA-F]{6}$/;

export function iconSvg(icon, readGlyph) {
  const ink = icon.ink ?? "#ffffff";
  if (!COLOR.test(icon.color ?? "") || !COLOR.test(ink)) throw new Error("an icon colour is #rrggbb");
  const tile = `<rect width="64" height="64" rx="14" fill="${icon.color}"/>`;
  if (icon.glyph) {
    const paths = [...readGlyph(icon.glyph).matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
    if (!paths.length) throw new Error(`icons/${icon.glyph}.svg has no path`);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">${tile}<g transform="translate(14 14) scale(1.5)" fill="${ink}">${paths.map((d) => `<path d="${d}"/>`).join("")}</g></svg>\n`;
  }
  if (!/^[A-Za-z0-9]{1,2}$/.test(icon.monogram ?? "")) throw new Error("a monogram is one or two letters or digits");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">${tile}<text x="32" y="33" text-anchor="middle" dominant-baseline="central" font-family="Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif" font-size="${icon.monogram.length > 1 ? 24 : 30}" font-weight="600" letter-spacing="-0.5" fill="${ink}">${icon.monogram}</text></svg>\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let count = 0;
  for (const entry of registry.plugins) {
    if (!entry.icon) continue;
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(entry.id)) throw new Error(`bad id ${entry.id}`);
    const name = (n) => { if (!/^[a-z0-9-]+$/.test(n)) throw new Error(`bad icon name ${n}`); return join(root, "icons", `${n}.svg`); };
    if (entry.icon.file) copyFileSync(name(entry.icon.file), join(out, `${entry.id}.svg`));
    else writeFileSync(join(out, `${entry.id}.svg`), iconSvg(entry.icon, (glyph) => readFileSync(name(glyph), "utf8")));
    count++;
  }
  console.log(`${count} icons`);
}
