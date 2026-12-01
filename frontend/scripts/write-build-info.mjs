import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')
const outputDir = resolve(repoRoot, 'annotation_app/static')
const outputFile = resolve(outputDir, '.build-info')

function git(args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  } catch {
    return null
  }
}

function buildInfo() {
  const hash = git(['rev-parse', 'HEAD:frontend'])
  if (!hash) {
    return 'unknown'
  }
  const status = git(['status', '--porcelain', '--', 'frontend'])
  if (status) {
    return `${hash}-dirty`
  }
  return hash
}

mkdirSync(outputDir, { recursive: true })
writeFileSync(outputFile, `${buildInfo()}\n`, 'utf8')
