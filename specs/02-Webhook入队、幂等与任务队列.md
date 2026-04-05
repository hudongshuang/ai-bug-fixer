# 2. Webhook 入队、幂等与任务队列

## 目标

完成从 GitHub `issues.labeled` 事件到本地任务入队的完整链路，但这一阶段仍不调用 Codex，也不创建 PR。

本阶段完成后，项目应具备：

- GitHub Webhook 验签能力
- `issues.labeled` 事件识别能力
- 最简 Issue 模板校验能力
- 幂等与防重复能力
- SQLite 队列写入能力
- 单 worker 串行消费框架
- 服务启动恢复策略

## 范围

包含：

- Webhook 验签
- 事件筛选
- issue 最低模板校验
- job 入库
- worker 轮询
- 状态流转
- 启动恢复

不包含：

- `codex exec`
- git clone / push
- lint / build
- Draft PR 创建

## 实现要求

### 1. Webhook 入口

实现 `POST /webhooks/github` 的真实逻辑。

要求：

- 校验 `GITHUB_WEBHOOK_SECRET`
- 只处理 GitHub `issues.labeled`
- 仅在 issue 标签同时满足 `bug` 和 `ai-fix` 时进入流程
- 其他事件或不符合条件的请求直接返回成功响应，不报错

### 2. Issue 最低模板校验

从 issue 正文中检查是否包含以下 3 项必填内容：

- 问题描述
- 期望结果
- 实际结果

同时支持以下可选内容：

- 截图或报错信息

若不完整：

- 创建 `rejected` 状态的 job，或至少记录可追踪日志
- issue 标记为 `rejected`
- 结束当前流程

说明：

- 本阶段可以先将“issue 评论”实现为占位函数，不要求真正调用 GitHub API
- 但函数接口要设计好，供下一阶段直接接入
- `截图或报错信息` 为非必填字段，缺失时不能作为拒绝条件

### 3. 幂等与防重复

必须实现最小幂等策略：

- 保存 GitHub delivery id
- 同一个 delivery 只能处理一次
- 同一个 issue 的 webhook 处理需要串行化，避免并发下重复入队
- 同一个 issue 在存在未完成任务时，不再创建新 job
- 同一个 issue 如果已经存在未结束 AI 流程，不允许重复入队
- 为下一阶段保留“若已有打开中的 AI Draft PR，则不再重复创建 PR”的约束口径
- 对于模板不完整导致的拒绝评论，若最近一条评论内容相同，则不重复发送

建议做法：

- `jobs` 表中保留 `github_delivery_id`
- 应用层对未完成任务做查询拦截

### 4. 状态流转

本阶段需要实现以下状态：

- `accepted`
- `queued`
- `running`
- `failed`
- `rejected`

说明：

- `validating`、`pr_created`、`completed` 可先保留定义，下一阶段再真正使用
- worker 领取任务后将状态从 `queued` 改为 `running`

### 5. 单 worker 队列消费

实现同进程后台 worker。

要求：

- 服务启动后自动启动 worker
- worker 轮询 SQLite 中最早的 `queued` 任务
- 一次只消费一个任务
- 本阶段 worker 可用 mock runner，只记录“已领取并执行占位逻辑”
- 任务执行完成后统一标记为 `failed` 并写入占位原因，保证流程闭环且不阻塞后续入队

### 6. 启动恢复策略

服务启动时必须执行恢复扫描：

- 扫描状态为 `running` 和 `validating` 的任务
- 这些任务统一直接标记为 `failed`
- 写入错误原因，例如 `worker restarted during execution`
- 不做自动重试，不重新入队

### 7. 日志与可观测性

至少在以下场景写入 `job_logs`：

- Webhook 接收成功
- 事件被忽略
- 模板校验失败
- 任务入队成功
- worker 领取任务
- 启动恢复将任务置为失败

## 验收标准

满足以下条件即视为通过：

- GitHub Webhook 可成功验签
- 非 `issues.labeled` 事件不会进入队列
- 没有同时包含 `bug` 和 `ai-fix` 的 issue 不会入队
- 模板不完整的 issue 会被拒绝
- 合法 issue 会写入 SQLite，并进入 `accepted/queued`
- 重复 delivery 不会生成重复 job
- 单 worker 能按顺序领取任务
- 服务重启后，遗留的 `running/validating` 任务会被直接标记为 `failed`

## 交付说明

本阶段交付后，你应该能够：

- 从 GitHub 打标签触发本地系统
- 在数据库中看到任务被正确入队
- 确认队列、幂等和恢复逻辑成立
- 为下一阶段接入真实执行层做准备
