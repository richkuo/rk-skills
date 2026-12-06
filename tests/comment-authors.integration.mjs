import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const WORKFLOW = join(root, '.github/workflows/claude-run.yml')
const SCRIPT = join(root, 'templates/claude-workflow/scripts/comment_authors.py')
const STEP_NAME = 'Build the trusted comment author list'
const EXPRESSION = "${{ inputs.mode != 'review' && (steps.comment_authors.outputs.list || 'rk-skills:no-login-matches') || '' }}"
const SENTINEL = 'rk-skills:no-login-matches'
const SELF_BOT = 'claude[bot]'
const REVIEW_BOT = 'github-actions[bot]'
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rk-comment-authors-')))

let checks = 0
const failures = []
let section = ''
function check(condition, message) {
  checks += 1
  if (!condition) failures.push(`${section}: ${message}`)
}

const workflowText = readFileSync(WORKFLOW, 'utf8')
const workflow = Bun.YAML.parse(workflowText)
const steps = workflow.jobs.run.steps
const step = steps.find((s) => s.name === STEP_NAME)
if (!step) {
  console.log(`Comment author integration: the workflow has no step named ${STEP_NAME}.`)
  process.exit(1)
}

const pins = [...new Set(workflowText.match(/anthropics\/claude-code-action@[0-9a-f]{40}/g) ?? [])]
if (pins.length !== 1) {
  console.log(`Comment author integration: expected one claude-code-action pin, found ${pins.length}.`)
  process.exit(1)
}
const pin = pins[0].split('@')[1]
const filterUrl = `https://raw.githubusercontent.com/anthropics/claude-code-action/${pin}/src/github/utils/actor-filter.ts`
const filterResponse = await fetch(filterUrl)
if (!filterResponse.ok) {
  console.log(`Comment author integration: fetching ${filterUrl} failed with HTTP ${filterResponse.status}.`)
  process.exit(1)
}
const filterPath = join(scratch, 'actor-filter.ts')
writeFileSync(filterPath, await filterResponse.text())
const actorFilter = await import(filterPath)

function admitted(list, item) {
  if (typeof list !== 'string') return null
  return actorFilter.shouldIncludeCommentByActor(
    actorFilter.resolveActorName(item.author),
    actorFilter.parseActorFilter(list),
    actorFilter.parseActorFilter(''),
  )
}

const fakeBin = join(scratch, 'bin')
mkdirSync(fakeBin)
writeFileSync(join(fakeBin, 'gh'), `#!${process.execPath}
const fs = require('node:fs')
const argv = process.argv.slice(2)
fs.appendFileSync(process.env.RK_GH_LOG, JSON.stringify(argv) + '\\n')
const fields = {}
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '-f' || argv[i] === '-F') {
    const value = argv[i + 1]
    const eq = value.indexOf('=')
    fields[value.slice(0, eq)] = value.slice(eq + 1)
    i += 1
  }
}
const query = fields.query ?? ''
let kind = ''
if (query.includes('issueOrPullRequest')) kind = 'comments'
else if (query.includes('reviewThreads(')) kind = 'threads'
else if (query.includes('reviews(')) kind = 'reviews'
else if (query.includes('node(id')) kind = 'thread:' + fields.id
const key = kind + ':' + (fields.cursor ?? '')
const fixture = JSON.parse(fs.readFileSync(process.env.RK_FIXTURE, 'utf8'))
const entry = fixture[key]
if (entry === undefined) {
  process.stderr.write('no fixture for ' + key + '\\n')
  process.exit(3)
}
if (entry.exit !== undefined) {
  process.stderr.write('fake gh failure\\n')
  process.exit(entry.exit)
}
process.stdout.write(entry.raw !== undefined ? entry.raw : JSON.stringify(entry))
`)
chmodSync(join(fakeBin, 'gh'), 0o755)

const runnerTemp = join(scratch, 'runner-temp')
mkdirSync(join(runnerTemp, 'rk-shared/scripts'), { recursive: true })
copyFileSync(SCRIPT, join(runnerTemp, 'rk-shared/scripts/comment_authors.py'))

