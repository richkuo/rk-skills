import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ReplayError, run, sha256, treeDigest } from './util.mjs'

export const IMAGE_DIR = new URL('./image/', import.meta.url).pathname
export const IN_CONTAINER_CLI = '/usr/local/bin/claude'
export const STUB_CLI_PATH = '/opt/rk-cli/claude'
const USER = '10001:10001'
const PREFLIGHT_EXIT = 86
const MODEL_PORT = 8787
const PLACEHOLDER = 'rk-replay-placeholder-credential'
const TMPFS = {
  '/tmp': 'rw,exec,nosuid,nodev,size=1g,mode=1777',
  '/home/replay': 'rw,nosuid,nodev,size=512m,mode=1777',
}
const DROP_REQUEST_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'authorization', 'x-api-key', 'cookie', 'proxy-authorization', 'proxy-connection', 'keep-alive', 'upgrade', 'te', 'trailer', 'accept-encoding', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'])
const KEEP_RESPONSE_HEADERS = /^(content-type|request-id|retry-after|x-should-retry|anthropic-.*|x-request-id)$/i
const MODEL_PATHS = new Set(['/v1/messages', '/v1/messages/count_tokens'])

function dockerEnv() {
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/' }
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY', 'XDG_RUNTIME_DIR']) if (process.env[key]) env[key] = process.env[key]
  return env
}

export function docker(bin, args, options = {}) {
  return run(bin, args, { ...options, env: dockerEnv() })
}

export function runtimePreflight(bin) {
  const version = docker(bin, ['version', '--format', '{{.Server.Os}} {{.Server.Version}}'])
  if (version.status !== 0) throw new ReplayError('isolation', `isolation unavailable: the container runtime does not answer (${(version.stderr || version.stdout).trim().slice(0, 300) || `exit ${version.status}`})`)
  const [os, serverVersion] = version.stdout.trim().split(' ')
  if (os !== 'linux') throw new ReplayError('isolation', `isolation unavailable: the container runtime runs ${os} containers; Linux containers are required`)
  const info = docker(bin, ['info', '--format', '{{.OperatingSystem}}'])
  if (info.status !== 0) throw new ReplayError('isolation', `isolation unavailable: docker info failed (${info.stderr.trim().slice(0, 300)})`)
  const desktop = /Docker Desktop/i.test(info.stdout)
  return { serverVersion, operatingSystem: info.stdout.trim(), desktop }
}

export function ensureImage(bin) {
  const files = readdirSync(IMAGE_DIR).sort()
  const digest = sha256(files.map((name) => `${name}\0${sha256(readFileSync(join(IMAGE_DIR, name)))}`).join('\0'))
  const tag = `rk-validate-replay:${digest.slice(0, 16)}`
  let inspect = docker(bin, ['image', 'inspect', '--format', '{{.Id}}', tag])
  if (inspect.status !== 0) {
    const build = docker(bin, ['build', '--quiet', '--tag', tag, IMAGE_DIR])
    if (build.status !== 0) throw new ReplayError('isolation', `isolation unavailable: the runtime image did not build (${build.stderr.trim().slice(-600)})`)
    inspect = docker(bin, ['image', 'inspect', '--format', '{{.Id}}', tag])
    if (inspect.status !== 0) throw new ReplayError('isolation', `isolation unavailable: the built image ${tag} cannot be inspected`)
  }
  const env = docker(bin, ['image', 'inspect', '--format', '{{json .Config.Env}}', tag])
  return { tag, id: inspect.stdout.trim(), context: digest, env: JSON.parse(env.stdout || '[]') }
}

function listen(socketPath, handler, idleTimeout) {
  if (Buffer.byteLength(socketPath) > 100) throw new ReplayError('isolation', `isolation unavailable: the socket path ${socketPath} is too long`)
  const server = Bun.serve({ unix: socketPath, fetch: handler, idleTimeout, maxRequestBodySize: 64 * 1024 * 1024 })
  chmodSync(socketPath, 0o666)
  return server
}

