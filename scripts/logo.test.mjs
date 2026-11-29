// Tests of the logo, lockups, app icons and favicons (tests L1–L11 of the plan, and the
// product marks):
// the geometry in theme/logo-geometry.json, the brand SVGs, the PNGs, the favicon.ico files, the
// manifest and the sign-off sheets in brand/ and brand/<product>/.
//
// The reference values are spelled out here, not read from theme/brand.json: the maintainer's
// decision on the mark and the outline the plan derived
// from it. A changed brand.json therefore fails these tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';
import { checkProductMarks, markGeometry, motifColumn, outline, productGeometry } from './build_logo.mjs';
import { parts, rasterOf } from './build_previews.mjs';
import { ratio } from './contrast.mjs';
import { decodeRGBA, ihdr, readIco, render, sha256, textChunks } from './png.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(path.join(ROOT, p));
const readText = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const B = 'brand';
const brandFile = (f) => readText(`${B}/${f}`);

const brand = JSON.parse(readText('theme/brand.json'));
const geo = JSON.parse(readText('theme/logo-geometry.json'));
const tokens = JSON.parse(readText('theme/tokens.json'));
const manifest = JSON.parse(readText(`${B}/manifest.json`));

// The maintainer's decision on the mark, on the 32-unit grid.
const TEAL60 = '#007d79';
const WHITE = '#ffffff';
const DECIDED = {
  tile: { x: 0, y: 0, width: 32, height: 32, rx: 7 },
  bar: { x: 7, y: 7, width: 5, height: 18, rx: 1 },
  tongue: { x: 14, y: 14.25, width: 4, height: 3.5 },
};
// The chevron outline of the plan: cap corners, outer miter tip and inner joint.
const OUTLINE = [[23.0794, 5.3995], [14.2457, 16], [23.0794, 26.6005], [26.9206, 23.3995], [20.7543, 16], [26.9206, 8.6005]];
// The stroke reference: the decided primitives with the chevron as a stroke.
const REFERENCE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
<rect fill="${TEAL60}" width="32" height="32" rx="7"/>
<rect fill="${WHITE}" x="7" y="7" width="5" height="18" rx="1"/>
<rect fill="${WHITE}" x="14" y="14.25" width="4" height="3.5"/>
<polyline fill="none" stroke="${WHITE}" stroke-width="5" stroke-linejoin="miter" stroke-linecap="butt" points="25,7 17.5,16 25,25"/>
</svg>`;

// The product marks of the plan ("Approach"): the latch's bar
// plus the motif, as path data on the 32-unit grid; the archive body has the handle slot as a hole.
const PRODUCT_DECIDED = {
  mail: [
    { d: 'M14 7 L19.5 11.5 L25 7 L25 10.5 L19.5 15 L14 10.5 Z' },
    { d: 'M14 13 L19.5 17.5 L25 13 L25 25 L14 25 Z' },
  ],
  archive: [
    { d: 'M14 7 L25 7 L25 11 L14 11 Z' },
    { d: 'M15 13 L24 13 L24 25 L15 25 Z M17.5 15.5 L21.5 15.5 L21.5 17.5 L17.5 17.5 Z', evenodd: true },
  ],
};

const VARIANTS = ['light', 'dark', 'black', 'white'];
const PRODUCTS = ['mail', 'archive'];
// The icon folders: brand/ for the latch, brand/<product>/ for each product mark, same names.
const DIRS = ['', ...PRODUCTS.map((p) => `${p}/`)];
const ICON_SVGS = ['favicon.svg', 'icon-maskable.svg', 'apple-touch-icon.svg'];
const LOCKUPS = [null, ...PRODUCTS].flatMap((p) => VARIANTS.flatMap((v) => {
  const stem = p ? `keepia-${p}-lockup` : 'keepia-lockup';
  return [{ file: `${stem}-${v}.svg`, product: p, variant: v, kind: 'horizontal' }, { file: `${stem}-stacked-${v}.svg`, product: p, variant: v, kind: 'stacked' }];
}));
// The tile mark and the single-colour marks of each mark: keepia-mark* and keepia-<product>-mark*.
const MARK_STEMS = ['keepia-mark', ...PRODUCTS.map((p) => `keepia-${p}-mark`)];
const productOfStem = (stem) => PRODUCTS.find((p) => stem === `keepia-${p}-mark`) ?? null;
const BRAND_SVGS = [
  ...MARK_STEMS.flatMap((m) => [`${m}.svg`, `${m}-teal.svg`, `${m}-black.svg`, `${m}-white.svg`]),
  ...VARIANTS.map((v) => `keepia-wordmark-${v}.svg`), ...LOCKUPS.map((l) => l.file),
  ...DIRS.flatMap((d) => ICON_SVGS.map((f) => `${d}${f}`)),
];
// The product a brand file draws (null: the latch).
const productOf = (f) => (f.includes('/') ? f.split('/')[0] : PRODUCTS.find((p) => f.startsWith(`keepia-${p}-`)) ?? null);
const SHEETS = ['preview-white.svg', 'preview-g100.svg', 'preview-icons.svg'];
// png → [width, height, source], in brand/ and in every brand/<product>/
const PNGS = Object.fromEntries(DIRS.flatMap((d) => {
  const tile = d ? `keepia-${d.slice(0, -1)}-mark.svg` : 'keepia-mark.svg';
  return Object.entries({
    'favicon-16.png': [16, 16, tile], 'favicon-32.png': [32, 32, tile], 'favicon-48.png': [48, 48, tile],
    'icon-192.png': [192, 192, tile], 'icon-512.png': [512, 512, tile],
    'icon-maskable-512.png': [512, 512, `${d}icon-maskable.svg`],
    'apple-touch-icon.png': [180, 180, `${d}apple-touch-icon.svg`], 'icon-1024.png': [1024, 1024, `${d}apple-touch-icon.svg`],
  }).map(([f, v]) => [`${d}${f}`, v]);
}));
// Every file below a directory, as paths relative to it.
const walk = (dir, pre = '') => readdirSync(path.join(ROOT, dir), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`, `${pre}${e.name}/`) : [`${pre}${e.name}`]));

