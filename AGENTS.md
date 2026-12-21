# MerryGift 系统 · 项目说明（所有 AI 编程助手共用）

这份文件给所有改这个仓库的 AI 看（OpenAI Codex 直接读 AGENTS.md；Claude 通过 CLAUDE.md 引用这里）。规则对每个 AI 都一样。

## 多个 AI 一起改：协作规则（2026-12-14 机主定）
- **不要直接推 main**。每个改动在自己的分支做（`codex/xxx`、`claude/xxx` 之类），开 PR，PR 检查（类型检查 + 单元测试 + 迁移检查）全过、机主合并后才自动部署上线。部署流程有上线闸门：直接推到 main 的提交不会部署（deploy 标红），只有从检查通过的 PR 合并来的才上线；紧急时机主可在 Actions 页面手动运行 deploy。
- **一个功能一个 PR**，PR 标题和说明用中文：改了什么、为什么、怎么验证的、有没有新迁移。小而快地合，别攒大 PR，减少和别的 AI 冲突。
- **开工前先同步 main**，合并前如果 main 动过，先把 main 合进来重新跑测试。
- **数据库迁移**：只能新加文件，编号取 migrations/ 里最大编号 + 1；开 PR 前再看一眼 main 有没有人用了同一个编号，撞号就顺延。CI 会检查编号不重复、旧迁移没被改。
- **改完必须跑** `npx tsc --noEmit -p .` 和 `npm test`；新功能尽量加 tests/unit 测试。
- **新功能、新页面、新口径**写进下面「改代码前先看这里」的表格，让下一个 AI 知道；硬规则不能改，要改先问机主。
- **密钥**：任何 AI 都不需要也不能拿 Cloudflare / TikTok / Lark 等密钥；部署由 GitHub Actions 用仓库里的 Secrets 完成。
- **采集器** collector/dtk-trends 跑在 Vultr，不随 Worker 自动部署；改了它要在 PR 里写清楚，按 collector/dtk-trends/README.md 手动更新服务器。
- `.claude/skills/` 下的设计 / 审查 / 测试规范是普通 Markdown（每个目录一个 SKILL.md），任何 AI 需要时直接读文件。

TikTok Shop 印尼两店（MerryGift id=1、Maiden Anna id=2）的工作台 + 数据中台 + AI 大脑。一个 Cloudflare Worker：app.tobiahwork.com（工作台）、api.tobiahwork.com（中台）。需求规格书 v1 已确认。