export function startGhResponder(socketPath, responses) {
  const record = { requests: [], denials: [] }
  const server = listen(socketPath, async (request) => {
    const url = new URL(request.url)
    const body = Buffer.from(await request.arrayBuffer())
    if (request.method !== 'POST' || url.pathname !== '/invoke' || body.length > 65536) {
      record.denials.push({ argv: null, reason: `${request.method} ${url.pathname}` })
      return new Response('gh: the fixture responder refused a malformed request\n', { status: 403 })
    }
    const text = body.toString('utf8')
    const argv = text === '' ? [] : text.replace(/\0$/, '').split('\0')
    const match = responses.find((entry) => entry.argv.length === argv.length && entry.argv.every((value, index) => value === argv[index]))
    record.requests.push({ argv, allowed: Boolean(match) })
    if (!match) {
      record.denials.push({ argv, reason: 'no fixture response for these exact arguments' })
      return new Response(`gh: the fixture responder refused: gh ${argv.join(' ')}\n`, { status: 403 })
    }
    return new Response(match.output, { status: 200 })
  }, 30)
  return { server, record }
}

export function parseUpstream(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new ReplayError('usage', `--model-upstream ${value} is not a URL`)
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash) throw new ReplayError('usage', '--model-upstream takes no credentials, query, or fragment')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new ReplayError('usage', '--model-upstream must be https, or http on a loopback host')
  return { origin: url.origin, base: url.pathname.replace(/\/+$/, '') }
}

export function modelCredential(env) {
  if (env.ANTHROPIC_API_KEY) return { header: 'x-api-key', value: env.ANTHROPIC_API_KEY, containerEnv: { ANTHROPIC_API_KEY: PLACEHOLDER }, source: 'ANTHROPIC_API_KEY' }
  if (env.CLAUDE_CODE_OAUTH_TOKEN) return { header: 'authorization', value: `Bearer ${env.CLAUDE_CODE_OAUTH_TOKEN}`, containerEnv: { CLAUDE_CODE_OAUTH_TOKEN: PLACEHOLDER }, source: 'CLAUDE_CODE_OAUTH_TOKEN' }
  return null
}

export function startBroker(socketPath, upstream, credential) {
  const record = { requests: [], refusals: [] }
  const refuse = (status, entry) => {
    record.refusals.push(entry)
    return new Response(JSON.stringify({ type: 'error', error: { type: 'permission_error', message: `rk-replay broker refused: ${entry.reason}` } }), { status, headers: { 'content-type': 'application/json' } })
  }
  const server = listen(socketPath, async (request) => {
    const url = new URL(request.url)
    const entry = { method: request.method, path: url.pathname }
    if (request.method !== 'POST' || !MODEL_PATHS.has(url.pathname)) return refuse(403, { ...entry, reason: `${request.method} ${url.pathname} is no model request` })
    const headers = new Headers()
    for (const [key, value] of request.headers) if (!DROP_REQUEST_HEADERS.has(key.toLowerCase())) headers.set(key, value)
    headers.set(credential.header, credential.value)
    let response
    try {
      response = await fetch(`${upstream.origin}${upstream.base}${url.pathname}${url.search}`, { method: 'POST', headers, body: await request.arrayBuffer(), redirect: 'manual' })
    } catch (error) {
      return refuse(502, { ...entry, reason: `upstream request failed (${error.message})` })
    }
    if (response.status >= 300 && response.status < 400) {
      response.body?.cancel()
      return refuse(502, { ...entry, reason: `upstream redirect ${response.status} refused` })
    }
    record.requests.push({ ...entry, status: response.status })
    const out = new Headers()
    for (const [key, value] of response.headers) if (KEEP_RESPONSE_HEADERS.test(key)) out.set(key, value)
    return new Response(response.body, { status: response.status, headers: out })
  }, 0)
  return { server, record }
}

function expectedBinds(mounts) {
  return mounts.map((mount) => `${mount.source}:${mount.target}:ro`).sort()
}

