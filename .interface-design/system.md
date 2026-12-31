# 界面设计系统

> **2026-12-04 起整体改用 Apple Liquid Glass**（`.claude/skills/apple-liquid-glass`，审查用 `.claude/skills/apple-design`）。下面早期记录里的具体颜色（#e8effc 选中底、#eef0f3 进度条底等）已全部换成 token：选中 `var(--sel)`、轨道 `var(--track)`、警示底 `var(--bad-bg)`、成功底 `var(--ok-bg)`、热度底 `var(--heat-bg)`、浅底 `var(--hover)`。布局规则（先筛选、再 KPI、再明细）仍然有效。

## Apple 化后的全局规则
- 地色 `#f5f5f7`，内容放白面板（圆角 18、两层柔和阴影、无边框）；面板里再套面板用浅底 + 细线，不再加阴影。
- 顶栏玻璃（只有它用 backdrop-filter），滚动后才出现细分隔线；当前菜单是黑色胶囊。
- KPI 一行自动合成一块面板（`.grid:has(>.card.kpi)`），格子之间细线分隔，数字等宽、负字距。
- 按钮胶囊形：主按钮蓝底白字，次按钮（`.ghost`）白底细边；输入框圆角 12、聚焦蓝色光圈。
- 表格：细线分行、悬停浅底、表头用 text-2 灰（保证对比度）。手机上按钮 / 输入框至少 44 高。
- 状态色只用 `.bad` / `.ok` / `.pill.bad` / `.pill.ok`，其他一律灰阶。


现状记录（取自 src/app/layout.ts），改页面时沿用；新的设计决定补到最后的表里。

## Direction
**Personality:** Utility & Function — 运营每天盯数、审批、处理达人，信息密度优先。
**Foundation:** cool neutral（浅灰底 + 白卡片）
**Depth:** borders-only（1px 浅灰边框，不用阴影）

## Tokens
### Colors（CSS 变量）
```
--bg:#f6f7f9     页面底色
--card:#fff      卡片
--ink:#1f2328    正文
--quiet:#646a73  次要文字（.muted）
--line:#e3e5e8   边框、表格分隔线
--accent:#2f6fde 主操作、链接、当前菜单
--bad:#c0392b    错误、风险（.bad）
--ok:#1e8e3e     成功（.ok）
```
提醒类底色：成功 #e8f5ec，错误/未读 #fbeaea / #fde8e8，标签 #eef0f3，菜单选中 #e8effc。

### Typography
系统字体栈（含 PingFang SC、Noto Sans，三语都能显示）。正文 14px/1.6；h1 20px；h2 16px；表头 13px 500；KPI 数字 24px 600。

### Spacing & Radius
内容最大宽 1180px；卡片内边距 16px 18px、间距 16px；控件内边距 7px 9–14px。圆角：控件 6px、卡片 10px、标签 10px。
手机（≤640px）：页面边距 12px，表格单元 6px 4px、13px。

## Patterns
- **卡片** `.card`：每个功能块一张。
- **KPI** `.grid` + `.kpi`（`.v` 数字 / `.l` 说明），自适应最小 220px 一列。
- **表格**：左对齐，行分隔线，宽表外包 `overflow:auto`。
- **按钮**：主按钮实心蓝；次要 `button.ghost`（白底蓝字）。一屏只放一个实心主按钮。
- **表单** `form.inline`：标签在上、横向排列、自动换行。
- **状态标签** `.pill`，成功加 `.ok`。
- **提示条** `.flash` / `.flash.err`，由跳转参数 `m` 显示，自动三语翻译。
- **子导航**：卡片里一行链接，当前项加粗，未读/待办用红底 pill 计数。

## Decisions
| Decision | Rationale | Date |
|---|---|---|
| 服务端渲染 + 一份共享 CSS，不引前端框架 | 页面多为表格和表单，加载快、改动小、省 token | 2026-11 |
| 只用边框分层 | 数据密集的运营工具，阴影只增加视觉噪音 | 2026-11 |
| 三语界面（中/英/印尼） | 团队含印尼同事和达人沟通场景 | 2026-11 |
| 达人侧栏只放五个分区，具体操作放进页内二级导航。手机和收起侧栏时用同序短标签，旧链接按所在分区高亮。 | 让常用流程一眼可见，保留原名搜索、待办数、店铺选择与角色权限。 | 2026-12-28 |
| 商品走势中两个指标单位不同或峰值相差至少 10 倍时，左轴实线、右轴虚线，图例标明读哪一侧。 | 避免小值曲线贴底，也让读者能通过文字和线型辨认坐标轴。同一指标的不同渠道始终用相同刻度。 | 2026-12-30 |
| 人群画像一屏只看一家店的完整周。平台买家分布与订单收货省份分面板呈现，注明各自分母。保留的旧数据标出原核对时间，未返回的占比显示暂无数据。 | 让两店、两种统计来源和真实的零都易于辨认，切周不丢失当前店铺。 | 2026-12-31 |
| 人群画像近 12 周核对用一块面板，先展示有数据的周数和最近的 Pixel 状态，再按需展开逐周结果。查询失败区分平台提示和原因待确认，同名目录项单独列示。付款人数单独补查标注自身时间。 | 分清触发过、取得画像、沿用旧结果和等待核对。切周链接始终保留店铺。 | 2026-12-31 |