## 改代码前先看这里，按需读文件，不要通读
| 要改的 | 文件 |
|---|---|
| 操作反馈和同次提交防重。按钮保留 submitter，使用 aria-busy 与原生确认框，返回页面解锁。已登录表单由服务端按账号和一次性操作编号防重，沿用原权限、业务版本、人工确认及平台零重试。直接邀约必须明确选择发送或只存模板。 | src/app/actions.ts、src/app/layout.ts、src/app/web.ts、src/app/outreach.ts |
| 页面性能（0099）。经营渠道按选店和下单日取订单，再按同店订单号查联盟归因；待办优先数字预先排除纯线索，不改列表和授权；采集端最近回传走条件索引。管理员 Server-Timing 含 first 的读取量。 | src/app/biz.ts、src/kol/workdesk.ts、src/lib/dbtiming.ts、tests/unit/query_plans.test.ts、tests/bench/monitor.ts |
| 存储周报（0100）。雅加达每日 05:17 保存 D1 容量、R2 最近扫描（复用原分页，单独检查 raw/api/ 上传超过 182 天的残留，只报数不自动删）、备份耗时和保留积压，周一计各表行数并发前十及变化。06:17 仅补未确认项。/admin 管理员可调告警阈值，Lark 接口接受后记录周报时间，不能据此推断群成员已读。storage_snapshots 是运行统计。 | src/ops/storage.ts、src/ops/storage_limits.ts、src/app/web.ts、src/ops/retention.ts、src/index.ts、wrangler.toml |
| 视频原件（0101）。停止、周期结束且最后采集超过 30 天才按视频和 UTC 月逐片写 R2，首 31 天只归档。D1 小时点 bucket_n 为该小时原始条数，另留权重零的边界点保障快照、首末值、校验与合作增量。NULL 是原始点。读取精确曲线先鉴权，按该追踪版本验证清单和分片。迟到新点先回温，冲突保留原值。移动中有写入则作废本轮，备份跨越移动拒绝发布。 | src/ops/video_archive.ts、src/ops/archive.ts、src/hub/video_stats.ts、src/hub/video_monitor.ts、scripts/restore-archive.mjs |
| 经营日汇总（0102）。买家实付含取消，valid 排除未付与取消，经营只统计 sale，签收优先，SKU 按行、商品按商品与订单去重。订单、明细、联盟、寄样、售后修改时旧新店日均入队；处理和出队同一事务。每小时同步收尾先刷新，13/43 分补队列，雅加达 03:13 近 45 日重算核对，异常告警。连续七个不同夜晚一致且所选日期已清队才可读，过期、未核实、异常均回到明细。恢复后重新核对。 | src/hub/daily.ts、src/index.ts、tests/unit/daily.test.ts、migrations/0102_daily_rollups.sql |
| 经营读数。首页、经营本期及上期、周报履约与预计签收、SKU、商品详情、起量预警只在近七晚对账通过、查询区间内所有店日无未处理变更时读日表，资格与结果同批复核。平台返回、实时成本、退款和去重归因继续用原口径。利润中三处订单明细固定先按订单日再找明细，避免新索引暂无统计时扫全店。 | src/app/biz.ts、src/app/weekly.ts、src/app/products.ts、src/app/product_detail.ts、src/hub/product_trends.ts、src/hub/daily.ts |
| 经营缓存版本（0103）。按报表依赖的店铺与订单、商品、成本、结算、广告、合作、自营数据版本组成键。数据变更和同步收尾使对应版本失效，旧计算晚返回也不能覆盖新版本，过期项沿保留规则处理。平台周报原始 API 结果保留原 TTL 与额度边界。report_versions 是可重建状态。 | src/hub/report_cache.ts、src/app/biz_insights.ts、migrations/0103_report_versions.sql |
| 只读快速筛选。显式标记 data-live-filter 的本站 GET 选择项自动生效，日期完整且顺序正确后等 400ms。复杂表单保留按钮，有待保存的编辑时暂停自动跳转。KOC 手机折叠条件并显示摘要。提交、审批、平台搜索不自动触发。 | src/app/filters.ts、src/app/layout.ts、src/app/kol_koc_samples.ts |
| 悬停预取限登录后桌面、允许列表中的纯读路径且没有参数。语言、退出、附件、AI 草稿、达人平台操作和写缓存页均不在内。服务端再次检查预取头。页面切换只标记唯一标题、当前项和首组指标。 | src/app/quick_pages.ts、src/app/web.ts、src/app/layout.ts |
| 订单明细及下钻。/orders/list 保留原 shop、day 及既有角色权限，按订单去重分页；指定 shop、id、detail=1 看单笔。经营指标取当前活动店、日期与销售单，来源、拒收、取消、签收、退款等复用原口径。订单明细不返回买家标记与个人信息。 | src/app/order_list.ts、src/app/biz.ts、src/app/web.ts |
| 日报和周报收进经营，旧 /orders/daily、/orders/weekly 保留参数转到 /orders?report=…，原始周报 POST 仍在原路径。日报可切换本地经营销售单与平台来源，旧链接默认平台。周报复用原有订单查询和统一销售单投影，不改历史目标、平台口径或动态达成率。 | src/app/biz.ts、src/app/weekly.ts、src/hub/daily.ts、src/app/web.ts |
| 商品统一入口。商品管理下查看库存、销售排行、流量、起量和批量成本，经营首页显示销量金额前 10 个 SKU，完整排名复用同一分段查询和汇总校验。原 /orders/funnel、/orders/trends、/orders/costs 及详情和旧排行带参数转到对应商品页签。原成本 POST 入口、经营角色和店铺范围不变。 | src/app/web.ts、src/app/biz.ts、src/app/product_detail.ts、src/app/product_trends.ts |
| 商品管理行内成本。管理员及主管可逐行维护印尼盾单件成本，绑定店铺、商品、SKU 及旧值版本，同一次批处理写成本和审计。分币种成本只提供原表单入口，空值、账号越权、过期编辑都不写，不改平台售价。 | src/app/unit_cost.ts、src/app/products.ts、src/app/web.ts |
| 商品管理按商品名、ID、SKU、库存和起量筛选，默认只放主要字段，全部字段保留旧排序与分页。经营账号的商品详情同时显示系统签收、当前库存、成本毛利及同店关联视频。销量变化与首页、趋势使用同一份缓存。 | src/app/products.ts、src/app/product_context.ts、src/app/product_trends.ts、src/app/product_detail.ts |
| 达人工作台 /kol/approvals。六类快捷筛选复用权限内队列和计数，已确认来信与未读线索分开。/kol/work 下分 KOC、批量、跟进、收件箱与只读档案，旧列表仅 GET 转向。 | src/kol/workdesk.ts、src/app/kol_workdesk.ts、src/app/kol.ts、src/app/web.ts |
| 合作进度 /kol/progress 下按原权限查看项目预算、视频交付和付款。项目阶段可下钻到同项目正式合作，视频交付保持视频范围，合同入账沿用 APPROVED_AT_SQL。 | src/app/kol_pay.ts、src/app/kol_board.ts、src/kol/progress.ts、src/app/kol_lists.ts |
| 达人效果 /kol/results 用同一份归属明细按店、币种、达人 / 项目 / 商品组合汇总，点组下钻，不重复分摊组合。近 N 天视频按发布窗口，履约、复投、周报按各自业务时间，复用订单归属和净额。 | src/kol/effect.ts、src/kol/roi.ts、src/app/kol_roi.ts、src/app/kol_board.ts |
| 找达人 /kol/creators 下整合雷达和达人广场。切换来源只带账号、目标店铺、粉丝范围、MCN 与平台合作标记。平台检索保留手动提交，批次和模板入口不变。 | src/app/creator_search.ts、src/app/kol_radar.ts、src/app/outreach.ts、src/app/kol.ts |
| 删除确认。原片、标签及手填广告费在表单提交时显示对象及相关金额，空提示阻止提交。 | src/app/actions.ts、src/app/kol.ts、src/app/footage.ts、src/app/biz.ts |
| 视频汇总的同号商品按店铺和商品 ID 配对，按商品下钻同时限定店铺，旧 pr=商品ID 保持原筛选。视频列表、详情、汇总、爆款与导出限定同店视频，成片与监测卡片按当前店铺和合作权限选择。达人买家实付含取消，自营沿用平台 SKU 统计，公共无店监测不取订单。 | src/app/video_access.ts、src/app/video_sales.ts、src/app/video_hub.ts、src/app/video_summary.ts、src/app/video_hot.ts |
| 视频工作台 /video。列表、未认领、新发、爆款、汇总与曲线通过同一导航切换。列表分页，原监测、CSV 和操作保留。平台快照尚无可见曲线时，详情仅展示授权范围内已同步指标。 | src/app/video_hub.ts、src/app/video_nav.ts、src/app/video_discovery.ts、src/app/creator_videos.ts |
| 素材库 /own/assets 在筛选和角色范围内统一分页。旧达人原片地址保留账号和页码转到来源 kol，沿用原删除、文件审计及授权入口。 | src/app/asset_library.ts、src/app/media.ts、src/app/kol.ts |
| 分组导航按角色生成，电脑可收起，手机五项加底部展开面板。采集器在系统运行，管理员也可从系统设置打开，沿用原路由权限。 | src/app/navigation.ts、src/app/section_access.ts、src/app/layout.ts、src/app/web.ts |
| 导航角标沿用达人优先待办和售后默认未结数，仓库只看本人。/nav/counts 按登录者授权，复用页面已有数字，标签内按登录人、角色和范围短存 60 秒，提交后清除。 | src/app/notice_counts.ts、src/app/navigation.ts、src/app/tickets.ts |
| 日报、商品展开与修改记录、商品详情订单钻取入口用 page-tools。bar 仅作图表进度条，禁止包裹文字或表单。 | src/app/layout.ts、src/app/biz.ts、src/app/products.ts、src/app/product_context.ts |
| 全局搜索和键盘导航，Ctrl 或 ⌘ 加 K 打开，/ 聚焦，? 查看说明，J、K 与回车只打开列表链接。/nav/find 只读按店铺和角色查账号前缀、合作号、订单号、商品和店铺。历史只记授权静态页面，按标签与用户区分。 | src/app/command_panel.ts、src/app/finder.ts、src/app/web.ts |
| 今日优先显示本人可处理的工作，付款含过期和 48 小时内。按店绘制雅加达今天及前六日的全部订单和实付走势，经营仍只算销售单。履约看板迁入订单，兼容原书签，权限和导出不变。 | src/app/today.ts、src/app/web.ts、src/app/biz.ts、src/app/fulfillment.ts、src/kol/workdesk.ts |
| 空列表按数据来源提示原因、最近同步和下一步。/nav/freshness 只返回当前角色、本店、固定资源的时间状态。寄样按店及进行中或全量分别保留最近结果，只有全部分页读完才刷新成功时间。人工记录只显示查询时刻。 | src/app/empty.ts、src/app/freshness.ts、src/kol/sample_status.ts、src/kol/samples.ts |
| 深浅外观默认跟随系统，头像菜单可手动选择，浏览器仅记录显示设置。打印保留浅色。 | src/app/appearance.ts、src/app/layout.ts、src/app/navigation.ts、src/app/kol.ts |
| 大表页按内容放宽至 1600，长表固定表头，头像菜单选紧凑或舒适。 | src/app/data_grid.ts、src/app/appearance.ts、src/app/layout.ts |
| 窄屏将商品、合作、名单审核和批量寄样转为可展开卡片，操作与 WhatsApp 保持可见；报表仍横滑。 | src/app/list_cards.ts、src/app/products.ts、src/app/kol.ts、src/app/layout.ts |
| 主屏幕安装清单和图标，独立窗口打开工作台，登录与权限不变，无离线业务缓存。 | src/app/install.ts、src/app/home_icons.ts、scripts/app-icon.svg、scripts/build-icons.mjs |
| 首页未认领对应视频清单 posted=1，按滚动发布时间找本店自营视频，尚无日报仍可认领；默认视频筛选口径不变。 | src/app/biz.ts、src/app/video_hub.ts、src/app/video_sales.ts |
| 批量名单与申样操作复核已选记录数，付款及调整复核币种金额，历史导入共用确认框。 | src/app/actions.ts、src/app/kol.ts、src/app/kol_settlements.ts、src/app/history_import.ts |
| 达人子页不在首屏同步重复生成优先队列，导航和页内角标复用当前账号、角色、店铺范围 60 秒内的计数，提交清除；工作台本身仍实时查询。 | src/app/kol.ts、src/app/navigation.ts、src/app/notice_counts.ts、src/app/web.ts |
| 独立备份巡检仅保存清单指纹、数量、时间和失败告警接口状态到 backup_check_last。存储周报须与当日清单匹配才报告巡检通过。 | src/ops/backup.ts、src/ops/storage.ts |
| 成本旧链接 /orders/costs 与 /products/costs 沿用相同的经营权限，未授权直接 403，不重定向至订单列表。 | src/app/web.ts |
| 手机端 44 像素点击高度。保留明细表横滑，长网址折行，限制文件、文本与下拉控件宽度。 | src/app/layout.ts |
| 跟进队列（0104）。工作台、个人跟进和导航查询每次只构建一次 kol_follow_signals，账号与状态共用当次结果。无持久化缓存，刷新时按当前归属和新信号计算。 | migrations/0104_follow_signals_once.sql、src/kol/followups.ts、src/kol/workdesk.ts |
| 存储监控的清理结果按雅加达自然日归组，采样截止时间包含调度秒数。近七天累计每次实际处理量，同一天最后结果判定运行状态，首次执行前不计漏跑。 | src/ops/storage.ts、tests/unit/storage.test.ts |
| 手机商品页复用原生折叠筛选，收起仍显示条件与 SKU 数。修改记录和显示字段切换在外，保留无脚本筛选与桌面展开。 | src/app/products.ts、src/app/filters.ts、src/app/biz.ts |
| 窄屏标题。顶栏可完整显示且与正文纯文字一级标题一致时，只在视觉上合并；保留标题结构、打印和含操作的标题。 | src/app/navigation.ts |
| 全部寄样和批量审批共享一条列表查询。总数、全部标签计数与本页按同一权限快照读取，正文与负责人只展开本页。保留 50 条分页和按店铺与样品定位。 | src/app/kol.ts、migrations/0105_kol_sample_grid.sql、tests/unit/query_plans.test.ts |
| 达人待办的寄样回访按店铺和当日截止时间取 kol_sample_progress_cache，仅当前有效提醒参与角标、今日和待办分页。负责人复用 progressOwner，范围沿用 sampleScope，交接不回写档案。 | src/kol/workdesk.ts、src/kol/koc_samples.ts |
| 分段筛选、标签与计数的叠底文字，浅色使用独立选中和警示前景，深色沿用主题色。 | src/app/appearance.ts、layout.ts |
| 单店和跨店退款查询按店铺、订单号取售后。经营汇总每笔已完成退款，周报仅按已签收且完成退货的订单去重。 | src/app/biz.ts、weekly.ts、tests/unit/query_plans.test.ts |
| 小屏表单中的宽字段跨全部已有列，避免采集器等页面的店铺选择被挤到额外的窄列。 | src/app/layout.ts、tests/unit/navigation.test.ts |
| 商品列表转为手机卡片后按内容测量高度，确保展开、收起和行内成本可操作。普通表格保留长列表绘制优化。 | src/app/list_cards.ts、tests/unit/navigation.test.ts |
| 入口、域名分流、cron 接线 | src/index.ts |
| 达人视频核验展示。新发页标注店铺补录或缺失原因，采集器可跳转到单条视频，按店铺、账号、任务和当前周期核对后单列四项区间统计，截止日不超过平台可用日。没有新增播放数据的达人详情显示「—」，保留真实 0。各来源和曲线独立，原有店铺和经办人权限不变。 | src/app/video_evidence.ts、src/app/creator_videos.ts、src/app/video_collector.ts、src/app/video_hub.ts、tests/unit/video_scope.test.ts |
| 寄样履约核验（0109）。列表仍缺账号时限本店同商品已完成的平台申请，按时间挑选少量候选，只读搜索履约内容。必须返回同一商品和视频的原始链接、账号吻合且本店绑定无矛盾。仅补空账号，保留历史与原有采集时间窗。每店每轮至多两单，限流即停，不批准或拒绝任何申请。 | src/hub/shop_video_fulfillment.ts、src/hub/video_recovery.ts、src/index.ts、src/app/creator_videos.ts、src/app/video_evidence.ts、src/ops/backup.ts、migrations/0109_video_fulfillment_check.sql、tests/unit/shop_video_evidence.test.ts |
| 达人缺账号二次核验（0108）。已核验仍无作者时，同店分日查官方达人视频列表，每店每轮至多一页。仅按完整文本视频编号和明确用户名补空白，拒绝歧义、遮挡和同店身份冲突。不按商品或昵称推断，7 天后最多再补两天账号，不重开采集。独立记录结果和时间，保留历史失败证据。 | src/hub/shop_author_list.ts、src/hub/video_recovery.ts、src/index.ts、src/app/creator_videos.ts、src/app/video_evidence.ts、src/ops/backup.ts、migrations/0108_video_author_list.sql、tests/unit/shop_video_evidence.test.ts |
| 达人视频补查性能（0107）。从到期核验记录按店铺和视频编号取候选，领取前与保存前都按追踪编号查汇总。只新增非唯一索引，不改时段、条件和历史值。 | migrations/0107_video_stats_by_track.sql、src/hub/shop_video_evidence.ts、tests/unit/shop_video_evidence.test.ts |
| 达人视频店铺核验（0106）。主文件同步成功、公开页补查后按授权店铺调用 batch_performance 只读详情，单店每轮最多 5 条，限流让路。仅核实已有异常记录，外层和内层视频编号都要吻合。空账号入队仍限 7 天，店铺晚到两天只补空账号不启动采集。连续失败且无播放汇总的自动任务可单独保存雅加达区间四项统计，自然到期后最多两天，手动停采不查。沿用 video_recovery 原备份表，不覆盖旧曲线、原失败记录、账号和归属。 | src/hub/shop_video_evidence.ts、src/hub/video_recovery.ts、src/index.ts、migrations/0106_shop_video_evidence.sql、tests/unit/shop_video_evidence.test.ts |
| 视频补录和补采（0093、0095）。每 15 分钟文件同步成功后，在原开关开启时检查最多各 8 条。订单首次发现和补录按同店同视频全部联盟明细（含早期订单）核对，账号统一去掉 @ 并转小写，多账号或非法值留空，不覆盖已有记录。近 7 天无账号的达人视频按同店同视频唯一联盟明细或 TikTok 公开页核定作者，冲突不填，可在 /videos/creators?missing=1 查看最早复查时间或将超出 7 天的提示。仅授权店铺管理员和主管可用 different=1 核对同店同视频已关联的采集账号差异，同时勾选两项取并集，不改原采集或归属。仅连续失败 6 次、处于退避且本轮主端有心跳的自动达人任务可补四项完整指标。校验视频 ID、作者和时段，独立标记 origin=public，不改历史。平台限流或拒绝则暂停补查。有账号时优先用标准链接，缺账号时平台返回同域同 ID 标准链接可再核验一次，须详情作者一致。兼容完整 statsV2 整数字符串。仅在无主数据脚本时支持插件识别的 SIGI_STATE，要求视频、作者编号及账号一致且明确公开。受限或冲突不补。按权限显示核验时间和固定原因分类，不保存页面、错误原文或凭据。 | src/hub/creator_videos.ts、src/hub/video_recovery.ts、src/app/video_evidence.ts、src/app/creator_videos.ts、src/hub/video_monitor.ts、src/index.ts、migrations/0093_video_recovery.sql、migrations/0095_video_evidence.sql |
| 达人 ID 与头像。用 portrait 显式标注当前可见账号，按请求和授权店铺批查一次，不解析正文或表单，不改账号文字、链接、导出。当前资料、同店有效图或有权限的唯一会话可显示，平台 ID 有冲突、历史别名、无图及加载失败回退账号前两字。R2 图片使用与当前用户、角色、店铺权限绑定的短期签名，浏览列表不逐个调用平台。仅在达人联盟和具备达人权限的相关视频页启用。 | src/app/portraits.ts、src/app/layout.ts、src/app/kol.ts、src/app/kol_*.ts、src/app/outreach.ts、src/app/creator_videos.ts、src/app/video_*.ts |
| 达人头像（0096）。每店按当前账号、已知平台身份核对，图片缓存严禁用来合并身份、归属、联系。只复用平台申样和达人广场正式响应。后台每 10 分钟在触达任务完成后按店轮换，合计最多 20 条现成图片。每天复用各店近 7 天内最新 256 页达人广场缓存，只匹配已有候选且身份唯一、链接未过期的缺图账号。仅在档案补全空闲时发起至多 5 个只读查询，冷却即停。签名地址仅短期使用，校验图床、大小、文件头后存私有 R2 avatar-cache/，不跟跳转。每 6 小时补候选，14 天刷新，超过 30 天不再展示。kol_avatar_cache 和头像副本是可再生成的展示缓存，不进业务备份，不占业务备份表数。 | src/kol/avatars.ts、src/kol/samples.ts、src/kol/tiktok.ts、src/kol/outreach.ts、src/index.ts、migrations/0096_kol_avatar_cache.sql |
| KOC 出片采集。登记的有效账号和视频 ID 随凭据一起写入采集器，店铺视频及联盟订单每 2 小时发现一次，7 天内同店已寄样账号优先。两条自动流程共用 `creator_videos_autotrack`，按视频 ID 先到保留，不改已有归属、暂停或周期。只登记不认领合作，撤销凭据不删采集。 | src/kol/sample_records.ts、src/hub/creator_videos.ts、src/hub/video_watch.ts、src/app/kol_sample_records.ts |
| 过程数据归档（0098）。UTC 按月分片，不超过 500 条及 1 MiB，逐片压缩、双摘要、回读校验、不可覆盖回执。仅归档已处理且符合隐私规则的推送，保留去重键，30 天后正文可压缩，归档 1 年。未处理、忽略、错误、敏感消息原样保留待核对。AI 超 180 天按雅加达月汇总，雷达 90 天后保留每类目每周最后快照。新规则上线 31 天内不删除明细。 | src/ops/archive.ts、src/ops/retention_data.ts、src/ops/retention.ts |
| 保留规则（0097）。雅加达 03:23 独立执行，每批最多 500 行。先清会话和授权，原始平台响应 180 天按精确键批删，D1 按同一批核对；同步日志保留运行中、未解决异常和最后成功记录。新规则首月观察，经营缓存 biz: 和防重记录 form: 保留一天；达人广场 mkt: 搜索页另记 market_pages，完整保留头像补图所需七天，仅处理已知店铺与规范缓存键，其他缓存不动，采集运行保留每源最后成功摘要。retention_runs 只记统计不进备份，retention_last 留本轮结果，异常按规则独立告警。 | src/ops/retention.ts、src/index.ts、wrangler.toml |
| 每日备份（雅加达 03:35 独立运行，04:07 复查，异常走现有 Lark）。Worker 日志按 UTC 归档日区分清单发布 `[backup:ok]`、独立巡检通过 `[backup:check-ok]`、Lark 接口接受告警 `[backup:alert-accepted]` 与未确认接收 `[backup:alert-failed]`。接口接受不代表群成员已读。保留原 11 张表，覆盖达人、店铺授权密文、商品、售后、结算、广告、自营直播、视频、素材成片、知识库基础 74 张表。按迁移成组纳入分店身份、跟进和未结清单，再纳入 0089 寄样档案、0090 寄样进度、0091 寄样联系密文和 0092 复投达人名单，再纳入 0093 视频补采记录和 0094 自然出单潜力库，再纳入 0098 归档清单和 AI 月汇总，再纳入 0101 视频归档状态，再纳入 0102 订单、SKU、商品日汇总，共 90 张表。恢复时先导入进度再导入档案，触发器按单重算。缺表、缺寄样维护触发器或备份期间原申请状态或已有进度改变按失败告警。19 张会话、缓存、运行状态及原始响应索引等排除项见测试，增表或新增附件字段时同步核对。私有 R2 按 UTC 日保存，校验行数、分片大小、SHA-256 和附件引用后发布 `backup/YYYY-MM-DD/manifest.json`，成功后才清理超过 35 天的备份。按清单顺序导入隔离空库，勿混用同日多轮分片。逐表逻辑备份，发布前按原边界复读合作、审批、付款、事件等 8 表，核对最新付款审批状态。发现不一致保留上次清单，告警后重跑。独立巡检按归档分片核对原件存在、已知大小和对象标识摘要，兼容旧清单。仍需另保全原件和一致性快照。保留自营素材软删除记录，跳过已移除原件。 | src/ops/backup.ts、src/ops/alerts.ts、src/index.ts、wrangler.toml、tests/unit/backup.test.ts |
| 页面外壳、CSS、菜单、`esc`、子菜单 `subnav()`、已选条件 `chips()`、表单网格 `.fgrid` / 筛选面板 `details.more` + `.fbar` | src/app/layout.ts（规范见 .interface-design/system.md「页面整理规范」） |
| 达人跟进 /kol/follow，按店铺和账号合并新回复、申样及回访。未读清零不结单，冷邀约不建合作，外部沟通仅存授权摘要与引用，报价按轮留存，不自动改合同或授权。 | src/kol/followups.ts、src/app/kol_followups.ts、migrations/0082_kol_followups.sql |
| 曲线图（2026-12-08 统一）：所有折线图用 `lineChart()` / `chartBlock()`（刻度网格、紧凑数字 `compact` / `compactIdr`、面积、末点、图例最新值、悬停读数；SVG 只画线、文字用 HTML 叠加不随宽度缩放）；报表表格 `table.rpt`（首列固定、数字右对齐、分组行 `tr.sec`）；`sortScript` 自动把整列数字右对齐 | src/app/charts.ts；样式在 layout.ts |
| BD 交接 /kol/handover：主管按达人预览并移交关系、跟进或在办合作，同一批原子提交。接手人须在职且有全部相关店铺权限。保留账期、到期日、历史经办人及原 BD。 | src/kol/handover.ts、src/app/kol_handover.ts、migrations/0083_kol_handover.sql |
| 首页「今日」、订单、系统设置、店铺管理 | src/app/web.ts |
| 达人待办 /kol/approvals 按权限和店铺过滤，顶部只计优先处理。普通申样超过 48 小时才截止时单列，未认领、无实际回复且未记录跟进的会话和申样仅作线索，两类均不升级提醒。同一合作的独立动作、同人多条申请各自保留。KOC 合作按关联标记筛选。 | `src/kol/workdesk.ts`、`src/app/kol_workdesk.ts`、`src/kol/reminders.ts` |
| 订单与经营页面（2026-12-09 优化）：经营主页 /orders 吸顶分区导航（概览 · 走势 · 利润 · 退货退款 · 来源 · 商品 · 地区，手机上不吸顶）、筛选 `periodFilter()`（今天 / 昨天 / 近 7 / 近 30 / 本月 / 上月，?p=today\|yday\|7\|30\|month\|lastm；手机收起）、KPI 数字滚动（data-cu + COUNTUP_JS）、环比胶囊 .dchip、面板标题 `panelHead()`；利润块和经营分析各块先出骨架屏 `skeleton()`，FRAG_JS 依次从 /orders/frag/profit、/orders/insights/frag?card= 取（`profitSection()` / `insightsCard()`）；商品排行：签收率（发货后）= 已签收 ÷ 有结果的发货件数（签收 + 拒收 + 发货后取消），比例列 `rateBar()`（比本期整体差 5 个百分点以上标红），前 30 / 全部（翻页 ?pall=1&ppg=）+ 搜索 ?pq=；表头排序 ▲▼ + 行平滑换位（≤200 行）；页签切换用 View Transitions；减少动态效果时全部动效关闭 | src/app/biz.ts（bizPage / profitSection / insightsPage / insightsCard / periodFilter）；组件和样式在 layout.ts；排序脚本 fulfillment.ts `sortScript` |
| SKU 成本（/orders/costs）：筛选店铺 / SKU 编码 / 商品 ID / 范围（近 90 天卖过、全部商品 SKU 含没卖过、没填成本），一次最多列 500 行；表格逐个改或批量粘贴；成本表可粘四列「店铺ID、SKU、人民币部分、印尼盾部分」，按汇率 setting `fx_cny_idr`（默认 2800）换算，两部分分开存（sku_costs.cny_milli / idr_part_minor），改汇率自动重算；商家 SKU 比对不分大小写、忽略空格 | src/app/biz.ts（costsPage / saveCosts / fxRate / recalcFx） |
| 未结合作切换核对（/kol/intake，0088，旧表按店铺及项目只读对比，需明确指认和核对原件，清单与实账分开） | `src/kol/intake.ts`、`src/app/kol_intake.ts` |
| 经营分析页 /orders/insights（2026-12-04，参考 Maiden Anna 本机看板，口径一律用 FATE_SQL；单独一页是因为 D1 每 10 秒读取量有上限，和经营主页放一起 30 天会过载；各块依次查、`cached()` 缓存 10 分钟）：收入与扣费构成（fin_transactions.amounts_json 存全部 *_amount 字段，每组用结算单合计、明细只做「其中」）、达人订单质量（发货前取消 / 拒收 / 发货后取消 / 退货 / 有效）、疑似取消后重下单（同 buyer_hash + 同 SKU，窗口 6–72h）、岛屿取消率、样品单按周（寄样记录里的订单号才算样品，零金额未确认单列）；商品流量漏斗 /orders/funnel（2026-12-09 机主定：曝光 / 浏览 / 访客 / 订单 / 件数 / GMV 全用 TikTok 数据分析（= Seller Center 商品分析，逐个对上），转化率 = TikTok 订单 ÷ 访客；只有签收订单 / 签收率用系统订单（TikTok 没有签收），页面标「系统订单」/ * 注明来源；渠道表同为 TikTok；视频汇总按商品的转化率也是 TikTok 订单 ÷ 访客，商品订单 / GMV 卡片仍是系统订单全部成交。加签收：漏斗第 5 步「签收订单」+ KPI 签收率，每个商品加签收订单、签收率（同期下单、含该商品、按订单去重，系统订单 FATE_SQL 口径）；每个商品下面挂渠道明细行（tr.sub：短视频 / 商品卡 / 直播的曝光、浏览、点击率、访客、件数、件数÷访客、GMV、千次曝光 GMV、该渠道曝光占比，订单为「—」因 TikTok 不按渠道给订单；签收订单 / 签收率按联盟订单归因：达人视频→短视频、达人直播→直播、其余（含官号视频直播、商品卡、搜索）→商品卡行；sortScript 排序时 .sub 行跟着上一行走，12-10 加）；排版同经营主页：periodFilter 快捷键（不带 p 时默认数据最新日往前 7 天）、比例条、前 30 / 全部 + 搜索、首列固定；product_perf_days，接口 202509 列商品 + 202405 单商品明细（MerryGift 店 202405 报 28001007，自动改用 202509 明细，按渠道相加，记 setting `pperf_ver:{shop}`），每店每小时最多 120 次（夜里雅加达 19–06 点 500 次），补最近 31 天且至少补到 `HISTORY_FROM`（2026-10-01，机主 12-09 定两店都补到这天）、最新的先做；店铺管理「补商品流量」手动跑 25 秒；latest 晚 2 天以上的历史日子走「历史段」：取最新的一段没定稿的（≤31 天），列这段时间有数据的商品，每个商品一次调用拉整段按天明细（全 0 的天不存），进度 setting `pperf_h:{shop}:{from}:{to}`，拉完删这段旧行、各天标定稿（比逐天逐商品省几十倍调用）；最近两天仍逐天逐商品；TikTok 最新一两天的数会继续变（刚出时常是 0），所以一天要等 latest 晚它 2 天后再拉一遍才定稿（setting `pperf_done:{shop}:{day}` 存完成时的 latest，`dayNeedsPull()`），每轮按 updated_at ≥ `pperf_pass` 判断哪些已重拉；页面显示期间已拉到几天 / 应有几天；TikTok 没有加购数据） | src/app/biz_insights.ts；同步 src/hub/product_perf.ts（每小时）；结算明细 src/hub/finance.ts `amountsOf` |
| 单个商品走势 /orders/funnel/p/:shop/:pid（2026-12-14，漏斗页商品名可点）：日 / 周（周一起）/ 月，所有选中指标画在一张图里（同单位共用刻度，不同单位各自按最大值缩放 `ownScale` + 每条线自己的格式 `LineSeries.fmt`，默认 曝光 / 点击率 / 订单 / 转化率；渠道对比时每个指标 3 条渠道线，最多 2 个指标），渠道切换 全部 / 短视频 / 商品卡 / 直播 / 渠道对比，指标可选（?m=imp,pv,ctr,vis,ord,cvr,units,gmv,sign；单个渠道没有订单和签收，转化率换成件数 ÷ 访客），下面明细表；默认 日 30 天 / 周 12 周 / 月 6 个月，?from&to 自选 | src/app/product_detail.ts |
| 达人复投核算（/kol/renewal，按达人/项目/商品/素材香型查看，实绩与下轮试算分开，输入平台净结算，避免重复扣佣金） | `src/kol/reinvestment.ts`、`src/app/kol_renewal.ts`、`0087_kol_reinvestment.sql` |
| 商品起量预警 /orders/trends（2026-12-09，全自动）：系统订单（含取消）按商品去重订单，近 3 天（截到所选日，默认昨天）日均 vs 前 7 天日均；起量 = 近 3 天 ≥ 6 单且 ≥ 1.8 倍（前 7 天 0 单 = 新起量），掉量 = 前 7 天 ≥ 14 单且 ≤ 0.4 倍（`classify()`）；起量商品归因：联盟订单的达人 + 内容（affiliate_orders，po MATERIALIZED CROSS JOIN）、挂了该商品的自营视频（creator_videos kind=own + own_video_days）、TikTok 渠道拆分（product_perf_days）；`reasonText()` 一句话原因；页面缓存 10 分钟；每天雅加达 10 点 Lark（`product_trend_notify=0` 关） | src/hub/product_trends.ts、src/app/product_trends.ts |
| 达人触达周报（/kol/week，按店铺和首触账户去重，30 天或下周再次触达前的线索，同批合作跟至签约验收） | `src/kol/conversions.ts`、`src/app/kol_conversions.ts`、`0085_kol_conversions.sql` |
| 周报 /orders/weekly（2026-12-07，按机主周报表格）：目标手填（setting `weekly_report:{shop}:{YYYY-MM}`，管理员/主管）、动态达成率、整月、W1–W5（有的月份到 W6；周一起，W1 从含 1 号那周的周一开始，最后一周截到月底）；GMV 分渠道和达人视频用 TikTok 数据分析接口（达人 = AFFILIATE_ACCOUNTS 视频），直播场次/官号视频/取消率/KOL 花费用库；ROAS、ROI_GMVmax 手填；可复制成表格粘到周报 | src/app/weekly.ts |
| 达人履约表现（/kol/performance，短视频按约定日验收，KOC 签收到期后出片，直播按场计时、按证据计净成交）。短视频看板按合同审批期统计分角色评分、版本退回和平均审结小时。 | `src/app/kol_rating_summary.ts`、 `src/kol/fulfilment_report.ts`、`src/app/kol_performance.ts` |
| 履约看板（拒收口径、SKU/省份解析） | src/app/fulfillment.ts |
| 补省份：TikTok 对取消单不给地址；已发货缺省份的（多是 11-25 首次导入的历史拒收单）每小时从物流轨迹里派送失败城市推省份，orders.region_src（NULL=TikTok 地址 / tracking / none），城市→省表 src/lib/id_regions.ts（BPS 数据，ODbL，注明出处）；管理员诊断 /admin/diag/region | src/hub/region_fill.ts |
| 售后工单（ORD-04）：售后待处理 / 快超时未发货 / 物流停滞 / 派送失败，每小时建单、自动关闭，派给仓库角色 | 页面 src/app/tickets.ts（/tickets）；扫描 src/hub/tickets.ts |
| 商品管理（只读列表）、改价/改库存/上下架（发起 → 发起人确认 → TikTok）；商品图片（2026-12-07）：详情接口的主图 + SKU 图复制进 R2 `img/{k}.jpg` / `_t.jpg`（TikTok 链接带签名会过期），products.images_json、product_skus.image_k，update_time 变了才重拉，每天雅加达 04 点一次（和商品同步一起；已删除的商品也拉，排最后——订单 / 成本 / 流量里还有它们的历史数据，TikTok 详情接口仍给图）；页面 `/img/:k` 读图，`imgTag()`（样式类 .thumb）；一批 SKU / 商品取缩略图用 `thumbsOf()`（SKU 图优先、商品主图兜底，订单里已删的 SKU 按商品 ID 找）——「订单与经营」的商品排行、SKU 成本、商品流量漏斗都带图 | src/app/products.ts、product_changes.ts；同步 hub/products.ts、hub/product_images.ts |
| 逐条发布核对（合作详情）：认领已有曲线、同条退回重提，视频 ID 和初稿防重。发布与登记时间分存，保存版本、商品和授权依据；全部验收才发起尾款审批。 | src/kol/publication.ts、src/app/kol.ts |
| 视频数据汇总 /videos/summary（2026-12-09，视频页签「数据汇总」）：采集数据汇总，筛选 项目 / 店铺 / 类型 / 采集状态 / 发布时间（?pf=&pt=，雅加达日期，按视频 ID 算、算不出用开始采集时间，12-10 加，快捷「昨天发布 / 近 7 天发布」，按视频表和 CSV 都带发布时间和 TikTok 链接）/ 开始采集日期 / 账号 / 最低播放；汇总数字（视频数、播放、平均 / 中位数、点赞评论分享、互动率、30 万+爆款）、每天新增播放和点赞走势（video_stat_days）、按视频 / 账号 / 项目 / 店铺看（可下钻）、导出 CSV；按商品筛选 / 「按商品」视图（视频数据 + 该商品期间内全部订单和商品 GMV；每 1k 播放可切换 订单 / 金额（?pm=gpk，印尼盾），只算这些视频带来的：达人视频 = orders.content_id 归因、期间内下单买家实付（同 /video 口径），自营视频 = own_video_days 的 SKU 订单数和 GMV，÷ 这组视频采集到的播放 × 1000；卡片上的商品订单 / 商品 GMV 仍是商品全部成交）；权限同采集器；「项目商品成交」：每个采集项目在 /videos/projects 勾选对应店铺商品（表 video_project_products，管理员 / 主管可改，迁移 0050），汇总页按项目看这些商品的订单、件数、商品 GMV（订单行实付，含取消）、达人带货、取消 / 拒收率（期间 = 日期筛选或近 30 天） | src/app/video_summary.ts（registerSummary 挂在 video_monitor.ts）、src/app/video_projects.ts（`projectSales()`） |
| 达人视频匹配：先认已绑定的平台视频 ID；同店达人、有效短视频合作、发布时间和挂车商品唯一匹配才自动关联。其余在 /videos/creators?claim=1 看到候选，已关联合作的监测只能停采 | src/hub/creator_videos.ts、src/hub/video_watch.ts、src/app/creator_videos.ts |
| 新发视频 /videos/creators（2026-12-09，视频页签「新发视频」）：每 2 小时（雅加达奇数点，12-10 机主改，index.ts 每小时 cron 里）从数据分析接口 shop_videos/performance 拉今天和前 2 天（AFFILIATE_ACCOUNTS = 达人，OFFICIAL / MARKETING = 自营），加联盟订单里带视频 ID 的，存 creator_videos（只收发布 30 天内，迁移 0052），对上达人库 / 合作；默认自动加入采集器（发布 7 天内，带店铺、达人或自营、挂的第一个商品；setting `creator_videos_autotrack=0` 关），09 点那轮发 Lark 汇总（`creator_videos_notify=0` 关）；每天 11 点、17 点（新发视频那轮之后）`reportNewKolVideos()` 报 MerryGift 上次报告后新发现的达人视频带链接，没有也说一声（`kol_video_report=0` 关，上次时间 setting `kol_video_report_at:{shop}`，12-10 机主定）；页面筛选 店铺 / 类型 / 商品 / 发布日期 / 账号 / 合作达人 / 未加入采集，手动加入采集，管理员可立即跑一轮。数据分析是离线数据，约晚 1–2 天 | src/hub/creator_videos.ts（`runCreatorVideos`）、src/app/creator_videos.ts |
| 爆款发现 /videos/hot（2026-12-09，全自动，视频页签「爆款发现」）：每小时 cycleMaintenance → `autoHot()` → `detectHotVideos()`：采集器里没结束的视频，苗头 = 发布 72 小时内每小时涨 ≥ 2000 播放（`velocity()`：最新点 vs 早 2–12 小时的点）或发布 24 小时内 ≥ 5 万，爆款 = ≥ 30 万（`judge()`；setting `hot_rules` JSON {vph,d1,hot} 可改），记 video_hot（迁移 0056，只升级不降级），新命中发 Lark（`hot_notify=0` 关），到爆款自动延长采集到 14 天（`hot_autoextend=0` 关，reason auto:爆款）；页面按等级 / 自营达人 / 7 或 30 天筛，复盘列：发现时发布几小时和涨速、现在播放、互动率、发布时段、商品、订单和 GMV（达人 = orders.content_id，自营 = own_video_days）；BD 只看自己的达人合作 | src/hub/video_hot.ts、src/app/video_hot.ts（registerHot 挂在 video_monitor.ts） |
| 达人列表（按店铺和 BD 限定后统计与分页；合作按项目、商品和雅加达创建日检索；寄样按本页确认） | `src/app/kol_lists.ts`、`src/app/kol.ts`、`src/app/kol_board.ts` |
| 视频工作台（2026-12-07 合并）：顶部「视频」一个入口，页签 全部视频 /video（官号 + 矩阵号 + 达人一条一行：期间播放、GMV、千次播放 GMV、成片 / 合作、认领、采集；筛选来源 / 只看未认领 / 未登记成片 / 未加入采集；单条详情 /video/v/:vid：采集曲线、每天播放和 GMV、成片用料和发布记录）/ 成片审核 /own/cuts / 素材库 /own/assets（二级：素材文件、镜头检索、高表现排行、标签）/ 采集器 /videos/collector；曲线总览 /videos。旧 /own/videos、/kol/videos 跳转到 /video；首页「今日」提示近 7 天未认领的自营视频 | src/app/video_hub.ts；子菜单 src/app/video_nav.ts（videoHead / allVideosNav / assetsNav） |
| 自营（只剩直播和组员）：直播场次、组员产出、直播排班、主播绩效；认领接口 /own/videos/:shop/:vid/claim 仍在这里 | src/app/own.ts；同步 hub/own.ts（官方号 + 营销号，按天） |
| 达人原片上传按文件使用独立对象名，校验写入回执；大文件分片凭据仅本人在原用途下限时使用一次。稿件及素材只内嵌预览支持的媒体、PDF 和纯文本，其他格式下载 | src/app/bigupload.ts、src/app/kol.ts、src/app/media.ts |
| 自营素材库（自拍素材 + 达人原片 kol_assets）、成片审核（≤30 秒、原声 ≤10 秒、主管审核、贴链接自动认领） | src/app/media.ts（挂在 /own） |
| 达人素材授权（/own/assets）：由管理员或主管按店铺、用途、起止、账号、凭据核对。新用料、重剪、发布、转投放和导入在事务内核对，历史发布保留。到期前七天列入提醒。 | src/kol/rights.ts、src/app/footage.ts、src/app/footage_posts.ts、src/app/media.ts |
| 可追溯素材库一期（2026-12-07，机主「混剪素材管理系统」需求）：素材文件标记 footage_meta（来源、形态、达人/拍摄人、香型/通用、三项授权、缩略图浏览器截帧）、镜头 clips（每文件默认整段 + 手标几秒，校验范围）、成片用料 cut_clips（人工勾选，可补录纠错，同步 cut_assets）、追溯页（文件 / 镜头 / 成片）、镜头检索 /own/clips、香型清单 setting `scent_list`（空 = 从商品标题整理）；镜头标签固定选项分组 setting `clip_tags`（空 = DEFAULT_TAG_GROUPS，只收清单里的值；三语：库里只存中文原值，`tagLabel()` / `tagsLabel()` 按语言显示，setting 每项可写「中文|英文|印尼文」，/own/tags 可改翻译；管理员 / 主管在 /own/tags 按组增删、新建分组，删掉的标签已打过的镜头保留），素材拍摄日期 footage_meta.shot_date（上传填，默认当天，镜头检索可按日期筛，迁移 0044），上传表单直接勾来源 / 形态 / 香型 / 标签 / 授权，香型或通用 + 至少一个标签自动算标记完成；登记不硬拦，`footageTodos()` 待办提醒（成片未登记用料、素材未标记、通过 3 天未回填链接）。二期（已做）：一条成片多条发布记录 cut_posts（按视频 ID 去重，成片详情加 / 改 / 删、流量类型手填）、观察周期数据 post_metrics（d1/d3/d7/d14/d30，官号 / 矩阵号每小时 `refreshPostMetrics()` 从 own_video_days 算，只覆盖 source=auto；手填 manual、表格导入 import 同记录同周期覆盖；缺失 NULL、实测零 0、complete=周期已满）；三期（已做）：高表现排行 /own/rank（范围 + 指标门槛，按镜头 / 按文件，按成片去重，可展开统计依据） | src/app/footage.ts（registerFootage 挂在 media.ts）、src/app/footage_posts.ts（registerPosts）；迁移 0041、0042 |
| 结案按约定核对原片和授权，未约定不追加要求。重大问题需主管写明处理结果，普通备注不阻塞；豁免不授予实际使用权。沿用付款台账的结案事务，0078 启用后再核对归档条件和原件，不覆盖含税额及付款计划检查。无现金 KOC 仍可结案，已付差额须逐分核对异人审批和真实回单。 | src/kol/closure_balance.ts、src/kol/closure_checks.ts、src/kol/closure.ts、src/kol/wrapup.ts、src/app/kol_closure.ts |
| 大文件上传（2026-12-07）：>95MB 在浏览器切 50MB 分片直写 R2 multipart（上限 5GB），原上传接口带 `?staged=token` 登记（自拍素材、成片、达人原片三处），24 小时未登记的每小时清掉；云存储已用空间每小时分批列 R2 汇总（setting `r2_usage`），显示在 /admin 和素材库 | src/app/bigupload.ts（`/up/*`、`BIG_UPLOAD_JS`、`takeStaged`）；src/ops/r2usage.ts |
| 广告 API（TikTok Marketing API，2026-12-07，只读）：/admin/ads 填 App ID + Secret（加密，不回显）→ 去授权 → 回调 /admin/ads/callback 换令牌（setting `ads_access_token` 加密、`ads_advertisers`）；每小时 `syncAds()`：GMV Max 店铺（对上 shops.tts_shop_id，管理页可手改）、GMV Max 广告系列（PRODUCT / LIVE）、GMV Max 每日报表（按系列）+ 普通竞价广告每日消耗，首次补 60 天、之后重拉 7 天，表 ads_stores / ads_campaigns / ads_days；周报直播 ROI_GMVmax 自动（手填优先）；只读探查 /admin/ads/probe（白名单）。App「MerryGift Hub」12-07 提交审核 | src/lib/tads.ts、src/hub/ads.ts、src/app/ads_admin.ts；迁移 0043 |
| 投放 /ads 广告表格导入（2026-12-14，广告 API 审核下来前的过渡）：上传广告后台导出的 Campaign overview 按天表（.xlsx / .csv，列名中英印都认：按天、成本、SKU 订单数、总收入、币种；合计行跳过；`parseOverview()`），选店铺后按 店铺 + 天 存 ads_upload_days（迁移 0060，重传覆盖）；消耗同时写成 ad_spend_manual 的「日」记录（同店同天旧的日记录软删），利润页广告费自动带上（接口有数的天仍优先接口）；页面 KPI / 按周 / 按天（消耗、广告订单、单均成本、广告收入、ROI），带「系统订单」列核对店铺，广告订单和系统订单差 3 倍以上提示选错店；删除一段（连同这几天的日手填广告费）；看 = canSeeBiz，导入 / 删除 = canEditCosts；周报「运营」加 广告消耗（只认 USD）、全店广告 ROI（`uploadSum()`）；日报（/orders?report=daily）的广告投放和收入按当天导入自动填入（只认 USD，仍可手改）；xlsx 读取 src/lib/xlsx.ts（fflate，只读第一张表） | src/app/ads_upload.ts、src/hub/ads_upload.ts、src/lib/xlsx.ts |
| 达人联系方式按需查看 /kol/contacts/:id，按关系或已通过名单的在办合作和店铺复核权限；同名会话、申样和草稿不新增跨店权限。联系方式查看、修改和文件读取留痕，不复制联系方式到审计。 | src/kol/contact_access.ts、src/kol/contact.ts、src/app/kol.ts、src/app/media.ts、migrations/0084_kol_contact_access.sql |
| 品牌知识库：商品资料卡、话术与脚本、爆款视频库、附件（R2 `kb/`）、版本历史、搜索 | src/app/kb.ts（路由挂在 /kb） |
| KOC 寄样与出片：新建合作确认自备或约定寄样，退回补提，按签收日和约定天数算期限，豁免、催交和停止复投留痕，历史无约定不补填 | src/kol/koc.ts、src/app/kol_koc.ts；迁移 0073 |
| 自然出单潜力库 /kol/creators/natural（0094）。按本店账号累计满 5 笔有效销售订单，排除已寄出或正式合作，口径同复投。自然出单仅表示暂无本店寄样和正式合作记录，不能推断广告来源。每 2 小时更新，寄出或正式合作后立即隐藏，保留首次达标时间。按店铺、累计与近 30 天有效订单、商品、最近出单日、可见申样和身份筛选。可跳转本店申样或在达人广场预填关键词核实。BD 只见本店已核实且本人负责的档案。不会发邀约或改主档。 | src/kol/natural.ts、src/app/kol_natural.ts、src/index.ts、tests/unit/natural.test.ts |
| 复投达人库 /kol/creators/partners（0092）。已寄样或正式 KOL 合作的店铺账号累计满 5 笔已付款未取消销售单入库。主表按本店账号和订单去重，排除自营和联盟账号冲突。每 2 小时更新，跌破门槛隐藏，保留首次达标时间。先按店铺、经办和联系权限过滤再统计与分页。仅据正式关联或本店核验身份提报，不凭同名写回主档。 | src/kol/partner_book.ts、src/app/kol_partner_book.ts、src/index.ts、tests/unit/partner_book.test.ts |
| 寄样 WhatsApp（0091）单笔和批量通过前逐人必选，联系到需有效号码。先校验整批，与审批领取同事务加密暂存，超时不自动重发，主管核实仍待审并解锁时清除暂存。已同意或已寄出的历史和平台外记录可在 /kol/koc?stage=all&wa=missing 补录。按店铺和申请独立保管，查看号码和改动复核在职、权限与版本，并留无号码审计，不覆盖达人通讯录，不发消息。 | src/kol/sample_whatsapp.ts、src/kol/sample_review.ts、src/app/kol_sample_whatsapp.ts、src/app/kol_koc_samples.ts、src/app/kol.ts |
| 寄样跟进档案（0089、0090）按单存储。状态变更、回访、平台实收和出片凭据按店铺与申请单追加，主管纠错保留原记录。身份归集不按同名猜测，回访按雅加达日到期计入待办，不自动催交或修改平台、履约、结算。未分配申请的回访内容仅经办人及主管可见，交接后随负责人。进度表按店铺与单号在写入时重算，只存经办人，当前负责人实时查。原进度视图用于回填和对拍。列表、回访、详情与档案的执行计划不得全扫跟进记录。 | src/kol/koc_samples.ts、src/kol/sample_records.ts、src/app/kol_sample_records.ts、migrations/0089_kol_sample_records.sql、migrations/0090_kol_sample_progress_cache.sql、tests/unit/query_plans.test.ts |
| KOC 工作台 /kol/koc 按店铺及负责人逐笔核对申样、发货、签收与出片，14 天提示不替代正式约定。单笔同意和拒绝复用寄样页的审批锁，物流仍走平台。正式 KOC 走原寄样计划，独立包裹仅登记实际寄出，运单与建档同批防重。 | src/kol/koc_samples.ts、src/app/kol_koc_samples.ts、src/app/koc_i18n.ts、src/kol/sample_review.ts、src/kol/shipments.ts |
| 达人联盟所有页面和路由 | src/app/kol.ts（大文件，用 grep 定位 `kol.get('/xxx'`） |
| 合同变更：改价时税前、含税分开核对，保留原审批分档，涨价跨档加审；已付锁定，余款重分，有审批/凭证先对账，主管可撤销未实际打款的放行。已验收有差额时，只能按原合同重算无凭证待付项，异人按原分档审批，已付、合同及旧审批保持原样，付款仍单独送审。 | src/kol/reprice.ts、src/app/kol.ts、迁移 0069 |
| 达人看板（短视频 KOL，口径沿用旧版 v50）：合作进度总览 /kol/overview（阶段、交付率、逾期、并行待办、下一步角色）；达人数据看板 /kol/analytics（合同审批通过月份记预算占用、月预算 setting `kol_budget:YYYY-MM`、播放取 video_stats、支付 GMV = 归因视频订单买家实付、净 GMV 扣取消和已完成退款、主类型取 category_ids 第一个、分组和数据覆盖；合作评价待开发） | src/app/kol_board.ts（registerBoard 挂在 kol.ts） |
| 达人合同预算：以当前轮完整通过时间计入，含税优先，在审、退回、取消均不作应付；实际签署日单独算付款到期。全团队短视频月预算仅全店权限可见，项目和周报按店 | src/kol/approved_budget.ts（APPROVED_AT_SQL，外层别名 k）、payplan.ts、src/app/kol_pay.ts、kol_board.ts、weekly.ts |
| 达人项目和付款（2026-12-08）：项目 = 板块 kol_projects，每个项目一个总预算 budget_minor（可跨月，迁移 0048）；项目看板 /kol/projects（管理员 / 主管：总览表 + 每个项目一块：预算 / 已占用 = 合同审批通过的含税总额 / 剩余 / 合同审批中，达人进度按阶段计数，头款 / 尾款已付待付逾期；按合同确认月份批量归项目）；合同审批时审批人看到项目预算「通过后剩余 / 超出」（payplan `projectBudget()`）；全团队月预算仍在 /kol/analytics；合作 project_id、gross_minor（BD 照合同填含税总额，税金 = 含税 − 税前）、shipping_minor（寄样运费手填）、tax_unverified；付款节点按含税总额分，每笔 due_mode（date / signing / published）+ due_days / due_date，`dueOf()` 算应付日期；提交合同审批前必须有项目、含税总额、每笔付款时间且合计对上；付款看板 /kol/payments（按项目：合作数、含税总额 / 税金、已付 / 头款、待付按逾期 / 7 天内 / 之后 / 待定；付款日程）；每日 Lark 提醒带到期 / 逾期款；完整成本（roi.ts）= 含税合作费 + 样品 + 运费 + 广告费 + 佣金，净 GMV / 净 ROI / 每单成本 | src/app/kol_pay.ts、src/kol/payplan.ts、src/kol/roi.ts；迁移 0047 |
| 寄样申请先按店铺、负责人、账号和版本核实；批量通过与拒绝共用领取号。结果不明先同步，主管核实未处理后解锁，禁止自动重发。出库计划可分行记规格和数量，确定实物后才固定单价；包裹签收、补寄、损坏、退回与主管核价有记录。平台首次观测出库时间与实际寄出、签收时间分列 | src/kol/sample_review.ts、src/kol/shipments.ts、src/kol/samples.ts、src/app/kol_shipments.ts；迁移 0071 |
| 达人雷达 /kol/radar（2026-12-09，只读）：每天雅加达 02 点（index.ts 每小时 cron 里）从达人广场按类目（setting `radar_watch` JSON {shop,cat,subcat,top,label}，默认 美妆个护 601450 › 香水 856208、前 200）筛 GMV ≥ 1000 美元的达人，最多翻 40 页，本地按近 30 天 GMV 排名存快照 creator_radar（迁移 0055，`rankCreators()` 去重留 GMV 最高，粉丝 < 1000 的推广号 / 店铺号不进榜 `MIN_FOLLOWERS`，迁移 0057 清了旧快照）；页面 新冒头（进前 50）/ 涨势（GMV +30%）/ 未合作 / 视频型 / 直播型，对比 1 / 7 / 30 天前快照，合作覆盖（kol_collabs 或 TikTok has_collaborated），去邀约链接到批量触达搜索；管理员 / 主管可改类目和立即刷新；新进前 50 发 Lark（`radar_notify=0` 关）。达人广场只按相关度排序，所以是「扫到的前 N」 | src/hub/creator_radar.ts、src/app/kol_radar.ts（registerRadar 挂在 kol.ts） |
| 批量触达防重（0064） 同店模板按小时独占，名额与跨批次触达在确认时复核。按人领取，文字、商品卡、邀约卡分别在发送前复查同父邀约的重复收件人，保留已发步骤。响应不明或中断超 16 分钟后在批次页核实，禁止自动重发。配套私信与回链在同一事务创建。新确认和配套批次只从 queued 领取，旧 running / paused 待发项隔离，等旧实例退出并核实整条回执后逐人处理，禁止盲目续发。先发布 0081 兼容确认，迁移后按草稿实际内容留版本。 | src/kol/outreach_history.ts、src/kol/outreach_delivery.ts、outreach.ts、src/app/outreach.ts、tests/unit/outreach_delivery.test.ts |
| 批量触达：达人广场全条件筛选 → 批量定向邀约 / 批量私信（发起人确认一次，后台排队）。2026-12-15：每个商品两种佣金——标准佣金 `rate`（target_commission_rate）+ 广告佣金 `ads_rate`（shop_ads_commission_rate，可不填，只算广告订单），单位 0.01%，`parseRates()` / `inviteProduct()`；商品列表带缩略图（`thumbsOf`）；模板 /kol/outreach/templates（表 outreach_templates，迁移 0061）：存 店铺 + 筛选条件 + 商品佣金留言样品 + 每次邀约几个（20/50/100/200）；同店铺范围内的人都能用，创建人 / 管理员 / 主管能删。**直接批量邀约（12-15 机主定，不再让人挑达人）**：筛选页下方「直接批量邀约」面板（选商品 + 两种佣金 + 数量，可同时存模板）和模板页「批量邀约 N 个达人」都走 `autoInvite()`：按条件顺序找 N×4（≤400）个 → 建批次 → 发送前检查（同商品已有邀约、14 天内触达过的跳过）→ `trimPending()` 按搜索顺序只留前 N 个 → 确认（点按钮 + 浏览器确认框 = 人点确认）→ 后台发送。手动批次的「确认发送」也会先自动跑一次发送前检查。TikTok 16024040（编辑锁）留待发重试，每组间隔 4 秒。**全自动（12-15）**：模板卡片「自动」（管理员 / 主管）：几点（雅加达，cron 每小时 :07 `runAutoInvites()`）、星期、每次几个、配套私信 dm_text；`autoDue()` 同一小时只跑一次；名额按自动批次（outreach_batches.auto_tpl）当天已发 + 待发算 `autoUsedToday()`；邀约批次发完 `startFollowupDm()` 把已发达人建成私信批次直接排队（followup_dm / followup_batch，迁移 0062）；配套私信每人 = 文字 + 他的定向邀约卡片（DmParams.invite_from → TARGET_COLLABORATION_CARD，ref_id 取邀约批次的 outreach_items）；批次页「邀约后配套私信」卡片：未发完的保存待发完自动发，已发完的点发送马上补发（`/outreach/:id/followup`，发起人或管理员 / 主管）；每轮结果发 Lark（`outreach_auto_notify=0` 关） | 页面 src/app/outreach.ts（挂在 /kol/outreach）；逻辑 src/kol/outreach.ts |
| 直播验收按实际场次 ID 与起止核对同店订单。少播由另一人确认补场或引用已批降价单，不再扣费；补场仍需验收。旧手填时长保留。 | src/kol/lives.ts、src/app/kol_lives.ts |
| 达人直播排期与验收（KOL-17/18）：每场排期、样品/加车确认、Lark 提醒、实际时长登记、订单和场数佐证 | 页面 src/app/kol_lives.ts（合作页卡片 + /kol/lives）；逻辑 src/kol/lives.ts |
| 达人首发后 7 / 30 天复盘（0086，/kol/reviews/:id，每小时 15 分采到期记录，关闭后仍看退款差额，明确记录实际采集时间） | `src/kol/result_windows.ts`、`src/app/kol_results.ts`、`src/index.ts` |
| 采集失败处理 /videos/collector?f=retry。本周期按时间倒序读取最近 6 个已入库样本，连续 3 次失败至少等 1 小时，6 次至少等 4 小时，与原低播放频率取更慢者。已到期并下发的连续失败任务，等下一时段的回传后再判断，期间成功或重开周期按新状态执行，未回传不计为失败。完整成功后自动复原。主采集器和备用插件共用等待规则，站内按原角色、店铺、列表筛选告警，不删除历史或重开周期。 | src/hub/monitor_retry.ts、src/hub/monitor_queue.ts、src/hub/video_watch.ts、src/kol/tracking.ts、src/app/video_collector.ts |
| 新发视频自动入队。每 2 小时同步结束后按同店已寄样优先，每批 100 条，15 秒预算内连续取批。每 20 条合并写入，仍按视频 ID 先到先留，复核开关、账号和合作，跳过占用及无效合作；中断保留已提交任务。 | src/hub/creator_videos.ts、src/hub/video_watch.ts、tests/unit/creator_video_claims.test.ts |
| 采集清单轮转 /v1/monitor/targets。每 15 分钟从上批任务 ID 后继续，到末尾折返。同一时段重取沿用起点，停采、到期和店铺范围实时过滤。旧端一轮 100 条，新端 X-DTK-Capacity 协商（默认 200，最多 1000），管理页显示剩余条数。校验文件不推进游标，Vultr 脚本需单独发布。 | src/hub/monitor_queue.ts、src/hub/api.ts、src/app/video_collector.ts、collector/dtk-trends/、tests/unit/collector_queue.test.ts |
| 视频监测（/videos，自营 + 达人）：成片 / 合作贴发布链接自动加入，手动加入保留；周期 7 天、爆款手动延长一次到 14 天（系统判断规则留在 `autoHot()`）；到期停采写快照；采集器每轮从 `/v1/monitor/targets` 取清单，结果经 Cloudflare Tunnel + Access 拉 recent.csv，每 15 分钟；唯一键 视频+实际采集时间，冲突只记不覆盖；汇总表 video_stats（每视频一行）/ video_stat_days（每天一行，自营对上 own_video_days），读接口 `/v1/videos`；Chrome 插件只在采集器 45 分钟没数据时接手；采集器管理页 /videos/collector：项目区分（2026-12-09，video_tracks.project 存项目名，名单 setting `video_projects` 一行一个、第一个是默认，空 = 常规 / 圣诞节日，管理员 / 主管可改；没项目的算默认；加入时选项目和店铺，达人视频也存店铺；清单按 采集状态 / 项目 / 店铺 / 类型（?k=kol|own）/ 发布时间（?pf=&pt=，快捷 今天 / 昨天 / 近 3 / 近 7 天发布）筛选，「播放」「发布」表头整单排序（?o=pd|pa|post|posta，三击回默认；cleanQs 已收这些键），每行可改项目；迁移 0049；对应商品 video_tracks.product_id（2026-12-09，加入时按店铺选商品，每行可改，只收同店铺商品，迁移 0051）；采集频率（2026-12-09 机主定，video_watch `intervalSql` / `dueSql`，targets 和备用插件 dueTracks 都按它）：发布 24 小时内一律每轮（15 分钟，12-10 机主改）；超过 24 小时、播放 < 1 万的 24–72 小时每 4 小时、72 小时后每 8 小时，≥ 1 万或还没数据的每轮；发布时间按视频 ID 高 32 位算，算不出用开始采集时间；清单页显示每条的当前频率、总开关（setting `monitor_paused`，暂停时 targets 给空清单、插件也不接手）、心跳（采集器取清单时写 setting `monitor_heartbeat`，30 分钟没来 = 没在跑或旧版脚本）、加 / 停 / 恢复（原周期内）/ 删除（连采集记录一起删）、单条曲线 | 周期规则 src/hub/video_watch.ts；汇总 src/hub/video_stats.ts；入库 src/hub/video_monitor.ts；页面和视频卡片 src/app/video_monitor.ts；采集器管理 src/app/video_collector.ts（watchCard 也挂在合作页、成片页）；从 Lark 合作表导入已发布视频 src/app/video_lark.ts（/videos/lark）；cron `*/15` 同步、每小时 cycleMaintenance；采集端 collector/dtk-trends/（Vultr，不随 Worker 部署） |
| 触达留档：按确认时商品佣金、筛选及文案生成版本，保留手动模板来源，配套私信回溯父批次及实际修订，未确认的历史来源不猜。应用 0081 前先确认 0064 对应的兼容发送端已生效；回退也须保留兼容确认，严格触发器不关闭。 | src/kol/outreach_history.ts、src/kol/outreach.ts、src/app/outreach.ts、migrations/0081_kol_outreach_history.sql |
| 三语文案 | src/app/i18n.ts（通用）、kol_i18n.ts（达人）、msg_i18n.ts（提示语翻译） |
| 达人分店身份与联系规则 /kol/identities/:id。达人广场严格匹配本店，跨店或改名由主管核实，旧名只拦截与查询。拒绝、暂缓和 KOC 停止复投在发邀约及私信前复查，不用无店铺来源的旧 ID 发送。 | src/kol/identity.ts、src/app/kol_identity.ts、migrations/0079_kol_creator_accounts.sql |
| 达人联系方式（2026-12-16）：creators.whatsapp（国家码开头纯数字，`normWa()` 08xx→62…）/ email / contact_other，迁移 0063；合作页右栏「达人联系方式」卡片（`contactBox()`，POST /kol/c/:id/contact，`loadForOp` 权限，记合作事件）、达人库列表显示 WA 链接；Lark 报价 / KOC 表导入自动认 WhatsApp / 邮箱列（`guessMapping` waCol / emailCol），只补空着的不覆盖（`fillContact()`）。属于达人资料：不进 Lark 机器人回复、不发给非 sensitive_providers 模型 | src/kol/contact.ts；页面 src/app/kol.ts；导入 src/kol/quotes.ts |
| 合同审批版本（0067）：仅谈判阶段可改；送审后按 kol_reviews 快照、附件及计划审批。撤回重提重新分级，双审须两人，旧在审单先撤回。新合同登记实际签署日才触发签约款，应付日可选实际首发或全部验收后 N 天，旧合同保持原推算日期。合同审核异常只显示固定提示，服务商异常正文不进审核记录、日志或网址 | src/kol/review.ts、src/kol/contract_rounds.ts、src/app/kol.ts、src/kol/payplan.ts |
| 正式 KOL 名单送审、退回、审批和谈判前取消。以本轮审批编号和实际阶段为准，阶段、事件与审计在同一笔 D1 事务内写入，旧意见保留。主管或管理员按店审批，KOC 维持免合同流程。 | src/kol/list_review.ts、src/kol/service.ts、tests/unit/kol_list_review.test.ts |
| 达人业务规则（审批层级、权限） | src/kol/rules.ts、service.ts |
| 达人收件箱：每店完整拉完未读游标后原子更新，失败保留旧数；`kol_unread:{shop}` 记最近成功时间和同步状态。未读数、整理页及会话仅 BD、主管和管理员按店铺与负责人查看，含曾用名；打开不自动修改平台，仅本人确认后标已读，跟进待办独立 | src/kol/inbox_sync.ts、src/kol/messages.ts、src/app/kol.ts |
| 达人 TikTok 接口 / 寄样 / 私信 / 合同审核 / 打分 / 每日提醒 | src/kol/tiktok.ts、samples.ts、messages.ts、review.ts、scoring.ts、reminders.ts |
| 脚本与初稿按交付序号提交，保留原合作版号及对应脚本、退回日、各轮意见。每条独立计算修改轮次，审批中的版本不能发布。 | src/kol/content.ts、src/app/kol.ts |
| 脚本 AI 初审（KOL-13）：提交脚本后台自动跑，对照 brief 卖点、挂车商品、违规说法（规则 setting `kol_script_rules`）；只给审批人看、不拦流程；任务 `script_precheck`（DeepSeek，Gemini 备用）；初稿视频初审未做（等 Gemini 密钥） | src/kol/precheck.ts；显示在 kol.ts `precheckHtml`（合作页脚本版本下、待我审批列表）；本地测试可 `--var AI_API_BASE:` 指到假模型 |
| 单笔合约邀约：核对预览后在同一店铺按账号、商品与新旧批量队列（含 queued、running、paused）双向排重。未确认结果先核对平台，不自动重发，超时不会自动解锁。 | src/kol/contract_invite.ts、src/kol/tiktok.ts、migrations/0080_kol_contract_invite.sql |
| TikTok 签名调用、令牌；管理员只读探查 `/admin/probe?shop=&path=/analytics/...` | src/lib/tts.ts |
| 付款凭证（0068）：申请退回后由经办人补件重提；凭证退回只重传。金额确认、流水和文件指纹去重、异人复核，旧版原件保存在 kol_events.proof_key。付款审批通过、交凭证、确认付款和结案都在事务内复核含税额与计划，异常仍可退回。0068 起已付差额也不能结案，0070 后可核对已批的补付、收回，0078 起再叠加归档要求。按内容核对无指纹的旧原件，缺件须异人核银行流水并留依据，读取故障须重试，不回填历史。 | src/kol/legacy_proofs.ts、src/kol/payment_balance.ts、src/kol/closure_balance.ts、src/kol/closure_checks.ts、src/kol/wrapup.ts、src/kol/payment_ledger.ts、src/kol/service.ts、src/app/kol.ts |
| 设置读写（加密）、审计 | src/lib/db.ts、crypto.ts |
| 合作结算调整：已收到退款、已付解约费/违约金与合同计划分列，扣款关联已通过的降价单，不重复抵扣。独立凭证、双人核验，无打款动作。已验收且计划全部实付的旧差额，只登记与差额完全一致的真实补付或收回，多笔、方向不符和复用旧凭证均拦截。保留原始差额、实付与核账依据。 | src/kol/legacy_proofs.ts、src/kol/settlement.ts、src/app/kol_settlements.ts；迁移 0070 |
| 订单 / 物流同步 | src/hub/sync.ts；Webhook：hub/webhooks.ts |
| 达人投入产出 /kol/roi：按权限筛合作创建期后算全量、再分页。按同店唯一内容 ID 或已验收直播场次认订单，疑似销售不分摊；寄样按实际包裹与订单明细，估价单列，净 ROI 仅用资料完整记录。已核补付或收回的合同差额只调整实际净支出，合同成本不重复计入。短视频看板共用订单口径 | src/kol/roi.ts、src/kol/sample_totals.ts、src/app/kol_roi.ts；迁移 0072 |
| AI 调用与路由 | src/brain/brain.ts（表 ai_routes）；做 AI 功能时参考 .claude/skills 里的上下文工程合集（提示词、工具描述、上下文压缩、多模型协作、评估、防提示注入，见 SOURCES.md） |
| Lark 报价导入（0065）：按店、形式、项目与身份匹配。歧义选择具体合作，重新读取后校验全表预览摘要，仅勾选行同批保存和补空白联系方式，来源指纹防重 | src/kol/quotes.ts、src/app/kol.ts 的 /kol/quotes |
| Lark 表格只读 | src/lark/sheets.ts |
| Lark 对话机器人（2026-12-10，只读查数）：用「Lark 表格接入」同一个自建应用的机器人能力；事件回调 POST api.tobiahwork.com/lark/events（订阅 im.message.receive_v1），校验 Verification Token（setting `lark_event_token`）+ 有 Encrypt Key（`lark_encrypt_key`）时解密并验 X-Lark-Signature，event_id 去重（表 lark_bot_events，迁移 0058，留 2 天），3 秒内回 200、查数放 waitUntil，回复用 im/v1/messages/:id/reply；白名单 `lark_bot_users`（open_id），名单外只回「没开通 + 自己的 ID」并记进 `lark_bot_unknown`（系统设置页显示）；私聊直接回、群里要 @；指令：今天 / 昨天 / 新视频 [MG|Anna] / 爆款 / 起量 / 商品 关键词 / 达人 账号 / 帮助（`parseCommand()`）；不做任何写操作，不回报价合同等敏感字段。二期（12-10）：不是固定指令的话交给 AI——`lark_route`（general，只看问题 + 同会话 30 分钟内前 3 个问题，表 lark_bot_ctx，迁移 0059）从白名单工具里选 ≤3 个查询（summary 期间汇总 + 自动对比前一段 / daily / top_products / product / top_creators / creator / new_videos / hot_videos / trends，`parsePlan()` 过滤、`clampRange()` 夹日期 ≤92 天），系统查数，再 `lark_answer`（sensitive，只发 sensitive_providers）整理成回答；整理失败或不允许就直接回原始查询结果 | src/lark/bot.ts（校验、路由）、src/lark/bot_cmds.ts（指令和查询）、src/lark/bot_ai.ts（AI 二期）；设置卡片 web.ts `larkBotCard()` |
| 历史达人合作（0066） /admin/import/kol-history：只允许管理员分店预览并逐行确认，归档按视频 / 外部单号 / 同日同类防重。沿用已验收历史预算补记，不推断付款，旧补账脚本排除新档案 | src/app/history_import.ts、src/kol/history.ts、src/app/kol_import.ts |
| 数据库结构 | migrations/000N_*.sql（新改动加新文件，不改旧文件） |
| 本地假 TikTok 接口 | scripts/mock-tts.mjs |
| 视频曲线 Chrome 插件（独立） | extensions/video-curve/ |
| 暂缓的未来待办（官号 / 矩阵号系统内发视频等） | docs/BACKLOG.md |