const user = (login, assoc) => ({ authorAssociation: assoc, author: { __typename: 'User', login } })
const bot = (login, assoc = 'NONE') => ({ authorAssociation: assoc, author: { __typename: 'Bot', login } })
const ghostItem = () => ({ authorAssociation: 'NONE', author: null })
const mannequin = (login) => ({ authorAssociation: 'MANNEQUIN', author: { __typename: 'Mannequin', login } })
const page = (nodes, next) => ({ pageInfo: { hasNextPage: Boolean(next), endCursor: next ?? null }, nodes })
const commentsPage = (typename, nodes, next) => ({ data: { repository: { issueOrPullRequest: { __typename: typename, comments: page(nodes, next) } } } })
const reviewsPage = (nodes, next) => ({ data: { repository: { pullRequest: { reviews: page(nodes, next) } } } })
const threadsPage = (threads, next) => ({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: Boolean(next), endCursor: next ?? null }, nodes: threads } } } } })
const thread = (id, nodes, next) => ({ id, comments: page(nodes, next) })
const threadPage = (nodes, next) => ({ data: { node: { comments: page(nodes, next) } } })

const ISSUE_ENV = { EVENT_NAME: 'issue_comment', ISSUE_NUMBER: '42', ISSUE_PR_URL: '', PR_NUMBER: '' }
const PR_ENV = { MODE: 'fix-pr', EVENT_NAME: 'issue_comment', ISSUE_NUMBER: '43', ISSUE_PR_URL: 'https://api.github.com/repos/o/r/pulls/43', PR_NUMBER: '' }
const BASE_PATH = `${fakeBin}:${process.env.PATH}`

let counter = 0
function runStep(fixture, extraEnv = {}, path = BASE_PATH) {
  counter += 1
  const dir = join(scratch, `case-${counter}`)
  mkdirSync(dir)
  const fixturePath = join(dir, 'fixture.json')
  const outputPath = join(dir, 'github-output')
  const logPath = join(dir, 'gh.log')
  writeFileSync(fixturePath, JSON.stringify(fixture))
  writeFileSync(outputPath, '')
  writeFileSync(logPath, '')
  const env = {
    PATH: path,
    HOME: dir,
    RUNNER_TEMP: runnerTemp,
    GITHUB_OUTPUT: outputPath,
    GH_TOKEN: 'fake-token',
    REPO: 'fixture-owner/fixture-repo',
    TRIGGER_LOGIN: 'trigger-owner',
    TRIGGER_ASSOC: 'OWNER',
    SUBJECT_LOGIN: 'subject-owner',
    SUBJECT_ASSOC: 'OWNER',
    RK_FIXTURE: fixturePath,
    RK_GH_LOG: logPath,
    MODE: 'implement',
    ...ISSUE_ENV,
    ...extraEnv,
  }
  const proc = Bun.spawnSync(['/bin/bash', '--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], { cwd: dir, env, stdin: 'ignore' })
  const output = readFileSync(outputPath, 'utf8')
  const match = output.match(/^list=(.*)$/m)
  return {
    status: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
    output,
    list: match ? match[1] : null,
    calls: readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)),
  }
}

function entries(list) {
  return list === null ? [] : list.split(',')
}

section = 'wiring'
check(steps.filter((s) => s.name === STEP_NAME).length === 1, 'exactly one list step exists')
check(step.id === 'comment_authors', `the list step id is comment_authors (${step.id})`)
check(step.if === "inputs.mode != 'review'", `the list step runs on every route but review (${step.if})`)
const indexOf = (predicate) => steps.findIndex(predicate)
const listIndex = indexOf((s) => s.id === 'comment_authors')
const composeIndex = indexOf((s) => s.name === 'Compose Claude prompt')
const claudeIndex = indexOf((s) => s.name === 'Run Claude Code')
check(listIndex >= 0 && listIndex < composeIndex && composeIndex < claudeIndex, `the list step runs before Compose Claude prompt and Run Claude Code (${listIndex}, ${composeIndex}, ${claudeIndex})`)
const claudeStep = steps[claudeIndex]
check(claudeStep.with.include_comments_by_actor === EXPRESSION, `Run Claude Code passes the exact include expression (${claudeStep.with.include_comments_by_actor})`)
check(!('exclude_comments_by_actor' in claudeStep.with), 'Run Claude Code sets no exclude_comments_by_actor')
check(!('prompt' in claudeStep.with), 'Run Claude Code sets no prompt, so it stays in tag mode where the filter applies')
const reviseSteps = steps.filter((s) => typeof s.uses === 'string' && s.uses.startsWith('anthropics/claude-code-action@') && s.name !== 'Run Claude Code')
check(reviseSteps.length >= 2 && reviseSteps.every((s) => typeof s.with?.prompt === 'string' && s.with.prompt.length > 0), `every other action step sets prompt, so it runs in agent mode and fetches no comments (${reviseSteps.map((s) => s.name).join(', ')})`)
const stage = steps.find((s) => s.name === 'Stage shared prompts and scripts outside the workspace')
check(stage?.run.includes('test -f "$RUNNER_TEMP/rk-shared/scripts/comment_authors.py"'), 'the staging step checks that the script is staged')
check(!step.run.includes('${{'), 'the list step run body interpolates no expression, so event fields reach it only through env')

