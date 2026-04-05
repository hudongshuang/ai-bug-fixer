# AI 自动修复 Bug MVP 开发文档

- 技术栈：Node.js（ESM JavaScript）+ Hono + Octokit + SQLite + codex exec
- 版本：v1.0
- 日期：2026-04-04
- 适用范围：仅本地 MVP、仅前端仓库、仅单人推进

## 1. 方案总览

当前推荐方案为本地单进程服务方案。

当前项目已基于 Hono 官方脚手架初始化，因此本开发文档在保留 MVP 模块边界的同时，目录组织和入口文件命名以当前脚手架为准，不再单独新增 `src/server.js`。

- 使用 `Hono` 提供 HTTP 接口，接收 GitHub Webhook
- 编排层与执行层先放在同一个 Node 进程中
- Webhook 接口只负责验签、入队和快速返回，不直接执行长耗时任务
- 同一进程内运行一个后台 worker，用于轮询和消费任务队列
- 执行层通过本机命令直接调用 `codex exec`
- 本地验证仅运行 `lint + build`
- 成功后由服务调用 GitHub API 创建 Draft PR

当前不使用 GitHub Actions，原因如下：

- MVP 目标是先跑通业务闭环，不是先做托管式自动化
- 当前复用本机 Codex 登录态和本地转发配置，最适合本地执行
- 当前优先验证从 GitHub Issue 到 Draft PR 的整体链路
- GitHub Actions 暂不纳入第一版，后续稳定后再考虑迁移

## 2. 模块设计

### 2.1 server

职责：

- 启动 Hono 服务
- 暴露健康检查接口
- 暴露 GitHub Webhook 接口

### 2.2 github

职责：

- 校验 GitHub Webhook 请求签名
- 读取 issue、label、仓库信息
- 在 issue 下评论
- 创建 Draft PR

### 2.3 orchestrator

职责：

- 校验 issue 是否满足最低模板要求
- 创建 job 记录
- 控制状态流转
- 做任务幂等校验和防重复处理
- 将新任务写入 SQLite 队列，等待后台 worker 消费

状态流转约定如下：

- `accepted`
- `queued`
- `running`
- `validating`
- `pr_created`
- `completed`
- `failed`
- `rejected`

### 2.4 runner

职责：

- 创建工作目录
- clone 前端仓库
- 读取仓库默认分支
- 创建任务分支
- 识别目标仓库包管理器并安装依赖
- 生成 Codex prompt
- 调用 `codex exec`
- 执行目标仓库的 `lint`
- 执行目标仓库的 `build`
- 汇总执行结果
- 批量场景下按顺序串行消费 `queued` 任务

### 2.5 storage

职责：

- 管理 SQLite
- 保存 job 记录
- 保存日志摘要
- 保存执行结果
- 保存任务心跳时间，用于恢复僵尸任务

## 3. 目录结构建议

结合当前 Hono 官方脚手架，建议项目目录结构调整如下：

```text
.
├── src/
│   ├── index.js
│   ├── routes/
│   │   └── github.js
│   ├── services/
│   │   ├── orchestrator.js
│   │   ├── runner.js
│   │   ├── github.js
│   │   └── storage.js
│   └── utils/
│       └── env.js
├── specs/
├── dist/
├── data/
│   └── app.db
├── workspaces/
├── package.json
├── tsconfig.json
├── eslint.config.js
├── .env.local.example
├── .env.local
└── .gitignore
```

说明：

- `src/index.js` 为当前 Hono 脚手架入口文件，承担原文档中 `server.js` 的职责
- `data/app.db` 为本地 SQLite 数据库文件
- `workspaces/` 为每次 AI 执行任务的临时工作目录根路径
- `specs/` 为脚手架预留目录，可用于后续补充接口或流程说明
- `dist/` 为构建产物目录，由脚手架现有构建流程输出
- `.env.local.example` 用于提供本地环境变量模板
- 当前不拆分为多进程或多服务结构
- `workspaces/` 可通过手动命令清理，不做自动清理策略

## 4. Token 与认证说明

### 4.1 必须提供的 GitHub Token

当前方案使用 GitHub Personal Access Token (PAT)，通过环境变量传入。

用途：

- 读取 issue 内容和标签
- 在 issue 下评论
- 创建 Draft PR
- clone 前端仓库
- 推送修复分支

建议最小权限覆盖以下能力：

- `issues: write`
- `pull requests: write`
- `contents: write`

如果使用 fine-grained PAT，建议仅授权到目标前端仓库。

Git 认证约定如下：

