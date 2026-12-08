import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const SKILL_ROOT = 'skills/easy-query'

const EASY_QUERY_MARKERS = [
  'easy-query',
  'easy_query',
  'com.easy.query',
  'easyentityquery',
  'easyqueryclient',
  'proxyentityavailable',
  '@entityproxy',
  '@navigate',
  '@logicdelete',
  'sql-ksp-processor',
  'sql-apt-processor',
  'easywherecondition',
  'cacheentityschema',
  'navigateflat',
]

const CODE_FILE = /\.(?:java|kt|kts|gradle|xml|sql)$/i
const GRADLE_FILE = /\.gradle(?:\.kts)?$/i

function hasEasyQueryMarker(text) {
  const value = String(text || '').toLowerCase()
  return EASY_QUERY_MARKERS.some((marker) => value.includes(marker))
}

function cleanPath(value) {
  return String(value || '').trim().replace(/^["']|["']$/g, '')
}

function patchText(toolInput) {
  const input = typeof toolInput === 'string' ? { command: toolInput } : (toolInput || {})
  return ['command', 'input', 'patch', 'diff', 'text']
    .map((key) => input[key])
    .find((value) => typeof value === 'string' && (
      value.includes('*** Begin Patch') || /^\*\*\* (?:Update|Add|Delete) File:/m.test(value)
    )) || ''
}

export function extractAddedText(toolInput) {
  const input = typeof toolInput === 'string' ? { command: toolInput } : (toolInput || {})
  const patch = patchText(input)
  if (patch) {
    return patch
      .split(/\r?\n/)
      .filter((line) => line.startsWith('+') && !/^\+\+\+ /.test(line))
      .map((line) => line.slice(1))
      .join('\n')
  }

  const parts = []
  for (const key of ['content', 'new_string', 'new_str', 'new_text', 'file_text', 'new_content', 'text']) {
    if (typeof input[key] === 'string' && input[key]) parts.push(input[key])
  }
  if (Array.isArray(input.edits)) {
    for (const edit of input.edits) {
      if (!edit || typeof edit !== 'object') continue
      for (const key of ['new_string', 'new_str', 'new_text', 'content', 'text']) {
        if (typeof edit[key] === 'string' && edit[key]) parts.push(edit[key])
      }
    }
  }
  return [...new Set(parts)].join('\n')
}

export function extractFilePath(toolInput) {
  const input = typeof toolInput === 'string' ? { command: toolInput } : (toolInput || {})
  for (const key of ['file_path', 'path', 'filename', 'file']) {
    if (typeof input[key] === 'string' && input[key].trim()) return cleanPath(input[key])
  }

  const patch = patchText(input)
  if (!patch) return ''
  const file = patch.match(/^\*\*\* (?:Update|Add|Delete) File:\s*(.+?)\s*$/m)
  if (file) return cleanPath(file[1])
  const move = patch.match(/^\*\*\* Move to:\s*(.+?)\s*$/m)
  return move ? cleanPath(move[1]) : ''
}

export function isCodeFile(filename) {
  const value = String(filename || '').replace(/\\/g, '/')
  if (!value) return false
  return CODE_FILE.test(value) || /(?:^|\/)gradle\/libs\.versions\.toml$/i.test(value)
}

export function isEasyQueryContext(filename, text, existing = '', options = {}) {
  if (hasEasyQueryMarker(`${text || ''}\n${existing || ''}`)) return true
  if (!isCodeFile(filename)) return false
  if (options.project === true) return true
  if (options.cwd && detectProject(options.cwd)) return true
  return false
}

const projectCache = new Map()

export function detectProject(cwd, cacheKey = '') {
  if (!cwd) return false
  const key = cacheKey ? `${cacheKey}\0${cwd}` : ''
  if (key && projectCache.has(key)) return projectCache.get(key)
  let current
  try {
    current = resolve(String(cwd))
    if (!existsSync(current)) {
      if (key) projectCache.set(key, false)
      return false
    }
    if (!statSync(current).isDirectory()) current = dirname(current)
  } catch {
    return false
  }

  let found = false
  for (let depth = 0; depth < 8; depth += 1) {
    for (const name of [
      'build.gradle.kts',
      'build.gradle',
      'settings.gradle.kts',
      'settings.gradle',
      'pom.xml',
      join('gradle', 'libs.versions.toml'),
    ]) {
      const file = join(current, name)
      if (!existsSync(file)) continue
      try {
        if (hasEasyQueryMarker(readFileSync(file, 'utf8'))) {
          found = true
          break
        }
      } catch {}
    }
    if (found) break
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  if (key) projectCache.set(key, found)
  return found
}

function maskComments(source) {
  let output = ''
  let state = 'code'
  let quote = ''

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    const next = source[index + 1]

    if (state === 'line') {
      if (char === '\n') {
        state = 'code'
        output += char
      } else {
        output += ' '
      }
      continue
    }

    if (state === 'block') {
      if (char === '*' && next === '/') {
        output += '  '
        index += 1
        state = 'code'
      } else {
        output += char === '\n' ? '\n' : ' '
      }
      continue
    }

    if (state === 'string') {
      output += char
      if (char === '\\') {
        if (index + 1 < source.length) {
          output += source[index + 1]
          index += 1
        }
        continue
      }
      if (char === quote) state = 'code'
      continue
    }

    if (char === '/' && next === '/') {
      output += '  '
      index += 1
      state = 'line'
      continue
    }
    if (char === '/' && next === '*') {
      output += '  '
      index += 1
      state = 'block'
      continue
    }
    if (char === '"' || char === "'" || char === '`') {
      state = 'string'
      quote = char
    }
    output += char
  }
  return output
}

function lineAt(text, index) {
  return text.slice(0, index).split(/\r?\n/).length
}

function add(findings, ruleId, severity, message, text, index) {
  findings.push({ ruleId, severity, message, line: lineAt(text, index) })
}

function stringLiterals(text) {
  const literals = []
  for (let index = 0; index < text.length; index += 1) {
    const quote = text[index]
    if (quote !== '"' && quote !== "'" && quote !== '`') continue
    let cursor = index + 1
    let value = ''
    while (cursor < text.length) {
      const char = text[cursor]
      if (char === '\\') {
        if (cursor + 1 < text.length) value += text[cursor + 1]
        cursor += 2
        continue
      }
      if (char === quote) break
      value += char
      cursor += 1
    }
    if (cursor < text.length) {
      literals.push({ start: index, end: cursor + 1, value })
      index = cursor
    }
  }
  return literals
}

function looksLikeSql(value) {
  const text = String(value || '')
  if (/^\s*select\s+(?:distinct\s+)?(?:\*|[\w."`\[\]]+(?:\s*\.\s*\*)?(?:\s*,\s*[\w."`\[\]]+(?:\s*\.\s*\*)?)*|[\w."`\[\]]+\s*\([^)]*\))\s+from\s+[\w."`\[\]]+/i.test(text)) return true
  if (/^\s*select\b[\s\S]*\b(?:from|where|join|order\s+by|group\s+by|limit)\s*$/i.test(text)) return true
  if (/^\s*(?:insert\s+into|update\s+[\w."`\[\]]+\s+set|delete\s+from|merge\s+into)\b/i.test(text)) return true
  return false
}

function findRawSql(text) {
  for (const literal of stringLiterals(text)) {
    if (!looksLikeSql(literal.value)) continue
    const before = text.slice(Math.max(0, text.lastIndexOf(';', literal.start) + 1), literal.start)
    const after = text.slice(literal.end, literal.end + 80)
    if (/^\s*\+/.test(after)) return literal.start
    if (literal.value.includes('${')) return literal.start
    if (/String\.format\s*\([^()]*$/i.test(before)) return literal.start
    if (/(?:\+|,)\s*$/.test(before)) return literal.start
  }
  return null
}

function deletionWindow(text, index) {
  const previous = text.lastIndexOf(';', index)
  const next = text.indexOf(';', index)
  if (previous >= 0) {
    return text.slice(previous + 1, next >= 0 ? next + 1 : text.length)
  }
  if (next >= 0) return text.slice(0, next + 1)

  const lines = text.split(/\r?\n/)
  const lineIndex = text.slice(0, index).split(/\r?\n/).length - 1
  let start = lineIndex

  for (let cursor = lineIndex; cursor >= 0 && cursor >= lineIndex - 24; cursor -= 1) {
    if (/\.(?:deletable|delete)\s*\(/.test(lines[cursor])) {
      start = cursor
      break
    }
    if (cursor < lineIndex && /^\s*(?:val|var|final|String)\b[^=]*=/.test(lines[cursor])) {
      start = cursor
      break
    }
    if (cursor < lineIndex && /;\s*$/.test(lines[cursor])) {
      start = cursor + 1
      break
    }
  }

  // The chain may put allowDeleteStatement(true) before .where(...), so scan
  // forward for the rest of the same fluent chain before deciding.
  let end = lineIndex
  for (let cursor = lineIndex + 1; cursor < lines.length && cursor <= lineIndex + 24; cursor += 1) {
    if (/^\s*\./.test(lines[cursor])) {
      end = cursor
      continue
    }
    if (!lines[cursor].trim()) continue
    break
  }
  return lines.slice(start, end + 1).join('\n')
}

export function checkCode(filename, content, options = {}) {
  const text = String(content || '')
  const code = maskComments(text)
  const lowerName = String(filename || '').toLowerCase()
  const findings = []

  const otherOrm = /\b(?:org\.apache\.ibatis|com\.baomidou\.mybatisplus|javax\.persistence|jakarta\.persistence|com\.querydsl|org\.jooq|org\.hibernate|org\.springframework\.data\.jpa)\b/i.exec(code)
  if (otherOrm) {
    add(findings, 'EQ-OTHER-ORM', 'ERROR', '检测到 MyBatis / JPA / QueryDSL / jOOQ / Hibernate；EasyQuery 任务中不要混用其他 ORM。', text, otherOrm.index)
  }

  const otherApi = /\b(?:QueryWrapper|LambdaQueryWrapper|EntityManager|JdbcTemplate|SqlSession|BaseMapper|JpaRepository|CrudRepository|DSLContext)\b/i.exec(code)
  if (otherApi) {
    add(findings, 'EQ-OTHER-API', 'ERROR', '检测到其他持久化 API；请改用 EasyEntityQuery / EasyQueryClient。', text, otherApi.index)
  }

  const rawSql = findRawSql(code)
  if (rawSql !== null) {
    add(findings, 'EQ-RAW-SQL', 'ERROR', '检测到字符串拼接 SQL；EasyQuery 使用代理 DSL 或参数绑定，不要拼 SQL。', text, rawSql)
  }

  for (const match of code.matchAll(/allowDeleteStatement\s*\(\s*true\s*\)/gi)) {
    const window = deletionWindow(code, match.index)
    if (/\bwhere(?:ById|ByIds|ByMap|Object|Or|And)?\s*(?:<[^>]*>)?\s*\(/i.test(window)) {
      add(findings, 'EQ-PHYSICAL-DELETE', 'WARN', '检测到物理删除，请确认 where 条件完整且已获得业务授权。', text, match.index)
    } else {
      add(findings, 'EQ-PHYSICAL-DELETE', 'ERROR', '物理删除必须带完整 where 条件；否则可能删全表。', text, match.index)
    }
  }

  const kapt = /\bkapt\b/i.exec(code)
  if (kapt && GRADLE_FILE.test(lowerName) && (hasEasyQueryMarker(code) || options.easyQueryProject === true)) {
    add(findings, 'EQ-KAPT', 'ERROR', 'EasyQuery Kotlin 代理生成应使用 KSP，不要用 KAPT。', text, kapt.index)
  }

  const firstOrNull = /\.firstOrNull\s*\(/.exec(code)
  if (firstOrNull) {
    add(findings, 'EQ-FIRST-OR-NULL', 'WARN', '唯一业务键查询优先使用 singleOrNull()；firstOrNull 会掩盖重复数据。', text, firstOrNull.index)
  }

  if (/@Table\b/.test(code) && !/@EntityProxy\b|ProxyEntityAvailable\b/.test(code)) {
    add(findings, 'EQ-ENTITY-PROXY', 'WARN', '实体缺少 @EntityProxy / ProxyEntityAvailable；确认 APT/KSP 代理已生成。', text, code.search(/@Table\b/))
  }

  const inMemory = /\.toList\s*\(\s*\)\s*\.(?:filter|sorted|map|limit)\s*\(/.exec(code)
  if (inMemory) {
    add(findings, 'EQ-IN-MEMORY', 'WARN', '不要把过滤/排序/分页放到 toList() 之后；尽量下推到 DSL。', text, inMemory.index)
  }

  return {
    filename,
    summary: {
      errors: findings.filter((finding) => finding.severity === 'ERROR').length,
      warnings: findings.filter((finding) => finding.severity === 'WARN').length,
    },
    findings,
  }
}