## 视频监测 /videos（2026-11-27）
- 板块用 pill 切换（全部 / 自营 / 达人），筛选在同一张卡片里用 form.inline；选中的视频行浅蓝底，卡片放在列表上方（#card 锚点）。
- 四条累计曲线固定颜色：播放 accent、点赞 #d9822b、评论 ok、分享 #8e44ad；失败点画红色刻度，断线表示失败或 >30 分钟缺失。
- 周期状态用 pill：采集中「第 x / n 天」(ok)、已结束（普通）、🔥 已延长、等账号补齐（bad）。
- 同一张视频卡片（watchCard）复用在达人合作页、自营成片页。
- 合计曲线（总览 / 筛选结果）：每条视频相邻两次有效采集的增长归到后一次所在的时间桶（≤8 天按小时，>8 天按天）再加总；默认「累计增长」，可切「每小时新增」。自营 accent、达人 #d9822b。

## 达人看板 /kol/overview、/kol/analytics（2026-11-28）
- 布局沿用旧版 KOL 系统 v50：筛选卡 → KPI 一行（.grid .kpi）→ 分布 / 待办卡 → 明细。
- 新增 `.bar`（6px 灰底条，内层 accent）表示占比：阶段分布、交付进度、分组产出、预算使用、数据覆盖。
- 阶段格子、并行待办、角色可点，点了只看那一类（`focus` 参数），再点或「清除筛选」取消；选中格子 accent 边框、选中行浅蓝底。
- 缺数据显示「—」，并在 KPI 下写「覆盖 x / n 条」；坏数（逾期、超预算、ROI<1、数据缺口）用 .bad。

## 采集器管理 /videos/collector（2026-12-02）
- 顺序：状态卡（整体判断 pill + 原因一行 + 5 个 KPI + 总开关）→ 添加 → 单条曲线（复用 watchCard）→ 清单（采集中 / 已停止 / 全部）。
- 清单行内操作用小号按钮（padding 2px 8px、12px 字）；停止、删除都要 confirm，删除文案写明不可恢复；选中行浅蓝底。

## 2026-12-07 · 按 web-design-guidelines 审查后的约定
- 数字：页面里一律 `toLocaleString(numLocale())`（lib/fmt.ts，中文 / 英文 1,234、印尼语 1.234）；写进数据库、发给 AI、发给达人的文字保持固定 `en-US`。
- 日期：保持「2026-12-07 17:00 WIB」（三语都看得懂、能排序），不按语言改格式。
- 外壳：跳到正文链接、`theme-color`、输入框用 `:focus-visible`、复选框焦点描边、`touch-action: manipulation`、标题 `text-wrap: balance`、吸顶导航留 `scroll-padding-top`。
- 会变的提示（上传进度、flash）加 `role="status" aria-live="polite"`；只有图标的链接 / 按钮必须有 `aria-label`；删除确认写清删的是什么。
- 长列表（>300 行）默认只出前 300 行 + 「显示全部」，行加 `content-visibility:auto`。

