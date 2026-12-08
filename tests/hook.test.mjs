import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const hook = path.join(repoRoot, 'hooks', 'guard-easy-query.mjs')

function runHook(payload) {
  const result = spawnSync(process.execPath, [hook], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 10000,
    env: { ...process.env, CLAUDE_PROJECT_DIR: '', DEVIN_PROJECT_DIR: '' },
  })
  assert.equal(result.status, 0, `hook should fail open; stderr=${result.stderr}`)
  assert.equal(result.stderr, '', 'hook should not print errors on valid input')
  return result.stdout.trim() ? JSON.parse(result.stdout.trim()) : null
}

function tempProject(files = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'easy-query-hook-'))
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

function preToolUse({ file, content, cwd, toolInput, tool }) {
  return {
    hook_event_name: 'PreToolUse',
    tool_name: tool || 'Write',
    cwd,
    tool_input: toolInput || { file_path: file, content },
  }
}

const EQ_BUILD = 'implementation("com.easy-query:sql-core")'
const EQ_ENTITY = [
  'import com.easy.query.core.annotation.Table;',
  'import com.easy.query.core.annotation.EntityProxy;',
  '@Table("user")',
  '@EntityProxy',
  'public class User implements ProxyEntityAvailable<User, UserProxy> {}',
].join('\n')

test('block: other ORM in an EasyQuery project', () => {
  const root = tempProject({ 'build.gradle.kts': EQ_BUILD })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'src/main/java/app/UserRepository.java',
    content: `${EQ_ENTITY}\nimport org.apache.ibatis.session.SqlSession;\n`,
  }))
  assert.equal(output.decision, 'block')
  assert.equal(output.hookSpecificOutput.permissionDecision, 'deny')
  assert.match(output.reason, /EQ-OTHER-ORM/)
  rmSync(root, { recursive: true, force: true })
})

test('allow: same code outside EasyQuery context gets no hook output', () => {
  const root = tempProject({ 'build.gradle.kts': 'implementation("org.mybatis:mybatis")' })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'src/main/java/app/UserRepository.java',
    content: 'import org.apache.ibatis.session.SqlSession;\nclass UserRepository {}\n',
  }))
  assert.equal(output, null)
  rmSync(root, { recursive: true, force: true })
})

test('allow: generic @Table in a non-EasyQuery project is not treated as EasyQuery', () => {
  const root = tempProject({ 'build.gradle.kts': 'implementation("org.hibernate:hibernate-core")' })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'src/main/java/app/Order.java',
    content: 'import javax.persistence.Table;\n@Table(name = "orders")\nclass Order {}\n',
  }))
  assert.equal(output, null)
  rmSync(root, { recursive: true, force: true })
})

test('block: unsafe physical delete without where', () => {
  const root = tempProject({ 'build.gradle.kts': EQ_BUILD })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'src/main/java/app/UserRepository.java',
    content: [
      'easyEntityQuery.deletable(User.class)',
      '  .disableLogicDelete()',
      '  .allowDeleteStatement(true)',
      '  .executeRows();',
    ].join('\n'),
  }))
  assert.equal(output.decision, 'block')
  assert.match(output.reason, /EQ-PHYSICAL-DELETE/)
  rmSync(root, { recursive: true, force: true })
})

test('allow with warning: physical delete with where', () => {
  const root = tempProject({ 'build.gradle.kts': EQ_BUILD })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'src/main/java/app/UserRepository.java',
    content: [
      'easyEntityQuery.deletable(User.class)',
      '  .disableLogicDelete()',
      '  .allowDeleteStatement(true)',
      '  .where(o -> o.id().eq(1))',
      '  .executeRows();',
    ].join('\n'),
  }))
  assert.equal(output.decision, undefined)
  assert.equal(output.hookSpecificOutput.permissionDecision, undefined)
  assert.match(output.hookSpecificOutput.additionalContext, /EQ-PHYSICAL-DELETE/)
  rmSync(root, { recursive: true, force: true })
})

