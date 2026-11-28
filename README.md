# ClawTask

ClawTask 是部署在 Cloudflare 上的单用户 AI 定时任务助手。通过网页或已绑定的个人微信管理任务。服务器执行定时任务，将执行记录保存在网页，并尝试通过微信推送结果。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Swebersmith/clawtask)

## 功能

- 网页和个人微信文本对话。支持创建、编辑、查询、暂停、恢复、手动执行、查看历史和删除任务。删除需要在同一入口确认，批量删除支持最多 20 项，批量编辑请逐项操作。
- 单次、固定间隔、每日、每周、每月、五字段 Cron。默认 `Asia/Shanghai`。执行支持重试、去重、超时恢复和并发领取控制。
- 提醒、网站状态变化、RSS / Atom、GitHub 发布和仓库搜索、JSON 字段变化与条件、AI 资讯总结。资讯结果会附上本次抓取的来源和时间。
- 同源密码登录、主题切换、模型连接测试、加密凭据、可编辑和可关闭的长期记忆、应用级每日额度。
- 扫码、PIN、轮询状态、测试消息、换绑、解绑和执行记录中的手动补发。换绑和解绑可能需要先在微信里解除原 ClawBot 连接。

## 架构

Workers 托管 API 和统一的分钟 Cron Trigger，Static Assets 托管后台网页。D1 保存任务与结果、配置、确认码、去重记录、审计和记忆。单个 SQLite Durable Object 保存加密的微信凭据、会话上下文和轮询游标。每次 Cron 最多领取一笔执行并尝试发送一条任务消息。待处理任务较多时会顺延。逾期的重复周期合并处理，单次任务保留。Workers AI 可切换到 OpenAI Compatible 接口。

微信采用每分钟一个有界长轮询，网络失败时指数退避，无常驻循环。将收到的消息跟扫码账号 ID 比对，再按 iLink 消息 ID 去重。任务结果会先落 D1。遇到不明确的送达状态，程序记录状态并由管理员决定是否补发，避免盲目重试造成重复。

## 部署

需要 Cloudflare 账户和近期的 Node.js 24 LTS。这里使用 Cloudflare 官方 `cf` CLI 和 Vite 插件。先在 Cloudflare 账户确认 Workers 使用 Free 套餐。部署脚本不会变更套餐。

### 一键部署

1. 点击上方按钮，连接 GitHub 和 Cloudflare。Worker 名称默认 `clawtask`。部署命令填 `npm run deploy`。如果平台已提供构建输出，仍使用该命令，它会处理迁移。
2. 在 Worker **设置 → 变量和机密** 添加 `ADMIN_PASSWORD`（后台登录密码，不能为空）和 `DATA_KEY`（32 字节随机密钥，以 64 位十六进制输入）。将两项标为机密。`DATA_KEY` 用于加密微信凭证和自定义 API 密钥，登录时只需输入 `ADMIN_PASSWORD`。
3. 打开 Worker 地址。先访问 `/api/health`，返回 `ready: true` 后使用管理员密码登录。

可以用本地 Node 生成随机值，然后分别填写两个字段。

```sh
node -e "const {randomBytes}=require('node:crypto'); console.log(randomBytes(24).toString('base64url')); console.log(randomBytes(32).toString('hex'))"
```

本项目使用 `cloudflare.config.ts`。若部署按钮界面暂时无法识别该配置格式，请先用 CLI 首发，再在 Worker 中连接 GitHub。

### CLI 和本地开发

```sh
npm ci
npx cf login
npm run deploy
```

部署脚本查找或创建名为 `clawtask-db` 的 D1 数据库，执行 `migrations/` 里的迁移，再部署 Worker。使用 `CLAWTASK_DATABASE_ID` 可固定现有库，使用 `CLAWTASK_DATABASE` 可修改建库名称。可执行 `npm run deploy -- --secrets-file /path/to/worker-secrets.json` 首次上传运行时机密。该 JSON 文件为 `{"ADMIN_PASSWORD":"…","DATA_KEY":"…"}`，请勿提交到仓库。用 Cloudflare 托管域名时需已启用账户的 `workers.dev` 子域名。若配置自定义域，在根区已接入 Cloudflare 的前提下设置 `CLAWTASK_DOMAIN` 后重新部署。不同实例需要不同 Worker 和数据库，分别配置 `CLAWTASK_WORKER`、`CLAWTASK_DATABASE`。

