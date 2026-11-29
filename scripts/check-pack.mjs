// Checks the contents of the package tarball before it is released.
//
//   npm pack --dry-run --json --ignore-scripts | node scripts/check-pack.mjs
//
// Fails unless the tarball holds exactly EXPECTED_FILES and package.json has no
// lifecycle script. The file list is the only guard that keeps build inputs
// (theme/brand.json, theme/logo-geometry.json, scripts), the sign-off sheets
// (brand/preview-*) and dev dependencies such as lightningcss out of a public
// release that consumers pin by URL, so the list is spelled out file by file.
// The brand files ship (maintainer decision): the marks,
// wordmarks, lockups, app icons and favicons, all rights reserved (LICENSE,
// Exceptions); also the product marks and the icons of
// each product in brand/<product>/.
//
// It also checks the licence (checkLicense): the license field of package.json,
// the PolyForm Strict License 1.0.0 text in LICENSE and its exceptions, and that
// the version is not one that was released under the MIT License.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The brand files of the package: every file in brand/ and brand/<product>/
// except the sign-off sheets and their build record (brand/preview-*,
// brand/manifest.json). Each product folder has the root's icon names.
export const BRAND_FILES = [
  'brand/apple-touch-icon.png',
  'brand/apple-touch-icon.svg',
  'brand/archive/apple-touch-icon.png',
  'brand/archive/apple-touch-icon.svg',
  'brand/archive/favicon-16.png',
  'brand/archive/favicon-32.png',
  'brand/archive/favicon-48.png',
  'brand/archive/favicon.ico',
  'brand/archive/favicon.svg',
  'brand/archive/icon-1024.png',
  'brand/archive/icon-192.png',
  'brand/archive/icon-512.png',
  'brand/archive/icon-maskable-512.png',
  'brand/archive/icon-maskable.svg',
  'brand/favicon-16.png',
  'brand/favicon-32.png',
  'brand/favicon-48.png',
  'brand/favicon.ico',
  'brand/favicon.svg',
  'brand/icon-1024.png',
  'brand/icon-192.png',
  'brand/icon-512.png',
  'brand/icon-maskable-512.png',
  'brand/icon-maskable.svg',
  'brand/keepia-archive-lockup-black.svg',
  'brand/keepia-archive-lockup-dark.svg',
  'brand/keepia-archive-lockup-light.svg',
  'brand/keepia-archive-lockup-stacked-black.svg',
  'brand/keepia-archive-lockup-stacked-dark.svg',
  'brand/keepia-archive-lockup-stacked-light.svg',
  'brand/keepia-archive-lockup-stacked-white.svg',
  'brand/keepia-archive-lockup-white.svg',
  'brand/keepia-archive-mark-black.svg',
  'brand/keepia-archive-mark-teal.svg',
  'brand/keepia-archive-mark-white.svg',
  'brand/keepia-archive-mark.svg',
  'brand/keepia-lockup-black.svg',
  'brand/keepia-lockup-dark.svg',
  'brand/keepia-lockup-light.svg',
  'brand/keepia-lockup-stacked-black.svg',
  'brand/keepia-lockup-stacked-dark.svg',
  'brand/keepia-lockup-stacked-light.svg',
  'brand/keepia-lockup-stacked-white.svg',
  'brand/keepia-lockup-white.svg',
  'brand/keepia-mail-lockup-black.svg',
  'brand/keepia-mail-lockup-dark.svg',
  'brand/keepia-mail-lockup-light.svg',
  'brand/keepia-mail-lockup-stacked-black.svg',
  'brand/keepia-mail-lockup-stacked-dark.svg',
  'brand/keepia-mail-lockup-stacked-light.svg',
  'brand/keepia-mail-lockup-stacked-white.svg',
  'brand/keepia-mail-lockup-white.svg',
  'brand/keepia-mail-mark-black.svg',
  'brand/keepia-mail-mark-teal.svg',
  'brand/keepia-mail-mark-white.svg',
  'brand/keepia-mail-mark.svg',
  'brand/keepia-mark-black.svg',
  'brand/keepia-mark-teal.svg',
  'brand/keepia-mark-white.svg',
  'brand/keepia-mark.svg',
  'brand/keepia-wordmark-black.svg',
  'brand/keepia-wordmark-dark.svg',
  'brand/keepia-wordmark-light.svg',
  'brand/keepia-wordmark-white.svg',
  'brand/mail/apple-touch-icon.png',
  'brand/mail/apple-touch-icon.svg',
  'brand/mail/favicon-16.png',
  'brand/mail/favicon-32.png',
  'brand/mail/favicon-48.png',
  'brand/mail/favicon.ico',
  'brand/mail/favicon.svg',
  'brand/mail/icon-1024.png',
  'brand/mail/icon-192.png',
  'brand/mail/icon-512.png',
  'brand/mail/icon-maskable-512.png',
  'brand/mail/icon-maskable.svg',
];