- `REPO_CLONE_URL` 在 MVP 中统一使用 HTTPS 地址
- GitHub API 调用通过 `GITHUB_TOKEN` 提供给 Octokit
- git clone / git push 也统一通过同一个 `GITHUB_TOKEN` 完成认证
- git 操作通过一次性的 `GIT_ASKPASS` 提供用户名和密码
- `GIT_ASKPASS_USERNAME` 固定使用 `x-access-token`
- `GIT_ASKPASS_PASSWORD` 使用 `GITHUB_TOKEN`
- git clone / git push 时显式禁用 `credential.helper`
- 不将 token 写入 remote URL
- 当前不使用 SSH key，避免本地多套认证方式并存
- 当前不依赖全局 credential helper，避免不同机器环境差异导致行为不一致

### 4.2 不需要提供的 Codex Token

当前 MVP 不使用 Codex API Key。

明确约定如下：

- 不配置 `OPENAI_API_KEY`
- 不配置 `CODEX_API_KEY`
- Codex 通过本机已登录状态工作
- 依赖本机已有的 `~/.codex/config.toml`
- 依赖本机已有的 `~/.codex/auth.json`

当前默认执行方式为本机 `codex exec`，直接复用本机 Codex 配置和登录状态。

当前不引入 `@openai/codex-sdk`，后续需要部署、并发、服务化、执行事件追踪或更强可观测时再评估。

补充说明：

- 当前业务代码使用 JavaScript，不新增 TypeScript 业务实现
- 由于项目由 Hono 官方脚手架初始化，保留 `tsconfig.json` 和 `tsc` 构建命令用于处理 `allowJs` 的 JavaScript 构建输出
- 因此“当前不使用 TypeScript”指的是不以 TypeScript 作为业务开发语言，而不是移除脚手架自带的 TS 配置文件

## 5. 环境变量设计

项目根目录使用 `.env.local` 保存本地敏感配置。

当前仅保留以下 4 个环境变量：

```env
GITHUB_TOKEN=
GITHUB_WEBHOOK_SECRET=
REPO_CLONE_URL=
PORT=3033
```

说明：

- `GITHUB_TOKEN`：GitHub PAT，用于 Octokit 调用 GitHub API
- `GITHUB_WEBHOOK_SECRET`：GitHub Webhook 验签密钥
- `REPO_CLONE_URL`：目标前端仓库 HTTPS clone 地址
- `PORT`：Hono 服务端口，默认 `3033`

以下配置改为代码约定，不再放入 env：

- SQLite 路径固定为 `./data/app.db`
- 工作目录根路径固定为 `./workspaces`
- 依赖安装与脚本执行由目标仓库锁文件和包管理器决定，不在 env 中配置
- 默认分支通过 GitHub API 或仓库信息动态获取
- owner / repo 从 Webhook payload 或 clone URL 解析，不单独配置

### 5.1 `.env.local.example` 示例

```env
GITHUB_TOKEN=your_github_pat
GITHUB_WEBHOOK_SECRET=your_webhook_secret
REPO_CLONE_URL=https://github.com/your-org/your-frontend-repo.git
PORT=3033
```

说明：

- 实际使用时创建 `.env.local`
- `.env.local` 不应提交到 Git

## 6. Git 忽略策略

`.gitignore` 至少需要忽略以下内容：

```gitignore
.env.local
data/*.db
workspaces/
logs/
tmp/
```

原因如下：

- 避免提交敏感凭据
- 避免提交本地数据库文件
- 避免提交临时工作目录和执行产物

## 7. 接口与流程设计

### 7.1 HTTP 接口

当前 MVP 约定以下接口：

#### `GET /health`

用于健康检查。

返回示例：

```json
{
  "ok": true
}
```

#### `POST /webhooks/github`

用于接收 GitHub `issues.labeled` 事件。

要求：

- 校验 GitHub Webhook 签名
- 仅在 label 同时满足 `bug` 与 `ai-fix` 时进入流程

### 7.2 Webhook 处理流程

1. 校验签名和事件类型
2. 判断是否为 `issues.labeled`
3. 记录 GitHub delivery id，并执行幂等校验
4. 拉取 issue 详情
5. 检查 issue 是否包含“问题描述 / 期望结果 / 实际结果”，并可额外读取“截图或报错信息”作为可选上下文
6. 若不完整，则评论并标记 `rejected`
7. 若完整，则写入 SQLite，状态标记为 `accepted/queued`
8. Webhook 请求立即返回成功响应
9. 后台 worker 按顺序领取最早的 `queued` 任务
10. runner 安装目标仓库依赖后执行 Codex、`lint`、`build`
11. 成功则创建 Draft PR，并依次标记 `pr_created`、`completed`
12. 失败则评论失败原因并标记 `failed`

