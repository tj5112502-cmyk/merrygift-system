# DeepSeek 素材分类差分审查

审查日期：2026-12-27（Asia/Jakarta）。范围为本次 DeepSeek 素材分类适配，不是对整个系统的安全认证。

## 结论

| 级别 | 本次新增问题 |
|---|---:|
| 严重 | 0 |
| 高 | 0 |
| 中 | 0 |
| 低 | 0 |

变更涉及敏感数据去向与外部模型调用，按高风险范围审查。静态审查和独立针对性测试未发现阻塞问题，结论为 **APPROVE（代码层面）**。上线仍须通过完整 CI、合并与部署流程；真实样片尚待部署后验证，不能据此宣称线上分类已成功。

## 基线与改动

- 远端基线：`5dca1c1931c32801589b4bedcc9e39be2fe4d3f9`。本地 `64f4f48` 是由主代理核对远端文件后建立的工作快照，不能作为真实历史 blame 使用。
- 主代理随后同步 main 至 `5eff74eb`（PR #187 的采集器相关改动）；本次审查的模型调用基线没有变化。最终发布前仍需按最新 main 核对。
- 已尝试本地 `git blame`，确认其只指向快照提交；另通过 GitHub 读取真实合并提交 `35ff40c56082abc28df703349cfe4ec605fa168a`，核对素材分类错误脱敏的引入与本次保留情况。
- `src/brain/brain.ts`：仅新增 `footage_classify` 的 DeepSeek 敏感数据例外；DeepSeek 主路由的该任务不启用备用服务商；仅 `deepseek-flash` 允许图片；只对该任务的 DeepSeek Flash 请求禁用 thinking；拒绝截断或空白分类输出。
- `AGENTS.md`、`processor/footage/README.md`：记载机主本次明确授权、模型兼容契约、失败处理和真实测试要求。
- `tests/unit/brain_images.test.ts`：针对外部请求体、权限、备用路径及错误脱敏的回归测试。
- 没有数据库迁移、店铺编号硬编码、处理机重装或全局 `sensitive_providers` 修改。

| 文件 | 新增行 | 删除行 | 审查风险 |
|---|---:|---:|---|
| `src/brain/brain.ts` | 22 | 10 | 高：敏感数据策略、外部调用与结果处理 |
| `tests/unit/brain_images.test.ts` | 162 | 2 | 低：合成测试数据与网络 mock |
| `AGENTS.md` | 2 | 2 | 低：记录用户授权范围 |
| `processor/footage/README.md` | 4 | 2 | 低：部署与使用说明 |

四个被审查差分文件合计 +190/-16 行；本报告另计。没有使用行覆盖率工具，以下覆盖结论来自逐分支对照与实际测试，不声称百分比覆盖率。

## 权限与数据流核查

1. `src/brain/brain.ts:21–25`：新增例外同时要求任务名精确为 `footage_classify`、服务商精确为 `deepseek`。原合同审核例外保留，其他敏感任务仍受原全局名单约束。路由本身的 `allowed_data` 检查仍先执行。
2. `src/brain/brain.ts:47–50`：DeepSeek 作为素材分类主路由时，不加入备用候选；缺密钥、图片型号不支持、网络或上游错误均不会静默转发到其他服务商。
3. `src/brain/brain.ts:72–76`：允许图片的 DeepSeek 型号仅为已核验的 `deepseek-flash`。旧型号不会丢掉图片后改做文本分类；其他模型请求没有新增 thinking 参数。
4. `src/app/asset_analysis.ts`、`src/media/analysis.ts` 的原有角色、店铺、任务归属、尝试编号、租约、请求大小和内联图片范围检查均未改动。分类前后均核对有效租约；候选仍须人工确认。
5. 密钥继续只由后端既有设置读取并用于请求头。素材分类错误保持固定描述；新增错误只包含固定代码，不将上游消息、口播、图片、密钥或模型中间内容写入日志或返回页面。

## 官方接口契约

核验于 2026-12-27，使用 DeepSeek 官方文档：