section = 'action semantics'
check(admitted('', user('outsider', 'NONE')), 'an empty include value admits every actor')
check(!admitted(SENTINEL, user('owner-a', 'OWNER')), 'the sentinel admits no user')
check(!admitted(SENTINEL, bot('claude')), 'the sentinel admits no bot')
check(actorFilter.resolveActorName(bot('claude').author) === 'claude[bot]', 'a GraphQL Bot named claude resolves to claude[bot]')
check(actorFilter.resolveActorName(user('claude', 'NONE').author) === 'claude', 'a GraphQL User named claude stays claude')

section = 'issue across three pages'
{
  const items1 = [user('owner-a', 'OWNER'), user('outsider-none', 'NONE'), bot('claude'), ghostItem()]
  const items2 = [user('member-b', 'MEMBER'), user('outsider-contrib', 'CONTRIBUTOR'), bot('github-actions'), user('claude', 'NONE')]
  const items3 = [user('collab-c', 'COLLABORATOR'), user('outsider-ftc', 'FIRST_TIME_CONTRIBUTOR'), user('outsider-ft', 'FIRST_TIMER'), bot('dependabot', 'OWNER'), mannequin('old-import')]
  const r = runStep({
    'comments:': commentsPage('Issue', items1, 'c1'),
    'comments:c1': commentsPage('Issue', items2, 'c2'),
    'comments:c2': commentsPage('Issue', items3, null),
  })
  check(r.status === 0, `the step succeeds (${r.stdout} ${r.stderr})`)
  const expected = ['collab-c', 'member-b', 'owner-a', 'subject-owner', 'trigger-owner', SELF_BOT]
  check(JSON.stringify(entries(r.list)) === JSON.stringify(expected), `on implement the list is the trusted users plus claude[bot] only (${r.list})`)
  for (const item of [...items1, ...items2, ...items3]) {
    const name = actorFilter.resolveActorName(item.author)
    const trusted = ['owner-a', 'member-b', 'collab-c', SELF_BOT].includes(name)
    check(admitted(r.list, item) === trusted, `the real filter ${trusted ? 'admits' : 'drops'} ${name}`)
  }
  check(r.calls.length === 3, `the script reads three comment pages and nothing else on an issue (${r.calls.length})`)
  check(r.calls.every((c) => c[0] === 'api' && c[1] === 'graphql' && c.includes('number=42') && c[c.indexOf('number=42') - 1] === '-F'), 'every call is gh api graphql with -F number')
  check(r.stderr.includes('Excluded user outsider-none with association NONE'), 'the log names an excluded outsider with its association')
  check(!r.stderr.includes('Excluded Bot claude '), 'the log does not report the trusted bot as excluded')
  check(!entries(r.list).includes(REVIEW_BOT) && admitted(r.list, bot('github-actions')) === false, 'on implement the list holds no github-actions[bot], and the real filter drops its issue comment')
  check(r.stderr.includes('Excluded Bot github-actions with association NONE'), 'the log names the dropped github-actions bot on implement')
}

