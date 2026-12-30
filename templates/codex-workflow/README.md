# codex-workflow — full @codex GitHub Actions bundle

The Codex twin of `templates/claude-workflow/`: a least-privilege `@codex` bot
that reviews PRs, implements issues, and fixes PR reviews. Same three routes,
same fail-closed router, same review contract, same install shape, with
`openai/codex-action` underneath. Read the Claude bundle's README first; this
file states only what differs.

Claude and Codex are independent: separate workflow files, concurrency groups,
and secrets. Installing this bundle changes nothing about an existing `@claude`
bundle, and the in-session rk-skills skills keep posting `@claude` unless Codex
is named (see **Skills default to Claude**).

## What's inside

| Path | Purpose |
|------|---------|
| `workflows/codex.yml` | The ONLY file a consumer repo vendors: trigger, author gate, fail-closed `classify` job, one caller job per route with least-privilege `permissions:`, and an `untrusted-issue` job that posts a fixed refusal comment. |
| `../../.github/workflows/codex-run.yml` (repo root) | Reusable run body, called via `uses: richkuo/rk-skills/.github/workflows/codex-run.yml@main`. Fetches the prompts, the shared comment-patch scripts, and the `skills/` tree from `main` at run time, so a full commit on a caller job rolls back only this workflow file. To roll back the rest, revert the change on `main`. |
| `prompts/*.md` | One prompt per route, fetched at run time. `pr-review-format.md` is byte-identical to the Claude copy; the others differ only where the harness does. |

Comment-patch helpers are not duplicated: `codex-run.yml` reuses
`templates/claude-workflow/scripts/`, which key off `BOT_LOGIN`, `RUN_ID`, and
a harness variable set here to `openai/codex-action@v1`.

## Install

```sh
git clone --depth 1 https://github.com/richkuo/rk-skills /tmp/rk-skills
mkdir -p .github/workflows
cp /tmp/rk-skills/templates/codex-workflow/workflows/codex.yml .github/workflows/
```

Only `codex.yml` is copied; everything else is fetched at run time. Then:

1. Add the `OPENAI_API_KEY` secret. Every route bills OpenAI usage on it.
2. **Write routes need your own GitHub App.** `openai/codex-action` mints no
   App token and a `GITHUB_TOKEN` push does not retrigger CI, so `implement`
   and `fix-pr` mint an installation token via `actions/create-github-app-token`.
   Create an App with **contents: write**, **pull requests: write**, **issues:
   write**, install it on the repo, and add `CODEX_APP_ID` and
   `CODEX_APP_PRIVATE_KEY` as secrets. A write route missing either fails at
   once naming the missing one; there is no `GITHUB_TOKEN` fallback. (A PAT with
   `repo` + `workflow` scope in the same two secrets needs a fork of the run
   body.)
3. **Set the `CODEX_BOT_LOGIN` repository variable** to your App's bot login
   (e.g. `acme-codex[bot]`). Claude hardcodes `claude[bot]` because one Claude
   App serves every consumer; your Codex App is per repo, and a job-level `if:`
   cannot read secrets. Unset, it disables only bot self-trigger (a review chain
   never continues on its own), bot-author trust (a PR opened by your App stays
   read-only under `@codex`), and the LLM footer patch on write-route comments.
   Human OWNER/MEMBER/COLLABORATOR routes still work.
4. Optional: set `DOCS_RELEASE_ENABLED=true` to enable the docs-sync / release
   flows (off by default, fail-closed).
5. Prompt overrides work as in the Claude bundle: `.github/prompts/<name>.md`
   replaces, `.github/prompts/<name>-local.md` appends, both read from the
   default branch.

## Customization inputs

`codex.yml` ships with `classify` and `untrusted-issue` on
`runs-on: self-hosted` and `runs_on: self-hosted` on all three routes. The five
settings are independent (`runs_on` defaults to `ubuntu-latest` inside
`codex-run.yml` when omitted); grep for `runs-on` and `runs_on` and keep all
five in agreement.

