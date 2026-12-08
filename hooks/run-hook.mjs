#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const pluginRoot = resolve(scriptDir, '..')
const projectDir = process.env.DEVIN_PROJECT_DIR || process.env.CLAUDE_PROJECT_DIR || ''

function findNode() {
  if (process.execPath && existsSync(process.execPath)) return process.execPath
  for (const candidate of [
    process.env.NVM_BIN && join(process.env.NVM_BIN, 'node'),
    process.env.HOME && join(process.env.HOME, '.volta', 'bin', 'node'),
    '/usr/local/bin/node',
    '/opt/homebrew/bin/node',
    '/usr/bin/node',
  ].filter(Boolean)) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function main() {
  let host = ''
  const args = process.argv.slice(2)
  if (args[0] === '--host') {
    host = args[1] || ''
    args.splice(0, 2)
  }
  if (host === 'claude' && process.env.DEVIN_PLUGIN_ROOT) return 0
  const target = args[0] && join(scriptDir, args[0])
  const node = findNode()
  if (!target || !existsSync(target) || !node) return 0
  const child = spawn(node, [target], {
    cwd: projectDir && existsSync(projectDir) ? projectDir : process.cwd(),
    stdio: 'inherit',
    env: { ...process.env, AGENT_HOOK_HOST: host || process.env.AGENT_HOOK_HOST || '' },
  })
  child.on('exit', (code, signal) => process.exit(signal ? 0 : (code === 2 ? 2 : 0)))
  child.on('error', () => process.exit(0))
  return null
}

try {
  const result = main()
  if (typeof result === 'number') process.exit(result)
} catch {
  process.exit(0)
}