### 7.3 任务批处理与防重复

MVP 需要支持测试同学连续提交多条 bug，因此任务处理规则固定如下：

- SQLite 中允许同时积压多个 `queued` 任务
- 后台 worker 默认按先进先出顺序串行执行
- MVP 仅启动一个 worker，不做并发执行
- 同一个 issue 在存在未完成任务时，不再重复创建新 job
- 同一个 issue 如果已经存在打开中的 AI Draft PR，不再重复创建 PR
- 收到重复的 GitHub delivery 时，接口直接返回成功，但不重复入队

状态流转建议固定为：

- `accepted -> queued -> running -> validating -> pr_created -> completed`
- `rejected` 和 `failed` 为终态

### 7.4 启动恢复策略

为了避免服务异常退出后任务长期卡死，MVP 固定采用以下恢复策略：

- 服务启动时扫描状态为 `running` 和 `validating` 的任务
- 如果这些任务在上次执行中未正常结束，则直接标记为 `failed`
- 不做自动重试，不自动重新入队
- 同时写入错误原因，例如 `worker restarted during execution`
- 恢复策略的目标是避免队列卡死，并保持行为可预期

## 8. SQLite 设计

当前 SQLite 仅用于本地 MVP 状态跟踪。

数据库文件默认位置：

```text
./data/app.db
```

### 8.1 jobs 表

建议最小字段如下：

- `id`
- `github_delivery_id`
- `issue_number`
- `label_name`
- `status`
- `branch_name`
- `pr_number`
- `workspace_path`
- `summary`
- `error_message`
- `heartbeat_at`
- `started_at`
- `finished_at`
- `created_at`
- `updated_at`

### 8.2 job_logs 表

建议最小字段如下：

- `id`
- `job_id`
- `stage`
- `message`
- `created_at`

说明：

- 当前 SQLite 只承担状态跟踪职责
- 需要能表达事件来源、是否重复、是否已创建 PR、任务执行耗时
- 需要能记录任务心跳时间，用于服务重启后的恢复处理
- 后续若需要服务化，再评估更完整的数据库或队列方案

## 9. Codex 执行说明

### 9.1 默认执行方式

当前固定使用本机 `codex exec`。

执行方式约定如下：

- 在 clone 后的仓库目录中执行
- 默认依赖当前用户环境可直接访问 `codex`
- 通过 issue 内容生成 prompt
- 若 issue 中存在“截图或报错信息”，其中的报错文本直接进入 prompt
- 若 issue 中存在图片链接，需要先下载到本地任务工作区，再通过 `codex exec --image <FILE>` 传入
- 目标是修复当前 issue，并输出根因、修改摘要和验证结果
- runner 需要先识别目标仓库使用的包管理器，并完成依赖安装
- 目标仓库若存在 `pnpm-lock.yaml`，默认使用 `pnpm install --frozen-lockfile`
- 目标仓库若存在 `package-lock.json`，默认使用 `npm install`
- 目标仓库若存在 `yarn.lock`，默认使用 `yarn install --frozen-lockfile`
- Codex 执行完成后，再由 runner 通过目标仓库对应的包管理器执行 `lint` 和 `build`
- 单个任务始终在独立的 `workspaces/issue-<number>/` 目录中执行
- 执行过程中需要定期更新 `heartbeat_at`

图片输入补充约定如下：

- runner 需要从 issue 正文中提取图片 URL，并与文本信息分开处理
- 图片必须先保存到 `workspaces/issue-<number>/attachments/` 目录，再作为本地文件传给 Codex
- 不直接把图片 URL 当作图片输入传给 Codex
- 图片下载失败时，不直接中断整个任务，应记录日志并降级为仅文本执行
- `截图或报错信息` 中的纯文本报错可直接保留在 prompt 中

### 9.2 Git clone / push 认证方式

当前 MVP 固定采用以下 git 认证方案：

- 统一使用 HTTPS 仓库地址
- 统一使用 `GITHUB_TOKEN`
- 通过一次性的 `GIT_ASKPASS` 提供 HTTPS 用户名和密码
- 用户名固定为 `x-access-token`
- 不将 token 拼接到 clone URL 中
- 不将 token 写入 git remote 配置

示例：

