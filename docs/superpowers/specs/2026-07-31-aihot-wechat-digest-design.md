# AI HOT 微信简报设计

## 目标

每天北京时间 08:20 和 18:00 自动从 AI HOT 的公开 v1 API 选取最新的五条默认精选资讯，生成中文 Markdown 简报，并通过 WxPusher 发到一位订阅者的个人微信。首版不使用额外的大模型；保留 AI HOT 提供的中文标题、摘要、编辑推荐理由与原文链接。

## 已确认的产品选择

- 信息范围：AI HOT 的默认精选，按其站点已有评分与“编辑精选”标识排序。
- 内容数量：每次五条；数据不足时如实发送实际条数。
- 推送频率：每天 08:20 与 18:00（Asia/Shanghai）。
- 推送渠道：WxPusher，发送到个人微信。
- 趋势解读：首版不调用生成式模型。
- 测试：部署并完成订阅配置后，支持单次测试推送。

## 架构

单一 Supabase Edge Function `aihot-digest` 处理三种请求：定时推送、手动测试和只生成预览。函数从 AI HOT 的 `GET /api/v1/items?mode=selected&window=24h&limit=20` 读取内容，按编辑精选、编辑评分和发布时间排序，取前五条并生成 WxPusher 的 Markdown 内容。

Supabase Postgres 仅保存运行审计、配置和去重数据；WxPusher 的 SPT、计划任务调用密钥和服务角色密钥只保存为 Supabase secrets。函数使用 WxPusher 的单人推送方式，因此不需要 AppToken 或 UID。Supabase Cron 在 UTC 00:20 和 10:00 调用函数，对应北京时间 08:20 和 18:00。

## 数据模型

`digest_settings`：单行配置，包含启用状态、每次条数和时区。WxPusher 的 SPT 不进入表。

`digest_runs`：每一次计划、测试或预览的开始、结束、选中的 AI HOT 条目、内容哈希、推送结果和可诊断错误。对同一个计划时段和内容哈希只允许一次成功推送，防止重复消息。

`source_state`：保存 AI HOT 条目接口的 ETag 和最近成功读取时间。请求携带 `If-None-Match`；若上游返回 304，在计划任务中跳过重复推送。

所有表位于 `public` schema，以便 Edge Function 使用内置服务角色客户端写入运行记录；每张表都启用 RLS，且不创建任何 `anon` 或 `authenticated` 策略，因此浏览器和普通登录用户不能读取或修改这些数据。服务角色密钥只存在于 Edge Function 运行环境，不进入客户端或代码库。

## 请求与安全边界

- `aihot-digest` 默认要求 `x-cron-secret`。这个值由 Supabase Vault 保存，并由 pg_cron + pg_net 读取后转发。
- `mode=test` 仅允许在相同密钥下调用；它发送一条标题明确标记为“测试”的消息。
- `mode=preview` 只生成内容并写运行日志，不调用 WxPusher。
- 函数拒绝未授权请求、未知模式和无效配置；绝不把密钥、UID 或完整上游响应写入响应体或错误日志。
- AI HOT 的每个条目都保留来源名称和站内/原文链接，满足其 attribution/canonical 要求。

## 失败处理

- AI HOT 网络错误、非 2xx、无效 JSON 或内容为空：记录失败，不向微信发送空白或猜测内容。
- ETag 命中 304：记录“无新内容”，不重复发送。
- WxPusher 失败：记录失败而不将本次窗口标记为已推送；下一次手动或重试调用可重新发送。
- 上游内容少于五条：发送实际数量并标明“共 N 条”。
- 函数内部错误：返回不含敏感信息的请求 ID，完整诊断仅在 `digest_runs` 中保存。

## 测试策略

将纯逻辑提取为可在 Deno 测试环境中运行的模块：上游项目规范化、排序去重、五条选择、Markdown 渲染、请求模式验证和推送去重判断。网络请求通过依赖注入替身覆盖成功、304、上游失败和 WxPusher 失败。

部署前执行单元测试与 SQL 静态检查。部署后运行 `preview`，确认数据库中有运行日志；在用户完成 WxPusher 授权后运行 `test`，确认手机收到测试消息，再开启计划任务。

## 部署与手动操作

用户已完成 WxPusher 订阅并获得 SPT。部署时将 `WXPUSHER_SPT` 和 `DIGEST_CRON_SECRET` 保存到 Supabase Edge Function secrets。不要在代码库、GitHub Actions 或聊天中粘贴密钥。

仓库提供迁移、函数、测试、环境变量样例与一份按 Dashboard 和 CLI 两种方式编写的部署指南。由于当前环境到 GitHub 的网络连接失败，代码先保存在本地 Git 仓库；网络恢复或用户授权后再推送至远端 `study123666/AiHot`。
