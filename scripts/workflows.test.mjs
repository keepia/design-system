// The rules every workflow, the composite action and dependabot.yml follow,
// checked on the parsed YAML by scripts/workflow-rules.mjs: actions pinned by commit SHA with the
// version in a comment (the same SHA wherever an action is used), exact permissions and
// triggers, required jobs that cannot be skipped, no `${{ }}` in `run`, npm only in its allowed
// forms, IBM's telemetry off where npm runs, one Node version (`.node-version`), checkouts
// without persisted credentials, and release.yml's jobs that hold write tokens run no repository
// code and are skipped in a dry run. The composite action in .github/actions/setup holds the Node
// and npm prelude and its pin. This file reads no YAML as text.
//
// Three corpora: the real files (no findings), the fixtures in scripts/fixtures/workflows (each
// gives exactly the findings in its `# want:` line) and the mutation table below (each row turns
// the real files red with exactly the findings it names).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NPMRC_LINE, POLICY, PUBLISH_NPM, PUBLISH_REGISTRY, RELEASE_JOB_IF, RULES, SETUP_ACTION, SETUP_USES, checkFile, checkTree, classify, commandWords, parseYaml, toJS } from './workflow-rules.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const NODE_VERSION = readFileSync(path.join(ROOT, '.node-version'), 'utf8').trim();
const FIXTURES = path.join(ROOT, 'scripts/fixtures/workflows');

const walk = (dir) => readdirSync(path.join(ROOT, dir)).sort()
  .flatMap((n) => (statSync(path.join(ROOT, dir, n)).isDirectory() ? walk(`${dir}/${n}`) : [`${dir}/${n}`]));
const TREE = walk('.github').map((p) => ({ path: p, src: readFileSync(path.join(ROOT, p), 'utf8') }));
const real = checkTree(TREE);
const fmt = (findings) => findings.map((f) => `${f.file}:${f.line}: ${f.rule}: ${f.message}`).join('\n');
const findingsOf = (...rules) => real.findings.filter((f) => rules.includes(f.rule));
const assertNone = (...rules) => assert.deepEqual(findingsOf(...rules), [], fmt(findingsOf(...rules)));
const parsed = (file) => {
  const { doc, findings } = parseYaml(file, TREE.find((f) => f.path === file).src);
  assert.ok(doc, fmt(findings));
  return toJS(doc.contents);
};
const REL = '.github/workflows/release.yml';
const DL = 'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2';
const workflows = TREE.filter((f) => classify(f.path)?.kind === 'workflow');
const actions = TREE.filter((f) => classify(f.path)?.kind === 'action');

test('the workflows are ci, release and secrets, the local action is setup', () => {
  assert.deepEqual(workflows.map((w) => path.basename(w.path)), ['ci.yml', 'release.yml', 'secrets.yml']);
  assert.deepEqual(actions.map((a) => a.path), [SETUP_ACTION]);
});

test('the real files give no findings', () => {
  assert.deepEqual(real.findings, [], fmt(real.findings));
});

test('every YAML file under .github parses within the subset and is covered by a rule', () => {
  assertNone('parse', 'subset', 'scope', 'top-keys');
  assert.deepEqual(Object.keys(POLICY.workflows).sort(), workflows.map((w) => path.basename(w.path)), 'the policy covers exactly the workflows present');
  for (const f of TREE.filter((x) => /\.ya?ml$/i.test(x.path) || x.path.startsWith('.github/workflows/'))) assert.ok(classify(f.path), `${f.path} is covered`);
  for (const [name, p] of Object.entries(POLICY.workflows)) {
    for (const k of ['topKeys', 'permissions', 'on', 'scripts', 'jobs']) assert.ok(p[k] !== undefined, `${name}: the policy sets ${k}`);
  }
});

// The required checks of the ruleset are job names; a workflow with a required job has no
// trigger filter, so the check runs on every pull request.
test('the required checks check and secret-scan run on every pull request and every push to main', () => {
  assertNone('on', 'required', 'shell');
  for (const [file, job] of [['ci.yml', 'check'], ['secrets.yml', 'secret-scan']]) {
    assert.equal(POLICY.workflows[file].jobs[job].required, true, `${file}: ${job} is a required job in the policy`);
    assert.deepEqual(Object.keys(parsed(`.github/workflows/${file}`).jobs), [job]);
  }
});

test('every action is pinned by commit SHA with its version in a comment', () => {
  assertNone('pin', 'flow-uses', 'local-action');
  assert.ok(real.pins.length > 0, 'pinned uses found');
});

// Every occurrence of an action carries the same SHA and the same version comment, so a bump
// cannot be done halfway. actions/checkout and actions/setup-go are repeated per job; the
// shared Node prelude is the one thing that exists once.
test('all occurrences of an action use the same SHA and the same version comment', () => {
  assertNone('pin');
  const byAction = Map.groupBy(real.pins, (p) => p.action);
  assert.ok([...byAction.values()].some((list) => list.length > 1), 'at least one action is used more than once (the rule is exercised)');
});

test('the Node prelude is pinned in the setup action only', () => {
  assertNone('setup');
  const setup = parsed(SETUP_ACTION);
  assert.equal(setup.runs.using, 'composite');
  assert.equal(setup.runs.steps.filter((s) => /^actions\/setup-node@/.test(s.uses ?? '')).length, 1);
});

// The one exception is release.yml's publish, which runs only its exact npm forms.
test('every job that runs npm checks out first and then uses the setup action', () => {
  assertNone('setup');
  const jobs = workflows.flatMap((w) => Object.entries(parsed(w.path).jobs).map(([id, j]) => [`${path.basename(w.path)} ${id}`, j]));
  const npmJobs = jobs.filter(([, j]) => j.steps.some((s) => commandWords(s.run ?? '').length > 0));
  assert.ok(npmJobs.length > 0, 'at least one job runs npm');
  for (const [id, j] of npmJobs) if (id !== 'release.yml publish') assert.ok(j.steps.some((s) => s.uses === SETUP_USES), id);
  const withForms = Object.entries(POLICY.workflows).flatMap(([file, w]) => Object.entries(w.jobs).filter(([, j]) => j.npm).map(([id, j]) => [`${file} ${id}`, j]));
  assert.deepEqual(withForms.map(([id]) => id), ['release.yml publish'], 'only publish has npm forms of its own');
  assert.equal(withForms[0][1].releaseJob, true, 'and it is checked as a release job');
});

test('npm installs without install scripts, with IBM telemetry off, once, in the setup action', () => {
  assertNone('npm', 'setup');
  assert.deepEqual(real.installs.map((i) => i.file), [SETUP_ACTION]);
});

// ---- one place for the Node version
test('.node-version holds one Node major', () => {
  assert.match(NODE_VERSION, /^\d+$/);
});

test('the setup-node step reads .node-version and nothing names a Node version', () => {
  assertNone('node-version');
});

const readme = () => readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const building = () => {
  const m = /^## Building\n([\s\S]*?)^## /m.exec(readme());
  assert.ok(m, 'README "Building" section');
  return m[1];
};

test('package.json devEngines and the README name the Node major of .node-version', () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.devEngines.runtime, { name: 'node', version: `>=${NODE_VERSION}`, onFail: 'warn' });
  assert.equal(pkg.engines, undefined, 'engines would bind consumers of the tarball; devEngines does not');
  assert.match(building(), new RegExp(`^Node ${NODE_VERSION}, as declared in \`\\.node-version\``, 'm'), 'README "Building" names Node and .node-version');
});

test('dependabot.yml: npm, github-actions and gomod, weekly, with a 14-day cooldown, covering the composite actions', () => {
  assertNone('dependabot');
  assert.ok(existsSync(path.join(ROOT, 'package.json')) && existsSync(path.join(ROOT, 'package-lock.json')), 'npm: manifest and lockfile at /');
  assert.ok(existsSync(path.join(ROOT, '.github/workflows')), 'github-actions: / has .github/workflows');
  assert.ok(actions.length > 0, 'github-actions: the glob matches at least one composite action');
  assert.ok(existsSync(path.join(ROOT, 'tools/gitleaks/go.mod')), 'gomod: /tools/gitleaks holds go.mod');
  assert.ok(!existsSync(path.join(ROOT, 'go.mod')), 'no root go.mod: this is a Node repository');
  const goFiles = parsed('.github/workflows/secrets.yml').jobs['secret-scan'].steps.map((s) => s.with?.['go-version-file']).filter(Boolean);
  assert.deepEqual(goFiles, ['tools/gitleaks/go.mod'], 'the setup-go step reads the go.mod Dependabot updates');
});

test('every checkout leaves no credentials behind', () => {
  assertNone('persist-credentials');
  assert.ok(real.pins.some((p) => p.action === 'actions/checkout'), 'at least one checkout is checked');
});