本地开发时先复制 `.dev.vars.example` 为 `.dev.vars` 并修改机密。在当前终端设置 `CLAWTASK_DATABASE_ID=00000000-0000-4000-8000-000000000001`，然后运行 `npx cf d1 migrations apply 00000000-0000-4000-8000-000000000001 --local` 和 `npm run dev`。PowerShell 可用 `$env:CLAWTASK_DATABASE_ID='00000000-0000-4000-8000-000000000001'` 设置。本地可配置兼容 AI API，或登录 Cloudflare 并设置 `CLAWTASK_REMOTE_AI=1` 使用远程 Workers AI。测试命令是 `npm run typecheck`、`npm test` 和 `npm run build`。

### Cloudflare Workers Builds

在 Worker **设置 → 构建 → 连接** 选择 `Swebersmith/clawtask`，生产分支选 `main`，根目录为仓库根目录。构建命令填 `npm run typecheck && npm test`，部署命令填 `npm run deploy`。使用 Cloudflare 控制台为该 Worker 配置能更新 Worker 和迁移 D1 的构建令牌。构建环境可添加 `NODE_VERSION=24.22.0`，生产库已存在时建议添加 `CLAWTASK_DATABASE_ID`。若 GitHub App 使用选定的仓库访问范围，把此仓库加入 Cloudflare GitHub App。默认关闭预览部署，以免开发分支复用生产数据。

更新代码后推送 `main`，在 Cloudflare Builds 确认构建和部署成功。默认命令会应用待处理迁移。生产迁移采用新增 SQL 文件的方式升级。自定义域和数据库标识也可配置在构建环境。应用 Secrets 保存在 Worker 设置中。不要用构建环境替换运行时 Secrets。

如果用仅限 `clawtask` 的 Individual Workers Editor 令牌，先由管理员完成建库和迁移，并把实际数据库 UUID 添加为 `CLAWTASK_DATABASE_ID`。Cloudflare 构建命令填 `npm run typecheck && npm test && npm run build`，部署命令填 `npx cf deploy --prebuilt --no-provision`。采用此方式时，发布包含新迁移的版本前先由管理员应用迁移。