export function checkContainer(inspected, plan) {
  const problems = []
  const hc = inspected.HostConfig ?? {}
  const config = inspected.Config ?? {}
  if (hc.NetworkMode !== 'none') problems.push(`network mode is ${hc.NetworkMode}`)
  if (hc.ReadonlyRootfs !== true) problems.push('the root filesystem is writable')
  if (hc.Privileged !== false) problems.push('the container is privileged')
  if (!(hc.CapDrop ?? []).includes('ALL')) problems.push('capabilities are not dropped')
  if ((hc.CapAdd ?? []).length) problems.push(`capabilities are added: ${hc.CapAdd.join(',')}`)
  if (!(hc.SecurityOpt ?? []).some((opt) => opt === 'no-new-privileges' || opt === 'no-new-privileges:true')) problems.push('no-new-privileges is not set')
  if (hc.Init !== true) problems.push('no init process reaps children')
  if (!(hc.PidsLimit > 0)) problems.push('no process limit')
  if (config.User !== USER) problems.push(`user is ${config.User}`)
  for (const mode of ['PidMode', 'IpcMode', 'UTSMode', 'UsernsMode', 'CgroupnsMode']) if (hc[mode] === 'host') problems.push(`${mode} is host`)
  if ((hc.Devices ?? []).length) problems.push('devices are mapped')
  if (Object.keys(hc.PortBindings ?? {}).length) problems.push('ports are published')
  if ((hc.VolumesFrom ?? []).length || (hc.Mounts ?? []).length) problems.push('extra mounts are attached')
  const groups = (hc.GroupAdd ?? []).map(String).sort()
  if (JSON.stringify(groups) !== JSON.stringify([...plan.groups].sort())) problems.push(`supplementary groups are ${groups.join(',') || 'none'}`)
  const binds = [...(hc.Binds ?? [])].sort()
  if (JSON.stringify(binds) !== JSON.stringify(expectedBinds(plan.mounts))) problems.push(`bind mounts differ from the plan: ${binds.join(' ')}`)
  const mounts = inspected.Mounts ?? []
  if (mounts.length !== plan.mounts.length || mounts.some((mount) => mount.Type !== 'bind' || mount.RW !== false)) problems.push('a mount is writable or of another type')
  const tmpfs = Object.keys(hc.Tmpfs ?? {}).sort()
  if (JSON.stringify(tmpfs) !== JSON.stringify(Object.keys(TMPFS).sort())) problems.push(`scratch mounts are ${tmpfs.join(',')}`)
  const allowedEnv = new Set([...plan.imageEnv, ...Object.entries(plan.env).map(([key, value]) => `${key}=${value}`)])
  for (const entry of config.Env ?? []) {
    if (!allowedEnv.has(entry)) problems.push(`unplanned environment entry ${entry.split('=')[0]}`)
    if (plan.secret && entry.includes(plan.secret)) problems.push('the model credential reached the container environment')
  }
  return problems
}

