# rk-skills

Workflow skills for [Claude Code](https://claude.com/claude-code): GitHub issues, pull request (PR) review loops, docs syncing, and releases.

[![npm](https://img.shields.io/badge/npm-rk--skills-CB3837?logo=npm&logoColor=white)](https://www.npmjs.com/package/rk-skills)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A skill is a reusable instruction file that teaches Claude Code one job (file an issue, cut a release). Trigger one by name and Claude follows its steps.

## Skills

Most workflow skills come in two forms: a **base** skill that does one step and stops, and a **`-loop`** variant that continues through review and re-review until the PR is approved.

```mermaid
flowchart LR
    A([validate-issue]) --> B([work-on-issue])
    B --> C([PR + review])
    C -- findings --> D([fix-pr-review])
    D --> C
    C -- LGTM --> E([issue complete])
```

Issues carry a **complexity score** (`C0` to `C100`) in the title and a `plan: yes|no` signal on the first line. The score routes the validate model, the build model and effort, and the first reviewer; `validate-issue` `routing.md` owns the band table, and an Execution block stamp overrides the validate model or effort. `plan` is `yes` at score 75 or higher, and a plan is then posted before the build. Below score 90 the plan runs on Opus 5.6 at `high`. At score 90 or higher, or with no score, it runs on Fable 5.2 at `high`. A `Plan model:` stamp picks the model, and a Fable plan below score 90 runs at `medium`. A pipeline plan stage never runs at `xhigh`. "Fable" skills hand part of the work to a subagent on the Fable 5.2 model; it runs at `high` by default, at `medium` for a plan on an issue scored below 90, and at `xhigh` only when you ask for it.

### Issue skills

| Skill | What it does |
|-------|--------------|
| `new-issue` | Turns a bug, idea, or conversation into a complete GitHub issue. Checks claims against the code first, adds the score, the `plan` signal, and a plain-language summary. |
| `new-issue-loop` | Runs `new-issue`, then validates, implements, and drives the PR through review. Stops on a duplicate. |
| `validate-issue` | Fact-checks an issue against the code with file and line references, checks the approach, and rescores it up or down. Stops as blocked when the issue or its central claim cannot be verified. Recommends closure, with code evidence, when the issue is already completed or invalid; it closes the issue only when you reply "close issue". |
| `validate-issue-loop` | Runs `validate-issue`, applies the verdict's fixes to the issue, then hands off to `work-on-issue-loop`. Never plans; its report says when a plan was due. |
| `github-issue-format` | Reference skill: the required issue format. Loaded before any issue is filed or edited. |
| `work-on-issue` | Implements an issue in an isolated git worktree, builds to the newest trusted plan, one posted by the user or a collaborator (plans from other authors are named and skipped; deviations named in the PR), stops on a blocked plan from a trusted author when no trusted plan is newer, verifies, and opens a PR that closes the issue. An optional `targetBranch` replaces the default branch as worktree and PR base. |
| `work-on-issue-loop` | Runs `work-on-issue`, triggers the first review, then delegates to `fix-pr-review-loop` until the PR gets an LGTM. |
| `issueplan` | A Plan subagent on the session's model writes the plan by default; ask for "in session" to plan in the main session with no subagent. The skill checks the plan, posts the plan to the issue (or presents it when there is no issue), and stops. It never builds; `work-on-issue` builds from the posted plan. |

### PR review skills

| Skill | What it does |
|-------|--------------|
| `fix-pr-review` | Reads every unaddressed review comment, inline thread, and failing check from trusted authors (the review bots, `OWNER`, `MEMBER`, `COLLABORATOR`, and the invoking user on a local run; feedback from anyone else is listed as not acted on), re-checks each against the code, fixes what holds up, resolves merge conflicts, replies point by point, and requests a fresh review from `@claude` (or `@codex` with a `codex` argument). |
| `fix-pr-review-loop` | Repeats `fix-pr-review` after every review until approval. After 5 rounds it accepts the first LGTM even with non-blocking notes. Escalates when 4 or more cycles keep raising blocking findings in code the loop itself added. |
| `pr-review` | Reference skill: the required review comment format (verdict line, findings, materiality filter, review rules that gate `LGTM`). Loaded before a review is written. |

### Docs and release skills

| Skill | What it does |
|-------|--------------|
| `sync-docs` | Updates `CLAUDE.md`, `AGENTS.md`, existing path-scoped rule files, `SKILL.md`, and `README.md` to match what recent commits changed, working from the latest default branch and opening a PR. It applies the repository's own doc size limits, and reports a blocked sync with no PR when an edit cannot fit a mandatory limit without a decision. A repository that states an agent guide contract in `CLAUDE.md` gets its generated guides rebuilt by its own regenerate command and checked by its verify command, never edited by hand. |
| `create-release` | Bumps the package version through a PR, then tags a commit on the default branch and publishes a GitHub release with generated notes. |
| `sync-docs-release` | Runs `sync-docs`, asks whether to merge its docs PR, then runs `create-release`. A blocked sync stops the run before any release. |

### Fable-driven skills

| Skill | What it does |
|-------|--------------|
| `fableplan` | A Fable 5.2 subagent writes an implementation plan, the main agent checks it and posts it to the issue, and the skill stops. It follows the `issueplan` procedure with a Fable 5.2 planner. It never builds. |
| `fable-new-issue` | `new-issue` drafted by a read-only Fable 5.2 subagent; your session spot-checks and files it. |
| `fable-new-issue-loop` | Runs `fable-new-issue`, then drives the issue to a reviewed PR. |
| `fable-validate` | `validate-issue` run on a Fable 5.2 subagent; your session presents the verdict and acts on it. |
| `fable-validate-loop` | Runs `fable-validate`, applies fixes, gets a Fable plan when score is 75 or higher, the code is safety-critical, or the issue stamps `plan first: Yes`, then drives to a reviewed PR. |
| `fable-validate-fableplan-loop` | Same, with an unconditional Fable plan. On Claude Code, an Opus 5.6 subagent builds at `medium` effort below score 50 and `high` from 50; other harnesses use the session build. |
| `fable-validate-fableplan` | Fable validates, fixes are applied, a Fable plan is posted, and it stops there. |
| `validate-fableplan-loop` | Validates on the session's own model, brings in Fable for planning at score 75 or higher, when safety-flagged, or when the issue stamps `plan first: Yes`, then drives to a reviewed PR. |
| `fableplan-work-on-issue` | Fable plans, `work-on-issue` builds and opens the PR. No validation, no review loop. |
| `fableplan-loop` | Fable plans, then `work-on-issue-loop` builds and drives review to approval. No validation. |
| `fable-advisor` | Your session builds; a persistent Fable 5.2 advisor writes the plan and answers mid-build consults, and a fresh Fable 5.2 reviewer issues a binding pre-commit verdict. |
| `fable-orchestrate` | Runs on Fable 5.2: splits the task into worker specs, dispatches Sonnet 5.6 workers, reviews each result, integrates one branch, and gets a binding verdict from a fresh Fable 5.2 reviewer before opening the PR. |
| `cli-dispatch` | Reference skill: how a build stamped on the Codex CLI or Cursor CLI reaches that CLI. Loaded by the Opus driver that `milestone-pipeline` dispatches for such an issue, and by the `astra-validate`, `sol-validate`, `codex-validate`, `codex-validate-plan-work-on-issue`, `codex-validate-fableplan-work-on-issue`, and `codex-validate-opusplan-work-on-issue` sessions for their Codex validate pass. |
| `fable-dispatch` | Reference skill: how every Fable skill reaches Fable 5.2 on the current harness, with the fallback ladder and its reporting. Loaded before any Fable subagent is dispatched. |

### Codex-driven skills

| Skill | What it does |
|-------|--------------|
| `astra-validate` | `validate-issue` run as a read-only Codex CLI validate pass (default Astra 6.3 at `high`), with your session as the driver; your session spot-checks the verdict, presents it, and acts on it. Owns the procedure that `sol-validate` and `codex-validate` reuse. |
| `sol-validate` | `astra-validate` with Sol 6.2 (`gpt-6.2-sol`) at `high` as the default model. |
| `codex-validate` | `astra-validate` under the generic Codex name; it uses the default Codex model, Astra 6.3. |
| `codex-validate-plan-work-on-issue` | Runs one or more issues in parallel through three stages: `validate-issue` in update mode on the Codex CLI (default Astra 6.3 at `high`), a separate Codex CLI run of `issueplan` (`high` at score 90 or higher or with no score, `medium` below 90) that posts the plan (score 75 or higher, or a safety flag from the validation), then `work-on-issue` on a background Opus 5.6 subagent (`high` at score 50 or higher, `medium` below 50) that opens the PR. Each issue advances as soon as its own previous stage ends. It can pick the next N independent issues first. It posts one band-derived `@claude` review trigger on each open PR and runs no review loop. |
| `codex-validate-fableplan-work-on-issue` | The same parallel run with a Fable 5.2 plan in place of the Codex plan: `validate-issue` in update mode on the Codex CLI, a background Fable 5.2 Plan subagent that the session checks and posts (`high` at score 90 or higher, `medium` at 75 to 89, no plan below 75 unless the validation flags a safety risk), then `work-on-issue` on a background Opus 5.6 subagent (`high` at score 50 or higher, `medium` below 50). It posts one band-derived `@claude` review trigger on each open PR and runs no review loop. |
| `codex-validate-opusplan-work-on-issue` | The same parallel run with an Opus 5.6 plan in place of the Codex plan: `validate-issue` in update mode on the Codex CLI, a background Opus 5.6 Plan subagent at `high` that the session checks and posts (no plan below score 75 unless the validation flags a safety risk), then `work-on-issue` on a background Opus 5.6 subagent (`high` at score 50 or higher, `medium` below 50). It posts one band-derived `@claude` review trigger on each open PR and runs no review loop. |

### App pipeline skills

The path from a raw app idea to a running multi-agent build, with a user checkpoint between stages:

```mermaid
flowchart LR
    A([app-prd]) --> B([prd-questions]) --> C([prd-to-issues]) --> D([execution-plan-review]) --> E([milestoneplan]) --> F([milestone-workflow])
```

| Skill | What it does |
|-------|--------------|
| `new-app-pipeline` | The orchestrator: stops at every stage boundary for review and re-enters mid-pipeline when artifacts exist. |
| `app-prd` | Turns an idea dump into a section-numbered `PRD.md` landed via worktree and PR. |
| `prd-questions` | Sweeps the PRD for open questions, asks them in batched multiple-choice form, and folds each answer into the owning section. |
| `prd-to-issues` | Maps PRD requirements to dependency-ordered milestones and complete scored issues, with verified dependencies and an `## Execution` block (`Depends on`, `Runs after`, build model, effort, `plan first:`, review trigger). |
| `execution-plan-review` | Renders the execution table from the issues, takes revisions ("11 should be medium", "build 275 with luna on codex at max"), rejects cycles, and writes changes back. |
| `milestoneplan` | Read-only: renders a milestone's plan as one table, one row per issue. Missing fields show as *missing*. |
| `milestone-workflow` | Builds dependency tracks, presents the run plan for approval, then runs `milestone-pipeline`: validate, plan, build, review loops, in-session merges, and the release. An optional `targetBranch` points every stage at that branch. |

The `workflows/milestone-pipeline.js` dynamic workflow validates the dependency graph, runs unrelated tracks concurrently, and builds hard successors from verified predecessor heads. Re-running a partial milestone skips closed issues and resumes an open PR through `fix-pr-review-loop` only when its author is the invoking user or an `OWNER`, `MEMBER`, or `COLLABORATOR`; any other PR that closes an issue is listed as untrusted and is never checked out, looped, or merged. Reviews run through the repo's `@claude` Action by default (`reviewMode: 'github'`), as in-session subagents with `reviewMode: 'subagent'`, or on the `@codex` Action with `reviewBot: 'codex'`. No subagent merges: each LGTM PR pauses as `awaiting_merge` and the orchestrating session squash-merges it at green CI on the reviewed head; a remaining PR that conflicts after a merge is resolved in-session, where the complete diff from the reviewed head decides by behavior (`fix-pr-review` step 7 owns that decision): a prose-only resolution keeps the standing LGTM, and a behavior change or any doubt, including agent-executed Markdown such as a `SKILL.md`, needs a `@claude sonnet review` before merging, then resumes; when every issue merges, the orchestrator runs `sync-docs-release`. An operator-only `skipValidate` run arg skips the validate stage for issues already validated: a read-only evidence check must prove a trusted prior validation on an unchanged base and only trusted metadata edits since, and any issue that fails a check validates normally.

### Utility skills

| Skill | What it does |
|-------|--------------|
| `tldr` | Recaps the previous answer in ASD-STE100 (Simplified Technical English), aiming for under 25 words and never over 50. |
| `wans` | Answers "what are next steps?" in ASD-STE100 as a numbered list, each step marked `You:` or `Me:`. |
| `expo-app-initialize` | Manual only (`/expo-app-initialize <project-name>` in Claude Code, `$expo-app-initialize <project-name>` in Codex): scaffolds an Expo tabs app with expo-router, MMKV, dev-client, and expo-iap at their latest compatible versions using Bun, runs prebuild, and writes the project commands to `CLAUDE.md`. Claude Code (`disable-model-invocation`) and Codex (`agents/openai.yaml` implicit invocation off) keep it out of the model context until you invoke it. |

### Review bot prerequisite

The PR-review skills (`fix-pr-review` and every `-loop` variant) need an automated reviewer that answers `@claude review` comments with an `LGTM` / `Needs Updates` verdict and structured findings. Without one, the loop skills detect its absence and stop. This repo ships:

- **Claude bundle: [`templates/claude-workflow/`](./templates/claude-workflow/)**: the least-privilege setup with `@claude review` (read-only), `@claude ...` fix routes on trusted-author PRs, `@claude` issue implementation, and prompt files. See its [README](./templates/claude-workflow/README.md) for install and triggers.
- **Codex full bundle: [`templates/codex-workflow/`](./templates/codex-workflow/)**: the same routes driven by `openai/codex-action`. Needs `OPENAI_API_KEY`, your own GitHub App for the write routes, and the `CODEX_BOT_LOGIN` variable. See its [README](./templates/codex-workflow/README.md).
- **Codex minimal: [`templates/codex-review.yml`](./templates/codex-review.yml)**: review only; copy it into `.github/workflows/` and add `OPENAI_API_KEY`.

Claude and Codex are independent: separate workflows, concurrency groups, and secrets.

**The skills default to Claude.** They post `@codex` only when you select it: you say so, you pass `codex` to `/fix-pr-review`, a caller sets `reviewBot: 'codex'`, or the run started from an `@codex` comment. A cycle stays on the bot it picked.

**The reviewer follows the complexity band.** `@claude sonnet review` at C0 to C38, and `@claude review` at C39 or higher or with no score. `@claude review` is the standard review: it runs Opus 5.6 at high, the same reviewer as `@claude opus review effort:high`. A stamped `PR review:` trigger in an Execution block overrides the band, and it is the only route to a Fable review. Every reviewer above `@claude review` reviews one blocking cycle only; a blocking re-review steps down to `@claude review` and stays there. A pass that addressed only non-blocking items re-triggers `@claude sonnet review`. With Codex, C39 and higher collapse onto `@codex review` and the cheap tier is `@codex luna review`. `skills/fix-pr-review/rereview-routing.md` owns the ladder.

**External build harnesses.** An Execution block can stamp `Build model: <Name> (Codex CLI)` or `<Name> (Cursor CLI)`, with an optional model id, and `milestone-pipeline` then runs the build and every fix pass through the `cli-dispatch` shim under an Opus 5.6 driver. Codex runs in its `workspace-write` sandbox. Cursor has no sandbox, so a Cursor build holds the driver's full shell rights. The `cli-dispatch` snapshot diff reports every write, commit, or ref change in the repository and its worktrees; it cannot see a write outside the repository, an edit or a new file inside an ignored directory, an edit inside an existing ignored file, a push, or a GitHub write. The driver kills a run after 30 minutes with no output or at its hard cap (4 hours for a build, 2 hours for a fix pass or a validate pass). The driver never substitutes a Claude build. It reads the serving model from the Cursor stream, or from the Codex session log for a Codex run, and records `model unverified` when neither names one. `Validate model: <Name> (Codex CLI[, <model-id>])` runs the validate pass the same way, in a Codex permission profile that extends `:read-only` and allows network only to `api.github.com`: the Codex agent runs `validate-issue` itself with the issue number and reads the issue, comments, and linked pull requests with `gh`, while every file write fails. The snapshot diff cannot see a GitHub write, so the driver reads the issue before and after the pass, blocks with no retry on a title or body change, an edited or removed comment, or a new own-login comment, retries a failed pass only when no shim ran or that check proved the issue unchanged, and takes the read time from its own read. A GitHub write elsewhere stays invisible to every guard (`cli-dispatch` section 9).

Grab the Claude workflow directly:

```sh
mkdir -p .github/workflows && \
  curl -fsSL https://raw.githubusercontent.com/richkuo/rk-skills/main/templates/claude-workflow/workflows/claude.yml \
  -o .github/workflows/claude.yml
```

Then add the `CLAUDE_CODE_OAUTH_TOKEN` secret and install the Claude GitHub App. The workflow uses `self-hosted` runners; change `runs-on` and `runs_on` when you have none. See the bundle [Install](./templates/claude-workflow/README.md#install) and [Customization inputs](./templates/claude-workflow/README.md#customization-inputs) sections.

Also included:

- `CLAUDE.md`: the global instructions these skills are tuned for. `AGENTS.md` is a symlink to it.
- `commands/commit.md`: a `/commit` slash command. It refuses to commit on the default branch and ends each message with the attribution footer.
- `docs/contract-inventory.md`: the shared pipeline rules the loop and validate skills must carry.

## Install (from a clone)

`install.sh` symlinks every skill into `~/.claude/skills`, plus `CLAUDE.md`, the workflows, and the `/commit` command into `~/.claude`. When `~/.codex` exists, it also links the skills into `~/.codex/skills` and `AGENTS.md` into `~/.codex`. An existing file or folder at a target, such as your own `~/.claude/CLAUDE.md` or an edited skill folder, is moved to a free `.bak` name first; an existing symlink is replaced with no backup. When `~/.claude`, `~/.codex`, or one of their skills, agents, workflows, or commands folders resolves into a different rk-skills checkout (a folder symlink), it installs nothing and exits with an error, so that checkout is never changed; remove that folder link first, then run it again. When such a folder resolves into this same checkout, each target that already is its source is reported as already linked and left as is. Re-run after pulling.

```sh
./install.sh
```

## Install (with npx)

```sh
npx rk-skills
```

Copies the skills and workflow scripts into `~/.claude/`; add `--project` for the current repo's `.claude/`. Re-run to update. A skill or workflow already symlinked to this package is left as is, a symlink that points elsewhere is replaced (its target is not touched), an existing entry of the same kind (a real skill folder, a regular workflow file) is copied over in place, and any other entry in the way is moved to a free `.bak` name. When the skills, agents, or workflows folder itself resolves into a different rk-skills checkout (a whole-folder symlink), it installs nothing and exits with an error, so that checkout is never changed; remove that folder link first, then run it again. A skills or workflows folder path that holds a dangling symlink, or a symlink to a file, has that link removed (its target is not touched), and a regular file there is moved to a free `.bak` name, before the folder is created. It does not install `CLAUDE.md`, the `/commit` command, or anything into `~/.codex`.

## Install (as a plugin)

```
/plugin marketplace add richkuo/rk-skills
/plugin install rk-skills@rk-skills
```

The plugin auto-discovers `skills/`, the `/commit` command, and `workflows/`, and auto-updates; `CLAUDE.md` is a reference only. Plugin workflows are namespaced, so the milestone script runs as `rk-skills:milestone-pipeline`. Restart Claude Code, then trigger any skill by name, e.g. `/fableplan <task>`. To install one skill, copy its whole `skills/<name>/` directory into `~/.claude/skills/<name>/`: some skills keep support files beside `SKILL.md`.

## Tests

The Check skills workflow runs these checks on every pull request. Run them from a clone with Bun:

```sh
bun bin/check-skills.mjs                       # skill frontmatter and emoji check
bun tests/milestone-pipeline.integration.mjs   # milestone pipeline with supplied validation results
bun tests/guide-contract.integration.mjs       # agent guide contract steps; set RK_CLAUDE_BIN to also run the Claude Code permission cases
bun tests/validate-replay.integration.mjs      # validator replay runner with a stub CLI (needs a Linux container runtime)
bun tests/comment-authors.integration.mjs     # trusted comment author list that the Claude run workflow builds for push-capable routes
bun tests/served-model.integration.mjs        # cli-dispatch served-model script against fixture Codex session logs
```

### Validator replay

`tests/validate-replay.eval.mjs` runs the same fixture issues through two versions of the `validate-issue` skill and compares their step 8 verdicts. The corpus in `tests/fixtures/validate-replay/` has six cases: a refuted claim (update Yes), an accurate issue (update No), a goal that already holds (close as Completed), a refuted premise (close as Invalid), a central claim with no evidence (Validation blocked), and a shared-state proposal with incompatible lifetimes (Infeasible architecture, Contradicts consistency). Each case holds a small repository tree, `issue.json`, `timeline.json`, and an `expected.json` that explains the planted condition and gives the expected verdict, the named claim and finding statuses, and a grade and tolerance for each axis on the update form. A named claim finds its Claims line by `selectors`, which must all match. An optional `exclude` list drops a matching line only when another matching line stays, and an optional `prefer` list picks the line that states or cites the named claim when the lines that stay disagree. A named finding finds its status line in its `section` (Architecture or Proposal) the same way, with its own `selectors` and optional `exclude` and `prefer` lists, so a separate finding in the same section, such as a missing failure policy, does not hide the named one. Two Claims lines that both pass these lists with different statuses are reported as a conflict, because each claim is one statement and the result does not show which line states it. A named finding instead resolves to the most severe status of the lines that pass these lists: `Infeasible` over `Underspecified` over `Viable` in Architecture, and `Contradicts` over `Gaps` over `Consistent` in Proposal, because one violated dimension sets the status of the whole design. A fixture that expects a less severe status than the resolved one fails as a field mismatch, and a named finding with no matching status line fails the sample as a malformed verdict. Fixture validation refuses an `exclude` or `prefer` that is not a list, and any selector that is not a valid regular expression.

Each update verdict also gets an arithmetic check. The runner recomputes Capability, Volume, the score, and the plan signal from the five grades that the verdict line writes, with the `validate-issue` step 6 formula and the step 8 plan rule: plan is yes when the recomputed score or the fixture issue's `[C<score>]` title score is 75 or higher. A written value that differs from its recomputed value fails the sample as a parse failure of kind `score arithmetic`, and the failure names the field, the written value, and the recomputed value. A grade outside 0 to 4 fails the sample the same way. A verdict line with a missing grade gets only its missing-field failure.

Live run, opt-in and never in CI:

```sh
ANTHROPIC_API_KEY=... bun tests/validate-replay.eval.mjs --old main --new HEAD
bun tests/validate-replay.eval.mjs --old main --new-dir ../rk-skills-edit --runs 5 --case shared-state
```

- `--old <ref>` with `--new <ref>` or `--new-dir <path>`. Each ref resolves once to a commit in the checkout (or `--repo <path>`), and the runner archives its complete `skills/` tree plus each repository file that the `validate-issue` files link to. `--new-dir` takes a repository root or a skills folder and snapshots it before the first launch. A link that leaves the staged tree, a missing linked file, or a symlink out of the tree stops the run before launch.
- `--runs <n>` samples per case and side (default 3), `--model` (default `claude-opus-5-6`), `--effort` (default `high`), `--case <id>` (repeatable), `--timeout <seconds>` per sample (default 1800), `--jobs <n>` concurrent samples (default 1), and `--json <file>` for the full report with every sample.
- The report shows the staged ref or snapshot identity, the CLI version, the requested and observed model, each fixture's commit and input digests, run agreement, field differences between sides with their frequencies, and expectation mismatches per side. Exit status 1 means a launcher, isolation, policy, CLI, or parse failure, or a regression: an expected field that passed in every old run and failed in any new run. An expectation that both sides miss, and every other verdict difference, is reported without failing the run. Exit status 2 is a usage error.

**Supported setup.** A Linux container runtime through the `docker` client (`--docker <path>` picks another client): Docker Engine on Linux, as in CI, or Docker Desktop on macOS. The first run builds the `rk-validate-replay` image from `tests/validate-replay/image/`: a digest-pinned Debian base, Claude Code at a pinned version with a checked SHA-256, and Debian's current `git`, `curl`, `jq`, and `socat`. A changed image folder builds a new tag.

**Isolation.** Each sample runs in a fresh container as a non-root user with a read-only root filesystem, all capabilities dropped, `no-new-privileges`, and no network. The fixture checkout, the staged skill tree, and the prompt are read-only mounts, and the home and temporary folders are scratch space removed with the container. The runner inspects the created container and refuses to start the CLI when any of these settings differs, and the container entry repeats the checks before it starts the CLI. Claude Code runs with the read-only `fable-validate` permission flags from `skills/fable-dispatch/shim.md`, with one change, and with no user or project settings, hooks, or MCP servers. The change: the deny entry for every `gh api` call is replaced by deny entries for `gh api` writes (`-X`, `--method`, `-f`, `-F`, `--field`, `--raw-field`, `--input`, and `graphql`), because a deny entry wins over an allow entry and the prompt needs one exact `gh api` timeline read. The allow list names that one read, the permission mode refuses every command outside the allow list, and the fixture responder refuses every other `gh` request. The only `gh` in the container sends its exact arguments over a Unix socket to a host-side responder that serves the frozen repository lookup, issue read, and timeline read, and refuses and records every other request; it has no live fallback. A refused tool call, a refused `gh` or model request, a changed input digest, or a timeout fails the sample, and a timeout removes the container with every process in it. On Docker Desktop the container user also gets group 0, because Docker Desktop presents a mounted socket as root-owned with mode 0660.

**Authentication.** Set `ANTHROPIC_API_KEY`, or else `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`), in the host environment. The container gets only a placeholder value and a loopback model address that `socat` forwards over a Unix socket to a host broker. The broker accepts only `POST /v1/messages` and `/v1/messages/count_tokens`, replaces the placeholder with the real credential, forwards to the fixed upstream (`--model-upstream <url>`, default `https://api.anthropic.com`), and refuses redirects. The credential never enters the container, the report, or the logs.

## License

MIT, see [LICENSE](./LICENSE).