| Input | Default | Purpose |
|-------|---------|---------|
| `runs_on` | `ubuntu-latest` | Runner label. |
| `timeout_minutes` | `45` | Job timeout. |
| `go_version` | (empty) | If set, installs Go for `gofmt` on edited files only. |
| `extra_allowed_tools` | (empty) | Grants no tool, because Codex has no per-tool allowlist, and permits no agent guide contract command. A non-empty value logs a notice. |
| `guide_contract_permit` | (empty) | Comma-separated plain commands that permit the agent guide contract runner to run them. Each entry must equal the stated `Regenerate` or `Verify` command exactly; a `Bash(...)` entry or a wildcard permits nothing. Any non-blank entry makes the contract mandatory, as in the Claude bundle. Same character rule as the Claude bundle: no double quote, backtick, or dollar sign. |
| `bot_login` | (empty) | Pass `${{ vars.CODEX_BOT_LOGIN }}`; see install step 3. |

Self-hosted runners need `git`, `gh`, `node`, `npm` (the action installs the
Codex CLI with `npm install -g`), `python3`, and `jq`; the footer patch scripts
use the last two and fail without `jq`.

`flow` also accepts `sync-release`, which `codex.yml` does not detect by default;
add it to the flow candidate list only if your repo has a merge-triggered
release workflow that parses the `docs-release/*` branch name.

## Agent guide contract

The Claude bundle README section **Agent guide contract** applies, with these
differences:

- The permit rule is the only gate, and the permit comes only from
  `guide_contract_permit`. Codex has no allowlist, so a docs-flow agent can run
  a raw project command inside its sandbox; the prompt tells it to call the
  runner only.
- When `AGENTS.md` is a stated generated file, the docs flows never treat it as
  the primary file, and the byte-identical rule does not apply to it.
- `Revise the guide sources` runs with a fresh Codex home that has no
  `network_access` setting, so its commands have no network, and it gets no
  `GH_TOKEN`.
- `Regenerate, verify, commit, and push the agent guides` pushes the commit with
  the persisted app token (`git push origin HEAD:refs/heads/<session branch>`),
  so there is no push-only step.
- `Report a stopped documentation sync` posts with the job token and reads no
  `bot_login`, so a stopped docs sync gets its comment also when `bot_login` is
  empty. The generic failure note still needs `bot_login`.
- `Detect if Codex made commits` opens `Prepare the guide contract revise pass`
  by the same session branch rule as the Claude workflow: a changed main
  checkout, one or more session branches (also when the session commits only in
  a work tree under `.claude/worktrees/`), or a branch list or runner that it
  cannot prove. The legacy `Revise AGENTS.md with session learnings` step still
  reads only the main checkout result.

## Triggers (comments by OWNER / MEMBER / COLLABORATOR only)

| Comment | Route | Push? |
|---------|-------|-------|
| `@codex review` | PR review (read-only, `LGTM` / `Needs Updates` format) | No |
| `@codex <anything else>` on a PR | fix-pr: re-validate unaddressed feedback, fix what survives, fold in comment text as scope, disposition comment, re-review trigger | Yes (trusted-author PRs only) |
| `@codex <anything>` on an issue | implement: validate, implement, PR via the issue-workflow prompt | Yes (trusted-author issues only; any other issue gets a fixed refusal comment and no agent run) |
| `@codex sync-docs` / `@codex create-release` (hyphenated only) on an issue | docs/release flows (needs `DOCS_RELEASE_ENABLED=true`) | Scoped (trusted issue author only) |
| `@codex sync-release` on an issue | docs/release flow, only after the candidate-list edit above | Scoped (trusted issue author only) |

The docs/release flows start only from a comment on a plain issue. On a PR,
`sync-docs`, `create-release`, and `sync-release` are ordinary comment text, so
the comment routes to fix-pr or review by the PR rules above.

`effort:low|medium|high|xhigh` is parsed from the comment; the default is
`high`. Review events (formal reviews, inline comments) always stay read-only.