## 页面整理规范（2026-12-07，机主选「全局规范 + 批量触达筛选页」）
- 子菜单一律用 layout.ts 的 `subnav(items, level)`：一级是灰底分段条（当前项白底），二级（level 2）是浅蓝底小标签；不要再写「· 分隔的链接」或套白卡片的导航。手机上横向滚动，当前项自动滚到中间。
- 筛选里的可选项标签用 `class="pill"` + 选中加 ` on`（`.pill.on`），不要内联 `background:var(--sel)`。
- 表单：`.fgrid` 网格（标签在上、自动分列、控件同高 38px）；`div.inline` / `p.inline` 也是标签在上。单位、示例写进 placeholder，不写进标签。
- 筛选面板 = 常用条件（4–8 个）+ `<details class="more">` 更多条件（用了里面的条件就默认展开并写「已用 N 项」）+ `.fbar` 底栏（`chips()` 已选条件，点 × 去掉；右边是主按钮）。同一个条件只放一个控件；「范围 + 数值」合成一个字段。
- 告警：同类错误收成一行 `<details class="alert">`，点开看原因；业务异常（GMV 跌、取消率升）照旧直接显示。
- 空状态：没数据就一行 `.empty`，不画空图表；说明小字用 `.note`（--text-2，保证对比度）。
- KPI 网格按个数均分列（4/7/8→4 列，5/10→5 列，6/9→3 列），不要内联 grid-template-columns 覆盖。
- 同类内容合进一块面板（例：首页各店今日数据是一张表，不再每店一张卡片）。
- 详情页两栏 `.split`（`.split-main` 做事的区块 + `.split-aside` 右栏吸顶：概况 `.kv` 键值行、只读的合同要点、审批 / 进度记录用 `.li` 紧凑列表，进度默认 5 条其余折叠）；窄于 1000px 变单栏。例：达人合作详情。
- 长设置页用 `withToc()`（src/app/admin_nav.ts）：按区块标题自动出左侧分组目录，滚动时高亮当前区；设置区各页顶部统一 `adminNav()`。
- 列表行操作：每行只露一个主按钮，其余（完成说明、改派）收进行内 `<details>`；期限显示相对时间（超时 X / 还剩 X），完整时间放 title。例：售后工单。
- 历史数据默认不铺满：视频监测默认「采集中」，已结束 / 爆款 / 全部用二级页签切换。
- 长列表翻页（2026-12-09）：每页 100 行，表格下方 `.pager`：左边「第 101–200 行 / 共 523」，右边 ‹ 首页 … 当前前后两页 … 末页 ›，当前页用 `--sel` 底色胶囊，其余细线胶囊，36px 高；窄屏自动换行。总数、汇总数字按全部符合条件的行算。

## 订单与经营（2026-12-09 机主全选的优化方案）
- 面板标题统一 `panelHead(标题, 一句口径, 右侧操作)`：说明 12.5px 次要色紧跟标题，操作（看全部、搜索、导出）放右侧同一行。
- 比例列用 `rateBar()`：数字 + 4px 细条；签收率绿条，取消 / 拒收灰条，比本期整体差 5 个百分点以上数字和条变红。
- 环比用胶囊 `.dchip`（涨绿跌红，取消率等「越低越好」的反过来），不再用纯文字箭头。
- 长页面加吸顶分区导航 `.secnav`（磨砂玻璃底、当前区白底胶囊），手机上不吸顶（顶栏已占三分之一屏）。
- 慢的块先出骨架屏（灰条 + 扫光），加载进来淡入上移 6px；多块按顺序一块接一块取，不同时打数据库。
- 动效时长 0.3–0.7 秒、cubic-bezier(0.25,1,0.5,1)：KPI 数字滚动 0.6s、曲线从左到右展开 0.7s、比例条生长 0.5s、排序换位 0.32s、页签选中底块用 View Transitions 滑过去；`prefers-reduced-motion` 时全部关闭。
- 次要小字（≤12px）用 --text-2，不用 --text-3（白底对比度不到 4.5:1）。

## KOC 寄样工作台（/kol/koc）
- 一级沿用达人导航。申样、发货与签收、出片、历史按申请或包裹分组，细项放在阶段选择器。正式合作与独立包裹分别进入寄样计划和已寄登记。
- 手机端顶栏随页面滚动，主菜单可横向滑动。分组按钮两列，单笔审核、寄样、签收可操作区域至少 44px。拒绝原因和确认放在独立表单。

- 操作反馈使用原生 dialog，初始焦点留给取消。POST 保留被点击按钮的字段，处理中指示遵守减少动态效果设置。右下角成功反馈可暂停，错误需手动关闭，脚本不可用保留原提示。

- Quick filters apply only to audited same-origin GET forms marked data-live-filter. Keep an explicit submit action for compound inputs and an accessible fallback without script. On small screens, summarize active KOC filters above the list. Keep short status badges on one line and allow descriptive text to wrap.

- Use native moderate prefetch on a short list of fixed read-only URLs, with a server-side check. Match a single title and current navigation item plus up to eight metrics across pages. Respect reduced motion and data saver.

- Underline drill-down metrics with a fine divider. Carry the shop, date range and measure into the paginated order list. Preserve the original filter context when returning from an order.

- Open the daily copy form in Business. Label local order totals separately from delayed TikTok analytics. Weekly business rows link to exact orders and preserve the editable platform report below.

- Product management owns the catalog, full sales ranking, traffic, changes in volume and cost tools. Business shows the top ten, with SKU as the default and a per-shop product link view. Both the column headers and the sort selector order the full filtered set before paging. Keep the link selector, two optional conditions and sort controls together under one disclosure. A link’s SKU count opens its variants without applying the parent’s thresholds. Keep filters on deep links, including bookmarked reports.

