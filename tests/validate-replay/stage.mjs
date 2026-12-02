import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { ReplayError, run, gitEnv, treeDigest } from './util.mjs'

const ENTRY = 'skills/validate-issue'
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/@^~+-]*$/

function inside(root, path) {
  const rel = relative(root, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function markdownLinks(text) {
  const links = []
  for (const match of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1]
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue
    links.push(target.split('#')[0])
  }
  return links.filter(Boolean)
}

function checkSymlinks(stageRoot) {
  const walk = (abs) => {
    const stat = lstatSync(abs)
    if (stat.isSymbolicLink()) {
      const target = readlinkSync(abs)
      const resolved = resolve(dirname(abs), target)
      if (isAbsolute(target) || !inside(stageRoot, resolved)) throw new ReplayError('stage', `symlink ${relative(stageRoot, abs)} -> ${target} escapes the staged tree`)
      if (!existsSync(resolved)) throw new ReplayError('stage', `symlink ${relative(stageRoot, abs)} -> ${target} has no target in the staged tree`)
      const real = realpathSync(abs)
      if (!inside(realpathSync(stageRoot), real)) throw new ReplayError('stage', `symlink ${relative(stageRoot, abs)} resolves outside the staged tree`)
      return
    }
    if (stat.isDirectory()) for (const name of readdirSync(abs)) walk(join(abs, name))
  }
  walk(stageRoot)
}

function closeDependencies(stageRoot, fetchExtra) {
  const entry = join(stageRoot, ENTRY)
  if (!existsSync(join(entry, 'SKILL.md'))) throw new ReplayError('stage', `the staged tree has no ${ENTRY}/SKILL.md`)
  const queue = readdirSync(entry).filter((name) => name.endsWith('.md')).map((name) => join(entry, name))
  const seen = new Set()
  const extras = []
  while (queue.length) {
    const file = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    for (const link of markdownLinks(readFileSync(file, 'utf8'))) {
      if (isAbsolute(link)) throw new ReplayError('stage', `${relative(stageRoot, file)} links to the absolute path ${link}`)
      const target = normalize(join(dirname(file), decodeURI(link)))
      if (!inside(stageRoot, target)) throw new ReplayError('stage', `${relative(stageRoot, file)} links to ${link}, which escapes the staged tree`)
      const rel = relative(stageRoot, target).split(sep).join('/')
      if (!existsSync(target)) {
        if (rel.startsWith('skills/') || !fetchExtra(rel, target)) throw new ReplayError('stage', `${relative(stageRoot, file)} links to ${link}, which is missing from the staged tree`)
        extras.push(rel)
      }
      if (lstatSync(target).isFile() && target.endsWith('.md')) queue.push(target)
    }
  }
  return { files: [...seen].map((file) => relative(stageRoot, file).split(sep).join('/')).sort(), extras: extras.sort() }
}

export function stageRef(repo, ref, dest) {
  if (!SAFE_REF.test(ref) || ref.includes('..')) throw new ReplayError('usage', `invalid ref ${JSON.stringify(ref)}`)
  const resolved = run('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { env: gitEnv() })
  if (resolved.status !== 0) throw new ReplayError('stage', `ref ${ref} does not resolve to a commit in ${repo}`)
  const commit = resolved.stdout.trim()
  if (run('git', ['-C', repo, 'cat-file', '-e', `${commit}:skills`], { env: gitEnv() }).status !== 0) throw new ReplayError('stage', `commit ${commit} has no skills tree`)
  mkdirSync(dest, { recursive: true })
  const archive = Bun.spawnSync(['git', '-C', repo, 'archive', '--format=tar', commit, '--', 'skills'], { env: gitEnv(), stdout: 'pipe', stderr: 'pipe' })
  if (archive.exitCode !== 0) throw new ReplayError('stage', `git archive ${commit} failed: ${archive.stderr.toString().trim()}`)
  const untar = Bun.spawnSync(['tar', '-x', '-f', '-', '-C', dest], { stdin: archive.stdout, stdout: 'pipe', stderr: 'pipe' })
  if (untar.exitCode !== 0) throw new ReplayError('stage', `extracting the skills tree of ${commit} failed: ${untar.stderr.toString().trim()}`)
  checkSymlinks(dest)
  const deps = closeDependencies(dest, (rel, target) => {
    const show = Bun.spawnSync(['git', '-C', repo, 'cat-file', 'blob', `${commit}:${rel}`], { env: gitEnv(), stdout: 'pipe', stderr: 'pipe' })
    if (show.exitCode !== 0) return false
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, show.stdout)
    return true
  })
  makeReadOnly(dest)
  return { kind: 'ref', ref, commit, digest: treeDigest(dest), dependencies: deps.files, extras: deps.extras, path: dest }
}

export function stageDir(source, dest) {
  const abs = resolve(source)
  if (!existsSync(abs) || !lstatSync(abs).isDirectory()) throw new ReplayError('usage', `--new-dir ${source} is not a directory`)
  let root
  let skills
  if (existsSync(join(abs, ENTRY, 'SKILL.md'))) {
    root = abs
    skills = join(abs, 'skills')
  } else if (existsSync(join(abs, 'validate-issue', 'SKILL.md'))) {
    root = dirname(abs)
    skills = abs
  } else {
    throw new ReplayError('stage', `${source} holds neither skills/validate-issue/SKILL.md nor validate-issue/SKILL.md`)
  }
  if (lstatSync(skills).isSymbolicLink()) throw new ReplayError('stage', `${skills} is a symlink; pass the directory it points to`)
  mkdirSync(dest, { recursive: true })
  const copy = (from, to) => {
    const stat = lstatSync(from)
    if (stat.isSymbolicLink()) {
      const target = readlinkSync(from)
      const resolvedTarget = resolve(dirname(from), target)
      if (isAbsolute(target) || !inside(skills, resolvedTarget)) throw new ReplayError('stage', `symlink ${relative(root, from)} -> ${target} escapes the supplied skill tree`)
      symlinkSync(target, to)
    } else if (stat.isDirectory()) {
      mkdirSync(to, { recursive: true })
      for (const name of readdirSync(from).sort()) copy(join(from, name), join(to, name))
    } else if (stat.isFile()) {
      writeFileSync(to, readFileSync(from))
      chmodSync(to, stat.mode & 0o755)
    } else {
      throw new ReplayError('stage', `${relative(root, from)} is no regular file, directory, or symlink`)
    }
  }
  copy(skills, join(dest, 'skills'))
  checkSymlinks(dest)
  const deps = closeDependencies(dest, (rel, target) => {
    const from = join(root, rel)
    if (!inside(root, from) || !existsSync(from) || !lstatSync(from).isFile()) return false
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, readFileSync(from))
    return true
  })
  makeReadOnly(dest)
  return { kind: 'dir', dir: abs, digest: treeDigest(dest), dependencies: deps.files, extras: deps.extras, path: dest }
}

export function makeReadOnly(dir) {
  const walk = (abs) => {
    const stat = lstatSync(abs)
    if (stat.isSymbolicLink()) return
    if (stat.isDirectory()) {
      for (const name of readdirSync(abs)) walk(join(abs, name))
      chmodSync(abs, 0o555)
    } else {
      chmodSync(abs, stat.mode & 0o111 ? 0o555 : 0o444)
    }
  }
  walk(dir)
}

export function makeWritable(dir) {
  if (existsSync(dir)) run('chmod', ['-R', 'u+w', dir])
}