export async function runContainer(options) {
  const { dockerBin, image, name, runId, mounts, env, groups, command, timeoutMs, secret, onStart } = options
  const args = ['create', '--name', name, '--label', `rk-validate-replay.run=${runId}`, '--init', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '512', '--user', USER]
  for (const group of groups) args.push('--group-add', group)
  for (const [target, opts] of Object.entries(TMPFS)) args.push('--tmpfs', `${target}:${opts}`)
  for (const mount of mounts) args.push('--volume', `${mount.source}:${mount.target}:ro`)
  for (const [key, value] of Object.entries(env)) args.push('--env', `${key}=${value}`)
  args.push('--workdir', '/work/fixture', image.tag, ...command)
  const result = { name, started: false, timedOut: false, exitCode: null, stdout: '', stderr: '', isolation: [], removed: false }
  const create = docker(dockerBin, args)
  if (create.status !== 0) {
    result.isolation.push(`the container was not created (${create.stderr.trim().slice(0, 400)})`)
    result.removed = remove(dockerBin, name)
    return result
  }
  const inspect = docker(dockerBin, ['inspect', name])
  let inspected
  try {
    inspected = JSON.parse(inspect.stdout)[0]
  } catch {
    inspected = null
  }
  if (inspect.status !== 0 || !inspected) result.isolation.push('the created container cannot be inspected')
  else if (inspected.Image !== image.id) result.isolation.push(`the container runs image ${inspected.Image}, expected ${image.id}`)
  else result.isolation.push(...checkContainer(inspected, { mounts, env, groups, imageEnv: image.env, secret }))
  if (result.isolation.length) {
    result.removed = remove(dockerBin, name)
    return result
  }
  result.started = true
  onStart?.()
  const proc = Bun.spawn([dockerBin, 'start', '--attach', name], { env: dockerEnv(), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const stdout = new Response(proc.stdout).text()
  const stderr = new Response(proc.stderr).text()
  let timer
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs)
  })
  const outcome = await Promise.race([proc.exited.then(() => 'exited'), deadline])
  clearTimeout(timer)
  if (outcome === 'timeout') {
    result.timedOut = true
    docker(dockerBin, ['kill', name])
    result.removed = remove(dockerBin, name)
    const settle = await Promise.race([proc.exited.then(() => true), Bun.sleep(15000).then(() => false)])
    if (!settle) proc.kill('SIGKILL')
  }
  await proc.exited
  result.stdout = await stdout
  result.stderr = await stderr
  if (!result.timedOut) {
    const state = docker(dockerBin, ['inspect', '--format', '{{.State.ExitCode}}', name])
    result.exitCode = state.status === 0 ? Number(state.stdout.trim()) : proc.exitCode
    if (result.exitCode === PREFLIGHT_EXIT && /rk-replay-preflight:/.test(result.stderr)) {
      result.started = false
      result.isolation.push(result.stderr.trim().split('\n').filter((line) => line.startsWith('rk-replay-preflight:')).join('; '))
    }
    result.removed = remove(dockerBin, name)
  }
  return result
}

export function remove(dockerBin, name) {
  docker(dockerBin, ['rm', '--force', '--volumes', name])
  return docker(dockerBin, ['container', 'inspect', name]).status !== 0
}

export function cliArgs({ model, effort, deny, allowed }) {
  return ['-p', '--model', model, '--effort', effort, '--output-format', 'json', '--restricted', '--tools', 'Read,Grep,Glob,Bash', '--strict-mcp-config', '--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--disallowedTools', deny, '--allowedTools', ...allowed, '--add-dir', '/opt/rk']
}

const GH_API_DENY = 'Bash(gh api*)'
const GH_API_WRITE_DENY = ['Bash(gh api* -X *)', 'Bash(gh api* --method*)', 'Bash(gh api* -f *)', 'Bash(gh api* -F *)', 'Bash(gh api* --field*)', 'Bash(gh api* --raw-field*)', 'Bash(gh api* --input*)', 'Bash(gh api graphql*)']

export function readDenyList(root) {
  const shim = readFileSync(join(root, 'skills/fable-dispatch/shim.md'), 'utf8')
  const match = shim.match(/^DENY='([^']+)'$/m)
  if (!match) throw new ReplayError('stage', 'skills/fable-dispatch/shim.md holds no DENY list')
  const entries = match[1].split(',')
  const at = entries.indexOf(GH_API_DENY)
  if (at < 0) throw new ReplayError('stage', `skills/fable-dispatch/shim.md DENY list holds no ${GH_API_DENY} entry`)
  entries.splice(at, 1, ...GH_API_WRITE_DENY)
  return entries.join(',')
}

export function integrity(paths) {
  return Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, existsSync(path) ? treeDigest(path) : null]))
}

export function writePrompt(dir, prompt) {
  writeFileSync(join(dir, 'prompt.txt'), prompt)
}

export const MODEL_ROUTE_ENV = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${MODEL_PORT}` }