test('ci and secrets grant only contents: read, at the top level, and no job asks for more', () => {
  assertNone('permissions');
  for (const file of ['ci.yml', 'secrets.yml']) {
    const w = parsed(`.github/workflows/${file}`);
    assert.deepEqual(w.permissions, { contents: 'read' });
    for (const job of Object.values(w.jobs)) assert.equal(job.permissions, undefined, file);
  }
});

// ---- the release workflow, ported from an earlier design system
test('release.yml: started by hand with a dry-run input, no permissions at the top level, each job exactly its own', () => {
  assertNone('permissions', 'on', 'release-job');
  const w = parsed(REL);
  assert.deepEqual(w.on, { workflow_dispatch: { inputs: { dry_run: { description: 'Build and pack, but create no tag, release or package (untick for the real release)', type: 'boolean', default: true } } } });
  // The run says which kind it is, in the log and the summary, before anything else is built.
  const mode = w.jobs.build.steps[1];
  assert.equal(mode.name, 'Mode');
  assert.deepEqual(mode.env, { DRY_RUN: '${{ inputs.dry_run }}' });
  assert.match(mode.run, /^if \[ "\$DRY_RUN" = "false" \]; then\n\s*msg="releasing: [^"]+"\nelse\n\s*msg="dry run, nothing released: [^"]+"\nfi\n/);
  assert.match(mode.run, /\necho "::notice::\$msg"\necho "\*\*\$msg\*\*" >> "\$GITHUB_STEP_SUMMARY"\n$/);
  assert.deepEqual(w.permissions, {});
  assert.deepEqual(Object.fromEntries(Object.entries(w.jobs).map(([id, j]) => [id, j.permissions])), {
    build: { contents: 'read' },
    release: { contents: 'write' },
    publish: { packages: 'write' },
  });
  assert.deepEqual(Object.keys(POLICY.workflows['release.yml'].jobs), Object.keys(w.jobs));
  assert.equal(w.jobs.build.steps[0].name, 'Started on main', 'the main-only check runs first');
  assert.match(w.jobs.build.steps[0].run, /"\$GITHUB_REF" != "refs\/heads\/main"/);
});

test('release.yml: the jobs that hold write tokens run no repository code and are skipped in a dry run', () => {
  assertNone('release-job');
  const w = parsed(REL);
  const writers = Object.entries(POLICY.workflows['release.yml'].jobs).filter(([, j]) => j.releaseJob).map(([id]) => id);
  assert.deepEqual(writers, ['release', 'publish']);
  for (const [id, job] of Object.entries(w.jobs)) {
    const writes = Object.values(job.permissions ?? {}).includes('write');
    assert.equal(writes, writers.includes(id), `${id}: holds a write token exactly when the policy checks it as a release job`);
    if (writes) assert.equal(job.if, RELEASE_JOB_IF, `${id}: skipped in a dry run`);
  }
  assert.deepEqual(w.jobs.release.needs, ['build'], 'no release without the build');
  assert.deepEqual(w.jobs.publish.needs, ['build', 'release'], 'nothing published without the release');
});

// The attestation is gone, and with it the only id-token and attestations permissions.
// Neither the workflow nor the policy brings them back (rows "attest" below).
test('release.yml: no attest job and no id-token or attestations permission, in the workflow or the policy', () => {
  assertNone('permissions', 'release-job');
  const w = parsed(REL);
  const policy = POLICY.workflows['release.yml'];
  assert.deepEqual(policy.deniedJobs, ['attest']);
  assert.deepEqual(policy.deniedPermissions, ['id-token', 'attestations']);
  assert.ok(!Object.hasOwn(w.jobs, 'attest'), 'no job attest in release.yml');
  assert.ok(!Object.hasOwn(policy.jobs, 'attest'), 'no job attest in the policy');
  const grants = [['top level', w.permissions], ['policy top level', policy.permissions],
    ...Object.entries(w.jobs).map(([id, j]) => [`job ${id}`, j.permissions ?? {}]),
    ...Object.entries(policy.jobs).map(([id, j]) => [`policy job ${id}`, j.permissions ?? {}])];
  for (const [where, perms] of grants) {
    assert.equal(typeof perms, 'object', `${where}: a permissions mapping, not write-all`);
    for (const k of policy.deniedPermissions) assert.ok(!Object.hasOwn(perms, k), `${where}: no ${k}`);
  }
});

// The publish job publishes the release asset to GitHub Packages and checks that
// the registry's copy is that file byte for byte, also on a re-run after a successful publish.
test('release.yml: publish looks the version up, publishes only when absent and checks the registry\'s bytes', () => {
  assertNone('release-job', 'npm', 'setup');
  const job = parsed(REL).jobs.publish;
  assert.deepEqual(job.steps.map((s) => s.name ?? s.uses), [DL.split(' ')[0], 'Checksum', 'Publish', 'Published bytes equal the release asset']);
  assert.deepEqual(job.steps[0].with, { name: 'release-dist', path: 'dist' });
  assert.equal(job.steps[1].run, 'cd dist && sha256sum -c SHA256SUMS');
  const pub = job.steps[2];
  assert.deepEqual(pub.env, { NODE_AUTH_TOKEN: '${{ github.token }}', TAG: '${{ needs.build.outputs.tag }}', TARBALL: '${{ needs.build.outputs.tarball }}' });
  const run = pub.run;
  assert.match(run, /^set -e -o pipefail\n/);
  assert.ok(run.includes(`printf '%s\\n' ${NPMRC_LINE} > "$RUNNER_TEMP/npmrc"\n`), 'the user config holds the placeholder line only');
  assert.ok(run.includes(`trap 'rm -f "$RUNNER_TEMP/npmrc" "$RUNNER_TEMP/npm-view.err"' EXIT\n`), 'the user config and the look-up\'s error file are removed at the end');
  assert.ok(PUBLISH_NPM.every((f) => f.includes(`--registry ${PUBLISH_REGISTRY} `)), 'every form names GitHub Packages');
  // The tarball argument of the publish form must read as a file: npm (npm-package-arg) takes
  // word/word as the GitHub shorthand github:word/word before its file rule, so a bare
  // "dist/$TARBALL" would fetch github.com/dist/<tarball> and publish that.
  // A path is a file first only from ./, ../, / or ~/; ./ or the absolute workspace path it is.
  const tarballArg = PUBLISH_NPM[1].split(' ').at(-1).replace(/^"(.*)"$/, '$1');
  assert.match(tarballArg, /^(?:\.\/|\/|\$GITHUB_WORKSPACE\/)dist\/\$TARBALL$/, 'the publish argument is a file spec');
  const [view, publish, pack] = PUBLISH_NPM.map((f) => run.indexOf(`npm ${f}`));
  assert.ok(view >= 0 && publish > view && pack > publish, 'look-up, publish, fetch, in this order, each once');
  for (const f of PUBLISH_NPM) assert.equal(run.split(`npm ${f}`).length, 2, f);
  // The look-up: captured under if, present / absent (empty or E404) / anything else fails.
  assert.ok(run.includes(`if out="$(npm ${PUBLISH_NPM[0]})"; then\n`));
  assert.match(run, /if \[ "\$out" = "\$\{TAG#v\}" \]; then\n\s*present=yes\n\s*elif \[ -z "\$out" \]; then\n\s*present=no\n\s*else\n[^\n]*::error::[^\n]*\n\s*exit 1\n/);
  assert.match(run, /elif grep -q E404 "\$RUNNER_TEMP\/npm-view\.err"; then\n\s*present=no\n\s*else\n[\s\S]*?exit 1\n\s*fi\n/);
  assert.match(run, /if \[ "\$present" = no \]; then\n\s*npm publish /);
  // The fetch: at most 5 tries, 10 s apart, each with an emptied cache and destination.
  assert.match(run, /for try in 1 2 3 4 5; do\n\s*rm -rf "\$RUNNER_TEMP\/verify-cache" "\$RUNNER_TEMP\/published"\n\s*mkdir -p "\$RUNNER_TEMP\/verify-cache" "\$RUNNER_TEMP\/published"\n\s*if npm pack /);
  assert.match(run, /if \[ "\$try" != 5 \]; then sleep 10; fi\n\s*done\n\s*if \[ "\$fetched" != yes \]; then\n[^\n]*::error::[^\n]*\n\s*exit 1\n/);
  // The bytes: exactly the one file, then the release's SHA256SUMS.
  const bytes = job.steps[3];
  assert.deepEqual(bytes.env, { TARBALL: '${{ needs.build.outputs.tarball }}' });
  assert.match(bytes.run, /^found="\$\(ls -A "\$RUNNER_TEMP\/published"\)"\nif \[ "\$found" != "\$TARBALL" \]; then\n[^\n]*::error::[^\n]*\n\s*exit 1\nfi\ncd "\$RUNNER_TEMP\/published"\nsha256sum -c "\$GITHUB_WORKSPACE\/dist\/SHA256SUMS"\n/);
  assert.equal(commandWords(bytes.run).length, 0, 'no npm in the byte check');
});

