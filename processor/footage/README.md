# 达人素材批量拆解处理器

第一阶段将系统内已上传的达人 / 自拍原片转为可检索的候选素材。入口是「素材库 → 批量拆解」(`/own/analysis`)，两家活动店铺共用功能并沿用账号的店铺权限。新建批次每次最多 100 条，查询分页；排队不代表已完成分析。

## 工作流程

1. 在原片页上传文件并核对达人、店铺、香型及授权；本页从已有原片中勾选提交批次。
2. 本程序通过系统登录会话领取任务，逐条下载原片到临时目录。
3. FFprobe 读取媒体信息，FFmpeg 提取音轨、镜头边界和少量关键帧；本地 faster-whisper 转写印尼语。
4. 系统配置的模型根据原句、关键帧和已有标签返回候选。当前机主指定使用支持图片的 DeepSeek `deepseek-flash`，通过已有私密密钥发送转写文本和内联截图。FFmpeg 本身不理解 Hook 或香型。
5. 候选按 Hook、卖点、香型、高光、场景、声音、CTA 分类，可按原话、中文翻译、标签、描述及达人检索。视频组回看来源，确认或拒绝。
6. 同期音画确认后接入原有镜头库。独立声音和静音画面留在新素材库，保留各自类型与时间码；后续剪映工程适配再消费这些字段。

原片只保存一份。候选保存原件标识与整数毫秒范围，不按标签复制视频。音轨目前在处理机临时提取，随任务清理；页面音频预览从原片按区间播放。尚未交付独立音轨文件下载、剪映工程生成或自动投放。

## 本地 / 处理服务器安装

需要 Python 3.10+、FFmpeg 和 FFprobe。先用 `ffmpeg -version`、`ffprobe -version` 检查已有安装。处理机与 Cloudflare Worker 分开，GitHub Actions 部署网页不会自动启动此进程。

```bash
python3 -m venv .venv-footage
.venv-footage/bin/pip install -r processor/footage/requirements.txt
.venv-footage/bin/python processor/footage/worker.py login --cookie-file ~/.merrygift-footage/session.txt --username YOUR_USERNAME
.venv-footage/bin/python processor/footage/worker.py run --cookie-file ~/.merrygift-footage/session.txt --workdir /path/to/footage-scratch
```

登录交互输入已有系统密码，文件权限为 0600。使用有视频权限、限定所需店铺的账号。不要把会话文件加入版本控制或发给其他人。登录过期时程序停止，重新执行 login；网页里已排队任务继续保留。本程序不读取 Cloudflare、TikTok 或 Lark 密钥。

默认本地 ASR 为 multilingual `small`、CPU int8，首次运行需下载模型。可用 `--model /local/model/path` 指向预先下载的模型。GPU 可设 `--device cuda`，其驱动兼容由处理机部署时验证。中文、印尼语夹杂以及背景音乐场景须人工复核。默认每条原片最多 2 GiB、时长最多 1 小时，同时处理 1 条；首轮建议先跑 5 条实际短视频，再扩到 100 条。

`--once` 只处理一条领取到的任务。`--base-url` 可指定测试系统，远端必须 HTTPS；HTTP 仅允许 localhost / 127.0.0.1。临时下载仅向同站请求，不跟随外站重定向。

登录、API 与同源下载统一使用真实应用标识 `User-Agent: MerryGiftFootage/1.0`，避免默认 Python 标识触发 Cloudflare 1010。该标识不伪装浏览器，不改变登录认证、站点防护或跨域限制；若仍被拒绝，保留失败状态并检查站点配置。

若已有人工核对的转写，可用 `--transcript-dir /path/to/transcripts`。文件名为 `own-123.json` 或 `kol-123.json`，内容如下；时间必须是原片上的整数毫秒，不能截掉否定或转折。

```json
[{"startMs":1000,"endMs":3500,"text":"原片中的完整印尼语句子"}]
```

## 系统侧配置及限制