// ---------------------------------------------------------------- SVG reading
const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const viewBox = (svg) => /viewBox="([^"]*)"/.exec(svg)[1].split(' ').map(Number);
const colours = (svg) => new Set([...svg.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()));
const num = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'fill' && k !== 'tag').map(([k, v]) => [k, Number(v)]));
// The mark's shapes as drawn: [{ tag, fill, ... }].
const shapes = (svg) => [...svg.matchAll(/<(rect|path) ([^>]*?)\/>/g)].map((m) => ({ tag: m[1], ...attrs(m[2]) }));

// The transform of the mark group in a lockup.
function markGroup(svg) {
  const m = /<g transform="translate\((-?[\d.]+) (-?[\d.]+)\) scale\(([\d.]+)\)">/.exec(svg);
  assert.ok(m, 'mark group');
  return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
}
// The text paths of a lockup or wordmark (outside the mark group): [{ fill, x, d }].
function textPaths(svg) {
  const outside = svg.replace(/<g transform[\s\S]*?<\/g>/, '');
  return [...outside.matchAll(/<path ([^>]*?)\/>/g)].map((m) => {
    const a = attrs(m[1]);
    const t = /translate\((-?[\d.]+) 0\)/.exec(a.transform ?? '');
    return { fill: a.fill, x: t ? Number(t[1]) : 0, d: a.d };
  });
}

// opentype.js output for a text, as the plan specifies it: Plex Sans woff, GPOS kerning,
// tracking between the letters, coordinates rounded to 2 places.
const font = (name) => {
  const buf = read(`node_modules/@ibm/plex-sans/fonts/complete/woff/${name}.woff`);
  return opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
};
const SEMI = font('IBMPlexSans-SemiBold');
const REGULAR = font('IBMPlexSans-Regular');
function opentypeText(f, text, trackingUnits) {
  const p = f.getPath(text, 0, 0, 100, { kerning: true, tracking: trackingUnits });
  const r2 = (v) => { const r = Math.round(v * 100) / 100; return Object.is(r, -0) ? 0 : r; };
  for (const c of p.commands) for (const k of ['x', 'y', 'x1', 'y1', 'x2', 'y2']) if (k in c) c[k] = r2(c[k]);
  const bb = p.getBoundingBox();
  return { d: p.toPathData({ decimalPlaces: 2, flipY: false, optimize: true }), box: [bb.x1, bb.y1, bb.x2, bb.y2] };
}

// ---------------------------------------------------------------- pixels
const px = (img, x, y) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function diff(a, b) {
  assert.deepEqual([a.width, a.height], [b.width, b.height]);
  let max = 0;
  let n = 0;
  for (let i = 0; i < a.data.length; i++) {
    const d = Math.abs(a.data[i] - b.data[i]);
    if (d) n++;
    max = Math.max(max, d);
  }
  return { max, n, total: a.data.length };
}
const rendered = (svg, w) => decodeRGBA(render(svg, w).png);

// ---------------------------------------------------------------- L1 geometry
test('L1: logo-geometry.json holds the decided primitives and the derived chevron outline to 1e-4', () => {
  for (const k of ['tile', 'bar', 'tongue']) assert.deepEqual(geo[k], DECIDED[k], k);
  assert.equal(geo.grid, 32);
  assert.equal(geo.chevron.vertices.length, OUTLINE.length);
  geo.chevron.vertices.forEach((v, i) => {
    assert.ok(Math.abs(v[0] - OUTLINE[i][0]) <= 1e-4 && Math.abs(v[1] - OUTLINE[i][1]) <= 1e-4, `vertex ${i}: ${v} vs ${OUTLINE[i]}`);
  });
  assert.equal(geo.chevron.d, 'M23.0794 5.3995 L14.2457 16 L23.0794 26.6005 L26.9206 23.3995 L20.7543 16 L26.9206 8.6005 Z');
  // The SVG miter ratio 1 / sin(half the angle) stays below the default miter limit 4 (review N6).
  assert.ok(Math.abs(geo.chevron.miterRatio - 1 / Math.sin(Math.atan2(9, 7.5))) < 1e-3, `miter ratio ${geo.chevron.miterRatio}`);
  assert.deepEqual(geo.markBox, [7, 5.3995, 26.9206, 26.6005]);
  assert.equal(geo.markViewBox, '5 5 22 22');
});

test('L1: logo-geometry.json is what scripts/build_logo.mjs derives from theme/brand.json now', () => {
  const now = markGeometry(brand.logo);
  for (const k of Object.keys(now)) assert.deepEqual(geo[k], now[k], `${k}: run npm run build:all`);
});

