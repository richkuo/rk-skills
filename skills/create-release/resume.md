# Resume an interrupted release

`create-release` step 4 sends you here when an earlier version-bump PR may still need its merge or its tag.

Read each hit that names a version above the previous version, and on a first release every hit: `gh pr view <n> --json number,title,state,isCrossRepository,headRefName,baseRefName,headRefOid,files`. A hit is a **candidate** for the version V in its title only when it meets all of these:

- V is above the previous version. On a first release, a merged PR whose V equals the value the manifests agree on also qualifies.
- `git ls-remote --tags origin refs/tags/vV` prints nothing.
- It is open or merged, never closed unmerged.
- `isCrossRepository` is false, `baseRefName` is `$DEFAULT`, and `headRefName` is `<harness-prefix>/release-vV` (`cc/`, `cursor/`, or `codex/`), optionally suffixed `-<n>`.
- Every path in `files` is a step 4 manifest or the notes file, and `gh pr diff <n>` only moves those version fields from their pre-PR values to V and adds at most one notes entry.

Never resume or merge a hit that fails a check: report it.

- **No candidate:** go back to the step 4 Version fields bullet.
- **More than one:** stop and report them.
- **One:** if V differs from the version the user asked for or step 3 chose, ask the user (AskUserQuestion); never override their version yourself. X.Y.Z is then V, and the step 3 tag check applies to it. Edit nothing, open no second PR, and reuse the worktree named for its `headRefName` if it still exists.
  - **Open:** go to the step 4 Merge bullet. It always asks the user, because no caller plan authorizes a PR that this run did not open.
  - **Merged:** go to the step 4 Resolve bullet.
