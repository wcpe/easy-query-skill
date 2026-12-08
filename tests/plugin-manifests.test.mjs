import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (...parts) => JSON.parse(readFileSync(path.join(repoRoot, ...parts), 'utf8'))
const readText = (...parts) => readFileSync(path.join(repoRoot, ...parts), 'utf8')
const EXPORTED = ['plugin.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.devin-plugin/plugin.json']

test('four manifests agree on name, version, repository, and license', () => {
  const manifests = EXPORTED.map((file) => [file, readJson(...file.split('/'))])
  for (const [file, manifest] of manifests) {
    assert.equal(manifest.name, 'easy-query', `${file}: name`)
    assert.equal(manifest.version, '1.6.0', `${file}: version`)
    assert.equal(manifest.repository, 'https://github.com/wcpe/easy-query-skill', `${file}: repository`)
    assert.equal(manifest.license, 'MIT', `${file}: license`)
  }
  const root = readJson('plugin.json')
  for (const capability of ['skills', 'mcpServers', 'hooks']) {
    assert.equal(root[capability], undefined, `portable plugin.json stays metadata-only: ${capability}`)
  }
})

test('host manifests point at packaged skill, hook, and MCP files', () => {
  const codex = readJson('.codex-plugin', 'plugin.json')
  const claude = readJson('.claude-plugin', 'plugin.json')
  const devin = readJson('.devin-plugin', 'plugin.json')

  assert.equal(codex.skills, './skills/')
  assert.equal(codex.hooks, './hooks/codex.json')
  assert.equal(codex.mcpServers, './.codex-mcp.json')
  assert.equal(claude.hooks, './hooks/hooks.json')
  assert.equal(devin.hooks, './hooks.json')

  const files = [
    'skills/easy-query/SKILL.md',
    'skills/easy-query/references',
    'skills/easy-query/evals/evals.json',
    'commands/easy-query.md',
    'hooks.json',
    'hooks/hooks.json',
    'hooks/codex.json',
    'hooks/run-hook.mjs',
    'hooks/guard-easy-query.mjs',
    'lib/easy-query-rules.mjs',
    '.mcp.json',
    '.codex-mcp.json',
    'mcp/easy-query-mcp.mjs',
    'LICENSE',
  ]
  for (const file of files) assert.ok(existsSync(path.join(repoRoot, file)), `missing ${file}`)

  for (const [file, relative] of [
    ['hooks/codex.json', codex.hooks],
    ['hooks/hooks.json', claude.hooks],
  ]) {
    assert.ok(existsSync(path.join(repoRoot, relative.replace(/^\.\//, ''))), `${file}: target exists`)
    readJson(...relative.replace(/^\.\//, '').split('/'))
  }
  for (const file of ['.mcp.json', '.codex-mcp.json', 'hooks.json']) readJson(file)

  const devinMcp = devin.mcpServers['easy-query']
  assert.equal(devinMcp.command, 'node')
  assert.equal(devinMcp.args[0], 'mcp/easy-query-mcp.mjs')

  const skill = readText('skills', 'easy-query', 'SKILL.md')
  const frontmatter = skill.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  assert.ok(frontmatter, 'SKILL.md must have YAML frontmatter')
  const nameLine = frontmatter[1].split(/\r?\n/).find((line) => /^name:\s*/.test(line))
  assert.equal(nameLine.replace(/^name:\s*/, '').trim(), 'easy-query')
  assert.match(frontmatter[1], /^description:\s*\S/m, 'SKILL.md description')
})

test('MCP configs resolve the same server entrypoint', () => {
  const skillPath = path.join(repoRoot, 'mcp', 'easy-query-mcp.mjs')
  const claudeEntry = readJson('.mcp.json').mcpServers['easy-query']
  assert.equal(claudeEntry.command, 'node')
  assert.deepEqual(claudeEntry.args, ['${CLAUDE_PLUGIN_ROOT}/mcp/easy-query-mcp.mjs'])

  const codexEntry = readJson('.codex-mcp.json').mcpServers['easy-query']
  assert.equal(codexEntry.command, 'node')
  assert.deepEqual(codexEntry.args, ['./mcp/easy-query-mcp.mjs'])
  assert.equal(codexEntry.cwd, '.')

  const devinEntry = readJson('.devin-plugin', 'plugin.json').mcpServers['easy-query']
  assert.equal(devinEntry.command, 'node')
  assert.deepEqual(devinEntry.args, ['mcp/easy-query-mcp.mjs'])
  assert.equal(devinEntry.cwd, '.')
  assert.ok(existsSync(skillPath))
})

test('all hook manifests use the same edit matcher and launcher', () => {
  const matcher = 'apply_patch|Edit|Write|MultiEdit|edit|write|str_replace_editor|replace'
  for (const file of ['hooks/codex.json', 'hooks/hooks.json']) {
    const config = readJson(...file.split('/'))
    const raw = readText(...file.split('/'))
    assert.equal(raw.trim(), JSON.stringify(config, null, 2), `${file}: 2-space JSON formatting`)
    for (const event of ['PreToolUse', 'PostToolUse']) {
      const entry = config.hooks[event]
      assert.ok(Array.isArray(entry) && entry.length === 1, `${file}: ${event}`)
      assert.equal(entry[0].matcher, matcher, `${file}: ${event} matcher`)
      assert.match(entry[0].hooks[0].command, /hooks\/run-hook\.mjs/)
      assert.match(entry[0].hooks[0].command, /guard-easy-query\.mjs$/)
    }
    assert.equal(config.hooks.SessionStart[0].hooks[0].type, 'command')
  }

  const devin = readJson('hooks.json')
  for (const event of ['PreToolUse', 'PostToolUse']) {
    assert.equal(devin[event][0].matcher, matcher, `hooks.json: ${event} matcher`)
    assert.match(devin[event][0].hooks[0].command, /hooks\/run-hook\.mjs/)
  }
})
