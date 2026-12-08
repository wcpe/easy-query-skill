# easy-query-skill

面向 [easy-query](https://github.com/dromara/easy-query) ORM 的多宿主 AI 编码插件，帮助智能体在
**Java、Kotlin（KSP）、Spring Boot** 中编写、修改、审查并测试使用 easy-query 的代码。同一套
`skills/easy-query/SKILL.md` 可被 **OpenAI Codex、Claude Code 和 Devin** 加载。

本 skill 采用**渐进式披露**：一个很薄的入口文件（`SKILL.md`）通过路由表把任务导向若干份内容稠密、
可直接复制的参考文档；每段示例代码都来自可验证来源——easy-query 框架源码（`sql-test`）或官方文档。

## 插件入口

仓库根同时包含可移植的 `plugin.json`，以及 Codex / Claude Code / Devin 三端清单。

| 宿主 | 清单 | 加载方式 |
|---|---|---|
| OpenAI Codex | `.codex-plugin/plugin.json` | `skills` 指向 `./skills/`，可附带插件展示元数据 |
| Claude Code | `.claude-plugin/plugin.json` | 自动加载 `skills/`，并提供 `/easy-query` 斜杠命令 |
| Devin | `.devin-plugin/plugin.json` | 通过仓库 URL 安装，技能按触发词自动加载 |

## Hook 与 MCP

- **Hook**：只在检测到 EasyQuery 项目或 EasyQuery 文件上下文时触发；启动时提醒先读技能，编辑前阻断其他 ORM 混用、拼接 SQL、无 where 物理删除与 KAPT，其他情况返回 `additionalContext`；异常时 fail-open。
- **MCP**：`easy_query_search` 搜索技能与参考文档；`easy_query_read` 读取文档；`easy_query_check_code` 做静态规范检查；`easy_query_info` 返回基线版本与文档清单。全部只读，版本跟随根 `plugin.json`。
- Hook 配置：Claude `hooks/hooks.json`、Codex `hooks/codex.json`、Devin 根 `hooks.json`。
- 三端编辑事件 matcher 统一为 `apply_patch|Edit|Write|MultiEdit|edit|write|str_replace_editor|replace`。

## 安装

### OpenAI Codex

```bash
codex plugin marketplace add <plugin-marketplaces 本地路径>
codex plugin add easy-query@wcpe
```

### Claude Code

```text
/plugin marketplace add wcpe/plugin-marketplaces
/plugin install easy-query@wcpe
```

### Devin

```bash
devin plugins install wcpe/easy-query-skill
```

### 只认技能目录的 agent

把 `skills/easy-query/` 整个目录复制到 agent 的技能目录即可。

## 目录结构

```text
easy-query-skill/
├── .mcp.json                     # Claude MCP 配置
├── .codex-mcp.json               # Codex MCP 配置
├── hooks.json                    # Devin Hook 配置
├── .claude-plugin/plugin.json    # Claude Code 清单
├── .codex-plugin/plugin.json     # Codex 清单
├── .devin-plugin/plugin.json     # Devin 清单
├── hooks/                        # 跨宿主 Hook 启动器与 EasyQuery 护栏
├── lib/easy-query-rules.mjs      # 共享静态规则
├── mcp/easy-query-mcp.mjs        # 只读 MCP server
├── commands/
│   └── easy-query.md            # Claude Code 斜杠命令
├── skills/easy-query/
│   ├── SKILL.md                 # 入口：触发条件、黄金规则、路由表、证据策略
│   ├── references/
│   │   ├── setup-kotlin.md      # Gradle KSP（不用 KAPT）、实体、初始化、infix DSL
│   │   ├── setup-java.md        # Maven APT、EasyQueryBootstrapper 初始化、实体
│   │   ├── setup-spring-boot.md # starter、application.yml、注入 EasyEntityQuery
│   │   ├── entity-mapping.md    # @Table/@Column/@Version/@LogicDelete/@Navigate、代理模型
│   │   ├── query.md             # where、动态条件、排序、select-DTO、limit、分页
│   │   ├── relation-query.md    # @Navigate、.include(...)、子查询、显式 join
│   │   ├── write.md             # 增删改、乐观锁、逻辑删除
│   │   ├── transaction.md       # beginTransaction try-with-resources 与 Spring @Transactional
│   │   ├── testing.md           # H2 内存库行为测试、.toSQL() 断言、SQL 监听捕获
│   │   ├── advanced.md          # 聚合/分组、code-first DDL、分库分表、多数据源
│   │   └── api-index.md         # 精确符号/包名速查 + 禁用项（MyBatis/JPA/QueryDSL）
│   └── evals/
│       └── evals.json           # 供 skill-creator 评测闭环使用的测试用例
└── tests/
    ├── plugin-manifests.test.mjs
    ├── hook.test.mjs
    └── mcp.test.mjs
```

## 设计原则

- **只用可验证的写法，不臆造 API。** 每段代码都标注来源：`源码验证`（框架源码/测试）或 `官方文档`，
  写在各参考文档末尾的 Sources 区块。skill 明确禁止输出 MyBatis-Plus / JPA / QueryDSL 等其他框架的语法。
- **渐进式披露。** `SKILL.md` 保持精简，深度内容下沉到 `references/`，智能体只按需加载所需的那一份。
- **Kotlin 一等公民**（基于 KSP），与 Java、Spring Boot 并列。

## 证据来源

- 框架源码：https://github.com/dromara/easy-query
- 官方文档：https://github.com/xuejmnet/easy-query-doc

## 评测

`skills/easy-query/evals/` 保留 skill-creator 评测闭环的测试用例。运行 `node --test` 会校验
四端清单与 MCP 配置、Hook 阻断/放行/上下文/fail-open，以及 MCP initialize/tools list/tools call。

## 许可

MIT