// Every checkout drops its credentials, so a git command that talks to the remote fails for
// want of a username. The workflows talk to GitHub
// through gh and the job's token only.
test('no workflow step runs a git command that talks to the remote', () => {
  const REMOTE = /(?:^|[\s;&|(`{!]|\$\()git\s+(?:-\S+\s+)*(?:ls-remote|fetch|pull|push|clone|remote)\b/m;
  const found = [];
  for (const w of workflows) {
    for (const [id, job] of Object.entries(parsed(w.path).jobs)) {
      for (const s of job.steps ?? []) if (REMOTE.test(s.run ?? '')) found.push(`${path.basename(w.path)} ${id}: ${s.name}`);
    }
  }
  for (const a of actions) for (const s of parsed(a.path).runs.steps ?? []) if (REMOTE.test(s.run ?? '')) found.push(`${a.path}: ${s.name}`);
  assert.deepEqual(found, []);
  // The pattern sees the old form of the tag check (red case for this test).
  assert.match('refs="$(git ls-remote --tags origin "refs/tags/$TAG")"', REMOTE);
  assert.doesNotMatch('if [ -n "$(git status --porcelain)" ]; then', REMOTE);
});

// The build job's tag check, run with bash against a stand-in gh (and a git that
// fails, as git does without credentials). The stand-in answers `gh api` from canned pages: the
// first page always, the others only with --paginate, each through the real jq with the step's
// --jq filter (gh's built-in jq prints strings raw, as jq -r does), and an API error as gh gives
// it: the body on stdout, "gh: … (HTTP 404)" on stderr, exit 1. `gh release view` answers
// "release not found" unless the case says the release exists.
const FAKE_GH = `#!/bin/bash
printf 'gh %s\\n' "$*" >> "$FAKE_LOG"
if [ "$1" = api ]; then
  jqf=""; prev=""; paginate=no
  for a in "$@"; do
    if [ "$prev" = --jq ]; then jqf="$a"; fi
    if [ "$a" = --paginate ]; then paginate=yes; fi
    prev="$a"
  done
  if [ "$FAKE_API_EXIT" != 0 ]; then
    cat "$FAKE_DIR/page1"
    echo "gh: Not Found (HTTP 404)" >&2
    exit "$FAKE_API_EXIT"
  fi
  for page in "$FAKE_DIR"/page*; do
    if [ "$page" != "$FAKE_DIR/page1" ] && [ "$paginate" != yes ]; then break; fi
    if [ -z "$jqf" ]; then cat "$page"; else jq -r "$jqf" "$page" || exit 1; fi
  done
  exit 0
fi
if [ "$1 $2" = "release view" ]; then
  if [ "$FAKE_RELEASE" = exists ]; then echo '{"tagName":"'"$3"'"}'; exit 0; fi
  echo "release not found" >&2
  exit 1
fi
echo "unexpected gh call: $*" >&2
exit 98
`;
const FAKE_GIT = `#!/bin/bash
printf 'git %s\\n' "$*" >> "$FAKE_LOG"
echo "fatal: could not read Username for 'https://github.com': No such device or address" >&2
exit 128
`;
const tagCheck = () => {
  const step = parsed(REL).jobs.build.steps.find((s) => s.name === 'Tag and release do not exist yet');
  assert.deepEqual(step.env, { GH_TOKEN: '${{ github.token }}', TAG: '${{ steps.version.outputs.tag }}' });
  assert.equal(spawnSync('jq', ['--version']).status, 0, 'the stand-in gh needs jq on the PATH (as the runner has it)');
  return step.run;
};
const runTagCheck = (run, { pages, apiExit = 0, release = 'absent' }) => {
  const dir = mkdtempSync(path.join(path.resolve(tmpdir()), 'tag-check-'));
  try {
    const bin = path.join(dir, 'bin');
    const fake = path.join(dir, 'fake');
    mkdirSync(bin);
    mkdirSync(fake);
    writeFileSync(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
    writeFileSync(path.join(bin, 'git'), FAKE_GIT, { mode: 0o755 });
    pages.forEach((p, i) => writeFileSync(path.join(fake, `page${i + 1}`), p));
    writeFileSync(path.join(dir, 'step.sh'), run);
    const log = path.join(dir, 'calls.log');
    writeFileSync(log, '');
    // The runner's shell for this workflow: bash --noprofile --norc -e -o pipefail {0}.
    const r = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', path.join(dir, 'step.sh')], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: dir,
        GH_TOKEN: 'fake', TAG: 'v0.2.0', GITHUB_REPOSITORY: 'keepia/design-system',
        FAKE_LOG: log, FAKE_DIR: fake, FAKE_API_EXIT: String(apiExit), FAKE_RELEASE: release,
      },
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, calls: readFileSync(log, 'utf8').trim().split('\n') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const API_CALL = "gh api --paginate repos/keepia/design-system/git/matching-refs/tags/v0.2.0 --jq .[].ref";
const RELEASE_CALL = 'gh release view v0.2.0 --repo keepia/design-system --json tagName';
const ref = (r) => ({ ref: r, object: { sha: 'c8bb3f6b24ce863cf28bd345c9d48394bb440330', type: 'commit' } });
const TAG_CHECK_CASES = [
  // [what, answer, want exit status, want message (or null), want calls]
  ['the exact tag exists', { pages: [JSON.stringify([ref('refs/tags/v0.2.0')])] },
    1, '::error::tag v0.2.0 exists; bump version in package.json', [API_CALL]],
  ['the exact tag exists next to longer ones', { pages: [JSON.stringify([ref('refs/tags/v0.2.0'), ref('refs/tags/v0.2.01')])] },
    1, '::error::tag v0.2.0 exists; bump version in package.json', [API_CALL]],
  ['the exact tag is on the second page', { pages: [JSON.stringify([ref('refs/tags/v0.2.00')]), JSON.stringify([ref('refs/tags/v0.2.0')])] },
    1, '::error::tag v0.2.0 exists; bump version in package.json', [API_CALL]],
  ['only tags with the tag as a prefix exist', { pages: [JSON.stringify([ref('refs/tags/v0.2.01'), ref('refs/tags/v0.2.0-rc.1')])] },
    0, null, [API_CALL, RELEASE_CALL]],
  ['no tag matches', { pages: ['[]'] }, 0, null, [API_CALL, RELEASE_CALL]],
  ['the API fails', { pages: ['{"message":"Not Found","status":"404"}'], apiExit: 1 },
    1, '::error::could not check for tag v0.2.0: {"message":"Not Found","status":"404"}gh: Not Found (HTTP 404)', [API_CALL]],
  ['the answer is no JSON', { pages: ['<html>busy</html>'] }, 1, '::error::could not check for tag v0.2.0: ', [API_CALL]],
  ['the answer is an object, not an array', { pages: ['{"message":"Moved"}'] }, 1, '::error::could not check for tag v0.2.0: ', [API_CALL]],
  ['an entry has no ref', { pages: ['[{}]'] }, 1, '::error::could not check for tag v0.2.0: unexpected answer: null', [API_CALL]],
  ['a ref outside the prefix', { pages: [JSON.stringify([ref('refs/tags/v0.3.0')])] },
    1, '::error::could not check for tag v0.2.0: unexpected answer: refs/tags/v0.3.0', [API_CALL]],
  ['no tag, but the release exists', { pages: ['[]'], release: 'exists' },
    1, '::error::release v0.2.0 exists; bump version in package.json', [API_CALL, RELEASE_CALL]],
];
const tagCheckWrong = (run) => {
  const wrong = [];
  for (const [what, answer, status, message, calls] of TAG_CHECK_CASES) {
    const r = runTagCheck(run, answer);
    const ok = r.status === status && (message === null ? !r.out.includes('::error::') : r.out.includes(message))
      && JSON.stringify(r.calls) === JSON.stringify(calls);
    if (!ok) wrong.push(`${what}: want exit ${status}, ${JSON.stringify(message)}, calls ${JSON.stringify(calls)}; got exit ${r.status}, ${JSON.stringify(r.out)}, calls ${JSON.stringify(r.calls)}`);
  }
  return wrong;
};

test('release.yml: the tag check finds the exact tag through the API, passes when absent and fails on any other answer', () => {
  assert.deepEqual(tagCheckWrong(tagCheck()), []);
});

// Counter-proofs: each mutation of the step makes at least one case above fail.
test('release.yml: the tag check cases catch a revert to git, a prefix match, a lost --paginate and an ignored API error', () => {
  const run = tagCheck();
  const swap = (find, replace) => {
    assert.ok(run.includes(find), `${JSON.stringify(find)} no longer occurs in the step`);
    return run.replace(find, replace);
  };
  const MUTANTS = [
    ['the old git ls-remote check', swap(
      /^if ! refs=[\s\S]*?\n  done <<< "\$refs"\nfi\n/.exec(run)?.[0] ?? '<the tag check>',
      'refs="$(git ls-remote --tags origin "refs/tags/$TAG")"\nif [ -n "$refs" ]; then\n  echo "::error::tag $TAG exists; bump version in package.json"\n  exit 1\nfi\n')],
    ['any answer counts as the tag', swap('"refs/tags/$TAG")\n', '"refs/tags/$TAG"*)\n')],
    ['no --paginate', swap('gh api --paginate ', 'gh api ')],
    ['an API error counts as no tag', swap('  echo "::error::could not check for tag $TAG: $refs"\n  exit 1\n', '  refs=""\n')],
    ['a foreign ref is skipped', swap('      *)\n        echo "::error::could not check for tag $TAG: unexpected answer', '      *) ;;\n      x)\n        echo "::error::could not check for tag $TAG: unexpected answer')],
  ];
  const WANT_RED = {
    'the old git ls-remote check': 'the exact tag exists',
    'any answer counts as the tag': 'only tags with the tag as a prefix exist',
    'no --paginate': 'the exact tag is on the second page',
    'an API error counts as no tag': 'the API fails',
    'a foreign ref is skipped': 'a ref outside the prefix',
  };
  for (const [what, mutant] of MUTANTS) {
    assert.notEqual(mutant, run, what);
    const red = tagCheckWrong(mutant).map((w) => w.split(':')[0]);
    assert.ok(red.includes(WANT_RED[what]), `${what}: case "${WANT_RED[what]}" does not fail (red: ${red.join(', ')})`);
  }
});

// Nothing in this repository pushes a tag: only the release job of release.yml creates one (and
// the release on it), through the API, and that job is skipped in a dry run.
test('only the release job of release.yml creates a tag or a release', () => {
  const CREATES = /\bgit\s+(?:tag|push)\b|git\/refs|\bgh\s+release\s+(?:create|upload|edit)\b/;
  const found = [];
  for (const w of workflows) {
    for (const [id, job] of Object.entries(parsed(w.path).jobs)) {
      for (const s of job.steps ?? []) if (CREATES.test(s.run ?? '')) found.push(`${path.basename(w.path)} ${id}: ${s.name}`);
    }
  }
  assert.deepEqual(found, ['release.yml release: Create the tag', 'release.yml release: Create the release', 'release.yml release: Remove the tag after a failed release']);
  for (const a of actions) assert.doesNotMatch(a.src, CREATES, a.path);
});

test('release.yml: a shell comment that names node or scripts/ in a release job is no code', () => {
  const tree = mutate([[REL, `    steps:\n      - uses: ${DL}\n`, `    steps:\n      - name: Note\n        run: |\n          # the build job runs node and the scripts/ files, not this one\n          echo ok\n      - uses: ${DL}\n`]]);
  assert.deepEqual(checkTree(tree).findings, []);
});

// ---- one entry point for the generation order
// The sh blocks of README "Building", as command lines without comments (a whole-line comment
// counts as no command).
const readmeBlocks = () => [...building().matchAll(/```sh\n([\s\S]*?)```/g)]
  .map((m) => m[1].split('\n').map((l) => l.replace(/(?:^|\s+)#.*$/, '').trim()).filter(Boolean));

test('CI and README "Building" call the same entry point and the same install line', () => {
  assertNone('build-entry');
  const { step, commands } = POLICY.workflows['ci.yml'].buildEntry;
  const run = parsed('.github/workflows/ci.yml').jobs.check.steps.find((s) => s.name === step).run;
  assert.deepEqual(run.split('\n').map((l) => l.trim()).filter((l) => /^npm run /.test(l)), commands);
  const [setup] = readmeBlocks();
  assert.ok(setup?.length, 'README "Building" setup block');
  assert.ok(setup.includes('npm ci --ignore-scripts'), 'README installs as the setup action does');
  assert.ok(setup.includes(commands[0]), 'README "Building" runs npm run build:all');
  assert.ok(setup.indexOf('npm ci --ignore-scripts') < setup.indexOf(commands[0]), 'install before build');
});

test('CI does not call a script directly other than check-pack, only the entry point defines the order', () => {
  assertNone('scripts');
});

test('README "Building" lists the steps of scripts/build_all.mjs in its order', async () => {
  const { STEPS, commandOf } = await import('./build_all.mjs');
  const blocks = readmeBlocks();
  assert.equal(blocks.length, 2, 'README "Building": a setup block and a step block');
  assert.deepEqual(blocks[1], STEPS.map(commandOf), 'README step list and STEPS differ in commands or order');
});

test('a run value is a string without ${{ }}, a plain one without a trailing comment, run by bash', () => {
  assertNone('run', 'run-expression', 'shell');
});

// ---- fixtures

const fixtureNames = readdirSync(FIXTURES).filter((n) => n.endsWith('.yml')).sort();
const FIXTURE_COUNT = 79;
const wantOf = (src, name) => {
  const m = /^# want: (.*?)\r?$/m.exec(src);
  assert.ok(m, `${name}: a "# want:" line`);
  return m[1].trim() === 'none' ? [] : m[1].trim().split(/\s+/);
};
const sorted = (list) => [...list].sort();
// The fixtures are checked with the rules every file follows; the per-workflow policy
// (permissions, triggers, required jobs) is covered by the mutation table.
const fixtureCtx = () => ({ kind: 'workflow', policy: { scripts: ['check-pack.mjs'] }, actions: new Set([SETUP_USES]) });

test('the fixtures: every pass-* gives no finding, every fail-* exactly its # want list', () => {
  assert.equal(fixtureNames.length, FIXTURE_COUNT, 'fixture count (update FIXTURE_COUNT with a new fixture)');
  const wrong = [];
  for (const name of fixtureNames) {
    const src = readFileSync(path.join(FIXTURES, name), 'utf8');
    const want = wantOf(src, name);
    assert.ok(/^(pass|fail)-/.test(name), `${name}: pass-* or fail-*`);
    assert.equal(want.length === 0, name.startsWith('pass-'), `${name}: a pass fixture wants none, a fail fixture something`);
    const got = checkFile(name, src, fixtureCtx());
    const lines = sorted(got.map((f) => `${f.line}:${f.rule}`));
    if (JSON.stringify(lines) !== JSON.stringify(sorted(want))) wrong.push(`${name}: want ${sorted(want).join(' ') || 'none'}, got:\n${fmt(got)}`);
  }
  assert.deepEqual(wrong, []);
});

// ---- mutations of the real files

const CO = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
const CI = '.github/workflows/ci.yml';
const SECRETS = '.github/workflows/secrets.yml';
const DEPENDABOT = '.github/dependabot.yml';
const ISSUES = '.github/ISSUE_TEMPLATE/config.yml';
const BUG_FORM = '.github/ISSUE_TEMPLATE/bug.yml';
const FEATURE_FORM = '.github/ISSUE_TEMPLATE/feature.yml';
// Anchors in the publish job of release.yml (each occurs once there, or first there).
const CHECKSUM_PUB = '        run: cd dist && sha256sum -c SHA256SUMS\n';
const PUB_STEPS = '      packages: write\n    steps:\n';
const PUB_PERMS = '    permissions:\n      packages: write\n';
const FORMS = PUBLISH_NPM.map((f) => `          npm ${f}\n`).join('');
// The attest job as release.yml had it before the attestation was removed.
const ATTEST_JOB = [
  '  # Signs the tarball. Runs no repository or dependency code.',
  '  attest:',
  '    needs: build',
  '    if: ${{ !inputs.dry_run }}',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 10',
  '    permissions:',
  '      id-token: write',
  '      attestations: write',
  '    steps:',
  '      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2',
  '        with:',
  '          name: release-dist',
  '          path: dist',
  '',
  '      - name: Checksum',
  '        working-directory: dist',
  '        run: sha256sum -c SHA256SUMS',
  '',
  '      - uses: actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6 # v4.2.2',
  '        with:',
  '          subject-path: dist/${{ needs.build.outputs.tarball }}',
  '',
].map((l) => `${l}\n`).join('');
// [source, what, edits, expected `file:line:rule` list]. An edit is [file, find, replace] (the
// first occurrence; `find` must occur, so a row that no longer applies fails loudly) or
// [file, null, src] (a new file).
const MUTATIONS = [
  ['A CP-A', 'job if on secret-scan', [[SECRETS, '    name: secret-scan\n', "    name: secret-scan\n    if: github.actor != 'dependabot[bot]'\n"]], [`${SECRETS}:26:required`]],
  ['A CP-C', 'event title in the Tests run', [[CI, '        run: npm test\n', '        run: |\n          echo "${{ github.event.pull_request.title }}"\n          npm test\n']], [`${CI}:52:run-expression`]],
  ['B 1', 'flow-style unpinned step', [[CI, '      - uses: ./.github/actions/setup\n', '      - { uses: tj-actions/changed-files@v45 }\n      - uses: ./.github/actions/setup\n']], [`${CI}:39:flow-uses`]],
  ['B 2', 'quoted "permissions": write-all on check', [[CI, '    name: check\n', '    name: check\n    "permissions": write-all\n']], [`${CI}:30:permissions`, `${CI}:30:required`]],
  ['B 3', 'comment line, then persist-credentials: true', [[CI, '        with:\n          persist-credentials: false\n', '        # persist-credentials: false\n        with:\n          persist-credentials: true\n']], [`${CI}:38:persist-credentials`]],
  ['B 4', 'quoted "if": false on secret-scan', [[SECRETS, '    name: secret-scan\n', '    name: secret-scan\n    "if": false\n']], [`${SECRETS}:26:required`]],
  ['B 5', 'pull_request:, blank line, quoted paths-ignore', [[SECRETS, '  pull_request:\n', '  pull_request:\n\n    "paths-ignore": ["**"]\n']], [`${SECRETS}:7:on`]],
  ['B 6', 'npm clean-install', [[CI, '      - name: Tests\n', '      - run: npm clean-install\n\n      - name: Tests\n']], [`${CI}:51:npm`]],
  ['B 7', 'flow-style checkout@v4 with persist-credentials: true', [[SECRETS, `      - uses: ${CO}\n        with:\n          persist-credentials: false\n          fetch-depth: 0\n`, '      - { uses: actions/checkout@v4, with: { persist-credentials: true } }\n']], [`${SECRETS}:29:flow-uses`, `${SECRETS}:29:persist-credentials`]],
  ['B 8', 'paths-ignore under pull_request', [[SECRETS, '  pull_request:\n', '  pull_request:\n    paths-ignore: ["**"]\n']], [`${SECRETS}:7:on`]],
  ['new', 'step if: false on Tests', [[CI, '      - name: Tests\n', '      - name: Tests\n        if: false\n']], [`${CI}:52:required`]],
  ['new', 'step continue-on-error: true on Tests', [[CI, '      - name: Tests\n', '      - name: Tests\n        continue-on-error: true\n']], [`${CI}:52:required`]],
  ['new', 'Actions/Checkout without with', [[CI, `      - uses: ${CO}\n        with:\n          persist-credentials: false\n`, `      - uses: ${CO.replace('actions/checkout', 'Actions/Checkout')}\n`]], [`${CI}:35:persist-credentials`]],
  ['new', 'alias key *k with an anchored uses', [[CI, 'name: CI\n', 'name: &k uses\n'], [CI, '      - uses: ./.github/actions/setup\n', '      - *k : tj-actions/changed-files@v45\n      - uses: ./.github/actions/setup\n']], [`${CI}:1:subset`, `${CI}:39:subset`, `${CI}:39:required`]],
  ['new', 'explicit key ? uses', [[CI, '      - uses: ./.github/actions/setup\n', '      - ? uses\n        : tj-actions/changed-files@v45\n      - uses: ./.github/actions/setup\n']], [`${CI}:39:subset`, `${CI}:39:pin`]],
  ['new', 'escaped key without a version comment', [[CI, '      - uses: ./.github/actions/setup\n', '      - "u\\x73es": tj-actions/changed-files@0000000000000000000000000000000000000000\n      - uses: ./.github/actions/setup\n']], [`${CI}:39:pin`]],
  ['new', 'npm option before the subcommand', [[CI, '        run: npm test\n', '        run: npm --prefix . ci\n']], [`${CI}:52:npm`]],
  ['new', 'npx', [[CI, '        run: npm test\n', '        run: npx foo\n']], [`${CI}:52:npm`]],
  ['new', 'plain run with a trailing comment', [[CI, '        run: npm test\n', '        run: npm test #x\n']], [`${CI}:52:run`]],
  ['new', 'a second document', [[CI, 'name: CI\n', 'name: CI\n---\nname: CI\n']], [`${CI}:2:parse`]],
  ['new', 'pull_request_target', [[SECRETS, '  pull_request:\n', '  pull_request_target:\n']], [`${SECRETS}:7:on`]],
  ['new', 'steps output in a secrets.yml run', [[SECRETS, '          make secrets\n', '          echo ${{ steps.x.outputs.y }}\n          make secrets\n']], [`${SECRETS}:47:run-expression`]],
  ['new', 'escaped ${{ in a quoted run', [[CI, '        run: npm test\n', '        run: "echo \\x24{{ github.head_ref }} && npm test"\n']], [`${CI}:52:run-expression`]],
  ['new', 'setup action: npm i', [[SETUP_ACTION, '      run: npm ci --ignore-scripts\n', '      run: npm i\n']], [`${SETUP_ACTION}:19:npm`, `${SETUP_ACTION}:1:npm`]],
  ['new', 'setup action: event data in its run', [[SETUP_ACTION, '      run: npm ci --ignore-scripts\n', '      run: |\n        echo "${{ github.event.issue.title }}"\n        npm ci --ignore-scripts\n']], [`${SETUP_ACTION}:19:run-expression`]],
  ['new', 'setup action: npm ci twice', [[SETUP_ACTION, '      run: npm ci --ignore-scripts\n', '      run: |\n        npm ci --ignore-scripts\n        npm ci --ignore-scripts\n']], [`${SETUP_ACTION}:1:npm`]],
  ['new', 'uses: ./.github/actions/other', [[CI, '      - uses: ./.github/actions/setup\n', '      - uses: ./.github/actions/other\n']], [`${CI}:39:local-action`, `${CI}:28:setup`]],
  ['new', 'job permissions contents: write on check', [[CI, '    name: check\n', '    name: check\n    permissions:\n      contents: write\n']], [`${CI}:30:permissions`, `${CI}:30:required`]],
  ['new', 'top-level read-all', [[SECRETS, 'permissions:\n  contents: read\n', 'permissions: read-all\n']], [`${SECRETS}:12:permissions`]],
  ['new', 'a nested composite action', [['.github/actions/x/y/action.yml', null, 'name: x\nruns:\n  using: composite\n  steps: []\n']], ['.github/actions/x/y/action.yml:1:scope']],
  ['new', 'action.yaml next to action.yml', [['.github/actions/setup/action.yaml', null, 'name: x\n']], ['.github/actions/setup/action.yaml:1:scope']],
  ['new', 'a workflow without a policy', [['.github/workflows/new.yml', null, 'name: new\non: push\njobs: {}\n']], ['.github/workflows/new.yml:1:scope']],
  ['N2', 'defaults.run.shell "true {0}"', [[CI, '    shell: bash\n', '    shell: "true {0}"\n']], [`${CI}:21:shell`]],
  ['N2', 'defaults.run.working-directory', [[CI, '    shell: bash\n', '    shell: bash\n    working-directory: docs\n']], [`${CI}:19:shell`]],
  ['N2', 'top-level env', [[CI, 'defaults:\n', 'env:\n  BASH_ENV: ./x\n\ndefaults:\n']], [`${CI}:19:top-keys`]],
  ['N2', 'NODE_OPTIONS in the env of check', [[CI, "      IBM_TELEMETRY_DISABLED: 'true'\n", "      IBM_TELEMETRY_DISABLED: 'true'\n      NODE_OPTIONS: --require ./x.js\n"]], [`${CI}:32:required`]],
  ['N2', 'job-level defaults on secret-scan', [[SECRETS, '    timeout-minutes: 15\n', '    timeout-minutes: 15\n    defaults:\n      run:\n        shell: bash\n']], [`${SECRETS}:28:required`]],
  ['N3', '%YAML 1.1 directive with persist-credentials: no', [[SECRETS, 'name: Secrets\n', '%YAML 1.1\n---\nname: Secrets\n'], [SECRETS, '          persist-credentials: false\n', '          persist-credentials: no\n']], [`${SECRETS}:1:subset`, `${SECRETS}:9:subset`, `${SECRETS}:9:top-keys`, `${SECRETS}:3:on`]],
  ['new', 'a second job next to check', [[CI, '        run: npm pack --dry-run --json --ignore-scripts | node scripts/check-pack.mjs\n', '        run: npm pack --dry-run --json --ignore-scripts | node scripts/check-pack.mjs\n\n  other:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n']], [`${CI}:28:required`, `${CI}:57:permissions`]],
  ['new', 'check renamed', [[CI, '    name: check\n', '    name: Check\n']], [`${CI}:29:required`]],
  ['new', 'build entry changed', [[CI, '          npm run build:all\n', '          npm run build\n']], [`${CI}:42:build-entry`, `${CI}:42:npm`]],
  ['new', 'drift check removed', [[CI, '            echo "::error::npm run build:all changed the tree; run it (README, Building) and commit the result"\n', '']], [`${CI}:42:build-entry`]],
  ['new', 'a script called directly', [[CI, '        run: npm test\n', '        run: node scripts/build.mjs && npm test\n']], [`${CI}:52:scripts`]],
  ['new', 'a different checkout SHA in one file', [[SECRETS, CO, CO.replace('3d3c42e5', '0000000a')]], [`${SECRETS}:29:pin`]],
  ['new', 'setup-node in ci.yml', [[CI, '      - uses: ./.github/actions/setup\n', '      - uses: ./.github/actions/setup\n      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0\n        with:\n          node-version-file: .node-version\n']], [`${CI}:40:setup`]],
  ['new', 'node-version in the setup action', [[SETUP_ACTION, '        node-version-file: .node-version\n', '        node-version: 26\n']], [`${SETUP_ACTION}:10:node-version`, `${SETUP_ACTION}:12:node-version`, `${SETUP_ACTION}:12:setup`]],
  ['new', 'setup-node cache on', [[SETUP_ACTION, '        package-manager-cache: false\n', '        package-manager-cache: true\n']], [`${SETUP_ACTION}:10:setup`]],
  ['new', 'telemetry off removed from the setup action', [[SETUP_ACTION, "      env:\n        IBM_TELEMETRY_DISABLED: 'true'\n", '']], [`${SETUP_ACTION}:17:setup`]],
  ['new', 'telemetry off removed from check', [[CI, "    env:\n      IBM_TELEMETRY_DISABLED: 'true'\n", '']], [`${CI}:28:setup`, `${CI}:28:required`]],
  ['new', 'the setup action checks out', [[SETUP_ACTION, '  steps:\n', `  steps:\n    - uses: ${CO}\n      with:\n        persist-credentials: false\n`]], [`${SETUP_ACTION}:10:setup`]],
  ['new', 'an input on the setup action', [[SETUP_ACTION, 'runs:\n', 'inputs:\n  x:\n    description: x\nruns:\n']], [`${SETUP_ACTION}:7:top-keys`]],
  ['new', 'step if in the setup action', [[SETUP_ACTION, '      shell: bash\n', '      shell: bash\n      if: false\n']], [`${SETUP_ACTION}:17:required`]],
  ['new', 'shell sh in the setup action', [[SETUP_ACTION, '      shell: bash\n', '      shell: sh\n']], [`${SETUP_ACTION}:16:shell`]],
  ['new', 'Dependabot cooldown 7 days', [[DEPENDABOT, '      default-days: 14\n', '      default-days: 7\n']], [`${DEPENDABOT}:15:dependabot`]],
  ['new', 'Dependabot without gomod', [[DEPENDABOT, '  - package-ecosystem: gomod\n    directory: /tools/gitleaks\n', '  - package-ecosystem: pip\n    directory: /\n']], [`${DEPENDABOT}:32:dependabot`]],
  ['new', 'an anchor in the issue template config', [[ISSUES, 'blank_issues_enabled: true\n', 'blank_issues_enabled: &t true\n']], [`${ISSUES}:1:subset`]],
  ['new', 'an anchor in the bug report form', [[BUG_FORM, 'name: Bug report\n', 'name: &t Bug report\n']], [`${BUG_FORM}:1:subset`]],
  ['new', 'an anchor in the feature request form', [[FEATURE_FORM, 'name: Feature request\n', 'name: &t Feature request\n']], [`${FEATURE_FORM}:1:subset`]],
  // Review A of the workflow rules, B1: one red case per check.
  ['A B1 1', 'top-level permissions absent', [[SECRETS, 'permissions:\n  contents: read\n\n', '']], [`${SECRETS}:1:permissions`]],
  ['A B1 2', 'env on secret-scan', [[SECRETS, '    timeout-minutes: 15\n', '    timeout-minutes: 15\n    env:\n      BASH_ENV: x\n']], [`${SECRETS}:28:required`]],
  ['A B1 3', 'setup action before the checkout', [[CI, '      - uses: ./.github/actions/setup\n\n', ''], [CI, `      - uses: ${CO}\n`, `      - uses: ./.github/actions/setup\n      - uses: ${CO}\n`]], [`${CI}:28:setup`]],
  ['A B1 4', 'an extra top-level key in dependabot.yml', [[DEPENDABOT, 'updates:\n', 'registries:\n  x:\n    type: npm-registry\n    url: https://npm.example.invalid\nupdates:\n']], [`${DEPENDABOT}:14:dependabot`]],
  ['A B1 5', 'the same SHA with another version comment', [[SECRETS, CO, CO.replace('# v7.0.1', '# v7.0.2')]], [`${SECRETS}:29:pin`]],
  ['A B1 6', 'npm pack without --ignore-scripts', [[CI, 'npm pack --dry-run --json --ignore-scripts |', 'npm pack --dry-run --json |']], [`${CI}:55:npm`]],
  ['A B1 7', 'the setup action without setup-node', [[SETUP_ACTION, '    - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0\n      with:\n        node-version-file: .node-version\n        package-manager-cache: false\n\n', '']], [`${SETUP_ACTION}:8:setup`]],
  ['A B1 8', 'setup-node in another composite action', [['.github/actions/other/action.yml', null, 'name: other\nruns:\n  using: composite\n  steps:\n    - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0\n      with:\n        node-version-file: .node-version\n']], ['.github/actions/other/action.yml:5:setup']],
  ['A B1 9', 'runs.pre in the setup action', [[SETUP_ACTION, '  using: composite\n', '  using: composite\n  pre: x.js\n']], [`${SETUP_ACTION}:9:top-keys`]],
  // Review A of the workflow rules, N1: the env names of required steps are fixed in the policy.
  ['A N1', 'BASH_ENV on the Tests step', [[CI, '        run: npm test\n', '        env:\n          BASH_ENV: ./x\n        run: npm test\n']], [`${CI}:53:required`]],
  ['A N1', 'npm_config_script_shell on the Tests step', [[CI, '        run: npm test\n', '        env:\n          npm_config_script_shell: /bin/true\n        run: npm test\n']], [`${CI}:53:required`]],
  ['A N1', 'MAKEFLAGS on "Scan the new commits"', [[SECRETS, '          EVENT: ${{ github.event_name }}\n', '          EVENT: ${{ github.event_name }}\n          MAKEFLAGS: n\n']], [`${SECRETS}:43:required`]],
  ['A N1', 'an env on the setup action step that runs setup-node', [[SETUP_ACTION, '        package-manager-cache: false\n', '        package-manager-cache: false\n      env:\n        NODE_OPTIONS: --require ./x.js\n']], [`${SETUP_ACTION}:15:required`]],
  // Review A of the workflow rules, N4: scope is case-insensitive and covers every file in .github/workflows.
  ['A N4', 'a workflow named evil.YML', [['.github/workflows/evil.YML', null, 'name: evil\non: push\njobs: {}\n']], ['.github/workflows/evil.YML:1:scope']],
  ['A N4', 'a file in .github/workflows without a YAML extension', [['.github/workflows/evil.txt', null, 'name: evil\n']], ['.github/workflows/evil.txt:1:scope']],
  ['A N4', 'action.YML', [['.github/actions/setup/action.YML', null, 'name: x\n']], ['.github/actions/setup/action.YML:1:scope']],
  // Review B of the workflow rules, F1: npm only in its exact forms.
  ['B F1', 'npm test --script-shell=/bin/true', [[CI, '        run: npm test\n', '        run: npm test --script-shell=/bin/true\n']], [`${CI}:52:npm`]],
  ['B F1', 'npm run test --script-shell=true', [[CI, '        run: npm test\n', '        run: npm run test --script-shell=true\n']], [`${CI}:52:npm`]],
  ['B F1', 'npm test --prefix=/tmp/x', [[CI, '        run: npm test\n', '        run: npm test --prefix=/tmp/x\n']], [`${CI}:52:npm`]],
  ['B F1', 'npm pack --ignore-scripts=false after --ignore-scripts', [[CI, 'npm pack --dry-run --json --ignore-scripts |', 'npm pack --dry-run --json --ignore-scripts --ignore-scripts=false |']], [`${CI}:55:npm`]],
  ['B F1', 'npm run build:all with an option', [[CI, '          npm run build:all\n', '          npm run build:all --script-shell=true\n']], [`${CI}:42:npm`, `${CI}:42:build-entry`]],
  // Review B of the workflow rules, F2: a required job checks out the PR's own code.
  ['B F2', 'ref: main on the checkout of check', [[CI, '          persist-credentials: false\n', '          persist-credentials: false\n          ref: main\n']], [`${CI}:38:required`]],
  ['B F2', 'repository: someone/fork on the checkout of secret-scan', [[SECRETS, '          fetch-depth: 0\n', '          fetch-depth: 0\n          repository: someone/fork\n']], [`${SECRETS}:33:required`]],
  // Delta reviews of the workflow rules: A B2 (the checkStepKeys branches), B N-e and N-h.
  ['A B2 1', 'step env that is not a mapping', [[CI, '        run: npm test\n', `        env: \${{ fromJSON('{"BASH_ENV":"x"}') }}\n        run: npm test\n`]], [`${CI}:52:required`]],
  ['A B2 2', 'an allowed env name on another step', [[SECRETS, '      - run: make secrets-test\n', '      - run: make secrets-test\n        env:\n          EVENT: x\n']], [`${SECRETS}:40:required`]],
  ['A B2 3', 'BASH_ENV on the setup install step', [[SETUP_ACTION, "        IBM_TELEMETRY_DISABLED: 'true'\n", "        IBM_TELEMETRY_DISABLED: 'true'\n        BASH_ENV: x\n"]], [`${SETUP_ACTION}:19:required`, `${SETUP_ACTION}:20:setup`]],
  ['B N-e', 'a second checkout with ref: main in check', [[CI, '      - name: Generated files are committed\n', `      - uses: ${CO}\n        with:\n          persist-credentials: false\n          ref: main\n\n      - name: Generated files are committed\n`]], [`${CI}:44:required`]],
  ['B N-h', 'Actions/Checkout with ref: main in check', [[CI, `      - uses: ${CO}\n        with:\n          persist-credentials: false\n`, `      - uses: ${CO.replace('actions/checkout', 'Actions/Checkout')}\n        with:\n          persist-credentials: false\n          ref: main\n`]], [`${CI}:38:required`]],
  // Review B of the workflow rules: one red case per surviving mutation.
  ['B M11', "telemetry 'false' on the setup action's npm step", [[SETUP_ACTION, "        IBM_TELEMETRY_DISABLED: 'true'\n", "        IBM_TELEMETRY_DISABLED: 'false'\n"]], [`${SETUP_ACTION}:19:setup`]],
  ['B M14', 'an extra npm run line in the build entry step', [[CI, '          npm run build:all\n', '          npm run build:all\n          npm run build:all\n']], [`${CI}:42:build-entry`]],
  ['B M15', 'Dependabot version 3', [[DEPENDABOT, 'version: 2\n', 'version: 3\n']], [`${DEPENDABOT}:13:dependabot`]],
  ['B M17', 'the setup action using node24', [[SETUP_ACTION, '  using: composite\n', '  using: node24\n']], [`${SETUP_ACTION}:8:setup`]],
  // release.yml: the plan's counter-proof, then the ported releaseJobProblems
  // cases on the parsed steps, then the dry-run condition, the job env and the policy entry.
  ['plan 5.4', 'contents: write at the top level of release.yml', [[REL, 'permissions: {}\n', 'permissions:\n  contents: write\n']], [`${REL}:16:permissions`]],
  ['ported', 'a checkout in release (before its download)', [[REL, `    steps:\n      - uses: ${DL}\n`, `    steps:\n      - uses: ${CO}\n        with:\n          persist-credentials: false\n      - uses: ${DL}\n`]], [`${REL}:183:release-job`]],
  ['ported', 'Actions/Checkout in release', [[REL, '      - name: Create the tag\n', `      - uses: ${CO.replace('actions/checkout', 'Actions/Checkout')}\n        with:\n          persist-credentials: false\n      - name: Create the tag\n`]], [`${REL}:195:release-job`]],
  ['ported', 'a local action in release', [[REL, '      - name: Create the tag\n', '      - uses: ./.github/actions/setup\n      - name: Create the tag\n']], [`${REL}:195:release-job`]],
  ['ported', 'node scripts/ in release (before its download)', [[REL, `    steps:\n      - uses: ${DL}\n`, `    steps:\n      - run: node scripts/release-notes.mjs\n      - uses: ${DL}\n`]], [`${REL}:183:release-job`, `${REL}:183:scripts`]],
  ['ported', 'a scripts/ path in release', [[REL, '      - name: Create the tag\n', '      - run: bash scripts/x.sh\n      - name: Create the tag\n']], [`${REL}:195:release-job`]],
  ['ported', 'npm ci in a multi-line block in release', [[REL, '      - name: Create the tag\n', '      - name: Install\n        run: |\n          echo start\n          npm ci\n      - name: Create the tag\n']],
    [`${REL}:196:npm`, `${REL}:196:release-job`, `${REL}:175:setup`, `${REL}:175:setup`, `${SETUP_ACTION}:1:npm`]],
  ['ported', 'python3 in a multi-line block in release (before its download)', [[REL, `    steps:\n      - uses: ${DL}\n`, `    steps:\n      - name: Py\n        run: |\n          echo start\n          python3 -c "print(1)"\n      - uses: ${DL}\n`]], [`${REL}:184:release-job`]],
  ['ported', 'a repository-relative command in release', [[REL, '      - name: Create the tag\n', '      - run: ./tools/x\n      - name: Create the tag\n']], [`${REL}:195:release-job`]],
  ['ported', 'another shell in release (before its download)', [[REL, `    steps:\n      - uses: ${DL}\n`, `    steps:\n      - shell: python {0}\n        run: print(1)\n      - uses: ${DL}\n`]], [`${REL}:183:shell`, `${REL}:183:release-job`]],
  ['ported', 'id-token added to release', [[REL, '    permissions:\n      contents: write\n', '    permissions:\n      contents: write\n      id-token: write\n']], [`${REL}:180:permissions`, `${REL}:180:permissions`]],
  ['ported', 'write-all in release', [[REL, '    permissions:\n      contents: write\n', '    permissions: write-all\n']], [`${REL}:180:permissions`, `${REL}:180:permissions`]],
  ['ported', 'release renamed', [[REL, '  release:\n', '  sign:\n']], [`${REL}:175:permissions`, `${REL}:26:release-job`]],
  ['ported', 'release removed', [[REL, /\n {2}# Creates the tag and the release\.[\s\S]*?(?=\n {2}# Publishes the released tarball)/, '\n']], [`${REL}:26:release-job`]],
  ['new', 'release without the dry-run condition', [[REL, '    if: ${{ !inputs.dry_run }}\n', '']], [`${REL}:175:release-job`]],
  ['new', 'if: always() on release', [[REL, '    needs: [build]\n    if: ${{ !inputs.dry_run }}\n', '    needs: [build]\n    if: always()\n']], [`${REL}:177:release-job`]],
  ['new', 'BASH_ENV on the step that creates the tag', [[REL, '          GH_TOKEN: ${{ github.token }}\n          TAG: ${{ needs.build.outputs.tag }}\n', '          GH_TOKEN: ${{ github.token }}\n          TAG: ${{ needs.build.outputs.tag }}\n          BASH_ENV: ./x\n']], [`${REL}:200:release-job`]],
  ['new', 'a job env on release', [[REL, '    timeout-minutes: 10\n    permissions:\n      contents: write', '    timeout-minutes: 10\n    env:\n      NODE_OPTIONS: --require ./x.js\n    permissions:\n      contents: write']], [`${REL}:180:release-job`]],
  // Round 2 of the release workflow's review: a dry run by default (Review B note 5), and the
  // job order pinned as a rule (Review B finding 4; without attest since it was removed).
  ['round 2', 'the dry run off by default', [[REL, '        default: true\n', '        default: false\n']], [`${REL}:8:on`]],
  ['round 2', 'continue-on-error on the release job', [[REL, '    needs: [build]\n', '    needs: [build]\n    continue-on-error: true\n']], [`${REL}:177:release-job`]],
  ['round 2', 'continue-on-error on a step of release', [[REL, '      - name: Create the tag\n', '      - name: Create the tag\n        continue-on-error: true\n']], [`${REL}:196:release-job`]],
  ['round 2', 'release needs build and attest', [[REL, '    needs: [build]\n', '    needs: [build, attest]\n']], [`${REL}:176:release-job`]],
  ['round 2', 'release needs nothing', [[REL, '    needs: [build]\n', '']], [`${REL}:175:release-job`]],
  ['new', 'a push trigger on release.yml', [[REL, 'on:\n', 'on:\n  push:\n    tags: [v*]\n']], [`${REL}:8:on`]],
  ['new', 'npm pack without --ignore-scripts in Pack', [[REL, 'npm pack --ignore-scripts --pack-destination "$dist"', 'npm pack --pack-destination "$dist"']], [`${REL}:141:npm`]],
  ['new', 'the release builds with npm run build', [[REL, '          npm run build:all\n          if', '          npm run build\n          if']], [`${REL}:123:build-entry`, `${REL}:123:npm`]],
  ['new', 'the release drops its drift check', [[REL, '            echo "::error::npm run build:all changed the tree"\n', '']], [`${REL}:123:build-entry`]],
  // The publish job: each npm form exactly, only in publish; every other check of a release job holds.
  ['publish', 'npm install in publish', [[REL, CHECKSUM_PUB, `${CHECKSUM_PUB}      - run: npm install\n`]], [`${REL}:273:npm`, `${REL}:273:release-job`]],
  ['publish', 'npm test in publish', [[REL, CHECKSUM_PUB, `${CHECKSUM_PUB}      - run: npm test\n`]], [`${REL}:273:npm`, `${REL}:273:release-job`]],
  ['publish', 'npm publish without --ignore-scripts', [[REL, 'npm publish --ignore-scripts --registry', 'npm publish --registry']], [`${REL}:287:npm`, `${REL}:287:release-job`]],
  ['publish', 'npm publish to the npm registry', [[REL, 'npm publish --ignore-scripts --registry https://npm.pkg.github.com', 'npm publish --ignore-scripts --registry https://registry.npmjs.org']], [`${REL}:287:npm`, `${REL}:287:release-job`]],
  ['publish', 'npm publish with another option order', [[REL, 'npm publish --ignore-scripts --registry https://npm.pkg.github.com', 'npm publish --registry https://npm.pkg.github.com --ignore-scripts']], [`${REL}:287:npm`, `${REL}:287:release-job`]],
  ['publish', 'npm publish with the user config in dist', [[REL, 'npm publish --ignore-scripts --registry https://npm.pkg.github.com --userconfig "$RUNNER_TEMP/npmrc"', 'npm publish --ignore-scripts --registry https://npm.pkg.github.com --userconfig "dist/.npmrc"']], [`${REL}:287:npm`, `${REL}:287:release-job`]],
  ['publish', 'npm pack of a directory', [[REL, '--pack-destination "$RUNNER_TEMP/published" "@keepia/design-system@${TAG#v}"; then', '--pack-destination "$RUNNER_TEMP/published" dist; then']], [`${REL}:287:npm`, `${REL}:287:release-job`]],
  ['publish', 'the fetch without its own cache', [[REL, ' --cache "$RUNNER_TEMP/verify-cache"', '']], [`${REL}:287:npm`, `${REL}:287:release-job`]],
  ['publish', 'working-directory: dist on the Publish step', [[REL, '      - name: Publish\n', '      - name: Publish\n        working-directory: dist\n']], [`${REL}:283:release-job`]],
  ['publish', 'cd dist in the Publish step', [[REL, '          set -e -o pipefail\n', '          set -e -o pipefail\n          cd dist\n']], [`${REL}:287:release-job`]],
  ['publish', 'npm publish of dist/$TARBALL (npm reads it as github:dist/<tarball>)', [[REL, '"./dist/$TARBALL"\n', '"dist/$TARBALL"\n']], [`${REL}:287:npm`, `${REL}:287:release-job`]],
  ['publish', 'an accepted form, then node -e 1, in publish', [[REL, '"./dist/$TARBALL"\n', '"./dist/$TARBALL"; node -e 1\n']], [`${REL}:287:release-job`]],
  ['publish', 'an unscoped _authToken line', [[REL, "'//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}'", "'_authToken=${NODE_AUTH_TOKEN}'"]], [`${REL}:287:release-job`]],
  ['publish', 'the token line in double quotes (the token on disk)', [[REL, "'//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}'", '"//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}"']], [`${REL}:287:release-job`]],
  ['publish', 'a second auth line next to the placeholder', [[REL, ' > "$RUNNER_TEMP/npmrc"\n', ' > "$RUNNER_TEMP/npmrc"\n          echo "_auth=x" >> "$RUNNER_TEMP/npmrc"\n']], [`${REL}:287:release-job`]],
  ['publish', 'a checkout in publish', [[REL, PUB_STEPS, `${PUB_STEPS}      - uses: ${CO}\n        with:\n          persist-credentials: false\n`]], [`${REL}:266:release-job`]],
  ['publish', 'a local action in publish', [[REL, PUB_STEPS, `${PUB_STEPS}      - uses: ./.github/actions/setup\n`]], [`${REL}:266:release-job`]],
  ['publish', 'a job env on publish', [[REL, PUB_PERMS, `    env:\n      NPM_CONFIG_REGISTRY: https://registry.npmjs.org\n${PUB_PERMS}`]], [`${REL}:263:release-job`]],
  ['publish', 'BASH_ENV on the Publish step', [[REL, '          NODE_AUTH_TOKEN: ${{ github.token }}\n', '          NODE_AUTH_TOKEN: ${{ github.token }}\n          BASH_ENV: ./x\n']], [`${REL}:285:release-job`]],
  ['publish', 'NODE_AUTH_TOKEN on a step of release', [[REL, '          GH_TOKEN: ${{ github.token }}\n          TAG: ${{ needs.build.outputs.tag }}\n', '          GH_TOKEN: ${{ github.token }}\n          TAG: ${{ needs.build.outputs.tag }}\n          NODE_AUTH_TOKEN: x\n']], [`${REL}:200:release-job`]],
  ['publish', 'contents: write added to publish', [[REL, '      packages: write\n', '      packages: write\n      contents: write\n']], [`${REL}:263:permissions`]],
  ['publish', 'publish without the dry-run condition', [[REL, '    needs: [build, release]\n    if: ${{ !inputs.dry_run }}\n', '    needs: [build, release]\n']], [`${REL}:258:release-job`]],
  ['publish', 'publish needs no release', [[REL, '    needs: [build, release]\n', '    needs: [build]\n']], [`${REL}:259:release-job`]],
  ['publish', 'publish removed', [[REL, /\n\n {2}# Publishes the released tarball[\s\S]*$/, '\n']], [`${REL}:26:release-job`]],
  ['publish', 'the publish forms in release', [[REL, '      - name: Create the tag\n', `      - name: Forms\n        run: |\n${FORMS}      - name: Create the tag\n`]],
    [`${REL}:196:npm`, `${REL}:196:npm`, `${REL}:196:npm`, `${REL}:196:release-job`, `${REL}:175:setup`, `${REL}:175:setup`]],
  ['publish', 'the publish forms in build', [[REL, '        run: npm test\n', `        run: npm test\n\n      - name: Forms\n        run: |\n${FORMS}`]], [`${REL}:135:npm`, `${REL}:135:npm`, `${REL}:135:npm`]],
  ['publish', 'the publish forms in ci.yml', [[CI, '        run: npm test\n', `        run: npm test\n\n      - name: Forms\n        run: |\n${FORMS}`]], [`${CI}:55:npm`, `${CI}:55:npm`, `${CI}:55:npm`]],
  // No attest job and no id-token or attestations permission in release.yml,
  // at the top level or in any job, also when another rule would let it pass.
  ['attest', 'the attest job back', [[REL, '  # Creates the tag and the release.', ATTEST_JOB + '  # Creates the tag and the release.']], [`${REL}:175:release-job`, `${REL}:180:permissions`, `${REL}:180:permissions`, `${REL}:175:permissions`]],
  ['attest', 'publish needs attest again', [[REL, '    needs: [build, release]\n', '    needs: [build, attest, release]\n']], [`${REL}:259:release-job`]],
  ['attest', 'a job attest without permissions', [[REL, '  # Creates the tag and the release.', '  attest:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n\n  # Creates the tag and the release.']], [`${REL}:174:release-job`, `${REL}:174:permissions`]],
  ['attest', 'id-token: write at the top level', [[REL, 'permissions: {}\n', 'permissions:\n  id-token: write\n']], [`${REL}:16:permissions`, `${REL}:16:permissions`]],
  ['attest', 'attestations: read in publish', [[REL, '      packages: write\n', '      packages: write\n      attestations: read\n']], [`${REL}:263:permissions`, `${REL}:263:permissions`]],
  ['attest', 'id-token: none in build', [[REL, '    permissions:\n      contents: read\n', '    permissions:\n      contents: read\n      id-token: none\n']], [`${REL}:31:permissions`, `${REL}:31:permissions`]],
  ['attest', 'write-all at the top level', [[REL, 'permissions: {}\n', 'permissions: write-all\n']], [`${REL}:16:permissions`, `${REL}:16:permissions`]],
];

const mutate = (edits) => {
  const tree = TREE.map((f) => ({ ...f }));
  for (const [file, find, replace] of edits) {
    if (find === null) { tree.push({ path: file, src: replace }); continue; }
    const f = tree.find((x) => x.path === file);
    const src = f.src.replace(find, replace);
    assert.notEqual(src, f.src, `${file}: ${JSON.stringify(find)} no longer occurs`);
    f.src = src;
  }
  return tree;
};

test('the mutation table: every row turns the real files red with exactly its findings', () => {
  const wrong = [];
  for (const [source, what, edits, want] of MUTATIONS) {
    const got = checkTree(mutate(edits)).findings;
    const lines = sorted(got.map((f) => `${f.file}:${f.line}:${f.rule}`));
    if (JSON.stringify(lines) !== JSON.stringify(sorted(want))) wrong.push(`${source}, ${what}: want ${sorted(want).join(' ')}, got:\n${fmt(got)}`);
  }
  assert.deepEqual(wrong, []);
});

test('every rule has a red case: a fail fixture or a mutation row', () => {
  const red = new Set([
    ...fixtureNames.flatMap((n) => wantOf(readFileSync(path.join(FIXTURES, n), 'utf8'), n).map((w) => w.split(':')[1])),
    ...MUTATIONS.flatMap((row) => row[3].map((w) => w.split(':').at(-1))),
  ]);
  for (const rule of RULES) assert.ok(red.has(rule), `rule ${rule} has no fail fixture and no mutation row`);
  for (const rule of red) assert.ok(RULES.includes(rule), `${rule} is not in RULES`);
});
