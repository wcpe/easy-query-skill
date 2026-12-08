---
description: 使用 EasyQuery ORM 技能编写、迁移或审查 Java/Kotlin ORM 代码
argument-hint: "[查询、实体、事务、迁移或代码路径]"
---

围绕当前仓库执行 EasyQuery ORM 任务：**$ARGUMENTS**。

先读取 `${CLAUDE_PLUGIN_ROOT}/skills/easy-query/SKILL.md`，再根据任务类型选择实体映射、代理 DSL 查询、分页、事务、关系查询、写入删除或测试参考。

修改代码时避免 raw SQL、事务缺失和 MyBatis/JPA 与 EasyQuery 的错误混用；完成后运行与仓库技术栈匹配的最小测试或静态检查。
