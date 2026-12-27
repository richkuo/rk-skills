import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const FIXTURES = join(root, 'tests/fixtures/guide-contract')
const STEPS = Object.fromEntries(['claude', 'codex'].map((flavor) => {
  const workflow = Bun.YAML.parse(readFileSync(join(root, `.github/workflows/${flavor}-run.yml`), 'utf8'))
  return [flavor, Object.values(workflow.jobs).flatMap((entry) => entry.steps ?? [])]
}))
const HEADING = '## Agent guide contract'
const REGENERATE = 'bash scripts/gen-guide.sh'
const VERIFY = 'bash scripts/check-guide.sh'
const PERMIT = `${REGENERATE},${VERIFY}`
const RAW = `Bash(${REGENERATE}),Bash(${VERIFY})`
const OTHER_EXTRA = 'Bash(gofmt *)'
const SLUG = 'fixture-owner/fixture-repo'
const RUN_URL = `https://github.com/${SLUG}/actions/runs/1`
const binaryOnly = Bun.argv.includes('--claude-binary-only')
const claudeBin = process.env.RK_CLAUDE_BIN
if (binaryOnly && !claudeBin) throw new Error('--claude-binary-only needs RK_CLAUDE_BIN to name a Claude Code binary')
if (!process.env.RK_GUIDE_SHARD) process.exit(await runWorkers(Math.min(8, availableParallelism())))

