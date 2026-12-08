#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  SKILL_ROOT,
  checkCode,
  detectProject,
  extractAddedText,
  extractFilePath,
  isEasyQueryContext,
} from '../lib/easy-query-rules.mjs'

function output(payload) {
  process.stdout.write(JSON.stringify(payload) + '\n')
}

function readInput() {
  return new Promise((resolveInput, reject) => {
    let raw = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => { raw += chunk })
    process.stdin.on('end', () => {
      try { resolveInput(JSON.parse(raw || '{}')) } catch (error) { reject(error) }
    })
    process.stdin.on('error', reject)
  })
}

function projectCwd(input) {
  return input.cwd ||
    process.env.DEVIN_PROJECT_DIR ||
    process.env.CLAUDE_PROJECT_DIR ||
    process.cwd()
}

function existingText(filePath, cwd) {
  if (!filePath) return ''
  try {
    const absolute = resolve(cwd, filePath)
    return existsSync(absolute) ? readFileSync(absolute, 'utf8') : ''
  } catch {
    return ''
  }
}

function contextOutput(event, lines) {
  output({
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: lines.filter(Boolean).join('\n'),
    },
  })
}

function findingLines(findings) {
  return findings.map((finding) => `[${finding.ruleId}] ${finding.message}`)
}

async function main() {
  const input = await readInput()
  const event = input.hook_event_name
  const cwd = projectCwd(input)

  if (event === 'SessionStart') {
    if (!detectProject(cwd, input.session_id)) return
    contextOutput(event, [
      `检测到 EasyQuery 项目。修改实体、查询、写入或事务前先读 ${SKILL_ROOT}/SKILL.md，按路由表只加载相关 references。`,
      '生成的代码优先使用 EasyEntityQuery；完成后运行 easy_query_check_code 与项目测试。',
    ])
    return
  }

  if (event !== 'PreToolUse' && event !== 'PostToolUse') return

  const text = extractAddedText(input.tool_input)
  const filePath = extractFilePath(input.tool_input)
  if (!text.trim()) return

  const project = detectProject(cwd)
  const context = isEasyQueryContext(filePath, text, existingText(filePath, cwd), { project, cwd })
  if (!context) return

  const result = checkCode(filePath, text, { easyQueryProject: project })
  const errors = result.findings.filter((finding) => finding.severity === 'ERROR')
  const warnings = result.findings.filter((finding) => finding.severity === 'WARN')

  if (event === 'PreToolUse' && errors.length) {
    const reason = '[easy-query] 检测到与 EasyQuery 规范冲突的写法，已拦下本次修改：\n' +
      errors.map((finding) => `- ${finding.ruleId}: ${finding.message}`).join('\n') +
      `\n请先读 ${SKILL_ROOT}/SKILL.md 与对应 reference，再改用 EasyEntityQuery/EasyQueryClient。`
    output({
      decision: 'block',
      reason,
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    })
    return
  }

  if (event === 'PreToolUse') {
    const lines = warnings.length
      ? [
          '[easy-query] 本次修改未被阻断，但有以下告警：',
          ...findingLines(warnings),
          '请按 SKILL 对应 reference 确认后再交付。',
        ]
      : [
          '[easy-query] 已按 EasyQuery 规则检查，未发现阻断项。',
          `修改前按 ${SKILL_ROOT}/SKILL.md 的路由表只加载相关 reference；完成后运行 easy_query_check_code 与项目测试。`,
        ]
    contextOutput(event, lines)
    return
  }

  const lines = []
  if (errors.length) {
    lines.push('[easy-query] 本次修改包含阻断级问题，请在提交前修复：')
    lines.push(...findingLines(errors))
  }
  if (warnings.length) {
    lines.push('[easy-query] 本次修改有需要人工确认的告警：')
    lines.push(...findingLines(warnings))
  }
  if (!lines.length) {
    lines.push('[easy-query] 已修改 EasyQuery 相关代码。')
  }
  lines.push('建议调用 MCP `easy_query_check_code` 做一次静态检查，并按 references/testing.md 运行最小测试。')
  contextOutput(event, lines)
}

process.stdin.on('error', () => process.exit(0))
process.stdout.on('error', () => process.exit(0))

main().catch((error) => {
  process.stderr.write(`[easy-query] ${error && error.message ? error.message : String(error)}\n`)
  process.exit(0)
})
