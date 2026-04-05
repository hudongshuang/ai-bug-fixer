# 3. 执行层、Git 认证与 Draft PR 闭环

## 目标

完成从已入队任务到执行 `codex exec`、运行 `lint/build`、推送分支并创建 Draft PR 的完整闭环。

本阶段完成后，项目应具备：

- 独立工作区执行能力
- `codex exec` 调用能力
- git clone / push 认证能力
- `lint + build` 验证能力
- GitHub issue 评论与 Draft PR 创建能力
- 端到端成功/失败回写能力

## 范围

包含：

- workspace 创建
- clone 仓库
- 获取默认分支
- 创建任务分支
- 安装目标仓库依赖
- 生成 prompt
- 调用 `codex exec`
- 执行目标仓库 `lint`
- 执行目标仓库 `build`
- push 分支
- 创建 Draft PR
- 更新最终状态

不包含：

- GitHub Actions
- 多 worker 并发
- 自动 merge
- 自动清理策略
- `@openai/codex-sdk`

## 实现要求

### 1. 工作区执行

每个任务必须在独立目录中执行：

```text
./workspaces/issue-<issue_number>/
```

要求：

- 不得直接在项目主目录操作目标仓库
- 每个任务目录至少包含仓库副本和执行产物
- 任务执行时要更新 `jobs.workspace_path`

### 2. Git clone / push 认证

固定采用以下方案：

- `REPO_CLONE_URL` 必须为 HTTPS 地址
- git clone / push 统一使用 `GITHUB_TOKEN`
- 通过一次性的 `GIT_ASKPASS` 提供 HTTPS 用户名和密码
- 用户名固定为 `x-access-token`
- git clone / push 时显式禁用 `credential.helper`
- 不将 token 写入 remote URL
- 不依赖 SSH key
- 不依赖全局 credential helper

示例约定：

```bash
GIT_ASKPASS=/path/to/git-askpass.sh GIT_ASKPASS_USERNAME=x-access-token GIT_ASKPASS_PASSWORD="$GITHUB_TOKEN" git -c credential.helper= clone --depth 1 --single-branch --branch "$DEFAULT_BRANCH" "$REPO_CLONE_URL" repo
GIT_ASKPASS=/path/to/git-askpass.sh GIT_ASKPASS_USERNAME=x-access-token GIT_ASKPASS_PASSWORD="$GITHUB_TOKEN" git -c credential.helper= push origin ai-fix/issue-123
```

要求：

- 日志中不得输出完整 token 或完整认证头
- clone 和 push 失败时要记录错误信息

### 3. 默认分支与任务分支

要求：

- 通过 GitHub API 或仓库信息获取默认分支
- 从默认分支切出任务分支
- 分支命名固定为：

```text
ai-fix/issue-<issue_number>
```

- AI 不得直接修改默认分支

### 4. Codex 执行

固定采用：

- 本机 `codex exec`
- 复用本机 `~/.codex/config.toml`
- 复用本机 `~/.codex/auth.json`
- 不使用 `OPENAI_API_KEY`
- 不使用 `CODEX_API_KEY`

runner 需要：

- 识别目标仓库使用的包管理器
- 在执行 Codex 前先安装目标仓库依赖
- 根据 issue 内容生成 prompt
- 将 issue 中的文本报错信息纳入 prompt
- 提取 issue 中的图片 URL，并先下载到本地工作区
- 使用本地图片文件通过 `codex exec --image <FILE>` 传给 Codex
- 通过标准输入将 prompt 传给 `codex exec`
- 在执行过程中定期更新 `heartbeat_at`
- 采集标准输出和错误输出摘要

图片处理要求：

- 图片保存目录固定为：

```text
./workspaces/issue-<issue_number>/attachments/
```

- 不允许直接把远程图片 URL 当作 `codex exec` 图片参数
- 图片下载失败时，要记录日志并继续执行文本流程，不能直接将任务标记为 `rejected`
- `截图或报错信息` 中的文本内容与图片内容需要分开处理

包管理器处理要求：

- 若仓库存在 `pnpm-lock.yaml`，优先使用 `pnpm`
- 若仓库存在 `yarn.lock`，使用 `yarn`
- 其余情况使用 `npm`
- 安装依赖失败时，任务直接标记为 `failed`

### 5. 验证步骤

Codex 修改完成后，固定执行：

- 目标仓库包管理器对应的 `run lint`
- 目标仓库包管理器对应的 `run build`

要求：

- 只有两者都通过，才能继续 push 和创建 Draft PR
- 任一失败则标记任务为 `failed`
- 失败时在 issue 下评论失败原因

### 6. GitHub 回写

本阶段需要接通真实 GitHub API。

必须实现：

- issue 评论“已进入 AI 处理”
- issue 评论“模板不完整，已拒绝”
- issue 评论“修复失败及失败原因”
- 创建 Draft PR

Draft PR 描述固定包含：

- 问题摘要
- 根因分析
- 修改说明
- 验证结果：`lint`、`build`
- 风险说明

### 7. 最终状态流转

本阶段需要完整实现以下状态：

- `accepted`
- `queued`
- `running`
- `validating`
- `pr_created`
- `completed`
- `failed`
- `rejected`

建议流转：

1. 入队后 `accepted -> queued`
2. worker 领取后 `queued -> running`
3. 开始验证时 `running -> validating`
4. Draft PR 创建成功后 `validating -> pr_created -> completed`
5. 任意失败路径统一进入 `failed`

### 8. 手动清理命令

保留并验证以下命令：

```bash
npm run cleanup:workspaces
```

要求：

- 只清理 `./workspaces/*`
- 不删除 `workspaces` 根目录
- 不作为自动流程的一部分

## 验收标准

满足以下条件即视为通过：

- 合法 issue 能从队列中被 worker 取出执行
- 能成功 clone 仓库并创建 `ai-fix/issue-<number>` 分支
- 能调用本机 `codex exec`
- 若 issue 包含图片，能将图片下载到本地并通过 `codex exec --image` 传入
- 能先安装目标仓库依赖，再执行对应包管理器的 `lint` 和 `build`
- 成功任务能 push 分支并创建 Draft PR
- 失败任务会在 issue 下写入失败原因
- 任务状态能完整更新到 `completed` 或 `failed`
- `heartbeat_at` 会在执行期间更新
- `npm run cleanup:workspaces` 可手动清理任务目录

## 交付说明

本阶段交付后，你应该能够：

- 从 GitHub 打标签触发完整 AI 修 bug 流程
- 在本地观察任务从入队到完成的全链路
- 在 GitHub 上看到 Draft PR 和 issue 回写结果
- 用这版结果作为 MVP 的首个可用版本
