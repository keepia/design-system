# Development

How to build and test is in the [README](../../README.md#building). This page
describes the checks that run on every pull request.

## Security checks

The required checks are `check` and `secret-scan`. Each runs on every pull
request and every push to `main`; no workflow with a required job has a
`paths` filter (`scripts/workflows.test.mjs` checks this).

```sh
npm ci --ignore-scripts && npm test   # among the tests: the workflow rules
make secrets-test secrets             # secret scan: self-test, then the full history
```

### Workflows and action pinning

`scripts/workflows.test.mjs` (part of `npm test`, so of the `check` job)
parses every workflow, the composite action `.github/actions/setup` and
`.github/dependabot.yml` with the [`yaml`](https://www.npmjs.com/package/yaml)
package and checks the parsed structure, not the text. The rules and the
policy table are in `scripts/workflow-rules.mjs`; every finding names
`file:line` and a rule id. Every other YAML file under `.github` (the
extension in any case) and every other file in `.github/workflows` fails the
test unless it is listed there (`.github/ISSUE_TEMPLATE/config.yml`, `bug.yml` and `feature.yml` are
checked for the YAML subset only). A new workflow needs a policy entry. A new
action is a new external service and needs the maintainer's OK.

**YAML these files may use.** One document; no `%YAML` or `%TAG`
directive; no anchors, aliases or merge keys; no tags (`!!str` included); no
explicit `?` keys; no duplicate keys; only string keys. Quoted and escaped
keys count under their decoded name (`"u\x73es"` is `uses`), and comments
count for nothing. Action inputs (`with:`) are compared case-insensitively,
as GitHub does, and two inputs that differ only in case fail. A file outside
this subset fails; it is not interpreted.
Values are compared exactly, so `persist-credentials: no` is the string `no`,
not `false`.

**Rules** (rule ids in brackets).
- Every `uses` is written in block style [`flow-uses`]. It names a scanned
  local action (`./…`) [`local-action`] or `owner/repo@<40-hex SHA>` with a
  `# vX.Y.Z` comment on the same value [`pin`]. Every occurrence of an
  action (compared case-insensitively) pins the same SHA and comment. Docker
  actions and reusable workflows are not used.
- Each workflow's top-level keys are `name`, `on`, `permissions`,
  `concurrency`, `defaults` and `jobs` at most [`top-keys`]. Its top-level
  and job-level `permissions` equal the policy table (`contents: read` at the
  top level and none per job in `ci.yml` and `secrets.yml`; in `release.yml`
  none at the top level, `contents: read` for `build`, `contents: write` for
  `release`, `packages: write` for `publish`) [`permissions`]. In
  `release.yml` no `permissions`, at the top level or in a job, names
  `id-token` or `attestations` or is `write-all` [`permissions`], and no job
  is called `attest` [`release-job`]; both hold whatever the rest of the
  policy says (the attestation was removed). A job of the
  policy that the workflow lacks is a finding too [`scope`, or `release-job`
  for `release` and `publish`].
- Every `actions/checkout` sets `persist-credentials: false`
  [`persist-credentials`].
- `ci.yml` and `secrets.yml` run on `push` to `main` and on every
  `pull_request`, with no filter and no other trigger; `release.yml` runs
  only on `workflow_dispatch`, with exactly the `dry_run` input (a boolean,
  on by default, so a real release needs the box unticked) [`on`]. Their required
  jobs (`check`, `secret-scan`) are the only job in their file, are named
  after their id, have only `name`, `runs-on`, `timeout-minutes`, `env` (as
  in the policy) and `steps`, and their steps only `name`, `id`, `uses`,
  `with`, `run`, `env` and `shell`; the same holds for the steps of the
  composite action. So there is no `if`, `continue-on-error`, `needs`,
  `strategy` or `defaults` on them. A step's `env` sets only the names the
  policy lists for that step name (today only `secret-scan`'s "Scan the new
  commits" and the setup action's install step), so `BASH_ENV`,
  `npm_config_*` or `MAKEFLAGS` cannot turn a required check green without
  running it. An `actions/checkout` in a required job sets only
  `persist-credentials` and `fetch-depth`, so it checks out the pull
  request's own code (no `ref`, `repository` or `path`) [`required`].
- No `run` value contains `${{` [`run-expression`]. Pass values through
  `env:` and use `"$VAR"`. A `run` value is a string, and a plain one has no
  trailing comment [`run`]. `shell` is `bash`, and `defaults` sets only
  `run.shell` [`shell`].
- npm runs only in exact forms, with no further option: `npm test`, `npm run
  <name>` for a name the policy lists (today `build:all`), the `npm pack`
  commands the policy lists (today `npm pack --dry-run --json
  --ignore-scripts` and the release's `npm pack --ignore-scripts
  --pack-destination "$dist"`), and `npm ci --ignore-scripts` once, in the setup
  action. So `--script-shell=…`, `--prefix=…` or `--ignore-scripts=false`
  cannot be added. `npx`, `pnpm`, `yarn` and `corepack` are not used. The
  release's `publish` job runs exactly its three forms
  (`PUBLISH_NPM` in the rules) and no other npm command: the look-up `npm view
  … version`, `npm publish --ignore-scripts … "./dist/$TARBALL"` and the fetch
  `npm pack --ignore-scripts … --cache "$RUNNER_TEMP/verify-cache"
  --pack-destination "$RUNNER_TEMP/published" …`, each with `--registry
  https://npm.pkg.github.com --userconfig "$RUNNER_TEMP/npmrc"`, word for word
  as the segment the rule cuts (up to `;&|)`, a backtick or a newline). The
  forms are allowed in that job only; in any other job of any workflow they
  fail [`npm`]. The tarball is `./dist/$TARBALL`, not `dist/$TARBALL`: npm
  reads an argument of the shape `word/word` as the GitHub shorthand
  `github:word/word`, so the bare form would fetch `github.com/dist/…` and
  publish that; a test pins the `./`.
- `actions/setup-node` appears only in the setup action, with
  `package-manager-cache: false`; a job that runs npm checks out first, then
  uses the setup action, and IBM's telemetry is off wherever npm runs
  [`setup`]. The one exception is the release's `publish` job: it runs no
  repository or dependency code and no IBM package, only its npm forms, so it
  has no checkout, no setup action and no job `env`; the stricter
  `release-job` rule covers it. The setup action reads `.node-version`, and no key
  `node-version` exists [`node-version`].
- The step "Generated files are committed" of CI's `check` and of the
  release's `build` runs exactly `npm run build:all` and keeps its drift
  check, and the README calls the same entry point [`build-entry`]. `run`
  calls only the scripts the policy lists with `node scripts/…`, also after
  node options or in quotes (today `check-pack.mjs` in `ci.yml`, and
  `check-pack.mjs` and `release-notes.mjs` in the release's `build` job)
  [`scripts`].
- The jobs of `release.yml` that hold write tokens, `release` and `publish`,
  run no repository or dependency code (ported from an earlier design
  system):
  no `actions/checkout` and no local action; no `run` line that calls
  `node`, `npm`, `npx`, `pnpm`, `yarn`, `corepack`, Python, pip, Ruby, Perl,
  Deno or Bun, names a path under `scripts/` or `node_modules/`, or starts a
  repository-relative command (`./x`, `../x`); shell comment lines do not
  count. Every such call on a line counts, not only the first; in `publish`
  only an npm call in one of its exact forms is exempt, so `npm publish …;
  node -e 1` fails. They set no `shell`, no job `env`, `defaults`,
  `container`, `services` or `continue-on-error`, no `continue-on-error` on a
  step, and a step's `env` only `GH_TOKEN`, `TAG` and `TARBALL` (in
  `publish` also `NODE_AUTH_TOKEN`). In `publish` no step sets
  `working-directory` and a step that runs npm has no `cd`, `pushd` or
  `popd`, so no `.npmrc` of the artifact becomes npm's project config, and
  the only npm auth setting is the single-quoted host-scoped placeholder
  `'//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}'`, so the token never
  lands on disk and an unscoped `_authToken` fails. Their `if` is exactly
  `${{ !inputs.dry_run }}`, so a dry run creates and publishes nothing.
  Their `needs` are exactly `build` for `release` and `build, release` for
  `publish`, so a failed build or release stops what follows
  [`release-job`].
- Dependabot covers npm, the workflows and the composite action, and
  `tools/gitleaks`, weekly with a 14-day cooldown, exactly as in the policy
  [`dependabot`].

The test also runs the fixtures in `scripts/fixtures/workflows` (each starts
with `# want: <line>:<rule> …` or `# want: none`) and a table of mutations of
the real files; every rule id has at least one red case there.

**What it does not check.**
- Shell semantics. It reads command words, so `npm` behind a variable, an
  alias, `eval` or shell quoting inside the word (`n""pm`) is not seen; a
  command word ends at the first character that is not part of a name, so
  `npm>x`, `npm<x` and `npm\` at the end of a line are seen.
- What a step does beyond its structure, and files outside `.github`. These
  can also make a required check green without running it, and the test
  does not see them:
  - in a `run`: writes to `"$GITHUB_ENV"` or `"$GITHUB_PATH"` (for example
    `BASH_ENV=…`), `exit 0` before the command, or a drift check that keeps
    the words `git status --porcelain` and `::error::` but no longer fails;
  - removing a step, such as `Tests` or `Package contents`;
  - an `.npmrc` (for example `script-shell=/bin/true`), the `scripts` in
    `package.json` (`"test": "true"`, a `pretest`), or a `bin` shim of a
    dependency;
  - in `secrets.yml`: the values of its `env` (for example `BASE_SHA` set to
    the head, which empties the scan range) and its `concurrency` group (a
    constant group with `cancel-in-progress: true` lets pushes to `main`
    cancel each other);
  - `runs-on` (for example `self-hosted`), and a job named `check` in a
    workflow that is not one of the two required-check workflows.

  Review covers these. Under `CLAUDE.md` (Ticket flow, step 6), changes to
  workflow permissions, the setup action, `secrets.yml` and the other
  secret-scan files, the release workflow and any new action are risk class
  (a) and get two independent reviews; `secrets.yml` also needs the
  maintainer's OK. Other changes to `ci.yml`, to `package.json` scripts or to
  an `.npmrc` get one session review and the green required checks.
- Expressions in `with:` inputs of an action (for example a script input),
  and in `env:` values (that is the allowed way). A new action needs the
  maintainer's OK anyway.
- That a version comment matches its SHA: that needs the network, and
  Dependabot keeps both in step.
- In the release jobs that hold write tokens: code run through a shell
  variable; an interpreter or `source`/`.` given a path as its argument (for
  example `bash dist/x.sh`, `sh -c "$(cat dist/notes.md)"`, `source ./x` or
  `. ./x`), since only the command word is checked; writes to
  `"$GITHUB_ENV"`; a repository cloned and built there (`git clone … &&
  make`); and what an action's `with:` inputs make it do. Review covers
  these; the release workflow is risk class (a). Checked as rules, not left
  to review: `continue-on-error` on these jobs or their steps, and their
  `needs`.
- What the `publish` step does at run time. Its order (look-up, publish
  only when absent, fetch into an emptied cache, at most five tries) and the
  byte check against `SHA256SUMS` are pinned by a test on the parsed step
  (`scripts/workflows.test.mjs`), not run; they are first exercised by the
  next real release. The values of the shell variables the forms use
  (`$TAG`, `$TARBALL`, `$RUNNER_TEMP`) come from the runner and the build
  job's outputs, which the step checks against `vX.Y.Z` first.
- The real GitHub API behind the build job's step "Tag and release do not
  exist yet". The step itself runs in `scripts/workflows.test.mjs`, with bash
  against a stand-in `gh` (and a `git` that fails as it does without
  credentials): the exact tag, only longer tags with it as a prefix, no tag,
  the tag on a second page, an API error and answers that are no array of
  refs. The stand-in's answers follow what `gh api` gave for
  `git/matching-refs` on this repository. No step runs a
  `git` command that talks to the remote, since every checkout drops its
  credentials (same file).

**Known false positives (fail closed).**
- Any key named `uses` is checked, also a step input or an env variable;
  the same for `run`, `shell` and `node-version`. Rename it.
- `npm` with a denied subcommand inside an `echo` text is reported when it
  follows a space or a quote (`echo "then npm ci"`).
- `${{` inside a `run` is reported also where it would be harmless.
- `npm run-script <name>`, and `npm run` for a script the policy does not
  list, are reported.

### Dependencies

- Dependabot opens weekly update pull requests for npm, GitHub Actions and
  the Go version in `tools/gitleaks/go.mod` (`.github/dependabot.yml`). It
  waits 14 days after a release before it opens a version update
  (`cooldown`); security updates are exempt.
- Dependabot does not update gitleaks, which the Makefile installs with
  `go install pkg@version`: bump it by hand in the Makefile.

### Secret scanning

The `secret-scan` check (`.github/workflows/secrets.yml`) runs
[gitleaks](https://github.com/gitleaks/gitleaks) with its built-in rules and
the narrow allowlist in [`.gitleaks.toml`](../../.gitleaks.toml):

- on every pull request: the commits the pull request adds
  (`base..head`);
- on every push to `main`: the commits the push adds (`before..after`). A
  push without a previous commit, or whose previous commit is not in the
  clone, scans only its last commit and says so in the log.

The files are unchanged copies, apart from the `title` and the
`go-version-file`; changing them needs the maintainer's OK. This
repository has no Go code: `tools/gitleaks/go.mod` holds only the Go
version gitleaks is built with. Secret values are redacted in the log. Pull
request runs cancel older runs of the same pull request; push runs are never
cancelled.

```sh
make secrets        # scan the full history of all local refs
make secrets-test   # self-test: the scan fails and passes where it should
```

gitleaks is pinned in the Makefile (`GITLEAKS_VERSION`) and verified through
the Go checksum database. It is built with the Go on the `PATH`; locally that
must be the version in `tools/gitleaks/go.mod` or newer (for example
`make GO=/path/to/go1.27.3/bin/go secrets-test`). Dependabot does not update
gitleaks: bump it by hand, then rescan the full history with `make secrets`
on a clone with all branches and tags.

**If the check finds a credential:**

1. Treat it as leaked: rotate or revoke it first. Removing the commit does
   not help, because the value stays in the history and in clones.
2. Never post the value on GitHub (issues, pull requests, comments). Report
   it to the maintainer privately.
3. Remove it from the branch. On a pull request branch, rewrite the branch
   so no commit contains the value. On `main` the history is not rewritten:
   after rotating, add the finding's fingerprint (`commit:file:rule:line`,
   printed by gitleaks) to `.gitleaksignore` with a comment.

**False positives** (a fake key in a test fixture) get a narrow entry in
`.gitleaks.toml`: one `[[allowlists]]` block with `condition = "AND"`, the
fixture's exact path and a regex for the fake value, and a comment saying why
it is safe. Global regexes and path globs are not allowed. Better still,
build fake credentials at runtime in tests, so nothing in the repository
matches a rule (see `scripts/secret-scan-test.sh`). Any change to the
secret-scan files needs the maintainer's OK (`CLAUDE.md`, "Rules").

### CodeQL

CodeQL runs as GitHub's default setup (a repository setting, no workflow
file): the default query suite on the languages GitHub detects, today the
workflows (`actions`) and JavaScript. It is not a required check. Alerts are
never dismissed to make a check green; they are fixed.