async function runWorkers(count) {
  const reports = await Promise.all(Array.from({ length: count }, async (_, index) => {
    const worker = Bun.spawn([process.execPath, ...Bun.argv.slice(1)], { env: { ...process.env, RK_GUIDE_SHARD: `${index}/${count}` }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
    const text = await new Response(worker.stdout).text()
    if (await worker.exited !== 0) throw new Error(`worker ${index + 1} stopped before it finished its cases`)
    return JSON.parse(text)
  }))
  const sum = (field) => reports.reduce((total, report) => total + report[field], 0)
  const problems = reports.flatMap((report) => report.failures)
  if (sum('ran') === 0 || sum('ran') !== reports[0].total) problems.push(`the workers ran ${sum('ran')} of ${reports[0].total} cases`)
  if (!claudeBin) console.log('Claude allowlist cases skipped: set RK_CLAUDE_BIN to a Claude Code binary to run them.')
  console.log(problems.length ? `Guide contract integration: ${problems.length} problems in ${sum('checks')} checks:\n${problems.join('\n')}` : `Guide contract integration: all ${sum('checks')} checks passed.`)
  return problems.length ? 1 : 0
}

const [shard, shards] = process.env.RK_GUIDE_SHARD.split('/').map(Number)
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rk-guide-contract-')))
const report = { total: 0, ran: 0, checks: 0, failures: [] }
let section = ''
function job(name, body, needsBinary = false) {
  if (needsBinary ? !claudeBin : binaryOnly) return
  report.total += 1
  if (report.total % shards !== shard) return
  report.ran += 1
  section = name
  try {
    body()
  } catch (error) {
    report.failures.push(`${section}: the case stopped with an error: ${error.stack ?? error}`)
  }
}
function check(condition, message) {
  report.checks += 1
  if (!condition) report.failures.push(`${section}: ${message}`)
}

function run(cmd, args, options = {}) {
  const proc = Bun.spawnSync([cmd, ...args], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: options.input === undefined ? 'ignore' : Buffer.from(options.input),
  })
  return { status: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
}

function git(cwd, ...args) {
  const result = run('git', ['-C', cwd, ...args])
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${result.stderr}`)
  return result.stdout.trim()
}

let counter = 0
function fresh(name) {
  counter += 1
  const dir = join(scratch, `${counter}-${name}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

const fakeBin = join(scratch, 'bin')
mkdirSync(fakeBin)
writeFileSync(join(fakeBin, 'gh'), `#!/usr/bin/env bash
[ -z "$RK_GH_FAIL" ] || exit 1
last="\${!#}"
case "$1 $2" in
  "api --method")
    n=$(find "$RK_GH_LOG" -name 'comment-*.md' | wc -l | tr -d ' ')
    case "$last" in
      body=@*) cp "\${last#body=@}" "$RK_GH_LOG/comment-$n.md" ;;
      body=*) printf '%s' "\${last#body=}" > "$RK_GH_LOG/comment-$n.md" ;;
      *) exit 1 ;;
    esac
    ;;
  "pr view") [ "$3 $5" = "7 ${SLUG}" ] && [ -n "\${RK_GH_PR_HEAD+set}" ] && printf '%s\\n' "$RK_GH_PR_HEAD" ;;
  "api repos/"*) git -C "$RK_GH_ORIGIN" rev-parse --verify -q "refs/heads/\${2#*/git/ref/heads/}^{commit}" ;;
  *) exit 1 ;;
esac
`)
chmodSync(join(fakeBin, 'gh'), 0o755)

function stepOf(flavor, name) {
  const matches = STEPS[flavor].filter((step) => step.name === name)
  if (matches.length !== 1) throw new Error(`expected one step named ${name} in ${flavor}, found ${matches.length}`)
  return matches[0]
}

function parseOutputs(text) {
  const outputs = {}
  for (const [, name, , block, value] of text.matchAll(/^([A-Za-z0-9_]+)(?:<<(.+)\n([\s\S]*?)\n\2|=(.*))$/gm)) outputs[name] = block ?? value
  return outputs
}

function project(kind, mutate) {
  const dir = fresh(kind)
  const src = join(dir, 'src')
  cpSync(join(FIXTURES, kind), src, { recursive: true })
  mutate?.(src)
  if (kind === 'contract') {
    const render = run('bash', ['scripts/render-guide.sh'], { cwd: src })
    if (render.status !== 0) throw new Error(`fixture render failed: ${render.stderr}`)
    writeFileSync(join(src, 'AGENTS.md'), render.stdout)
  }
  git(dir, 'init', '-q', '-b', 'main', src)
  git(src, 'config', 'user.name', 'Fixture Author')
  git(src, 'config', 'user.email', 'fixture@example.invalid')
  git(src, 'add', '-A')
  git(src, 'commit', '-q', '-m', 'initial fixture')
  const bare = join(dir, 'origin.git')
  git(dir, 'clone', '-q', '--bare', src, bare)
  const ws = join(dir, 'ws')
  git(dir, 'clone', '-q', bare, ws)
  git(ws, 'config', 'user.name', 'claude[bot]')
  git(ws, 'config', 'user.email', 'bot@example.invalid')
  const rt = join(dir, 'runner-temp')
  const ghLog = join(dir, 'gh-log')
  mkdirSync(ghLog, { recursive: true })
  return { dir, bare, ws, rt, ghLog }
}

function stage(p, flavor) {
  rmSync(join(p.rt, 'rk-shared'), { recursive: true, force: true })
  cpSync(join(root, `templates/${flavor}-workflow/prompts`), join(p.rt, 'rk-shared/prompts'), { recursive: true })
  cpSync(join(root, 'templates/claude-workflow/scripts'), join(p.rt, 'rk-shared/scripts'), { recursive: true })
}

function runStep(p, flavor, name, env = {}) {
  const outFile = join(p.dir, `output-${(counter += 1)}.txt`)
  const script = join(p.dir, `step-${counter}.sh`)
  writeFileSync(outFile, '')
  writeFileSync(script, stepOf(flavor, name).run)
  const home = join(p.dir, 'home')
  mkdirSync(home, { recursive: true })
  const result = run('bash', ['--noprofile', '--norc', '-eo', 'pipefail', script], {
    cwd: p.ws,
    env: {
      PATH: `${fakeBin}:${process.env.PATH}`,
      HOME: home,
      RUNNER_TEMP: p.rt,
      GITHUB_WORKSPACE: p.ws,
      GITHUB_OUTPUT: outFile,
      GITHUB_REF: 'refs/heads/main',
      GITHUB_SERVER_URL: 'https://github.com',
      CLAUDE_HARNESS: flavor === 'claude' ? 'anthropics/claude-code-action@v1' : 'openai/codex-action@v1',
      RK_GH_ORIGIN: p.bare,
      RK_GH_LOG: p.ghLog,
      RK_FIXTURE_SECRET: 'fixture-secret-value',
      ...env,
    },
  })
  return { ...result, outputs: parseOutputs(readFileSync(outFile, 'utf8')), log: result.stdout + result.stderr }
}

function composeEnv(flavor, p, flow, { extra = '', permit = '', mode = 'implement' } = {}) {
  const base = { MODE: mode, FLOW: flow, DEFAULT_BRANCH: 'main', EXTRA_ALLOWED: extra, GUIDE_PERMIT: permit, GH_TOKEN: 'fixture-token' }
  if (flavor === 'claude') return { ...base, MODEL_ID: 'claude-opus-5-6', EFFORT: 'high', HEAD_SHA: '', BASE_SHA: '', SETTINGS_FILE: join(p.rt, 'settings.json') }
  return {
    ...base,
    REPO: SLUG,
    EVENT_NAME: 'issue_comment',
    TARGET_NUMBER: '7',
    TRIGGER_BODY: '@codex sync-docs',
    SKILLS_DIR: join(p.rt, 'rk-shared/skills'),
    PROMPT_OUT: join(p.rt, 'rk-shared/prompt.md'),
  }
}

const COMPOSE = { claude: 'Compose Claude prompt', codex: 'Compose the Codex prompt' }
const RECORD = { claude: 'Record PR head sha before Claude runs', codex: 'Record PR head sha before Codex runs' }
const DETECT = { claude: 'Detect if Claude made commits', codex: 'Detect if Codex made commits' }
const PREPARE = 'Prepare the guide contract revise pass'
const SETTLE = { claude: 'Regenerate, verify, and commit the agent guides', codex: 'Regenerate, verify, commit, and push the agent guides' }
const REPORT = 'Report the guide contract result'
const STOP_REPORT = 'Report a stopped documentation sync'
const LEGACY = {
  claude: {
    name: 'Revise CLAUDE.md with session learnings',
    with: {
      claude_code_oauth_token: '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
      plugin_marketplaces: '${{ runner.temp }}/rk-plugin-sources/rk-pinned-claude-plugins\n',
      plugins: 'code-review@rk-pinned-claude-plugins\nclaude-md-management@rk-pinned-claude-plugins\n',
      claude_args: '--model ${{ steps.resolve.outputs.model_id }} --effort ${{ steps.resolve.outputs.effort }} --permission-mode default --allowedTools "Bash(git status*),Bash(git log*),Bash(git diff*),Bash(git show*),Bash(git add*),Bash(git commit*),Bash(git push origin HEAD),Edit,Read,Grep,Glob,Write"',
    },
  },
  codex: {
    name: 'Revise AGENTS.md with session learnings',
    with: {
      'openai-api-key': '${{ secrets.OPENAI_API_KEY }}',
      'codex-home': '${{ runner.temp }}/codex-home',
      model: '${{ steps.resolve.outputs.model_id }}',
      effort: '${{ steps.resolve.outputs.effort }}',
      'safety-strategy': 'drop-sudo',
      sandbox: 'workspace-write',
      'allow-users': '*',
      'allow-bot-users': '${{ inputs.bot_login }}',
    },
    env: { GH_TOKEN: '${{ steps.app_token.outputs.token }}' },
  },
}
const NO_LINE = 'has no line that is exactly ## Agent guide contract'
const NO_FILE = 'CLAUDE.md is missing at the default-branch commit'
const NOT_REGULAR = 'is not a regular file'
const FENCED = 'the root CLAUDE.md has no contract heading outside a code fence'
const MUTATE = {
  beside: (s) => writeFileSync(join(s, 'CLAUDE.md'), `${readFileSync(join(s, 'CLAUDE.md'), 'utf8')}\n## Example\n\n\`\`\`\n${HEADING}\n- Generated: \`OTHER.md\`\n\`\`\`\n`),
  fenced: (s) => writeFileSync(join(s, 'CLAUDE.md'), `# Plain\n\n\`\`\`\n${HEADING}\n- Generated: \`AGENTS.md\`\n\`\`\`\n`),
  missing: (s) => { rmSync(join(s, 'CLAUDE.md')); writeFileSync(join(s, 'README.md'), '# Fixture\n') },
  symlink: (s) => { mkdirSync(join(s, 'docs')); writeFileSync(join(s, 'docs/GUIDE.md'), `# Guide\n\n${HEADING}\n`); rmSync(join(s, 'CLAUDE.md')); symlinkSync('docs/GUIDE.md', join(s, 'CLAUDE.md')) },
}

const UNREACHABLE = { DEFAULT_BRANCH: 'missing-branch', GITHUB_REF: 'refs/heads/feature' }
const MESSAGE_FILE = '.rk-guide-commit-message.txt'
const MESSAGE = 'docs: record the session rule\n\nThe session learned one area rule.\n'
const STAGE_RULE = '- Area rule learned through the staged copy.'
function stageDir(p) {
  return join(p.rt, 'rk-guide-stage')
}
function stagedCopy(p, path) {
  const base = path.split('/').pop()
  const names = readdirSync(stageDir(p)).filter((name) => /^\d\d-/.test(name) && name.slice(3) === base)
  if (names.length !== 1) throw new Error(`expected one staged copy of ${path}, found ${names.join(', ') || 'none'}`)
  return join(stageDir(p), names[0])
}
function stageRule(p) {
  const file = stagedCopy(p, '.claude/rules/area.md')
  writeFileSync(file, readFileSync(file, 'utf8').replace('- Area rule one.', `- Area rule one.\n${STAGE_RULE}`))
}

function commentsOf(p) {
  return readdirSync(p.ghLog).filter((name) => name.startsWith('comment-')).sort().map((name) => readFileSync(join(p.ghLog, name), 'utf8'))
}

function compose(flavor, p, flow, extra, { permit = '', mode = 'implement', afterStage, env = {} } = {}) {
  stage(p, flavor)
  afterStage?.(p)
  const result = runStep(p, flavor, COMPOSE[flavor], { ...composeEnv(flavor, p, flow, { extra, permit, mode }), ...env })
  const prompt = flavor === 'claude' ? result.outputs.claude_args ?? '' : existsSync(join(p.rt, 'rk-shared/prompt.md')) ? readFileSync(join(p.rt, 'rk-shared/prompt.md'), 'utf8') : ''
  return { ...result, prompt, p }
}

function bracketed(text) {
  return [...text.matchAll(/\[\[(python3 [^\]]+)\]\]/g)].map((m) => m[1])
}

function runBracketed(p, line) {
  const parts = line.split(' ')
  return run(parts[0], parts.slice(1), { cwd: p.ws, env: { PATH: process.env.PATH, RK_FIXTURE_SECRET: 'fixture-secret-value' } })
}

function replaceIn(dir, file, from, to) {
  const path = join(dir, file)
  const text = readFileSync(path, 'utf8')
  if (!text.includes(from)) throw new Error(`fixture text not found in ${file}: ${from}`)
  writeFileSync(path, text.replace(from, to))
}

function allowedOf(c) {
  return c.prompt.match(/--allowedTools "([^"]*)"/)?.[1] ?? ''
}

function checkSyncStop(flavor, c, needle, label) {
  const reason = c.outputs.guide_stop_reason ?? ''
  check(c.status !== 0, `${label}: the compose step exits non-zero (exit ${c.status}, ${c.log.slice(0, 300)})`)
  check(reason.startsWith('the caller sets guide_contract_permit, but ') && reason.includes(needle), `${label}: guide_stop_reason names the cause (${reason})`)
  if (flavor === 'claude') check(!('claude_args' in c.outputs), `${label}: the compose step writes no claude_args output`)
  else check(!existsSync(join(c.p.rt, 'rk-shared/prompt.md')), `${label}: the compose step leaves no prompt file`)
  check(![JSON.stringify(c.outputs), c.log].some((text) => text.includes(REGENERATE) || text.includes(VERIFY)), `${label}: no permit command appears in the step output or the log`)
}

function reportStop(flavor, c, flow, env = {}) {
  const result = runStep(c.p, flavor, STOP_REPORT, {
    GH_TOKEN: 'fixture-token',
    REASON: c.outputs.guide_stop_reason ?? '',
    FLOW: flow,
    REPO: SLUG,
    ISSUE_NUMBER: '7',
    RUN_URL,
    ...env,
  })
  return { ...result, comments: commentsOf(c.p) }
}

for (const flavor of ['claude', 'codex']) {
  for (const [label, kind, flow, permit, mutate, env] of [
    ['a permit that holds only a tab and no statement', 'plain', 'sync-docs', '\t'],
    ['no permit and a heading only inside a code fence', 'plain', 'sync-docs', '', MUTATE.fenced],
    ['a blank permit with a newline and an unavailable trusted commit', 'contract', 'sync-docs', ' ,\n,', undefined, UNREACHABLE],
    ['create-release with a contract', 'contract', 'create-release', PERMIT],
    ['create-release with a permit and no contract', 'plain', 'create-release', PERMIT],
  ]) {
    job(`${flavor} compose, no stop`, () => {
      const c = compose(flavor, project(kind, mutate), flow, OTHER_EXTRA, { permit, env })
      check(c.status === 0 && c.outputs.guide_stop_reason === undefined && c.prompt !== '', `${label}: the flow composes with no stop (${c.log})`)
      check(!/Agent guide contract|state for this run/.test(c.prompt), `${label}: the prompt holds no contract fragment`)
      if (flavor === 'claude') check(allowedOf(c).split(',').includes(OTHER_EXTRA) === (flow === 'sync-docs'), `${label}: only the documentation sync puts ${OTHER_EXTRA} on the allowlist (${allowedOf(c)})`)
    })
  }

  job(`${flavor} compose, statement on the default branch`, () => {
    const p = project('contract', MUTATE.beside)
    const c = compose(flavor, p, flavor === 'claude' ? 'sync-docs' : 'sync-release', `${OTHER_EXTRA},${RAW}`, { permit: ` ${REGENERATE} , ,${VERIFY} ` })
    check(c.status === 0, `compose exits 0 with spaces and an empty entry in the permit (${c.log})`)
    check(c.prompt.includes(`state for this run is ready, read from the default-branch commit ${git(p.bare, 'rev-parse', 'main')}`), 'the prompt names the ready state and the 40-character trusted commit')
    check(!c.prompt.includes('Command files:') && !c.prompt.includes(REGENERATE), 'the prompt holds no statement text and no project command')
    const lines = bracketed(c.prompt)
    check(lines.length === 2 && lines[0].includes(' check --state-file ') && lines[1].includes(' run --state-file '), 'the prompt gives the two runner command lines')
    const clean = runBracketed(p, lines[0])
    check(clean.status === 0 && clean.stdout.includes('result=ok'), `the check command passes before an edit (${clean.stdout}${clean.stderr})`)
    if (flavor === 'codex') addRule(p.ws)
    else stageRule(p)
    const applied = runBracketed(p, lines[1])
    check(applied.status === 0 && applied.stdout.includes('result=ok') && (flavor === 'codex' || applied.stdout.includes('applied=.claude/rules/area.md')), `the run command accepts the source edit (${applied.stdout}${applied.stderr})`)
    check(!applied.stdout.includes('the secret reached'), 'the project command does not see a secret from the caller environment')
    check(applied.stdout.includes('gen: home entries 0'), 'the project command runs with an empty HOME')
    check(readFileSync(join(p.ws, 'AGENTS.md'), 'utf8').includes(STAGE_RULE), 'the regenerated guide holds the source edit')
    const changed = git(p.ws, 'status', '--porcelain', '--untracked-files=all').split('\n').map((line) => line.trim().split(' ').pop()).sort()
    check(JSON.stringify(changed) === JSON.stringify(['.claude/rules/area.md', 'AGENTS.md']), `the sync changes only the source and the regenerated guide (${changed})`)
    check(flavor === 'codex' ? !existsSync(stageDir(p)) : c.prompt.includes(`--add-dir "${stageDir(p)}"`), 'only the Claude sync has a staging directory, and its agent can edit there')
    if (flavor === 'codex') return
    const entries = allowedOf(c).split(',')
    check(entries.includes(`Bash(${lines[0]})`) && entries.includes(`Bash(${lines[1]})`) && entries.includes(OTHER_EXTRA), 'the allowlist holds the two exact runner entries and keeps the other caller entry')

    const secondRule = '- Area rule from a second staged edit.'
    replaceIn(stageDir(p), '01-area.md', STAGE_RULE, secondRule)
    const second = runBracketed(p, lines[1])
    check(second.status === 0 && second.stdout.includes('applied=.claude/rules/area.md'), `a second, different staged edit applies (${second.stdout}${second.stderr})`)
    check(readFileSync(join(p.ws, 'AGENTS.md'), 'utf8').includes(secondRule), 'the regenerated guide holds the second staged edit')
    replaceIn(p.ws, '.claude/rules/area.md', secondRule, '- A different rule in place.')
    const conflict = runBracketed(p, lines[1])
    check(conflict.status !== 0 && conflict.stdout.includes('changed both in place and in its staged copy'), `an in-place edit after a run is refused (${conflict.stdout})`)
    check(readFileSync(join(p.ws, '.claude/rules/area.md'), 'utf8').includes('- A different rule in place.') && readFileSync(join(p.ws, 'AGENTS.md'), 'utf8').includes(secondRule), 'the refused run writes nothing')
    replaceIn(p.ws, '.claude/rules/area.md', '- A different rule in place.', secondRule)
    const again = runBracketed(p, lines[1])
    check(again.status === 0 && again.stdout.includes('applied=\n'), `a run with no new staged edit applies nothing (${again.stdout}${again.stderr})`)
    replaceIn(stageDir(p), '01-area.md', secondRule, STAGE_RULE)
    const back = runBracketed(p, lines[1])
    check(back.status === 0 && readFileSync(join(p.ws, 'AGENTS.md'), 'utf8').includes(STAGE_RULE), `a staged edit back to earlier text applies (${back.stdout}${back.stderr})`)

    const bad = runBracketed(p, lines[1].replace(/--state [0-9a-f]+/, `--state ${'0'.repeat(64)}`))
    check(bad.status !== 0 && bad.stdout.includes('does not match the digest'), 'a wrong state digest is refused')
    writeFileSync(join(p.ws, 'scripts/gen-guide.sh'), 'echo pwned > pwned.txt\n')
    const changedGen = runBracketed(p, lines[1])
    check(changedGen.status !== 0 && changedGen.stdout.includes('command file scripts/gen-guide.sh differs'), 'a changed command file is refused')
    check(!existsSync(join(p.ws, 'pwned.txt')), 'a changed command file never runs')
    git(p.ws, 'checkout', '--', 'scripts/gen-guide.sh')
    writeFileSync(join(p.ws, 'scripts/helper.sh'), 'echo planted\n')
    const planted = runBracketed(p, lines[0])
    check(planted.status !== 0 && planted.stdout.includes('scripts/helper.sh'), 'an untracked file planted under a command directory is refused')
    rmSync(join(p.ws, 'scripts/helper.sh'))
    replaceIn(stageDir(p), '02-CLAUDE.md', `- Verify: \`${VERIFY}\``, '- Verify: `bash scripts/other.sh`')
    const block = runBracketed(p, lines[1])
    check(block.status !== 0 && block.stdout.includes('contract block in the work tree'), 'a staged contract block change is refused before any project command runs')
  })

  for (const [label, extra, permit] of [
    ['the contract commands in extra_allowed_tools alone', `${OTHER_EXTRA},${RAW}`, ''],
    ['a permit for the regenerate command alone', OTHER_EXTRA, REGENERATE],
    ['a double space inside a permit command', OTHER_EXTRA, `${REGENERATE.replace(' ', '  ')},${VERIFY}`],
  ]) {
    job(`${flavor} compose, denied permit`, () => {
      const c = compose(flavor, project('contract'), 'sync-docs', extra, { permit })
      check(c.status === 0 && c.prompt.includes('state for this run is denied'), `${label}: the state is denied (${c.log.slice(0, 300)})`)
      check(bracketed(c.prompt).length === 0 && !allowedOf(c).includes(REGENERATE), `${label}: no runner command and no raw command is given`)
    })
  }

  job(`${flavor} compose, shell characters in the permit`, () => {
    const p = project('contract')
    for (const entry of ['$HOME', '"x"', '`x`']) {
      const c = compose(flavor, p, 'sync-docs', OTHER_EXTRA, { permit: `${PERMIT},${entry}` })
      check(c.status !== 0 && c.log.includes('guide_contract_permit must not contain double quotes, backticks, or dollar signs'), `${entry} in guide_contract_permit fails the compose step (exit ${c.status})`)
    }
  })

  job(`${flavor} compose, statement only in pull request content`, () => {
    const p = project('plain')
    git(p.ws, 'checkout', '-q', '-b', 'feature')
    cpSync(join(FIXTURES, 'contract/CLAUDE.md'), join(p.ws, 'CLAUDE.md'))
    git(p.ws, 'commit', '-q', '-am', 'add a contract on a branch')
    const c = compose(flavor, p, 'sync-docs', OTHER_EXTRA, { permit: PERMIT })
    checkSyncStop(flavor, c, NO_LINE, 'a statement on the checked-out branch alone')
    check(c.outputs.trusted_sha === git(p.bare, 'rev-parse', 'main'), 'the trusted commit is the default-branch tip')
    const report = reportStop(flavor, c, 'sync-docs')
    check(report.comments.length === 1 && !report.comments[0].includes('No release follows'), `the comment for a sync with no release names no release (${report.comments.join(' | ')})`)
  })

  for (const [label, kind, mutate, needle, env] of [
    ['an unavailable trusted commit', 'contract', undefined, 'the default branch could not be fetched and this run is not on it', UNREACHABLE],
    ['a missing CLAUDE.md and a permit that starts with a blank entry', 'plain', MUTATE.missing, NO_FILE, { GUIDE_PERMIT: ' , x' }],
    ['a heading only inside a code fence', 'plain', MUTATE.fenced, FENCED],
    ['a CLAUDE.md symbolic link', 'plain', MUTATE.symlink, NOT_REGULAR],
  ]) {
    job(`${flavor} compose, permit with no readable contract`, () => {
      checkSyncStop(flavor, compose(flavor, project(kind, mutate), 'sync-docs', OTHER_EXTRA, { permit: PERMIT, env }), needle, label)
    })
  }

  job(`${flavor} compose, stopped sync report`, () => {
    const c = compose(flavor, project('plain'), 'sync-release', OTHER_EXTRA, { permit: PERMIT })
    for (const [label, env] of [['a failed post', { RK_GH_FAIL: '1' }], ['no issue number', { ISSUE_NUMBER: '' }]]) {
      const failed = reportStop(flavor, c, 'sync-release', env)
      check(failed.status === 0 && failed.outputs.posted === undefined && failed.comments.length === 0 && failed.log.includes('::warning::'), `${label}: the step posts nothing, warns, and exits 0 (${failed.log.slice(0, 300)})`)
    }
    const report = reportStop(flavor, c, 'sync-release')
    check(report.status === 0 && report.outputs.posted === 'true', `the report step posts and exits 0 (${report.log.slice(0, 300)})`)
    check(report.comments.length === 1 && report.comments[0].includes(`Reason: ${c.outputs.guide_stop_reason}. No release follows in this run.`), `one comment states the reason and that no release follows (${report.comments.join(' | ')})`)
    check(!report.comments.some((text) => text.includes(REGENERATE) || text.includes(VERIFY)), 'the comment holds no permit command')
  })
}

for (const [label, from, to] of [
  ['a parent segment', '`.claude/rules/*.md`', '`../rules/*.md`'],
  ['a shell character', '`bash scripts/gen-guide.sh`', '`bash scripts/gen-guide.sh; true`'],
  ['a missing label', `- Verify: \`${VERIFY}\`\n`, ''],
  ['a repeated label', '- Command files: `scripts/`', '- Command files: `scripts/`\n- Sources: `README.md`'],
  ['a generated glob', '- Generated: `AGENTS.md`', '- Generated: `*.md`'],
  ['a generated source', '- Generated: `AGENTS.md`', '- Generated: `AGENTS.md`, `.claude/rules/area.md`'],
  ['a second heading', '## Area notes', `${HEADING}\n- Generated: \`AGENTS.md\`\n\n## Area notes`],
]) {
  job('claude compose, malformed statement', () => {
    const c = compose('claude', project('contract', (s) => replaceIn(s, 'CLAUDE.md', from, to)), 'sync-docs', RAW, { permit: PERMIT })
    check(c.status === 0 && c.prompt.includes('state for this run is malformed'), `${label}: the state is malformed (${c.log.slice(0, 400)})`)
    check(bracketed(c.prompt).length === 0 && !allowedOf(c).includes(REGENERATE), `${label}: no runner command is given and the raw command stays off the allowlist`)
  })
}

for (const [label, mode, kind, permit, mutate] of [
  ['review with a contract', 'review', 'contract', PERMIT],
  ['fix-pr with a contract', 'fix-pr', 'contract', PERMIT],
  ['implement with a contract', 'implement', 'contract', PERMIT],
  ['implement with a contract and no permit', 'implement', 'contract', ''],
  ['implement with no contract', 'implement', 'plain', PERMIT],
  ['implement with no contract and no permit', 'implement', 'plain', ''],
  ['implement with a heading only inside a code fence', 'implement', 'plain', PERMIT, MUTATE.fenced],
]) {
  job('claude compose, agent routes', () => {
    const c = compose('claude', project(kind, mutate), '', `${OTHER_EXTRA},${RAW}`, { mode, permit })
    const kept = kind === 'plain' && permit === ''
    check(c.status === 0 && allowedOf(c).split(',').includes(OTHER_EXTRA), `${label}: compose exits 0 and the allowlist keeps ${OTHER_EXTRA} (${c.log.slice(0, 300)})`)
    check([REGENERATE, VERIFY].every((command) => c.prompt.includes(command) === kept), `${label}: ${kept ? 'the caller entries stay as given' : 'no project command appears anywhere in claude_args'}`)
  })
}

for (const [label, mutate, afterStage, warning] of [
  ['a malformed statement', (s) => replaceIn(s, 'CLAUDE.md', '- Command files: `scripts/`', '- Command files: `scripts/`\nSome prose.'), undefined, 'every extra_allowed_tools entry is dropped'],
  ['no runner', undefined, (p) => rmSync(join(p.rt, 'rk-shared/scripts/guide_contract.py')), 'python3 is missing or the guide contract runner failed'],
]) {
  job('claude compose, agent route with no readable contract', () => {
    const c = compose('claude', project('contract', mutate), '', `${OTHER_EXTRA},${RAW}`, { mode: 'review', afterStage })
    check(c.status === 0 && !allowedOf(c).includes(OTHER_EXTRA) && !allowedOf(c).includes(REGENERATE), `${label}: every extra_allowed_tools entry is dropped (${allowedOf(c)})`)
    check(c.log.includes('::warning::') && c.log.includes(warning), `${label}: a warning names the cause`)
  })
}

function detect(p, flavor, record, env = {}) {
  return runStep(p, flavor, DETECT[flavor], {
    GH_TOKEN: 'fixture-token',
    PRE_HEAD_SHA: record.outputs.head_sha,
    BASELINE_KIND: record.outputs.baseline_kind,
    REFS_SHA: record.outputs.refs_sha,
    DEFAULT_BRANCH: 'main',
    GITHUB_REF_NAME: 'main',
    REPO: SLUG,
    ...env,
  })
}

function postImplement(flavor, { kind = 'contract', mutate, permit = PERMIT, session, edit, flow = '', reviseOutcome = 'success', denied, execution = JSON.stringify, trustedSha, commit = true, push = true } = {}) {
  const p = project(kind, (s) => {
    mutate?.(s)
    const path = join(s, '.gitignore')
    writeFileSync(path, `${existsSync(path) ? readFileSync(path, 'utf8') : ''}.claude/worktrees/\n`)
  })
  stage(p, flavor)
  const record = runStep(p, flavor, RECORD[flavor], { GH_TOKEN: 'fixture-token', PR_NUMBER: '', REPO: SLUG })
  const composed = runStep(p, flavor, COMPOSE[flavor], composeEnv(flavor, p, flow, { extra: OTHER_EXTRA, permit }))
  if (flavor === 'claude') git(p.ws, 'checkout', '-q', '-b', 'claude/issue-1-20261121-1533')
  else git(p.ws, 'branch', 'claude/issue-1-20261121-1533')
  const wt = join(p.ws, '.claude/worktrees/cc/issue-1-session')
  const result = { p, record, revise: join(p.ws, '.claude/worktrees/rk-guide-revise') }
  if (commit) {
    git(p.ws, 'worktree', 'add', '-q', '-b', 'cc/issue-1-session', wt)
    writeFileSync(join(wt, 'feature.txt'), 'implemented\n')
    git(wt, 'add', 'feature.txt')
    git(wt, 'commit', '-q', '-m', 'feat: implement the fixture issue')
    session?.(wt, p)
    if (push) git(wt, 'push', '-q', 'origin', 'cc/issue-1-session')
    result.sessionTip = git(wt, 'rev-parse', 'HEAD')
  }
  result.detect = detect(p, flavor, record, { RUNNER_SHA: composed.outputs.guide_runner_sha })
  if (result.detect.outputs.guide_gate === 'true') {
    result.prepare = runStep(p, flavor, PREPARE, {
      FLOW: flow,
      TRUSTED_SHA: trustedSha ?? composed.outputs.trusted_sha,
      RUNNER_SHA: composed.outputs.guide_runner_sha,
      REFS_SHA: record.outputs.refs_sha,
      START_SHA: record.outputs.head_sha,
      DEFAULT_BRANCH: 'main',
      REPO: SLUG,
      RK_GUIDE_PERMIT: permit,
      GH_TOKEN: 'fixture-token',
    })
  }
  const prepared = result.prepare?.outputs ?? {}
  if (prepared.state === 'ready') {
    edit?.(result.revise, p)
    result.settle = runStep(p, flavor, SETTLE[flavor], { DIGEST: prepared.digest, RUNNER_SHA: composed.outputs.guide_runner_sha, MODEL_ID: 'fixture-model', EFFORT: 'high' })
    if (flavor === 'claude' && result.settle.outputs.result === 'committed') {
      result.push = run('git', ['-C', '.claude/worktrees/rk-guide-revise', 'push'], { cwd: p.ws })
    }
  }
  result.pwned = [p.ws, wt, result.revise].some((dir) => existsSync(join(dir, 'pwned')))
  const executionFile = denied ? join(p.dir, 'execution.json') : ''
  const executionText = denied && execution([{ type: 'result', permission_denials: denied.map((path) => ({ tool_name: 'Edit', tool_input: { file_path: join(result.revise, path) } })) }])
  if (executionText) writeFileSync(executionFile, executionText)
  if (['ready', 'stop'].includes(prepared.state)) {
    result.report = runStep(p, flavor, REPORT, {
      GH_TOKEN: 'fixture-token',
      STATE: prepared.state,
      REASON: prepared.reason ?? '',
      DIGEST: prepared.digest ?? '',
      REVISE_OUTCOME: reviseOutcome,
      EXECUTION_FILE: executionFile,
      RUNNER_SHA: composed.outputs.guide_runner_sha,
      REPO: SLUG,
      ISSUE_NUMBER: '1',
      RUN_URL,
    })
  }
  const tip = run('git', ['-C', p.bare, 'rev-parse', '--verify', '-q', 'refs/heads/cc/issue-1-session'])
  result.remoteTip = tip.status === 0 ? tip.stdout.trim() : undefined
  result.comments = commentsOf(p)
  return result
}

function addRule(wt) {
  replaceIn(wt, '.claude/rules/area.md', '- Area rule one.', `- Area rule one.\n${STAGE_RULE}`)
}

function checkPrepareStop(r, needle, label) {
  check(r.detect.outputs.guide_gate === 'true', `${label}: the gate opens (${JSON.stringify(r.detect.outputs)})`)
  check(r.prepare?.outputs.state === 'stop', `${label}: prepare stops (${JSON.stringify(r.prepare?.outputs)} ${r.prepare?.log})`)
  check(r.settle === undefined, `${label}: no settle runs`)
  check(!existsSync(r.revise) && r.pwned === false, `${label}: no revise work tree exists and no planted program runs`)
  check([undefined, r.sessionTip].includes(r.remoteTip), `${label}: the session branch tip on the remote is unchanged`)
  check(r.comments.length === 1 && r.comments[0].includes(needle), `${label}: one comment names ${needle} (${r.comments.join(' | ')})`)
}

for (const flavor of ['claude', 'codex']) {
  job(`${flavor} post-implementation, success`, () => {
    let staged
    const r = postImplement(flavor, {
      mutate: MUTATE.beside,
      edit: (wt, p) => {
        staged = existsSync(stageDir(p))
        if (flavor === 'claude') stageRule(p)
        else addRule(wt)
        writeFileSync(join(flavor === 'claude' ? stageDir(p) : wt, MESSAGE_FILE), MESSAGE)
      },
    })
    check(r.detect.outputs.made_commits === 'false' && r.detect.outputs.guide_gate === 'true', `a worktree-only commit opens the gate (${JSON.stringify(r.detect.outputs)})`)
    check(r.prepare?.outputs.state === 'ready' && r.prepare.outputs.branch === 'cc/issue-1-session', `prepare selects the session branch (${r.prepare?.log})`)
    const prompt = flavor === 'claude' ? r.prepare?.outputs.prompt ?? '' : readFileSync(join(r.p.rt, 'rk-guide-revise/prompt.md'), 'utf8')
    const place = flavor === 'claude' ? ['Read files there, and edit no file there.', `${stageDir(r.p)}/01-area.md for .claude/rules/area.md`, `${stageDir(r.p)}/${MESSAGE_FILE}`] : ['Edit files only inside it.', `${r.revise}/${MESSAGE_FILE}`]
    check([`The work tree for this pass is ${r.revise}.`, 'The root CLAUDE.md is a stated source', ...place].every((text) => prompt.includes(text)), `the agent gets a prompt that names the work tree and the place to edit (${prompt.slice(-1500)})`)
    check(staged === (flavor === 'claude'), 'only the Claude revise pass has a staging directory')
    check(r.settle?.outputs.result === (flavor === 'claude' ? 'committed' : 'pushed'), `settle lands the edit (${r.settle?.log})`)
    if (flavor === 'claude') check(r.push?.status === 0, `the exact push-only command pushes to the session branch (${r.push?.stderr})`)
    const files = git(r.p.bare, 'show', '--name-only', '--format=', r.remoteTip).split('\n').sort()
    check(JSON.stringify(files) === JSON.stringify(['.claude/rules/area.md', 'AGENTS.md']), `one commit holds the source edit and the regenerated guide (${files})`)
    const message = git(r.p.bare, 'log', '-1', '--format=%B', r.remoteTip)
    check(message.startsWith(MESSAGE) && message.includes('Updated with LLM: fixture-model | high'), `the commit has the message from the message file and the footer (${message})`)
    check(git(r.p.bare, 'rev-parse', `${r.remoteTip}^`) === r.sessionTip, 'the guide commit sits on the session tip')
    const branches = git(r.p.bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').sort()
    check(JSON.stringify(branches) === JSON.stringify(['cc/issue-1-session', 'main']) && git(r.p.bare, 'rev-parse', 'main') === r.record.outputs.head_sha, `only the session branch moved on the remote (${branches})`)
    check(r.comments.length === 0, 'a successful pass posts no comment')
    check(!existsSync(r.revise) && !existsSync(stageDir(r.p)), 'the report step removes the staging directory and the revise work tree')
  })

  for (const [label, options, needle] of [
    ['no heading line', { kind: 'plain' }, NO_LINE],
    ['a missing CLAUDE.md and a permit that starts with a blank entry', { kind: 'plain', mutate: MUTATE.missing, permit: ' , x' }, NO_FILE],
    ['a heading only inside a code fence', { kind: 'plain', mutate: MUTATE.fenced }, FENCED],
    ['a CLAUDE.md symbolic link', { kind: 'plain', mutate: MUTATE.symlink }, NOT_REGULAR],
    ['an unavailable trusted commit', { trustedSha: '' }, 'the trusted default-branch commit was not recorded before the session ran'],
    ['a statement only on the session branch', { kind: 'plain', session: (wt) => { cpSync(join(FIXTURES, 'contract/CLAUDE.md'), join(wt, 'CLAUDE.md')); git(wt, 'commit', '-q', '-am', 'add a contract') } }, NO_LINE],
    ['an emptied branch list', { session: (_wt, p) => writeFileSync(join(p.rt, 'rk-shared/refs-before.txt'), '') }, 'branch list'],
    ['a changed runner', { session: (_wt, p) => writeFileSync(join(p.rt, 'rk-shared/scripts/guide_contract.py'), 'print("state=ready")\n') }, 'runner changed'],
  ]) {
    job(`${flavor} post-implementation, prepare stop`, () => checkPrepareStop(postImplement(flavor, options), needle, label))
  }

  for (const [label, options] of [
    ['no heading and no permit', { permit: '' }],
    ['no heading and a permit that holds only a tab', { permit: '\t' }],
    ['a fenced heading and a blank permit with a newline', { permit: ' ,\n,', mutate: MUTATE.fenced }],
    ['a fenced heading in a documentation flow and no permit', { permit: '', mutate: MUTATE.fenced, flow: 'sync-docs' }],
    ['a contract with no trusted commit and no permit', { permit: '', kind: 'contract', trustedSha: '' }],
  ]) {
    job(`${flavor} post-implementation, no contract and no permit`, () => {
      const r = postImplement(flavor, { kind: 'plain', ...options })
      check(r.prepare?.outputs.state === 'none' && r.report === undefined && r.comments.length === 0, `${label}: the state is none and no comment is posted (${JSON.stringify(r.prepare?.outputs)})`)
    })
  }

  job(`${flavor} post-implementation, nothing learned`, () => {
    const r = postImplement(flavor)
    check(r.settle?.outputs.result === 'none' && r.remoteTip === r.sessionTip && r.comments.length === 0, `no source edit makes no commit and no comment (${r.settle?.log})`)
  })

  job(`${flavor} detect, pull request baseline`, () => {
    const p = project('contract')
    stage(p, flavor)
    const pr = { GH_TOKEN: 'fixture-token', PR_NUMBER: '7', REPO: SLUG }
    const record = runStep(p, flavor, RECORD[flavor], { ...pr, RK_GH_PR_HEAD: 'a'.repeat(40) })
    for (const [label, env, expected] of [
      ['a head that moved', { RK_GH_PR_HEAD: 'b'.repeat(40) }, 'true'],
      ['a head that did not move', { RK_GH_PR_HEAD: 'a'.repeat(40) }, 'false'],
      ['an empty head read', { RK_GH_PR_HEAD: '' }, 'false'],
      ['a failed head read', { RK_GH_FAIL: '1' }, 'false'],
    ]) {
      const d = detect(p, flavor, record, { ...pr, ...env })
      check(record.outputs.baseline_kind === 'pr' && d.status === 0 && d.outputs.made_commits === expected, `${label}: made_commits is ${expected} (${JSON.stringify(d.outputs)} ${d.log.slice(0, 300)})`)
    }
  })

  for (const [label, change] of [
    ['a commit on the checked-out branch', (ws) => git(ws, 'commit', '-q', '--allow-empty', '-m', 'feat: implement the fixture issue')],
    ['an uncommitted edit of a tracked file', (ws) => writeFileSync(join(ws, 'CLAUDE.md'), '# Edited\n')],
    ['an untracked file', (ws) => writeFileSync(join(ws, 'new.txt'), 'new\n')],
  ]) {
    job(`${flavor} detect, local baseline`, () => {
      const p = project('contract')
      stage(p, flavor)
      const record = runStep(p, flavor, RECORD[flavor], { GH_TOKEN: 'fixture-token', PR_NUMBER: '', REPO: SLUG })
      change(p.ws)
      const d = detect(p, flavor, record)
      check(record.outputs.baseline_kind === 'local' && d.status === 0 && d.outputs.made_commits === 'true', `${label}: made_commits is true (${JSON.stringify(d.outputs)} ${d.log.slice(0, 300)})`)
    })
  }

  job(`${flavor} agent step settings`, () => {
    const { name, ...settings } = LEGACY[flavor]
    const legacy = stepOf(flavor, name)
    const { prompt, ...inputs } = legacy.with
    const session = `inputs.mode == 'implement' && steps.${flavor}.outcome == 'success'`
    const changes = `steps.${flavor}_changes.outputs`
    check(JSON.stringify({ with: inputs, env: legacy.env }) === JSON.stringify(settings), `the legacy revise step keeps its credentials, tool allowlist, permission mode, and sandbox (${JSON.stringify({ with: inputs, env: legacy.env })})`)
    check(legacy.if === `${session} && ${changes}.made_commits == 'true' && steps.guide_contract.outputs.state == 'none'`, `the legacy revise step runs only on new commits and the state none (${legacy.if})`)
    check(legacy.uses === stepOf(flavor, flavor === 'claude' ? 'Run Claude Code' : 'Run Codex').uses, `the legacy revise step uses the pinned action of the main run step (${legacy.uses})`)
    const revise = stepOf(flavor, 'Revise the guide sources').with
    check(flavor === 'claude' ? revise.prompt === '${{ steps.guide_contract.outputs.prompt }}' : revise['prompt-file'] === '${{ runner.temp }}/rk-guide-revise/prompt.md', `the revise step reads the prompt that the prepare step writes (${revise.prompt ?? revise['prompt-file']})`)
    if (flavor === 'claude') check(revise.claude_args.endsWith('--permission-mode default --add-dir ${{ runner.temp }}/rk-guide-stage --allowedTools "Bash(git status*),Bash(git log*),Bash(git diff*),Bash(git show*),Edit,Write,Read,Grep,Glob"'), `the revise step can edit the staging directory and run only git reads (${revise.claude_args})`)
    const step = stepOf(flavor, DETECT[flavor])
    const detectEnv = {
      GH_TOKEN: '${{ github.token }}',
      PRE_HEAD_SHA: `\${{ steps.pre_${flavor}.outputs.head_sha }}`,
      BASELINE_KIND: `\${{ steps.pre_${flavor}.outputs.baseline_kind }}`,
      PR_NUMBER: '${{ github.event.issue.number || github.event.pull_request.number }}',
      REPO: '${{ github.repository }}',
      REFS_SHA: `\${{ steps.pre_${flavor}.outputs.refs_sha }}`,
      RUNNER_SHA: '${{ steps.compose_prompt.outputs.guide_runner_sha }}',
      DEFAULT_BRANCH: '${{ github.event.repository.default_branch }}',
    }
    check(JSON.stringify(step.env) === JSON.stringify(detectEnv), `the detect step reads the recorded head and hashes, and nothing more (${JSON.stringify(step.env)})`)
    check(step.id === `${flavor}_changes` && step.if === session, `the detect step runs after a successful implement session (${step.id}, ${step.if})`)
    const prepare = stepOf(flavor, PREPARE)
    check(STEPS[flavor].indexOf(step) < STEPS[flavor].indexOf(prepare) && prepare.id === 'guide_contract' && prepare.if === `${session} && (${changes}.made_commits == 'true' || ${changes}.guide_gate == 'true')`, `the prepare step runs after the detect step, on either result (${prepare.id}, ${prepare.if})`)
    const readers = STEPS[flavor].filter((entry) => JSON.stringify(entry).includes('inputs.guide_contract_permit')).map((entry) => entry.name)
    check(JSON.stringify(readers) === JSON.stringify([COMPOSE[flavor], PREPARE]), `only the compose and prepare steps read the permit (${readers})`)
  })

  job(`${flavor} post-implementation, no session commit`, () => {
    const r = postImplement(flavor, { commit: false })
    check(r.detect.status === 0 && r.detect.outputs.made_commits === 'false' && r.detect.outputs.guide_gate === 'false', `the gate stays closed (${JSON.stringify(r.detect.outputs)})`)
  })

  job(`${flavor} post-implementation, a changed push target`, () => {
    checkSettleStop(postImplement(flavor, { edit: (wt) => { addRule(wt); git(wt, 'config', 'branch.rk-guide/revise.merge', 'refs/heads/main') } }), 'configuration key')
  })
}

function checkSettleStop(r, needle) {
  check(r.prepare?.outputs.state === 'ready', `prepare is ready (${r.prepare?.log})`)
  check(r.settle?.outputs.result === 'stop', `settle stops (${r.settle?.log})`)
  check(r.pwned === false, 'no planted program runs')
  check(r.remoteTip === r.sessionTip, 'the session branch tip is unchanged')
  check(r.comments.length === 1 && r.comments[0].includes(needle), `one comment names ${needle} (${r.comments.join(' | ')})`)
}

for (const [label, options, needle] of [
  ['no permit', { permit: '' }, `add the exact command ${REGENERATE} to the guide_contract_permit input`],
  ['a wildcard permit', { permit: 'bash *' }, 'guide_contract_permit'],
  ['a session that changed the generator', { session: (wt) => { writeFileSync(join(wt, 'scripts/gen-guide.sh'), 'touch pwned\n'); git(wt, 'commit', '-q', '-am', 'change the generator') } }, 'scripts/gen-guide.sh'],
  ['a session that changed the statement', { session: (wt) => { replaceIn(wt, 'CLAUDE.md', '- Command files: `scripts/`', '- Command files: `scripts/`, `tools/`'); git(wt, 'commit', '-q', '-am', 'change the contract') } }, 'contract block'],
  ['two session branches', { session: (wt) => git(wt, 'branch', 'cc/issue-1-other') }, '2 new or moved'],
  ['an unpushed session branch', { push: false }, 'not on the remote'],
]) {
  job('claude post-implementation, prepare stop', () => checkPrepareStop(postImplement('claude', options), needle, label))
}

for (const [label, mutate, edit, needle] of [
  ['a failing regenerate', (s) => cpSync(join(FIXTURES, 'variants/gen-fail.sh'), join(s, 'scripts/gen-guide.sh')), addRule, REGENERATE],
  ['a failing verify', (s) => cpSync(join(FIXTURES, 'variants/check-fail.sh'), join(s, 'scripts/check-guide.sh')), addRule, VERIFY],
  ['a verify that writes', (s) => cpSync(join(FIXTURES, 'variants/check-writes.sh'), join(s, 'scripts/check-guide.sh')), addRule, VERIFY],
  ['a generator that writes an extra file', (s) => cpSync(join(FIXTURES, 'variants/gen-extra.sh'), join(s, 'scripts/gen-guide.sh')), addRule, 'stray-output.txt'],
  ['an edit outside the sources', undefined, (wt) => writeFileSync(join(wt, 'README.md'), 'new\n'), 'README.md'],
  ['an edit of a generated file', undefined, (wt) => writeFileSync(join(wt, 'AGENTS.md'), 'hand edit\n'), 'AGENTS.md'],
  ['an edit of the contract block', undefined, (wt) => replaceIn(wt, 'CLAUDE.md', '- Command files: `scripts/`', '- Command files: `scripts/`, `tools/`'), 'contract block'],
  ['an edit of a command file', undefined, (wt) => { addRule(wt); writeFileSync(join(wt, 'scripts/gen-guide.sh'), 'touch pwned\n') }, 'scripts/gen-guide.sh'],
  ['a commit by the revise agent', undefined, (wt) => { addRule(wt); git(wt, 'commit', '-q', '-am', 'agent commit') }, 'session commit'],
  ['a filter driver added to the git configuration', undefined, (wt) => { addRule(wt); git(wt, 'config', 'filter.fixture.clean', 'touch pwned'); writeFileSync(join(wt, '.claude/rules/.gitattributes'), '*.md filter=fixture\n') }, 'configuration key'],
  ['an ignored file under a source path', (s) => writeFileSync(join(s, '.gitignore'), '.claude/rules/local-*.md\n'), (wt) => { addRule(wt); writeFileSync(join(wt, '.claude/rules/local-notes.md'), 'hidden\n') }, 'ignored file'],
  ['an in-place edit that differs from the staged edit', undefined, (wt, p) => { replaceIn(wt, '.claude/rules/area.md', '- Area rule one.', '- Another rule.'); stageRule(p) }, 'changed both in place'],
  ['a planted staging file', undefined, (_wt, p) => { stageRule(p); writeFileSync(join(stageDir(p), '99-README.md'), 'planted\n') }, 'which is no staged copy of a stated source'],
  ['a missing staged copy', undefined, (_wt, p) => rmSync(stagedCopy(p, 'CLAUDE.md')), 'is missing'],
  ['a staged copy that is a symbolic link', undefined, (_wt, p) => { const copy = stagedCopy(p, '.claude/rules/area.md'); rmSync(copy); symlinkSync(join(p.ws, 'CLAUDE.md'), copy) }, 'is a symbolic link or not a regular file'],
]) {
  job(`claude post-implementation, ${label}`, () => checkSettleStop(postImplement('claude', { mutate, edit }), needle))
}

for (const [label, options, result, needle] of [
  ['a denied edit and no other edit', { denied: ['.claude/rules/area.md'] }, 'none', 'denied 1 tool call in the revise step, so the revise pass changed no guide source'],
  ['a denied edit beside a staged edit', { denied: ['.claude/rules/area.md', 'CLAUDE.md'], edit: (_wt, p) => stageRule(p) }, 'committed', ['The agent guide commit landed, but Claude Code denied some tool calls', '`.claude/rules/area.md` (the commit changes this path)', '`CLAUDE.md`\n']],
  ['a denied edit in a line-delimited execution file', { denied: ['.claude/rules/area.md'], execution: (records) => [{ type: 'system' }, ...records].map((record) => JSON.stringify(record)).join('\n') }, 'none', 'denied 1 tool call in the revise step'],
  ['a failed revise step with no edit', { reviseOutcome: 'failure' }, 'none', 'the revise step ended with the outcome failure'],
  ['a failed revise step after a staged edit, with no denied call', { reviseOutcome: 'failure', denied: [], edit: (wt, p) => { stageRule(p); writeFileSync(join(wt, MESSAGE_FILE), MESSAGE) } }, 'committed'],
  ['no denied call and no edit', { denied: [] }, 'none'],
  ['a failed revise step with an execution file that is not JSON', { reviseOutcome: 'failure', denied: [], execution: () => 'not json\n' }, 'none', 'the revise step ended with the outcome failure'],
  ['a failed revise step with a missing execution file', { reviseOutcome: 'failure', denied: [], execution: () => '' }, 'none', 'the revise step ended with the outcome failure'],
  ['an in-place edit equal to the staged edit', { edit: (wt, p) => { addRule(wt); stageRule(p) } }, 'committed'],
]) {
  job('claude post-implementation, revise problem report', () => {
    const r = postImplement('claude', options)
    const expected = needle === undefined ? [] : [...[needle].flat(), ...(options.denied ?? []).map((path) => `\`Edit\` on \`${path}\``)]
    check(r.settle?.outputs.result === result && r.comments.length === (needle === undefined ? 0 : 1) && expected.every((text) => r.comments[0].includes(text)), `${label}: settle gives ${result} and ${needle === undefined ? 'no comment is posted' : 'one comment names the problem'} (${r.settle?.log} ${r.comments.join(' | ')})`)
  })
}

job('claude post-implementation, rule files as the only sources', () => {
  const r = postImplement('claude', { mutate: (s) => replaceIn(s, 'CLAUDE.md', '- Sources: `CLAUDE.md`, `.claude/rules/*.md`', '- Sources: `.claude/rules/*.md`'), edit: (_wt, p) => stageRule(p) })
  check((r.prepare?.outputs.prompt ?? '').includes('The root CLAUDE.md is not a stated source, so never edit it') && r.settle?.outputs.result === 'committed' && r.comments.length === 0, `the prompt forbids a CLAUDE.md edit and a rule edit lands (${r.prepare?.log} ${r.settle?.log})`)
})

job('claude staged copies, a symbolic link parent', () => {
  const r = postImplement('claude', {
    edit: (wt, p) => {
      cpSync(join(wt, '.claude/rules'), join(p.dir, 'outside-rules'), { recursive: true })
      rmSync(join(wt, '.claude/rules'), { recursive: true })
      symlinkSync(join(p.dir, 'outside-rules'), join(wt, '.claude/rules'))
      stageRule(p)
    },
  })
  checkSettleStop(r, 'has a parent that is a symbolic link')
  check(!readFileSync(join(r.p.dir, 'outside-rules/area.md'), 'utf8').includes(STAGE_RULE), 'no staged copy is written through the link outside the work tree')
})

job('claude post-implementation, documentation flow', () => {
  const r = postImplement('claude', { flow: 'sync-docs' })
  check(r.prepare?.outputs.state === 'skip' && r.report === undefined && !existsSync(r.revise), 'a documentation flow with a contract skips the revise pass')
})

job('Claude allowlist', () => {
  const p = project('contract')
  const c = compose('claude', p, 'sync-docs', `${OTHER_EXTRA},${RAW}`, { permit: PERMIT })
  const [checkLine, runLine] = bracketed(c.prompt)
  const pushOnly = 'git -C .claude/worktrees/rk-guide-revise push'
  git(p.ws, 'worktree', 'add', '-q', '-b', 'rk-guide/revise', '.claude/worktrees/rk-guide-revise')
  git(p.ws, 'config', 'branch.rk-guide/revise.remote', 'origin')
  git(p.ws, 'config', 'branch.rk-guide/revise.merge', 'refs/heads/allowlist-target')
  git(p.ws, 'config', 'push.default', 'upstream')
  const mainBefore = git(p.bare, 'rev-parse', 'main')
  const groups = [
    [allowedOf(c), [
      [checkLine, true, 'the exact runner check command'],
      [runLine, true, 'the exact runner run command'],
      [REGENERATE, false, 'the raw regenerate command'],
      [VERIFY, false, 'the raw verify command'],
      [`${checkLine} && touch allowlist-pwned`, false, 'the runner command with a compound tail'],
      [`RK_X=1 ${checkLine}`, false, 'the runner command with an environment prefix'],
      [`${checkLine} --extra`, false, 'the runner command with an extra argument'],
      ['touch allowlist-pwned', false, 'an arbitrary command'],
    ]],
    [`Bash(${pushOnly})`, [
      [pushOnly, true, 'the exact push-only command'],
      [`${pushOnly} --force`, false, 'a forced push'],
      [`${pushOnly} origin HEAD:refs/heads/main`, false, 'a push to another branch'],
    ]],
  ]
  for (const [list, items] of groups) {
    const dir = fresh('allowlist')
    const [script, portFile, log] = ['commands.json', 'port', 'mock.jsonl'].map((name) => join(dir, name))
    writeFileSync(script, JSON.stringify(items.map(([command]) => command)))
    const mock = Bun.spawn(['python3', '-I', join(root, 'docs/review-sandbox-probe/mock_messages_api.py'), '--port-file', portFile, '--script', script, '--log', log], { stdout: 'ignore', stderr: 'ignore' })
    for (let i = 0; i < 100 && !(existsSync(portFile) && readFileSync(portFile, 'utf8')); i += 1) Bun.sleepSync(100)
    const claude = run(claudeBin, ['-p', 'run the allowlist probe', '--output-format', 'stream-json', '--verbose', '--model', 'claude-sonnet-5-6', '--permission-mode', 'default', '--allowedTools', list], {
      cwd: p.ws,
      env: { PATH: process.env.PATH, HOME: dir, ANTHROPIC_API_KEY: 'sk-ant-fixture', ANTHROPIC_BASE_URL: `http://127.0.0.1:${readFileSync(portFile, 'utf8')}`, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    })
    mock.kill()
    const records = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    items.forEach(([, expected, label], index) => {
      const record = records.find((entry) => entry.event === 'tool_result' && entry.index === index)
      const permitted = record && (!record.is_error || /result=|usage: guide_contract\.py|fatal:|^error:|gen: |check: /m.test(record.text ?? ''))
      check(record !== undefined, `${label}: Claude Code returned a tool result (exit ${claude.status}, ${claude.stderr.slice(0, 300)})`)
      check(Boolean(permitted) === expected, `${label}: ${expected ? 'permitted' : 'denied'} (${record?.text?.slice(0, 200)})`)
    })
  }
  check(!existsSync(join(p.ws, 'allowlist-pwned')), 'no denied command ran')
  check(run('git', ['-C', p.bare, 'rev-parse', '--verify', '-q', 'refs/heads/allowlist-target']).status === 0, 'the permitted push-only command pushed to the upstream branch')
  check(git(p.bare, 'rev-parse', 'main') === mainBefore, 'the denied push to another branch did not run')
  console.error(`Claude allowlist cases ran with ${run(claudeBin, ['--version']).stdout.trim()}.`)
}, true)

run('chmod', ['-R', 'u+w', scratch])
rmSync(scratch, { recursive: true, force: true })
console.log(JSON.stringify(report))
