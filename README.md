# AI 自动修复 Bug MVP

这是一个本地运行的 MVP 项目，用来验证“GitHub Issue -> AI 修复 -> Draft PR”这条前端 Bug 自动修复链路是否能稳定跑通。

当前方案基于：

- Node.js
- Hono
- Octokit
- SQLite
- 本机 `codex exec`

## 项目目标

当 GitHub 上的前端 issue 同时满足以下条件时：

- 事件类型为 `issues.labeled`
- 标签同时包含 `bug` 和 `ai-fix`
- Issue 内容满足最简模板要求

系统会自动：

1. 接收 GitHub Webhook
2. 校验 Issue 模板
3. 将任务写入本地 SQLite 队列
4. 在独立工作区 clone 前端仓库
5. 调用本机 `codex exec` 尝试修复
6. 安装目标仓库依赖并执行 `lint`、`build`
7. 成功后推送任务分支并创建 Draft PR
8. 失败时回写失败原因到 Issue

## 当前状态

当前仓库已经实现了 MVP 主流程的代码骨架，并支持本地联调。  
其中 Git 获取、Codex 执行、包管理器识别、Issue 评论去重、单 worker 串行处理等关键路径都已接入。

## 目录说明

```text
.
├── doc/         # 主文档
├── specs/       # 分阶段开发说明
├── src/         # 业务代码
├── data/        # SQLite 数据库
├── workspaces/  # 每个任务的独立工作区
└── dist/        # 构建产物
```

## 文档导航

优先阅读以下文档：

1. [产品文档](./doc/%E4%BA%A7%E5%93%81%E6%96%87%E6%A1%A3.md)
2. [开发文档](./doc/%E5%BC%80%E5%8F%91%E6%96%87%E6%A1%A3.md)
3. [Spec 01：项目骨架与基础存储](./specs/01-%E9%A1%B9%E7%9B%AE%E9%AA%A8%E6%9E%B6%E4%B8%8E%E5%9F%BA%E7%A1%80%E5%AD%98%E5%82%A8.md)
4. [Spec 02：Webhook 入队、幂等与任务队列](./specs/02-Webhook%E5%85%A5%E9%98%9F%E3%80%81%E5%B9%82%E7%AD%89%E4%B8%8E%E4%BB%BB%E5%8A%A1%E9%98%9F%E5%88%97.md)
5. [Spec 03：执行层、Git 认证与 Draft PR 闭环](./specs/03-%E6%89%A7%E8%A1%8C%E5%B1%82%E3%80%81Git%E8%AE%A4%E8%AF%81%E4%B8%8EDraftPR%E9%97%AD%E7%8E%AF.md)

## 环境要求

- Node.js 20+
- 本机已安装并可执行 `git`
- 本机已安装并可执行 `codex`
- 本机 Codex 已登录
- 目标仓库可通过 `GITHUB_TOKEN` 访问和推送

说明：

- 业务代码使用 JavaScript 开发
- 项目保留 `tsconfig.json` 仅用于脚手架构建输出 `dist/`

## 环境变量

项目根目录使用 `.env.local` 保存本地配置：

```env
GITHUB_TOKEN=
GITHUB_WEBHOOK_SECRET=
REPO_CLONE_URL=
PORT=3033
```

可参考：

- [.env.local.example](./.env.local.example)

字段说明：

- `GITHUB_TOKEN`：GitHub PAT，用于 GitHub API、clone、push
- `GITHUB_WEBHOOK_SECRET`：GitHub Webhook 验签密钥
- `REPO_CLONE_URL`：目标前端仓库 HTTPS clone 地址
- `PORT`：本地服务端口，默认 `3033`

## 安装依赖

```bash
npm install
```

## 本地启动

开发模式：

```bash
npm run dev
```

生产模式：

```bash
npm run build
npm run start
```

启动后可访问：

```text
http://localhost:3033
```

健康检查接口：

```text
GET /health
```

## Webhook 联调

GitHub Webhook 需要回调到你的本地服务。  
`ngrok` 可以把本机的 `localhost:3033` 临时映射成一个公网可访问的 HTTPS 地址，这样 GitHub 才能把 webhook 请求转发到你的电脑。

如果需要从 GitHub 联调本地服务，建议流程如下：

1. 启动本地服务
2. 在另一个终端执行：

```bash
ngrok http 3033
```

3. 复制 `Forwarding` 中的 HTTPS 地址
4. 在目标仓库中配置 GitHub Webhook，Payload URL 指向：

```text
https://<your-ngrok-domain>/webhooks/github
```

5. 事件选择 `Issues`
6. Secret 与 `.env.local` 中的 `GITHUB_WEBHOOK_SECRET` 保持一致

说明：

- `http://localhost:3033/health` 可访问，说明本地服务正常
- `http://127.0.0.1:4040` 可查看 ngrok 请求详情
- 真正验证自动修复流程时，需要看 `/webhooks/github` 的 POST 是否成功

如果是第一次联调，建议先新建一个模板不完整的测试 Issue，再打上 `bug` 和 `ai-fix`，确认 GitHub Issue 能收到“模板不完整，已拒绝进入 AI 修复流程”之类的评论。

ngrok 调试页：

```text
http://127.0.0.1:4040
```

## Issue 模板要求

进入流程的最低门槛是 3 个必填字段：

- 问题描述
- 期望结果
- 实际结果

可选补充字段：

- 截图或报错信息

如果模板不完整，系统会自动评论驳回，不进入执行层。

## 常用命令

```bash
npm run dev
npm run build
npm run start
npm run lint
npm run lint:fix
npm run format
npm run format:check
npm run cleanup:workspaces
```

其中：

- `cleanup:workspaces` 用于手动清理历史任务工作区

## 联调建议

- 如果本机访问 GitHub 稳定，不需要额外代理配置
- 如果本机访问 GitHub 不稳定，可在已配置代理环境的同一个终端中启动服务，确保 `git`、包管理器和 GitHub API 继承相同网络环境
- 目标仓库若是 `pnpm` / `yarn` 项目，runner 会按锁文件自动识别并安装依赖

## 当前已知边界

- 仅支持前端仓库
- 仅支持 `issues.labeled`
- 仅支持单机单 worker 串行执行
- 不支持自动 merge
- 不支持后端问题和复杂联调问题
- 当前风险主要依赖 Draft PR 和人工 review 兜底

## 故障排查

如果流程失败，优先查看以下位置：

- 服务启动终端输出
- ngrok 控制台
- GitHub Issue 评论
- `data/app.db`
- `workspaces/issue-<number>/`

常见问题方向：

- Webhook 验签失败
- GitHub Token 权限不足
- 本机网络访问 GitHub 不稳定
- 目标仓库依赖安装失败
- `codex` 不在 PATH 中

## 清理说明

手动清理历史任务目录：

```bash
npm run cleanup:workspaces
```

该命令只清理 `workspaces/` 下的任务目录，不会删除根目录本身。