- 新迁移 `0120_footage_analysis.sql` 创建批次、任务与候选三张表，复制现有允许 sensitive 数据的模型路由为 `footage_classify`。缺路由、缺模型配置或无视觉能力时明确失败；不自动购买或开放其他服务商。
- 机主于 2026-12-27 指定素材分类接入 DeepSeek 并支持图片。管理员将 `footage_classify` 主模型设为 `deepseek/deepseek-flash`；路由仍须允许 `sensitive`。仅此任务新增 DeepSeek 的敏感数据许可，不改变全局 `sensitive_providers` 或销售、达人打分等任务。DeepSeek 图片仅允许已核验的 `deepseek-flash`，旧 `deepseek-chat` 及不支持图片的型号不会把图片降为文本或静默丢弃。分类请求显式禁用 thinking，保留 JSON 输出和 6000 输出 token 上限；DeepSeek 分类失败不自动转发到其他服务商。
- 图片使用私有内联 JPEG，不发布公开链接；最多 8 帧的原有上限及时间码校验不变。DeepSeek Flash 分类返回空白内容或 `finish_reason=length` 时明确失败，不把截断结果入库；日志只记固定错误码，不记录原片内容或模型内部推理。本次适配仅更新网页端模型调用，现有 FFmpeg/ASR 处理器无需重装。官方能力核对（2026-12-27）：[Vision](https://api-docs.deepseek.com/guides/vision/)、[Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)。连通性成功不等于真实样片分类通过，最终仍须完成任务并回看候选。
- 每次领取有租约和尝试标识，处理机每 25 秒续租。取消或超时重新领取后，旧处理机不能覆盖新结果。成功回执丢失时核对任务状态和尝试编号。失败可在网页重试；重复提交同批相同原片不会重复建任务。
- 最多 8 张稀疏关键帧，分类输出最多 50 段的提示约束，服务端最多接受 200 段。精细动作边界和快速闪现画面可能遗漏，复核时必须回放原片。
- 口播候选必须引用覆盖范围内的完整转写句子，原话不可由模型改写。翻译、香型和描述是模型候选，不能据此认定成分、功效或投放授权。
- `audio` 是来源原混合音轨，可能含人声、音乐、环境声。此版不声称完成纯人声分离。只处理已提供且有权使用的来源；发布与广告仍走现有授权检查。
- 未授权的资料不跨店展示。原片存在分析记录时阻止直接删除。备份包含三个新表及原有原件引用；候选审核不是广告授权。

## 容量预算

下面是规划估算，非现有 R2 占用。十进制 GB；每条 60 秒，原片总码率 8–20 Mbps。预留未来 1 Mbps 预览、128 kbps 音轨与每条 2 MB 缩略图 / 元数据，再加 30% 余量。本版没有永久保存预览和独立音轨，实际可低于表中预留。

| 原片数 | 规划容量（含 30% 余量） | 建议预算预警线 |
|---:|---:|---:|
| 100 | 9.2–20.9 GB | 100 GB |
| 1,000 | 91.6–208.6 GB | 250 GB |
| 10,000 | 0.92–2.09 TB | 2.5 TB |

公式：原片 MB = 秒数 × 总码率 Mbps ÷ 8。以实际上传文件的字节数修正估算；4K、高码率和长视频按比例增加。表中未含独立备份、成片及剪映工程包。100 条的单份原片备份另约 6–15 GB。处理机建议另留 50–100 GB 临时盘，逐条处理，不同步全库到本机。

复用现有私有 R2；以上是预算线，不是上传硬上限或提前购买的固定磁盘。R2 按实际占用及操作计费，账号内其他文件和备份也会占空间。价格核对用官方 https://developers.cloudflare.com/r2/pricing/ （查阅 2026-12-27）。当前页面容量卡仅显示估算，实际总占用继续看系统既有存储监控。

## 验证和上线

```bash
npx tsc --noEmit -p .
npm test
node scripts/check-migrations.mjs origin/main
python3 -m unittest discover -s processor/footage -p 'test_*.py' -v
NODE_OPTIONS='--experimental-sqlite --no-warnings --import tsx' node tests/e2e/footage_smoke.ts
```

数据库迁移通过仓库原部署流程应用。按 AGENTS.md，从检查通过的 PR 由机主合并后才自动上线。上线后还需在选定处理机安装并登录启动此程序，核对模型路由，跑 5 条实际原片验证转写与复核效果。处理机未启动时，排队页面正常显示等待处理，不将未执行任务标为成功。

## Ubuntu 处理机安装

独立用户、版本目录、受限 systemd 服务与交互登录步骤见 [deploy/README.md](deploy/README.md)。安装脚本不会启动处理器；先完成系统上线、会话登录和单条真实原片验证。