test('allow with warning: physical delete where after allowDeleteStatement', () => {
  const root = tempProject({ 'build.gradle.kts': EQ_BUILD })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'src/main/java/app/UserRepository.java',
    content: [
      'easyEntityQuery.deletable(User.class)',
      '  .allowDeleteStatement(true)',
      '  .whereById(1)',
      '  .executeRows();',
    ].join('\n'),
  }))
  assert.equal(output.decision, undefined)
  assert.match(output.hookSpecificOutput.additionalContext, /EQ-PHYSICAL-DELETE/)
  rmSync(root, { recursive: true, force: true })
})

test('block: concatenated SQL', () => {
  const root = tempProject({ 'build.gradle.kts': EQ_BUILD, 'src/main/java/app/UserRepository.java': EQ_ENTITY })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'src/main/java/app/UserRepository.java',
    content: 'String sql = "SELECT id FROM users WHERE name = " + name;\n',
  }))
  assert.equal(output.decision, 'block')
  assert.match(output.reason, /EQ-RAW-SQL/)
  rmSync(root, { recursive: true, force: true })
})

test('block: KAPT in an EasyQuery Gradle build', () => {
  const root = tempProject({
    'build.gradle.kts': `${EQ_BUILD}\nplugins { kotlin("kapt") }`,
  })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'build.gradle.kts',
    content: `${EQ_BUILD}\nplugins { kotlin("kapt") }\nkapt("com.easy-query:sql-ksp-processor")`,
  }))
  assert.equal(output.decision, 'block')
  assert.match(output.reason, /EQ-KAPT/)
  rmSync(root, { recursive: true, force: true })
})

test('allow: commented-out violation does not block', () => {
  const root = tempProject({ 'build.gradle.kts': EQ_BUILD })
  const output = runHook(preToolUse({
    cwd: root,
    file: 'src/main/java/app/UserRepository.java',
    content: '// import org.apache.ibatis.session.SqlSession;\nclass UserRepository {}\n',
  }))
  assert.equal(output.decision, undefined)
  assert.match(output.hookSpecificOutput.additionalContext, /未发现阻断项/)
  rmSync(root, { recursive: true, force: true })
})

test('apply_patch input is extracted and blocked', () => {
  const patch = [
    '*** Begin Patch',
    '*** Update File: src/main/java/app/UserRepository.java',
    '@@',
    '+easyEntityQuery.deletable(User.class).allowDeleteStatement(true).executeRows();',
    '*** End Patch',
  ].join('\n')
  const output = runHook({
    hook_event_name: 'PreToolUse',
    cwd: repoRoot,
    tool_input: { input: patch },
  })
  assert.equal(output.decision, 'block')
})

test('post-edit context for EasyQuery files', () => {
  const root = tempProject({ 'build.gradle.kts': EQ_BUILD, 'src/main/java/app/UserRepository.java': EQ_ENTITY })
  const output = runHook({
    hook_event_name: 'PostToolUse',
    cwd: root,
    tool_input: {
      file_path: 'src/main/java/app/UserRepository.java',
      new_string: 'easyEntityQuery.queryable(User.class).toList();',
    },
  })
  assert.equal(output.hookSpecificOutput.hookEventName, 'PostToolUse')
  assert.match(output.hookSpecificOutput.additionalContext, /easy_query_check_code/)
  rmSync(root, { recursive: true, force: true })
})

test('session start only fires in an EasyQuery project', () => {
  const eqRoot = tempProject({ 'pom.xml': '<artifactId>easy-query</artifactId>' })
  const otherRoot = tempProject({ 'pom.xml': '<artifactId>mybatis</artifactId>' })
  try {
    assert.match(runHook({ hook_event_name: 'SessionStart', cwd: eqRoot }).hookSpecificOutput.additionalContext, /EasyQuery/)
    assert.equal(runHook({ hook_event_name: 'SessionStart', cwd: otherRoot }), null)
  } finally {
    rmSync(eqRoot, { recursive: true, force: true })
    rmSync(otherRoot, { recursive: true, force: true })
  }
})

test('malformed input fails open', () => {
  const result = spawnSync(process.execPath, [hook], { input: '{not json', encoding: 'utf8', timeout: 10000 })
  assert.equal(result.status, 0)
  assert.equal(result.stdout.trim(), '')
})