section = 'pull request channels'
{
  const reviewOnly = user('collab-review-only', 'COLLABORATOR')
  const threadOnly = user('member-thread-only', 'MEMBER')
  const noneReview = user('outsider-review', 'NONE')
  const noneReply = user('outsider-reply', 'NONE')
  const fixture = {
    'comments:': commentsPage('PullRequest', [user('owner-a', 'OWNER')], null),
    'reviews:': reviewsPage([noneReview], 'r1'),
    'reviews:r1': reviewsPage([reviewOnly, bot('github-actions')], null),
    'threads:': threadsPage([thread('T1', [user('owner-a', 'OWNER'), noneReply], 't1')], 'p1'),
    'threads:p1': threadsPage([thread('T2', [user('owner-a', 'OWNER')], null)], null),
    'thread:T1:t1': threadPage([user('owner-a', 'OWNER')], 't2'),
    'thread:T1:t2': threadPage([threadOnly], null),
  }
  const alias = runStep(fixture, { ...PR_ENV, MODE: 'fix-pr-review' })
  check(alias.status === 0 && entries(alias.list).includes(REVIEW_BOT) && admitted(alias.list, bot('github-actions')), `on the fix-pr-review alias the list holds github-actions[bot] and the real filter admits its review (${alias.list})`)
  const r = runStep(fixture, PR_ENV)
  check(r.status === 0, `the step succeeds (${r.stdout} ${r.stderr})`)
  const list = entries(r.list)
  check(list.includes('collab-review-only'), 'a collaborator seen only on the second review page is included')
  check(list.includes('member-thread-only'), 'a member seen only on a later thread comment page is included')
  check(!list.includes('outsider-review') && !list.includes('outsider-reply'), 'outside review and thread reply authors are excluded')
  check(admitted(r.list, reviewOnly) && admitted(r.list, threadOnly), 'the real filter admits both trusted reviewers')
  check(!admitted(r.list, noneReview) && !admitted(r.list, noneReply), 'the real filter drops both outside reviewers')
  check(entries(r.list).includes(REVIEW_BOT) && entries(r.list).includes(SELF_BOT), `on fix-pr the list holds both bots (${r.list})`)
  check(admitted(r.list, bot('github-actions')), 'on fix-pr the real filter admits the review bot')
}

section = 'mixed associations'
{
  const fixture = { 'comments:': commentsPage('Issue', [user('mixed-user', 'OWNER'), user('mixed-user', 'NONE')], null) }
  const r = runStep(fixture)
  check(r.status === 0 && !entries(r.list).includes('mixed-user'), `a login with one untrusted item is excluded (${r.list})`)
  const t = runStep(fixture, { TRIGGER_LOGIN: 'mixed-user', TRIGGER_ASSOC: 'OWNER' })
  check(t.status === 0 && entries(t.list).includes('mixed-user'), `the payload-trusted trigger commenter is included (${t.list})`)
}

section = 'payload union'
{
  const empty = { 'comments:': commentsPage('Issue', [], null) }
  const a = runStep(empty, { TRIGGER_LOGIN: 'quiet-owner', TRIGGER_ASSOC: 'OWNER' })
  check(a.status === 0 && entries(a.list).includes('quiet-owner'), `a trusted trigger commenter with no comments is included (${a.list})`)
  const b = runStep(empty, { TRIGGER_LOGIN: 'not-trusted', TRIGGER_ASSOC: 'NONE' })
  check(b.status === 0 && !entries(b.list).includes('not-trusted'), `an untrusted trigger association adds nothing (${b.list})`)
  const c = runStep(empty, { SUBJECT_LOGIN: 'claude[bot]', SUBJECT_ASSOC: 'MEMBER' })
  check(c.status === 0 && entries(c.list).filter((e) => e === 'claude[bot]').length === 1, `a claude[bot] subject gives no duplicate (${c.list})`)
  const d = runStep(empty, { TRIGGER_LOGIN: 'renovate[bot]', TRIGGER_ASSOC: 'MEMBER' })
  check(d.status === 0 && !entries(d.list).includes('renovate[bot]'), `another bot in the payload is not added (${d.list})`)
  const e = runStep(empty, { TRIGGER_LOGIN: '', SUBJECT_LOGIN: '' })
  check(e.status === 0 && JSON.stringify(entries(e.list)) === JSON.stringify([SELF_BOT]), `a docs or release flow (implement route) with no trusted author still gets claude[bot], so the list is never empty (${e.list})`)
  const f = runStep({ 'comments:': commentsPage('PullRequest', [], null), 'reviews:': reviewsPage([], null), 'threads:': threadsPage([], null) }, { ...PR_ENV, TRIGGER_LOGIN: '', SUBJECT_LOGIN: '' })
  check(f.status === 0 && JSON.stringify(entries(f.list)) === JSON.stringify([SELF_BOT, REVIEW_BOT]), `fix-pr with no trusted author still gets both bots (${f.list})`)
}

section = 'race after the list is built'
{
  const r = runStep({ 'comments:': commentsPage('Issue', [user('owner-a', 'OWNER')], null) })
  const late = user('late-outsider', 'NONE')
  check(r.status === 0 && !admitted(r.list, late), 'an outside author who first comments after the list is built is dropped by the real filter')
}

