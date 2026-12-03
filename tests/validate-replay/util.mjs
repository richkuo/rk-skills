import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

export class ReplayError extends Error {
  constructor(kind, message) {
    super(message)
    this.kind = kind
  }
}

export function run(cmd, args, options = {}) {
  let proc
  try {
    proc = Bun.spawnSync([cmd, ...args], {
      cwd: options.cwd,
      env: options.env ?? { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/' },
      stdin: options.input === undefined ? 'ignore' : Buffer.from(options.input),
      stdout: 'pipe',
      stderr: 'pipe',
    })
  } catch (error) {
    return { status: 127, stdout: '', stderr: `${cmd} could not start: ${error.message}`, raw: Buffer.alloc(0) }
  }
  return { status: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString(), raw: proc.stdout }
}

export function gitEnv(extra = {}) {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: process.env.HOME ?? '/',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    ...extra,
  }
}

export function git(cwd, args, extraEnv) {
  const result = run('git', ['-C', cwd, ...args], { env: gitEnv(extraEnv) })
  if (result.status !== 0) throw new ReplayError('stage', `git ${args.join(' ')} failed in ${cwd}: ${result.stderr.trim()}`)
  return result.stdout.trim()
}

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

export function treeDigest(dir) {
  const hash = createHash('sha256')
  const walk = (abs, rel) => {
    const stat = lstatSync(abs)
    if (stat.isSymbolicLink()) {
      hash.update(`L ${rel}\0${readlinkSync(abs)}\0`)
    } else if (stat.isDirectory()) {
      hash.update(`D ${rel}\0`)
      for (const name of readdirSync(abs).sort()) walk(join(abs, name), rel ? `${rel}/${name}` : name)
    } else if (stat.isFile()) {
      hash.update(`F ${rel}\0${(stat.mode & 0o111) ? 'x' : '-'}\0`)
      hash.update(sha256(readFileSync(abs)))
      hash.update('\0')
    } else {
      hash.update(`O ${rel}\0`)
    }
  }
  walk(dir, '')
  return hash.digest('hex')
}

export function short(digest) {
  return digest.slice(0, 12)
}