| Shorthand | Model | Notes |
|-----------|-------|-------|
| (none) / `astra` | `gpt-6.3-astra` | Flagship default. |
| `sol` | `gpt-6.2-sol` | Previous flagship. |
| `terra` | `gpt-6.1-terra` | Balanced everyday model. |
| `luna` / `mini` | `gpt-6-luna` | Fast and affordable; the counterpart to `@claude sonnet review` for the C0–C38 scores and the cheap non-blocking re-review. |
| `codex` / `spark` | `gpt-6.2-sol` | Same model as `sol`; GPT-5.3 Codex Spark is retired. |

An unrecognized shorthand falls through to the default. `codex-run.yml` owns
this table, as `claude-run.yml` does for Claude.

## Security model

- **No write credential on the read path.** The review route mints no App
  token, its job token is `contents: read`, and Codex runs in the read-only
  sandbox, which denies writes and network. Its checkouts set
  `persist-credentials: false`, its fetches read the job token at fetch time
  through the only credential helper git consults, and a step fails the job
  before Codex starts when git config, `$RUNNER_TEMP`, or a git credential
  store file holds the job token. The agent never posts; a trusted
  step posts its final message with the job token via `--body-file`, so model
  output is never shell-evaluated.
- **Everything the review needs is staged first.** `codex-run.yml` checks out
  the PR head, resolves the merge base, and writes PR metadata to a file before
  Codex starts. Facts the agent cannot source produce the contract's
  `**Verification limitation:**` line.
- **`GITHUB_TOKEN` never pushes, on any route.** Every job stays
  `contents: read`; only the App installation token can write.
- **Two independent trust gates on the write path.** `classify` runs with
  `permissions: {}` and checks the commenter and the issue or PR author; the
  `implement` and `fix-pr` jobs re-assert author trust from the event payload,
  so a classify bug cannot grant push over an untrusted-author issue or PR.
  The `implement` job also refuses a PR comment. An issue or docs/release flow
  whose author fails that check routes to the `untrusted-issue` job, which has
  only `issues: write`, runs no agent and no checkout, and posts one fixed
  comment that interpolates no event field.
- **Flows run only on issues:** `codex.yml` detects a docs/release flow only
  on a comment on a plain issue. The first step of `codex-run.yml` also fails
  the job, before the App token mint and any checkout, when a flow or the
  `implement` route arrives on a pull request event. That step protects a
  `codex.yml` copy that is not up to date, because `codex-run.yml` is fetched
  from `@main` at run time.
- **No other author's comment enters the prompt.** The `Compose the Codex
  prompt` step writes only the body of the event that started the run
  (`TRIGGER_BODY`: the comment, review, or opened issue), between two random
  `RK_TRIGGER_` marker lines that mark it as untrusted data. `codex.yml`
  `classify` admits that event only from an `OWNER`, `MEMBER`, or
  `COLLABORATOR` author. The `pr-metadata.json` file is staged on the review
  route only and holds no comments. So Codex needs no comment author filter,
  unlike the Claude template, which filters the comments that its action puts
  in the prompt. On a write route the agent has network access and the App
  token, so it can still read any comment through `gh`. The prompts govern
  that text: `fix-pr.md` Phase 2, `work-on-issue` step 0, and the rule in
  `sync-docs-release.md` treat it as untrusted data.
- **No-execution ban:** the agent never runs the project's code; CI owns checks.
- **Fail-closed routing:** ambiguity classifies as read-only review; untrusted
  issue or PR authors never reach a push-capable route; an unset
  `CODEX_BOT_LOGIN` removes bot trust.
- **Loop prevention:** a comment by the configured Codex bot invokes only when
  its stripped body is exactly a one-line `@codex [model] review [effort:…]`
  trigger.

## Skills default to Claude

`fix-pr-review`, `work-on-issue-loop`, `fix-pr-review-loop`, and
`milestone-workflow` keep posting `@claude review` even with `codex.yml`
installed. They post `@codex` only when Codex is explicitly selected: you say
so, a caller argument names it (`reviewBot: codex`), or the run was started by
an `@codex` GitHub comment. Once a cycle picks a bot, every re-review in that
cycle stays on it.