## 硬规则（用户要求，不能破）
- 不存买家个人信息：只存 `buyer_hash`；R2 原始数据去掉 user_id。
- 敏感数据（报价、销售、达人资料）只发给 setting `sensitive_providers` 里的模型；例外：合同审核可走 deepseek。
- 写操作（邀约、私信、样品审批、改价、上下架）必须人点确认；TikTok 写接口 `retries:0`。
  - 例外（机主 2026-12-15 定）：批量定向邀约可全自动——管理员 / 主管在模板上打开「自动邀约」开关并勾选已核对 = 确认（auto_by 记人、审计 kol.outreach.auto.on），之后按设定的星期 / 几点 / 数量自动发；邀约后配套私信（模板 / 直接邀约里填了才发）随同确认。每店每天上限 setting `outreach_auto_daily_cap`（默认 500）、总开关 `outreach_auto_paused`、上一轮失败多于成功（≥ 5）自动关闭。其余写操作仍要人点确认。
- 密钥只加密存 settings，页面不回显，不写进代码、日志或聊天。
- GMV 口径：买家实付、不含平台补贴、含取消单（已和 Seller Center 对上）。
- 拒收 = 已发货 && 未签收 && 派送失败（物流轨迹失败节点，或取消原因是派送失败/拒收），按订单去重，签收优先。
- 发货后取消 = 已发货 && 未签收 && 取消 && 没有派送失败（途中退回），单独统计，不算拒收。口径在 fulfillment.ts 的 `fate()` / `FATE_SQL`，两处同步改。

