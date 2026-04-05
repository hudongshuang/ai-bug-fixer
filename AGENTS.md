# AGENTS.md

本仓库用于实现“AI 自动修复前端 Bug”的本地 MVP。

## 文档优先级

按以下顺序对齐：

1. `PRD_AI_Bug_Fix_MVP.md`
2. `DEV_GUIDE_AI_BUG_FIX_MVP.md`
3. `specs/1.bootstrap-and-storage.md`
4. `specs/2.webhook-and-queue.md`
5. `specs/3.runner-and-pr-flow.md`

## 核心约束

- 仅支持前端仓库
- 只处理 GitHub `issues.labeled`
- issue 必须同时带 `bug` 和 `ai-fix`
- issue 模板至少包含：`问题描述`、`期望结果`、`实际结果`
- 只创建 Draft PR，不自动 merge
- 不直接修改默认分支，只允许任务分支
- 本期不引入 GitHub Actions
- 本期不引入 `@openai/codex-sdk`
- Codex 通过本机登录态执行，不使用 `OPENAI_API_KEY` / `CODEX_API_KEY`
- 验证只做 `npm run lint` 和 `npm run build`
- worker 保持单进程、单 worker

## 技术与目录

- 技术栈：Node.js、ESM JavaScript、Hono、Octokit、SQLite、`codex exec`
- 业务代码必须使用 JavaScript 开发。这是明确要求，不使用 TypeScript 编写业务实现；仓库中可以保留脚手架自带的 `tsconfig.json`，仅用于配合现有构建流程输出 `dist/`
- 服务入口：`src/index.js`
- 数据库：`data/app.db`
- 工作区：`workspaces/issue-<issue_number>/`
- 不要重新引入 `src/server.js`

## 环境变量

只使用以下变量：

- `GITHUB_TOKEN`
- `GITHUB_WEBHOOK_SECRET`
- `REPO_CLONE_URL`
- `PORT`

固定约定：

- `PORT` 默认 `3033`
- 数据库路径固定为 `./data/app.db`
- 工作区根目录固定为 `./workspaces`
- 维护 `.env.local.example`
- `.env.local` 不提交

## 状态机

统一使用：

- `accepted`
- `queued`
- `running`
- `validating`
- `pr_created`
- `completed`
- `failed`
- `rejected`

成功路径：

`accepted -> queued -> running -> validating -> pr_created -> completed`

## 实现规则

- 忽略重复的 GitHub delivery id
- 同一 issue 有未完成任务时，不重复创建 job
- 同一 issue 已有打开中的 AI Draft PR 时，不重复创建 PR
- 服务重启时，将残留的 `running` / `validating` 任务标记为 `failed`
- Git clone / push 使用 `GITHUB_TOKEN` + 一次性的 `GIT_ASKPASS`
- 不在日志、URL、git remote 中暴露 token
- 分支命名固定为 `ai-fix/issue-<issue_number>`

## 交付顺序

按 spec 顺序推进：

1. 基础骨架与存储
2. Webhook、幂等、队列、恢复
3. 执行层、验证、Draft PR 闭环