- [Vision](https://api-docs.deepseek.com/guides/vision/)：Flash 接受标准 `image_url` 内容块及内联 JPEG base64；`high` 等同 `original`。现有最多 8 张、小尺寸截图远低于官方图像和请求体上限；图片无需上传到公开地址。
- [Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)：现有 `/chat/completions`、Bearer 请求头、`response_format: {type: "json_object"}` 和 `max_tokens` 格式兼容。
- [Thinking Mode](https://api-docs.deepseek.com/guides/thinking_mode/)：默认开启 thinking。本次仅分类 Flash 请求显式传 `thinking: {type: "disabled"}`，不给其他任务改模式。
- [JSON Output](https://api-docs.deepseek.com/guides/json_mode/)：JSON 模式仍可能返回全空格或因输出上限截断。本次空白和 `finish_reason=length` 均失败，不自动重试或入库；非空但不符合候选结构的内容继续由既有服务端校验拒绝。

本地代码保留 `usage.prompt_tokens` 与 `usage.completion_tokens`；缓存命中已包含在 prompt 总量，中间 token 细分不能再加到 completion 总量上。当前日志没有完整缓存明细，失败请求的计费也不能仅由成功用量汇总推定。

## 对抗性检查

| 情景 | 预期边界及代码检查结果 |
|---|---|
| 将销售分析或达人打分路由改为 DeepSeek，试图借新例外发送敏感数据 | 新例外只匹配素材分类；其他任务继续检查全局名单。 |
| DeepSeek 缺密钥、报错或返回空白后，希望触发默认 OpenAI/Anthropic 备用 | 素材分类候选列表只含已选 DeepSeek 主路由；不改发。 |
| 用旧 DeepSeek 型号发送画面 | 发送前拒绝，保留失败；没有静默删图或降级文本。 |
| 上游异常回显素材原话或凭据片段 | 素材分类 catch 固定脱敏；新增分类错误只含固定代码。 |
| 提交跨店任务、旧 attempt 或伪造远程截图 URL | 原有任务权限、租约及仅内联截图校验保持；未增加旁路。 |
| 模型返回截断 JSON 或只有空格 | DeepSeek 分类路径失败，不返回成功候选；无自动循环重试。 |

这些检查针对授权和返回值处理，不把模型准确率视为确定事实。8 张稀疏帧不能代替逐帧审片。

## 影响范围

代码库为大型项目，采用关键调用链审查。`runTask` 有 **11 个直接调用点，分布于 8 个生产文件**；内部 `providerMayReceive` 和 `callModel` 均由它调用。分类新增敏感例外、禁用 thinking 和禁止备用均有任务条件；共享图片能力按型号更新。知识库草稿使用公开商品图片且原本属于 `general`，未新增敏感权限。

重点复核：模型路由、敏感许可、外发请求、日志、素材分类输入与结果校验、相关说明和回归测试。未重新审计所有无关业务模块或依赖库。

## 验证状态与上线要求

- 静态差分和相关调用链：已审查。
- 官方模型图像、JSON、thinking 和 usage 契约：已核验。
- 独立执行 `node --experimental-sqlite --no-warnings --import tsx --test tests/unit/brain_images.test.ts tests/unit/footage_analysis.test.ts`：**29/29 通过，0 失败**。其中模型适配 18 项，素材权限/租约/结果与检索校验 11 项。
- 适配测试覆盖：图片与 JSON 请求体、6000 上限、thinking 精确范围、其他敏感任务拒绝、路由权限、缺密钥、401/429/网络失败、旧型号图片拒绝、不跨服务商备用、既有合同与其他任务行为、空白/截断失败、密钥及上游片段脱敏、用量不重复累加。
- 主代理报告类型检查已通过；全量测试及远端 CI 由主代理继续执行并保留结果，本报告不替代该证据。
- 真实样片：必须在部署后检查任务完成、非空候选、时间区间、关键词检索和授权仍待确认。文本连通性成功不等于带图分类成功。

## 限制与后续事项

本次未读取任何生产密钥、未调用付费模型、未修改生产配置。真实上游可用性、余额、吞吐、图像判断和中文翻译质量须由授权样片测试验证。现有网关可选路径未进行真实上游验证；生产当前配置应以主代理的现场核验为准。

若 `brain.ts` 或相关测试在本报告完成后变化，需重新核对差分。全量 CI、合并及部署遵循仓库现有流程，不因本报告跳过。

本次独立测试与审查对应的文件 SHA-256：

- `src/brain/brain.ts`：`6601eae60e6338992708db769d5b86cf2de0cfd7bc5a869a50d34bcef1b998ad`
- `tests/unit/brain_images.test.ts`：`3a7337dd3951bda694f125be590220306adc8248e9d738674f8199bb2a01381a`