test('L1: every file with the mark carries exactly the geometry shapes (the latch, or the bar and the product motif)', () => {
  const markOf = (svg) => shapes(svg).filter((s) => s.tag === 'rect' || s.d === geo.chevron.d || PRODUCTS.some((p) => geo.productMarks[p].motif.some((m) => m.d === s.d)));
  const files = [...BRAND_SVGS.filter((f) => !f.startsWith('keepia-wordmark')), ...LOCKUPS.map((l) => l.file)];
  let products = 0;
  for (const f of new Set(files)) {
    const p = productOf(f);
    const s = markOf(brandFile(f));
    const own = s.slice(-3);
    if (p) {
      const motif = geo.productMarks[p].motif;
      const drawn = s.slice(-(motif.length + 1));
      assert.deepEqual(num(drawn[0]), { x: 7, y: 7, width: 5, height: 18, rx: 1 }, `${f}: bar`);
      assert.deepEqual(drawn.slice(1).map((m) => ({ d: m.d, ...(m['fill-rule'] ? { evenodd: m['fill-rule'] === 'evenodd' } : {}) })), motif, `${f}: the ${p} motif`);
      assert.ok(!brandFile(f).includes(geo.chevron.d), `${f}: no chevron`);
      products++;
      if (s.length === motif.length + 2) {
        const tile = num(s[0]);
        if (f.endsWith('icon-maskable.svg')) assert.deepEqual(tile, { width: 512, height: 512 }, f);
        else assert.deepEqual(tile, f.endsWith('apple-touch-icon.svg') ? { width: 32, height: 32 } : { width: 32, height: 32, rx: 7 }, `${f}: tile`);
      } else assert.equal(s.length, motif.length + 1, `${f}: shapes`);
      continue;
    }
    assert.deepEqual(num(own[0]), { x: 7, y: 7, width: 5, height: 18, rx: 1 }, `${f}: bar`);
    assert.deepEqual(num(own[1]), { x: 14, y: 14.25, width: 4, height: 3.5 }, `${f}: tongue`);
    assert.equal(own[2].d, geo.chevron.d, `${f}: chevron`);
    if (s.length === 4) {
      const tile = num(s[0]);
      const full = ['icon-maskable.svg', 'apple-touch-icon.svg'].includes(f);
      if (f === 'icon-maskable.svg') assert.deepEqual(tile, { width: 512, height: 512 }, f);
      else assert.deepEqual(tile, full ? { width: 32, height: 32 } : { width: 32, height: 32, rx: 7 }, `${f}: tile`);
    } else assert.equal(s.length, 3, `${f}: shapes`);
  }
  // 4 marks, 3 icon sources and 8 lockups per product.
  assert.equal(products, PRODUCTS.length * (4 + 3 + 8));
  assert.equal(brandFile('favicon.svg'), brandFile('keepia-mark.svg'), 'favicon.svg is keepia-mark.svg');
  for (const p of PRODUCTS) assert.equal(brandFile(`${p}/favicon.svg`), brandFile(`keepia-${p}-mark.svg`), `${p}/favicon.svg is keepia-${p}-mark.svg`);
});

// ---------------------------------------------------------------- L1 product marks
test('L1: logo-geometry.json holds the decided product marks, their box and maskable reach, in the column x 14–25, y 7–25', () => {
  assert.deepEqual(geo.motifColumn, { x: [14, 25], y: [7, 25] });
  assert.deepEqual(Object.keys(geo.productMarks), PRODUCTS);
  for (const p of PRODUCTS) {
    assert.deepEqual(geo.productMarks[p].motif, PRODUCT_DECIDED[p], `${p}: motif`);
    assert.deepEqual(geo.productMarks[p].markBox, [7, 7, 25, 25], `${p}: mark box`);
    // The farthest point from the tile centre: a corner (7|25, 7|25), sqrt(2) * 9 units.
    assert.deepEqual(geo.productMarks[p].maskable, { farthest: 12.7279, reachPx: 197.28 }, `${p}: maskable reach`);
    assert.ok(geo.productMarks[p].maskable.reachPx < geo.maskable.safeRadiusPx);
  }
});

test('L1: the product geometry in logo-geometry.json is what scripts/build_logo.mjs derives from theme/brand.json now', () => {
  const now = productGeometry(brand.logo);
  assert.deepEqual({ motifColumn: geo.motifColumn, productMarks: geo.productMarks }, now, 'run npm run build:all');
});

test('L1: the product-mark check rejects a point outside the column, a hole outside its shape, a missing or an extra product', () => {
  const logo = brand.logo;
  const withMarks = (productMarks, extra = {}) => ({ ...logo, ...extra, productMarks });
  const marks = logo.productMarks;
  assert.doesNotThrow(() => checkProductMarks(logo));
  const moved = (p, i, pts) => ({ ...marks, [p]: marks[p].map((s, j) => (j === i ? { ...s, points: pts } : s)) });
  // Into the 2-unit gap next to the bar, past the right edge, above and below the bar.
  for (const pt of [[13.9, 10], [25.1, 10], [20, 6.9], [20, 25.1]]) {
    assert.throws(() => checkProductMarks(withMarks(moved('mail', 1, [[22, 10], pt, [24, 10]]))), /outside the motif column/, `${pt}`);
  }
  // The column follows the bar: a wider bar (x 7–13) moves its left edge to 15, and the motifs at x 14 fail.
  assert.deepEqual(motifColumn({ ...logo, bar: { ...logo.bar, x: [7, 13] } }), { x: [15, 25], y: [7, 25] });
  assert.throws(() => checkProductMarks({ ...logo, bar: { ...logo.bar, x: [7, 13] } }), /outside the motif column x 15–25/);
  assert.deepEqual(motifColumn({ ...logo, motif: { gap: 3 } }).x, [15, 25]);
  assert.deepEqual(motifColumn({ ...logo, bar: { ...logo.bar, y: [8, 24] } }).y, [8, 24]);
  // A hole that reaches the shape's edge, lies on it, leaves the shape, or has every vertex
  // inside but an edge through the mail body's notch (a non-convex shape).
  const withHole = (p, i, hole) => withMarks({ ...marks, [p]: marks[p].map((s, j) => (j === i ? { ...s, holes: [hole] } : s)) });
  for (const [p, i, hole, what] of [
    ['archive', 1, [[17.5, 15.5], [21.5, 15.5], [21.5, 25], [17.5, 25]], 'touches the bottom edge'],
    ['archive', 1, [[15, 15.5], [21.5, 15.5], [21.5, 17.5], [15, 17.5]], 'lies on the left edge'],
    ['archive', 1, [[14, 15.5], [21.5, 15.5], [21.5, 17.5], [14, 17.5]], 'leaves the shape'],
    ['archive', 1, [[16, 14], [24, 14], [16, 20]], 'a vertex on the edge'],
    ['mail', 1, [[15, 15], [24, 15], [24, 20], [15, 20]], 'crosses the notch'],
  ]) {
    assert.throws(() => checkProductMarks(withHole(p, i, hole)), /not inside its shape/, what);
  }
  assert.doesNotThrow(() => checkProductMarks(withHole('mail', 1, [[15, 19], [24, 19], [24, 24], [15, 24]])), 'a hole well inside');
  // One entry per product and no other.
  const { archive, ...noArchive } = marks;
  assert.throws(() => checkProductMarks(withMarks(noArchive)), /no mark for the product archive/);
  assert.throws(() => checkProductMarks(withMarks({ ...marks, files: archive })), /files is not a product/);
  assert.throws(() => checkProductMarks(withMarks({ ...marks, mail: [] })), /productMarks\.mail: no shapes/);
});

