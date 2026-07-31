# AI HOT 微信简报

该项目每天在北京时间 08:20 和 18:00 从 AI HOT 的公开精选接口读取内容，按其默认精选与评分规则取五条，发送到一个 WxPusher SPT 订阅。首版不调用大模型生成趋势解读。

Supabase 用于托管 Edge Function、保存运行审计与 ETag 去重状态，并通过 Cron 定时调用。`digest_runs`、`digest_settings` 和 `digest_source_state` 都启用了 RLS，没有给匿名用户或登录用户创建访问策略。

## 安全边界

不要把 `WXPUSHER_SPT`、`DIGEST_CRON_SECRET`、service-role key 或数据库密码提交到 Git、GitHub 或聊天中。SPT 只保存在你本地的被忽略文件以及 Supabase Edge Function Secret 中；运行审计表也不会保存它。

## 本地验证

在仓库根目录的 PowerShell 中运行：

```powershell
$env:DENO_DIR = 'D:\CodexTools\deno-cache'
& 'D:\CodexTools\deno\deno.exe' test --no-check supabase/functions/aihot-digest/tests
& 'D:\CodexTools\deno\deno.exe' check supabase/functions/aihot-digest/index.ts
```

## 部署

以下命令都在仓库根目录执行。CLI 和 Deno 已安装在 D 盘，因此先为每次 PowerShell 会话设置：

```powershell
$supabase = 'D:\CodexTools\supabase\supabase.exe'
$env:HOME = 'D:\CodexTools\home'
$env:USERPROFILE = 'D:\CodexTools\home'
$env:DENO_DIR = 'D:\CodexTools\deno-cache'
```

首次部署时登录并连接已有项目：

```powershell
& $supabase login
& $supabase link --project-ref xtrqulgbnbtjzhbixxuq
```

在 `supabase/functions/aihot-digest/.env` 中仅填写下列两项。该文件被 Git 忽略，不能上传或发到聊天中：

```dotenv
WXPUSHER_SPT=<your SPT>
DIGEST_CRON_SECRET=<a random secret of at least 32 characters>
```

把这两个值写入 Edge Function Secret，再部署数据库迁移和函数。`--use-api` 避免本机安装 Docker：

```powershell
& $supabase secrets set --env-file supabase/functions/aihot-digest/.env
& $supabase db push --linked
& $supabase functions deploy aihot-digest --no-verify-jwt --use-api
```

Edge Function 会自动获得 `SUPABASE_URL` 与 `SUPABASE_SERVICE_ROLE_KEY`，因此这两个运行时变量不需要手动设置为部署 secret。

## 配置定时任务

在 Supabase Dashboard 的 Database > Extensions 中确认 `pg_cron` 与 `pg_net` 已启用。然后在 SQL Editor 先执行以下两行。第二行中的值必须和本地 `.env` 的 `DIGEST_CRON_SECRET` 完全一致；它不是 SPT。

```sql
select vault.create_secret('https://xtrqulgbnbtjzhbixxuq.supabase.co', 'project_url');
select vault.create_secret('<the same DIGEST_CRON_SECRET>', 'digest_cron_secret');
```

确认 `show cron.timezone;` 返回 `UTC`。接着在 SQL Editor 执行 [schedule_aihot_digest.sql](supabase/sql/schedule_aihot_digest.sql)。脚本会先替换同名任务，再创建 UTC `00:20` 与 `10:00` 两个任务，对应北京时间 08:20 与 18:00。

可用以下查询检查任务和审计记录：

```sql
select jobid, jobname, schedule from cron.job
where jobname in ('aihot-digest-morning', 'aihot-digest-evening');

select id, run_kind, status, item_count, provider_message_id, error_code, created_at
from public.digest_runs
order by id desc
limit 20;
```

## 发送测试消息

部署后，在本地 PowerShell 从被忽略的 `.env` 读取定时密钥，并发送一次测试请求：

```powershell
$match = Select-String -Path supabase/functions/aihot-digest/.env -Pattern '^DIGEST_CRON_SECRET=(.+)$'
$cronSecret = $match.Matches[0].Groups[1].Value
Invoke-RestMethod -Method POST `
  -Uri 'https://xtrqulgbnbtjzhbixxuq.supabase.co/functions/v1/aihot-digest?mode=test' `
  -Headers @{ 'x-cron-secret' = $cronSecret }
```

微信会收到标题为 `【测试】AI HOT 精选简报` 的消息，随后上述审计查询应显示一条 `test / sent` 记录。若只想查看生成内容而不发送消息，可把 `mode=test` 改为 `mode=preview`。