- Allow inline IDR edits only on single-currency SKUs. Show shop, SKU, old amount and proposed amount in the confirmation. Link split costs to the existing cost breakdown.

- Default to key SKU fields. Keep every comparison column in the full view. Put trend labels next to the product and distinguish current stock and cost from period sales in details.

- Creator desk uses one priority queue. Counted type filters share that queue and can overlap, such as a sample visit. Separate read-only history from the review form. Keep old detail and POST targets.

- Group budget, video delivery and payment schedule under progress. Project-stage links drill into scoped collaborations. Preserve budget permissions and distinguish all deals from video delivery.

- Creator results use a common breakdown for creators, projects and product bundles. Keep delivery and time-limited video cohorts labeled separately. Group selectors preserve filters and link back to the same authorized records.

- Keep library, radar and marketplace together. Carry safe search criteria between sources. Do not carry a run command, batch, template, selection, or page cursor across sources.

- Name the asset, tag, or shop and original ad amount before deleting. Use a localized verb for the dialog’s affirmative button, even when the opening button is an icon.

- Preserve the source and shop when drilling into a video. Use the checked track for the detail card. A public monitor without a linked store must never display store orders.

- Place summary above the video list. New releases, breakouts and unclaimed videos are quick filters alongside summary and curves. Detail pages without a visible track show a timestamped platform snapshot.

- One asset library for original footage and uploaded files. Keep rights and archive protection on creator files. Filter before paging and show the complete scoped count and size.

- Six role-aware areas share a sidebar and a five-item mobile dock. Secondary lists stay swipeable. On small screens More opens a bottom sheet. Keep account, languages and sign-out together, with a working link fallback.

- Count priority work rather than all leads. Only show a badge for readable, nonzero results and use the same scope as the destination. Keep previous results out of a new account.

- Reserve .bar for a six-pixel chart track. Use .page-tools for read actions, drilling into details, report links and timestamps. Every link must be fully visible and tappable.

- The command dialog opens authorized pages or existing forms, never writes. Use arrow keys, Enter or Escape, avoid composition events, and only keep recent static pages in the current tab.

- Lead Today with actionable counts and links. Show seven Jakarta calendar days of all orders and paid GMV for each visible shop. Keep exceptions, stockouts and the last sync visible. Fulfillment belongs to Orders.

- A missing result needs an explanation, a source-specific sync status and a way forward. Distinguish empty, partial, failed and unknown. Do not imply that opening a page refreshes the source.

- Color schemes follow the device unless explicitly set under the account menu. Keep text, charts and surfaces token based. Dark mode uses a separate fill token for light text on solid buttons. Print on white.

- Data sections can span 1600px with tables. Keep narrative pages at 1180px. Wide reports scroll inside the card with a pinned heading. Row height is a local preference and leaves touch control sizes alone.

- At widths below 680px keep the identity, decision fields and actions at the top of each card. Use a disclosure button for secondary fields. Preserve the same form elements, approval decisions, select-all controls, links and sorting. Comparison reports remain tables.

- Use the MerryGift M with a heart above its center on an opaque blue square. Keep the mark within the maskable safe zone. Installed windows open the authenticated Today route.

- Keep the home reminder linked to the same rolling publishing window. Show a dash and an explanation for videos awaiting daily reports.

- Reuse the confirmation dialog for imports, batch approvals and payment verification. Default to cancel. Count associated form controls, including those outside the form, and display the exact currency and amount for a payment.

- Use the same badge values in the sidebar, dock and local creator tabs. Render known totals on the server, defer missing counts, and skip unread lookup outside the task area.

- Touch targets on phones include the order drill-downs, compact menus, table actions, pagination, and text links. Preserve disclosure affordances and scrolling within data tables.

- On phones the product search and filters collapse into a summary with the active choices and total SKU count. History and the column selector stay accessible without expanding the form. Desktop and script-free use keep all filters visible.

- Keep a single visible page title on phones when the app bar already shows it in full. Preserve the page heading for assistive technology, print, long titles and all inline actions.

- Selected text and warning counts over tinted backgrounds use `--sel-text` and `--bad-on-tint`. Aim for at least 4.5 to 1 contrast for small text, including nested segments. Keep plain links and primary actions unchanged.

- On screens up to 680px wide, span the existing columns of a form grid with 1 / -1. A two-column span can create a second, implicit track when only one column fits. Keep store selectors readable, including in narrow WebKit viewports.

- Let mobile product cards grow with their content. Disable content-visibility and the table row height estimate only on active cards. Keep long desktop tables and plain HTML fallbacks unchanged.
