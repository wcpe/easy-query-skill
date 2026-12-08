import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function startServer() {
  const child = spawn(process.execPath, [path.join(repoRoot, 'mcp', 'easy-query-mcp.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const pending = new Map()
  let nextId = 1

  createInterface({ input: child.stdout }).on('line', (line) => {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message.id === undefined) return
    const waiter = pending.get(message.id)
    if (!waiter) return
    pending.delete(message.id)
    if (message.error) waiter.reject(new Error(message.error.message || 'MCP error'))
    else waiter.resolve(message.result)
  })

  function request(method, params = {}) {
    const id = nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`timeout: ${method}`))
      }, 10000)
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value) },
        reject: (error) => { clearTimeout(timer); reject(error) },
      })
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  async function call(name, args = {}) {
    const result = await request('tools/call', { name, arguments: args })
    return { result, value: result?.content?.[0]?.text }
  }

  return {
    request,
    call,
    close() {
      child.stdin.end()
      child.kill()
    },
  }
}

test('initialize and tools/list match the SKILL contract', async () => {
  const server = startServer()
  try {
    const plugin = JSON.parse(readFileSync(path.join(repoRoot, 'plugin.json'), 'utf8'))
    const init = await server.request('initialize', { protocolVersion: '2024-11-05' })
    assert.equal(init.serverInfo.name, 'easy-query')
    assert.equal(init.serverInfo.version, plugin.version)
    assert.equal(init.protocolVersion, '2024-11-05')
    assert.deepEqual(init.capabilities, { tools: {} })

    const tools = await server.request('tools/list')
    const expected = ['easy_query_search', 'easy_query_read', 'easy_query_check_code', 'easy_query_info']
    assert.deepEqual(tools.tools.map((tool) => tool.name), expected)
    for (const tool of tools.tools) {
      assert.equal(tool.annotations.readOnlyHint, true, `${tool.name} read-only`)
      assert.equal(tool.inputSchema.type, 'object')
    }
    const skill = readFileSync(path.join(repoRoot, 'skills', 'easy-query', 'SKILL.md'), 'utf8')
    for (const name of expected) assert.ok(skill.includes('`' + name + '`'), `${name} documented in SKILL.md`)
  } finally {
    server.close()
  }
})

test('info reports plugin version, baseline, and docs', async () => {
  const server = startServer()
  try {
    const { value } = await server.call('easy_query_info')
    const info = JSON.parse(value)
    assert.equal(info.name, 'easy-query')
    assert.match(info.version, /^\d+\.\d+\.\d+/)
    assert.equal(info.baseline, '3.1.89-dev')
    assert.ok(info.docCount > 10)
    assert.ok(info.docs.includes('references/query.md'))
  } finally {
    server.close()
  }
})

test('search limits result count and respects allowed docs', async () => {
  const server = startServer()
  try {
    const { result, value } = await server.call('easy_query_search', { query: 'EasyEntityQuery', limit: 3 })
    assert.ok(!result.isError)
    const search = JSON.parse(value)
    assert.ok(search.results.length > 0)
    assert.ok(search.results.length <= 3)
    for (const hit of search.results) assert.match(hit.file, /^(?:SKILL\.md|references\/.+\.md)$/)

    const bad = await server.call('easy_query_read', { name: '../../plugin.json' })
    assert.equal(bad.result.isError, true)
    assert.match(bad.value, /不允许读取/)
  } finally {
    server.close()
  }
})

test('check_code matches hook rules', async () => {
  const server = startServer()
  try {
    const { value } = await server.call('easy_query_check_code', {
      filename: 'src/main/java/app/UserRepository.java',
      content: [
        'EasyEntityQuery query;',
        'String sql = "SELECT id FROM users WHERE id = " + id;',
        'easyEntityQuery.deletable(User.class).allowDeleteStatement(true).executeRows();',
      ].join('\n'),
    })
    const check = JSON.parse(value)
    assert.ok(check.summary.errors >= 2)
    assert.ok(check.findings.some((finding) => finding.ruleId === 'EQ-RAW-SQL'))
    assert.ok(check.findings.some((finding) => finding.ruleId === 'EQ-PHYSICAL-DELETE'))

    const invalid = await server.call('easy_query_search', { query: '' })
    assert.equal(invalid.result.isError, true)
    assert.match(invalid.value, /query/)

    await assert.rejects(
      server.call('not_a_tool'),
      /unknown tool: not_a_tool/,
    )
  } finally {
    server.close()
  }
})