// ---------------------------------------------------------------- L2 pixel equivalence
test('L2: the filled outline renders like the stroke reference: identical at 16 and 32 px, edge noise only at 512 px', () => {
  const mark = brandFile('keepia-mark.svg');
  for (const s of [16, 32]) {
    const d = diff(rendered(mark, s), rendered(REFERENCE, s));
    assert.equal(d.n, 0, `${s} px: ${d.n} channel values differ (max ${d.max})`);
  }
  const d = diff(rendered(mark, 512), rendered(REFERENCE, 512));
  assert.ok(d.max <= 32, `512 px: max channel difference ${d.max}`);
  assert.ok(d.n / d.total <= 0.001, `512 px: ${d.n} of ${d.total} channel values differ`);
});

// ---------------------------------------------------------------- L3 16 px
test('L3: at 16 px the gap between bar and tongue is the tile colour, bar and tongue are white', () => {
  const img = decodeRGBA(read(`${B}/favicon-16.png`));
  assert.deepEqual([img.width, img.height], [16, 16]);
  for (const [x, y] of [[6, 7], [6, 8]]) assert.deepEqual(px(img, x, y), [...rgb(TEAL60), 255], `(${x},${y}) is the tile`);
  for (const [x, y] of [[4, 8], [5, 8], [8, 8]]) assert.deepEqual(px(img, x, y), [255, 255, 255, 255], `(${x},${y}) is white`);
});

test('L3: at 16 px each product mark keeps one pixel column of the tile colour between the bar and the motif', () => {
  const tile = [...rgb(TEAL60), 255];
  const white = [255, 255, 255, 255];
  for (const p of PRODUCTS) {
    const img = decodeRGBA(read(`${B}/${p}/favicon-16.png`));
    assert.deepEqual([img.width, img.height], [16, 16]);
    // Column 6 is grid x 12–14, the gap: the tile colour from top to bottom (the bar covers rows 3.5–12.5).
    for (let y = 0; y < 16; y++) assert.deepEqual(px(img, 6, y), tile, `${p}: (6,${y}) is the tile`);
    // The bar (grid x 7–12): columns 4 and 5 are white over its full rows 4–11.
    for (let y = 4; y <= 11; y++) for (const x of [4, 5]) assert.deepEqual(px(img, x, y), white, `${p}: (${x},${y}) is the bar`);
    // The motif starts at column 7 (grid x 14): white pixels there.
    const motif = Array.from({ length: 16 }, (_, y) => px(img, 7, y)).filter((c) => c.join() === white.join());
    assert.ok(motif.length >= 1, `${p}: ${motif.length} white pixels in column 7`);
  }
});