section = 'fail closed'
{
  const failCase = (label, fixture, extraEnv, path) => {
    const r = runStep(fixture, extraEnv, path)
    check(r.status !== 0, `${label}: the step fails (${r.status})`)
    check(r.stdout.includes('::error::'), `${label}: the step prints an error annotation`)
    check(r.list === null, `${label}: no list reaches GITHUB_OUTPUT`)
    return r
  }
  const good = commentsPage('Issue', [user('owner-a', 'OWNER')], null)
  failCase('gh exits 1', { 'comments:': { exit: 1 } })
  failCase('invalid JSON', { 'comments:': { raw: 'not json' } })
  failCase('GraphQL errors', { 'comments:': { errors: [{ message: 'rate limited' }], data: null } })
  failCase('null repository', { 'comments:': { data: { repository: null } } })
  failCase('null issueOrPullRequest', { 'comments:': { data: { repository: { issueOrPullRequest: null } } } })
  failCase('typename mismatch', { 'comments:': commentsPage('PullRequest', [], null) })
  failCase('missing pageInfo', { 'comments:': { data: { repository: { issueOrPullRequest: { __typename: 'Issue', comments: { nodes: [] } } } } } })
  failCase('next page without a cursor', { 'comments:': { data: { repository: { issueOrPullRequest: { __typename: 'Issue', comments: { pageInfo: { hasNextPage: true, endCursor: null }, nodes: [] } } } } } })
  failCase('repeated cursor', { 'comments:': commentsPage('Issue', [], 'c1'), 'comments:c1': commentsPage('Issue', [], 'c1') })
  failCase('login with a comma', { 'comments:': commentsPage('Issue', [user('a,b', 'OWNER')], null) })
  failCase('login with a newline', { 'comments:': commentsPage('Issue', [user('a\nlist=evil', 'OWNER')], null) })
  failCase('missing review page on a pull request', { 'comments:': commentsPage('PullRequest', [], null) }, PR_ENV)
  failCase('null node for a thread page', {
    'comments:': commentsPage('PullRequest', [], null),
    'reviews:': reviewsPage([], null),
    'threads:': threadsPage([thread('T9', [], 'x1')], null),
    'thread:T9:x1': { data: { node: null } },
  }, PR_ENV)
  failCase('empty issue number', { 'comments:': good }, { ISSUE_NUMBER: '' })
  failCase('non-numeric issue number', { 'comments:': good }, { ISSUE_NUMBER: '42; rm -rf /' })
  failCase('malformed repository', { 'comments:': good }, { REPO: 'not-a-slug' })
  failCase('payload login with a newline', { 'comments:': good }, { TRIGGER_LOGIN: 'a\nb', TRIGGER_ASSOC: 'OWNER' })
  failCase('empty mode', { 'comments:': good }, { MODE: '' })
  failCase('review mode', { 'comments:': good }, { MODE: 'review' })
  const fakePy = join(scratch, 'fake-python')
  mkdirSync(fakePy)
  writeFileSync(join(fakePy, 'python3'), `#!${process.execPath}\nprocess.stdout.write('list=' + process.env.RK_FAKE_LIST + '\\n')\n`)
  chmodSync(join(fakePy, 'python3'), 0o755)
  const fakePath = `${fakePy}:${BASE_PATH}`
  const shellLeak = failCase('shell check: review bot on implement', { 'comments:': good }, { RK_FAKE_LIST: `owner-a,${SELF_BOT},${REVIEW_BOT}` }, fakePath)
  check(shellLeak.stdout.includes('only the fix-pr route may trust'), 'shell check: the step names the review bot leak')
  failCase('shell check: review bot missing on fix-pr', { 'comments:': good }, { ...PR_ENV, RK_FAKE_LIST: `owner-a,${SELF_BOT}` }, fakePath)
  failCase('shell check: claude[bot] missing', { 'comments:': good }, { RK_FAKE_LIST: 'owner-a' }, fakePath)
  failCase('shell check: empty list', { 'comments:': good }, { RK_FAKE_LIST: '' }, fakePath)
  const shellOk = runStep({ 'comments:': good }, { RK_FAKE_LIST: `owner-a,${SELF_BOT}` }, fakePath)
  check(shellOk.status === 0 && shellOk.list === `owner-a,${SELF_BOT}`, `shell check: a well-formed implement list passes (${shellOk.stdout})`)
  const noPython = failCase('python3 missing', { 'comments:': good }, {}, fakeBin)
  check(noPython.stdout.includes('python3 is missing'), 'python3 missing: the error names the cause')
}

rmSync(scratch, { recursive: true, force: true })
if (failures.length) {
  console.log(`Comment author integration: ${failures.length} of ${checks} checks failed:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log(`Comment author integration: all ${checks} checks passed.`)