- 仓库角色：users.role 存 'ops'、role_ext 存 'warehouse'（D1 不能重建被外键引用的 users 表），读用户角色一律 `COALESCE(role_ext, role)`。

## 写法约定
- 服务端拼 HTML（Hono），不引前端框架；所有输出用 `esc()`；样式用 layout.ts 里已有的 class（card / grid / kpi / pill / pill.ok / pill.bad / muted / bad / ok / ghost / form.inline / bar），不要内联新颜色，需要颜色用 token 变量。
- 界面文案三语（zh / en / id），新字符串加进对应 i18n 字典。
- 提示用 `back(c, path, msg)` 跳转 + flash。
- 时间存 unix 秒（`now()`），金额存最小单位（×100）。
- **页面设计一律用 Apple 风格（机主 2026-12-04 定，现有页面和以后的页面都按这个）**：做页面先读 `.claude/skills/apple-liquid-glass`（tokens、组件、自检清单），颜色 / 圆角 / 阴影只用 layout.ts 里照搬的 token（`--bg --surface --text --text-2 --hairline --accent --bad --ok --sel --track --r-* --sh-*`），同类内容放一块白面板加细分隔线、不堆小卡片、颜色只做强调；上线前用 `.claude/skills/apple-design` 按 Apple HIG 审一遍（对比度、44pt 触控、层级、反馈），再用 `.claude/skills/web-design-guidelines` 按网页界面清单审一遍（React / hydration 条目跳过）。大功能做完用 `.claude/skills/webapp-testing` 写 Playwright 验收脚本跑一遍（服务：`node scripts/mock-tts.mjs` + `npx wrangler dev --port 8787`，本地账号 boss）。来源见 `.claude/skills/SOURCES.md`。
- 界面设计决策见 `.interface-design/system.md`；改页面时沿用，新决策补进去。
- 写 / 审 Worker 代码参考 `.claude/skills/workers-best-practices`（Cloudflare 官方）；大改动或碰权限、密钥、管理员接口、TikTok 写接口的提交，上线前用 `.claude/skills/differential-review` 做一遍安全审查；排查线上问题用 `systematic-debugging`，汇报「好了」前按 `verification-before-completion` 拿到验证证据。

