// Tests of scripts/check-pack.mjs, ported from an earlier design system. The package contents
// are fixed by the plan: the theme, the VitePress theme, the fonts, the notices and (maintainer
// decision) the brand files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRAND_FILES,
  EXPECTED_FILES,
  LICENSE_FIELD,
  LIFECYCLE_SCRIPTS,
  MIT_VERSIONS,
  POLYFORM_STRICT_SHA256,
  checkFiles,
  checkLicense,
  checkLifecycleScripts,
  checkPack,
  parsePackOutput,
  polyformBlock,
} from './check-pack.mjs';

// Captured with npm 10.9.9: `npm pack --dry-run --json --ignore-scripts` of this package
// (version 0.1.0), written one file entry per line. The Docs entries were removed when the
// product left the package, and entryCount set to match; the other header fields are from the capture.
const sample = readFileSync(new URL('./fixtures/pack-dry-run.json', import.meta.url), 'utf8');
const pkg = { name: '@keepia/design-system', scripts: { 'build:all': 'node scripts/build_all.mjs', test: 'node --test' } };
const real = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const realLicense = readFileSync(new URL('../LICENSE', import.meta.url), 'utf8');
const POLYFORM_HEADING = '# PolyForm Strict License 1.0.0\n';
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));

const packText = (paths) => JSON.stringify([{ name: '@keepia/design-system', files: paths.map((path) => ({ path, size: 1, mode: 420 })) }]);

test('the captured npm pack sample parses to the 91 expected files', () => {
  const files = parsePackOutput(sample);
  assert.equal(files.length, 91);
  assert.equal(EXPECTED_FILES.length, 91);
  assert.deepEqual([...files].sort(), [...EXPECTED_FILES].sort());
  assert.deepEqual(checkPack(sample, pkg), []);
});

test('the package holds the theme, the VitePress theme, the tokens, the fonts, the notices and the brand files', () => {
  const outside = EXPECTED_FILES.filter((p) => !p.startsWith('brand/') && !p.startsWith('fonts/'));
  assert.deepEqual(outside, ['LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.md', 'package.json', 'theme/_index.scss', 'theme/keepia-carbon.css', 'theme/tokens.json', 'theme/vitepress.css']);
  const fonts = readdirSync(new URL('../fonts/', import.meta.url)).map((f) => `fonts/${f}`).sort();
  assert.deepEqual(EXPECTED_FILES.filter((p) => p.startsWith('fonts/')), fonts, 'every file in fonts/');
});