export const EXPECTED_FILES = [
  'LICENSE',
  'README.md',
  'THIRD_PARTY_NOTICES.md',
  ...BRAND_FILES,
  'fonts/IBMPlexMono-Regular.woff2',
  'fonts/IBMPlexMono-SemiBold.woff2',
  'fonts/IBMPlexSans-Italic.woff2',
  'fonts/IBMPlexSans-Light.woff2',
  'fonts/IBMPlexSans-Regular.woff2',
  'fonts/IBMPlexSans-SemiBold.woff2',
  'fonts/OFL.txt',
  'package.json',
  'theme/_index.scss',
  'theme/keepia-carbon.css',
  'theme/tokens.json',
  'theme/vitepress.css',
];

// Scripts that npm or pnpm run on install or pack. A consumer's pnpm with
// strictDepBuilds would refuse to install a package that has one.
export const LIFECYCLE_SCRIPTS = [
  'preinstall',
  'install',
  'postinstall',
  'prepublish',
  'preprepare',
  'prepare',
  'postprepare',
  'prepack',
  'postpack',
];

// The license field. PolyForm Strict has no SPDX identifier, so it is a LicenseRef-, as
// are the brand assets (all rights reserved); the Carbon values and icons and the
// IBM Plex fonts that ship keep their own licences.
export const LICENSE_FIELD = 'LicenseRef-PolyForm-Strict-1.0.0 AND LicenseRef-Keepia-Brand-Assets AND Apache-2.0 AND OFL-1.1';

// sha256 of the official plain text, https://polyformproject.org/licenses/strict/1.0.0.txt
// (3593 bytes). LICENSE holds it byte for byte, with its hard wrapping.
export const POLYFORM_STRICT_SHA256 = 'e2361f52ad5be22b937a6e983c824a534c5cffa454b6c34af2f8ce0c2cdf7c1a';

// The versions released under the MIT License. A repository without their tags must not
// release them again: the release workflow's tag check sees only its own repository.
export const MIT_VERSIONS = ['0.1.0', '0.2.0'];

const POLYFORM_FIRST_LINE = '# PolyForm Strict License 1.0.0\n';
const POLYFORM_LAST_LINE = '\nof your licenses.\n';

// Returns the PolyForm Strict block of a LICENSE text, from its heading line to its last
// line (inclusive, with the newline), or null when either is missing.
export function polyformBlock(text) {
  let start = 0;
  if (!text.startsWith(POLYFORM_FIRST_LINE)) {
    const i = text.indexOf(`\n${POLYFORM_FIRST_LINE}`);
    if (i < 0) return null;
    start = i + 1;
  }
  const end = text.indexOf(POLYFORM_LAST_LINE, start);
  if (end < 0) return null;
  return text.slice(start, end + POLYFORM_LAST_LINE.length);
}

const EXCEPTIONS = [
  ['1 (brand assets)', /\nExceptions\n\n1\. Brand assets are not covered by the PolyForm Strict License 1\.0\.0 above\.[^]*?\bbrand\/[^]*?theme\/logo-geometry\.json[^]*?All rights\s+reserved\.\n/],
  ['2 (third-party material)', /\n2\. Third-party material keeps its own license and is not covered by the\s+PolyForm Strict License 1\.0\.0 above:/],
  ['3 (versions 0.2.0 and earlier)', /\n3\. Versions 0\.2\.0 and earlier were released under the MIT License/],
];