// ---------------------------------------------------------------- L4 hygiene and colours
test('L4: brand/ and brand/<product>/ hold exactly the generated SVGs, PNGs, favicon.ico files and manifest.json', () => {
  const want = [...BRAND_SVGS, ...SHEETS, ...Object.keys(PNGS), ...SHEETS.map((f) => f.replace('.svg', '.png')), ...DIRS.map((d) => `${d}favicon.ico`), 'manifest.json'];
  assert.deepEqual(walk(B).sort(), [...new Set(want)].sort());
  assert.deepEqual(readdirSync(path.join(ROOT, B), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(), [...PRODUCTS].sort());
  for (const p of PRODUCTS) {
    assert.deepEqual(readdirSync(path.join(ROOT, B, p)).sort(), [...ICON_SVGS, ...Object.keys(PNGS).filter((f) => !f.includes('/')), 'favicon.ico'].sort(), `brand/${p}/ has the root's icon names`);
  }
});

test('L4: SVG hygiene: viewBox, title and role; no text, style, script, links, strokes, gradients, filters or images', () => {
  for (const f of [...new Set(BRAND_SVGS), ...SHEETS]) {
    const svg = brandFile(f);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[^"]+" role="img">\n<title>[^<]+<\/title>\n/, `${f}: root, viewBox, role, title`);
    for (const bad of ['<text', '<style', 'style=', '<script', 'href', '<a ', '<image', '<foreignObject', 'url(', 'stroke', 'gradient', '<filter', 'filter=', 'shadow', 'font', 'opacity="0"']) {
      assert.ok(!svg.toLowerCase().includes(bad.toLowerCase()), `${f} contains ${bad}`);
    }
  }
});

test('L4: each variant uses only its colours from theme/tokens.json (one colour in black and white)', () => {
  const L = tokens.light;
  const D = tokens.dark;
  const set = (...c) => [...new Set(c)].sort();
  const want = {
    light: set(L['background-brand'], L['text-on-color'], L['text-primary'], L['text-secondary']),
    dark: set(D['background-brand'], D['text-on-color'], D['text-primary'], D['text-secondary']),
    black: ['#000000'], white: ['#ffffff'],
  };
  for (const l of LOCKUPS) {
    const c = [...colours(brandFile(l.file))].sort();
    // Without a product name the family lockup has no text-secondary.
    const mono = l.variant === 'black' || l.variant === 'white';
    const expected = l.product || mono ? want[l.variant] : want[l.variant].filter((x) => x !== tokens[l.variant]['text-secondary']);
    assert.deepEqual(c, expected, `${l.file}: colours`);
  }
  for (const v of VARIANTS) {
    const ink = v === 'black' ? '#000000' : v === 'white' ? '#ffffff' : tokens[v]['text-primary'];
    assert.deepEqual([...colours(brandFile(`keepia-wordmark-${v}.svg`))], [ink], `wordmark ${v}`);
  }
  // Every mark uses the latch's colours: no colour per product (the rule of the decision on the mark).
  for (const m of MARK_STEMS) {
    assert.deepEqual([...colours(brandFile(`${m}-teal.svg`))], [L['background-brand']], `${m}-teal`);
    assert.deepEqual([...colours(brandFile(`${m}-black.svg`))], ['#000000'], `${m}-black`);
    assert.deepEqual([...colours(brandFile(`${m}-white.svg`))], ['#ffffff'], `${m}-white`);
    assert.deepEqual([...colours(brandFile(`${m}.svg`))].sort(), set(L['background-brand'], L['text-on-color']), `${m}.svg`);
    assert.equal(/<title>([^<]*)</.exec(brandFile(`${m}.svg`))[1], productOfStem(m) ? `Keepia ${productOfStem(m)[0].toUpperCase()}${productOfStem(m).slice(1)}` : 'Keepia', `${m}: title`);
  }
  for (const f of DIRS.flatMap((d) => ICON_SVGS.map((i) => `${d}${i}`))) {
    assert.deepEqual([...colours(brandFile(f))].sort(), set(L['background-brand'], L['text-on-color']), f);
  }
  // The tile is Teal 60 in both themes (maintainer decision on the mark).
  assert.equal(L['background-brand'], TEAL60);
  assert.equal(D['background-brand'], TEAL60);
});

test('L4: the sign-off sheets use only token colours of their theme and the single colours, apart from the favicon rasters', () => {
  const themeOf = { 'preview-white.svg': 'light', 'preview-g100.svg': 'dark', 'preview-icons.svg': 'light' };
  for (const [f, theme] of Object.entries(themeOf)) {
    const svg = brandFile(f).replace(/<g data-raster="\d+" data-mark="[a-z]+">[\s\S]*?<\/g>/g, '');
    const allowed = new Set([...Object.values(tokens[theme]), '#000000', '#ffffff'].map((v) => v.toLowerCase()));
    for (const c of colours(svg)) assert.ok(allowed.has(c), `${f}: ${c} is not a ${theme} token colour`);
  }
});

// ---------------------------------------------------------------- L5 wordmark
test('L5: the wordmark is opentype.js output for keepia in Plex Sans SemiBold, kerning on, tracking -10 units', () => {
  assert.equal(SEMI.unitsPerEm, 1000);
  assert.equal(SEMI.tables.os2.sCapHeight, 698);
  const [k, e] = SEMI.stringToGlyphs('ke');
  assert.equal(k.advanceWidth, 562);
  assert.equal(SEMI.getKerningValue(k, e), -24);
  assert.equal(geo.text.tracking, -10);
  assert.equal(geo.text.wordmark.d, opentypeText(SEMI, 'keepia', -10).d);
  // The pen moves from k to e by (562 - 24 - 10) units, at font size 100.
  assert.equal(geo.text.wordmark.pens[1], (562 - 24 - 10) / 10);
  for (const v of VARIANTS) assert.equal(textPaths(brandFile(`keepia-wordmark-${v}.svg`))[0].d, geo.text.wordmark.d, `wordmark ${v}`);
  // Every number in the path is well formed (no "50.300"-style merged values).
  assert.doesNotMatch(geo.text.wordmark.d, /\d+\.\d+\.\d/);
});

// ---------------------------------------------------------------- L6 lockups
test('L6: lockups: tile 1.15 and gaps 0.4 x the font size, tile centred on the cap height, tight viewBox', () => {
  const F = 100;
  const cap = 69.8;
  const word = opentypeText(SEMI, 'keepia', -10);
  const advance = geo.text.wordmark.advance;
  for (const l of LOCKUPS) {
    const svg = brandFile(l.file);
    const g = markGroup(svg);
    const texts = textPaths(svg);
    const name = l.product ? opentypeText(REGULAR, l.product, 0) : null;
    const mono = l.variant === 'black' || l.variant === 'white';
    assert.equal(texts.length, l.product ? 2 : 1, `${l.file}: text paths`);
    assert.equal(texts[0].d, word.d, `${l.file}: wordmark`);
    if (name) assert.equal(texts[1].d, name.d, `${l.file}: product name in Plex Sans Regular`);
    let boxes;
    if (l.kind === 'horizontal') {
      assert.ok(Math.abs(g.k * 32 - 1.15 * F) < 1e-6, `${l.file}: tile ${g.k * 32}`);
      assert.equal(g.x, 0);
      assert.ok(Math.abs(g.y + (g.k * 32) / 2 - -cap / 2) <= 0.5, `${l.file}: tile centre ${g.y + g.k * 16} vs cap centre ${-cap / 2}`);
      assert.ok(Math.abs(texts[0].x - (g.k * 32 + 0.4 * F)) < 1e-6, `${l.file}: gap to the wordmark`);
      if (name) assert.ok(Math.abs(texts[1].x - (texts[0].x + advance + 0.4 * F)) < 1e-6, `${l.file}: gap to the product name`);
    } else {
      assert.ok(Math.abs(g.k * 32 - 2.3 * F) < 1e-6, `${l.file}: stacked tile ${g.k * 32}`);
      assert.ok(Math.abs(g.y + g.k * 32 - (-cap - 0.4 * F)) < 1e-4, `${l.file}: gap between tile and cap height`);
      assert.equal(texts[0].x, 0);
      if (name) assert.ok(Math.abs(texts[1].x - (advance + 0.4 * F)) < 1e-6, `${l.file}: gap to the product name`);
      const ink = [word.box[0], name ? texts[1].x + name.box[2] : word.box[2]];
      assert.ok(Math.abs(g.x + g.k * 16 - (ink[0] + ink[1]) / 2) < 1e-3, `${l.file}: tile centred over the text`);
    }
    // Single colour: the bare mark's own box, the latch's or the product mark's (plan review, item 1).
    const markBox = mono ? (l.product ? geo.productMarks[l.product].markBox : geo.markBox) : [0, 0, 32, 32];
    boxes = [
      [g.x + markBox[0] * g.k, g.y + markBox[1] * g.k, g.x + markBox[2] * g.k, g.y + markBox[3] * g.k],
      [texts[0].x + word.box[0], word.box[1], texts[0].x + word.box[2], word.box[3]],
      ...(name ? [[texts[1].x + name.box[0], name.box[1], texts[1].x + name.box[2], name.box[3]]] : []),
    ];
    const ink = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
    const [x, y, w, h] = viewBox(svg);
    for (const [got, want, what] of [[x, ink[0], 'left'], [y, ink[1], 'top'], [x + w, ink[2], 'right'], [y + h, ink[3], 'bottom']]) {
      assert.ok(Math.abs(got - want) <= 0.01 + 1e-9, `${l.file}: viewBox ${what} ${got} vs ink ${want}`);
    }
    // Colours: name in text-secondary, wordmark in text-primary; single colour uses one fill.
    if (mono) {
      assert.equal(new Set(shapes(svg).map((s) => s.fill)).size, 1, `${l.file}: one fill`);
    } else {
      assert.equal(texts[0].fill, tokens[l.variant]['text-primary'], `${l.file}: wordmark colour`);
      if (name) assert.equal(texts[1].fill, tokens[l.variant]['text-secondary'], `${l.file}: product name colour`);
    }
  }
});

// ---------------------------------------------------------------- L7 freshness
test('L7: the manifest lists exactly the expected PNGs, each rendered from its current SVG', () => {
  const sheets = Object.fromEntries(SHEETS.map((f) => [f.replace('.svg', '.png'), [viewBox(brandFile(f))[2], Math.round(viewBox(brandFile(f))[3]), f]]));
  const want = { ...PNGS, ...sheets };
  const listed = Object.fromEntries(manifest.pngs.map((e) => [e.path, [e.width, e.height, e.source]]));
  assert.deepEqual(listed, Object.fromEntries(Object.entries(want).map(([p, [w, h, s]]) => [`${B}/${p}`, [w, h, `${B}/${s}`]])));
  assert.equal(manifest.renderer, '@resvg/resvg-js 2.6.2');
  for (const e of manifest.pngs) {
    assert.ok(existsSync(path.join(ROOT, e.path)), `missing: ${e.path}`);
    const png = read(e.path);
    const h = ihdr(png);
    assert.deepEqual([h.width, h.height], [e.width, e.height], `${e.path}: IHDR size`);
    const svgSha = sha256(read(e.source));
    assert.equal(textChunks(png)['keepia:source-sha256'], svgSha, `${e.path} is stale: run npm run build:all`);
    assert.equal(e.sourceSha256, svgSha, `${e.path}: manifest source sha256`);
    assert.equal(sha256(png), e.sha256, `${e.path}: manifest sha256`);
  }
});

// ---------------------------------------------------------------- L8 ICO
test('L8: each favicon.ico (brand/ and brand/<product>/) holds its folder\'s 16, 32 and 48 px PNGs byte for byte', () => {
  assert.deepEqual(manifest.icos.map((e) => e.path), DIRS.map((d) => `${B}/${d}favicon.ico`));
  for (const d of DIRS) {
    const f = `${B}/${d}favicon.ico`;
    const ico = read(f);
    const entries = readIco(ico);
    assert.deepEqual(entries.map((e) => [e.width, e.height, e.bpp]), [[16, 16, 32], [32, 32, 32], [48, 48, 32]], f);
    for (const e of entries) assert.ok(e.png.equals(read(`${B}/${d}favicon-${e.width}.png`)), `${f}: ${e.width} px payload`);
    const listed = manifest.icos.find((e) => e.path === f);
    assert.deepEqual(listed.sources, [16, 32, 48].map((s) => `${B}/${d}favicon-${s}.png`), `${f}: sources`);
    assert.deepEqual(listed.sizes, [16, 32, 48]);
    assert.equal(listed.sha256, sha256(ico), `${f}: manifest sha256`);
  }
});

// ---------------------------------------------------------------- L9 icons
test('L9: maskable icons (latch and products): the mark lies inside the safe circle (r 204.8), the corners are opaque Teal', () => {
  for (const d of DIRS) {
  const f = `${B}/${d}icon-maskable-512.png`;
  const { width, height, data } = decodeRGBA(read(f));
  assert.deepEqual([width, height], [512, 512]);
  const t = rgb(TEAL60);
  let n = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] === t[0] && data[i + 1] === t[1] && data[i + 2] === t[2] && data[i + 3] === 255) continue;
      n++;
      const r = Math.hypot(x + 0.5 - 256, y + 0.5 - 256);
      assert.ok(r <= 204.8, `${f}: pixel (${x}, ${y}) at radius ${r.toFixed(1)} is outside the safe circle`);
    }
  }
  assert.ok(n > 10000, `${f}: the mark is missing (${n} pixels)`);
  const img = { width, height, data };
  for (const [x, y] of [[0, 0], [511, 0], [0, 511], [511, 511]]) assert.deepEqual(px(img, x, y), [...t, 255], `${f}: corner (${x},${y})`);
  }
});