// The brand files ship (maintainer decision), exactly the marks, wordmarks, lockups, app icons and favicons;
// the sign-off sheets and their build record (manifest.json) stay in the repository. The
// product marks ship too, with each product's icons in brand/<product>/.
test('exactly the brand list: every file in brand/ and brand/<product>/ except the sign-off sheets and manifest.json', () => {
  const onDisk = readdirSync(new URL('../brand/', import.meta.url), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(fileURLToPath(new URL('../', import.meta.url)), path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
  const kept = onDisk.filter((p) => /^brand\/preview-/.test(p) || p === 'brand/manifest.json');
  assert.deepEqual(kept, ['brand/manifest.json', 'brand/preview-g100.png', 'brand/preview-g100.svg', 'brand/preview-icons.png', 'brand/preview-icons.svg', 'brand/preview-white.png', 'brand/preview-white.svg']);
  assert.deepEqual([...BRAND_FILES].sort(), onDisk.filter((p) => !kept.includes(p)));
  assert.equal(BRAND_FILES.length, 76);
  // 28 for the latch; per product 4 marks and 8 lockups at the root and 12 icon files in its folder.
  for (const p of ['mail', 'archive']) {
    assert.deepEqual(BRAND_FILES.filter((f) => f.startsWith(`brand/${p}/`)).map((f) => f.slice(`brand/${p}/`.length)),
      BRAND_FILES.filter((f) => /^brand\/(favicon|icon-|apple-touch-icon)/.test(f)).map((f) => f.slice('brand/'.length)), `brand/${p}/ has the root's icon names`);
    assert.equal(BRAND_FILES.filter((f) => f.startsWith(`brand/keepia-${p}-mark`)).length, 4, `${p} marks`);
  }
  assert.deepEqual(EXPECTED_FILES.filter((p) => p.startsWith('brand/')), BRAND_FILES);
});

// The product Docs left the package: no Docs mark, lockup or icon folder is expected, and
// package.json does not list its folder (npm packs a stale `files` entry without an error).
test('the product Docs is not in the package', () => {
  assert.deepEqual(EXPECTED_FILES.filter((p) => /docs/i.test(p)), []);
  assert.deepEqual(real.files.filter((f) => /^brand\/docs\b/.test(f)), []);
});

test('the exact list passes in any order', () => {
  assert.deepEqual(checkFiles([...EXPECTED_FILES].reverse()), []);
  assert.deepEqual(checkPack(packText(EXPECTED_FILES), pkg), []);
});

test('an extra file fails: build inputs, sign-off sheets, scripts, dev dependencies', () => {
  for (const extra of [
    'theme/brand.json', 'theme/logo-geometry.json', 'theme/contrast-report.json',
    'brand/preview-white.png', 'brand/preview-g100.svg', 'brand/manifest.json',
    'scripts/build_all.mjs', 'Makefile', '.gitleaks.toml',
    'node_modules/lightningcss/package.json', 'node_modules/lightningcss/node/index.js',
    'brand/keepia-docs-mark.svg', 'brand/keepia-docs-lockup-light.svg', 'brand/docs/favicon.svg',
  ]) {
    assert.deepEqual(checkPack(packText([...EXPECTED_FILES, extra]), pkg), [`unexpected file in the tarball: ${extra}`]);
  }
});

// lightningcss (MPL-2.0) is a dev dependency of one test and nothing of it ships, so the
// package needs no MPL-2.0 notice; this test keeps it so.
test('lightningcss stays out of the package: no file, no export, no dependency', () => {
  assert.deepEqual(EXPECTED_FILES.filter((p) => /lightningcss|node_modules/i.test(p)), []);
  assert.doesNotMatch(JSON.stringify({ files: real.files, exports: real.exports }), /lightningcss|node_modules/i);
  for (const field of ['dependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies']) assert.equal(real[field], undefined, field);
  assert.deepEqual(Object.keys(real.peerDependencies ?? {}), ['@carbon/styles']);
  assert.equal(real.devDependencies.lightningcss, '1.33.0', 'a dev dependency only');
});

test('a missing file fails', () => {
  for (const missing of ['LICENSE', 'fonts/IBMPlexSans-Regular.woff2', 'brand/keepia-mark.svg', 'brand/mail/favicon.ico', 'brand/keepia-archive-mark-white.svg', 'theme/vitepress.css']) {
    const problems = checkPack(packText(EXPECTED_FILES.filter((p) => p !== missing)), pkg);
    assert.deepEqual(problems, [`missing from the tarball: ${missing}`]);
  }
});

test('a file packed twice fails', () => {
  assert.deepEqual(checkFiles([...EXPECTED_FILES, 'LICENSE']), ['packed twice: LICENSE']);
});

test('empty, malformed or ambiguous pack output fails', () => {
  for (const text of ['', 'npm notice', '{}', '[]', '[{}]', '[{"files":[]}]', '[{"files":[{}]}]', packText(['LICENSE']).replace(/^\[/, '[{"files":[{"path":"x"}]},')]) {
    const problems = checkPack(text, pkg);
    assert.ok(problems.length > 0, `accepted: ${JSON.stringify(text)}`);
  }
});

test('an empty expected list fails instead of passing', () => {
  assert.deepEqual(checkFiles([], []), ['the expected file list is empty']);
});

test('every lifecycle script fails', () => {
  for (const s of ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack']) {
    assert.ok(LIFECYCLE_SCRIPTS.includes(s));
    const problems = checkPack(sample, { scripts: { ...pkg.scripts, [s]: 'node x.mjs' } });
    assert.deepEqual(problems, [`package.json has the lifecycle script "${s}"`]);
  }
});

test('the repository package.json has no lifecycle script', () => {
  assert.deepEqual(checkLifecycleScripts(real), []);
  assert.deepEqual(checkLifecycleScripts({}), []);
});

// The manifest a consumer installs: the exports of the plan, the license string, the
// optional Carbon peer, and no way to publish it
// to the npm registry by accident: it publishes to GitHub Packages only.
test('package.json: exports, license, peer dependency, published to GitHub Packages only', () => {
  assert.deepEqual(real.exports, {
    './theme/keepia-carbon.css': './theme/keepia-carbon.css',
    './theme/vitepress.css': './theme/vitepress.css',
    './theme': { sass: './theme/_index.scss' },
    './theme/tokens.json': './theme/tokens.json',
    './fonts/*': './fonts/*',
    './brand/*': './brand/*',
    './package.json': './package.json',
  });
  assert.equal(real.license, 'LicenseRef-PolyForm-Strict-1.0.0 AND LicenseRef-Keepia-Brand-Assets AND Apache-2.0 AND OFL-1.1');
  assert.equal(real.license, LICENSE_FIELD);
  assert.deepEqual(checkLicense(real, realLicense), []);
  assert.deepEqual(real.peerDependencies, { '@carbon/styles': '^1.118.0' });
  assert.deepEqual(real.peerDependenciesMeta, { '@carbon/styles': { optional: true } });
  // A stray `npm publish` goes to GitHub Packages, never to the npm registry, where the name is
  // not ours; `private` would make the release's npm publish fail with EPRIVATE.
  assert.deepEqual(real.publishConfig, { registry: 'https://npm.pkg.github.com' });
  assert.equal(Object.hasOwn(real, 'private'), false, 'no private flag blocks the publish');
  assert.equal(real.name, '@keepia/design-system', 'the scope GitHub Packages maps to the keepia organization');
  assert.match(real.version, /^\d+\.\d+\.\d+$/);
  // Every export target is a packed file (or, for a pattern, a packed directory).
  for (const target of Object.values(real.exports).flatMap((t) => (typeof t === 'string' ? [t] : Object.values(t)))) {
    const p = target.replace(/^\.\//, '');
    if (p.endsWith('/*')) assert.ok(EXPECTED_FILES.some((f) => f.startsWith(p.slice(0, -1))), target);
    else assert.ok(EXPECTED_FILES.includes(p), target);
  }
});

// Every dev dependency is pinned to one exact version (README, "Building"; lightningcss and the
// generators' inputs must not move inside a range while the lockfile still satisfies it).
test('every devDependency in package.json is an exact version', () => {
  const deps = Object.entries(real.devDependencies ?? {});
  assert.ok(deps.length >= 10, `only ${deps.length} devDependencies`);
  const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
  assert.deepEqual(deps.filter(([, v]) => !EXACT.test(v)).map(([n, v]) => `${n}@${v}`), []);
  for (const bad of ['^1.33.0', '~1.33.0', '1.33', '>=1.33.0', '1.33.x', '*', 'latest']) assert.ok(!EXACT.test(bad), bad);
  assert.equal(real.dependencies, undefined, 'the package has no dependencies of its own');
});

// The bugs URL that ships in the package metadata points to this repository's issues.
test('package.json: bugs.url is the issue tracker of this repository', () => {
  assert.deepEqual(real.bugs, { url: 'https://github.com/keepia/design-system/issues' });
});

// The lockfile's root fields follow package.json. They are edited by hand on a version or
// licence change (no npm command that rewrites the lockfile), so a forgotten one fails here.
test('package-lock.json: the root version and licence equal package.json', () => {
  assert.equal(lock.name, real.name);
  assert.equal(lock.version, real.version, 'top-level version');
  assert.equal(lock.packages[''].version, real.version, 'packages[""].version');
  assert.equal(lock.packages[''].license, LICENSE_FIELD, 'packages[""].license');
});

// LICENSE: the official PolyForm Strict License 1.0.0 text, byte for byte with its hard
// wrapping (sha256 of https://polyformproject.org/licenses/strict/1.0.0.txt), and the
// exceptions after it. checkLicense runs in check-pack, so CI and the release check it too.
test('LICENSE holds the official PolyForm Strict 1.0.0 block and the three exceptions', () => {
  assert.equal(POLYFORM_STRICT_SHA256, 'e2361f52ad5be22b937a6e983c824a534c5cffa454b6c34af2f8ce0c2cdf7c1a');
  const block = polyformBlock(realLicense);
  assert.ok(block, 'the block is found');
  assert.equal(block.length, 3593);
  assert.ok(block.startsWith('# PolyForm Strict License 1.0.0\n\n<https://polyformproject.org/licenses/strict/1.0.0>\n'));
  assert.ok(block.endsWith('\n**Use** means anything you do with the software requiring one\nof your licenses.\n'));
  assert.equal(createHash('sha256').update(block).digest('hex'), POLYFORM_STRICT_SHA256);
  assert.match(realLicense, /^Licensor: \S.*\nCopyright \(c\) 2026 \S.*\n/);
  const after = realLicense.slice(realLicense.indexOf(block) + block.length);
  assert.match(after, /\nExceptions\n\n1\. Brand assets are not covered by the PolyForm Strict License 1\.0\.0 above\./);
  assert.match(after, /\n2\. Third-party material keeps its own license[\s\S]*Apache-2\.0[\s\S]*SIL\s+Open\s+Font\s+License\s+1\.1[\s\S]*scripts\/fixtures\/vitepress-\*\.json[\s\S]*MIT, see\s+scripts\/fixtures\/NOTICE\.md/);
  assert.match(after, /\n3\. Versions 0\.2\.0 and earlier were released under the MIT License/);
  assert.deepEqual(checkLicense(real, realLicense), []);
});

test('checkLicense: a wrong license field fails', () => {
  for (const license of ['MIT, brand marks excepted', 'PolyForm-Strict-1.0.0', 'SEE LICENSE IN LICENSE', undefined]) {
    const pkgWith = { ...real, license };
    if (license === undefined) delete pkgWith.license;
    assert.deepEqual(checkLicense(pkgWith, realLicense), [`package.json license is ${JSON.stringify(license)}, expected ${JSON.stringify(LICENSE_FIELD)}`], String(license));
  }
});

test('checkLicense: a changed, rewrapped or missing PolyForm block fails', () => {
  const block = polyformBlock(realLicense);
  const mutate = (from, to) => {
    assert.equal(realLicense.split(from).length, 2, `exactly one ${JSON.stringify(from)}`);
    return realLicense.replace(from, to);
  };
  const changed = mutate('Any noncommercial purpose is a permitted purpose.', 'Any commercial purpose is a permitted purpose.');
  const rewrapped = mutate('you must agree\nto them as both', 'you must agree to\nthem as both');
  const joined = mutate('you must agree\nto them as both', 'you must agree to them as both');
  for (const [name, text] of [['one word changed', changed], ['rewrapped', rewrapped], ['two lines joined', joined]]) {
    assert.deepEqual(checkLicense(real, text), [`LICENSE: the PolyForm Strict License 1.0.0 block does not match the official text (sha256 ${createHash('sha256').update(polyformBlock(text)).digest('hex')})`], name);
  }
  const missing = realLicense.replace(block, '');
  assert.equal(polyformBlock(missing), null);
  assert.deepEqual(checkLicense(real, missing), ['LICENSE: the PolyForm Strict License 1.0.0 block is missing']);
  assert.deepEqual(checkLicense(real, realLicense.replace('# PolyForm Strict License 1.0.0\n', '')), ['LICENSE: the PolyForm Strict License 1.0.0 block is missing'], 'no heading');
  assert.deepEqual(checkLicense(real, realLicense.replace('\nof your licenses.\n', '\nof your licences.\n')), ['LICENSE: the PolyForm Strict License 1.0.0 block is missing'], 'no last line');
  assert.deepEqual(checkLicense(real, ''), ['LICENSE: the PolyForm Strict License 1.0.0 block is missing', 'LICENSE: exception 1 (brand assets) is missing', 'LICENSE: exception 2 (third-party material) is missing', 'LICENSE: exception 3 (versions 0.2.0 and earlier) is missing']);
});

test('checkLicense: a missing exception fails', () => {
  const cut = (start, end) => {
    const i = realLicense.indexOf(start);
    const j = realLicense.indexOf(end, i);
    assert.ok(i > 0 && j > i, start);
    return realLicense.slice(0, i) + realLicense.slice(j);
  };
  assert.deepEqual(checkLicense(real, cut('1. Brand assets', '2. Third-party')), ['LICENSE: exception 1 (brand assets) is missing']);
  assert.deepEqual(checkLicense(real, cut('2. Third-party', '3. Versions')), ['LICENSE: exception 2 (third-party material) is missing']);
  assert.deepEqual(checkLicense(real, realLicense.slice(0, realLicense.indexOf('3. Versions'))), ['LICENSE: exception 3 (versions 0.2.0 and earlier) is missing']);
  // The brand exception must come after the PolyForm block, not before it.
  const exception1 = realLicense.slice(realLicense.indexOf('1. Brand assets'), realLicense.indexOf('2. Third-party'));
  const moved = cut('1. Brand assets', '2. Third-party').replace(POLYFORM_HEADING, `Exceptions\n\n${exception1}${POLYFORM_HEADING}`);
  assert.match(moved, /\nExceptions\n\n1\. Brand assets[\s\S]*\n# PolyForm Strict License 1\.0\.0\n/);
  assert.deepEqual(checkLicense(real, moved), ['LICENSE: exception 1 (brand assets) is missing']);
});

test('checkLicense: the MIT grant in LICENSE fails', () => {
  const mit = 'Permission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\n';
  assert.deepEqual(checkLicense(real, `${realLicense}\n${mit}`), ['LICENSE still holds the MIT grant']);
  assert.deepEqual(checkLicense(real, `${mit}\n${realLicense}`), ['LICENSE still holds the MIT grant']);
});

// The release workflow's tag check only sees the repository it runs in, so a repository
// without the old tags could release 0.1.0 or 0.2.0 again with other bytes; check-pack runs
// before anything is tagged and stops that.
test('checkLicense: a version released under MIT fails', () => {
  assert.deepEqual(MIT_VERSIONS, ['0.1.0', '0.2.0']);
  assert.ok(!MIT_VERSIONS.includes(real.version), real.version);
  for (const version of MIT_VERSIONS) {
    assert.deepEqual(checkLicense({ ...real, version }, realLicense), [`package.json version ${version} was released under the MIT License; release a new version`]);
  }
  assert.deepEqual(checkLicense({ ...real, version: '0.3.0' }, realLicense), []);
});
