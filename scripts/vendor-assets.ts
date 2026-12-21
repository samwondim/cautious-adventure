/**
 * Usage: npm run vendor:assets
 *
 * Copies the third-party fonts and icons the legacy cashier and kitchen pages
 * need from node_modules into public/vendor/, so the pages load nothing from a
 * CDN (PORT_PLAN.md A12). The output is committed; run this again only when
 * @fontsource/oswald or @fortawesome/fontawesome-free changes.
 *
 * - Oswald, weights 500, 600 and 700 (what the pages asked Google Fonts for),
 *   latin and latin-ext subsets, woff2 only.
 * - Font Awesome 6 free: the core CSS, the solid style (the pages only use
 *   `fas`) and the solid woff2 font. solid.min.css also names a .ttf fallback;
 *   it is not copied, because only browsers without woff2 would ask for it.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const modules = path.join(root, 'node_modules');
const out = path.join(root, 'public', 'vendor');

const OSWALD_WEIGHTS = [500, 600, 700];
const OSWALD_SUBSETS = ['latin', 'latin-ext'];

function need(file: string): string {
  if (!existsSync(file)) throw new Error(`${path.relative(root, file)} not found; run npm install first`);
  return file;
}

function copy(from: string, to: string): void {
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(need(from), to);
}

function vendorOswald(): void {
  const pkg = path.join(modules, '@fontsource', 'oswald');
  const dir = path.join(out, 'oswald');
  const blocks: string[] = [];
  for (const weight of OSWALD_WEIGHTS) {
    const css = readFileSync(need(path.join(pkg, `${weight}.css`)), 'utf8');
    for (const subset of OSWALD_SUBSETS) {
      const block = css.split(/\n\s*\n/).find((b) => b.includes(`/* oswald-${subset}-${weight}-normal */`));
      if (!block) throw new Error(`Oswald ${subset} ${weight} not found in @fontsource/oswald`);
      const file = `oswald-${subset}-${weight}-normal.woff2`;
      copy(path.join(pkg, 'files', file), path.join(dir, 'files', file));
      // Keep woff2 only: every browser the staff devices run supports it.
      blocks.push(block.trim().replace(/,\s*url\([^)]*\.woff\)\s*format\('woff'\)/, ''));
    }
  }
  writeFileSync(path.join(dir, 'oswald.css'), `${blocks.join('\n\n')}\n`);
  copy(path.join(pkg, 'LICENSE'), path.join(dir, 'LICENSE.txt'));
}

function vendorFontAwesome(): void {
  const pkg = path.join(modules, '@fortawesome', 'fontawesome-free');
  const dir = path.join(out, 'fontawesome');
  copy(path.join(pkg, 'css', 'fontawesome.min.css'), path.join(dir, 'css', 'fontawesome.min.css'));
  copy(path.join(pkg, 'css', 'solid.min.css'), path.join(dir, 'css', 'solid.min.css'));
  copy(path.join(pkg, 'webfonts', 'fa-solid-900.woff2'), path.join(dir, 'webfonts', 'fa-solid-900.woff2'));
  copy(path.join(pkg, 'LICENSE.txt'), path.join(dir, 'LICENSE.txt'));
}

rmSync(out, { recursive: true, force: true });
vendorOswald();
vendorFontAwesome();
console.log(`Vendored fonts and icons into ${path.relative(root, out)}/`);
