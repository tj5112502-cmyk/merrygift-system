# merrygift-system

MerryGift 电商系统：AI 大脑 + 工作台 + TikTok 数据中台。需求以《需求规格书 v1》为准，架构见《系统架构 v2》。

## 结构

```
src/
  index.ts          入口：按域名 / 路径分流，定时任务
  env.ts            环境变量、时间与金额工具
  lib/crypto.ts     AES-GCM 加密、PBKDF2 密码、HMAC
  lib/tts.ts        TikTok Shop 签名、调用、token 获取与刷新、原始响应存 R2（去掉买家信息）
  lib/db.ts         审计日志、设置读写
  hub/oauth.ts      店铺授权（自用 App 一对一绑店）
  hub/sync.ts       token 续期、订单增量同步、联盟订单同步
  hub/webhooks.ts   TikTok 推送：验签、去重落库、处理
  hub/api.ts        中台内部 API /v1/*（模块密钥鉴权）
  app/              工作台：登录、角色、三语、订单、AI 大脑、设置、日志
  brain/brain.ts    AI 大脑骨架：任务路由、数据分级拦截、调用记录（经 Cloudflare AI Gateway）
  ops/              Lark 告警、每日备份、数据保留
migrations/         D1 数据库结构
scripts/mock-tts.mjs  本地测试用的 TikTok 模拟服务
```

## 域名

- 工作台：https://app.tobiahwork.com
- 中台：https://api.tobiahwork.com（授权回调 `/oauth/callback`，推送 `/webhooks/tiktok`，内部接口 `/v1/*`）

## 定时任务（UTC）

| cron | 做什么 |
| --- | --- |
| `*/10 * * * *` | token 续期（提前 24 小时）、订单增量同步、补处理推送 |
| `7 * * * *` | 联盟订单回看 3 天 |
| `0 20 * * *` | 雅加达 03:00：联盟订单回看 45 天、每日备份到 R2、清理过期数据 |

## 本地开发

```bash
npm install
echo "MASTER_KEY=$(python3 -c 'import base64,os;print(base64.b64encode(os.urandom(32)).decode())')" > .dev.vars
npx wrangler d1 migrations apply merrygift-hub --local
node scripts/mock-tts.mjs &
npx wrangler dev --local --test-scheduled --var TTS_API_BASE:http://127.0.0.1:8788 --var TTS_AUTH_BASE:http://127.0.0.1:8788
```

## 部署

```bash
export CLOUDFLARE_API_TOKEN=...       # 只用于部署的令牌
npx wrangler d1 migrations apply merrygift-hub --remote
npx wrangler deploy
```

生产环境的 `MASTER_KEY` 已用 `wrangler secret put MASTER_KEY` 设置，丢失后所有加密的 token 和密钥都无法解密，只能重新授权、重新填写。

## 安全约定

- 不存买家姓名、电话、地址；原始响应落 R2 前去掉买家信息，收件地址只留省级。
- App Secret、店铺 token、AI Key、Lark 地址只存密文。
- 所有写操作记入 `audit_log`；大脑每次调用记入 `ai_calls`。
- 敏感数据（合同报价、销售、达人资料）只发给数据分析 AI（暂定 Claude）；合同审核特例可发 DeepSeek。