[Cloudflare GitHub 集成](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/) · [Cloudflare CLI](https://developers.cloudflare.com/cf/) · [一键部署说明](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

## 配置微信和模型

1. 在网页「微信连接」生成二维码，微信扫一扫并按手机提示确认。若手机显示验证码，在网页输入。
2. 在微信主动向 ClawBot 发一条消息。扫码只建立登录，主动发消息用于建立会话上下文。等待一轮轮询后，后台应显示最近微信消息时间。
3. 点击「测试消息」，在微信客户端确认收件。
4. 在「设置」测试模型。默认是支持 JSON 模式的 Workers AI Llama 3.3 70B。兼容服务应实现 `POST /chat/completions` 和 JSON 模式，Base URL 填服务接口前缀（如 `https://api.openai.com/v1`）或完整端点。模型名按提供商要求填写。自定义 API 的余额和收费规则由提供商决定。
5. 发「每天早上8点给我总结最新AI新闻」。检查任务的下次执行时间，再在任务管理中点「执行」即可验证一次完整运行。默认抓取 [The Verge AI RSS](https://www.theverge.com/rss/ai-artificial-intelligence/index.xml)。

手动联网任务要求先在设置批准精确的 HTTPS 主机名。批准地址时优先使用可信服务，提供不需要重定向的最终 URL。搜索接口为可选的 HTTPS GET，程序发送 `q`，可配置 Bearer Key，返回 `{"results":[{"title":"…","url":"https://…","snippet":"…"}]}`。如果没有搜索服务，可给总结任务指定最多三个公开 RSS 或网页。模型用于解读输入和总结数据，结构化操作由后端校验，网页、RSS 和搜索结果均作为不可信数据处理。

## 免费额度和已知行为

按 2026-11-27 官方文档核对，账户内其他应用也会消耗这些额度。

| 服务 | 免费额度 | ClawTask 默认策略 |
| --- | --- | --- |
| Workers | 每天 100,000 请求，单次 HTTP / Cron 10 ms CPU，账户最多 5 个 Cron | 一个每分钟触发的 Cron，每天 1,440 次触发 |
| Durable Objects | 每日 100,000 请求和 13,000 GB-s，免费档使用 SQLite | 每分钟最多一个 38 秒的长轮询。按单轮全等满、128 MiB 计算约 6,840 GB-s/日，另计收发和处理；这是预算估算，需以实测账单为准 |
| D1 | 每日 500 万行读、10 万行写，账户 5 GB 总量、最多 10 个库 | 有索引的到期查询；每日清理短期去重和过期确认记录 |
| Workers AI | 每日 10,000 Neurons | 默认限制 25 次 AI 调用、60 次任务执行、1,440 次微信轮询。模型和 Token 决定实际 Neurons |

应用额度 UTC 00:00 重置。任务在额度用尽后留在队列等待，模型不可用时资讯任务仍保留真实抓取的来源。应用展示调用次数及提供方返回的 Token 统计。实际 Workers CPU、DO GB-s、D1 行数、Workers AI Neurons 在 Cloudflare 账户中查看。轮询频率只有每分钟一次，消息往返可能超过一分钟。Cloudflare Cron 生效时间、边缘调度延迟、腾讯接口风控和服务中断都会影响交付。

[Workers 限制](https://developers.cloudflare.com/workers/platform/limits/) · [Durable Objects 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [D1 计费](https://developers.cloudflare.com/d1/platform/pricing/) · [Workers AI 计费](https://developers.cloudflare.com/workers-ai/platform/pricing/)

## 常见问题

**微信提示已绑定，但消息没收到？** 先向 ClawBot 发一条消息，再从后台点击测试。检查「微信连接」和「执行记录」，iLink 已接受只代表 API 层返回成功。腾讯公开协议未给出登录或上下文的固定有效期及送达回执，长期主动推送要以当前账号实测为准。出现明确登录失效时需要重新扫码。上下文不再被接收时，发一条新消息后可进入执行记录手动重发。后台仍可查看结果。发送超时可能已经送达，手动补发前请核对微信。当前实现仅支持个人账号的文本消息和本人扫码。

**网站监控报错？** 核实域名已经被批准且 URL 是最终 HTTPS 地址。任务使用有大小和超时限制的公开 GET，重定向、内网地址、IP 字面值和自定义端口会被拒绝。网站脚本渲染、登录内容和大体积文档不适合使用简易正文提取。

**如何备份或恢复？** 在 Cloudflare D1 控制台用 Export 导出 SQL，按官方流程导入一个新库并切换 `CLAWTASK_DATABASE_ID`。切换前确认停用旧实例的 Cron，并测试新实例。旧数据库中的模型密钥需要原 `DATA_KEY` 才能解密。请单独安全保存密钥。微信登录状态在 Durable Object 中，迁移到新 Worker 时需要重新扫码。保留旧库直到验证成功。[Cloudflare D1 导入与导出](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

## 参考实现核对

- `cloud-reminder` 的统一 Cron、D1、部署配置用作设计参考。其渠道以企微、Telegram 等为主，未发现公开源码许可证。 [源码与部署](https://github.com/sinpoce/cloud-reminder)
- `Cloudflare-WeChat-Notifier` 实现 iLink 二维码登录与出站队列推送，README 明确当前无 iLink 入站转发，采用 MIT。 [实现与许可证](https://github.com/krapnikkk/Cloudflare-WeChat-Notifier)
- `wx-bot` 有官方接口适配、进程收件箱和独立 Workers 入口。ClawTask 参考其 Cloudflare 托管路径，以便脱离常驻本地进程，采用 MIT。 [源码与部署](https://github.com/lawrencewzen/wx-bot)
- `my-vanilla` 的 Worker/DO 用 alarm 轮询微信并转发至钉钉助理，未发现公开源码许可证。采用更低频率的统一 Cron 思路控制预算。 [源码与部署](https://github.com/wpy030414/my-vanilla)
- `cloudflare/agents` 提供 Durable Object 生命周期、调度和聊天 SDK，采用 MIT。本项目用原生绑定和固定工具集合。 [源码与许可证](https://github.com/cloudflare/agents)
- 微信协议以腾讯官方插件的公开协议为依据。 [iLink 协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md) · [客户端发送异常报告](https://github.com/Tencent/openclaw-weixin/issues/264)

以上实现的本地构建和自测属于本项目，第三方项目的功能范围以其源码与文档为准。
