// Renders the PNGs of the logo from their SVGs with resvg, writes brand/favicon.ico,
// brand/<product>/favicon.ico and brand/manifest.json (as
// the render_pngs.mjs of an earlier design system, plus the product icons).
//
// Run: npm run build:all (README, "Building"), after scripts/build_logo.mjs and
// scripts/build_previews.mjs, whose SVGs it reads.
//
// Each PNG carries the sha256 of its source SVG in a tEXt chunk (SOURCE_KEY), and the manifest
// lists every PNG with its size, source, source sha256 and PNG sha256, so the tests catch a PNG
// that was not rendered again after its SVG changed. Each favicon.ico holds the 16, 32 and 48 px
// PNGs of its folder unchanged; the manifest lists every ICO with its sources and sha256.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BRAND_DIR, ROOT } from './build_logo.mjs';
import { SHEETS } from './build_previews.mjs';
import { RESVG_VERSION, render, sha256, withText, writeIco } from './png.mjs';

const P = (...p) => path.join(ROOT, ...p);
export const MANIFEST = `${BRAND_DIR}/manifest.json`;
export const SOURCE_KEY = 'keepia:source-sha256';
export const FAVICON_SIZES = [16, 32, 48];

// The icon folders: '' for the latch's icons in brand/, '<product>/' for each product mark's.
const LOGO = JSON.parse(fs.readFileSync(P('theme/brand.json'), 'utf8')).logo;
export const ICON_DIRS = ['', ...LOGO.products.map((p) => `${p}/`)];

// [png, source svg, width in px]; the height follows from the SVG's viewBox. A width of null is
// the sheet's own width (1 px per unit). Every icon folder gets the same file names, from its
// tile mark (keepia-mark.svg or keepia-<product>-mark.svg) and its own app icon sources.
const b = (f) => `${BRAND_DIR}/${f}`;
const tileOf = (dir) => (dir ? b(`keepia-${dir.slice(0, -1)}-mark.svg`) : b('keepia-mark.svg'));
export const JOBS = [
  ...ICON_DIRS.flatMap((dir) => [
    ...FAVICON_SIZES.map((s) => [b(`${dir}favicon-${s}.png`), tileOf(dir), s]),
    [b(`${dir}icon-192.png`), tileOf(dir), 192],
    [b(`${dir}icon-512.png`), tileOf(dir), 512],
    [b(`${dir}icon-maskable-512.png`), b(`${dir}icon-maskable.svg`), 512],
    [b(`${dir}apple-touch-icon.png`), b(`${dir}apple-touch-icon.svg`), 180],
    [b(`${dir}icon-1024.png`), b(`${dir}apple-touch-icon.svg`), 1024],
  ]),
  ...SHEETS.map((f) => [b(f.replace(/\.svg$/, '.png')), b(f), null]),
];

const viewBoxWidth = (svg) => Number(/viewBox="[^"]*?\S+ \S+ (\S+) \S+"/.exec(svg)[1]);

export function build() {
  const entries = [];
  const written = {};
  for (const [out, source, width] of JOBS) {
    const svg = fs.readFileSync(P(source));
    const sourceSha = sha256(svg);
    const text = svg.toString('utf8');
    const img = render(text, width ?? Math.round(viewBoxWidth(text)));
    const png = withText(img.png, SOURCE_KEY, sourceSha);
    fs.writeFileSync(P(out), png);
    written[out] = png;
    entries.push({ path: out, width: img.width, height: img.height, source, sourceSha256: sourceSha, sha256: sha256(png) });
  }
  const icos = [];
  for (const dir of ICON_DIRS) {
    const sources = FAVICON_SIZES.map((s) => b(`${dir}favicon-${s}.png`));
    const ico = writeIco(sources.map((f) => written[f]));
    const out = b(`${dir}favicon.ico`);
    fs.writeFileSync(P(out), ico);
    written[out] = ico;
    icos.push({ path: out, sizes: FAVICON_SIZES, sources, sha256: sha256(ico) });
  }
  // Remove PNGs and ICOs this step no longer writes, in brand/ and every icon folder.
  for (const dir of ICON_DIRS) {
    for (const f of fs.readdirSync(P(BRAND_DIR, dir))) {
      if ((f.endsWith('.png') || f.endsWith('.ico')) && !Object.hasOwn(written, b(`${dir}${f}`))) fs.rmSync(P(BRAND_DIR, dir, f));
    }
  }
  entries.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
  const manifest = {
    renderer: `@resvg/resvg-js ${RESVG_VERSION}`,
    pngs: entries,
    icos,
  };
  fs.writeFileSync(P(MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`render_pngs: ${entries.length} PNGs, ${icos.length} ICOs, ${MANIFEST}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) build();