test('L9: apple-touch-icon.png (180) and icon-1024.png are opaque; the web icons are transparent outside the tile', () => {
  for (const [f, s] of DIRS.flatMap((d) => [[`${d}apple-touch-icon.png`, 180], [`${d}icon-1024.png`, 1024]])) {
    const img = decodeRGBA(read(`${B}/${f}`));
    assert.deepEqual([img.width, img.height], [s, s]);
    for (let i = 3; i < img.data.length; i += 4) assert.equal(img.data[i], 255, `${f}: alpha below 255 at pixel ${(i - 3) / 4}`);
  }
  for (const f of DIRS.flatMap((d) => ['icon-192.png', 'icon-512.png', 'favicon-32.png'].map((i) => `${d}${i}`))) {
    const img = decodeRGBA(read(`${B}/${f}`));
    assert.equal(px(img, 0, 0)[3], 0, `${f}: corner transparent`);
    assert.deepEqual(px(img, img.width >> 1, 1), [...rgb(TEAL60), 255], `${f}: tile edge`);
  }
});

// ---------------------------------------------------------------- L10 single source
test('L10: no script other than build_logo.mjs spells out the geometry, and none spells out a brand colour', () => {
  const scripts = readdirSync(path.join(ROOT, 'scripts')).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
  for (const f of ['build_logo.mjs', 'build_previews.mjs', 'render_pngs.mjs', 'png.mjs']) assert.ok(scripts.includes(f), `${f} is scanned`);
  const numbers = ['14.2457', '20.7543', '23.0794', '26.9206', '5.3995', '8.6005', '23.3995', '26.6005', '17.5', '14.25', '17.75', '15.5', '1.15', '2.3', '19.5', '10.5', '11.5', '20.5', '21.5'];
  const hexes = [TEAL60, ...['light', 'dark'].flatMap((t) => [tokens[t]['text-primary'], tokens[t]['text-secondary']])];
  for (const f of scripts) {
    const text = readText(`scripts/${f}`).toLowerCase();
    for (const h of hexes) assert.ok(!text.includes(h), `scripts/${f} carries the colour ${h}`);
    if (['build_logo.mjs', 'build_previews.mjs', 'render_pngs.mjs', 'png.mjs'].includes(f)) {
      for (const n of numbers) assert.doesNotMatch(text, new RegExp(`(?<![\\d.])${n.replace('.', '\\.')}(?![\\d])`), `scripts/${f} carries ${n}`);
    }
  }
});