## 常用命令（环境：Node 22，先 `npm ci`；不需要任何密钥）
```bash
npx tsc --noEmit -p .                       # 类型检查（每次改完必跑）
npm test                                    # 单元测试 tests/unit（2–3 秒；CI 部署前也跑，失败不部署）
npm run bench                               # 性能基准 tests/bench（合成一年数据，跑真实页面函数，看每条 SQL 耗时和全店扫描）
npx wrangler dev --port 8787                # 本地，配合 node scripts/mock-tts.mjs
npx wrangler d1 migrations apply merrygift-hub-apac --local   # / --remote
npx wrangler deploy                         # 需要 CLOUDFLARE_API_TOKEN
```
部署：PR 合并到 main 后 GitHub Actions（.github/workflows/deploy.yml）先过上线闸门（提交必须来自检查通过的已合并 PR），再类型检查 → 应用新迁移 → 部署 → 健康检查；仓库没配 `CLOUDFLARE_API_TOKEN` 时只做类型检查。迁移只能加新文件，推之前本地跑通。
本地账号：boss / sup / bm / bd1 / bd2 / ed，密码 pass123456。

## 定时同步频率（机主 2026-12-08 定，省 TikTok 额度；src/index.ts scheduled，时间按雅加达）
- 每小时：订单增量、售后、商品流量、补省份；每 6 小时（0/6/12/18 点）：物流轨迹；每 2 小时（雅加达奇数点，12-10 机主改）：联盟订单回看 1 天（03 / 15 点回看 3 天）；每 12 小时（3/15 点）：结算单 7 天、自营视频直播；每天 4 点：商品和 SKU、商品图片
- 寄样申请：9:00–18:00 每半小时，其余时间 0 点、6 点各一次；每天 3 点仍有 45 天大回看（联盟、寄样、结算、自营）

