import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { treeDigest } from './validate-replay/util.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const FIXTURES = join(root, 'tests/fixtures/guide-contract')
const WORKFLOWS = {
  claude: join(root, '.github/workflows/claude-run.yml'),
  codex: join(root, '.github/workflows/codex-run.yml'),
}
const HEADING = '## Agent guide contract'
const REGENERATE = 'bash scripts/gen-guide.sh'
const VERIFY = 'bash scripts/check-guide.sh'
const PERMIT = `${REGENERATE},${VERIFY}`
const RAW = `Bash(${REGENERATE}),Bash(${VERIFY})`
const OTHER_EXTRA = 'Bash(gofmt *)'
const SLUG = 'fixture-owner/fixture-repo'
const HARNESS = 'anthropics/claude-code-action@v1'
const MAX_WORKERS = 8
const BINARY_ONLY = '--claude-binary-only'
const argv = Bun.argv.slice(2)
const shared = argv[0] === '--worker' ? argv.splice(0, 2)[1] : undefined
const binaryOnly = argv.includes(BINARY_ONLY)
const claudeBin = process.env.RK_CLAUDE_BIN
if (argv.some((arg) => arg !== BINARY_ONLY)) {
  console.log(`Usage: bun tests/guide-contract.integration.mjs [${BINARY_ONLY}]`)
  process.exit(2)
}
if (binaryOnly && !claudeBin) {
  console.log(`${BINARY_ONLY} needs RK_CLAUDE_BIN to name a Claude Code binary.`)
  process.exit(2)
}
if (!shared) process.exit(await runWorkers())

async function runWorkers() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rk-guide-contract-')))
  for (const name of ['claims', 'templates', 'results']) mkdirSync(join(dir, name))
  const problems = []
  const workers = Array.from({ length: Math.min(MAX_WORKERS, availableParallelism()) }, () => Bun.spawn([process.execPath, fileURLToPath(import.meta.url), '--worker', dir, ...argv], { stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' }))
  const codes = await Promise.all(workers.map((worker) => worker.exited))
  codes.forEach((code, index) => {
    if (code !== 0) problems.push(`worker ${index + 1} exited with status ${code} before it finished its cases`)
  })
  const reports = readdirSync(join(dir, 'results')).map((name) => JSON.parse(readFileSync(join(dir, 'results', name), 'utf8')))
  const totals = new Set(reports.map((report) => report.total))
  const ran = reports.flatMap((report) => report.jobs).sort((a, b) => a.index - b.index)
  if (totals.size !== 1 || ran.length === 0 || ran.length !== [...totals][0] || ran.some((entry, index) => entry.index !== index)) problems.push(`the workers ran ${ran.length} of ${[...totals].join(' or ') || 'an unknown number of'} cases`)
  problems.push(...ran.flatMap((entry) => entry.failures))
  const checks = ran.reduce((total, entry) => total + entry.checks, 0)
  run('chmod', ['-R', 'u+w', dir])
  rmSync(dir, { recursive: true, force: true })
  if (!claudeBin) console.log('Claude allowlist cases skipped: set RK_CLAUDE_BIN to a Claude Code binary to run them.')
  if (problems.length) {
    console.log(`Guide contract integration: ${problems.length} problems in ${checks} checks:\n${problems.join('\n')}`)
    return 1
  }
  console.log(`Guide contract integration: all ${checks} checks passed.`)
  return 0
}

const scratch = join(shared, `worker-${process.pid}`)
mkdirSync(scratch)

let checks = 0
let failures = []
let section = ''
let total = 0
const ranJobs = []
function job(name, body, needsBinary = false) {
  if (needsBinary ? !claudeBin : binaryOnly) return
  const index = total
  total += 1
  try {
    mkdirSync(join(shared, 'claims', String(index)))
  } catch (error) {
    if (error.code === 'EEXIST') return
    throw error
  }
  section = name
  checks = 0
  failures = []
  try {
    body()
  } catch (error) {
    failures.push(`${section}: the case stopped with an error: ${error.stack ?? error}`)
  }
  ranJobs.push({ index, checks, failures })
}
function check(condition, message) {
  checks += 1
  if (!condition) failures.push(`${section}: ${message}`)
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
printf '%s\\n' "$*" >> "$RK_GH_LOG/argv.log"
if [ "$1" = pr ] && [ "$2" = view ] && [ -n "\${RK_GH_PR_HEAD+set}" ]; then
  printf '%s\\n' "$RK_GH_PR_HEAD"
  exit 0
fi
[ "$1" = api ] || exit 1
shift
path=""
field=""
while [ $# -gt 0 ]; do
  case "$1" in
    --method|--jq) shift 2 ;;
    -F|-f|--raw-field|--field) field="$2"; shift 2 ;;
    *) path="$1"; shift ;;
  esac
done
case "$path" in
  repos/*/git/ref/heads/*)
    git -C "$RK_GH_ORIGIN" rev-parse --verify -q "refs/heads/\${path#*/git/ref/heads/}^{commit}" || exit 1
    ;;
  repos/*/issues/*/comments)
    n=$(find "$RK_GH_LOG" -name 'comment-*.md' | wc -l | tr -d ' ')
    case "$field" in
      body=@*) cp "\${field#body=@}" "$RK_GH_LOG/comment-$n.md" ;;
      body=*) printf '%s' "\${field#body=}" > "$RK_GH_LOG/comment-$n.md" ;;
    esac
    echo '{}'
    ;;
  *) exit 1 ;;
esac
`)
chmodSync(join(fakeBin, 'gh'), 0o755)
const failBin = join(scratch, 'fail-bin')
mkdirSync(failBin)
writeFileSync(join(failBin, 'gh'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$RK_GH_LOG/argv.log"
exit 1
`)
chmodSync(join(failBin, 'gh'), 0o755)

const yamlCache = new Map()
function stepOf(flavor, name) {
  if (!yamlCache.has(flavor)) yamlCache.set(flavor, Bun.YAML.parse(readFileSync(WORKFLOWS[flavor], 'utf8')))
  const steps = Object.values(yamlCache.get(flavor).jobs).flatMap((job) => job.steps ?? [])
  const matches = steps.filter((step) => step.name === name)
  if (matches.length !== 1) throw new Error(`expected one step named ${name} in ${flavor}, found ${matches.length}`)
  return matches[0]
}

function stepIndex(flavor, name) {
  stepOf(flavor, name)
  const jobs = Object.values(yamlCache.get(flavor).jobs).filter((job) => (job.steps ?? []).some((step) => step.name === name))
  return jobs.length === 1 ? jobs[0].steps.findIndex((step) => step.name === name) : -1
}

function stepFile(flavor, name) {
  const file = join(scratch, `step-${(counter += 1)}.sh`)
  writeFileSync(file, stepOf(flavor, name).run)
  return file
}

function parseOutputs(text) {
  const outputs = {}
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const heredoc = line.match(/^([A-Za-z0-9_]+)<<(.+)$/)
    if (heredoc) {
      const body = []
      i += 1
      while (i < lines.length && lines[i] !== heredoc[2]) body.push(lines[(i += 1) - 1])
      outputs[heredoc[1]] = body.join('\n')
      continue
    }
    const eq = line.indexOf('=')
    if (eq > 0) outputs[line.slice(0, eq)] = line.slice(eq + 1)
  }
  return outputs
}

function project(kind, { mutate, layout } = {}) {
  const dir = fresh(kind)
  const src = join(dir, 'src')
  cpSync(join(FIXTURES, kind), src, { recursive: true })
  if (layout === 'symlink') symlinkSync('CLAUDE.md', join(src, 'AGENTS.md'))
  if (layout === 'hand-mirror') cpSync(join(src, 'CLAUDE.md'), join(src, 'AGENTS.md'))
  mutate?.(src)
  if (kind === 'contract') {
    const render = run('bash', ['scripts/render-guide.sh'], { cwd: src })
    if (render.status !== 0) throw new Error(`fixture render failed: ${render.stderr}`)
    writeFileSync(join(src, 'AGENTS.md'), render.stdout)
  }
  const template = join(shared, 'templates', treeDigest(src))
  if (!existsSync(template)) buildTemplate(src, template)
  const bare = join(dir, 'origin.git')
  const ws = join(dir, 'ws')
  cpSync(join(template, 'origin.git'), bare, { recursive: true, verbatimSymlinks: true })
  cpSync(join(template, 'ws'), ws, { recursive: true, verbatimSymlinks: true })
  git(ws, 'config', 'remote.origin.url', bare)
  git(ws, 'update-index', '-q', '--refresh')
  const rt = join(dir, 'runner-temp')
  const ghLog = join(dir, 'gh-log')
  mkdirSync(ghLog, { recursive: true })
  return { dir, bare, ws, rt, ghLog }
}

function buildTemplate(src, template) {
  const dir = fresh('template')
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
  for (const repo of [bare, join(ws, '.git')]) for (const name of readdirSync(join(repo, 'hooks'))) rmSync(join(repo, 'hooks', name))
  try {
    renameSync(dir, template)
  } catch (error) {
    if (!existsSync(template)) throw error
  }
}

function stage(p, flavor) {
  rmSync(join(p.rt, 'rk-shared'), { recursive: true, force: true })
  mkdirSync(join(p.rt, 'rk-shared'), { recursive: true })
  cpSync(join(root, `templates/${flavor}-workflow/prompts`), join(p.rt, 'rk-shared/prompts'), { recursive: true })
  cpSync(join(root, 'templates/claude-workflow/scripts'), join(p.rt, 'rk-shared/scripts'), { recursive: true })
  mkdirSync(join(p.rt, 'rk-shared/skills'), { recursive: true })
}