```bash
GIT_ASKPASS=/path/to/git-askpass.sh \
GIT_ASKPASS_USERNAME=x-access-token \
GIT_ASKPASS_PASSWORD="$GITHUB_TOKEN" \
git -c credential.helper= clone --depth 1 --single-branch --branch "$DEFAULT_BRANCH" "$REPO_CLONE_URL" repo

GIT_ASKPASS=/path/to/git-askpass.sh \
GIT_ASKPASS_USERNAME=x-access-token \
GIT_ASKPASS_PASSWORD="$GITHUB_TOKEN" \
git -c credential.helper= push origin ai-fix/issue-123
```

说明：

- 该方式用于降低 token 泄露到 remote URL、日志或本地配置的风险
- 运行时生成的 `GIT_ASKPASS` 脚本只在当前任务工作区内使用
- clone 默认使用浅克隆，只拉取默认分支最新历史，以降低网络传输失败概率

### 9.3 如果终端找不到 `codex`

如果终端执行 `codex` 返回 `zsh: command not found: codex`，则需要将 Codex App 的命令目录加入 `PATH`。

在 `~/.zshrc` 中加入：

```bash
export PATH="/Applications/Codex.app/Contents/Resources:$PATH"
```

然后执行：

```bash
source ~/.zshrc
which codex
codex --version
```

如果配置成功，`which codex` 应返回：

```text
/Applications/Codex.app/Contents/Resources/codex
```

## 10. 本地运行步骤

1. 安装 Node.js 依赖
2. 在项目根目录创建 `.env.local`
3. 配置 `.gitignore`
4. 确认本机 Codex 已登录
5. 确认终端可执行 `codex`
6. 确认 `REPO_CLONE_URL` 使用 HTTPS 地址
7. 启动 Hono 服务和同进程后台 worker
8. 使用隧道工具暴露本地服务地址
9. 在 GitHub 仓库配置 Webhook
10. 在 GitHub issue 上打 `bug` 和 `ai-fix`
11. 观察本地日志、SQLite 记录和 GitHub 回写结果
12. 如需清理任务目录，执行 `npm run cleanup:workspaces`

补充说明：

- 服务启动时会自动扫描未正常结束的 `running` / `validating` 任务
- 这类任务会被直接标记为 `failed`
- 当前不做自动重试

### 10.1 package.json 约定命令

当前脚手架已包含以下命令：

```json
{
  "scripts": {
    "dev": "tsx watch src/index.js",
    "build": "tsc",
    "start": "node dist/index.js",
    "lint": "eslint .",
    "lint:fix": "eslint . --fix",
    "format": "prettier . --write",
    "format:check": "prettier . --check"
  }
}
```

其中：

- `dev` 使用脚手架默认入口 `src/index.js`
- `build` 通过 `tsc` 配合 `allowJs` 输出 `dist/`
- `lint` 沿用当前 ESLint 配置

MVP 建议额外在 `package.json` 中增加手动清理工作区命令：

```json
{
  "scripts": {
    "cleanup:workspaces": "rm -rf ./workspaces/*"
  }
}
```

说明：

- 该命令仅用于手动清理历史任务工作目录
- 当前不做自动清理策略
- 推荐仅在本地排障或重置环境时执行

## 11. 风险与边界

当前方案只适合本地 MVP。

边界如下：

- 服务必须在本机保持运行
- 当前不适合多人共享使用
- 当前仅支持单机单 worker 串行消费任务
- 当前不支持多个服务实例同时消费同一个 SQLite 队列
- 服务异常退出后，未完成任务会在下次启动时被直接标记为 `failed`
- 不做自动 merge
- 不做目录白名单
- 风险主要依赖 Draft PR 和人工 review 兜底

以下场景出现时，再评估升级为 GitHub Actions 或 SDK 化执行层：

- 需要长期运行
- 需要团队共享
- 需要并发任务
- 需要更强审计和可观测能力

## 12. 验收检查清单

这份开发文档应满足以下要求：

- 明确说明当前方案是 `Node + Hono + Octokit + SQLite`
- 明确说明业务代码使用 JavaScript，并解释为何保留脚手架自带的 `tsconfig.json`
- 明确说明当前是本地单进程方案
- 明确说明当前不使用 GitHub Actions
- 明确说明必须提供的 token 只有 GitHub PAT
- 明确说明 Codex 不使用 API Key，而是复用本机登录态
- 明确说明环境变量文件为项目根目录 `.env.local`
- 明确说明 env 仅保留 `GITHUB_TOKEN`、`GITHUB_WEBHOOK_SECRET`、`REPO_CLONE_URL`、`PORT`
- 明确包含 Hono 接口、SQLite 设计、运行流程和本地启动步骤
- 明确包含“终端找不到 codex 时如何配置 PATH”的说明