// Checks the license field, LICENSE and the version. Returns a list of problems.
export function checkLicense(pkg, licenseText) {
  const problems = [];
  if (pkg?.license !== LICENSE_FIELD) {
    problems.push(`package.json license is ${JSON.stringify(pkg?.license)}, expected ${JSON.stringify(LICENSE_FIELD)}`);
  }
  if (MIT_VERSIONS.includes(pkg?.version)) {
    problems.push(`package.json version ${pkg.version} was released under the MIT License; release a new version`);
  }
  const block = polyformBlock(licenseText);
  if (block === null) {
    problems.push('LICENSE: the PolyForm Strict License 1.0.0 block is missing');
  } else {
    const hash = createHash('sha256').update(block).digest('hex');
    if (hash !== POLYFORM_STRICT_SHA256) problems.push(`LICENSE: the PolyForm Strict License 1.0.0 block does not match the official text (sha256 ${hash})`);
  }
  // The exceptions follow the block.
  const after = block === null ? licenseText : licenseText.slice(licenseText.indexOf(block) + block.length);
  for (const [name, re] of EXCEPTIONS) if (!re.test(after)) problems.push(`LICENSE: exception ${name} is missing`);
  if (/Permission is hereby granted, free of charge/.test(licenseText)) problems.push('LICENSE still holds the MIT grant');
  return problems;
}

// Parses the stdout of `npm pack --dry-run --json` and returns the packed paths.
// Throws when the output is not one pack result with a non-empty file list.
export function parsePackOutput(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`npm pack output is not JSON: ${err.message}`);
  }
  if (!Array.isArray(data) || data.length !== 1) {
    throw new Error(`expected exactly one pack result, got ${Array.isArray(data) ? data.length : typeof data}`);
  }
  const { files } = data[0] ?? {};
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('pack result has no file list');
  }
  return files.map((f) => {
    if (typeof f?.path !== 'string' || f.path === '') throw new Error('pack result has a file without a path');
    return f.path;
  });
}

// Compares the packed paths with the expected list. Returns a list of problems;
// an empty list means the tarball is right.
export function checkFiles(actual, expected = EXPECTED_FILES) {
  if (expected.length === 0) return ['the expected file list is empty'];
  const problems = [];
  const want = new Set(expected);
  const seen = new Set();
  for (const p of actual) {
    if (seen.has(p)) problems.push(`packed twice: ${p}`);
    seen.add(p);
    if (!want.has(p)) problems.push(`unexpected file in the tarball: ${p}`);
  }
  for (const p of expected) if (!seen.has(p)) problems.push(`missing from the tarball: ${p}`);
  return problems;
}

// Returns a problem for each lifecycle script in the package manifest.
export function checkLifecycleScripts(pkg) {
  const scripts = pkg?.scripts ?? {};
  return LIFECYCLE_SCRIPTS.filter((s) => Object.hasOwn(scripts, s)).map(
    (s) => `package.json has the lifecycle script "${s}"`,
  );
}

// Runs every check. Returns a list of problems.
export function checkPack(packText, pkg, expected = EXPECTED_FILES) {
  let files;
  try {
    files = parsePackOutput(packText);
  } catch (err) {
    return [err.message, ...checkLifecycleScripts(pkg)];
  }
  return [...checkFiles(files, expected), ...checkLifecycleScripts(pkg)];
}

function main() {
  const packText = readFileSync(process.argv[2] ?? 0, 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const licenseText = readFileSync(new URL('../LICENSE', import.meta.url), 'utf8');
  const problems = [...checkPack(packText, pkg), ...checkLicense(pkg, licenseText)];
  if (problems.length) {
    for (const p of problems) console.error(`check-pack: ${p}`);
    process.exit(1);
  }
  console.log(`check-pack: ${EXPECTED_FILES.length} files, no lifecycle scripts, license ${pkg.license}, version ${pkg.version}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