## 测试与性能（2026-12-09 建立）
- 单元测试用 Node 自带 `node:test` + `node:sqlite`（D1 也是 SQLite）+ fast-check 属性测试：`tests/unit/schema.ts` 按 migrations 建内存库，`d1shim.ts` 把它包成 D1 接口，真实的页面 / 查询函数能直接跑。
- 同一规则有 JS 和 SQL 两种写法的，必须有对拍测试：`fate()` ↔ `FATE_SQL`（fate.test.ts）、`intervalOf` ↔ `intervalSql` / `dueSql`、`postFromId` ↔ `POST_FROM_ID`（video_interval.test.ts）。改其中一边先跑 `npm test`。
- 查订单明细的聚合一律「从订单按 (shop_id, day) 取期间内的，再按主键取明细」：`FROM orders o CROSS JOIN order_items i ON ...`（CROSS JOIN 固定连接顺序）。写成 `order_items i JOIN orders o` 时 SQLite 会先扫店里全部历史明细（线上一次读 25 万行）。别对 `i.sku_id` 加 `IS NOT NULL` 之类的条件（会被拿去做索引范围扫描），要加就写 `+i.sku_id`。
- 按明细行查退货用 `after_sale_items (shop_id, line_id, kind)` 索引（迁移 0053）。
- 结算明细 / 售后 / 寄样同理：先用 `WITH po AS MATERIALIZED (按 shop_id + day 取订单)`，再 `po CROSS JOIN fin_transactions t ON t.shop_id = … AND t.order_id = po.order_id`；不要写 `FROM fin_transactions t JOIN po`（会先扫全店历史结算，经营分析一个月读过 1,100 万行）。「有寄样记录的订单」用 `orders … AND EXISTS (kol_samples …)`，不要从寄样表出发再 DISTINCT。按买家查订单用 `idx_orders_buyer_time (shop_id, buyer_hash, create_time)`（迁移 0054；0038 想建的同款因为和 0003 的 `idx_orders_buyer` 重名，被 IF NOT EXISTS 跳过了——新索引别和已有索引重名）。`tests/unit/query_plans.test.ts` 会检查经营 / 商品 / 利润 / 经营分析每条 SQL 的执行计划，出现只按 shop_id 的大表扫描、两个整表扫描嵌套、外层逐行内层按日期范围扫，就失败。
- 一页里多条互不依赖的查询用 `env.DB.batch([...])` 一次发出；不要在循环里逐条 await（每条一个往返，约 10–30ms）。`allIn()` 多批时也是一次 batch，并保证每条参数 ≤ 100。
- 长列表一律翻页（2026-12-09）：`pageOf(q, total)` + `pager(L, total, p, href)`（layout.ts，默认每页 100 行，?pg= 页码，越界回末页）；总数和汇总数字单独 COUNT / 聚合，不按当前页算；切换筛选的链接不带 pg（回第 1 页），行内表单回传要带 pg（操作后回同一页，采集器的 `cleanQs` 白名单已收 pg）。已用在 新发视频、采集器、售后工单、商品（商品仍可 ?all=1 看全部）。表头点击排序只排当前页。
- 长表格每行重复的样式写成 layout.ts 的类（.f12 / .tk-* / .cv-* / tr.cv88 等），不要每行内联；每行重复的确认文字用 `data-confirm` 键 + 整页一段脚本（采集器 confirmJs）。
- 线上排查慢页面：管理员请求带 `x-mg-timing: 1` 头，响应头 Server-Timing 给出 D1 查询数、读取行数、最慢 5 条（src/lib/dbtiming.ts，不带头时不经过）。

## 改动方式（省 token）
- 先 grep 定位，再按行号读片段；只改需要改的地方。
- 小改动直接做，不需要完整流程；大功能先列方案再动手。
- 提交信息用中文，一个功能一个提交。