// ---------------------------------------------------------------- L11 logo contrast
test('L11: logo contrast: white mark on the tile 4.99, Teal mark 4.99 on White and 3.63 on G100, the tile on its allowed grounds', () => {
  const r = (a, b) => Math.round(ratio(a, b) * 100) / 100;
  for (const t of ['light', 'dark']) {
    const T = tokens[t];
    assert.ok(ratio(T['text-on-color'], T['background-brand']) >= 4.5, `${t}: mark on tile`);
    assert.ok(ratio(T['background-brand'], T.background) >= 3, `${t}: Teal mark / tile on background`);
    assert.ok(ratio(T['background-brand'], T['layer-01']) >= 3, `${t}: tile on layer-01`);
  }
  assert.equal(r(tokens.light['text-on-color'], tokens.light['background-brand']), 4.99);
  assert.equal(r(tokens.light['background-brand'], tokens.light.background), 4.99);
  assert.equal(r(tokens.dark['background-brand'], tokens.dark.background), 3.63);
  // G100 layer-02 is excluded by the usage rule (no tile there, README "Logo").
  assert.ok(ratio(tokens.dark['background-brand'], tokens.dark['layer-02']) < 3);
  assert.ok(ratio(tokens.dark['text-on-color'], tokens.dark['layer-02']) >= 3, 'the white mark on layer-02');
});

// ---------------------------------------------------------------- sheets
test('the sign-off sheets draw the favicon rasters pixel for pixel as the favicon-16/32/48.png of their mark', () => {
  const groups = (svg) => [...svg.matchAll(/<g data-raster="(\d+)" data-mark="([a-z]+)">\n([\s\S]*?)\n<\/g>/g)].map((m) => ({ size: Number(m[1]), mark: m[2], rects: m[3].split('\n').map(attrs) }));
  let checked = 0;
  const marks = new Set();
  for (const f of SHEETS) {
    assert.equal(brandFile(f).match(/data-raster=/g)?.length ?? 0, groups(brandFile(f)).length, `${f}: every raster group names its mark`);
    for (const g of groups(brandFile(f))) {
      assert.ok(g.mark === 'keepia' || PRODUCTS.includes(g.mark), `${f}: mark ${g.mark}`);
      marks.add(g.mark);
      const img = decodeRGBA(read(`${B}/${g.mark === 'keepia' ? '' : `${g.mark}/`}favicon-${g.size}.png`));
      const k = Number(g.rects[0].width);
      const x0 = Math.min(...g.rects.map((r) => Number(r.x)));
      const y0 = Math.min(...g.rects.map((r) => Number(r.y)));
      assert.ok(Number.isInteger(x0) && Number.isInteger(y0), `${f}: raster on whole pixels`);
      const drawn = new Map(g.rects.map((r) => [`${(Number(r.x) - x0) / k},${(Number(r.y) - y0) / k}`, r]));
      for (let y = 0; y < img.height; y++) {
        for (let x = 0; x < img.width; x++) {
          const [R, G, Bl, A] = px(img, x, y);
          const r = drawn.get(`${x},${y}`);
          if (A === 0) { assert.equal(r, undefined, `${f}: (${x},${y}) is transparent`); continue; }
          assert.ok(r, `${f}: pixel (${x},${y}) of the ${g.size} px ${g.mark} favicon is missing`);
          assert.equal(r.fill, `#${[R, G, Bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`, `${f}: ${g.mark} ${g.size} px (${x},${y})`);
          assert.ok(Math.abs(Number(r['fill-opacity'] ?? 1) - A / 255) < 1e-4);
        }
      }
      checked++;
    }
  }
  assert.ok(checked >= 6 + 2 * 10, `${checked} rasters`);
  assert.deepEqual([...marks].sort(), ['keepia', ...PRODUCTS].sort(), 'all three marks on the sheets');
  // rasterOf renders the product's own mark.
  assert.ok(rasterOf(16, 'mail').data.equals(decodeRGBA(read(`${B}/mail/favicon-16.png`)).data));
  assert.ok(!rasterOf(16, 'mail').data.equals(rasterOf(16).data));
});

