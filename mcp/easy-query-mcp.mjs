#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkCode } from '../lib/easy-query-rules.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = resolve(HERE, '..')
const SKILL_ROOT = resolve(PLUGIN_ROOT, 'skills', 'easy-query')

function pluginVersion() {
  try {
    return JSON.parse(readFileSync(join(PLUGIN_ROOT, 'plugin.json'), 'utf8')).version || '1.6.0'
  } catch {
    return '1.6.0'
  }
}

const SERVER = { name: 'easy-query', version: pluginVersion() }
const READ_ONLY = { readOnlyHint: true }

const TOOLS = [
  {
    name: 'easy_query_search',
    description: '在 EasyQuery 技能与 references 中搜索 API、实体、查询、事务、测试等主题。只读。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索词，例如 EasyEntityQuery、分页、KSP、逻辑删除' },
        limit: { type: 'number', description: '返回条数，默认 8，最大 30' },
      },
      required: ['query'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'easy_query_read',
    description: '读取 SKILL.md 或 references 下的指定文档全文；只允许技能内文档。只读。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'SKILL.md 或 references/query.md 等' },
      },
      required: ['name'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'easy_query_check_code',
    description: '对 EasyQuery 代码做静态规范检查：其他 ORM 混用、拼接 SQL、无 where 物理删除、KAPT、实体代理、内存分页等。只读。',
    inputSchema: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: '文件路径或示例文件名' },
        content: { type: 'string', description: '要检查的代码' },
      },
      required: ['content'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'easy_query_info',
    description: '返回技能基线版本、文档数量与可用 reference 列表。只读。',
    inputSchema: { type: 'object', properties: {} },
    annotations: READ_ONLY,
  },
]

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

function ok(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function error(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

function text(value, isError = false) {
  return { content: [{ type: 'text', text: value }], isError }
}

function walkMarkdown(dir) {
  const files = []
  for (const name of readdirSync(dir)) {
    const file = join(dir, name)
    const stat = statSync(file)
    if (stat.isDirectory()) files.push(...walkMarkdown(file))
    else if (name.endsWith('.md')) files.push(file)
  }
  return files
}

function docs() {
  return [join(SKILL_ROOT, 'SKILL.md'), ...walkMarkdown(join(SKILL_ROOT, 'references'))]
}

function docName(file) {
  return relative(SKILL_ROOT, file).replace(/\\/g, '/')
}

function readDoc(name) {
  const normalized = String(name || '').replace(/\\/g, '/')
  const allowed = new Set(docs().map(docName))
  if (!allowed.has(normalized)) throw new Error(`不允许读取: ${normalized}`)
  return readFileSync(join(SKILL_ROOT, normalized), 'utf8')
}

function searchDocs(query, limit) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  const results = []
  for (const file of docs()) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((line, index) => {
      const lower = line.toLowerCase()
      const score = terms.reduce((sum, term) => sum + (lower.includes(term) ? 1 : 0), 0)
      if (score > 0) {
        results.push({
          file: docName(file),
          line: index + 1,
          score,
          text: line.trim().slice(0, 240),
        })
      }
    })
  }
  return results
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file) || a.line - b.line)
    .slice(0, Math.max(1, Math.min(Number(limit) || 8, 30)))
}

function info() {
  const skill = readFileSync(join(SKILL_ROOT, 'SKILL.md'), 'utf8')
  const baseline = skill.match(/Analysis baseline:\s*easy-query\s*\*\*([^*]+)\*\*/i)
  const names = docs().map(docName)
  return text(JSON.stringify({
    name: SERVER.name,
    version: SERVER.version,
    baseline: baseline ? baseline[1] : 'unknown',
    docCount: names.length,
    docs: names,
  }, null, 2))
}

function requiredString(args, name) {
  const value = args[name]
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} 必须是非空字符串`)
  return value
}

function handle(message) {
  const { id, method, params } = message
  if (method === 'initialize') {
    const protocolVersion = params && typeof params.protocolVersion === 'string'
      ? params.protocolVersion
      : '2024-11-05'
    return ok(id, {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: SERVER,
    })
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return
  if (method === 'ping') return ok(id, {})
  if (method === 'tools/list') return ok(id, { tools: TOOLS })
  if (method === 'tools/call') {
    const name = params && params.name
    const args = (params && params.arguments) || {}
    try {
      if (name === 'easy_query_search') {
        const query = requiredString(args, 'query')
        return ok(id, text(JSON.stringify({ results: searchDocs(query, args.limit) }, null, 2)))
      }
      if (name === 'easy_query_read') return ok(id, text(readDoc(requiredString(args, 'name'))))
      if (name === 'easy_query_check_code') {
        const content = requiredString(args, 'content')
        const filename = typeof args.filename === 'string' && args.filename.trim()
          ? args.filename
          : 'snippet.java'
        return ok(id, text(JSON.stringify(checkCode(filename, content), null, 2)))
      }
      if (name === 'easy_query_info') return ok(id, info())
      return error(id, -32601, `unknown tool: ${name}`)
    } catch (err) {
      return ok(id, text(`工具执行异常：${err.message}`, true))
    }
  }
  if (id !== undefined) error(id, -32601, `method not found: ${method}`)
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    let message
    try {
      message = JSON.parse(line)
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      continue
    }
    try {
      handle(message)
    } catch (err) {
      if (message && message.id !== undefined) {
        send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: err.message } })
      }
    }
  }
})