function runStep(p, flavor, name, env = {}) {
  const outFile = join(p.dir, `output-${(counter += 1)}.txt`)
  writeFileSync(outFile, '')
  const home = join(p.dir, 'home')
  mkdirSync(home, { recursive: true })
  const result = run('bash', ['--noprofile', '--norc', '-eo', 'pipefail', stepFile(flavor, name)], {
    cwd: p.ws,
    env: {
      PATH: `${fakeBin}:${process.env.PATH}`,
      HOME: home,
      RUNNER_TEMP: p.rt,
      GITHUB_WORKSPACE: p.ws,
      GITHUB_OUTPUT: outFile,
      GITHUB_REF: 'refs/heads/main',
      GITHUB_SERVER_URL: 'https://github.com',
      CLAUDE_HARNESS: flavor === 'claude' ? HARNESS : 'openai/codex-action@v1',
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
    PR_BASE_SHA: '',
    PR_HEAD_SHA: '',
    SKILLS_DIR: join(p.rt, 'rk-shared/skills'),
    PR_METADATA_FILE: join(p.rt, 'rk-shared/pr-metadata.json'),
    PROMPT_OUT: join(p.rt, 'rk-shared/prompt.md'),
    BOT_LOGIN: '',
  }
}

const COMPOSE = { claude: 'Compose Claude prompt', codex: 'Compose the Codex prompt' }
const RECORD = { claude: 'Record PR head sha before Claude runs', codex: 'Record PR head sha before Codex runs' }
const DETECT = { claude: 'Detect if Claude made commits', codex: 'Detect if Codex made commits' }
const ACTION_BRANCH = 'claude/issue-1-20261121-1533'
const PREPARE = 'Prepare the guide contract revise pass'
const SETTLE = { claude: 'Regenerate, verify, and commit the agent guides', codex: 'Regenerate, verify, commit, and push the agent guides' }
const REPORT = 'Report the guide contract result'
const REVISE_LEGACY = { claude: 'Revise CLAUDE.md with session learnings', codex: 'Revise AGENTS.md with session learnings' }
const STOP_REPORT = 'Report a stopped documentation sync'
const NOTE = { claude: 'Note workflow cancellation/failure on Claude comment', codex: 'Note workflow cancellation or failure on the Codex comment' }
const STOP_PREFIX = 'the caller sets guide_contract_permit, but '
const NO_LINE = 'has no line that is exactly ## Agent guide contract'
const NO_FILE = 'CLAUDE.md is missing at the default-branch commit'
const NOT_REGULAR = 'is not a regular file'
const FENCED = 'the root CLAUDE.md has no contract heading outside a code fence'
const UNREACHABLE = 'the default branch could not be fetched and this run is not on it'
const NOT_RECORDED = 'the trusted default-branch commit was not recorded before the session ran'
const BLANK_PERMITS = [['an empty permit', ''], ['spaces and commas', ' , ,'], ['a tab', '\t'], ['a newline', '\n']]
const OPT_IN_PERMITS = [['a Bash-wrapped wildcard', 'Bash(bash *)'], ['a wildcard', 'bash *'], ['Bash-wrapped commands', RAW], ['one entry after blank entries', ' , x']]
const fencedText = `# Plain\n\n\`\`\`\n${HEADING}\n- Generated: \`AGENTS.md\`\n\`\`\`\n`
const MUTATE = {
  fenced: (s) => writeFileSync(join(s, 'CLAUDE.md'), fencedText),
  missing: (s) => { rmSync(join(s, 'CLAUDE.md')); writeFileSync(join(s, 'README.md'), '# Fixture\n') },
  trailing: (s) => writeFileSync(join(s, 'CLAUDE.md'), `# Plain\n\n${HEADING} \n- Generated: \`AGENTS.md\`\n`),
  symlink: (s) => { mkdirSync(join(s, 'docs')); writeFileSync(join(s, 'docs/GUIDE.md'), `# Guide\n\n${HEADING}\n`); rmSync(join(s, 'CLAUDE.md')); symlinkSync('docs/GUIDE.md', join(s, 'CLAUDE.md')) },
  directory: (s) => { rmSync(join(s, 'CLAUDE.md')); mkdirSync(join(s, 'CLAUDE.md')); writeFileSync(join(s, 'CLAUDE.md/notes.md'), `${HEADING}\n`) },
}

function compose(flavor, p, flow, extra, { permit = '', mode = 'implement', afterStage, env = {} } = {}) {
  stage(p, flavor)
  afterStage?.(p)
  const result = runStep(p, flavor, COMPOSE[flavor], { ...composeEnv(flavor, p, flow, { extra, permit, mode }), ...env })
  const prompt = flavor === 'claude' ? result.outputs.claude_args ?? '' : existsSync(join(p.rt, 'rk-shared/prompt.md')) ? readFileSync(join(p.rt, 'rk-shared/prompt.md'), 'utf8') : ''
  return { ...result, prompt, dir: p.dir }
}

function runner(p, args, env = {}) {
  return run('python3', ['-I', join(p.rt, 'rk-guide/guide_contract.py'), ...args], { cwd: p.ws, env: { PATH: process.env.PATH, RK_FIXTURE_SECRET: 'fixture-secret-value', ...env } })
}

function bracketed(text) {
  return [...text.matchAll(/\[\[(python3 [^\]]+)\]\]/g)].map((m) => m[1])
}

function runBracketed(p, line) {
  if (!line) return { status: -1, stdout: 'no runner command was given', stderr: '' }
  const parts = line.split(' ')
  return run(parts[0], parts.slice(1), { cwd: p.ws, env: { PATH: process.env.PATH, RK_FIXTURE_SECRET: 'fixture-secret-value' } })
}

function replaceIn(dir, file, from, to) {
  const path = join(dir, file)
  const text = readFileSync(path, 'utf8')
  if (!text.includes(from)) throw new Error(`fixture text not found in ${file}: ${from}`)
  writeFileSync(path, text.replace(from, to))
}

function useVariant(name, target) {
  return (src) => cpSync(join(FIXTURES, 'variants', name), join(src, 'scripts', target))
}

function statusPaths(cwd) {
  return run('git', ['-C', cwd, 'status', '--porcelain', '--untracked-files=all']).stdout.split('\n').filter(Boolean).map((line) => line.slice(3)).sort()
}


function checkSyncStop(flavor, c, needle, label) {
  const reason = c.outputs.guide_stop_reason ?? ''
  check(c.status !== 0, `${label}: the compose step exits non-zero (exit ${c.status}, ${c.log.slice(0, 300)})`)
  check(reason.startsWith(STOP_PREFIX) && reason.includes(needle), `${label}: guide_stop_reason names the cause (${reason})`)
  check(c.log.includes(`::error::The documentation sync is stopped: ${reason}`), `${label}: the run log states the reason`)
  if (flavor === 'claude') check(!('claude_args' in c.outputs), `${label}: the compose step writes no claude_args output`)
  else check(!existsSync(join(c.dir, 'runner-temp/rk-shared/prompt.md')), `${label}: the compose step leaves no prompt file`)
  check(![JSON.stringify(c.outputs), c.log].some((text) => text.includes(REGENERATE) || text.includes(VERIFY)), `${label}: no permit command appears in the step output or the log`)
}

function reportStop(flavor, c, flow, env = {}) {
  const p = { dir: c.dir, ws: join(c.dir, 'ws'), rt: join(c.dir, 'runner-temp'), bare: join(c.dir, 'origin.git'), ghLog: join(c.dir, 'gh-log') }
  const result = runStep(p, flavor, STOP_REPORT, {
    GH_TOKEN: 'fixture-token',
    REASON: c.outputs.guide_stop_reason ?? '',
    FLOW: flow,
    REPO: SLUG,
    ISSUE_NUMBER: '7',
    RUN_URL: 'https://github.com/fixture-owner/fixture-repo/actions/runs/1',
    BOT_LOGIN: '',
    ...env,
  })
  const comments = readdirSync(p.ghLog).filter((name) => name.startsWith('comment-')).sort().map((name) => readFileSync(join(p.ghLog, name), 'utf8'))
  return { ...result, comments }
}

function checkReported(c, flow, report, label) {
  const reason = c.outputs.guide_stop_reason ?? ''
  check(report.status === 0 && report.outputs.posted === 'true', `${label}: the report step posts and exits 0 (${report.log.slice(0, 300)})`)
  check(report.comments.length === 1 && report.comments[0].includes(`**The ${flow} flow did not start.**`) && report.comments[0].includes(`Reason: ${reason}.`), `${label}: one comment states the reason (${report.comments.join(' | ')})`)
  check(report.comments.length === 1 && report.comments[0].includes('No release follows in this run.') === (flow === 'sync-release'), `${label}: the comment names the skipped release only for sync-release`)
  check(!report.comments.some((text) => text.includes(REGENERATE) || text.includes(VERIFY)), `${label}: the comment holds no permit command`)
}

function checkReviseStop(r, needle, label) {
  const reason = r.prepare.outputs.reason ?? ''
  check(r.prepare.outputs.state === 'stop', `${label}: prepare reports state=stop (${JSON.stringify(r.prepare.outputs)} ${r.prepare.log.slice(0, 300)})`)
  check(reason.startsWith(STOP_PREFIX) && reason.includes(needle) && reason.endsWith('so no guide revision runs'), `${label}: the stop reason names the cause (${reason})`)
  check(r.prepare.log.includes(`::notice::Agent guide contract revise pass: stop. ${reason}`), `${label}: the run log states the reason`)
  check(r.settle === undefined && !existsSync(r.revise), `${label}: no revise work tree exists and no settle runs`)
  check(r.remoteTip === r.sessionTip, `${label}: the implementation commit stays the session branch tip on the remote`)
  check(r.report?.status === 0 && r.comments.length === 1 && r.comments[0].includes(`Reason: ${reason}.`), `${label}: the report step posts one comment that states the reason (${r.comments.join(' | ')})`)
  check(![JSON.stringify(r.prepare.outputs), r.prepare.log, ...r.comments].some((text) => text.includes(REGENERATE) || text.includes(VERIFY)), `${label}: no permit command appears in the output, the log, or the comment`)
}

function checkReviseLegacy(r, label) {
  check(r.prepare.outputs.state === 'none' && r.report === undefined && r.comments.length === 0, `${label}: the state is none, so only the legacy revise step runs (${JSON.stringify(r.prepare.outputs)})`)
}

for (const flavor of ['claude', 'codex']) {
  for (const layout of ['symlink', 'hand-mirror']) {
    for (const flow of ['sync-docs', 'sync-release']) {
      job(`${flavor} compose, no statement`, () => {
        const now = compose(flavor, project('plain', { layout }), flow, `${OTHER_EXTRA},${RAW}`)
        check(now.status === 0, `${layout} ${flow}: compose exits 0 (${now.log})`)
        check(!now.prompt.includes('Agent guide contract'), `${layout} ${flow}: the prompt holds no contract fragment`)
        check(/^[0-9a-f]{40}$/.test(now.outputs.trusted_sha ?? ''), `${layout} ${flow}: compose records the trusted commit`)
      })
    }
  }

  job(`${flavor} compose, statement on the default branch`, () => {
    const p = project('contract')
    const c = compose(flavor, p, 'sync-docs', `${OTHER_EXTRA},${RAW}`, { permit: PERMIT })
    check(c.status === 0, `compose exits 0 (${c.log})`)
    check(c.prompt.includes('Agent guide contract.'), 'the prompt holds the contract fragment')
    check(c.prompt.includes(`state for this run is ready, read from the default-branch commit ${git(p.bare, 'rev-parse', 'main')}`), 'the prompt names the ready state and the 40-character trusted commit')
    check(!c.prompt.includes('Command files:') && !c.prompt.includes(REGENERATE), 'the prompt holds no statement text and no project command')
    const lines = bracketed(c.prompt)
    check(lines.length === 2 && lines[0].includes(' check --state-file ') && lines[1].includes(' run --state-file '), 'the prompt gives the two runner command lines')
    if (flavor === 'claude') {
      const allowed = c.prompt.match(/--allowedTools "([^"]*)"/)?.[1] ?? ''
      const entries = allowed.split(',')
      check(entries.includes(`Bash(${lines[0]})`) && entries.includes(`Bash(${lines[1]})`), 'the allowlist holds the two exact runner entries')
      check(!entries.includes(`Bash(${REGENERATE})`) && !entries.includes(`Bash(${VERIFY})`), 'the allowlist drops the raw project commands')
      check(entries.includes(OTHER_EXTRA), 'the allowlist keeps the other caller entries')
      check(!allowed.includes(REGENERATE) && !allowed.includes(VERIFY), 'the guide_contract_permit value is not on the allowlist')
      check(!/["`$]/.test(c.prompt.match(/--append-system-prompt "([^"]*)"/)?.[1] ?? '"'), 'the appended prompt holds no double quote, backtick, or dollar sign')
    }

    const check1 = runBracketed(p, lines[0])
    check(check1.status === 0 && check1.stdout.includes('result=ok'), `the runner check passes before any edit (${check1.stdout}${check1.stderr})`)
    replaceIn(p.ws, '.claude/rules/area.md', '- Area rule one.', '- Area rule one.\n- Area rule two from the sync.')
    const run1 = runBracketed(p, lines[1])
    check(run1.status === 0 && run1.stdout.includes('result=ok'), `the runner run passes (${run1.stdout}${run1.stderr})`)
    check(!run1.stdout.includes('the secret reached'), 'the project command does not see a secret from the caller environment')
    check(run1.stdout.includes('gen: home entries 0'), 'the project command runs with an empty HOME')
    check(JSON.stringify(statusPaths(p.ws)) === JSON.stringify(['.claude/rules/area.md', 'AGENTS.md']), `the sync leaves only the edited source and the regenerated guide (${statusPaths(p.ws)})`)
    check(readFileSync(join(p.ws, 'AGENTS.md'), 'utf8').includes('Area rule two from the sync.'), 'the regenerated guide holds the source edit')
    check(run('bash', [VERIFY.split(' ')[1]], { cwd: p.ws }).status === 0, 'the project verify command passes on the result')

    const tampered = lines[1].replace(/--state [0-9a-f]+/, `--state ${'0'.repeat(64)}`)
    const bad = runBracketed(p, tampered)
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
    replaceIn(p.ws, 'CLAUDE.md', `- Verify: \`${VERIFY}\``, '- Verify: `bash scripts/other.sh`')
    const block = runBracketed(p, lines[1])
    check(block.status !== 0 && block.stdout.includes('contract block in the work tree'), 'a changed contract block in the work tree is refused')
  })

  {
    const denial = `${flavor} compose, denied and malformed statements`
    job(denial, () => {
      const denied = compose(flavor, project('contract'), 'sync-docs', OTHER_EXTRA)
      check(denied.status === 0, 'compose exits 0 with no permit')
      check(denied.prompt.includes('state for this run is denied') && denied.prompt.includes(`add the exact command ${REGENERATE} to the guide_contract_permit input`), 'the prompt names the denied state and the missing permit command')
      check(bracketed(denied.prompt).length === 0, 'a denied state gives no runner command')
    })
    if (flavor === 'claude') {
      job(denial, () => {
        const extraOnly = compose(flavor, project('contract'), 'sync-docs', `${OTHER_EXTRA},${RAW}`)
        check(extraOnly.status === 0 && extraOnly.prompt.includes('state for this run is denied') && bracketed(extraOnly.prompt).length === 0, `the Bash entries in extra_allowed_tools with an empty guide_contract_permit give the denied state (${extraOnly.log.slice(0, 300)})`)
        check(!(extraOnly.prompt.match(/--allowedTools "([^"]*)"/)?.[1] ?? '').includes(REGENERATE), 'with the permit only in extra_allowed_tools the raw command stays off the allowlist')
      })
      job(denial, () => {
        const wildcard = compose(flavor, project('contract'), 'sync-docs', 'Bash(bash *)')
        check(wildcard.prompt.includes('state for this run is denied'), 'a wildcard entry does not permit a project command')
      })
    }
    for (const [label, permit] of [['a permit with one command', REGENERATE], ['a permit with a double space', `${REGENERATE.replace(' ', '  ')},${VERIFY}`]]) {
      job(denial, () => {
        const c = compose(flavor, project('contract'), 'sync-docs', OTHER_EXTRA, { permit })
        check(c.status === 0 && c.prompt.includes('state for this run is denied') && bracketed(c.prompt).length === 0, `${label} in guide_contract_permit does not permit a project command (${c.log.slice(0, 300)})`)
      })
    }
    job(denial, () => {
      const spaced = compose(flavor, project('contract'), 'sync-docs', OTHER_EXTRA, { permit: ` ${REGENERATE} , ,${VERIFY} ` })
      check(spaced.prompt.includes('state for this run is ready'), 'surrounding spaces and empty entries in guide_contract_permit are ignored')
    })
    for (const [label, bad] of [['a double quote', `${PERMIT},"x"`], ['a backtick', `${PERMIT},\`x\``], ['a dollar sign', `${PERMIT},$HOME`]]) {
      for (const flow of ['sync-docs', '']) {
        job(denial, () => {
          const c = compose(flavor, project('contract'), flow, OTHER_EXTRA, { permit: bad })
          check(c.status !== 0 && c.log.includes('guide_contract_permit must not contain double quotes, backticks, or dollar signs'), `${label} in guide_contract_permit fails the compose step (flow ${flow || 'none'}, exit ${c.status})`)
        })
      }
    }
    job(denial, () => {
      const releaseFlow = compose(flavor, project('contract'), 'create-release', `${OTHER_EXTRA},${RAW}`, { permit: PERMIT })
      check(!releaseFlow.prompt.includes('Agent guide contract'), 'the create-release flow reads no contract')
    })
    const malformed = [
      ['a missing label', (s) => replaceIn(s, 'CLAUDE.md', '- Verify: `bash scripts/check-guide.sh`\n', '')],
      ['a stray line', (s) => replaceIn(s, 'CLAUDE.md', '- Command files: `scripts/`', '- Command files: `scripts/`\nSome prose.')],
      ['a repeated label', (s) => replaceIn(s, 'CLAUDE.md', '- Command files: `scripts/`', '- Command files: `scripts/`\n- Sources: `README.md`')],
      ['a parent segment', (s) => replaceIn(s, 'CLAUDE.md', '`.claude/rules/*.md`', '`../rules/*.md`')],
      ['a shell character', (s) => replaceIn(s, 'CLAUDE.md', '`bash scripts/gen-guide.sh`', '`bash scripts/gen-guide.sh; true`')],
      ['a generated glob', (s) => replaceIn(s, 'CLAUDE.md', '- Generated: `AGENTS.md`', '- Generated: `*.md`')],
      ['a generated source', (s) => replaceIn(s, 'CLAUDE.md', '- Generated: `AGENTS.md`', '- Generated: `AGENTS.md`, `.claude/rules/area.md`')],
      ['a second heading', (s) => replaceIn(s, 'CLAUDE.md', '## Area notes', `${HEADING}\n- Generated: \`AGENTS.md\`\n\n## Area notes`)],
    ]
    for (const [label, mutate] of malformed) {
      job(denial, () => {
        const c = compose(flavor, project('contract', { mutate }), 'sync-docs', RAW, { permit: PERMIT })
        check(c.status === 0 && c.prompt.includes('state for this run is malformed'), `${label}: the state is malformed (${c.log.slice(0, 400)})`)
        check(bracketed(c.prompt).length === 0, `${label}: no runner command is given`)
        if (flavor === 'claude') check(!(c.prompt.match(/--allowedTools "([^"]*)"/)?.[1] ?? '').split(',').includes(`Bash(${REGENERATE})`), `${label}: the raw command stays off the allowlist`)
      })
    }
    for (const flow of ['sync-docs', 'sync-release']) {
      job(denial, () => {
        const fenced = compose(flavor, project('plain', { mutate: MUTATE.fenced }), flow, OTHER_EXTRA)
        check(fenced.status === 0 && !fenced.prompt.includes('state for this run') && !fenced.prompt.includes('runner check command'), `${flow}: a heading inside a code fence adds no fragment and no state sentence (${fenced.log.slice(0, 300)})`)
        if (flavor === 'claude') check((fenced.prompt.match(/--allowedTools "([^"]*)"/)?.[1] ?? '').split(',').includes(OTHER_EXTRA), `${flow}: a fenced heading keeps the caller entry ${OTHER_EXTRA}`)
      })
    }
    job(denial, () => {
      const both = compose(flavor, project('contract', { mutate: (s) => writeFileSync(join(s, 'CLAUDE.md'), `${readFileSync(join(s, 'CLAUDE.md'), 'utf8')}\n## Example\n\n\`\`\`\n${HEADING}\n- Generated: \`OTHER.md\`\n\`\`\`\n`) }), 'sync-docs', OTHER_EXTRA, { permit: PERMIT })
      check(both.status === 0 && both.prompt.includes('state for this run is ready') && bracketed(both.prompt).length === 2, `a fenced example beside a valid statement reads the statement outside the fence (${both.log.slice(0, 300)})`)
    })
  }

  job(`${flavor} compose, statement only in pull request content`, () => {
    const p = project('plain')
    git(p.ws, 'checkout', '-q', '-b', 'feature')
    cpSync(join(FIXTURES, 'contract/CLAUDE.md'), join(p.ws, 'CLAUDE.md'))
    git(p.ws, 'commit', '-q', '-am', 'add a contract on a branch')
    const legacy = compose(flavor, p, 'sync-docs', OTHER_EXTRA)
    check(legacy.status === 0 && !legacy.prompt.includes('Agent guide contract'), 'with no permit a statement on the checked-out branch alone is ignored')
    check(legacy.outputs.trusted_sha === git(p.bare, 'rev-parse', 'main'), 'with no permit the trusted commit is the default-branch tip')
    const c = compose(flavor, p, 'sync-docs', OTHER_EXTRA, { permit: PERMIT })
    checkSyncStop(flavor, c, NO_LINE, 'with a permit a statement on the checked-out branch alone')
    check(c.outputs.trusted_sha === git(p.bare, 'rev-parse', 'main'), 'with a permit the trusted commit is the default-branch tip')
  })

  job(`${flavor} compose, default branch unreachable`, () => {
    const unreachable = { DEFAULT_BRANCH: 'missing-branch', GITHUB_REF: 'refs/heads/feature' }
    const legacy = compose(flavor, project('contract'), 'sync-docs', OTHER_EXTRA, { env: unreachable })
    check(legacy.status === 0 && legacy.outputs.trusted_sha === '' && legacy.prompt !== '' && !legacy.prompt.includes('Agent guide contract'), 'with no permit, off the default branch with no fetch, the contract is not read')
    const c = compose(flavor, project('contract'), 'sync-docs', OTHER_EXTRA, { permit: PERMIT, env: unreachable })
    checkSyncStop(flavor, c, UNREACHABLE, 'with a permit, off the default branch with no fetch')
    check(c.outputs.trusted_sha === '', 'with a permit, off the default branch with no fetch, no trusted commit is recorded')
  })

  {
    const cases = [
      ['sync-docs', 'an unavailable trusted commit', 'contract', undefined, UNREACHABLE, { DEFAULT_BRANCH: 'missing-branch', GITHUB_REF: 'refs/heads/feature' }],
      ['sync-docs', 'no heading line', 'plain', undefined, NO_LINE],
      ['sync-docs', 'a missing CLAUDE.md', 'plain', MUTATE.missing, NO_FILE],
      ['sync-docs', 'a heading only inside a code fence', 'plain', MUTATE.fenced, FENCED],
      ['sync-docs', 'a heading with a trailing space', 'plain', MUTATE.trailing, NO_LINE],
      ['sync-docs', 'a CLAUDE.md symbolic link', 'plain', MUTATE.symlink, NOT_REGULAR],
      ['sync-docs', 'a CLAUDE.md directory', 'plain', MUTATE.directory, NOT_REGULAR],
      ['sync-release', 'no heading line', 'plain', undefined, NO_LINE],
    ]
    for (const [flow, label, kind, mutate, needle, env] of cases) {
      job(`${flavor} compose, permit with no readable contract`, () => {
        const c = compose(flavor, project(kind, { mutate }), flow, `${OTHER_EXTRA},${RAW}`, { permit: PERMIT, env })
        checkSyncStop(flavor, c, needle, `${flow}, ${label}`)
        if (needle !== UNREACHABLE) check(c.outputs.guide_stop_reason.includes(c.outputs.trusted_sha) && /^[0-9a-f]{40}$/.test(c.outputs.trusted_sha), `${flow}, ${label}: the reason names the trusted commit`)
        checkReported(c, flow, reportStop(flavor, c, flow), `${flow}, ${label}`)
      })
    }
  }

  job(`${flavor} compose, stopped sync report`, () => {
    const c = compose(flavor, project('plain'), 'sync-docs', OTHER_EXTRA, { permit: PERMIT })
    const failed = reportStop(flavor, c, 'sync-docs', { PATH: `${failBin}:${process.env.PATH}` })
    check(failed.status === 0 && failed.outputs.posted === undefined && failed.comments.length === 0, `a failed post writes no posted output and exits 0 (${failed.log.slice(0, 300)})`)
    check(failed.log.includes('::warning::The comment for the stopped documentation sync could not be posted.'), 'a failed post prints a warning')
    const noIssue = reportStop(flavor, c, 'sync-docs', { ISSUE_NUMBER: '' })
    check(noIssue.status === 0 && noIssue.outputs.posted === undefined && noIssue.comments.length === 0 && noIssue.log.includes('::warning::'), 'with no issue number the step posts nothing, writes no posted output, and warns')
  })

  for (const [label, permit] of BLANK_PERMITS) {
    for (const [fixture, mutate] of [['plain', undefined], ['fenced', MUTATE.fenced]]) {
      job(`${flavor} compose, opt-in rule`, () => {
        const now = compose(flavor, project('plain', { mutate }), 'sync-docs', OTHER_EXTRA, { permit })
        check(now.status === 0 && now.outputs.guide_stop_reason === undefined && now.prompt !== '', `${label}, ${fixture}: the sync composes with no stop (${now.log.slice(0, 300)})`)
      })
    }
  }
  for (const [label, permit] of OPT_IN_PERMITS) {
    job(`${flavor} compose, opt-in rule`, () => {
      checkSyncStop(flavor, compose(flavor, project('plain'), 'sync-docs', OTHER_EXTRA, { permit }), NO_LINE, `${label}, plain`)
    })
    job(`${flavor} compose, opt-in rule`, () => {
      checkSyncStop(flavor, compose(flavor, project('plain', { mutate: MUTATE.fenced }), 'sync-docs', OTHER_EXTRA, { permit }), FENCED, `${label}, fenced`)
    })
    job(`${flavor} compose, opt-in rule`, () => {
      const denied = compose(flavor, project('contract'), 'sync-docs', OTHER_EXTRA, { permit })
      check(denied.status === 0 && denied.prompt.includes('state for this run is denied') && bracketed(denied.prompt).length === 0, `${label}, contract: a readable contract gives the denied state (${denied.log.slice(0, 300)})`)
    })
  }

  for (const [label, mutate, permit, flow] of [
    ['create-release with a permit and no statement', undefined, PERMIT, 'create-release'],
    ['create-release with a permit and a fenced heading', MUTATE.fenced, PERMIT, 'create-release'],
    ['sync-docs with no permit and a missing CLAUDE.md', MUTATE.missing, '', 'sync-docs'],
  ]) {
    job(`${flavor} compose, no stop`, () => {
      const now = compose(flavor, project('plain', { mutate }), flow, `${OTHER_EXTRA},${RAW}`, { permit })
      check(now.status === 0 && now.prompt !== '' && now.outputs.guide_stop_reason === undefined, `${label}: the flow composes with no stop reason (${now.log.slice(0, 300)})`)
    })
  }
}

{
  const allowedOf = (c) => c.prompt.match(/--allowedTools "([^"]*)"/)?.[1] ?? ''
  for (const mode of ['review', 'fix-pr', 'fix-pr-review', 'implement']) {
    for (const permit of ['', PERMIT]) {
      job('claude compose, agent routes', () => {
        const label = `${mode}, ${permit ? 'with' : 'with no'} guide_contract_permit`
        const c = compose('claude', project('contract'), '', `${OTHER_EXTRA},${RAW}`, { mode, permit })
        const entries = allowedOf(c).split(',')
        check(c.status === 0 && entries.length > 1, `${label}: compose exits 0 (${c.log.slice(0, 300)})`)
        check(!entries.includes(`Bash(${REGENERATE})`) && !entries.includes(`Bash(${VERIFY})`), `${label}: the contract commands placed in extra_allowed_tools are off the allowlist`)
        check(entries.includes(OTHER_EXTRA), `${label}: the allowlist keeps ${OTHER_EXTRA}`)
        check(!c.prompt.includes(REGENERATE) && !c.prompt.includes(VERIFY), `${label}: no project command appears anywhere in claude_args`)
      })
    }
    job('claude compose, agent routes', () => {
      const malformed = compose('claude', project('contract', { mutate: (s) => replaceIn(s, 'CLAUDE.md', '- Command files: `scripts/`', '- Command files: `scripts/`\nSome prose.') }), '', `${OTHER_EXTRA},${RAW}`, { mode })
      check(malformed.status === 0 && !allowedOf(malformed).includes(OTHER_EXTRA) && !allowedOf(malformed).includes(REGENERATE), `${mode}: a malformed statement drops every extra_allowed_tools entry (${allowedOf(malformed)})`)
      check(malformed.log.includes('::warning::') && malformed.log.includes('every extra_allowed_tools entry is dropped'), `${mode}: a malformed statement prints a warning that names the drop`)
    })
    job('claude compose, agent routes', () => {
      const noRunner = compose('claude', project('contract'), '', `${OTHER_EXTRA},${RAW}`, { mode, afterStage: (p) => rmSync(join(p.rt, 'rk-shared/scripts/guide_contract.py')) })
      check(noRunner.status === 0 && !allowedOf(noRunner).includes(OTHER_EXTRA) && !allowedOf(noRunner).includes(REGENERATE), `${mode}: with no runner every extra_allowed_tools entry is dropped (${allowedOf(noRunner)})`)
      check(noRunner.log.includes('::warning::') && noRunner.log.includes('python3 is missing or the guide contract runner failed'), `${mode}: with no runner a warning names the cause`)
    })
    for (const [label, options] of [['no statement', {}], ['a fenced heading only', { mutate: MUTATE.fenced }]]) {
      job('claude compose, agent routes', () => {
        const now = compose('claude', project('plain', options), '', `${OTHER_EXTRA},${RAW}`, { mode })
        check(now.status === 0 && allowedOf(now).split(',').includes(OTHER_EXTRA) && allowedOf(now).split(',').includes(`Bash(${REGENERATE})`), `${mode}, ${label}: extra_allowed_tools stays as the caller gave it`)
      })
    }
  }
  for (const [kind, mode, flow] of [['contract', 'implement', 'sync-release'], ['contract', 'implement', 'create-release'], ['plain', 'review', ''], ['plain', 'fix-pr', ''], ['plain', 'fix-pr-review', ''], ['plain', 'implement', ''], ['plain', 'implement', 'create-release']]) {
    job('claude compose, agent routes', () => {
      const c = compose('claude', project(kind), flow, `${OTHER_EXTRA},${RAW}`, { mode, permit: PERMIT })
      const allowed = allowedOf(c)
      check(c.status === 0 && allowed !== '' && !allowed.includes(REGENERATE) && !allowed.includes(VERIFY), `${kind} ${mode} ${flow || 'no flow'}: the guide_contract_permit value and its Bash entries never reach --allowedTools (${allowed})`)
    })
  }
}

function postImplement(flavor, { kind = 'contract', mutate, permit = PERMIT, session, edit, flow = '', reviseOutcome = 'success', executionFile, trustedSha, ignore = false, actionBranch = false, commit = true, worktree = true, push = true, gate = false } = {}) {
  const fixtureMutate = ignore
    ? (s) => {
      mutate?.(s)
      const path = join(s, '.gitignore')
      writeFileSync(path, `${existsSync(path) ? readFileSync(path, 'utf8') : ''}.claude/worktrees/\n`)
    }
    : mutate
  const p = project(kind, { mutate: fixtureMutate })
  stage(p, flavor)
  const record = runStep(p, flavor, RECORD[flavor], { GH_TOKEN: 'fixture-token', PR_NUMBER: '', REPO: SLUG })
  const composed = runStep(p, flavor, COMPOSE[flavor], composeEnv(flavor, p, flow, { extra: OTHER_EXTRA, permit }))
  if (actionBranch) {
    if (flavor === 'claude') git(p.ws, 'checkout', '-q', '-b', ACTION_BRANCH)
    else git(p.ws, 'branch', ACTION_BRANCH)
  }
  const wt = join(p.ws, '.claude/worktrees/cc/issue-1-session')
  if (commit || worktree) git(p.ws, 'worktree', 'add', '-q', '-b', 'cc/issue-1-session', wt)
  if (commit) {
    writeFileSync(join(wt, 'feature.txt'), 'implemented\n')
    git(wt, 'add', 'feature.txt')
    git(wt, 'commit', '-q', '-m', 'feat: implement the fixture issue')
  }
  session?.(wt, p)
  if (commit && push) git(wt, 'push', '-q', 'origin', 'cc/issue-1-session')
  const sessionTip = existsSync(wt) ? git(wt, 'rev-parse', 'HEAD') : undefined
  let detect
  if (gate) {
    detect = runStep(p, flavor, DETECT[flavor], {
      GH_TOKEN: 'fixture-token',
      PRE_HEAD_SHA: record.outputs.head_sha,
      BASELINE_KIND: record.outputs.baseline_kind,
      PR_NUMBER: '',
      REPO: SLUG,
      REFS_SHA: record.outputs.refs_sha,
      RUNNER_SHA: composed.outputs.guide_runner_sha,
      DEFAULT_BRANCH: 'main',
      GITHUB_REF_NAME: 'main',
    })
  }
  const remoteTipOf = () => {
    const tip = run('git', ['-C', p.bare, 'rev-parse', '--verify', '-q', 'refs/heads/cc/issue-1-session'])
    return tip.status === 0 ? tip.stdout.trim() : undefined
  }
  const commentsOf = () => readdirSync(p.ghLog).filter((name) => name.startsWith('comment-')).sort().map((name) => readFileSync(join(p.ghLog, name), 'utf8'))
  if (gate && !(detect.outputs.made_commits === 'true' || detect.outputs.guide_gate === 'true')) {
    return { p, record, composed, detect, sessionTip, revise: join(p.ws, '.claude/worktrees/rk-guide-revise'), remoteTip: remoteTipOf(), comments: commentsOf() }
  }
  const env = {
    FLOW: flow,
    TRUSTED_SHA: trustedSha ?? composed.outputs.trusted_sha,
    RUNNER_SHA: composed.outputs.guide_runner_sha,
    REFS_SHA: record.outputs.refs_sha,
    START_SHA: record.outputs.head_sha,
    DEFAULT_BRANCH: 'main',
    REPO: SLUG,
    RK_GUIDE_PERMIT: permit,
    GH_TOKEN: 'fixture-token',
  }
  const prepare = runStep(p, flavor, PREPARE, env)
  const result = { p, record, composed, detect, prepare, sessionTip, revise: join(p.ws, '.claude/worktrees/rk-guide-revise') }
  if (prepare.outputs.state === 'ready') {
    edit?.(result.revise, p)
    result.settle = runStep(p, flavor, SETTLE[flavor], { DIGEST: prepare.outputs.digest, RUNNER_SHA: composed.outputs.guide_runner_sha, MODEL_ID: 'fixture-model', EFFORT: 'high' })
    result.pwned = existsSync(join(result.revise, 'pwned')) || existsSync(join(p.ws, 'pwned'))
    if (flavor === 'claude' && result.settle.outputs.result === 'committed') {
      result.push = run('git', ['-C', '.claude/worktrees/rk-guide-revise', 'push'], { cwd: p.ws })
    }
  }
  if (['ready', 'stop'].includes(prepare.outputs.state)) {
    result.report = runStep(p, flavor, REPORT, {
      GH_TOKEN: 'fixture-token',
      STATE: prepare.outputs.state,
      REASON: prepare.outputs.reason ?? '',
      DIGEST: prepare.outputs.digest ?? '',
      REVISE_OUTCOME: reviseOutcome,
      EXECUTION_FILE: executionFile?.(result) ?? '',
      RUNNER_SHA: composed.outputs.guide_runner_sha,
      REPO: SLUG,
      ISSUE_NUMBER: '1',
      RUN_URL: 'https://github.com/fixture-owner/fixture-repo/actions/runs/1',
    })
  }
  result.remoteTip = remoteTipOf()
  result.comments = commentsOf()
  return result
}

function addRule(revise) {
  replaceIn(revise, '.claude/rules/area.md', '- Area rule one.', '- Area rule one.\n- Area rule learned in the session.')
}

for (const flavor of ['claude', 'codex']) {
  job(`${flavor} post-implementation, success`, () => {
    const r = postImplement(flavor, { edit: (wt) => { addRule(wt); writeFileSync(join(wt, '.rk-guide-commit-message.txt'), 'docs: record the session rule\n\nThe session learned one area rule.\n') } })
    check(r.prepare.outputs.state === 'ready', `prepare is ready (${r.prepare.log})`)
    check(r.prepare.outputs.prompt === undefined || flavor === 'claude', 'only the Claude prepare step emits the prompt as an output')
    if (flavor === 'claude') check((r.prepare.outputs.prompt ?? '').includes('The work tree for this pass is'), 'the Claude prepare step emits the revise prompt')
    const settled = flavor === 'claude' ? 'committed' : 'pushed'
    check(r.settle?.outputs.result === settled, `settle reports ${settled} (${r.settle?.log})`)
    if (flavor === 'claude') check(r.push?.status === 0, `the exact push-only command pushes to the session branch (${r.push?.stderr})`)
    check(r.remoteTip !== r.sessionTip, 'the session branch on the remote moved')
    const files = git(r.p.bare, 'show', '--name-only', '--format=', r.remoteTip).split('\n').sort()
    check(JSON.stringify(files) === JSON.stringify(['.claude/rules/area.md', 'AGENTS.md']), `one commit holds the source edit and the regenerated guide (${files})`)
    check(git(r.p.bare, 'rev-parse', `${r.remoteTip}^`) === r.sessionTip, 'the guide commit sits on the session tip')
    const message = git(r.p.bare, 'log', '-1', '--format=%B', r.remoteTip)
    check(message.startsWith('docs: record the session rule') && message.includes('Updated with LLM: fixture-model | high'), `the commit uses the validated message and the footer (${message})`)
    const verify = fresh('verify-clone')
    git(verify, 'clone', '-q', '--branch', 'cc/issue-1-session', r.p.bare, 'c')
    check(run('bash', ['scripts/check-guide.sh'], { cwd: join(verify, 'c') }).status === 0, 'the project verify command passes on the pushed branch')
    check(r.comments.length === 0, 'a successful pass posts no comment')
    check(!existsSync(r.revise), 'the report step removes the revise work tree')
  })

  job(`${flavor} post-implementation, nothing learned`, () => {
    const r = postImplement(flavor, {})
    check(r.settle?.outputs.result === 'none' && r.remoteTip === r.sessionTip && r.comments.length === 0, 'no source edit makes no commit and no comment')
    const prompt = readFileSync(join(r.p.rt, 'rk-guide-revise/prompt.md'), 'utf8')
    check(prompt.includes('The root CLAUDE.md is a stated source, so the rule 3 fallback to CLAUDE.md applies.'), 'the revise prompt keeps the CLAUDE.md fallback when CLAUDE.md is a stated source')
    if (flavor === 'codex') {
      check(r.prepare.outputs.state === 'ready' && !existsSync(stageDir(r.p)), 'the Codex prepare step makes no staging directory')
      check(prompt.includes('Edit files only inside it.'), 'the Codex revise prompt keeps the in-place edit rule')
    }
  })
  job(`${flavor} post-implementation, nothing learned`, () => {
    const failed = postImplement(flavor, { reviseOutcome: 'failure' })
    check(failed.settle?.outputs.result === 'none' && failed.remoteTip === failed.sessionTip, 'a failed revise step with no edit makes no commit')
    check(failed.comments.length === 1 && failed.comments[0].includes('the revise step ended with the outcome failure'), `a failed revise step with no edit posts one comment that names the failed step (${failed.comments.join(' | ')})`)
  })
  job(`${flavor} post-implementation, nothing learned`, () => {
    const edited = postImplement(flavor, { reviseOutcome: 'failure', edit: addRule })
    check(['committed', 'pushed'].includes(edited.settle?.outputs.result) && edited.comments.length === 0, `a failed revise step that left a valid source edit still lands the commit with no comment (${edited.settle?.log})`)
  })

  const failing = [
    ['no permit', { permit: '' }, 'prepare', `add the exact command ${REGENERATE} to the guide_contract_permit input`],
    ['a wildcard permit', { permit: 'bash *' }, 'prepare', 'guide_contract_permit'],
    ['a Bash-wrapped permit', { permit: RAW }, 'prepare', 'guide_contract_permit'],
    ['a failing regenerate', { mutate: useVariant('gen-fail.sh', 'gen-guide.sh'), edit: addRule }, 'settle', REGENERATE],
    ['a failing verify', { mutate: useVariant('check-fail.sh', 'check-guide.sh'), edit: addRule }, 'settle', VERIFY],
    ['a verify that writes', { mutate: useVariant('check-writes.sh', 'check-guide.sh'), edit: addRule }, 'settle', VERIFY],
    ['a generator that writes an extra file', { mutate: useVariant('gen-extra.sh', 'gen-guide.sh'), edit: addRule }, 'settle', 'stray-output.txt'],
    ['an edit outside the sources', { edit: (wt) => writeFileSync(join(wt, 'README.md'), 'new\n') }, 'settle', 'README.md'],
    ['an edit of a generated file', { edit: (wt) => writeFileSync(join(wt, 'AGENTS.md'), 'hand edit\n') }, 'settle', 'AGENTS.md'],
    ['an edit of the contract block', { edit: (wt) => replaceIn(wt, 'CLAUDE.md', '- Command files: `scripts/`', '- Command files: `scripts/`, `tools/`') }, 'settle', 'contract block'],
    ['an edit of a command file', { edit: (wt) => { addRule(wt); writeFileSync(join(wt, 'scripts/gen-guide.sh'), 'touch pwned\n') } }, 'settle', 'scripts/gen-guide.sh'],
    ['a commit by the revise agent', { edit: (wt) => { addRule(wt); git(wt, 'commit', '-q', '-am', 'agent commit') } }, 'settle', 'session commit'],
    ['a session that changed the statement', { session: (wt) => { replaceIn(wt, 'CLAUDE.md', '- Command files: `scripts/`', '- Command files: `scripts/`, `tools/`'); git(wt, 'commit', '-q', '-am', 'change the contract') } }, 'prepare', 'contract block'],
    ['a filter driver added to the git configuration', { edit: (wt) => { addRule(wt); git(wt, 'config', 'filter.fixture.clean', 'touch pwned'); writeFileSync(join(wt, '.claude/rules/.gitattributes'), '*.md filter=fixture\n') } }, 'settle', 'configuration key'],
    ['a changed push target', { edit: (wt) => { addRule(wt); git(wt, 'config', 'branch.rk-guide/revise.merge', 'refs/heads/main') } }, 'settle', 'configuration key'],
    ['an ignored file under a source path', { mutate: (s) => writeFileSync(join(s, '.gitignore'), '.claude/rules/local-*.md\n'), edit: (wt) => { addRule(wt); writeFileSync(join(wt, '.claude/rules/local-notes.md'), 'hidden\n') } }, 'settle', 'ignored file'],
    ['an ignored file outside the sources', { mutate: (s) => writeFileSync(join(s, '.gitignore'), 'vendor/\n'), edit: (wt) => { addRule(wt); mkdirSync(join(wt, 'vendor'), { recursive: true }); writeFileSync(join(wt, 'vendor/planted.sh'), 'touch pwned\n') } }, 'settle', 'vendor/planted.sh'],
    ['an ignored file with no source edit', { mutate: (s) => writeFileSync(join(s, '.gitignore'), 'vendor/\n'), edit: (wt) => { mkdirSync(join(wt, 'vendor'), { recursive: true }); writeFileSync(join(wt, 'vendor/planted.sh'), 'touch pwned\n') } }, 'settle', 'vendor/planted.sh'],
  ]
  for (const [label, options, where, needle] of failing) {
    job(`${flavor} post-implementation, ${label}`, () => {
      const r = postImplement(flavor, options)
      if (where === 'prepare') {
        check(r.prepare.outputs.state === 'stop', `prepare stops (${JSON.stringify(r.prepare.outputs)} ${r.prepare.log})`)
        check(r.settle === undefined, 'no settle runs')
        check(!existsSync(join(r.p.ws, 'pwned')) && !existsSync(r.revise), 'the generator never runs and no revise work tree exists')
        check(!existsSync(join(r.p.ws, '.claude/worktrees/cc/issue-1-session/pwned')), 'the changed session generator never runs')
      } else {
        check(r.prepare.outputs.state === 'ready', `prepare is ready (${r.prepare.log})`)
        check(r.settle?.outputs.result === 'stop', `settle stops (${r.settle?.log})`)
        check(r.pwned === false, 'no planted program runs')
      }
      check(r.remoteTip === r.sessionTip, 'the session branch tip is unchanged')
      check(r.comments.length === 1 && r.comments[0].includes(needle), `one comment names ${needle} (${r.comments.join(' | ')})`)
      check(r.report?.status === 0, 'the report step exits 0')
    })
  }

  for (const layout of ['symlink', 'hand-mirror']) {
    const mutate = (s) => { if (layout === 'symlink') symlinkSync('CLAUDE.md', join(s, 'AGENTS.md')); else cpSync(join(s, 'CLAUDE.md'), join(s, 'AGENTS.md')) }
    job(`${flavor} post-implementation, no statement`, () => checkReviseLegacy(postImplement(flavor, { kind: 'plain', mutate, permit: '' }), `${layout}, no permit`))
    job(`${flavor} post-implementation, no statement`, () => checkReviseStop(postImplement(flavor, { kind: 'plain', mutate }), NO_LINE, `${layout}, a permit`))
  }
  for (const flow of ['sync-docs', 'sync-release']) {
    job(`${flavor} post-implementation, no statement`, () => {
      const r = postImplement(flavor, { flow })
      check(r.prepare.outputs.state === 'skip' && r.report === undefined && !existsSync(r.revise), `${flow}: a documentation flow with a contract skips the revise pass`)
    })
  }
  job(`${flavor} post-implementation, no statement`, () => {
    const fencedFlow = postImplement(flavor, { kind: 'plain', mutate: MUTATE.fenced, flow: 'sync-docs', permit: '' })
    check(fencedFlow.prepare.outputs.state === 'none' && fencedFlow.report === undefined, `with no permit a fenced heading with a documentation flow gives the state none, so the legacy revise step runs (${JSON.stringify(fencedFlow.prepare.outputs)})`)
  })
  job(`${flavor} post-implementation, no statement`, () => {
    checkReviseStop(postImplement(flavor, { kind: 'plain', mutate: MUTATE.fenced, flow: 'sync-docs' }), FENCED, 'a permit and a fenced heading with a documentation flow')
  })
  job(`${flavor} post-implementation, no statement`, () => {
    const fencedBeside = postImplement(flavor, { mutate: (s) => writeFileSync(join(s, 'CLAUDE.md'), `${readFileSync(join(s, 'CLAUDE.md'), 'utf8')}\n## Example\n\n\`\`\`\n${HEADING}\n- Generated: \`OTHER.md\`\n\`\`\`\n`) })
    check(fencedBeside.prepare.outputs.state === 'ready', `a fenced example beside a valid statement with no flow gives the state ready (${JSON.stringify(fencedBeside.prepare.outputs)})`)
  })
  job(`${flavor} post-implementation, no statement`, () => {
    const promptOf = (r) => readFileSync(join(r.p.rt, 'rk-guide-revise/prompt.md'), 'utf8')
    const rulesOnly = postImplement(flavor, { mutate: (s) => replaceIn(s, 'CLAUDE.md', '- Sources: `CLAUDE.md`, `.claude/rules/*.md`', '- Sources: `.claude/rules/*.md`'), edit: (wt) => writeFileSync(join(wt, '.claude/rules/area.md'), `${readFileSync(join(wt, '.claude/rules/area.md'), 'utf8')}- A learned area rule.\n`) })
    check(rulesOnly.prepare.outputs.state === 'ready' && promptOf(rulesOnly).includes('The root CLAUDE.md is not a stated source, so never edit it') && !promptOf(rulesOnly).includes('fallback to CLAUDE.md applies'), `with rule files as the only sources the revise prompt forbids a CLAUDE.md edit (${JSON.stringify(rulesOnly.prepare.outputs)})`)
    check(['committed', 'pushed'].includes(rulesOnly.settle?.outputs.result) && rulesOnly.comments.length === 0, `with rule files as the only sources a rule-file edit lands (${rulesOnly.settle?.log})`)
  })
  job(`${flavor} post-implementation, no statement`, () => {
    const p = project('plain')
    stage(p, flavor)
    const record = runStep(p, flavor, RECORD[flavor], { GH_TOKEN: 'x', PR_NUMBER: '', REPO: SLUG })
    const composed = runStep(p, flavor, COMPOSE[flavor], composeEnv(flavor, p, '', { extra: OTHER_EXTRA, permit: PERMIT }))
    git(p.ws, 'checkout', '-q', '-b', 'cc/issue-1-session')
    cpSync(join(FIXTURES, 'contract/CLAUDE.md'), join(p.ws, 'CLAUDE.md'))
    git(p.ws, 'commit', '-q', '-am', 'add a contract in the session')
    git(p.ws, 'push', '-q', 'origin', 'cc/issue-1-session')
    const prepareEnv = { FLOW: '', TRUSTED_SHA: composed.outputs.trusted_sha, RUNNER_SHA: composed.outputs.guide_runner_sha, REFS_SHA: record.outputs.refs_sha, DEFAULT_BRANCH: 'main', REPO: SLUG, RK_GUIDE_PERMIT: PERMIT, GH_TOKEN: 'x' }
    const legacy = runStep(p, flavor, PREPARE, { ...prepareEnv, RK_GUIDE_PERMIT: '' })
    check(legacy.outputs.state === 'none', 'with no permit a statement only on the session branch is ignored')
    const prepare = runStep(p, flavor, PREPARE, prepareEnv)
    check(prepare.outputs.state === 'stop' && (prepare.outputs.reason ?? '').startsWith(STOP_PREFIX) && (prepare.outputs.reason ?? '').includes(NO_LINE), `with a permit a statement only on the session branch stops the revise pass (${JSON.stringify(prepare.outputs)})`)
    check(!existsSync(join(p.ws, '.claude/worktrees/rk-guide-revise')), 'with a permit a statement only on the session branch makes no revise work tree')
  })

  {
    const cases = [
      ['no heading line', { kind: 'plain' }, NO_LINE],
      ['a missing CLAUDE.md', { kind: 'plain', mutate: MUTATE.missing }, NO_FILE],
      ['a heading only inside a code fence', { kind: 'plain', mutate: MUTATE.fenced }, FENCED],
      ['a heading with a trailing space', { kind: 'plain', mutate: MUTATE.trailing }, NO_LINE],
      ['a CLAUDE.md symbolic link', { kind: 'plain', mutate: MUTATE.symlink }, NOT_REGULAR],
      ['a CLAUDE.md directory', { kind: 'plain', mutate: MUTATE.directory }, NOT_REGULAR],
      ['an unavailable trusted commit', { kind: 'contract', trustedSha: '' }, NOT_RECORDED],
    ]
    for (const [label, options, needle] of cases) {
      job(`${flavor} post-implementation, permit with no readable contract`, () => checkReviseStop(postImplement(flavor, options), needle, label))
      job(`${flavor} post-implementation, permit with no readable contract`, () => checkReviseLegacy(postImplement(flavor, { ...options, permit: '' }), `${label}, no permit`))
    }
  }

  for (const [fixture, mutate, needle] of [['plain', undefined, NO_LINE], ['fenced', MUTATE.fenced, FENCED]]) {
    for (const [label, permit] of BLANK_PERMITS.filter(([, permit]) => permit !== '')) job(`${flavor} post-implementation, opt-in rule`, () => checkReviseLegacy(postImplement(flavor, { kind: 'plain', mutate, permit }), `${label}, ${fixture}`))
    for (const [label, permit] of OPT_IN_PERMITS) job(`${flavor} post-implementation, opt-in rule`, () => checkReviseStop(postImplement(flavor, { kind: 'plain', mutate, permit }), needle, `${label}, ${fixture}`))
  }

  job(`${flavor} stopped sync wiring`, () => {
    const reporter = stepOf(flavor, STOP_REPORT)
    const composeStep = stepOf(flavor, COMPOSE[flavor])
    const expectedIf = "always() && steps.compose_prompt.outputs.guide_stop_reason != ''" + (flavor === 'claude' ? " && steps.agent_home_cleanup.outcome != 'failure'" : '')
    check(composeStep.id === 'compose_prompt' && reporter.id === 'guide_stop_report', 'the compose and report steps have the ids that the conditions read')
    check(reporter.if === expectedIf, `the report step runs on a recorded stop reason (${reporter.if})`)
    check(reporter.env.REASON === '${{ steps.compose_prompt.outputs.guide_stop_reason }}' && reporter.env.GH_TOKEN === '${{ github.token }}', 'the report step reads the stop reason and posts with the job token')
    check(!/bot_login|BOT_LOGIN/.test(JSON.stringify(reporter)) && !reporter.run.includes('python3'), 'the report step reads no bot login and needs no python3')
    check(stepIndex(flavor, COMPOSE[flavor]) < stepIndex(flavor, STOP_REPORT) && stepIndex(flavor, STOP_REPORT) < stepIndex(flavor, NOTE[flavor]), 'the report step runs after the compose step and before the failure note')
    const note = stepOf(flavor, NOTE[flavor])
    const noteIf = flavor === 'claude'
      ? "always() && (cancelled() || failure()) && steps.agent_home_cleanup.outcome != 'failure' && steps.guide_stop_report.outputs.posted != 'true'"
      : "always() && (cancelled() || failure()) && env.BOT_LOGIN != '' && steps.guide_stop_report.outputs.posted != 'true'"
    check(note.if === noteIf, `the failure note runs on a cancel or failure and skips a posted stop comment (${note.if})`)
  })

  job(`${flavor} revise step wiring`, () => {
    const revise = stepOf(flavor, 'Revise the guide sources')
    const report = stepOf(flavor, REPORT)
    check(revise.id === 'guide_revise' && revise['continue-on-error'] === true, 'the revise step has the id that the report step reads')
    check(report.env.REVISE_OUTCOME === '${{ steps.guide_revise.outcome }}' && report.run.includes('--revise-outcome "$REVISE_OUTCOME"'), 'the report step passes the revise step outcome to the runner')
    if (flavor === 'claude') {
      const main = stepOf(flavor, 'Push the agent guide commit')
      check(revise.with.allowed_bots === 'claude' && main.with.allowed_bots === 'claude', 'both new action steps admit the claude bot actor')
    }
  })

  job(`${flavor} legacy revise step`, () => {
    const step = stepOf(flavor, REVISE_LEGACY[flavor])
    check(step.if === `inputs.mode == 'implement' && steps.${flavor}.outcome == 'success' && steps.${flavor}_changes.outputs.made_commits == 'true' && steps.guide_contract.outputs.state == 'none'`, `the legacy revise step runs only after a successful implement session that made commits, and only when the state is none (${step.if})`)
    check(step.uses === stepOf(flavor, flavor === 'claude' ? 'Run Claude Code' : 'Run Codex').uses, 'the legacy revise step uses the same pinned action as the main run step')
    const settings = flavor === 'claude'
      ? {
        with: {
          claude_code_oauth_token: '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
          plugin_marketplaces: '${{ runner.temp }}/rk-plugin-sources/rk-pinned-claude-plugins\n',
          plugins: 'code-review@rk-pinned-claude-plugins\nclaude-md-management@rk-pinned-claude-plugins\n',
          claude_args: '--model ${{ steps.resolve.outputs.model_id }} --effort ${{ steps.resolve.outputs.effort }} --permission-mode default --allowedTools "Bash(git status*),Bash(git log*),Bash(git diff*),Bash(git show*),Bash(git add*),Bash(git commit*),Bash(git push origin HEAD),Edit,Read,Grep,Glob,Write"',
        },
      }
      : {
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
      }
    const actual = { with: { ...step.with } }
    delete actual.with.prompt
    if (step.env !== undefined) actual.env = step.env
    check(JSON.stringify(actual) === JSON.stringify(settings), `the legacy revise step keeps its credentials, tool allowlist, permission mode, sandbox, and environment (${JSON.stringify(actual)})`)
  })

  {
    const gateRun = `${flavor} issue run gate`
    const W = { ignore: true, actionBranch: true, gate: true }
    const gateOf = (r) => JSON.stringify(r.detect.outputs)
    const reached = (r, label) => {
      check(r.prepare !== undefined, `${label}: the gate opens and the prepare step runs (${gateOf(r)} ${r.detect.log.slice(0, 300)})`)
      return r.prepare !== undefined
    }
    const legacyStarts = (r) => r.detect.outputs.made_commits === 'true' && r.prepare?.outputs.state === 'none'
    const commentCalls = (r) => (existsSync(join(r.p.ghLog, 'argv.log')) ? readFileSync(join(r.p.ghLog, 'argv.log'), 'utf8') : '').split('\n').filter((line) => line.includes('/comments')).length
    const remoteBranches = (r) => git(r.p.bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean).sort()

    job(gateRun, () => {
      const landed = postImplement(flavor, { ...W, edit: addRule })
      check(landed.detect.status === 0 && landed.detect.outputs.made_commits === 'false' && landed.detect.outputs.guide_gate === 'true', `a worktree-only commit opens the gate (${gateOf(landed)} ${landed.detect.log.slice(0, 300)})`)
      check(landed.prepare?.outputs.state === 'ready' && landed.prepare.outputs.branch === 'cc/issue-1-session', `prepare selects the session branch beside the unmoved action branch (${JSON.stringify(landed.prepare?.outputs)})`)
      const settled = flavor === 'claude' ? 'committed' : 'pushed'
      check(landed.settle?.outputs.result === settled, `with a source edit settle reports ${settled} (${landed.settle?.log})`)
      if (flavor === 'claude') check(landed.push?.status === 0, `the exact push-only command pushes to the session branch (${landed.push?.stderr})`)
      check(landed.remoteTip !== landed.sessionTip && git(landed.p.bare, 'rev-parse', `${landed.remoteTip}^`) === landed.sessionTip, 'the guide commit sits on the session tip on the remote')
      check(JSON.stringify(remoteBranches(landed)) === JSON.stringify(['cc/issue-1-session', 'main']) && git(landed.p.bare, 'rev-parse', 'main') === landed.record.outputs.head_sha, `only the session branch moved on the remote, and the action branch was never pushed (${remoteBranches(landed)})`)
      check(landed.comments.length === 0, 'a successful pass through the gate posts no comment')
    })

    for (const [label, options] of [['no session branch', { worktree: false }], ['a session work tree branch at the start commit', { worktree: true }]]) {
      job(gateRun, () => {
        const r = postImplement(flavor, { ...W, commit: false, ...options })
        check(r.detect.status === 0 && r.detect.outputs.made_commits === 'false' && r.detect.outputs.guide_gate === 'false', `${label}: a session with no commit leaves the gate closed (${gateOf(r)} ${r.detect.log.slice(0, 300)})`)
        check(r.prepare === undefined && r.comments.length === 0 && commentCalls(r) === 0, `${label}: no prepare step runs and no comment is posted`)
      })
    }

    for (const [label, hook] of [['an emptied branch list', (_wt, p) => writeFileSync(join(p.rt, 'rk-shared/refs-before.txt'), '')], ['a deleted branch list', (_wt, p) => rmSync(join(p.rt, 'rk-shared/refs-before.txt'))]]) {
      job(gateRun, () => {
        const r = postImplement(flavor, { ...W, session: hook })
        check(r.detect.status === 0 && r.detect.outputs.guide_gate === 'true', `${label}: the gate opens (${gateOf(r)})`)
        if (reached(r, label)) {
          const reason = r.prepare.outputs.reason ?? ''
          check(r.prepare.outputs.state === 'stop' && reason.includes('branch list'), `${label}: prepare stops with the branch list reason (${JSON.stringify(r.prepare.outputs)})`)
          check(r.comments.length === 1 && r.comments[0].includes(`Reason: ${reason}.`) && r.remoteTip === r.sessionTip, `${label}: one comment states the reason (${r.comments.join(' | ')})`)
        }
      })
    }

    job(gateRun, () => {
      const r = postImplement(flavor, { ...W, session: (wt) => git(wt, 'branch', 'cc/issue-1-other') })
      check(r.detect.outputs.guide_gate === 'true', `two session-commit branches open the gate (${gateOf(r)})`)
      if (reached(r, 'two session-commit branches')) {
        const reason = r.prepare.outputs.reason ?? ''
        check(r.prepare.outputs.state === 'stop' && reason.includes('2 new or moved') && reason.includes('cc/issue-1-other') && reason.includes('cc/issue-1-session') && !reason.includes('claude/issue-1-') && r.comments.join('').includes(reason), `two session-commit branches stop with the branch-count reason, and the unmoved action branch is no candidate (${reason})`)
        check(r.settle === undefined && !existsSync(r.revise) && r.remoteTip === r.sessionTip && r.comments.length === 1 && r.report?.status === 0, 'two session-commit branches make no revise work tree and no commit, and post one comment')
      }
    })

    job(gateRun, () => {
      const r = postImplement(flavor, { ...W, kind: 'plain', permit: '' })
      check(r.detect.outputs.made_commits === 'false' && r.detect.outputs.guide_gate === 'true', `with no contract and no permit a worktree-only commit opens the gate (${gateOf(r)})`)
      check(r.prepare?.outputs.state === 'none' && r.report === undefined && r.comments.length === 0, `with no contract and no permit the state is none and no comment is posted (${JSON.stringify(r.prepare?.outputs)})`)
      check(!legacyStarts(r), 'with no contract and no permit the legacy revise step does not start')
    })

    job(gateRun, () => {
      const r = postImplement(flavor, { ...W, kind: 'plain' })
      if (reached(r, 'a permit with no readable contract')) checkReviseStop(r, NO_LINE, 'a permit with no readable contract through the gate')
    })

    job(gateRun, () => {
      const r = postImplement(flavor, { ...W, session: (wt) => { writeFileSync(join(wt, 'scripts/gen-guide.sh'), 'touch pwned\n'); git(wt, 'commit', '-q', '-am', 'change the generator') } })
      if (reached(r, 'a session that changed the generator')) {
        check(r.prepare.outputs.state === 'stop' && (r.prepare.outputs.reason ?? '').includes('scripts/gen-guide.sh'), `a session that changed the generator stops prepare (${JSON.stringify(r.prepare.outputs)})`)
        check(r.settle === undefined && !existsSync(r.revise) && !existsSync(join(r.p.ws, 'pwned')) && !existsSync(join(r.p.ws, '.claude/worktrees/cc/issue-1-session/pwned')), 'the changed generator never runs and no revise work tree exists')
        check(r.remoteTip === r.sessionTip && r.comments.length === 1 && r.comments[0].includes('scripts/gen-guide.sh') && r.report?.status === 0, `one comment names the changed command file (${r.comments.join(' | ')})`)
      }
      check(![JSON.stringify(r.detect.outputs), r.detect.log].some((text) => text.includes(REGENERATE) || text.includes(VERIFY)), 'no permit command appears in the detect step output or log')
    })
    job(gateRun, () => {
      const unpushed = postImplement(flavor, { ...W, push: false })
      if (reached(unpushed, 'an unpushed session branch')) {
        check(unpushed.prepare.outputs.state === 'stop' && (unpushed.prepare.outputs.reason ?? '').includes('not on the remote'), `an unpushed session branch stops prepare (${JSON.stringify(unpushed.prepare.outputs)})`)
        check(unpushed.settle === undefined && !existsSync(unpushed.revise) && unpushed.remoteTip === undefined, 'an unpushed session branch gets no revise work tree and no push')
      }
    })

    job(gateRun, () => {
      const changeRunner = (_wt, p) => {
        const file = join(p.rt, 'rk-shared/scripts/guide_contract.py')
        writeFileSync(file, `${readFileSync(file, 'utf8')}\n`)
      }
      const r = postImplement(flavor, { ...W, session: changeRunner })
      check(r.detect.status === 0 && r.detect.outputs.guide_gate === 'true', `a changed runner opens the gate (${gateOf(r)})`)
      if (reached(r, 'a changed runner')) check(r.prepare.outputs.state === 'stop' && (r.prepare.outputs.reason ?? '').includes('runner changed'), `a changed runner stops prepare (${JSON.stringify(r.prepare.outputs)})`)
    })

    job(gateRun, () => {
      const p = project('contract')
      stage(p, flavor)
      const start = 'a'.repeat(40)
      const record = runStep(p, flavor, RECORD[flavor], { GH_TOKEN: 'fixture-token', PR_NUMBER: '7', REPO: SLUG, RK_GH_PR_HEAD: start })
      check(record.status === 0 && record.outputs.baseline_kind === 'pr' && record.outputs.head_sha === start, `the record step takes a readable pull request head as the pull request baseline (${JSON.stringify(record.outputs)})`)
      rmSync(join(p.ghLog, 'argv.log'), { force: true })
      const prDetect = (env) => runStep(p, flavor, DETECT[flavor], { GH_TOKEN: 'fixture-token', PRE_HEAD_SHA: record.outputs.head_sha, BASELINE_KIND: record.outputs.baseline_kind, PR_NUMBER: '7', REPO: SLUG, REFS_SHA: '', RUNNER_SHA: '', DEFAULT_BRANCH: 'main', GITHUB_REF_NAME: 'main', ...env })
      for (const [label, env, expected] of [
        ['a pull request head that moved', { RK_GH_PR_HEAD: 'b'.repeat(40) }, 'true'],
        ['a pull request head at the start commit', { RK_GH_PR_HEAD: start }, 'false'],
        ['an empty pull request head', { RK_GH_PR_HEAD: '' }, 'false'],
        ['a failed pull request read', {}, 'false'],
      ]) {
        const d = prDetect(env)
        check(d.status === 0 && d.outputs.made_commits === expected, `${label}: the pull request baseline gives made_commits=${expected} and exits 0 (exit ${d.status}, ${JSON.stringify(d.outputs)} ${d.log.slice(0, 300)})`)
      }
      check(readFileSync(join(p.ghLog, 'argv.log'), 'utf8').includes(`pr view 7 --repo ${SLUG} --json headRefOid -q .headRefOid`), 'the pull request baseline reads the head of the run pull request')
    })

    for (const [label, change, expected] of [
      ['no change', undefined, 'false'],
      ['a commit on the checked-out branch', (ws) => { writeFileSync(join(ws, 'feature.txt'), 'implemented\n'); git(ws, 'add', 'feature.txt'); git(ws, 'commit', '-q', '-m', 'feat: implement the fixture issue') }, 'true'],
      ['an uncommitted edit of a tracked file', (ws) => writeFileSync(join(ws, 'CLAUDE.md'), '# Edited\n'), 'true'],
      ['an untracked file', (ws) => writeFileSync(join(ws, 'new.txt'), 'new\n'), 'true'],
    ]) {
      job(gateRun, () => {
        const p = project('contract')
        stage(p, flavor)
        const record = runStep(p, flavor, RECORD[flavor], { GH_TOKEN: 'fixture-token', PR_NUMBER: '', REPO: SLUG })
        change?.(p.ws)
        const d = runStep(p, flavor, DETECT[flavor], { GH_TOKEN: 'fixture-token', PRE_HEAD_SHA: record.outputs.head_sha, BASELINE_KIND: record.outputs.baseline_kind, PR_NUMBER: '', REPO: SLUG, REFS_SHA: '', RUNNER_SHA: '', DEFAULT_BRANCH: 'main', GITHUB_REF_NAME: 'main' })
        check(record.outputs.baseline_kind === 'local' && d.status === 0 && d.outputs.made_commits === expected, `${label}: the local baseline gives made_commits=${expected} (exit ${d.status}, ${JSON.stringify(record.outputs)} ${JSON.stringify(d.outputs)} ${d.log.slice(0, 300)})`)
      })
    }

    job(gateRun, () => {
      const detect = stepOf(flavor, DETECT[flavor])
      const pre = flavor === 'claude' ? 'pre_claude' : 'pre_codex'
      const changes = `${flavor}_changes`
      const legacy = stepOf(flavor, REVISE_LEGACY[flavor])
      check(detect.id === changes && detect.if === `inputs.mode == 'implement' && steps.${flavor}.outcome == 'success'`, `the detect step has the id that the prepare and legacy revise conditions read and runs only after a successful implement session (${detect.id}, ${detect.if})`)
      const detectEnv = {
        GH_TOKEN: '${{ github.token }}',
        PRE_HEAD_SHA: `\${{ steps.${pre}.outputs.head_sha }}`,
        BASELINE_KIND: `\${{ steps.${pre}.outputs.baseline_kind }}`,
        PR_NUMBER: '${{ github.event.issue.number || github.event.pull_request.number }}',
        REPO: '${{ github.repository }}',
        REFS_SHA: `\${{ steps.${pre}.outputs.refs_sha }}`,
        RUNNER_SHA: '${{ steps.compose_prompt.outputs.guide_runner_sha }}',
        DEFAULT_BRANCH: '${{ github.event.repository.default_branch }}',
      }
      check(JSON.stringify(detect.env) === JSON.stringify(detectEnv), `the detect step reads the job token, the recorded head and hashes, and the default branch, and nothing more (${JSON.stringify(detect.env)})`)
      check(!JSON.stringify(detect.env).includes('guide_contract_permit') && !detect.run.includes('RK_GUIDE_PERMIT'), 'the detect step never reads guide_contract_permit')
      check(stepOf(flavor, PREPARE).if === `inputs.mode == 'implement' && steps.${flavor}.outcome == 'success' && (steps.${changes}.outputs.made_commits == 'true' || steps.${changes}.outputs.guide_gate == 'true')`, `the prepare step runs on either detect result (${stepOf(flavor, PREPARE).if})`)
      check(stepIndex(flavor, DETECT[flavor]) < stepIndex(flavor, PREPARE), 'the detect step runs before the prepare step')
      check(legacy.if.includes(`steps.${changes}.outputs.made_commits == 'true'`) && !legacy.if.includes('guide_gate'), 'the legacy revise step reads made_commits and never the gate')
    })
  }
}

const STAGE_RULE = '- Area rule learned through the staged copy.'
function stageDir(p) {
  return join(p.rt, 'rk-guide-stage')
}
function stagedCopy(p, path) {
  const base = path.split('/').pop()
  const names = existsSync(stageDir(p)) ? readdirSync(stageDir(p)).filter((name) => /^\d\d-/.test(name) && name.slice(3) === base) : []
  if (names.length !== 1) throw new Error(`expected one staged copy of ${path}, found ${names.join(', ') || 'none'}`)
  return join(stageDir(p), names[0])
}
function stageRule(p) {
  const file = stagedCopy(p, '.claude/rules/area.md')
  writeFileSync(file, readFileSync(file, 'utf8').replace('- Area rule one.', `- Area rule one.\n${STAGE_RULE}`))
}
function writeExecution(r, records, { lines = false } = {}) {
  const file = join(r.p.dir, `execution-${(counter += 1)}.json`)
  writeFileSync(file, lines ? records.map((record) => JSON.stringify(record)).join('\n') + '\n' : JSON.stringify(records))
  return file
}
const denialRecords = (r) => [
  { type: 'system', subtype: 'init' },
  { type: 'result', subtype: 'success', permission_denials: [{ tool_name: 'Edit', tool_use_id: 'toolu_fixture', tool_input: { file_path: join(r.revise, '.claude/rules/area.md'), old_string: 'a', new_string: 'b' } }] },
]

job('claude staged copies, prepare', () => {
  const r = postImplement('claude', { edit: (wt, p) => { stageRule(p); writeFileSync(join(stageDir(p), '.rk-guide-commit-message.txt'), 'docs: record the staged rule\n\nThe session learned one area rule.\n') } })
  const prompt = r.prepare.outputs.prompt ?? ''
  check(r.prepare.outputs.state === 'ready', `prepare is ready (${r.prepare.log})`)
  check(prompt.includes(`The staging directory for this pass is ${stageDir(r.p)}.`) && prompt.includes('Read files there, and edit no file there.'), 'the Claude revise prompt names the staging directory and forbids edits in the work tree')
  check(prompt.includes(`${stageDir(r.p)}/01-area.md for .claude/rules/area.md`) && prompt.includes(`${stageDir(r.p)}/02-CLAUDE.md for CLAUDE.md`), `the prompt lists each staged copy with its source (${prompt.slice(-900)})`)
  check(prompt.includes(`The optional commit message file is ${stageDir(r.p)}/.rk-guide-commit-message.txt.`), 'the commit message file lives in the staging directory')
  check(r.settle?.outputs.result === 'committed' && r.push?.status === 0, `settle commits the staged edit and the push lands (${r.settle?.log})`)
  const files = git(r.p.bare, 'show', '--name-only', '--format=', r.remoteTip).split('\n').sort()
  check(JSON.stringify(files) === JSON.stringify(['.claude/rules/area.md', 'AGENTS.md']), `one commit holds the rule file edit and the regenerated guide (${files})`)
  check(git(r.p.bare, 'show', `${r.remoteTip}:.claude/rules/area.md`).includes(STAGE_RULE) && git(r.p.bare, 'show', `${r.remoteTip}:AGENTS.md`).includes(STAGE_RULE), 'the rule file and the regenerated guide hold the staged edit')
  check(git(r.p.bare, 'log', '-1', '--format=%B', r.remoteTip).startsWith('docs: record the staged rule'), 'the commit uses the message file from the staging directory')
  check(r.comments.length === 0, `a staged edit with no denial posts no comment (${r.comments.join(' | ')})`)
  check(!existsSync(stageDir(r.p)) && !existsSync(r.revise), 'the report step removes the staging directory and the revise work tree')
})
job('claude staged copies, prepare', () => {
  const r = postImplement('claude', { edit: (wt, p) => { addRule(wt); stageRule(p) } })
  check(r.settle?.outputs.result === 'stop' && (r.settle?.log ?? '').includes('changed both in place and in its staged copy'), `an in-place edit and a different staged edit of one source stop settle (${r.settle?.log})`)
  check(r.remoteTip === r.sessionTip && r.comments.length === 1 && r.comments[0].includes('changed both in place'), 'the conflict makes no commit and posts one comment')
})
job('claude staged copies, prepare', () => {
  const r = postImplement('claude', { edit: (wt, p) => { addRule(wt); writeFileSync(stagedCopy(p, '.claude/rules/area.md'), readFileSync(join(wt, '.claude/rules/area.md'))) } })
  check(r.settle?.outputs.result === 'committed', `an in-place edit equal to the staged edit commits (${r.settle?.log})`)
})

const stagedStops = [
  ['a staged copy that is a symbolic link', (wt, p) => { const outsideFile = join(p.dir, 'outside.md'); writeFileSync(outsideFile, '# Outside\n'); const copy = stagedCopy(p, '.claude/rules/area.md'); rmSync(copy); symlinkSync(outsideFile, copy) }, 'is a symbolic link or not a regular file'],
  ['a file in the staging directory that names a path outside the sources', (wt, p) => { stageRule(p); writeFileSync(join(stageDir(p), '99-README.md'), 'planted\n'); writeFileSync(join(stageDir(p), 'README.md'), 'planted\n') }, 'which is no staged copy of a stated source'],
  ['a missing staged copy', (wt, p) => { rmSync(stagedCopy(p, 'CLAUDE.md')) }, 'is missing'],
]
for (const [label, edit, needle] of stagedStops) {
  job(`claude staged copies, ${label}`, () => {
    const r = postImplement('claude', { edit })
    check(r.settle?.outputs.result === 'stop' && (r.settle?.log ?? '').includes(needle), `settle stops (${r.settle?.log})`)
    check(r.remoteTip === r.sessionTip && r.comments.length === 1 && r.comments[0].includes(needle), `no commit and one comment names the reason (${r.comments.join(' | ')})`)
    check(!existsSync(join(r.p.ws, 'README.md')) && !existsSync(join(r.revise, 'README.md')), 'no planted file reaches the workspace')
    if (label.includes('symbolic link')) check(readFileSync(join(r.p.dir, 'outside.md'), 'utf8') === '# Outside\n', 'the link target outside the work tree is unchanged')
  })
}

job('claude staged copies, a symbolic link parent', () => {
  let outsideRules
  const r = postImplement('claude', {
    edit: (wt, p) => {
      outsideRules = join(p.dir, 'outside-rules')
      cpSync(join(wt, '.claude/rules'), outsideRules, { recursive: true })
      rmSync(join(wt, '.claude/rules'), { recursive: true })
      symlinkSync(outsideRules, join(wt, '.claude/rules'))
      stageRule(p)
    },
  })
  check(r.settle?.outputs.result === 'stop' && (r.settle?.log ?? '').includes('has a parent that is a symbolic link'), `a source under a linked directory stops settle (${r.settle?.log})`)
  check(!readFileSync(join(outsideRules, 'area.md'), 'utf8').includes(STAGE_RULE), 'no staged copy is written through the link outside the work tree')
  check(r.remoteTip === r.sessionTip && r.comments.length === 1, 'no commit and one comment')
})

const deniedCalls = 'claude staged copies, denied tool calls'
job(deniedCalls, () => {
  const none = postImplement('claude', { executionFile: (r) => writeExecution(r, denialRecords(r)) })
  check(none.settle?.outputs.result === 'none' && none.remoteTip === none.sessionTip, 'a denied edit with no other edit makes no commit')
  check(none.comments.length === 1 && none.comments[0].includes('Claude Code denied 1 tool call in the revise step, so the revise pass changed no guide source') && none.comments[0].includes('`Edit` on `.claude/rules/area.md`'), `one comment names the denied call and its path (${none.comments.join(' | ')})`)
  check(none.report.log.includes('::notice::Agent guide contract revise pass: no guide commit. Reason: Claude Code denied 1 tool call'), 'the run notice states the denial')
  check(!none.report.log.includes('nothing to report'), 'the report step no longer says nothing to report')
})
job(deniedCalls, () => {
  const lined = postImplement('claude', { executionFile: (r) => writeExecution(r, denialRecords(r), { lines: true }) })
  check(lined.comments.length === 1 && lined.comments[0].includes('`Edit` on `.claude/rules/area.md`'), 'a line-delimited execution file gives the same comment')
})
job(deniedCalls, () => {
  const landed = postImplement('claude', { edit: (wt, p) => stageRule(p), executionFile: (r) => writeExecution(r, denialRecords(r)) })
  check(landed.settle?.outputs.result === 'committed' && landed.remoteTip !== landed.sessionTip, 'a staged edit lands beside a denied call')
  check(landed.comments.length === 1 && landed.comments[0].startsWith('**The agent guide commit landed, but Claude Code denied some tool calls in the revise step.**') && landed.comments[0].includes('`Edit` on `.claude/rules/area.md` (the commit changes this path)'), `a landed commit with a denied call posts one comment that names it and marks the path the commit changes (${landed.comments.join(' | ')})`)
  check(!landed.comments.join('').includes('is not in the commit') && landed.comments[0].includes('can be missing from the commit, or it can have landed through a staged copy'), 'the comment does not say that a denied edit is absent from the commit')
})
job(deniedCalls, () => {
  const otherDenial = (r) => [{ type: 'result', subtype: 'success', permission_denials: [{ tool_name: 'Edit', tool_input: { file_path: join(r.revise, 'CLAUDE.md') } }] }]
  const beside = postImplement('claude', { edit: (wt, p) => stageRule(p), executionFile: (r) => writeExecution(r, otherDenial(r)) })
  check(beside.settle?.outputs.result === 'committed' && beside.comments.length === 1 && beside.comments[0].includes('- `Edit` on `CLAUDE.md`\n'), `a denied call on a source that the commit leaves unchanged is named with no commit mark (${beside.comments.join(' | ')})`)
})
job(deniedCalls, () => {
  const clean = postImplement('claude', { executionFile: (r) => writeExecution(r, [{ type: 'result', subtype: 'success', permission_denials: [] }]) })
  check(clean.comments.length === 0 && clean.report.log.includes('nothing to report'), 'an execution file with no denial keeps the quiet result')
})
job(deniedCalls, () => {
  const broken = postImplement('claude', { executionFile: (r) => { const file = join(r.p.dir, 'broken.json'); writeFileSync(file, 'not json\n'); return file } })
  check(broken.comments.length === 0 && broken.report?.status === 0, 'an unreadable execution file changes nothing')
})
job(deniedCalls, () => {
  const missing = postImplement('claude', { executionFile: (r) => join(r.p.dir, 'no-such-file.json') })
  check(missing.comments.length === 0 && missing.report?.status === 0, 'a missing execution file changes nothing')
})

job('claude staged copies, wiring', () => {
  const prepare = stepOf('claude', PREPARE)
  const revise = stepOf('claude', 'Revise the guide sources')
  const report = stepOf('claude', REPORT)
  check(prepare.run.includes('STAGE_DIR="$RUNNER_TEMP/rk-guide-stage"') && prepare.run.includes('rm -rf "$GUIDE_DIR" "$STAGE_DIR" "$STAGE_DIR.applied.json"') && prepare.run.includes('--stage-dir "$STAGE_DIR"'), 'the prepare step clears and passes the staging directory')
  check(revise.with.claude_args.includes('--add-dir ${{ runner.temp }}/rk-guide-stage --allowedTools'), 'the revise step can edit the staging directory')
  check(report.env.EXECUTION_FILE === '${{ steps.guide_revise.outputs.execution_file }}' && report.run.includes('--execution-file "$EXECUTION_FILE"'), 'the report step reads the revise step execution file')
  check(!stepOf('codex', PREPARE).run.includes('--stage-dir'), 'the Codex prepare step passes no staging directory')
  check(!revise.with.claude_args.includes('guide_contract_permit') && !JSON.stringify(report.env).includes('guide_contract_permit'), 'no new step input reads the permit value')
})

job('claude compose, staged copies in a documentation sync', () => {
  const p = project('contract')
  const c = compose('claude', p, 'sync-docs', `${OTHER_EXTRA},${RAW}`, { permit: PERMIT })
  const [checkLine, runLine] = bracketed(c.prompt)
  check(c.prompt.includes(`--add-dir "${stageDir(p)}"`), `the agent can edit the staging directory (${c.prompt.slice(-300)})`)
  check(c.prompt.includes(`The staging directory for this run is ${stageDir(p)}. The staged copies of the stated sources are: ${stageDir(p)}/01-area.md for .claude/rules/area.md; ${stageDir(p)}/02-CLAUDE.md for CLAUDE.md.`), 'the prompt lists each staged copy with its source')
  check(readFileSync(stagedCopy(p, '.claude/rules/area.md'), 'utf8') === readFileSync(join(p.ws, '.claude/rules/area.md'), 'utf8'), 'the staged copy starts equal to its source')
  check(runBracketed(p, checkLine).stdout.includes('result=ok'), 'the runner check passes')
  stageRule(p)
  const applied = runBracketed(p, runLine)
  check(applied.status === 0 && applied.stdout.includes('applied=.claude/rules/area.md'), `the run command applies the staged copy (${applied.stdout})`)
  check(JSON.stringify(statusPaths(p.ws)) === JSON.stringify(['.claude/rules/area.md', 'AGENTS.md']), `only the source and the regenerated guide change (${statusPaths(p.ws)})`)
  check(readFileSync(join(p.ws, 'AGENTS.md'), 'utf8').includes(STAGE_RULE), 'the regenerated guide holds the staged edit')
  const again = runBracketed(p, runLine)
  check(again.status === 0 && again.stdout.includes('applied=\n'), `a second run applies nothing more (${again.stdout})`)
  const SECOND_RULE = '- Area rule condensed in a second staged edit.'
  replaceIn(stageDir(p), '01-area.md', STAGE_RULE, SECOND_RULE)
  const second = runBracketed(p, runLine)
  check(second.status === 0 && second.stdout.includes('result=ok') && second.stdout.includes('applied=.claude/rules/area.md'), `a second, different staged edit applies after the first run (${second.stdout})`)
  check(readFileSync(join(p.ws, '.claude/rules/area.md'), 'utf8').includes(SECOND_RULE) && !readFileSync(join(p.ws, '.claude/rules/area.md'), 'utf8').includes(STAGE_RULE), 'the source holds the second staged edit')
  check(readFileSync(join(p.ws, 'AGENTS.md'), 'utf8').includes(SECOND_RULE) && !readFileSync(join(p.ws, 'AGENTS.md'), 'utf8').includes(STAGE_RULE), 'the regenerated guide holds the second staged edit')
  const guideBefore = readFileSync(join(p.ws, 'AGENTS.md'), 'utf8')
  replaceIn(p.ws, '.claude/rules/area.md', SECOND_RULE, '- A different in-place rule.')
  const conflict = runBracketed(p, runLine)
  check(conflict.status !== 0 && conflict.stdout.includes('changed both in place and in its staged copy'), `an in-place edit after a run that differs from the applied staged copy is refused (${conflict.stdout})`)
  check(readFileSync(join(p.ws, '.claude/rules/area.md'), 'utf8').includes('- A different in-place rule.') && readFileSync(join(p.ws, 'AGENTS.md'), 'utf8') === guideBefore && readFileSync(join(stageDir(p), '01-area.md'), 'utf8').includes(SECOND_RULE), 'the refused run writes nothing')
  replaceIn(p.ws, '.claude/rules/area.md', '- A different in-place rule.', SECOND_RULE)
  replaceIn(stageDir(p), '01-area.md', SECOND_RULE, STAGE_RULE)
  const back = runBracketed(p, runLine)
  check(back.status === 0 && readFileSync(join(p.ws, '.claude/rules/area.md'), 'utf8').includes(STAGE_RULE), `a staged edit back to earlier text applies (${back.stdout})`)
  replaceIn(stageDir(p), '02-CLAUDE.md', `- Verify: \`${VERIFY}\``, '- Verify: `bash scripts/other.sh`')
  const block = runBracketed(p, runLine)
  check(block.status !== 0 && block.stdout.includes('contract block in the work tree'), 'a staged contract block change is refused before any project command runs')
  git(p.ws, 'checkout', '--', 'CLAUDE.md')
  replaceIn(stageDir(p), '02-CLAUDE.md', '- Verify: `bash scripts/other.sh`', `- Verify: \`${VERIFY}\``)
  writeFileSync(join(stageDir(p), '03-README.md'), 'planted\n')
  const planted = runBracketed(p, runLine)
  check(planted.status !== 0 && planted.stdout.includes('which is no staged copy of a stated source') && !existsSync(join(p.ws, 'README.md')), 'a planted staging file is refused with no write')
  const codexProject = project('contract')
  const codex = compose('codex', codexProject, 'sync-docs', '', { permit: PERMIT })
  check(!codex.prompt.includes('staging directory') && !existsSync(stageDir(codexProject)), 'the Codex sync makes no staging directory')
})

job('Claude allowlist', () => {
  const p = project('contract')
  const c = compose('claude', p, 'sync-docs', `${OTHER_EXTRA},${RAW}`, { permit: PERMIT })
  const allowed = c.prompt.match(/--allowedTools "([^"]*)"/)?.[1] ?? ''
  const [checkLine, runLine] = bracketed(c.prompt)
  const pushOnly = 'Bash(git -C .claude/worktrees/rk-guide-revise push)'
  git(p.ws, 'worktree', 'add', '-q', '-b', 'rk-guide/revise', '.claude/worktrees/rk-guide-revise')
  git(p.ws, 'config', 'branch.rk-guide/revise.remote', 'origin')
  git(p.ws, 'config', 'branch.rk-guide/revise.merge', 'refs/heads/allowlist-target')
  git(p.ws, 'config', 'push.default', 'upstream')
  const mainBefore = git(p.bare, 'rev-parse', 'main')
  const cases = [
    [allowed, checkLine, true, 'the exact runner check command'],
    [allowed, runLine, true, 'the exact runner run command'],
    [allowed, REGENERATE, false, 'the raw regenerate command'],
    [allowed, VERIFY, false, 'the raw verify command'],
    [allowed, `${checkLine} && touch allowlist-pwned`, false, 'the runner command with a compound tail'],
    [allowed, `RK_X=1 ${checkLine}`, false, 'the runner command with an environment prefix'],
    [allowed, `${checkLine} --extra`, false, 'the runner command with an extra argument'],
    [allowed, 'touch allowlist-pwned', false, 'an arbitrary command'],
    [pushOnly.slice(5, -1), 'git -C .claude/worktrees/rk-guide-revise push', true, 'the exact push-only command'],
    [pushOnly.slice(5, -1), 'git -C .claude/worktrees/rk-guide-revise push --force', false, 'a forced push'],
    [pushOnly.slice(5, -1), 'git -C .claude/worktrees/rk-guide-revise push origin HEAD:refs/heads/main', false, 'a push to another branch'],
  ]
  const groups = new Map()
  for (const [list, command, expected, label] of cases) {
    const key = list.startsWith('git -C') ? pushOnly : list
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ command, expected, label })
  }
  for (const [list, items] of groups) {
    const dir = fresh('allowlist')
    const script = join(dir, 'commands.json')
    writeFileSync(script, JSON.stringify(items.map((item) => item.command)))
    const portFile = join(dir, 'port')
    const log = join(dir, 'mock.jsonl')
    const mock = Bun.spawn(['python3', '-I', join(root, 'docs/review-sandbox-probe/mock_messages_api.py'), '--port-file', portFile, '--script', script, '--log', log], { stdout: 'ignore', stderr: 'ignore' })
    for (let i = 0; i < 100 && !(existsSync(portFile) && readFileSync(portFile, 'utf8')); i += 1) Bun.sleepSync(100)
    const port = readFileSync(portFile, 'utf8')
    const home = join(dir, 'home')
    mkdirSync(home)
    const claude = run(claudeBin, ['-p', 'run the allowlist probe', '--output-format', 'stream-json', '--verbose', '--model', 'claude-sonnet-5-6', '--permission-mode', 'default', '--allowedTools', list], {
      cwd: p.ws,
      env: { PATH: process.env.PATH, HOME: home, ANTHROPIC_API_KEY: 'sk-ant-fixture', ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    })
    mock.kill()
    const records = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
    items.forEach((item, index) => {
      const record = records.find((entry) => entry.event === 'tool_result' && entry.index === index)
      const permitted = record && (!record.is_error || /result=|usage: guide_contract\.py|fatal:|^error:|gen: |check: /m.test(record.text ?? ''))
      check(record !== undefined, `${item.label}: Claude Code returned a tool result (exit ${claude.status}, ${claude.stderr.slice(0, 300)})`)
      check(Boolean(permitted) === item.expected, `${item.label}: ${item.expected ? 'permitted' : 'denied'} (${record?.text?.slice(0, 200)})`)
    })
    check(!existsSync(join(p.ws, 'allowlist-pwned')), 'no denied command ran')
  }
  check(run('git', ['-C', p.bare, 'rev-parse', '--verify', '-q', 'refs/heads/allowlist-target']).status === 0, 'the permitted push-only command pushed to the upstream branch')
  check(git(p.bare, 'rev-parse', 'main') === mainBefore, 'the denied push to another branch did not run')
}, true)

job('Claude revise step with the real binary', () => {
  const probe = {}
  const revised = postImplement('claude', {
    edit: (wt, rp) => {
      const dir = fresh('revise-binary')
      const copy = stagedCopy(rp, '.claude/rules/area.md')
      const inPlace = join(wt, '.claude/rules/area.md')
      const before = '- Area rule one.'
      const after = `- Area rule one.\n${STAGE_RULE}`
      const script = join(dir, 'commands.json')
      writeFileSync(script, JSON.stringify([
        { name: 'Read', input: { file_path: copy } },
        { name: 'Edit', input: { file_path: copy, old_string: before, new_string: after } },
        { name: 'Read', input: { file_path: inPlace } },
        { name: 'Edit', input: { file_path: inPlace, old_string: before, new_string: after } },
      ]))
      const portFile = join(dir, 'port')
      const log = join(dir, 'mock.jsonl')
      const mock = Bun.spawn(['python3', '-I', join(root, 'docs/review-sandbox-probe/mock_messages_api.py'), '--port-file', portFile, '--script', script, '--log', log], { stdout: 'ignore', stderr: 'ignore' })
      for (let i = 0; i < 100 && !(existsSync(portFile) && readFileSync(portFile, 'utf8')); i += 1) Bun.sleepSync(100)
      const port = readFileSync(portFile, 'utf8')
      const home = join(dir, 'home')
      mkdirSync(home)
      const args = stepOf('claude', 'Revise the guide sources').with.claude_args
        .replaceAll('${{ steps.resolve.outputs.model_id }}', 'claude-sonnet-5-6')
        .replaceAll('${{ steps.resolve.outputs.effort }}', 'high')
        .replaceAll('${{ runner.temp }}', rp.rt)
      const claude = run('bash', ['-c', 'eval "set -- $1"; exec "$0" -p "run the revise probe" --output-format stream-json --verbose "$@"', claudeBin, args], {
        cwd: rp.ws,
        env: { PATH: process.env.PATH, HOME: home, ANTHROPIC_API_KEY: 'sk-ant-fixture', ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      })
      mock.kill()
      probe.execution = join(dir, 'execution.jsonl')
      writeFileSync(probe.execution, claude.stdout)
      probe.status = claude.status
      probe.stderr = claude.stderr
      probe.records = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
    },
    executionFile: () => probe.execution,
  })
  const resultOf = (index) => (probe.records ?? []).find((entry) => entry.event === 'tool_result' && entry.index === index)
  const stagedEdit = resultOf(1)
  const inPlaceEdit = resultOf(3)
  check(stagedEdit !== undefined && !stagedEdit.is_error, `Claude Code edits the staged copy with the revise step arguments (exit ${probe.status}, ${probe.stderr?.slice(0, 300)}, ${stagedEdit?.text?.slice(0, 200)})`)
  check(inPlaceEdit !== undefined, `Claude Code returned a result for the in-place rule file edit (${probe.stderr?.slice(0, 300)})`)
  check(revised.settle?.outputs.result === 'committed' && revised.push?.status === 0, `settle commits the staged edit (${revised.settle?.log})`)
  const revisedFiles = revised.remoteTip ? git(revised.p.bare, 'show', '--name-only', '--format=', revised.remoteTip).split('\n').sort() : []
  check(JSON.stringify(revisedFiles) === JSON.stringify(['.claude/rules/area.md', 'AGENTS.md']), `one commit holds the rule file edit and the regenerated guide (${revisedFiles})`)
  check(revised.remoteTip !== undefined && git(revised.p.bare, 'show', `${revised.remoteTip}:.claude/rules/area.md`).includes(STAGE_RULE), 'the rule file under .claude/rules receives the edit')
  if (inPlaceEdit?.is_error) {
    check(revised.comments.length === 1 && revised.comments[0].includes('`Edit` on `.claude/rules/area.md`'), `the report names the denied in-place edit from the real execution output (${revised.comments.join(' | ')})`)
  } else {
    check(revised.comments.length === 0, `with no denial the report posts no comment (${revised.comments.join(' | ')})`)
  }
  console.log(`Claude revise case: the in-place rule file edit was ${inPlaceEdit?.is_error ? 'denied' : 'permitted'} (${(inPlaceEdit?.text ?? '').slice(0, 160)}).`)
  console.log(`Claude allowlist cases ran with ${run(claudeBin, ['--version']).stdout.trim()}.`)
}, true)

writeFileSync(join(shared, 'results', `${process.pid}.json`), JSON.stringify({ total, jobs: ranJobs }))