test('the sign-off sheets are whole units high, and their rendered PNGs show every favicon raster pixel for pixel', () => {
  for (const f of SHEETS) {
    const [, , w, h] = viewBox(brandFile(f));
    assert.ok(Number.isInteger(w) && Number.isInteger(h), `${f}: viewBox ${w} x ${h} is not whole units (resvg would stretch it)`);
    const sheet = decodeRGBA(read(`${B}/${f.replace('.svg', '.png')}`));
    assert.deepEqual([sheet.width, sheet.height], [w, h], `${f}: 1 px per unit`);
    let bad = 0;
    let checked = 0;
    for (const m of brandFile(f).matchAll(/<g data-raster="(\d+)" data-mark="([a-z]+)">\n([\s\S]*?)\n<\/g>/g)) {
      const rects = m[3].split('\n').map(attrs);
      const k = Number(rects[0].width);
      const x0 = Math.min(...rects.map((r) => Number(r.x)));
      const y0 = Math.min(...rects.map((r) => Number(r.y)));
      const fav = decodeRGBA(read(`${B}/${m[2] === 'keepia' ? '' : `${m[2]}/`}favicon-${m[1]}.png`));
      for (let y = 0; y < fav.height; y++) {
        for (let x = 0; x < fav.width; x++) {
          const want = px(fav, x, y);
          if (want[3] !== 255) continue; // edge pixels blend with the ground
          for (let dy = 0; dy < k; dy++) {
            for (let dx = 0; dx < k; dx++) {
              checked++;
              if (px(sheet, x0 + x * k + dx, y0 + y * k + dy).join() !== want.join()) bad++;
            }
          }
        }
      }
    }
    assert.ok(checked > 0, `${f}: no raster checked`);
    assert.equal(bad, 0, `${f}: ${bad} of ${checked} raster pixels differ from the favicons in the rendered sheet`);
  }
});

test('the sign-off sheets show all three tile marks at 64, 32 and 16 px with their 16 px raster, and every single-colour mark', () => {
  // A brand SVG embedded whole as a nested <svg> (embed in build_previews.mjs), square marks at
  // `width` px when given.
  const embedded = (sheet, file, width) => {
    const { viewBox: vb, body } = parts(brandFile(file));
    const size = width ? `width="${width}" height="${width}" ` : '';
    return sheet.includes(`${size}viewBox="${vb.join(' ')}">\n${body}\n</svg>`);
  };
  for (const [f, mono] of [['preview-white.svg', 'black'], ['preview-g100.svg', 'white']]) {
    const sheet = brandFile(f);
    for (const m of MARK_STEMS) {
      for (const w of [64, 32, 16]) assert.ok(embedded(sheet, `${m}.svg`, w), `${f}: ${m}.svg at ${w} px`);
      for (const file of [`${m}-teal.svg`, `${m}-${mono}.svg`]) assert.ok(embedded(sheet, file), `${f}: ${file}`);
      const mark = productOfStem(m) ?? 'keepia';
      assert.ok(sheet.includes(`<g data-raster="16" data-mark="${mark}">`), `${f}: the 16 px raster of ${mark}`);
    }
  }
  const icons = brandFile('preview-icons.svg');
  for (const p of PRODUCTS) {
    assert.ok(embedded(icons, `${p}/apple-touch-icon.svg`), `preview-icons: ${p}/apple-touch-icon.svg`);
    assert.ok(embedded(icons, `${p}/icon-maskable.svg`), `preview-icons: ${p}/icon-maskable.svg`);
    for (const n of [16, 32, 48]) assert.ok(icons.includes(`<g data-raster="${n}" data-mark="${p}">`), `preview-icons: ${p} ${n} px raster`);
  }
});

test('N3: the G100 sheet shows a layer-02 strip with the white mark and no tile, and no tile elsewhere on layer-02', () => {
  const g100 = brandFile('preview-g100.svg');
  const L2 = tokens.dark['layer-02'];
  const strip = g100.lastIndexOf(`<rect fill="${L2}" x="0"`);
  assert.ok(strip >= 0, 'the layer-02 strip is on the sheet');
  const tail = g100.slice(strip);
  assert.ok(!tail.includes(TEAL60), 'no tile on G100 layer-02');
  assert.ok(tail.includes(parts(brandFile('keepia-mark-white.svg')).body), 'the white mark on layer-02');
  // Nothing else is drawn on layer-02 (the browser tabs, which carry the tile, use allowed grounds).
  const rects = [...g100.matchAll(new RegExp(`<rect fill="${L2}" ([^>]*)/>`, 'g'))];
  assert.deepEqual(rects.map((m) => m.index), [strip], 'layer-02 is used only for the strip');
});

test('the clear-space frames are border-strong-01 and reach 3:1 against background and layer-01 in both themes', () => {
  for (const [f, theme] of [['preview-white.svg', 'light'], ['preview-g100.svg', 'dark']]) {
    const T = tokens[theme];
    const frames = [...brandFile(f).matchAll(/<path fill="([^"]+)" fill-rule="evenodd" d="M[^"]* H/g)].map((m) => m[1]);
    assert.ok(frames.length >= 2, `${f}: clear-space frames`);
    for (const c of frames) {
      assert.equal(c, T['border-strong-01'], `${f}: frame colour`);
      for (const g of ['background', 'layer-01']) assert.ok(ratio(c, T[g]) >= 3, `${f}: frame on ${g} ${ratio(c, T[g]).toFixed(2)}`);
    }
  }
});
