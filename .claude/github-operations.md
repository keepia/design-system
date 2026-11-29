# GitHub operations

Read before the first GitHub write (CLAUDE.md, "GitHub operations"). Development happens only on the development machine, with `gh`.

Issues, sub-issues, labels and milestones of this repository's work live here: every operation goes to `keepia/design-system`. The flow labels (`plan`, `review`, `ready`, `second-review`, `followup`, `feature`, `bug`, `chore`, `docs`, `security`) exist here. Markers such as `second-review` go on the issue, not on the PR. A PR is opened with `gh pr create`. Releases, tags, repository settings, rulesets and secrets are the maintainer's; an agent never changes them, and deleting anything the session did not create is the maintainer's too. A call that the permission system or a safety classifier refuses stays undone and is reported, never tried another way. An operation that `gh` cannot do as a plain subcommand goes through `gh api` (REST).

| Operation | Command |
|---|---|
| Read an issue and its comments | `gh issue view <n> --comments` |
| Comment on an issue or PR | `gh issue comment` / `gh pr comment` |
| Change labels | `gh issue edit --add-label/--remove-label` |
| Create a sub-issue and link it | `gh issue create`, then `gh api -X POST repos/keepia/design-system/issues/N/sub_issues -F sub_issue_id=<issue .id>` |
| Read a PR and its diff | `gh pr view`, `gh pr diff` |
| Read check status once | `gh pr checks <n>` |
| Coordinator waits for CI (first wait until the checks appear) | background `gh pr checks <n> --watch --interval 120 >/dev/null 2>&1; gh pr checks <n>` |
| Merge | `gh pr merge <n> --squash --match-head-commit <sha> --subject '<title> (#<n>)' --body '<message>'` |
| Bring a PR branch up to date with `main` (a Dependabot branch that is behind) | `gh pr update-branch <n>` |
| Create a milestone | `gh api -X POST repos/keepia/design-system/milestones -f title=0.2.0 -f description='<goal>'` |
| Rename or close a milestone | `gh api -X PATCH repos/keepia/design-system/milestones/<number> -f title=<X.Y.Z>` / `-f state=closed` |
| List milestones (with numbers) | `gh api 'repos/keepia/design-system/milestones?state=all'` |
| Assign an issue or PR to a milestone | `gh issue edit <n> --milestone 0.2.0` (`gh pr edit` for a PR) |
