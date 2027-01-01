---
name: create-release
description: Creates a versioned GitHub release with release notes for the current repo. Use when the user asks to "create a release", "cut a release", "tag a version", or "publish release notes".
---

# create-release

Tag a SHA on `origin/<default>` (annotated semver) and publish a GitHub release with generated notes. The local branch never decides what ships. Never push to the default branch: the version bump and notes entry land through a pull request (PR).

## Preconditions

```bash
gh auth status
git status --porcelain -- . ':(exclude).claude/worktrees'
DEFAULT=$(gh repo view --json defaultBranchRef -q .defaultBranchRef.name)
git fetch origin --tags
```

If a command fails or `git status` prints anything, **stop and tell the user**; show the diff of a dirty tree. Every later read uses `origin/$DEFAULT`.

**Tag-target invariant.** The tagged commit must pass `git merge-base --is-ancestor <sha> "origin/$DEFAULT"` right after a fresh `git fetch origin`. No confirmation, flag, or caller instruction overrides this. On failure, stop and report the SHA and `origin/$DEFAULT`.

## Steps

1. **Read the tags:** `git tag --sort=-v:refname | head -10`. Never trust memory or CHANGELOG.

2. **Review commits since the last tag:** `git log <last-tag>..origin/$DEFAULT --oneline`, or all of `origin/$DEFAULT` when no semver tag exists (first release).

3. **Determine the version and state the rationale.** Breaking = major (never patch), feature = minor, fixes and polish = patch. Proceed without confirmation; ask only when the bump type is genuinely ambiguous. Then `git ls-remote --tags origin refs/tags/vX.Y.Z` must print nothing. If the tag exists locally or on `origin`, ask the user; never force-overwrite it.

   **Previous version:** the newest semver tag without its `v`. On a first release it is the value that all step 4 manifests agree on, and X.Y.Z is the user's version, else that value. If the manifests disagree or none exists, ask the user (AskUserQuestion) for the first version, and treat each field's own value as its previous value.

4. **Land the version bump and the release-notes entry through a PR.**
   - **Look for an interrupted release first:** `gh pr list --state all --search 'in:title "chore(release): bump version to" sort:created-desc' --json number,title,state --limit 50`. If a title names a version above the previous version, or if no semver tag exists and there is any hit, read [resume.md](resume.md) completely and follow it before you edit anything.
   - **Version fields.** The manifests and fields are `package.json` and `.claude-plugin/plugin.json` `version`; `app.json`, `app.config.js`, and `app.config.ts` `expo.version`; `pubspec.yaml` `version`; `Cargo.toml` `[package] version`; `pyproject.toml` `[project] version` or `[tool.poetry] version`; iOS `*.xcodeproj/project.pbxproj` `MARKETING_VERSION`; Android `build.gradle` `versionName`. Change only those that hold the previous version on `origin/$DEFAULT`, in libraries, CLIs, and installers too. Schema and config versions stay (for example `.github/dependabot.yml` `version: 2`), and so do native build numbers (`buildNumber`, `versionCode`, `CURRENT_PROJECT_VERSION`) unless the user asks. When a semver tag exists and a manifest field holds another version, stop and report the file and value.
   - **Release-notes entry.** If the repo has a `MEMORY.md` or `CHANGELOG.md` with a Releases section, the same PR appends `**vX.Y.Z** — YYYY-MM-DD: <one-line summary>`, unless that file on `origin/$DEFAULT` already holds a `**vX.Y.Z**` entry.
   - **Publish-on-release check (every time).** `.github/workflows/` jobs on `release: published` (for example `npm publish`) usually guard on a manifest version and **silently skip** on a mismatch. A manifest that such a guard reads and that would not hold X.Y.Z at the tagged commit is a bug to settle before step 5.
   - **No field to change and no notes entry due:** skip the PR, `git fetch origin`, set `SHA=$(git rev-parse "origin/$DEFAULT")`, and go to step 5.
   - **Otherwise open the PR from a worktree**, on a branch with the harness prefix (`cc/` Claude Code, `cursor/` Cursor, `codex/` Codex): `git worktree add .claude/worktrees/cc+release-vX.Y.Z -b cc/release-vX.Y.Z "origin/$DEFAULT"`. If that branch exists locally or on `origin`, never delete or reuse it: add the next free suffix to the branch and worktree name (`-2`, then `-3`). Stage changed files by name, commit `chore(release): bump version to X.Y.Z` with the footer that the repo's CLAUDE.md or AGENTS.md requires, push, and run `gh pr create --base "$DEFAULT"` with the same title plus any suffix the repo's PR convention requires. The body lists the bumped files and the bump rationale and follows the repo's PR body rules.
   - **Merge.** Record the PR's `headRefOid`, then wait with `gh pr checks <n> --watch`. A failing or pending check never merges: stop and leave the PR open. When it still reports no checks about a minute after the PR opened, read the required checks on `$DEFAULT`: `gh api repos/{owner}/{repo}/branches/$DEFAULT --jq .protection.required_status_checks.contexts` and any `required_status_checks` rule in `gh api repos/{owner}/{repo}/rules/branches/$DEFAULT`. With none required, there is no failing check. A required check that has not reported is pending. Then ask the user once to merge (AskUserQuestion), unless this run opened the PR and the caller's approved plan already authorizes the bump PR and its merge (as the `milestone-workflow` close-out does). A decline leaves the PR open and stops with no tag. Read `gh repo view --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed`, take `--squash`, else `--merge`, else `--rebase`, and run `gh pr merge <n> <method> --match-head-commit <headRefOid>`. If branch protection or a required review blocks the merge, stop, leave the PR open, and report what it waits on.
   - **Resolve the tag target.** Read `gh pr view <n> --json state,mergeCommit`. If `state` is not `MERGED` (a merge queue holds it, or `gh pr merge` only enabled auto-merge), stop, report the state, and tag nothing; a rerun resumes the PR once it merges. Else `SHA` is `mergeCommit.oid`, never the bump branch head or the checkout's `HEAD`; an empty value is a stop. Then `git fetch origin`, confirm that `git show "$SHA":<manifest>` holds X.Y.Z for every bumped manifest (stop if not), and remove the worktree if it exists.

5. **Check the invariant and create an annotated tag on the resolved SHA:**
   ```bash
   git fetch origin &&
     git merge-base --is-ancestor "$SHA" "origin/$DEFAULT" &&
     git tag -a vX.Y.Z "$SHA" -m "vX.Y.Z"
   ```

6. **Push the tag:** `git push origin vX.Y.Z`.

7. **Create the release:** `gh release create vX.Y.Z --verify-tag --generate-notes --title "vX.Y.Z"`, and print the URL from its output. Never hand-write notes, and never let `gh release create` create the tag.
